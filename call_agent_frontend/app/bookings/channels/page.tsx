'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import {
  Check,
  ChevronRight,
  Globe,
  Mail,
  MessageCircle,
  MessageSquare,
  MessagesSquare,
  PhoneCall,
  Plus,
  Settings2,
  Sparkles,
} from 'lucide-react'
import { PageHeader } from '@/components/OmniPage'
import { api, userFacingError } from '@/components/PlatformUI'
import { BookingChat, intentText } from '@/components/BookingChat'
import { base } from '@/components/BookingFlow'
import toast from 'react-hot-toast'

const channels = [
  {
    key: 'sms',
    label: 'SMS',
    icon: MessageSquare,
    tone: 'purple',
    copy: 'Reply to inbound text messages using your Twilio number.',
  },
  {
    key: 'whatsapp',
    label: 'WhatsApp',
    icon: MessageCircle,
    tone: 'green',
    copy: 'Handle incoming WhatsApp messages through a Twilio sender.',
  },
  {
    key: 'web',
    label: 'Website chat',
    icon: Globe,
    tone: 'blue',
    copy: 'Let customers chat on the public booking page for each AI-enabled service.',
  },
  {
    key: 'voice',
    label: 'Voice calls',
    icon: PhoneCall,
    tone: 'amber',
    copy: 'Detect scheduling requests during Twilio and Retell calls.',
  },
  {
    key: 'email',
    label: 'Email',
    icon: Mail,
    tone: 'pink',
    copy: 'Detect booking requests in incoming email and send a private confirmation link.',
  },
]
type Info = {
  settings: Record<string, boolean>
  counts: Record<string, number>
  transport: Record<string, boolean>
  model: boolean
  inbound: boolean
  local_mail: boolean
  services: { _id: string; name: string; timezone: string; public: boolean }[]
}
type Analysis = { intent: string; service?: string; day?: string; review?: boolean; asking?: string }
export default function Channels() {
  const [data, setData] = useState<Info>()
  const [selected, select] = useState(channels[0])
  const [dialog, setDialog] = useState(0)
  const [analysis, inspect] = useState<Analysis>()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const url = base + '/channels'
  useEffect(() => {
    const requested = new URLSearchParams(location.search).get('channel')
    const initial = channels.find((c) => c.key === requested)
    if (initial) select(initial)
    api<Info>(url)
      .then(setData)
      .catch((e) => setError(userFacingError(e)))
  }, [url])
  function reset() {
    setDialog((n) => n + 1)
    inspect(undefined)
  }
  async function toggle() {
    if (!data || saving) return
    const next = !data.settings[selected.key]
    if (
      next &&
      data.transport[selected.key] &&
      !confirm('Enable live booking replies for ' + selected.label + '?')
    )
      return
    setSaving(true)
    try {
      setData(
        await api<Info>(url, { method: 'PUT', body: JSON.stringify({ ...data.settings, [selected.key]: next }) }),
      )
      toast.success('Channel preference saved')
    } catch (e) {
      toast.error(userFacingError(e))
    } finally {
      setSaving(false)
    }
  }
  function state(key: string) {
    if (!data?.settings[key]) return 'Off'
    if (!data.services.length) return 'No services'
    if (key === 'web') return data.services.some((s) => s.public) ? 'Available' : 'Private only'
    if (key === 'voice') return 'Routing on'
    if (key === 'email')
      return !data.inbound
        ? 'Set up email'
        : data.local_mail
          ? 'Local inbox'
          : data.transport.email
            ? 'Replies on'
            : 'Preview only'
    return data.transport[key] ? 'Replies on' : 'Preview only'
  }
  return (
    <div className="bk">
      <PageHeader
        title="Booking channels"
        icon={MessagesSquare}
        description="Choose where the assistant can schedule bookings and test customer requests."
        actions={
          <Link href="/bookings/configuration" className="bk-btn action-button action-button-neutral">
            <Settings2 size={16} />
            Connections
          </Link>
        }
      />
      {error ? (
        <p role="alert" className="bk-error">
          {error}
        </p>
      ) : !data ? (
        <p>Loading channels…</p>
      ) : (
        <div className="rd-channel-grid">
          <section className="surface-panel rd-channel-list">
            <h3>Channels</h3>
            {channels.map((c) => (
              <button
                key={c.key}
                aria-pressed={selected.key === c.key}
                onClick={() => {
                  select(c)
                  reset()
                }}
              >
                <span className={'rd-service-icon ' + c.tone}>
                  <c.icon size={19} />
                </span>
                <span>
                  <b>{c.label}</b>
                  <small>{state(c.key)}</small>
                </span>
                <ChevronRight size={15} />
              </button>
            ))}
            <div className="rd-legend">
              <b>
                {data.services.length} AI-enabled {data.services.length === 1 ? 'service' : 'services'}
              </b>
              <small>{data.services.map((s) => s.name).join(', ') || 'Enable AI scheduling in a service.'}</small>
              <Link className="bk-link" href="/bookings?tab=services">
                Manage services →
              </Link>
            </div>
          </section>
          <div className="bk-stack">
            <section className="surface-panel rd-channel-head">
              <div className="bk-row bk-between">
                <h2>{selected.label}</h2>
                <label className="rd-switch">
                  {data.settings[selected.key] ? 'Enabled' : 'Disabled'}
                  <input
                    aria-label={'Enable ' + selected.label}
                    role="switch"
                    type="checkbox"
                    disabled={saving}
                    checked={data.settings[selected.key]}
                    onChange={toggle}
                  />
                </label>
              </div>
              <p>{selected.copy}</p>
              {['sms', 'whatsapp'].includes(selected.key) && !data.transport[selected.key] && (
                <small>
                  Live replies require a verified account, webhook and server delivery settings.{' '}
                  <Link href="/bookings/configuration?provider=twilio" className="bk-link">
                    Set up Twilio →
                  </Link>
                </small>
              )}
              {selected.key === 'email' && (
                <small>
                  {data.local_mail
                    ? 'Replies stay in your local test inbox. '
                    : 'Connect a mailbox and inbound webhook. '}
                  <Link href="/bookings/configuration?provider=email" className="bk-link">
                    Email settings →
                  </Link>
                </small>
              )}
              {selected.key === 'web' &&
                data.services
                  .filter((s) => s.public)
                  .map((s) => (
                    <Link className="bk-link" key={s._id} href={'/reserve/' + s._id}>
                      Open {s.name} →
                    </Link>
                  ))}
            </section>
            <section className="surface-panel rd-conversation">
              <div className="bk-row bk-between">
                <h3 className="bk-row">
                  <Sparkles size={17} />
                  Conversation preview
                </h3>
                <button className="bk-link bk-row" onClick={reset}>
                  <Plus size={14} />
                  New test
                </button>
              </div>
              <small>No messages are sent or bookings saved. Use sample details.</small>
              {data.services.length ? (
                <BookingChat
                  channel={selected.key}
                  zone={data.services[0].timezone}
                  key={dialog}
                  onAnalysis={inspect}
                />
              ) : (
                <p>Enable AI scheduling on a service to start testing.</p>
              )}
            </section>
          </div>
          <section className="surface-panel rd-analysis">
            <h3>Intent analysis</h3>
            <div className="rd-insight">
              <Sparkles size={18} />
              <strong>
                {analysis ? intentText[analysis.intent] || 'Review request' : 'Waiting for a message'}
              </strong>
            </div>
            <dl>
              {[
                ['Service', analysis?.service],
                ['Preferred date', analysis?.day],
                [
                  'Next step',
                  analysis?.review
                    ? 'Confirm details'
                    : analysis?.asking || (analysis?.intent === 'confirmed' ? 'Complete' : undefined),
                ],
                ['Analysis mode', data.model ? 'Model + context' : 'Local semantic model'],
              ].map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v || '—'}</dd>
                </div>
              ))}
            </dl>
            <p>
              <Check size={15} /> Availability checked before booking
            </p>
            <p>
              <Check size={15} /> Confirmation required
            </p>
            <div className="rd-legend">
              <strong>{data.counts[selected.key] || 0}</strong>
              <small>Bookings from {selected.label} in the last 30 days</small>
            </div>
          </section>
        </div>
      )}
    </div>
  )
}
