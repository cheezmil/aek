/**
 * Engine spec for the exclusive-distribute prune (operator ruling 2026-12-28
 * m02891③ / m03318): a user-scope `distribute` with `exclusive: true` makes its
 * skills exclusive to the target agents — every holder of the same skills
 * outside the target set is undistributed in the very same host write. This is
 * what the SPA's fire-and-forget follow-up was supposed to do (and silently
 * failed to); the prune now lives in `DistributeService.applyMany` so it is
 * atomic and testable.
 *
 * The prune is a no-op for project targets (no cross-agent holder set) and is
 * skipped entirely when `exclusive` is not `true`.
 *
 * @module aek-skill-manager/tests/distributeExclusive.spec
 */
import { existsSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { createRuntimeServices, type RuntimeServices } from '../src/infra/runtime.js'

const DSH = 'dsh'
const CURSOR = 'cursor'
const CLINE = 'cline'
const WARP = 'warp'

function hubSkill(home: string, name: string) {
  const dir = path.join(home, 'skills', name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(path.join(dir, 'SKILL.md'), `# ${name}\n`)
}

/** The user record's holder set for one skill (union of `agents` across every
 *  entry that carries the skill — one entry per physical runtime dir). */
function holders(services: RuntimeServices, skill: string): string[] {
  const record = services.distribute.listIndex().find(item => item.kind === 'user')
  const set = new Set<string>()
  for (const entry of record?.entries ?? []) {
    if (entry.skill !== skill) continue
    for (const agent of entry.agents) set.add(agent)
  }
  return [...set].sort()
}

describe('distribute exclusive prune (auto-undistribute non-target holders)', () => {
  let home: string
  let userHome: string

  it('exclusive: true strips the non-target holders and removes their runtime path in the same write', () => {
    home = mkdtempSync(path.join(tmpdir(), 'aeksm-dex-'))
    userHome = mkdtempSync(path.join(tmpdir(), 'aeksm-dex-user-'))
    hubSkill(home, 'alpha')
    const services = createRuntimeServices({ home, userHome, env: {} })

    // Pre-state: alpha is distributed to BOTH agents (two distinct runtime dirs).
    services.distribute.apply({ to: 'user', skills: ['alpha'], agents: [DSH, CURSOR] })
    expect(existsSync(path.join(userHome, '.dsh', 'skills', 'alpha'))).toBe(true)
    expect(existsSync(path.join(userHome, '.cursor', 'skills', 'alpha'))).toBe(true)

    // Exclusive distribute to dsh only: cursor must be pruned in this write.
    const result = services.distribute.apply({ to: 'user', skills: ['alpha'], agents: [DSH], exclusive: true })
    expect(result.exclusiveRemoved).toEqual([{ skill: 'alpha', agents: [CURSOR] }])
    // The non-target runtime path is gone; the target's is kept.
    expect(existsSync(path.join(userHome, '.cursor', 'skills', 'alpha'))).toBe(false)
    expect(existsSync(path.join(userHome, '.dsh', 'skills', 'alpha'))).toBe(true)
    // The index agrees: only dsh holds alpha now.
    expect(holders(services, 'alpha')).toEqual([DSH])
  })

  it('shared physical group: prunes the agent claim but keeps the runtime path (a target still holds it)', () => {
    home = mkdtempSync(path.join(tmpdir(), 'aeksm-dex-'))
    userHome = mkdtempSync(path.join(tmpdir(), 'aeksm-dex-user-'))
    hubSkill(home, 'beta')
    const services = createRuntimeServices({ home, userHome, env: {} })

    // cline + warp share ~/.agents/skills — one physical entry, two agent claims.
    services.distribute.apply({ to: 'user', skills: ['beta'], agents: [CLINE, WARP] })
    const sharedPath = path.join(userHome, '.agents', 'skills', 'beta')
    expect(existsSync(sharedPath)).toBe(true)
    expect(holders(services, 'beta')).toEqual([CLINE, WARP])

    // Exclusive to cline: warp's claim is stripped, the shared path survives.
    const result = services.distribute.apply({ to: 'user', skills: ['beta'], agents: [CLINE], exclusive: true })
    expect(result.exclusiveRemoved).toEqual([{ skill: 'beta', agents: [WARP] }])
    expect(existsSync(sharedPath)).toBe(true)
    expect(holders(services, 'beta')).toEqual([CLINE])
  })

  it('exclusive: false leaves every non-target holder in place (no prune)', () => {
    home = mkdtempSync(path.join(tmpdir(), 'aeksm-dex-'))
    userHome = mkdtempSync(path.join(tmpdir(), 'aeksm-dex-user-'))
    hubSkill(home, 'gamma')
    const services = createRuntimeServices({ home, userHome, env: {} })

    services.distribute.apply({ to: 'user', skills: ['gamma'], agents: [DSH, CURSOR] })
    const result = services.distribute.apply({ to: 'user', skills: ['gamma'], agents: [DSH], exclusive: false })
    expect(result.exclusiveRemoved).toEqual([])
    // cursor still holds gamma.
    expect(existsSync(path.join(userHome, '.cursor', 'skills', 'gamma'))).toBe(true)
    expect(holders(services, 'gamma')).toEqual([CURSOR, DSH])
  })

  it('prunes only the distributed skills — sibling skills on the target agent are untouched', () => {
    home = mkdtempSync(path.join(tmpdir(), 'aeksm-dex-'))
    userHome = mkdtempSync(path.join(tmpdir(), 'aeksm-dex-user-'))
    hubSkill(home, 'alpha')
    hubSkill(home, 'delta')
    const services = createRuntimeServices({ home, userHome, env: {} })

    // Both skills to both agents.
    services.distribute.apply({ to: 'user', skills: ['alpha', 'delta'], agents: [DSH, CURSOR] })
    // Exclusive-distribute alpha to dsh only: delta keeps both holders.
    const result = services.distribute.apply({ to: 'user', skills: ['alpha'], agents: [DSH], exclusive: true })
    expect(result.exclusiveRemoved).toEqual([{ skill: 'alpha', agents: [CURSOR] }])
    expect(holders(services, 'alpha')).toEqual([DSH])
    expect(holders(services, 'delta')).toEqual([CURSOR, DSH])
  })
})
