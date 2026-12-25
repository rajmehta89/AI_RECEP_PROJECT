'use client'
import { useSearchParams } from 'next/navigation'
import { Suspense, useEffect, useRef, useState } from 'react'
import {
  CalendarDays,
  CalendarCheck,
  ChevronLeft,
  ChevronRight,
  CheckCircle as CircleCheck,
  Clock3,
  ExternalLink,
  Plus,
  Settings2,
  X,
  XCircle,
} from 'lucide-react'
import toast from 'react-hot-toast'
import Link from 'next/link'
import { Sparkles } from 'lucide-react'
import { PageHeader } from '@/components/OmniPage'
import { Avatar, Stat } from '@/components/premium'
import { api, userFacingError } from '@/components/PlatformUI'
import { BookingSettings } from '@/components/BookingSettings'
import {
  Badge,
  Booking,
  CopyButton,
  RecordView,
  Service,
  SlotForm,
  base,
  dateKey,
  modeLabel,
  when,
} from '@/components/BookingFlow'

type Config = {
  services: Service[]
  defaults?: Service
  email: string
  admin: boolean
  google: boolean
  meet: boolean
  brand: string
  sending: boolean
  local_mail: boolean
}
type Listing = { items: Booking[]; counts: Record<string, number> }
type Modal = 'new' | 'edit' | 'detail' | 'assistant' | ''
const tabs = ['Upcoming', 'Calendar', 'All bookings', 'Services', 'Analytics']
const statuses = ['pending', 'confirmed', 'completed', 'cancelled', 'no_show']
const offset = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
const label = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

export default function Bookings() {
  return (
    <Suspense>
      <BookingWorkspace />
    </Suspense>
  )
}
function BookingWorkspace() {
  const q = useSearchParams()
  const [config, setConfig] = useState<Config>()
  const [listing, setListing] = useState<Listing>({ items: [], counts: {} })
  const [tab, setTab] = useState(q.get('tab') === 'services' ? 'Services' : 'Upcoming')
  const [period, setPeriod] = useState('Week')
  const [anchor, setAnchor] = useState(() => new Date())
  const [filter, setFilter] = useState('')
  const [status, setStatus] = useState('')
  const [modal, setModal] = useState<Modal>('')
  const [selected, setSelected] = useState('')
  const [record, setRecord] = useState<Booking>()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [refresh, reload] = useState(0)
  const [page, setPage] = useState(0)
  const [initial, setInitial] = useState<{ name?: string; email?: string; phone?: string; day?: string }>({})
  const dialog = useRef<HTMLDialogElement>(null)
  const services = config?.services || []
  const available = services.filter((x) => x.enabled)
  const chosen = services.find((s) => s._id === selected)
  const calendar = tab === 'Calendar'
  const month = period === 'Month'
  const first = month
    ? new Date(anchor.getFullYear(), anchor.getMonth(), 1)
    : offset(anchor, period === 'Week' ? -(anchor.getDay() + 6) % 7 : 0)
  const last = month
    ? new Date(first.getFullYear(), first.getMonth() + 1, 1)
    : offset(first, period === 'Week' ? 7 : 1)
  const rows = listing.items
  const counts = listing.counts
  const total = Object.values(counts).reduce((n, c) => n + c, 0)
  const size = calendar ? 500 : 50
  const update = () => reload((n) => n + 1)
  function close() {
    setModal('')
    setRecord(undefined)
    history.replaceState(null, '', '/bookings')
  }
  function create(key = '') {
    setInitial({})
    setSelected(key || available[0]?._id || '')
    setModal('new')
  }
  async function open(id: string) {
    try {
      const b = await api<Booking>(base + '/item/' + id)
      setRecord(b)
      setSelected(b.service)
      setModal('detail')
      history.replaceState(null, '', '/bookings?id=' + id)
    } catch (e) {
      toast.error(userFacingError(e))
    }
  }
  function saved(b: Booking) {
    toast.success('Booking saved')
    update()
    void open(b._id)
  }
  useEffect(() => {
    if (q.get('tab') === 'services') setTab('Services')
    const id = q.get('id')
    if (id && id !== record?._id) void open(id)
    if (q.has('new')) {
      const contact = sessionStorage.getItem('booking_contact')
      setInitial(contact ? JSON.parse(contact) : {})
      setSelected('')
      sessionStorage.removeItem('booking_contact')
      setModal('new')
    }
  }, [q])
  useEffect(() => {
    if (modal) {
      dialog.current?.showModal()
      dialog.current?.scrollTo(0, 0)
    } else dialog.current?.close()
  }, [modal])
  useEffect(() => {
    let active = true
    const query = new URLSearchParams({ service: filter, status, limit: String(size), skip: String(page * size) })
    if (tab === 'Upcoming') query.set('start', new Date().toISOString())
    if (calendar) {
      query.set('start', first.toISOString())
      query.set('end', last.toISOString())
    }
    setLoading(true)
    setError('')
    Promise.all([api<Config>(base + '/services'), api<Listing>(base + '?' + query)])
      .then(([c, l]) => {
        if (active) {
          setConfig(c)
          setListing(l)
        }
      })
      .catch((e) => {
        if (active) setError(userFacingError(e))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [tab, period, anchor, filter, status, refresh, page])
  useEffect(() => {
    const sync = () => {
      if (!document.hidden && !modal) update()
    }
    const timer = setInterval(sync, 30000)
    document.addEventListener('visibilitychange', sync)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [modal])
  const chooseTab = (t: string) => {
    setTab(t)
    setStatus('')
    setFilter('')
    setPage(0)
  }
  function edit(id = '') {
    setSelected(id)
    setModal('edit')
  }
  const add = (
    <button className="bk-btn action-button action-button-primary" onClick={() => edit()}>
      <Plus size={16} />
      New service
    </button>
  )
  const actions = (
    <>
      {config?.admin && (
        <>
          <button className="bk-btn action-button action-button-neutral" onClick={() => setModal('assistant')}>
            <Sparkles size={16} />
            Booking assistant
          </button>
          <button className="bk-btn action-button action-button-neutral" onClick={() => chooseTab('Services')}>
            <Settings2 size={16} />
            Manage services
          </button>
        </>
      )}
      <button
        disabled={!available.length}
        className="bk-btn action-button action-button-primary"
        onClick={() => create()}
      >
        <Plus size={16} />
        New booking
      </button>
    </>
  )
  const changePage = (n: number) => {
    setPage(0)
    setAnchor(
      month
        ? new Date(first.getFullYear(), first.getMonth() + n, 1)
        : offset(first, n * (period === 'Week' ? 7 : 1)),
    )
  }
  return (
    <div className="bk">
      <PageHeader
        title="Bookings"
        icon={CalendarDays}
        description="Manage appointments, reservations and team availability."
        actions={tab === 'Services' && config?.admin ? add : actions}
      />
      <div className="bk-tabs rd-booking-tabs">
        {tabs.map((t) => (
          <button key={t} aria-pressed={t === tab} onClick={() => chooseTab(t)}>
            {t}
          </button>
        ))}
        {config?.admin && (
          <>
            <Link className="bk-link ml-auto self-center" href="/bookings/channels">
              Channels
            </Link>
            <Link className="bk-link self-center" href="/bookings/configuration">
              Configuration
            </Link>
          </>
        )}
      </div>
      {error && (
        <p className="bk-error" role="alert">
          {error} Retrying automatically.
        </p>
      )}
      {config && !services.length && !error ? (
        <section className="surface-panel bk-empty">
          <CalendarDays size={32} />
          <h2>Create your first service</h2>
          <p>Choose what customers can book, who’s available and when.</p>
          {config.admin ? add : <p>Ask a workspace admin to add a service.</p>}
        </section>
      ) : !config ? (
        <p role="status">Loading services…</p>
      ) : tab === 'Services' ? (
        <section className="surface-panel">
          {services.map((s) => (
            <div key={s._id} className="bk-line bk-row bk-between">
              <div>
                <h3>
                  {s.name} {!s.enabled ? ' · Paused' : ''}
                </h3>
                <p>
                  {modeLabel[s.mode]} · {s.duration} min · {s.resources.join(', ')} · {s.timezone}
                </p>
                <small>
                  {s.approval ? 'Approval required' : 'Instant confirmation'}
                  {s.voice ? ' · AI enabled' : ''}
                  {!s.public ? ' · Internal only' : ''}
                </small>
              </div>
              <div className="bk-row">
                {s.enabled && s.public && (
                  <>
                    <CopyButton label="Booking link" value={location.origin + '/reserve/' + s._id} />
                    <a className="bk-btn" target="_blank" rel="noreferrer" href={'/reserve/' + s._id}>
                      Preview <ExternalLink size={14} />
                    </a>
                  </>
                )}
                {config.admin && (
                  <button className="bk-btn" onClick={() => edit(s._id)}>
                    Edit
                  </button>
                )}
                {s.enabled && (
                  <button className="bk-btn primary" onClick={() => create(s._id)}>
                    Book
                  </button>
                )}
              </div>
            </div>
          ))}
        </section>
      ) : (
        <>
          <div className="bk-row bk-between mb-4">
            <div className="bk-row bk-filter-fields">
              <select
                aria-label="Filter services"
                value={filter}
                onChange={(e) => {
                  setPage(0)
                  setFilter(e.target.value)
                }}
              >
                <option value="">All services</option>
                {services.map((s) => (
                  <option value={s._id} key={s._id}>
                    {s.name}
                  </option>
                ))}
              </select>
              {tab !== 'Analytics' && (
                <select
                  aria-label="Filter status"
                  value={status}
                  onChange={(e) => {
                    setPage(0)
                    setStatus(e.target.value)
                  }}
                >
                  <option value="">All statuses</option>
                  {statuses.map((x) => (
                    <option value={x} key={x}>
                      {x.replace('_', ' ')}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <small>
              {loading && !config ? 'Loading…' : total + ' bookings'} ·{' '}
              {Intl.DateTimeFormat().resolvedOptions().timeZone}
            </small>
          </div>
          {tab === 'Analytics' ? (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Stat
                icon={CalendarCheck}
                label="Confirmed"
                value={counts.confirmed || 0}
                hint="Current confirmations"
              />
              <Stat icon={Clock3} label="Pending" value={counts.pending || 0} hint="Awaiting approval" />
              <Stat
                icon={CircleCheck}
                label="Completed"
                value={counts.completed || 0}
                hint={(counts.no_show || 0) + ' no-shows'}
              />
              <Stat
                icon={XCircle}
                label="Cancelled"
                value={counts.cancelled || 0}
                hint={
                  total ? Math.round((100 * (counts.cancelled || 0)) / total) + '% of all bookings' : 'No bookings'
                }
              />
            </div>
          ) : (
            <section className="surface-panel overflow-hidden">
              {calendar && (
                <div className="bk-line bk-row bk-between">
                  <div className="bk-row">
                    <button aria-label="Previous period" className="bk-btn" onClick={() => changePage(-1)}>
                      <ChevronLeft size={15} />
                    </button>
                    <h3>
                      {month
                        ? first.toLocaleString('en', { month: 'long', year: 'numeric' })
                        : label(first) + (period === 'Week' ? ' – ' + label(offset(last, -1)) : '')}
                    </h3>
                    <button aria-label="Next period" className="bk-btn" onClick={() => changePage(1)}>
                      <ChevronRight size={15} />
                    </button>
                  </div>
                  <div className="bk-row">
                    <button
                      className="bk-link"
                      onClick={() => {
                        setPage(0)
                        setAnchor(new Date())
                      }}
                    >
                      Today
                    </button>
                    <select
                      aria-label="Calendar period"
                      value={period}
                      onChange={(e) => {
                        setPage(0)
                        setPeriod(e.target.value)
                      }}
                    >
                      <option>Day</option>
                      <option>Week</option>
                      <option>Month</option>
                    </select>
                  </div>
                </div>
              )}
              {calendar && period !== 'Day' ? (
                <div className="bk-cal">
                  {Array.from({ length: month ? offset(last, -1).getDate() : 7 }, (_, i) => {
                    const day = offset(first, i)
                    return (
                      <div
                        key={i}
                        style={i === 0 ? { gridColumnStart: ((day.getDay() + 6) % 7) + 1 } : undefined}
                        className={dateKey(day) === dateKey(new Date()) ? 'today' : ''}
                      >
                        <button
                          className="bk-link"
                          onClick={() => {
                            setPage(0)
                            setAnchor(day)
                            setPeriod('Day')
                          }}
                        >
                          {day.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' })}
                        </button>
                        {rows
                          .filter((b) => dateKey(new Date(b.start)) === dateKey(day))
                          .map((b) => (
                            <button className="bk-event" key={b._id} onClick={() => open(b._id)}>
                              <b>
                                {new Date(b.start).toLocaleTimeString('en-GB', {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </b>{' '}
                              {b.name}
                              <small>
                                {b.title} · {b.status}
                              </small>
                            </button>
                          ))}
                      </div>
                    )
                  })}
                </div>
              ) : !rows.length ? (
                <div className="bk-empty">
                  <CalendarCheck size={30} />
                  <h2>{loading ? 'Loading bookings…' : 'No bookings in this view'}</h2>
                  {!loading && <p>New reservations will appear here when they match your filters.</p>}
                </div>
              ) : (
                <div>
                  {rows.map((b) => (
                    <button key={b._id} className="bk-item" onClick={() => open(b._id)}>
                      <span className="bk-row">
                        <Avatar name={b.name} size="sm" />
                        <b>{b.name}</b>
                      </span>
                      <span>
                        {when(b.start)}
                        <small>{b.resource}</small>
                      </span>
                      <span>
                        {b.title}
                        <small>
                          {modeLabel[b.mode]} · {b.quantity} {b.quantity === 1 ? 'place' : 'places'}
                        </small>
                      </span>
                      <Badge status={b.status} />
                      <ChevronRight size={16} />
                    </button>
                  ))}
                </div>
              )}
              {total > size && (
                <div className="bk-line bk-row bk-between">
                  <button className="bk-btn" disabled={!page} onClick={() => setPage(page - 1)}>
                    Previous
                  </button>
                  Page {page + 1} of {Math.ceil(total / size)}
                  <button
                    className="bk-btn"
                    disabled={total <= (page + 1) * size}
                    onClick={() => setPage(page + 1)}
                  >
                    Next
                  </button>
                </div>
              )}
            </section>
          )}
        </>
      )}
      {config && !config.sending && (
        <small className="mt-4 block">
          {config.local_mail ? (
            <>
              Host and customer emails stay in the{' '}
              <a href="http://localhost:8026" target="_blank" rel="noreferrer" className="bk-link">
                local test inbox ↗
              </a>
              . SMS is in preview mode.
            </>
          ) : (
            'Email and SMS previews only. No messages will be sent.'
          )}
        </small>
      )}
      <dialog ref={dialog} className="bk-dialog" aria-labelledby="bk-title" onCancel={close}>
        <header className="bk-row bk-between">
          <h2 id="bk-title">
            {modal === 'assistant'
              ? 'Booking assistant'
              : modal === 'edit'
                ? chosen
                  ? 'Edit service'
                  : 'New service'
                : modal === 'new'
                  ? 'New booking'
                  : 'Booking details'}
          </h2>
          <button className="bk-btn" aria-label="Close" onClick={close}>
            <X size={16} />
          </button>
        </header>
        <div className="bk-stack p-5">
          {modal === 'assistant' && (
            <Assistant
              services={available.filter((s) => s.voice)}
              onBook={(key) => {
                update()
                void open(key)
              }}
            />
          )}
          {modal === 'edit' && config?.admin && (
            <BookingSettings
              service={chosen || config.defaults}
              {...config}
              onSave={() => {
                close()
                chooseTab('Services')
                update()
                toast.success('Service saved')
              }}
            />
          )}
          {modal === 'new' && (
            <>
              <label>
                Service
                <select value={selected} onChange={(e) => setSelected(e.target.value)}>
                  <option value="">Choose a service</option>
                  {available.map((s) => (
                    <option key={s._id} value={s._id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
              {chosen && <SlotForm key={chosen._id} service={chosen} staff onSave={saved} initial={initial} />}
            </>
          )}
          {modal === 'detail' && record && chosen && (
            <RecordView
              key={record._id + record.version}
              booking={record}
              service={chosen}
              admin={config?.admin}
              onUpdate={saved}
              onSync={setRecord}
            />
          )}
        </div>
      </dialog>
    </div>
  )
}

function Assistant({ services, onBook }: { services: Service[]; onBook: (key: string) => void }) {
  const [session] = useState(() => crypto.randomUUID())
  const [messages, setMessages] = useState<string[]>([])
  const [review, setReview] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [times, setTimes] = useState<string[]>([])
  async function send(value: string, confirm = false) {
    if (busy || !value.trim()) return
    setBusy(true)
    try {
      const result = await api<{ reply?: string; review?: boolean; booking?: string; times?: string[] }>(
        base + '/conversation',
        {
          method: 'POST',
          body: JSON.stringify({ session, text: value, confirm, event: crypto.randomUUID() }),
        },
      )
      setMessages((prev) => [
        ...prev,
        value,
        result.reply || 'No clear booking request detected. Please describe the service and preferred date.',
      ])
      setText('')
      setReview(!!result.review)
      setTimes(result.times || [])
      if (result.booking) onBook(result.booking)
    } catch (e) {
      toast.error(userFacingError(e))
    } finally {
      setBusy(false)
    }
  }
  if (!services.length) return <p>Enable “Allow AI scheduling” in a service to use the assistant.</p>
  return (
    <form
      className="bk-stack"
      onSubmit={(e) => {
        e.preventDefault()
        void send(text)
      }}
    >
      <p>Available services · {services.map((s) => s.name).join(', ')}</p>
      <small>
        For local scheduling, use YYYY-MM-DD and 24-hour times. Confirming saves a real booking in this workspace.
      </small>
      <div aria-live="polite" className="bk-stack">
        {messages.map((m, i) => (
          <div key={i} className={i % 2 ? 'bk-highlight' : 'text-right'}>
            {m}
          </div>
        ))}
      </div>
      {times.length > 0 && (
        <div className="bk-slots">
          {times.map((t) => (
            <button disabled={busy} key={t} type="button" onClick={() => send(t)}>
              {t}
            </button>
          ))}
        </div>
      )}
      <label>
        Customer message
        <input value={text} placeholder="Can I book an appointment?" onChange={(e) => setText(e.target.value)} />
      </label>
      <div className="bk-row">
        <button className="bk-btn" disabled={busy || !text.trim()}>
          {busy ? 'Checking…' : 'Send'}
        </button>
        {review && (
          <button
            className="bk-btn primary"
            disabled={busy || !!text.trim()}
            type="button"
            onClick={() => send('Confirm booking', true)}
          >
            Confirm booking
          </button>
        )}
      </div>
    </form>
  )
}
