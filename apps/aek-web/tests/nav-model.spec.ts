/**
 * Shared navigation model: the two-level rail contract and the family-of-panel
 * resolution the per-plugin route rail and the main rail both depend on.
 *
 * Pins the Z round ruling in machine-checkable form:
 * - the main rail never surfaces `subOf` entries (NAV_TOP);
 * - a family root answers itself, a family ROUTE answers its parent, and a
 *   plain panel answers nothing (the route case was the direction bug of
 *   2026-11-14: "entries nested under X" ≠ "X's parent").
 *
 * R2 round (2026-11-18) additions — the second-level rail CONTRACT:
 * - every webui plugin (a `plugins`-drawer family) owns a settings-page
 *   route (`panel.*Settings`);
 * - the three built-in families (`runtime` / `settings` / `about`) own a
 *   non-empty set of section-tab routes;
 * - an ANCHOR route renders the FAMILY's page (panelRenderIdOf) and carries
 *   its in-page position (panelAnchorOf); plain ids answer themselves.
 *
 * @module aek-home/tests/nav-model.spec
 */
import { describe, expect, it } from 'vitest'
import { NAV, NAV_TOP, isUsableLastSubPair, panelAnchorOf, panelFamilyOf, panelRenderIdOf, subEntriesOf } from '../src/nav-model.ts'

describe('nav-model: two-level rail contract', () => {
  it('lists every panel exactly once', () => {
    const ids = NAV.map(entry => entry.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('keeps sub-entries out of the top-level rail', () => {
    const topIds = NAV_TOP.map(entry => entry.id)
    for (const entry of NAV) {
      if (entry.subOf === undefined) expect(topIds).toContain(entry.id)
      else expect(topIds).not.toContain(entry.id)
    }
  })

  it('every sub-entry hangs off an existing family root', () => {
    for (const entry of NAV.filter(item => item.subOf !== undefined)) {
      expect(NAV.some(root => root.id === entry.subOf && root.subOf === undefined)).toBe(true)
    }
  })
})

describe('nav-model: subEntriesOf', () => {
  it('answers the routes of a family root', () => {
    // m04192③: the skills/icons families left the STATIC model (manifest-
    // declared SPA panels, host-aggregated via plugin-panels.ts); prompts is
    // the static family root that still owns a settings-page route.
    const prompts = subEntriesOf('prompts')
    expect(prompts.map(entry => entry.id)).toEqual(['promptsSettings'])
  })

  it('answers nothing for plain panels and for routes', () => {
    expect(subEntriesOf('plugins')).toEqual([])
    expect(subEntriesOf('promptsSettings')).toEqual([])
  })
})

describe('nav-model: panelFamilyOf', () => {
  it('a family root with routes answers itself', () => {
    expect(panelFamilyOf('prompts')).toBe('prompts')
  })

  it('a family ROUTE answers its parent (the 2026-11-14 direction bug)', () => {
    expect(panelFamilyOf('promptsSettings')).toBe('prompts')
  })

  it('plain panels have no family (R2: only the retired bucket id stays plain)', () => {
    // m04192③: skills / icons were manifest-declared (their families moved
    // to the plugin packages); prompts is the static root now, and
    // runtime / settings / about own section-tab routes (R2). The retired
    // `plugins` bucket id owns no routes, so it is the only panel that
    // answers "no family".
    expect(panelFamilyOf('plugins')).toBeUndefined()
  })
})

describe('nav-model m11717: isUsableLastSubPair (lastSub read-side filter)', () => {
  it('static NAV pairs pass without knownIds', () => {
    expect(isUsableLastSubPair('prompts', 'promptsSettings')).toBe(true)
  })

  it('manifest-declared pairs are DROPPED by the static fallback (the original bug)', () => {
    // skills / skillsSettings left the static NAV (m04192③ — manifest
    // aek.panels); without the caller's live id set the read side filters
    // them out, and a collapsed group re-opened to its home instead of the
    // remembered entry.
    expect(isUsableLastSubPair('skills', 'skillsSettings')).toBe(false)
  })

  it('the same pairs SURVIVE when the caller passes its live id set', () => {
    const live = ['skills', 'skillsSettings', 'official']
    expect(isUsableLastSubPair('skills', 'skillsSettings', live)).toBe(true)
  })

  it('a root-group parent is admissible even though it is not a panel id', () => {
    const live = ['skills', 'skillsSettings']
    expect(isUsableLastSubPair('official', 'skillsSettings', live)).toBe(true)
    // the static fallback still knows `official` (a root-group key) but NOT
    // the manifest-declared child — only the live set restores the pair.
    expect(isUsableLastSubPair('official', 'skillsSettings')).toBe(false)
    expect(isUsableLastSubPair('official', 'promptsSettings')).toBe(true)
  })

  it('an unknown child is dropped regardless of knownIds', () => {
    const live = ['skills', 'skillsSettings', 'official', 'doesNotExist']
    expect(isUsableLastSubPair('official', 'doesNotExist', live.slice(0, 3))).toBe(false)
    expect(isUsableLastSubPair('official', 'doesNotExist', live)).toBe(true)
  })

  it('a root-group key as the CHILD is not a panel and is dropped', () => {
    // the caller's live set holds PANEL ids only (Sidebar orderIds = NAV ids
    // ∪ declared panels) — root-group keys never appear in it, so the child
    // check alone rejects the pair.
    const live = ['skills', 'skillsSettings']
    expect(isUsableLastSubPair('official', 'skillsSettings', live)).toBe(true)
    expect(isUsableLastSubPair('skills', 'official', live)).toBe(false)
  })
})

describe('nav-model R2 round: the second-level rail contract', () => {
  it('every webui plugin family owns a settings-page route', () => {
    const webuiFamilies = NAV.filter(entry => entry.subOf === undefined && entry.group === 'plugins')
    expect(webuiFamilies.length).toBeGreaterThan(0)
    for (const family of webuiFamilies) {
      const hasSettings = subEntriesOf(family.id).some(route => /^panel\.[A-Za-z0-9]+Settings$/.test(route.labelKey))
      expect(hasSettings, `family "${family.id}" must own a settings page`).toBe(true)
    }
  })

  it('the built-in families own section-tab routes — except 关于 (version-only)', () => {
    // 2026-11-18 user ruling: the 关于 page carries ONLY the desktop version
    // number, so it owns no sections and no rail. runtime / settings keep
    // their section tabs.
    for (const family of ['runtime', 'settings'] as const) {
      expect(subEntriesOf(family).length, `family "${family}" must own rail routes`).toBeGreaterThan(0)
    }
    expect(subEntriesOf('about').length, 'the 关于 page is version-only and must stay rail-less').toBe(0)
  })

  it('anchored routes position their FAMILY page (render = family, anchor = position)', () => {
    for (const entry of NAV.filter(item => item.anchor !== undefined && item.subOf !== undefined)) {
      expect(entry.subOf, `anchored route "${entry.id}" must hang off a family`).toBeDefined()
      expect(panelRenderIdOf(entry.id)).toBe(entry.subOf)
      expect(panelAnchorOf(entry.id)).toBe(entry.anchor)
    }
  })

  it('BQ33-FIX round: the settings root positions its OWN page to the top', () => {
    // 4eed95bb (BQ33-FIX): the 基础设置 root gained `anchor: 'top'` — clicking
    // it renders the full settings page and scrolls it to the top. It is NOT
    // a family route (no `subOf`), so it is exempt from the FAMILY-page
    // contract above: it answers its own id and carries the 'top' position.
    const settings = NAV.find(entry => entry.id === 'settings')
    expect(settings?.anchor).toBe('top')
    expect(settings?.subOf).toBeUndefined()
    expect(panelRenderIdOf('settings')).toBe('settings')
    expect(panelAnchorOf('settings')).toBe('top')
  })

  it('plain panels render themselves', () => {
    // BQ13 round: 'runtime' left this list — the family root now owns NO
    // page of its own (`rendersAs`); 'runtimeRuntimes' / 'runtimePlugins'
    // joined it (their anchor tabs were promoted to different pages).
    // BQ33-FIX round: 'settings' left this list too — its root now carries
    // the 'top' positioning anchor (see the BQ33-FIX test above).
    // m04192③: 'skillsSettings' → 'promptsSettings' (the static route).
    for (const id of ['about', 'promptsSettings', 'runtimeRuntimes', 'runtimePlugins'] as const) {
      expect(panelRenderIdOf(id)).toBe(id)
      expect(panelAnchorOf(id)).toBeUndefined()
    }
  })

  it('BQ13 round: the 插件与程序管理 root renders its 插件与程序 page', () => {
    // The synthetic "{name}首页" row was deleted (noHome) and the former
    // composed page was split into one page per second-level row: landing on
    // the root shows the 插件与程序 roster instead — one content tree, not a
    // twin (keep-alive dedupes on the render id).
    expect(panelRenderIdOf('runtime')).toBe('runtimePlugins')
    expect(panelAnchorOf('runtime')).toBeUndefined()
    const runtime = NAV.find(entry => entry.id === 'runtime')
    expect(runtime?.noHome).toBe(true)
    // 25f80f86: 插件与程序 leads the rail (it is the root's `rendersAs`
    // landing page); 运行实例 follows.
    expect(subEntriesOf('runtime').map(entry => entry.id)).toEqual(['runtimePlugins', 'runtimeRuntimes'])
    for (const entry of subEntriesOf('runtime')) expect(entry.anchor).toBeUndefined()
  })

  it('BQ13 round: the 社区插件管理 page is gone (its bucket stays in the roster)', () => {
    expect(NAV.map(entry => entry.id)).not.toContain('community')
    expect(NAV.map(entry => entry.id)).not.toContain('runtimeInfo')
  })
})
