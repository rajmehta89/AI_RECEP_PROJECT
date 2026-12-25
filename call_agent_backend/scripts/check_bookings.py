"""Run via Docker Compose exec -T backend python - < scripts/check_bookings.py (local MongoDB only)."""

import os
import secrets
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from unittest.mock import MagicMock, patch

assert os.environ["MONGO_URI"] == "mongodb://mongo:27017"
test_name = "booking_test_" + secrets.token_hex(10)
os.environ.update(
    MONGO_DB=test_name, BOOKING_LOCAL_MAIL="false", BOOKING_SEND="false", OPENAI_API_KEY="", OPENROUTER_API_KEY=""
)
from auth_service import issue_token
from booking_connections import router as connections
from booking_delivery import process_one
from booking_engine import db, indexes, now, uid
from booking_mail import router as mail_router
from fastapi import FastAPI
from fastapi.testclient import TestClient
from mongo_client import mongo_client
from routers.bookings import router
from routers.leads_api_mongo import sms_router

app = FastAPI()
app.include_router(router)
app.include_router(connections)
app.include_router(sms_router)
app.include_router(mail_router)
client = TestClient(app)
root = "/api/bookings"


def actor(ws, role="owner"):
    user = {"workspace_id": ws, "email": uid() + "@example.com", "role": role, "active": True}
    db().users.insert_one(user)
    return {"Authorization": "Bearer " + issue_token(user)}


def call(method, path, status=200, headers=None, body=None):
    result = client.request(method, root + path, headers=headers or {}, json=body)
    assert result.status_code == status, (path, result.status_code, result.text[:300])
    return result.json()


def run():
    indexes()
    admin = actor("local")
    outsider = actor("other")
    staff = actor("local", "agent")
    day = (now() + timedelta(days=3)).date().isoformat()
    rules = {
        "name": "Consultation",
        "host": "staff@example.com",
        "hours": {str(i): ["09:00-12:00", "13:00-17:00"] for i in range(1, 8)},
        "timezone": "UTC",
        "mode": "online",
        "resources": ["Clinic A"],
        "duration": 60,
        "interval": 30,
        "buffer": 15,
        "voice": True,
    }
    call("POST", "/services", 403, staff, rules)
    call("PUT", "/configuration", 403, staff, rules)
    call("PUT", "/configuration", 200, admin, rules)
    assert call("GET", "/configuration", headers=admin)["settings"]["host"] == rules["host"]
    assert call("GET", "/configuration", headers=outsider)["settings"] is None
    call("POST", "/services", 422, admin, {**rules, "timezone": "Moon/Nowhere"})
    key = call("POST", "/services", 200, admin, rules)["_id"]
    assert not call("GET", "/services", headers=outsider)["services"]
    assert "host" not in call("GET", "/public/" + key)
    assert call("GET", "/public/" + key)["enabled"]
    path = "/public/" + key + "/slots?day=" + day
    first = call("GET", path)
    assert len(first) == 12 and not any("T12:" in x["start"] for x in first)

    def payload(index=0):
        return {
            "name": "Test Person",
            "email": uid() + "@example.com",
            "request": uid(),
            "service": key,
            "start": first[index]["start"],
            "confirmed": True,
        }

    p = payload()
    call("POST", "/public", 422, body={**p, "confirmed": False})
    b = call("POST", "/public", body=p)
    assert call("POST", "/public", body=p)["_id"] == b["_id"]
    assert not {"host", "links", "workspace", "claims"}.intersection(b)
    assert call("GET", path)[0]["start"] == first[3]["start"]
    keypath = "/item/" + b["_id"]
    customer = "/manage/" + b["_id"]
    token = {"X-Booking-Token": b["manage"].split(".")[-1]}
    call("GET", customer, 404, {"X-Booking-Token": "wrong"})
    call("GET", keypath, 404, outsider)
    call("GET", keypath, 404, staff)
    call("GET", keypath, 401)
    while process_one():
        pass
    details = call("GET", keypath, headers=admin)
    assert details["meeting"] in details["customer_preview"] and details["meeting"] in details["staff_preview"]
    assert details["links"]["customer"] == b["manage"] and details["links"]["staff"] != b["manage"]
    assert all(j["state"] == "preview" for j in details["deliveries"] if "reminder" not in j["kind"])
    print("PASS authentication, privacy, idempotency, overlap, buffer, shared meeting, notifications")
    other = call("POST", "/public", body=payload(4))
    move = {"action": "reschedule", "version": 1, "start": other["start"]}
    call("PATCH", customer, 409, token, move)
    assert call("GET", customer, headers=token)["booking"]["start"] == b["start"]
    moved = call("PATCH", customer, 200, token, {**move, "start": first[8]["start"]})
    assert moved["meeting"] == b["meeting"]
    call("PATCH", customer, 409, token, {"action": "cancel", "version": 1})
    call("PATCH", customer, 200, token, {"action": "cancel", "version": 2})
    assert first[0] in call("GET", path)
    print("PASS failed move preserves original, successful move, stale version, cancellation")

    def race(i):
        return client.post(root + "/public", json=payload()).status_code

    with ThreadPoolExecutor(max_workers=8) as pool:
        statuses = list(pool.map(race, range(12)))
    assert statuses.count(200) == 1 and statuses.count(409) == 11, statuses
    group = call(
        "POST",
        "/services",
        200,
        admin,
        {
            **rules,
            "name": "Workshop",
            "resources": ["Studio"],
            "capacity": 5,
            "approval": True,
            "voice": False,
            "mode": "in_person",
            "questions": ["Dietary needs?"],
            "price": 10,
        },
    )
    order = {**payload(), "service": group["_id"], "quantity": 3, "answers": ["None"]}
    waiting = call("POST", "", 200, admin, order)
    assert waiting["status"] == "pending"
    call("POST", "/public", 409, body={**order, "request": uid(), "email": "second@example.com"})
    approved = call("PATCH", "/item/" + waiting["_id"], 200, admin, {"version": 1, "action": "approve"})
    assert approved["status"] == "confirmed"
    paid = call("PATCH", "/item/" + waiting["_id"], 200, admin, {"version": 2, "action": "payment", "paid": 20})
    assert paid["paid"] == 20
    print("PASS 12 concurrent requests, capacity, approval, payment recording")
    session = uid()

    def say(text, confirm=False):
        return call("POST", "/conversation", 200, admin, {"session": session, "text": text, "confirm": confirm})

    assert not say("How much do you charge?")
    intent = say("I would like to schedule an appointment.")
    assert intent.get("reply"), intent
    assert say(day).get("times")
    say("14:00")
    say("Robin Example")
    proposal = say("robin@example.com")
    assert proposal.get("review"), proposal
    assert not db().bookings.find_one({"email": "robin@example.com"})
    done = say("Confirm booking", True)
    assert done.get("booking"), done
    assert not say("Thanks")
    assert db().bookings.count_documents({"email": "robin@example.com"}) == 1
    print("PASS semantic intent, multi-turn scheduling, confirmation gate, no duplicate on acknowledgement")
    from datetime import datetime

    from booking_delivery import calendar_busy, sync_google
    from booking_dialog import turn

    api = MagicMock()
    meeting = dict(db().bookings.find_one({"_id": done["booking"]}), video="google", meeting="")
    with patch("booking_delivery.google_session", return_value=(api, "https://example.com/calendar")):
        api.get.return_value.json.return_value = {
            "items": [
                {"id": "external", "start": {"dateTime": meeting["start"]}, "end": {"dateTime": meeting["end"]}}
            ]
        }
        assert calendar_busy(meeting, now(), now() + timedelta(days=7)) == [
            (datetime.fromisoformat(meeting["start"]), datetime.fromisoformat(meeting["end"]))
        ]
        api.get.return_value.status_code = 404
        api.post.return_value.json.return_value = {"hangoutLink": "https://meet.google.com/example"}
        assert sync_google(meeting)["meeting"] == "https://meet.google.com/example"
        assert len(api.post.call_args.kwargs["json"]["attendees"]) == 2
        assert api.post.call_args.kwargs["params"]["sendUpdates"] == "none"
        sync_google(dict(meeting, status="cancelled"))
        assert api.delete.called
    print("PASS simulated Google Calendar busy time, Meet link, both participants, cancellation")
    conversation = uid()
    with patch(
        "booking_dialog.extract",
        return_value={
            "intent": "book",
            "date": day,
            "time": "15:30",
            "name": "Voice QA",
            "email": "voice-qa@example.com",
        },
    ):
        assert turn("local", "retell", conversation, "I would like to schedule an appointment.")["review"]
    with patch("booking_dialog.extract", return_value={"intent": "confirm"}):
        assert turn("local", "retell", conversation, "Yes, please confirm that booking.")["booking"]
    print("PASS simulated voice proposal and semantic confirmation")
    from urllib.parse import parse_qs, urlsplit

    from twilio.request_validator import RequestValidator

    call("GET", "/connections", 403, staff)
    call("GET", "/channels", 403, staff)
    settings = call("GET", "/channels", headers=admin)["settings"]
    settings.update(sms=True, whatsapp=True, web=False)
    assert call("PUT", "/channels", 200, admin, settings)["settings"] == settings
    chat = "/public/" + key + "/chat"
    event = {"session": uid(), "event": uid(), "text": "I would like to schedule an appointment."}
    call("POST", chat, 409, body=event)
    call("PUT", "/channels", 200, admin, dict(settings, web=True))
    count = db().bookings.count_documents({})
    next_day = (now() + timedelta(days=4)).date().isoformat()
    for preview in (True, False):
        thread = uid()

        def message(text, confirm=False):
            data = dict(session=thread, event=uid(), text=text, confirm=confirm)
            if preview:
                return call("POST", "/channels/preview", 200, admin, dict(data, channel="sms"))
            return call("POST", chat, body=data)

        assert message(event["text"])["intent"] == "book"
        assert message(next_day)["times"]
        message("09:00")
        review = message("Test Customer")
        if not preview:
            review = message("web@example.com")
        assert review.get("review"), review
        assert db().bookings.count_documents({}) == count
        result = message("Confirm booking", True)
        if preview:
            assert result["simulated"] and db().bookings.count_documents({}) == count
        else:
            assert result["booking"]["manage"] and "host" not in result["booking"]
            assert db().bookings.count_documents({}) == count + 1
    print("PASS workspace policy, simulated SMS without a write, public chat review and confirmation")

    google = "/connections/google/"
    secret = uid()
    start = call(
        "POST",
        google + "start",
        200,
        admin,
        {"client_id": "test.apps.googleusercontent.com", "client_secret": secret},
    )
    state = parse_qs(urlsplit(start["url"]).query)["state"][0]
    creds = {"state": state, "code": uid()}
    call("POST", google + "finish", 400, outsider, creds)
    with patch("booking_connections.requests.post") as post, patch("booking_connections.requests.get") as get:
        post.return_value.json.return_value = dict(access_token=uid(), refresh_token=uid())
        get.return_value.json.return_value = {
            "id": "work@example.com",
            "accessRole": "owner",
            "conferenceProperties": {"allowedConferenceSolutionTypes": ["hangoutsMeet"]},
        }
        connected = call("POST", google + "finish", 200, admin, creds)
        assert connected["meet"] and connected["calendar"] == "work@example.com" and secret not in str(connected)
        assert not call("GET", "/connections", headers=outsider)["google_saved"]
        call("POST", google + "finish", 400, admin, creds)
    assert not call("DELETE", "/connections/google", headers=admin)["google_saved"]
    print("PASS mocked Google connection, role and workspace isolation, one-time callback")

    sid = "AC" + uid()
    phone = "+12025550110"
    with patch("booking_connections.requests.get") as get:
        get.return_value.status_code = 200
        get.return_value.json.return_value = {"sid": sid}
        cfg = call(
            "PUT",
            "/connections/twilio",
            200,
            admin,
            dict(account_sid=sid, auth_token=secret, sms=phone, whatsapp=phone),
        )
    assert (
        cfg["route"]
        and secret not in str(cfg)
        and secret not in str(db().booking_connections.find_one({"_id": "local"}))
    )
    path = "/api/twilio/messaging/" + cfg["route"]
    with (
        patch.dict(os.environ, {"BOOKING_SEND": "true", "TWILIO_VALIDATE_SIGNATURES": "true"}),
        patch("routers.leads_api_mongo.notify_new_lead"),
    ):
        for channel in ("sms", "whatsapp"):
            prefix = "whatsapp:" if channel == "whatsapp" else ""
            form = {
                "AccountSid": sid,
                "From": prefix + "+12025550124",
                "To": prefix + phone,
                "MessageSid": "SM" + uid(),
                "Body": event["text"],
            }
            assert client.post(path, data=form).status_code == 403
            sig = RequestValidator(secret).compute_signature("http://testserver" + path, form)
            headers = {"X-Twilio-Signature": sig}
            reply = client.post(path, data=form, headers=headers)
            assert "<Message>" in reply.text, reply.text
            assert "<Message>" not in client.post(path, data=form, headers=headers).text
            assert db().sms_messages.count_documents({"channel": channel, "workspace_id": "local"}) == 2
            from xml.etree.ElementTree import fromstring

            for text in [next_day, "13:00" if channel == "sms" else "15:00", "Mobile Customer"]:
                form.update(Body=text, MessageSid="SM" + uid())
                sig = RequestValidator(secret).compute_signature("http://testserver" + path, form)
                reply = client.post(path, data=form, headers={"X-Twilio-Signature": sig})
                assert reply.status_code == 200 and "<Message>" in reply.text, reply.text
            url = fromstring(reply.text).findtext("Message").strip().splitlines()[-1]
            assert "#review=" in url and "/reserve/" + key in url
            token_header = {"X-Booking-Token": url.split("#review=")[-1]}
            review_path = "/public/" + key + "/review"
            call("GET", review_path, 200, token_header)
            result = call("POST", review_path, 200, token_header)
            record = db().bookings.find_one({"_id": result["_id"]})
            assert record["source"] == channel and record["phone"] == "+12025550124"
            assert result["manage"] and result["meeting"] == record["meeting"]
    assert not call("DELETE", "/connections/twilio", headers=admin)["twilio_saved"]
    print("PASS signed SMS and WhatsApp requests, retries, private review links and confirmed bookings")

    from requests.auth import _basic_auth_str

    sender = "calendar@example.com"
    config = call("PUT", "/connections/inbound", 200, admin, {"address": sender})
    auth = {"Authorization": _basic_auth_str(config["username"], config["password"])}
    assert config["password"] not in str(call("GET", "/connections", headers=admin))

    def envelope(text):
        return {
            "MessageID": uid(),
            "TextBody": text,
            "FromFull": {"Email": "customer@example.com"},
            "OriginalRecipient": sender,
        }

    first_email = envelope(event["text"])
    call("POST", "/incoming/email", 401, body=first_email)
    call("POST", "/incoming/email", 403, auth, dict(first_email, OriginalRecipient="another@example.com"))
    with patch.dict(os.environ, {"BOOKING_LOCAL_MAIL": "true"}), patch("booking_mail.smtplib.SMTP") as capture:

        def receive(body):
            return call("POST", "/incoming/email", 200, auth, body)["status"]

        assert (
            receive(dict(first_email, Headers=[{"Name": "Auto-Submitted", "Value": "auto-replied"}])) == "ignored"
        )
        assert receive(first_email) == "captured"
        assert receive(first_email) == "duplicate"
        for text in [next_day, "11:00", "Jamie Parker"]:
            assert receive(envelope(text)) == "captured"
        outbox = capture.return_value.__enter__.return_value.send_message
        assert outbox.call_count == 4
        msg = outbox.call_args.args[0]
        assert msg["To"] == "customer@example.com" and msg["Reply-To"] == sender
        private = msg.get_content().strip().split("#review=")[-1]
        path = "/public/" + key + "/review"
        token_header = {"X-Booking-Token": private}
        call("GET", path, 404, {"X-Booking-Token": "invalid"})
        summary = call("GET", path, 200, token_header)
        assert "Jamie Parker" in summary["summary"] and "host" not in summary["service"]
        before = db().bookings.count_documents({})
        accepted = call("POST", path, 200, token_header)
        assert accepted["manage"] and accepted["email"] == "customer@example.com"
        assert call("POST", path, 200, token_header)["_id"] == accepted["_id"]
        assert db().bookings.count_documents({}) == before + 1
        db().booking_dialogs.update_one(
            {"review_key": private}, {"$set": {"expires": now() - timedelta(minutes=1)}}
        )
        call("GET", path, 404, token_header)
    call("DELETE", "/connections/inbound", 200, admin)
    call("POST", "/incoming/email", 403, auth, first_email)
    print("PASS inbound email authorization, replay and loop protection, private review, expiry and confirmation")
    with patch("booking_mail.smtp") as verify:
        setup = {"provider": "gmail", "sender": sender, "password": uid()}
        call("PUT", "/connections/smtp", 403, staff, setup)
        response = call("PUT", "/connections/smtp", 200, admin, setup)
        assert response["sender"] == sender and setup["password"] not in str(response)
        assert setup["password"] not in str(db().booking_connections.find_one({"_id": "local"}))
        assert not call("GET", "/connections", headers=outsider)["sender"]
        assert not call("DELETE", "/connections/smtp", 200, admin)["sender"]
        assert verify.call_count == 1
    print("PASS workspace SMTP setup, role checks, encryption and disconnect")


try:
    run()
finally:
    if mongo_client.client is not None:
        mongo_client.client.drop_database(test_name)
