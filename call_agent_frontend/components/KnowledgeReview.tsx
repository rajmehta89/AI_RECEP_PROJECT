'use client'

import Link from 'next/link'
import { ArrowUpRight, CheckCheck, ChevronDown, Flag, Inbox, MessageSquare, MessagesSquare, Phone, Play, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ActionButton, Loader, api } from './PlatformUI'

type Review = {
  _id: string; revision: number; status: 'open' | 'resolved'; question: string; approved_question?: string; answer?: string
  calls: { call_id: string; thread: string; text: string }[]
  test?: { retrieved: boolean; reply: string; sources: string[] }
}
function ReviewItem({ row, refresh }: { row: Review; refresh: () => Promise<void> }) {
  const [question, setQuestion] = useState(row.approved_question || row.question)
  const [answer, setAnswer] = useState(row.answer || '')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const changed = question.trim() !== row.approved_question || answer.trim() !== row.answer
  async function act(action: 'approve' | 'test' | 'resolve') {
    setBusy(action); setError('')
    try {
      await api(`/api/knowledge-review/${row._id}/${action}`, { method: 'POST', body: JSON.stringify({
        revision: row.revision, ...(action === 'approve' ? { question, answer } : {}),
      }) })
      await refresh()
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to update question') }
    finally { setBusy('') }
  }
  const tested = !!row.test?.retrieved
  return <div className="space-y-4 px-4 pb-5 sm:px-6">
    <div className="flex flex-wrap items-center gap-2">
      {row.calls.map((call, index) => <Link key={call.call_id} href={`/voice/calls/${call.call_id}#transcript`}
        className="inline-flex items-center gap-1.5 rounded-lg border border-[#D8C8FF] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#5A2BE6] hover:bg-[#F1EBFF]">
        <Phone size={13} aria-hidden />View call {index + 1}<ArrowUpRight size={12} aria-hidden />
      </Link>)}
    </div>
    {row.status === 'open' ? <>
      <label className="block text-sm font-semibold">Question to publish
        <input className="mt-1.5 block w-full font-normal" value={question} maxLength={1000} onChange={e => setQuestion(e.target.value)} />
      </label>
      <label className="block text-sm font-semibold">Approved business answer
        <textarea className="mt-1.5 block w-full font-normal" rows={3} maxLength={3000} value={answer} onChange={e => setAnswer(e.target.value)} />
      </label>
      <p className="max-w-prose text-xs leading-relaxed text-slate-600">Publish reusable business facts. Leave customer names, contact details and order numbers out of the published question and answer.</p>
      <div className="flex flex-wrap gap-2">
        <ActionButton primary={changed || !row.answer} disabled={!!busy || !question.trim() || question.trim().length > 1000 || !answer.trim()} onClick={() => act('approve')}>{busy === 'approve' ? 'Publishing…' : 'Approve and publish'}</ActionButton>
        <ActionButton primary={!changed && !!row.answer && !tested} icon={<Play size={14} aria-hidden />} disabled={!!busy || changed || !row.answer} onClick={() => act('test')}>{busy === 'test' ? 'Testing…' : 'Test original question'}</ActionButton>
      </div>
    </> : <div><strong className="text-sm">Approved answer</strong><p className="mt-1 whitespace-pre-wrap text-sm">{row.answer}</p></div>}
    {row.test && <div className={`rounded-xl p-4 text-sm ${tested ? 'bg-[#F1EBFF]' : 'bg-amber-50'}`}>
      <div role="status">{tested ? <>
        <strong className="flex items-center gap-2"><MessageSquare size={16} aria-hidden />Test reply</strong>
        <p className="mt-2 max-w-prose whitespace-pre-wrap leading-relaxed">{row.test.reply}</p>
        <p className="mt-2 text-xs text-slate-600">Sources found: {row.test.sources.join(', ')}</p>
      </> : 'Knowledge search did not find the approved answer for the original question. Revise it or retry the test.'}</div>
      {row.status === 'open' && tested && <div className="mt-3"><ActionButton primary disabled={!!busy || changed} onClick={() => act('resolve')}>Verify reply and resolve</ActionButton></div>}
    </div>}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
  </div>
}

export default function KnowledgeReview({ onPublished }: { onPublished: () => Promise<void> }) {
  const [status, setStatus] = useState<'open' | 'resolved' | 'repeats'>('open')
  const [page, setPage] = useState(1)
  const [data, setData] = useState<{ data: Review[]; total: number }>()
  const [error, setError] = useState('')
  const sequence = useRef(0)
  const load = useCallback(async () => {
    const request = ++sequence.current
    try {
      const result = await api<{ data: Review[]; total: number }>(status === 'repeats' ? `/api/knowledge-review/repeats?page=${page}` : `/api/knowledge-review?status=${status}&page=${page}`)
      if (request === sequence.current) {
        setData(result); setError('')
        if (!result.data.length && page > 1) setPage(page - 1)
      }
    } catch (e) { if (request === sequence.current) setError(e instanceof Error ? e.message : 'Could not load questions') }
  }, [status, page])
  useEffect(() => { setData(undefined); void load(); return () => { sequence.current++ } }, [load])
  return <section id="unanswered" aria-labelledby="review-title" className="surface-panel min-w-0 scroll-mt-20">
    <header className="flex flex-wrap items-center justify-between gap-3 px-4 pb-3 pt-5 sm:px-6">
      <div className="flex items-center gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#F1EBFF] text-[#5A2BE6]"><MessagesSquare size={21} aria-hidden /></span>
        <h2 id="review-title" className="text-lg font-bold tracking-tight">Unanswered questions</h2>
      </div>
      <button type="button" onClick={load} aria-label="Refresh" title="Refresh" className="inline-flex min-w-11 items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-semibold text-slate-600 hover:bg-[#F8F5FF]"><RefreshCw size={15} aria-hidden /><span className="hidden sm:inline">Refresh</span></button>
    </header>
    <div role="group" aria-label="Question status" className="flex gap-5 border-b border-[#E9DFFF] px-4 sm:px-6">
      {(['open', 'resolved', 'repeats'] as const).map(value => <button key={value} type="button" aria-pressed={value === status}
        className={`inline-flex items-center gap-2 border-b-2 px-1 py-2.5 text-sm font-semibold ${value === status ? 'border-[#6C3BFF] text-[#5A2BE6]' : 'border-transparent text-slate-600 hover:text-[#5A2BE6]'}`}
        onClick={() => { setStatus(value); setPage(1) }}>{value === 'repeats' ? 'Flagged again' : value === 'open' ? 'Open' : 'Resolved'}
        {value === status && data && !error && <span className="rounded-md bg-[#F1EBFF] px-1.5 text-xs tabular-nums">{data.total}</span>}
      </button>)}
    </div>
    {error ? <p role="alert" className="px-4 py-5 text-sm text-red-700 sm:px-6">{error}</p> : !data ? <div className="p-4"><Loader variant="line" label="Loading questions" /></div> :
      data.total === 0 ? <div className="flex flex-wrap items-center gap-4 px-4 py-6 sm:px-6">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span className="mt-1 text-[#75658F]">{status === 'open' ? <Inbox size={23} aria-hidden /> : <CheckCheck size={23} aria-hidden />}</span>
          <div><h3 className="text-sm font-bold">{status === 'repeats' ? 'No repeat flags after approval' : status === 'open' ? 'No questions waiting' : 'No resolved questions yet'}</h3>
            <p className="mt-1 max-w-prose text-sm text-slate-600">{status === 'repeats' ? 'Calls flagged after a question was approved appear here.' : status === 'open' ? 'Flag a caller’s question from a transcript to review it here.' : 'Questions appear here after you verify the reply and resolve them.'}</p></div>
        </div>
      </div> : <>
        {data.data.map(row => <details key={row._id} className="group border-b border-[#E9DFFF] last:border-b-0 [overflow-wrap:anywhere]">
          <summary className="flex cursor-pointer list-none items-center gap-3 rounded-lg px-4 py-4 hover:bg-[#F8F5FF] focus-visible:outline-[#6C3BFF] sm:px-6 [&::-webkit-details-marker]:hidden">
            {row.status === 'open' ? <Flag size={15} className="shrink-0 text-[#75658F]" aria-hidden /> : <CheckCheck size={16} className="shrink-0 text-emerald-700" aria-hidden />}
            <span className="min-w-0 flex-1 text-sm font-semibold">{row.question}</span>
            <span className="shrink-0 text-xs tabular-nums text-slate-600">{row.calls.length} {row.calls.length === 1 ? 'call' : 'calls'}</span>
            <ChevronDown size={16} aria-hidden className="shrink-0 text-[#75658F] group-open:rotate-180 motion-safe:transition-transform" />
          </summary>
          {status === 'repeats' ? <div className="space-y-2 px-5 pb-4"><p>{row.answer}</p>{row.calls.map((c,i)=><Link className="mr-3 underline" key={c.call_id} href={`/voice/calls/${c.call_id}#transcript`}>Later flag {i+1}</Link>)}</div> : <ReviewItem key={row.revision} row={row} refresh={async () => { await load(); await onPublished() }} />}
        </details>)}
        {(page > 1 || page * 20 < data.total) && <div className="flex flex-wrap items-center gap-2 px-4 py-3 sm:px-6">
          <span className="mr-auto text-xs text-slate-600">Page {page} of {Math.ceil(data.total / 20)}</span>
          {page > 1 && <ActionButton onClick={() => setPage(page - 1)}>Previous</ActionButton>}
          {page * 20 < data.total && <ActionButton onClick={() => setPage(page + 1)}>Next</ActionButton>}
        </div>}
      </>}
  </section>
}
