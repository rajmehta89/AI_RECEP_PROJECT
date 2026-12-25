"""Workspace email for bookings and lead alerts. Local capture stays inside Docker."""

import hashlib
import os
import secrets
import smtplib
import ssl
from datetime import timedelta
from email.message import EmailMessage
from typing import Literal

from booking_channels import policy, review_message
from booking_connections import manager, saved, seal, status, workspace
from booking_engine import Model, db, now
from email_service import email_service
from fastapi import APIRouter, Depends, HTTPException
from fastapi.security import HTTPBasic, HTTPBasicCredentials
from pydantic import BaseModel, EmailStr, Field, SecretStr
from pymongo.errors import DuplicateKeyError

router = APIRouter(prefix="/api/bookings", tags=["Booking email"])
basic = HTTPBasic()
HOSTS = {"gmail": "smtp.gmail.com", "namecheap": "mail.privateemail.com"}


def local_mail():
    return os.getenv("BOOKING_LOCAL_MAIL", "").lower() == "true"


def live_mail():
    return not local_mail() and os.getenv("BOOKING_SEND", "").lower() == "true"


def smtp(cfg):
    client = smtplib.SMTP_SSL(HOSTS[cfg["provider"]], 465, timeout=10, context=ssl.create_default_context())
    try:
        client.login(cfg["sender"], cfg["password"])
        return client
    except Exception:
        client.close()
        raise


def send_mail(ws, recipient, subject, text, *, conversation=False):
    if not local_mail() and not live_mail():
        return False
    cfg = {} if local_mail() else saved(ws, "smtp")
    route = db().booking_connections.find_one({"_id": ws}, {"inbound_address": 1}) if conversation else None
    reply_to = (route or {}).get("inbound_address")
    if not cfg and not local_mail():
        return email_service.send(recipient, subject, text, reply_to=reply_to)
    msg = EmailMessage()
    msg["From"] = cfg.get("sender", "bookings@relaydesk.example")
    msg["To"] = recipient
    msg["Subject"] = subject
    msg["Auto-Submitted"] = "auto-replied" if conversation else "auto-generated"
    if reply_to:
        msg["Reply-To"] = reply_to
    msg.set_content(text)
    with smtplib.SMTP("mailpit", 1025, timeout=6) if local_mail() else smtp(cfg) as client:
        client.send_message(msg)
    return True


class Outgoing(Model):
    provider: Literal["gmail", "namecheap"]
    sender: EmailStr
    password: SecretStr


@router.put("/connections/smtp")
def configure_sender(payload: Outgoing, user=manager):
    password = payload.password.get_secret_value()
    if payload.provider == "gmail":
        password = password.replace(" ", "")
    cfg = {"sender": payload.sender, "provider": payload.provider, "password": password}
    try:
        with smtp(cfg):
            pass
    except (OSError, smtplib.SMTPException, ValueError) as exc:
        raise HTTPException(
            422, "Unable to verify this mailbox. Check the provider, email and app password."
        ) from exc
    db().booking_connections.update_one({"_id": workspace(user)}, {"$set": {"smtp": seal(cfg)}}, upsert=True)
    return status(user)


class Incoming(Model):
    address: EmailStr


@router.put("/connections/inbound")
def configure_inbound(payload: Incoming, user=manager):
    route = secrets.token_urlsafe(18)
    password = secrets.token_urlsafe(32)
    db().booking_connections.update_one(
        {"_id": workspace(user)},
        {
            "$set": {
                "inbound_address": payload.address.lower(),
                "mail_route": route,
                "inbound": seal({"password": password}),
            }
        },
        upsert=True,
    )
    return {"username": route, "password": password, "connection": status(user)}


class Sender(BaseModel):
    Email: EmailStr


class MailHeader(BaseModel):
    Name: str
    Value: str


class InboundMessage(BaseModel):
    MessageID: str = Field(min_length=1, max_length=255)
    FromFull: Sender
    OriginalRecipient: EmailStr
    Subject: str = ""
    StrippedTextReply: str | None = ""
    TextBody: str | None = ""
    Headers: list[MailHeader] = Field(default_factory=list)


def authenticate(creds: HTTPBasicCredentials = Depends(basic)):
    row = db().booking_connections.find_one({"mail_route": creds.username}, {"_id": 1, "inbound_address": 1})
    password = saved(row["_id"], "inbound").get("password") if row else None
    if not password or not secrets.compare_digest(password, creds.password):
        raise HTTPException(403, "Unknown inbound mailbox")
    return row


@router.post("/incoming/email")
def incoming_email(payload: InboundMessage, mailbox=Depends(authenticate)):
    from booking_dialog import turn

    ws = mailbox["_id"]
    sender = payload.FromFull.Email.lower()
    if payload.OriginalRecipient.lower() != mailbox["inbound_address"]:
        raise HTTPException(403, "Mismatched recipient")
    headers = {h.Name.lower(): h.Value.strip().lower() for h in payload.Headers}
    if (
        sender == mailbox["inbound_address"]
        or headers.get("auto-submitted", "no") != "no"
        or headers.get("precedence") in {"bulk", "list", "junk"}
        or "list-id" in headers
        or headers.get("x-spam-status", "").startswith("yes")
        or headers.get("x-spam-flag") == "yes"
    ):
        return {"status": "ignored"}
    if not policy(ws)["email"] or not (live_mail() or local_mail()):
        return {"status": "paused"}
    body = (payload.StrippedTextReply or payload.TextBody or payload.Subject).strip()[:1500]
    if not body:
        return {"status": "ignored"}
    key = "mail:" + hashlib.sha256((ws + "\0" + payload.MessageID).encode()).hexdigest()
    events = db().booking_events
    try:
        events.insert_one(
            {"_id": key, "expires": now() + timedelta(days=7), "workspace": ws, "state": "processing"}
        )
    except DuplicateKeyError:
        return {"status": "duplicate"}
    try:
        thread = hashlib.sha256((mailbox["inbound_address"] + "\0" + sender).encode()).hexdigest()
        result = turn(ws, "email", thread, body, event=key, sender_email=sender, review_link=True, public=True, automation=True)
        reply = review_message(result) if result.get("review_key") else result.get("reply")
        subject = "Your team request" if result.get("action") else "Your booking request"
        if reply and not send_mail(ws, sender, subject, reply, conversation=True):
            raise RuntimeError("Mailbox unavailable")
    except Exception as exc:
        events.delete_one({"_id": key, "state": "processing"})
        raise HTTPException(503, "Booking email temporarily unavailable") from exc
    outcome = ("captured" if local_mail() else "sent") if reply else "ignored"
    events.update_one(
        {"_id": key}, {"$set": {"state": outcome, "intent": result.get("intent", "other"), "at": now()}}
    )
    return {"status": outcome}
