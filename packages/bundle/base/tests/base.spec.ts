/**
 * The bundle's substance is its patch file: the `dsh.bundle.patch` manifest
 * field must name a real, parseable patch list.
 */

import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import JSON5 from 'json5'
import { evaluate } from '@deepseek-ai/cordis-plugin-loader'

describe('dsh-base bundle', () => {
  it('declares a parseable patch list through the dsh.bundle.patch manifest field', () => {
    const root = fileURLToPath(new URL('..', import.meta.url))
    const manifest = JSON.parse(
      readFileSync(resolve(root, 'package.json'), 'utf8'),
    ) as {
      dependencies?: Record<string, string>
      dsh?: { bundle?: { patch?: string } }
    }
    expect(manifest.dsh?.bundle?.patch).toBe('./cordis.patch.json5')
    const parsed = JSON5.parse(
      readFileSync(resolve(root, manifest.dsh!.bundle!.patch!), 'utf8'),
    )
    expect(Array.isArray(parsed)).toBe(true)
    // The slimmed base layer is one insert list over the empty profile root.
    const rows = (parsed as { insert?: { id?: string; config?: Record<string, unknown>; disabled?: boolean }[] }[]).flatMap(
      patch => patch.insert ?? [],
    )
    expect(rows.length).toBeGreaterThan(20)
    expect(rows.some(row => row.id === 'plugin-manager')).toBe(true)
    expect(rows.find(row => row.id === 'agent-loop')).toBeUndefined()
    expect(rows.find(row => row.id === 'session-telemetry-otel')).toBeUndefined()
    expect(rows.find(row => row.id === 'hmr')).toMatchObject({
      config: { root: [] },
    })
    expect(rows.filter(row => row.id === 'subagent-codex')).toHaveLength(0)
    expect(rows.filter(row => row.id === 'subagent-claude-code')).toHaveLength(0)
    // The web rows slimmed out of the base patch: no web, web-fetch-http, or tool-web mount survives.
    expect(rows.find(row => row.id === 'web')).toBeUndefined()
    expect(rows.find(row => row.id === 'web-fetch-http')).toBeUndefined()
    expect(rows.find(row => row.id === 'tool-web')).toBeUndefined()
    expect(manifest.dependencies).not.toHaveProperty('@deepseek-ai/dsh-subagent-codex')
    expect(manifest.dependencies).not.toHaveProperty('@deepseek-ai/dsh-subagent-claude-code')
    expect(manifest.dependencies).not.toHaveProperty('@deepseek-ai/dsh-bash-sandbox')
    expect(manifest.dependencies).not.toHaveProperty('@deepseek-ai/dsh-pwsh-sandbox')
  })

  it('gates the surviving profile-scoped plugins with a symmetric disabled expression', () => {
    const root = fileURLToPath(new URL('..', import.meta.url))
    const parsed = JSON5.parse(readFileSync(resolve(root, 'cordis.patch.json5'), 'utf8'))
    if (!Array.isArray(parsed)) throw new TypeError('base patch must parse to a patch list')
    const rows = parsed.flatMap((patch): Record<string, unknown>[] =>
      typeof patch === 'object' && patch !== null
        ? (patch as { insert?: Record<string, unknown>[] }).insert ?? []
        : [],
    )
    // Symmetric gating: the slimmed base patch ships no shell-stack rows; the
    // surviving mount contract is the profile-context expression on the
    // profile-scoped plugins. Evaluate against hosts that have and lack the
    // profileContext service (the `with` scope shadows globals) so both
    // outcomes pin on every host.
    const host = (profile: unknown) => ({
      get: (key: string) => (key === 'profileContext' ? profile : undefined),
    })
    for (const id of ['plugin-manager', 'hmr', 'config-editor', 'settings'] as const) {
      const row = rows.find(candidate => candidate.id === id)
      if (row === undefined) throw new Error(`base patch must mount ${id}`)
      const expression = (row.disabled as { __jsExpr?: string } | undefined)?.__jsExpr
      if (expression === undefined) throw new Error(`${id} must gate on a __jsExpr disabled expression`)
      expect(evaluate(host({ name: 'base' }), expression), `${id} inside a profile`).toBe(false)
      expect(evaluate(host(undefined), expression), `${id} outside a profile`).toBe(true)
    }
    // The tool plugin manager row stays unmounted in the base layer.
    expect(rows.find(row => row.id === 'tool-plugin-manager')).toMatchObject({ disabled: true })
    // The platform layer folded into these rows: no separate patch file ships.
    expect(existsSync(resolve(root, 'windows.cordis.patch.json5'))).toBe(false)
  })
})
