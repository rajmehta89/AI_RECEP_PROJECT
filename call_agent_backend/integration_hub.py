"""Workspace connectors and bounded, opt-in lead-event delivery."""
import http.client
import json
import logging
import re
import socket
from datetime import timedelta
from urllib.parse import urlencode, urlsplit
from uuid import uuid4

from pymongo import ReturnDocument
from safe_http import public_destination
from secret_store import decrypt_secret, encrypt_secret
from mongo_client import mongo_client as db
from timeutil import utc_now, utc_iso

logger = logging.getLogger(__name__)
CRM = {'hubspot', 'pipedrive'}
WEBHOOKS = {'slack', 'zapier', 'make', 'n8n', 'webhook'}
EMAIL_ALERTS = 'email-alerts'
EVENT_DESTINATIONS = WEBHOOKS | {EMAIL_ALERTS}
PROVIDERS = CRM | EVENT_DESTINATIONS
_indexes_ready = False


def collections():
    if not db.is_connected():
        raise ValueError('Database unavailable. Try again shortly.')
    return db.db.integration_connections, db.db.integration_deliveries


def key(workspace, provider):
    return f'{workspace}:{provider}'


def validate_config(provider, token='', endpoint='', domain='', recipient=None):
    if provider not in PROVIDERS:
        raise ValueError('Unknown integration')
    if provider == EMAIL_ALERTS:
        if not recipient:
            raise ValueError('Enter a recipient email address')
        return {'recipient': recipient}
    config = {'token': token.strip(), 'endpoint': endpoint.strip(), 'domain': domain.strip().lower()}
    if any('\r' in value or '\n' in value for value in config.values()):
        raise ValueError('Credentials cannot contain line breaks')
    if provider in CRM:
        if not config['token']:
            raise ValueError('Enter an access token')
        if provider == 'pipedrive' and not re.fullmatch(r'[a-z0-9][a-z0-9-]{0,62}\.pipedrive\.com', config['domain']):
            raise ValueError('Enter your company.pipedrive.com domain')
    else:
        parsed = urlsplit(config['endpoint'])
        if parsed.scheme != 'https' or not parsed.hostname or parsed.username or parsed.password or parsed.fragment or parsed.port not in (None, 443):
            raise ValueError('Use a public HTTPS webhook URL without login details or a fragment')
        host = parsed.hostname
        if provider == 'slack' and (host != 'hooks.slack.com' or not parsed.path.startswith('/services/')):
            raise ValueError('Use a Slack incoming webhook from hooks.slack.com/services/')
        if provider == 'zapier' and (host != 'hooks.zapier.com' or not parsed.path.startswith('/hooks/catch/')):
            raise ValueError('Use a Zapier Catch Hook URL from hooks.zapier.com/hooks/catch/')
        if provider == 'make' and not re.fullmatch(r'hook\.(?:[a-z0-9-]+\.)?make\.com', host):
            raise ValueError('Use your Make custom webhook URL from hook.make.com or a Make region')
        try:
            public_destination(config['endpoint'])
        except OSError:
            raise ValueError('The webhook host could not be resolved') from None
    return config


def request(method, url, headers=None, body=None):
    """Pin the public IP, preserve TLS verification, refuse redirects and cap bytes."""
    try:
        parsed, port, address = public_destination(url)
    except OSError:
        raise ValueError('The provider host could not be resolved') from None
    if parsed.scheme != 'https':
        raise ValueError('Integrations require HTTPS')
    connection = http.client.HTTPSConnection(parsed.hostname, port, timeout=8)
    connection._create_connection = lambda ignored, timeout, source_address=None: socket.create_connection(
        (address, port), timeout=timeout, source_address=source_address)
    data = json.dumps(body, ensure_ascii=False).encode() if body is not None else None
    if data and len(data) > 65536:
        raise ValueError('Integration payload exceeds 64 KB')
    try:
        connection.request(method, (parsed.path or '/') + ('?' + parsed.query if parsed.query else ''), body=data,
                           headers={'Accept': 'application/json', 'Accept-Encoding': 'identity', 'Content-Type': 'application/json', **(headers or {})})
        response = connection.getresponse()
        if response.status < 200 or response.status >= 300:
            raise ValueError(f'Provider returned HTTP {response.status}. Check credentials, permissions and account limits.')
        content = response.read(1024 * 1024 + 1)
        if len(content) > 1024 * 1024:
            raise ValueError('Provider response exceeds 1 MB')
        return content.decode('utf-8')
    except (OSError, http.client.HTTPException, UnicodeError):
        # Never include a request URL, token or remote response in an error.
        raise ValueError('Could not reach the provider securely. Check the connection and try again.') from None
    finally:
        connection.close()


def crm_contacts(provider, config, cursor=None, contact_id=None, limit=50):
    if provider == 'hubspot':
        base = 'https://api.hubapi.com/crm/objects/2026-09/contacts'
        params = {'properties': 'firstname,lastname,email,phone,mobilephone,company', 'limit': limit}
        if cursor:
            params['after'] = cursor
        headers = {'Authorization': 'Bearer ' + config['token']}
    else:
        base = 'https://' + config['domain'] + '/api/v2/persons'
        params = {'limit': limit}
        if cursor:
            params['cursor'] = cursor
        headers = {'x-api-token': config['token']}
    if contact_id:
        if not re.fullmatch(r'[0-9]{1,40}', contact_id):
            raise ValueError('Invalid contact ID')
        base += '/' + contact_id
        params.pop('limit', None)
    try:
        result = json.loads(request('GET', base + '?' + urlencode(params), headers))
        if provider == 'hubspot':
            rows = [result] if contact_id else result.get('results', [])
            after = result.get('paging', {}).get('next', {}).get('after')
            contacts = []
            for row in rows:
                p = row.get('properties') or {}
                contacts.append({'id': str(row['id']), 'name': ' '.join(filter(None, [p.get('firstname'), p.get('lastname')])) or p.get('email') or 'Unnamed contact',
                                 'email': p.get('email') or '', 'phone': p.get('phone') or p.get('mobilephone') or '', 'company': p.get('company') or ''})
        else:
            if not result.get('success'):
                raise ValueError('Pipedrive did not accept this request')
            rows = [result['data']] if contact_id else result.get('data') or []
            after = (result.get('additional_data') or {}).get('next_cursor')
            def first(values):
                return next((v.get('value', '') for v in (values or []) if isinstance(v, dict) and v.get('primary')), '') or next((v.get('value', '') for v in (values or []) if isinstance(v, dict)), '')
            contacts = [{'id': str(r['id']), 'name': r.get('name') or 'Unnamed contact', 'email': first(r.get('emails')), 'phone': first(r.get('phones')), 'company': ''} for r in rows]
        return {'contacts': contacts[:50], 'next_cursor': str(after) if after is not None else None}
    except (KeyError, TypeError, json.JSONDecodeError):
        raise ValueError('The provider returned an unexpected contact response') from None


def public_connection(row):
    if not row:
        return None
    result = {name: row.get(name) for name in ('provider', 'revision', 'enabled', 'verified_at', 'updated_at', 'last_status', 'last_error')}
    if row.get('provider') == EMAIL_ALERTS:
        result.update(recipient=row.get('recipient'), verified_mode=row.get('verified_mode'))
    return result


def load(workspace, provider):
    connections, _ = collections()
    row = connections.find_one({'_id': key(workspace, provider), 'workspace_id': workspace})
    if not row:
        raise ValueError('Save this connection first')
    config = json.loads(decrypt_secret(row['secret']) or '{}')
    if not config:
        raise ValueError('Re-enter credentials; the saved connection could not be read')
    return row, config


def lead_event(event_id, event_type, lead, source):
    contact = {field: str(lead.get(field) or '')[:500] for field in ('name', 'phone', 'email', 'company')}
    return {
        'id': event_id,
        'type': event_type,
        'created_at': utc_iso(utc_now()),
        'data': {**contact, 'id': str(lead['_id']), 'source': source},
    }


def enqueue_lead(lead, workspace, source):
    """No network on the lead write path. Each subscriber/event has one durable job."""
    try:
        connections, deliveries = collections()
        for row in connections.find({'workspace_id': workspace, 'provider': {'$in': list(EVENT_DESTINATIONS)}, 'enabled': True}):
            event_id = 'lead.created:' + str(lead['_id'])
            job_id = row['_id'] + ':' + row['revision'] + ':' + event_id
            deliveries.update_one({'_id': job_id}, {'$setOnInsert': {
                'workspace_id': workspace, 'provider': row['provider'], 'revision': row['revision'],
                'event': lead_event(event_id, 'lead.created', lead, source),
                'status': 'pending', 'attempts': 0, 'next_at': utc_now(), 'created_at': utc_now(), 'expires_at': utc_now() + timedelta(days=30),
            }}, upsert=True)
    except Exception:
        logger.warning('Could not enqueue integration lead event', exc_info=False)


def email_delivery_mode(workspace):
    from booking_connections import saved
    from booking_mail import live_mail, local_mail
    from email_service import email_service

    if local_mail():
        return 'capture'
    if not live_mail():
        return 'paused'
    return 'live' if saved(workspace, 'smtp') or email_service.configured else 'unconfigured'


def deliver_email(config, event, workspace, *, verified_mode=None):
    from booking_mail import send_mail

    mode = email_delivery_mode(workspace)
    if mode == 'paused':
        raise ValueError('Email delivery is paused on this server')
    if mode == 'unconfigured':
        raise ValueError('Configure a sender mailbox to send email alerts')
    if event['type'] == 'lead.created' and mode != verified_mode:
        raise ValueError('Send a sample email in the current delivery mode and enable alerts again')

    sample = event['type'] == 'connection.test'
    subject = 'RelayDesk sample lead alert' if sample else 'New RelayDesk lead'
    data = event['data']
    fields = ('Name', 'Phone', 'Email', 'Company', 'Source', 'ID')
    body = '\n'.join([
        'This sample uses example data.' if sample else 'A new lead was added in RelayDesk.', '',
        *(f'{label}: {data.get(label.lower()) or "—"}' for label in fields),
        '', f'Event: {event["type"]}', f'Event ID: {event["id"]}', f'Created: {event["created_at"]}',
    ])
    try:
        sent = send_mail(workspace, config['recipient'], subject, body)
    except (OSError, ValueError):
        sent = False
    if not sent:
        raise ValueError('Email delivery failed. Check the sender mailbox and try again')
    return mode


def deliver(provider, config, event, *, workspace=None, verified_mode=None):
    if provider == EMAIL_ALERTS:
        return deliver_email(config, event, workspace, verified_mode=verified_mode)
    headers = {'X-RelayDesk-Event-Id': event['id']}
    if config.get('token'):
        headers['x-make-apikey' if provider == 'make' else 'Authorization'] = config['token'] if provider == 'make' else 'Bearer ' + config['token']
    payload = event
    if provider == 'slack':
        d = event['data']
        # Plain-text Block Kit prevents mentions and user-supplied Slack markup.
        text = 'RelayDesk connection test' if event['type'] == 'connection.test' else 'New RelayDesk lead'
        payload = {'text': text, 'blocks': [{'type': 'section', 'text': {'type': 'plain_text', 'text': text + '\n' + '\n'.join(str(d.get(k) or '') for k in ('name', 'email', 'phone'))}}]}
    request('POST', config['endpoint'], headers, payload)


def tick():
    global _indexes_ready
    if not db.is_connected():
        return
    connections, deliveries = collections()
    if not _indexes_ready:
        deliveries.create_index([('status', 1), ('next_at', 1)])
        deliveries.create_index([('workspace_id', 1), ('created_at', -1)])
        deliveries.create_index('expires_at', expireAfterSeconds=0)
        connections.create_index('workspace_id')
        _indexes_ready = True
    now = utc_now()
    for _ in range(5):
        claim = uuid4().hex
        job = deliveries.find_one_and_update(
            {'$or': [{'status': 'pending', 'next_at': {'$lte': now}}, {'status': 'delivering', 'lease_until': {'$lte': now}}]},
            {'$set': {'status': 'delivering', 'lease_until': now + timedelta(minutes=2), 'claim': claim}, '$inc': {'attempts': 1}},
            sort=[('created_at', 1)], return_document=ReturnDocument.AFTER)
        if not job:
            break
        outcome = {}
        try:
            row, config = load(job['workspace_id'], job['provider'])
            if not row.get('enabled') or row['revision'] != job['revision']:
                outcome = {'status': 'cancelled'}
            else:
                deliver(job['provider'], config, job['event'], workspace=job['workspace_id'], verified_mode=row.get('verified_mode'))
                outcome = {'status': 'delivered', 'finished_at': utc_now(), 'error': None}
                connections.update_one({'_id': row['_id'], 'revision': row['revision']}, {'$set': {'last_status': 'delivered', 'last_error': None, 'verified_at': utc_now()}})
        except ValueError as error:
            outcome = {'status': 'failed' if job['attempts'] >= 5 else 'pending', 'error': str(error), 'next_at': utc_now() + timedelta(seconds=min(3600, 30 * 2 ** job['attempts']))}
        except Exception:
            outcome = {'status': 'failed' if job['attempts'] >= 5 else 'pending', 'error': 'Delivery unavailable. Check the connection.', 'next_at': utc_now() + timedelta(minutes=5)}
        deliveries.update_one({'_id': job['_id'], 'claim': claim}, {'$set': outcome, '$unset': {'claim': '', 'lease_until': ''}})
