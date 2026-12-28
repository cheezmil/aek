/**
 * Tree extras — host-level reactive channel by which an ACTIVE panel
 * contributes extra tree-branch groups that nest INSIDE its family group of
 * the single console tree (NavTree, c-tree-3).
 *
 * Predecessor: rail-extras (BH Plan C, commit 1565cf43) published rows into
 * the now-deleted secondary rail. Since the M round (fd5ed031) collapsed the
 * secondary rail into the tree, the channel was reworked: consumers declare
 * per-family GROUPS, and NavTree renders each group as a nested folder under
 * the family's level-2 entry folder, with reactive rows underneath.
 *
 * @module @cheezmil/aek-web/src/tree-extras
 */
import { useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import type { IconName } from './Icons.tsx'

/** One reactive row inside an extras group. */
export type TreeExtrasRow = {
  /** Stable row id within its group (e.g. an agent id; 'all' for the overview row). */
  id: string
  /** Display label (already translated by the publishing panel). */
  label: string
  /** Row icon — a node (e.g. the panel's AgentIcon) wins over the bare IconName fallback. */
  iconNode?: ReactNode
  /** Fallback icon when `iconNode` is absent. */
  icon?: IconName
  /**
   * A same-origin icon URL (the cross-iframe extras bridge, m04192③): a
   * panel SPA publishes row icons it serves itself (its own assets under
   * its `/ui/…` prefix); the host renders the `<img>` in place of the bare
   * glyph. `iconNode` wins over `iconUrl`, which wins over `icon`.
   */
  iconUrl?: string
  /** Optional count badge (0/undefined renders nothing). */
  badge?: number | null
  /** The row's own active state (the panel computes it from its drill nav). */
  active?: boolean
  /** Optional class for degraded rows (e.g. 'opacity-60' for undetected agents). */
  className?: string
  /** Row click — the panel's drill navigation; the tree never touches host panels. */
  onClick?: () => void
}

/** One nested group: a folder under the family, rows underneath. */
export type TreeExtrasGroup = {
  /** Stable group key within the family (e.g. 'agents'). */
  key: string
  /** Folder title (already translated). Ignored when `flat` (a flat group
   *  renders no folder of its own — its rows attach directly to the family). */
  title: string
  /** Folder icon. */
  icon: IconName
  /**
   * A FLAT group renders NO folder of its own: its rows attach directly to
   * the family group node, as siblings of the family's host-published
   * entries (首页 / 设置 / …) and the non-flat extras-group folders. Use for
   * a single conceptual row that belongs to the family itself (e.g. the
   * skill-manager's shared community-consensus dir) rather than a named
   * sub-collection.
   */
  flat?: boolean
  rows: TreeExtrasRow[]
}

/** Shape with ReactNode handlers stripped — used as the stable snapshot key. */
type TreeExtrasShape = Omit<TreeExtrasRow, 'iconNode' | 'onClick'> & { icon?: IconName }
type TreeExtrasGroupShape = Omit<TreeExtrasGroup, 'rows'> & { rows: TreeExtrasShape[] }

function shapeRow(row: TreeExtrasRow): TreeExtrasShape {
  const { iconNode: _icon, onClick: _click, ...rest } = row
  return rest
}
function shapeGroup(group: TreeExtrasGroup): TreeExtrasGroupShape {
  return { key: group.key, title: group.title, icon: group.icon, rows: group.rows.map(shapeRow) }
}

const listeners = new Set<() => void>()
const stores = new Map<string, TreeExtrasGroup[]>()
const shapeKeys: Record<string, string> = {}
let snapshot: ReadonlyMap<string, TreeExtrasGroup[]> = new Map(stores)

function emit(): void {
  snapshot = new Map(stores)
  for (const listener of listeners) listener()
}

/**
 * Publish the extras groups for a family. An empty array clears them.
 * No-op when the SHAPE is unchanged — `onClick`/`iconNode` carry live
 * closures and nodes, so shape dedup (without them) is the churn guard;
 * the STORED groups stay live so rows keep their handlers.
 */
export function setTreeExtras(family: string, groups: TreeExtrasGroup[]): void {
  const shapeKey = JSON.stringify(groups.map(shapeGroup))
  /* Unchanged state: same shape, and either nothing registered or still non-empty. */
  if (shapeKeys[family] === shapeKey && (groups.length > 0 || !stores.has(family))) return
  if (groups.length > 0) stores.set(family, groups)
  else stores.delete(family)
  shapeKeys[family] = shapeKey
  emit()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * Subscribe to the whole family→groups snapshot (LIVE groups, handlers intact).
 * A single call site (Sidebar) drives every family — the family set is
 * data-driven, so per-family hooks would violate the Rules of Hooks.
 */
export function useAllTreeExtras(): ReadonlyMap<string, TreeExtrasGroup[]> {
  return useSyncExternalStore(subscribe, () => snapshot, () => snapshot)
}
