"""Connection management. Credentials never leave the server after saving."""
import json
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, EmailStr, Field

from auth_service import require_permission, can_assign_conversations
from secret_store import encrypt_secret
from timeutil import utc_now
from routers.inbox_api import _serialize
import integration_hub as hub

manager = require_permission('manage_integrations')
router = APIRouter(prefix='/api/integrations', tags=['Integrations'], dependencies=[Depends(manager)])


class Connection(BaseModel):
    token: str = Field(default='', max_length=3000)
    endpoint: str = Field(default='', max_length=2048)
    domain: str = Field(default='', max_length=100)
    recipient: EmailStr | None = None


class Enable(BaseModel):
    enabled: bool
    revision: str = Field(min_length=1, max_length=50)


def workspace(user):
    return str(user.get('workspace_id') or 'default')


def provider_exists(provider):
    if provider not in hub.PROVIDERS:
        raise HTTPException(404, 'Unknown integration')


def controlled(action):
    try:
        return action()
    except ValueError as error:
        raise HTTPException(422, str(error)) from None


@router.get('')
def list_connections(user=Depends(manager)):
    connections, deliveries = controlled(hub.collections)
    space = workspace(user)
    return _serialize({'connections': [hub.public_connection(row) for row in connections.find({'workspace_id': space})],
                       'deliveries': [{k: row.get(k) for k in ('provider', 'status', 'attempts', 'error', 'created_at', 'finished_at')} | {'event': row['event']['type']} for row in deliveries.find({'workspace_id': space}).sort('created_at', -1).limit(20)],
                       'email_delivery_mode': hub.email_delivery_mode(space)})


@router.put('/{provider}')
def save_connection(provider: str, payload: Connection, user=Depends(manager)):
    provider_exists(provider)
    config = controlled(lambda: hub.validate_config(provider, **payload.model_dump()))
    if provider in hub.CRM:
        controlled(lambda: hub.crm_contacts(provider, config, limit=1))
    connections, _ = controlled(hub.collections)
    space = workspace(user)
    now = utc_now()
    row = {'_id': hub.key(space, provider), 'workspace_id': space, 'provider': provider, 'revision': uuid4().hex,
           'secret': encrypt_secret(json.dumps(config)), 'enabled': False, 'updated_at': now, 'updated_by': str(user.get('_id') or user.get('id')),
           'verified_at': now if provider in hub.CRM else None, 'last_status': 'verified' if provider in hub.CRM else 'saved', 'last_error': None}
    if provider == hub.EMAIL_ALERTS:
        row['recipient'] = config['recipient']
    connections.replace_one({'_id': row['_id']}, row, upsert=True)
    return _serialize(hub.public_connection(row))


@router.delete('/{provider}')
def remove_connection(provider: str, user=Depends(manager)):
    provider_exists(provider)
    connections, deliveries = controlled(hub.collections)
    space = workspace(user)
    connections.delete_one({'_id': hub.key(space, provider), 'workspace_id': space})
    deliveries.update_many({'workspace_id': space, 'provider': provider, 'status': 'pending'}, {'$set': {'status': 'cancelled'}})
    return {'success': True}


@router.patch('/{provider}/events')
def enable_events(provider: str, payload: Enable, user=Depends(manager)):
    if provider not in hub.EVENT_DESTINATIONS:
        raise HTTPException(404, 'This integration does not receive lead events')
    connections, deliveries = controlled(hub.collections)
    space = workspace(user)
    current = connections.find_one({'_id': hub.key(space, provider), 'revision': payload.revision})
    if payload.enabled and current and not current.get('verified_at'):
        raise HTTPException(422, 'Send a sample event successfully before enabling automatic delivery')
    if payload.enabled and current and provider == hub.EMAIL_ALERTS:
        mode = hub.email_delivery_mode(space)
        if mode not in ('capture', 'live') or mode != current.get('verified_mode'):
            raise HTTPException(422, 'Send a sample email in the current delivery mode before enabling alerts')
    # A new revision invalidates previously queued messages even after re-enabling.
    revision = uuid4().hex
    result = connections.update_one({'_id': hub.key(space, provider), 'revision': payload.revision}, {'$set': {'enabled': payload.enabled, 'revision': revision, 'updated_at': utc_now()}})
    if not result.matched_count:
        raise HTTPException(409, 'Connection changed. Refresh before enabling events.')
    deliveries.update_many({'workspace_id': space, 'provider': provider, 'status': 'pending', 'revision': payload.revision}, {'$set': {'status': 'cancelled'}})
    return {'success': True}


@router.post('/{provider}/test')
def test_connection(provider: str, user=Depends(manager)):
    provider_exists(provider)
    space = workspace(user)
    row, config = controlled(lambda: hub.load(space, provider))
    updates = {'last_status': 'verified', 'last_error': None}
    if provider in hub.CRM:
        controlled(lambda: hub.crm_contacts(provider, config, limit=1))
        message = 'Credentials verified'
    else:
        sample = {
            '_id': 'example-lead', 'name': 'Example caller', 'email': 'caller@example.invalid',
            'phone': '+15555550123', 'company': 'Example company',
        }
        event = hub.lead_event(uuid4().hex, 'connection.test', sample, 'test')
        mode = controlled(lambda: hub.deliver(provider, config, event, workspace=space))
        message = 'Provider accepted the test'
        if provider == hub.EMAIL_ALERTS:
            updates['verified_mode'] = mode
            if row.get('verified_mode') != mode:
                updates.update(enabled=False, revision=uuid4().hex)
            message = 'Sample email captured in Mailpit' if mode == 'capture' else 'Sample email accepted by the sender'
    connections, _ = controlled(hub.collections)
    result = connections.update_one({'_id': row['_id'], 'revision': row['revision']}, {'$set': {**updates, 'verified_at': utc_now()}})
    if not result.matched_count:
        raise HTTPException(409, 'Connection changed. Refresh before testing again.')
    return {'success': True, 'message': message}


@router.get('/{provider}/contacts')
def contacts(provider: str, cursor: str | None = Query(default=None, max_length=500), user=Depends(manager)):
    if provider not in hub.CRM:
        raise HTTPException(404, 'Contact preview is not supported')
    _, config = controlled(lambda: hub.load(workspace(user), provider))
    return controlled(lambda: hub.crm_contacts(provider, config, cursor))


@router.post('/{provider}/contacts/{contact_id}/import')
def import_contact(provider: str, contact_id: str, user=Depends(manager), lead_user=Depends(require_permission('manage_assigned_leads'))):
    if provider not in hub.CRM:
        raise HTTPException(404, 'Contact import is not supported')
    _, config = controlled(lambda: hub.load(workspace(user), provider))
    rows = controlled(lambda: hub.crm_contacts(provider, config, contact_id=contact_id))['contacts']
    if not rows:
        raise HTTPException(404, 'Contact not found')
    contact = rows[0]
    import phonenumbers
    try:
        number = phonenumbers.parse(contact['phone'], None)
        if not phonenumbers.is_valid_number(number):
            raise ValueError()
        contact['phone'] = phonenumbers.format_number(number, phonenumbers.PhoneNumberFormat.E164)
    except (ValueError, phonenumbers.NumberParseException):
        raise HTTPException(422, 'This contact needs a valid phone number with country code before importing')
    from routers.leads_api_mongo import add_lead
    return add_lead(contact, owner=None if can_assign_conversations(lead_user) else str(lead_user['_id']), workspace_id=workspace(user), source=provider)
