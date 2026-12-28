/**
 * The primary rail's ONE file tree (ReUI c-tree-3 `Tree`/`TreeItem` +
 * `@headless-tree/react`).
 *
 * 2026-12-09 (m03069 ruling — 组就是组，条目就是条目, three real levels):
 * the rail is ONE tree, nested group by group, entry by entry —
 *
 *   ROOT GROUP  (level 0, the 根组 folders: 收藏项 / 官方插件 / 社区插件 /
 *               独享插件 / 其他 — ALL FIVE ALWAYS RENDER, even empty)
 *   └─ GROUP    (level 1: one folder per plugin / family — a 组, never a
 *                plain row; a root group nests GROUPS, never entries)
 *      └─ ENTRY (level 2: a navigable 条目 (page / option). EVERY group owns
 *               a HOME entry — the first entry, or the family's `rendersAs`
 *               target — that a never-opened group click jumps to)
 *
 * Since the M round the tree also hosts EXTRAS groups: host-published nested
 * groups under a family (the `tree-extras` channel — the skill manager panel
 * publishes its 各个agent list, which used to ride the deleted secondary
 * rail). An extras group is a level-2 folder; its rows are level-3 leaves.
 * Extras rows never navigate the host panels themselves (the owning panel's
 * drill handles the click) and are invisible to drag scopes.
 *
 * GROUPS (level 0 AND level 1) are pure containers: they are NEVER
 * selected and never navigate by themselves. The tree toggles a folder
 * natively AFTER this callback, so `isExpanded()` is still the pre-click
 * state:
 *   - clicking an OPEN group just collapses it (no jump to any home);
 *   - clicking a group the user has never opened in this session expands it
 *     AND selects that family's LAST-VISITED entry (m04546); a family with no
  *     remembered route falls to the group's HOME entry;
 *   - clicking an ENTRY selects that page; a nested entry records the
 *     owning family's last-visited route first.
 *
 * The hover action card rides on ENTRIES ONLY (refresh + the FAVORITE star —
 * the pin feature is retired, m03069): no card on a group, so a pointer over
 * a group shows no favorite icon. Drag reordering works at BOTH levels —
 * GROUPS reorder inside their root group, ENTRIES reorder inside their
 * group; the host commits each scope into its own persisted order list.
 *
 * No hand-drawn group heading and no hand-drawn row layer anywhere: the
 * chevron, the indent and the expand/collapse are all owned by the library
 * `TreeItem`/`TreeItemLabel`. The c-tree-3 example's per-level gutter stripe
 * is deliberately NOT used — between rows it fragmented into a column of
 * tiny dots behind the entry labels (m02714 ④, withdrawn with the mask).
 */
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import type { DragEvent as ReactDragEvent, ReactNode } from 'react'
import { Tree, TreeItem, TreeItemLabel } from '@/components/reui/tree'
import { hotkeysCoreFeature, syncDataLoaderFeature } from '@headless-tree/core'
import type { ItemInstance } from '@headless-tree/core'
import { useTree } from '@headless-tree/react'
import { Icon } from './Icons.tsx'
import type { IconName } from './Icons.tsx'
import type { PanelId, RootGroupKey } from './nav-model.ts'
import type { TreeExtrasGroup } from './tree-extras.ts'
import { familiesWithActiveExtras } from './nav-active.ts'
import { RowActionsFloat } from './RowActionsFloat.tsx'
import { highlightSegments } from './rail-search.ts'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

/** The virtual root id every rail tree mounts its root-group folders under. */
const VROOT = '__aek_nav_root__'
/** The per-level gutter width the tree's `--tree-padding` shares. */
const NAV_TREE_INDENT_PX = 20
/** Prefix of a synthesized ROOT GROUP folder id (`g:<rootKey>`). */
const GROUP_PREFIX = 'g:'
/** Tree-id prefix of an entry row living under the 收藏项 root group. */
const FAV_ENTRY_PREFIX = 'fav:'
/** Tree-id prefix of a host-published EXTRAS group folder (M round). */
const EX_GROUP_PREFIX = 'exg:'
/** Tree-id prefix of an extras group's row (M round). */
const EX_ROW_PREFIX = 'exr:'
/** Build an extras-group folder tree id under a family subgroup. */
const exGroupId = (subgroupKey: string, groupKey: string): string => `${EX_GROUP_PREFIX}${subgroupKey}:${groupKey}`
/** Build an extras row tree id under a family subgroup's extras group. */
const exRowId = (subgroupKey: string, groupKey: string, rowId: string): string => `${EX_ROW_PREFIX}${subgroupKey}:${groupKey}:${rowId}`

/** A navigable 条目 (level 2) inside one family group. */
export interface NavEntryLeaf {
  /** The raw panel id — the same id in every root group. */
  id: string
  label: string
  icon: IconName
  /** The group's HOME entry — the one a never-opened group click jumps to. */
  isHome: boolean
}

/** One level-1 GROUP folder: a plugin / family owning its ENTRIES. */
export interface NavSubgroup {
  /** Tree item id: `f:<familyId>` in a home root group, `fv:<familyId>` under 收藏项. */
  key: string
  /** The raw family id (a static top panel or a declared top panel). */
  familyId: string
  label: string
  icon: IconName
  /** The group's entries, in display order. */
  entries: NavEntryLeaf[]
  /**
   * Host-published nested extras groups (the M-round tree-extras channel —
   * e.g. the skill manager's 各个agent group). Absent for the 收藏项 mirror.
   */
  extras?: TreeExtrasGroup[]
}

/** The five level-0 ROOT GROUP folders, top-down. */
export interface NavGroup {
  key: 'favorites' | 'official' | 'community' | 'exclusive' | 'other'
  label: string
  icon: IconName
  /** The level-1 GROUP folders nested inside this root group. */
  subgroups: NavSubgroup[]
}

/**
 * A pending drag insertion: the new id order of the drop scope plus the row
 * the indicator line sits above / below it. L1 scope = the family groups of
 * one root group (the host commits the global family order); L2 scope = the
 * entries of one family group (the host commits the global entry order).
 */
export interface DropMark {
  /** Id order after the move (raw family id at L1, raw entry id at L2). */
  ids: string[]
  /** The row the insertion line sits above. */
  before?: string
  /** The row the insertion line sits below (insert at the very end). */
  after?: string
  /** The owning root-group key. */
  root: string
  /** 1 = a family-group drop, 2 = an entry drop. */
  level: 1 | 2
}

/** The per-item data the dataLoader resolves for the headless tree. */
interface NavItemData {
  /** The tree item id (prefixed for folders + favorites entries). */
  id: string
  /** The row's role — GROUPS (`root-group` / `group`) never navigate; only
   * `entry` rows select a panel. Extras (M round): `extras-group` is a pure
   * container folder; `extras-row` delegates its click to the publishing
   * panel's drill (its `onExtrasClick`), never the host panels. */
  kind: 'root-group' | 'group' | 'entry' | 'extras-group' | 'extras-row'
  label: string
  icon: IconName
  /** Child tree ids (empty = a plain entry row). */
  children: string[]
  /** The raw panel id, entry rows only (their tree id may be `fav:`-prefixed). */
  rawId?: string
  /** The owning family id, group + entry rows. */
  familyId?: string
  /** The owning root-group key, group + entry rows. */
  rootKey?: NavGroup['key']
  /** The home-entry flag, entry rows only. */
  isHome?: boolean
  /** Extras rows: a live icon node (e.g. the panel's AgentIcon) that wins over `icon`. */
  iconNode?: ReactNode
  /**
   * Extras rows: a same-origin icon URL the publishing panel SPA serves
   * itself (cross-iframe extras bridge) — renders as a 13px `<img>`;
   * `iconNode` wins, then `iconUrl`, then the bare `icon` glyph.
   */
  iconUrl?: string
  /** Extras rows: an optional count badge (0/undefined renders nothing). */
  badge?: number | null
  /** Extras rows: the row's own active wash (panel-computed). */
  rowActive?: boolean
  /** Extras rows: optional degraded-row class (e.g. 'opacity-60'). */
  rowClass?: string
  /** Extras rows: the publishing panel's drill-navigation click. */
  onExtrasClick?: () => void
}

interface NavTreeProps {
  /** ALL five root groups, in display order (empty ones render too). */
  groups: NavGroup[]
  /**
   * Seed every folder OPEN at mount (the host's drawer default). When false,
   * only the active entry's chain opens — the user's own toggles still win.
   */
  expandedByDefault: boolean
  /** While the rail's search box has a needle, keep every group open so a
   * matching entry is visible. */
  searchActive: boolean
  /**
   * The lowercased rail-search needle ('' = idle, m01061). Every visible row
   * label paints the needle's occurrences with a `mark` wash, so the tree
   * shows WHERE the box found its hits, not only WHICH rows survived.
   */
  searchNeedle: string
  /** Compact (icon-only) rail mode: the family-group icons, centred. */
  compact: boolean
  /** The active panel id. */
  active: PanelId
  /** Select an entry's panel. */
  onSelect: (id: PanelId) => void
  /** Record a nested-entry visit so the family's / root group's home re-opens it. */
  record: (parent: PanelId | RootGroupKey, child: PanelId) => void
  /** Refresh the entry's panel data. */
  onRefresh: (id: PanelId) => void
  /** Toggle an entry's membership in the 收藏项 root group. */
  toggleFavorite: (id: PanelId) => void
  /** The raw entry ids currently in the 收藏项 root group. */
  favorites: string[]
  /**
   * The per-family AND per-root-group last-visited route (a group click
   * re-opens it). When a group the user has already opened is re-expanded,
   * the tree jumps to the remembered entry, else the group's home
   * (m04546, m11717: the home is only the never-opened fallback).
   */
  lastSub: ReadonlyMap<string, string>
  /** The 动画 hover grace (0 = hide the card immediately on leave). */
  animHoverGrace: number
  /** Row ids whose labels are ellipsized (the card then carries the name). */
  labelTrunc: Set<string>
  t: (key: string) => string
  /** The in-flight dragged row (undefined = nothing is being dragged). */
  dragId: { id: string; level: 1 | 2; root?: string } | undefined
  dropMark: DropMark | undefined
  /**
   * @param id - the raw family / entry id.
   * @param level - 1 = dragging a family GROUP, 2 = dragging an ENTRY.
   * @param rootKey - the owning root-group key (disambiguates an entry that
   * is mirrored under 收藏项 AND its home root group; L1 groups are unique).
   */
  onDragStart: (id: string, level: 1 | 2, rootKey: string | undefined) => void
  onDragEnd: () => void
}

/**
 * One rail tree: root-group folders nesting family groups nesting entries.
 * @param props - the five root groups and the rail's selection / order state.
 * @returns the tree block.
 */
export function NavTree({
  groups,
  expandedByDefault,
  searchActive,
  searchNeedle,
  compact,
  active,
  onSelect,
  record,
  onRefresh,
  toggleFavorite,
  favorites,
  lastSub,
  animHoverGrace,
  labelTrunc,
  t,
  dragId,
  dropMark,
  onDragStart,
  onDragEnd,
}: NavTreeProps): ReactNode {
  const NAV_TREE_CONTAINER = 'aek-nav-tree relative'
  /**
   * m03069④: the EXACT active entry only — a selected entry must NOT light
   * up its group row above it or any adjacent row (no whole-group / whole
   * family highlight). Group rows never take the active treatment.
   */
  const ROW_ACTIVE = 'bg-accent-soft text-accent-ink'
  /**
   * The unified caption treatment at every tree level (L0 root-group folder +
   * L1 family + L2 entry) — the small size the user kept from the root-group
   * reference. m05992: NO all-caps. The old `uppercase` transform was dropped
   * because it made en-US labels render as "WEB SEARCH" / "HOME" / "SETTINGS".
   */
  const GROUP_LABEL = 'text-2xs font-bold tracking-aek-label'
  /**
   * m01061: the needle wash inside a row label — the search box shows not
   * only WHICH rows survived but WHERE it matched. A plain tinted `mark`
   * behind the hit slice (label color + bold are inherited).
   */
  const HIGHLIGHT_MARK = 'rounded-3xs bg-primary/30 px-px text-inherit'
  /**
   * Paint the needle's occurrences inside one visible label (m01061).
   * `searchNeedle` is the lowercased needle; idle ('') or a miss returns
   * the bare label string (no wrapper, zero reflow cost for the common
   * no-search case).
   * @param label - the row's display label. @returns the label, marked.
   */
  const hl = (label: string): ReactNode => {
    const segments = highlightSegments(label, searchNeedle)
    // A lone segment is the bare label ONLY when it is not itself the hit
    // (a whole-label match still paints its mark — m01246).
    if (segments.length === 1 && !segments[0].hit) return label
    return segments.map((segment, index) => (
      segment.hit
        ? <mark key={index} className={HIGHLIGHT_MARK}>{segment.text}</mark>
        : <Fragment key={index}>{segment.text}</Fragment>
    ))
  }
  /** Compact (icon-only) row: one centred glyph in a slim centred band. */
  const COMPACT_ROW = 'relative flex items-center justify-center w-full h-9 m-0.5 rounded-sm text-text-secondary cursor-pointer hover:text-text hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-2'
  /**
   * m03069③: the action buttons are PLAIN ghost glyphs — the old painted
   * mask (`bg-accent/70 hover:bg-accent border border-accent-soft`) is
   * gone; only the color changes on hover.
   */
  const ROW_ICON_BUTTON = [
    'shrink-0 inline-flex items-center justify-center w-6 h-6 rounded-md text-(--aek-row-actions-fg)',
    'cursor-pointer transition-[color,opacity] duration-150 ease-aek-out',
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60',
  ].join(' ')
  const DROP_BEFORE = 'before:z-10 before:content-[""] before:absolute before:inset-x-2 before:-top-0.5 before:h-0.5 before:rounded-sm before:bg-primary'
  const DROP_AFTER = 'after:z-10 after:content-[""] after:absolute after:inset-x-2 after:-bottom-0.5 after:h-0.5 after:rounded-sm after:bg-primary'

  /**
   * The per-drawer data is REF-BOUND: the headless dataLoader closure (created
   * ONCE, see `useMemo`) must never capture stale `groups`, or a re-render
   * with new data (a plugin declaring panels, a locale switch, a favorite
   * toggle) re-renders the SAME tree with the old rows.
   */
  const view = useMemo(() => {
    const subById = new Map<string, NavSubgroup & { rootKey: NavGroup['key'] }>()
    const entryByTreeId = new Map<string, { entry: NavEntryLeaf; subgroup: NavSubgroup; rootKey: NavGroup['key'] }>()
    /** M-round extras: the per-family nested groups, flattened into tree ids. */
    const exGroupByTreeId = new Map<string, { group: TreeExtrasGroup; subgroup: NavSubgroup & { rootKey: NavGroup['key'] } }>()
    const exRowByTreeId = new Map<string, { row: TreeExtrasGroup['rows'][number]; group: TreeExtrasGroup; subgroup: NavSubgroup & { rootKey: NavGroup['key'] } }>()
    const exGroupIdsBySubgroup = new Map<string, string[]>()
    /** Flat extras groups (m04192③ extension): their rows attach DIRECTLY to
        the family group node (siblings of the host-published entries) — no
        folder of their own. The row tree ids keep the group key as namespace
        so a flat group and a folder group never collide under one family. */
    const exFlatRowIdsBySubgroup = new Map<string, string[]>()
    for (const group of groups) {
      const prefixed = group.key === 'favorites'
      for (const subgroup of group.subgroups) {
        subById.set(subgroup.key, { ...subgroup, rootKey: group.key })
        for (const entry of subgroup.entries) {
          entryByTreeId.set(prefixed ? `${FAV_ENTRY_PREFIX}${entry.id}` : entry.id, { entry, subgroup, rootKey: group.key })
        }
        /* The 收藏项 mirror deliberately has no extras (its rows are the
           same panel's — the agent list belongs to the family's own node). */
        const extras = prefixed ? undefined : subgroup.extras
        if (extras !== undefined && extras.length > 0) {
          const withRoot: NavSubgroup & { rootKey: NavGroup['key'] } = { ...subgroup, rootKey: group.key }
          const ids: string[] = []
          const flatIds: string[] = []
          for (const extra of extras) {
            for (const row of extra.rows) {
              exRowByTreeId.set(exRowId(subgroup.key, extra.key, row.id), { row, group: extra, subgroup: withRoot })
            }
            if (extra.flat === true) {
              /* A flat group: no folder id — its rows join the family's direct
                 children (after the entries, before the folder groups). */
              flatIds.push(...extra.rows.map(row => exRowId(subgroup.key, extra.key, row.id)))
            } else {
              const gid = exGroupId(subgroup.key, extra.key)
              ids.push(gid)
              exGroupByTreeId.set(gid, { group: extra, subgroup: withRoot })
            }
          }
          if (flatIds.length > 0) exFlatRowIdsBySubgroup.set(subgroup.key, flatIds)
          if (ids.length > 0) exGroupIdsBySubgroup.set(subgroup.key, ids)
        }
      }
    }
    /* A family whose published extras rows carry an ACTIVE row (the panel's
       local drill landed on one of them) — its HOME entry must dim, so the
       tree shows a single lit row, never home + extras together (m03352).
       Pure + spec'd in tests/nav-active.spec.ts. */
    const activeExtraFamilies = familiesWithActiveExtras(groups)
    return {
      groups,
      subById,
      entryByTreeId,
      exGroupByTreeId,
      exRowByTreeId,
      exGroupIdsBySubgroup,
      exFlatRowIdsBySubgroup,
      activeExtraFamilies,
      groupIds: groups.map(group => `${GROUP_PREFIX}${group.key}`),
    }
  }, [groups])
  const viewRef = useRef(view)
  viewRef.current = view

  const dataLoader = useMemo(() => ({
    /** The virtual root resolves to `undefined` (the tree special-cases
     *  `rootItemId`); every OTHER id synthesizes a minimal item — the
     *  headless SYNC dataLoader throws on an undefined that is not the
     *  virtual root, so stale ids must never reach it bare. */
    getItem: (itemId: string): NavItemData | undefined => {
      if (itemId === VROOT) return undefined
      const current = viewRef.current
      if (itemId.startsWith(GROUP_PREFIX)) {
        const group = current.groups.find(item => `${GROUP_PREFIX}${item.key}` === itemId)
        if (group === undefined) {
          /* Stale root-group id — synthesize an empty folder (the sync
             dataLoader throws on undefined). */
          return { id: itemId, kind: 'root-group', label: '', icon: 'layers', children: [] }
        }
        return {
          id: itemId,
          kind: 'root-group',
          label: group.label,
          icon: group.icon,
          children: group.subgroups.map(sub => sub.key),
          rootKey: group.key,
        }
      }
      const subgroup = current.subById.get(itemId)
      if (subgroup !== undefined) {
        const prefixed = subgroup.rootKey === 'favorites'
        const entryIds = subgroup.entries.map(entry => (prefixed ? `${FAV_ENTRY_PREFIX}${entry.id}` : entry.id))
        /* M round: after the entries, the family's published extras groups
           (收藏项 has none — the view skips them). Flat-group rows join the
           family's direct children between the entries and the folder groups. */
        const flatIds = prefixed ? [] : (current.exFlatRowIdsBySubgroup.get(subgroup.key) ?? [])
        const exIds = prefixed ? [] : (current.exGroupIdsBySubgroup.get(subgroup.key) ?? [])
        return {
          id: itemId,
          kind: 'group',
          label: subgroup.label,
          icon: subgroup.icon,
          children: [...entryIds, ...flatIds, ...exIds],
          familyId: subgroup.familyId,
          rootKey: subgroup.rootKey,
        }
      }
      if (itemId.startsWith(EX_GROUP_PREFIX)) {
        const exGroup = current.exGroupByTreeId.get(itemId)
        if (exGroup !== undefined) {
          const { group, subgroup } = exGroup
          return {
            id: itemId,
            kind: 'extras-group',
            label: group.title,
            icon: group.icon,
            children: group.rows.map(row => exRowId(subgroup.key, group.key, row.id)),
            familyId: subgroup.familyId,
            rootKey: subgroup.rootKey,
          }
        }
        /* Stale ex id: the tree's own state still references a folder the
           publisher already cleared (an async postMessage clear lands in a
           frame the tree has not re-synced). The headless SYNC dataLoader
           throws on `undefined` (the whole panel tree → "Try again"), so a
           stale id synthesizes a minimal empty folder instead; the next
           republish (or the child re-sync) replaces it with live data. */
        return {
          id: itemId,
          kind: 'extras-group',
          label: '',
          icon: 'globe',
          children: [],
        }
      }
      if (itemId.startsWith(EX_ROW_PREFIX)) {
        const exRow = current.exRowByTreeId.get(itemId)
        if (exRow !== undefined) {
          const { row, group, subgroup } = exRow
          return {
            id: itemId,
            kind: 'extras-row',
            label: row.label,
            icon: row.icon ?? group.icon,
            children: [],
            familyId: subgroup.familyId,
            rootKey: subgroup.rootKey,
            iconNode: row.iconNode,
            iconUrl: row.iconUrl,
            badge: row.badge,
            rowActive: row.active,
            rowClass: row.className,
            onExtrasClick: row.onClick,
          }
        }
        /* Stale row: a minimal inert leaf (no click target — the publisher
           is gone or mid-republish). */
        return {
          id: itemId,
          kind: 'extras-row',
          label: '',
          icon: 'puzzle',
          children: [],
        }
      }
      const leaf = current.entryByTreeId.get(itemId)
      if (leaf !== undefined) {
        return {
          id: itemId,
          kind: 'entry',
          rawId: leaf.entry.id,
          label: leaf.entry.label,
          icon: leaf.entry.icon,
          children: [],
          familyId: leaf.subgroup.familyId,
          rootKey: leaf.rootKey,
          isHome: leaf.entry.isHome,
        }
      }
      /* Last-resort total: a stale id the tree's own state still chases
         (a family subgroup the live view no longer carries). The headless
         SYNC dataLoader throws on `undefined` (crashing the whole panel
         tree), so an unknown id synthesizes an inert leaf — no rawId, so
         `onPrimaryAction` never navigates from it. */
      return {
        id: itemId,
        kind: 'entry',
        label: '',
        icon: 'puzzle',
        children: [],
      }
    },
    getChildren: (itemId: string) => {
      if (itemId === VROOT) return viewRef.current.groupIds
      if (itemId.startsWith(GROUP_PREFIX)) {
        return viewRef.current.groups.find(group => `${GROUP_PREFIX}${group.key}` === itemId)?.subgroups.map(sub => sub.key) ?? []
      }
      const subgroup = viewRef.current.subById.get(itemId)
      if (subgroup !== undefined) {
        const prefixed = subgroup.rootKey === 'favorites'
        const entryIds = subgroup.entries.map(entry => (prefixed ? `${FAV_ENTRY_PREFIX}${entry.id}` : entry.id))
        const flatIds = prefixed ? [] : (viewRef.current.exFlatRowIdsBySubgroup.get(subgroup.key) ?? [])
        const exIds = prefixed ? [] : (viewRef.current.exGroupIdsBySubgroup.get(subgroup.key) ?? [])
        return [...entryIds, ...flatIds, ...exIds]
      }
      if (itemId.startsWith(EX_GROUP_PREFIX)) {
        const exGroup = viewRef.current.exGroupByTreeId.get(itemId)
        if (exGroup !== undefined) {
          const { group, subgroup } = exGroup
          return group.rows.map(row => exRowId(subgroup.key, group.key, row.id))
        }
      }
      return []
    },
  }), [])

  /** @param panelId - an entry's raw id. @returns the chain of folder tree ids that shows it. */
  const chainOf = (panelId: string): string[] => {
    for (const group of groups) {
      for (const subgroup of group.subgroups) {
        if (subgroup.entries.some(entry => entry.id === panelId)) {
          return [`${GROUP_PREFIX}${group.key}`, subgroup.key]
        }
      }
    }
    return []
  }

  /** Seed the expand set ONCE at mount: open every folder, or only the
   * active entry's chain when the host default is closed. Later toggles are
   * the user's own (headless-tree state). */
  const [seededExpanded] = useState<string[]>(() => {
    const folders: string[] = []
    if (expandedByDefault) {
      for (const group of groups) {
        if (group.subgroups.length > 0) folders.push(`${GROUP_PREFIX}${group.key}`)
        for (const subgroup of group.subgroups) {
          if (subgroup.entries.length > 0) folders.push(subgroup.key)
          /* M round: the family's published extras groups open too (flat
             groups have no folder of their own — their rows ride the family). */
          if (group.key !== 'favorites') for (const extra of subgroup.extras ?? []) if (extra.flat !== true) folders.push(exGroupId(subgroup.key, extra.key))
        }
      }
      return folders
    }
    folders.push(...chainOf(active))
    /* M round: in the closed-default seed, still open the ACTIVE family's
       published extras groups — the nested agent list should show without a
       second click when the user is on that family. */
    for (const group of groups) {
      if (group.key === 'favorites') continue
      const owning = group.subgroups.find(sub => sub.entries.some(entry => entry.id === active))
      if (owning !== undefined) {
        for (const extra of owning.extras ?? []) if (extra.flat !== true) folders.push(exGroupId(owning.key, extra.key))
        break
      }
    }
    return folders
  })
  /**
   * m03069: the "已经打开过" memory — the tree folders this session has
   * already opened (the seed + every forced expand + every user click that
   * opened one). Seeded once; never reset.
   */

  /** @param groupId - a `g:` root-group or `f:` / `fv:` family-group tree id. @returns the group's home entry raw id. */
  const groupHomeOf = (groupId: string): string | undefined => {
    if (groupId.startsWith(GROUP_PREFIX)) {
      const group = viewRef.current.groups.find(item => `${GROUP_PREFIX}${item.key}` === groupId)
      for (const subgroup of group?.subgroups ?? []) {
        // A subgroup with zero entries has no home to jump to — skip it.
        if (subgroup.entries.length === 0) continue
        const home = subgroup.entries.find(entry => entry.isHome) ?? subgroup.entries[0]
        return home.id
      }
      return undefined
    }
    const subgroup = viewRef.current.subById.get(groupId)
    return subgroup?.entries.find(entry => entry.isHome)?.id ?? subgroup?.entries[0]?.id
  }

  const tree = useTree<NavItemData | undefined>({
    rootItemId: VROOT,
    indent: NAV_TREE_INDENT_PX,
    getItemName: (item) => {
      const data = item.getItemData()
      if (data === undefined || data.id === VROOT) return ''
      return data.label
    },
    /**
     * m03069: a GROUP row (root group OR family group) is a folder EVEN WHEN
     * empty — the five root groups all render, chevron included, so an empty
     * 社区插件 can still be opened (and later populated). M round: an
     * extras-group folder is a folder too; only entry + extras-row rows are
     * leaves.
     */
    isItemFolder: (item) => {
      const data = item.getItemData()
      return data !== undefined && data.kind !== 'entry' && data.kind !== 'extras-row'
    },
    initialState: {
      expandedItems: seededExpanded,
    },
    features: [syncDataLoaderFeature, hotkeysCoreFeature],
    dataLoader,
    /**
     * The tree's own click semantics: a leaf fires `onPrimaryAction` ONLY, a
     * folder fires it AND toggles expand/collapse natively.
     * - GROUP folders (level 0 root groups AND level 1 family groups) are
     *   pure containers (m03069): closing never navigates; opening jumps to
     *   the family's last-visited entry, else the group's home entry (m04546).
     * - An ENTRY leaf selects its panel; a nested entry records the owning
     *   family's last-visited route first.
     */
    onPrimaryAction: (item) => {
      const data = item.getItemData()
      if (data === undefined || data.id === VROOT) return
      if (data.kind === 'entry') {
        if (data.rawId === undefined) return
        onSelect(data.rawId as PanelId)
        if (data.familyId !== undefined) record(data.familyId as PanelId, data.rawId as PanelId)
        /* m11717: the owning ROOT group remembers the entry too — re-expanding
           a collapsed root group re-opens the user's last entry inside it. */
        if (data.rootKey !== undefined) record(data.rootKey, data.rawId as PanelId)
        return
      }
      /* M round extras: a row delegates its click to the publishing panel's
         drill navigation (host panels are not touched, so the last-visit
         memory is not recorded); a group folder is a PURE container — its
         native toggle runs after this callback and nothing else. */
      if (data.kind === 'extras-row') {
        data.onExtrasClick?.()
        return
      }
      if (data.kind === 'extras-group') return
      // GROUP folder (root-group or family group) — a pure container. The
      // native toggle runs AFTER this callback, so `isExpanded()` is still the
      // PRE-click state: a click that COLLAPSES (the group is already open)
      // never navigates (m04546: 收起组不触发任何东西). A click that EXPANDS
      // jumps to the LAST entry the user visited in this family (m04546: 已
      // 展开过 → 直达上次选的条目); a family with no remembered route falls to
      // the group's home entry (m04546: 从未展开 → 首页).
      if (item.isExpanded()) return
      /* m11717: root groups read their OWN memory key (recorded on every
         entry click inside them); family groups keep the family-level
         memory. Both fall to the group's home entry when nothing is
         remembered — the home is ONLY the never-opened fallback. */
      const last = data.kind === 'root-group'
        ? (data.rootKey !== undefined ? lastSub.get(data.rootKey) : undefined)
        : (data.familyId !== undefined ? lastSub.get(data.familyId) : undefined)
      const target = last ?? groupHomeOf(data.id)
      if (target !== undefined) onSelect(target as PanelId)
    },
  })

  /**
   * The headless tree caches a FLAT item list (`tree.getItems()`) and only
   * re-derives it on expand/collapse or an explicit `rebuildTree()`. A pure
   * data reorder (drag-and-drop of groups / families / entries) mutates
   * `groups` → `view` but never notifies the tree, so the DOM would keep the
   * stale order until a remount. Re-derive when the view's identity changes
   * (groups reorder) so the rendered rows follow the new order. `tree` is a
   * stable reference, so the effect only re-fires on a genuine shape change.
   */
  useEffect(() => {
    tree.rebuildTree()
  }, [view, tree])

  /** When the active entry moves, open its root group AND family group so
   * the highlighted leaf is visible (expand-only, never collapsing the
   * user's own state). A forced open counts as "already opened". */
  useEffect(() => {
    const chain = chainOf(active)
    for (const id of chain) {
      // A collapsed folder's children are not instantiated yet — the
      // `ItemInstance` typing omits the `undefined` case, so widen it.
      const instance = tree.getItemInstance(id) as ItemInstance<NavItemData> | undefined
      if (instance !== undefined && instance.isFolder() && !instance.isExpanded()) instance.expand()
    }
    // `chainOf` tracks `groups`, re-created per render on purpose.
  }, [active, tree, groups])

  /** An extras row the publishing SPA marks ACTIVE forces its group open
   * (expand-only, like the active-chain effect above): after a refresh the
   * host re-drills the remembered row (extras-bridge's pending restore),
   * and that row must not sit behind a closed folder. Only groups with at
   * least one active row are touched — a plain overview publish (no active
   * row) never re-expands a folder the user closed. */
  useEffect(() => {
    for (const group of groups) {
      if (group.key === 'favorites') continue
      for (const sub of group.subgroups) {
        for (const extra of sub.extras ?? []) {
          /* A flat group has no folder of its own — its active row shows as
             soon as the family group is open (the active-chain effect above). */
          if (extra.flat === true) continue
          if (!extra.rows.some(row => row.active === true)) continue
          const instance = tree.getItemInstance(exGroupId(sub.key, extra.key)) as ItemInstance<NavItemData> | undefined
          if (instance !== undefined && instance.isFolder() && !instance.isExpanded()) instance.expand()
        }
      }
    }
  }, [view, tree, groups])

  /** While searching, keep every group open so matching entries show. */
  useEffect(() => {
    if (!searchActive) return
    for (const group of groups) {
      const ids = [
        `${GROUP_PREFIX}${group.key}`,
        ...group.subgroups.flatMap(sub => [
          sub.key,
          ...(group.key === 'favorites' ? [] : (sub.extras ?? []).filter(extra => extra.flat !== true).map(extra => exGroupId(sub.key, extra.key))),
        ]),
      ]
      for (const id of ids) {
        const instance = tree.getItemInstance(id) as ItemInstance<NavItemData> | undefined
        if (instance !== undefined && instance.isFolder() && !instance.isExpanded()) {
          instance.expand()
        }
      }
    }
  }, [searchActive, tree, groups])

  /**
   * The one row a drag indicator belongs to: it rides its `before` / `after`
   * id (the id of the row the line sits above / the last row), never its DOM
   * position — an in-flight insert would shift that.
   */
  const dropBefore = (level: 1 | 2, rootKey: string | undefined, rowId: string | undefined): boolean =>
    dropMark !== undefined && dropMark.level === level && dropMark.root === rootKey && dropMark.before === rowId
  const dropAfter = (level: 1 | 2, rootKey: string | undefined, rowId: string | undefined): boolean =>
    dropMark !== undefined && dropMark.level === level && dropMark.root === rootKey && dropMark.after === rowId

  const renderItem = (item: ItemInstance<NavItemData | undefined>): ReactNode => {
    const data = item.getItemData()
    if (data === undefined || data.id === VROOT) return null
    /* 0 = ROOT GROUP folder, 1 = family GROUP folder, 2 = ENTRY or an
       extras-group folder (M round) or a FLAT extras row (it attaches to the
       family directly, no folder of its own), 3 = an extras row under a
       non-flat extras-group folder (M round). */
    const level = item.getItemMeta().level
    const isEntry = data.kind === 'entry'
    /** The raw id the row represents (entries: their panel id; groups: the family id). */
    const rawId = data.rawId ?? data.familyId
    /* A HOME entry whose family has an ACTIVE extras row dims — the extras row
       (the panel's local drill) owns the single lit position; never two rows. */
    const homeSuppressed = data.kind === 'entry' && data.isHome === true
      && data.familyId !== undefined && view.activeExtraFamilies.has(data.familyId)
    const rowActive = (isEntry && data.rawId !== undefined && active === data.rawId && !homeSuppressed)
      || (data.kind === 'extras-row' && data.rowActive === true)
    const isFav = data.rawId !== undefined && favorites.includes(data.rawId)
    /** L1 = drag the family group, L2 = drag a non-home ENTRY; root groups,
        extras rows/folders and the pinned home row don't move (home shares its
        panel id with the L1 folder, so it stays fixed first — m03069). */
    const dragLevel: 1 | 2 | undefined = level === 1 ? 1 : level === 2 && isEntry ? (data.isHome ? undefined : 2) : undefined
    const isExtras = data.kind === 'extras-group' || data.kind === 'extras-row'
    /* An entry id is mirrored under its home root group AND 收藏项 — only the
       exact dragged ROW dims (match the root group too), not its mirror. */
    const dragging = dragLevel !== undefined && dragId !== undefined
      && dragId.level === dragLevel && dragId.id === rawId
      && (dragId.root === undefined || dragId.root === data.rootKey)
    const dropBeforeRow = dragLevel !== undefined && rawId !== undefined && dropBefore(dragLevel, data.rootKey, rawId)
    const dropAfterRow = dragLevel !== undefined && rawId !== undefined && dropAfter(dragLevel, data.rootKey, rawId)
    const badge = data.badge ?? 0

    return (
      <div
        key={data.id}
        data-panel={isExtras ? undefined : rawId}
        data-aek-nav-level={level}
        data-aek-root={data.rootKey}
        data-aek-family={data.familyId}
        data-aek-home={data.isHome ? 'true' : undefined}
        data-aek-extras={isExtras ? 'true' : undefined}
        draggable={dragLevel !== undefined}
        onDragStart={dragLevel !== undefined && rawId !== undefined
          ? (event: ReactDragEvent<HTMLDivElement>) => {
            event.dataTransfer.effectAllowed = 'move'
            event.dataTransfer.setData('text/plain', rawId)
            onDragStart(rawId, dragLevel, data.rootKey)
          }
          : undefined}
        onDragEnd={dragLevel !== undefined ? onDragEnd : undefined}
        className={cn(
          'relative',
          dragging && 'opacity-45',
          dropBeforeRow && DROP_BEFORE,
          dropAfterRow && DROP_AFTER,
        )}
      >
        <TreeItem
          item={item}
          className="w-full"
          title={level === 1 ? `${data.label} · ${t('nav.dragHint')}` : data.label}
        >
          <TreeItemLabel
            /* m03069④: the library label ships a PAINTED `bg-background`
               rounded patch behind every row — on top of the rail surface it
               fragments into a column of tiny dots and (with the old `before:`
               mask) smudged the row above. `bg-transparent` removes the patch
               entirely; only the EXACT active row gets a wash (ROW_ACTIVE).
               M round: ONLY an extras row whose panel-computed state is
               active joins that wash (the `rowActive` above already folds in
               `data.rowActive`) — inactive extras rows render plain like
               every entry; `rowClass` still carries degraded-row classes
               like 'opacity-60'. */
            className={cn('bg-transparent', rowActive && ROW_ACTIVE, data.rowClass)}
            aria-current={rowActive ? 'page' : undefined}
          >
            <span className="flex items-center gap-2 min-w-0">
              {/* m05137: icon + text are now UNIFORM at every level — the
                  root-group L0 size is the reference the user kept. One 13px
                  glyph, and every caption shares the L0 `GROUP_LABEL`
                  treatment (text-2xs font-bold tracking — NO all-caps since
                  m05992) so no level looks bigger or smaller than another.
                  M round: an extras row may ship a live icon NODE (the panel's
                  AgentIcon) that renders instead of the bare 13px glyph.
                  Cross-iframe extras (m04192③): a panel SPA may instead ship
                  a same-origin icon URL (its own brand assets under its
                  `/ui/…` prefix) — rendered as a 13px <img> in place of
                  the bare glyph. Precedence: iconNode > iconUrl > icon. */}
              {data.iconNode
                ? <span className="shrink-0 pointer-events-none">{data.iconNode}</span>
                : data.iconUrl
                  ? <img src={data.iconUrl} alt="" width={13} height={13} className={cn('shrink-0 pointer-events-none', level === 0 && 'text-text-muted')} />
                  : <Icon name={data.icon} size={13} className={cn('shrink-0 pointer-events-none', level === 0 && 'text-text-muted')} />}
              {level === 0
                /* The root-group folder's caption — the unified L0 heading
                   treatment, now owned by the tree's own row. */
                ? <span className={cn(GROUP_LABEL, 'flex-1 min-w-0 truncate')}>{hl(data.label)}</span>
                : (
                  /* m05137: an entry / family-group caption uses the SAME L0
                     treatment as the root groups above — no big/small mix.
                     `data-aek-label`: the host's ellipsis-measurement hook (the
                     rail's ResizeObserver re-measures every such span to know
                     which row's label is truncated, so the hover card can carry
                     the NAME). M round: an extras row's count badge (agent
                     skill count) rides the label row, right of the name. */
                  <span className="flex-1 min-w-0 flex items-center gap-1">
                    <span data-aek-label className={cn(GROUP_LABEL, 'min-w-0 truncate')}>{hl(data.label)}</span>
                    {badge > 0 && data.kind === 'extras-row'
                      && <span className="shrink-0 text-2xs font-medium tabular-nums text-text-muted">{badge}</span>}
                  </span>
                )}
            </span>
          </TreeItemLabel>
        </TreeItem>
        {/* m03069: the card is for ENTRIES (refresh + favorite). M round: a
             panel-published EXTRAS row (the agent drill-in rows) has NO panel
             refresh/favorite of its own — the row click already owns the drill
             — so its hover box carries the NAME only. Both kinds of row get the
             same hover box; the user ruled every group's entries must have it
             ("不管是什么组里面的条目，指针放在上面要有那个悬浮框"). */}
        {((isEntry && data.rawId !== undefined) || data.kind === 'extras-row') && (
          <RowActionsFloat
            graceMs={animHoverGrace}
            rowId={data.rawId}
            name={data.kind === 'extras-row'
              ? data.label
              : (labelTrunc.has(data.rawId) ? data.label : undefined)}
          >
            {isEntry && data.rawId !== undefined && (
              <>
                <TooltipProvider delayDuration={300}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        className={cn(ROW_ICON_BUTTON, 'hover:rotate-90')}
                        onClick={() => { onRefresh(data.rawId as PanelId) }}
                        aria-label={t('nav.refresh')}
                      >
                        <Icon name="refresh" size={13} />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent>{t('nav.refresh')}</TooltipContent>
                  </Tooltip>
                </TooltipProvider>
                <TooltipProvider delayDuration={300}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        className={cn(ROW_ICON_BUTTON, isFav && 'text-primary')}
                        onClick={() => { toggleFavorite(data.rawId as PanelId) }}
                        aria-label={isFav ? t('nav.unfavorite') : t('nav.favorite')}
                      >
                        <Icon name="star" size={13} />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent>{isFav ? t('nav.unfavorite') : t('nav.favorite')}</TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              </>
            )}
          </RowActionsFloat>
        )}
      </div>
    )
  }

  if (compact) {
    /* Compact column: the family-group icons (level 1), centred — one glyph
       per plugin. The 收藏项 root group is STOOD AWAY (its family groups are
       mirrors of the home-root ones — their icons would duplicate); the root
       groups and the entry level are stowed; peeking expands the rail back
       to the full tree. A click jumps to that group's home entry. No cards
       here: the entries are not visible. */
    const compactRows = groups
      .filter(group => group.key !== 'favorites')
      .flatMap(group => group.subgroups
        .filter(sub => sub.entries.length > 0)
        .map(sub => ({ sub, rootKey: group.key })))
    return (
      <div className={cn(NAV_TREE_CONTAINER, 'flex flex-col items-center gap-0.5')} data-aek-block="rail">
        {compactRows.map(({ sub, rootKey }) => {
          const home = sub.entries.find(entry => entry.isHome) ?? sub.entries[0]
          const rowActive = sub.entries.length > 0 && active === home.id
          return (
            <div
              key={`${rootKey}:${sub.key}`}
              data-panel={sub.familyId}
              data-aek-nav-level={1}
              data-aek-root={rootKey}
              data-aek-family={sub.familyId}
              draggable
              onDragStart={(event: ReactDragEvent<HTMLDivElement>) => {
                event.dataTransfer.effectAllowed = 'move'
                event.dataTransfer.setData('text/plain', sub.familyId)
                onDragStart(sub.familyId, 1, rootKey)
              }}
              onDragEnd={onDragEnd}
              className={cn(COMPACT_ROW, rowActive && ROW_ACTIVE, dragId !== undefined && dragId.level === 1 && dragId.id === sub.familyId && 'opacity-45')}
              title={sub.label}
            >
              <button
                type="button"
                className="inline-flex items-center justify-center size-9 m-0 p-0 border-0 bg-transparent cursor-pointer rounded-sm focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-2"
                onClick={() => { if (sub.entries.length > 0) onSelect(home.id as PanelId) }}
                aria-label={sub.label}
                aria-current={rowActive ? 'page' : undefined}
              >
                <Icon name={sub.icon} size={18} className={cn('pointer-events-none', rowActive && 'text-accent-ink')} />
              </button>
            </div>
          )
        })}
      </div>
    )
  }

  return (
    <div className={cn(NAV_TREE_CONTAINER, 'flex flex-col gap-0.5')} data-aek-block="rail">
      <Tree tree={tree} indent={NAV_TREE_INDENT_PX}>
        {tree.getItems().map(item => renderItem(item))}
      </Tree>
    </div>
  )
}
