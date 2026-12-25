"""Shift handover, durable callback reminders, and saved voice regression cases."""
import os
from datetime import timedelta
from typing import Literal

from bson import ObjectId
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from auth_service import require_permission, has_permission, can_assign_conversations
from mongo_client import mongo_client as db
from routers.inbox_api import _threads, _serialize, notification_link, _require_db
from timeutil import utc_now

router = APIRouter(prefix="/api/operations", tags=["operations"])
inbox_member = Depends(require_permission("handle_conversations"))
voice_manager = Depends(require_permission("manage_agents"))


def remind_callbacks():
    if not db.is_connected():
        return
    now = utc_now()
    for phase, interval in (("upcoming", {"$gt": now, "$lte": now + timedelta(minutes=10)}), ("overdue", {"$lte": now})):
        query = {"callback.status": "scheduled", "callback.due_at": interval, "$or": [
            {"callback_notice.phase": {"$ne": phase}},
            {"$expr": {"$ne": [{"$ifNull": ["$callback_notice.owner", None]}, {"$ifNull": ["$assigned_to", None]}]}}]}
        for row in db.inbox_threads.find(query, {"callback": 1, "assigned_to": 1, "callback_revision": 1, "workspace_id": 1}).limit(250):
            owner = row.get("assigned_to")
            person = db.users.find_one({"_id": ObjectId(owner), "active": {"$ne": False}}) if ObjectId.is_valid(owner) else None
            workspace = row["callback"].get("workspace_id") or row.get("workspace_id") or (person or {}).get("workspace_id")
            if not workspace:
                spaces = db.users.distinct("workspace_id")
                workspace = spaces[0] if len(spaces) == 1 else None
            recipients = []
            if workspace and phase == "overdue":
                recipients = [u for u in db.users.find({"workspace_id": workspace, "active": {"$ne": False}})
                              if can_assign_conversations(u) and has_permission(u, "handle_conversations")]
            elif person and person.get("workspace_id", "default") == workspace and has_permission(person, "handle_conversations"):
                recipients = [person]
            key = row["_id"]
            guard = {**query, "_id": key, "callback_revision": row.get("callback_revision"), "assigned_to": owner}
            def commit(session):
                changed = db.inbox_threads.update_one(guard, {"$set": {"callback_notice": {"phase": phase, "owner": owner}}}, session=session)
                if not changed.modified_count:
                    return
                db.notifications.delete_many({"conversation_id": key, "type": "callback_reminder"}, session=session)
                for user in recipients:
                    db.notifications.insert_one({"type": "callback_reminder", "channel": "inbox", "recipient_id": str(user["_id"]),
                        "recipient": user.get("email") or user.get("name"), "workspace_id": workspace, "conversation_id": key,
                        "link": notification_link("callback", key), "read": False, "created_at": now,
                        "title": "Overdue callback" if phase == "overdue" else "Callback due within 10 minutes",
                        "message": f"{key} · promised for {row['callback']['due_at']:%Y-%m-%d %H:%M} UTC"}, session=session)
            with db.client.start_session() as session:
                session.with_transaction(commit)


@router.get("/handover")
def handover(hours: int = Query(8, ge=1, le=24), mine: bool = False, page: int = Query(1, ge=1), user=inbox_member):
    _require_db()
    now = utc_now()
    since = now - timedelta(hours=hours)
    rows = []
    for thread in _threads():
        if mine and thread.get("assigned_to") != str(user["_id"]):
            continue
        cb = thread["callback"]
        due = cb.get("due_at")
        pending = cb["status"] in {"scheduled", "needs_time"}
        stage_at = thread.get("stage_at")
        if pending and due and due <= now:
            rank, reason = 0, "Overdue callback"
        elif pending and cb.get("failed_transfer") and not thread.get("assigned_to"):
            rank, reason = 1, "Failed transfer · needs an owner"
        elif pending and cb.get("scheduled_at", cb.get("requested_at") or thread["last_at"]) >= since:
            rank, reason = 2, "Callback from this shift"
        elif not thread["closed"] and stage_at and stage_at >= since and thread["stage"] in {"outreach", "scheduling", "follow_up", "servicing", "payment_collection"}:
            rank, reason = 3, "Follow-up from this shift"
        else:
            continue
        rows.append((rank, due or stage_at or thread["last_at"], thread["key"], {"key": thread["key"], "name": thread["name"],
            "owner": thread.get("assigned_to_name"), "due": due, "reason": reason}))
    rows.sort(key=lambda r: r[:3])
    return {"total": len(rows), "data": _serialize([r[3] for r in rows[(page-1)*30:page*30]])}


class VoiceCase(BaseModel):
    question: str = Field(min_length=1, max_length=600)
    expected: str = Field(min_length=1, max_length=200)
    category: Literal["Product", "Delivery", "Callback", "Transfer", "Other"]


@router.post("/voice-tests")
def add_case(payload: VoiceCase, user=voice_manager):
    _require_db()
    if not payload.expected.strip() or not payload.question.strip():
        raise HTTPException(422, "Enter a question and expected answer phrase")
    doc = {"question": payload.question.strip(), "expected": payload.expected.strip(), "category": payload.category,
           "workspace_id": user.get("workspace_id", "default"), "runs": []}
    db.db.voice_test_cases.insert_one(doc)
    return {"success": True}


@router.get("/voice-tests")
def cases(user=voice_manager):
    _require_db()
    return {"data": _serialize(list(db.db.voice_test_cases.find({"workspace_id": user.get("workspace_id", "default")}).sort("_id", -1)))}


@router.post("/voice-tests/{case_id}/run")
def run_case(case_id: str, user=voice_manager):
    from ai_services import AIServices
    from routers.retell_api import configure_voice_services
    from voice_eval import Case, evaluate_voice_case
    _require_db()
    coll = db.db.voice_test_cases
    query = {"_id": ObjectId(case_id), "workspace_id": user.get("workspace_id", "default")} if ObjectId.is_valid(case_id) else None
    row = coll.find_one(query) if query else None
    if not row:
        raise HTTPException(404, "Test not found")
    model = os.getenv("RETELL_OPENROUTER_MODEL", "openai/gpt-oss-20b")
    case = Case(row["category"], row["question"], row["category"], must=[row["expected"]])
    try:
        result = evaluate_voice_case(configure_voice_services(AIServices(), model), model, case)
    except Exception as exc:
        raise HTTPException(503, "The voice test could not run. Check the configured provider and retry.") from exc
    result["at"] = utc_now()
    result["first_text_ms"] = result["prompt_ms"] + result["first_words_ms"]
    coll.update_one(query, {"$push": {"runs": {"$each": [result], "$position": 0, "$slice": 10}}})
    return {"data": _serialize(result)}
