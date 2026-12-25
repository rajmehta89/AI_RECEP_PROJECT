"""Workspace-specific semantic routing. Actions are closed, typed server operations."""

import hashlib
import json
from datetime import timedelta
from functools import lru_cache
from typing import Annotated, Literal

from booking_dialog import INTENT
from booking_engine import Model, db, now, uid
from fastapi import HTTPException
from meaning import Classifier
from pydantic import Field, model_validator
from pymongo.errors import DuplicateKeyError

Channel = Literal["voice", "sms", "whatsapp", "email", "web"]
Action = Literal["booking", "quote", "support", "handoff", "callback", "order", "task"]
ALL = ["voice", "sms", "whatsapp", "email", "web"]
NATIVE = {"callback", "order", "handoff"}
Label = Annotated[str, Field(min_length=2, max_length=64)]
Example = Annotated[str, Field(min_length=6, max_length=240)]


class Rule(Model):
    id: str = Field(pattern=r"^[a-z0-9_-]{2,48}$")
    name: Label
    action: Action
    enabled: bool = True
    examples: list[Example] = Field(min_length=2, max_length=12)
    fields: list[Label] = Field(default_factory=list, max_length=5)
    channels: list[Channel] = Field(min_length=1, max_length=5)
    confirm: bool = True

    @model_validator(mode="after")
    def valid(self):
        if self.action == "booking" and (self.fields or not self.confirm):
            raise ValueError("Booking services own their questions and require confirmation")
        for items in (self.examples, self.fields, self.channels):
            if len({s.casefold() for s in items}) != len(items):
                raise ValueError("Remove duplicate entries")
        return self


class Configuration(Model):
    revision: int = Field(ge=0)
    rules: list[Rule] = Field(max_length=30)

    @model_validator(mode="after")
    def unique(self):
        for values in ([r.id for r in self.rules], [r.name.casefold() for r in self.rules]):
            if len(set(values)) != len(values):
                raise ValueError("Use distinct rule names and IDs")
        return self


def template(id, name, examples, fields=()):
    return Rule(id=id, name=name, action=id, examples=examples, fields=list(fields), channels=ALL)


DEFAULTS = Configuration(
    revision=0,
    rules=[
        template("booking", "Book an appointment", [*INTENT.examples["book"], "I need an appointment."]),
        template(
            "quote",
            "Request a quote",
            [
                "Can you send me a quotation?",
                "I'd like a price estimate for a project.",
                "Please prepare a quote for a bulk order.",
                "Could I get a quote for ten units?",
                "Please quote me for five office chairs.",
            ],
            ["Product or service", "Quantity or scope"],
        ),
        template(
            "support",
            "Report a problem",
            [
                "I want to file a complaint.",
                "I have a complaint about your service.",
                "My purchase arrived broken and I need help.",
                "I need technical support for a problem.",
            ],
            ["What went wrong"],
        ),
        template(
            "callback",
            "Request a callback",
            ["Call me tomorrow.", "Can someone call me back later?", "Please ring me this afternoon."],
            ["Preferred callback time", "Phone number"],
        ),
        template(
            "order",
            "Check an order",
            [
                "Where is my order?",
                "Could you check the delivery status of my purchase?",
                "Has my order shipped yet?",
            ],
            ["Order reference"],
        ),
        template(
            "handoff",
            "Speak to a person",
            [
                "I want to speak to someone.",
                "Please connect me with a human agent.",
                "Let me talk to a member of your team.",
            ],
        ),
    ],
).model_dump()

DECIDE = Classifier(
    "request review",
    {
        "confirm": [
            "Yes, please.",
            "Yes, submit this request.",
            "That's correct, go ahead.",
            "Confirm my request.",
            "Yes.",
            "Please go ahead.",
            "I confirm.",
            "Yes, send it.",
        ],
        "stop": [
            "No.",
            "No thanks.",
            "Don't confirm.",
            "That's not correct.",
            "Don't submit this request.",
            "Cancel my request.",
            "Never mind, forget it.",
            "Stop, I've changed my mind.",
        ],
        "other": [
            "Thanks.",
            "I have a question.",
            "Maybe later.",
            "I'm not sure.",
            "Can I change the details?",
            "Yes, but change the time.",
            "Yes, submit this request tomorrow instead.",
            "Yes, I need to correct my answer.",
            "Can you confirm my request?",
            "I have not confirmed anything yet.",
            "What does that mean?",
            "No, I need to change something.",
        ],
    },
    min_score=0.78,
    close_call=0.055,
)


def configuration(ws):
    return db().intent_config.find_one({"_id": ws}, {"_id": 0, "revision": 1, "rules": 1}) or DEFAULTS


@lru_cache(maxsize=64)
def classifier(examples):
    return Classifier(
        "workspace request",
        {
            "!manage": INTENT.examples["manage"],
            "!other": [
                "I'm not looking to book anything.",
                "How much does it cost?",
                "Tell me about the product.",
                "Thanks, that's all.",
                "What are your opening hours?",
                "I don't want a callback.",
                "No need for a quotation.",
                "I don't have a complaint.",
                "Please don't transfer me.",
                "Hello, how are you?",
                "I already received my order.",
                "I already talked to someone.",
                "Do you offer refunds?",
                "I don't want to book anything.",
                "I do not want a quote.",
                "I'm just browsing.",
                "Yes, please.",
            ],
            **dict(examples),
        },
        min_score=0.69,
        close_call=0.045,
    )


def route(
    ws, channel, session, text, *, contact="", event="", preview=False, console=False, decision="", history=None
):
    """Return None only for the scheduling engine. Empty responses leave the native conversation alone."""
    data = db()
    source = channel if channel in ALL else "voice"
    key = hashlib.sha256(json.dumps([ws, channel, session, preview, console]).encode()).hexdigest()
    saved = data.intent_dialogs.find_one({"_id": key}) or {}
    if event:
        for past in saved.get("events", []):
            if past["id"] == event:
                return past["result"]
    config = configuration(ws)
    rules = {r["id"]: r for r in config["rules"]}
    state = saved.get("pending") if saved.get("until", 0) > now().timestamp() else None
    result = {}
    request = None

    def respond(status, line, **extra):
        return {**result, "status": status, "reply": line, **extra}

    def finish(response, pending=None):
        document = {
            "_id": key,
            "version": uid(),
            "pending": pending,
            "until": (now() + timedelta(minutes=30)).timestamp(),
            "expires": now() + timedelta(hours=24),
            "events": saved.get("events", []),
        }
        if event:
            document["events"] = [*document["events"][-19:], {"id": event, "result": response}]

        def store(tx=None):
            write = data.intent_dialogs.replace_one(
                {"_id": key, "version": saved.get("version")}, document, upsert=not saved, session=tx
            )
            if not write.matched_count and not write.upserted_id:
                raise HTTPException(409, "Conversation changed. Please try again.")
            if request:
                data.intent_requests.insert_one(request, session=tx)

        try:
            if request:
                with data.client.start_session() as tx:
                    tx.with_transaction(store)
            else:
                store()
        except (DuplicateKeyError, HTTPException):
            latest = data.intent_dialogs.find_one({"_id": key}) or {}
            for past in latest.get("events", []):
                if event and past["id"] == event:
                    return past["result"]
            raise HTTPException(409, "Conversation changed. Please try again.") from None
        return response

    if state and state["revision"] != config["revision"]:
        return finish(respond("changed", "The team changed its settings. Please describe your request again."))
    if not state:
        if decision:
            raise HTTPException(409, "This review has expired. Start a new conversation.")
        model = classifier(tuple((r["id"], tuple(r["examples"])) for r in rules.values()))
        earlier = next((m.get("content", "") for m in reversed(history or []) if m.get("role") == "assistant"), "")
        ranked = model.rank(text, earlier)
        if not ranked:
            return (
                respond("unavailable", "Intent detection is unavailable. Nothing was submitted.")
                if console
                else {}
            )
        (kind, score), (_, second) = ranked[:2]
        if score < model.min_score or kind == "!other":
            return respond("unmatched", "No clear match. Please describe what you need.") if console else {}
        if score - second < model.close_call:
            return respond("ambiguous", "Could you clarify what you would like help with?")
        if kind == "!manage":
            return respond("manage", "Use the private link from your booking to change or cancel it.")
        rule = rules[kind]
        result = {"intent": kind, "name": rule["name"], "action": rule["action"], "score": round(score, 3)}
        if not rule["enabled"] or source not in rule["channels"]:
            return respond("paused", "This rule is off for this channel.") if console else {}
        if source == "voice" and rule["action"] in NATIVE:
            return (
                respond("native", "The voice assistant handles this during the call. No team request was created.")
                if console
                else {}
            )
        if rule["action"] == "booking":
            return (
                respond(
                    "booking",
                    "This starts the booking assistant. Choose a service in Booking channels to test availability and confirmation.",
                )
                if console
                else None
            )
        state = {
            "id": uid(),
            "revision": config["revision"],
            "summary": text[:1500],
            "values": [],
            "match": result,
        }
    else:
        result = state["match"]
        rule = rules[result["intent"]]
        if decision:
            choice = [decision]
        else:
            ranked = DECIDE.rank(text)
            if not ranked:
                return respond("unavailable", "I couldn't verify your answer. Please try again.")
            (label, score), (_, runner_up) = ranked[:2]
            # Treat possible changes as unresolved. Submission needs a strong, unambiguous approval.
            threshold = 0.91 if label == "confirm" else DECIDE.min_score
            choice = [label] if score >= threshold and score - runner_up >= DECIDE.close_call else []
            if score >= DECIDE.min_score and not choice:
                choice = ["other"]
        if choice == ["stop"]:
            return finish(respond("cancelled", "Cancelled. Nothing was submitted."))
        if state.get("review"):
            if choice != ["confirm"]:
                return finish(
                    respond(
                        "review", "Please confirm the request or cancel it to start again.", fields=state["values"]
                    ),
                    state,
                )
        else:
            if decision:
                raise HTTPException(409, "Please answer the current question first.")
            label = rule["fields"][len(state["values"])]
            if len(text) > 500 or choice:
                return finish(
                    respond("collect", "Please provide a short answer for “" + label + "” or cancel."), state
                )
            if label.casefold() == "phone number" and not 7 <= sum(c.isdigit() for c in text) <= 15:
                return finish(respond("collect", "Please include a phone number with the area code."), state)
            state["values"].append({"label": label, "value": text})
    values = state["values"]
    if len(values) < len(rule["fields"]):
        label = rule["fields"][len(values)]
        return finish(
            respond("collect", f"Please provide the following detail — {label}.", asking=label, fields=values),
            state,
        )
    if rule["confirm"] and not state.get("review"):
        state["review"] = True
        details = " ".join(f"{v['label']}: {v['value']}." for v in values) if values else state["summary"][:220]
        return finish(
            respond(
                "review",
                f"{rule['name']}. {details} Send this request to the team? Please say yes or cancel.",
                fields=values,
            ),
            state,
        )
    if preview:
        return finish(
            respond("simulated", "Preview complete. The team would receive this request in Tasks.", fields=values)
        )
    request = {
        "_id": state["id"],
        "origin": "console" if console else "conversation",
        "workspace": ws,
        "channel": source,
        "contact": contact,
        "created": now(),
        "status": "open",
        "assigned": "",
        "version": 0,
        "fields": values,
        "summary": state["summary"],
        "revision": config["revision"],
        **result,
    }
    return finish(
        respond(
            "created", "Your request has been added to the team’s queue.", reference=state["id"], fields=values
        )
    )
