'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { api } from './PlatformUI'
import { ListPaging, readListWindow, type ListPage } from './ListPaging'

export type Callback = {
  status?: 'needs_time' | 'scheduled' | 'completed'
  due_at?: string
  completed_at?: string
  revision: number
  failed_transfer?: boolean
  request_id?: string
  on_time?: boolean | null
}
type Row = { key: string; name: string; assigned_to_name?: string; callback: Callback }

const button = 'rounded-lg border border-[#D8C8FF] px-3 py-2 text-xs font-semibold text-[#5A2BE6] hover:bg-[#F8F5FF] disabled:opacity-50'
const displayTime = (date: string) => new Date(date).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })

export function callbackLabel(cb: Callback) {
  if (cb.status === 'completed') return 'Completed' + (cb.on_time == null ? '' : cb.on_time ? ' on time' : ' late')
  if (!cb.due_at) return 'Needs a time'
  return (Date.parse(cb.due_at) < Date.now() ? 'Overdue · ' : 'Due · ') + displayTime(cb.due_at)
}

export function CallbackEditor({ id, callback, editable, refresh }: { id: string; callback?: Callback; editable: boolean; refresh: () => void }) {
  const [editing, setEditing] = useState(false)
  const [date, setDate] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const update = async (action: 'schedule' | 'complete') => {
    setBusy(true)
    setError('')
    try {
      await api(`/api/inbox/conversations/${encodeURIComponent(id)}/callback`, { method: 'POST', body: JSON.stringify({
        action, due_at: action === 'schedule' ? new Date(date).toISOString() : null,
        revision: callback?.revision || 0, request_id: callback?.request_id || null,
      }) })
      setEditing(false)
      refresh()
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save callback'); refresh() }
    finally { setBusy(false) }
  }
  if (!callback?.status && !editable) return null
  return <section aria-label="Callback" className="mb-3 rounded-xl border border-[#E9DFFF] bg-white p-3">
    <div className="flex flex-wrap items-center gap-2">
      <strong className="mr-auto text-sm">Callback{callback?.status && <span className="ml-2 font-normal">{callbackLabel(callback)}</span>}</strong>
      {editable && !editing && <button className={button} disabled={busy} onClick={() => {
        const when = callback?.due_at ? new Date(callback.due_at) : null
        setDate(when ? new Date(when.getTime() - when.getTimezoneOffset() * 60000).toISOString().slice(0,16) : '')
        setEditing(true)
      }}>{callback?.status === 'scheduled' ? 'Reschedule' : 'Schedule callback'}</button>}
      {editable && !editing && (callback?.status === 'scheduled' || callback?.status === 'needs_time') && <button className={button} disabled={busy} onClick={() => update('complete')}>Mark completed</button>}
    </div>
    {editing && editable && <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={e => { e.preventDefault(); void update('schedule') }}>
      <label className="text-xs">Promised time ({Intl.DateTimeFormat().resolvedOptions().timeZone})
        <input autoFocus required type="datetime-local" value={date} onChange={e => setDate(e.target.value)} className="mt-1 block" /></label>
      <button className={button} disabled={!date || busy}>Save time</button>
      <button type="button" className={button} disabled={busy} onClick={() => setEditing(false)}>Cancel</button>
    </form>}
    {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
  </section>
}

export function CallbackQueue({ mine }: { mine: boolean }) {
  const [view, setView] = useState('all')
  const [pages, setPages] = useState(1)
  const [version, setVersion] = useState(0)
  const [result, setResult] = useState<ListPage<Row> & { completed_with_time?: number; completed_on_time?: number }>()
  const [error, setError] = useState('')
  const refresh = useCallback(() => setVersion(v => v + 1), [])
  useEffect(() => {
    window.addEventListener('inbox:refresh', refresh)
    const timer = window.setInterval(refresh, 60000)
    return () => { window.removeEventListener('inbox:refresh', refresh); window.clearInterval(timer) }
  }, [refresh])
  useEffect(() => {
    const controller = new AbortController()
    const start = new Date()
    start.setHours(0, 0, 0, 0)
    const end = new Date(start)
    end.setDate(end.getDate() + 1)
    const ranges: Record<string, string> = {
      all: '', today: `&since=${start.toISOString()}&until=${end.toISOString()}`,
      overdue: `&until=${new Date().toISOString()}`, needs_time: '&needs_time=true', failed_transfer: '&failed_transfer=true',
    }
    const range = ranges[view]
    readListWindow<Row>(`/api/inbox/callbacks?mine=${mine}${range}`, pages, controller.signal)
      .then(data => { if (!controller.signal.aborted) { setResult(data); setError('') } })
      .catch(e => { if (!controller.signal.aborted) setError(e.message) })
    return () => controller.abort()
  }, [view, pages, mine, version])
  return <section className="surface-panel overflow-hidden rounded-2xl">
    <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
      <div><h2 className="font-bold">Callbacks</h2>
        {Boolean(result?.completed_with_time) && <p className="text-xs text-slate-600">{Math.round(100 * (result?.completed_on_time || 0) / result!.completed_with_time!)}% on time across {result?.completed_with_time} completed scheduled callbacks</p>}
      </div>
      <select aria-label="Filter callbacks" className="max-w-44" value={view} onChange={e => { setView(e.target.value); setPages(1); setResult(undefined) }}>
        <option value="all">All pending</option><option value="today">Due today</option>
        <option value="failed_transfer">Failed transfers</option><option value="overdue">Overdue</option><option value="needs_time">Needs a time</option>
      </select>
    </div>
    {error ? <p role="alert" className="p-4">{error} <button className={button} onClick={refresh}>Retry</button></p> :
      !result?.data.length ? <p className="p-4 text-sm text-slate-600">{!result ? 'Loading callbacks…' : ({ today: 'No callbacks due today.', overdue: 'No overdue callbacks.', failed_transfer: 'No failed transfers waiting for recovery.', needs_time: 'No callbacks waiting for a time.' } as Record<string, string>)[view] || 'No pending callbacks.'}</p> :
      <ul className="divide-y">{result.data.map(row => <li key={row.key}><Link className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm hover:bg-[#F8F5FF]" href={`/inbox?open=${encodeURIComponent(row.key)}`}>
        <span><strong>{row.name}</strong>{row.callback.failed_transfer && <span className="ml-2 text-xs">Failed transfer</span>}<span className="ml-2 text-slate-600">{row.assigned_to_name || 'Unassigned'}</span></span>
        <span className={row.callback.due_at && Date.parse(row.callback.due_at) < Date.now() ? 'font-semibold text-red-700' : ''}>{callbackLabel(row.callback)}</span>
      </Link></li>)}</ul>}
    {result?.next_cursor && <ListPaging loaded={result.data.length} total={result.total} hasMore loading={false} onMore={() => setPages(p => p + 1)} noun="callbacks" />}
  </section>
}
