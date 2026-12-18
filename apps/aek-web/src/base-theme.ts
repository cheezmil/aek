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
import { useEffect } from 'react'

import { usePref, PREFS_API } from './preferences.tsx'
import { pushHostAppearance } from './appearance-bridge.ts'
import { clearGlobalThemeOverride, pushHostThemeToIframes } from './art-global-theme.ts'

export type BaseTheme = 'light' | 'dark' | 'auto'

/** usePref parser — anything not one of the three states falls back. */
export function parseBaseTheme(raw: unknown): BaseTheme | undefined {
  return raw === 'light' || raw === 'dark' || raw === 'auto' ? raw : undefined
}

function setDark(on: boolean): void {
  document.documentElement.classList.toggle('dark', on)
  // BQ21-4 sibling (m01651): a custom-style SPA that renders the host's base
  // look (the style gallery's AEK base entries) tracks this flip through the
  // appearance-bridge broadcast, so the console never goes half-dark /
  // half-light.
  pushHostAppearance()
  // BQ21-4 follow-style twin: the resolved shadcn vars (index.css §2 maps
  // them onto the `--aek-*` tables, so a `.dark` flip moves them too) must be
  // re-pushed to every registered follow-style panel iframe, or the host
  // chrome repaints while a live /ui/* panel (websearch, quick-prompt, …)
  // keeps its old skin — the half-dark / half-light state the footer
  // light/dark flip used to leave behind. setDark is the single write point
  // for the host's `.dark` class (footer cycle, settings select, auto-mode
  // OS switch, the gallery's `aek-set-base-theme`), so this is the single
  // follow-style re-skin point too.
  pushHostThemeToIframes()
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
  // m02094: this hook is now a PURE tone applier — it no longer clears a
  // pinned texture. Token ownership moved entirely to `aek-art-global-theme`
  // (the gallery's `applyGlobalTheme` pins/clears the 21 `--aek-*` tokens on
  // base-spec vs texture-spec selection). Previously a baseTheme change wiped
  // the override here, so the style gallery's tone sync (which also moves
  // `aek-home.baseTheme`) would instantly delete the skin it had just pinned.
  useEffect(() => {
    return applyBaseTheme(theme)
  }, [theme])
}

/**
 * THE single shared base-appearance writer (m02094 user ask — "切换那个函数
 * 固定用同一个"): every light/dark switch in the console converges here. The
 * footer sun/moon cycle button, the settings select (via `usePref` → this
 * module's apply), and the style gallery's base/texture entry picks (via the
 * `aek-set-base-theme` message handled in `main.tsx`) all end in this ONE
 * function, so `<html>.dark` has exactly one imperative writer and the
 * chrome + the stage can never read as half-dark / half-light.
 *
 * It persists `aek-home.baseTheme`, applies the tone to `<html>.dark`
 * (`setDark` is the class write point and also pushes the appearance
 * broadcast to registered SPAs), and dispatches `aek-pref-external` so the
 * host's React pref map (the footer icon + the settings select) picks up a
 * value written from outside React (the gallery iframe). `auto` pins the
 * current OS scheme at this instant.
 *
 * `clearTexture` (manual appearance flips only): a pinned gallery skin inlines
 * 21 `--aek-*` tokens on `<html>` that mask `.dark`, so a manual light/dark
 * flip looks like nothing happened until the override is cleared. The footer
 * cycle passes `true`; the style gallery's tone sync (which just set the skin)
 * leaves it unset so its own pin survives.
 */
export function setBaseAppearance(theme: BaseTheme, opts?: { clearTexture?: boolean }): void {
  if (opts?.clearTexture) clearGlobalThemeOverride()
  void fetch(PREFS_API, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ key: 'aek-home.baseTheme', value: theme }),
  }).catch(() => { /* host unreachable: the local apply below still lands */ })
  if (theme === 'auto') setDark(window.matchMedia('(prefers-color-scheme: dark)').matches)
  else setDark(theme === 'dark')
  window.dispatchEvent(new CustomEvent('aek-pref-external', { detail: { key: 'aek-home.baseTheme', value: theme } }))
}
