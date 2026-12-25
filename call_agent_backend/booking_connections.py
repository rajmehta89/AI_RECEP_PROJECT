"""Booking provider credentials are scoped by workspace and never returned to a browser."""

import json
import os
import secrets
from datetime import timedelta
from typing import Literal
from urllib.parse import quote, urlencode

import requests
from auth_service import require_permission
from booking_engine import ORIGIN, Model, db, now
from email_service import email_service
from fastapi import APIRouter, Depends, HTTPException
from pydantic import Field, SecretStr
from secret_store import decrypt_secret, encrypt_secret

router = APIRouter(prefix="/api/bookings/connections", tags=["Booking connections"])
manager = Depends(require_permission("manage_workspace"))
CALLBACK = ORIGIN + "/bookings/configuration"
TOKEN_URL = "https://oauth2.googleapis.com/token"
SCOPE = "https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.calendarlist.readonly"


def workspace(user):
    return str(user.get("workspace_id") or "default")


def seal(data):
    return encrypt_secret(json.dumps(data))


def unseal(blob):
    return json.loads(decrypt_secret(blob) or "{}")


def saved(ws, provider):
    doc = db().booking_connections.find_one({"_id": ws}, {provider: 1}) or {}
    return unseal(doc[provider]) if doc.get(provider) else {}


def google_config(ws):
    result = saved(ws, "google")
    if not result and ws == os.getenv("BOOKING_GOOGLE_WORKSPACE"):
        result = {
            k.lower(): os.getenv("BOOKING_GOOGLE_" + k, "")
            for k in ("CLIENT_ID", "CLIENT_SECRET", "REFRESH_TOKEN", "CALENDAR_ID")
        }
    return (
        result
        if all(result.get(k) for k in ("client_id", "client_secret", "refresh_token", "calendar_id"))
        else {}
    )


def twilio_config(ws):
    cfg = saved(ws, "twilio")
    if cfg:
        return cfg
    if ws != os.getenv("INBOUND_WORKSPACE_ID"):
        return {}
    return {
        "account_sid": os.getenv("TWILIO_ACCOUNT_SID"),
        "auth_token": os.getenv("TWILIO_AUTH_TOKEN"),
        "sms": os.getenv("TWILIO_SMS_FROM") or os.getenv("TWILIO_PHONE_NUMBER"),
        "whatsapp": os.getenv("TWILIO_WHATSAPP_NUMBER", "").removeprefix("whatsapp:"),
    }


def block_calendar_change(ws):
    if db().bookings.find_one(
        {"workspace": ws, "calendar": True, "active": True, "end": {"$gt": now().isoformat()}}
    ):
        raise HTTPException(409, "Move or cancel upcoming Google Calendar bookings before changing calendars.")


@router.get("")
def status(user=manager):
    ws = workspace(user)
    google = google_config(ws)
    twilio = twilio_config(ws)
    doc = db().booking_connections.find_one({"_id": ws}) or {}
    mail = saved(ws, "smtp")
    return {
        "server_mail": email_service.configured,
        "local_mail": os.getenv("BOOKING_LOCAL_MAIL", "").lower() == "true",
        "sender": mail.get("sender"),
        "mail_provider": mail.get("provider"),
        "inbound_address": doc.get("inbound_address"),
        "redirect": CALLBACK,
        "calendar": google.get("calendar_id", ""),
        "meet": google.get("meet"),
        "google_saved": bool(doc.get("google")),
        "twilio_saved": bool(doc.get("twilio")),
        "sms": twilio.get("sms"),
        "whatsapp": twilio.get("whatsapp"),
        "route": doc.get("route", ""),
        "sending": os.getenv("BOOKING_SEND", "").lower() == "true",
        "app_ready": bool(os.getenv("BOOKING_GOOGLE_CLIENT_ID") and os.getenv("BOOKING_GOOGLE_CLIENT_SECRET")),
    }


class GoogleStart(Model):
    client_id: str = Field(default="", max_length=512)
    client_secret: SecretStr = SecretStr("")
    calendar_id: str = Field(default="primary", min_length=1, max_length=320)


@router.post("/google/start")
def start(data: GoogleStart, user=manager):
    ws = workspace(user)
    block_calendar_change(ws)
    client = data.client_id or os.getenv("BOOKING_GOOGLE_CLIENT_ID", "")
    secret = data.client_secret.get_secret_value().strip() or os.getenv("BOOKING_GOOGLE_CLIENT_SECRET", "")
    if not client or not secret or not client.endswith(".apps.googleusercontent.com"):
        raise HTTPException(422, "Enter the Google web application's client ID and secret.")
    if bool(data.client_id) != bool(data.client_secret.get_secret_value().strip()):
        raise HTTPException(422, "Provide both Google app credentials or use the server configuration.")
    state = secrets.token_urlsafe(36)
    db().booking_events.insert_one(
        {
            "_id": "oauth:" + state,
            "workspace": ws,
            "user": str(user["_id"]),
            "expires": now() + timedelta(minutes=10),
            "app": seal(dict(client_id=client, client_secret=secret, calendar_id=data.calendar_id)),
        }
    )
    return {
        "url": "https://accounts.google.com/o/oauth2/v2/auth?"
        + urlencode(
            {
                "client_id": client,
                "redirect_uri": CALLBACK,
                "response_type": "code",
                "scope": SCOPE,
                "access_type": "offline",
                "prompt": "consent",
                "state": state,
            }
        )
    }


class OAuthResult(Model):
    state: str = Field(min_length=32, max_length=120)
    code: SecretStr


@router.post("/google/finish")
def finish(data: OAuthResult, user=manager):
    ws = workspace(user)
    pending = db().booking_events.find_one_and_delete(
        {"_id": "oauth:" + data.state, "workspace": ws, "user": str(user["_id"]), "expires": {"$gt": now()}}
    )
    if not pending:
        raise HTTPException(400, "Google sign-in has expired. Start a new connection.")
    block_calendar_change(ws)
    app = unseal(pending["app"])
    try:
        token = requests.post(
            TOKEN_URL,
            data={
                "client_id": app["client_id"],
                "client_secret": app["client_secret"],
                "code": data.code.get_secret_value(),
                "redirect_uri": CALLBACK,
                "grant_type": "authorization_code",
            },
            timeout=10,
        )
        token.raise_for_status()
        result = token.json()
        cal = requests.get(
            "https://www.googleapis.com/calendar/v3/users/me/calendarList/" + quote(app["calendar_id"], safe=""),
            headers={"Authorization": "Bearer " + result["access_token"]},
            timeout=10,
        )
        cal.raise_for_status()
        entry = cal.json()
        if entry.get("accessRole") not in ("owner", "writer"):
            raise HTTPException(403, "Choose a calendar you have permission to edit.")
        app.update(
            refresh_token=result["refresh_token"],
            calendar_id=entry["id"],
            meet="hangoutsMeet" in entry.get("conferenceProperties", {}).get("allowedConferenceSolutionTypes", []),
        )
    except (KeyError, ValueError, requests.RequestException) as error:
        raise HTTPException(
            400, "Google could not verify this calendar. Check the app, redirect URI and calendar permissions."
        ) from error
    db().booking_connections.update_one({"_id": ws}, {"$set": {"google": seal(app)}}, upsert=True)
    return status(user)


class TwilioSetup(Model):
    account_sid: str = Field(pattern="^AC[0-9a-fA-F]{32}$")
    auth_token: SecretStr
    sms: str = Field(default="", pattern=r"^(?:\+[1-9][0-9]{6,14})?$")
    whatsapp: str = Field(default="", pattern=r"^(?:\+[1-9][0-9]{6,14})?$")


@router.put("/twilio")
def configure_twilio(data: TwilioSetup, user=manager):
    ws = workspace(user)
    secret = data.auth_token.get_secret_value().strip()
    if not secret or not (data.sms or data.whatsapp):
        raise HTTPException(422, "Provide an auth token and at least one sender number with country code.")
    try:
        result = requests.get(
            "https://api.twilio.com/2010-04-01/Accounts/" + data.account_sid + ".json",
            auth=(data.account_sid, secret),
            timeout=8,
            allow_redirects=False,
        )
        if result.status_code != 200 or result.json().get("sid") != data.account_sid:
            raise HTTPException(422, "Twilio could not verify the account credentials.")
    except (requests.RequestException, ValueError) as error:
        raise HTTPException(503, "Could not reach Twilio to check the account.") from error
    cfg = {**data.model_dump(exclude={"auth_token"}), "auth_token": secret}
    db().booking_connections.update_one(
        {"_id": ws}, {"$set": {"twilio": seal(cfg), "route": secrets.token_urlsafe(24)}}, upsert=True
    )
    return status(user)


@router.delete("/{provider}")
def disconnect(provider: Literal["google", "twilio", "smtp", "inbound"], user=manager):
    ws = workspace(user)
    if provider == "google":
        block_calendar_change(ws)
    fields = {provider: ""}
    if provider == "twilio":
        fields["route"] = ""
    if provider == "inbound":
        fields.update(mail_route="", inbound_address="")
    db().booking_connections.update_one({"_id": ws}, {"$unset": fields})
    return status(user)
