// One-shot drift inspection: bookkeeping entries under the dsh global skills
// dir vs actual disk kind. Reads ~/.aek/current/skill-manager/.skills/distributions.jsonl
// and stats the runtime paths. Read-only.
import { readFileSync, lstatSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'

const home = homedir()
const dshSkills = path.join(home, '.dsh', 'skills')
const index = path.join(home, '.aek', 'current', 'skill-manager', '.skills', 'distributions.jsonl')

const doc = JSON.parse(readFileSync(index, 'utf8').trim().split('\n')[0])
const entries = doc.entries
console.log('kind:', doc.kind, 'targetRoot:', doc.targetRoot, 'total entries:', entries.length)

const stats = new Map()
const examples = new Map()
for (const e of entries) {
  if (path.dirname(e.runtimePath) !== dshSkills) continue
  let kind
  try {
    const st = lstatSync(e.runtimePath)
    kind = st.isSymbolicLink() ? 'symlink' : st.isDirectory() ? 'dir' : 'file'
  } catch { kind = 'absent' }
  const key = `${kind}/${e.mode ?? '?'} nAgents=${e.agents?.length ?? 0}`
  stats.set(key, (stats.get(key) ?? 0) + 1)
  if (!examples.has(key)) examples.set(key, [])
  if (examples.get(key).length < 8) examples.get(key).push({ skill: e.skill, agents: e.agents, appliedAt: e.appliedAt, error: e.error ?? null })
}
for (const [k, v] of stats.entries()) {
  console.log(`\n== ${k} (count ${v}) ==`)
  for (const ex of examples.get(k)) {
    console.log('  ', ex.skill, JSON.stringify(ex.agents), ex.appliedAt, ex.error ? `ERROR ${ex.error.code}` : '')
  }
}
