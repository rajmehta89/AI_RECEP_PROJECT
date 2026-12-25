"""Channel-independent scheduling. One atomic MongoDB write reserves every seat and time slice."""

import hashlib
import hmac
import os
import secrets
from datetime import UTC, date, datetime, timedelta
from typing import Literal
from urllib.parse import urlparse
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import HTTPException
from mongo_client import mongo_client
from pydantic import (
    BaseModel,
    ConfigDict,
    EmailStr,
    Field,
    model_validator,
)
from pymongo.errors import DuplicateKeyError

ACTIVE = ("pending", "confirmed")
ORIGIN = os.getenv("FRONTEND_ORIGIN", "http://localhost:3011").rstrip("/")


def now():
    return datetime.now(UTC)


def uid():
    return secrets.token_hex(16)


def db():
    if not mongo_client.is_connected():
        raise HTTPException(503, "Booking storage unavailable")
    return mongo_client.db


def indexes():
    data = db()
    data.booking_services.create_index([("workspace", 1), ("enabled", 1)])
    b = data.bookings
    # Multikey uniqueness applies between documents, including across processes.
    b.create_index(
        [("workspace", 1), ("claims", 1)], unique=True, partialFilterExpression={"claims.0": {"$exists": True}}
    )
    b.create_index([("workspace", 1), ("request", 1)], unique=True)
    b.create_index([("workspace", 1), ("start", 1)])
    b.create_index([("workspace", 1), ("status", 1), ("start", 1), ("_id", 1)])
    b.create_index([("workspace", 1), ("created", 1), ("source", 1)])
    data.booking_connections.create_index("route", unique=True, sparse=True)
    b.create_index(
        [("workspace", 1), ("contact", 1), ("start", 1)], unique=True, partialFilterExpression={"active": True}
    )
    b.create_index("jobs.due")
    data.intent_dialogs.create_index("expires", expireAfterSeconds=0)
    data.intent_requests.create_index([("workspace", 1), ("status", 1), ("created", -1), ("_id", -1)])
    data.intent_requests.create_index([("workspace", 1), ("assigned", 1), ("status", 1), ("created", -1), ("_id", -1)])
    data.booking_dialogs.create_index("expires", expireAfterSeconds=0)
    data.booking_dialogs.create_index("review_key", unique=True, sparse=True)
    data.booking_connections.create_index("mail_route", unique=True, sparse=True)
    data.booking_events.create_index("expires", expireAfterSeconds=0)
    data.booking_limits.create_index("expires", expireAfterSeconds=0)


class Model(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")


class Service(Model):
    name: str = Field(min_length=2, max_length=90)
    brand: str = Field(default="", max_length=80)
    description: str = Field(default="", max_length=500)
    mode: Literal["in_person", "online", "phone", "other"] = "in_person"
    location: str = Field(default="", max_length=400)
    video: Literal["jitsi", "custom", "google"] = "jitsi"
    timezone: str = "Asia/Kolkata"
    duration: int = Field(default=30, ge=5, le=1440, multiple_of=5)
    interval: int = Field(default=30, ge=5, le=1440, multiple_of=5)
    buffer: int = Field(default=0, ge=0, le=180, multiple_of=5)
    notice: int = Field(default=30, ge=0, le=43200)
    horizon: int = Field(default=60, ge=1, le=365)
    cutoff: int = Field(default=60, ge=0, le=43200)
    # ISO weekday (1 = Monday), with independent opening periods and gaps for breaks.
    hours: dict[str, list[str]] = Field(default_factory=lambda: {str(i): ["09:00-17:00"] for i in range(1, 6)})
    holidays: list[date] = Field(default_factory=list, max_length=365)
    resources: list[str] = Field(default_factory=lambda: ["Team"], min_length=1, max_length=50)
    capacity: int = Field(default=1, ge=1, le=100)
    host: EmailStr
    hosts: dict[str, EmailStr] = Field(default_factory=dict)
    questions: list[str] = Field(default_factory=list, max_length=10)
    currency: str = Field(default="INR", pattern="^[A-Z]{3}$")
    price: float = Field(default=0, ge=0, le=10000000, allow_inf_nan=False)
    deposit: float = Field(default=0, ge=0, le=10000000, allow_inf_nan=False)
    approval: bool = False
    enabled: bool = True
    public: bool = True
    voice: bool = False
    reminder: int = Field(default=60, ge=0, le=10080)
    calendar: bool = False
    policy: str = Field(default="", max_length=500)

    @model_validator(mode="after")
    def validate_rules(self):
        try:
            ZoneInfo(self.timezone)
            if not any(self.hours.values()):
                raise ValueError
            for weekday, periods in self.hours.items():
                if weekday not in list("1234567") or len(periods) > 8:
                    raise ValueError
                last = -1
                for period in periods:
                    a, b = period.split("-")
                    start, end = minute(a), minute(b)
                    if start < last or end <= start or start % 5 or end % 5:
                        raise ValueError
                    last = end
        except (ValueError, ZoneInfoNotFoundError, TypeError):
            raise ValueError("Use a valid time zone and ordered, non-overlapping hours in 5-minute increments")
        for items in (self.resources, self.questions):
            if any(not x or len(x) > 100 or "\n" in x for x in items) or len({x.casefold() for x in items}) != len(
                items
            ):
                raise ValueError("Use unique, nonempty resource names and questions up to 100 characters")
        if self.hosts.keys() - set(self.resources):
            raise ValueError("Every host must belong to a listed resource")
        if self.deposit > self.price:
            raise ValueError("Deposit cannot exceed the price")
        if self.capacity * (self.duration + self.buffer) // 5 > 12000:
            raise ValueError("Reduce capacity or duration for this resource")
        if self.mode == "online" and self.video == "custom":
            url = urlparse(self.location)
            if url.scheme != "https" or not url.hostname:
                raise ValueError("Enter an HTTPS meeting URL")
        if self.mode == "online" and self.video == "google" and not self.calendar:
            raise ValueError("Google Meet requires Google Calendar sync")
        if self.calendar and (self.capacity != 1 or len(self.resources) != 1):
            raise ValueError("Use one dedicated resource and capacity 1 per Google calendar")
        return self


def minute(value):
    if value == "24:00":
        return 1440
    parsed = datetime.strptime(value, "%H:%M")
    return parsed.hour * 60 + parsed.minute


class Reservation(Model):
    service: str = Field(pattern="^[a-f0-9]{32}$")
    start: datetime
    resource: str = Field(default="", max_length=100)
    quantity: int = Field(default=1, ge=1, le=100)
    name: str = Field(min_length=1, max_length=100)
    email: EmailStr | None = None
    phone: str = Field(default="", pattern=r"^(?:\+[1-9][0-9]{6,14})?$")
    answers: list[str] = Field(default_factory=list, max_length=10)
    request: str = Field(min_length=16, max_length=100, pattern=r"^[A-Za-z0-9_-]+$")
    confirmed: Literal[True]
    sms: bool = False

    @model_validator(mode="after")
    def validate_request(self):
        if not self.email and not self.phone:
            raise ValueError("Enter an email or international phone number")
        if not self.start.tzinfo or self.start.second or self.start.microsecond:
            raise ValueError("Choose an exact slot with a time zone")
        if any(not x or len(x) > 500 for x in self.answers):
            raise ValueError("Answer every required question in up to 500 characters")
        return self


def service_by_id(key, workspace=None, public=False):
    query = {"_id": key}
    if workspace is not None:
        query["workspace"] = workspace
    if public:
        query.update(public=True, enabled=True)
    service = db().booking_services.find_one(query)
    if not service:
        raise HTTPException(404, "This booking page is unavailable")
    return service


def public_service(s, web_enabled=None):
    from booking_channels import policy

    data = {
        k: s[k]
        for k in (
            "_id",
            "enabled",
            "name",
            "brand",
            "description",
            "mode",
            "timezone",
            "duration",
            "horizon",
            "resources",
            "capacity",
            "questions",
            "currency",
            "price",
            "deposit",
            "approval",
            "policy",
            "cutoff",
            "hours",
            "holidays",
        )
    }
    if s["mode"] == "in_person":
        data["location"] = s["location"]
    if web_enabled is None:
        web_enabled = policy(s["workspace"])["web"]
    data["chat"] = bool(s.get("voice") and s.get("public") and web_enabled)
    return data


def boundaries(s, day):
    zone = ZoneInfo(s["timezone"])
    local = datetime.combine(day, datetime.min.time(), zone)
    return local, local.astimezone(UTC), (local + timedelta(days=1)).astimezone(UTC)


def slots(s, day, quantity=1, resource="", exclude=None, exact=None):
    local, begin, end = boundaries(s, day)
    today = now().astimezone(local.tzinfo).date()
    if (
        not s["enabled"]
        or not 0 <= (day - today).days <= s["horizon"]
        or day.isoformat() in s["holidays"]
        or not 1 <= quantity <= s["capacity"]
    ):
        return []
    query = {
        "workspace": s["workspace"],
        "active": True,
        "start": {"$lt": end.isoformat()},
        "blocked_until": {"$gt": begin.isoformat()},
    }
    if exclude:
        query["_id"] = {"$ne": exclude}
    occupied = set()
    for item in db().bookings.find(query, {"claims": 1}):
        occupied.update(item["claims"])
    busy = []
    if s["calendar"]:
        from booking_delivery import calendar_busy

        busy = calendar_busy(s, begin, end, exclude)
    output = []
    earliest = now() + timedelta(minutes=s["notice"])
    for period in s["hours"].get(str(day.isoweekday()), []):
        a, b = map(minute, period.split("-"))
        for offset in range(a, b - s["duration"] + 1, s["interval"]):
            wall = local + timedelta(minutes=offset)
            start = wall.astimezone(UTC)
            finish = start + timedelta(minutes=s["duration"])
            stop = finish + timedelta(minutes=s["buffer"])
            if (exact and start != exact) or start < earliest or start.astimezone(local.tzinfo) != wall:
                continue
            if finish.astimezone(local.tzinfo) != wall + timedelta(minutes=s["duration"]):
                continue
            if any(start < until and stop > since for since, until in busy):
                continue
            for res in s["resources"]:
                if resource and res != resource:
                    continue
                seats = []
                free = 0
                for lane in range(s["capacity"]):
                    if not occupied and (not exact or free >= quantity):
                        free = s["capacity"]
                        break
                    claims = [
                        f"{res.casefold()}:{lane}:{tick}"
                        for tick in range(int(start.timestamp()) // 300, int(stop.timestamp()) // 300)
                    ]
                    if occupied.isdisjoint(claims):
                        free += 1
                        if exact and len(seats) < quantity:
                            seats.append(claims)
                if free >= quantity:
                    output.append(
                        {
                            "start": start.isoformat(),
                            "end": finish.isoformat(),
                            "resource": res,
                            "available": free,
                            "blocked_until": stop.isoformat(),
                            "claims": [key for seat in seats[:quantity] for key in seat],
                        }
                    )
    return output


def choices(s, day, quantity, resource="", exclude=None):
    return [
        {k: slot[k] for k in ("start", "end", "resource", "available")}
        for slot in slots(s, day, quantity, resource, exclude)
    ]


def manage_token(item):
    from auth_service import _secret

    return hmac.new(_secret(), ("booking:" + item["_id"]).encode(), hashlib.sha256).hexdigest()


def links(item):
    root = f"{ORIGIN}/reserve/{item['service']}"
    return {
        "customer": f"{root}#{item['_id']}.{manage_token(item)}",
        "staff": f"{ORIGIN}/bookings?id={item['_id']}",
    }


def check_token(item, token):
    if not item or not token.isascii() or not hmac.compare_digest(manage_token(item), token):
        raise HTTPException(404, "Invalid booking link")


def view(item, staff=False):
    data = {
        k: v
        for k, v in item.items()
        if k not in ("claims", "contact", "request", "fingerprint", "jobs", "workspace", "blocked_until", "active")
    }
    if staff:
        data["links"] = links(item)
        data["deliveries"] = [{k: j[k] for k in ("kind", "state", "due")} for j in item.get("jobs", [])]
    else:
        for key in ("host", "source", "source_id", "lead_id", "history", "calendar", "google_event", "paid"):
            data.pop(key, None)
        data["manage"] = links(item)["customer"]
    if item["status"] != "confirmed":
        data.pop("meeting", None)
    return data


def assign(s, payload, old=None):
    start = payload.start.astimezone(UTC)
    day = start.astimezone(ZoneInfo(s["timezone"])).date()
    options = slots(s, day, payload.quantity, payload.resource, old and old["_id"], start)
    if not options:
        raise HTTPException(409, "That time is no longer available. Choose another slot.")
    # Prefer the least occupied resource. Rotate ties to distribute independent bookings.
    best = max(x["available"] for x in options)
    chosen = secrets.choice([x for x in options if x["available"] == best])
    chosen.pop("available")
    chosen["host"] = s["hosts"].get(chosen["resource"], s["host"])
    return chosen


def persist(item, old=None):
    from booking_delivery import jobs_for

    item["active"] = item["status"] in ACTIVE
    if not item["active"]:
        item.pop("claims", None)
    item["version"] = (old or {}).get("version", 0) + 1
    item["jobs"] = jobs_for(item)
    if old:
        result = db().bookings.replace_one(
            {
                "_id": old["_id"],
                "version": old["version"],
                "$or": [{"lease": {"$exists": False}}, {"lease_until": {"$lt": now().isoformat()}}],
            },
            item,
        )
        if not result.matched_count:
            raise HTTPException(409, "This booking changed. Reopen it to review the latest details.")
    else:
        db().bookings.insert_one(item)
    return item


def reserve(s, p, source, source_id=""):
    if s["_id"] != p.service or len(p.answers) != len(s["questions"]):
        raise HTTPException(422, "Review the service and answer its required questions")
    if s["mode"] == "phone" and not p.phone:
        raise HTTPException(422, "This booking requires a phone number")
    workspace = s["workspace"]
    fingerprint = hashlib.sha256(p.model_dump_json().encode()).hexdigest()
    key = {"workspace": workspace, "request": p.request}
    item = dict(
        _id=uid(),
        **key,
        fingerprint=fingerprint,
        name=p.name,
        email=p.email,
        phone=p.phone,
        sms=p.sms,
        contact=(p.email or p.phone).casefold(),
        service=s["_id"],
        title=s["name"],
        answers=p.answers,
        questions=s["questions"],
        quantity=p.quantity,
        timezone=s["timezone"],
        source=source,
        source_id=source_id,
        status="pending" if s["approval"] else "confirmed",
        created=now().isoformat(),
        history=[],
        paid=0,
        **{
            k: s[k]
            for k in ("mode", "currency", "price", "deposit", "calendar", "video", "reminder", "cutoff", "brand")
        },
    )
    if s["mode"] == "online":
        item["meeting"] = {
            "jitsi": "https://meet.jit.si/RelayDesk-" + uid(),
            "custom": s["location"],
            "google": "",
        }[s["video"]]
    else:
        item["location"] = s["location"]
    contacts = [{k: item[k]} for k in ("email", "phone") if item[k]]
    lead = db().leads.find_one({"workspace_id": workspace, "$or": contacts}, {"_id": 1})
    if lead:
        item["lead_id"] = str(lead["_id"])
    for _ in range(4):
        prior = db().bookings.find_one(key)
        if prior:
            if prior["fingerprint"] != fingerprint:
                raise HTTPException(409, "This request was already used")
            return prior
        item.update(assign(s, p))
        try:
            return persist(item)
        except DuplicateKeyError:
            continue
    raise HTTPException(409, "This customer or resource is already booked for that time")
