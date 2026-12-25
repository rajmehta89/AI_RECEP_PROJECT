# Inbound Call CRM

An isolated copy of the call-agent app focused on Twilio inbound voice, call history, leads, and customers. Outbound dialing is disabled in both the CRM UI and backend. The original project at `D:\call_agent` is unchanged.

## Local Docker development

With Docker Desktop running, use PowerShell from this folder:

```powershell
.\start_local_docker.ps1
```

Open [the local CRM](http://localhost:3011/login). The helper creates an owner only when the local MongoDB database has no users. The initial login is in `.crm-local/login.json`. Keep that file and `.crm-local/backend.env` private. Public signup is disabled.

This stack uses `docker-compose.local.yml`, with the API on [localhost:8001](http://localhost:8001/health). It uses a single-node MongoDB replica set named `crmLocal` so knowledge updates can use transactions. This enables local development without providing database redundancy. The stack also runs an isolated [Mailpit test inbox](http://localhost:8026) for booking email. The inbox is accessible on this computer and contains private links. Use sample customer data. Messages are temporary and are removed when Mailpit is recreated. The stack keeps its own database and media volumes and does not load `call_agent_backend/.env`. Live provider credentials, background email campaigns and external translation are disabled by default. The default stack runs the optimized Next.js build. Rerun the helper after source or dependency changes. To edit frontend code with hot reloading, run the first command below. The second restores the optimized build.

```powershell
docker compose -f docker-compose.local.yml -f docker-compose.dev.yml up -d frontend
docker compose -f docker-compose.local.yml up -d --build frontend
```

Inspect the logs or stop the stack with these commands.

```powershell
docker compose -f docker-compose.local.yml logs -f
docker compose -f docker-compose.local.yml down
```

The stop command keeps the local volumes. The instructions below describe the separate setup with external services.

## Integration hub

Open [Integrations](http://localhost:3011/integrations) to search the supported apps and open their settings. The directory includes existing booking, email, voice and commerce integrations; each keeps its own connection status and settings.

- **HubSpot and Pipedrive:** for HubSpot, enter an access token with `crm.objects.contacts.read`. For Pipedrive, enter your company domain and an API token from a user who can read people. Saving verifies read access. Preview contacts, page through the results and import individual people. Imports require lead-management permission and a valid phone number with country code. Existing phone numbers are preserved; imports do not update or synchronize existing contacts.
- **Slack:** save an Incoming Webhook URL for your chosen channel. **Send sample event** posts synthetic caller details. Enable new lead events only after the test succeeds.
- **Zapier, Make and n8n:** create a POST webhook trigger, paste its public HTTPS URL and send a sample event to map fields. Activate the workflow and enable new lead events. Make supports an optional API key; n8n and custom webhooks support an optional Bearer token. These are webhook connections, not marketplace OAuth apps. Zapier webhooks may need a paid plan.
- **Custom webhooks:** accept a JSON event with `id`, `type`, `created_at` and `data`. Data includes lead ID, name, phone, email, company and source. Receivers should deduplicate using the event ID, also sent in `X-RelayDesk-Event-Id`.

Each webhook and email alert setup lists its **Available events** before you connect. Search for either event ID in the hub.

- `lead.created` is sent after you enable automatic delivery when a lead is created individually, imported from a CRM contact, or received through an inbound call or message. Bulk CSV imports and lead updates are excluded.
- `connection.test` is sent when you choose **Send sample event**. It uses example values in the same fields as `lead.created` so you can map them during setup. Slack renders both events as channel messages with name, email and phone.

### Email integrations and automations

- For outgoing email, open **Integrations → Email** and choose **Gmail & Google Workspace**, **Namecheap Private Email**, or **Server SMTP**. Gmail and Namecheap use one verified sender mailbox per workspace. Otherwise the deployment can use its `RELAYDESK_SMTP_*` settings. The same sender handles booking messages and lead alerts.
- To email a team inbox when a lead is created, open [Email alerts](http://localhost:3011/integrations?provider=email-alerts), save the inbox address, send a sample email and enable new-lead events. The destination is the configured inbox. Each alert includes the lead details, source and event ID. Local Compose captures messages in [Mailpit](http://localhost:8026). Live delivery uses `BOOKING_SEND=true` with `BOOKING_LOCAL_MAIL` disabled and requires a successful sample in live mode.
- To trigger a rule from incoming email, choose **Postmark inbound email** in Integrations, configure the private webhook and enable the Email channel. Open **Set up an email rule**, choose **New rule**, provide representative request examples and select an action. The Email channel is selected by default from that link. Use **Test conversation** to preview a request before relying on the live channel.
- **Email review** opens the campaign draft review queue. That workflow uses its separately configured Gmail or Namecheap campaign sender and the existing approval process.

Credentials and webhook URLs are encrypted on the server and scoped to the workspace. Saving or replacing a webhook leaves automatic sharing off. Connections must pass a sample test before enabling sharing. The backend worker persists jobs, retries failed deliveries up to five times and retains delivery records for 30 days. Replacement, disabling and disconnecting cancel pending jobs; an HTTP request already in flight may finish. A lead can still save if enqueueing its event fails, so this is not a transactional change feed. The hub shows recent delivery outcomes. Private destinations, non-HTTPS endpoints and redirects are rejected. New connectors have simulated-provider regression coverage; your accounts must still be connected and tested with their real credentials.

Run the local integration checks without contacting providers:

```powershell
python -m pytest call_agent_backend/tests/test_integration_hub.py
Get-Content -Raw call_agent_backend/scripts/check_integrations.py | docker compose -f docker-compose.local.yml exec -T backend python -
```

Provider setup references: [HubSpot](https://developers.hubspot.com/docs/api-reference/latest/crm/objects/contacts/guide), [Pipedrive](https://developers.pipedrive.com/docs/api/v1/Persons), [Slack](https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks/), [Zapier](https://help.zapier.com/hc/en-us/articles/8496288690317-Trigger-Classic-Zaps-from-webhooks), [Make](https://apps.make.com/gateway?home=%2F%2Fe), [n8n](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.webhook).

## Conversation automations

Open [Automations](http://localhost:3011/automations) to configure a workspace's intent rules. Owners and administrators can start with six enabled templates or create a rule with a name, two or more example messages, channels, an action and up to five required details. The classifier compares semantic examples. A close match between two rules asks for clarification. A model outage cannot approve a request.

- **Test conversation** opens in preview. Choose a channel and send an example, answer follow-up questions and review the result. Temporary dialogue state is separate from real requests. **Create team requests** records actual local tasks under your staff email. Booking and native call actions remain simulations in this tester.
- **Team requests** under [Tasks](http://localhost:3011/tasks/requests) shows the original message, collected details, contact, source, rule version and similarity. Dispatchers can assign work. Team members see their own assignments and can resolve or reopen them. The list updates while visible.
- A booking rule delegates to the booking assistant on incoming conversations. Service settings still control availability, customer details and confirmation. The public single-service booking page remains booking-only. The web channel for other intents uses the authenticated conversation adapter.
- Voice keeps the existing transfer, callback and verified order flows. Other channels create requests for the team to act on. An order check never discloses order data. A callback request records the requested time for staff. No automatic outbound call, price calculation or external ticket creation occurs.
- [Channel settings](http://localhost:3011/bookings/channels) and provider delivery controls still apply. Enabling a rule does not turn on a channel. Signed SMS and WhatsApp messages and authenticated inbound email use the same router. See the provider settings below.
- A pending request lasts 30 minutes. Changing rules invalidates pending requests. Each conversation retains the last 20 processed request events for retries, with a 24-hour inactivity expiry. Saving a request and completing its conversation step use a MongoDB transaction. Use a replica set such as the local Compose stack.

Run the isolated automation checks in PowerShell with the stack running.

```powershell
Get-Content -Raw -Encoding UTF8 call_agent_backend/scripts/check_intents.py | docker compose -f docker-compose.local.yml exec -T backend python -
```

## Bookings

Open [Bookings](http://localhost:3011/bookings) or [Booking configuration](http://localhost:3011/bookings/configuration).

1. A workspace manager can choose defaults in **Configuration → Service defaults**. Saving defaults only affects the next service you create. Use **Services → Edit** to change a current service.
2. Create a service, set its hours in its own time zone, and choose staff, rooms or equipment. Use one resource name per line. Add an optional host after a pipe, for example `Studio A | host@example.com`. Shared resource names share capacity within a workspace. A reservation uses one resource. Opening intervals must fit within a single day.
3. Book from the CRM, use the calendar action on a contact, or copy the service's public booking link. Each appointment has a private customer link and an authenticated staff link. Treat the customer link as a password. Changing the server's auth secret invalidates it. Both views show the same meeting URL for confirmed video appointments. Jitsi creates a unique room URL without a calendar account. Opening it uses an external service.
4. Enable **Allow AI scheduling** on a service to use the booking assistant. In local mode, try “I would like to schedule an appointment”, then a date in YYYY-MM-DD, an available time, name and email. Use **Confirm booking** to commit. The local classifier runs without a cloud API key. Flexible date interpretation and spoken confirmations require a configured language model. The AI routes existing-booking changes through the customer's private link.
5. Open [Channels](http://localhost:3011/bookings/channels) to choose which channels can schedule bookings. Test a customer request in Conversation preview and inspect the detected intent, service, date and next step. The simulator keeps separate conversation state and never reserves a slot. The public page offers **Chat to book** when website chat and AI scheduling are both enabled. Customers must review their selection and press **Confirm booking**.
6. The list and available times update automatically while the tab is visible. In booking details, expand **Delivery and activity** for notification previews and status. Payments are recorded manually. No payment processor charges customers.

### Integration settings

Keep credentials on the server. The isolated local stack reads `.crm-local/backend.env`. Recreate the backend after changes with `docker compose -f docker-compose.local.yml up -d backend`. The local frontend and API are loopback-only. A public deployment needs HTTPS, a browser-reachable API URL, an allowed frontend origin and a matching `FRONTEND_ORIGIN` for links.

#### Google Calendar and meeting links

1. Open [Configuration → Connections](http://localhost:3011/bookings/configuration) and choose **Google Calendar & Meet**. Enable the Calendar API in Google Cloud, create a web OAuth client and register the exact redirect address shown in the panel. The local callback is `http://localhost:3011/bookings/configuration`.
2. Enter the OAuth client ID and secret, or configure `BOOKING_GOOGLE_CLIENT_ID` and `BOOKING_GOOGLE_CLIENT_SECRET` on the server. Select a calendar you can edit and complete consent. The workspace can connect one calendar. The server stores encrypted credentials and checks Meet availability.
3. In [Bookings → Services](http://localhost:3011/bookings?tab=services), edit a service and choose **Online → Google Meet**. Calendar sync uses a single resource with capacity one. Google busy times block slots. Confirmed appointments sync through a background worker and show the same meeting link to both participants. Check **Delivery and activity** for sync results. Connecting Google and enabling sync can write real calendar events even when notifications are in preview mode.
4. For video without calendar sync, choose Jitsi or enter an existing HTTPS link for Zoom, Teams or another provider. Existing links are reused across appointments for that service.

#### Messaging and voice

- In [Twilio connections](http://localhost:3011/bookings/configuration?provider=twilio), enter the account SID, auth token and the SMS or WhatsApp sender numbers with country codes. Use the generated workspace webhook as the incoming HTTP POST URL for the corresponding Twilio senders. Saving creates a new URL. Twilio needs a public HTTPS API address. It cannot call localhost.
- Enable each desired channel in **Channels**. Incoming webhooks require a valid Twilio signature, account and destination. Duplicate message IDs are ignored. Replies also require `BOOKING_SEND=true` and signature validation. SMS and WhatsApp customers receive a private review link with their selected time and service. The link expires after 30 minutes and becomes invalid if the proposal changes. Availability is checked again on confirmation. No external messages are sent by the preview.
- For outgoing booking email, use [Email settings](http://localhost:3011/bookings/configuration?provider=email) to verify a Gmail or Namecheap mailbox. The server encrypts workspace credentials. Existing `RELAYDESK_SMTP_*` server settings are the fallback. Verification signs in without sending a message. The local Compose stack enforces `BOOKING_LOCAL_MAIL=true`, which routes all booking email to Mailpit even when a mailbox is connected. Live email requires both disabling the local capture override on your deployment and setting `BOOKING_SEND=true`. Customer SMS notifications require opt-in.
- For incoming email, use a dedicated [Postmark inbound stream](https://postmarkapp.com/developer/webhooks/inbound-webhook). In Email settings, enter the address Postmark reports as `OriginalRecipient`. Generate the private webhook and copy it into Postmark. The URL includes HTTP Basic credentials, so use HTTPS and keep it private. A replacement URL invalidates the previous one. Turn on Email in [Channels](http://localhost:3011/bookings/channels?channel=email). The assistant processes public AI-enabled services, uses the sender address for replies, ignores duplicates and automated replies, and sends a private review link before reserving a slot.
- To test the local flow, create an online booking using an example customer email. Open [Mailpit](http://localhost:8026) to inspect both messages. The host link requires sign-in. The customer can open their own private link without a CRM account. The email delivery state is `captured` for this local flow.
- Retell, custom Twilio voice and ConversationRelay use AI-enabled services. Configure the existing OpenAI or OpenRouter provider for flexible date interpretation and voice confirmation. Set `INBOUND_WORKSPACE_ID` explicitly for shared deployments.
- For other adapters use authenticated `POST /api/bookings/conversation` from a trusted server. Provide a stable session ID per conversation and a distinct event ID per message, plus the text and channel. See the [API reference](http://localhost:8001/docs#/Bookings). Keep workspace credentials out of customer pages.

### Repeatable checks

Run from PowerShell at the project root. The integration script creates and removes a randomly named test database on the local MongoDB container. Google, voice and Twilio are simulated. The test uses a temporary delivery flag only inside a mocked webhook check. No messages are sent.

```powershell
Get-Content -Raw call_agent_backend/scripts/check_bookings.py | docker compose -f docker-compose.local.yml exec -T backend python -
docker compose -f docker-compose.local.yml exec -T frontend npx tsc --noEmit --incremental false
```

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

No `.env` file or credentials were copied from the original project. The credentials shown in the source conversation should be rotated before reuse.
