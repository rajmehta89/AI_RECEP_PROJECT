'use client'

import { useEffect, useState } from 'react'
import { CalendarDays, Check, Clock3, Copy, MapPin, Video } from 'lucide-react'
import { api, userFacingError } from './PlatformUI'
import toast from 'react-hot-toast'
import './bookings.css'

export type Service = {
  chat?: boolean
  _id: string
  name: string
  brand: string
  mode: string
  description: string
  location: string
  video: string
  duration: number
  interval: number
  buffer: number
  notice: number
  horizon: number
  cutoff: number
  timezone: string
  capacity: number
  resources: string[]
  questions: string[]
  approval: boolean
  host: string
  hosts: Record<string, string>
  price: number
  deposit: number
  currency: string
  reminder: number
  hours: Record<string, string[]>
  holidays: string[]
  policy: string
  enabled: boolean
  public: boolean
  calendar: boolean
  voice: boolean
  workspace?: string
}
export type Slot = { start: string; end: string; resource: string; available: number }
export type Booking = Slot & {
  _id: string
  service: string
  status: string
  version: number
  name: string
  phone: string
  email: string
  title: string
  brand: string
  timezone: string
  quantity: number
  mode: string
  location?: string
  meeting?: string
  manage?: string
  links?: { customer: string; staff: string }
  source: string
  questions: string[]
  answers: string[]
  host: string
  paid: number
  price: number
  currency: string
  deposit: number
  cutoff: number
  customer_preview?: string
  staff_preview?: string
  lead_id?: string
  deliveries?: { kind: string; state: string; due: string }[]
  history?: { action: string; at: string }[]
}
export const base = '/api/bookings'
export const modeLabel: Record<string, string> = {
  online: 'Online',
  in_person: 'In person',
  phone: 'Phone',
  other: 'Other',
}
export const dateKey = (d: Date, timeZone?: string) => d.toLocaleDateString('sv-SE', { timeZone })
export const when = (iso: string, timeZone?: string) =>
  new Date(iso).toLocaleString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone,
  })
const clock = (iso: string, timeZone: string) =>
  new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone })
const money = (s: Service | Booking, n: number) =>
  n.toLocaleString('en', { style: 'currency', currency: s.currency })
export function CopyButton({ value, label }: { value: string; label: string }) {
  return (
    <button
      type="button"
      className="bk-btn"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value)
          toast.success('Copied to clipboard')
        } catch {
          window.prompt('Copy this link', value)
        }
      }}
    >
      <Copy size={15} />
      {label}
    </button>
  )
}
export function Badge({ status }: { status: string }) {
  return <span className={'bk-status ' + status}>{status.replace('_', ' ')}</span>
}
function eventLinks(b: Booking) {
  const stamp = (v: string) => new Date(v).toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z'
  const escape = (v: string) =>
    v
      .replace(/\\/g, '\\\\')
      .replace(/\r?\n/g, '\\n')
      .replace(/([,;])/g, '\\$1')
  const location = b.meeting || b.location || ''
  const calendar = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//RelayDesk//Bookings//EN',
    'BEGIN:VEVENT',
    'UID:' + b._id + '@relaydesk',
    'DTSTAMP:' + stamp(new Date().toISOString()),
    'DTSTART:' + stamp(b.start),
    'DTEND:' + stamp(b.end),
    'SEQUENCE:' + b.version,
    'SUMMARY:' + escape(b.title),
    'LOCATION:' + escape(location),
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n')
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: b.title,
    location,
    dates: stamp(b.start) + '/' + stamp(b.end),
  })
  return (
    <div className="bk-row">
      <a
        className="bk-btn"
        href={'data:text/calendar;charset=utf-8,' + encodeURIComponent(calendar)}
        download="booking.ics"
      >
        Download calendar file
      </a>
      <a
        className="bk-btn"
        target="_blank"
        rel="noreferrer"
        href={'https://calendar.google.com/calendar/render?' + params}
      >
        Add to Google Calendar
      </a>
    </div>
  )
}

export function SlotForm({
  service: s,
  staff = false,
  current,
  token,
  onSave,
  initial,
}: {
  service: Service
  staff?: boolean
  current?: Booking
  token?: string
  onSave: (b: Booking) => void
  initial?: { name?: string; email?: string; phone?: string; day?: string; time?: string }
}) {
  const today = dateKey(new Date(), s.timezone)
  const [day, setDay] = useState(initial?.day || today)
  const [quantity, setQuantity] = useState(current?.quantity || 1)
  const [resource, setResource] = useState('')
  const [slots, setSlots] = useState<Slot[]>([])
  const [picked, pick] = useState<Slot>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [request] = useState(() => crypto.randomUUID())
  const endpoint = token && current ? '/manage/' + current._id : (staff ? '/services/' : '/public/') + s._id
  useEffect(() => {
    let active = true
    pick(undefined)
    setError('')
    setLoading(true)
    setSlots([])
    const query = new URLSearchParams({ day, quantity: String(quantity), resource, exclude: current?._id || '' })
    let pending = false
    async function syncAvailability() {
      if (pending || document.hidden) return
      pending = true
      try {
        const data = await api<Slot[]>(base + endpoint + '/slots?' + query, {
          headers: token ? { 'X-Booking-Token': token } : {},
        })
        if (active) {
          setSlots(data)
          pick(
            (previous) =>
              previous && data.find((x) => x.start === previous.start && x.resource === previous.resource),
          )
        }
      } catch (e) {
        if (active) setError(userFacingError(e))
      } finally {
        pending = false
        if (active) setLoading(false)
      }
    }
    void syncAvailability()
    const timer = setInterval(syncAvailability, 30000)
    document.addEventListener('visibilitychange', syncAvailability)
    return () => {
      active = false
      clearInterval(timer)
      document.removeEventListener('visibilitychange', syncAvailability)
    }
  }, [day, quantity, resource, endpoint, token, current?._id])
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!picked || busy) return
    const fields = new FormData(event.currentTarget)
    const payload = current
      ? { action: 'reschedule', version: current.version }
      : {
          service: s._id,
          quantity,
          request,
          name: fields.get('name'),
          email: fields.get('email') || null,
          phone: fields.get('phone') || '',
          answers: fields.getAll('answer'),
          sms: fields.has('sms'),
          confirmed: true,
        }
    setBusy(true)
    setError('')
    try {
      const route = current ? (staff ? '/item/' : '/manage/') + current._id : staff ? '' : '/public'
      const result = await api<Booking>(base + route, {
        method: current ? 'PATCH' : 'POST',
        headers: token ? { 'X-Booking-Token': token } : {},
        body: JSON.stringify({ ...payload, start: picked.start, resource: picked.resource }),
      })
      onSave(result)
    } catch (e) {
      setError(userFacingError(e))
    } finally {
      setBusy(false)
    }
  }
  const days = Array.from({ length: 7 }, (_, i) => new Date(Date.parse(day + 'T12:00:00Z') + 86400000 * i))
  return (
    <form className="bk-stack" onSubmit={submit}>
      <div className="bk-sub">
        <Clock3 size={15} />
        {s.duration} min · {modeLabel[s.mode]} · {s.timezone}
      </div>
      {s.description && <p>{s.description}</p>}
      {s.mode === 'in_person' && s.location && (
        <div className="bk-sub">
          <MapPin size={16} />
          {s.location}
        </div>
      )}
      <div className="bk-grid">
        <label>
          Date
          <input
            type="date"
            required
            min={today}
            max={dateKey(new Date(Date.now() + 86400000 * s.horizon), s.timezone)}
            value={day}
            onChange={(e) => {
              if (e.target.value) setDay(e.target.value)
            }}
          />
        </label>
        {s.capacity > 1 && !current && (
          <label>
            Party size
            <input
              type="number"
              min={1}
              max={s.capacity}
              value={quantity}
              onChange={(e) => setQuantity(+e.target.value)}
            />
          </label>
        )}
        {s.resources.length > 1 && (
          <label>
            Resource
            <select value={resource} onChange={(e) => setResource(e.target.value)}>
              <option value="">Any available</option>
              {s.resources.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </label>
        )}
      </div>
      <div className="bk-days">
        {days.map((d) => (
          <button
            type="button"
            key={d.toISOString()}
            aria-pressed={dateKey(d, 'UTC') === day}
            onClick={() => setDay(dateKey(d, 'UTC'))}
          >
            {d.toLocaleDateString('en', { weekday: 'short', timeZone: 'UTC' })}
            <strong>{d.getUTCDate()}</strong>
          </button>
        ))}
      </div>
      <div>
        <div className="bk-row bk-between">
          <h3>Available times</h3>
        </div>
        {loading ? (
          <p role="status">Checking availability…</p>
        ) : !slots.length ? (
          <p>No openings on this date. Choose another day.</p>
        ) : (
          <div className="bk-slots">
            {slots
              .filter((x) => !resource || x.resource === resource)
              .map((x) => (
                <button
                  key={x.start + x.resource}
                  type="button"
                  aria-pressed={picked === x}
                  onClick={() => pick(x)}
                >
                  {clock(x.start, s.timezone)}
                  {s.resources.length > 1 && <small>{x.resource}</small>}
                  {s.capacity > 1 && <small>{x.available} left</small>}
                </button>
              ))}
          </div>
        )}
      </div>
      {!current && (
        <>
          <div className="bk-grid">
            <label className="bk-wide">
              Full name
              <input name="name" required maxLength={100} defaultValue={initial?.name} autoComplete="name" />
            </label>
            <label>
              Email
              <input type="email" name="email" defaultValue={initial?.email} autoComplete="email" />
            </label>
            <label>
              Phone {s.mode === 'phone' ? '(required)' : ''}
              <input
                type="tel"
                name="phone"
                required={s.mode === 'phone'}
                defaultValue={initial?.phone}
                placeholder="+919876543210"
                autoComplete="tel"
              />
            </label>
          </div>
          <small>Provide an email or a phone number including the country code.</small>
          <label className="bk-check">
            <input name="sms" type="checkbox" />
            Allow booking updates by SMS
          </label>
          {s.questions.map((q) => (
            <label key={q}>
              {q}
              <input required name="answer" maxLength={500} />
            </label>
          ))}
        </>
      )}
      {s.price > 0 && (
        <p>
          Total {money(s, s.price * quantity)}
          {s.deposit > 0 ? ' · Deposit ' + money(s, s.deposit * quantity) : ''}. Payment arranged with the host.
        </p>
      )}
      {s.policy && <p>{s.policy}</p>}
      <small>Self-service changes close {s.cutoff} minutes before the start.</small>
      {picked && (
        <strong>
          {when(picked.start, s.timezone)} – {clock(picked.end, s.timezone)} · {picked.resource}
        </strong>
      )}
      {error && (
        <p className="bk-error" role="alert">
          {error}
        </p>
      )}
      <button className="bk-btn primary" disabled={!picked || busy || loading}>
        {busy ? 'Saving…' : current ? 'Confirm new time' : s.approval ? 'Request booking' : 'Confirm booking'}
      </button>
    </form>
  )
}

export function RecordView({
  booking: b,
  service,
  token,
  onUpdate,
  onSync = onUpdate,
  admin = false,
}: {
  booking: Booking
  service: Service
  token?: string
  onUpdate: (b: Booking) => void
  onSync?: (b: Booking) => void
  admin?: boolean
}) {
  const [moving, setMoving] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const staff = !token
  useEffect(() => {
    let active = true
    const sync = async () => {
      if (document.hidden || moving || busy) return
      const path = base + (staff ? '/item/' : '/manage/') + b._id
      try {
        const latest = await api<Booking | { booking: Booking }>(path, {
          headers: token ? { 'X-Booking-Token': token } : {},
        })
        const next = 'booking' in latest ? latest.booking : latest
        if (
          active &&
          (next.version !== b.version ||
            next.meeting !== b.meeting ||
            JSON.stringify(next.deliveries) !== JSON.stringify(b.deliveries))
        )
          onSync(next)
      } catch {
        /* Retry automatically on the next interval. */
      }
    }
    const timer = setInterval(sync, 20000)
    document.addEventListener('visibilitychange', sync)
    return () => {
      active = false
      clearInterval(timer)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [b, busy, moving, onSync, staff, token])
  const active = ['pending', 'confirmed'].includes(b.status)
  const future = new Date(b.start).getTime() > Date.now()
  const mutable = active && (staff || new Date(b.start).getTime() > Date.now() + b.cutoff * 60000)
  async function change(action: string, paid?: number) {
    if (action === 'cancel' && !window.confirm('Cancel this booking and release the time?')) return
    setBusy(true)
    setError('')
    try {
      onUpdate(
        await api<Booking>(base + (staff ? '/item/' : '/manage/') + b._id, {
          method: 'PATCH',
          headers: token ? { 'X-Booking-Token': token } : {},
          body: JSON.stringify({ action, version: b.version, paid }),
        }),
      )
    } catch (e) {
      setError(userFacingError(e))
    } finally {
      setBusy(false)
    }
  }
  if (moving)
    return (
      <div className="bk-stack">
        <button className="bk-link" onClick={() => setMoving(false)}>
          ← Keep current time
        </button>
        <SlotForm
          current={b}
          staff={staff}
          service={service}
          token={token}
          onSave={(x) => {
            setMoving(false)
            onUpdate(x)
          }}
        />
      </div>
    )
  return (
    <div className="bk-stack">
      <div className="bk-row bk-between">
        <h2>{b.title}</h2>
        <Badge status={b.status} />
      </div>
      <div className="bk-highlight">
        <strong>
          <CalendarDays size={18} />
          {when(b.start, b.timezone)} – {clock(b.end, b.timezone)}
        </strong>
        <p>
          {b.timezone} · {b.resource} · {b.quantity} {b.quantity === 1 ? 'place' : 'places'}
        </p>
      </div>
      <div>
        <h3>{b.name}</h3>
        <p>{[b.email, b.phone].filter(Boolean).join(' · ')}</p>
        {staff && (
          <p>
            Host {b.host} · Via {b.source}
          </p>
        )}
      </div>
      {b.questions.map((q, i) => (
        <p key={q}>
          <b>{q}</b>
          <br />
          {b.answers[i]}
        </p>
      ))}
      {b.price > 0 && (
        <p>
          Total {money(b, b.price * b.quantity)} · Deposit {money(b, b.deposit * b.quantity)}
          {staff ? ' · Paid ' + money(b, b.paid) : ''}
        </p>
      )}
      {b.location && <p>{b.location}</p>}
      {b.status === 'pending' && <p>Waiting for the host to approve this request.</p>}
      {b.meeting && (
        <div className="bk-row">
          <a href={b.meeting} className="bk-btn primary" target="_blank" rel="noreferrer">
            <Video size={16} />
            Join meeting
          </a>
          <CopyButton value={b.meeting} label="Copy meeting link" />
        </div>
      )}
      {b.status === 'confirmed' && eventLinks(b)}
      {b.manage && (
        <div>
          <p>Save this private link to view or change your booking.</p>
          <CopyButton value={b.manage} label="Copy private link" />
        </div>
      )}
      {b.links && (
        <div className="bk-row">
          <CopyButton value={b.links.customer} label="Customer link" />
          <CopyButton value={b.links.staff} label="Team link" />
        </div>
      )}
      <div className="bk-row">
        {staff && future && b.status === 'pending' && (
          <button className="bk-btn primary" disabled={busy} onClick={() => change('approve')}>
            <Check size={16} />
            Approve
          </button>
        )}
        {mutable && service.enabled && (staff || !service.approval || b.status === 'pending') && (
          <button className="bk-btn" disabled={busy} onClick={() => setMoving(true)}>
            Reschedule
          </button>
        )}
        {mutable && (
          <button className="bk-btn danger" disabled={busy} onClick={() => change('cancel')}>
            Cancel booking
          </button>
        )}
        {staff &&
          !future &&
          b.status === 'confirmed' &&
          ['complete', 'no_show'].map((op) => (
            <button className="bk-btn" key={op} disabled={busy} onClick={() => change(op)}>
              {op === 'complete' ? 'Mark completed' : 'Mark no-show'}
            </button>
          ))}
        {admin && b.price > 0 && (
          <button
            className="bk-btn"
            disabled={busy}
            onClick={() => {
              const amount = prompt('Total received offline', String(b.paid))
              if (amount?.trim() && Number.isFinite(+amount)) change('payment', +amount)
            }}
          >
            Record payment
          </button>
        )}
      </div>
      {!mutable && active && <p>Contact the host to change this appointment.</p>}
      {error && (
        <p role="alert" className="bk-error">
          {error}
        </p>
      )}
      {staff && (
        <details>
          <summary>Delivery and activity</summary>
          {b.deliveries?.map((d) => (
            <p key={d.kind}>
              {d.kind.replace('_', ' ')} · {d.state} · {when(d.due)}
            </p>
          ))}
          {b.deliveries?.some((d) => ['failed', 'preview'].includes(d.state)) && (
            <button className="bk-btn" onClick={() => change('retry')} disabled={busy}>
              Retry unsent updates
            </button>
          )}
          {b.customer_preview && (
            <>
              <h3>Customer message</h3>
              <pre>{b.customer_preview}</pre>
              <h3>Host message</h3>
              <pre>{b.staff_preview}</pre>
            </>
          )}
          {b.history?.map((h) => (
            <p key={h.at}>
              {when(h.at)} · {h.action}
            </p>
          ))}
        </details>
      )}
    </div>
  )
}
