"""Check connectors with a disposable local MongoDB database and simulated providers.

Run through the local backend container. Never contacts an external provider.
"""
import json
import os
from types import SimpleNamespace
from urllib.parse import urlsplit
from urllib.request import urlopen
from uuid import uuid4

from fastapi import FastAPI
from fastapi.testclient import TestClient
from pymongo import MongoClient

import integration_hub as hub
from routers import integrations_api as routes
from secret_store import decrypt_secret

assert os.getenv('MONGO_URI') == 'mongodb://mongo:27017', 'Local Compose only'
client = MongoClient(os.environ['MONGO_URI'], serverSelectionTimeoutMS=5000)
name = 'crm_integration_check_' + uuid4().hex
database = client[name]
hub.db = SimpleNamespace(db=database, is_connected=lambda: True)
sent = []


def simulated_request(method, url, headers=None, body=None):
    sent.append({'method': method, 'url': url, 'headers': headers, 'body': body})
    if method == 'GET':
        return json.dumps({'results': [{'id': '123', 'properties': {'firstname': 'Example', 'lastname': 'Caller', 'phone': '+14155552671'}}]})
    return 'ok'


hub.request = simulated_request
hub.public_destination = lambda url: (urlsplit(url), 443, '93.184.216.34')
app = FastAPI()
app.include_router(routes.router)
user = {'_id': 'local-check', 'workspace_id': 'check-a', 'role': 'admin'}
app.dependency_overrides[routes.manager] = lambda: user
api = TestClient(app)

try:
    result = api.put('/api/integrations/hubspot', json={'token': 'synthetic-token'})
    assert result.status_code == 200, result.text
    assert 'synthetic-token' not in result.text
    saved = database.integration_connections.find_one({'provider': 'hubspot'})
    assert saved['secret'].startswith('enc:v1:')
    assert 'synthetic-token' in decrypt_secret(saved['secret'])
    assert api.get('/api/integrations/hubspot/contacts').json()['contacts'][0]['name'] == 'Example Caller'
    print('PASS CRM connection verification, encrypted storage and contact preview')

    result = api.put('/api/integrations/slack', json={'endpoint': 'https://hooks.slack.com/services/synthetic/test/url'})
    assert result.status_code == 200, result.text
    revision = result.json()['revision']
    assert api.patch('/api/integrations/slack/events', json={'enabled': True, 'revision': revision}).status_code == 422
    assert api.post('/api/integrations/slack/test').status_code == 200
    assert api.patch('/api/integrations/slack/events', json={'enabled': True, 'revision': revision}).status_code == 200
    lead = {'_id': 'synthetic-lead', 'name': 'Example Caller', 'phone': '+14155552671', 'email': 'caller@example.invalid'}
    hub.enqueue_lead(lead, 'check-b', 'manual')
    assert database.integration_deliveries.count_documents({}) == 0
    hub.enqueue_lead(lead, 'check-a', 'manual')
    hub.enqueue_lead(lead, 'check-a', 'manual')
    assert database.integration_deliveries.count_documents({}) == 1
    hub.tick()
    assert database.integration_deliveries.find_one({})['status'] == 'delivered'
    assert sent[-1]['body']['blocks'][0]['text']['type'] == 'plain_text'
    print('PASS opt-in enforcement, workspace isolation, deduplication, worker delivery and Slack payload')

    hub.enqueue_lead({**lead, '_id': 'queued-before-disconnect'}, 'check-a', 'manual')
    assert api.delete('/api/integrations/slack').status_code == 200
    assert database.integration_deliveries.find_one({'event.id': 'lead.created:queued-before-disconnect'})['status'] == 'cancelled'
    assert 'secret' not in api.get('/api/integrations').text
    user['workspace_id'] = 'check-b'
    assert api.get('/api/integrations').json() == {'connections': [], 'deliveries': [], 'email_delivery_mode': 'capture'}
    print('PASS disconnect cancellation and connection/delivery listing isolation')

    assert os.getenv('BOOKING_LOCAL_MAIL') == 'true', 'Email checks require local Mailpit capture'
    inbox = f'alerts-{uuid4().hex}@example.com'
    email_url = '/api/integrations/email-alerts'
    result = api.put(email_url, json={'recipient': inbox})
    assert result.status_code == 200 and not result.json()['enabled'], result.text
    assert api.patch(email_url + '/events', json={'enabled': True, 'revision': result.json()['revision']}).status_code == 422
    result = api.post(email_url + '/test')
    assert result.status_code == 200 and 'Mailpit' in result.json()['message'], result.text
    settings = api.get('/api/integrations').json()['connections'][0]
    assert settings['recipient'] == inbox and settings['verified_mode'] == 'capture'
    assert api.patch(email_url + '/events', json={'enabled': True, 'revision': settings['revision']}).status_code == 200
    hub.enqueue_lead(lead, 'check-a', 'manual')
    assert database.integration_deliveries.count_documents({'provider': 'email-alerts'}) == 0
    hub.enqueue_lead(lead, 'check-b', 'manual')
    hub.enqueue_lead(lead, 'check-b', 'manual')
    hub.tick()
    assert database.integration_deliveries.count_documents({'provider': 'email-alerts', 'status': 'delivered'}) == 1
    with urlopen('http://mailpit:8025/api/v1/messages', timeout=5) as response:
        messages = json.load(response)['messages']
    subjects = {m['Subject'] for m in messages if any(t['Address'] == inbox for t in m['To'])}
    assert subjects == {'RelayDesk sample lead alert', 'New RelayDesk lead'}, subjects
    print('PASS sample email and automatic lead alert captured in Mailpit, with opt-in and workspace isolation')
    print('All local integration checks passed; no external providers contacted.')
finally:
    client.drop_database(name)
    client.close()
