/**
 * Minimal hash router for the 3-page selective build (快捷提示词 / 设置 / 翻译).
 *
 * Routes mirror the former vue-router setup: '/', '/settings', '/llm-translate'.
 * The AEK console embeds the SPA in iframes whose src already carries the
 * desired hash (`/ui/quick-prompt/#/settings` etc.), so the router simply
 * follows `location.hash`. The desktop aux-window restores the last visited
 * page on startup (localStorage), matching the original aekqp behavior.
 */
import { useCallback, useEffect, useState } from 'react'
import { aekAux } from '@/types/host'

// Use localStorage to persist last page across app restarts
// 使用与 aekqp 无关的键名（禁止携带真实用户名）/ neutral key, no real username
export const LAST_VISITED_PAGE_KEY = 'aek_quick_prompt_lastVisitedPage'

const KNOWN_PATHS = ['/', '/settings', '/llm-translate']

/** Normalize `location.hash` to a route path (fallback to current default). */
const hashPath = (): string => {
  const hash = window.location.hash.replace(/^#/, '')
  if (KNOWN_PATHS.includes(hash)) return hash
  return hash === '' ? '/' : hash
}

export interface HashRouter {
  path: string
  navigate: (path: string) => void
}

export function useHashRouter(): HashRouter {
  const [path, setPath] = useState<string>(() => (typeof window === 'undefined' ? '/' : hashPath()))

  useEffect(() => {
    const onHashChange = () => setPath(hashPath())
    window.addEventListener('hashchange', onHashChange)
    // Save last visited page when the route changes
    try {
      localStorage.setItem(LAST_VISITED_PAGE_KEY, path)
    } catch {
      /* ignore */
    }
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [path])

  const navigate = useCallback((next: string) => {
    if (KNOWN_PATHS.includes(next)) {
      window.location.hash = next
    }
  }, [])

  // Restore the last page on initial load, desktop only.
  // 仅在桌面（aekAux 存在）时恢复；console 嵌入尊重 iframe 里显式指定的 hash。
  useEffect(() => {
    if (aekAux() === undefined) return
    let lastPage = '/'
    try {
      lastPage = localStorage.getItem(LAST_VISITED_PAGE_KEY) || '/'
    } catch {
      /* ignore */
    }
    if (lastPage !== '/' && lastPage !== hashPath() && KNOWN_PATHS.includes(lastPage)) {
      window.location.hash = lastPage
    }
  }, [])

  return { path, navigate }
}
