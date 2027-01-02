/**
 * The cross-iframe tree-extras bridge — the SPA half (m04192③).
 *
 * Mirror of the host's `apps/aek-web/src/extras-bridge.ts`: this module owns
 * the PUBLISH side. The SPA panel runs in its own document (a follow-style
 * iframe under its `/ui/…` prefix), so it cannot call the host's in-process
 * `tree-extras` store — its published groups cross the boundary as a
 * same-origin postMessage and the host turns them into LIVE tree rows
 * (whose clicks come back to this document as `drill` messages).
 *
 * Protocol (envelope `{ aek: 'aek-extras', op, … }`, SAME-ORIGIN only —
 * both directions are validated against the shared origin):
 *
 *   SPA → host : `publish`   { family, groups }  — replace this family's rows
 *   SPA → host : `unpublish` { family }          — clear them (SPA teardown)
 *   host → SPA : `drill`     { family, rowId }  — a tree row was clicked
 *   host → SPA : `nav-clear` { }                — the user clicked a host
 *                                                  rail row / switched panel
 *
 * Rows are PLAIN DATA across the boundary: no `iconNode` / `onClick`
 * (a React element or closure cannot cross). A row icon is either a
 * same-origin `iconUrl` (the SPA's own brand assets under its `/ui/…`
 * prefix, rendered by the host as a 13px `<img>`) or a bare glyph name the
 * host resolves from its own icon registry.
 *
 * No-op outside an iframe (a directly-opened dev server) — the publish
 * calls become harmless and no listener is installed.
 *
 * @module @cheezmil/aek-skill-manager/web/src/host-extras
 */
import { useEffect } from 'react'

/** The envelope discriminator (identical on both halves). */
const ENVELOPE = 'aek-extras'

/** One serializable row — everything a tree row needs that is plain data. */
interface TreeExtrasRow {
  /** Stable row id within its group (the host posts it back on `drill`). */
  id: string
  /** Display label (already translated by the publishing panel). */
  label: string
  /** A host console glyph name (unknown names degrade to none). */
  icon?: string
  /** A same-origin icon URL this SPA serves itself; wins over `icon`. */
  iconUrl?: string
  /** Optional count badge (0/undefined renders nothing). */
  badge?: number | null
  /** The row's own active state (the panel computes it from its drill). */
  active?: boolean
  /** Optional class for degraded rows (e.g. 'opacity-60'). */
  className?: string
}

/** One nested group: a folder under the family, rows underneath. */
interface TreeExtrasGroup {
  /** Stable group key within the family (e.g. 'agents'). */
  key: string
  /** Folder title (already translated). Ignored when `flat`. */
  title: string
  /** Folder glyph name. */
  icon?: string
  /**
   * A FLAT group renders no folder of its own: its rows attach directly to
   * the family group node, as siblings of the family's host-published
   * entries (mirrors the host's `TreeExtrasGroup.flat`).
   */
  flat?: boolean
  rows: TreeExtrasRow[]
}

interface BridgeMessage {
  aek: typeof ENVELOPE
  op: 'publish' | 'unpublish' | 'drill' | 'nav-clear'
  family?: string
  rowId?: string
  groups?: TreeExtrasGroup[]
}

const embedded = (): boolean => typeof window !== 'undefined' && window.parent !== window

function post(message: BridgeMessage): void {
  if (!embedded()) return
  window.parent.postMessage(message, window.location.origin)
}

function isEnvelope(data: unknown): data is BridgeMessage {
  return typeof data === 'object' && data !== null && (data as BridgeMessage).aek === ENVELOPE
}
