/**
 * Rail search visibility — the pure decision module behind the sidebar's
 * search box. The box indexes EVERY level of the rail tree:
 *
 *   L0 root groups (收藏项 / 官方插件 / 社区插件 / 独享插件 / 其他),
 *   L1 family groups, L2 entries.
 *
 * Semantics:
 * - No needle → everything is visible; ALL FIVE root groups render even when
 *   empty (m05137 铁律).
 * - A needle matching a root group's OWN name (either locale) "reveals" the
 *   whole group: its families stop being filtered individually.
 * - A root group renders under a needle iff its name matched OR at least one
 *   family inside it survived (the 收藏项 group mirrors only families that
 *   own ≥1 favorited entry).
 * - Family-level matching is unchanged: the needle hits the family's label /
 *   id / keywords / entry labels / entry ids and keeps the whole family.
 * - Matching is WHITESPACE-INSENSITIVE: all whitespace is stripped from both
 *   the needle and every haystack before comparison, so a needle typed with
 *   a space still finds labels written without one (「各个 agent」 → the
 *   label 「各个agent」, m00509).
 * - The haystacks also carry the family's PUBLISHED tree-extras groups
 *   (nested agent lists, e.g. 「各个 agent」, m00509): the extras group
 *   keys/titles and row ids/labels are indexed too, so a needle that only
 *   matches an extras row still reveals its family.
 *
 * Callers build the haystacks (localizable labels, entry labels, ids,
 * keywords); this module only matches, so it stays spec-able without React
 * or i18n.
 */
import type { NavGroup } from './NavTree.tsx'
import type { TreeExtrasGroup } from './tree-extras.ts'

export type RailRootKey = NavGroup['key']

/** The five root groups, top-down rail order. */
export const RAIL_ROOTS: readonly RailRootKey[] = ['favorites', 'official', 'community', 'exclusive', 'other']

export interface RailSearchFamily {
  /** The family id (one L1 GROUP folder). */
  id: string
  /** The root group the family's HOME copy lives under. */
  homeRoot: Exclude<RailRootKey, 'favorites'>
  /** Lowercased match target — label + id + keywords + entry labels/ids +
   * the published extras groups (see {@link buildFamilyHaystack}). */
  haystack: string
  /** Whether the family owns ≥1 favorited entry (its 收藏项 mirror). */
  hasFavorite: boolean
}

export interface RailSearchInput {
  /** The trimmed, lowercased query ('' = search idle). */
  needle: string
  /** Every rail family, in rail order. */
  families: RailSearchFamily[]
  /** Root-group key → lowercased root-group NAME haystack (both locales). */
  rootHaystacks: Record<RailRootKey, string>
}

/** The per-family haystack source (raw values; the join + lowercasing happen here). */
export interface RailFamilyHaystackInput {
  /** The family label (active locale). */
  label: string
  /** The family id. */
  id: string
  /** The family's search aliases (catalog `keywords`). */
  keywords: readonly string[]
  /** The family's L2 entries (label + id each). */
  entries: ReadonlyArray<{ label: string; id: string }>
  /** The tree-extras groups the family publishes (agent lists, ...) — may be absent. */
  extras?: readonly TreeExtrasGroup[]
}

/**
 * Build a family's lowercased haystack: label + id + keywords + entry
 * labels/ids + (optionally) the published extras groups' keys/titles and
 * row ids/labels. Keeping the join in ONE place is what makes the extras
 * indexable — m00509: 「各个 agent」and the agent rows under it must be
 * findable from the rail search box.
 * @param input - See {@link RailFamilyHaystackInput}. @returns the lowercased haystack.
 */
export function buildFamilyHaystack(input: RailFamilyHaystackInput): string {
  const parts: string[] = [
    input.label, input.id, ...input.keywords,
    ...input.entries.map(entry => entry.label), ...input.entries.map(entry => entry.id),
  ]
  for (const group of input.extras ?? []) {
    parts.push(group.key, group.title, ...group.rows.map(row => row.label), ...group.rows.map(row => row.id))
  }
  return parts.join(' ').toLowerCase()
}

export interface RailSearchResult {
  /** The root groups rendered under this needle (rail order). */
  visibleRoots: RailRootKey[]
  /** The family ids rendered somewhere in the tree. */
  visibleFamilyIds: ReadonlySet<string>
}

/**
 * Strip every whitespace run, so matching ignores spacing on BOTH sides
 * (needle "各个 agent" vs label "各个agent").
 */
function noSpace(value: string): string {
  return value.replace(/\s+/g, '')
}

/**
 * Decide which root groups and families the rail shows for a needle.
 * @param input - See {@link RailSearchInput}. @returns visible roots + families.
 */
export function railSearchVisibility(input: RailSearchInput): RailSearchResult {
  const { needle, families, rootHaystacks } = input
  const visibleRoots: RailRootKey[] = []
  const visibleFamilyIds = new Set<string>()
  for (const root of RAIL_ROOTS) {
    // The 收藏项 group mirrors the families that own ≥1 favorited entry; the
    // other four hold every family homed in that root.
    const candidates = families.filter(family => (root === 'favorites' ? family.hasFavorite : family.homeRoot === root))
    if (needle.length === 0) {
      visibleRoots.push(root)
      for (const family of candidates) visibleFamilyIds.add(family.id)
      continue
    }
    const probe = noSpace(needle)
    const nameHit = noSpace(rootHaystacks[root]).includes(probe)
    const kept = nameHit ? candidates : candidates.filter(family => noSpace(family.haystack).includes(probe))
    if (nameHit || kept.length > 0) {
      visibleRoots.push(root)
      for (const family of kept) visibleFamilyIds.add(family.id)
    }
  }
  return { visibleRoots, visibleFamilyIds }
}

/** One slice of a displayed label: the raw text plus whether it is a hit. */
export interface RailHighlightSegment {
  text: string
  hit: boolean
}

/**
 * Split a VISIBLE label into segments marking every occurrence of the needle
 * (m01061: the rail search highlights what it finds, not just filters).
 * The compare is the SAME whitespace- AND case-insensitive one as
 * {@link railSearchVisibility} — but the ranges map back onto the ORIGINAL
 * text (spacing and case preserved), so a needle 「各个 agent」 marks the
 * whole 「各个agent」 label, and a needle 「claude」 marks 「Claude」 in
 * 「Claude Code」.
 * @param text - the label as displayed.
 * @param needle - the rail search needle, already lowercased ('' = idle).
 * @returns one plain segment (never a hit) when the needle is idle or misses.
 */
export function highlightSegments(text: string, needle: string): RailHighlightSegment[] {
  const probe = noSpace(needle.toLowerCase())
  if (probe.length === 0) return [{ text, hit: false }]
  // Compact the label char-by-char; `origin` maps each compact index back to
  // its original index so hit ranges can span spaces inside the label.
  let compact = ''
  const origin: number[] = []
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charAt(i)
    if (/\s/.test(ch)) continue
    compact += ch.toLowerCase()
    origin.push(i)
  }
  if (!compact.includes(probe)) return [{ text, hit: false }]
  const segments: RailHighlightSegment[] = []
  let cursor = 0
  let from = 0
  for (;;) {
    const at = compact.indexOf(probe, from)
    if (at < 0) break
    const start = origin[at]
    const end = origin[at + probe.length - 1] + 1
    if (start > cursor) segments.push({ text: text.slice(cursor, start), hit: false })
    segments.push({ text: text.slice(start, end), hit: true })
    cursor = end
    from = at + probe.length
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor), hit: false })
  return segments
}
