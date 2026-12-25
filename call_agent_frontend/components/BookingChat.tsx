'use client'
import { useEffect, useRef, useState } from 'react'
import { ArrowUp, Check, ChevronRight, MessageSquare, Sparkles } from 'lucide-react'
import { api, userFacingError } from './PlatformUI'
import { Booking, base, dateKey } from './BookingFlow'
import './channels.css'

type Reply = {
  reply: string
  intent: string
  times?: string[]
  review?: boolean
  simulated?: boolean
  booking?: Booking
  asking?: string
  service?: string
  day?: string
}
const intentText: Record<string, string> = {
  book: 'New booking',
  manage: 'Existing booking',
  stop: 'Stopped',
  other: 'No booking intent',
  uncertain: 'Needs clarification',
  confirmed: 'Confirmed',
  pending: 'Pending approval',
}
export function BookingChat({
  channel,
  service,
  onBook,
  onAnalysis,
  zone,
}: {
  channel?: string
  service?: string
  onBook?: (b: Booking) => void
  onAnalysis?: (result: Reply) => void
  zone?: string
}) {
  const [session] = useState(() => crypto.randomUUID())
  const [messages, setMessages] = useState<{ body: string; user: boolean }[]>([])
  const [text, setText] = useState('')
  const [result, setResult] = useState<Reply>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const scroll = useRef<HTMLDivElement>(null)
  const tester = !!channel
  const intro = tester
    ? 'Send a sample customer message to see how the assistant responds.'
    : 'What would you like to book? Tell me your preferred date and time.'
  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight
  }, [messages, busy])
  async function send(value: string, confirm = false) {
    if (busy || !value.trim()) return
    setBusy(true)
    setError('')
    setText('')
    try {
      const data = await api<Reply>(base + (tester ? '/channels/preview' : '/public/' + service + '/chat'), {
        method: 'POST',
        body: JSON.stringify({ channel, session, text: value.trim(), confirm, event: crypto.randomUUID() }),
      })
      setMessages((old) => [...old, { body: value, user: true }, { body: data.reply, user: false }])
      setResult(data)
      onAnalysis?.(data)
      if (data.booking) onBook?.(data.booking)
    } catch (e) {
      setError(userFacingError(e))
      setText(value)
    } finally {
      setBusy(false)
    }
  }
  const prompts =
    result?.asking === 'date'
      ? Array.from({ length: 5 }, (_, i) => dateKey(new Date(Date.now() + (i + 1) * 86400000), zone))
      : result?.times?.length
        ? result.times
        : !messages.length
          ? ["I'd like to schedule an appointment.", 'Can I change my appointment?', 'How much does it cost?']
          : []
  return (
    <div className="rd-chat">
      <div ref={scroll} className="rd-thread" role="log" aria-label="Booking conversation" aria-live="polite">
        <div className="rd-chat-row">
          <span>
            <Sparkles size={15} />
          </span>
          <div>{intro}</div>
        </div>
        {messages.map((m, i) => (
          <div key={i} className={'rd-chat-row ' + (m.user ? 'mine' : '')}>
            <span>{m.user ? <MessageSquare size={15} /> : <Sparkles size={15} />}</span>
            <div>{m.body}</div>
          </div>
        ))}
        {busy && <small role="status">Checking your message…</small>}
      </div>
      {error && (
        <p className="bk-error" role="alert">
          {error}
        </p>
      )}
      {result?.review && (
        <button
          className="bk-btn primary"
          type="button"
          disabled={busy || !!text.trim()}
          onClick={() => send('Confirm booking', true)}
        >
          <Check size={16} />
          {tester ? 'Simulate confirmation' : 'Confirm booking'}
        </button>
      )}
      {prompts.length > 0 && (
        <div className="rd-replies">
          {prompts.map((p) => (
            <button key={p} type="button" disabled={busy} onClick={() => send(p)}>
              {p}
              {!messages.length && <ChevronRight size={13} />}
            </button>
          ))}
        </div>
      )}
      {!result?.simulated && (
        <form
          className="rd-compose"
          onSubmit={(e) => {
            e.preventDefault()
            void send(text)
          }}
        >
          <input
            aria-label="Message"
            autoComplete="off"
            maxLength={1500}
            placeholder={tester ? 'Type a customer message…' : 'Write a message…'}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <button aria-label="Send message" disabled={busy || !text.trim()}>
            <ArrowUp size={18} />
          </button>
        </form>
      )}
    </div>
  )
}
export { intentText }
