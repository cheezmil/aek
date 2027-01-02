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

interface HashRouter {
  path: string
  navigate: (path: string) => void
}
