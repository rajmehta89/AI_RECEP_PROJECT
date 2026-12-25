'use client'
import { useEffect, useRef, useState } from 'react'
import {
  CalendarDays,
  Check,
  ChevronRight,
  ExternalLink,
  LockKeyhole,
  Mail,
  MessageCircle,
  Video,
} from 'lucide-react'
import Link from 'next/link'
import toast from 'react-hot-toast'
import { API_BASE, api, userFacingError } from './PlatformUI'
import { base, CopyButton } from './BookingFlow'
import './channels.css'

const url = base + '/connections'
type Details = {
  calendar: string
  meet: boolean | null
  google_saved: boolean
  twilio_saved: boolean
  route: string
  redirect: string
  app_ready: boolean
  whatsapp?: string
  sms?: string
  sending: boolean
  local_mail: boolean
  server_mail: boolean
  sender?: string
  mail_provider?: string
  inbound_address?: string
}
export function Connections({ onConnected, mail }: { onConnected: (value: Details) => void; mail: boolean }) {
  const [data, set] = useState<Details>()
  const [active, select] = useState('google')
  const [error, setError] = useState('')
  const [inboundUrl, setInboundUrl] = useState('')
  const [mailbox, setMailbox] = useState<'gmail' | 'namecheap'>()
  const [busy, start] = useState(false)
  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    const q = new URLSearchParams(location.search)
    const provider = q.get('provider')
    if (provider && ['twilio', 'email', 'meeting'].includes(provider)) select(provider)
    const requestedMailbox = q.get('mailbox')
    if (requestedMailbox === 'gmail' || requestedMailbox === 'namecheap') setMailbox(requestedMailbox)
    const code = q.get('code'),
      state = q.get('state')
    async function init() {
      if (code || q.has('error')) history.replaceState(null, '', location.pathname)
      if (q.get('error')) setError('Google sign-in was cancelled. No connection was changed.')
      if (code && state) {
        try {
          const d = await api<Details>(url + '/google/finish', {
            method: 'POST',
            body: JSON.stringify({ code, state }),
          })
          set(d)
          onConnected(d)
          toast.success('Calendar connected')
          return
        } catch (e) {
          setError(userFacingError(e))
        }
      }
      set(await api<Details>(url))
    }
    init().catch((e) => setError(userFacingError(e)))
  }, [onConnected])
  const loaded = Boolean(data)
  useEffect(() => {
    if (!loaded || active !== 'email') return
    const anchor = location.hash.slice(1)
    if (anchor === 'outgoing-mailbox' || anchor === 'incoming-email') {
      document.getElementById(anchor)?.scrollIntoView()
    }
  }, [active, loaded])
  async function connect(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const body = JSON.stringify(Object.fromEntries(new FormData(form)))
    start(true)
    setError('')
    try {
      if (active === 'google') {
        const result = await api<{ url: string }>(url + '/google/start', { method: 'POST', body })
        location.assign(result.url)
      } else {
        const d = await api<Details>(url + '/twilio', { method: 'PUT', body })
        set(d)
        onConnected(d)
        form.reset()
        toast.success('Twilio credentials verified')
      }
    } catch (e) {
      setError(userFacingError(e))
    } finally {
      start(false)
    }
  }
  async function configureEmail(e: React.FormEvent<HTMLFormElement>, kind: 'smtp' | 'inbound') {
    e.preventDefault()
    if (
      kind === 'inbound' &&
      data?.inbound_address &&
      !confirm('Replace this webhook? The previous password will stop working.')
    )
      return
    start(true)
    setError('')
    const form = e.currentTarget
    try {
      const options = { method: 'PUT', body: JSON.stringify(Object.fromEntries(new FormData(form))) }
      if (kind === 'inbound') {
        const result = await api<{ connection: Details; username: string; password: string }>(
          url + '/inbound',
          options,
        )
        const link = new URL(API_BASE + base + '/incoming/email', window.location.origin)
        link.username = result.username
        link.password = result.password
        setInboundUrl(link.href)
        set(result.connection)
        onConnected(result.connection)
        toast.success('Private webhook generated')
      } else {
        const result = await api<Details>(url + '/smtp', options)
        set(result)
        onConnected(result)
        form.reset()
        toast.success('Mailbox verified')
      }
    } catch (e) {
      setError(userFacingError(e))
    } finally {
      start(false)
    }
  }
  async function remove(provider = active) {
    if (
      !confirm('Remove these saved credentials from this workspace? Existing provider permissions are unchanged.')
    )
      return
    start(true)
    setError('')
    try {
      const d = await api<Details>(url + '/' + provider, { method: 'DELETE' })
      set(d)
      onConnected(d)
      if (provider === 'inbound') setInboundUrl('')
      toast.success('Saved connection removed')
    } catch (e) {
      setError(userFacingError(e))
    } finally {
      start(false)
    }
  }
  if (!data) return <p role="status">{error || 'Loading connection settings…'}</p>
  const webhook = API_BASE + '/api/twilio/messaging/' + data.route
  const providers = [
    {
      key: 'google',
      name: 'Google Calendar & Meet',
      icon: CalendarDays,
      tone: 'blue',
      description: data.calendar ? 'Calendar connected' : 'Calendar and video',
    },
    {
      key: 'twilio',
      name: 'Twilio',
      icon: MessageCircle,
      tone: 'green',
      description: data.sms || data.whatsapp ? 'Sender configured' : 'SMS and WhatsApp',
    },
    {
      key: 'meeting',
      name: 'Other meeting links',
      icon: Video,
      tone: 'purple',
      description: 'Jitsi, Zoom or Teams',
    },
    {
      key: 'email',
      name: 'Email',
      icon: Mail,
      tone: 'amber',
      description: data.local_mail ? 'Local test inbox' : mail ? 'Mailbox configured' : 'Mailbox setup',
    },
  ]
  return (
    <div className="rd-provider-grid">
      <section className="surface-panel rd-channel-list">
        <h3>Providers</h3>
        {providers.map((p) => (
          <button
            key={p.key}
            aria-pressed={active === p.key}
            onClick={() => {
              select(p.key)
              setInboundUrl('')
              setError('')
            }}
          >
            <span className={'rd-service-icon ' + p.tone}>
              <p.icon size={18} />
            </span>
            <span>
              <b>{p.name}</b>
              <small>{p.description}</small>
            </span>
            <ChevronRight size={15} />
          </button>
        ))}
        <div className="rd-legend">
          <b>{data.local_mail ? 'Local testing' : data.sending ? 'Delivery enabled' : 'Preview only'}</b>
          <small>
            {data.local_mail ? (
              <>
                Booking emails are captured in Docker.{' '}
                <a className="bk-link" href="http://localhost:8026" target="_blank" rel="noreferrer">
                  Open test inbox ↗
                </a>
              </>
            ) : data.sending ? (
              'Configured notifications can be sent.'
            ) : (
              'Email and SMS delivery are disabled on this server.'
            )}
          </small>
        </div>
      </section>
      <section className="surface-panel bk-stack rd-provider">
        {active === 'google' ? (
          <>
            <h2>Google Calendar & Meet</h2>
            <p>Check availability and add a shared meeting link to confirmed bookings.</p>
            {data.calendar && (
              <div className="bk-highlight">
                <strong>
                  <Check size={16} />
                  {data.calendar}
                </strong>
                <p>
                  {data.meet === false
                    ? 'This calendar does not support Meet.'
                    : 'For video calls, choose Online and Google Meet in the service settings.'}
                </p>
              </div>
            )}
            <form className="bk-stack" onSubmit={connect} key="google" autoComplete="off">
              <h3>1. Set up your Google app</h3>
              <p>
                Enable the Calendar API in{' '}
                <a
                  className="bk-link"
                  href="https://console.cloud.google.com/apis/library/calendar-json.googleapis.com"
                  target="_blank"
                  rel="noreferrer"
                >
                  Google Cloud ↗
                </a>
                . Create a{' '}
                <a
                  className="bk-link"
                  target="_blank"
                  rel="noreferrer"
                  href="https://console.cloud.google.com/auth/clients"
                >
                  Web application OAuth client ↗
                </a>{' '}
                and add this authorized redirect URI.
              </p>
              <div className="rd-code">
                <code>{data.redirect}</code>
                <CopyButton label="Copy" value={data.redirect} />
              </div>
              <h3>2. Connect your calendar</h3>
              {!data.app_ready ? (
                <>
                  <label>
                    Client ID
                    <input
                      required
                      name="client_id"
                      autoComplete="off"
                      placeholder="…apps.googleusercontent.com"
                    />
                  </label>
                  <label>
                    Client secret
                    <input
                      required
                      name="client_secret"
                      type="password"
                      autoComplete="new-password"
                      placeholder="Google OAuth client secret"
                    />
                  </label>
                </>
              ) : (
                <small>Using the OAuth app configured on this server.</small>
              )}
              <label>
                Calendar ID
                <input required name="calendar_id" defaultValue={data.calendar || 'primary'} />
              </label>
              <small>Use “primary” for your default calendar or enter a calendar ID you can edit.</small>
              <div className="bk-row">
                <button disabled={busy} className="bk-btn primary">
                  <ExternalLink size={15} />
                  {data.calendar ? 'Reconnect Google' : 'Continue with Google'}
                </button>
                {data.google_saved && (
                  <button type="button" className="bk-btn danger" onClick={() => remove()} disabled={busy}>
                    Disconnect
                  </button>
                )}
              </div>
            </form>
            <h3>3. Choose the meeting format</h3>
            <p>
              Go to{' '}
              <Link className="bk-link" href="/bookings?tab=services">
                Services → Edit
              </Link>
              , select Online and Google Meet, then save. Each synced service needs a single resource with capacity
              one.
            </p>
          </>
        ) : active === 'twilio' ? (
          <>
            <h2>Twilio messaging</h2>
            <p>
              Connect the account that owns your SMS number or WhatsApp sender. Incoming messages appear in the CRM
              inbox.
            </p>
            {data.route && (
              <>
                <div className="bk-highlight">
                  <strong>
                    <Check size={16} />
                    Account verified
                  </strong>
                  <p>{[data.sms, data.whatsapp].filter(Boolean).join(' · ')}</p>
                </div>
                <h3>Incoming message webhook</h3>
                <p>
                  Use HTTP POST for both senders in the Twilio console. A public HTTPS API address is required.
                </p>
                <div className="rd-code">
                  <code>{webhook}</code>
                  <CopyButton label="Copy" value={webhook} />
                </div>
                <Link href="/bookings/channels" className="bk-link">
                  Choose automatic replies →
                </Link>
              </>
            )}
            <form className="bk-stack" onSubmit={connect} key="twilio" autoComplete="off">
              <label>
                Account SID
                <input required name="account_sid" placeholder="AC…" autoComplete="off" />
              </label>
              <label>
                Auth token
                <input required type="password" name="auth_token" autoComplete="new-password" />
              </label>
              <div className="bk-grid">
                <label>
                  SMS number
                  <input type="tel" name="sms" defaultValue={data.sms || ''} placeholder="+12025550125" />
                </label>
                <label>
                  WhatsApp number
                  <input
                    type="tel"
                    name="whatsapp"
                    defaultValue={data.whatsapp || ''}
                    placeholder="+12025550126"
                  />
                </label>
              </div>
              <small>
                Enter at least one sender with its country code. Saving credentials generates a new webhook URL.
                Outbound booking messages require BOOKING_SEND on the server.
              </small>
              <div className="bk-row">
                <button className="bk-btn primary" disabled={busy}>
                  Verify and save
                </button>
                {data.twilio_saved && (
                  <button type="button" className="bk-btn danger" onClick={() => remove()} disabled={busy}>
                    Disconnect
                  </button>
                )}
              </div>
            </form>
          </>
        ) : active === 'meeting' ? (
          <>
            <h2>Other meeting links</h2>
            <p>
              Jitsi generates a different room link for each confirmed online booking. No account connection is
              needed here.
            </p>
            <p>
              For Zoom, Teams or another provider, choose Existing video link and enter its HTTPS meeting URL. The
              same room is reused for that service.
            </p>
            <Link href="/bookings?tab=services" className="bk-link">
              Manage services →
            </Link>
          </>
        ) : (
          <>
            <h2>Email settings</h2>
            <p>Manage the sender for booking messages and lead alerts, and connect incoming email for automations.</p>
            {data.local_mail && (
              <div className="bk-highlight bk-stack">
                <strong>
                  <Mail size={17} />
                  Local test inbox
                </strong>
                <p>
                  Mailpit captures booking messages and lead alerts on this computer. Use sample addresses only. Anyone with access
                  to the local inbox can see private links.
                </p>
                <a className="bk-link" href="http://localhost:8026" target="_blank" rel="noreferrer">
                  Open test inbox ↗
                </a>
              </div>
            )}
            <h3 id="outgoing-mailbox" className="scroll-mt-24">Outgoing mailbox</h3>
            {data.sender ? (
              <p>Verified sender · {data.sender}</p>
            ) : data.server_mail ? (
              <p>Using server SMTP settings.</p>
            ) : null}
            <form
              key={data.sender || 'sender'}
              className="bk-stack"
              onSubmit={(e) => configureEmail(e, 'smtp')}
              autoComplete="off"
            >
              <label>
                Provider
                <select name="provider" defaultValue={mailbox || data.mail_provider || 'gmail'}>
                  <option value="gmail">Gmail or Google Workspace</option>
                  <option value="namecheap">Namecheap Private Email</option>
                </select>
              </label>
              <div className="bk-grid">
                <label>
                  Email address
                  <input
                    type="email"
                    name="sender"
                    defaultValue={data.sender}
                    placeholder="bookings@company.com"
                    required
                  />
                </label>
                <label>
                  App or mailbox password
                  <input type="password" name="password" required autoComplete="new-password" />
                </label>
              </div>
              <small>
                Verification signs in to your provider over TLS. Gmail requires an app password. Saving credentials
                does not enable sending.
              </small>
              <div className="bk-row">
                <button className="bk-btn primary" disabled={busy}>
                  Verify mailbox
                </button>
                {data.sender && (
                  <button type="button" className="bk-btn danger" disabled={busy} onClick={() => remove('smtp')}>
                    Disconnect mailbox
                  </button>
                )}
              </div>
            </form>
            <hr />
            <h3 id="incoming-email" className="scroll-mt-24">Incoming requests</h3>
            <p>
              Forward a dedicated address to Postmark. Incoming messages can start a booking conversation or trigger
              an enabled email rule for a team request.
            </p>
            <form
              className="bk-stack"
              onSubmit={(e) => configureEmail(e, 'inbound')}
              key={data.inbound_address || 'inbound'}
            >
              <label>
                Postmark original recipient
                <input
                  type="email"
                  name="address"
                  required
                  defaultValue={data.inbound_address}
                  placeholder="inbox@inbound.postmarkapp.com"
                />
              </label>
              <div className="bk-row">
                <button className="bk-btn primary" disabled={busy}>
                  {data.inbound_address ? 'Replace webhook' : 'Generate private webhook'}
                </button>
                {data.inbound_address && (
                  <button
                    type="button"
                    className="bk-btn danger"
                    disabled={busy}
                    onClick={() => remove('inbound')}
                  >
                    Disconnect webhook
                  </button>
                )}
              </div>
            </form>
            {inboundUrl && (
              <div className="bk-highlight bk-stack">
                <strong>Copy this private address now</strong>
                <p>
                  It includes a password and will only be shown once. Paste it into the Postmark inbound webhook
                  field.
                </p>
                <div className="rd-code">
                  <code>{new URL(inboundUrl).origin}/api/bookings/incoming/email</code>
                  <CopyButton label="Copy private URL" value={inboundUrl} />
                </div>
              </div>
            )}
            <small>
              {API_BASE.startsWith('https://')
                ? 'Use an HTTPS webhook with Basic authentication.'
                : 'Postmark needs a public HTTPS API. Local URLs work only on this computer.'}
            </small>
            <div className="bk-row">
              <Link href="/bookings/channels?channel=email" className="bk-link">
                Email channel →
              </Link>
              <a
                href="https://postmarkapp.com/developer/webhooks/inbound-webhook"
                className="bk-link"
                target="_blank"
                rel="noreferrer"
              >
                Postmark setup ↗
              </a>
            </div>
          </>
        )}
        {error && (
          <p role="alert" className="bk-error">
            {error}
          </p>
        )}
        <small className="bk-row">
          <LockKeyhole size={14} />
          Saved account credentials are encrypted for this workspace.
        </small>
      </section>
    </div>
  )
}
