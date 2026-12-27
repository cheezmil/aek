/**
 * The left navigation rail of the AEK console.
 *
 * 2026-12-09 (m03069 — the CURRENT shape): THREE real levels in ONE library
 * `NavTree` (ReUI c-tree-3 tree): 根组 (收藏项 / 官方 / 社区 / 独享 / 其他 —
 * ALL FIVE ALWAYS RENDER) → family 组 (a pure container: only collapses /
 * expands, never navigates; every one owns a home 条目) → 条目 (a navigable
 * page). Favorited entries mirror under their owning family into the 收藏项
 * root group. This file builds that tree's data plus the row chrome.
 *
 * 2026-11-09 round:
 * - One flat menu no longer scales, so entries live in collapsible DRAWER
 *   groups. The plugin family is grouped under 插件, everything else under 其他.
 *   The default expanded state is a host-persisted setting.
 * - EVERY entry has a favorite (formerly pin) affordance; favorited entries
 *   float into their own 收藏项 group.
 * - The logo (visibility / shape / the text beside it) and all rail metrics
 *   come from the schema-driven settings; CSS custom properties carry the
 *   numbers, so no dimension is hardcoded in JSX.
 * - EVERY list is an unordered `<ul>/<li>`. No `<ol>` anywhere.
 * - The top search box filters the rail; panel-level search boxes live in the
 *   panels themselves.
 *
 * Z round: the rail was at most TWO levels (group → row) — the third-level
 * boards left the rail. SUPERSEDED (m02023 / m03069): a family's entries nest
 * under its group as level-2 rows of the single tree (`PluginSubNav` was
 * deleted in the M round, so there is no second column); clicking a group
 * still re-opens its remembered entry via `nav-model.ts`'s `lastSub` memory.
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
import { Component, useEffect, useMemo, useRef, useState } from 'react'
import type { ErrorInfo, ReactNode } from 'react'
import type { CSSProperties, DragEvent as ReactDragEvent, PointerEvent as ReactPointerEvent } from 'react'
import { BrandMark, Icon } from './Icons.tsx'
import type { BrandVariant, IconName } from './Icons.tsx'
import { i18nText, useI18n } from './i18n.tsx'
import type { Locale } from './i18n.tsx'
import { NAV, NAV_TOP, subEntriesOf, useLastSubMemory } from './nav-model.ts'
import type { NavEntry, PanelId } from './nav-model.ts'
import { declaredPanelsOf, declaredSubEntriesOf, declaredTopPanels, panelIconOf, panelLabelOf } from './plugin-panels.ts'
import { NavTree, type NavGroup, type NavSubgroup, type NavEntryLeaf, type DropMark } from './NavTree.tsx'
import { useAllTreeExtras } from './tree-extras.ts'
import { NAV_HOME_KEY, NAV_SETTINGS_KEY, isSettingsEntry, entryLabelKey } from './nav-labels.ts'
import type { ConsolePanel } from './useConsoleFacts.ts'
import { parseBoolean, PREF_KEYS, usePrefLanded, usePref, useSettings } from './preferences.tsx'
import { ROW_ACTIONS_HIDE_GRACE_MS } from './RowActionsFloat.tsx'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { parseBaseTheme, setBaseAppearance } from './base-theme.ts'
import type { BaseTheme } from './base-theme.ts'
import { cn } from '@/lib/utils'
import { RAIL_SEARCH_INPUT as NAV_SEARCH_INPUT, RAIL_SEARCH_ICON as NAV_SEARCH_ICON, RAIL_SEARCH_WRAP as NAV_SEARCH_WRAP } from './rail-searchbox.ts'
import { buildFamilyHaystack, railSearchVisibility, type RailRootKey } from './rail-search.ts'

/** i18n label keys of the five root groups (m05137's L0 level). */
const ROOT_GROUP_LABEL_KEYS: Record<RailRootKey, string> = {
  favorites: 'nav.group.favorites',
  official: 'nav.group.official',
  community: 'nav.group.community',
  exclusive: 'nav.group.exclusive',
  other: 'nav.group.other',
}
/** Lowercased BOTH-locale name haystacks of the root groups — a needle finds a
 *  group whichever locale the rail speaks (pure `i18nText` lookups, so they
 *  can live at module level). */
const ROOT_GROUP_HAYSTACKS: Record<RailRootKey, string> = (() => {
  const out = {} as Record<RailRootKey, string>
  for (const key of Object.keys(ROOT_GROUP_LABEL_KEYS) as RailRootKey[]) {
    out[key] = [i18nText(ROOT_GROUP_LABEL_KEYS[key], 'zh-CN'), i18nText(ROOT_GROUP_LABEL_KEYS[key], 'en-US')].join(' ').toLowerCase()
  }
  return out
})()

export type { PanelId } from './nav-model.ts'

/* 2026-12-09 (m02023 — 一级一级嵌套, no hand-rolled collections): the hand
   written ROW layer AND the drawer-group heading chrome were withdrawn IN
   FULL. The rail is now ONE library file tree driven by `NavTree`
   (`./NavTree.tsx`) on the ReUI c-tree-3 `Tree` / `TreeItem` /
   `TreeItemLabel` primitives, nested group by group:

     group folder (置顶 / 官方插件 / …) → row (family / declared / plain)
       → option (the family's sub-routes)

   The chevron, the per-level gutter stripe, the indent and the
   expand / collapse all come from the library; the group FOLDERS carry the
   drawer captions (no hand-drawn heading), the sub-route options ride a
   second indent level so they are never lost, and the hover action card is
   reserved for the OPTION rows, not for folder rows. This file keeps only
   the rail CHROME around the tree: the header, the search box, the footer
   and the resize handle.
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

/** Host preference holding comma-separated FAVORITED panel ids (the 收藏项 root
 * group mirrors any favorited ENTRY under its owning family — the pin feature
 * is retired, m03069: groups are containers, only entries can be favorited). */
const FAV_KEY = 'aek-home.favorites'
/** Host preference holding the default tree-folder expanded state. */
const DRAWER_KEY = 'aek-home.drawerExpanded'
/**
 * Host preference holding the user's manual GLOBAL id order (comma-separated).
 * It is one list of EVERY rail id — the family-group ids AND the entry ids.
 * Families sort by their position in this list; entries sort by their
 * position too. L1 (a family group) and L2 (an entry) drags each commit the
 * reordered scope back into this single list by slot, so a row keeps its
 * relative position across root groups / favorites mirrors.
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
 * m04546: a RAIL-local error boundary around the library tree. The favorites
 * toggle rebuilds the whole tree (收藏项 root group mirrors favorited entries);
 * if that render throws, this boundary contains the failure to the RAIL — the
 * console keeps working instead of the whole app going white. (The root
 * boundary in `main.tsx` is the last line of defence behind this one.)
 */
class RailTreeBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state: { failed: boolean } = { failed: false }

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('aek rail tree render crash (contained by RailTreeBoundary)', error, info.componentStack)
  }

  render(): ReactNode {
    if (this.state.failed) {
      return (
        <div className='p-3 text-xs text-muted-foreground'>
          <div className='font-bold mb-1'>The panel tree failed to render.</div>
          <button
            type='button'
            className='text-primary underline cursor-pointer bg-transparent border-0 p-0'
            onClick={() => { this.setState({ failed: false }) }}
          >
            Try again
          </button>
        </div>
      )
    }
    return this.props.children
  }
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
  // 2026-12-15: the FULL hide (toggled by the 基础设置 hotkey
  // `aek-home.sidebarToggleHotkey`, wired in Home.tsx's Console). Unlike
  // `collapsed` (the logo-click stow keeps the compact rail visible) the
  // rail is taken out of the flex layout entirely; the component stays
  // MOUNTED (display:none) so the tree's expand / search / hover state
  // survives the hide → show cycle.
  const [sidebarHidden] = usePref<boolean>(PREF_KEYS.sidebarHidden, false, parseBoolean)
  const [hoverExpand] = usePref<boolean>(PREF_KEYS.hoverExpand, true, parseBoolean)
  const [logoToggle] = usePref<boolean>(PREF_KEYS.logoToggle, true, parseBoolean)
  // BN round (m06297 ④): the footer's base-appearance quick-toggle. It owns the
  // SAME `aek-home.baseTheme` pref the settings page renders (settings-schema
  // group 'general'); Home's useBaseTheme() applies it to <html> on change, so
  // writing the value here re-themes the whole webui live. The button cycles
  // light → dark → auto → light.
  // m02094: the footer cycle button now routes through the ONE shared
  // base-appearance writer (`setBaseAppearance`) that the settings select and
  // the style gallery's entry picks also converge on — `<html>.dark` has a
  // single imperative write point, so the console can never read half-dark /
  // half-light. The footer still READS `aek-home.baseTheme` for its icon.
  const [baseTheme] = usePref<BaseTheme>('aek-home.baseTheme', 'light', parseBaseTheme)
  const NEXT_BASE_THEME: Record<BaseTheme, BaseTheme> = { light: 'dark', dark: 'auto', auto: 'light' }
  /** @returns cycles the base appearance to its next state via the shared writer. */
  const cycleBaseTheme = (): void => {
    // Manual flip: also clear a pinned gallery skin (its 21 inlined tokens
    // mask `.dark`), so the light/dark change is actually visible.
    setBaseAppearance(NEXT_BASE_THEME[baseTheme], { clearTexture: true })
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
  // 2026-12-10 (m10034 ②): the rail search box is UNREACHABLE while the rail is
  // compact — the input is `w-0 opacity-0 pointer-events-none`, so a mouse user
  // could never focus it ("完全失效"). Clicking the always-visible search icon
  // focuses the input; while the input has focus (or a live query) the rail is
  // forced wide so the field + the filtered tree are actually usable. It closes
  // again on blur / Esc / Enter with an empty query.
  const [searchOpen, setSearchOpen] = useState(false)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const [hovered, setHovered] = useState(false)
  const [suppressPeek, setSuppressPeek] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  // 2026-12-09 (m02023): there is no per-drawer open state ANYMORE — the
  // whole rail is one library tree whose folder (group / family) expand /
  // collapse state is owned by `@headless-tree`, seeded open by default
  // (`expandedByDefault` below) so the option level is never hidden.
  /** The in-flight drag: WHICH id, at WHICH level (1 family-group / 2 entry)
   * and in WHICH root group (an entry mirrored under 收藏项 + its home root). */
  const [dragId, setDragId] = useState<{ id: string; level: 1 | 2; root?: string } | undefined>(undefined)
  /**
   * The dragged id ALSO lives in a ref: pointer events within one frame are
   * handled by closures from the SAME render, so state alone leaves `dragId`
   * stale in `dragover` / `drop` (observed with synthesised events, and a real
   * fast drag can hit the same window).
   */
  const dragIdRef = useRef<{ id: string; level: 1 | 2; root?: string } | undefined>(undefined)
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

  /** Seed every tree folder open at mount (the host's drawer default). */
  const expandedByDefault = prefs[DRAWER_KEY] !== false
  const favorites = useMemo(() => (typeof prefs[FAV_KEY] === 'string'
    ? prefs[FAV_KEY].split(',').filter(Boolean)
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
   * The complete GLOBAL id order. It is one flat list of every rail id — the
   * family ids AND their entry ids — so a level-1 (family-group) drag and a
   * level-2 (entry) drag each commit the reordered SCOPE back into this single
   * list by slot. Stored ids that still exist come first in the user's
   * sequence; anything added since the order was saved is appended in the
   * default order, so a new panel never disappears.
   */
  const orderIds = useMemo<PanelId[]>(() => {
    const stored = typeof prefs[ORDER_KEY] === 'string' ? prefs[ORDER_KEY].split(',').filter(Boolean) : []
    const declaredSubs = declared.filter(item => item.subOf !== undefined)
    const all: string[] = [
      ...NAV.map(entry => entry.id),
      ...declaredTop.map(item => item.id),
      ...declaredSubs.map(item => item.id),
    ]
    const ordered = stored.filter((id): id is PanelId => all.includes(id))
    for (const id of all) if (!ordered.includes(id as PanelId)) ordered.push(id as PanelId)
    return ordered
  }, [prefs, declared, declaredTop])
  /** @param id - panel. @returns its position in the manual order. */
  const rankOf = (id: string): number => orderIds.indexOf(id as PanelId)
  /**
   * Z round: the per-plugin last-visited route memory (shared model,
   * `nav-model`). A family-row click in THIS rail re-opens the remembered
   * route; the plugin's own side rail records visits.
   */
  const { lastSub, record } = useLastSubMemory(orderIds)
  /**
   * H round: whether the host settings map has landed. The row order is a
   * persisted setting that arrives AFTER the first paint — until then the
   * rail must stay on the DEFAULT order without showing it, so a saved
   * custom order never "teleports" into place mid-load (visibility keeps
   * the rail's size stable; the main column never shifts).
   */
  const prefLanded = usePrefLanded()
  /**
   * 2026-12-09 (m03069 — THREE real levels: 根组 → 组 → 条目): the rail is ONE
   * library `NavTree`. This file builds ONLY that tree's data:
   *
   *   L0  ROOT GROUP  (the 根组 folders 收藏项 / 官方插件 / 社区插件 / 独享插件 /
   *       其他 — ALL FIVE ALWAYS RENDER, even when empty)
   *   L1  GROUP       (one folder per plugin / family — a pure container: it
   *       is never navigated, only collapsed / expanded; a root group nests
   *       GROUPS, never a bare entry)
   *   L2  ENTRY       (a navigable page / option. EVERY group owns a HOME
   *       entry — the one a never-opened group click jumps to)
   *
   * A family's ENTRIES are its navigable pages: the family root when it owns a
   * page of its own, plus its sub-routes. A `noHome` family (its root owns no
   * page) leads with its `rendersAs` target — else its first sub-route — as
   * the home entry.
   */
  /** A rail family (one L1 GROUP folder) + its navigable L2 ENTRIES. */
  interface RailFamily {
    /** Static families carry a `PanelId`; declared plugin families carry a
     *  string panel id (declared ids are not in the static union), so the
     *  common type is `string`. */
    id: string
    label: string
    icon: IconName
    /** The root group the family's HOME copy lives under. */
    homeRoot: 'official' | 'community' | 'exclusive' | 'other'
    /** The family's L2 entries (display order applied later). */
    entries: NavEntryLeaf[]
    /** Search aliases. */
    keywords: string[]
  }
  /**
   * @param entry - a static NAV family. @returns its L2 entries, home first.
   * IRON RULE (m05137, nav-labels.ts): the HOME row is always 「首页」, a
   * settings row (`*Settings`) always 「设置」, every other row keeps its own
   * name — so an entry never repeats its group's label.
   */
  const familyEntriesOf = (entry: NavEntry): NavEntryLeaf[] => {
    const subs = subEntriesOf(entry.id)
    if (entry.rendersAs !== undefined) {
      // The root owns no page of its own: its HOME row is the `rendersAs`
      // target (one of the sub routes, e.g. 插件与程序 for 插件与程序管理).
      return subs.map((sub) => {
        const isHome = sub.id === entry.rendersAs
        return { id: sub.id, label: t(entryLabelKey(sub.id, isHome, sub.labelKey)), icon: sub.icon, isHome }
      })
    }
    // The root DOES render its own page (the family's 首页 — the full icon
    // compendium, the full settings page, …): the home row is the family
    // root itself, home first (m03069: 每个组都必须有一个首页).
    return [
      { id: entry.id, label: t(NAV_HOME_KEY), icon: entry.icon, isHome: true },
      ...subs.map(sub => ({ id: sub.id, label: t(entryLabelKey(sub.id, false, sub.labelKey)), icon: sub.icon, isHome: false })),
    ]
  }
  /** @param item - a declared family. @returns its L2 entries, home first. */
  const declaredEntriesOf = (item: ConsolePanel): NavEntryLeaf[] => {
    const subs = declaredSubEntriesOf(item.id, declared)
    return [
      { id: item.id, label: t(NAV_HOME_KEY), icon: panelIconOf(item), isHome: true },
      ...subs.map(sub => ({
        id: sub.id,
        label: isSettingsEntry(sub.id) ? t(NAV_SETTINGS_KEY) : panelLabelOf(sub, locale),
        icon: panelIconOf(sub),
        isHome: false,
      })),
    ]
  }
  /** @param item - a declared top panel. @returns its audience root group. */
  const pluginAudienceOf = (item: ConsolePanel): 'official' | 'community' | 'exclusive' => {
    const bucket = item.bucket ?? 'plugins'
    if (item.group === 'exclusive' || bucket === 'exclusive') return 'exclusive'
    if (bucket === 'community') return 'community'
    return 'official'
  }
  /** Every rail family (static NAV families + declared top panels). */
  const families: RailFamily[] = []
  for (const entry of NAV_TOP) {
    families.push({
      id: entry.id,
      label: t(entry.labelKey),
      icon: entry.icon,
      homeRoot: entry.group === 'plugins' ? 'official' : 'other',
      entries: familyEntriesOf(entry),
      keywords: [...entry.keywords],
    })
  }
  for (const item of declaredTop) {
    families.push({
      id: item.id,
      label: panelLabelOf(item, locale),
      icon: panelIconOf(item),
      homeRoot: item.group === 'other' ? 'other' : pluginAudienceOf(item),
      entries: declaredEntriesOf(item),
      keywords: [...(item.keywords ?? [])],
    })
  }
  const needle = query.trim().toLowerCase()
  /** M round: the active panel's nested tree-extras groups (agent lists, ...) —
   *  attached to each family's subgroups so NavTree renders them as L2 folders
   *  with reactive rows underneath.
   *  m00509: read BEFORE the haystack below — the extras group/row names are
   *  part of the searchable index, so the needle also finds nested agent lists. */
  const treeExtras = useAllTreeExtras()
  /**
   * The rail-search decision (rail-search.ts): which root groups render and
   * which families survive — the needle indexes EVERY level of the rail tree,
   * including each family's published tree-extras groups/rows (the nested
   * agent lists, m00509), via the per-family haystack from
   * buildFamilyHaystack (label + id + keywords + entry labels/ids + extras).
   */
  const railSearch = railSearchVisibility({
    needle,
    families: families.map(family => ({
      id: family.id,
      homeRoot: family.homeRoot,
      haystack: buildFamilyHaystack({
        label: family.label,
        id: family.id,
        keywords: family.keywords,
        entries: family.entries.map(entry => ({ label: entry.label, id: entry.id })),
        extras: treeExtras.get(family.id),
      }),
      hasFavorite: family.entries.some(entry => favorites.includes(entry.id)),
    })),
    rootHaystacks: ROOT_GROUP_HAYSTACKS,
  })
  const byFamilyOrder = (a: RailFamily, b: RailFamily): number => rankOf(a.id) - rankOf(b.id)
  const byEntryOrder = (a: NavEntryLeaf, b: NavEntryLeaf): number => rankOf(a.id) - rankOf(b.id)
  /**
   * m03069: 每个组都必须有一个首页 — the home L2 entry is PINNED first inside
   * its family; the remaining entries keep the global (drag) order. The home
   * row is not itself re-draggable (it shares its panel id with the L1
   * folder, so moving it would fight the folder over one global slot).
   * @param list - a family's L2 entries. @returns home first, the rest by rank.
   */
  const entriesHomeFirst = (list: NavEntryLeaf[]): NavEntryLeaf[] => {
    const home = list.find(entry => entry.isHome)
    const rest = list.filter(entry => !entry.isHome).sort(byEntryOrder)
    return home !== undefined ? [home, ...rest] : rest
  }
  /**
   * @param root - a home root group. @returns its level-1 family folders, each
   * holding its L2 entries — families AND entries both sorted by the global
   * order.
   */
  const subgroupsOfRoot = (root: RailFamily['homeRoot']): NavSubgroup[] =>
    families
      .filter(family => family.homeRoot === root && railSearch.visibleFamilyIds.has(family.id))
      .sort(byFamilyOrder)
      .map(family => ({
        key: `f:${family.id}`,
        familyId: family.id,
        label: family.label,
        icon: family.icon,
        entries: entriesHomeFirst(family.entries),
        extras: treeExtras.get(family.id),
      }))
  /**
   * The 收藏项 root group: the favorited ENTRIES mirrored under their owning
   * family (only families that own ≥1 favorited entry get a 收藏项 copy; its
   * entries are exactly the favorited ones).
   */
  const favoritesSubgroups = (): NavSubgroup[] =>
    families
      .filter(family => family.entries.some(entry => favorites.includes(entry.id))
        && railSearch.visibleFamilyIds.has(family.id))
      .sort(byFamilyOrder)
      .map(family => ({
        key: `fv:${family.id}`,
        familyId: family.id,
        label: family.label,
        icon: family.icon,
        entries: entriesHomeFirst(family.entries.filter(entry => favorites.includes(entry.id))),
      }))
  /**
   * The five ROOT GROUP folders, top-down — WITHOUT a needle ALL FIVE always
   * render (even when empty, m05137); under a needle a root group renders
   * only when the search kept it (its own name hit, or a family inside hit).
   */
  const groups: NavGroup[] = ([
    { key: 'favorites', label: t('nav.group.favorites'), icon: 'star', subgroups: favoritesSubgroups() },
    { key: 'official', label: t('nav.group.official'), icon: 'puzzle', subgroups: subgroupsOfRoot('official') },
    { key: 'community', label: t('nav.group.community'), icon: 'globe', subgroups: subgroupsOfRoot('community') },
    { key: 'exclusive', label: t('nav.group.exclusive'), icon: 'lock', subgroups: subgroupsOfRoot('exclusive') },
    { key: 'other', label: t('nav.group.other'), icon: 'layers', subgroups: subgroupsOfRoot('other') },
  ] as NavGroup[]).filter(group => railSearch.visibleRoots.includes(group.key))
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
  const compact = collapsed && !peek && !searchOpen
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
      // 2026-12-09 (m02023): rows are the library tree's `div[data-panel]`
      // wrappers; the truncating label span carries `data-aek-label` on the
      // ROW and OPTION levels (the group-folder rows have no such span), so
      // every card-carrying row's label is measured — the card shows the
      // name for whatever row's label is ellipsized.
      for (const el of Array.from(nav.querySelectorAll<HTMLElement>('div[data-panel] [data-aek-label]'))) {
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
  }, [compact, railWidth, locale, query, prefLanded, orderIds, favorites])

  /**
   * The families that survive the rail search (rail-search.ts: the needle
   * filters whole family groups, and a root group's own name reveals its
   * families). Search never lands on a group itself, so Enter selects the
   * first surviving family's home entry.
   */
  const visibleFamilies = families.filter(family => railSearch.visibleFamilyIds.has(family.id))

  /** @param id - the entry to favorite / unfavorite (entries only — groups never are). */
  const toggleFavorite = (id: PanelId): void => {
    const next = favorites.includes(id) ? favorites.filter(item => item !== id) : [...favorites, id]
    set(FAV_KEY, next.join(','))
  }

  /**
   * 2026-12-09 (m03069 three-layer): the library `NavTree` row owns the
   * `dataTransfer` payload (it sets `effectAllowed` + `setData` before calling
   * this), so the Sidebar only tracks WHICH row is in flight and AT WHICH
   * LEVEL for the geometry drop resolver.
   * @param id - the raw family (level 1) / entry (level 2) id being dragged.
   * @param level - 1 = a family GROUP is dragged, 2 = an ENTRY is dragged.
   * @param rootKey - the owning root-group key (disambiguates a mirrored entry).
   */
  const handleDragStart = (id: string, level: 1 | 2, rootKey?: string): void => {
    dragIdRef.current = { id, level, root: rootKey }
    setDragId({ id, level, root: rootKey })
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
   * Resolve a drop into the row order of the DRAGGED row's own scope:
   *  - LEVEL 1: the family GROUP folders of the owning root group — the
   *    `div[data-panel][data-aek-nav-level="1"][data-aek-root="<root>"]` rows
   *    (`data-panel` = the raw family id)
   *  - LEVEL 2: the ENTRIES of the owning family inside that root group — the
   *    `div[data-panel][data-aek-nav-level="2"][data-aek-family="<family>"]`
   *    rows of the dragged row's own root (`data-panel` = the raw entry id)
   *
   * @param clientY - pointer height in viewport coordinates.
   * @param moving - the row being dragged (raw id / level / owning root).
   * @returns the resulting scope row order plus the insertion position.
   */
  const resolveDrop = (
    clientY: number,
    moving: { id: string; level: 1 | 2; root?: string },
  ): DropMark | undefined => {
    const nav = navRef.current
    if (nav === null) return undefined
    // Match the dragged row itself by its STABLE tags (`data-panel` = raw id,
    // `data-aek-nav-level` + `data-aek-root` disambiguate a mirrored entry).
    const source = [...nav.querySelectorAll<HTMLDivElement>('div[data-panel]')]
      .find(row => row.dataset.panel === moving.id
        && row.dataset.aekNavLevel === String(moving.level)
        && row.dataset.aekRoot === (moving.root ?? ''))
    if (source === undefined) return undefined
    const rootKey = source.dataset.aekRoot ?? ''
    const familyKey = source.dataset.aekFamily
    if (moving.level === 2 && (familyKey === undefined || familyKey === '')) return undefined
    // The scope's rows: L1 = the root group's family folders, L2 = that
    // family's entries inside the root group.
    const rows = [...nav.querySelectorAll<HTMLDivElement>('div[data-panel]')]
      .filter(row =>
        row.dataset.aekNavLevel === String(moving.level)
        && row.dataset.aekRoot === rootKey
        && (moving.level !== 2 || row.dataset.aekFamily === familyKey)
        // The pinned home row shares its panel id with the L1 folder — it is
        // not part of the drag scope (m03069).
        && row.dataset.aekHome !== 'true')
    if (rows.length === 0) return undefined
    const order = rows.map(row => row.dataset.panel as string)
    // Index of the row whose upper half holds the pointer; `rows.length` means
    // "below every row", which is a valid drop too.
    let index = rows.length
    for (const [at, row] of rows.entries()) {
      const rect = row.getBoundingClientRect()
      if (clientY < rect.top + rect.height / 2) { index = at; break }
    }
    const removedBefore = order.indexOf(moving.id) < index ? 1 : 0
    const next = order.filter(id => id !== moving.id)
    const at = Math.max(0, Math.min(next.length, index - removedBefore))
    /* The marker rides the row the line sits above / below — read from the
       PRE-SPICE array: post-splice `next[at]` and `next[next.length - 1]` are
       both the dragged row's own id, which pins the line to the dragged row
       and kills the pointer tracking (m05763). */
    const before = at < next.length ? next[at] : undefined
    const after = at >= next.length ? next[next.length - 1] : undefined
    next.splice(at, 0, moving.id)
    return { ids: next, before, after, root: rootKey, level: moving.level }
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
    setDropMark((current) => {
      if (current !== undefined && current.level === resolved.level && current.root === resolved.root
        && current.before === resolved.before && current.after === resolved.after) return current
      return resolved
    })
  }

  /**
   * Commit the pending move. The dropped scope's new row order (L1 = the
   * families of one root group, L2 = the entries of one family) is written
   * back into the GLOBAL order by slot, so rows outside the scope keep their
   * positions — and a row keeps its slot when it is later favorited.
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
      // `slots` is a subset of the order ids in scope, so its length never
      // exceeds `resolved.ids.length` — every offset is a valid index.
      // DOM-derived `string` ids are rail ids (the static `PanelId`s plus the
      // declared plugin ids), hence the cast — same as the `orderIds` build.
      next[slot] = resolved.ids[offset] as PanelId
    }
    if (next.join(',') === orderIds.join(',')) return
    set(ORDER_KEY, next.join(','))
  }

  /** Shared props the single `NavTree` renders with (three levels: 根组 → 组 → 条目). */
  const navTreeProps = {
    groups,
    expandedByDefault,
    searchActive: needle.length > 0,
    searchNeedle: needle,
    compact,
    active,
    onSelect,
    lastSub,
    record,
    onRefresh,
    toggleFavorite,
    favorites,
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
      style={sidebarHidden
        // 2026-12-15: full hide = out of the flex row entirely; the content
        // column owns the width the rail used to take.
        ? { display: 'none' }
        : compact
          ? undefined
          : ({
            '--aek-sidebar-width': `${String(railWidth)}px`,
            // While searching, the inline width beats the `max-[640px]:` media
            // variant, so the rail grows even in a narrow (non-collapsed) window.
            ...(searchOpen ? { width: `${String(railWidth)}px`, flexBasis: `${String(railWidth)}px` } : {}),
          } as CSSProperties)}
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
          <span
            className={cn(NAV_SEARCH_ICON, 'cursor-pointer select-none')}
            role="button"
            tabIndex={0}
            aria-label={t('nav.searchAria')}
            onClick={() => { searchInputRef.current?.focus() }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                searchInputRef.current?.focus()
              }
            }}
          >
            <Icon name="search" size={16} />
          </span>
          <input
            ref={searchInputRef}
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
            onFocus={() => { setSearchOpen(true) }}
            onBlur={() => { if (query.trim() === '') setSearchOpen(false) }}
            onChange={(event) =>{  setQuery(event.target.value) }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') { setQuery(''); setSearchOpen(false) }
              if (event.key === 'Enter' && visibleFamilies.length > 0) {
                // Search never lands on a group (a group is a container) —
                // Enter opens the first visible family's HOME entry.
                const family = visibleFamilies[0]
                // Enter lands on the family's HOME entry (never on a group).
                if (family.entries.length > 0) onSelect((family.entries.find(item => item.isHome) ?? family.entries[0]).id as PanelId)
                setQuery('')
                setSearchOpen(false)
              }
            }}
          />
        </div>

        {/* H round: rows are invisible until the persisted order lands —
            see `prefLanded`. The search box and the rail's own box stay
            visible so nothing shifts. */}
        <div style={{ visibility: prefLanded ? 'visible' : 'hidden' }}>
          {/* 2026-12-09 (m03069 three-layer): the whole rail is ONE library
              tree — 根组 (收藏项 / 官方插件 / 社区插件 / 独享插件 / 其他) at
              level 0, the family 组 at level 1, the 条目 at level 2. The
              library chevron owns every fold. */}
          <RailTreeBoundary>
            <NavTree {...navTreeProps} />
          </RailTreeBoundary>

          {needle.length > 0 && railSearch.visibleRoots.length === 0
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
