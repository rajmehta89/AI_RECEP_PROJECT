'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  CalendarDays,
  Check,
  ChevronRight,
  FileText,
  Headphones,
  LifeBuoy,
  ListChecks,
  Mail,
  MessagesSquare,
  Package,
  PhoneCall,
  Play,
  Plus,
  Send,
  Workflow,
  X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { PageHeader } from '@/components/OmniPage'
import { api, userFacingError } from '@/components/PlatformUI'
import { useWorkspaceUser } from '@/components/WorkspaceUser'
import '@/components/bookings.css'
import './rules.css'

const channels = { voice: 'Voice', sms: 'SMS', whatsapp: 'WhatsApp', email: 'Email', web: 'Web' }
const actions = {
  booking: ['Start booking', CalendarDays],
  quote: ['Create quote request', FileText],
  support: ['Open support ticket', LifeBuoy],
  callback: ['Request callback', PhoneCall],
  order: ['Request order check', Package],
  handoff: ['Request staff help', Headphones],
  task: ['Create team task', ListChecks],
} as const
type Action = keyof typeof actions
type Channel = keyof typeof channels
type Rule = {
  id: string
  name: string
  enabled: boolean
  examples: string[]
  channels: Channel[]
  fields: string[]
  confirm: boolean
  action: Action
}
type Config = { rules: Rule[]; revision: number; channels: Record<Channel, boolean> }
type Reply = { reply: string; name?: string; score?: number; action?: Action; status: string; reference?: string }
const keys = Object.keys(channels) as Channel[]
const id = () => crypto.randomUUID()
const lines = (s: string) =>
  s
    .split('\n')
    .map((v) => v.trim())
    .filter(Boolean)
const base = '/api/intents'
const native = (a: Action) => ['callback', 'handoff', 'order'].includes(a)

function Editor({
  rule,
  config,
  close,
  save,
  busy,
}: {
  rule: Rule
  config: Config
  close: () => void
  save: (rules: Rule[]) => Promise<void>
  busy: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [draft, set] = useState(rule)
  const [examples, setExamples] = useState(rule.examples.join('\n'))
  const [fields, setFields] = useState(rule.fields.join('\n'))
  const [error, setError] = useState('')
  const [deleting, setDeleting] = useState(false)
  const exists = config.rules.some((r) => r.id === rule.id)
  const booking = draft.action === 'booking'
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  async function submit(remove = false) {
    const item = {
      ...draft,
      name: draft.name.trim(),
      examples: lines(examples),
      fields: booking ? [] : lines(fields),
      confirm: booking || draft.confirm,
    }
    if (!remove) {
      if (
        item.name.length < 2 ||
        config.rules.some((r) => r.id !== item.id && r.name.toLowerCase() === item.name.toLowerCase())
      )
        return setError('Choose a unique name with at least two characters.')
      if (!item.channels.length) return setError('Choose at least one channel.')
      if (
        item.examples.length < 2 ||
        item.examples.length > 12 ||
        item.examples.some((e) => e.length < 6 || e.length > 240)
      )
        return setError('Add 2 to 12 examples with 6 to 240 characters each.')
      if (item.fields.length > 5 || item.fields.some((f) => f.length < 2 || f.length > 64))
        return setError('Use up to five questions with 2 to 64 characters each.')
      if ([item.examples, item.fields].some((arr) => new Set(arr.map((s) => s.toLowerCase())).size !== arr.length))
        return setError('Remove duplicate questions or examples.')
    }
    try {
      await save(
        remove
          ? config.rules.filter((r) => r.id !== item.id)
          : exists
            ? config.rules.map((r) => (r.id === item.id ? item : r))
            : [...config.rules, item],
      )
      close()
    } catch (e) {
      setError(userFacingError(e))
    }
  }
  return (
    <dialog
      ref={dialog}
      className="bk-dialog"
      aria-labelledby="rule-title"
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) close()
      }}
    >
      <header className="bk-row bk-between">
        <h2 id="rule-title">{deleting ? 'Delete rule?' : exists ? 'Edit rule' : 'New rule'}</h2>
        <button aria-label="Close editor" disabled={busy} onClick={close} className="p-2">
          <X size={18} />
        </button>
      </header>
      {deleting ? (
        <div className="bk-stack p-5">
          <p>Delete “{rule.name}”? Existing team requests will stay in Tasks.</p>
          <div className="bk-row">
            <button className="bk-btn danger" disabled={busy} onClick={() => submit(true)}>
              Delete rule
            </button>
            <button className="bk-btn" onClick={() => setDeleting(false)}>
              Keep rule
            </button>
          </div>
          {error && (
            <p role="alert" className="bk-error">
              {error}
            </p>
          )}
        </div>
      ) : (
        <form
          className="bk-stack p-5"
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <div className="bk-grid">
            <label>
              Intent name
              <input
                required
                maxLength={64}
                value={draft.name}
                placeholder="Request a return"
                onChange={(e) => set({ ...draft, name: e.target.value })}
              />
            </label>
            <label>
              Action
              <select value={draft.action} onChange={(e) => set({ ...draft, action: e.target.value as Action })}>
                {Object.entries(actions).map(([key, [label]]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label>
            Example messages<small>Use different ways a customer might ask. Write one sentence per line.</small>
            <textarea
              required
              rows={4}
              value={examples}
              placeholder={'I’d like to return my purchase.\nHow do I send this item back?'}
              onChange={(e) => setExamples(e.target.value)}
            />
          </label>
          <fieldset>
            <legend className="mb-2 font-semibold">Channels</legend>
            <div className="bk-row">
              {keys.map((c) => (
                <button
                  type="button"
                  key={c}
                  aria-pressed={draft.channels.includes(c)}
                  className="bk-btn ia-option"
                  onClick={() =>
                    set({
                      ...draft,
                      channels: draft.channels.includes(c)
                        ? draft.channels.filter((k) => k !== c)
                        : [...draft.channels, c],
                    })
                  }
                >
                  {draft.channels.includes(c) && <Check size={14} />}
                  {channels[c]}
                  {!config.channels[c] && ' (paused)'}
                </button>
              ))}
            </div>
          </fieldset>
          {native(draft.action) && draft.channels.includes('voice') && (
            <p className="bk-highlight">
              Voice uses the existing call assistant for this action. These questions apply to messaging.
            </p>
          )}
          {booking ? (
            <p className="bk-highlight">
              The booking assistant checks availability, collects service details and requires confirmation.
            </p>
          ) : (
            <>
              <label>
                Required details<small>One per line, up to five. Leave blank to use the original message.</small>
                <textarea
                  rows={2}
                  value={fields}
                  placeholder={'Order reference\nReason for return'}
                  onChange={(e) => setFields(e.target.value)}
                />
              </label>
              <label className="bk-check">
                <input
                  type="checkbox"
                  checked={draft.confirm}
                  onChange={(e) => set({ ...draft, confirm: e.target.checked })}
                />
                Ask for confirmation before creating a request
              </label>
              {!draft.confirm && (
                <small>A clear match will create a team request as soon as all details are collected.</small>
              )}
            </>
          )}
          <label className="bk-check">
            <input
              type="checkbox"
              checked={draft.enabled}
              onChange={(e) => set({ ...draft, enabled: e.target.checked })}
            />
            Enable rule
          </label>
          {error && (
            <p role="alert" className="bk-error">
              {error}
            </p>
          )}
          <footer className="bk-row bk-between">
            {exists ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setError('')
                  setDeleting(true)
                }}
                className="bk-btn danger"
              >
                Delete
              </button>
            ) : (
              <span />
            )}
            <div className="bk-row">
              <button type="button" disabled={busy} className="bk-btn" onClick={close}>
                Cancel
              </button>
              <button disabled={busy} className="bk-btn primary">
                {busy ? 'Saving…' : 'Save rule'}
              </button>
            </div>
          </footer>
        </form>
      )}
    </dialog>
  )
}

function Tester({ config }: { config: Config }) {
  const [channel, setChannel] = useState<Channel>('email')
  const [preview, setPreview] = useState(true)
  const [session, setSession] = useState(id)
  const [text, setText] = useState('')
  const [messages, setMessages] = useState<{ text: string; result: Reply }[]>([])
  const [busy, setBusy] = useState(false)
  const log = useRef<HTMLDivElement>(null)
  const latest = messages[messages.length - 1]?.result
  const event = useRef('')
  useEffect(() => {
    if (log.current) log.current.scrollTop = messages.length || busy ? log.current.scrollHeight : 0
  }, [messages, busy])
  function reset() {
    setSession(id())
    setText('')
    setMessages([])
    event.current = ''
  }
  async function send(value: string, decision = '') {
    if (!value.trim() || busy) return
    setBusy(true)
    event.current ||= id()
    try {
      const result = await api<Reply>(base + '/turn', {
        method: 'POST',
        body: JSON.stringify({ channel, preview, text: value, session, event: event.current, decision }),
      })
      setMessages((m) => [...m, { text: value, result }])
      setText('')
      event.current = ''
    } catch (e) {
      toast.error(userFacingError(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="surface-panel ia-test">
      <div className="bk-stack p-5">
        <h2>Conversation settings</h2>
        <label>
          Channel
          <select
            value={channel}
            disabled={busy}
            onChange={(e) => {
              reset()
              setChannel(e.target.value as Channel)
            }}
          >
            {keys.map((c) => (
              <option key={c} value={c}>
                {channels[c]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Mode
          <select
            value={preview ? 'preview' : 'create'}
            disabled={busy}
            onChange={(e) => {
              reset()
              setPreview(e.target.value === 'preview')
            }}
          >
            <option value="preview">Preview only</option>
            <option value="create">Create team requests</option>
          </select>
        </label>
        <p>
          {preview
            ? 'Try a conversation without creating a task, reserving a slot or sending a message.'
            : 'This creates real tasks under your email. Booking and native call actions stay in preview.'}
        </p>
        {!config.channels[channel] && (
          <p className="bk-highlight">This channel is paused. Preview is still available.</p>
        )}
        <button className="bk-btn" disabled={busy} onClick={reset}>
          New conversation
        </button>
      </div>
      <div className="ia-chat bk-stack">
        <div className="bk-row bk-between">
          <h2>{channels[channel]} conversation</h2>
          <span className={'bk-status ' + (preview ? '' : 'pending')}>
            {preview ? 'Preview' : 'Creates tasks'}
          </span>
        </div>
        <div ref={log} className="ia-log" role="log" aria-label="Conversation">
          {!messages.length && !busy && (
            <div className="bk-stack">
              <MessagesSquare size={28} className="text-violet-600" />
              <h3>Try a customer message</h3>
              <p>Use your own wording or select an example to start.</p>
              {config.rules
                .filter((r) => r.enabled && r.channels.includes(channel))
                .map((r) => (
                  <button key={r.id} className="ia-sample" onClick={() => setText(r.examples[0])}>
                    {r.examples[0]}
                    <ArrowRight size={15} />
                  </button>
                ))}
            </div>
          )}
          {messages.map(({ text, result }, i) => (
            <div key={i} className="bk-stack mb-5">
              <div className="ia-message">{text}</div>
              <div>
                <strong>
                  {result.name || 'Assistant'}
                  {result.score !== undefined && ' · ' + Math.round(result.score * 100) + '% similarity'}
                </strong>
                <p className="mt-1">{result.reply}</p>
                {result.action && (
                  <small className="mt-1">
                    {actions[result.action][0]} · {result.status}
                  </small>
                )}
                {result.reference && (
                  <Link className="bk-link" href="/tasks/requests">
                    View team requests
                  </Link>
                )}
              </div>
            </div>
          ))}
          {busy && <p>Checking the conversation…</p>}
        </div>
        {(latest?.status === 'review' || latest?.status === 'collect') && (
          <div className="bk-row">
            {latest.status === 'review' && (
              <button className="bk-btn primary" disabled={busy} onClick={() => send('Confirm', 'confirm')}>
                {preview ? 'Confirm preview' : 'Create request'}
              </button>
            )}
            <button className="bk-btn" disabled={busy} onClick={() => send('Cancel', 'stop')}>
              Cancel request
            </button>
          </div>
        )}
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            void send(text)
          }}
        >
          <input
            className="flex-1"
            aria-label="Customer message"
            placeholder="Type a message…"
            maxLength={1500}
            value={text}
            disabled={busy}
            onChange={(e) => {
              event.current = ''
              setText(e.target.value)
            }}
          />
          <button
            className="bk-btn primary"
            aria-label="Send message"
            disabled={busy || !text.trim() || (!preview && !config.channels[channel])}
          >
            <Send size={17} />
          </button>
        </form>
      </div>
    </section>
  )
}

export default function Automations() {
  const { can } = useWorkspaceUser()
  const [config, setConfig] = useState<Config>()
  const [editing, setEditing] = useState<Rule>()
  const [testing, setTesting] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    api<Config>(base + '/config')
      .then(setConfig)
      .catch((e) => setError(userFacingError(e)))
  }, [])
  async function save(rules: Rule[]) {
    setBusy(true)
    try {
      const data = await api<Config>(base + '/config', {
        method: 'PUT',
        body: JSON.stringify({ rules, revision: config!.revision }),
      })
      setConfig(data)
      toast.success('Rules saved')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="bk ia">
      <PageHeader
        title="Automations"
        description="Turn customer requests into bookings and team tasks."
        icon={Workflow}
        actions={
          <>
            {can('manage_integrations') && (
              <Link href="/integrations?provider=email-alerts" className="bk-btn action-button action-button-neutral">
                <Mail size={16} />
                Email alerts
              </Link>
            )}
            {can('handle_conversations') && (
              <Link href="/tasks/requests" className="bk-btn action-button action-button-neutral">
                <ListChecks size={16} />
                Team requests
              </Link>
            )}
            <button
              className="bk-btn primary action-button"
              disabled={!config || busy || config.rules.length >= 30}
              onClick={() =>
                setEditing({
                  id: id(),
                  name: '',
                  enabled: true,
                  examples: [],
                  fields: [],
                  channels: new URLSearchParams(window.location.search).get('channel') === 'email' ? ['email'] : keys,
                  confirm: true,
                  action: 'task',
                })
              }
            >
              <Plus size={16} />
              New rule
            </button>
          </>
        }
      />
      <nav className="bk-tabs" aria-label="Automation views">
        <button aria-pressed={!testing} onClick={() => setTesting(false)}>
          <Workflow size={15} />
          Intent rules
        </button>
        <button aria-pressed={testing} onClick={() => setTesting(true)}>
          <Play size={15} />
          Test conversation
        </button>
      </nav>
      {error ? (
        <div role="alert" className="bk-error">
          {error}
        </div>
      ) : !config ? (
        <p>Loading rules…</p>
      ) : testing ? (
        <Tester key={config.revision} config={config} />
      ) : (
        <section className="surface-panel overflow-hidden bg-white">
          <div className="bk-row bk-between p-5">
            <div>
              <h2>Intent rules</h2>
              <p>
                {config.rules.filter((r) => r.enabled).length} of {config.rules.length} enabled · Matches use the
                meaning of each message.
              </p>
            </div>
            {can('manage_workspace') && (
              <Link className="bk-link bk-row" href="/bookings/channels">
                Channel settings
                <ArrowRight size={15} />
              </Link>
            )}
          </div>
          {config.rules.length === 0 && (
            <div className="bk-empty">
              <Workflow />
              <h3>Create your first rule</h3>
              <p>Add examples of a request and choose what happens next.</p>
            </div>
          )}
          {config.rules.map((r) => {
            const [label, Icon] = actions[r.action]
            const enabledChannels = r.channels.filter((c) => config.channels[c])
            return (
              <div className="ia-row" key={r.id}>
                <button className="ia-rule" aria-label={'Edit ' + r.name} onClick={() => setEditing(r)}>
                  <span className={'ia-icon ia-' + r.action}>
                    <Icon size={20} />
                  </span>
                  <span className="min-w-0">
                    <strong>{r.name}</strong>
                    <small className="truncate">{r.examples[0]}</small>
                  </span>
                  <ArrowRight className="ia-arrow" size={16} />
                  <span>
                    <b>{label}</b>
                    <small>
                      {r.action === 'booking'
                        ? 'Service settings'
                        : (r.fields.length
                            ? r.fields.length + ' required ' + (r.fields.length === 1 ? 'detail' : 'details')
                            : 'Original message') + (r.confirm ? ' · Confirm' : ' · Automatic')}
                    </small>
                  </span>
                  <span className="ia-channels">
                    {!r.enabled
                      ? 'Paused'
                      : enabledChannels.length === keys.length
                        ? 'All channels'
                        : enabledChannels.length
                          ? enabledChannels.map((c) => channels[c]).join(', ')
                          : 'Channels paused'}
                  </span>
                  <ChevronRight className="ia-go" size={17} />
                </button>
                <button
                  className="ia-switch"
                  role="switch"
                  aria-checked={r.enabled}
                  aria-label={'Enable ' + r.name}
                  disabled={busy}
                  onClick={() =>
                    save(config.rules.map((x) => (x.id === r.id ? { ...r, enabled: !r.enabled } : x))).catch((e) =>
                      toast.error(userFacingError(e)),
                    )
                  }
                >
                  <span />
                </button>
              </div>
            )
          })}
          <div className="ia-note">
            <MessagesSquare size={17} />
            <span>
              Channels shown here follow your settings. Web applies to trusted integrations. Public booking pages
              only handle bookings. Voice calls keep their existing transfer, callback and order verification
              flows.
            </span>
          </div>
        </section>
      )}
      {editing && config && (
        <Editor
          rule={editing}
          config={config}
          close={() => setEditing(undefined)}
          save={async (rules) => {
            await save(rules)
            setTesting(false)
          }}
          busy={busy}
        />
      )}
    </div>
  )
}
