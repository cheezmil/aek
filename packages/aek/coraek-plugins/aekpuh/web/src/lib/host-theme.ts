/**
 * BQ21-4: follow the webui host style (`aek.uiStyle: "follow"`).
 *
 * The console host (apps/aek-web) ties its `--aek-*` design tokens to the
 * shadcn/tailwind CSS variables this SPA consumes (`--background`,
 * `--primary`, …). On every host re-skin it reads those RESOLVED shadcn
 * values off its own <html> and broadcasts them into follow-style plugin
 * iframes via `postMessage({ type: 'aek-host-theme', vars })` (see
 * `art-global-theme.pushHostThemeToIframes`). This module applies the
 * broadcast vars to the SPA's own <html>, replacing the static `globals.css`
 * defaults so the panel re-skins with the host live theme, and mirrors the
 * host's live `.dark` flag onto the SPA <html> so its own `dark:` utilities
 * follow too. No palette math or
 * token mapping is duplicated here — the host reads the resolved values, the
 * SPA just applies them. An empty `vars` object (host reset to default skin
 * or no follow-style registration) clears the inline overrides.
 *
 * The listener is a no-op in the desktop popup window (the host theme engine
 * isn't there to broadcast) and is simply never reached for `custom`-style
 * plugins, because the host only registers follow-style iframes.
 *
 * @module @cheezmil/aek-quick-prompt/web/src/lib/host-theme
 */
const MSG_TYPE = 'aek-host-theme'

/** The var keys currently applied inline (cleared on each new broadcast). */
let applied = new Set<string>()
let started = false

export interface HostThemeVars {
  type: typeof MSG_TYPE
  /** The derived `--aek-*` set; empty object = the host reset to the default skin. */
  vars: Record<string, string>
  /** The host's live `.dark` state — the SPA mirrors it onto its own <html>
   *  so its `dark:` utilities and `.dark` token table follow the host. */
  dark?: boolean
}

/**
 * Apply one broadcast to the document, replacing the previous inline set.
 * An empty `vars` object clears every override so the SPA falls back to its
 * static `globals.css` design tokens (= the host default skin).
 */
function applyVars(vars: Record<string, string>): void {
  const el = document.documentElement
  for (const key of applied) el.style.removeProperty(key)
  applied = new Set()
  for (const [key, value] of Object.entries(vars)) {
    if (value === '') continue
    el.style.setProperty(key, value)
    applied.add(key)
  }
}

/**
 * Start the host-theme listener. Idempotent (a guard prevents duplicate
 * listeners under HMR). Call once, on SPA startup.
 */
export function startHostThemeSync(): void {
  if (started || typeof window === 'undefined') return
  started = true
  window.addEventListener('message', (event: MessageEvent) => {
    const data = event.data as HostThemeVars | null
    if (data === null || typeof data !== 'object') return
    if (data.type !== MSG_TYPE) return
    if (data.vars === null || typeof data.vars !== 'object') return
    applyVars(data.vars)
    if (typeof data.dark === 'boolean') {
      // The SPA's `dark:` utilities / `.dark` token table key off its OWN
      // <html> class — mirror the host's live tone onto it.
      document.documentElement.classList.toggle('dark', data.dark)
    }
  })
}
