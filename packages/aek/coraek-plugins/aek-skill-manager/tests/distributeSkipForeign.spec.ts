/**
 * Engine spec for the distribute foreign-path policy (the 启用开关 fix):
 * a same-name skill already living in an agent's global dir UNMANAGED by the
 * hub (`distribute_foreign_exists`) used to abort the WHOLE write — the UI
 * toggle distributed to every detected agent, so one foreign skill anywhere
 * made every toggle look like it did nothing. `skipForeign` reports the
 * foreign path in the result's `skipped` list and continues around it
 * instead; `force` (when also set) still overwrites.
 *
 * @module aek-skill-manager/tests/distributeSkipForeign.spec
 */
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, statSync } from 'node:fs'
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

describe('distribute skipForeign (foreign same-name paths)', () => {
  let home: string
  let userHome: string

  it('still refuses (strict default) when a foreign same-name skill exists, leaving it untouched', () => {
    home = mkdtempSync(path.join(tmpdir(), 'aeksm-dskip-'))
    userHome = mkdtempSync(path.join(tmpdir(), 'aeksm-dskip-user-'))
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

  it('skipForeign reports the foreign path in `skipped` and lays down nothing for it', () => {
    home = mkdtempSync(path.join(tmpdir(), 'aeksm-dskip-'))
    userHome = mkdtempSync(path.join(tmpdir(), 'aeksm-dskip-user-'))
    hubSkill(home, 'alpha')
    const foreign = foreignSkill(userHome, 'alpha')
    const services = createRuntimeServices({ home, userHome, env: {} })

    const result = services.distribute.apply({ to: 'user', skills: ['alpha'], agents: [AGENT], skipForeign: true })
    expect(result.entries).toEqual([])
    expect(result.skipped).toEqual([
      { skill: 'alpha', agents: [AGENT], runtimePath: foreign },
    ])
    // The foreign skill is byte-identical after the write.
    expect(readFileSync(path.join(foreign, 'SKILL.md'), 'utf8')).toBe('foreign alpha\n')
  })

  it('skipForeign continues around the foreign skill and distributes the rest of the batch', () => {
    home = mkdtempSync(path.join(tmpdir(), 'aeksm-dskip-'))
    userHome = mkdtempSync(path.join(tmpdir(), 'aeksm-dskip-user-'))
    hubSkill(home, 'alpha')
    hubSkill(home, 'beta')
    const foreignAlpha = foreignSkill(userHome, 'alpha')
    const services = createRuntimeServices({ home, userHome, env: {} })

    const result = services.distribute.apply({ to: 'user', skills: ['alpha', 'beta'], agents: [AGENT], skipForeign: true })
    expect(result.skipped).toHaveLength(1)
    expect(result.skipped[0]?.skill).toBe('alpha')
    const betaPath = path.join(userHome, '.dsh', 'skills', 'beta')
    expect(existsSync(betaPath)).toBe(true)
    const betaEntry = result.entries.find(entry => entry.skill === 'beta')
    expect(betaEntry?.runtimePath).toBe(betaPath)
    // beta may be a symlink or a copy (auto mode); either way it resolves.
    expect(statSync(betaPath).isSymbolicLink() || statSync(betaPath).isDirectory()).toBe(true)
    expect(readFileSync(path.join(foreignAlpha, 'SKILL.md'), 'utf8')).toBe('foreign alpha\n')
  })

  it('force + skipForeign still overwrites the foreign path (force wins)', () => {
    home = mkdtempSync(path.join(tmpdir(), 'aeksm-dskip-'))
    userHome = mkdtempSync(path.join(tmpdir(), 'aeksm-dskip-user-'))
    hubSkill(home, 'alpha')
    const foreign = foreignSkill(userHome, 'alpha')
    const services = createRuntimeServices({ home, userHome, env: {} })

    const result = services.distribute.apply({ to: 'user', skills: ['alpha'], agents: [AGENT], skipForeign: true, force: true })
    expect(result.skipped).toEqual([])
    expect(result.entries).toHaveLength(1)
    expect(result.entries[0]?.skill).toBe('alpha')
    // The hub copy replaced the foreign one.
    expect(readFileSync(path.join(foreign, 'SKILL.md'), 'utf8')).toBe('# alpha\n')
  })

  it('skipForeign is a no-op report when no foreign path exists', () => {
    home = mkdtempSync(path.join(tmpdir(), 'aeksm-dskip-'))
    userHome = mkdtempSync(path.join(tmpdir(), 'aeksm-dskip-user-'))
    hubSkill(home, 'alpha')
    const services = createRuntimeServices({ home, userHome, env: {} })

    const result = services.distribute.apply({ to: 'user', skills: ['alpha'], agents: [AGENT], skipForeign: true })
    expect(result.skipped).toEqual([])
    expect(result.entries).toHaveLength(1)
  })
})
