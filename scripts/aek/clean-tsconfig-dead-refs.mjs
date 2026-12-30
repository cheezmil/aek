#!/usr/bin/env node
/**
 * clean-tsconfig-dead-refs.mjs — drop `references` objects whose target
 * directory no longer exists on disk, from every repo tsconfig*.json.
 * JSONC-safe: line-level surgery (comments survive), each rewrite is
 * re-validated with ts.readConfigFile before it is written.
 * Usage: node scripts/aek/clean-tsconfig-dead-refs.mjs [--dry]
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'

const re_escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const ROOT = path.resolve(path.join(import.meta.dirname, '..', '..')) // aek/scripts/aek -> aek
const dry = process.argv.includes('--dry')

const targets = new Set(['tsconfig.json', 'tsconfig.host.json', 'tsconfig.client.json'])
import { readdirSync } from 'node:fs'
for (const t of readdirSync(ROOT)) if (/^tsconfig.*\.json$/.test(t)) targets.add(t)
// per-app tsconfigs (apps/<name>/tsconfig.json) carry multi-line reference objects too
const appsDir = path.join(ROOT, 'apps')
if (existsSync(appsDir)) for (const app of readdirSync(appsDir)) {
  const t = path.join(appsDir, app, 'tsconfig.json')
  if (existsSync(t)) targets.add(path.relative(ROOT, t))
}

let totalRemoved = 0
for (const rel of [...targets].sort()) {
  const p = path.join(ROOT, rel)
  const before = ts.readConfigFile(p, (f) => readFileSync(f, 'utf8'))
  if (before.error) { console.log(`skip ${rel}: unreadable`, ts.flattenDiagnosticMessageText(before.error.messageText, '\n')); continue }
  const refs = before.config?.references
  if (!Array.isArray(refs)) { console.log(`ok ${rel}: no references array`); continue }

  // which reference targets are dead on disk
  const deadNames = refs
    .map((r) => (typeof r === 'string' ? r : r.path))
    .filter(Boolean)
    .filter((name) => {
      const d = path.resolve(ROOT, path.dirname(rel), name)
      return !existsSync(path.join(d, 'tsconfig.json')) && !existsSync(d)
    })
  if (!deadNames.length) { console.log(`ok ${rel}: ${refs.length} refs all present`); continue }

  // text-level removal: single-line `{ "path": "X" }` objects and multi-line objects,
  // plus bare string entries — all limited to reference names that are dead on disk
  const text = readFileSync(p, 'utf8')
  let nt = text
  let cut = 0
  for (const name of deadNames) {
    const single = new RegExp('[ \\t]*\\{[ \\t]*"path":[ \\t]*"' + re_escape(name) + '"[ \\t]*\\}[ \\t]*,[ \\t]*\\n')
    const multi = new RegExp('[ \\t]*\\{[ \\t]*\\n[ \\t]*"path":[ \\t]*"' + re_escape(name) + '"[ \\t]*\\n[ \\t]*\\},?[ \\t]*\\n')
    const bare = new RegExp('[ \\t]*"' + re_escape(name) + '"[ \\t]*,[ \\t]*\\n')
    for (const re of [single, multi, bare]) {
      const replaced = nt.replace(re, '')
      if (replaced !== nt) { nt = replaced; cut++; break }
    }
  }
  nt = nt.replace(/([^\s,]),(\s*[\]}])/g, '$1$2') // trailing commas left behind by object removal
  const after = ts.readConfigFile(p, () => nt)
  if (after.error) { console.log(`ABORT ${rel}: rewritten text invalid:`, ts.flattenDiagnosticMessageText(after.error.messageText, '\n')); continue }
  if (dry) { console.log(`[dry] ${rel}: would remove ${cut} dead ref(s): ${deadNames.join(', ')}`); continue }
  writeFileSync(p, nt)
  totalRemoved += cut
  console.log(`clean: ${rel}: removed ${cut} dead ref(s)`)
}
console.log(dry ? '[dry] nothing written' : `done: ${totalRemoved} refs removed`)
