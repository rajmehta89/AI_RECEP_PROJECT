'use client'
import { useState } from 'react'
import { api, userFacingError } from './PlatformUI'
import { Service, base, modeLabel } from './BookingFlow'

const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const lines = (v: string) =>
  v
    .split('\n')
    .map((x) => x.trim())
    .filter(Boolean)
export function BookingSettings({
  service: s,
  email,
  brand,
  google,
  meet,
  onSave,
  configure = false,
}: {
  service?: Service
  email: string
  brand: string
  google: boolean
  meet: boolean
  onSave: (s: Service) => void
  configure?: boolean
}) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [mode, setMode] = useState(s?.mode || 'in_person')
  const [video, setVideo] = useState(s?.video || 'jitsi')
  const [hours, setHours] = useState(() =>
    weekdays.map((_, i) => (s ? (s.hours[i + 1] || []).join(', ') : i < 5 ? '09:00-17:00' : '')),
  )
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const str = (key: string) => String(form.get(key) || '').trim()
    const data: Record<string, unknown> = {
      mode,
      video,
      resources: [],
      hosts: {},
      questions: lines(str('questions')),
      holidays: lines(str('holidays')),
      hours: Object.fromEntries(
        hours.map((v, i) => [
          i + 1,
          v
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean),
        ]),
      ),
    }
    for (const k of ['name', 'brand', 'description', 'location', 'timezone', 'host', 'currency', 'policy'])
      data[k] = str(k)
    for (const k of [
      'duration',
      'interval',
      'buffer',
      'notice',
      'horizon',
      'capacity',
      'price',
      'deposit',
      'cutoff',
      'reminder',
    ])
      data[k] = Number(str(k))
    for (const k of ['approval', 'enabled', 'voice', 'public', 'calendar']) data[k] = form.has(k)
    if (mode === 'online' && video === 'google') data.calendar = true
    const pairs = lines(str('resources')).map((line) => line.split('|').map((x) => x.trim()))
    data.resources = pairs.map((pair) => pair[0])
    data.hosts = Object.fromEntries(pairs.filter((pair) => !!pair[1]))
    setBusy(true)
    setError('')
    try {
      onSave(
        await api<Service>(
          configure ? base + '/configuration' : base + '/services' + (s?._id ? '/' + s._id : ''),
          { method: configure || s?._id ? 'PUT' : 'POST', body: JSON.stringify(data) },
        ),
      )
    } catch (e) {
      setError(userFacingError(e))
    } finally {
      setBusy(false)
    }
  }
  function number(k: keyof Service, label: string, fallback: number, min = 0, step = 1) {
    return (
      <label>
        {label}
        <input type="number" name={k} required min={min} step={step} defaultValue={Number(s?.[k] ?? fallback)} />
      </label>
    )
  }
  return (
    <form className="bk-stack" onSubmit={submit}>
      <div className="bk-grid">
        {configure ? (
          <input type="hidden" name="name" value="Workspace defaults" />
        ) : (
          <label>
            Service name
            <input
              name="name"
              required
              minLength={2}
              maxLength={90}
              defaultValue={s?._id ? s.name : ''}
              placeholder="Initial consultation"
            />
          </label>
        )}
        <label>
          Business name
          <input name="brand" defaultValue={s?.brand ?? brand} />
        </label>
        <label className="bk-wide">
          Description
          <textarea name="description" defaultValue={s?.description} rows={2} />
        </label>
        <label>
          Format
          <select value={mode} onChange={(e) => setMode(e.target.value)}>
            {Object.entries(modeLabel).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        {mode === 'online' && (
          <label>
            Meeting provider
            <select value={video} onChange={(e) => setVideo(e.target.value)}>
              <option value="jitsi">Jitsi · unique room</option>
              <option value="custom">Existing video link</option>
              <option disabled={!meet} value="google">
                Google Meet
              </option>
            </select>
          </label>
        )}
        {(mode !== 'online' || video === 'custom') && (
          <label>
            {mode === 'online' ? 'HTTPS meeting link' : 'Address or instructions'}
            <input name="location" required={mode === 'online'} defaultValue={s?.location} />
          </label>
        )}
        {number('duration', 'Duration (min)', 30, 5, 5)}
        {number('interval', 'Start interval (min)', 30, 5, 5)}
        {number('buffer', 'Buffer after (min)', 0, 0, 5)}
        {number('capacity', 'Capacity per resource', 1, 1)}
        <label className="bk-wide">
          Host email
          <input type="email" name="host" required defaultValue={s?.host || email} />
        </label>
        <label className="bk-wide">
          Staff, rooms or equipment
          <textarea
            required
            rows={3}
            name="resources"
            defaultValue={
              s ? s.resources.map((r) => r + (s.hosts[r] ? ' | ' + s.hosts[r] : '')).join('\n') : 'Team'
            }
          />
          <small>
            One per line. Use “Room A | host@example.com” to override the host. Matching names share availability
            across services.
          </small>
        </label>
      </div>
      <h3>Availability</h3>
      <label>
        Time zone
        <input
          name="timezone"
          list="booking-zones"
          required
          defaultValue={s?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone}
        />
        <datalist id="booking-zones">
          {((Intl as any).supportedValuesOf?.('timeZone') || []).map((z: string) => (
            <option key={z}>{z}</option>
          ))}
        </datalist>
      </label>
      <small>Use 24-hour times. Separate periods with a comma for breaks. Leave closed days blank.</small>
      {weekdays.map((day, i) => (
        <label className="bk-hours" key={day}>
          {day}
          <input
            placeholder="Closed"
            value={hours[i]}
            onChange={(e) => setHours(hours.map((h, j) => (j === i ? e.target.value : h)))}
          />
        </label>
      ))}
      <label>
        Closed dates, one YYYY-MM-DD per line
        <textarea name="holidays" rows={2} defaultValue={s?.holidays.join('\n')} />
      </label>
      <div className="bk-grid">
        {number('notice', 'Minimum notice (min)', 30)}
        {number('horizon', 'Book ahead (days)', 60, 1)}
        {number('cutoff', 'Change cutoff (min)', 60)}
        {number('reminder', 'Reminder before (min, 0 off)', 60)}
      </div>
      <h3>Price and requirements</h3>
      <div className="bk-grid">
        <label>
          Currency
          <input name="currency" pattern="[A-Z]{3}" required defaultValue={s?.currency || 'INR'} />
        </label>
        {number('price', 'Price per place', 0, 0, 0.01)}
        {number('deposit', 'Deposit per place', 0, 0, 0.01)}
      </div>
      <small>Payments are collected separately and recorded by staff.</small>
      <label>
        Required questions, one per line
        <textarea name="questions" rows={3} defaultValue={s?.questions.join('\n')} />
      </label>
      <label>
        Booking and cancellation policy
        <textarea name="policy" rows={2} defaultValue={s?.policy} />
      </label>
      <h3>Booking channels</h3>
      {(['enabled', 'public', 'voice', 'approval', 'calendar'] as const).map((k, i) => (
        <label className="bk-check" key={k}>
          <input
            type="checkbox"
            name={k}
            disabled={k === 'calendar' && !google}
            defaultChecked={s ? s[k] : i < 2}
          />
          {
            [
              'Accept new bookings',
              'Allow public booking by link',
              'Allow AI scheduling',
              'Require approval from staff',
              google ? 'Sync Google Calendar' : 'Google Calendar · connection required',
            ][i]
          }
        </label>
      ))}
      {error && (
        <p role="alert" className="bk-error">
          {error}
        </p>
      )}
      <button className="bk-btn primary" disabled={busy}>
        {busy ? 'Saving…' : configure ? 'Save configuration' : s?._id ? 'Save changes' : 'Create service'}
      </button>
    </form>
  )
}
