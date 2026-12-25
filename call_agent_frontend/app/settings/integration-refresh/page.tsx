'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { ActionButton, api } from '@/components/PlatformUI'
import { PageHeader } from '@/components/OmniPage'

type Schedule = { enabled: boolean; times: string[]; zone: string }
type Source = { id: string; name: string; kind: string; ready: boolean; reason?: string; updated_at?: string }
type Run = { started_at: string; finished_at: string; trigger: string; error?: string; results: { id: string; name: string; status: string; detail?: string }[] }
type Settings = { schedule: Schedule; next_at?: string; revision: number; queued: boolean; running: boolean; history: Run[]; sources: Source[] }
const path = '/api/integration-refresh'
const date = (s?: string) => s ? new Date(s).toLocaleString() : '—'

function StoreCredential({ source, reload }: { source: Source; reload: () => Promise<void> }) {
  const [token, setToken] = useState('')
  const [currency, setCurrency] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  return <details className="mt-2 text-sm"><summary className="cursor-pointer font-semibold text-[#5A2BE6]">{source.ready ? 'Replace saved token' : 'Set up automatic refresh'}</summary>
    <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={async e => {
      e.preventDefault(); setBusy(true); setMessage('')
      try {
        await api(path + '/bigcommerce', { method: 'PUT', body: JSON.stringify({ store_hash: source.id.slice(12), currency, token }) })
        setToken(''); await reload(); setMessage('Token saved')
      } catch (e) { setMessage(e instanceof Error ? e.message : 'Could not save token') }
      finally { setBusy(false) }
    }}><label>Read-only token<input className="block" required type="password" autoComplete="off" value={token} onChange={e => setToken(e.target.value)} /></label>
      <label>Store currency<input className="block w-24" required pattern="[A-Z]{3}" maxLength={3} placeholder="EUR" value={currency} onChange={e => setCurrency(e.target.value.toUpperCase())} /></label>
      <ActionButton type="submit" disabled={busy}>Save token</ActionButton>{source.ready && <ActionButton disabled={busy} onClick={async () => {
        setBusy(true)
        try { await api(path + '/bigcommerce/' + source.id.slice(12), {method:'DELETE'}); await reload(); setMessage('Saved token removed') }
        catch(e) { setMessage(e instanceof Error ? e.message : 'Could not remove token') } finally {setBusy(false)}
      }}>Remove saved token</ActionButton>}<span role="status">{message}</span></form>
  </details>
}

export default function RefreshSettings() {
  const [state, setState] = useState<Settings>()
  const [draft, setDraft] = useState<Schedule>()
  const [zones, setZones] = useState<string[]>([])
  const [revision, setRevision] = useState(0)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const dirty = useRef(false)
  const sequence = useRef(0)
  const load = useCallback(async () => {
    const request = ++sequence.current
    const result = await api<Settings>(path)
    if (request !== sequence.current) return
    setState(result); setError('')
    if (!dirty.current) { setDraft(result.schedule); setRevision(result.revision) }
  }, [])
  useEffect(() => {
    const refresh = () => load().catch(e => setError(e.message))
    void refresh(); api<string[]>(path + '/zones').then(setZones).catch(e => setError(e.message))
    const timer = window.setInterval(refresh, state?.running || state?.queued ? 3000 : 30000)
    return () => { clearInterval(timer); sequence.current++ }
  }, [load, state?.running, state?.queued])
  function edit(values: Partial<Schedule>) { dirty.current = true; setDraft(s => s && ({ ...s, ...values })); setMessage('') }
  async function submit(run: boolean) {
    setBusy(true); setMessage(''); setError('')
    try {
      await api(path + (run ? '/run' : ''), {method: run ? 'POST' : 'PUT', ...(run ? {} : {body: JSON.stringify({ ...draft, revision })})})
      if (!run) dirty.current = false
      await load(); setMessage(run ? 'Refresh queued' : 'Schedule saved')
    } catch (e) { setMessage(e instanceof Error ? e.message : 'Unable to save') }
    finally { setBusy(false) }
  }
  return <div className="space-y-4"><PageHeader title="Integration refresh" description="Choose when RelayDesk refreshes connected data, or start a refresh now." />
    {error && <p role="alert">{error}</p>}
    {state && draft ? <>
      <section className="surface-panel space-y-4 rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="font-bold">Daily schedule</h2>
          <label className="flex items-center gap-2"><input type="checkbox" checked={draft.enabled} onChange={e => edit({enabled:e.target.checked})} />Enabled</label></div>
        <label className="block text-sm font-semibold">Schedule time zone<select className="mt-1 block max-w-full" value={draft.zone} onChange={e => edit({zone:e.target.value})}>{(zones.length ? zones : [draft.zone]).map(z => <option key={z}>{z}</option>)}</select></label>
        <div className="flex flex-wrap items-center gap-3">{draft.times.map((t,i) => <div key={i} className="flex items-center gap-1">
          <input aria-label={`Daily refresh time ${i+1}`} type="time" required value={t} onChange={e => edit({times:draft.times.map((v,j) => i === j ? e.target.value : v)})}/>
          {draft.times.length > 1 && <button aria-label={`Remove time ${i+1}`} onClick={() => edit({times:draft.times.filter((_,j) => j !== i)})}>Remove</button>}
        </div>)}<ActionButton disabled={draft.times.length >= 24} onClick={() => edit({times:[...draft.times,'12:00']})}>Add time</ActionButton></div>
        <div className="flex flex-wrap items-center gap-3"><ActionButton primary disabled={busy || !dirty.current || draft.times.some(t => !t)} onClick={() => submit(false)}>Save schedule</ActionButton>
          <ActionButton disabled={busy || state.queued || state.running} onClick={() => submit(true)}>{state.running ? 'Refreshing…' : state.queued ? 'Queued' : 'Refresh now'}</ActionButton>
          {dirty.current && state.revision !== revision && <button onClick={() => { dirty.current=false; void load() }}>Reload saved schedule</button>}
          <span role="status">{message}</span></div>
        <p className="text-sm text-slate-600">{state.next_at ? 'Next refresh in your local time: ' + date(state.next_at) : 'Automatic refresh is off.'} The backend runs the schedule while the app is closed.</p>
      </section>
      <section className="surface-panel rounded-2xl p-5"><h2 className="font-bold">Connected sources</h2>
        {state.sources.map(s => <div className="border-b py-3" key={s.id}><strong>{s.name}</strong><p className="text-sm text-slate-600">{s.ready ? 'Included in refresh' : s.reason}{s.updated_at ? ' · Last import ' + date(s.updated_at) : ''}</p>
          {s.kind === 'bigcommerce' && <StoreCredential source={s} reload={load}/>}</div>)}
        {!state.sources.length && <p>No connected sources yet. <a className="underline" href="/brain/knowledge#sources">Add a catalogue or website</a></p>}</section>
      <section className="surface-panel rounded-2xl p-5"><h2 className="font-bold">Recent runs</h2>
        {state.history.map((r,i) => <details key={r.started_at} open={i === 0} className="border-b py-3"><summary>{date(r.started_at)} · {r.trigger} · {r.error || r.results.some(x => x.status === 'failed') ? 'Needs attention' : r.results.some(x => x.status === 'success') ? 'Completed' : 'Nothing refreshed'}</summary>
          {r.error && <p>{r.error}</p>}{r.results.map(x => <p className="mt-2 text-sm" key={x.id}><strong>{x.name}</strong> · {x.status}{x.detail ? ' · '+x.detail : ''}</p>)}</details>)}
        {!state.history.length && <p className="mt-2 text-sm text-slate-600">No refreshes have run yet.</p>}</section>
    </> : <p role="status">Loading settings…</p>}
  </div>
}
