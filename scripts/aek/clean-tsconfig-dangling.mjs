#!/usr/bin/env node
// clean-tsconfig-dangling — strip `references` entries in tsconfig*.json that point
// at paths no longer on disk (deleted package dirs, deleted tsconfig files).
//
// Default (no flag): read-only — report every dangling reference, change nothing.
// --yes: apply line-level removals (no whole-file re-serialization), then re-verify
// each touched file still parses as JSONC.
//
// Matching rule (mirrors tsc -b resolution):
//   entry value ends in .json -> the FILE must exist
//   otherwise (directory)     -> <dir>/tsconfig.json must exist
// Paths are relative to the tsconfig file's own directory.

import { readFileSync, readdirSync, lstatSync, existsSync, writeFileSync } from 'node:fs'
import { join, relative, resolve, dirname } from 'node:path'
import process from 'node:process'

const ROOT = resolve(process.cwd())
const APPLY = process.argv.includes('--yes')
const DBG = process.argv.indexOf('--debug')
if (DBG >= 0) {
  const f = process.argv[DBG + 1]
  const text = readFileSync(f, 'utf8')
  const r = scrubReferences(text, dirname(f), f)
  if (!r) { console.log('nothing to remove') }
  else {
    console.log('removed:', r.removed.join(' '))
    process.stdout.write(r.text)
    console.log('\n--- JSONC check:', jsoncOk(r.text) ? 'OK' : 'FAIL')
    try { JSON.parse(r.text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\n)\s*\/\/.*$/gm, '$1')) }
    catch (e) { console.log('parse error:', e.message) }
  }
  process.exit(0)
}

const SKIP_DIRS = new Set(['node_modules', 'lib', 'dist', 'coverage', '.git'])

function findTsconfigs() {
  const out = []
  const walk = (dir, depth) => {
    if (depth > 12) return
    for (const e of readdirSync(dir)) {
      if (SKIP_DIRS.has(e)) continue
      const p = join(dir, e)
      const st = lstatSync(p)
      if (st.isDirectory()) {
        walk(p, depth + 1)
      } else if (/^tsconfig.*\.json$/.test(e)) {
        out.push(p)
      }
    }
  }
  walk(ROOT, 0)
  return out
}

/** target valid for tsc -b? */
function refValid(fileDir, target) {
  const abs = resolve(fileDir, target)
  if (target.endsWith('.json')) return existsSync(abs)
  return existsSync(join(abs, 'tsconfig.json'))
}

/**
 * Remove the references array entries whose "path" value is dangling.
 * Line-level: handles both `{ "path": "x" }` single-line and
 * `{ \n "path": "x"\n }` multi-line forms. Returns { text, removed[] } or null if none.
 */
function scrubReferences(text, fileDir, targetDir) {
  const lines = text.split('\n')
  const out = []
  let removed = []
  let inRefs = 0
  let refsStart = -1
  // track references array by bracket counting on the "references" key
  for (let i = 0; i < lines.length; i++) {
    const L = lines[i]
    const mKey = L.match(/"references"\s*:\s*\[/)
    if (mKey && inRefs === 0) {
      inRefs = 1
      refsStart = i
      out.push(L)
      continue
    }
    if (inRefs > 0) {
      // count brackets within the region
      const opens = (L.match(/\{/g) || []).length + (L.match(/\[/g) || []).length
      const closes = (L.match(/\}/g) || []).length + (L.match(/\]/g) || []).length
      // detect a single-line entry: { "path": "..." }
      const mSingle = L.match(/^\s*\{\s*"path"\s*:\s*"([^"]+)"\s*\}\s*,?\s*$/)
      if (mSingle) {
        const target = mSingle[1]
        const m2 = L.match(/\{\s*"path"\s*:\s*"([^"]+)"\s*\}/)
        if (m2 && !refValid(fileDir, m2[1])) {
          removed.push(m2[1])
          // drop trailing comma of previous kept line
          if (out.length) {
            const prev = out[out.length - 1]
            const pm = prev.match(/^\s*\{\s*"path"\s*:\s*"([^"]+)"\s*\}\s*,?\s*$/)
            if (pm && refValid(fileDir, pm[1])) out[out.length - 1] = prev.replace(/\},\s*$/, '},')
          }
          inRefs += opens - closes // a single-line entry is balanced; keep count
          continue
        }
      }
      // multi-line block: line i is `{` and a few lines later "path": "x"
      const mBlock = L.match(/^\s*\{\s*$/)
      if (mBlock && inRefs > 0) {
        // look ahead for the path line (within 3 lines)
        let pathVal = null
        let blockLines = 0
        for (let j = i + 1; j < Math.min(i + 4, lines.length); j++) {
          const mj = lines[j].match(/^\s*"path"\s*:\s*"([^"]+)"\s*,?\s*$/)
          if (mj) { pathVal = mj[1]; blockLines = j - i; break }
        }
        if (pathVal !== null && !refValid(fileDir, pathVal)) {
          removed.push(pathVal)
          // remove the `{`, the path line, and the closing `},`/`}` line
          // find closing line: i+blockLines+? — the line after path with `}`
          let closeAt = -1
          for (let j = i + 1; j < Math.min(i + 6, lines.length); j++) {
            if (lines[j].match(/^\s*\}\s*,?\s*$/)) { closeAt = j; break }
          }
          if (closeAt === -1) closeAt = i + 1
          // drop trailing comma of previous kept line
          if (out.length) out[out.length - 1] = out[out.length - 1].replace(/,\s*$/, '')
          i = closeAt
          continue
        }
      }
      out.push(L)
      inRefs += opens - closes
      if (inRefs <= 0 && i > refsStart) { inRefs = 0; refsStart = -1 }
    } else {
      out.push(L)
    }
  }
  if (!removed.length) return null
  let text2 = out.join('\n')
  // fixups: re-comma previous entry if it lost its comma and more entries follow
  text2 = text2.replace(/(\{\s*"path"\s*:\s*"[^"]+"\s*\})\n(\s*(?:\{|\[))/g, (s, a, b) => a + ',' + '\n' + b)
  // multi-line entries: bare `}` line followed by a `{` line needs its comma back
  text2 = text2.replace(/^(\s*\})\n(\s*\{)/gm, (s, a, b) => a + ',' + '\n' + b)
  // trailing comma before ']'
  text2 = text2.replace(/(\},)\s*\n([ \t]*\])/g, (s, a, b) => a.replace(/,$/, '') + '\n' + b)
  return { text: text2, removed }
}

/** parse as JSONC (strip // line + /* block comments) to verify */
function jsoncOk(text) {
  const stripped = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\n)\s*\/\/.*$/gm, '$1')
  try { JSON.parse(stripped); return true } catch { return false }
}

const files = findTsconfigs()
let changed = 0
let totalRemoved = 0
const report = []
for (const f of files) {
  const text = readFileSync(f, 'utf8')
  const r = scrubReferences(text, dirname(f), f)
  if (!r) continue
  totalRemoved += r.removed.length
  report.push(`  ${relative(ROOT, f)}  (-${r.removed.length}) ${r.removed.join(' ')}`)
  if (!APPLY) continue
  if (!jsoncOk(r.text)) {
    console.error(`REFUSED: ${f} would no longer parse as JSONC — leaving untouched`)
    continue
  }
  writeFileSync(f, r.text)
  changed++
}
console.log(`${APPLY ? 'APPLIED' : 'PLAN'}: ${report.length} file(s), ${totalRemoved} dangling reference(s) removed`)
for (const line of report) console.log(line)
if (APPLY) {
  // re-validate every touched file
  let bad = 0
  for (const f of report.map(l => l.split('  ')[1])) {
    const text = readFileSync(join(ROOT, f), 'utf8')
    if (!jsoncOk(text)) { console.error(`INVALID AFTER WRITE: ${f}`); bad++ }
  }
  console.log(bad ? `FAIL: ${bad} file(s) invalid` : 'all written files JSONC-valid')
  process.exitCode = bad ? 1 : 0
}
