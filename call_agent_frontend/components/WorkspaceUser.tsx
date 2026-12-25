'use client'
import { createContext, useContext } from 'react'

type User = {
  id: string
  name: string
  email: string
  phone?: string
  timezone?: string
  role: string
  permissions?: string[]
}
export const UpdateProfile = createContext<(profile: User) => void>(() => {})
export const WorkspaceUser = createContext<User | null>(null)
export function useWorkspaceUser() {
  const user = useContext(WorkspaceUser)
  if (!user) throw new Error('A signed-in workspace is required')
  const can = (permission: string) =>
    ['owner', 'admin'].includes(user.role?.toLowerCase()) ||
    !!user.permissions?.some((p) => p === '*' || p === permission)
  return { user, can }
}

/** Keep live events connected. Only suspend backup polling while the page is hidden. */
export function pollVisible(load: () => void, delay: number) {
  const run = () => {
    if (!document.hidden) load()
  }
  const timer = window.setInterval(run, delay)
  document.addEventListener('visibilitychange', run)
  return () => {
    window.clearInterval(timer)
    document.removeEventListener('visibilitychange', run)
  }
}
