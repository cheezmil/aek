/**
 * Engine spec for the distribute foreign-path policy (the 启用开关 fix):
 * a same-name skill already living in an agent's global dir UNMANAGED by the
 * hub (`distribute_foreign_exists`) used to abort the WHOLE write — the UI
 * toggle distributed to every detected agent, so one foreign skill anywhere
 * made every toggle look like it did nothing. `takeOverForeign: true`
 * (the host-service pref default is ON, so every UI/CLI call inherits it)
 * archives the foreign path to the hub's takeover dir and lays down the
 * managed link in its place; `force` (when also set) does the same.
 *
 * @module aek-skill-manager/tests/distributeTakeOverForeign.spec
 */
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, statSync, readdirSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { createRuntimeServices } from '../src/infra/runtime.js'
import { SkillsManagerError, errorCode } from '../src/shared/errors.js'

const AGENT = 'dsh'

function hubSkill(home: string, name: string) {
  const dir = path.join(home, 'skills', name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(path.join(dir, 'SKILL.md'), `# ${name}\n`)
}

function foreignSkill(userHome: string, name: string, body = `foreign ${name}\n`) {
  const dir = path.join(userHome, '.dsh', 'skills', name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(path.join(dir, 'SKILL.md'), body)
  return dir
}

/** The takeover archive dir for one target id under the hub. The target id
 *  for user targets is `user:<resolvedUserHome>`; safeId replaces path
 *  separators with `_`, so the dir is `<home>/.skills/distribute-takeovers/user_<userHome>`. */
function takeoverDir(home: string, userHome: string) {
  const targetId = `user:${path.resolve(userHome)}`
  const safeId = targetId.replace(/[^A-Za-z0-9._-]+/g, '_')
  return path.join(home, '.skills', 'distribute-takeovers', safeId)
}

/** The most-recently-written archive slot under the takeover dir (ISO-timestamped names sort chronologically). */
function latestArchive(tDir: string): string | undefined {
  if (!existsSync(tDir)) return undefined
  const slots = readdirSync(tDir).filter(n => n.startsWith('20')).sort()
  const last = slots[slots.length - 1]
  return last === undefined ? undefined : path.join(tDir, last)
}

describe('distribute takeOverForeign (foreign same-name paths)', () => {
  let home: string
  let userHome: string

  it('still refuses (strict) when takeOverForeign is not set and a foreign same-name skill exists', () => {
    home = mkdtempSync(path.join(tmpdir(), 'aeksm-dtake-'))
    userHome = mkdtempSync(path.join(tmpdir(), 'aeksm-dtake-user-'))
    hubSkill(home, 'alpha')
    const foreign = foreignSkill(userHome, 'alpha')
    const services = createRuntimeServices({ home, userHome, env: {} })

    let code: string | undefined
    try {
      services.distribute.apply({ to: 'user', skills: ['alpha'], agents: [AGENT] })
    } catch (error) {
      code = error instanceof SkillsManagerError ? errorCode(error) : undefined
    }
    expect(code).toBe('distribute_foreign_exists')
    expect(readFileSync(path.join(foreign, 'SKILL.md'), 'utf8')).toBe('foreign alpha\n')
  })

  it('takeOverForeign archives the foreign path and lays down the managed link in its place', () => {
    home = mkdtempSync(path.join(tmpdir(), 'aeksm-dtake-'))
    userHome = mkdtempSync(path.join(tmpdir(), 'aeksm-dtake-user-'))
    hubSkill(home, 'alpha')
    const foreign = foreignSkill(userHome, 'alpha')
    const services = createRuntimeServices({ home, userHome, env: {} })

    const result = services.distribute.apply({ to: 'user', skills: ['alpha'], agents: [AGENT], takeOverForeign: true })
    expect(result.entries).toHaveLength(1)
    expect(result.takenOver).toHaveLength(1)
    expect(result.takenOver[0]?.skill).toBe('alpha')
    expect(result.takenOver[0]?.agents).toEqual([AGENT])
    expect(result.takenOver[0]?.runtimePath).toBe(foreign)
    expect(result.takenOver[0]?.previous).toBe('directory')
    // The managed entry now holds the hub copy.
    const linkPath = path.join(userHome, '.dsh', 'skills', 'alpha')
    expect(statSync(linkPath).isSymbolicLink() || statSync(linkPath).isDirectory()).toBe(true)
    expect(readFileSync(path.join(linkPath, 'SKILL.md'), 'utf8')).toBe('# alpha\n')
    // The original foreign content is archived under <tDir>/<ISO-ts>/<safeId(runtimePath)>/
    const tDir = takeoverDir(home, userHome)
    const archivedSlot = latestArchive(tDir)
    expect(archivedSlot).toBeDefined()
    if (archivedSlot !== undefined) {
      const safeRuntime = foreign.replace(/[^A-Za-z0-9._-]+/g, '_')
      expect(readFileSync(path.join(archivedSlot, safeRuntime, 'SKILL.md'), 'utf8')).toBe('foreign alpha\n')
    }
  })

  it('takeOverForeign continues around and distributes the rest of the batch even when one skill is foreign', () => {
    home = mkdtempSync(path.join(tmpdir(), 'aeksm-dtake-'))
    userHome = mkdtempSync(path.join(tmpdir(), 'aeksm-dtake-user-'))
    hubSkill(home, 'alpha')
    hubSkill(home, 'beta')
    foreignSkill(userHome, 'alpha')
    const services = createRuntimeServices({ home, userHome, env: {} })

    const result = services.distribute.apply({ to: 'user', skills: ['alpha', 'beta'], agents: [AGENT], takeOverForeign: true })
    expect(result.takenOver).toHaveLength(1)
    expect(result.takenOver[0]?.skill).toBe('alpha')
    const betaPath = path.join(userHome, '.dsh', 'skills', 'beta')
    expect(existsSync(betaPath)).toBe(true)
    const betaEntry = result.entries.find(entry => entry.skill === 'beta')
    expect(betaEntry?.runtimePath).toBe(betaPath)
    expect(statSync(betaPath).isSymbolicLink() || statSync(betaPath).isDirectory()).toBe(true)
  })

  it('force + takeOverForeign: the foreign path is archived, not just overwritten', () => {
    home = mkdtempSync(path.join(tmpdir(), 'aeksm-dtake-'))
    userHome = mkdtempSync(path.join(tmpdir(), 'aeksm-dtake-user-'))
    hubSkill(home, 'alpha')
    const foreign = foreignSkill(userHome, 'alpha')
    const services = createRuntimeServices({ home, userHome, env: {} })

    const result = services.distribute.apply({ to: 'user', skills: ['alpha'], agents: [AGENT], takeOverForeign: true, force: true })
    expect(result.takenOver).toHaveLength(1)
    expect(result.entries).toHaveLength(1)
    expect(readFileSync(path.join(foreign, 'SKILL.md'), 'utf8')).toBe('# alpha\n')
    const tDir = takeoverDir(home, userHome)
    const archivedSlot = latestArchive(tDir)
    expect(archivedSlot).toBeDefined()
    if (archivedSlot !== undefined) {
      const safeRuntime = foreign.replace(/[^A-Za-z0-9._-]+/g, '_')
      expect(readFileSync(path.join(archivedSlot, safeRuntime, 'SKILL.md'), 'utf8')).toBe('foreign alpha\n')
    }
  })

  it('takeOverForeign is a no-op report when no foreign path exists', () => {
    home = mkdtempSync(path.join(tmpdir(), 'aeksm-dtake-'))
    userHome = mkdtempSync(path.join(tmpdir(), 'aeksm-dtake-user-'))
    hubSkill(home, 'alpha')
    const services = createRuntimeServices({ home, userHome, env: {} })

    const result = services.distribute.apply({ to: 'user', skills: ['alpha'], agents: [AGENT], takeOverForeign: true })
    expect(result.takenOver).toEqual([])
    expect(result.entries).toHaveLength(1)
  })

  it('a foreign SYMLINK is archived with its target recorded in takenOver.previousTarget', () => {
    home = mkdtempSync(path.join(tmpdir(), 'aeksm-dtake-'))
    userHome = mkdtempSync(path.join(tmpdir(), 'aeksm-dtake-user-'))
    hubSkill(home, 'alpha')
    // Create a foreign symlink pointing to a next-slot-era skill.
    const nextSkillDir = path.join(userHome, '.aek-next', 'skill-manager', 'skills', 'alpha')
    mkdirSync(nextSkillDir, { recursive: true })
    writeFileSync(path.join(nextSkillDir, 'SKILL.md'), 'next-slot alpha\n')
    const linkPath = path.join(userHome, '.dsh', 'skills', 'alpha')
    mkdirSync(path.dirname(linkPath), { recursive: true })
    symlinkSync(nextSkillDir, linkPath)

    const services = createRuntimeServices({ home, userHome, env: {} })
    const result = services.distribute.apply({ to: 'user', skills: ['alpha'], agents: [AGENT], takeOverForeign: true })
    expect(result.takenOver).toHaveLength(1)
    expect(result.takenOver[0]?.previous).toBe('symlink')
    expect(result.takenOver[0]?.previousTarget).toBe(nextSkillDir)
    // The new managed entry is in the link's place.
    const newPath = path.join(userHome, '.dsh', 'skills', 'alpha')
    expect(statSync(newPath).isSymbolicLink() || statSync(newPath).isDirectory()).toBe(true)
    expect(readFileSync(path.join(newPath, 'SKILL.md'), 'utf8')).toBe('# alpha\n')
  })
})
