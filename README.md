# Inbound Call CRM

An isolated copy of the call-agent app focused on Twilio inbound voice, call history, leads, and customers. Outbound dialing is disabled in both the CRM UI and backend. The preserved original inbound project is at `D:\Inbound_Call_CRM`; this Docker working copy is at `D:\Inbound_Call_CRM_Docker_Copy`.

## Configure

1. Copy `call_agent_backend\.env.example` to `call_agent_backend\.env` and fill in your own MongoDB URI, Twilio credentials, and one LLM provider key. The new project defaults to the separate MongoDB database `inbound_call_crm`.
2. Set `AUTH_SECRET` to a random value of at least 32 characters before production use.
3. For local inbound calls, expose port 8000 through an HTTPS tunnel and set that public URL as `TWILIO_PUBLIC_BASE_URL`.
4. In the Twilio phone number's Voice configuration, set the incoming call webhook to `https://YOUR_PUBLIC_HOST/api/twilio/inbound` using `HTTP POST`. Twilio ConversationRelay requires the backend to be reachable over public HTTPS/WSS.

## Install and run

Backend, from `call_agent_backend`:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python -m uvicorn main:app --reload --host 0.0.0.0 --port 8000
```

Frontend, from `call_agent_frontend`:

```powershell
Copy-Item .env.local.example .env.local
npm ci
npm run dev
```

Open `http://localhost:3000` and create the workspace account. The CRM includes lead management and inbound call transcripts/history. The backend health endpoint is `http://127.0.0.1:8000/health`.

## Start helper

After creating and filling the backend `.env` and installing both sets of dependencies, run `start_inbound_crm.ps1` from this folder. It opens separate PowerShell windows for the API and web app.

## Run with Docker

Docker Desktop and `call_agent_backend/.env` are required. Keep that environment file on the machine running the app; it is excluded from the backend image.

```powershell
Copy-Item .env.docker.example .env
docker compose up --build -d
```

Open `http://localhost:3010` (host port 3000 was already occupied when this stack was started). The API is available at `http://localhost:8000`; uploaded SMS media is kept in the `backend_media` Docker volume. To stop the app, run `docker compose down` (this keeps the volume). To see service logs, run `docker compose logs -f`.

The frontend API address is set during its image build using `NEXT_PUBLIC_CALL_API_URL` in the root `.env` file. For a remote install, set that to the public HTTPS API URL and rebuild the frontend. Provide the backend environment variables securely on the host and use a reachable MongoDB service and HTTPS/WSS endpoint for Twilio.

To publish both images, put your Docker Hub username in the root `.env` file, sign in with `docker login`, then run:

```powershell
docker compose build
docker compose push
```

For a machine that only needs to run the published images, copy `docker-compose.remote.yml` and `.env.docker.example` (as `.env`) there, set your Docker Hub username, and securely copy your configured backend environment as `backend.env`. Install Docker Compose, sign in with `docker login`, then run `docker compose -f docker-compose.remote.yml pull` and `docker compose -f docker-compose.remote.yml up -d`. Open `http://localhost:3010`. The backend environment holds account-specific credentials and must stay private on each host.

## Credential safety

The local `.env` files used to run this copy are excluded from Git and from the Docker build images. For another machine, create its own backend `.env` from the example and provide credentials securely. Do not commit `.env` files, customer data, or WhatsApp login sessions.
