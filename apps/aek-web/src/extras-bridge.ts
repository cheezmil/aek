/**
 * The cross-iframe tree-extras bridge (m04192③) — the GENERIC channel by
 * which a plugin panel SPA (served under its own `/ui/<panel>/` prefix in a
 * follow-style iframe) contributes extra tree groups into the HOST's single
 * console tree (NavTree), and how row clicks get back to the SPA.
 *
 * Predecessor: the same panel published its extras IN-PROCESS through
 * `tree-extras` (`setTreeExtras`) while it lived inside `apps/aek-web`.
 * Once the panel's code moved OUT of the host (the pluginLeak rule), the
 * panel runs in a separate document — it can no longer call the host's
 * store, so the channel crosses the iframe boundary as same-origin
 * postMessage. This module owns the HOST half; the SPA half is a ~60-line
 * mirror (its `web/src/host-extras.ts`).
 *
 * Protocol (envelope `{ aek: 'aek-extras', op, … }`; every message is
 * validated against the origin AND the registered-iframe element, so an
 * unregistered document or a cross-origin frame can never publish):
 *
 *   SPA → host : `publish`   { family, groups }  — replace this family's rows
 *   SPA → host : `unpublish` { family }          — clear them (SPA teardown)
 *   host → SPA : `drill`     { family, rowId }  — a tree row was clicked.
 *                                                  The host ACTIVATES the
 *                                                  owning panel first (the
 *                                                  navigator below — keep-alive
 *                                                  hides, never unmounts, the
 *                                                  owning iframe, so a bare
 *                                                  drill to a hidden document
 *                                                  is invisible, m11322), then
 *                                                  posts the drill.
 *   host → SPA : `nav-clear` { }                — the user clicked a host
 *                                                  rail row / switched panel
 *                                                  (the SPA resets its own
 *                                                  drill; mirrors the old
 *                                                  railNavSignal + [panel]
 *                                                  semantics, BL-13)
 *
 * Row icons: an SPA row may carry a SAME-ORIGIN `iconUrl` (its own brand
 * assets served under its `/ui/…` prefix) which the host renders as a 13px
 * `<img>` (NavTree), or a console `IconName` glyph string the host renders
 * from its own registry. `iconNode` (a React element) cannot cross the
 * boundary — that is precisely why `iconUrl` exists.
 *
 * This module is deliberately plugin-agnostic: it knows panel ids and
 * family keys only as opaque strings carried by the messages. The panel
 * ACTIVATION hook (`setExtrasPanelNavigator`) is the one host-state touch
 * point: this module stores the callback, and the host (Home.tsx's
 * Console) wires it to its own panel pref. The drill-persistence hook
 * (`setExtrasDrillReporter` + `armExtrasDrillRestore`) is its sibling: an
 * SPA's drill state lives in its own React `useState` and DIES on a host
 * full refresh (the panel remounts back to its overview), so the host
 * remembers the last clicked extras row in a pref and re-posts the drill
 * to the owning SPA once its rows are (re)published.
 *
 * @module @cheezmil/aek-web/src/extras-bridge
 */
import { ICONS } from './Icons.tsx'
import type { IconName } from './Icons.tsx'
import { setTreeExtras } from './tree-extras.ts'
import type { TreeExtrasGroup } from './tree-extras.ts'

/** The envelope discriminator. */
const ENVELOPE = 'aek-extras'

/** One serializable row — everything a tree row needs that is plain data. */
export interface SerializedExtrasRow {
  /** Stable row id within its group (the host posts it back on `drill`). */
  id: string
  /** Display label (translated by the publishing SPA). */
  label: string
  /** A console glyph (a host `IconName`; unknown names degrade to none). */
  icon?: string
  /**
   * A same-origin icon URL the SPA serves itself (its brand assets under
   * its `/ui/…` prefix). The host renders a 13px `<img>` in place of a
   * bare glyph.
   */
  iconUrl?: string
  /** Optional count badge (0/undefined renders nothing). */
  badge?: number | null
  /** The row's own active state (the SPA computes it from its drill). */
  active?: boolean
  /** Optional class for degraded rows (e.g. 'opacity-60'). */
  className?: string
}

/** One serializable nested group (a folder under the family, rows beneath). */
export interface SerializedExtrasGroup {
  /** Stable group key within the family (e.g. 'agents'). */
  key: string
  /** Folder title (translated). Ignored when `flat`. */
  title: string
  /** Folder glyph (a console `IconName`; unknown degrades to the family's). */
  icon?: string
  /**
   * A FLAT group renders no folder of its own — its rows attach directly to
   * the family group node, as siblings of the family's host-published
   * entries. (The host's `TreeExtrasGroup.flat`; see `tree-extras.ts`.)
   */
  flat?: boolean
  rows: SerializedExtrasRow[]
}

/** The one message shape crossing the boundary, in BOTH directions. */
export interface ExtrasBridgeMessage {
  aek: typeof ENVELOPE
  /** SPA→host: `publish` / `unpublish`; host→SPA: `drill` / `nav-clear`. */
  op: 'publish' | 'unpublish' | 'drill' | 'nav-clear'
  /** The family (a host console panel id, e.g. 'skills'). */
  family?: string
  /** `drill`: the clicked row id. */
  rowId?: string
  /** `publish`: the replacement row groups. */
  groups?: SerializedExtrasGroup[]
}

/* ---- the registry: live element → panel id ---------------------------- */

const elementOwners = new Map<HTMLIFrameElement, string>()
const panelIframes = new Map<string, HTMLIFrameElement>()
/** panel id → the families it currently publishes (for teardown cleanup). */
const publishedFamilies = new Map<string, string[]>()
/**
 * The host's panel-activation callback for extras-row clicks (m11322). Set
 * ONCE by the host Console (`setExtrasPanelNavigator`); undefined until
 * then, in which case a row click drills without activating a panel.
 */
let panelNavigator: ((panelId: string) => void) | undefined
/**
 * The host's drill-persistence callback (sibling of the navigator above).
 * Invoked with (panelId, family, rowId) on every extras-row click; the
 * host wires it to its own pref write so the drill survives a full
 * refresh. undefined until wired, in which case clicks drill in-memory
 * only.
 */
let drillReporter: ((panelId: string, family: string, rowId: string) => void) | undefined
/**
 * family → the LAST-serialized row groups published for it (the raw SPA
 * payload, pre-conversion). Only used for the drill-existence check in
 * `tryDeliverPendingDrill` — a row the SPA hasn't (re)published yet can't
 * be re-drilled, so the pending restore stays armed.
 */
const lastPublished = new Map<string, SerializedExtrasGroup[]>()
/**
 * panelId → the drill to re-deliver once the owning SPA (re)publishes its
 * rows. Armed by the host (`armExtrasDrillRestore`) from its persisted
 * pref; dropped when the matching drill is posted, when the family is
 * unpublished, or when a rail nav clears every SPA drill.
 */
const pendingDrill = new Map<string, { family: string; rowId: string }>()

function tryDeliverPendingDrill(panelId: string, family: string, groups: SerializedExtrasGroup[]): void {
  const pending = pendingDrill.get(panelId)
  if (pending === undefined || pending.family !== family) return
  const known = groups.some(group => group.rows.some(row => row.id === pending.rowId))
  if (!known) return
  postToPanel(panelId, { op: 'drill', family, rowId: pending.rowId })
  pendingDrill.delete(panelId)
}

function isKnownIcon(name: string): name is IconName {
  return Object.prototype.hasOwnProperty.call(ICONS, name)
}

function pushFamily(panelId: string, family: string): void {
  const families = publishedFamilies.get(panelId) ?? []
  if (!families.includes(family)) families.push(family)
  publishedFamilies.set(panelId, families)
}

function forgetFamily(panelId: string, family: string): void {
  const families = publishedFamilies.get(panelId)
  if (families === undefined) return
  const kept = families.filter(item => item !== family)
  if (kept.length === 0) publishedFamilies.delete(panelId)
  else publishedFamilies.set(panelId, kept)
}

/**
 * Publish one family's row groups from a registered SPA iframe.
 * Converts the serialized rows into LIVE host rows (click → activate the
 * owning panel + post `drill` back to the owning iframe); the tree-extras
 * store's shape-dedup makes a re-publish with unchanged data a no-op.
 */
function publish(panelId: string, family: string, groups: SerializedExtrasGroup[]): void {
  const hostGroups: TreeExtrasGroup[] = groups.map((group) => {
    const groupIcon = group.icon ?? ''
    return {
      key: group.key,
      title: group.title,
      icon: isKnownIcon(groupIcon) ? groupIcon : 'puzzle',
      /* A flat group (its rows attach directly to the family, no folder of
         their own) carries the flag across the boundary; the SPA's `flat`
         key is plain data. */
      flat: group.flat === true,
      rows: group.rows.map((row) => {
        const rowIcon = row.icon ?? ''
        return ({
          id: row.id,
          label: row.label,
          icon: row.icon !== undefined && isKnownIcon(rowIcon) ? rowIcon : undefined,
          iconUrl: typeof row.iconUrl === 'string' && row.iconUrl !== '' ? row.iconUrl : undefined,
          badge: row.badge ?? null,
          active: row.active === true,
          className: typeof row.className === 'string' ? row.className : undefined,
          onClick: () => {
            // m11322: activate the owning panel FIRST — the keep-alive keeps
            // the owning SPA iframe mounted but HIDDEN while another panel
            // is active, so the drill alone would land in a hidden document
            // and the user sees no reaction.
            panelNavigator?.(panelId)
            drillReporter?.(panelId, family, row.id)
            postToPanel(panelId, { op: 'drill', family, rowId: row.id })
          },
        })
      }),
    }
  })
  setTreeExtras(family, hostGroups)
  pushFamily(panelId, family)
  lastPublished.set(family, groups)
  // A full-refresh restore may be armed for this panel before its SPA
  // (re)publishes — deliver the remembered drill now that the rows exist.
  tryDeliverPendingDrill(panelId, family, groups)
}

/** Clear one family's rows (teardown / explicit unpublish). */
function unpublish(panelId: string, family: string): void {
  setTreeExtras(family, [])
  forgetFamily(panelId, family)
  lastPublished.delete(family)
  const pending = pendingDrill.get(panelId)
  if (pending !== undefined && pending.family === family) pendingDrill.delete(panelId)
}

function postToPanel(panelId: string, message: Omit<ExtrasBridgeMessage, 'aek'>): void {
  const iframe = panelIframes.get(panelId)
  if (iframe === undefined || iframe.contentWindow === null) return
  const payload: ExtrasBridgeMessage = { aek: ENVELOPE, ...message }
  iframe.contentWindow.postMessage(payload, window.location.origin)
}

/* ---- the window listener (installed once, lazily) -------------------- */

let listenerInstalled = false

function handleMessage(event: MessageEvent): void {
  if (event.origin !== window.location.origin) return
  const source = event.source
  if (typeof source !== 'object' || source === null) return
  /* `event.source` is the sender document's contentWindow — an object that
     gets REPLACED by every document swap inside the frame (an SPA reload,
     a hash-independent navigation, dev HMR of the SPA). The <iframe>
     ELEMENT, however, persists across those swaps, and `el.contentWindow`
     always answers with the frame's CURRENT document Window. So the owner
     is resolved by LIVE element match, never by a Window captured at
     mount: a registry keyed on the mount-time Window races the SPA's first
     load and silently drops the publish that follows it. */
  let panelId: string | undefined
  for (const [el, id] of elementOwners) {
    if (el.contentWindow === source) { panelId = id; break }
  }
  if (panelId === undefined) return
  // Validate against an untrusted shape before narrowing: the sender
  // document is never assumed well-formed.
  const data = event.data as { aek?: unknown } | null
  if (typeof data !== 'object' || data === null || data.aek !== ENVELOPE) return
  const message = data as ExtrasBridgeMessage
  const family = typeof message.family === 'string' ? message.family : undefined
  if (family === undefined) return
  if (message.op === 'publish') {
    const rawGroups: unknown[] = Array.isArray(message.groups)
      ? (message.groups)
      : []
    // Sanitize: a malformed group set must never break the console.
    const groups = rawGroups.filter((group): group is SerializedExtrasGroup => {
      if (group === null || typeof group !== 'object') return false
      const candidate = group as Partial<SerializedExtrasGroup>
      return typeof candidate.key === 'string' &&
        typeof candidate.title === 'string' &&
        Array.isArray(candidate.rows)
    })
    publish(panelId, family, groups)
  } else if (message.op === 'unpublish') {
    unpublish(panelId, family)
  }
}

function installListener(): void {
  if (listenerInstalled || typeof window === 'undefined') return
  listenerInstalled = true
  window.addEventListener('message', handleMessage)
}

/* ---- the public surface ------------------------------------------------ */

/**
 * Register a panel iframe as an extras publisher. Called by the host's
 * `FollowStyleIframe` on mount (one call per panel document).
 * @param iframe - the rendered `<iframe>` element. @param panelId - its
 *   declared panel id (the `aek.panels` manifest id, e.g. 'skills').
 */
export function registerExtrasIframe(iframe: HTMLIFrameElement, panelId: string): void {
  elementOwners.set(iframe, panelId)
  panelIframes.set(panelId, iframe)
  installListener()
}

/**
 * Unregister a panel iframe (the host's `FollowStyleIframe` unmount effect):
 * the SPA document is gone, so every family it published is cleared —
 * dead rows must never outlive their publisher.
 * @param iframe - the unmounted `<iframe>` element.
 */
export function unregisterExtrasIframe(iframe: HTMLIFrameElement): void {
  const panelId = elementOwners.get(iframe)
  if (panelId === undefined) return
  elementOwners.delete(iframe)
  if (panelIframes.get(panelId) === iframe) panelIframes.delete(panelId)
  for (const family of publishedFamilies.get(panelId) ?? []) {
    setTreeExtras(family, [])
    lastPublished.delete(family)
  }
  const pending = pendingDrill.get(panelId)
  if (pending !== undefined) pendingDrill.delete(panelId)
  publishedFamilies.delete(panelId)
}

/**
 * Tell EVERY registered panel SPA that the user clicked a host rail row
 * (or switched panels): each SPA resets its own drill navigation (the
 * old BL-13 `railNavSignal` + [panel]-change semantics, now generic).
 * A message posted before the SPA's listener exists is simply lost —
 * the SPA publishes its fresh state on its own mount anyway.
 */
export function notifyExtrasRailNav(): void {
  // The rail nav resets EVERY SPA's in-memory drill, so the host's
  // persisted drill memory (the pending restores) is stale too — drop it
  // all; the next extras-row click re-arms.
  pendingDrill.clear()
  for (const iframe of panelIframes.values()) {
    try {
      iframe.contentWindow?.postMessage(
        { aek: ENVELOPE, op: 'nav-clear' } satisfies ExtrasBridgeMessage,
        window.location.origin,
      )
    } catch {
      /* a cross-origin or already-dead frame never receives the clear */
    }
  }
}

/**
 * Register the host's panel-activation callback for extras-row clicks
 * (m11322). A row's `onClick` invokes it with the OWNING panel id BEFORE
 * posting the drill: the keep-alive (Home.tsx) keeps visited panels'
 * iframes mounted but hidden, so a drill alone reaches a hidden document
 * and produces no visible reaction. The host wires it to its panel pref —
 * the raw setter, NOT its rail handler (whose `nav-clear` would wipe the
 * drill just posted). Pass `undefined` to detach (test teardown).
 * @param navigator - invoked with the owning panel id on every row click.
 */
export function setExtrasPanelNavigator(navigator: ((panelId: string) => void) | undefined): void {
  panelNavigator = navigator
}

/**
 * Register the host's drill-persistence callback (sibling of the
 * navigator above): invoked with (panelId, family, rowId) on every
 * extras-row click, so the host can remember the drill in a pref and
 * survive a full refresh. Pass `undefined` to detach (test teardown).
 * @param reporter - invoked with (panel, family, rowId) on every row click.
 */
export function setExtrasDrillReporter(
  reporter: ((panelId: string, family: string, rowId: string) => void) | undefined,
): void {
  drillReporter = reporter
}

/**
 * Arm a post-refresh drill restore for one panel: when the owning SPA
 * (re)publishes a family containing `rowId`, the host re-posts the
 * `drill` so the SPA lands back in the row the user was viewing before
 * the refresh. If that family's rows are already published (the SPA
 * loaded before the host's pref landed — the boot race), the drill is
 * delivered immediately. Unknown rows keep the pending state armed: the
 * SPA may republish with a superset. Idempotent — a re-arm replaces the
 * previous pending entry for the panel.
 * @param panelId - the owning panel (the pref key the drill was saved under).
 * @param family - the published family the row belongs to.
 * @param rowId - the remembered row id.
 */
export function armExtrasDrillRestore(panelId: string, family: string, rowId: string): void {
  pendingDrill.set(panelId, { family, rowId })
  const groups = lastPublished.get(family)
  if (groups !== undefined) tryDeliverPendingDrill(panelId, family, groups)
}
