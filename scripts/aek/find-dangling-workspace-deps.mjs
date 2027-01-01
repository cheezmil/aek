// Read-only: find every package.json in the repo (excluding node_modules/lib/dist)
// whose deps/dev/peer/optional deps point at `workspace:` names that no longer
// exist on disk (r5e cascade). No side effects.
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs'
import { join, relative, dirname } from 'node:path'

const root = process.cwd()
const SKIP = new Set(['node_modules', '.git', 'lib', 'dist', 'out'])

// pass 1: present workspace package names (every package.json on disk)
const present = new Set()
const allPkgDirs = []
function walk(dir) {
  let entries
  try { entries = readdirSync(dir) } catch { return }
  for (const entry of entries) {
    if (SKIP.has(entry)) continue
    const p = join(dir, entry)
    let st
    try { st = statSync(p) } catch { continue }
    if (st.isDirectory()) walk(p)
    else if (entry === 'package.json') {
      allPkgDirs.push(dirname(p))
      try {
        const name = JSON.parse(readFileSync(p, 'utf8')).name
        if (name) present.add(name)
      } catch {}
    }
  }
}
for (const top of ['packages', 'apps', 'native', 'vendor', 'python']) {
  if (existsSync(join(root, top))) walk(join(root, top))
}
present.delete(undefined)

// pass 2: dangling workspace deps
const dangling = new Map()
for (const dir of allPkgDirs) {
  let pj
  try { pj = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) } catch { continue }
  const hits = []
  for (const sect of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
    for (const [dn, dv] of Object.entries(pj[sect] ?? {})) {
      if (String(dv).includes('workspace:') && !present.has(dn)) hits.push(`${dn} (${sect})`)
    }
  }
  if (hits.length) dangling.set(relative(root, dir), hits)
}
console.log(`present workspace pkgs: ${present.size}`)
console.log(`files with dangling workspace deps: ${dangling.size}`)
for (const [k, v] of [...dangling].sort()) {
  console.log(`\n${k}:`)
  for (const h of v) console.log('   ', h)
}
