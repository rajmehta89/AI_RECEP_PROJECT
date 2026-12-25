"""Manage routing rules, preview turns and triage internal requests."""

from typing import Literal

from auth_service import has_permission, require_permission
from booking_channels import policy
from booking_engine import Model, db, now
from fastapi import APIRouter, Depends, HTTPException, Query
from intent_engine import Channel, Configuration, configuration, route
from pydantic import Field
from pymongo.errors import DuplicateKeyError
from routers.bookings import workspace

router = APIRouter(prefix="/api/intents", tags=["Automations"])
manager = Depends(require_permission("manage_automations"))
staff = Depends(require_permission("handle_conversations"))


@router.get("/config")
def read(user=manager):
    ws = workspace(user)
    return {**configuration(ws), "channels": policy(ws)}


@router.put("/config")
def save(payload: Configuration, user=manager):
    ws = workspace(user)
    try:
        result = db().intent_config.update_one(
            {"_id": ws, "revision": payload.revision},
            {
                "$set": {"rules": payload.model_dump()["rules"], "updated": now(), "by": user["email"]},
                "$inc": {"revision": 1},
            },
            upsert=payload.revision == 0,
        )
        if result.matched_count or result.upserted_id:
            return read(user)
    except DuplicateKeyError:
        pass
    raise HTTPException(409, "Someone changed the rules. Reopen Automations before saving again.")


class Message(Model):
    session: str = Field(min_length=16, max_length=100)
    event: str = Field(min_length=16, max_length=100)
    text: str = Field(min_length=1, max_length=1500)
    channel: Channel
    preview: bool = True
    decision: Literal["", "confirm", "stop"] = ""


@router.post("/turn")
def handle(payload: Message, user=manager):
    ws = workspace(user)
    if not payload.preview and not policy(ws)[payload.channel]:
        raise HTTPException(409, "This channel is paused. Use preview or enable it in Booking channels.")
    return route(
        ws,
        payload.channel,
        str(user["_id"]) + "/" + payload.session,
        payload.text,
        contact=user["email"],
        event=payload.event,
        preview=payload.preview,
        console=True,
        decision=payload.decision,
    )


@router.get("/requests")
def requests(
    status: Literal["active", "done"] = "active",
    limit: int = Query(30, ge=1, le=100),
    offset: int = Query(0, ge=0),
    user=staff,
):
    ws = workspace(user)
    query = {"workspace": ws, "status": "done" if status == "done" else {"$in": ["open", "assigned"]}}
    members = []
    if has_permission(user, "assign_conversations"):
        roles = {}
        people = db().users.find(
            {"workspace_id": ws, "active": {"$ne": False}}, {"role": 1, "permissions": 1, "email": 1}
        )
        for person in people:
            role = person.get("role", "agent")
            if role not in roles:
                roles[role] = has_permission({"role": role}, "handle_conversations")
            if roles[role] or {"*", "handle_conversations"}.intersection(person.get("permissions") or []):
                members.append(person["email"])
        members.sort()
    else:
        query["assigned"] = user["email"]
    rows = list(db().intent_requests.find(query).sort([("created", -1), ("_id", -1)]).skip(offset).limit(limit))
    for row in rows:
        row["created"] = row["created"].isoformat().removesuffix("+00:00") + "Z"
    return {"items": rows, "total": db().intent_requests.count_documents(query), "members": members}


class Change(Model):
    version: int = Field(ge=0)
    action: Literal["assign", "resolve", "reopen"]
    email: str = Field(default="", max_length=254)


@router.patch("/requests/{key}")
def update(key: str, payload: Change, user=staff):
    ws = workspace(user)
    query = {
        "_id": key,
        "workspace": ws,
        "version": payload.version,
        "status": "done" if payload.action == "reopen" else {"$ne": "done"},
    }
    changes = {"updated": now(), "by": user["email"]}
    if not has_permission(user, "assign_conversations"):
        if payload.action == "assign":
            raise HTTPException(403, "Only dispatchers can assign requests")
        query["assigned"] = user["email"]
    if payload.action == "assign":
        if payload.email:
            person = db().users.find_one({"workspace_id": ws, "active": {"$ne": False}, "email": payload.email})
            if not person or not has_permission(person, "handle_conversations"):
                raise HTTPException(422, "Select an active team member")
        changes.update(assigned=payload.email, status="assigned" if payload.email else "open")
    elif payload.action == "resolve":
        changes.update(status="done")
    else:
        row = db().intent_requests.find_one(query, {"assigned": 1})
        changes.update(status="assigned" if (row or {}).get("assigned") else "open")
    if not db().intent_requests.update_one(query, {"$set": changes, "$inc": {"version": 1}}).matched_count:
        raise HTTPException(409, "The request changed or is unavailable.")
    return {"ok": True}
