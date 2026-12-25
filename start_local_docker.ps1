$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
try {
    $compose = @('compose', '-f', 'docker-compose.local.yml')
    New-Item -ItemType Directory -Force -Path .crm-local | Out-Null
    if (-not (Test-Path .crm-local/backend.env)) {
        $bytes = New-Object byte[] 48
        [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
        Set-Content .crm-local/backend.env ("AUTH_SECRET=" + [Convert]::ToBase64String($bytes)) -Encoding ascii
    }
    docker @compose up --build --wait --wait-timeout 180
    if ($LASTEXITCODE -ne 0) { throw 'Local CRM startup failed. Check docker compose -f docker-compose.local.yml logs.' }

    # Public sign-up is disabled. Only bootstrap an empty, isolated development DB.
    $bootstrap = @'
from datetime import datetime
import json, os, secrets
from auth_service import hash_password, ensure_roles
from mongo_client import mongo_client as db

if db.mongo_uri != "mongodb://mongo:27017" or db.database_name != "inbound_call_crm_local":
    raise RuntimeError("Expected the local CRM database")
if not db.is_connected():
    raise RuntimeError("MongoDB unavailable")
if not db.users.find_one({}, {"_id": 1}):
    ensure_roles()
    now = datetime.utcnow()
    email = "owner@crm.example.com"
    password = secrets.token_urlsafe(20)
    profile = dict(name="Local Owner", email=email, role="owner", active=True,
                   workspace_id="default", workspace_name=os.environ["WORKSPACE_NAME"],
                   created_at=now, updated_at=now)
    uid = db.users.insert_one(dict(profile, password_hash=hash_password(password),
                                   email_verified=True, permissions=[], auth_version=0)).inserted_id
    db.team_members.insert_one(dict(profile, user_id=uid, invitation_status="accepted"))
    print(json.dumps(dict(email=email, password=password)))
'@
    $login = $bootstrap | docker @compose exec -T backend python -
    if ($LASTEXITCODE -ne 0) { throw 'Local owner setup failed.' }
    if ($login) {
        $login | Select-Object -Last 1 | ConvertFrom-Json | ConvertTo-Json | Set-Content .crm-local/login.json -Encoding ascii
    }
    Write-Host 'Open http://localhost:3011/login. Initial local credentials are in .crm-local/login.json.'
} finally {
    Pop-Location
}
