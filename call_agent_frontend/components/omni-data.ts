import {
  Activity,
  AlertTriangle,
  AtSign,
  BarChart3,
  BrainCircuit,
  CalendarDays,
  CircleDollarSign,
  Headphones,
  Hash,
  Inbox,
  KanbanSquare,
  LayoutDashboard,
  ListChecks,
  MailCheck,
  MessagesSquare,
  Mic2,
  PhoneCall,
  PhoneForwarded,
  Radio,
  Settings2,
  ShoppingBag,
  Store,
  UserCheck,
  UserCog,
  UserRound,
  Users,
  UserX,
  FolderOpen,
  Globe,
  SlidersHorizontal,
  Workflow,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { STAGES } from './stages'

/** Statuses that mean the team has something to do: their open conversations make up the Tasks page and tile count. */
export const TASK_STAGES = ['outreach', 'scheduling', 'follow_up', 'servicing', 'payment_collection']

// countKey: the item shows the matching number from GET /api/inbox/counts as a badge.
// audience: 'assigners' (owners/admins, who hand out conversations) or 'assignees' (everyone else, who receive them).
type NavLink = {
  name: string
  href: string
  icon: LucideIcon
  permission?: string
  countKey?: string
  audience?: 'assigners' | 'assignees'
  alert?: boolean
  hiddenInProduction?: boolean
}
export const navigationGroups: { label: string; icon: LucideIcon; items: NavLink[] }[] = [
  {
    label: 'Workspace',
    icon: LayoutDashboard,
    items: [
      { name: 'Dashboard', href: '/dashboard', icon: LayoutDashboard, permission: 'view_dashboard' },
      { name: 'Tasks', href: '/tasks', icon: ListChecks, permission: 'handle_conversations', countKey: 'tasks' },
      { name: 'Contacts', href: '/leads', icon: Users, permission: 'manage_assigned_leads' },
      { name: 'Pipeline', href: '/leads?view=board', icon: KanbanSquare, permission: 'manage_assigned_leads' },
      { name: 'Automations', href: '/automations', icon: Workflow, permission: 'manage_automations' },
    ],
  },
  {
    label: 'Conversations',
    icon: Inbox,
    items: [
      { name: 'Inbox', href: '/inbox', icon: Inbox, permission: 'handle_conversations', countKey: 'all' },
      { name: 'Call history', href: '/calls', icon: PhoneCall, permission: 'handle_calls' },
    ],
  },
  {
    label: 'Inbox folders',
    icon: FolderOpen,
    items: [
      {
        name: 'Unassigned',
        href: '/inbox/unassigned',
        icon: UserX,
        permission: 'handle_conversations',
        countKey: 'unassigned',
      },
      {
        name: 'Assigned to you',
        href: '/inbox/mine',
        icon: UserCheck,
        permission: 'handle_conversations',
        countKey: 'mine',
        audience: 'assignees',
      },
      {
        name: 'Assigned',
        href: '/inbox/assigned',
        icon: Users,
        permission: 'handle_conversations',
        countKey: 'assigned',
        audience: 'assigners',
      },
      {
        name: 'Mentions',
        href: '/inbox/mentioned',
        icon: AtSign,
        permission: 'handle_conversations',
        countKey: 'mentioned',
        alert: true,
      },
      {
        name: 'Failed calls',
        href: '/inbox/failed',
        icon: AlertTriangle,
        permission: 'handle_conversations',
        countKey: 'failed',
        alert: true,
      },
      {
        name: 'Team channel',
        href: '/inbox/channel',
        icon: Hash,
        permission: 'handle_conversations',
        countKey: 'channel',
        alert: true,
      },
    ],
  },
  {
    label: 'Conversation status',
    icon: Activity,
    items: STAGES.map((stage) => ({
      name: stage.label,
      href: '/inbox/status/' + stage.id,
      icon: stage.icon,
      permission: 'handle_conversations',
      countKey: 'stage:' + stage.id,
    })),
  },
  {
    label: 'Scheduling',
    icon: CalendarDays,
    items: [
      { name: 'Bookings', href: '/bookings', icon: CalendarDays, permission: 'handle_conversations' },
      { name: 'Channels', href: '/bookings/channels', icon: MessagesSquare, permission: 'manage_workspace' },
      {
        name: 'Configuration',
        href: '/bookings/configuration',
        icon: SlidersHorizontal,
        permission: 'manage_workspace',
      },
    ],
  },
  {
    label: 'Voice & AI',
    icon: Radio,
    items: [
      { name: 'Voice overview', href: '/voice', icon: Radio, permission: 'handle_calls' },
      { name: 'Test call', href: '/voice/browser-test', icon: Headphones, permission: 'handle_calls' },
      { name: 'Voice regression tests', href: '/voice/regression', icon: Headphones, permission: 'manage_agents' },
      { name: 'Agent settings', href: '/voice/agent', icon: UserCog, permission: 'manage_agents' },
      { name: 'Knowledge', href: '/brain/knowledge', icon: BrainCircuit, permission: 'manage_data' },
      { name: 'Voice providers', href: '/voice/providers', icon: Mic2, permission: 'manage_integrations' },
      { name: 'Languages', href: '/voice/languages', icon: Globe, permission: 'manage_integrations' },
      {
        name: 'Call forwarding',
        href: '/settings/call-forwarding',
        icon: PhoneForwarded,
        permission: 'handle_calls',
      },
      { name: 'Cost planner', href: '/voice/pricing', icon: CircleDollarSign, permission: 'manage_integrations' },
    ],
  },
  {
    label: 'Integrations',
    icon: ShoppingBag,
    items: [
      { name: 'All integrations', href: '/integrations', icon: Workflow, permission: 'manage_integrations' },
      { name: 'Catalogue imports', href: '/brain/knowledge#sources', icon: Store, permission: 'manage_data' },
      { name: 'Store data', href: '/integrations/shopify/store', icon: Store, permission: 'manage_integrations' },
      {
        name: 'Shopify access',
        href: '/integrations/shopify',
        icon: ShoppingBag,
        permission: 'manage_integrations',
      },
      {
        name: 'Email review',
        href: '/campaigns',
        icon: MailCheck,
        permission: 'manage_automations',
        hiddenInProduction: true,
      },
    ],
  },
  {
    label: 'Team & account',
    icon: Settings2,
    items: [
      { name: 'Integration refresh', href: '/settings/integration-refresh', icon: Settings2, permission: 'manage_integrations' },
      { name: 'Team members', href: '/settings/team', icon: UserCog, permission: 'manage_team' },
      { name: 'Team performance', href: '/settings/team/performance', icon: BarChart3, permission: 'manage_team' },
      { name: 'My account', href: '/settings/account', icon: UserRound },
    ],
  },
]

export const omniNavigation = navigationGroups.flatMap((group) => group.items)

const extraPages: Record<string, { section: string; title: string }> = {
  '/': { section: 'Workspace', title: 'Operations overview' },
  '/login': { section: '', title: 'Sign in' },
  '/signup': { section: '', title: 'Create account' },
  '/invite/accept': { section: '', title: 'Accept invite' },
  '/voice/calls/': { section: 'Inbound voice', title: 'Call details' },
  '/voice/agent': { section: 'Inbound voice', title: 'Agent settings' },
  '/settings/team/performance': { section: 'Settings', title: 'Team performance' },
  '/leads/': { section: 'CRM', title: 'Lead details' },
  '/tasks': { section: 'Inbox', title: 'Tasks' },
  '/tasks/requests': { section: 'Workspace', title: 'Team requests' },
  '/bookings': { section: 'CRM', title: 'Bookings' },
  '/reserve/': { section: '', title: 'Reserve a time' },
}

/** Section and page name for a route, taken from the sidebar so the header and tab title always match it. */
export function pageInfo(pathname: string): { section: string; title: string } {
  for (const group of navigationGroups) {
    const exact = group.items.find((item) => item.href === pathname)
    if (exact) return { section: group.label, title: exact.name }
  }
  const extra = Object.keys(extraPages)
    .filter((prefix) => (prefix === '/' ? pathname === '/' : pathname.startsWith(prefix)))
    .sort((a, b) => b.length - a.length)[0]
  if (extra) return extraPages[extra]
  const matches = navigationGroups.flatMap((group) =>
    group.items
      .filter((item) => pathname.startsWith(item.href))
      .map((item) => ({ section: group.label, title: item.name, length: item.href.length })),
  )
  const best = matches.sort((a, b) => b.length - a.length)[0]
  return best ? { section: best.section, title: best.title } : { section: '', title: '' }
}
