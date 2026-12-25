'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { ArrowUpRight, CheckCircle2, ChevronRight, ExternalLink, Plug, Search, ShieldCheck } from 'lucide-react'
import { ActionButton, api, Loader } from '@/components/PlatformUI'
import { PageHeader } from '@/components/OmniPage'
import { integrationCatalog, type Integration } from '@/components/integration-catalog'

type EmailDeliveryMode = 'capture' | 'live' | 'paused' | 'unconfigured'
type Connection = { provider: string; revision: string; enabled: boolean; verified_at?: string; updated_at: string; last_status?: string; last_error?: string | null; recipient?: string; verified_mode?: EmailDeliveryMode }
type Delivery = { provider: string; event: string; status: string; attempts: number; error?: string; created_at: string }
type Snapshot = { connections: Connection[]; deliveries: Delivery[]; email_delivery_mode?: EmailDeliveryMode }
type Contact = { id: string; name: string; email: string; phone: string; company: string }
const base = '/api/integrations'
const defaultProvider = 'hubspot'
const categories = ['All integrations', ...Array.from(new Set(integrationCatalog.map(p => p.category)))]
const leadEvents = [
  {
    id: 'lead.created',
    name: 'New lead',
    trigger: 'Sent automatically after you enable lead events. Covers leads created individually in RelayDesk, selected CRM contact imports, and new leads from inbound calls or messages. Bulk CSV imports and lead updates are excluded.',
  },
  {
    id: 'connection.test',
    name: 'Connection test',
  },
]
const eventSearch = leadEvents.map(event => `${event.id} ${event.name}`).join(' ') + ' sample event'
const emailDeliveryLabels: Record<EmailDeliveryMode, string> = {
  capture: 'Test mode. Messages go to the local Mailpit inbox.',
  live: 'Live delivery. Messages go to the email address you save below.',
  paused: 'Email delivery is paused. A server administrator can enable delivery.',
  unconfigured: 'Connect a sender mailbox before sending a sample email.',
}
const date = (value?: string) => value ? new Date(value).toLocaleString() : 'Not tested yet'
const deliveryNeedsAttention = (connection?: Connection, delivery?: Delivery) => Boolean(delivery?.status === 'failed' && connection && Date.parse(delivery.created_at) > Date.parse(connection.verified_at || connection.updated_at))
function connectionStatus(item: Integration, connection: Connection | undefined, latestDelivery: Delivery | undefined, missingStatus: string, emailMode?: EmailDeliveryMode) {
  if (!connection) return { label: item.href ? 'Managed in settings' : missingStatus, className: 'bg-slate-100 text-slate-600' }
  if (deliveryNeedsAttention(connection, latestDelivery) || connection.last_error) return { label: 'Needs attention', className: 'bg-red-50 text-red-700' }
  if (item.kind === 'email' && connection.enabled && connection.verified_mode !== emailMode) return { label: 'Delivery paused', className: 'bg-amber-50 text-amber-800' }
  if (connection.enabled) return { label: 'Events on', className: 'bg-emerald-50 text-emerald-800' }
  if (connection.verified_at) return { label: item.kind === 'crm' ? 'Verified' : 'Tested', className: 'bg-purple-50 text-purple-800' }
  return { label: 'Saved · test first', className: 'bg-amber-50 text-amber-800' }
}

function ConnectionPanel({ item, connection, latestDelivery, emailMode, reload }: { item: Integration; connection?: Connection; latestDelivery?: Delivery; emailMode?: EmailDeliveryMode; reload: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [contacts, setContacts] = useState<Contact[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [previewed, setPreviewed] = useState(false)
  const mounted = useRef(true)
  const isEmail = item.kind === 'email'
  const sendsEvents = isEmail || item.kind === 'webhook'
  const emailReady = emailMode === 'capture' || emailMode === 'live'
  const verified = Boolean(connection?.verified_at) && (!isEmail || (emailReady && connection?.verified_mode === emailMode))
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  async function perform(action: () => Promise<void>) {
    setBusy(true); setMessage(''); setError('')
    try { await action() }
    catch (e) {
      if (!mounted.current) return
      if (e && typeof e === 'object' && 'status' in e && e.status === 409) {
        await reload().catch(() => {})
        if (mounted.current) setError('This connection changed in another session. Its status has been refreshed; try the action again.')
      } else setError(e instanceof Error ? e.message : 'Could not complete this action. Try again.')
    }
    finally { if (mounted.current) setBusy(false) }
  }
  async function preview(after?: string | null) {
    const result = await api<{ contacts: Contact[]; next_cursor: string | null }>(`${base}/${item.id}/contacts${after ? '?cursor=' + encodeURIComponent(after) : ''}`)
    if (!mounted.current) return
    setContacts(result.contacts); setCursor(result.next_cursor); setPreviewed(true)
  }
  return <section aria-label={`${item.name} setup`} className="surface-panel space-y-5 rounded-2xl p-5 sm:p-6">
    <div className="flex items-start justify-between gap-4"><div><h2 className="text-xl font-bold text-slate-950">{item.name}</h2><p className="mt-2 text-sm leading-6 text-slate-600">{item.description}</p></div><Plug aria-hidden="true" className="mt-1 h-5 w-5 shrink-0 text-purple-700" /></div>
    {item.href ? <>
      <p className="text-sm leading-6 text-slate-600">{item.setup}</p>
      <div className="flex flex-wrap gap-x-5 gap-y-3">
        <Link className="inline-flex items-center gap-2 font-semibold text-purple-700 underline underline-offset-4" href={item.href}>{item.id === 'email-review' ? 'Open email review' : 'Open settings'}<ArrowUpRight className="h-4 w-4" /></Link>
        {item.id === 'postmark' && <>
          <Link className="text-sm font-semibold text-purple-700 underline underline-offset-4" href="/bookings/channels?channel=email">Enable email channel</Link>
          <Link className="text-sm font-semibold text-purple-700 underline underline-offset-4" href="/automations?channel=email">Set up an email rule</Link>
        </>}
      </div>
    </> : <>
      <p className="text-sm leading-6 text-slate-600">{item.hint}</p>
      {item.docs && <a className="inline-flex items-center gap-1.5 text-sm font-semibold text-purple-700 underline underline-offset-4" href={item.docs} target="_blank" rel="noreferrer">Provider setup guide<ExternalLink className="h-3.5 w-3.5" /></a>}
      {isEmail && <div className="space-y-2 rounded-xl bg-slate-50 p-4 text-sm leading-6 text-slate-700">
        <p>{emailMode ? emailDeliveryLabels[emailMode] : 'Checking email delivery settings…'}</p>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          <Link href="/bookings/configuration?provider=email#outgoing-mailbox" className="font-semibold text-purple-700 underline underline-offset-4">Sender settings</Link>
          {emailMode === 'capture' && <a href="http://localhost:8026" target="_blank" rel="noreferrer" className="font-semibold text-purple-700 underline underline-offset-4">Open test inbox</a>}
        </div>
      </div>}
      {sendsEvents && <section aria-labelledby="integration-events" className="space-y-3 border-y border-slate-200 py-4">
        <h3 id="integration-events" className="text-sm font-bold text-slate-950">Available events</h3>
        <dl className="space-y-3">
          {leadEvents.map(event => <div key={event.id}>
            <dt className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm font-semibold text-slate-900">
              {event.name}<code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-700">{event.id}</code>
            </dt>
            <dd className="mt-1 text-sm leading-6 text-slate-600">{event.trigger ?? (isEmail
              ? 'Sent to your alert inbox when you choose Send sample email. It uses example data.'
              : 'Sent when you choose Send sample event. It uses example data and may start a workflow.')}</dd>
          </div>)}
        </dl>
        <p className="text-sm leading-6 text-slate-600">{isEmail
          ? 'The email includes the lead details, source and event ID. It goes to the alert inbox you choose.'
          : item.id === 'slack'
          ? 'Slack receives a channel message with the lead name, email and phone.'
          : 'Both events send the lead ID, name, phone, email, company and source, along with the event ID, type and timestamp. Use the event ID to deduplicate retries.'}</p>
      </section>}
      {connection && <div className="rounded-xl bg-purple-50 p-4 text-sm leading-6">
        <p className="font-semibold text-purple-950">{verified ? 'Connection tested' : 'Test before enabling'}</p>
        {connection.recipient && <p className="break-words text-purple-800">Alert inbox: {connection.recipient}</p>}
        <p className="text-purple-800">Last verified: {date(connection.verified_at)}</p>
        {sendsEvents && <p className="text-purple-800">New lead events: {connection.enabled ? isEmail && !verified ? 'Paused until retested' : 'On' : 'Off'}</p>}
      </div>}
      {connection && (connection.last_error || deliveryNeedsAttention(connection, latestDelivery)) && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm leading-6 text-red-800">Latest connection issue: {connection.last_error || latestDelivery?.error || 'The latest lead delivery failed.'} Test the connection again after correcting it.</p>}
      <form className="space-y-4" onSubmit={event => {
        event.preventDefault()
        const form = event.currentTarget
        const values = Object.fromEntries(new FormData(form))
        void perform(async () => {
          await api(`${base}/${item.id}`, { method: 'PUT', body: JSON.stringify(values) })
          form.reset(); setContacts([]); setPreviewed(false); await reload()
          if (mounted.current) setMessage(isEmail ? 'Alert inbox saved. Send a sample email to test it.' : item.kind === 'crm' ? 'Credentials verified and saved.' : 'Webhook saved. Send a sample event to test it.')
        })
      }}>
        {item.id === 'pipedrive' && <label className="block text-sm font-semibold text-slate-700">Company domain<input name="domain" required placeholder="yourcompany.pipedrive.com" disabled={busy} autoComplete="off" className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base font-normal outline-none focus-visible:ring-2 focus-visible:ring-purple-500" /></label>}
        {isEmail && <label className="block text-sm font-semibold text-slate-700">Alert inbox<input type="email" name="recipient" required maxLength={254} disabled={busy} placeholder="leads@example.com" className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base font-normal outline-none focus-visible:ring-2 focus-visible:ring-purple-500" /></label>}
        {item.kind === 'webhook' && <label className="block text-sm font-semibold text-slate-700">Webhook URL<input type="password" name="endpoint" required placeholder="https://…" disabled={busy} autoComplete="new-password" className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base font-normal outline-none focus-visible:ring-2 focus-visible:ring-purple-500" /></label>}
        {(item.kind === 'crm' || ['make', 'n8n', 'webhook'].includes(item.id)) && <label className="block text-sm font-semibold text-slate-700">{item.kind === 'crm' ? 'Access token' : item.id === 'make' ? 'API key (optional)' : 'Bearer token (optional)'}<input type="password" name="token" required={item.kind === 'crm'} disabled={busy} autoComplete="new-password" className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base font-normal outline-none focus-visible:ring-2 focus-visible:ring-purple-500" /></label>}
        <ActionButton type="submit" primary disabled={busy}>{busy ? 'Working…' : isEmail ? connection ? 'Replace alert inbox' : 'Save alert inbox' : connection ? 'Replace connection' : item.kind === 'crm' ? 'Verify and connect' : 'Save webhook'}</ActionButton>
        {connection && <p className="text-xs leading-5 text-slate-600">{isEmail ? 'Changing the alert inbox turns off automatic emails until you test and enable them again.' : `${item.kind === 'webhook' ? 'Replacing a connection turns new lead events off. ' : ''}Enter the complete credentials again to replace this connection.`}</p>}
      </form>
      {connection && <div className="space-y-4 border-t border-slate-200 pt-5">
        <div className="flex flex-wrap gap-2"><ActionButton disabled={busy || (isEmail && !emailReady)} onClick={() => void perform(async () => {
          const result = await api<{ message: string }>(`${base}/${item.id}/test`, { method: 'POST' }); await reload(); if (mounted.current) setMessage(result.message)
        })}>{isEmail ? 'Send sample email' : item.kind === 'crm' ? 'Test connection' : 'Send sample event'}</ActionButton>
          {item.kind === 'crm' && <ActionButton disabled={busy} onClick={() => void perform(() => preview())}>Preview contacts</ActionButton>}
          <ActionButton disabled={busy} tone="danger" onClick={() => {
            if (!window.confirm(`Disconnect ${item.name}? Pending events will be cancelled.`)) return
            void perform(async () => { await api(`${base}/${item.id}`, { method: 'DELETE' }); setContacts([]); setPreviewed(false); await reload(); if (mounted.current) setMessage('Connection removed.') })
          }}>Disconnect</ActionButton></div>
        {sendsEvents && <div className="space-y-3">
          <ActionButton disabled={busy || (!connection.enabled && !verified)} onClick={() => void perform(async () => {
            await api(`${base}/${item.id}/events`, { method: 'PATCH', body: JSON.stringify({ enabled: !connection.enabled, revision: connection.revision }) }); await reload(); if (mounted.current) setMessage(connection.enabled ? 'New lead events turned off.' : 'New lead events turned on.')
          })}>{connection.enabled ? 'Turn lead events off' : 'Enable new lead events'}</ActionButton>
          {!verified && <p className="text-xs leading-5 text-slate-600">{isEmail ? 'Send a sample email before enabling automatic alerts.' : 'Send a sample event successfully before enabling automatic delivery.'}</p>}
        </div>}
      </div>}
      {previewed && <section className="space-y-3 border-t border-slate-200 pt-5" aria-label="Contact preview"><h3 className="font-bold text-slate-900">Contact preview</h3><p className="text-sm leading-6 text-slate-600">Import adds a new RelayDesk contact. Existing phone numbers are preserved. Contacts need a valid phone number with country code.</p>
        {!contacts.length && <p className="text-sm text-slate-600">No contacts returned on this page.</p>}
        <ul className="divide-y divide-slate-200">{contacts.map(contact => <li key={contact.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div className="min-w-0 flex-1"><p className="break-words text-sm font-semibold text-slate-900">{contact.name}</p><p className="break-all text-sm text-slate-600">{contact.email || contact.phone || 'No contact details'}</p></div><ActionButton disabled={busy || !contact.phone} title={`Import ${contact.name}`} onClick={() => void perform(async () => {
          await api(`${base}/${item.id}/contacts/${encodeURIComponent(contact.id)}/import`, { method: 'POST' }); if (mounted.current) setMessage(`${contact.name} added to Contacts.`)
        })}>Import</ActionButton></li>)}</ul>
        <div className="flex flex-wrap gap-2"><ActionButton disabled={busy} onClick={() => void perform(() => preview())}>First page</ActionButton>{cursor && <ActionButton disabled={busy} onClick={() => void perform(() => preview(cursor))}>Next contacts</ActionButton>}</div>
      </section>}
    </>}
    {message && <p role="status" className="text-sm leading-6 text-purple-800">{message}</p>}
    {error && <p role="alert" className="break-words text-sm leading-6 text-red-700">{error}</p>}
  </section>
}

export default function IntegrationsPage() {
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('All integrations')
  const [selected, setSelected] = useState(defaultProvider)
  const live = useRef(true)
  const detail = useRef<HTMLDivElement>(null)
  const sequence = useRef(0)
  const load = useCallback(async () => {
    const request = ++sequence.current
    try {
      const result = await api<Snapshot>(base)
      if (live.current && request === sequence.current) { setSnapshot(result); setError('') }
    } catch (e) {
      if (live.current && request === sequence.current) setError(e instanceof Error ? e.message : 'Could not load connections')
      throw e
    }
  }, [])
  useEffect(() => {
    live.current = true
    const syncSelection = () => {
      const requested = new URLSearchParams(window.location.search).get('provider')
      const provider = integrationCatalog.find(item => item.id === requested)
      setSelected(provider?.id ?? defaultProvider)
    }
    syncSelection()
    window.addEventListener('popstate', syncSelection)
    void load().catch(() => {})
    return () => { live.current = false; sequence.current++; window.removeEventListener('popstate', syncSelection) }
  }, [load])
  const query = search.trim().toLowerCase()
  const filtered = integrationCatalog.filter(item => {
    if (category !== 'All integrations' && item.category !== category) return false
    const terms = `${item.name} ${item.description} ${item.kind === 'webhook' || item.kind === 'email' ? eventSearch : ''}`
    return terms.toLowerCase().includes(query)
  })
  const item = integrationCatalog.find(p => p.id === selected)!
  const saved = snapshot?.connections.find(c => c.provider === selected)
  const selectedDelivery = snapshot?.deliveries.filter(d => d.provider === selected).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0]
  const missingStatus = snapshot ? 'Not connected' : error ? 'Status unavailable' : 'Loading status'
  return <div className="space-y-6">
    <PageHeader title="Integrations" description="Import contacts, send new lead alerts, or open settings for booking, voice and store connections." />
    <div className="surface-panel flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3"><p className="text-sm text-slate-700"><strong>{integrationCatalog.length} integration options</strong>{snapshot && <><span className="mx-2 text-slate-400">·</span>{snapshot.connections.length} saved in this hub</>}</p><Link className="text-sm font-semibold text-purple-700 underline underline-offset-4" href="/settings/integration-refresh">Manage catalogue refresh</Link></div>
    {error && <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}<ActionButton onClick={() => void load().catch(() => {})}>Retry</ActionButton></div>}
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      <section className="min-w-0 space-y-4" aria-label="Integration directory">
        <div className="grid gap-3"><label className="relative block min-w-0"><Search aria-hidden="true" className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-500" /><input aria-label="Search integrations" type="search" placeholder="Search apps, capabilities or events" value={search} onChange={event => setSearch(event.target.value)} className="h-10 w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-base outline-none focus-visible:ring-2 focus-visible:ring-purple-500" /></label><select aria-label="Integration category" value={category} onChange={event => setCategory(event.target.value)} className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-base outline-none focus-visible:ring-2 focus-visible:ring-purple-500">{categories.map(value => <option key={value}>{value}</option>)}</select></div>
        <div className="surface-panel max-h-[360px] overflow-y-auto rounded-2xl xl:max-h-none"><ul className="divide-y divide-slate-200">{filtered.map(entry => {
          const connection = snapshot?.connections.find(c => c.provider === entry.id)
          const latestDelivery = snapshot?.deliveries.filter(d => d.provider === entry.id).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0]
          const status = connectionStatus(entry, connection, latestDelivery, missingStatus, snapshot?.email_delivery_mode)
          return <li key={entry.id}><button type="button" aria-pressed={selected === entry.id} onClick={() => { if (selected !== entry.id) window.history.pushState(null, '', '/integrations?provider=' + entry.id); setSelected(entry.id); if (window.innerWidth < 1280) requestAnimationFrame(() => detail.current?.scrollIntoView({ block: 'start' })) }} className={`flex w-full items-center gap-3 p-4 text-left transition hover:bg-purple-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-purple-600 ${selected === entry.id ? 'bg-purple-50' : 'bg-white'}`}>
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-base font-bold text-purple-800" aria-hidden="true">{entry.name.slice(0, 2)}</span><span className="min-w-0 flex-1"><span className="flex flex-wrap items-center gap-2"><span className="text-sm font-bold text-slate-950">{entry.name}</span><span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${status.className}`}>{connection?.verified_at && status.label !== 'Needs attention' && <CheckCircle2 className="h-3.5 w-3.5" />}{status.label}</span></span><span className="mt-1 block text-sm leading-5 text-slate-600">{entry.description}</span><span className="mt-1 block text-xs font-medium text-slate-500">{entry.category}{entry.href ? ' · Existing settings' : ' · Connect here'}</span>{deliveryNeedsAttention(connection, latestDelivery) && <span className="mt-1 block text-xs leading-5 text-red-700">Latest delivery failed: {latestDelivery?.error || 'Check the destination and test again.'}</span>}</span><ChevronRight className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
          </button></li>
        })}</ul>{!filtered.length && <div className="p-6 text-sm leading-6 text-slate-600">No apps match this search. Try another name or choose All integrations.</div>}</div>
      </section>
      <div ref={detail} className="min-w-0 scroll-mt-24 space-y-4 xl:sticky xl:top-24">
        {item.href || snapshot ? <ConnectionPanel key={selected} item={item} connection={saved} latestDelivery={selectedDelivery} emailMode={snapshot?.email_delivery_mode} reload={load} /> : !error && <Loader label="Loading connections" variant="panel" />}
        <p className="flex items-start gap-2 px-1 text-xs leading-5 text-slate-600"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-purple-700" />Credentials stay on the server. Automatic sharing is off until you enable it. Existing integrations keep their own settings and connection status.</p>
      </div>
    </div>
    {!!snapshot?.deliveries.length && <section className="surface-panel rounded-2xl p-5"><h2 className="text-base font-bold text-slate-950">Recent lead deliveries</h2><div className="mt-3 overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b text-slate-600"><th className="p-2 font-semibold">App</th><th className="p-2 font-semibold">Event</th><th className="p-2 font-semibold">Status</th><th className="p-2 font-semibold">Created</th><th className="p-2 font-semibold">Details</th></tr></thead><tbody>{snapshot.deliveries.map((delivery, index) => <tr key={index} className="border-b border-slate-100"><td className="p-2">{integrationCatalog.find(p => p.id === delivery.provider)?.name || delivery.provider}</td><td className="whitespace-nowrap p-2"><code>{delivery.event}</code></td><td className="p-2">{delivery.status}</td><td className="whitespace-nowrap p-2">{date(delivery.created_at)}</td><td className="min-w-48 p-2">{delivery.error || `${delivery.attempts} delivery attempts`}</td></tr>)}</tbody></table></div><div className="mt-3"><ActionButton onClick={() => void load().catch(() => {})}>Refresh delivery status</ActionButton></div></section>}
  </div>
}
