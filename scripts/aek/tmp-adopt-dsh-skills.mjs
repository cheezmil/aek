// One-off data adoption: the 3 host-leaked skills (aekcdp / aekpuh /
// reverse-engineer-anything) have UNMANAGED (foreign) content in the real DSH
// skills dir (~/.dsh/skills): aekcdp is a user-made symlink to the hub,
// aekpuh is a byte-identical plain-dir copy, rea is absent. The aeksm engine
// refuses to overwrite foreign paths (distribute_foreign_exists), so the
// enable-toggle for the `dsh` agent can never complete for them.
//
// This script backs up the foreign content, clears it, and (re)distributes
// the 3 skills for agent `dsh` through the FIXED engine (catalogEnv de-pin),
// leaving managed entries + symlinks the toggle can flip on/off.
//
// Usage:
//   pnpm exec tsx scripts/aek/tmp-adopt-dsh-skills.mjs          # dry-run (default, zero side effects)
//   pnpm exec tsx scripts/aek/tmp-adopt-dsh-skills.mjs --yes    # apply
//
// Throwaway: delete after the data is adopted (the permanent fix is the
// catalogEnv de-pin in the aek-skill-manager plugin).
import { lstatSync, readlinkSync, rmSync, mkdirSync, renameSync, readFileSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { createRuntimeServices } from '../../packages/aek/coraek-plugins/aek-skill-manager/src/infra/runtime.js'

const yes = process.argv.includes('--yes')

const services = createRuntimeServices({
  // home: undefined → SkillHomeResolver default (AEK_SKILL_MANAGER_HOME || the current slot's skill-manager home)
  catalogEnv: { ...process.env, DSH_HOME: undefined }, // the fix: catalog resolves against the catalog default
})

const skills = ['aekcdp', 'aekpuh', 'reverse-engineer-anything']
const root = services.home.root
const dshDir = services.catalog.resolveGlobalDir('dsh')
console.log('engine home      :', root)
console.log('dsh agent target :', dshDir)
if (!dshDir || !/\/\.dsh\/skills$/.test(dshDir)) {
  console.error('ABORT: dsh target is not the real DSH skills dir — re-check the catalogEnv fix first.')
  process.exit(2)
}

const indexText = readFileSync(join(root, '.skills', 'distributions.jsonl'), 'utf8')
const backupDir = join(dirname(dshDir), `.aeksm-foreign-backup-${new Date().toISOString().replace(/[:.]/g, '-')}`)

const plan = skills.map((skill) => {
  const p = join(dshDir, skill)
  let kind = 'missing'
  let symlinkTarget = null
  try {
    const st = lstatSync(p)
    if (st.isSymbolicLink()) {
      kind = 'symlink'
      try { symlinkTarget = readlinkSync(p) } catch {}
    } else {
      kind = 'dir'
    }
  } catch {}
  const foreign = kind !== 'missing' && !indexText.includes(`"${p}"`)
  return { skill, path: p, kind, foreign, symlinkTarget }
})

console.log('\nplan:')
for (const item of plan) {
  console.log(`  ${item.skill}: existing=${item.kind}${item.symlinkTarget ? ` -> ${item.symlinkTarget}` : ''} foreign=${item.foreign}`)
}
if (!yes) {
  console.log('\ndry-run: pass --yes to back up the foreign content, clear it, and distribute.')
  process.exit(0)
}

// 1. Back up + clear every FOREIGN path (managed ones are left alone; the
//    distribute below merges them).
const toClear = plan.filter(item => item.foreign)
if (toClear.length > 0) {
  mkdirSync(backupDir, { recursive: true })
  const manifest = []
  for (const item of toClear) {
    if (item.kind === 'symlink') {
      writeFileSync(join(backupDir, `${item.skill}.symlink.json`), JSON.stringify({ target: item.symlinkTarget }, null, 2) + '\n')
      rmSync(item.path)
    } else {
      renameSync(item.path, join(backupDir, item.skill))
    }
    manifest.push(`${item.kind}:${item.skill}`)
  }
  writeFileSync(join(backupDir, 'manifest.json'), JSON.stringify({ backedUp: manifest, at: new Date().toISOString() }, null, 2) + '\n')
  console.log('foreign content backed up at:', backupDir, `(${manifest.join(', ')})`)
} else {
  console.log('no foreign content to back up.')
}

// 2. Distribute through the fixed engine (foreign paths are cleared now, so no force is needed).
//    `apply` is the single-request wrapper: it THROWS on failure and returns
//    the one ApplyOutcome result `{ target, mode, agents, entries }`.
const result = services.distribute.apply({
  to: 'user',
  skills,
  agents: ['dsh'],
  mode: 'auto',
})
for (const entry of result.entries) {
  console.log('placed:', entry.runtimePath, `(${entry.mode})`)
}

// 3. Verify on disk.
for (const item of plan) {
  let st = 'absent'
  try {
    const l = lstatSync(item.path)
    st = l.isSymbolicLink() ? `symlink -> ${readlinkSync(item.path)}` : 'dir'
  } catch {}
  console.log(`verify ${item.skill}:`, st)
}
if (failed > 0) {
  console.error(`\n${failed} skill(s) failed; foreign content is safe in the backup dir — restore by moving it back.`)
  process.exit(1)
}
console.log('\nadoption complete: toggles for agent dsh now flip managed symlinks in the real DSH skills dir.')
