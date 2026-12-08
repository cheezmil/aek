/**
 * The primary-rail tree row layer, driven ENTIRELY by the ReUI c-tree-3
 * primitives (`Tree` / `TreeItem` / `TreeItemLabel` from
 * `@/components/reui/tree`) on top of `@headless-tree/react`.
 *
 * 2026-12-08 (M-round → c-tree-3): the hand-written nested `<ul>` leaf layer
 * was withdrawn (user: "必须完全用组件库的文件树，原来的自己写的侧边栏组件直接撤走").
 * Every row the rail shows — a top-level entry AND a plugin's nested sub-route
 * — is now a real `TreeItem`; the nesting, the per-level gutter stripe, the
 * folder expand / collapse chevron and the leaf indentation all come from the
 * component library, not from hand-rolled `<li>` / `<button>` / `<ul>`.
 *
 * Data model: a block is ONE `useTree` instance with a virtual root. The root's
 * children are the block's TOP-LEVEL rows (in the user's manual order); each
 * row that owns sub-routes is a FOLDER whose children are its leaves.
 * `@headless-tree`'s `getItems()` returns the root's children as level-0 items
 * plus the descendants of whichever folders are EXPANDED (flattened, so a
 * single map renders the whole visible tree; `--tree-padding` carries the
 * level). The virtual root itself is never in `getItems()`.
 *
 * Row semantics (preserved 1:1 from the old rail): a row that owns sub-routes
 * is a FOLDER — clicking it only toggles its expansion (headless-tree's native
 * folder click), it does NOT navigate. A row WITHOUT sub-routes is a LEAF —
 * clicking it selects the panel (top-level leaves also have no parent to
 * remember) and, when it is a nested sub-route, records it as the owning
 * family's last-visited route.
 *
 * @module @cheezmil/aek-web/src/NavTree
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

/** The virtual root id every NavTree block mounts its top-level rows under. */
const VROOT = '__aek_nav_root__'
/** The per-level gutter width the c-tree-3 stripe + `--tree-padding` share. */
const NAV_TREE_INDENT_PX = 20

/**
 * One rail node — a top-level entry OR a nested sub-route. `children` lists
 * the ids that nest under it (empty = a plain leaf row); `parent` is set on a
 * nested leaf so its click can record the family's last-visited route.
 */
export interface NavNode {
  id: PanelId
  label: string
  icon: IconName
  /** Nested sub-route ids (empty = plain row). */
  children: PanelId[]
  /** Owning top-level id, set on nested leaves only. */
  parent?: PanelId
}

interface NavTreeProps {
  /** Unique block key (e.g. `"official:nav"`) — names the `data-aek-block`. */
  blockKey: string
  /** Top-level rows of this block, in the user's manual order. */
  rows: NavNode[]
  /** Every id in the block (top-level rows + their leaves), resolved. */
  nodes: Record<string, NavNode>
  /** Compact (icon-only) rail mode. */
  compact: boolean
  active: PanelId
  onSelect: (id: PanelId) => void
  /** Record a nested leaf's visit on its owning family. */
  record: (parent: PanelId, child: PanelId) => void
  /** Refresh the panel THIS leaf opens. */
  onRefresh: (id: PanelId) => void
  togglePin: (id: PanelId) => void
  pinned: string[]
  animHoverGrace: number
  labelTrunc: Set<string>
  /**
   * i18n string resolver. The tree rows themselves carry their RESOLVED label
   * in `NavNode.label`; `t` is only used for the hover-card / tooltip copy.
   */
  t: (key: string) => string
  /** The id currently being dragged (its row dims to the drop ghost). */
  dragId: PanelId | undefined
  /** Pending insertion mark for the drag indicator line. */
  dropMark: { before?: PanelId | undefined; after?: PanelId | undefined } | undefined
  /** Begin a top-level-row drag. */
  onDragStart: (id: PanelId) => void
  /** End / cancel the drag. */
  onDragEnd: () => void
}

/** The gutter-stripe wrapper (the stripe itself lives in index.css on `.aek-nav-tree [data-slot="tree"]::before`). */
const NAV_TREE_CONTAINER = 'aek-nav-tree relative'
/**
 * A row that lights up for the whole family (itself OR any of its routes).
 * Applied directly off `rowActive` — we never call `item.select()`, so the
 * tree's own `data-selected` is always false and the label's default
 * `in-data-[selected=true]` classes would never fire.
 */
const ROW_ACTIVE = 'bg-accent-soft text-accent-ink'

/** Compact (icon-only) row: a single centred glyph, no nesting / no stripe. */
const COMPACT_ROW = 'relative flex items-center justify-center w-full h-9 m-0.5 rounded-sm text-text-secondary cursor-pointer hover:text-text hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-2'
/** Top-level rows are the only ones carrying the floating refresh / pin card. */
const ROW_ICON_BUTTON = 'inline-flex items-center justify-center size-6 p-0 border-0 rounded-xs bg-transparent text-text-muted cursor-pointer transition-[color,background-color,transform] duration-140 ease-aek hover:text-primary hover:bg-accent-soft'
/** The pending-insertion indicator lines (drawn on the target row's wrapper). */
const DROP_BEFORE = 'before:content-[""] before:absolute before:left-1 before:right-1 before:-top-0.75 before:h-0.5 before:rounded-3xs before:bg-primary before:shadow-aek-ring'
const DROP_AFTER = 'after:content-[""] after:absolute after:left-1 after:right-1 after:-bottom-0.75 after:h-0.5 after:rounded-3xs after:bg-primary after:shadow-aek-ring'

/**
 * The c-tree-3 gutter stripe as a CSS class (the shadcn `no-arbitrary-values`
 * lint rule forbids the repeating-linear-gradient inline, so it lives in
 * index.css under `.aek-nav-tree`). The stripe runs in the tree's gutter at
 * every `--tree-indent` level; a row's own `bg-background` label masks it.
 *
 * @param props - see {@link NavTreeProps}.
 * @returns the block's tree (or its compact icon list).
 */
export function NavTree({
  blockKey,
  rows,
  nodes,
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
}: NavTreeProps) {
  /** Top-level ids in display order (the virtual root's children). */
  const topIds = useMemo(() => rows.map(row => row.id), [rows])
  /**
   * Stable dataLoader: headless-tree captures `getChildren` / `getItem` from the
   * config at `createTree` time, so a changing closure would go stale. The
   * loader reads a ref that is refreshed every render, so the tree always sees
   * the current `nodes` / `topIds` (locale / search / pin changes included).
   */
  const dataRef = useRef({ nodes, topIds })
  dataRef.current = { nodes, topIds }
  const dataLoader = useMemo(
    () => ({
      getItem: (itemId: string) => (itemId === VROOT ? undefined : dataRef.current.nodes[itemId]),
      getChildren: (itemId: string) =>
        itemId === VROOT ? dataRef.current.topIds : (dataRef.current.nodes[itemId]?.children ?? []),
    }),
    [],
  )

  /**
   * A block's folders default-open when one of their routes is the active panel.
   * Seeded once at mount: live expansion after that is driven by the effect
   * below (which only ever expands), so `rows` / `active` are deliberately out
   * of the seed — the tree instance's own state is authoritative afterwards.
   */
  const [seededExpanded] = useState<PanelId[]>(() => {
    const ids: PanelId[] = []
    for (const row of rows) {
      if (row.children.length > 0 && (row.id === active || row.children.includes(active))) ids.push(row.id)
    }
    return ids
  })

  const tree = useTree<NavNode>({
    rootItemId: VROOT,
    indent: NAV_TREE_INDENT_PX,
    getItemName: item => item.getItemData()?.label ?? '',
    isItemFolder: (item) => {
      const data = item.getItemData()
      return (data?.children.length ?? 0) > 0
    },
    initialState: { expandedItems: seededExpanded },
    features: [syncDataLoaderFeature, hotkeysCoreFeature],
    dataLoader,
    onPrimaryAction: (item) => {
      const data = item.getItemData()
      if (data === undefined || data.id === VROOT) return
      // A FOLDER row only toggles (the native click already did); it never
      // navigates. A LEAF selects its panel and records the family route.
      if (data.children.length > 0) return
      onSelect(data.id)
      if (data.parent !== undefined) record(data.parent, data.id)
    },
  })

  /**
   * When the active panel moves onto a nested sub-route, open its owning
   * folder so the highlighted leaf is actually visible (the tree's own state
   * is authoritative; we only ever EXPAND, never clobber a manual collapse).
   */
  useEffect(() => {
    for (const row of rows) {
      if (row.children.length > 0 && row.children.includes(active)) {
        const instance = tree.getItemInstance(row.id)
        if (instance.isFolder() && !instance.isExpanded()) instance.expand()
      }
    }
  }, [active, tree, rows])

  /**
   * One visible tree item. `level` 0 = a draggable top-level row (carries the
   * floating refresh / pin card); level 1 = a nested leaf (no card, no drag).
   */
  const renderItem = (item: ItemInstance<NavNode>): ReactNode => {
    const data = item.getItemData()
    if (data === undefined || data.id === VROOT) return null
    const topLevel = data.parent === undefined
    const rowActive = active === data.id || data.children.includes(active)
    const isPinned = pinned.includes(data.id)
    const dropBefore = dropMark?.before === data.id && dragId !== undefined
    const dropAfter = dropMark?.after === data.id && dragId !== undefined
    const dragging = dragId === data.id
    const label = data.label
    const showName = compact || labelTrunc.has(data.id)

    return (
      <div
        key={data.id}
        data-panel={data.id}
        data-aek-nav-level={topLevel ? 0 : 1}
        draggable={topLevel}
        onDragStart={topLevel ? (event: ReactDragEvent<HTMLDivElement>) => {
          event.dataTransfer.effectAllowed = 'move'
          event.dataTransfer.setData('text/plain', data.id)
          onDragStart(data.id)
        } : undefined}
        onDragEnd={onDragEnd}
        className={cn(
          'relative',
          topLevel && dragging && 'opacity-45',
          topLevel && dropBefore && DROP_BEFORE,
          topLevel && dropAfter && DROP_AFTER,
        )}
      >
        <TreeItem
          item={item}
          className="w-full"
          title={topLevel ? `${label} · ${t('nav.dragHint')}` : label}
        >
          {/* The c-tree-3 label mask: the label's `::before` paints one more
              layer of `bg-background` over the gutter-stripe in the row's own
              band, so the 1px guide line reads as ONE continuous vertical
              hairline in the nested content's gutter — the exact ReUI
              c-tree-3 example treatment (the stripe itself lives in
              index.css on `.aek-nav-tree [data-slot="tree"]::before`). */}
          <TreeItemLabel
            className={cn(
              'before:bg-background relative before:absolute before:inset-x-0 before:-inset-y-0.5 before:-z-10',
              rowActive && ROW_ACTIVE,
            )}
            aria-current={rowActive ? 'page' : undefined}
          >
            <span className="flex items-center gap-2 min-w-0">
              <Icon name={data.icon} size={compact ? 18 : 16} className="shrink-0 pointer-events-none" />
              {/* `data-aek-label`: the host's ellipsis-measurement hook (the rail's
                  ResizeObserver re-measures every such span to know which row's
                  label is truncated, so the hover card can carry the NAME). */}
              <span data-aek-label className="flex-1 min-w-0 truncate">{label}</span>
            </span>
          </TreeItemLabel>
        </TreeItem>
        {topLevel && (
          <RowActionsFloat
            graceMs={animHoverGrace}
            rowId={data.id}
            name={showName ? label : undefined}
          >
            <TooltipProvider delayDuration={300}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    className={cn(ROW_ICON_BUTTON, 'hover:rotate-90')}
                    onClick={() => { onRefresh(data.id) }}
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
                    onClick={() => { togglePin(data.id) }}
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
    // Compact rail: centred icon-only top-level rows, no nesting, no stripe.
    // (The `useTree` instance above is intentionally unused in this mode.)
    return (
      <div className={cn(NAV_TREE_CONTAINER, 'flex flex-col items-center gap-0.5')} data-aek-block={blockKey}>
        {rows.map((row) => {
          const rowActive = active === row.id || row.children.includes(active)
          const dragging = dragId === row.id
          return (
            <div
              key={row.id}
              data-panel={row.id}
              data-aek-nav-level={0}
              draggable
              onDragStart={(event: ReactDragEvent<HTMLDivElement>) => {
                event.dataTransfer.effectAllowed = 'move'
                event.dataTransfer.setData('text/plain', row.id)
                onDragStart(row.id)
              }}
              onDragEnd={onDragEnd}
              className={cn(COMPACT_ROW, rowActive && 'text-accent-ink bg-accent-soft', dragging && 'opacity-45')}
              title={row.label}
            >
              <Icon name={row.icon} size={18} className={cn('pointer-events-none', rowActive && 'text-accent-ink')} />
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
                        onClick={() => { onRefresh(row.id) }}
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
                        className={cn(ROW_ICON_BUTTON, pinned.includes(row.id) && 'text-primary')}
                        onClick={() => { togglePin(row.id) }}
                        aria-label={pinned.includes(row.id) ? t('nav.unpin') : t('nav.pin')}
                      >
                        <Icon name="pin" size={13} />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent>{pinned.includes(row.id) ? t('nav.unpin') : t('nav.pin')}</TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              </RowActionsFloat>
            </div>
          )
        })}
      </div>
    )
  }

  return (
    <div className={cn(NAV_TREE_CONTAINER, 'flex flex-col gap-0.5')} data-aek-block={blockKey}>
      <Tree tree={tree} indent={NAV_TREE_INDENT_PX}>
        {tree.getItems().map(item => renderItem(item))}
      </Tree>
    </div>
  )
}
