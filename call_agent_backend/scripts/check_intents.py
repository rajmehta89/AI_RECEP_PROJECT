"""Run inside the local Compose backend using python - and a disposable database."""

import os
import secrets
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

assert os.environ["MONGO_URI"] == "mongodb://mongo:27017"
name = "intent_test_" + secrets.token_hex(10)
os.environ.update(MONGO_DB=name, BOOKING_SEND="false", OPENAI_API_KEY="", OPENROUTER_API_KEY="")
from auth_service import issue_token
from booking_dialog import turn
from booking_engine import db, indexes, uid
from booking_mail import Incoming, configure_inbound
from booking_mail import router as mail_router
from fastapi import FastAPI
from fastapi.testclient import TestClient
from mongo_client import mongo_client
from routers.intents import router

app = FastAPI()
app.include_router(router)
app.include_router(mail_router)
client = TestClient(app)


def actor(ws, role="owner"):
    user = {"workspace_id": ws, "email": uid() + "@example.com", "role": role, "active": True}
    db().users.insert_one(user)
    return {"Authorization": "Bearer " + issue_token(user)}, user["email"]


def call(user, method, path, body=None, code=200):
    res = client.request(method, "/api/intents/" + path, headers=user, json=body)
    assert res.status_code == code, (path, res.status_code, res.text[:300])
    return res.json()


def run():
    indexes()
    admin, _ = actor("local")
    staff, email = actor("local", "agent")
    other, foreign = actor("other")
    call(staff, "GET", "config", code=403)
    config = call(admin, "GET", "config")
    assert len(config.pop("channels")) == 5 and len(config["rules"]) == 6

    def send(text, session=None, **kwargs):
        return call(
            admin,
            "POST",
            "turn",
            {"text": text, "session": session or uid(), "event": uid(), "channel": "email", **kwargs},
        )

    for rule in config["rules"]:
        result = send(rule["examples"][0])
        assert result.get("action") == rule["action"], (rule["id"], result)
    for text in [
        "I don't have a complaint.",
        "What are your opening hours?",
        "Thanks, that's all.",
        "No need for a quotation.",
    ]:
        assert send(text)["status"] == "unmatched"
    for text in ["Call me tomorrow.", "Where is my order?", "I want to speak to someone."]:
        assert send(text, channel="voice")["status"] == "native"
        assert not turn("local", "twilio", uid(), text, automation=True)
    with patch("intent_engine.Classifier.rank", return_value=None):
        assert send("Call me tomorrow.")["status"] == "unavailable"
    print("PASS starter routes, negatives, native voice and semantic outage")
    s = uid()
    assert send("Can you send me a quotation?", s)["asking"] == "Product or service"
    assert send("Office chairs", s)["asking"] == "Quantity or scope"
    assert send("20 units", s)["status"] == "review"
    assert send("Maybe later.", s)["status"] == "review"
    assert send("Yes, submit this request tomorrow instead.", s)["status"] == "review"
    assert send("Can you confirm my request?", s)["status"] == "review"
    assert send("Yes, please.", s)["status"] == "simulated"
    assert db().intent_requests.count_documents({}) == 0
    s = uid()
    assert send("I want to speak to someone.", s, preview=False)["status"] == "review"
    assert send("Cancel my request.", s, preview=False)["status"] == "cancelled"
    assert db().intent_requests.count_documents({}) == 0
    print("PASS guided field collection, confirmation, cancellation and preview isolation")
    s = uid()
    assert send("Where is my order?", s, preview=False)["status"] == "collect"
    assert send("Example A123", s, preview=False)["status"] == "review"
    eid = uid()

    def confirm(_):
        return send("Confirm", s, event=eid, preview=False, decision="confirm")

    with ThreadPoolExecutor(5) as pool:
        results = list(pool.map(confirm, range(5)))
    assert all(r == results[0] for r in results) and results[0]["status"] == "created", results
    assert send("Thanks, that's all.", s, preview=False)["status"] == "unmatched"
    assert db().intent_requests.count_documents({}) == 1
    item = call(admin, "GET", "requests")["items"][0]
    url = "requests/" + item["_id"]
    assert item["fields"][0]["value"] == "Example A123"
    assert not call(other, "GET", "requests")["items"] and not call(staff, "GET", "requests")["items"]
    call(admin, "PATCH", url, {"action": "assign", "version": 0, "email": foreign}, 422)
    call(admin, "PATCH", url, {"action": "assign", "version": 0, "email": email})
    assert call(staff, "GET", "requests")["items"][0]["assigned"] == email
    call(other, "PATCH", url, {"action": "resolve", "version": 1}, 409)
    call(staff, "PATCH", url, {"action": "resolve", "version": 0}, 409)
    call(staff, "PATCH", url, {"action": "resolve", "version": 1})
    assert call(admin, "GET", "requests?status=done")["total"] == 1
    call(staff, "PATCH", url, {"action": "reopen", "version": 2})
    print("PASS concurrent redelivery, routing, staff access, resolution and workspace isolation")
    s = uid()
    assert send("Where is my order?", s)["status"] == "collect"
    rule = dict(
        id="returns",
        name="Request return",
        examples=["Please arrange a return for my shoes.", "I need to return this item."],
        fields=[],
        action="task",
        channels=["email"],
        confirm=False,
    )
    config["rules"].append(rule)
    saved = call(admin, "PUT", "config", config)
    call(admin, "PUT", "config", config, 409)
    assert send("123456789", s)["status"] == "changed"
    assert send(rule["examples"][0], channel="web")["status"] == "paused"
    assert send(rule["examples"][0])["status"] == "simulated"
    assert (
        turn("local", "email", uid(), rule["examples"][0], sender_email=email, automation=True)["status"]
        == "created"
    )
    assert call(other, "GET", "config")["revision"] == 0
    config["revision"] = saved["revision"]
    config["rules"].append({**rule, "id": "duplicate", "name": "Similar"})
    saved = call(admin, "PUT", "config", config)
    assert send(rule["examples"][0])["status"] == "ambiguous"
    config["revision"] = saved["revision"]
    config["rules"] = config["rules"][:-2]
    call(admin, "PUT", "config", config)
    assert len(call(admin, "GET", "config")["rules"]) == 6
    print("PASS custom actions, channel gates, stale edits, ambiguity and rule removal")
    s = uid()

    def inbound(value):
        return turn("local", "sms", s, value, phone="+15555550123", automation=True, event=uid())

    assert inbound("I have a complaint about your service.")["status"] == "collect"
    assert inbound("My package was damaged.")["status"] == "review"
    assert inbound("Yes, please.")["status"] == "created"
    assert not inbound("Thanks, that's all.")
    assert db().intent_requests.find_one({"channel": "sms"})["contact"] == "+15555550123"
    print("PASS incoming conversation, contact propagation and acknowledgement")
    mailbox = "requests@example.com"
    connection = configure_inbound(Incoming(address=mailbox), {"workspace_id": "local"})
    auth = (connection["username"], connection["password"])

    def deliver(text, event):
        result = client.post(
            "/api/bookings/incoming/email",
            auth=auth,
            json={
                "OriginalRecipient": mailbox,
                "FromFull": {"Email": "customer@example.com"},
                "MessageID": event,
                "TextBody": text,
            },
        )
        assert result.status_code == 200, result.status_code
        return result.json()["status"]

    with patch.dict(os.environ, {"BOOKING_LOCAL_MAIL": "true"}), patch("booking_mail.smtplib.SMTP") as smtp:
        assert deliver("Can you send me a quotation?", uid()) == "captured"
        assert deliver("Office chairs", uid()) == "captured"
        assert deliver("20 units", uid()) == "captured"
        event = uid()
        assert deliver("Yes, please.", event) == "captured"
        assert deliver("Yes, please.", event) == "duplicate"
        assert smtp.call_count == 4
    assert db().intent_requests.count_documents({"contact": "customer@example.com", "action": "quote"}) == 1
    print("PASS authenticated inbound email to quote request, local reply capture and replay protection")


try:
    run()
finally:
    if mongo_client.client is not None:
        mongo_client.client.drop_database(name)
