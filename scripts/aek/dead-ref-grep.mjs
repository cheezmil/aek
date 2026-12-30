#!/usr/bin/env node
/**
 * Dead-ref grep for the r4 delete-75 set: find any LIVE source reference to a
 * deleted package name. A reference is an exact npm name (not a longer package
 * that merely contains it as a prefix), so the pattern uses a negative
 * lookahead: the name must NOT be followed by another name char (a-z0-9-).
 * Excludes node_modules, lib (build output), tests/spec/e2e, .d.ts, and the
 * dsh governance-layer paths that legitimately still mention deleted names in
 * docs/fixtures.
 */
import { readFileSync } from 'node:fs'
import { execSync } from 'node:child_process'

const namesFile = process.argv[2]
const root = process.argv[3]
const names = readFileSync(namesFile, 'utf8').trim().split('\n').filter(Boolean)

// Alternation of exact names, each guarded so a longer package prefixing it
// (e.g. dsh-agent-preset-registry) does not false-match.
const alts = names.map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
const pcre = `@deepseek-ai/(?:${alts})(?![a-z0-9-])`

// Collect live .ts/.tsx/.json5/.mts/.cts source files, excluding the noise.
const files = execSync(
  `git ls-files 'packages/**' 'apps/**' 'scripts/**' 'docs/**' | grep -E '\\.(ts|tsx|json5|mts|cts)$'`,
  { cwd: root, maxBuffer: 1 << 28 },
).toString().trim().split('\n').filter(Boolean)

const SKIP_RE = /node_modules|\/lib\/|\.d\.ts$|\/tests?\/|\.spec\.|\.e2e\.|test-support|\/fixtures?\/|\/__fixtures__/
const HITS = []
for (const f of files) {
  if (SKIP_RE.test(f)) continue
  let text
  try { text = readFileSync(`${root}/${f}`, 'utf8') } catch { continue }
  const re = new RegExp(pcre, 'g')
  let m
  const lineRe = new RegExp(pcre, 'g')
  const lines = text.split('\n')
  lines.forEach((line, i) => {
    lineRe.lastIndex = 0
    if (lineRe.test(line)) HITS.push(`${f}:${i + 1}: ${line.trim()}`)
  })
}
console.log(`names: ${names.length}  files scanned: ${files.length}`)
if (HITS.length === 0) {
  console.log('DEAD-REF GREP: 0 live references to the 75 deleted names — CLEAN')
} else {
  console.log(`DEAD-REF GREP: ${HITS.length} live reference(s) — must triage:`)
  for (const h of HITS.slice(0, 80)) console.log('  ' + h)
  process.exitCode = 1
}
