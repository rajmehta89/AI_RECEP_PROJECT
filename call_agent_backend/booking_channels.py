"""Workspace-level routing and delivery gates for booking conversations."""

import os
from datetime import timedelta
from typing import Literal

from booking_connections import saved, twilio_config
from booking_engine import Model, db, links, now
from pydantic import Field

Channel = Literal["voice", "sms", "whatsapp", "web", "email"]


class ChannelPolicy(Model):
    voice: bool = True
    web: bool = True
    sms: bool = False
    whatsapp: bool = False
    email: bool = True


class ChatMessage(Model):
    session: str = Field(min_length=24, max_length=100, pattern=r"^[a-zA-Z0-9_-]+$")
    text: str = Field(min_length=1, max_length=1500)
    confirm: bool = False
    event: str = Field(min_length=16, max_length=100, pattern=r"^[a-zA-Z0-9_-]+$")


class Preview(ChatMessage):
    channel: Channel


def flag(key):
    return os.getenv(key, "").lower() == "true"


def policy(ws):
    stored = (db().booking_config.find_one({"_id": ws}, {"channels": 1}) or {}).get("channels", {})
    defaults = ChannelPolicy(sms=flag("BOOKING_SMS_REPLIES"), whatsapp=flag("BOOKING_WHATSAPP_REPLIES"))
    return {**defaults.model_dump(), **stored}


def transport(ws, channel):
    if channel not in ("sms", "whatsapp"):
        return False
    cfg = twilio_config(ws)
    return bool(
        cfg.get(channel)
        and cfg.get("account_sid")
        and cfg.get("auth_token")
        and flag("BOOKING_SEND")
        and (saved(ws, "twilio") or flag("BOOKING_" + channel.upper() + "_REPLIES"))
        and os.getenv("TWILIO_VALIDATE_SIGNATURES", "true").lower() not in {"false", "0", "off", "no"}
    )


def overview(ws):
    settings = policy(ws)
    services = list(
        db()
        .booking_services.find(
            {"workspace": ws, "enabled": True, "voice": True}, {"name": 1, "public": 1, "timezone": 1}
        )
        .sort("name", 1)
    )
    counts = {
        row["_id"]: row["count"]
        for row in db().bookings.aggregate(
            [
                {"$match": {"workspace": ws, "created": {"$gte": (now() - timedelta(days=30)).isoformat()}}},
                {"$group": {"_id": "$source", "count": {"$sum": 1}}},
            ]
        )
    }
    counts["voice"] = sum(counts.get(channel, 0) for channel in ("retell", "relay", "twilio", "voice"))
    mail = db().booking_connections.find_one({"_id": ws}, {"inbound_address": 1, "smtp": 1}) or {}
    from email_service import email_service

    return {
        "inbound": bool(mail.get("inbound_address")),
        "local_mail": flag("BOOKING_LOCAL_MAIL"),
        "settings": settings,
        "counts": counts,
        "services": services,
        "transport": {
            "sms": transport(ws, "sms"),
            "whatsapp": transport(ws, "whatsapp"),
            "email": bool(
                mail.get("inbound_address")
                and not flag("BOOKING_LOCAL_MAIL")
                and flag("BOOKING_SEND")
                and (mail.get("smtp") or email_service.configured)
            ),
        },
        "model": bool(os.getenv("OPENAI_API_KEY") or os.getenv("OPENROUTER_API_KEY")),
    }


def messaging_reply(ws, channel, lead_id, phone, target, text, sid):
    from booking_dialog import turn

    expected = twilio_config(ws).get(channel)
    if not sid or not text or not transport(ws, channel) or not policy(ws)[channel]:
        return ""
    if not expected or target.removeprefix("whatsapp:") != expected.removeprefix("whatsapp:"):
        return ""
    result = turn(ws, channel, lead_id, text, phone, event=sid, review_link=True, automation=True)
    reply = result.get("reply", "")
    if result.get("booking"):
        item = db().bookings.find_one(
            {"workspace": ws, "_id": result["booking"], "source": channel, "source_id": lead_id, "phone": phone}
        )
        if item:
            reply += "\n" + links(item)["customer"]
            if item["status"] == "confirmed" and item.get("meeting"):
                reply += "\n" + item["meeting"]
    elif result.get("review_key"):
        reply = review_message(result)
    return reply


def review_message(result):
    from booking_engine import ORIGIN

    link = f"{ORIGIN}/reserve/{result['page']}#review={result['review_key']}"
    return f"{result['reply']}\nReview and confirm within 30 minutes. No time has been reserved yet.\n{link}"
