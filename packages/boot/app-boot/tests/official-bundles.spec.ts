/** The offline catalog does not depend on installed provider packages or registry requests. */

import { describe, expect, it } from 'vitest'
import { OFFICIAL_ON_DEMAND_CATALOG, ON_DEMAND_BUNDLES } from '../src/official-bundles.ts'

describe('Official on-demand catalog', () => {
  it('ships empty after the minimal-console round; the catalog mechanism is kept', () => {
    // 最小控制台轮 (2026-12-30)：on-demand subagent bundles (claude-code / codex)
    // 已随 packages/subagent 一并剔除——AEK 不自带 agent engine。机制保留、目录为空；
    // 重新提供时往 official-bundle-packages.ts 的 ON_DEMAND_BUNDLES 里加包名即可。
    expect(ON_DEMAND_BUNDLES).toEqual([])
    expect(OFFICIAL_ON_DEMAND_CATALOG.map(entry => entry.packageName)).toEqual(ON_DEMAND_BUNDLES)
    for (const entry of OFFICIAL_ON_DEMAND_CATALOG) {
      expect(entry.meta.icon).toMatch(/^data:image\/svg\+xml;base64,/)
      for (const text of [entry.meta.title, entry.meta.description]) {
        if (typeof text === 'string') throw new Error('Official metadata requires both shipped languages')
        expect(text.en).toMatch(/\S/)
        expect(text.zh).toMatch(/\S/)
      }
      expect(entry).not.toHaveProperty('version')
    }
  })
})
