/** Preserve only a validated staff booking ID through login, never a redirect URL. */
export function loginPath() {
  const id = new URLSearchParams(window.location.search).get('id')
  return window.location.pathname === '/bookings' && id && /^[a-f0-9]{32}$/.test(id)
    ? '/login?booking=' + id
    : '/login'
}

export function afterLogin(user: { role?: string; permissions?: string[] } = {}) {
  const id = new URLSearchParams(window.location.search).get('booking')
  const canOpen =
    ['owner', 'admin'].includes(user.role || '') ||
    user.permissions?.some((p) => p === '*' || p === 'handle_conversations')
  return id && /^[a-f0-9]{32}$/.test(id) && canOpen ? '/bookings?id=' + id : landingPage(user)
}

/** Send each signed-in team member to a workspace page they can open. */
export function landingPage(user: { role?: string; permissions?: string[] } = {}) {
  const rights = user.permissions || []
  if (['owner', 'admin'].includes(user.role || '') || rights.includes('*') || rights.includes('view_dashboard'))
    return '/dashboard'
  if (rights.includes('handle_conversations')) return '/inbox'
  if (rights.includes('handle_calls')) return '/calls'
  if (rights.includes('manage_assigned_leads')) return '/leads'
  return '/settings/account'
}
