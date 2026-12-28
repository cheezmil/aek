/**
 * Fail-closed frontmatter gate (2026-12-29 macos-launchd-diagnose incident):
 * an unquoted plain scalar containing ':' (e.g. `description: … Bootstrap
 * failed: 5: …`) made YAML.parse throw BLOCK_AS_IMPLICIT_KEY, and that ONE
 * file took down whole-library read paths — the cost ledger and doctor (which
 * the skills-library overview embeds) both threw, 502'ing the entire UI.
 *
 * This spec pins the incident's three defenses:
 *   1. `checkSkillFrontmatter` — the shared parseability checker with a
 *      FILE-line pointer (import/adopt reject + `aeksm check` gate consume it);
 *   2. the cost ledger degrades the entry to an error row instead of throwing;
 *   3. `doctor.check()` stays readable so the overview never 502s again.
 *
 * @module aek-skill-manager/tests/frontmatterGate.spec
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkSkillFrontmatter } from '../src/shared/validation.js'
import { createRuntimeServices, type RuntimeServices } from '../src/infra/runtime.js'

const DSH = 'dsh'

/** The incident payload: unquoted scalar with an embedded `: 5:`. */
const BROKEN_SKILL_MD = ['---', 'name: broken', 'description: 诊断与修复 LaunchAgent。当出现「Bootstrap failed: 5: Input/output error」时使用。', '---', '# broken\n'].join('\n')

describe('checkSkillFrontmatter (shared parseability check)', () => {
  it('accepts parseable frontmatter and extracts the metadata', () => {
    const text = ['---', 'name: demo', 'description: "demo, quoted: safe"', '---', '# demo\n'].join('\n')
    const check = checkSkillFrontmatter(text)
    expect(check.ok).toBe(true)
    if (!check.ok) return
    expect(check.metadata.name).toBe('demo')
    expect(check.metadata.description).toBe('demo, quoted: safe')
  })

  it('accepts a SKILL.md without any frontmatter (empty metadata, not an error)', () => {
    const check = checkSkillFrontmatter('# demo\nbody\n')
    expect(check.ok).toBe(true)
    if (check.ok) expect(check.metadata).toEqual({})
  })

  it('points at the offending FILE line when a plain scalar contains ":" (the incident payload)', () => {
    const check = checkSkillFrontmatter(BROKEN_SKILL_MD)
    expect(check.ok).toBe(false)
    if (check.ok) return
    // File layout: 1 `---`, 2 name, 3 description — the parser sees the
    // frontmatter text starting after line 1, so fileLine = parser line + 1.
    expect(check.fileLine).toBe(3)
    expect(check.message).toContain('Nested mappings are not allowed in compact mappings')
  })

  it('an unsafe frontmatter name fails closed at the name line', () => {
    const text = ['---', 'name: ../evil', 'description: x', '---', '# x\n'].join('\n')
    const check = checkSkillFrontmatter(text)
    expect(check.ok).toBe(false)
    if (check.ok) return
    expect(check.fileLine).toBe(2)
  })
})

describe('an unparseable SKILL.md no longer takes down the library read paths', () => {
  let home: string
  let userHome: string
  let services: RuntimeServices

  function setup() {
    home = mkTmp('aeksm-fmgate-')
    userHome = mkTmp('aeksm-fmgate-user-')
    const dir = path.join(home, 'skills', 'broken')
    mkdirSync(dir, { recursive: true })
    writeFileSync(path.join(dir, 'SKILL.md'), BROKEN_SKILL_MD)
    services = createRuntimeServices({ home, userHome, env: {} })
    services.registry.ensureEntries([{ skill: 'broken', patch: {} }])
    services.distribute.apply({ to: 'user', skills: ['broken'], agents: [DSH], mode: 'auto' })
  }

  it('the cost ledger degrades the entry to an error row with the line pointer, instead of throwing', () => {
    setup()
    const ledger = services.cost.ledger(0)
    const error = ledger.errors.find(item => item.skill === 'broken')
    expect(error).toBeDefined()
    expect(error?.reason).toContain('frontmatter unparseable at line 3')
  })

  it('doctor.check() stays readable (the overview path that returned 502 in the incident)', () => {
    setup()
    const report = services.doctor.check()
    expect(Array.isArray(report.warnings)).toBe(true)
    // The ledger's degraded row must not surface as a thrown exception;
    // doctor stays a report.
    expect(report).toBeDefined()
  })
})

function mkTmp(prefix: string): string {
  const dir = path.join(tmpdir(), prefix + Date.now() + Math.random().toString(36).slice(2))
  mkdirSync(dir, { recursive: true })
  return dir
}
