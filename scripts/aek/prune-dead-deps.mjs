#!/usr/bin/env node
/**
 * prune-dead-deps.mjs — drop `workspace:*` dependency lines that name packages
 * deleted this round from every surviving package.json (line-level surgery,
 * JSON-validated, idempotent).
 *
 * The dead set = /tmp/final-keep.json `del` minus /tmp/must-keep.json
 * `mustKeep` (the 17 value-imported packages that stay on disk).
 *
 * Usage: node scripts/aek/prune-dead-deps.mjs [--dry]
 *   default = apply. --dry = report only.
 */
import { readdirSync, readFileSync, writeFileSync, lstatSync } from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(new URL('..', import.meta.url).pathname, '..')
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const dead = new Set(
  require('/tmp/final-keep.json').del.filter((n) => !new Set(require('/tmp/must-keep.json').mustKeep).has(n)),
)
const dry = process.argv.includes('--dry')
const SKIP = new Set(['node_modules', 'dist', 'lib', 'coverage', '.git'])

const names = [...dead]
const rx = new RegExp(`^(\\s+)"(${names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})"\\s*:\\s*"workspace:\\*"\\s*,?\\s*$`)

let files = 0
let lines = 0
const walked = (d) => {
  for (const f of readdirSync(d)) {
    const p = path.join(d, f)
    let st
    try { st = lstatSync(p) } catch { continue }
    if (st.isDirectory()) { if (f === 'package.json' || SKIP.has(f)) continue; walked(p) }
    else if (f === 'package.json') {
      const raw = readFileSync(p, 'utf8').split('\n')
      const out = []
      let cut = 0
      for (let i = 0; i < raw.length; i++) {
        if (rx.test(raw[i])) {
          cut++
          const prev = out.length ? out[out.length - 1] : null
          let nextJmp = -1
          for (let k = i + 1; k < raw.length; k++) { if (raw[k].trim() !== '') { nextJmp = k; break } }
          if (prev && /,\s*$/.test(prev) && nextJmp >= 0 && /^\s*[}\])]/.test(raw[nextJmp])) out[out.length - 1] = prev.replace(/,\s*$/, '')
          continue
        }
        out.push(raw[i])
      }
      if (cut) {
        const nt = out.join('\n')
        JSON.parse(nt) // throws if the surgery broke JSON
        if (dry) console.log(`[dry] ${path.relative(ROOT, p)}: ${cut} line(s)`)
        else { writeFileSync(p, nt); files++; lines += cut }
      }
    }
  }
}
walked(path.join(ROOT, 'packages'))
walked(path.join(ROOT, 'python'))
console.log(`${dry ? '[dry] ' : ''}files pruned: ${files}, lines: ${lines}`)
