'use client'
import { pollVisible } from '@/components/WorkspaceUser'
import { useSearchParams } from 'next/navigation'

import BrandMark from './BrandMark'
import Link from 'next/link'
import { CalendarDays } from 'lucide-react'
import { usePathname } from 'next/navigation'
import {
  BookOpen,
  BrainCircuit,
  ChevronDown,
  ChevronsLeft,
  ChevronsRight,
  Download,
  Hash,
  Headphones,
  Home,
  LifeBuoy,
  LogOut,
  Menu,
  Plus,
  Search,
  UserCog,
  UserPlus,
  UserRound,
  X,
} from 'lucide-react'
import './workspace.css'
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import toast from 'react-hot-toast'
import { playChime, unlockSoundOnFirstInteraction } from './notifySound'
import { startRealtime, stopRealtime } from './realtime'
import { navigationGroups, TASK_STAGES } from './omni-data'
import { api, roleLabel, titleCase } from './PlatformUI'
import { usePWA } from './PWAProvider'

// Counts that mean "something new for you" when they go up.
const NEW_ACTIVITY = [
  { key: 'channel', message: 'New message in Team channel' },
  { key: 'mentioned', message: 'Someone mentioned you' },
  { key: 'mine', message: 'A conversation was assigned to you' },
]

type Me = { name?: string; email?: string; role?: string; workspace_name?: string; permissions?: string[] }
type MenuItem = { label: string; href: string; icon: typeof Home; permission?: string; hint?: string }
type Popover = 'new' | 'help' | 'user' | `group:${string}` | null

const NEW_ACTIONS: MenuItem[] = [
  {
    label: 'New booking',
    href: '/bookings?new=1',
    icon: CalendarDays,
    permission: 'handle_conversations',
    hint: 'Reserve time for a customer',
  },
  {
    label: 'Start a test call',
    href: '/voice/browser-test',
    icon: Headphones,
    permission: 'handle_calls',
    hint: 'Talk to your AI agent in the browser',
  },
  {
    label: 'Add a lead',
    href: '/leads?new=1',
    icon: UserPlus,
    permission: 'manage_assigned_leads',
    hint: 'Create a contact by hand',
  },
  {
    label: 'Message the team',
    href: '/inbox/channel',
    icon: Hash,
    permission: 'handle_conversations',
    hint: 'Post in the team channel',
  },
  {
    label: 'Add knowledge',
    href: '/brain/knowledge',
    icon: BrainCircuit,
    permission: 'manage_data',
    hint: 'Teach the AI about the business',
  },
]

/** "Raj Mehta" -> "RM"; a one-word name like "RJ" keeps its first two letters. */
const initials = (name = '') => {
  const words = name.split(/\s+/).filter(Boolean)
  return (
    words.length > 1
      ? words
          .slice(0, 2)
          .map((part) => part[0])
          .join('')
      : (words[0] || 'R').slice(0, 2)
  ).toUpperCase()
}

export default function Sidebar({ me }: { me: Me }) {
  const pathname = usePathname()
  const [isOpen, setIsOpen] = useState(false)
  const [isDesktop, setIsDesktop] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [search, setSearch] = useState('')
  const board = useSearchParams().get('view') === 'board'
  const filterRef = useRef<HTMLInputElement>(null)
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({})
  const [inboxCounts, setInboxCounts] = useState<Record<string, number>>({})
  const [popover, setPopover] = useState<Popover>(null)
  const [anchor, setAnchor] = useState<{ left: number; top?: number; bottom?: number }>({ left: 0 })
  const previousCounts = useRef<Record<string, number> | null>(null)
  const pendingLeadAlerts = useRef(0)
  const { installed, installAvailable, promptInstall } = usePWA()
  const permissions = ['owner', 'admin'].includes(String(me.role || '').toLowerCase())
    ? ['*']
    : me.permissions || []
  const allowed = (permission?: string) =>
    !permission || permissions.includes('*') || permissions.includes(permission)
  const canHandleInbox = permissions.includes('*') || permissions.includes('handle_conversations')
  const canManageLeads = permissions.includes('*') || permissions.includes('manage_assigned_leads')

  useEffect(() => {
    const resize = () => {
      const desktop = window.innerWidth >= 1024
      setPopover(null)
      setIsDesktop(desktop)
      setIsOpen(desktop)
    }
    resize()
    const breakpoint = window.matchMedia('(min-width: 1024px)')
    breakpoint.addEventListener('change', resize)
    return () => breakpoint.removeEventListener('change', resize)
  }, [])
  useEffect(() => {
    try {
      setCollapsed(window.localStorage.getItem('relaydesk_sidebar') === 'collapsed')
    } catch {}
  }, [])
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPopover(null)
        setSearch('')
        if (!isDesktop) setIsOpen(false)
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setIsOpen(true)
        setCollapsed(false)
        requestAnimationFrame(() => filterRef.current?.focus())
      }
    }
    window.addEventListener('keydown', keys)
    return () => {
      window.removeEventListener('keydown', keys)
    }
  }, [isDesktop, pathname])
  useEffect(() => {
    setPopover(null)
  }, [pathname])
  useEffect(() => {
    if (!canHandleInbox && !canManageLeads) return
    unlockSoundOnFirstInteraction()
    startRealtime() // Lead access alone is enough for lead alerts; inbox counts still require inbox access.
    if (!canHandleInbox) return
    const load = () =>
      api<any>('/api/inbox/counts')
        .then((result) => {
          const next: Record<string, number> = result.data || {}
          const before = previousCounts.current
          const leadAlertCount = pendingLeadAlerts.current
          pendingLeadAlerts.current = 0
          // GlobalHeader owns the lead toast; hide its matching Team-channel count toast.
          const arrived = before
            ? NEW_ACTIVITY.filter(
                ({ key }) => (next[key] || 0) > (before[key] || 0) && !(leadAlertCount && key === 'channel'),
              )
            : []
          if (arrived.length) {
            playChime()
            arrived.forEach(({ message }) => toast(message))
            console.info(
              '[inbox] new activity',
              arrived.map(({ key }) => key),
            )
          }
          if (
            before &&
            Object.keys(before).length === Object.keys(next).length &&
            Object.keys(next).every((k) => before[k] === next[k])
          )
            return
          previousCounts.current = next
          // Tasks = open conversations in a status that needs the team to act (same numbers as those Status items).
          setInboxCounts({
            ...next,
            tasks: TASK_STAGES.reduce((total, stage) => total + (next[`stage:${stage}`] || 0), 0),
          })
        })
        .catch((error) => console.warn('[inbox] sidebar counts failed', error))
    load()
    const stopPolling = pollVisible(load, 30000)
    let refreshTimer = 0
    const refresh = () => {
      window.clearTimeout(refreshTimer)
      refreshTimer = window.setTimeout(load, 250)
    }
    const onLeadCreated = () => {
      pendingLeadAlerts.current += 1
    }
    window.addEventListener('inbox:changed', load) // fired by the inbox page after assign / post / read
    window.addEventListener('inbox:counts-changed', refresh)
    if (canManageLeads) window.addEventListener('lead:created', onLeadCreated)
    return () => {
      stopPolling()
      window.clearTimeout(refreshTimer)
      window.removeEventListener('inbox:changed', load)
      window.removeEventListener('inbox:counts-changed', refresh)
      if (canManageLeads) window.removeEventListener('lead:created', onLeadCreated)
    }
  }, [canHandleInbox, canManageLeads]) // eslint-disable-line react-hooks/exhaustive-deps

  // Owners and admins hand out conversations; they never receive one (matches inbox_api._can_assign).
  const isAssigner = permissions.includes('*') || permissions.includes('assign_conversations')
  const logout = () => {
    stopRealtime()
    window.localStorage.removeItem('agentflow_token')
    window.location.href = '/login'
  }
  const installApp = async () => {
    setPopover(null)
    if (installAvailable && (await promptInstall())) return
    const isAppleMobile = /iPad|iPhone|iPod/.test(navigator.userAgent)
    toast(
      isAppleMobile
        ? 'To add RelayDesk to your Home Screen, tap Share in Safari, then Add to Home Screen.'
        : 'In Chrome or Edge, open the browser menu and choose Install RelayDesk or Install this site as an app.',
      { duration: 9000, icon: '↗' },
    )
  }
  const narrow = collapsed && isDesktop
  const toggleCollapsed = () => {
    const next = !collapsed
    setCollapsed(next)
    setPopover(null)
    try {
      window.localStorage.setItem('relaydesk_sidebar', next ? 'collapsed' : 'open')
    } catch {}
  }
  const close = () => {
    if (!isDesktop) setIsOpen(false)
  }

  /** Menus open next to their button, outside the sidebar, so they are never clipped (also when it is collapsed). */
  const openPopover = (name: Popover, event: React.MouseEvent<HTMLElement>, upward = false) => {
    if (popover === name) {
      setPopover(null)
      return
    }
    const rect = event.currentTarget.getBoundingClientRect()
    const left = narrow ? rect.right + 8 : Math.max(8, Math.min(rect.left, window.innerWidth - 296))
    if (name?.startsWith('group:')) {
      setAnchor({ left, top: Math.max(12, Math.min(rect.top, window.innerHeight - 438)) })
    } else
      setAnchor(
        upward
          ? { left, bottom: window.innerHeight - rect.top + 6 }
          : { left, top: narrow ? rect.top : rect.bottom + 6 },
      )
    setPopover(name)
  }
  const route = pathname === '/leads' && board ? '/leads?view=board' : pathname
  const activeHref = navigationGroups
    .flatMap((g) => g.items)
    .filter((x) => route === x.href || route.startsWith(x.href + '/'))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href
  const query = search.trim().toLowerCase()
  const groups = navigationGroups
    .map((group) => ({
      ...group,
      items: group.items.filter(
        (item) =>
          allowed(item.permission) &&
          !(
            process.env.NODE_ENV === 'production' &&
            process.env.NEXT_PUBLIC_LOCAL_CRM !== 'true' &&
            item.hiddenInProduction
          ) &&
          (!item.audience || (item.audience === 'assigners') === isAssigner) &&
          (!query || (group.label + ' ' + item.name).toLowerCase().includes(query)),
      ),
    }))
    .filter((g) => g.items.length)
  const compactGroup = narrow && groups.find((g) => popover === 'group:' + g.label)
  const done = () => {
    setSearch('')
    setPopover(null)
    close()
  }

  const menu = (items: MenuItem[], title?: string, footer?: ReactNode) => (
    <div className="app-popover" role="menu" style={{ left: anchor.left, top: anchor.top, bottom: anchor.bottom }}>
      {title && <div className="app-popover-title">{title}</div>}
      {items
        .filter((item) => allowed(item.permission))
        .map((item) => (
          <Link
            key={item.label}
            href={item.href}
            prefetch={false}
            role="menuitem"
            onClick={done}
            className="app-popover-item"
          >
            <item.icon aria-hidden="true" />
            <span>
              <b>{item.label}</b>
              {item.hint && <small>{item.hint}</small>}
            </span>
          </Link>
        ))}
      {footer}
    </div>
  )

  return (
    <>
      {isOpen && !isDesktop && (
        <button
          type="button"
          aria-label="Close navigation"
          className="app-nav-scrim"
          onClick={() => setIsOpen(false)}
        />
      )}
      <button
        type="button"
        aria-label={isOpen ? 'Close navigation' : 'Open navigation'}
        onClick={() => setIsOpen(!isOpen)}
        className="app-nav-toggle lg:hidden"
      >
        {isOpen ? <X /> : <Menu />}
      </button>
      <aside
        aria-label="Workspace sidebar"
        className={`app-sidebar rd-sidebar fixed inset-y-0 left-0 z-50 flex flex-col transition-transform lg:sticky lg:top-0 lg:h-screen ${isOpen ? 'translate-x-0' : '-translate-x-full'} lg:translate-x-0 ${narrow ? 'is-collapsed' : ''}`}
      >
        <Link
          href="/dashboard"
          onClick={close}
          className="app-sidebar-brand"
          title={me.workspace_name || 'RelayDesk'}
        >
          <span className="app-sidebar-brandmark">
            <BrandMark size={36} />
          </span>
          <span>
            <strong>RelayDesk</strong>
            <small>{me.workspace_name || 'Workspace'}</small>
          </span>
        </Link>

        <div className="rd-quick">
          {!narrow && (
            <div className="rd-find">
              <Search size={16} />
              <input
                aria-label="Find a page"
                ref={filterRef}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Find a page"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') document.querySelector<HTMLAnchorElement>('.rd-nav a')?.click()
                }}
              />
              {search ? (
                <button type="button" aria-label="Clear search" onClick={() => setSearch('')}>
                  <X size={14} />
                </button>
              ) : (
                <kbd>Ctrl K</kbd>
              )}
            </div>
          )}
          <button
            type="button"
            className="rd-create"
            aria-haspopup="menu"
            aria-expanded={popover === 'new'}
            title="Create"
            aria-label="Create"
            onClick={(e) => openPopover('new', e)}
          >
            <Plus size={17} />
          </button>
        </div>
        <nav className="rd-nav" aria-label="Workspace navigation">
          {!groups.length && <p>No matching pages</p>}
          {groups.map((group) => {
            const focused = group.items.some((i) => i.href === activeHref)
            const basic = ['Workspace', 'Conversations', 'Scheduling'].includes(group.label)
            const expanded = basic || (!narrow && (!!query || !(collapsedGroups[group.label] ?? !focused)))
            const GroupIcon = group.icon
            return (
              <section key={group.label} className={basic ? 'rd-nav-primary' : 'rd-nav-secondary'}>
                {narrow && !basic && (
                  <button
                    className={'rd-group' + (focused ? ' current' : '')}
                    aria-haspopup="menu"
                    aria-expanded={compactGroup === group}
                    aria-label={group.label}
                    title={group.label}
                    onClick={(e) => openPopover(`group:${group.label}`, e)}
                  >
                    <GroupIcon size={18} />
                  </button>
                )}
                {!basic &&
                  !narrow &&
                  groups.find((g) => ['Voice & AI', 'Integrations', 'Team & account'].includes(g.label)) ===
                    group && <h2>Tools &amp; settings</h2>}
                {!narrow &&
                  (basic ? (
                    <h2>{group.label}</h2>
                  ) : (
                    <button
                      type="button"
                      className={'rd-group' + (focused ? ' current' : '')}
                      aria-expanded={expanded}
                      onClick={() => setCollapsedGroups((prev) => ({ ...prev, [group.label]: expanded }))}
                    >
                      <GroupIcon size={18} />
                      <span>{group.label}</span>
                      <ChevronDown size={15} />
                    </button>
                  ))}
                {expanded &&
                  group.items.map((item) => {
                    const count = item.countKey ? inboxCounts[item.countKey] : 0
                    const active = item.href === activeHref
                    return (
                      <Link
                        key={item.href}
                        title={item.name}
                        aria-label={item.name}
                        aria-current={active ? 'page' : undefined}
                        href={item.href}
                        prefetch={false}
                        onClick={(event) => {
                          if (event.ctrlKey || event.metaKey || event.shiftKey) return
                          close()
                          setSearch('')
                        }}
                      >
                        <item.icon size={18} aria-hidden />
                        {!narrow && <span>{item.name}</span>}
                        {!!count && <b className={item.alert ? 'hot' : ''}>{count}</b>}
                      </Link>
                    )
                  })}
              </section>
            )
          })}
        </nav>
        <div className="app-sidebar-bottom">
          <div className="app-user-row">
            {!narrow && (
              <button
                type="button"
                className="app-collapse-button"
                title="Help and support"
                aria-label="Help and support"
                aria-haspopup="menu"
                aria-expanded={popover === 'help'}
                onClick={(event) => openPopover('help', event, true)}
              >
                <LifeBuoy size={16} />
              </button>
            )}
            <button
              type="button"
              className="app-user-card"
              aria-haspopup="menu"
              aria-expanded={popover === 'user'}
              title={me.name || me.email || 'Account'}
              onClick={(event) => openPopover('user', event, true)}
            >
              <span className="app-user-avatar">{initials(me.name || me.email)}</span>
              <span className="app-user-text">
                <strong>{me.name ? titleCase(me.name) : me.email || 'Signed in'}</strong>
                <small>{roleLabel(me.role || '')}</small>
              </span>
              <ChevronDown className="app-user-chevron" />
            </button>
            {isDesktop && (
              <button
                type="button"
                className="app-collapse-button"
                onClick={toggleCollapsed}
                title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              >
                {collapsed ? <ChevronsRight /> : <ChevronsLeft />}
              </button>
            )}
          </div>
        </div>
      </aside>

      {popover && (
        <button
          type="button"
          aria-label="Close menu"
          className="app-popover-scrim"
          onClick={() => setPopover(null)}
        />
      )}
      {compactGroup &&
        menu(
          compactGroup.items.map((item) => ({ ...item, label: item.name })),
          compactGroup.label,
        )}
      {popover === 'new' && menu(NEW_ACTIONS, 'Create new')}
      {popover === 'help' && (
        <div className="app-popover" role="menu" style={{ left: anchor.left, bottom: anchor.bottom }}>
          <div className="app-popover-title">Help and support</div>
          <div className="app-popover-note">
            <BookOpen aria-hidden="true" />
            <span>
              <b>Inbox shortcuts</b>
              <small>J / K or ↑ / ↓ move through conversations · E closes or reopens · / jumps to search</small>
            </span>
          </div>
          <div className="app-popover-note">
            <LifeBuoy aria-hidden="true" />
            <span>
              <b>Need a hand?</b>
              <small>
                {isAssigner
                  ? 'Use Find a page to open team settings, integrations or voice tools.'
                  : 'Ask your workspace admin, or message the team channel.'}
              </small>
            </span>
          </div>
          {allowed('handle_conversations') && (
            <Link href="/inbox/channel" role="menuitem" onClick={done} className="app-popover-item">
              <Hash aria-hidden="true" />
              <span>
                <b>Message the team</b>
              </span>
            </Link>
          )}
        </div>
      )}
      {popover === 'user' &&
        menu(
          [
            { label: 'My account', href: '/settings/account', icon: UserRound },
            { label: 'Team', href: '/settings/team', icon: UserCog, permission: 'manage_team' },
          ],
          me.email,
          <>
            {!installed && (
              <button type="button" role="menuitem" onClick={installApp} className="app-popover-item">
                <Download aria-hidden="true" />
                <span>
                  <b>Install RelayDesk</b>
                  <small>Open it from your desktop or home screen</small>
                </span>
              </button>
            )}
            <button type="button" role="menuitem" onClick={logout} className="app-popover-item is-danger">
              <LogOut aria-hidden="true" />
              <span>
                <b>Sign out</b>
              </span>
            </button>
          </>,
        )}
    </>
  )
}
