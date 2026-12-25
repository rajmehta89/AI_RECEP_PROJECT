'use client'

import { useState } from 'react'
import { Check, Flag, Loader2 } from 'lucide-react'
import { api } from './PlatformUI'

export default function FlagQuestion({ callId, text }: { callId: string; text: string }) {
  const [status, setStatus] = useState<'ready' | 'saving' | 'saved'>('ready')
  const [error, setError] = useState('')
  async function flag() {
    setStatus('saving')
    setError('')
    try {
      await api('/api/knowledge-review/flags', { method: 'POST', body: JSON.stringify({ call_id: callId, question: text }) })
      setStatus('saved')
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not flag the question'); setStatus('ready') }
  }
  const Icon = status === 'saved' ? Check : status === 'saving' ? Loader2 : Flag
  return <div className="mt-2">
    <button type="button" disabled={status !== 'ready'} onClick={flag}
      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${status === 'saved'
        ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
        : 'border-[#D8C8FF] bg-white text-[#5A2BE6] hover:bg-[#F1EBFF]'}`}>
      <Icon size={13} aria-hidden className={status === 'saving' ? 'motion-safe:animate-spin' : undefined} />
      <span aria-live="polite">{status === 'saved' ? 'Flagged for Knowledge' : status === 'saving' ? 'Flagging…' : 'Flag unanswered question'}</span>
    </button>
    {error && <p role="alert" className="mt-1 text-xs text-red-700">{error}</p>}
  </div>
}
