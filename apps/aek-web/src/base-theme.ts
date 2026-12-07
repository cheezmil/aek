/**
 * BQ round (m10857 item 5): the base appearance of the whole webui —
 * `light` (default) / `dark` / `auto` (follow the OS color scheme). The
 * value is persisted through the settings layer (`aek-home.baseTheme`,
 * rendered by the settings page from settings-schema.ts); this module
 * applies it as the `.dark` class on `<html>`, which index.css's dark
 * palette table targets and Tailwind's `dark:` variant already knows.
 *
 * @module @cheezmil/aek-web/src/base-theme
 */
import { useEffect, useRef } from 'react'

import { usePref } from './preferences.tsx'
import { clearGlobalThemeOverride } from './art-global-theme.ts'

export type BaseTheme = 'light' | 'dark' | 'auto'

/** usePref parser — anything not one of the three states falls back. */
export function parseBaseTheme(raw: unknown): BaseTheme | undefined {
  return raw === 'light' || raw === 'dark' || raw === 'auto' ? raw : undefined
}

function setDark(on: boolean): void {
  document.documentElement.classList.toggle('dark', on)
}

/** Apply a base theme to the document; returns a cleanup function. */
export function applyBaseTheme(theme: BaseTheme): () => void {
  if (theme !== 'auto') {
    setDark(theme === 'dark')
    return () => { setDark(false) }
  }
  const mq = window.matchMedia('(prefers-color-scheme: dark)')
  setDark(mq.matches)
  const onChange = (e: MediaQueryListEvent): void => { setDark(e.matches) }
  mq.addEventListener('change', onChange)
  return () => {
    mq.removeEventListener('change', onChange)
    setDark(false)
  }
}

/**
 * Read the persisted `aek-home.baseTheme` setting (default `light`) and
 * keep the document in sync with it — including live OS-scheme changes
 * while in `auto` mode. Call once at the console root (Home.tsx).
 */
export function useBaseTheme(): void {
  const [theme] = usePref<BaseTheme>('aek-home.baseTheme', 'light', parseBaseTheme)
  // N round (m03493 ③) + this round: the SAME `aek-home.baseTheme` value is
  // also written by the settings page's base-appearance control, not just the
  // primary-sidebar footer cycle. A pinned gallery skin inlines 21 `--aek-*`
  // source tokens on `<html>` that mask `.dark`, so a light/dark flip looks
  // like nothing happened until the override is cleared. The footer cycle
  // already clears it; mirror that here so the settings-page path clears too.
  const prevRef = useRef<BaseTheme>(theme)
  useEffect(() => {
    if (prevRef.current !== theme) {
      prevRef.current = theme
      clearGlobalThemeOverride()
    }
    return applyBaseTheme(theme)
  }, [theme])
}
