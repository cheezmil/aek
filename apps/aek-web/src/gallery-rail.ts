/**
 * Gallery rail bridge: the style-gallery SPA (aek-ui-gallery, embedded in the
 * art panel's full-bleed iframe) posts its filter controls UP to the host so
 * the host's secondary rail (`PluginSubNav`) can render them. The host
 * echoes user actions back DOWN as commands.
 *
 * BQ14 (m01855 ①): the retired TopBar's tabs / stat + the 4 pool chips + the
 * grouped style list live in the host secondary rail; the SPA keeps its own
 * state as the single source of truth and mirrors it here. M round (m01855):
 * the pool search box moved back into the SPA's main content area, so no
 * search row / search command crosses the wire. The wire types are a
 * plain-data mirror of the SPA's `rail-client.ts` (`aek-gallery-rail` up,
 * `aek-gallery-cmd` down) — no `ReactNode` crosses the iframe boundary, so
 * both sides stay loosely coupled and the shapes stay JSON-serializable.
 */
import { useSyncExternalStore } from 'react'

/* ---- wire types (mirror the SPA's rail-client.ts) ---- */

export interface GalleryRailCmd {
  // N round (m03493 ⑦): the style/compare tabs are retired — no `tab` command
  // crosses the wire anymore. `view` = the chip-pool toggle; `select` = a style row.
  action: 'view' | 'select'
  view?: 'fav' | 'light' | 'dark' | 'unclass'
  id?: string
}

export interface GalleryRailRow {
  id: string
  label: string
  badge?: number | null
  active?: boolean
  /** 3 swatch chips (bg / accent / accent-deep) for style rows. */
  colors?: [string, string, string]
  /**
   * The command to post back to the SPA when the row is acted on. Absent for
   * non-clickable rows (the `stat` line) — the host must not treat their
   * click as an action.
   */
  cmd?: GalleryRailCmd
  /** Special row kind the SPA marks: the N / N stat line. */
  kind?: 'stat'
}

export interface GalleryRailSection {
  key: string
  title: string
  rows: GalleryRailRow[]
  defaultOpen?: boolean
}

export interface GalleryRailModel {
  sections: GalleryRailSection[]
}

const MSG_RAIL = 'aek-gallery-rail'
const MSG_CMD = 'aek-gallery-cmd'

/* ---- the SPA→host direction (the model arrives via postMessage) ---- */

let model: GalleryRailModel | null = null
const listeners = new Set<() => void>()

function notify(): void {
  listeners.forEach((listener) => { listener() })
}

window.addEventListener('message', (event: MessageEvent) => {
  const data = event.data as { type?: unknown; model?: unknown } | null
  if (data === null || typeof data !== 'object') return
  if (data.type !== MSG_RAIL) return
  const candidate = data.model as { sections?: unknown } | null
  if (candidate === null || typeof candidate !== 'object' || !Array.isArray(candidate.sections)) return
  model = candidate as GalleryRailModel
  notify()
})

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/**
 * The gallery rail model the SPA last posted, or `null` until the first
 * message arrives.
 */
export function useGalleryRail(): GalleryRailModel | null {
  return useSyncExternalStore(subscribe, () => model, () => model)
}

/* ---- the host→SPA direction (commands are posted to the art iframe) ---- */

const artIframes = new Set<HTMLIFrameElement>()

/**
 * Ref callback for the art panel's `<iframe>`: register it on mount, drop it
 * on unmount. The iframe keeps its SPA loaded (keep-alive), so the command
 * target survives panel switches.
 */
export function registerArtIframe(iframe: HTMLIFrameElement | null): void {
  // React's ref callback passes `null` on unmount — the art iframe is
  // keep-alive for the app's lifetime, so a null just clears the slot.
  if (iframe === null) {
    for (const member of artIframes) {
      // the ref only ever addresses its own element; drop every registered
      // frame the moment any art iframe ref goes null.
      artIframes.delete(member)
    }
    return
  }
  artIframes.add(iframe)
}

/**
 * Echo a user action back to the SPA; it applies the command to its own
 * state and re-posts the model.
 */
export function postGalleryCmd(cmd: GalleryRailCmd): void {
  for (const iframe of artIframes) {
    try {
      iframe.contentWindow?.postMessage({ type: MSG_CMD, cmd }, '*')
    } catch {
      // detached frame — the SPA's next model post retries the state.
    }
  }
}
