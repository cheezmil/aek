/**
 * The rail search box must index EVERY level of the sidebar tree — the L0
 * root groups (收藏项 / 官方插件 / 社区插件 / 独享插件 / 其他), the L1 family
 * groups and the L2 entries. A needle that hits a root group's OWN name
 * (either locale) reveals the whole group; a root group renders under a
 * needle iff its name hit or a family inside hit; with no needle all five
 * root groups always render (m05137), even when empty.
 *
 * @module aek-web/tests/rail-search.spec
 */
import { describe, expect, it } from 'vitest'
import { i18nText } from '../src/i18n.tsx'
import { railSearchVisibility, RAIL_ROOTS, type RailRootKey, type RailSearchFamily } from '../src/rail-search.ts'

const ZH = 'zh-CN'
const EN = 'en-US'
/** The same both-locale root-name haystacks the Sidebar builds (module level there). */
const ROOT_KEYS: Record<RailRootKey, string> = {
  favorites: 'nav.group.favorites',
  official: 'nav.group.official',
  community: 'nav.group.community',
  exclusive: 'nav.group.exclusive',
  other: 'nav.group.other',
}
const rootHaystacks = (() => {
  const out = {} as Record<RailRootKey, string>
  for (const key of Object.keys(ROOT_KEYS) as RailRootKey[]) {
    out[key] = [i18nText(ROOT_KEYS[key], ZH), i18nText(ROOT_KEYS[key], EN)].join(' ').toLowerCase()
  }
  return out
})()

const families: RailSearchFamily[] = [
  { id: 'web', homeRoot: 'official', haystack: 'web 搜索 websearch search', hasFavorite: true },
  { id: 'prompts', homeRoot: 'official', haystack: 'prompts prompt manager', hasFavorite: false },
  { id: 'skill', homeRoot: 'exclusive', haystack: 'skill manager skills', hasFavorite: false },
  { id: 'agent', homeRoot: 'other', haystack: 'agent team', hasFavorite: false },
]

/** @param needle - the query. @returns the module's verdict. */
const run = (needle: string) => railSearchVisibility({ needle, families, rootHaystacks })

describe('rail-search: idle needle', () => {
  it('keeps ALL FIVE root groups (m05137), even empty ones, and every family', () => {
    const out = run('')
    expect(out.visibleRoots).toEqual([...RAIL_ROOTS])
    for (const family of families) expect(out.visibleFamilyIds.has(family.id)).toBe(true)
  })
})

describe('rail-search: root groups are indexable (the reported bug)', () => {
  it('finds a root group by its zh-CN name and reveals the whole group', () => {
    const out = run('官方')
    expect(out.visibleRoots).toContain('official')
    // The name hit reveals the group — BOTH official families survive.
    expect(out.visibleFamilyIds.has('web')).toBe(true)
    expect(out.visibleFamilyIds.has('prompts')).toBe(true)
    // Roots with no name hit and no matching family vanish.
    expect(out.visibleRoots).not.toContain('community')
    expect(out.visibleRoots).not.toContain('other')
  })

  it('finds a root group by its en-US name regardless of the active locale', () => {
    expect(run('exclusive').visibleRoots).toContain('exclusive')
    expect(run('favorites').visibleRoots).toContain('favorites')
  })

  it('a no-match needle hides EVERY root group (the box visibly reacts)', () => {
    const out = run('zzzz')
    expect(out.visibleRoots).toEqual([])
    expect(out.visibleFamilyIds.size).toBe(0)
  })
})

describe('rail-search: families and entries stay indexable', () => {
  it('a family haystack hit keeps that family inside its root only', () => {
    const out = run('skill')
    expect(out.visibleRoots).toEqual(['exclusive'])
    expect(out.visibleFamilyIds.has('skill')).toBe(true)
    expect(out.visibleFamilyIds.has('web')).toBe(false)
  })

  it('the 收藏项 group mirrors only families that own a favorite, and filters under a needle', () => {
    const idle = run('')
    // idle: the favorites root renders even though it mirrors one family only…
    expect(idle.visibleRoots).toContain('favorites')
    const hit = run('web')
    expect(hit.visibleRoots).toContain('favorites') // "web" family owns a favorite
    expect(hit.visibleFamilyIds.has('web')).toBe(true)
    const miss = run('skill')
    // "skill" hit keeps the exclusive root; the favorites root has no matching family
    expect(miss.visibleRoots).toEqual(['exclusive'])
  })
})
