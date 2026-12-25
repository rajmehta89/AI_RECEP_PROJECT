"""Booking delivery queue embedded in the reservation, with versioned, leased jobs."""

import asyncio
import logging
import os
from datetime import datetime, timedelta
from urllib.parse import quote
from zoneinfo import ZoneInfo

import requests
from booking_connections import google_config, twilio_config
from booking_engine import db, links, now, uid
from booking_mail import local_mail, send_mail
from fastapi import HTTPException
from pymongo import ReturnDocument

log = logging.getLogger(__name__)
GOOGLE = "https://www.googleapis.com/calendar/v3"


def google_ready(workspace):
    return bool(google_config(workspace))


def google_session(workspace):
    config = google_config(workspace)
    if not config:
        raise HTTPException(503, "Google Calendar is not connected for this workspace")
    response = requests.post(
        "https://oauth2.googleapis.com/token",
        data={
            "grant_type": "refresh_token",
            **{k: config[k] for k in ("client_id", "client_secret", "refresh_token")},
        },
        timeout=8,
    )
    response.raise_for_status()
    session = requests.Session()
    session.headers["Authorization"] = "Bearer " + response.json()["access_token"]
    return session, GOOGLE + "/calendars/" + quote(config["calendar_id"], safe="") + "/events"


def calendar_busy(s, begin, end, exclude=None):
    # Expand recurrences and ignore the booking being moved, never all overlapping events.
    try:
        session, url = google_session(s["workspace"])
        params = {
            "timeMin": begin.isoformat(),
            "timeMax": end.isoformat(),
            "singleEvents": "true",
            "maxResults": 500,
        }
        busy = []
        while True:
            result = session.get(url, params=params, timeout=8)
            result.raise_for_status()
            data = result.json()
            for event in data.get("items", []):
                if (
                    event.get("id") == exclude
                    or event.get("transparency") == "transparent"
                    or event.get("status") == "cancelled"
                ):
                    continue

                def instant(field, event=event, data=data):
                    value = event[field]
                    if "dateTime" in value:
                        return datetime.fromisoformat(value["dateTime"])
                    return datetime.fromisoformat(value["date"]).replace(tzinfo=ZoneInfo(data["timeZone"]))

                busy.append((instant("start"), instant("end")))
            if not data.get("nextPageToken"):
                return busy
            params["pageToken"] = data["nextPageToken"]
    except Exception as error:
        raise HTTPException(503, "Calendar availability could not be verified. Try again later.") from error


def sync_google(item):
    session, base = google_session(item["workspace"])
    url = base + "/" + item["_id"]
    updates = "all" if os.getenv("BOOKING_SEND", "").lower() == "true" else "none"
    if item["status"] in ("cancelled", "pending"):
        result = session.delete(url, params={"sendUpdates": updates}, timeout=10)
        if result.status_code not in (404, 410):
            result.raise_for_status()
        return {}
    data = {
        "summary": item["title"],
        "start": {"dateTime": item["start"]},
        "end": {"dateTime": item["end"]},
        "location": item.get("meeting") or item.get("location", ""),
        "attendees": [{"email": address} for address in {item["host"], item["email"]} if address],
    }
    meet = item["mode"] == "online" and item["video"] == "google"
    params = {"conferenceDataVersion": 1, "sendUpdates": updates}
    previous = session.get(url, timeout=8)
    if previous.status_code == 404:
        if meet:
            data["conferenceData"] = {
                "createRequest": {"requestId": item["_id"], "conferenceSolutionKey": {"type": "hangoutsMeet"}}
            }
        result = session.post(base, params=params, json={"id": item["_id"], **data}, timeout=10)
    else:
        previous.raise_for_status()
        result = session.patch(url, params=params, json=data, timeout=10)
    result.raise_for_status()
    event = result.json()
    if meet and not event.get("hangoutLink"):
        raise RuntimeError("Conference is not ready")
    return {"google_event": event.get("htmlLink", ""), **({"meeting": event["hangoutLink"]} if meet else {})}


def jobs_for(item):
    if item["status"] in ("completed", "no_show"):
        return []
    jobs = []

    def add(kind, due):
        jobs.append({"kind": kind, "due": due.isoformat(), "state": "queued", "attempts": 0})

    if item["calendar"] and item["status"] != "pending":
        add("calendar", now())
    for recipient in ("host", "customer", "sms"):
        if recipient == "sms" and not (item["sms"] and item["phone"]):
            continue
        if recipient == "customer" and not item["email"]:
            continue
        add(recipient, now())
        reminder = datetime.fromisoformat(item["start"]) - timedelta(minutes=item["reminder"])
        if item["reminder"] and reminder > now() and item["status"] == "confirmed":
            add(recipient + "_reminder", reminder)
    return jobs


def message(item, kind):
    role = "staff" if kind.startswith("host") else "customer"
    time = datetime.fromisoformat(item["start"]).astimezone(ZoneInfo(item["timezone"]))
    title = "Reminder" if kind.endswith("_reminder") else item["status"].title()
    parts = [
        item["brand"],
        f"{title} · {item['title']}",
        time.strftime("%a %d %b %Y, %H:%M %Z"),
        f"{item['quantity']} × {item['resource']}",
    ]
    if role == "staff":
        parts.append(item["name"])
    if item["status"] == "confirmed":
        parts.append(item.get("meeting") or item.get("location"))
    parts.append(links(item)[role])
    return "\n".join(x for x in parts if x)


def deliver(item, job):
    kind = job["kind"]
    if kind == "calendar":
        return sync_google(item)
    text = message(item, kind)
    if kind.startswith("sms"):
        if os.getenv("BOOKING_SEND", "").lower() != "true":
            return None
        from twilio.rest import Client

        cfg = twilio_config(item["workspace"])
        if not cfg.get("sms"):
            return None
        Client(cfg["account_sid"], cfg["auth_token"]).messages.create(
            from_=cfg["sms"], to=item["phone"], body=text
        )
    else:
        recipient = item["host"] if kind.startswith("host") else item["email"]
        if not send_mail(item["workspace"], recipient, "Booking update · " + item["title"].splitlines()[0], text):
            return None
    return {}


def process_one():
    collection = db().bookings
    instant = now()
    # Sort jobs by insertion order. Calendar must finish before confirmations leave the queue.
    lease = uid()
    item = collection.find_one_and_update(
        {
            "jobs": {"$elemMatch": {"state": "queued", "due": {"$lte": instant.isoformat()}}},
            "$or": [{"lease_until": {"$exists": False}}, {"lease_until": {"$lt": instant.isoformat()}}],
        },
        {"$set": {"lease": lease, "lease_until": (instant + timedelta(minutes=2)).isoformat()}},
        return_document=ReturnDocument.AFTER,
    )
    if not item:
        return False
    jobs = item["jobs"]
    job = next(j for j in jobs if j["state"] == "queued" and j["due"] <= instant.isoformat())
    changes = {}
    try:
        if job["kind"].endswith("_reminder") and item["start"] <= instant.isoformat():
            job["state"] = "expired"
        else:
            result = deliver(item, job)
            job["state"] = "sent" if result is not None else "preview"
            if result is not None and local_mail() and job["kind"].startswith(("host", "customer")):
                job["state"] = "captured"
            changes.update(result or {})
    except Exception as exc:  # noqa: BLE001 - isolate provider SDK failures and retry the leased job
        log.warning("Booking job %s failed (%s)", job["kind"], type(exc).__name__)
        job["attempts"] += 1
        job["due"] = (instant + timedelta(seconds=30 * 2 ** job["attempts"])).isoformat()
        if job["attempts"] >= 5:
            job["state"] = "failed"
        if job["kind"] == "calendar":
            for other in jobs[1:]:
                if job["state"] == "failed":
                    other["state"] = "blocked"
                else:
                    other["due"] = max(other["due"], job["due"])
    collection.update_one(
        {"_id": item["_id"], "version": item["version"], "lease": lease},
        {"$set": {"jobs": jobs, **changes}, "$unset": {"lease": "", "lease_until": ""}},
    )
    return True


async def run_worker():
    while True:
        try:
            if await asyncio.to_thread(process_one):
                continue
        except Exception as error:  # noqa: BLE001 - keep this long-lived worker alive across outages
            log.warning("Booking queue unavailable (%s)", type(error).__name__)
        await asyncio.sleep(4)
