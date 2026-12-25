'use client'
import { pollVisible } from '@/components/WorkspaceUser'

import Link from 'next/link'
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { AlertCircle, ArrowDownUp, ArrowRightLeft, AtSign, Bot, Check, CheckCheck, ChevronDown, ChevronRight, ChevronUp, CalendarDays, Clock, Copy, Globe, Hash, PhoneIncoming, Mail, MapPin, Building2, Tag, Phone, UserCheck, Headphones, Lock, Maximize2, MessageSquare, Minimize2, MoreVertical, Paperclip, StickyNote, PanelRightOpen, Pencil, PhoneCall, PhoneMissed, Sparkles, Plus, Radio, RotateCcw, Search, Send, SlidersHorizontal, Trash2, UserMinus, UserPlus, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { API_BASE, Loader, api, roleLabel, userFacingError, Spinner } from '../../../components/PlatformUI'
import { ListPaging, readListWindow } from '../../../components/ListPaging'
import { RecordingAudio } from '../../../components/RecordingAudio'
import { STAGES, stageInfo } from '../../../components/stages'
import { ANY_TIME, DayRangeMenu, rangeLabel, rangeQuery, type DayRange } from '../../../components/day-range'
import { DropdownSelect } from '../../../components/DropdownSelect'
import { LEAD_LANGUAGES, leadLanguageLabel, type LeadLanguage } from '../../../components/lead-language'

type Folder = 'all' | 'unassigned' | 'mine' | 'assigned' | 'mentioned' | 'failed' | 'channel'
type Member = { id: string; name: string; email: string; role: string; assignable: boolean }
/** One caller's thread: every call from them, newest activity first in the list. */
import FlagQuestion from '@/components/FlagQuestion'
import { CallbackEditor, type Callback } from '@/components/Callbacks'

type Conversation = { callback?: Callback; key: string; name: string; phone?: string; status?: string; last_at?: string; preview?: string; summary?: string; call_count: number; provider?: string; failed?: boolean; live?: boolean; closed?: boolean; closed_by_name?: string; assigned_to?: string; assigned_to_name?: string; assigned_by_name?: string; stage?: string; stage_by_name?: string; stage_at?: string; stage_reason?: string }
type Line = { role: 'customer' | 'agent' | 'human_agent'; text: string; at?: string; segment?: 'ai' | 'human' }
type CallEntry = { id: string; at: string; phone?: string; status: string; live: boolean; failed: boolean; provider: string; channel_type?: string; duration: number; summary?: string; recording_url?: string; recording_sid?: string; full_recording_url?: string; full_recording_sid?: string; transfer_status?: string; human_callback_requested?: boolean; disconnection_reason?: string; messages: Line[] }
type SmsAttachment = { url: string; name: string; content_type?: string }
type SmsMessage = { channel?: string; automated?: boolean; _id?: string; body?: string; to?: string; from?: string; status?: string; created_at?: string; direction?: 'inbound' | 'outbound'; media_urls?: string[]; media_names?: string[]; media_attachments?: SmsAttachment[] }
type TeamMessage = { _id: string; author_id: string; author_name: string; text: string; mentions: string[]; mention_names?: string[]; conversation_id?: string; created_at: string; edited_at?: string; read_by?: string[] }
type ThreadEvent = { type: string; text: string; by_name?: string; at: string; to?: string; to_label?: string; reason?: string }
type Profile = { name?: string; phone?: string; email?: string; company?: string; address?: string; tags?: string[]; source?: string; lead_status?: string; created_at?: string; notes?: string; lead_id?: string; preferred_language?: LeadLanguage }
type Detail = Conversation & { calls: CallEntry[]; discussion: TeamMessage[]; events?: ThreadEvent[]; profile?: Profile }
type ListFilter = 'all' | 'live' | 'assigned' | 'unassigned' | 'missed' | 'new_today'

// The sidebar links to /inbox/<folder> and /inbox/status/<stage>; see components/omni-data.ts.
const FOLDER_TITLES: Record<Folder, string> = { all: 'All Conversations', unassigned: 'Unassigned', mine: 'Assigned to You', assigned: 'Assigned', mentioned: 'Mentioned', failed: 'Failed', channel: 'Team channel' }
const FILTERS: { id: ListFilter; label: string; test: (row: Conversation) => boolean }[] = [
  { id: 'all', label: 'All', test: () => true },
  { id: 'live', label: 'Live', test: (row) => Boolean(row.live) },
  { id: 'unassigned', label: 'Unassigned', test: (row) => !row.assigned_to },
  { id: 'assigned', label: 'Assigned', test: (row) => Boolean(row.assigned_to) },
  { id: 'missed', label: 'Missed', test: (row) => Boolean(row.failed) },
]
/** Status pages filter by these three instead (shown as one bar with the numbers). */
const STAGE_FILTERS: { id: ListFilter; label: string; test: (row: Conversation) => boolean }[] = [
  { id: 'all', label: 'All', test: () => true },
  { id: 'unassigned', label: 'No owner', test: (row) => !row.assigned_to },
  { id: 'new_today', label: 'New today', test: (row) => asDate(row.stage_at)?.toDateString() === new Date().toDateString() },
]

/** Who is signed in and what they may do; shared by every message row and composer on the page. */
const Team = createContext<{ members: Member[]; me: string; canModerate: boolean }>({ members: [], me: '', canModerate: false })

/** Tell the sidebar to refresh its folder counts after anything that changes them. */
const countsChanged = () => window.dispatchEvent(new Event('inbox:changed'))

/** Browser-console trace for every inbox action; filter the console by "[inbox]". */
const log = (message: string, ...details: unknown[]) => console.info(`[inbox] ${message}`, ...details)

const asDate = (value?: string) => { const date = new Date(value || ''); return Number.isNaN(date.getTime()) ? null : date }
/** List timestamps like Podium: "now", "5m", "11h", "Sep 24", "Sep 24, 2025". */
const ago = (value?: string) => {
  const date = asDate(value); if (!date) return ''
  const minutes = Math.floor((Date.now() - date.getTime()) / 60000)
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m`
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}h`
  return date.toLocaleDateString([], { month: 'short', day: 'numeric', ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) })
}
const when = ago
const clock = (value?: string) => asDate(value)?.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) || ''
const fullDate = (value?: string) => asDate(value)?.toLocaleString([], { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) || ''
const shortDate = (value?: string) => asDate(value)?.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }) || ''
/** Day separator in the timeline: "Today", "Yesterday", "Friday, May 29". */
const dayLabel = (date: Date) => {
  const today = new Date(); const yesterday = new Date(); yesterday.setDate(today.getDate() - 1)
  if (date.toDateString() === today.toDateString()) return 'Today'
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday'
  return date.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', ...(date.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }) })
}
/** Calls grouped by local day, newest day and newest call first (Overview tab). */
const summaryDays = (calls: CallEntry[]) => {
  const days: { day: string; calls: CallEntry[] }[] = []
  ;[...calls].sort((a, b) => (asDate(b.at)?.getTime() || 0) - (asDate(a.at)?.getTime() || 0)).forEach((call) => {
    const day = asDate(call.at)?.toDateString(); if (!day) return
    const group = days.find((item) => item.day === day)
    if (group) group.calls.push(call); else days.push({ day, calls: [call] })
  })
  return days
}
const duration = (seconds = 0) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`
const providerLabel = (provider?: string) => provider === 'retell' ? 'Retell AI' : provider === 'custom_twilio' ? 'Custom voice AI' : 'AI agent'
const encodeKey = (key: string) => encodeURIComponent(key)
const initials = (name = '') => name.replace(/^\+/, '').split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || '?'
const callTitle = (call: CallEntry) => call.live ? 'Live call' : call.status === 'missed' || call.status === 'no-answer' ? 'Missed Call' : call.failed ? 'Failed Call' : 'Call Completed'
const rowPreview = (row: Conversation) => row.live ? 'On a call now…' : row.failed ? 'Call did not connect' : row.summary || row.preview || 'Call completed'
/** What to show for the caller's number: browser and web calls carry an internal id, not a number. */
const callerLine = (phone?: string) => !phone ? '' : phone.startsWith('client:browser') ? 'Browser test call' : phone.startsWith('client:') || phone.startsWith('web:') ? 'Web call' : phone
const isPhoneNumber = (phone?: string) => Boolean(phone && !phone.startsWith('client:') && !phone.startsWith('web:'))
const isImageMedia = (url: string) => /\.(?:png|jpe?g|gif|webp|bmp|heic)(?:[?#]|$)/i.test(url)
const localMediaUrl = (url: string) => { const marker = '/api/leads/sms-media/'; const index = url.indexOf(marker); return index >= 0 ? `${API_BASE}${url.slice(index)}` : url }
const channelLabel = (call?: CallEntry, phone?: string) => !call ? '—' : phone?.startsWith('client:browser') ? 'Browser test' : call.channel_type === 'web_call' || phone?.startsWith('web:') ? 'Web call' : 'Phone call'
/** "5m ago", "now". */
const agoText = (value?: string) => { const text = ago(value); return !text || text === 'now' ? text : /^\d/.test(text) ? `${text} ago` : text }
/** One line per status page: what it means for the team (UI copy, not business facts). */
const STAGE_HINTS: Record<string, string> = {
  new_lead: 'New callers nobody has worked yet. Assign an owner and move them on.',
  outreach: 'Callers waiting for the team to get back to them.',
  scheduling: 'Callers who want a time arranged: a visit, meeting or callback slot.',
  servicing: 'Work in progress for these customers.',
  payment_collection: 'Waiting on a payment or invoice.',
  follow_up: 'Conversations the team promised to follow up on.',
  won: 'Closed as won.',
  lost: 'Closed as lost.',
  unqualified: 'Not a fit for the business.',
}
/** List rows grouped under "Today", "Yesterday", "Monday, October 20". */
const groupByDay = (rows: Conversation[]) => {
  const groups: { label: string; rows: Conversation[] }[] = []
  rows.forEach((row) => {
    const date = asDate(row.last_at); const label = date ? dayLabel(date) : 'Earlier'
    const group = groups[groups.length - 1]
    if (group && group.label === label) group.rows.push(row); else groups.push({ label, rows: [row] })
  })
  return groups
}
const copy = (text: string, what: string) => { navigator.clipboard?.writeText(text).then(() => toast.success(`${what} copied`)).catch(() => toast.error('Could not copy')) }

export default function InboxPage() {
  const params = useParams<{ folder?: string[] }>()
  const router = useRouter()
  const slug = params.folder?.[0] as Folder | undefined
  // /inbox/status/<stage> (sidebar STATUS group): every conversation in that pipeline stage.
  const stage = (slug as string) === 'status' && STAGES.some((item) => item.id === params.folder?.[1]) ? params.folder![1] : ''
  const folder: Folder = slug && slug in FOLDER_TITLES ? slug : 'all'
  const [members, setMembers] = useState<Member[]>([])
  const [me, setMe] = useState('')
  const [canAssign, setCanAssign] = useState(false)
  const [rows, setRows] = useState<Conversation[]>([])
  const [listTotal, setListTotal] = useState(0)
  const [filterCounts, setFilterCounts] = useState<Record<string, number>>({})
  const [hasMore, setHasMore] = useState(false)
  const [moreLoading, setMoreLoading] = useState(false)
  const pagesRef = useRef(1)
  const listRequest = useRef(0)
  const listAbort = useRef<AbortController | null>(null)
  const [mentions, setMentions] = useState<TeamMessage[]>([])
  const [search, setSearch] = useState('')
  const [closedTab, setClosedTab] = useState(false)
  const [newestFirst, setNewestFirst] = useState(true)
  // Day filter, kept while moving between folders and statuses (this tab only).
  const [range, setRangeState] = useState<DayRange>(ANY_TIME)
  useEffect(() => { try { const saved = sessionStorage.getItem('inbox:range'); if (saved) setRangeState(JSON.parse(saved)) } catch {} }, [])
  const setRange = (next: DayRange) => { setRangeState(next); log(`day filter ${rangeLabel(next)}`); try { sessionStorage.setItem('inbox:range', JSON.stringify(next)) } catch {} }
  const [listFilter, setListFilter] = useState<ListFilter>('all')
  useEffect(() => { setListFilter('all') }, [folder, stage])  // each folder and status starts unfiltered
  const [loading, setLoading] = useState(true)
  const [selectedId, setSelectedId] = useState('')
  const [detail, setDetail] = useState<Detail | null>(null)
  const [selectedMention, setSelectedMention] = useState<TeamMessage | null>(null)
  const shortcuts = useRef<(event: KeyboardEvent) => void>(() => {})
  useEffect(() => { const onKey = (event: KeyboardEvent) => shortcuts.current(event); window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey) }, [])
  const selectedRef = useRef('')  // read inside loadFolder without reloading the list on every selection
  useEffect(() => { selectedRef.current = selectedId }, [selectedId])
  // The conversation the user asked for last: a slower earlier answer must never replace it on the right.
  const requestedRef = useRef('')
  // Opened from a link (?open=): kept even when it is not in the list (e.g. a closed conversation).
  const linkedRef = useRef('')
  const [detailLoading, setDetailLoading] = useState(false)
  const clearSelection = () => { requestedRef.current = ''; setDetail(null); setSelectedId(''); setDetailLoading(false) }
  // Conversations opened in this visit (the 30 most recent), shown instantly when opened again while a fresh copy loads.
  const detailCacheRef = useRef(new Map<string, any>())
  // Contact panel open/closed and wide/narrow are remembered per browser.
  const [showContact, setShowContact] = useState(true)
  const [wideContact, setWideContact] = useState(false)
  useEffect(() => { try { setShowContact(window.localStorage.getItem('relaydesk_contact_panel') !== 'closed') } catch {} }, [])
  const toggleContact = (open: boolean) => { setShowContact(open); log(`contact details ${open ? 'opened' : 'closed'}`); try { window.localStorage.setItem('relaydesk_contact_panel', open ? 'open' : 'closed') } catch {} }

  useEffect(() => {
    log('loading team members')
    api('/api/inbox/members').then((result) => { setMembers(result.data || []); setMe(result.me); setCanAssign(Boolean(result.can_assign)); log(`members loaded: ${result.data?.length || 0}, can assign: ${result.can_assign}`) }).catch((error) => toast.error(userFacingError(error)))
  }, [])

  const openConversation = useCallback(async (id: string, quiet = false) => {
    if (quiet && id !== requestedRef.current) return  // a refresh for a conversation that is no longer open
    if (!quiet) {
      log(`opening conversation ${id}`); requestedRef.current = id; setSelectedId(id)
      // Seen before in this visit: show it at once and refresh it quietly, instead of a loader on every click.
      const seen = detailCacheRef.current.get(id)
      if (seen) { setDetail(seen); setDetailLoading(false) } else setDetailLoading(true)
    }
    try {
      const data = (await api(`/api/inbox/conversations/${encodeKey(id)}`)).data
      if (data) {
        detailCacheRef.current.delete(id)
        detailCacheRef.current.set(id, data)
        if (detailCacheRef.current.size > 30) detailCacheRef.current.delete(detailCacheRef.current.keys().next().value as string)
      }
      if (id !== requestedRef.current) return  // the user picked another conversation meanwhile
      setDetail(data)
      if (data?.key && data.key !== id) { requestedRef.current = data.key; setSelectedId(data.key) }  // links may use another form of the key
      if (!quiet) countsChanged() /* opening it reads its notifications */
    } catch (error) {
      log(`conversation ${id} failed`, error)
      if (!quiet && id === requestedRef.current) { setDetail(null); toast.error(userFacingError(error)) }
    } finally { if (!quiet && id === requestedRef.current) setDetailLoading(false) }
  }, [])

  useEffect(() => {
    clearSelection(); setSelectedMention(null)
    const open = new URLSearchParams(window.location.search).get('open')
    linkedRef.current = open || ''
    if (open && folder !== 'channel') openConversation(open)
  }, [folder, stage, closedTab, openConversation])

  // The header's notification bell asks to open a conversation (see GlobalHeader).
  useEffect(() => {
    const onOpen = (event: Event) => { const key = (event as CustomEvent<string>).detail; if (key) { linkedRef.current = key; openConversation(key) } }
    window.addEventListener('inbox:open', onOpen)
    return () => window.removeEventListener('inbox:open', onOpen)
  }, [openConversation])

  // Keep the open thread current: every 3s while a call is live, otherwise every 10s.
  useEffect(() => {
    if (!detail?.key) return
    const stopPolling = pollVisible(() => openConversation(detail.key, true), detail.live ? 3000 : 10000)
    return () => stopPolling()
  }, [detail?.key, detail?.live, openConversation])

  const loadFolder = useCallback(async (quiet = false) => {
    if (folder === 'channel') return
    if (!quiet) pagesRef.current = 1
    const request = ++listRequest.current
    listAbort.current?.abort()
    const controller = new AbortController()
    listAbort.current = controller
    if (!quiet) { setLoading(true); log(`opening folder ${folder}`, { stage, search, closed: closedTab, day: rangeLabel(range) }) }
    try {
      if (folder === 'mentioned') {
        const result = await api('/api/inbox/mentions')
        const next: TeamMessage[] = result.data || []
        setMentions(next)
        setSelectedMention((current) => current ? next.find((message) => message._id === current._id) || null : null)
        // Desktop: open the newest mention straight away, like the other folders.
        if (!quiet && next[0] && !selectedRef.current && window.matchMedia('(min-width: 1024px)').matches) pickMention(next[0])
        await api('/api/inbox/mentions/read', { method: 'POST' })
        countsChanged()
      } else {
        const state = folder === 'assigned' ? 'open' : closedTab ? 'closed' : 'open'
        const result = await readListWindow<Conversation>(`/api/inbox/conversations?folder=${folder}&stage=${stage}&state=${state}&search=${encodeURIComponent(search)}&order=${newestFirst ? 'desc' : 'asc'}&list_filter=${listFilter}&tz_offset=${-new Date().getTimezoneOffset()}${rangeQuery(range)}`, pagesRef.current, controller.signal)
        if (request !== listRequest.current) return
        setRows(result.data || [])
        setListTotal(result.total)
        setFilterCounts(result.filter_counts || {})
        setHasMore(Boolean(result.next_cursor))
        if (!quiet) log(`folder ${folder}${stage ? ` / status ${stage}` : ''} (${state}): ${result.data?.length || 0} conversations`)
        // Like Podium: the right side always shows a conversation from this list. With nothing open, or when the open
        // one is no longer in the list (another search, day or folder), open the first (newest).
        const keys: string[] = (result.data || []).map((row: Conversation) => row.key)
        const current = requestedRef.current
        // A status link can carry an old `open` query while navigating from a selected conversation. In a status
        // view, prefer that stage's first result when the linked conversation is not part of the stage.
        const linkedOutsideStatus = Boolean(stage && current && current === linkedRef.current && !keys.includes(current))
        const stale = !current || linkedOutsideStatus || (current !== linkedRef.current && !keys.includes(current))
        // Desktop only: on a phone the list comes first and a tap opens the conversation full screen.
        if (!quiet && stale && window.matchMedia('(min-width: 1024px)').matches) {
          if (keys[0]) { log(`opening first conversation ${keys[0]}`); openConversation(keys[0]) } else if (current) clearSelection()
        }
      }
    } catch (error) { if (controller.signal.aborted) return; log(`folder ${folder} failed`, error); toast.error(userFacingError(error)) } finally { if (request === listRequest.current) { setLoading(false); setMoreLoading(false) } }
  }, [folder, stage, search, closedTab, range, openConversation, newestFirst, listFilter])

  useEffect(() => { const timer = window.setTimeout(() => void loadFolder(), 250); return () => { window.clearTimeout(timer); listAbort.current?.abort() } }, [loadFolder])
  // Refresh the list too, so new calls, live badges and mentions appear without reloading.
  useEffect(() => { if (folder === 'channel') return; const stopPolling = pollVisible(() => loadFolder(true), 10000); return () => stopPolling() }, [folder, loadFolder])

  // Live updates (components/realtime.ts): reload the list and the open conversation as soon as anything changes.
  const openKey = detail?.key
  useEffect(() => {
    const onRefresh = () => { loadFolder(true); if (openKey) openConversation(openKey, true) }
    window.addEventListener('inbox:refresh', onRefresh)
    return () => window.removeEventListener('inbox:refresh', onRefresh)
  }, [loadFolder, openConversation, openKey])

  /** Hand a conversation to a team member (or take it back with null). Used by the Assign chip and the Assigned list. */
  const assignThread = async (key: string, userId: string | null): Promise<boolean> => {
    log(`assigning ${key} to ${userId || 'nobody'}`)
    try {
      await api(`/api/inbox/conversations/${encodeKey(key)}/assign`, { method: 'POST', body: JSON.stringify({ user_id: userId }) })
      toast.success(userId ? (userId === me ? 'Assigned to you' : `Sent to ${members.find((member) => member.id === userId)?.name}`) : 'Moved back to Unassigned')
      await Promise.all([detail?.key === key ? openConversation(key, true) : Promise.resolve(), loadFolder(true)])
      countsChanged()
      return true
    } catch (error) { log('assign failed', error); toast.error(userFacingError(error)); return false }
  }
  const assign = (userId: string | null) => { if (detail) assignThread(detail.key, userId) }
  const claim = (key: string) => assignThread(key, me)

  /** Move the open conversation to another pipeline stage (admins, or the team member it is assigned to). */
  const changeStage = async (next: string) => {
    if (!detail || next === detail.stage) return
    log(`moving ${detail.key} to status ${next}`)
    try {
      await api(`/api/inbox/conversations/${encodeKey(detail.key)}/stage`, { method: 'POST', body: JSON.stringify({ stage: next }) })
      toast.success(`Moved to ${stageInfo(next).label}`)
      await Promise.all([openConversation(detail.key, true), loadFolder(true)])
      countsChanged()
    } catch (error) { log('status change failed', error); toast.error(userFacingError(error)) }
  }

  /** Close the open conversation (it leaves the Open tab until the caller calls again) or reopen it. */
  const setClosed = async (closed: boolean) => {
    if (!detail) return
    log(`${closed ? 'closing' : 'reopening'} ${detail.key}`)
    try {
      await api(`/api/inbox/conversations/${encodeKey(detail.key)}/close`, { method: 'POST', body: JSON.stringify({ closed }) })
      toast.success(closed ? 'Conversation closed' : 'Conversation reopened')
      await Promise.all([openConversation(detail.key, true), loadFolder(true)])
      countsChanged()
    } catch (error) { log('close failed', error); toast.error(userFacingError(error)) }
  }

  const pickMention = (message: TeamMessage) => {
    log(`opening mention ${message._id}`)
    setSelectedMention(message)
    if (message.conversation_id) openConversation(message.conversation_id)
    else clearSelection()
  }

  // A quick filter that hides the open conversation opens the first one it shows, so both sides agree.
  useEffect(() => {
    if (listFilter === 'all' || folder === 'assigned' || folder === 'mentioned' || !window.matchMedia('(min-width: 1024px)').matches) return
    const visible = rows.filter(([...FILTERS, ...STAGE_FILTERS].find((item) => item.id === listFilter) || FILTERS[0]).test)
    if (visible[0] && !visible.some((row) => row.key === requestedRef.current)) openConversation(visible[0].key)
  }, [listFilter])  // eslint-disable-line react-hooks/exhaustive-deps

  const team = { members, me, canModerate: canAssign }
  const canWork = Boolean(detail && (canAssign || detail.assigned_to === me))

  if (folder === 'channel') return <Team.Provider value={team}><TeamChannel onOpenConversation={(id) => router.push(`/inbox?open=${encodeKey(id)}`)} /></Team.Provider>

  const filtered = rows.filter(([...FILTERS, ...STAGE_FILTERS].find((item) => item.id === listFilter) || FILTERS[0]).test)
  const shown = rows  // search, quick filters and ordering apply to the full server dataset
  const contactOpen = Boolean((detail || detailLoading) && showContact && folder !== 'assigned')
  // Podium layout: conversation list | conversation | contact sheet, joined into one surface.
  const columns = folder === 'assigned' ? 'lg:grid-cols-[420px_minmax(0,1fr)]'
    : contactOpen ? `lg:grid-cols-[340px_minmax(0,1fr)] ${wideContact ? '2xl:grid-cols-[340px_minmax(0,1fr)_480px]' : '2xl:grid-cols-[340px_minmax(0,1fr)_380px]'}`
    : 'lg:grid-cols-[340px_minmax(0,1fr)]'
  const title = stage ? stageInfo(stage).label : FOLDER_TITLES[folder]
  // Keyboard: J/K or arrows move through the list, E closes or reopens, / searches (not while typing).
  shortcuts.current = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement
    if (event.metaKey || event.ctrlKey || event.altKey || /INPUT|TEXTAREA|SELECT/.test(target.tagName) || target.isContentEditable) return
    if (event.key === '/') { event.preventDefault(); document.getElementById('inbox-search')?.focus(); return }
    if (['j', 'k', 'ArrowDown', 'ArrowUp'].includes(event.key) && shown.length && folder !== 'mentioned' && folder !== 'assigned') {
      event.preventDefault()
      const index = shown.findIndex((row) => row.key === selectedId)
      const next = shown[Math.min(Math.max(index + (event.key === 'j' || event.key === 'ArrowDown' ? 1 : -1), 0), shown.length - 1)]
      if (next && next.key !== selectedId) openConversation(next.key)
      return
    }
    if (event.key === 'e' && detail && canWork) { event.preventDefault(); setClosed(!detail.closed) }
  }
  // Below lg one pane at a time, like Podium's app: the list, or the open conversation with a Back button.
  const reading = Boolean(detail || selectedMention || detailLoading)
  const back = () => { clearSelection(); setSelectedMention(null); log('back to the list') }

  // Three floating cards on the white canvas (list | conversation | contact), as in the RelayDesk inbox concept.
  const card = 'min-h-0 overflow-hidden rounded-2xl border border-[#E9DFFF] bg-white shadow-[0_18px_40px_-34px_rgba(70,35,117,.55)]'
  return <Team.Provider value={team}><div className={`grid h-[calc(100dvh-88px)] gap-3 lg:h-[calc(100vh-150px)] ${columns}`}>
    <section className={`${reading ? 'hidden lg:flex' : 'flex'} ${card} flex-col`}>
      <div className="border-b border-[#F1EBFF] px-3.5 pb-2.5 pt-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h1 className="flex min-w-0 items-center gap-2 truncate text-[17px] font-extrabold tracking-tight text-slate-900">{stage && <StageIcon stage={stage} />}{title}{!loading && folder !== 'mentioned' && <span className="rounded-full bg-[#F1EBFF] px-2 py-0.5 text-[11px] font-bold text-[#5A2BE6]">{listTotal}</span>}</h1>
            {stage && <p className="mt-0.5 truncate text-[12px] text-slate-500" title={STAGE_HINTS[stage]}>{STAGE_HINTS[stage] || `Conversations in ${stageInfo(stage).label}.`}</p>}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {folder !== 'mentioned' && folder !== 'assigned' && <div className="flex rounded-lg bg-[#F4F0FF] p-0.5 text-[12px] font-semibold" role="tablist" aria-label="Open or closed">{[false, true].map((closed) => <button key={String(closed)} type="button" role="tab" aria-selected={closedTab === closed} onClick={() => setClosedTab(closed)}
              className={`h-7 rounded-md px-2.5 transition ${closedTab === closed ? 'bg-white text-[#5A2BE6] shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}>{closed ? 'Closed' : 'Open'}</button>)}</div>}
            <Link href="/voice/browser-test" title="Start a test call" aria-label="Start a test call" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#8B5CF6] to-[#6C3BFF] text-white shadow-[0_8px_18px_-12px_rgba(108,59,255,.9)] transition hover:brightness-110"><Pencil className="h-4 w-4" /></Link>
          </div>
        </div>
        {folder !== 'mentioned' && <>
          <div className="mt-2.5 space-y-1.5">
            <div className="relative min-w-0"><Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" /><input id="inbox-search" type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search conversations..." className="h-9 w-full rounded-xl border border-[#E9DFFF] bg-white pl-8 pr-2 text-[13px] outline-none transition focus:border-[#6C3BFF]" /></div>
            <div className="flex min-w-0 items-center gap-1.5">
              <DayRangeMenu value={range} onChange={setRange} compact className="min-w-0 flex-1" />
              {folder !== 'assigned' && <button type="button" onClick={() => setNewestFirst(!newestFirst)} title={newestFirst ? 'Newest first (tap for oldest first)' : 'Oldest first (tap for newest first)'} aria-label={newestFirst ? 'Sorted newest first' : 'Sorted oldest first'}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#E9DFFF] bg-white text-slate-500 transition hover:border-[#6C3BFF] hover:text-[#5A2BE6]"><ArrowDownUp className={`h-4 w-4 transition ${newestFirst ? '' : 'rotate-180'}`} /></button>}
            </div>
          </div>
          {folder !== 'assigned' && <div className="mt-2 flex items-center gap-1.5">
            <div className="-mx-1 flex min-w-0 flex-1 gap-1 overflow-x-auto px-1" role="tablist" aria-label="Quick filters">{(stage ? STAGE_FILTERS : FILTERS).map((item) => { const count = filterCounts[item.id] || 0; const active = listFilter === item.id; if (!count && item.id !== 'all' && !active && !stage) return null; return <button key={item.id} type="button" role="tab" aria-selected={active} onClick={() => { setListFilter(item.id); log(`filter ${item.id}`) }}
              className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-full px-2.5 text-[12px] font-semibold transition ${active ? 'bg-[#6C3BFF] text-white' : 'bg-[#F4F0FF] text-slate-600 hover:bg-[#EDE6FF] hover:text-[#5A2BE6]'}`}>{item.id === 'live' && count > 0 && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" />}{item.label}<span className={active ? 'text-white/75' : 'text-slate-400'}>{loading ? '' : count}</span></button> })}</div>
          </div>}
        </>}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {loading ? <Loader variant="rows" label="Loading conversations" />
          : folder === 'mentioned' ? (mentions.length ? mentions.map((message) => { const selected = selectedMention?._id === message._id; const unread = !message.read_by?.includes(me); return <button key={message._id} type="button" onClick={() => pickMention(message)} className={`mb-1 flex w-full gap-3 rounded-xl px-3 py-3 text-left transition ${selected ? 'bg-gradient-to-r from-[#F1EBFF] to-[#F8F5FF] shadow-[inset_3px_0_0_#6C3BFF]' : 'hover:bg-[#F8F5FF]'}`}>
            <span className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#8B5CF6] to-[#5A2BE6] text-[13px] font-bold text-white">{initials(message.author_name)}{unread && !selected && <span className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full border-2 border-white bg-[#9747FF]" />}</span>
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline gap-1.5"><span className="truncate text-[15px] font-bold text-slate-900">{message.author_name}</span><span className="shrink-0 text-xs text-slate-400">{ago(message.created_at)}{message.edited_at ? ' · edited' : ''}</span></span>
              <span className="mt-0.5 line-clamp-2 block text-sm text-slate-600">{message.text}</span>
              <span className="mt-1.5 inline-flex items-center gap-1 rounded-md bg-[#F1EBFF] px-2 py-0.5 text-[11px] font-semibold text-[#5A2BE6]">{message.conversation_id ? <><MessageSquare className="h-3 w-3" />On a conversation</> : <><Hash className="h-3 w-3" />Team channel</>}</span>
            </span>
          </button> }) : <Empty text="Nobody has mentioned you yet. When a teammate types @ and your name, it shows up here." />)
          : folder === 'assigned' ? <AssignedList rows={rows} selectedId={selectedId} onOpen={openConversation} onAssign={assignThread} />
          : shown.length ? groupByDay(shown).map((group) => <div key={group.label} className="mb-1">
            <div className="sticky top-0 z-[1] -mx-2 flex items-center gap-2 bg-white/95 px-4 pb-1 pt-1.5 backdrop-blur"><span className="text-[10.5px] font-bold uppercase tracking-[.12em] text-slate-400">{group.label}</span><span className="text-[10.5px] font-semibold text-slate-400">· {group.rows.length}</span><span className="h-px flex-1 bg-[#F4F0FF]" /></div>
            {group.rows.map((row) => <ConversationRow key={row.key} row={row} inStage={Boolean(stage)} selected={selectedId === row.key} canClaim={!canAssign && Boolean(me)} onClaim={() => claim(row.key)} onOpen={() => openConversation(row.key)} />)}
          </div>)
          : <Empty text={range.id !== 'any' ? `No ${closedTab ? 'closed' : 'open'} conversations ${stage ? `moved to ${stageInfo(stage).label}` : 'with activity'} ${range.id === 'date' ? `on ${rangeLabel(range)}` : rangeLabel(range).toLowerCase()}. Pick another day or clear the filter.` : closedTab ? 'No closed conversations here.' : stage ? `No open conversations in ${stageInfo(stage).label}. Change a conversation's status to move it here.` : listFilter !== 'all' ? 'Nothing matches this filter.' : EMPTY_TEXT[folder] || 'No conversations in this folder.'} />}
      </div>
      {!loading && folder !== 'mentioned' && <ListPaging loaded={rows.length} total={listTotal} loading={moreLoading} hasMore={hasMore} noun="conversations" onMore={() => { pagesRef.current += 1; setMoreLoading(true); void loadFolder(true) }} />}
    </section>

    <section className={`${reading ? 'flex' : 'hidden lg:flex'} ${card} min-w-0 flex-col`}>
      {reading && <button type="button" onClick={back} className="flex items-center gap-1 border-b border-[#E9DFFF] px-4 py-2.5 text-left text-sm font-semibold text-[#5A2BE6] lg:hidden"><ChevronRight className="h-4 w-4 rotate-180" />{title}</button>}
      {detailLoading || (loading && !detail && !selectedMention) ? <Loader variant="panel" label="Loading conversation" className="flex-1" />
        : detail ? <ConversationDetail detail={detail} canAssign={canAssign} canWork={canWork} onAssign={assign} onStage={changeStage} onClose={setClosed}
          contactHidden={!contactOpen && folder !== 'assigned'} onToggleContact={() => toggleContact(!showContact)}
          onChanged={() => { openConversation(detail.key, true); if (folder === 'mentioned') loadFolder(true) }} />
        : selectedMention ? <ChannelMention message={selectedMention} onChanged={() => loadFolder(true)} />
        : <Empty text={folder === 'mentioned' ? (mentions.length ? 'Select a mention to read it in context and reply.' : 'No mentions to show.') : rows.length ? 'Select a conversation to see the transcript, assign it, or discuss it with your team.' : 'No conversation to show here. Pick another folder, status or day.'} />}
    </section>

    {contactOpen && (detailLoading || !detail) && <aside className="hidden min-h-0 flex-col overflow-hidden rounded-2xl border border-[#E9DFFF] bg-white shadow-[0_18px_40px_-34px_rgba(70,35,117,.55)] 2xl:flex"><Loader variant="rows" label="Loading contact details" className="p-3" /></aside>}
    {contactOpen && detail && !detailLoading && <ContactPanel detail={detail} editable={canWork} wide={wideContact} onWide={() => setWideContact(!wideContact)} onStage={changeStage} onClose={() => toggleContact(false)} onSaved={() => { openConversation(detail.key, true); loadFolder(true) }} />}
  </div></Team.Provider>
}

const EMPTY_TEXT: Partial<Record<Folder, string>> = {
  assigned: 'Nothing is assigned yet. Open a conversation from Unassigned, then pick a team member in the Assign box at the top right.',
  mine: 'Nothing is assigned to you yet. Open Unassigned and claim a conversation with one click.',
  unassigned: 'Every conversation has an owner.',
  failed: 'No failed calls.',
}

/** Small dropdown used for Filters and sort order in the list header. */
function MenuButton({ icon, label, options, value, onPick }: { icon: React.ReactNode; label: string; options: { id: string; label: string }[]; value: string; onPick: (id: string) => void }) {
  const [open, setOpen] = useState(false)
  return <div className="relative">
    <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex h-9 w-full items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-[13px] font-semibold text-slate-700 transition hover:border-[#6C3BFF]">
      <span className="text-slate-500">{icon}</span><span className="flex-1 truncate text-left">{label}</span><ChevronDown className="h-4 w-4 text-slate-400" />
    </button>
    {open && <>
      <button type="button" aria-label="Close" className="fixed inset-0 z-10 cursor-default" onClick={() => setOpen(false)} />
      <div className="absolute left-0 right-0 top-[40px] z-20 overflow-hidden rounded-xl border border-[#E9DFFF] bg-white py-1 shadow-lg">{options.map((option) => <button key={option.id} type="button" onClick={() => { setOpen(false); onPick(option.id) }} className={`flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] transition hover:bg-[#F8F5FF] ${option.id === value ? 'font-semibold text-[#5A2BE6]' : 'text-slate-700'}`}><span className="flex-1">{option.label}</span>{option.id === value && <Check className="h-4 w-4 text-[#6C3BFF]" />}</button>)}</div>
    </>}
  </div>
}

/** Status pages: All / No owner / New today, each with its number; picking one filters the list. */
function StageFilterBar({ rows, value, loading, onPick }: { rows: Conversation[]; value: ListFilter; loading: boolean; onPick: (id: ListFilter) => void }) {
  return <div role="tablist" aria-label="Filter this status" className="keep-cols mt-3 grid grid-cols-3 gap-1 rounded-xl bg-[#F8F5FF] p-1">
    {STAGE_FILTERS.map((item) => { const active = value === item.id; const count = rows.filter(item.test).length; return <button key={item.id} type="button" role="tab" aria-selected={active} onClick={() => onPick(item.id)}
      className={`rounded-lg px-2 py-1.5 text-center transition ${active ? 'bg-white shadow-[0_6px_16px_-10px_rgba(70,35,117,.6)] ring-1 ring-[#E9DFFF]' : 'hover:bg-white/70'}`}>
      <span className={`block text-lg font-extrabold leading-6 tabular-nums ${active ? 'text-[#5A2BE6]' : 'text-slate-800'}`}>{loading ? '…' : count}</span>
      <span className={`block truncate text-[11px] font-semibold ${active ? 'text-[#5A2BE6]' : 'text-slate-500'}`}>{item.label}</span>
    </button> })}
  </div>
}

/** A conversation in the list: who (name, time, caller line), what (the AI summary), then one quiet line of details
    (live/missed, status or when it moved here, owner, number of calls). */
function ConversationRow({ row, selected, inStage, canClaim, onClaim, onOpen }: { row: Conversation; selected: boolean; inStage?: boolean; canClaim?: boolean; onClaim?: () => void; onOpen: () => void }) {
  const caller = callerLine(row.phone)
  const info = stageInfo(row.stage)
  const claimable = Boolean(canClaim && !row.assigned_to && onClaim)
  return <div className={`group relative mb-0.5 flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2.5 text-left transition ${selected ? 'bg-[#F1EBFF] shadow-[inset_3px_0_0_#6C3BFF]' : 'hover:bg-[#F8F5FF]'}`}>
    <button type="button" onClick={onOpen} aria-current={selected || undefined} className="flex min-w-0 flex-1 gap-2.5 text-left">
      <span className="relative mt-0.5 shrink-0">
        <span className={`flex h-9 w-9 items-center justify-center rounded-full text-[12px] font-bold ${row.failed ? 'bg-[#F1EBFF] text-[#6C3BFF] ring-1 ring-[#E9DFFF]' : 'bg-gradient-to-br from-[#8B5CF6] to-[#5A2BE6] text-white'}`}>{initials(row.name)}</span>
        {row.live && <span title="On a call now" className="absolute -bottom-0.5 -right-0.5 h-3 w-3 animate-pulse rounded-full border-2 border-white bg-[#9747FF]" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2"><span className="truncate text-[14px] font-semibold text-slate-900">{row.name}</span><span className={`shrink-0 text-[11px] ${row.live ? 'font-semibold text-[#6C3BFF]' : 'text-slate-400'}`}>{row.live ? 'Live' : ago(row.last_at)}</span></span>
        {caller && caller !== row.name && <span className="block truncate text-[11.5px] text-slate-400">{caller}</span>}
        <span className={`mt-0.5 line-clamp-2 text-[12.5px] leading-[18px] ${row.live ? 'text-[#5A2BE6]' : 'text-slate-600'}`}>{rowPreview(row)}</span>
        <span className="mt-1.5 flex min-w-0 items-center gap-1 text-[11px]">
          {row.failed && <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#6C3BFF] px-2 py-0.5 font-semibold text-white"><PhoneMissed className="h-3 w-3" />Missed</span>}
          <span title={inStage && row.stage_at ? `In ${info.label} since ${fullDate(row.stage_at)}` : info.label} className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#F4F0FF] px-2 py-0.5 font-semibold text-[#5A2BE6]"><StageIcon stage={row.stage} small />{inStage && row.stage_at ? agoText(row.stage_at) : info.label}</span>
          <span title={row.assigned_to_name ? `Owner: ${row.assigned_to_name}` : 'No owner yet'} className={`inline-flex min-w-0 items-center gap-1 truncate rounded-full px-2 py-0.5 ${row.assigned_to_name ? 'bg-slate-100 text-slate-600' : 'text-slate-400'}`}><UserPlus className="h-3 w-3 shrink-0" /><span className="truncate">{row.assigned_to_name || 'No owner'}</span></span>
          {row.call_count > 1 && <span className="ml-auto shrink-0 text-slate-400">{row.call_count} calls</span>}
        </span>
      </span>
    </button>
    {claimable && <button type="button" onClick={onClaim} className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#6C3BFF] px-2.5 py-1.5 text-[11px] font-bold text-white shadow-sm transition hover:bg-[#5A2BE6]" title="Assign this conversation to yourself"><UserCheck className="h-3.5 w-3.5" />Claim</button>}
  </div>
}

/** Assigned folder: one section per team member (including those with nothing yet), their conversations underneath.
    Admins send conversations from here: "Assign conversation" per member, and Move / Unassign per conversation. */
function AssignedList({ rows, selectedId, onOpen, onAssign }: { rows: Conversation[]; selectedId: string; onOpen: (key: string) => void; onAssign: (key: string, userId: string | null) => Promise<boolean> }) {
  const { members } = useContext(Team)
  const [picking, setPicking] = useState('')  // member id whose "Assign conversation" list is open
  const [liveOnly, setLiveOnly] = useState(false)
  const teamMembers = members.filter((member) => member.assignable)
  const known = new Set(teamMembers.map((member) => member.id))
  const others = rows.filter((row) => row.assigned_to && !known.has(row.assigned_to))  // e.g. someone since deactivated
  const shown = liveOnly ? rows.filter((row) => row.live) : rows
  const groups = [...teamMembers.map((member) => ({ id: member.id, name: member.name, email: member.email, rows: shown.filter((row) => row.assigned_to === member.id) })),
    ...(others.length ? [{ id: 'others', name: 'No longer on the team', email: 'Move these to someone else', rows: others }] : [])]
  const live = rows.filter((row) => row.live).length

  if (!teamMembers.length) return <Empty text="No team members yet. Invite one in Settings → Team, then send them conversations from here." />
  return <div className="space-y-3 p-1">
    <div className="keep-cols grid grid-cols-3 gap-2">
      <SummaryCard label="Assigned" hint="conversations handed out" value={rows.length} active={!liveOnly} onClick={() => setLiveOnly(false)} />
      <SummaryCard label="Team members" hint="who can receive them" value={teamMembers.length} />
      <SummaryCard label="On a call" hint={live ? 'show only these' : 'nobody right now'} value={live} active={liveOnly} onClick={live ? () => setLiveOnly(!liveOnly) : undefined} />
    </div>
    {!rows.length && <p className="rounded-xl border border-dashed border-[#D8C8FF] bg-[#F8F5FF] px-3 py-2.5 text-xs leading-5 text-slate-600">Nothing is assigned yet. Click <b>Assign conversation</b> next to a team member to send them one.</p>}
    {groups.map((group) => <section key={group.id} className="overflow-hidden rounded-2xl border border-[#E9DFFF] bg-white shadow-[0_10px_24px_-22px_rgba(70,35,117,.45)]">
      <header className="flex items-center gap-3 border-b border-[#E9DFFF] bg-gradient-to-r from-[#F8F5FF] to-white px-3.5 py-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#6C3BFF] to-[#5A2BE6] text-xs font-bold text-white ring-2 ring-white">{initials(group.name)}</span>
        <span className="min-w-0 flex-1"><span className="block truncate text-sm font-bold text-slate-900">{group.name}</span><span className="block truncate text-[11px] text-slate-500">{group.rows.length} {group.rows.length === 1 ? 'conversation' : 'conversations'} · {group.email}</span></span>
        {group.id !== 'others' && <button type="button" onClick={() => setPicking(picking === group.id ? '' : group.id)} aria-expanded={picking === group.id} className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#6C3BFF] px-2.5 py-1.5 text-[11px] font-bold text-white shadow-sm transition hover:bg-[#5A2BE6]"><Plus className="h-3.5 w-3.5" />Assign conversation</button>}
      </header>
      {picking === group.id && <UnassignedPicker memberName={group.name} onPick={async (key) => { if (await onAssign(key, group.id)) setPicking('') }} onClose={() => setPicking('')} />}
      {group.rows.length ? <ul className="divide-y divide-[#E9DFFF]">{group.rows.map((row) => <AssignedRow key={row.key} row={row} selected={selectedId === row.key} ownerId={group.id} teamMembers={teamMembers} onOpen={onOpen} onAssign={onAssign} />)}</ul>
        : <p className="px-3.5 py-3 text-xs text-slate-400">{liveOnly ? 'Not on a call right now.' : 'No conversations yet.'}</p>}
    </section>)}
  </div>
}

function SummaryCard({ label, hint, value, active, onClick }: { label: string; hint: string; value: number; active?: boolean; onClick?: () => void }) {
  const body = <><div className="text-[10px] font-bold uppercase tracking-[.12em] text-slate-400">{label}</div><div className="mt-1 text-xl font-extrabold tracking-tight text-[#32136B]">{value}</div><div className="mt-0.5 truncate text-[10px] text-slate-500">{hint}</div></>
  const style = `rounded-xl border px-3 py-2.5 text-left ${active && onClick ? 'border-[#6C3BFF] bg-[#F1EBFF]' : 'border-[#E9DFFF] bg-gradient-to-br from-white to-[#F8F5FF]'}`
  return onClick ? <button type="button" onClick={onClick} className={`${style} transition hover:border-[#A78BFA]`}>{body}</button> : <div className={style}>{body}</div>
}

/** A conversation in someone's list: click to open it, or move it to another team member / back to Unassigned. */
function AssignedRow({ row, selected, ownerId, teamMembers, onOpen, onAssign }: { row: Conversation; selected: boolean; ownerId: string; teamMembers: Member[]; onOpen: (key: string) => void; onAssign: (key: string, userId: string | null) => Promise<boolean> }) {
  const [moving, setMoving] = useState(false)
  const targets = teamMembers.filter((member) => member.id !== ownerId)
  return <li className={`group transition ${selected ? 'bg-[#F1EBFF]' : 'hover:bg-[#F8F5FF]'}`}>
    <div className="flex items-center gap-3 px-3.5 py-2.5">
      <button type="button" onClick={() => onOpen(row.key)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
        <span className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#6C3BFF] to-[#5A2BE6] text-[10px] font-bold text-white">{initials(row.name)}{row.live && <span className="absolute -right-1 -top-1 h-2.5 w-2.5 animate-pulse rounded-full border-2 border-white bg-purple-500" />}</span>
        <span className="min-w-0 flex-1"><span className="flex items-center justify-between gap-2"><span className="truncate text-[13px] font-semibold text-slate-900">{row.name}</span><span className="shrink-0 text-[10px] text-slate-400">{row.live ? 'on a call' : ago(row.last_at)}</span></span><span className="mt-0.5 block truncate text-[11px] italic text-slate-500">{rowPreview(row)}</span></span>
      </button>
      <span className="flex shrink-0 gap-1">
        {targets.length > 0 && <button type="button" onClick={() => setMoving(!moving)} title="Move to another team member" aria-label="Move to another team member" className="flex h-8 w-8 items-center justify-center rounded-md text-slate-400 transition hover:bg-white hover:text-[#6C3BFF]"><ArrowRightLeft className="h-3.5 w-3.5" /></button>}
        <button type="button" onClick={() => onAssign(row.key, null)} title="Move back to Unassigned" className="inline-flex items-center gap-1 rounded-md border border-[#E9DFFF] bg-white px-2 py-1 text-[11px] font-semibold text-slate-600 transition hover:border-[#6C3BFF] hover:text-[#6C3BFF]"><UserMinus className="h-3.5 w-3.5" />Unassign</button>
      </span>
    </div>
    {moving && <div className="flex flex-wrap items-center gap-1.5 px-3.5 pb-2.5 pl-[3.6rem]"><span className="text-[11px] text-slate-500">Move to</span>{targets.map((member) => <button key={member.id} type="button" onClick={async () => { if (await onAssign(row.key, member.id)) setMoving(false) }} className="rounded-full border border-[#D8C8FF] bg-white px-2.5 py-0.5 text-[11px] font-semibold text-[#5A2BE6] hover:border-[#6C3BFF]">{member.name}</button>)}</div>}
  </li>
}

/** "Assign conversation": the unassigned conversations, one click sends one to this team member. */
function UnassignedPicker({ memberName, onPick, onClose }: { memberName: string; onPick: (key: string) => void; onClose: () => void }) {
  const [items, setItems] = useState<Conversation[] | null>(null)
  const [query, setQuery] = useState('')
  const [sending, setSending] = useState('')
  const [pageCount, setPageCount] = useState(1)
  const [total, setTotal] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    log(`loading unassigned conversations to send to ${memberName}`)
    setLoading(true)
    const timer = setTimeout(() => {
      readListWindow<Conversation>(`/api/inbox/conversations?folder=unassigned&search=${encodeURIComponent(query)}`, pageCount, controller.signal)
        .then((result) => { if (!controller.signal.aborted) { setItems(result.data); setTotal(result.total); setHasMore(Boolean(result.next_cursor)) } })
        .catch((error) => { if (!controller.signal.aborted) { log('unassigned load failed', error); toast.error(userFacingError(error)); setItems([]) } })
        .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    }, 200)
    return () => { clearTimeout(timer); controller.abort() }
  }, [memberName, query, pageCount])
  const shown = items || []
  return <div className="border-b border-[#E9DFFF] bg-[#F8F5FF] p-3">
    <div className="flex items-center gap-2"><div className="relative flex-1"><Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" /><input autoFocus aria-label="Find a conversation to send" value={query} onChange={(event) => { setPageCount(1); setQuery(event.target.value) }} placeholder={`Send a conversation to ${memberName}…`} className="h-8 w-full rounded-lg border border-slate-200 bg-white pl-8 text-xs" /></div><button type="button" onClick={onClose} aria-label="Close" className="rounded-md p-1.5 text-slate-400 hover:bg-white"><X className="h-3.5 w-3.5" /></button></div>
    <div className="mt-2 max-h-56 space-y-1 overflow-y-auto">
      {items === null ? <Loader variant="rows" label="Loading unassigned conversations" />
        : shown.length ? shown.map((item) => <button key={item.key} type="button" disabled={Boolean(sending)} onClick={() => { setSending(item.key); onPick(item.key) }} className="flex w-full items-center gap-2.5 rounded-lg border border-transparent bg-white px-2.5 py-2 text-left transition hover:border-[#D8C8FF] disabled:opacity-60">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#6C3BFF] to-[#5A2BE6] text-[9px] font-bold text-white">{initials(item.name)}</span>
          <span className="min-w-0 flex-1"><span className="block truncate text-xs font-semibold text-slate-900">{item.name}</span><span className="block truncate text-[10px] text-slate-500">{item.preview || item.phone}</span></span>
          {sending === item.key ? <Spinner size="sm" /> : <span className="shrink-0 text-[11px] font-bold text-[#6C3BFF]">Send →</span>}
        </button>)
        : <p className="py-3 text-xs text-slate-500">{query ? 'No match.' : 'Every conversation is already assigned.'}</p>}
    </div>
    {items !== null && <ListPaging loaded={items.length} total={total} hasMore={hasMore} loading={loading} onMore={() => setPageCount((count) => count + 1)} noun="conversations" />}
  </div>
}

function Empty({ text }: { text: string }) {
  return <div className="flex flex-1 flex-col items-center justify-center px-6 py-12 text-center"><span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-[#F1EBFF] to-[#F1EBFF] text-[#6C3BFF] shadow-[0_14px_28px_-20px_rgba(95,52,126,.8)]"><MessageSquare className="h-6 w-6" /></span><p className="mt-4 max-w-xs text-sm leading-6 text-slate-500">{text}</p></div>
}


type TimelineItem = { at: Date; kind: 'call'; call: CallEntry; latest: boolean } | { at: Date; kind: 'sms'; message: SmsMessage } | { at: Date; kind: 'note'; message: TeamMessage } | { at: Date; kind: 'event'; event: ThreadEvent }

/** Middle pane, Podium style: header with the caller and chips, one timeline (calls, team notes, events) with day separators, then the composer. */
function ConversationDetail({ detail, canAssign, canWork, onAssign, onStage, onClose, contactHidden, onToggleContact, onChanged }: { detail: Detail; canAssign: boolean; canWork: boolean; onAssign: (userId: string | null) => void; onStage: (stage: string) => void; onClose: (closed: boolean) => void; contactHidden: boolean; onToggleContact: () => void; onChanged: () => void }) {
  const { members, me } = useContext(Team)
  const [menu, setMenu] = useState(false)
  const [smsMessages, setSmsMessages] = useState<SmsMessage[]>([])
  const [smsBody, setSmsBody] = useState('')
  const [smsLoading, setSmsLoading] = useState(false)
  const [smsSending, setSmsSending] = useState(false)
  const [smsUploading, setSmsUploading] = useState(false)
  const [smsAttachments, setSmsAttachments] = useState<SmsAttachment[]>([])
  const [smsError, setSmsError] = useState('')
  const bottom = useRef<HTMLDivElement>(null)
  const latestCall = detail.calls[detail.calls.length - 1]?.id
  const leadId = detail.profile?.lead_id
  const contactPhone = detail.profile?.phone || detail.phone
  const canText = Boolean(leadId && isPhoneNumber(contactPhone) && canWork)

  const loadSms = useCallback(async () => {
    if (!leadId) { setSmsMessages([]); return }
    setSmsLoading(true); setSmsError('')
    try {
      const result = await api<{ success: boolean; data?: SmsMessage[] }>(`/api/leads/${leadId}/sms`)
      setSmsMessages(result.data || [])
    } catch (error) {
      setSmsError(userFacingError(error))
    } finally { setSmsLoading(false) }
  }, [leadId])

  useEffect(() => { loadSms() }, [loadSms])
  useEffect(() => {
    const refreshSms = () => loadSms()
    window.addEventListener('inbox:refresh', refreshSms)
    const stopPolling = pollVisible(refreshSms, 5000)
    return () => { window.removeEventListener('inbox:refresh', refreshSms); stopPolling() }
  }, [loadSms])

  const sendSms = async () => {
    const body = smsBody.trim()
    if (!leadId || (!body && !smsAttachments.length) || smsSending || !canText) return
    setSmsSending(true)
    try {
      await api(`/api/leads/${leadId}/sms`, { method: 'POST', body: JSON.stringify({ body, media_urls: smsAttachments.map((item) => item.url), media_names: smsAttachments.map((item) => item.name) }) })
      setSmsBody('')
      setSmsAttachments([])
      await loadSms()
      onChanged()
      toast.success(`SMS sent to ${detail.name}`)
    } catch (error) {
      toast.error(userFacingError(error))
    } finally { setSmsSending(false) }
  }

  const uploadSmsMedia = async (file: File) => {
    if (!leadId || !canText || smsUploading) return
    if (file.size > 5 * 1024 * 1024) { toast.error('Attachments must be 5 MB or smaller'); return }
    if (file.type === 'application/pdf' && file.size > 600 * 1024) toast('PDFs over 600 KB may be rejected by the recipient carrier', { icon: '⚠️' })
    setSmsUploading(true)
    try {
      const form = new FormData()
      form.append('file', file)
      const result = await api<{ success: boolean; data: { url: string; name: string; content_type?: string } }>(`/api/leads/${leadId}/sms-media`, { method: 'POST', body: form })
      setSmsAttachments((current) => current.length >= 4 ? current : [...current, { url: result.data.url, name: result.data.name, content_type: result.data.content_type }])
    } catch (error) {
      toast.error(userFacingError(error))
    } finally { setSmsUploading(false) }
  }

  const saveSmsPhone = async (phone: string) => {
    if (!leadId || !phone.trim() || !canWork) return
    try {
      await api(`/api/inbox/conversations/${encodeKey(detail.key)}/profile`, { method: 'PUT', body: JSON.stringify({ phone: phone.trim() }) })
      onChanged()
      toast.success('Mobile number saved')
    } catch (error) {
      toast.error(userFacingError(error))
    }
  }
  const items: TimelineItem[] = [
    ...detail.calls.map((call) => ({ at: asDate(call.at) || new Date(0), kind: 'call' as const, call, latest: call.id === latestCall })),
    ...smsMessages.map((message) => ({ at: asDate(message.created_at) || new Date(0), kind: 'sms' as const, message })),
    ...detail.discussion.map((message) => ({ at: asDate(message.created_at) || new Date(0), kind: 'note' as const, message })),
    ...(detail.events || []).map((event) => ({ at: asDate(event.at) || new Date(0), kind: 'event' as const, event })),
  ].sort((a, b) => a.at.getTime() - b.at.getTime())
  const size = items.length + detail.calls.reduce((total, call) => total + call.messages.length, 0)
  // Jump to the newest item when the thread opens and whenever something is added (live lines, notes, events).
  useEffect(() => { bottom.current?.scrollIntoView({ block: 'end' }) }, [detail.key, size])
  // Updates in a row on the same day ("moved to Outreach", "assigned to …") are one run, folded to the latest.
  const entries: (Exclude<TimelineItem, { kind: 'event' }> | { at: Date; kind: 'events'; events: ThreadEvent[] })[] = []
  items.forEach((item) => {
    const previous = entries[entries.length - 1]
    if (item.kind !== 'event') entries.push(item)
    else if (previous?.kind === 'events' && previous.at.toDateString() === item.at.toDateString()) previous.events.push(item.event)
    else entries.push({ at: item.at, kind: 'events', events: [item.event] })
  })
  let lastDay = ''
  const last = detail.calls[detail.calls.length - 1]
  const latestDay = items.length ? items[items.length - 1].at.toDateString() : ''
  const [whyOpen, setWhyOpen] = useState(false)
  const [detailsOpen, setDetailsOpen] = useState(false)
  useEffect(() => { setDetailsOpen(false); setWhyOpen(false) }, [detail.key])
  const iconButton = 'flex h-9 w-9 items-center justify-center rounded-xl border border-[#E9DFFF] bg-white text-[#6C3BFF] transition hover:border-[#6C3BFF] hover:bg-[#F8F5FF]'
  const chip = 'inline-flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border border-[#E9DFFF] bg-[#F8F5FF] px-3 text-[13px] font-medium text-slate-600'
  return <>
    <div className="border-b border-[#F1EBFF] px-4 pb-2.5 pt-3 sm:px-5">
      <div className="flex items-center justify-between gap-3">
        <button type="button" onClick={onToggleContact} title="Contact details" className="flex min-w-0 items-center gap-3 rounded-xl py-0.5 pr-2 text-left transition hover:bg-[#F8F5FF]">
          <span className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#8B5CF6] to-[#5A2BE6] text-[13px] font-bold text-white shadow-[0_8px_18px_-12px_rgba(108,59,255,.9)]">{initials(detail.name)}{detail.live && <span className="absolute bottom-0 right-0 h-3 w-3 animate-pulse rounded-full border-2 border-white bg-[#9747FF]" />}</span>
          <span className="min-w-0">
            <span className="flex items-center gap-2"><span className="truncate text-[17px] font-extrabold tracking-tight text-slate-900">{detail.name}</span>{detail.live && <span className="premium-badge live shrink-0"><Radio className="h-3 w-3" />Live now</span>}{detail.closed && <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-500"><Check className="h-3 w-3" />Closed</span>}</span>
            {detail.phone && <span className="block truncate text-[12px] text-slate-500">{callerLine(detail.phone)}</span>}
          </span>
        </button>
        <div className="relative flex shrink-0 items-center gap-1.5">
          <Link href="/voice/browser-test" title="Start a test call" aria-label="Start a test call" className={`${iconButton} hidden sm:flex`}><PhoneCall className="h-4 w-4" /></Link>
          {canWork && <button type="button" onClick={() => onClose(!detail.closed)} title={detail.closed ? 'Reopen (E)' : 'Close (E)'} className={`inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-sm font-semibold transition ${detail.closed ? 'border border-[#D8C8FF] bg-white text-[#5A2BE6] hover:border-[#6C3BFF]' : 'bg-gradient-to-r from-[#8B5CF6] to-[#6C3BFF] text-white shadow-[0_10px_20px_-12px_rgba(108,59,255,.9)] hover:brightness-110'}`}>{detail.closed ? <RotateCcw className="h-4 w-4" /> : <Check className="h-4 w-4" />}<span className="hidden sm:inline">{detail.closed ? 'Reopen' : 'Close'}</span></button>}
          {contactHidden && <button type="button" onClick={onToggleContact} title="Show contact details" aria-label="Show contact details" className={`${iconButton} hidden 2xl:flex`}><PanelRightOpen className="h-4 w-4" /></button>}
          <button type="button" onClick={() => setMenu(!menu)} aria-label="More actions" aria-expanded={menu} className={iconButton}><MoreVertical className="h-4 w-4" /></button>
          {menu && <>
            <button type="button" aria-label="Close menu" className="fixed inset-0 z-10 cursor-default" onClick={() => setMenu(false)} />
            <div className="absolute right-0 top-11 z-20 w-56 overflow-hidden rounded-xl border border-[#E9DFFF] bg-white py-1 shadow-lg">
              <MenuItem disabled={!canWork} icon={detail.closed ? <RotateCcw className="h-4 w-4" /> : <Check className="h-4 w-4" />} label={detail.closed ? 'Reopen conversation' : 'Close conversation'} onClick={() => { setMenu(false); onClose(!detail.closed) }} />
              {isPhoneNumber(detail.phone) && <MenuItem icon={<Copy className="h-4 w-4" />} label="Copy phone number" onClick={() => { setMenu(false); copy(detail.phone || '', 'Phone number') }} />}
              <MenuItem icon={<PanelRightOpen className="h-4 w-4" />} label={contactHidden ? 'Show contact details' : 'Hide contact details'} onClick={() => { setMenu(false); onToggleContact() }} />
              {!canWork && <p className="border-t border-slate-100 px-3 py-2 text-[11px] leading-4 text-slate-400">Only an admin or the assigned team member can close it or change its status.</p>}
            </div>
          </>}
        </div>
      </div>
      <button type="button" onClick={() => setDetailsOpen(!detailsOpen)} aria-expanded={detailsOpen} aria-controls={detailsOpen ? 'conversation-details-panel' : undefined}
        className="mt-3 flex w-full items-center gap-2 rounded-lg border border-[#E9DFFF] bg-white px-3 py-2 text-left text-xs font-semibold text-slate-700 transition hover:border-[#C9B4FF] hover:bg-[#FBFAFF]">
        <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-[#6C3BFF]" />
        <span className="flex-1">Conversation details</span>
        <span className="text-[10px] font-medium text-slate-400">{detailsOpen ? 'Hide' : 'Show'}</span>
        {detailsOpen ? <ChevronUp className="h-4 w-4 shrink-0 text-slate-400" /> : <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />}
      </button>
      {detailsOpen && <div id="conversation-details-panel" className="mt-2 space-y-2">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div className="min-w-0">
            <span className="mb-1 block text-[10.5px] font-bold uppercase tracking-[.1em] text-slate-500">Owner</span>
            {canAssign ? <AssignChip detail={detail} members={members} onAssign={onAssign} />
              : detail.assigned_to ? <span className="inline-flex h-10 min-w-0 w-full items-center gap-2 rounded-lg border border-[#E9DFFF] bg-white px-3 text-sm text-slate-600"><UserPlus className="h-4 w-4 shrink-0 text-slate-500" /><span className="truncate">{detail.assigned_to === me ? 'Assigned to you' : detail.assigned_to_name || 'Assigned'}</span></span>
              : <button type="button" onClick={() => onAssign(me)} disabled={!me} title={me ? undefined : 'Still loading your account'} className="inline-flex h-10 min-w-0 w-full items-center gap-2 rounded-lg border border-[#E9DFFF] bg-white px-3 text-sm font-semibold text-slate-700 transition hover:border-[#6C3BFF] hover:bg-[#F8F5FF] disabled:opacity-50"><UserCheck className="h-4 w-4 shrink-0 text-slate-500" /><span className="truncate">Assign to me</span></button>}
          </div>
          <div className="min-w-0">
            <span className="mb-1 block text-[10.5px] font-bold uppercase tracking-[.1em] text-slate-500">Lead status</span>
            <StagePicker stage={detail.stage} editable={canWork} onChange={onStage} compact size="regular" />
          </div>
        </div>
        {(last || detail.calls.length > 1) && <div className="flex flex-wrap items-center gap-1.5">
          {last && <span className={chip} title="Latest call"><Clock className="h-4 w-4 shrink-0 text-[#6C3BFF]" /><span className="text-slate-500">Last call</span><span className="font-semibold text-slate-800">{last.live ? 'In progress' : last.duration ? duration(last.duration) : '—'}</span><span className="text-slate-500">· {agoText(last.at)}</span></span>}
          {detail.calls.length > 1 && <span className={chip} title={`First call ${fullDate(detail.calls[0].at)}`}><PhoneIncoming className="h-4 w-4 shrink-0 text-[#6C3BFF]" />{detail.calls.length} calls</span>}
          {last && <span className={chip} title="Call provider"><Bot className="h-4 w-4 shrink-0 text-[#6C3BFF]" /><span className="text-slate-500">Via</span><span className="font-semibold text-slate-800">{providerLabel(last.provider)}</span></span>}
        </div>}
        {detail.stage_reason && <button type="button" onClick={() => setWhyOpen(!whyOpen)} aria-expanded={whyOpen}
          className="flex w-full items-start gap-2 rounded-lg bg-gradient-to-r from-[#F8F5FF] to-transparent px-2.5 py-1.5 text-left text-[12.5px] leading-5 text-slate-600 transition hover:from-[#F1EBFF]">
          <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#8B5CF6]" />
          <span className={`min-w-0 flex-1 ${whyOpen ? '' : 'truncate'}`}><span className="font-semibold text-[#5A2BE6]">Why {stageInfo(detail.stage).label}: </span>{detail.stage_reason}{whyOpen && <span className="text-slate-400"> · {detail.stage_by_name || 'AI assistant'}{detail.stage_at ? `, ${agoText(detail.stage_at)}` : ''}</span>}</span>
          {whyOpen ? <ChevronUp className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" /> : <ChevronDown className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />}
        </button>}
      </div>}
    </div>

    <div className="min-h-0 flex-1 overflow-y-auto bg-[#FBFAFF] px-3 py-4 sm:px-5">
      <CallbackEditor key={detail.key} id={detail.key} callback={detail.callback} editable={canWork} refresh={onChanged} />
      <SummaryBanner detail={detail} />
      <div className="mb-3 text-center text-[11px] text-slate-400">Conversation started {fullDate(detail.calls[0]?.at)}</div>
      <div className="space-y-3">
        {entries.map((item, index) => {
          const day = item.at.toDateString()
          const separator = day !== lastDay && item.at.getTime() > 0 ? <DaySummary key={`day-${index}`} label={dayLabel(item.at)} calls={detail.calls.filter((call) => asDate(call.at)?.toDateString() === day)} startOpen={day === latestDay} /> : null
          lastDay = day
          const body = item.kind === 'call' ? <CallCard key={item.call.id} call={item.call} name={detail.name} defaultOpen={item.call.live} />
            : item.kind === 'sms' ? <SmsCard key={item.message._id || `${item.message.created_at}-${item.message.body}`} message={item.message} />
            : item.kind === 'note' ? <NoteItem key={item.message._id} message={item.message} onChanged={onChanged} />
            : <EventRun key={`events-${index}`} events={item.events} />
          return <div key={`item-${index}`}>{separator}{body}</div>
        })}
      </div>
      <div ref={bottom} />
    </div>

    <div className="border-t border-[#F1EBFF] bg-white px-3 pb-3 pt-2.5 sm:px-5">
      {leadId && <SmsComposer phone={contactPhone} body={smsBody} attachments={smsAttachments} onBodyChange={setSmsBody} onSend={sendSms} onPhoneSave={saveSmsPhone} onPickMedia={uploadSmsMedia} onRemoveMedia={(url) => setSmsAttachments((current) => current.filter((item) => item.url !== url))} loading={smsLoading} sending={smsSending} uploading={smsUploading} error={smsError} canText={canText} canWork={canWork} />}
      <Composer id="inbox-note" conversationId={detail.key} placeholder="Note for the team…" onDone={onChanged}
        onSendAndClose={canWork && !detail.closed ? () => onClose(true) : undefined} boxed />
    </div>
  </>
}

/** Shown only while a call is live: the transcript below is updating. Summaries are not repeated here: each one
    appears once, in that day's Day summary in the timeline (they used to show three times: here, in the Day summary
    and inside the call card). */
function SummaryBanner({ detail }: { detail: Detail }) {
  const live = detail.calls.find((call) => call.live)
  if (!live) return null
  return <div className="mb-5 flex items-center gap-3 rounded-2xl border border-[#E9DFFF] bg-gradient-to-br from-[#F1EBFF] via-[#F8F5FF] to-white p-4">
    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-[#8B5CF6] to-[#6C3BFF] text-white"><Radio className="h-4 w-4 animate-pulse" /></span>
    <div className="min-w-0"><div className="text-sm font-bold text-slate-900">Call in progress</div><div className="text-[13px] text-slate-600">Started {clock(live.at)} with {providerLabel(live.provider)}. The transcript below updates as they talk.</div></div>
  </div>
}

/** An outbound text sits in the same thread as calls, so the next action is always visible in context. */
function SmsCard({ message }: { message: SmsMessage }) {
  const inbound = message.direction === 'inbound'
  const attachments = message.media_attachments || (message.media_urls || []).map((url, index) => ({ url, name: message.media_names?.[index] || url.split('/').pop() || 'Attachment' }))
  return <div className={`flex ${inbound ? 'justify-start' : 'justify-end'}`}>
    <div className={`max-w-[82%] rounded-2xl px-3.5 py-2.5 shadow-[0_8px_18px_-12px_rgba(108,59,255,.55)] ${inbound ? 'rounded-bl-md border border-slate-200 bg-white text-slate-800' : 'rounded-br-md bg-[#6C3BFF] text-white'}`}>
      {attachments.length ? <div className="mb-2 grid max-w-[280px] gap-1.5">{attachments.map((attachment) => { const displayUrl = localMediaUrl(attachment.url); return <a key={attachment.url} href={displayUrl} target="_blank" rel="noreferrer" className="overflow-hidden rounded-xl border border-[#E9DFFF] bg-[#F8F5FF]">{isImageMedia(attachment.url) ? <img src={displayUrl} alt={attachment.name} loading="lazy" className="max-h-56 w-full object-cover" /> : <span className={`flex items-center gap-2 px-3 py-2 text-[11px] font-semibold ${inbound ? 'text-slate-600' : 'text-white/90'}`}><Paperclip className="h-3.5 w-3.5 shrink-0" /><span className="truncate" title={attachment.name}>{attachment.name}</span></span>}</a> })}</div> : null}
      {message.body ? <p className="whitespace-pre-wrap break-words text-[13.5px] leading-[1.45]">{message.body}</p> : null}
      <div className={`mt-1.5 flex items-center justify-end gap-2 text-[10.5px] ${inbound ? 'text-slate-400' : 'text-white/70'}`}><span>{message.channel==='whatsapp'?'WhatsApp':'SMS'} · {inbound ? 'Customer' : message.automated?'Booking assistant':'You'}</span>{!inbound && !message.automated && <SmsStatus status={message.status} />}{message.created_at && <span>{clock(message.created_at)}</span>}</div>
    </div>
  </div>
}

function SmsStatus({ status }: { status?: string }) {
  const value = String(status || 'queued').toLowerCase()
  if (['failed', 'undelivered', 'canceled'].includes(value)) return <span className="inline-flex items-center gap-1 text-white" title="Message was not delivered"><AlertCircle className="h-3 w-3" />Failed</span>
  if (value === 'delivered') return <span className="inline-flex items-center gap-1 text-white/80" title="Delivered to the recipient’s phone network"><CheckCheck className="h-3.5 w-3.5" />Delivered</span>
  if (['sent', 'accepted'].includes(value)) return <span className="inline-flex items-center gap-1 text-white/80" title="Accepted by the SMS provider"><CheckCheck className="h-3.5 w-3.5" />Sent</span>
  return <span className="inline-flex items-center gap-1 text-white/70" title="Waiting for the SMS provider"><Check className="h-3.5 w-3.5" />Sending</span>
}

/** The customer reply box sits directly in the chat composer area; the locked note box below is for teammates. */
function SmsComposer({ phone, body, attachments, onBodyChange, onSend, onPhoneSave, onPickMedia, onRemoveMedia, loading, sending, uploading, error, canText, canWork }: { phone?: string; body: string; attachments: SmsAttachment[]; onBodyChange: (value: string) => void; onSend: () => void; onPhoneSave: (phone: string) => void; onPickMedia: (file: File) => void; onRemoveMedia: (url: string) => void; loading: boolean; sending: boolean; uploading: boolean; error: string; canText: boolean; canWork: boolean }) {
  const disabled = !canText || sending
  const hasSmsNumber = Boolean(phone && isPhoneNumber(phone))
  const placeholder = canText ? 'Write a message…' : hasSmsNumber && !canWork ? 'Only the assigned owner can reply' : 'Save a mobile number to start messaging'
  const [phoneDraft, setPhoneDraft] = useState(hasSmsNumber ? phone : '')
  const [savingPhone, setSavingPhone] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  useEffect(() => { setPhoneDraft(hasSmsNumber ? phone : '') }, [hasSmsNumber, phone])
  const savePhone = async () => {
    if (!phoneDraft?.trim() || savingPhone || !canWork) return
    setSavingPhone(true)
    try { await onPhoneSave(phoneDraft.trim()) } finally { setSavingPhone(false) }
  }
  return <div className="mb-2.5">
    {error ? <p className="mb-1.5 rounded-lg bg-[#F1EBFF] px-2.5 py-2 text-[11px] leading-4 text-[#5A2BE6]">{error}</p> : null}
    {loading ? <p className="mb-1.5 flex items-center gap-1.5 px-1 text-[11px] text-slate-400"><Spinner size="sm" />Loading conversation…</p> : null}
    {!hasSmsNumber && canWork && <div className="mb-1.5 flex items-center gap-2 rounded-xl border border-[#E9DFFF] bg-white p-1.5"><input aria-label="Mobile number" value={phoneDraft || ''} onChange={(event) => setPhoneDraft(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); savePhone() } }} placeholder="Mobile number, e.g. +61 4xx xxx xxx" className="h-8 min-h-0 flex-1 rounded-lg border-0 bg-transparent px-2 text-sm text-slate-800 outline-none placeholder:text-slate-400" /><button type="button" onClick={savePhone} disabled={!phoneDraft?.trim() || savingPhone} title={!phoneDraft?.trim() ? 'Type a mobile number first' : undefined} className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-[#F1EBFF] px-2.5 text-xs font-bold text-[#5A2BE6] transition hover:bg-[#E9DFFF] disabled:cursor-not-allowed disabled:opacity-40">{savingPhone ? <Spinner size="sm" /> : null}Save number</button></div>}
    {attachments.length > 0 && <div className="mb-1.5 flex flex-wrap gap-1.5 px-1">{attachments.map((attachment) => { const displayUrl = localMediaUrl(attachment.url); return <div key={attachment.url} className="group relative h-14 w-20 overflow-hidden rounded-lg border border-[#D8C8FF] bg-[#F8F5FF]">{isImageMedia(attachment.url) ? <img src={displayUrl} alt={attachment.name} className="h-full w-full object-cover" /> : <span className="flex h-full items-center justify-center px-1 text-center text-[9px] font-bold text-slate-500">{attachment.name}</span>}<button type="button" onClick={() => onRemoveMedia(attachment.url)} aria-label={`Remove ${attachment.name}`} className="absolute right-0.5 top-0.5 hidden h-5 w-5 items-center justify-center rounded-full bg-slate-900/70 text-white group-hover:flex"><X className="h-3 w-3" /></button></div> })}</div>}
    <div className="flex items-end gap-2 rounded-2xl border border-[#D8C8FF] bg-[#FCFBFF] py-1.5 pl-2 pr-1.5 transition focus-within:border-[#6C3BFF] focus-within:shadow-[0_0_0_3px_rgba(108,59,255,.12)]">
      <span className="mb-1.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#F1EBFF] text-[#6C3BFF]" title={phone ? `Reply to ${callerLine(phone)}` : 'No phone number on file'}><MessageSquare className="h-3.5 w-3.5" /></span>
      <textarea aria-label={placeholder} value={body} onChange={(event) => onBodyChange(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); onSend() } }} maxLength={1600} rows={1} placeholder={placeholder} disabled={disabled} className="block min-h-[38px] flex-1 resize-none rounded-none border-0 bg-transparent px-1 py-2 text-sm leading-5 text-slate-800 shadow-none outline-none placeholder:text-slate-400 focus:shadow-none disabled:cursor-not-allowed disabled:bg-transparent" />
      <span className="mb-1 hidden text-[10px] tabular-nums text-slate-400 sm:block">{body.length}/1600</span>
      <button type="button" onClick={() => fileInput.current?.click()} disabled={disabled || uploading || attachments.length >= 4} aria-label="Attach image or file" title="Attach image or file" className="mb-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[#6C3BFF] transition hover:bg-[#F1EBFF] disabled:cursor-not-allowed disabled:opacity-40"><Paperclip className="h-4 w-4" /></button>
      <input ref={fileInput} type="file" accept="image/*,audio/*,video/*,application/pdf" multiple className="hidden" disabled={disabled || uploading || attachments.length >= 4} onChange={(event) => { Array.from(event.target.files || []).slice(0, 4 - attachments.length).forEach(onPickMedia); event.currentTarget.value = '' }} />
      <button type="button" onClick={onSend} disabled={disabled || (!body.trim() && !attachments.length)} aria-label="Send message" title="Send message" className="mb-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#8B5CF6] to-[#6C3BFF] text-white shadow-[0_8px_18px_-10px_rgba(108,59,255,.9)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40">{sending ? <Spinner size="sm" /> : <Send className="h-3.5 w-3.5" />}</button>
    </div>
    <div className="mt-1.5 flex items-center justify-between gap-3 px-1 text-[10.5px] text-slate-400"><span title="RelayDesk accepts up to 5 MB, but SMS/MMS carrier limits vary. Images are the most reliable media type.">{hasSmsNumber ? `${callerLine(phone!)} · Max upload 5 MB · Images work best · PDFs may fail by carrier` : canWork ? 'Add a mobile number to start messaging' : 'Only the assigned owner can add a number or reply'}</span><span className="hidden sm:inline">1:1 chat</span></div>
  </div>
}

function CallFact({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return <div className="flex min-w-0 items-center gap-2.5 bg-white px-3 py-2.5"><span className="shrink-0 text-[#8B5CF6]">{icon}</span><span className="min-w-0"><dt className="text-[11px] font-medium text-slate-400">{label}</dt><dd className="truncate text-[13px] font-semibold text-slate-800" title={value}>{value}</dd></span></div>
}

function MenuItem({ icon, label, onClick, disabled }: { icon: React.ReactNode; label: string; onClick: () => void; disabled?: boolean }) {
  return <button type="button" disabled={disabled} onClick={onClick} className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm text-slate-700 transition hover:bg-[#F8F5FF] disabled:cursor-not-allowed disabled:opacity-40"><span className="text-slate-500">{icon}</span>{label}</button>
}

function DaySeparator({ label, detail }: { label: string; detail?: string }) {
  return <div className="sticky top-0 z-[1] my-3 flex justify-center"><span className="rounded-full bg-white/95 px-3 py-1 text-[11px] shadow-[0_2px_10px_-4px_rgba(70,35,117,.35)] ring-1 ring-[#EEE8FF] backdrop-blur"><span className="font-bold uppercase tracking-[.1em] text-slate-500">{label}</span>{detail && <span className="font-medium text-slate-400"> · {detail}</span>}</span></div>
}

/** Day marker in a conversation: the date and that day's call totals (each call shows its own summary). */
function DaySummary({ label, calls }: { label: string; calls: CallEntry[]; startOpen?: boolean }) {
  const talk = calls.reduce((total, call) => total + (call.duration || 0), 0)
  const missed = calls.filter((call) => call.failed).length
  const totals = calls.length ? [`${calls.length} call${calls.length === 1 ? '' : 's'}`, talk ? `${duration(talk)} talking` : '', missed ? `${missed} missed` : ''].filter(Boolean).join(' · ') : ''
  return <DaySeparator label={label} detail={totals} />
}

/** Several updates in a row: the latest one, with the earlier ones a tap away. */
function EventRun({ events }: { events: ThreadEvent[] }) {
  const [open, setOpen] = useState(false)
  if (events.length <= 2 || open) return <div className="space-y-1.5">{events.map((event, index) => <EventLine key={index} event={event} />)}{open && <div className="flex justify-center"><button type="button" onClick={() => setOpen(false)} className="text-[11px] font-semibold text-[#6C3BFF] hover:underline">Fold updates</button></div>}</div>
  return <div className="space-y-1.5">
    <div className="flex justify-center"><button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold text-[#6C3BFF] transition hover:bg-[#F4F0FF]"><ChevronUp className="h-3 w-3" />{events.length - 1} earlier updates</button></div>
    <EventLine event={events[events.length - 1]} />
  </div>
}

/** "Conversation closed by …", "… moved it to Outreach": one small centred line (full text on hover). */
function EventLine({ event }: { event: ThreadEvent }) {
  // A status change: "Moved to Outreach", who did it, and the reason underneath (older events carry it in the text).
  const stage = event.type === 'stage'
  const label = event.to_label || (stage ? /changed the status to ([^:]+)/.exec(event.text)?.[1] : '')
  const reason = event.reason || (stage && event.text.includes(': ') ? event.text.slice(event.text.indexOf(': ') + 2) : '')
  const by = event.by_name || (stage ? event.text.split(' changed the status')[0] : '')
  const Icon = event.type === 'assigned' ? UserPlus : event.type === 'unassigned' ? UserMinus : event.type === 'closed' ? Check : event.type === 'reopened' ? RotateCcw : event.type === 'profile' ? Pencil : Sparkles
  return <div className="flex justify-center px-2">
    <div title={`${event.text} · ${fullDate(event.at)}`} className="flex max-w-full items-start gap-2 rounded-xl bg-white/70 px-3 py-1.5 ring-1 ring-[#EEE8FF]">
      <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#F1EBFF] text-[#6C3BFF]">{stage && event.to ? <StageIcon stage={event.to} small /> : <Icon className="h-3 w-3" />}</span>
      <span className="min-w-0 text-[12px] leading-[18px]">
        {stage && label ? <span className="text-slate-600">Moved to <b className="font-semibold text-[#5A2BE6]">{label}</b>{by && <span className="text-slate-400"> · by {by}</span>}</span>
          : <span className="text-slate-600">{event.text}</span>}
        <span className="text-slate-400"> · {clock(event.at)}</span>
        {reason && <span className="block truncate text-[11.5px] text-slate-400">{reason}</span>}
      </span>
    </div>
  </div>
}

/** Admin control: hand the thread to a teammate. Owners and admins are not offered; they assign rather than receive. */
function AssignChip({ detail, members, onAssign }: { detail: Detail; members: Member[]; onAssign: (userId: string | null) => void }) {
  const teammates = members.filter((member) => member.assignable)
  if (!teammates.length) return <span className="inline-flex h-10 min-w-0 items-center gap-2 rounded-lg border border-dashed border-slate-300 px-3 text-sm text-slate-500"><UserPlus className="h-4 w-4 shrink-0" />Invite a teammate to assign</span>
  const ownerMissing = Boolean(detail.assigned_to && !teammates.some((member) => member.id === detail.assigned_to))
  const options = [
    { value: '', label: 'Unassigned' },
    ...(ownerMissing ? [{ value: detail.assigned_to!, label: detail.assigned_to_name || 'Former member', disabled: true }] : []),
    ...teammates.map((member) => ({ value: member.id, label: member.name })),
  ]
  return <DropdownSelect value={detail.assigned_to || ''} options={options} onChange={(ownerId) => onAssign(ownerId || null)} ariaLabel="Assign conversation"
    icon={<UserCheck className="h-4 w-4 text-slate-500" />} size="regular" className="w-full" menuMinWidth={240} />
}

/** Status icon (Lucide line icon — the design system does not use emoji as icons). */
function StageIcon({ stage, small, light }: { stage?: string; small?: boolean; light?: boolean }) {
  const Icon = stageInfo(stage).icon
  return <Icon aria-hidden="true" className={`${small ? 'h-3 w-3' : 'h-4 w-4'} shrink-0 ${light ? 'text-white' : 'text-[#6C3BFF]'}`} />
}

/** Podium-style status: a dropdown of the pipeline stages; the full version adds the progress steps underneath. */
function StagePicker({ stage, byName, editable, onChange, compact, size }: { stage?: string; byName?: string; editable: boolean; onChange: (stage: string) => void; compact?: boolean; size?: 'compact' | 'regular' }) {
  const current = stageInfo(stage)
  const position = STAGES.findIndex((item) => item.id === current.id)
  const options = STAGES.map((item) => ({ value: item.id, label: item.label, icon: <StageIcon stage={item.id} /> }))
  const controlSize = size || (compact ? 'compact' : 'regular')
  return <div className={controlSize === 'regular' ? 'min-w-0' : 'shrink-0'}>
    <DropdownSelect value={current.id} options={options} onChange={onChange} ariaLabel="Conversation status" disabled={!editable}
      icon={<StageIcon stage={current.id} />} size={controlSize} tone={compact ? 'neutral' : 'brand'}
      className={controlSize === 'regular' ? 'w-full' : 'shrink-0'} menuMinWidth={240} />
    {!compact && <div className="mt-3 flex gap-1" aria-hidden="true">{STAGES.map((item, index) => <span key={item.id} title={item.label} className={`h-1.5 flex-1 rounded-full ${index <= position ? 'bg-gradient-to-r from-[#8B5CF6] to-[#6C3BFF]' : 'bg-[#E9DFFF]'}`} />)}</div>}
    {!compact && <div className="mt-1.5 flex justify-between gap-2 text-[11px] text-slate-400"><span>Step {position + 1} of {STAGES.length}</span>{byName && <span className="truncate">Set by {byName}</span>}</div>}
  </div>
}

/** Contact sheet (Podium style): header with expand / close, who the caller is, quick actions, status with steps, then Details / Activity / Overview. */
function ContactPanel({ detail, editable, wide, onWide, onStage, onClose, onSaved }: { detail: Detail; editable: boolean; wide: boolean; onWide: () => void; onStage: (stage: string) => void; onClose: () => void; onSaved: () => void }) {
  const [tab, setTab] = useState<'details' | 'activity' | 'overview'>('details')
  const [profileOpen, setProfileOpen] = useState(true)
  const [editing, setEditing] = useState(false)
  const profile = detail.profile || {}
  useEffect(() => setEditing(false), [detail.key])
  const activity = [
    ...detail.calls.map((call) => ({ at: call.at, icon: call.live ? Radio : call.failed ? PhoneMissed : PhoneCall, text: call.live ? 'On a call now' : call.failed ? `${callTitle(call)}${call.disconnection_reason ? ` (${call.disconnection_reason})` : ''}` : `${callTitle(call)} with ${providerLabel(call.provider)}${call.duration ? ` · ${duration(call.duration)}` : ''}` })),
    ...(detail.events || []).map((event) => ({ at: event.at, icon: event.type === 'stage' ? ArrowRightLeft : event.type === 'closed' || event.type === 'reopened' ? Check : UserPlus, text: event.type === 'stage' && event.to_label ? `Moved to ${event.to_label}${event.by_name ? ` by ${event.by_name}` : ''}${event.reason ? `: ${event.reason}` : ''}` : event.text })),
  ].sort((a, b) => (asDate(b.at)?.getTime() || 0) - (asDate(a.at)?.getTime() || 0))
  // A detail row: small icon, a light label and the value (copyable when it is a phone or an email).
  const field = (Icon: typeof Mail, label: string, value?: React.ReactNode, copyText?: string) => <div className="group flex items-start gap-2.5 py-2">
    <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#F4F0FF] text-[#6C3BFF]"><Icon className="h-3.5 w-3.5" /></span>
    <span className="min-w-0 flex-1"><span className="block text-[10.5px] font-semibold uppercase tracking-[.08em] text-slate-400">{label}</span><span className="block break-words text-[13px] text-slate-800">{value || <span className="text-slate-300">Not added</span>}</span></span>
    {copyText && <button type="button" onClick={() => copy(copyText, label)} title={`Copy ${label.toLowerCase()}`} aria-label={`Copy ${label.toLowerCase()}`} className="mt-1 rounded-md p-1 text-slate-300 opacity-0 transition hover:bg-[#F1EBFF] hover:text-[#6C3BFF] focus:opacity-100 group-hover:opacity-100"><Copy className="h-3.5 w-3.5" /></button>}
  </div>
  const answered = detail.calls.filter((call) => !call.failed)
  const talk = answered.reduce((total, call) => total + (call.duration || 0), 0)
  const lastCall = detail.calls.reduce<string | undefined>((latest, call) => (!latest || (asDate(call.at)?.getTime() || 0) > (asDate(latest)?.getTime() || 0) ? call.at : latest), undefined)
  const phone = isPhoneNumber(profile.phone || detail.phone) ? (profile.phone || detail.phone) : undefined
  return <aside className="hidden min-h-0 min-w-0 flex-col overflow-hidden rounded-2xl border border-[#E9DFFF] bg-white shadow-[0_18px_40px_-34px_rgba(70,35,117,.55)] 2xl:flex">
    <div className="flex items-center justify-between border-b border-[#F1EBFF] px-4 py-2.5">
      <span className="truncate text-[14px] font-bold text-slate-900">Contact</span>
      <span className="flex gap-0.5">
        <button type="button" onClick={onWide} aria-label={wide ? 'Shrink sheet' : 'Expand sheet'} title={wide ? 'Shrink' : 'Expand'} className="rounded-lg p-1.5 text-slate-400 transition hover:bg-[#F1EBFF] hover:text-[#6C3BFF]">{wide ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}</button>
        <button type="button" onClick={onClose} aria-label="Close contact details" title="Close" className="rounded-lg p-1.5 text-slate-400 transition hover:bg-[#F1EBFF] hover:text-[#6C3BFF]"><X className="h-4 w-4" /></button>
      </span>
    </div>
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="px-4 pt-3">
        {/* Who the caller is, with their numbers at a glance. */}
        <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#6C3BFF] via-[#7C4DFF] to-[#9747FF] p-3.5 text-white shadow-[0_16px_30px_-20px_rgba(108,59,255,.9)]">
          <span aria-hidden="true" className="pointer-events-none absolute -right-8 -top-10 h-32 w-32 rounded-full bg-white/15 blur-2xl" />
          <div className="relative flex items-center gap-3">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-white/15 text-base font-bold ring-2 ring-white/70">{initials(detail.name)}</span>
            <span className="min-w-0">
              <span className="block truncate text-[16px] font-extrabold tracking-tight">{detail.name}</span>
              <span className="block truncate text-[12px] text-white/80">{phone || callerLine(detail.phone) || profile.email || 'No phone number'}</span>
              <span className="mt-1 inline-flex items-center gap-1 rounded-md bg-white px-1.5 py-px text-[10.5px] font-bold text-[#5A2BE6]"><StageIcon stage={detail.stage} small />{stageInfo(detail.stage).label}</span>
            </span>
          </div>
          <div className="relative mt-3 grid grid-cols-3 divide-x divide-white/20 rounded-xl bg-white/10 py-2 text-center ring-1 ring-white/15">
            <span><span className="block text-[15px] font-extrabold leading-5">{detail.calls.length}</span><span className="text-[10.5px] text-white/75">Calls</span></span>
            <span><span className="block text-[15px] font-extrabold leading-5">{talk ? duration(talk) : '0:00'}</span><span className="text-[10.5px] text-white/75">Talk time</span></span>
            <span><span className="block text-[15px] font-extrabold leading-5">{lastCall ? ago(lastCall) : '—'}</span><span className="text-[10.5px] text-white/75">Last call</span></span>
          </div>
        </div>
        <div className="mt-2.5 grid grid-cols-4 gap-1.5">
          <QuickAction icon={<Headphones className="h-4 w-4" />} label="Test call" href="/voice/browser-test" />
          <QuickAction icon={<Copy className="h-4 w-4" />} label="Copy no." onClick={phone ? () => copy(phone, 'Phone number') : undefined} />
          <QuickAction icon={<StickyNote className="h-4 w-4" />} label="Note" onClick={() => document.getElementById('inbox-note')?.focus()} />
          <QuickAction icon={<UserPlus className="h-4 w-4" />} label="Lead" href={profile.lead_id ? `/leads/${profile.lead_id}` : undefined} />
        </div>
        <div className="mt-2.5 rounded-xl border border-[#EEE8FF] bg-[#FCFBFF] p-2.5">
          <div className="mb-1.5 text-[10.5px] font-bold uppercase tracking-[.1em] text-slate-400">Lead status</div>
          <StagePicker stage={detail.stage} byName={detail.stage_by_name} editable={editable} onChange={onStage} />
        </div>
      </div>
      <div className="sticky top-0 z-10 mx-4 mt-3 grid grid-cols-3 rounded-xl bg-[#F4F0FF] p-0.5" role="tablist" aria-label="Contact information">{(['details', 'activity', 'overview'] as const).map((name) => <button key={name} type="button" role="tab" aria-selected={tab === name} onClick={() => setTab(name)} className={`h-7 rounded-[10px] text-[12px] font-semibold capitalize transition ${tab === name ? 'bg-white text-[#5A2BE6] shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}>{name === 'overview' ? 'Summaries' : name}</button>)}</div>
      <div className="px-4 pb-5 pt-2">
        {tab === 'details' ? <div>
          <div className="flex items-center justify-between pt-1">
            <button type="button" onClick={() => setProfileOpen(!profileOpen)} aria-expanded={profileOpen} className="flex items-center gap-1.5 text-[13px] font-bold text-slate-900">Profile{profileOpen ? <ChevronUp className="h-4 w-4 text-slate-400" /> : <ChevronDown className="h-4 w-4 text-slate-400" />}</button>
            {editable && profileOpen && !editing && <button type="button" onClick={() => setEditing(true)} className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[12px] font-semibold text-[#5A2BE6] transition hover:bg-[#F1EBFF]"><Pencil className="h-3.5 w-3.5" />Edit</button>}
          </div>
          {profileOpen && editing && <ProfileForm detail={detail} onDone={(saved) => { setEditing(false); if (saved) onSaved() }} />}
          {profileOpen && !editing && <div className="divide-y divide-[#F4F0FF]">
            {field(Phone, 'Phone', phone || callerLine(profile.phone || detail.phone), phone)}
            {field(Globe, 'Call language', `${leadLanguageLabel(profile.preferred_language)} · ${LEAD_LANGUAGES.find((language) => language.code === (profile.preferred_language || 'en'))?.nativeLabel || 'English'}`)}
            {field(Mail, 'Email', profile.email, profile.email)}
            {field(Building2, 'Company', profile.company)}
            {field(MapPin, 'Address', profile.address)}
            {field(Tag, 'Tags', profile.tags?.length ? <span className="mt-0.5 flex flex-wrap gap-1">{profile.tags.map((tag) => <span key={tag} className="rounded-full bg-[#F1EBFF] px-2 py-0.5 text-[11px] font-semibold text-[#5A2BE6]">{tag}</span>)}</span> : undefined)}
            {field(UserCheck, 'Owner', detail.assigned_to_name || <span className="text-slate-400">No owner yet</span>)}
            {field(Globe, 'Source', profile.source)}
            {field(CalendarDays, 'Added', shortDate(profile.created_at))}
          </div>}
          {activity.length > 0 && <button type="button" onClick={() => setTab('activity')} className="mt-3 flex w-full items-center gap-2.5 rounded-xl border border-[#EEE8FF] p-2.5 text-left transition hover:border-[#6C3BFF] hover:bg-[#F8F5FF]">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#F1EBFF] text-[#6C3BFF]">{(() => { const Icon = activity[0].icon; return <Icon className="h-3.5 w-3.5" /> })()}</span>
            <span className="min-w-0 flex-1"><span className="block text-[10.5px] font-semibold uppercase tracking-[.08em] text-slate-400">Latest · {ago(activity[0].at)}{ago(activity[0].at) === 'now' ? '' : ' ago'}</span><span className="block truncate text-[12.5px] font-medium text-slate-700">{activity[0].text}</span></span>
            <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
          </button>}
        </div>
          // Activity: a timeline, newest first.
          : tab === 'activity' ? (activity.length ? <ol className="relative mt-1 space-y-3 before:absolute before:bottom-2 before:left-[13px] before:top-2 before:w-px before:bg-[#EEE8FF]">{activity.map((item, index) => { const Icon = item.icon; return <li key={index} className="relative flex gap-2.5"><span className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white ring-1 ring-[#E9DFFF]"><Icon className="h-3.5 w-3.5 text-[#6C3BFF]" /></span><span className="min-w-0 pt-0.5"><span className="block text-[12.5px] leading-[18px] text-slate-700">{item.text}</span><span className="text-[10.5px] text-slate-400">{fullDate(item.at)}</span></span></li> })}</ol> : <p className="py-6 text-center text-[13px] text-slate-400">No activity yet.</p>)
          : (detail.calls.length ? <div className="mt-1 space-y-3">{summaryDays(detail.calls).map(({ day, calls }) => <section key={day}>
              <div className="flex items-baseline justify-between gap-2"><h4 className="text-[12px] font-bold uppercase tracking-[.08em] text-slate-500">{dayLabel(new Date(day))}</h4><span className="text-[10.5px] text-slate-400">{calls.length} call{calls.length === 1 ? '' : 's'}{calls.some((call) => call.failed) ? ` · ${calls.filter((call) => call.failed).length} missed` : ''}{calls.reduce((total, call) => total + (call.duration || 0), 0) ? ` · ${duration(calls.reduce((total, call) => total + (call.duration || 0), 0))}` : ''}</span></div>
              <ol className="mt-1.5 space-y-1.5">{calls.map((call) => <li key={call.id} className="rounded-xl bg-[#FAF8FF] px-3 py-2 ring-1 ring-[#F1EBFF]"><div className="flex items-center gap-1.5 text-[10.5px] font-semibold text-slate-400">{call.failed ? <PhoneMissed className="h-3 w-3 text-[#6C3BFF]" /> : <Sparkles className="h-3 w-3 text-[#6C3BFF]" />}{clock(call.at)}{call.duration ? ` · ${duration(call.duration)}` : ''}</div><p className="mt-0.5 text-[12.5px] leading-[18px] text-slate-700">{call.live ? 'On a call now.' : call.failed ? `Call did not connect${call.disconnection_reason ? ` (${call.disconnection_reason})` : ''}.` : call.summary || <span className="text-slate-400">No summary for this call.</span>}</p></li>)}</ol>
            </section>)}</div>
            : <p className="py-6 text-center text-[13px] text-slate-400">No calls yet. Summaries appear here, day by day, after each call.</p>)}
      </div>
    </div>
  </aside>
}

/** Click-to-edit contact details; saves to the caller's lead and customer records (PUT …/profile). */
function ProfileForm({ detail, onDone }: { detail: Detail; onDone: (saved: boolean) => void }) {
  const profile = detail.profile || {}
  const [form, setForm] = useState({ name: profile.name || detail.name || '', phone: profile.phone || (isPhoneNumber(detail.phone) ? detail.phone : ''), email: profile.email || '', company: profile.company || '', address: profile.address || '', tags: (profile.tags || []).join(', '), preferred_language: (profile.preferred_language || 'en') as LeadLanguage })
  const [saving, setSaving] = useState(false)
  const save = async () => {
    setSaving(true)
    log(`saving contact for ${detail.key}`)
    try {
      await api(`/api/inbox/conversations/${encodeKey(detail.key)}/profile`, { method: 'PUT', body: JSON.stringify({ ...form, tags: form.tags.split(',').map((tag) => tag.trim()).filter(Boolean) }) })
      toast.success('Contact updated'); onDone(true)
    } catch (error) { log('contact save failed', error); toast.error(userFacingError(error)) } finally { setSaving(false) }
  }
  const input = (key: keyof typeof form, label: string, placeholder = '') => <label className="block py-1.5"><span className="mb-1 block text-xs font-semibold text-slate-600">{label}</span><input value={form[key]} placeholder={placeholder} onChange={(event) => setForm({ ...form, [key]: event.target.value })} className="h-9 min-h-0 rounded-lg px-3 py-1 text-sm" /></label>
  return <div className="space-y-0.5 pb-2">
    {input('name', 'Name')}{input('phone', 'Mobile number', '+61 4xx xxx xxx')}{input('email', 'Primary Email', 'name@company.com')}{input('company', 'Company')}{input('address', 'Address')}
    <label className="block py-1.5"><span className="mb-1 block text-xs font-semibold text-slate-600">Call language</span><select value={form.preferred_language} onChange={(event) => setForm({ ...form, preferred_language: event.target.value as LeadLanguage })} className="h-9 min-h-0 w-full rounded-lg px-3 py-1 text-sm">{LEAD_LANGUAGES.map((language) => <option key={language.code} value={language.code}>{language.label} · {language.nativeLabel}</option>)}</select><span className="mt-1 block text-[11px] text-slate-400">Controls the greeting, transcription, and AI replies for this lead.</span></label>
    {input('tags', 'Tags', 'comma, separated')}
    <div className="flex justify-end gap-2 pt-2"><button type="button" onClick={() => onDone(false)} className="h-9 rounded-lg border border-slate-200 px-3 text-sm font-semibold text-slate-600 hover:border-slate-300">Cancel</button><button type="button" disabled={saving} onClick={save} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#6C3BFF] px-4 text-sm font-semibold text-white hover:bg-[#5A2BE6] disabled:opacity-50">{saving && <Spinner />}Save</button></div>
  </div>
}

function QuickAction({ icon, label, onClick, href }: { icon: React.ReactNode; label: string; onClick?: () => void; href?: string }) {
  const style = 'flex h-[52px] flex-col items-center justify-center gap-0.5 rounded-xl border border-[#EEE8FF] bg-white text-[#6C3BFF] transition hover:border-[#6C3BFF] hover:bg-[#F8F5FF]'
  const body = <>{icon}<span className="text-[10.5px] font-semibold text-slate-600">{label}</span></>
  if (href) return <Link href={href} title={label} aria-label={label} className={style}>{body}</Link>
  return <button type="button" onClick={onClick} disabled={!onClick} title={label} aria-label={label} className={`${style} disabled:opacity-40`}>{body}</button>
}

/** One call in the timeline, like Podium's call card: icon, title, number, recording and summary, with the transcript behind "View call details". */
/** A call in the conversation, as one compact item (like a message): what it was, when, how long, who answered and
    the AI summary. "View details" opens the transcript, the recording and the call facts. A live call stays open so
    its transcript can be followed. (Calls are one kind of item; texts and other channels can sit beside them.) */
function CallCard({ call, name, defaultOpen }: { call: CallEntry; name: string; defaultOpen: boolean }) {
  const [open, setOpen] = useState(defaultOpen)
  useEffect(() => { if (call.live) setOpen(true) }, [call.live])
  const Icon = call.live ? Radio : call.failed ? PhoneMissed : PhoneCall
  // Consecutive lines from the same side are one group: who and when is shown once per group, like a messaging app.
  const groups: { customer: boolean; segment?: 'ai' | 'human'; lines: Line[] }[] = []
  call.messages.forEach((line) => {
    const customer = line.role === 'customer'
    const lastGroup = groups[groups.length - 1]
    if (lastGroup && lastGroup.customer === customer && lastGroup.segment === line.segment && lastGroup.lines[lastGroup.lines.length - 1]?.role === line.role) lastGroup.lines.push(line)
    else groups.push({ customer, segment: line.segment, lines: [line] })
  })
  const [playing, setPlaying] = useState(false)
  const [playingHuman, setPlayingHuman] = useState(false)
  const unansweredTransfer = call.human_callback_requested && call.transfer_status === 'no-answer'
  const outcome = call.live ? 'Live now' : unansweredTransfer ? 'Team did not answer' : call.status === 'transfer_requested' ? 'Transfer requested' : call.failed ? (call.status === 'missed' || call.status === 'no-answer' ? 'Missed' : 'Did not connect') : 'Completed'
  return <div className="flex items-start gap-2">
    <span className={`mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${call.live ? 'bg-gradient-to-br from-[#8B5CF6] to-[#6C3BFF] text-white shadow-[0_6px_16px_-8px_rgba(108,59,255,.9)]' : call.failed ? 'bg-white text-[#6C3BFF] ring-1 ring-[#D8C8FF]' : 'bg-[#F1EBFF] text-[#6C3BFF]'}`}><Icon className={`h-4 w-4 ${call.live ? 'animate-pulse' : ''}`} /></span>
    <div className={`relative min-w-0 flex-1 overflow-hidden rounded-2xl rounded-tl-md bg-white sm:max-w-[640px] ${call.live ? 'ring-2 ring-[#8B5CF6]' : 'ring-1 ring-[#E9DFFF]'}`}>
      <span aria-hidden="true" className={`absolute inset-y-0 left-0 w-1 ${call.live ? 'bg-gradient-to-b from-[#8B5CF6] to-[#6C3BFF]' : call.failed ? 'bg-[#D8C8FF]' : 'bg-[#8B5CF6]'}`} />
      <div className="py-2 pl-3.5 pr-3">
        {/* One line: what happened, then when / how long / who answered. */}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="text-[13px] font-bold text-slate-900">{call.failed ? 'Call' : 'Incoming call'}</span>
          <span className={`inline-flex items-center gap-1 rounded-full px-1.5 py-px text-[10.5px] font-bold ${call.live ? 'bg-gradient-to-r from-[#8B5CF6] to-[#6C3BFF] text-white' : call.failed ? 'bg-[#6C3BFF] text-white' : 'bg-[#F1EBFF] text-[#5A2BE6]'}`}>{call.live ? <Radio className="h-3 w-3" /> : call.failed ? <PhoneMissed className="h-3 w-3" /> : <Check className="h-3 w-3" />}{outcome}</span>
          <span className="ml-auto text-[11px] text-slate-400">{clock(call.at)}{call.duration ? ` · ${duration(call.duration)}` : ''} · {providerLabel(call.provider)}</span>
        </div>
        {unansweredTransfer ? <p className="mt-1 text-[13px] leading-5 text-slate-600">The AI answered. The human agents were called but did not pick up. A callback was requested.</p>
          : call.failed ? <p className="mt-1 text-[13px] leading-5 text-slate-500">Couldn't connect{call.disconnection_reason ? ` (${call.disconnection_reason.replace(/_/g, ' ')})` : ''}. The team can call them back.</p>
          : <p className="mt-1 text-[13px] leading-5 text-slate-700"><Sparkles className="mr-1 inline h-3 w-3 -translate-y-px text-[#8B5CF6]" aria-label="AI summary" />{call.summary || (call.live ? 'Summary appears when the call ends.' : 'No summary for this call.')}</p>}
        {(call.messages.length > 0 || call.full_recording_url || call.full_recording_sid || call.recording_url || call.recording_sid) && <div className="mt-1.5 flex flex-wrap items-center gap-1">
          {call.messages.length > 0 && <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}
            className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11.5px] font-semibold transition ${open ? 'bg-[#6C3BFF] text-white' : 'bg-[#F4F0FF] text-[#5A2BE6] hover:bg-[#E9DFFF]'}`}>
            <MessageSquare className="h-3.5 w-3.5" />{open ? 'Hide transcript' : `Transcript · ${call.messages.length}`}</button>}
          {(call.full_recording_url || call.full_recording_sid || call.recording_url || call.recording_sid) && <button type="button" onClick={() => setPlaying(!playing)} aria-pressed={playing}
            className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11.5px] font-semibold transition ${playing ? 'bg-[#6C3BFF] text-white' : 'bg-[#F4F0FF] text-[#5A2BE6] hover:bg-[#E9DFFF]'}`}>
            <Headphones className="h-3.5 w-3.5" />{playing ? 'Hide recording' : call.full_recording_sid ? 'Full call recording' : call.recording_sid ? 'Human recording' : 'Recording'}</button>}
          {(call.full_recording_sid || call.full_recording_url) && (call.recording_sid || call.recording_url) && <button type="button" onClick={() => setPlayingHuman(!playingHuman)} aria-pressed={playingHuman} className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11.5px] font-semibold transition ${playingHuman ? 'bg-[#6C3BFF] text-white' : 'bg-[#F4F0FF] text-[#5A2BE6] hover:bg-[#E9DFFF]'}`}><Headphones className="h-3.5 w-3.5" />{playingHuman ? 'Hide human audio' : 'Human segment'}</button>}
        </div>}
        {playing && (call.full_recording_url || call.full_recording_sid || call.recording_url || call.recording_sid) && <RecordingAudio callId={call.id} source={call.full_recording_url || call.recording_url} recordingSid={call.full_recording_sid || call.recording_sid} autoPlay />}
        {playingHuman && (call.recording_sid || call.recording_url) && <RecordingAudio callId={call.id} source={call.recording_url} recordingSid={call.recording_sid} part="human" />}
      </div>
      {open && call.messages.length > 0 && <div className="border-t border-[#F1EBFF] bg-[#FBFAFF] px-3 py-3">
        {/* Transcript as a chat: the caller on the left, the AI agent on the right. */}
        <div className="space-y-2.5">
          {groups.length ? groups.map((group, groupIndex) => { const lastLine = group.lines[group.lines.length - 1]; return <div key={groupIndex}>{group.segment && (groupIndex === 0 || groups[groupIndex - 1]?.segment !== group.segment) && <div className="my-2 border-b border-[#E9DFFF] pb-1 text-[11px] font-bold uppercase tracking-wide text-[#5A2BE6]">{group.segment === 'human' ? 'Human agent conversation' : 'AI agent conversation'}</div>}<div className={`flex items-end gap-2 ${group.customer ? 'justify-start' : 'justify-end'}`}>
            {group.customer && <span className="mb-5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#8B5CF6] to-[#5A2BE6] text-[9px] font-bold text-white">{initials(name)}</span>}
            <div className={`flex max-w-[82%] flex-col gap-1 ${group.customer ? 'items-start' : 'items-end'}`}>
              {group.lines.map((line, index) => <div key={index}
                className={`w-fit max-w-full whitespace-pre-wrap break-words px-3 py-1.5 text-[13.5px] leading-[1.45] ${group.customer
                  ? `bg-white text-slate-800 ring-1 ring-[#E9DFFF] ${index === 0 ? 'rounded-t-2xl' : 'rounded-t-md'} rounded-r-2xl rounded-bl-md`
                  : `bg-gradient-to-br from-[#7C4DFF] to-[#6C3BFF] text-white ${index === 0 ? 'rounded-t-2xl' : 'rounded-t-md'} rounded-l-2xl rounded-br-md`}`}>{line.text}{group.customer && <FlagQuestion callId={call.id} text={line.text} />}</div>)}
              <span className="px-1 text-[10.5px] text-slate-400">{group.customer ? 'Caller' : lastLine.role === 'human_agent' ? 'Human agent' : providerLabel(call.provider)}{clock(lastLine.at) ? ` · ${clock(lastLine.at)}` : ''}</span>
            </div>
          </div></div> }) : <p className="py-2 text-center text-xs text-slate-400">{call.live ? 'Waiting for the first words…' : 'No transcript for this call.'}</p>}
          {call.live && call.messages.length > 0 && <p className="flex items-center justify-center gap-1.5 pt-1 text-[11px] text-[#6C3BFF]"><Spinner size="sm" />Call in progress — the transcript updates live</p>}
        </div>
        <p className="mt-3 border-t border-[#F1EBFF] pt-2 text-[11px] text-slate-400">{fullDate(call.at)} · {channelLabel(call)}{call.duration ? ` · ${duration(call.duration)}` : ''} · answered by {providerLabel(call.provider)}{call.disconnection_reason ? ` · ended: ${call.disconnection_reason.replace(/_/g, ' ')}` : ''}</p>
      </div>}
    </div>
  </div>
}

/** A team note in the timeline: right-aligned like an outgoing message, marked as visible to the team only. */
function NoteItem({ message, onChanged }: { message: TeamMessage; onChanged: () => void }) {
  return <div className="ml-auto max-w-[560px]">
    <div className="rounded-2xl rounded-br-md border border-[#E9DFFF] bg-[#F1EBFF] px-2 py-1"><MessageRow message={message} onChanged={onChanged} /></div>
    <div className="mt-1 flex items-center justify-end gap-1 pr-1 text-[11px] text-slate-400"><Lock className="h-3 w-3" />{message.mentions?.length ? 'Only visible to you and the people mentioned' : 'Only visible to your team'}</div>
  </div>
}

/** Right pane for a mention made in the team channel: the message itself, plus a reply that goes back to the channel. */
function ChannelMention({ message, onChanged }: { message: TeamMessage; onChanged: () => void }) {
  const { members } = useContext(Team)
  const author = members.find((member) => member.id === message.author_id)
  return <>
    <div className="border-b border-[#E9DFFF] px-5 py-4"><div className="flex items-center gap-2 text-lg font-bold text-slate-900"><AtSign className="h-4 w-4 text-[#6C3BFF]" />{message.author_name} mentioned you</div><div className="mt-1 text-xs text-slate-500">In the team channel · {ago(message.created_at)}</div></div>
    <div className="min-h-0 flex-1 overflow-y-auto p-5"><MessageRow message={message} onChanged={onChanged} /></div>
    <div className="border-t border-[#E9DFFF] px-5 pb-3 pt-3"><Composer key={message._id} placeholder="Write a reply — type @ to mention" initialText={author ? `@${author.name} ` : ''} initialMentions={author ? [author] : []} onDone={onChanged} boxed label="Reply in team channel" /></div>
  </>
}

function TeamChannel({ onOpenConversation }: { onOpenConversation: (id: string) => void }) {
  const { members } = useContext(Team)
  const [messages, setMessages] = useState<TeamMessage[]>([])
  const bottom = useRef<HTMLDivElement>(null)
  const { me } = useContext(Team)
  const load = useCallback(() => api('/api/inbox/channel').then(async (result) => {
    const rows: TeamMessage[] = result.data || []
    setMessages(rows)
    // Being on the channel means its new posts are read: clear the sidebar badge and the bell.
    if (rows.some((row) => row.author_id !== me && !row.read_by?.includes(me))) { await api('/api/inbox/channel/read', { method: 'POST' }); countsChanged(); log('team channel marked read') }
  }).catch((error) => { log('channel load failed', error); toast.error(userFacingError(error)) }), [me])
  useEffect(() => {
    log('opening team channel'); load()
    const stopPolling = pollVisible(load, 8000)  // backup for when the live connection is down
    const onRefresh = (event: Event) => { if ((event as CustomEvent<{ kind?: string }>).detail?.kind !== 'call') load() }
    window.addEventListener('inbox:refresh', onRefresh)
    return () => { stopPolling(); window.removeEventListener('inbox:refresh', onRefresh) }
  }, [load])
  useEffect(() => { bottom.current?.scrollIntoView({ block: 'end' }) }, [messages.length])
  let lastDay = ''
  return <section className="flex h-[calc(100dvh-88px)] flex-col overflow-hidden rounded-2xl border border-[#E9DFFF] bg-white shadow-[0_18px_40px_-34px_rgba(70,35,117,.55)] lg:h-[calc(100vh-150px)]">
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E9DFFF] bg-gradient-to-r from-[#F8F5FF] to-white px-5 py-4">
      <div className="flex min-w-0 items-center gap-3"><span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[#8B5CF6] to-[#5A2BE6] text-white shadow-[0_12px_24px_-14px_rgba(95,52,126,.95)]"><Hash className="h-5 w-5" /></span><div className="min-w-0"><h1 className="text-xl font-extrabold tracking-tight text-slate-900">Team channel</h1><div className="text-xs text-slate-500">Everyone in the workspace · type @ to mention someone</div></div></div>
      <div className="flex items-center"><div className="flex -space-x-2">{members.slice(0, 6).map((member) => <span key={member.id} title={`${member.name} · ${roleLabel(member.role)}`} className="flex h-8 w-8 items-center justify-center rounded-full border-2 border-white bg-gradient-to-br from-[#8B5CF6] to-[#5A2BE6] text-[10px] font-bold text-white">{initials(member.name)}</span>)}</div><span className="ml-2 text-xs font-semibold text-slate-500">{members.length} member{members.length === 1 ? '' : 's'}</span></div>
    </div>
    <div className="min-h-0 flex-1 overflow-y-auto bg-gradient-to-b from-[#F8F5FF] to-white px-5 py-4">{messages.length ? <div className="space-y-1">{messages.map((message) => {
      const date = asDate(message.created_at); const day = date ? date.toDateString() : ''; const separator = day && day !== lastDay ? <DaySeparator label={dayLabel(date!)} /> : null; lastDay = day || lastDay
      return <div key={message._id}>{separator}<MessageRow message={message} onChanged={load} onOpenConversation={onOpenConversation} /></div>
    })}</div> : <Empty text="No messages yet. Say hello to your team — or @mention someone to start a private thread with them." />}<div ref={bottom} /></div>
    <div className="border-t border-[#E9DFFF] px-5 pb-3 pt-3"><Composer placeholder="Message the team — type @ to mention" onDone={load} boxed label="Team message" /><p className="mt-1.5 flex items-center gap-1 text-[11px] text-slate-500"><Lock className="h-3 w-3" />Mention someone with @ and only they (and you) will see that message. Without a mention, the whole team sees it.</p></div>
  </section>
}

/** One team message. Authors can edit or delete it; admins can delete anyone's. Every view reads the same record, so changes show everywhere. */
function MessageRow({ message, onChanged, onOpenConversation }: { message: TeamMessage; onChanged: () => void; onOpenConversation?: (id: string) => void }) {
  const { members, me, canModerate } = useContext(Team)
  const [editing, setEditing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const mine = message.author_id === me
  const mentionsMe = message.mentions?.includes(me) && !mine
  const names = message.mention_names || []
  const parts = names.length ? message.text.split(new RegExp(`(${names.map((name) => `@${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).join('|')})`, 'g')) : [message.text]

  const remove = async () => {
    if (!window.confirm('Delete this message for everyone?')) return
    setDeleting(true)
    log(`deleting message ${message._id}`)
    try { await api(`/api/inbox/channel/${message._id}`, { method: 'DELETE' }); toast.success('Message deleted'); onChanged(); countsChanged() }
    catch (error) { log('delete failed', error); toast.error(userFacingError(error)); setDeleting(false) }
  }

  return <div className={`group flex gap-3 rounded-xl p-2 ${mentionsMe ? 'bg-[#F1EBFF]' : 'hover:bg-slate-50/60'} ${deleting ? 'opacity-50' : ''}`}>
    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#F1EBFF] text-[11px] font-bold text-[#5A2BE6]">{initials(message.author_name)}</span>
    <div className="min-w-0 flex-1">
      <div className="flex items-baseline gap-2 text-xs"><span className="font-semibold text-slate-900">{mine ? 'You' : message.author_name}</span><span className="text-slate-400">{clock(message.created_at)}{message.edited_at ? ' · edited' : ''}</span>
        {!editing && (mine || canModerate) && <span className="ml-auto flex gap-1 opacity-0 transition group-hover:opacity-100 group-focus-within:opacity-100">
          {mine && <button type="button" onClick={() => setEditing(true)} aria-label="Edit message" title="Edit" className="flex h-8 w-8 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700"><Pencil className="h-3.5 w-3.5" /></button>}
          <button type="button" onClick={remove} aria-label="Delete message" title="Delete" className="flex h-8 w-8 items-center justify-center rounded-md text-slate-400 hover:bg-purple-50 hover:text-purple-600"><Trash2 className="h-3.5 w-3.5" /></button>
        </span>}
      </div>
      {editing ? <div className="mt-1"><Composer editing={message} placeholder="Edit message" initialText={message.text} initialMentions={members.filter((member) => message.mentions?.includes(member.id))} onDone={() => { setEditing(false); onChanged() }} onCancel={() => setEditing(false)} /></div>
        : <p className="mt-0.5 whitespace-pre-wrap break-words text-sm leading-6 text-slate-700">{parts.map((part, index) => part.startsWith('@') && names.includes(part.slice(1)) ? <span key={index} className="rounded bg-[#F1EBFF] px-1 font-semibold text-[#5A2BE6]">{part}</span> : part)}</p>}
      {message.conversation_id && onOpenConversation && !editing && <button type="button" onClick={() => onOpenConversation(message.conversation_id!)} className="mt-1 text-[11px] font-semibold text-[#6C3BFF] hover:underline">Open linked conversation</button>}
    </div>
  </div>
}

/** Text box with @mention autocomplete, for new messages and edits. Mentions are sent as user ids; the backend notifies each person.
    "boxed" gives the Podium composer look (bordered box, toolbar, Send and close, key hints). */
function Composer({ id, conversationId, placeholder, onDone, editing, onCancel, onSendAndClose, boxed, label = 'Internal note', initialText = '', initialMentions = [] }: { id?: string; conversationId?: string; placeholder: string; onDone: () => void; editing?: TeamMessage; onCancel?: () => void; onSendAndClose?: () => void; boxed?: boolean; label?: string; initialText?: string; initialMentions?: Member[] }) {
  const { members } = useContext(Team)
  const [text, setText] = useState(initialText)
  const [picked, setPicked] = useState<Member[]>(initialMentions)
  const [sending, setSending] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  const query = /(?:^|\s)@([\w.-]*)$/.exec(text)?.[1]
  const suggestions = query === undefined ? [] : members.filter((member) => member.name.toLowerCase().includes(query.toLowerCase())).slice(0, 6)

  const pick = (member: Member) => {
    setText((current) => current.replace(/@[\w.-]*$/, `@${member.name} `))
    setPicked((current) => current.some((item) => item.id === member.id) ? current : [...current, member])
    log(`mention picked: ${member.name}`)
  }

  const send = async (thenClose = false) => {
    const body = text.trim()
    if (!body || sending) return
    const mentions = picked.filter((member) => body.includes(`@${member.name}`)).map((member) => member.id)
    setSending(true)
    try {
      if (editing) {
        log(`editing message ${editing._id}`, { mentions })
        await api(`/api/inbox/channel/${editing._id}`, { method: 'PUT', body: JSON.stringify({ text: body, mentions }) })
        toast.success('Message updated')
      } else {
        log('posting message', { conversationId, mentions, thenClose })
        await api('/api/inbox/channel', { method: 'POST', body: JSON.stringify({ text: body, mentions, conversation_id: conversationId || null }) })
        setText(''); setPicked([])
      }
      onDone(); countsChanged()
      if (thenClose && onSendAndClose) onSendAndClose()
    } catch (error) { log(editing ? 'edit failed' : 'post failed', error); toast.error(userFacingError(error)) } finally { setSending(false) }
  }

  const suggestionList = suggestions.length > 0 && <div className="absolute bottom-full left-0 z-10 mb-2 w-64 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-lg">{suggestions.map((member) => <button key={member.id} type="button" onMouseDown={(event) => { event.preventDefault(); pick(member) }} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-slate-50"><span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#F1EBFF] text-[10px] font-bold text-[#5A2BE6]">{initials(member.name)}</span><span className="flex-1 truncate">{member.name}</span><span className="text-[10px] text-slate-400">{roleLabel(member.role)}</span></button>)}</div>
  const onKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => { if (event.key === 'Escape' && onCancel) onCancel(); if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); if (suggestions.length) pick(suggestions[0]); else send() } }

  // The note box grows with what is typed (one line when empty, up to about six).
  useEffect(() => { const area = box.current; if (!area || !boxed) return; area.style.height = 'auto'; area.style.height = `${Math.min(area.scrollHeight, 150)}px` }, [text, boxed])
  if (boxed) return <div className="relative">
    {suggestionList}
    {/* Callers are reached by voice, so the composer writes internal notes only (callers never see them). */}
    <div className="flex items-end gap-2 rounded-2xl border border-[#E9DFFF] bg-white py-1.5 pl-2 pr-1.5 transition focus-within:border-[#6C3BFF] focus-within:shadow-[0_0_0_3px_rgba(108,59,255,.12)]">
      <span title="Internal note: callers never see it" className="mb-1.5 flex h-7 shrink-0 items-center gap-1 rounded-lg bg-[#F4F0FF] px-2 text-[11px] font-semibold text-[#5A2BE6]"><Lock className="h-3 w-3" /><span className="hidden sm:inline">{label}</span></span>
      <textarea id={id} ref={box} value={text} onChange={(event) => setText(event.target.value)} onKeyDown={onKeyDown} rows={1} placeholder={placeholder} className="block max-h-[150px] min-h-[40px] w-full resize-none rounded-none border-0 bg-transparent px-1 py-2.5 text-sm leading-5 shadow-none outline-none focus:shadow-none" />
      <button type="button" onClick={() => { setText((current) => `${current}${current && !current.endsWith(' ') ? ' ' : ''}@`); box.current?.focus() }} title="Mention a teammate" aria-label="Mention a teammate" className="mb-1 rounded-lg p-2 text-[#6C3BFF] transition hover:bg-[#F1EBFF]"><AtSign className="h-4 w-4" /></button>
      {onSendAndClose && text.trim() && <button type="button" onClick={() => send(true)} disabled={sending} title="Send the note and close the conversation" className="mb-1 hidden h-9 shrink-0 rounded-lg border border-[#D8C8FF] px-3 text-[13px] font-semibold text-[#5A2BE6] transition hover:border-[#6C3BFF] disabled:opacity-40 sm:block">Send &amp; close</button>}
      <button type="button" onClick={() => send()} disabled={!text.trim() || sending} aria-label="Send" title="Send (Enter) · Shift + Enter for a new line" className="mb-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#8B5CF6] to-[#6C3BFF] text-white shadow-[0_8px_18px_-10px_rgba(108,59,255,.9)] transition hover:brightness-110 disabled:opacity-40">{sending ? <Spinner /> : <Send className="h-4 w-4" />}</button>
    </div>
  </div>

  return <div className="relative">
    {suggestionList}
    <div className="flex items-end gap-2">
      <textarea id={id} ref={box} autoFocus={Boolean(editing)} value={text} onChange={(event) => setText(event.target.value)} onKeyDown={onKeyDown} rows={2} placeholder={placeholder} className="min-h-[44px] flex-1 resize-none rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm" />
      {onCancel && <button type="button" onClick={onCancel} aria-label="Cancel edit" title="Cancel (Esc)" className="action-button action-button-neutral inline-flex h-10 w-10 items-center justify-center rounded-md"><X className="h-4 w-4" /></button>}
      <button type="button" onClick={() => send()} disabled={!text.trim() || sending} aria-label={editing ? 'Save' : 'Send'} title={editing ? 'Save (Enter)' : 'Send (Enter)'} className="action-button action-button-primary inline-flex h-10 w-10 items-center justify-center rounded-md disabled:opacity-40">{sending ? <Spinner /> : <Send className="h-4 w-4" />}</button>
    </div>
  </div>
}
