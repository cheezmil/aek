/**
 * The primary rail's ONE file tree (ReUI c-tree-3 `Tree`/`TreeItem` +
 * `@headless-tree/react`).
 *
 * 2026-12-09 (m02023 ruling — 一级一级嵌套, no hand-rolled collections):
 * the rail is ONE tree, nested group by group —
 *
 *   GROUP folder   (level 0: 置顶 / 官方插件 / 社区插件 / 独享插件 / 其他)
 *   └─ ROW         (level 1: a static NAV family, a plugin-declared panel,
 *                    or a plain entry; a family that owns sub-routes is a FOLDER)
 *   └─ OPTION      (level 2: the family's sub-route, e.g. its 设置/库/备份 page)
 *
 * No hand-drawn group heading and no hand-drawn row layer anywhere: the
 * chevron, the indent and the expand/collapse are all owned by the library
 * `TreeItem`/`TreeItemLabel`. The c-tree-3 example's per-level gutter stripe
 * (`[data-slot="tree"]::before` + the label mask) is deliberately NOT used —
 * between rows it fragmented into a column of tiny dots behind the option
 * labels (m02714 ④). This file only wires AEK's data onto the tree
 * (groups → rows → options), carries the per-row affordances (the active-row
 * highlight, level-1 drag reorder, the floating action card on OPTION rows —
 * NOT on folders) and renders the compact icon-only column.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { DragEvent as ReactDragEvent, ReactNode } from 'react'
import { Tree, TreeItem, TreeItemLabel } from '@/components/reui/tree'
import { hotkeysCoreFeature, syncDataLoaderFeature } from '@headless-tree/core'
import type { ItemInstance } from '@headless-tree/core'
import { useTree } from '@headless-tree/react'
import { Icon } from './Icons.tsx'
import type { IconName } from './Icons.tsx'
import type { PanelId } from './nav-model.ts'
import { RowActionsFloat } from './RowActionsFloat.tsx'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

/** The virtual root id every rail tree mounts its group folders under. */
const VROOT = '__aek_nav_root__'
/** The per-level gutter width the c-tree-3 stripe + `--tree-padding` share. */
const NAV_TREE_INDENT_PX = 20
/** Prefix of a synthesized group-folder item id (`g:<groupKey>`). */
const GROUP_PREFIX = 'g:'
/** @param key - the group key. @returns its tree item id. */
const gid = (key: string): string => `${GROUP_PREFIX}${key}`

export interface NavNode {
  /** The panel id — or a synthesized group id (`g:<key>`, level 0). */
  id: string
  label: string
  icon: IconName
  /** Nested OPTION ids under this row (empty = plain row). */
  children: string[]
  /** Owning family id, set on nested options only. */
  parent?: string
  /** Owning group key, set on level-1 rows only (drag-reorder scoping). */
  group?: string
}

/** One drawer GROUP as a real tree folder (level 0), with its rows beneath. */
export interface NavGroup {
  /** Stable group key: 'pinned' | 'official' | 'community' | 'exclusive' | 'other'. */
  key: string
  label: string
  icon: IconName
  /** Level-1 rows of this group, in the user's manual order. */
  rows: NavNode[]
}

interface NavTreeProps {
  /** The VISIBLE groups, in display order (empty groups are dropped). */
  groups: NavGroup[]
  /** Every level-1/level-2 id (rows + their options), resolved. */
  nodes: Record<string, NavNode>
  /**
   * Seed every folder OPEN at mount (the host's drawer default). When false,
   * only the active panel's chain opens — the user's own toggles still win.
   */
  expandedByDefault: boolean
  /** While the rail's search box has a needle, keep every group folder open
      so a matching level-1 row is visible. */
  searchActive: boolean
  /** Compact (icon-only) rail mode: level-1 rows as centred icons. */
  compact: boolean
  /** The active panel id. */
  active: PanelId
  onSelect: (id: PanelId) => void
  /** Record a nested-option visit so the family's next click re-opens it. */
  record: (parent: PanelId, child: PanelId) => void
  /** Refresh the option's panel data. */
  onRefresh: (id: PanelId) => void
  togglePin: (id: PanelId) => void
  pinned: string[]
  /** The 动画 hover grace (0 = hide the card immediately on leave). */
  animHoverGrace: number
  /** Row ids whose labels are ellipsized (the card then carries the name). */
  labelTrunc: Set<string>
  t: (key: string) => string
  dragId: PanelId | undefined
  dropMark: { before?: PanelId | undefined; after?: PanelId | undefined } | undefined
  onDragStart: (id: PanelId) => void
  onDragEnd: () => void
}

/**
 * One drawer GROUP as a real tree folder (level 0), with its rows beneath.
 * @param props - groups, their nodes and the rail's selection / order state.
 * @returns the tree block.
 */
export function NavTree({
  groups,
  nodes,
  expandedByDefault,
  searchActive,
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
  onDragStart,
  onDragEnd,
}: NavTreeProps): ReactNode {
  const NAV_TREE_CONTAINER = 'aek-nav-tree relative'
  const ROW_ACTIVE = 'bg-accent-soft text-accent-ink'
  /** The group folder's caption: the old drawer heading's small-caps treatment. */
  const GROUP_LABEL = 'text-2xs font-bold uppercase tracking-aek-label'
  /** Compact (icon-only) row: one centred glyph in a slim centred band. */
  const COMPACT_ROW = 'relative flex items-center justify-center w-full h-9 m-0.5 rounded-sm text-text-secondary cursor-pointer hover:text-text hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-2'
  const ROW_ICON_BUTTON = [
    'shrink-0 inline-flex items-center justify-center w-6 h-6 rounded-md text-(--aek-row-actions-fg)',
    'bg-accent/70 hover:bg-accent border border-accent-soft cursor-pointer',
    'transition-[background-color,color,border-color,opacity] duration-150 ease-aek-out',
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60',
  ].join(' ')
  const DROP_BEFORE = 'before:z-10 before:content-[""] before:absolute before:inset-x-2 before:-top-0.5 before:h-0.5 before:rounded-sm before:bg-primary'
  const DROP_AFTER = 'after:z-10 after:content-[""] after:absolute after:inset-x-2 after:-bottom-0.5 after:h-0.5 after:rounded-sm after:bg-primary'

  /**
   * The per-drawer data is REF-BOUND: the headless dataLoader closure (created
   * ONCE, see `useMemo`) must never capture a stale `groups`/`nodes`, or a
   * re-render with new data (a plugin declaring panels, a locale switch)
   * re-renders the SAME tree with the old rows — "declared entries not
   * showing" is exactly that.
   */
  const groupIds = useMemo(() => groups.map(group => gid(group.key)), [groups])
  const dataRef = useRef({ groups, nodes, groupIds })
  dataRef.current = { groups, nodes, groupIds }
  const dataLoader = useMemo(() => ({
    getItem: (itemId: string) => {
      if (itemId === VROOT) return undefined
      if (itemId.startsWith(GROUP_PREFIX)) {
        const group = dataRef.current.groups.find(item => gid(item.key) === itemId)
        if (group === undefined) return undefined
        return {
          id: itemId,
          label: group.label,
          icon: group.icon,
          children: group.rows.map(row => row.id),
        }
      }
      return dataRef.current.nodes[itemId]
    },
    getChildren: (itemId: string) => {
      if (itemId === VROOT) return dataRef.current.groupIds
      if (itemId.startsWith(GROUP_PREFIX)) {
        return dataRef.current.groups.find(group => gid(group.key) === itemId)?.rows.map(row => row.id) ?? []
      }
      // A virtual / unknown id has no node entry — the `Record` typing omits
      // the `undefined` case, so widen it back for the guard.
      return (dataRef.current.nodes[itemId] as NavNode | undefined)?.children ?? []
    },
  }), [])

  /** Seed the expand set ONCE at mount: open every folder, or only the
      active panel's chain (group → owning family) when the host default is
      closed. Later toggles are the user's own (headless-tree state). */
  const [seededExpanded] = useState<string[]>(() => {
    const folders: string[] = []
    for (const group of groups) {
      if (expandedByDefault && group.rows.length > 0) folders.push(gid(group.key))
      for (const row of group.rows) {
        if (expandedByDefault && row.children.length > 0) folders.push(row.id)
        if (!expandedByDefault && row.children.includes(active)) folders.push(row.id)
      }
    }
    if (!expandedByDefault) {
      const activeGroup = groups.find(group => group.rows.some(row => row.id === active || row.children.includes(active)))
      if (activeGroup !== undefined) folders.push(gid(activeGroup.key))
    }
    return folders
  })

  const tree = useTree<NavNode>({
    rootItemId: VROOT,
    indent: NAV_TREE_INDENT_PX,
    getItemName: (item) => {
      const data = item.getItemData() as NavNode | undefined
      if (data === undefined || data.id === VROOT) return ''
      return data.label
    },
    isItemFolder: (item) => {
      const data = item.getItemData() as NavNode | undefined
      return (data?.children.length ?? 0) > 0
    },
    initialState: {
      expandedItems: seededExpanded,
    },
    features: [syncDataLoaderFeature, hotkeysCoreFeature],
    dataLoader,
    /**
     * The tree's own click semantics: a leaf fires `onPrimaryAction` ONLY, a
     * folder fires it AND toggles expand/collapse natively.
     * - GROUP folders (level 0) do nothing but the native toggle.
     * - FAMILY folders (level 1, owning options) navigate to the family's
     *   HOME panel — the pre-m02714 row-click semantics (the host's
     *   `onSelect` resolves `noHome` / the remembered `lastSub`) — while the
     *   native toggle still expands / collapses the options below. Without
     *   this, clicking a plugin folder no longer opened its home page.
     * - A leaf selects its panel; a nested option records the family's
     *   last-visited route first.
     */
    onPrimaryAction: (item) => {
      const data = item.getItemData() as NavNode | undefined
      if (data === undefined || data.id === VROOT) return
      if (data.id.startsWith(GROUP_PREFIX)) return
      const id = data.id as PanelId
      if (data.children.length === 0) {
        onSelect(id)
        if (data.parent !== undefined) record(data.parent as PanelId, id)
        return
      }
      onSelect(id)
    },
  })

  /** When the active panel moves to a nested OPTION, open its owning family
      AND its group so the highlighted leaf is visible (expand-only, never
      collapsing the user's own state). */
  useEffect(() => {
    for (const group of groups) {
      let hit = false
      for (const row of group.rows) {
        if (row.id === active || row.children.includes(active)) {
          hit = true
          // A collapsed folder's children are not instantiated yet — the
          // `ItemInstance` typing omits the `undefined` case, so widen it.
          const instance = tree.getItemInstance(row.id) as ItemInstance<NavNode> | undefined
          if (instance !== undefined && instance.isFolder() && !instance.isExpanded()) instance.expand()
        }
      }
      if (hit) {
        const groupInstance = tree.getItemInstance(gid(group.key)) as ItemInstance<NavNode> | undefined
        if (groupInstance !== undefined && groupInstance.isFolder() && !groupInstance.isExpanded()) groupInstance.expand()
      }
    }
  }, [active, tree, groups])

  /** While searching, keep every group folder open so matching rows show. */
  useEffect(() => {
    if (!searchActive) return
    for (const group of groups) {
      const instance = tree.getItemInstance(gid(group.key)) as ItemInstance<NavNode> | undefined
      if (instance !== undefined && instance.isFolder() && !instance.isExpanded()) instance.expand()
    }
  }, [searchActive, tree, groups])

  /**
   * The one level-1 row a drag indicator belongs to: it rides its
   * `before` / `after` id (the id of the row the line sits above / the last
   * row), never its DOM position — an in-flight insert would shift that.
   */
  const dropBefore = dropMark?.before
  const dropAfter = dropMark?.after

  const renderItem = (item: ItemInstance<NavNode>): ReactNode => {
    const data = item.getItemData() as NavNode | undefined
    if (data === undefined || data.id === VROOT) return null
    const { label, icon } = data
    /* Level 0 = group folder, 1 = row (family / declared / plain), 2 = option. */
    const level = item.getItemMeta().level
    const isGroup = level === 0
    const isLeaf = data.children.length === 0
    const groupKey = data.group ?? (isGroup ? data.id.slice(GROUP_PREFIX.length) : undefined)
    /**
     * m02714: the EXACT active row only — a selected option must NOT light
     * up its family folder row above it (no whole-family highlight).
     */
    const rowActive = !isGroup && active === data.id
    const isPinned = pinned.includes(data.id)
    const dragging = dragId === data.id
    /**
     * The floating card is for OPTIONS, not folders (m02023): it rides a
     * leaf row. The one exception is a legacy pinned FAMILY that still
     * lingers in the pinned group's data (pre-m02023 prefs pinned
     * top-level folders) — it keeps only the UNPIN button so the user can
     * retire it.
     */
    const legacyPinnedFolder = data.group === 'pinned' && !isLeaf
    const showCard = level >= 1 && (isLeaf || legacyPinnedFolder)

    return (
      <div
        key={data.id}
        data-panel={data.id}
        data-aek-nav-level={level}
        data-aek-group={groupKey}
        draggable={level === 1}
        onDragStart={level === 1
          ? (event: ReactDragEvent<HTMLDivElement>) => {
            event.dataTransfer.effectAllowed = 'move'
            event.dataTransfer.setData('text/plain', data.id)
            onDragStart(data.id as PanelId)
          }
          : undefined}
        onDragEnd={level === 1 ? onDragEnd : undefined}
        className={cn(
          'relative',
          level === 1 && dragging && 'opacity-45',
          level === 1 && dropBefore === data.id && DROP_BEFORE,
          level === 1 && dropAfter === data.id && DROP_AFTER,
        )}
      >
        <TreeItem
          item={item}
          className="w-full"
          title={level === 1 ? `${label} · ${t('nav.dragHint')}` : label}
        >
          {/* m02714: the c-tree-3 gutter-stripe mask (`before:bg-background`)
              is withdrawn WITH the stripe — the label keeps only the
              active-row treatment. */}
          <TreeItemLabel
            className={cn(rowActive && ROW_ACTIVE)}
            aria-current={rowActive ? 'page' : undefined}
          >
            <span className="flex items-center gap-2 min-w-0">
              <Icon name={icon} size={isGroup ? 13 : 16} className={cn('shrink-0 pointer-events-none', isGroup && 'text-text-muted')} />
              {isGroup
                /* The group folder's caption — the small-caps drawer heading,
                   now owned by the tree's own row (no hand-drawn heading). */
                ? <span className={cn(GROUP_LABEL, 'flex-1 min-w-0 truncate')}>{label}</span>
                : (
                  /* `data-aek-label`: the host's ellipsis-measurement hook (the rail's
                      ResizeObserver re-measures every such span to know which row's
                      label is truncated, so the hover card can carry the NAME). */
                  <span data-aek-label className="flex-1 min-w-0 truncate">{label}</span>
                )}
            </span>
          </TreeItemLabel>
        </TreeItem>
        {showCard && (
          <RowActionsFloat
            graceMs={animHoverGrace}
            rowId={data.id}
            name={isLeaf && labelTrunc.has(data.id) ? label : undefined}
          >
            {isLeaf && (
              <TooltipProvider delayDuration={300}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      className={cn(ROW_ICON_BUTTON, 'hover:rotate-90')}
                      onClick={() => { onRefresh(data.id as PanelId) }}
                      aria-label={t('nav.refresh')}
                    >
                      <Icon name="refresh" size={13} />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>{t('nav.refresh')}</TooltipContent>
                </Tooltip>
              </TooltipProvider>
            )}
            <TooltipProvider delayDuration={300}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    className={cn(ROW_ICON_BUTTON, isPinned && 'text-primary')}
                    onClick={() => { togglePin(data.id as PanelId) }}
                    aria-label={isPinned ? t('nav.unpin') : t('nav.pin')}
                  >
                    <Icon name="pin" size={13} />
                  </button>
                </TooltipTrigger>
                <TooltipContent>{isPinned ? t('nav.unpin') : t('nav.pin')}</TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </RowActionsFloat>
        )}
      </div>
    )
  }

  if (compact) {
    /* Compact column: the level-1 rows of every group, icon-only, centred.
       The group folders and the option level are stowed — peeking expands
       the rail back to the full tree. A family row's click re-opens the
       console's remembered route (the console resolves family → lastSub), a
       plain row selects itself. The card (refresh + pin) rides the plain
       leaf rows — the options that are not visible here. */
    const compactRows = groups.flatMap(group => group.rows)
    return (
      <div className={cn(NAV_TREE_CONTAINER, 'flex flex-col items-center gap-0.5')} data-aek-block="rail">
        {compactRows.map((row) => {
          const rowActive = active === row.id
          const isPinned = pinned.includes(row.id)
          const isLeaf = row.children.length === 0
          return (
            <div
              key={row.id}
              data-panel={row.id}
              data-aek-nav-level={1}
              data-aek-group={row.group}
              draggable
              onDragStart={(event: ReactDragEvent<HTMLDivElement>) => {
                event.dataTransfer.effectAllowed = 'move'
                event.dataTransfer.setData('text/plain', row.id)
                onDragStart(row.id as PanelId)
              }}
              onDragEnd={onDragEnd}
              className={cn(COMPACT_ROW, rowActive && ROW_ACTIVE, dragId === row.id && 'opacity-45')}
              title={row.label}
            >
              <button
                type="button"
                className="inline-flex items-center justify-center size-9 m-0 p-0 border-0 bg-transparent cursor-pointer rounded-sm focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-2"
                onClick={() => { onSelect(row.id as PanelId) }}
                aria-label={row.label}
                aria-current={rowActive ? 'page' : undefined}
              >
                <Icon name={row.icon} size={18} className={cn('pointer-events-none', rowActive && 'text-accent-ink')} />
              </button>
              {isLeaf && (
                <RowActionsFloat
                  graceMs={animHoverGrace}
                  rowId={row.id}
                  name={labelTrunc.has(row.id) ? row.label : undefined}
                >
                  <TooltipProvider delayDuration={300}>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          className={cn(ROW_ICON_BUTTON, 'hover:rotate-90')}
                          onClick={() => { onRefresh(row.id as PanelId) }}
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
                          className={cn(ROW_ICON_BUTTON, isPinned && 'text-primary')}
                          onClick={() => { togglePin(row.id as PanelId) }}
                          aria-label={isPinned ? t('nav.unpin') : t('nav.pin')}
                        >
                          <Icon name="pin" size={13} />
                        </button>
                      </TooltipTrigger>
                      <TooltipContent>{isPinned ? t('nav.unpin') : t('nav.pin')}</TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                </RowActionsFloat>
              )}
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
