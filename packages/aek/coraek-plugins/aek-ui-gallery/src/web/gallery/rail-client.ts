/**
 * BQ14 (m01855 ①): the SPA-side half of the host's 风格画廊 secondary rail
 * (`apps/aek-web/src/gallery-rail.ts` + `GalleryRail.tsx`). The panel's own left control
 * column (the style/compare tabs, the 4 pool chips, and the filtered style
 * pool) now renders in the HOST's `PluginSubNav` secondary rail instead of in
 * the SPA — so this module emits the rail model up to the embedding console and
 * applies the host's commands (switch tab / view / select a style) back into
 * the panel's state.
 *
 * Reuses the existing SPA→host channel: `window.parent.postMessage` with the
 * page origin (a standalone page load with no parent is a harmless no-op —
 * see global-client.ts).
 *
 * @module @cheezmil/aek-ui-gallery/src/web/gallery/rail-client
 */
import type { GalleryTab, ViewSel } from './spec.ts'

/** One host-rail row command the SPA executes when the user interacts. */
export interface RailCmd {
  /**
   * `select` = click a style row; `tab` / `view` = the chrome toggles.
   * (M round: the pool-filter search box moved back into the panel's own main
   * content area, so there is no `search` command crossing the wire.)
   */
  action: 'tab' | 'view' | 'select'
  tab?: GalleryTab
  view?: ViewSel
  id?: string
}

/** One row of a host-rail section (label + optional swatch + optional badge). */
export interface RailRowModel {
  /** Stable row id (used as the React key host-side). */
  id: string
  /** Visible label (already localized by the SPA — the host renders it as-is). */
  label: string
  /** Optional trailing count badge (shown only when > 0; `null` = none). */
  badge?: number | null
  /** Whether this row is the active one (the rail highlight). */
  active?: boolean
  /** [bg, accent, accent2] swatch colors for a style row. */
  colors?: [string, string, string]
  /**
   * Row affordance. `stat` = a read-only count label (no click, no
   * highlight). Absent = a normal clickable row.
   */
  kind?: 'stat'
  /**
   * The command the host posts back when the row is clicked. Absent for
   * non-clickable rows (the `stat` line) — the host must not treat their
   * click as an action.
   */
  cmd?: RailCmd
}

/** One collapsible section of the host rail. */
export interface RailSectionModel {
  /** Stable section key (React key + collapse-state key). */
  key: string
  /** Section heading label (localized). */
  title: string
  /** The section's rows. */
  rows: RailRowModel[]
  /** Open by default. @default true */
  defaultOpen?: boolean
}

/** The full rail model the SPA emits up to the host. */
export interface RailModel {
  sections: RailSectionModel[]
}

const MSG_RAIL = 'aek-gallery-rail'
const MSG_CMD = 'aek-gallery-cmd'

/** Emit the rail model up to the embedding console (no-op when standalone). */
export const postRailModel = (model: RailModel): void => {
  if (window.parent === window) return
  window.parent.postMessage({ type: MSG_RAIL, model }, window.location.origin)
}

/**
 * Listen for the host's rail commands; returns an unsubscribe. The host only
 * ever posts its OWN origin, so a foreign-origin `aek-gallery-cmd` is ignored.
 * @param handler - invoked with each parsed command.
 */
export const listenRailCmd = (handler: (cmd: RailCmd) => void): (() => void) => {
  const listener = (e: MessageEvent): void => {
    if (e.origin !== window.location.origin) return
    const d = e.data as { type?: unknown; cmd?: unknown } | null
    if (!d || d.type !== MSG_CMD) return
    const cmd = d.cmd as RailCmd | undefined
    if (cmd === undefined || typeof cmd !== 'object' || typeof cmd.action !== 'string') return
    handler(cmd)
  }
  window.addEventListener('message', listener)
  return () => { window.removeEventListener('message', listener) }
}
