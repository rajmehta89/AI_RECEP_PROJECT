"""Agent-reported questions and manager review of the knowledge used to answer them."""
import hashlib
from typing import Literal

from bson import ObjectId
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from pymongo.errors import DuplicateKeyError

from agent_config import agent_config
from ai_services import AIServices
from auth_service import has_permission, require_permission, require_user
from brain_service import brain_service
from mongo_client import mongo_client
from routers.calls_api import call_scope
from routers.inbox_api import _call_messages, _serialize, _thread_key
from timeutil import utc_now

router = APIRouter(prefix="/api/knowledge-review", tags=["knowledge review"])
manager = Depends(require_permission("manage_data"))


class Flag(BaseModel):
    call_id: str
    question: str = Field(min_length=1, max_length=8000)


class Revision(BaseModel):
    revision: int = Field(ge=0)


class Approval(Revision):
    question: str = Field(min_length=1, max_length=1000)
    answer: str = Field(min_length=1, max_length=3000)


def collection():
    if not mongo_client.is_connected():
        raise HTTPException(503, "Database unavailable")
    return mongo_client.db.knowledge_reviews


def scope(user):
    return {"workspace_id": user.get("workspace_id", "default")}


def review(key, user):
    row = collection().find_one({"_id": key, **scope(user)})
    if not row:
        raise HTTPException(404, "Question not found")
    return row


def change(row, revision, fields, session=None):
    result = collection().update_one({"_id": row["_id"], "revision": revision, "workspace_id": row["workspace_id"]},
                                     {"$set": {**fields, "updated_at": utc_now()}, "$inc": {"revision": 1}}, session=session)
    if not result.matched_count:
        raise HTTPException(409, "This question changed. Refresh and try again.")


@router.post("/flags")
def flag_question(payload: Flag, user=Depends(require_user)):
    inbox_access = has_permission(user, "handle_conversations")
    calls_access = has_permission(user, "handle_calls")
    if not (inbox_access or calls_access):
        raise HTTPException(403, "Call or inbox access required")
    rows = collection()
    if not ObjectId.is_valid(payload.call_id):
        raise HTTPException(404, "Call not found")
    query = {"_id": ObjectId(payload.call_id)}
    if not inbox_access:
        query.update(call_scope(user))
    else:
        query["direction"] = {"$ne": "outbound"}
    call = mongo_client.calls.find_one(query)
    if not call or call.get("workspace_id", scope(user)["workspace_id"]) != scope(user)["workspace_id"]:
        raise HTTPException(404, "Call not found")
    text = payload.question.strip()
    lines = _call_messages(call)
    line = next((line for line in lines if line.get("role") in {"customer", "user"} and str(line.get("text") or "").strip() == text), None)
    if not line:
        raise HTTPException(422, "Select a saved caller line from the transcript")
    normalized = " ".join(text.casefold().split())
    key = hashlib.sha256((scope(user)["workspace_id"] + "\0" + normalized).encode()).hexdigest()
    occurrence = {"call_id": payload.call_id, "thread": _thread_key(call), "text": text, "at": utc_now(), "by": str(user["_id"])}
    # A second flag from the same call is a retry. A new call reopens a previously resolved question.
    try:
        rows.update_one({"_id": key, "calls.call_id": {"$ne": payload.call_id}}, {
            "$setOnInsert": {**scope(user), "question": text}, "$set": {"status": "open", "updated_at": utc_now(), "test": None},
            "$push": {"calls": occurrence}, "$inc": {"revision": 1}}, upsert=True)
    except DuplicateKeyError:
        if not rows.find_one({"_id": key, "calls.call_id": payload.call_id}, {"_id": 1}):
            raise HTTPException(409, "Another agent flagged this question. Try again.")
    return {"success": True}


@router.get("")
def list_questions(status: Literal["open", "resolved"] = "open", page: int = Query(1, ge=1), user=manager):
    query = {**scope(user), "status": status}
    rows = collection()
    data = list(rows.find(query).sort([("updated_at", -1), ("_id", 1)]).skip((page - 1) * 20).limit(20))
    return {"data": _serialize(data), "total": rows.count_documents(query)}


@router.get("/repeats")
def repeats(page: int = Query(1, ge=1), user=manager):
    # Count distinct calls flagged after publication. Older reviews have only the most recent approval date.
    pipeline = [
        {"$match": {**scope(user), "approved_at": {"$type": "date"}}},
        {"$project": {"question": 1, "answer": 1, "calls": {"$filter": {"input": "$calls", "as": "call",
            "cond": {"$gt": ["$$call.at", {"$ifNull": ["$first_approved_at", "$approved_at"]}]}}}}},
        {"$set": {"count": {"$size": "$calls"}}}, {"$match": {"count": {"$gt": 0}}},
        {"$sort": {"count": -1, "_id": 1}},
        {"$facet": {"data": [{"$skip": (page - 1) * 20}, {"$limit": 20}], "totals": [{"$count": "n"}]}}
    ]
    result = next(collection().aggregate(pipeline))
    return {"data": _serialize(result["data"]), "total": next((r["n"] for r in result["totals"]), 0)}


@router.post("/{key}/approve")
def approve(key: str, payload: Approval, user=manager):
    row = review(key, user)
    question, answer = payload.question.strip(), payload.answer.strip()
    if not question or not answer:
        raise HTTPException(422, "Enter a reusable question and answer")
    if row["revision"] != payload.revision or row["status"] != "open":
        raise HTTPException(409, "Refresh this question before approving")
    def publish(session):
        change(row, payload.revision, {"approved_question": question, "answer": answer, "approved_by": str(user["_id"]),
                                       "approved_at": utc_now(), "first_approved_at": row.get("first_approved_at") or row.get("approved_at") or utc_now(), "test": None}, session=session)
    text = f"Question: {question}\nAnswer: {answer}"
    brain_service.ingest_text("approved_answer", question, text, source_id=f"review:{key}", chunks=[text], on_commit=publish)
    return {"success": True}


@router.post("/{key}/test")
def test_answer(key: str, payload: Revision, user=manager):
    from routers.retell_api import conversation_knowledge, _business_voice_prompt
    row = review(key, user)
    if not row.get("answer") or row["status"] != "open" or row["revision"] != payload.revision:
        raise HTTPException(409, "Refresh and approve the current answer before testing")
    facts = conversation_knowledge(row["question"])
    matched = any(fact.get("source_id") == f"review:{key}" for fact in facts)
    reply = ""
    if matched:
        template = agent_config.get_voice_prompt() or "Answer the caller briefly using the supplied business knowledge."
        prompt = _business_voice_prompt(template, "", None, facts)
        try:
            reply = AIServices().chat_completion([{"role": "system", "content": prompt}, {"role": "user", "content": row["question"]}], max_tokens=220)
        except Exception as exc:
            raise HTTPException(503, "The answer model is unavailable. Retry the test.") from exc
        if not reply or not reply.strip():
            raise HTTPException(503, "The answer model returned no response. Retry the test.")
    change(row, payload.revision, {"test": {"retrieved": matched, "reply": reply, "at": utc_now(),
                                            "sources": [fact.get("source") for fact in facts]}})
    return {"success": True}


@router.post("/{key}/resolve")
def resolve(key: str, payload: Revision, user=manager):
    row = review(key, user)
    if row["status"] != "open" or not (row.get("test") or {}).get("retrieved") or not mongo_client.brain_sources.find_one({"source_id": f"review:{key}"}, {"_id": 1}):
        raise HTTPException(409, "Approve an answer and verify the generated reply first")
    change(row, payload.revision, {"status": "resolved", "resolved_at": utc_now(), "resolved_by": str(user["_id"])})
    return {"success": True}
