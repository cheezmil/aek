/**
 * The rail search box must index EVERY level of the sidebar tree — the L0
 * root groups (收藏项 / 官方插件 / 社区插件 / 独享插件 / 其他), the L1 family
 * groups and the L2 entries. A needle that hits a root group's OWN name
 * (either locale) reveals the whole group; a root group renders under a
 * needle iff its name hit or a family inside hit; with no needle all five
 * root groups always render (m05137), even when empty. PUBLISHED tree-extras
 * groups (the nested agent lists, 「各个 agent」, m00509) are indexed too:
 * their group keys/titles and row ids/labels are part of the family haystack
 * (buildFamilyHaystack), so a needle matching only an extras row still
 * reveals its family.
 *
 * @module aek-web/tests/rail-search.spec
 */
import { describe, expect, it } from 'vitest'
import { i18nText } from '../src/i18n.tsx'
import { buildFamilyHaystack, highlightSegments, railSearchVisibility, RAIL_ROOTS, type RailRootKey, type RailSearchFamily } from '../src/rail-search.ts'
import type { TreeExtrasGroup } from '../src/tree-extras.ts'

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

describe('rail-search: published tree-extras groups are indexable (m00509)', () => {
  /** The skill-manager panel's nested agent list — group + a few rows. */
  const agents: readonly TreeExtrasGroup[] = [
    {
      key: 'agents',
      title: '各个 agent',
      icon: 'book',
      rows: [
        { id: 'all', label: '概览' },
        { id: 'claude-code', label: 'Claude Code' },
        { id: 'codex', label: 'Codex' },
      ],
    },
  ]
  const skillFamily: RailSearchFamily = {
    id: 'skills',
    homeRoot: 'official',
    haystack: buildFamilyHaystack({
      label: 'Skill Manager', id: 'skills', keywords: ['技能', 'skill'],
      entries: [{ label: '首页', id: 'skills' }, { label: '设置', id: 'skillsSettings' }],
      extras: agents,
    }),
    hasFavorite: false,
  }
  const runSkill = (needle: string) => railSearchVisibility({ needle, families: [skillFamily], rootHaystacks })

  it('indexes the extras GROUP title (「各个 agent」)', () => {
    expect(runSkill('各个 agent').visibleFamilyIds.has('skills')).toBe(true)
    expect(runSkill('各个').visibleRoots).toContain('official')
  })

  it('indexes the extras ROW labels and ids (「Claude Code」, "codex")', () => {
    expect(runSkill('claude code').visibleFamilyIds.has('skills')).toBe(true)
    expect(runSkill('codex').visibleFamilyIds.has('skills')).toBe(true)
  })

  it('stays case/locale-agnostic: a zh row label matches a zh needle', () => {
    expect(runSkill('概览').visibleFamilyIds.has('skills')).toBe(true)
  })

  it('a needle hitting neither the family nor any extras row hides it', () => {
    const out = runSkill('zzzz')
    expect(out.visibleRoots).toEqual([])
    expect(out.visibleFamilyIds.size).toBe(0)
  })

  /** The live label is 「各个agent」 (NO space, i18n skills.nav.globalWorkspace);
   *  the user types it WITH a space (「各个 agent」, m00509). Matching is
   *  whitespace-insensitive on BOTH sides. */
  const noSpaceTitle: readonly TreeExtrasGroup[] = [
    {
      key: 'agents',
      title: '各个agent',
      icon: 'book',
      rows: [{ id: 'all', label: '概览' }],
    },
  ]
  const runNoSpace = (needle: string) =>
    railSearchVisibility({
      needle,
      families: [
        {
          id: 'skills',
          homeRoot: 'official',
          haystack: buildFamilyHaystack({
            label: 'Skill Manager', id: 'skills', keywords: ['技能', 'skill'],
            entries: [{ label: '首页', id: 'skills' }],
            extras: noSpaceTitle,
          }),
          hasFavorite: false,
        },
      ],
      rootHaystacks,
    })

  it('is whitespace-insensitive: 「各个 agent」 finds the label 「各个agent」', () => {
    expect(runNoSpace('各个 agent').visibleFamilyIds.has('skills')).toBe(true)
    expect(runNoSpace('各个agent').visibleFamilyIds.has('skills')).toBe(true)
    expect(runNoSpace('各个').visibleFamilyIds.has('skills')).toBe(true)
  })

  it('buildFamilyHaystack without extras is the plain family haystack', () => {
    expect(buildFamilyHaystack({ label: 'Web 搜索', id: 'web', keywords: ['websearch'], entries: [{ label: '首页', id: 'web' }] }))
      .toBe('web 搜索 web websearch 首页 web')
  })
})

describe('rail-search: needle highlighting (m01061)', () => {
  it('an idle needle leaves the label whole and unmarked', () => {
    expect(highlightSegments('Claude Code', '')).toEqual([{ text: 'Claude Code', hit: false }])
  })

  it('marks the hit slice and keeps the surrounding text unmarked', () => {
    expect(highlightSegments('Claude Code', 'claude'))
      .toEqual([{ text: 'Claude', hit: true }, { text: ' Code', hit: false }])
  })

  // The compare is whitespace-insensitive but the RANGES map back onto the
  // original text: a needle typed with a space still marks a label written
  // without one, span intact.
  it('marks 「各个agent」 for a spaced needle 「各个 agent」 (m00509 pair)', () => {
    expect(highlightSegments('各个agent', '各个 agent'))
      .toEqual([{ text: '各个agent', hit: true }])
  })

  it('spans whitespace INSIDE the label: the mark stays contiguous over it', () => {
    expect(highlightSegments('Deep  Seek Harness', 'deepseek'))
      .toEqual([
        { text: 'Deep  Seek', hit: true },
        { text: ' Harness', hit: false },
      ])
  })

  it('is case-insensitive: an upper needle marks the lower-cased slice', () => {
    expect(highlightSegments('skill manager', 'SKILL'))
      .toEqual([{ text: 'skill', hit: true }, { text: ' manager', hit: false }])
  })

  it('a miss returns the whole label unmarked', () => {
    expect(highlightSegments('Codex', 'zzz')).toEqual([{ text: 'Codex', hit: false }])
  })

  it('marks EVERY occurrence, not just the first', () => {
    expect(highlightSegments('aa bb aa', 'aa'))
      .toEqual([
        { text: 'aa', hit: true },
        { text: ' bb ', hit: false },
        { text: 'aa', hit: true },
      ])
  })

  it('marks the tail slice after unmarked CJK prefix characters', () => {
    expect(highlightSegments('各个agent', 'agent'))
      .toEqual([{ text: '各个', hit: false }, { text: 'agent', hit: true }])
  })
})
