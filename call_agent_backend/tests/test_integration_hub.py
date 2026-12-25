import json
from types import SimpleNamespace
from unittest.mock import MagicMock
from urllib.parse import urlsplit

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

import integration_hub as hub
import auth_service
from auth_service import require_user
from routers import integrations_api as routes
from secret_store import encrypt_secret, decrypt_secret


@pytest.fixture(autouse=True)
def isolated_roles(monkeypatch):
    monkeypatch.setattr(auth_service, 'role_document', lambda name: {'permissions': ['*'] if name in {'admin', 'owner'} else []})


@pytest.fixture
def store(monkeypatch):
    connections, deliveries = MagicMock(), MagicMock()
    monkeypatch.setattr(hub, 'collections', lambda: (connections, deliveries))
    return connections, deliveries


@pytest.fixture
def client():
    app = FastAPI()
    app.include_router(routes.router)
    app.dependency_overrides[require_user] = lambda: {'_id': 'admin', 'role': 'admin', 'workspace_id': 'workspace-a', 'permissions': ['*']}
    return TestClient(app)


@pytest.mark.parametrize('provider,url', [
    ('slack', 'https://evil.example/services/abc'),
    ('slack', 'https://hooks.slack.com.evil.example/services/abc'),
    ('zapier', 'https://hooks.zapier.com/other'),
    ('make', 'https://hook.make.com.evil.example/abc'),
    ('n8n', 'http://public.example/webhook/abc'),
    ('webhook', 'https://user:password@public.example/hook'),
    ('webhook', 'https://public.example:444/hook'),
    ('webhook', 'https://public.example/hook#fragment'),
])
def test_reject_invalid_webhook_destinations(provider, url):
    with pytest.raises(ValueError):
        hub.validate_config(provider, endpoint=url)


def test_private_destinations_and_dns_failures_are_controlled(monkeypatch):
    monkeypatch.setattr(hub, 'public_destination', lambda url: (_ for _ in ()).throw(ValueError('Private destination')))
    with pytest.raises(ValueError, match='Private'):
        hub.validate_config('webhook', endpoint='https://127.0.0.1/hook')
    monkeypatch.setattr(hub, 'public_destination', lambda url: (_ for _ in ()).throw(OSError('private-detail')))
    with pytest.raises(ValueError, match='could not be resolved'):
        hub.validate_config('n8n', endpoint='https://example.invalid/hook')


@pytest.mark.parametrize('domain', ['evil.example', 'user@company.pipedrive.com', 'company.pipedrive.com/path', 'company.pipedrive.com:443'])
def test_pipedrive_domain_is_fixed(domain):
    with pytest.raises(ValueError):
        hub.validate_config('pipedrive', token='synthetic', domain=domain)


def test_header_injection_rejected():
    with pytest.raises(ValueError):
        hub.validate_config('hubspot', token='token\r\nInjected: header')


def test_hubspot_maps_contacts_and_continuation(monkeypatch):
    request = MagicMock(return_value=json.dumps({'results': [{'id': '123', 'properties': {'firstname': 'Jane', 'lastname': 'Doe', 'mobilephone': '+14155552671', 'email': 'jane@example.invalid'}}], 'paging': {'next': {'after': '456'}}}))
    monkeypatch.setattr(hub, 'request', request)
    result = hub.crm_contacts('hubspot', {'token': 'synthetic'}, cursor='123')
    assert result['contacts'][0]['name'] == 'Jane Doe'
    assert result['contacts'][0]['phone'] == '+14155552671'
    assert result['next_cursor'] == '456'
    assert request.call_args.args[1].startswith('https://api.hubapi.com/crm/objects/2026-09/contacts?')
    assert request.call_args.args[2] == {'Authorization': 'Bearer synthetic'}


def test_pipedrive_maps_v2_primary_contact_fields(monkeypatch):
    request = MagicMock(return_value=json.dumps({'success': True, 'data': [{'id': 23, 'name': 'Jane', 'emails': [{'value': 'other@example.invalid'}, {'value': 'jane@example.invalid', 'primary': True}], 'phones': [{'value': '+14155552671'}]}], 'additional_data': {'next_cursor': 'next'}}))
    monkeypatch.setattr(hub, 'request', request)
    result = hub.crm_contacts('pipedrive', {'domain': 'sample.pipedrive.com', 'token': 'synthetic'})
    assert result['contacts'][0]['email'] == 'jane@example.invalid'
    assert result['next_cursor'] == 'next'
    assert request.call_args.args[2] == {'x-api-token': 'synthetic'}


def test_request_pins_ip_and_rejects_redirect(monkeypatch):
    monkeypatch.setattr(hub, 'public_destination', lambda url: (urlsplit(url), 443, '93.184.216.34'))
    response = SimpleNamespace(status=302)
    connection = MagicMock()
    connection.getresponse.return_value = response
    constructor = MagicMock(return_value=connection)
    monkeypatch.setattr(hub.http.client, 'HTTPSConnection', constructor)
    with pytest.raises(ValueError, match='HTTP 302'):
        hub.request('POST', 'https://hooks.example/hook', body={'sample': True})
    constructor.assert_called_once_with('hooks.example', 443, timeout=8)
    connection.close.assert_called_once()
    response = MagicMock(status=200)
    response.read.return_value = b'x' * (1024 * 1024 + 1)
    connection.getresponse.return_value = response
    with pytest.raises(ValueError, match='exceeds 1 MB'):
        hub.request('GET', 'https://api.example/contacts')


def test_save_encrypts_credentials_and_scopes_workspace(client, store, monkeypatch):
    connections, _ = store
    monkeypatch.setattr(hub, 'crm_contacts', lambda *args, **kwargs: {'contacts': [], 'next_cursor': None})
    result = client.put('/api/integrations/hubspot', json={'token': 'synthetic-private-token'})
    assert result.status_code == 200
    assert 'synthetic-private-token' not in result.text
    row = connections.replace_one.call_args.args[1]
    assert row['workspace_id'] == 'workspace-a'
    assert row['enabled'] is False
    assert row['secret'].startswith('enc:v1:')
    assert json.loads(decrypt_secret(row['secret']))['token'] == 'synthetic-private-token'


def test_invalid_credentials_do_not_replace_working_connection(client, store, monkeypatch):
    def fail(*args, **kwargs):
        raise ValueError('Provider returned HTTP 401')
    monkeypatch.setattr(hub, 'crm_contacts', fail)
    assert client.put('/api/integrations/hubspot', json={'token': 'synthetic'}).status_code == 422
    store[0].replace_one.assert_not_called()


def test_unauthenticated_and_agent_cannot_manage_connections():
    app = FastAPI()
    app.include_router(routes.router)
    client = TestClient(app)
    assert client.get('/api/integrations').status_code == 401
    app.dependency_overrides[require_user] = lambda: {'_id': 'agent', 'role': 'agent', 'workspace_id': 'a', 'permissions': []}
    assert client.get('/api/integrations').status_code == 403


def test_enable_requires_successful_test_and_current_revision(client, store):
    connections, _ = store
    connections.find_one.return_value = {'verified_at': None}
    result = client.patch('/api/integrations/slack/events', json={'enabled': True, 'revision': 'old'})
    assert result.status_code == 422
    connections.update_one.assert_not_called()
    connections.find_one.return_value = {'verified_at': 'yesterday'}
    connections.update_one.return_value.matched_count = 0
    assert client.patch('/api/integrations/slack/events', json={'enabled': True, 'revision': 'old'}).status_code == 409


def test_list_never_returns_secrets_or_contact_payloads(client, store):
    connections, deliveries = store
    connections.find.return_value = [{'provider': 'slack', 'secret': 'do-not-leak', 'workspace_id': 'workspace-a'}]
    deliveries.find.return_value.sort.return_value.limit.return_value = [{'provider': 'slack', 'event': {'type': 'lead.created', 'data': {'phone': 'private-phone'}}}]
    result = client.get('/api/integrations')
    assert result.status_code == 200
    assert 'do-not-leak' not in result.text and 'private-phone' not in result.text
    connections.find.assert_called_once_with({'workspace_id': 'workspace-a'})
    deliveries.find.assert_called_once_with({'workspace_id': 'workspace-a'})


def test_sample_webhook_matches_live_lead_fields(client, store, monkeypatch):
    connections, deliveries = store
    row = {'_id': 'workspace-a:webhook', 'provider': 'webhook', 'revision': 'r1'}
    config = {'endpoint': 'https://example.com/relaydesk'}
    monkeypatch.setattr(hub, 'load', lambda *args: (row, config))
    request = MagicMock(return_value='ok')
    monkeypatch.setattr(hub, 'request', request)

    assert client.post('/api/integrations/webhook/test').status_code == 200
    sample_event = request.call_args.args[3]
    connections.find.return_value = [row]
    hub.enqueue_lead({'_id': 'lead-1', 'name': 'Test fixture'}, 'workspace-a', 'manual')
    live_event = deliveries.update_one.call_args.args[1]['$setOnInsert']['event']

    assert sample_event.keys() == live_event.keys()
    assert sample_event['data'].keys() == live_event['data'].keys()
    assert all(sample_event['data'].values())
    assert sample_event['created_at'].endswith('Z')
    assert sample_event['type'] == 'connection.test'
    assert live_event['type'] == 'lead.created'


def test_email_alert_configuration_validates_and_saves_disabled(client, store):
    connections, _ = store
    assert client.put('/api/integrations/email-alerts', json={'recipient': 'invalid'}).status_code == 422
    assert client.put('/api/integrations/email-alerts', json={}).status_code == 422
    connections.replace_one.assert_not_called()

    inbox = 'alerts@example.com'
    result = client.put('/api/integrations/email-alerts', json={'recipient': inbox})
    assert result.status_code == 200
    assert result.json()['recipient'] == inbox
    assert not result.json()['enabled']
    assert 'secret' not in result.json()
    saved = connections.replace_one.call_args.args[1]
    assert json.loads(decrypt_secret(saved['secret'])) == {'recipient': inbox}


def test_sample_email_verifies_current_mode_and_targets_saved_inbox(client, store, monkeypatch):
    import booking_mail

    connections, _ = store
    row = {'_id': 'workspace-a:email-alerts', 'revision': 'r1'}
    config = {'recipient': 'alerts@example.com'}
    monkeypatch.setattr(hub, 'load', lambda *args: (row, config))
    monkeypatch.setenv('BOOKING_LOCAL_MAIL', 'true')
    send_mail = MagicMock(return_value=True)
    monkeypatch.setattr(booking_mail, 'send_mail', send_mail)
    response = client.post('/api/integrations/email-alerts/test')
    assert response.status_code == 200
    assert response.json()['message'] == 'Sample email captured in Mailpit'
    workspace, recipient, subject, body = send_mail.call_args.args
    assert (workspace, recipient) == ('workspace-a', config['recipient'])
    assert subject == 'RelayDesk sample lead alert'
    assert 'Event: connection.test' in body and 'Email: caller@example.invalid' in body
    updates = connections.update_one.call_args.args[1]['$set']
    assert updates['verified_mode'] == 'capture' and not updates['enabled']


def test_email_alerts_require_a_test_in_current_mode(client, store, monkeypatch):
    import booking_mail

    connections, _ = store
    config = {'recipient': 'alerts@example.com'}
    connections.find_one.return_value = {'verified_at': 'yesterday', 'verified_mode': 'capture'}
    monkeypatch.setattr(hub, 'email_delivery_mode', lambda workspace: 'live')
    send_mail = MagicMock(return_value=True)
    monkeypatch.setattr(booking_mail, 'send_mail', send_mail)
    result = client.patch('/api/integrations/email-alerts/events', json={'enabled': True, 'revision': 'r1'})
    assert result.status_code == 422
    connections.update_one.assert_not_called()
    event = hub.lead_event('lead.created:1', 'lead.created', {'_id': '1'}, 'manual')
    with pytest.raises(ValueError, match='current delivery mode'):
        hub.deliver(hub.EMAIL_ALERTS, config, event, workspace='workspace-a', verified_mode='capture')
    send_mail.assert_not_called()
    assert hub.deliver(hub.EMAIL_ALERTS, config, event, workspace='workspace-a', verified_mode='live') == 'live'
    assert send_mail.call_args.args[:3] == ('workspace-a', config['recipient'], 'New RelayDesk lead')


def test_enqueue_opt_in_and_idempotency(store):
    connections, deliveries = store
    connections.find.return_value = [{'_id': 'a:slack', 'provider': 'slack', 'revision': 'r1'}]
    lead = {'_id': 'lead-1', 'name': 'Example', 'phone': '+14155552671'}
    hub.enqueue_lead(lead, 'a', 'manual')
    first = deliveries.update_one.call_args
    hub.enqueue_lead(lead, 'a', 'manual')
    assert first.args[0] == deliveries.update_one.call_args.args[0]
    assert first.args[1]['$setOnInsert']['event']['data']['id'] == 'lead-1'
    query = connections.find.call_args.args[0]
    assert query['workspace_id'] == 'a' and query['enabled'] is True


@pytest.mark.parametrize('attempts,expected', [(1, 'pending'), (5, 'failed')])
def test_worker_retries_with_limit(store, monkeypatch, attempts, expected):
    connections, deliveries = store
    monkeypatch.setattr(hub.db, 'is_connected', lambda: True)
    job = {'_id': 'job', 'workspace_id': 'a', 'provider': 'slack', 'revision': 'r1', 'attempts': attempts, 'event': {'id': 'event'}}
    deliveries.find_one_and_update.side_effect = [job, None]
    monkeypatch.setattr(hub, 'load', lambda *args: ({'_id': 'a:slack', 'revision': 'r1', 'enabled': True}, {}))
    monkeypatch.setattr(hub, 'deliver', MagicMock(side_effect=ValueError('Provider returned HTTP 429')))
    hub.tick()
    outcome = deliveries.update_one.call_args.args[1]['$set']
    assert outcome['status'] == expected
    assert 'next_at' in outcome
    assert deliveries.update_one.call_args.args[0]['claim']


def test_worker_cancels_replaced_connection(store, monkeypatch):
    connections, deliveries = store
    monkeypatch.setattr(hub.db, 'is_connected', lambda: True)
    deliveries.find_one_and_update.side_effect = [{'_id': 'job', 'workspace_id': 'a', 'provider': 'slack', 'revision': 'old', 'attempts': 1}, None]
    monkeypatch.setattr(hub, 'load', lambda *args: ({'_id': 'a:slack', 'revision': 'new', 'enabled': True}, {}))
    deliver = MagicMock()
    monkeypatch.setattr(hub, 'deliver', deliver)
    hub.tick()
    deliver.assert_not_called()
    assert deliveries.update_one.call_args.args[1]['$set']['status'] == 'cancelled'


def test_slack_uses_plain_text_to_prevent_mentions(monkeypatch):
    request = MagicMock(return_value='ok')
    monkeypatch.setattr(hub, 'request', request)
    hub.deliver('slack', {'endpoint': 'https://hooks.slack.com/services/synthetic'}, {'id': 'e1', 'type': 'lead.created', 'data': {'name': '<!everyone>'}})
    body = request.call_args.args[3]
    assert body['blocks'][0]['text']['type'] == 'plain_text'
    assert request.call_args.args[2]['X-RelayDesk-Event-Id'] == 'e1'


def test_contact_import_refetches_provider_and_normalizes_phone(client, store, monkeypatch):
    monkeypatch.setattr(hub, 'load', lambda *args: ({}, {}))
    fetch = MagicMock(return_value={'contacts': [{'id': '123', 'name': 'Jane', 'phone': '+1 (415) 555-2671', 'email': 'jane@example.invalid'}]})
    monkeypatch.setattr(hub, 'crm_contacts', fetch)
    from routers import leads_api_mongo
    add = MagicMock(return_value={'success': True})
    monkeypatch.setattr(leads_api_mongo, 'add_lead', add)
    assert client.post('/api/integrations/hubspot/contacts/123/import').status_code == 200
    assert fetch.call_args.kwargs['contact_id'] == '123'
    assert add.call_args.args[0]['phone'] == '+14155552671'
    assert add.call_args.kwargs['workspace_id'] == 'workspace-a'
    assert add.call_args.kwargs['source'] == 'hubspot'
