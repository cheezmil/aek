/**
 * The left navigation rail of the AEK console.
 *
 * 2026-11-09 round:
 * - One flat menu no longer scales, so entries live in collapsible DRAWER
 *   groups. The plugin family is grouped under 插件, everything else under 其他.
 *   The default expanded state is a host-persisted setting.
 * - EVERY entry has a pin affordance; pinned entries float into their own group.
 * - The logo (visibility / shape / the text beside it) and all rail metrics
 *   come from the schema-driven settings; CSS custom properties carry the
 *   numbers, so no dimension is hardcoded in JSX.
 * - EVERY list is an unordered `<ul>/<li>`. No `<ol>` anywhere.
 * - The top search box filters the rail; panel-level search boxes live in the
 *   panels themselves.
 *
 * Z round: the rail is at most TWO levels (group → row). The third-level
 * boards (a plugin's own routes, e.g. its settings page) left the rail — a
 * plugin manages them in its OWN side rail (`PluginSubNav`). Clicking a
 * family row still re-opens the remembered route (Y round `lastSub` memory);
 * the X-round show/hide toggle of the third-level rows is gone with them.
 * The shared model (NAV / family routes / last-sub memory) lives in
 * `nav-model.ts` so the rail and the plugin side rails read one source.
 *
 * A round: a FAMILY row (one that owns plugin routes) gains click semantics:
 * SINGLE click on the lit row = select the remembered route AND toggle the
 * plugin's own route rail (show/hide the `PluginSubNav` column); clicking a
 * DIFFERENT family row just navigates (BO round, m07690 item 1). Every
 * lit-row click toggles immediately — the BK-round 400 ms rolling window
 * that kept fast clicks from re-toggling is retired (BO round 2026-11-23,
 * m00001 ②). Collapsing a rail's LABELS (icon-only rows) is the dedicated
  * `type` icon in the row's hover action box (BI round); family rows always
  * carry a plain-styled `columns` icon that toggles the sub-rail (expand when
  * stowed, collapse when visible) with a state-dependent tooltip (BQ6 round, m03240).
 * Both states persist on the host (`aek-home.pluginRailHidden` /
 * `aek-home.pluginRailLabelsHidden`, comma lists in `nav-model.ts`).
 *
 * @module @cheezmil/aek-web/src/Sidebar
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, DragEvent as ReactDragEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { BrandMark, Icon } from './Icons.tsx'
import type { BrandVariant } from './Icons.tsx'
import { useI18n } from './i18n.tsx'
import type { Locale } from './i18n.tsx'
import { NAV, NAV_TOP, subEntriesOf, useLastSubMemory } from './nav-model.ts'
import type { NavEntry, PanelId } from './nav-model.ts'
import { declaredPanelsOf, declaredSubEntriesOf, declaredTopPanels, panelIconOf, panelLabelOf } from './plugin-panels.ts'
import { NavTree, type NavNode } from './NavTree.tsx'
import type { ConsolePanel } from './useConsoleFacts.ts'
import { parseBoolean, PREF_KEYS, usePrefLanded, usePref, useSettings } from './preferences.tsx'
import { ROW_ACTIONS_HIDE_GRACE_MS } from './RowActionsFloat.tsx'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { parseBaseTheme } from './base-theme.ts'
import type { BaseTheme } from './base-theme.ts'
import { cn } from '@/lib/utils'
import { RAIL_SEARCH_INPUT as NAV_SEARCH_INPUT, RAIL_SEARCH_ICON as NAV_SEARCH_ICON, RAIL_SEARCH_WRAP as NAV_SEARCH_WRAP } from './rail-searchbox.ts'

export type { PanelId } from './nav-model.ts'

/* 2026-12-08 (M-round → c-tree-3): the hand-written ROW layer — the old
   `RAIL_ITEM` / `SUB_ROW` / `SUB_TREE_UL` / `NAV_ROW` / `ROW_ICON_BUTTON`
   `<li>` / `<button>` / nested-`<ul>` constants, the mixed-time-scale row
   transitions and the `.aek-sub-tree` gutter stripe — was withdrawn IN FULL.
   EVERY rail row, a top-level entry AND a plugin's nested sub-route, is now a
   real `TreeItem` from the component library, driven by `NavTree`
   (`./NavTree.tsx`) on the ReUI c-tree-3 `Tree` / `TreeItem` / `TreeItemLabel`
   primitives. Nesting, the per-level gutter stripe, the folder chevron and
   the leaf indent all come from the library; the hover action card, the
   drag-reorder plumbing and the whole-family highlight live in `NavTree` too.
   This file keeps only the rail CHROME around the trees: the header, the
   drawer-group headings, the search box, the footer and the resize handle.
   STATE overrides (compact) are applied as MUTUALLY EXCLUSIVE class sets —
   never stacked, so utility-layer order can never pick a winner. */
const LABEL_FADE = 'aek-label-fade'
const LABEL_FADE_HIDDEN = 'aek-label-fade-hidden'
/* BS round: the rail search box is one shared spec (rail-searchbox.ts) — the
   first and second level rails render identical boxes. */
const NAV_NO_MATCH = 'p-3 text-text-muted text-xs text-center transition-opacity duration-150 ease-aek'
const LOCALE_MENU_ITEM = 'flex items-center justify-between gap-2 w-full p-2 px-2.5 text-text-secondary bg-transparent border-0 rounded-sm text-xs-plus text-left cursor-pointer hover:text-text hover:bg-surface-hover'
const LOCALE_MENU_ACTIVE = 'text-accent-ink bg-accent-soft font-semibold'
const FOOTER_ICON_BUTTON = 'inline-flex items-center justify-center size-8.5 p-0 text-text-secondary bg-transparent border border-border rounded-sm cursor-pointer transition-[color,border-color,background-color] duration-150 ease-aek hover:text-primary hover:border-accent-border hover:bg-accent-soft focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-2'
const DRAWER_GROUP = 'relative mt-3 before:content-[""] before:absolute before:top-0 before:left-1/2 before:-ml-3 before:w-6 before:h-px before:rounded-full before:bg-input before:opacity-0 before:pointer-events-none before:transition-opacity before:duration-140 before:ease-aek'
const DRAWER_GROUP_COMPACT = 'mt-2 pt-2 aek-drawer-group-compact'
const DRAWER_HEAD = 'flex items-center gap-1.5 w-full py-1 px-1.5 border-0 bg-transparent text-text-muted text-2xs font-bold tracking-aek-label uppercase cursor-pointer hover:text-text-secondary'
const DRAWER_CARET = 'transition-transform duration-180 ease-aek'
const DRAWER_LABEL = 'grow shrink text-left'

/** Delay before a pointer hover starts the peek (hover intent). */

/**
 * D round: the family-row click disambiguation no longer waits on a timer.
 * Chromium's INTENSIVE TIMER THROTTLING clamps every `setTimeout` to ≥1 s
 * (up to 1 min) in long-lived / occluded sessions, so a 250 ms wait made
 * both the panel switch and the rail toggle feel a second late. The toggle
 * is therefore driven directly from the click, with a per-row rolling 400 ms
 * window (BK round m04772) collapsing fast bursts into one toggle:
 * - cross-page click: SELECT immediately + toggle the rail show/hide;
 * - fast burst on the same row: only the first click toggles (no cancel);
 * - collapsing the rail's labels is the dedicated icon in the hover box
 *   (BI round), timer-free.
 */

/** W round: the rail width the user can drag between (the CSS default is 248). */
const SIDEBAR_MIN_WIDTH = 180
const SIDEBAR_MAX_WIDTH = 480
const SIDEBAR_DEFAULT_WIDTH = 248

/** @param raw - the parsed width. @returns a clamped number, or undefined. */
function parseSidebarWidth(raw: unknown): number | undefined {
  const value = Number(raw)
  if (!Number.isFinite(value)) return undefined
  return Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, value))
}

/** BJ round: clamp the hover-card grace-window setting to its schema range (0–1000ms). */
function parseAnimHoverGrace(raw: unknown): number | undefined {
  const value = Number(raw)
  if (!Number.isFinite(value)) return undefined
  return Math.min(1000, Math.max(0, value))
}

/**
 * The project's public repository (verified with `gh repo view`; the repo was
 * renamed agent-enhance-kit → aek, BQ11 round 2026-11-24 — the old URL was
 * stale and the 关于 page now reuses this constant).
 */
export const GITHUB_REPO_URL = 'https://github.com/cheezmil/aek'

/** Host preference holding comma-separated pinned panel ids. */
const PINNED_KEY = 'aek-home.pinned'
/** Host preference holding the default drawer expanded state. */
const DRAWER_KEY = 'aek-home.drawerExpanded'
/**
 * Host preference holding the user's manual row order (comma-separated panel
 * ids). Rows can be dragged inside their drawer; the order is global so a row
 * keeps its slot when it is pinned / unpinned.
 */
const ORDER_KEY = 'aek-home.order'
/**
 * X round: restore the rail's bottom horizontal scrollbar (default: hidden).
 * (The Z round removed the third level and with it the `aek-home.subClosed`
 * pref — a stored value is simply ignored now.)
 */
const H_SCROLL_KEY = 'aek-home.sidebarHScroll'
/** The base setting that fades the floating action box in / out (default on). */
const NAV_ACTIONS_FADE_KEY = PREF_KEYS.navActionsFade

/**
 * A pending insertion: the new row order of one drawer plus the row the
 * indicator line is drawn against (`before` for "above this row", `after` for
 * "below the last row").
 */
interface DropMark {
  /** Row order after the move. */
  ids: PanelId[]
  /** Row the insertion line sits above. */
  before?: PanelId | undefined
  /** Row the insertion line sits below (insert at the very end). */
  after?: PanelId | undefined
}

/** Props for {@link Sidebar}. */
export interface SidebarProps {
  /** Currently selected panel. */
  active: PanelId
  /** Select a panel. */
  onSelect: (id: PanelId) => void
  /** Which slot serves this console (C9). */
  currentSlot: 'aek' | 'next' | undefined
  /**
   * Q round: fire a refresh of ONE panel's data. Each nav row carries a small
   * refresh icon (left of the pin) meaning "refresh THAT page"; the target
   * panel re-reads its data when it is activated, or immediately when it is
   * already the active one.
   */
  onRefresh: (id: PanelId) => void
  /**
   * BQ20-4 (console seam): the host-aggregated, plugin-declared primary
   * sidebar rows (`aek.panels` in each plugin manifest, via
   * `ConsoleFacts.panels`). Rendered DATA-DRIVEN — this source carries no
   * per-plugin literal; adding a row is a manifest-only change on the owning
   * plugin. Absent / empty on older hosts: the rail simply shows no extra rows.
   */
  panels?: readonly ConsolePanel[] | undefined
}

/** @param raw - untrusted pref value. @returns a valid logo variant. */
function logoVariantOf(raw: unknown): BrandVariant {
  return raw === 'round' || raw === 'square' || raw === 'text' ? raw : 'mark'
}

/**
 * One drawer group: a collapsible heading plus an UNORDERED list of rows.
 * @param props - label, open state, toggle and rows.
 * @returns the group.
 */
function DrawerGroup({ label, open, onToggle, compact, children }: {
  label: string
  open: boolean
  onToggle: () => void
  compact: boolean
  children: ReactNode
}) {
  const { t } = useI18n()
  return (
    <div className={cn(DRAWER_GROUP, compact && DRAWER_GROUP_COMPACT)}>
      {/* `.sidebarCompact .drawerHead { display: none }` — the thin centred
          rule (aek-drawer-group-compact) replaces the caption in the rail. */}
      <button
        type="button"
        className={cn(DRAWER_HEAD, compact && 'hidden')}
        onClick={onToggle}
        aria-expanded={open}
        title={open ? t('nav.collapse') : t('nav.expand')}
      >
        <Icon name="chevronDown" size={14} className={cn(DRAWER_CARET, open && 'rotate-180')} />
        <span className={DRAWER_LABEL}>{label}</span>
      </button>
      {/* 2026-12-08: the drawer body is now a `NavTree` block (the library's
          `div`-based c-tree-3 tree), not a hand-written `<li>` list — the
          tree carries its own nesting + per-level gutter stripe. */}
      {open ? <div>{children}</div> : null}
    </div>
  )
}

/**
 * Render the navigation rail.
 * @param props - selection only; everything else comes from host settings.
 * @returns the sidebar.
 */
export function Sidebar({ active, onSelect, currentSlot, onRefresh, panels }: SidebarProps) {
  const { t, locale, setLocale } = useI18n()
  const { prefs, set } = useSettings()
  const [collapsed, setCollapsed] = usePref<boolean>(PREF_KEYS.collapsed, false, parseBoolean)
  const [hoverExpand] = usePref<boolean>(PREF_KEYS.hoverExpand, true, parseBoolean)
  const [logoToggle] = usePref<boolean>(PREF_KEYS.logoToggle, true, parseBoolean)
  // BN round (m06297 ④): the footer's base-appearance quick-toggle. It owns the
  // SAME `aek-home.baseTheme` pref the settings page renders (settings-schema
  // group 'general'); Home's useBaseTheme() applies it to <html> on change, so
  // writing the value here re-themes the whole webui live. The button cycles
  // light → dark → auto → light.
  const [baseTheme, setBaseTheme] = usePref<BaseTheme>('aek-home.baseTheme', 'light', parseBaseTheme)
  const NEXT_BASE_THEME: Record<BaseTheme, BaseTheme> = { light: 'dark', dark: 'auto', auto: 'light' }
  /** @returns cycles the base appearance to its next state. */
  const cycleBaseTheme = (): void => {
    setBaseTheme(current => NEXT_BASE_THEME[current])
    // This round: the settings-page and footer paths both write the same
    // `aek-home.baseTheme` pref; Home's useBaseTheme() now clears a pinned
    // gallery skin on change (a pinned spec's 21 inlined --aek-* tokens mask
    // `.dark`), so no clear is needed here — see base-theme.ts.
  }
  // BP round ⑧: the footer tooltip names ONLY what the click triggers —
  // the next state in the cycle, never an enumeration of all options.
  const themeNextKey = baseTheme === 'light'
    ? 'footer.theme.toDark'
    : baseTheme === 'dark'
      ? 'footer.theme.toAuto'
      : 'footer.theme.toLight'
  // W round: the user-dragged rail width (persisted like every other rail
  // setting; the CSS variable only animates the DEFAULT width).
  const [sidebarWidth, setSidebarWidth] = usePref<number>('aek-home.sidebarWidth', SIDEBAR_DEFAULT_WIDTH, parseSidebarWidth)
  // BJ round: the hover-card grace window (基础设置 → 动画); 0 = hide on leave.
  const [animHoverGrace] = usePref<number>('aek-home.animHoverGrace', ROW_ACTIONS_HIDE_GRACE_MS, parseAnimHoverGrace)
  const [resized, setResized] = useState<number | undefined>(undefined)
  const railWidth = resized ?? sidebarWidth

  // BQ29-6: pointer-capture resize (house rule 定案 80 — no window listeners).
  const resizingRef = useRef(false)
  const resizeStartXRef = useRef(0)
  const resizeStartWRef = useRef(0)

  /** @param event - the pointerdown on the rail's right-edge handle. */
  const startResize = (event: ReactPointerEvent<HTMLDivElement>): void => {
    event.preventDefault()
    resizingRef.current = true
    resizeStartXRef.current = event.clientX
    resizeStartWRef.current = railWidth
    setResized(railWidth)
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const onResizeMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (!resizingRef.current) return
    setResized(parseSidebarWidth(resizeStartWRef.current + event.clientX - resizeStartXRef.current))
  }
  const endResize = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (!resizingRef.current) return
    resizingRef.current = false
    try { event.currentTarget.releasePointerCapture(event.pointerId) } catch { /* already released */ }
    const finalWidth = parseSidebarWidth(resizeStartWRef.current + event.clientX - resizeStartXRef.current)
    setResized(undefined)
    if (finalWidth !== undefined) setSidebarWidth(finalWidth)
  }
  const [query, setQuery] = useState('')
  const [hovered, setHovered] = useState(false)
  const [suppressPeek, setSuppressPeek] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [manualOpen, setManualOpen] = useState<Record<string, boolean>>({})
  // 2026-12-08: the hand-rolled per-folder expanded state is GONE — each
  // drawer's library `NavTree` owns its own expand / collapse state
  // (headless-tree), seeded open for the family that owns the active panel.
  const [dragId, setDragId] = useState<PanelId | undefined>(undefined)
  /**
   * The dragged id ALSO lives in a ref: pointer events within one frame are
   * handled by closures from the SAME render, so state alone leaves `dragId`
   * stale in `dragover` / `drop` (observed with synthesised events, and a real
   * fast drag can hit the same window).
   */
  const dragIdRef = useRef<PanelId | undefined>(undefined)
  /**
   * The pending insertion, expressed as "the row this line sits above". It is
   * resolved from GEOMETRY on the whole rail (`navRef`), not from per-row
   * `drop` handlers: rows are separated by `--aek-sidebar-gap`, so a pointer
   * released in the 4px gutter — or on a drawer heading, or on the empty tail
   * of a short list — used to land on no row at all and the drag was silently
   * discarded. That is exactly the "拖了但没保存" the user reported.
   */
  const dropAtRef = useRef<DropMark | undefined>(undefined)
  const [dropMark, setDropMark] = useState<DropMark | undefined>(undefined)
  const navRef = useRef<HTMLElement>(null)
  const localeWrap = useRef<HTMLDivElement>(null)
  // BN round (m06297 ③): the row ids whose EXPANDED-rail label is truncated to
  // an ellipsis, tracked live (see the effect below). The hover card shows
  // the option's NAME whenever the rail is compact OR this set has the row —
  // a fully visible label never needs the card to repeat it.
  const [labelTrunc, setLabelTrunc] = useState<Set<string>>(() => new Set())
  /**
   * D round: the hover-peek delays are rAF FRAME counts, not `setTimeout`
   * ms — in long-lived / occluded sessions Chromium's intensive timer
   * throttling clamps timers to ≥1 s (up to 1 min) while rAF keeps ticking
   * in the visible document. 7 frames ≈ 120 ms, 12 frames ≈ 200 ms at
   * 60 fps; when frames pause (occluded) the peek simply waits — which is
   * exactly when nobody is looking anyway.
   */
  const HOVER_ENTER_FRAMES = 7
  const HOVER_LEAVE_FRAMES = 12
  const pendingFrames = useRef<Partial<Record<'enter' | 'leave', number>>>({})
  const cancelFrames = (which: 'enter' | 'leave'): void => {
    const id = pendingFrames.current[which]
    if (id !== undefined) {
      cancelAnimationFrame(id)
      pendingFrames.current[which] = undefined
    }
  }
  const armFrames = (which: 'enter' | 'leave', frames: number, action: () => void): void => {
    cancelFrames(which)
    let count = 0
    let id = 0
    const tick = (): void => {
      pendingFrames.current[which] = undefined
      count++
      if (count >= frames) action()
      else id = requestAnimationFrame(tick)
    }
    id = requestAnimationFrame(tick)
    pendingFrames.current[which] = id
  }

  const defaultOpen = prefs[DRAWER_KEY] !== false
  const pinned = useMemo(() => (typeof prefs[PINNED_KEY] === 'string'
    ? prefs[PINNED_KEY].split(',').filter(Boolean)
    : []), [prefs])
  /**
   * BQ20-4 (console seam): the validated plugin-declared top rows. The host
   * aggregates every plugin's `aek.panels` manifest entries; this module turns
   * them into rail rows — labels / icons / nesting come from the DATA, never
   * from a per-plugin literal in this file.
   */
  const declared = useMemo(() => declaredPanelsOf(panels), [panels])
  const declaredTop = declaredTopPanels(declared)
  /**
   * The complete row order. Stored ids that still exist come first in the
   * user's sequence; anything added since the order was saved is appended in
   * the default order, so a new panel never disappears. BQ20-4: declared ids
   * join the order too, so pin / drag persistence works across both kinds.
   */
  const orderIds = useMemo<PanelId[]>(() => {
    const stored = typeof prefs[ORDER_KEY] === 'string' ? prefs[ORDER_KEY].split(',').filter(Boolean) : []
    const all: string[] = [...NAV.map(entry => entry.id), ...declaredTop.map(item => item.id)]
    const ordered = stored.filter((id): id is PanelId => all.includes(id))
    for (const id of all) if (!ordered.includes(id as PanelId)) ordered.push(id as PanelId)
    return ordered
  }, [prefs, declaredTop])
  /** @param id - panel. @returns its position in the manual order. */
  const rankOf = (id: string): number => orderIds.indexOf(id as PanelId)
  /** Sort helper: applies the manual order to any row slice. */
  const byOrder = (a: NavEntry, b: NavEntry): number => rankOf(a.id) - rankOf(b.id)
  /** BQ20-4: the same manual order applied to declared rows. */
  const byOrderDeclared = (a: ConsolePanel, b: ConsolePanel): number => rankOf(a.id) - rankOf(b.id)
  /**
   * Z round: the per-plugin last-visited route memory (shared model,
   * `nav-model`). A family-row click in THIS rail re-opens the remembered
   * route; the plugin's own side rail records visits.
   */
  const { record } = useLastSubMemory()
  /**
   * H round: whether the host settings map has landed. The row order is a
   * persisted setting that arrives AFTER the first paint — until then the
   * rail must stay on the DEFAULT order without showing it, so a saved
   * custom order never "teleports" into place mid-load (visibility keeps
   * the rail's size stable; the main column never shifts).
   */
  const prefLanded = usePrefLanded()
  /**
   * M-round file-tree (2026-12-05): the per-family plugin route rail was
   * DELETED (no more secondary `PluginSubNav` column). A family row now is a
   * collapsible FOLDER inside this single primary rail; its routes render as
   * nested leaf rows. The `aek-home.pluginRailHidden` / `…pluginRailLabelsHidden`
   * comma-list prefs are gone with the secondary rail.
   */
  /**
   * 2026-12-08 (M-round → c-tree-3 FULL library tree): the hand-written row
   * handlers are GONE — each drawer renders ONE library `NavTree` block, and
   * this file only builds that block's DATA. A drawer's top-level entries
   * (static NAV families and/or plugin-declared panels) become the block's
   * top-level rows; an entry that owns sub-routes is a FOLDER whose `children`
   * list the nested leaf ids (leaves carry `parent` so a leaf click records
   * the family's last-visited route). Expansion state, the folder chevron, the
   * per-level gutter stripe and the leaf indent all come from the library
   * `TreeItem`, never from a hand-rolled `<li>` / `<button>` / `<ul>`.
   *
   * @param entries - the drawer's static NAV top-level rows (already filtered / sorted).
   * @returns the `NavTree` block data: `rows` (top-level `NavNode[]`) + `nodes`
   *   (every id in the block → `NavNode`).
   */
  const navBlockOf = (entries: NavEntry[]): { rows: NavNode[]; nodes: Record<string, NavNode> } => {
    const nodes: Record<string, NavNode> = {}
    const rows: NavNode[] = []
    for (const entry of entries) {
      const subs = subEntriesOf(entry.id)
      nodes[entry.id] = { id: entry.id, label: t(entry.labelKey), icon: entry.icon, children: subs.map(item => item.id) }
      rows.push(nodes[entry.id])
      for (const sub of subs) nodes[sub.id] = { id: sub.id, label: t(sub.labelKey), icon: sub.icon, children: [], parent: entry.id }
    }
    return { rows, nodes }
  }
  /**
   * BQ20-4: the declared-panel twin of {@link navBlockOf} — same shape, every
   * value (label, icon, nesting) from the panel data, never a per-plugin
   * literal in this file.
   * @param items - the drawer's plugin-declared top-level panels.
   * @returns the `NavTree` block data.
   */
  const declaredBlockOf = (items: ConsolePanel[]): { rows: NavNode[]; nodes: Record<string, NavNode> } => {
    const nodes: Record<string, NavNode> = {}
    const rows: NavNode[] = []
    for (const item of items) {
      const id = item.id as PanelId
      const subs = declaredSubEntriesOf(item.id, declared)
      nodes[id] = { id, label: panelLabelOf(item, locale), icon: panelIconOf(item), children: subs.map(sub => sub.id as PanelId) }
      rows.push(nodes[id])
      for (const sub of subs) {
        const pid = sub.id as PanelId
        nodes[pid] = { id: pid, label: panelLabelOf(sub, locale), icon: panelIconOf(sub), children: [], parent: id }
      }
    }
    return { rows, nodes }
  }
  /**
   * @param a - a block. @param b - a block.
   * @returns their merge — one drawer (官方 / 其他 / 置顶) mixes static NAV rows
   *   and declared panels into a single `NavTree` block.
   */
  const mergeBlocks = (
    a: { rows: NavNode[]; nodes: Record<string, NavNode> },
    b: { rows: NavNode[]; nodes: Record<string, NavNode> },
  ): { rows: NavNode[]; nodes: Record<string, NavNode> } =>
    ({ rows: [...a.rows, ...b.rows], nodes: { ...a.nodes, ...b.nodes } })
  /** X round: the base setting that restores the bottom horizontal scrollbar (default off). */
  const hScroll = prefs[H_SCROLL_KEY] === true
  /** Y round: fade the floating refresh/pin box in and out (default on; off = instant). */
  const navActionsFade = prefs[NAV_ACTIONS_FADE_KEY] !== false
  const logoVisible = prefs['aek-home.logoVisible'] !== false
  const brandText = typeof prefs['aek-home.brandText'] === 'string' ? prefs['aek-home.brandText'] : 'AEK'
  const logoVariant = logoVariantOf(prefs['aek-home.logoVariant'])

  useEffect(() => {
    if (!menuOpen) return
    const close = (event: PointerEvent): void => {
      if (!localeWrap.current?.contains(event.target as Node)) setMenuOpen(false)
    }
    document.addEventListener('pointerdown', close)
    return () =>{  document.removeEventListener('pointerdown', close) }
  }, [menuOpen])

  useEffect(() => () => {
    cancelFrames('enter')
    cancelFrames('leave')
  }, [])

  /** Pointer entered the rail: start the (delayed) peek unless suppressed. */
  const handlePointerEnter = (): void => {
    cancelFrames('leave')
    // Dragging a row must never expand / collapse the rail under the pointer.
    if (dragId !== undefined) return
    if (suppressPeek || pendingFrames.current.enter !== undefined) return
    armFrames('enter', HOVER_ENTER_FRAMES, () =>{  setHovered(true) })
  }

  /** Pointer left the rail: end the peek, re-arm hover for the next visit. */
  const handlePointerLeave = (): void => {
    cancelFrames('enter')
    cancelFrames('leave')
    setSuppressPeek(false)
    armFrames('leave', HOVER_LEAVE_FRAMES, () =>{  setHovered(false) })
  }

  /** Logo click changes the LOCK, but only when the toggle is enabled. */
  const handleToggle = (): void => {
    if (!logoToggle) return
    if (collapsed) {
      setSuppressPeek(false)
    } else {
      setSuppressPeek(true)
      setHovered(false)
      cancelFrames('enter')
    }
    setCollapsed(value => !value)
  }

  const peek = hoverExpand && hovered && !suppressPeek
  const compact = collapsed && !peek
  const brandLabel = !logoToggle ? brandText : (compact ? t('brand.expand') : (collapsed ? t('brand.pinOpen') : t('brand.collapse')))

  /**
   * BN round (m06297 ③): track which rows' labels are ellipsized so the hover
   * card knows when to show the option's NAME. Measured live — a fresh
   * ResizeObserver on the rail re-measures every row's label
   * (`scrollWidth > clientWidth`) on rail resizes / group folds; the dep
   * list re-binds it whenever the visible row set, width, locale or compact
   * state changes (search, pin, i18n, stow). Compact rows are never measured
   * (their labels are `max-w-0`), the call site ORs in `compact` itself.
   */
  useEffect(() => {
    const nav = navRef.current
    if (nav === null) return
    const measure = (): void => {
      const next = new Set<string>()
      // 2026-12-08: rows are the library tree's `div[data-panel]` wrappers; the
      // truncating label span carries `data-aek-label`. Only TOP-LEVEL rows
      // (level 0) are measured — a nested leaf never carries the hover card.
      for (const el of Array.from(nav.querySelectorAll<HTMLElement>('div[data-panel][data-aek-nav-level="0"] [data-aek-label]'))) {
        if (el.clientWidth <= 0) continue
        if (el.scrollWidth - el.clientWidth <= 1) continue
        const row = el.closest('div[data-panel]') as HTMLElement | null
        const id = row?.dataset.panel
        if (id !== undefined) next.add(id)
      }
      setLabelTrunc(prev => (
        prev.size === next.size && [...prev].every(pid => next.has(pid)) ? prev : next
      ))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(nav)
    return () => { ro.disconnect() }
  }, [compact, railWidth, locale, query, prefLanded, orderIds, pinned])

  const needle = query.trim().toLowerCase()
  // Z round: the search box surfaces top-level rows only — a plugin's own
  // routes are found in the plugin's side rail, not in the main nav.
  const filtered = needle.length === 0
    ? NAV_TOP
    : NAV_TOP.filter((entry) => {
      const haystack = [t(entry.labelKey), entry.id, ...entry.keywords].join(' ').toLowerCase()
      return haystack.includes(needle)
    })
  /**
   * BQ20-4: the declared top rows through the SAME search. Labels / aliases
   * come from the panel data (`titleZh` / `titleEn` by locale + `keywords`),
   * never from a per-plugin literal here.
   */
  const filteredDeclared = needle.length === 0
    ? declaredTop
    : declaredTop.filter((item) => {
      const haystack = [panelLabelOf(item, locale), item.id, ...(item.keywords ?? [])].join(' ').toLowerCase()
      return haystack.includes(needle)
    })

  /** @param id - panel to pin/unpin. */
  const togglePin = (id: PanelId): void => {
    const next = pinned.includes(id) ? pinned.filter(item => item !== id) : [...pinned, id]
    set(PINNED_KEY, next.join(','))
  }

  /** @param group - drawer id. @returns whether it is expanded. */
  const isOpen = (group: string): boolean => manualOpen[group] ?? defaultOpen

  /** @param group - drawer id. */
  const toggleGroup = (group: string): void => {
    setManualOpen(current => ({ ...current, [group]: !isOpen(group) }))
  }

  /**
   * 2026-12-08: the library `NavTree` row owns the `dataTransfer` payload (it
   * sets `effectAllowed` + `setData` before calling this), so the Sidebar only
   * tracks WHICH top-level row is in flight for the geometry drop resolver.
   * @param id - the top-level row now being dragged.
   */
  const handleDragStart = (id: PanelId): void => {
    dragIdRef.current = id
    setDragId(id)
    setDropMark(undefined)
  }
  /** End / cancel the in-flight drag (the library row's `dragend`). */
  const handleDragEnd = (): void => {
    dragIdRef.current = undefined
    dropAtRef.current = undefined
    setDragId(undefined)
    setDropMark(undefined)
  }

  /**
   * Resolve the drop into the row order of the DRAGGED row's own drawer.
   *
   * The rail is grouped (pinned / plugins / other) and each group renders its
   * rows sorted by the global order, so an insertion is only meaningful inside
   * one group. Cross-group drops are clamped to that group's first/last slot
   * instead of being thrown away — the user dragged, so something must move.
   *
   * @param clientY - pointer height in viewport coordinates.
   * @param movingId - the row being dragged.
   * @returns the resulting group order plus the row the indicator belongs to.
   */
  const resolveDrop = (clientY: number, movingId: PanelId): DropMark | undefined => {
    const nav = navRef.current
    if (nav === null) return undefined
    // E round: match rows by the STABLE `data-panel` attribute only. The old
    // selector also demanded the `.navRow` class name — a CSS-MODULES source
    // class that ships HASHED (e.g. `_5ZXMiG_navRow`), so the query matched
    // nothing, resolveDrop bailed, and no drop ever committed an order
    // ("按住拖动有反应，但顺序没实现").
    // 2026-12-08: rows are the library tree's `div[data-panel]` wrappers. Only
    // TOP-LEVEL rows (level 0) reorder — a folder's nested leaves never move,
    // so the geometry indexes the dragged row's own `[data-aek-block]` level-0
    // rows (the tree flattens expanded leaves into the same container, but
    // they are filtered out here).
    const source = [...nav.querySelectorAll<HTMLDivElement>('div[data-panel][data-aek-nav-level="0"]')]
      .find(item => item.dataset.panel === movingId)
    if (source === undefined) return undefined
    const block = source.closest('[data-aek-block]')
    if (block === null) return undefined
    const rows = [...block.querySelectorAll<HTMLDivElement>('[data-aek-nav-level="0"]')]
    if (rows.length === 0) return undefined
    const order = rows.map(row => row.dataset.panel as PanelId)
    // Index of the row whose upper half holds the pointer; `rows.length` means
    // "below every row", which is a valid drop too.
    let index = rows.length
    for (const [at, row] of rows.entries()) {
      const rect = row.getBoundingClientRect()
      if (clientY < rect.top + rect.height / 2) { index = at; break }
    }
    const removedBefore = order.indexOf(movingId) < index ? 1 : 0
    const next = order.filter(id => id !== movingId)
    const at = Math.max(0, Math.min(next.length, index - removedBefore))
    next.splice(at, 0, movingId)
    const before = at < next.length ? next[at] : undefined
    const after = at >= next.length ? next[next.length - 1] : undefined
    return { ids: next, before, after }
  }

  /**
   * Track the pointer across the WHOLE rail. Listening on the rail (instead of
   * on every row) is what makes the gutters, the drawer headings and the empty
   * space under a short list valid drop targets.
   * @param event - the drag event.
   */
  const handleRailDragOver = (event: ReactDragEvent<HTMLElement>): void => {
    const moving = dragIdRef.current
    if (moving === undefined) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    const resolved = resolveDrop(event.clientY, moving)
    if (resolved === undefined) return
    dropAtRef.current = resolved
    setDropMark(current => (current?.before === resolved.before && current?.after === resolved.after
      ? current
      : resolved))
  }

  /**
   * Commit the pending move. The group order is written back into the GLOBAL
   * order by slot, so rows of the other drawer keep their positions and a row
   * also keeps its slot when it is later pinned / unpinned.
   * @param event - the drop event.
   */
  const handleRailDrop = (event: ReactDragEvent<HTMLElement>): void => {
    event.preventDefault()
    const moving = dragIdRef.current
    const resolved = dropAtRef.current ?? (moving === undefined ? undefined : resolveDrop(event.clientY, moving))
    dragIdRef.current = undefined
    dropAtRef.current = undefined
    setDragId(undefined)
    setDropMark(undefined)
    if (moving === undefined || resolved === undefined) return
    const next = [...orderIds]
    const slots = orderIds
      .map((id, at) => (resolved.ids.includes(id) ? at : -1))
      .filter(at => at >= 0)
    for (const [offset, slot] of slots.entries()) {
      // The index can run past the end at runtime; keep the guard meaningful
      // for both type systems (the array type omits `undefined`).
      const id = resolved.ids[offset] as PanelId | undefined
      if (id !== undefined) next[slot] = id
    }
    if (next.join(',') === orderIds.join(',')) return
    set(ORDER_KEY, next.join(','))
  }

  const pinnedRows = filtered
    .filter(entry => pinned.includes(entry.id) && entry.subOf === undefined)
    .sort(byOrder)
  const pluginRows = filtered.filter(entry => entry.group === 'plugins' && entry.subOf === undefined && !pinned.includes(entry.id)).sort(byOrder)
  const otherRows = filtered.filter(entry => entry.group === 'other' && !pinned.includes(entry.id)).sort(byOrder)
  /** BQ20-4: the declared rows of each drawer, in the same manual order. */
  const pinnedDeclared = filteredDeclared.filter(item => pinned.includes(item.id)).sort(byOrderDeclared)
  const otherDeclared = filteredDeclared.filter(item => item.group === 'other' && !pinned.includes(item.id)).sort(byOrderDeclared)
  // 2026-12-04 (m06123 三分): the plugin drawer is split by AUDIENCE class —
  // 官方 (official, first-party A1) / 社区 (community, third-party) / 独享
  // (exclusive, A2 personal-only, not published). The audience reads off the
  // panel's roster bucket: A2 packages land in the `exclusive` bucket and
  // third-party ones in the `community` bucket (both set host-side); every
  // other plugin is 官方. The static NAV plugin rows (pluginRows) are all
  // first-party, so only the declared (out-of-repo) panels are split.
  const pluginAudienceOf = (item: ConsolePanel): 'official' | 'community' | 'exclusive' => {
    const bucket = item.bucket ?? 'plugins'
    if (item.group === 'exclusive' || bucket === 'exclusive') return 'exclusive'
    if (bucket === 'community') return 'community'
    return 'official'
  }
  const inPluginAudience = (audience: 'official' | 'community' | 'exclusive') =>
    filteredDeclared
      .filter(item => item.group !== 'other' && pluginAudienceOf(item) === audience && !pinned.includes(item.id))
      .sort(byOrderDeclared)
  const officialDeclared = inPluginAudience('official')
  const communityDeclared = inPluginAudience('community')
  const exclusiveDeclared = inPluginAudience('exclusive')

  /**
   * 2026-12-08 (FULL library tree): each drawer renders ONE `NavTree` block.
   * Build that block's data here from the drawer's filtered row lists — the
   * hand-written `renderRow` / `renderDeclaredRow` / `renderSubLeaf` `<li>`
   * layer is withdrawn; nesting, the gutter stripe, the folder chevron and the
   * leaf indent all come from the library `TreeItem` now.
   */
  const pinnedBlock = mergeBlocks(navBlockOf(pinnedRows), declaredBlockOf(pinnedDeclared))
  const officialBlock = mergeBlocks(navBlockOf(pluginRows), declaredBlockOf(officialDeclared))
  const communityBlock = declaredBlockOf(communityDeclared)
  const exclusiveBlock = declaredBlockOf(exclusiveDeclared)
  const otherBlock = mergeBlocks(navBlockOf(otherRows), declaredBlockOf(otherDeclared))
  /** Shared props every drawer's `NavTree` block renders with. */
  /** The per-drawer `rows` / `nodes` + `blockKey` come from the call site. */
  const navTreeProps = {
    compact,
    active,
    onSelect,
    record,
    onRefresh,
    togglePin,
    pinned,
    animHoverGrace,
    labelTrunc,
    t,
    dragId,
    dropMark,
    onDragStart: handleDragStart,
    onDragEnd: handleDragEnd,
  }

  /** @param next - locale chosen in the footer menu. */
  const chooseLocale = (next: Locale): void => {
    setLocale(next)
    setMenuOpen(false)
  }

  return (
    <aside
      className={cn(
        /* 2026-11-19: the rail's show/stow fold is the SAME functional layout
           motion as the plugin rail's — `.aek-rail-fold` owns the width /
           flex-basis / padding glide AND its reduced-motion exemption (the
           global crush below it in index.css would otherwise snap the first-
           level rail closed under the system "reduce motion" setting while
           the second-level rail still glides). */
        'aek-rail-fold sticky top-(--aek-titlebar-h) flex flex-col h-(--aek-viewport-h) basis-(--aek-sidebar-width) w-(--aek-sidebar-width) bg-card border-r border-border overflow-hidden z-2 text-(length:--aek-sidebar-font-size) tracking-(--aek-sidebar-letter-spacing)',
        compact
          ? 'basis-(--aek-sidebar-compact) w-(--aek-sidebar-compact) px-0'
          : cn('px-(--aek-sidebar-pad-x)', 'max-[640px]:basis-(--aek-sidebar-compact) max-[640px]:w-(--aek-sidebar-compact)'),
        resized !== undefined && 'aek-no-transition',
        !navActionsFade && 'aek-nav-no-fade',
      )}
      style={compact ? undefined : ({ '--aek-sidebar-width': `${String(railWidth)}px` } as CSSProperties)}
      onMouseEnter={handlePointerEnter}
      onMouseLeave={handlePointerLeave}
    >
      <div className={cn(
        /* `aek-sidebar-header`: stable class so the reduced-motion exemption
           in index.css can re-glide the header padding with the fold. */
        'aek-sidebar-header flex items-center justify-between gap-2 h-18 min-h-18 py-(--aek-sidebar-pad-y) border-b border-border transition-[padding] duration-(--aek-sidebar-duration) ease-aek-out',
        compact ? 'aek-sidebar-header-compact' : 'px-4',
        'max-[640px]:flex-col max-[640px]:justify-center max-[640px]:gap-1 max-[640px]:h-22 max-[640px]:min-h-22 max-[640px]:p-0',
      )}>
        <button
          type="button"
          className={cn(
            'aek-brand-button flex items-center min-w-0 p-0 text-inherit bg-transparent border-0 cursor-pointer transition-[gap] duration-(--aek-sidebar-duration) ease-aek-out focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-4 focus-visible:rounded-sm',
            compact ? 'gap-0' : 'gap-3',
          )}
          onClick={handleToggle}
          aria-label={brandLabel}
          aria-expanded={logoToggle ? !compact : undefined}
          title={brandLabel}
          tabIndex={logoToggle ? 0 : -1}
        >
          {logoVisible
            ? (
              /* NEXT round (m00319): the next slot carries the dedicated
                 AEK Next badge — a designed logo (citrus slice + champagne-gold
                 rounded "Next" pill, the same lockup as the Dock icon
                 resources/icon-next.svg), NOT an html-drawn label chip. The
                 BQ/BW html chip ("Next" span, m10857②/m13557②) is retired. */
              <span className='shrink-0 basis-8.5 w-8.5 h-8.5'>
                <BrandMark size={34} className='aek-brand-mark w-8.5 h-8.5 block' variant={currentSlot === 'next' ? 'next' : logoVariant} />
              </span>
            )
            : null}
          {brandText.length > 0
            ? (
              <span className={cn(LABEL_FADE, 'flex flex-col min-w-0 max-w-45 whitespace-nowrap', compact && cn(LABEL_FADE_HIDDEN, 'max-w-0 p-0'), 'max-[640px]:hidden')}>
                <span className='text-2xs tracking-aek-tagline text-text-muted'>
                  {brandText}
                </span>
              </span>
            )
            : null}
        </button>
      </div>

      <nav
        className={cn(
          'aek-sidebar-body flex-1 overflow-auto transition-[padding] duration-(--aek-sidebar-duration) ease-aek-out',
          compact ? 'py-4 px-2' : 'py-4 px-3',
          hScroll && 'aek-sidebar-body-hscroll',
          'max-[640px]:py-4 max-[640px]:px-2',
        )}
        aria-label={t('nav.searchAria')}
        ref={navRef}
        onDragOver={handleRailDragOver}
        onDrop={handleRailDrop}
      >
        <div className={cn(
          NAV_SEARCH_WRAP,
          compact && 'justify-center gap-0 p-0',
          compact && 'focus-within:justify-start focus-within:px-2',
        )}>
          <span className={NAV_SEARCH_ICON}><Icon name="search" size={16} /></span>
          <input
            className={cn(
              NAV_SEARCH_INPUT,
              'flex-1 max-w-50',
              compact && cn(
                'grow-0 shrink basis-0 w-0 p-0 border-0 opacity-0 pointer-events-none max-w-0',
                'focus-within:grow focus-within:shrink focus-within:w-auto focus-within:opacity-100',
              ),
            )}
            type="text"
            value={query}
            aria-label={t('nav.searchAria')}
            onChange={(event) =>{  setQuery(event.target.value) }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setQuery('')
              if (event.key === 'Enter' && filtered.length > 0) {
                onSelect(filtered[0].id)
                setQuery('')
              } else if (event.key === 'Enter' && filteredDeclared.length > 0) {
                // BQ20-4: a hit among the plugin-declared rows — same
                // select-and-clear behaviour, data-driven target.
                onSelect(filteredDeclared[0].id as PanelId)
                setQuery('')
              }
            }}
          />
        </div>

        {/* H round: rows are invisible until the persisted order lands —
            see `prefLanded`. The search box and the rail's own box stay
            visible so nothing shifts. */}
        <div style={{ visibility: prefLanded ? 'visible' : 'hidden' }}>
          {(pinnedBlock.rows.length > 0)
            ? (
              <DrawerGroup label={t('nav.group.pinned')} open={isOpen('pinned')} onToggle={() =>{  toggleGroup('pinned') }} compact={compact}>
                <NavTree blockKey="pinned" rows={pinnedBlock.rows} nodes={pinnedBlock.nodes} {...navTreeProps} />
              </DrawerGroup>
            )
            : null}

          {/* 官方插件: the first-party NAV rows + the declared official panels,
              merged into ONE library `NavTree` block. 2026-12-04 (m06123 三分):
              label renamed from 插件 → 官方插件. */}
          <DrawerGroup label={t('nav.group.official')} open={isOpen('official')} onToggle={() =>{  toggleGroup('official') }} compact={compact}>
            <NavTree blockKey="official" rows={officialBlock.rows} nodes={officialBlock.nodes} {...navTreeProps} />
          </DrawerGroup>

          {/* 社区插件: declared third-party panels only; hidden when empty. */}
          {communityBlock.rows.length > 0 && (
            <DrawerGroup label={t('nav.group.community')} open={isOpen('community')} onToggle={() =>{  toggleGroup('community') }} compact={compact}>
              <NavTree blockKey="community" rows={communityBlock.rows} nodes={communityBlock.nodes} {...navTreeProps} />
            </DrawerGroup>
          )}

          {exclusiveBlock.rows.length > 0 && (
            <DrawerGroup label={t('nav.group.exclusive')} open={isOpen('exclusive')} onToggle={() =>{  toggleGroup('exclusive') }} compact={compact}>
              <NavTree blockKey="exclusive" rows={exclusiveBlock.rows} nodes={exclusiveBlock.nodes} {...navTreeProps} />
            </DrawerGroup>
          )}

          <DrawerGroup label={t('nav.group.other')} open={isOpen('other')} onToggle={() =>{  toggleGroup('other') }} compact={compact}>
            <NavTree blockKey="other" rows={otherBlock.rows} nodes={otherBlock.nodes} {...navTreeProps} />
          </DrawerGroup>

          {filtered.length === 0 && filteredDeclared.length === 0
            ? <div className={cn(NAV_NO_MATCH, compact && 'basis-0 w-0 max-w-0 p-0 overflow-hidden opacity-0 pointer-events-none')}>{t('nav.noMatch')}</div>
            : null}
        </div>
      </nav>

      <div className={cn(
        compact ? 'py-4 px-0 border-t border-border flex justify-center' : 'p-4 border-t border-border',
        'max-[640px]:py-4 max-[640px]:px-0 max-[640px]:flex max-[640px]:justify-center',
      )}>
        <div className={compact ? 'flex flex-col justify-center items-center gap-2 w-full' : 'flex items-center justify-between gap-2'}>
          <div className='relative' ref={localeWrap}>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  className={cn(FOOTER_ICON_BUTTON, compact && 'mx-auto')}
                  onClick={() =>{  setMenuOpen(value => !value) }}
                  aria-label={t('footer.language')}
                  aria-expanded={menuOpen}
                >
                  <Icon name="language" size={18} />
                </button>
              </TooltipTrigger>
              <TooltipContent>{t('footer.language')}</TooltipContent>
            </Tooltip>
            {menuOpen
              ? (
                <ul className='fixed left-4 bottom-18 min-w-42 p-1.5 bg-card border border-border rounded-md shadow-lg z-20 list-none m-0' role="menu">
                  <li>
                    <button
                      type="button"
                      role="menuitem"
                      className={cn(LOCALE_MENU_ITEM, locale === 'zh-CN' && LOCALE_MENU_ACTIVE)}
                      onClick={() =>{  chooseLocale('zh-CN') }}
                    >
                      简体中文
                      {locale === 'zh-CN' ? <Icon name="check" size={14} /> : null}
                    </button>
                  </li>
                  <li>
                    <button
                      type="button"
                      role="menuitem"
                      className={cn(LOCALE_MENU_ITEM, locale === 'en-US' && LOCALE_MENU_ACTIVE)}
                      onClick={() =>{  chooseLocale('en-US') }}
                    >
                      English
                      {locale === 'en-US' ? <Icon name="check" size={14} /> : null}
                    </button>
                  </li>
                </ul>
              )
              : null}
          </div>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className={cn(FOOTER_ICON_BUTTON, compact && 'mx-auto')}
                onClick={cycleBaseTheme}
                aria-label={t(themeNextKey)}
              >
                <Icon name={baseTheme === 'light' ? 'sun' : baseTheme === 'dark' ? 'moon' : 'contrast'} size={18} />
              </button>
            </TooltipTrigger>
            <TooltipContent>{t(themeNextKey)}</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <a
                className={cn(FOOTER_ICON_BUTTON, compact && 'mx-auto')}
                href={GITHUB_REPO_URL}
                target="_blank"
                rel="noreferrer noopener"
                aria-label={t('footer.github')}
              >
                <Icon name="star" size={18} />
              </a>
            </TooltipTrigger>
            <TooltipContent>{t('footer.github')}</TooltipContent>
          </Tooltip>
        </div>
      </div>

      {/* W round: drag the rail's right edge to resize; double-click resets.
          Only while expanded — the compact rail is fixed to its icon width. */}
      {!compact
        ? (
          <div
            className={cn('absolute top-0 right-0 w-1.25 h-full cursor-col-resize z-3 touch-none', resized !== undefined && 'bg-accent-border')}
            role="separator"
            aria-orientation="vertical"
            title={t('nav.resizeHint')}
            onPointerDown={startResize}
            onPointerMove={onResizeMove}
            onPointerUp={endResize}
            onPointerCancel={endResize}
            onDoubleClick={() => { setResized(undefined); setSidebarWidth(SIDEBAR_DEFAULT_WIDTH) }}
          />
        )
        : null}
    </aside>
  )
}
