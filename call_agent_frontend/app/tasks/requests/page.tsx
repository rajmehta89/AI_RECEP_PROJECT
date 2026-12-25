'use client'
import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, Check, ListChecks, Workflow, Inbox, Undo2 } from 'lucide-react'
import toast from 'react-hot-toast'
import { PageHeader } from '@/components/OmniPage'
import { api, userFacingError } from '@/components/PlatformUI'
import { pollVisible, useWorkspaceUser } from '@/components/WorkspaceUser'
import '@/components/bookings.css'

type Item = {
  _id: string
  version: number
  name: string
  summary: string
  created: string
  status: string
  assigned: string
  fields: { label: string; value: string }[]
  channel: string
  origin: string
  contact: string
  score: number
  revision: number
  action: string
}
type Data = { items: Item[]; total: number; members: string[] }
const base = '/api/intents/requests'
export default function Requests() {
  const { can } = useWorkspaceUser()
  const [done, setDone] = useState(false)
  const [data, setData] = useState<Data>()
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [offset, setOffset] = useState(0)
  const serial = useRef(0)
  const load = useCallback(async () => {
    const n = ++serial.current
    try {
      const result = await api<Data>(base + '?status=' + (done ? 'done' : 'active') + '&offset=' + offset)
      if (serial.current === n) {
        if (!result.items.length && offset > 0) {
          setOffset(Math.max(0, offset - 30))
          return
        }
        setData(result)
        setError('')
      }
    } catch (e) {
      if (serial.current === n) setError(userFacingError(e))
    }
  }, [done, offset])
  useEffect(() => {
    void load()
    return pollVisible(load, 15000)
  }, [load])
  async function change(item: Item, action: string, email = '') {
    setBusy(item._id)
    try {
      await api(base + '/' + item._id, {
        method: 'PATCH',
        body: JSON.stringify({ version: item.version, action, email }),
      })
      toast.success(action === 'assign' ? 'Assignment updated' : done ? 'Request reopened' : 'Request resolved')
    } catch (e) {
      toast.error(userFacingError(e))
    } finally {
      await load()
      setBusy('')
    }
  }
  return (
    <div className="bk">
      <PageHeader
        title="Team requests"
        description={
          can('assign_conversations')
            ? 'Assign and resolve requests created by conversation rules.'
            : 'Review and resolve requests assigned to you.'
        }
        icon={ListChecks}
        actions={
          <>
            <Link href="/tasks" className="bk-btn action-button action-button-neutral">
              <ArrowLeft size={16} />
              Tasks
            </Link>
            {can('manage_automations') && (
              <Link href="/automations" className="bk-btn action-button action-button-neutral">
                <Workflow size={16} />
                Automations
              </Link>
            )}
          </>
        }
      />
      <div className="bk-tabs">
        {['Active', 'Resolved'].map((s, i) => (
          <button
            disabled={!!busy}
            key={s}
            aria-pressed={done === !!i}
            onClick={() => {
              if (done !== !!i) {
                setData(undefined)
                setDone(!!i)
                setOffset(0)
              }
            }}
          >
            {s}
            {done === !!i && data ? ' (' + data.total + ')' : ''}
          </button>
        ))}
      </div>
      {error && (
        <div className="bk-error mb-3" role="alert">
          {error}
        </div>
      )}
      <section className="surface-panel bg-white">
        {!data ? (
          !error && <p className="p-5">Loading requests…</p>
        ) : !data.items.length ? (
          <div className="bk-empty">
            <Inbox size={30} />
            <h2>{done ? 'No resolved requests' : 'No active requests'}</h2>
            <p>
              {done
                ? 'Completed requests appear here.'
                : can('assign_conversations')
                  ? 'New requests from calls and messages appear here automatically.'
                  : 'Assigned requests will appear here automatically.'}
            </p>
            {!done && can('manage_automations') && (
              <Link className="bk-link" href="/automations">
                Manage intent rules
              </Link>
            )}
          </div>
        ) : (
          data.items.map((item) => (
            <article className="bk-line bk-stack" key={item._id}>
              <div className="bk-row bk-between">
                <div className="bk-row">
                  <h3>{item.name}</h3>
                  <span className="bk-status">
                    {item.channel === 'sms' ? 'SMS' : item.channel === 'whatsapp' ? 'WhatsApp' : item.channel}
                  </span>
                  {item.origin === 'console' && <small>Staff console</small>}
                  <span className={'bk-status ' + (done ? 'completed' : item.assigned ? 'confirmed' : 'pending')}>
                    {item.status}
                  </span>
                </div>
                <small>{new Date(item.created).toLocaleString()}</small>
              </div>
              <div>
                <strong>{item.contact || 'Contact unavailable'}</strong>
                {item.channel === 'voice' && item.origin === 'conversation' && item.contact?.startsWith('+') && (
                  <Link className="bk-link ml-2" href={'/inbox?open=' + encodeURIComponent(item.contact)}>
                    Open conversation
                  </Link>
                )}
                <p className="mt-1 whitespace-pre-wrap">{item.summary}</p>
              </div>
              {item.fields.length > 0 && (
                <dl className="bk-grid">
                  {item.fields.map((f) => (
                    <div key={f.label}>
                      <dt className="font-semibold">{f.label}</dt>
                      <dd>{f.value}</dd>
                    </div>
                  ))}
                </dl>
              )}
              <div className="bk-row bk-between">
                <small>
                  Rule version {item.revision} · {Math.round(item.score * 100)}% similarity · {item.action}
                </small>
                <div className="bk-row min-w-0 max-w-full">
                  {!done && can('assign_conversations') ? (
                    <select
                      className="truncate"
                      aria-label={'Assign ' + item.name}
                      value={item.assigned}
                      disabled={!!busy}
                      onChange={(e) => change(item, 'assign', e.target.value)}
                    >
                      <option value="">Unassigned</option>
                      {data.members.map((m) => (
                        <option key={m}>{m}</option>
                      ))}
                    </select>
                  ) : (
                    <small>{item.assigned}</small>
                  )}
                  <button
                    className="bk-btn"
                    disabled={!!busy}
                    onClick={() => change(item, done ? 'reopen' : 'resolve')}
                  >
                    {done ? <Undo2 size={15} /> : <Check size={15} />}
                    {done ? 'Reopen' : 'Resolve'}
                  </button>
                </div>
              </div>
            </article>
          ))
        )}
        {data && data.total > 30 && (
          <div className="bk-row bk-between p-4">
            <small>
              {offset + 1}–{offset + data.items.length} of {data.total}
            </small>
            <div className="bk-row">
              <button
                className="bk-btn"
                disabled={!offset || !!busy}
                onClick={() => setOffset((n) => Math.max(0, n - 30))}
              >
                Previous
              </button>
              <button
                className="bk-btn"
                disabled={offset + data.items.length >= data.total || !!busy}
                onClick={() => setOffset((n) => n + 30)}
              >
                Next
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  )
}
