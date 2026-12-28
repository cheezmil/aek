/**
 * Engine spec for the agent-dir adopt (operator ask m03318②): a detected
 * agent's OWN global skills dir can hold skills the hub does not. The hub
 * takes them over — the same classification as `pool reconcile` — scoped to
 * one agent, then re-links that agent through a fresh managed entry so the
 * skill now lives in the skill center while the agent keeps its access.
 *
 * Shared-pool agent dirs (`~/.agents/skills`) stay owned by `pool reconcile`
 * and are never auto-adopted; the preview reports them as skipped.
 *
 * @module aek-skill-manager/tests/agentAdopt.spec
 */
import { existsSync, lstatSync, mkdirSync, readlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { createRuntimeServices, type RuntimeServices } from '../src/infra/runtime.js'

const DSH = 'dsh'
const CURSOR = 'cursor'
const CLINE = 'cline' // shared-pool agent (~/.agents/skills)

function hubSkill(home: string, name: string) {
  const dir = path.join(home, 'skills', name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(path.join(dir, 'SKILL.md'), `# ${name}\n`)
}

/** A physical skill dropped directly into an agent's OWN global dir. */
function agentSkill(userHome: string, agentDir: string, name: string) {
  const dir = path.join(userHome, agentDir, name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(path.join(dir, 'SKILL.md'), `# ${name} (agent copy)\n`)
}

function holders(services: RuntimeServices, skill: string): string[] {
  const record = services.distribute.listIndex().find(item => item.kind === 'user')
  const set = new Set<string>()
  for (const entry of record?.entries ?? []) {
    if (entry.skill !== skill) continue
    for (const agent of entry.agents) set.add(agent)
  }
  return [...set].sort()
}

describe('agent-dir adopt (take over skills an agent holds that the hub lacks)', () => {
  let home: string
  let userHome: string

  it('move-new: a foreign physical skill is classified move-new and adopted into the hub, then re-linked', () => {
    home = mkTmp('aeksm-adopt-')
    userHome = mkTmp('aeksm-adopt-user-')
    agentSkill(userHome, '.dsh/skills', 'foreign')
    const services = createRuntimeServices({ home, userHome, env: {} })

    const preview = services.agentAdopt.preview(DSH)
    expect(preview.items.map(item => item.name)).toContain('foreign')
    expect(preview.items.find(item => item.name === 'foreign')?.action).toBe('move-new')
    expect(preview.wouldRegister).toContain('foreign')

    const result = services.agentAdopt.adopt(DSH)
    expect(result.registered).toContain('foreign')
    // The physical agent copy moved into the hub (now the source of truth)…
    expect(existsSync(path.join(home, 'skills', 'foreign', 'SKILL.md'))).toBe(true)
    // …and the agent keeps access through a managed link at its own dir.
    const link = path.join(userHome, '.dsh/skills/foreign')
    expect(lstatSync(link).isSymbolicLink()).toBe(true)
    expect(path.resolve(path.dirname(link), readlinkSync(link))).toBe(path.join(home, 'skills', 'foreign'))
    expect(holders(services, 'foreign')).toContain(DSH)
    expect(result.noChange).toBe(false)
  })

  it('per-agent scoping: adopting dsh leaves cursor\'s foreign skill untouched', () => {
    home = mkTmp('aeksm-adopt-')
    userHome = mkTmp('aeksm-adopt-user-')
    agentSkill(userHome, '.dsh/skills', 'foreign-a')
    agentSkill(userHome, '.cursor/skills', 'foreign-b')
    const services = createRuntimeServices({ home, userHome, env: {} })

    const result = services.agentAdopt.adopt(DSH)
    // Only dsh's item is applied.
    expect(result.applied.map(item => item.name)).toEqual(['foreign-a'])
    expect(result.registered).toEqual(['foreign-a'])
    // cursor's foreign skill stays in cursor's dir, unregistered.
    expect(existsSync(path.join(userHome, '.cursor/skills/foreign-b'))).toBe(true)
    expect(existsSync(path.join(home, 'skills', 'foreign-b'))).toBe(false)
    expect(holders(services, 'foreign-a')).toContain(DSH)
  })

  it('shared-pool agents are skipped (they stay owned by pool reconcile)', () => {
    home = mkTmp('aeksm-adopt-')
    userHome = mkTmp('aeksm-adopt-user-')
    agentSkill(userHome, '.agents/skills', 'pool-skill')
    const services = createRuntimeServices({ home, userHome, env: {} })

    const preview = services.agentAdopt.preview(CLINE)
    // cline is a shared-pool agent: no items, listed as skipped.
    expect(preview.items).toEqual([])
    expect(preview.skippedAgents).toContainEqual({ agent: CLINE, reason: 'shared-pool' })
    // Adopting is a no-op for it (nothing to move).
    const result = services.agentAdopt.adopt(CLINE)
    expect(result.noChange).toBe(true)
    expect(existsSync(path.join(userHome, '.agents/skills/pool-skill'))).toBe(true)
  })

  it('a newer agent copy overwrites the hub copy (overwrite-hub)', () => {
    home = mkTmp('aeksm-adopt-')
    userHome = mkTmp('aeksm-adopt-user-')
    hubSkill(home, 'dup')
    agentSkill(userHome, '.dsh/skills', 'dup')
    const services = createRuntimeServices({ home, userHome, env: {} })

    // Make the agent copy strictly newer than the hub copy.
    const hubM = new Date('2026-01-01T00:00:00Z')
    const agentM = new Date('2026-06-01T00:00:00Z')
    utimesSync(path.join(home, 'skills', 'dup', 'SKILL.md'), hubM, hubM)
    utimesSync(path.join(userHome, '.dsh/skills/dup', 'SKILL.md'), agentM, agentM)

    const preview = services.agentAdopt.preview(DSH)
    expect(preview.items.find(item => item.name === 'dup')?.action).toBe('overwrite-hub')
    const result = services.agentAdopt.adopt(DSH)
    // The hub copy now carries the agent's content.
    expect(existsSync(path.join(home, 'skills', 'dup', 'SKILL.md'))).toBe(true)
    expect(result.registered).toEqual([]) // dup was already in the hub
    expect(holders(services, 'dup')).toContain(DSH)
  })

  it('a newer hub copy drops the stale agent copy (drop-stale)', () => {
    home = mkTmp('aeksm-adopt-')
    userHome = mkTmp('aeksm-adopt-user-')
    hubSkill(home, 'dup')
    agentSkill(userHome, '.dsh/skills', 'dup')
    const services = createRuntimeServices({ home, userHome, env: {} })

    // The hub copy is strictly newer.
    const hubM = new Date('2026-06-01T00:00:00Z')
    const agentM = new Date('2026-01-01T00:00:00Z')
    utimesSync(path.join(home, 'skills', 'dup', 'SKILL.md'), hubM, hubM)
    utimesSync(path.join(userHome, '.dsh/skills/dup', 'SKILL.md'), agentM, agentM)

    const preview = services.agentAdopt.preview(DSH)
    expect(preview.items.find(item => item.name === 'dup')?.action).toBe('drop-stale')
    const result = services.agentAdopt.adopt(DSH)
    // The stale agent copy is dropped; the agent keeps access via a managed
    //  link to the (untouched) hub copy.
    const link = path.join(userHome, '.dsh/skills/dup')
    expect(lstatSync(link).isSymbolicLink()).toBe(true)
    expect(result.registered).toEqual([])
    expect(holders(services, 'dup')).toContain(DSH)
  })

  it('fail-closed: an unparseable SKILL.md frontmatter is skipped with the offending line, never moved into the hub', () => {
    home = mkTmp('aeksm-adopt-')
    userHome = mkTmp('aeksm-adopt-user-')
    const dir = path.join(userHome, '.dsh/skills', 'broken')
    mkdirSync(dir, { recursive: true })
    // The 2026-12-29 macos-launchd-diagnose payload: an unquoted plain scalar
    // containing ':' (`Bootstrap failed: 5:`) trips YAML.parse with
    // BLOCK_AS_IMPLICIT_KEY — exactly the file that took the library down.
    writeFileSync(
      path.join(dir, 'SKILL.md'),
      ['---', 'name: broken', 'description: 诊断与修复 LaunchAgent。当出现「Bootstrap failed: 5: Input/output error」时使用。', '---', '# broken\n'].join('\n'),
    )
    const services = createRuntimeServices({ home, userHome, env: {} })

    const preview = services.agentAdopt.preview(DSH)
    const item = preview.items.find(i => i.name === 'broken')
    expect(item?.action).toBe('skip')
    expect(item?.detail).toContain('SKILL.md:3')
    expect(item?.detail).toContain('unparseable')
    expect(preview.wouldRegister).not.toContain('broken')

    const result = services.agentAdopt.adopt(DSH)
    expect(result.applied.map(i => i.name)).not.toContain('broken')
    expect(result.registered).not.toContain('broken')
    // The agent keeps its copy: nothing moved, hub stayed clean.
    expect(existsSync(path.join(userHome, '.dsh/skills/broken/SKILL.md'))).toBe(true)
    expect(existsSync(path.join(home, 'skills/broken'))).toBe(false)
  })

  function mkTmp(prefix: string): string {
    const dir = path.join(tmpdir(), prefix + Date.now() + Math.random().toString(36).slice(2))
    mkdirSync(dir, { recursive: true })
    return dir
  }
})
