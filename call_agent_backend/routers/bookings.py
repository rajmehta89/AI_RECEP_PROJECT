"""Staff, public scheduling and private customer self-service endpoints."""

import asyncio
import hashlib
import os
from datetime import date, datetime, timedelta
from typing import Literal

from auth_service import has_permission, require_permission
from booking_channels import ChannelPolicy, ChatMessage, Preview, overview, policy
from booking_connections import google_config, twilio_config
from booking_delivery import google_ready, message, run_worker
from booking_engine import (
    Model,
    Reservation,
    Service,
    assign,
    check_token,
    choices,
    db,
    indexes,
    now,
    persist,
    public_service,
    reserve,
    service_by_id,
    uid,
    view,
)
from booking_mail import local_mail
from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request
from pydantic import Field
from pymongo.errors import DuplicateKeyError

router = APIRouter(prefix="/api/bookings", tags=["Bookings"])
staff = Depends(require_permission("handle_conversations"))
manager = Depends(require_permission("manage_workspace"))


async def start_worker(app):
    from mongo_client import mongo_client

    async def connect():
        while not await asyncio.to_thread(mongo_client.is_connected):
            await asyncio.sleep(10)
        await asyncio.to_thread(indexes)
        await run_worker()

    if await asyncio.to_thread(mongo_client.is_connected):
        await asyncio.to_thread(indexes)
        app.state.booking_task = asyncio.create_task(run_worker())
    else:
        app.state.booking_task = asyncio.create_task(connect())


def workspace(user):
    return str(user.get("workspace_id") or "default")


def scope(user):
    query = {"workspace": workspace(user)}
    if not has_permission(user, "manage_workspace"):
        query["host"] = user["email"]
    return query


def limit(request: Request):
    stamp = now()
    ip = request.client.host if request.client else "unknown"
    key = hashlib.sha256(f"{ip}:{stamp:%Y%m%d%H%M}".encode()).hexdigest()
    hits = db().booking_limits.find_one_and_update(
        {"_id": key}, {"$inc": {"hits": 1}, "$setOnInsert": {"expires": stamp + timedelta(minutes=2)}}, upsert=True
    )
    if hits and hits["hits"] >= 90:
        raise HTTPException(429, "Too many requests. Please wait a minute.")


@router.get("/services")
def services(user=staff):
    ws = workspace(user)
    admin = has_permission(user, "manage_workspace")
    items = list(db().booking_services.find({"workspace": ws}).sort("name", 1))
    web_enabled = policy(ws)["web"] if not admin else False
    google = google_config(ws)
    defaults = (db().booking_config.find_one({"_id": ws}) or {}).get("defaults") if admin else None
    return {
        "defaults": defaults,
        "services": items
        if admin
        else [public_service(x, web_enabled) | {"public": x["public"], "enabled": x["enabled"]} for x in items],
        "admin": admin,
        "email": user["email"],
        "google": bool(google),
        "meet": google.get("meet") is not False and bool(google),
        "brand": user.get("workspace_name", ""),
        "local_mail": local_mail(),
        "sending": os.getenv("BOOKING_SEND", "").lower() == "true",
    }


@router.get("/configuration")
def configuration(user=manager):
    from booking_engine import ORIGIN
    from email_service import email_service

    ws = workspace(user)
    config = db().booking_config.find_one({"_id": ws}) or {}
    google = google_config(ws)
    twilio = twilio_config(ws)
    return {
        "settings": config.get("defaults"),
        "meet": google.get("meet") is not False and bool(google),
        "email": user["email"],
        "brand": user.get("workspace_name", ""),
        "providers": {
            "Google Calendar and Meet": bool(google),
            "Email": email_service.configured
            or bool(db().booking_connections.find_one({"_id": ws, "smtp": {"$exists": True}}, {"_id": 1})),
            "Twilio SMS": bool(twilio.get("sms")),
            "WhatsApp": bool(twilio.get("whatsapp")),
            "Language model": bool(os.getenv("OPENAI_API_KEY") or os.getenv("OPENROUTER_API_KEY")),
        },
        "local_mail": local_mail(),
        "sending": os.getenv("BOOKING_SEND", "").lower() == "true",
        "origin": ORIGIN,
    }


@router.put("/configuration")
def configure(payload: Service, user=manager):
    ws = workspace(user)
    if payload.mode == "online" and payload.video == "google" and google_config(ws).get("meet") is False:
        raise HTTPException(422, "This calendar does not allow Google Meet conferences.")
    if payload.calendar and not google_ready(ws):
        raise HTTPException(422, "Connect Google Calendar before enabling sync")
    defaults = payload.model_dump(mode="json")
    db().booking_config.update_one(
        {"_id": ws}, {"$set": {"defaults": defaults, "updated": now(), "by": str(user["_id"])}}, upsert=True
    )
    return defaults


@router.post("/services")
@router.put("/services/{key}")
def save_service(payload: Service, key: str = "", user=manager):
    ws = workspace(user)
    if payload.mode == "online" and payload.video == "google" and google_config(ws).get("meet") is False:
        raise HTTPException(422, "This calendar does not allow Google Meet conferences.")
    if payload.calendar and not google_ready(ws):
        raise HTTPException(422, "Connect Google Calendar before enabling sync")
    if key:
        before = service_by_id(key, ws)
        if db().bookings.find_one(
            {"workspace": ws, "service": key, "active": True, "start": {"$gt": now().isoformat()}}
        ) and any(
            before[field] != getattr(payload, field)
            for field in ("mode", "duration", "resources", "capacity", "calendar", "timezone", "video")
        ):
            raise HTTPException(409, "Create a new service for these changes while future bookings are active.")
    else:
        key = uid()
    for other in db().booking_services.find({"workspace": ws, "_id": {"$ne": key}}):
        common = {x.casefold() for x in payload.resources} & {x.casefold() for x in other["resources"]}
        if common and other["capacity"] != payload.capacity:
            raise HTTPException(409, "Shared resources must have the same capacity across services.")
        if payload.calendar and other["calendar"] and not common:
            raise HTTPException(409, "Use the same resource for services on this calendar.")
    data = {**payload.model_dump(mode="json"), "workspace": ws, "_id": key, "revision": uid()}
    db().booking_services.replace_one({"_id": key, "workspace": ws}, data, upsert=True)
    return data


@router.get("/public/{key}", dependencies=[Depends(limit)])
def public_page(key: str):
    return public_service(service_by_id(key, public=True))


@router.get("/public/{key}/slots", dependencies=[Depends(limit)])
def public_slots(key: str, day: date, quantity: int = 1, resource: str = ""):
    return choices(service_by_id(key, public=True), day, quantity, resource)


@router.get("/services/{key}/slots")
def staff_slots(key: str, day: date, quantity: int = 1, resource: str = "", exclude: str = "", user=staff):
    if exclude and not db().bookings.find_one({**scope(user), "_id": exclude, "service": key}):
        raise HTTPException(404, "Booking unavailable")
    return choices(service_by_id(key, workspace(user)), day, quantity, resource, exclude or None)


@router.post("/public", dependencies=[Depends(limit)])
def book_public(payload: Reservation):
    s = service_by_id(payload.service, public=True)
    return view(reserve(s, payload, "public"))


@router.post("")
def book_staff(payload: Reservation, user=staff):
    s = service_by_id(payload.service, workspace(user))
    if "host" in scope(user):
        allowed = [r for r in s["resources"] if s["hosts"].get(r, s["host"]) == user["email"]]
        if (payload.resource and payload.resource not in allowed) or not allowed:
            raise HTTPException(403, "Only assigned hosts can book this resource")
        s["resources"] = allowed
    return view(reserve(s, payload, "staff", str(user["_id"])), True)


@router.get("")
def list_bookings(
    start: datetime | None = None,
    end: datetime | None = None,
    service: str = "",
    status: str = "",
    skip: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=500),
    user=staff,
):
    from booking_engine import UTC

    query = scope(user)
    for op, value in (("$gte", start), ("$lt", end)):
        if value:
            if not value.tzinfo:
                raise HTTPException(422, "Provide a timezone")
            query.setdefault("start", {})[op] = value.astimezone(UTC).isoformat()
    if service:
        query["service"] = service
    if status:
        query["status"] = status
    rows = db().bookings.find(query).sort([("start", 1), ("_id", 1)]).skip(skip).limit(limit)
    counts = {
        row["_id"]: row["count"]
        for row in db().bookings.aggregate(
            [{"$match": query}, {"$group": {"_id": "$status", "count": {"$sum": 1}}}]
        )
    }
    return {"items": [view(x, True) for x in rows], "counts": counts}


def get_item(key, user=None, token=""):
    item = db().bookings.find_one({"_id": key, **(scope(user) if user else {})})
    if not user:
        check_token(item, token)
    if not item:
        raise HTTPException(404, "Booking unavailable")
    return item


def pending_review(key, token):
    state = db().booking_dialogs.find_one(
        {"review_key": token, "service": key, "expires": {"$gt": now()}, "proposal": {"$exists": True}}
    )
    if not state or not token:
        raise HTTPException(404, "This review link expired or the details changed. Request a new time.")
    service = service_by_id(key, state["workspace"], public=True)
    if not service["voice"] or not policy(state["workspace"])[state["review_channel"]]:
        raise HTTPException(409, "This channel is paused. Choose a time on the booking page.")
    if state["service_revision"] != service["revision"]:
        raise HTTPException(409, "The service changed. Choose a new time before confirming.")
    return state, service


@router.get("/public/{key}/review", dependencies=[Depends(limit)])
def review_proposal(key: str, x_booking_token: str = Header()):
    state, service = pending_review(key, x_booking_token)
    return {"summary": state["summary"], "service": public_service(service), "expires": state["expires"]}


@router.post("/public/{key}/review", dependencies=[Depends(limit)])
def confirm_proposal(key: str, x_booking_token: str = Header()):
    state, service = pending_review(key, x_booking_token)
    # The request ID in the proposal makes concurrent clicks and client retries idempotent.
    item = reserve(service, Reservation(**state["proposal"]), state["review_channel"], state["review_session"])
    db().booking_dialogs.update_one({"_id": state["_id"], "review_key": x_booking_token}, {"$set": {"done": True}})
    return view(item)


@router.get("/manage/{key}", dependencies=[Depends(limit)])
def customer(key: str, x_booking_token: str = Header()):
    item = get_item(key, token=x_booking_token)
    return {"booking": view(item), "service": public_service(service_by_id(item["service"], item["workspace"]))}


@router.get("/manage/{key}/slots", dependencies=[Depends(limit)])
def customer_slots(key: str, day: date, x_booking_token: str = Header()):
    item = get_item(key, token=x_booking_token)
    return choices(service_by_id(item["service"], item["workspace"]), day, item["quantity"], exclude=key)


@router.get("/item/{key}")
def details(key: str, user=staff):
    item = get_item(key, user)
    return {
        **view(item, True),
        "customer_preview": message(item, "customer"),
        "staff_preview": message(item, "host"),
    }


class Change(Model):
    action: Literal["approve", "cancel", "reschedule", "complete", "no_show", "payment", "retry"]
    version: int
    start: datetime | None = None
    resource: str = ""
    paid: float = Field(default=0, ge=0, allow_inf_nan=False)


def change(old, action, user=None):
    item = dict(old)
    op = action.action
    if old["version"] != action.version or old.get("lease_until", "") > now().isoformat():
        raise HTTPException(409, "This booking is being updated. Check the latest details and try again.")
    start = datetime.fromisoformat(old["start"])
    if not user and (op not in ("cancel", "reschedule") or start <= now() + timedelta(minutes=old["cutoff"])):
        raise HTTPException(403, "The self-service window has closed. Contact the team.")
    history = {
        "at": now().isoformat(),
        "action": op,
        "actor": str(user["_id"]) if user else "customer",
        "previous": old["start"],
        "resource": old["resource"],
    }
    if op in ("payment", "retry"):
        if op == "payment":
            if not has_permission(user, "manage_workspace") or action.paid > old["price"] * old["quantity"]:
                raise HTTPException(403, "Invalid payment or insufficient permission")
            fields = {"paid": action.paid}
            history["amount"] = action.paid
        else:
            for job in item["jobs"]:
                if job["state"] in ("blocked", "failed", "preview"):
                    job.update(state="queued", attempts=0, due=now().isoformat())
            fields = {"jobs": item["jobs"]}
        if (
            not db()
            .bookings.update_one(
                {"_id": old["_id"], "version": old["version"], "lease": {"$exists": False}},
                {"$set": fields, "$push": {"history": history}, "$inc": {"version": 1}},
            )
            .matched_count
        ):
            raise HTTPException(409, "This booking changed. Reopen it to see the latest details.")
        return get_item(old["_id"], user)
    if not old["active"]:
        raise HTTPException(409, "This booking is already closed")
    if op == "approve" and old["status"] == "pending" and start > now():
        if old["calendar"]:
            from booking_delivery import calendar_busy

            s = service_by_id(old["service"], old["workspace"])
            if calendar_busy(s, start, datetime.fromisoformat(old["blocked_until"]), old["_id"]):
                raise HTTPException(409, "Google Calendar is now busy. Choose another time.")
        item["status"] = "confirmed"
    elif op == "cancel":
        item["status"] = "cancelled"
    elif op in ("complete", "no_show") and old["status"] == "confirmed" and start <= now():
        item["status"] = "completed" if op == "complete" else "no_show"
    elif op == "reschedule" and action.start and action.start.tzinfo:
        s = service_by_id(old["service"], old["workspace"])
        action_data = action.model_dump() | {"quantity": old["quantity"]}
        from types import SimpleNamespace

        item.update(assign(s, SimpleNamespace(**action_data), old))
        if user and "host" in scope(user) and item["host"] != user["email"]:
            raise HTTPException(403, "Only a manager can reassign this booking")
        if s["approval"] and not user and old["status"] == "confirmed":
            raise HTTPException(403, "Contact the team to move an approved appointment.")
    else:
        raise HTTPException(409, "Action unavailable for this booking")
    item["history"] = [*old["history"], history]
    item.pop("lease", None)
    item.pop("lease_until", None)
    try:
        return persist(item, old)
    except DuplicateKeyError:
        raise HTTPException(409, "That slot has been taken. Your original time is unchanged.")


@router.patch("/manage/{key}", dependencies=[Depends(limit)])
def customer_change(key: str, payload: Change, x_booking_token: str = Header()):
    return view(change(get_item(key, token=x_booking_token), payload))


@router.patch("/item/{key}")
def staff_change(key: str, payload: Change, user=staff):
    return view(change(get_item(key, user), payload, user), True)


class Turn(Model):
    session: str = Field(min_length=16, max_length=100, pattern="^[a-zA-Z0-9_-]+$")
    channel: Literal["assistant", "sms", "whatsapp", "email", "web"] = "assistant"
    text: str = Field(min_length=1, max_length=2500)
    confirm: bool = False
    event: str = Field(default="", max_length=120)


@router.post("/conversation")
def conversation(payload: Turn, user=manager):
    from booking_dialog import turn

    if payload.channel != "assistant" and not policy(workspace(user))[payload.channel]:
        raise HTTPException(409, "This booking channel is paused")
    return turn(
        workspace(user),
        payload.channel,
        str(user["_id"]) + "/" + payload.session,
        payload.text,
        explicit=payload.confirm,
        event=payload.event,
        automation=payload.channel != "assistant",
    )


@router.get("/channels")
def channels(user=manager):
    return overview(workspace(user))


@router.put("/channels")
def configure_channels(payload: ChannelPolicy, user=manager):
    ws = workspace(user)
    db().booking_config.update_one(
        {"_id": ws},
        {"$set": {"channels": payload.model_dump(), "channels_updated": now(), "channels_by": str(user["_id"])}},
        upsert=True,
    )
    return overview(ws)


@router.post("/channels/preview")
def preview_channel(payload: Preview, user=manager):
    from booking_dialog import turn

    sms = payload.channel in {"sms", "whatsapp"}
    result = turn(
        workspace(user),
        payload.channel,
        str(user["_id"]) + "/" + payload.session,
        payload.text,
        "+12025550125" if sms else "",
        explicit=payload.confirm,
        event=payload.event,
        preview=True,
    )
    return result or {"intent": "other", "reply": "No booking action. This message stays in the conversation."}


@router.post("/public/{key}/chat", dependencies=[Depends(limit)])
def public_chat(key: str, payload: ChatMessage):
    from booking_dialog import turn

    s = service_by_id(key, public=True)
    if not s.get("voice") or not policy(s["workspace"])["web"]:
        raise HTTPException(409, "Chat is unavailable. Please use the booking form.")
    result = turn(
        s["workspace"],
        "web",
        payload.session,
        payload.text,
        explicit=payload.confirm,
        event=payload.event,
        service_id=key,
        public=True,
    )
    if result.get("booking"):
        item = db().bookings.find_one(
            {
                "_id": result["booking"],
                "workspace": s["workspace"],
                "source": "web",
                "source_id": payload.session,
                "service": key,
            }
        )
        if not item:
            raise HTTPException(404, "Booking unavailable")
        result["booking"] = view(item)
    return result or {
        "intent": "other",
        "reply": "I can help you schedule this service. Would you like an appointment?",
    }
