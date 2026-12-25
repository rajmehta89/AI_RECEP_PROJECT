"""Durable daily integration refresh for the store connected to this CRM database."""
import asyncio
import logging
import threading
import uuid
from datetime import datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError, available_timezones

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from brain_service import brain_service
from catalogue_import import import_bigcommerce
from mongo_client import mongo_client as db
from routers.inbox_api import _serialize
from routers.shopify_api import _apply_saved_shopify_config, shopify_sync
from auth_service import require_permission
from secret_store import encrypt_secret, decrypt_secret
from shopify_service import shopify_service
from timeutil import utc_now

router = APIRouter(prefix="/api/integration-refresh", tags=["integration refresh"], dependencies=[Depends(require_permission("manage_integrations"))])
KEY = {"key": "integration_refresh"}
REMOTE = {"web", "woocommerce", "product_feed", "bigcommerce"}
DEFAULT = {"enabled": False, "times": ["03:00"], "zone": "UTC"}
logger = logging.getLogger(__name__)


class Schedule(BaseModel):
    enabled: bool
    times: list[str] = Field(min_length=1, max_length=24)
    zone: str = Field(max_length=100)
    revision: int = Field(ge=0)


class Credential(BaseModel):
    store_hash: str = Field(pattern=r"^[a-z0-9]{2,50}$")
    token: str = Field(min_length=1, max_length=500)
    currency: str = Field(pattern=r"^[A-Z]{3}$")


def next_time(config, now):
    zone = ZoneInfo(config["zone"])
    local_day = now.replace(tzinfo=timezone.utc).astimezone(zone).date()
    for offset in range(3):
        day = local_day + timedelta(days=offset)
        for value in sorted(set(config["times"])):
            local = datetime.combine(day, time.fromisoformat(value), zone)
            moment = local.astimezone(timezone.utc).replace(tzinfo=None)
            # Use the first occurrence on a repeated hour. Skip a nonexistent local time.
            roundtrip = moment.replace(tzinfo=timezone.utc).astimezone(zone)
            if moment > now and roundtrip.replace(tzinfo=None) == local.replace(tzinfo=None):
                return moment
    raise ValueError("No valid next schedule time")


def settings():
    if not db.is_connected():
        raise HTTPException(503, "Database unavailable")
    db.platform_settings.update_one(KEY, {"$setOnInsert": {"schedule": DEFAULT, "revision": 0}}, upsert=True)
    return db.platform_settings


def sources():
    _apply_saved_shopify_config()
    result = []
    if shopify_service.configured:
        result.append({"id": "shopify:catalog", "name": "Shopify", "kind": "shopify", "ready": True})
    keys = set(db.db.catalogue_credentials.distinct("_id"))
    for row in db.brain_sources.find({"source_type": {"$in": list(REMOTE | {"catalogue_file", "pdf"})}}, {"source_id": 1, "source_name": 1, "source_type": 1, "updated_at": 1}):
        kind, sid = row["source_type"], row["source_id"]
        ready = kind in REMOTE and (kind != "bigcommerce" or sid in keys)
        result.append({"id": sid, "name": row["source_name"], "kind": kind, "ready": ready, "updated_at": row.get("updated_at"),
                       "reason": None if ready else ("Save a read-only token" if kind == "bigcommerce" else "Upload a new file to refresh")})
    return result


@router.get("")
def get_settings():
    state = settings().find_one(KEY)
    return _serialize({"schedule": state["schedule"], "revision": state["revision"], "next_at": state.get("next_at"),
                       "running": bool(state.get("run_id")), "queued": bool(state.get("requested")), "history": state.get("history", []),
                       "sources": sources()})


@router.get("/zones")
def zones():
    return sorted(available_timezones())


@router.put("")
def save(payload: Schedule):
    try:
        for value in payload.times:
            if time.fromisoformat(value).strftime("%H:%M") != value:
                raise ValueError()
        config = {"enabled": payload.enabled, "zone": payload.zone, "times": sorted(set(payload.times))}
        upcoming = next_time(config, utc_now())
    except (ZoneInfoNotFoundError, ValueError):
        raise HTTPException(422, "Choose a valid time zone and 24-hour times (HH:MM)")
    result = settings().update_one({**KEY, "revision": payload.revision}, {"$set": {"schedule": config, "next_at": upcoming if config["enabled"] else None}, "$inc": {"revision": 1}})
    if not result.matched_count:
        raise HTTPException(409, "Another user changed the schedule. Reload before saving.")
    return {"success": True}


@router.post("/run", status_code=202)
def request_run():
    result = settings().update_one({**KEY, "run_id": None, "requested": {"$ne": True}}, {"$set": {"requested": True}})
    if not result.matched_count:
        raise HTTPException(409, "A refresh is already queued or running")
    return {"success": True}


@router.put("/bigcommerce")
def credential(payload: Credential):
    settings()
    sid = "bigcommerce:" + payload.store_hash
    if not db.brain_sources.find_one({"source_id": sid, "source_type": "bigcommerce"}, {"_id": 1}):
        raise HTTPException(404, "Import this store in Knowledge first")
    db.db.catalogue_credentials.update_one({"_id": sid}, {"$set": {"token": encrypt_secret(payload.token), "currency": payload.currency}}, upsert=True)
    return {"success": True}


@router.delete("/bigcommerce/{store_hash}")
def forget_credential(store_hash: str):
    settings()
    db.db.catalogue_credentials.delete_one({"_id": "bigcommerce:" + store_hash})
    return {"success": True}


def refresh(source):
    sid = source["id"]
    current = db.brain_sources.find_one({"source_id": sid}, {"_id": 1, "updated_at": 1})

    def unchanged(session):
        if not current or not db.brain_sources.find_one(current, {"_id": 1}, session=session):
            raise ValueError("Source changed during refresh")

    if source["kind"] != "shopify" and not current:
        raise ValueError("Source was removed")
    if source["kind"] == "shopify":
        shopify_service.refresh_catalog()
        shopify_sync("all")
        if current:
            brain_service.ingest_shopify_catalog(on_commit=unchanged)
    elif source["kind"] == "bigcommerce":
        saved = db.db.catalogue_credentials.find_one({"_id": sid})
        token = decrypt_secret(saved["token"]) if saved else ""
        if not token:
            raise ValueError("Reconnect this store in Settings")
        import_bigcommerce(brain_service, sid.split(":", 1)[1], token, saved["currency"], on_commit=unchanged)
    else:
        brain_service.resync_source(sid, on_commit=unchanged)


def tick():
    if not db.is_connected():
        return
    now = utc_now()
    collection = db.platform_settings
    doc = collection.find_one({**KEY, "$or": [{"requested": True}, {"next_at": {"$type": "date", "$lte": now}}, {"lease_until": {"$lte": now}}]})
    if not doc or (doc.get("lease_until") and doc["lease_until"] > now):
        return
    token = uuid.uuid4().hex
    due = doc.get("next_at") and doc["next_at"] <= now
    fields = {"run_id": token, "requested": False, "lease_until": now + timedelta(minutes=3)}
    if due:
        fields["next_at"] = next_time(doc["schedule"], now)
    guard = {**KEY, "revision": doc["revision"], "run_id": doc.get("run_id"), "requested": doc.get("requested"),
             "next_at": doc.get("next_at"), "lease_until": doc.get("lease_until")}
    if not collection.update_one(guard, {"$set": fields}).matched_count:
        return
    stop = threading.Event()
    def renew():
        while not stop.wait(30):
            try:
                if not collection.update_one({**KEY, "run_id": token}, {"$set": {"lease_until": utc_now() + timedelta(minutes=3)}}).matched_count:
                    stop.set()
            except Exception:
                logger.exception("Refresh lease renewal failed")
    threading.Thread(target=renew, daemon=True).start()
    report = {"started_at": now, "trigger": "recovery" if doc.get("run_id") else "manual" if doc.get("requested") else "scheduled", "results": []}
    try:
        for source in sources():
            if stop.is_set():
                return
            result = {"name": source["name"], "id": source["id"]}
            if not source["ready"]:
                result.update(status="skipped", detail=source["reason"])
            else:
                try:
                    refresh(source)
                    result.update(status="success")
                except Exception as exc:
                    result.update(status="failed", detail=f"{type(exc).__name__}. Check the source connection and retry.")
            report["results"].append(result)
    except Exception:
        report["error"] = "Unable to list sources. Check database connectivity."
    finally:
        stop.set()
        report["finished_at"] = utc_now()
        collection.update_one({**KEY, "run_id": token}, {"$unset": {"run_id": "", "lease_until": ""},
            "$push": {"history": {"$each": [report], "$position": 0, "$slice": 12}}})


async def worker(operation, seconds):
    while True:
        try:
            await asyncio.to_thread(operation)
        except Exception:
            logger.exception("Background task %s failed", operation.__name__)
        await asyncio.sleep(seconds)
