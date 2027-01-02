#!/usr/bin/env node
// clean-category-readme-dead-rows.mjs — prune dead package table rows from
// packages/<category>/README.md and README.zh.md (and any leaf README*.md that
// links into a category table).
//
// A table row is dead when one of its package link targets no longer exists on
// disk, e.g. after a slim round removed the package:
//   | [`crypto/`](crypto/README.md) | ... |         (packages/util/crypto/ missing)
//   | [`base/`](../bundle/base/README.md) | ... |  (cross-category target missing)
// zh twins link README.zh.md; each language file is checked independently, so
// en/zh pruning stays row-for-row symmetric.
//
// Usage (AGENTS.md §6: no-arg form is read-only, zero side effects):
//   node scripts/aek/clean-category-readme-dead-rows.mjs           # dry-run: list rows to drop
//   node scripts/aek/clean-category-readme-dead-rows.mjs --yes    # apply + re-verify (exits 1 on leftovers)
// Non-table prose links to missing READMEs are REPORTED only, never edited.
// README.i18n.json5 files are content-hash tables of the upstream doc layer and are never touched.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const yes = process.argv.includes('--yes')
const root = process.cwd()

const readmeFiles = []
for (const cat of readdirSync(path.join(root, 'packages'), { withFileTypes: true }).filter((d) => d.isDirectory())) {
  for (const name of readdirSync(path.join(root, 'packages', cat.name))) {
    if (name === 'README.md' || name === 'README.zh.md') readmeFiles.push({ cat: cat.name, file: path.join(root, 'packages', cat.name, name) })
  }
}

const LINK = /\]\(([^)]+)\)/g
const isReadmeLink = (l) => /README(\.zh)?\.md$/.test(l)

let deadRows = 0
let proseHits = 0
for (const { cat, file } of readmeFiles) {
  const catDir = path.dirname(file)
  const lines = readFileSync(file, 'utf8').split('\n')
  const drop = new Set()
  const prose = []
  lines.forEach((line, i) => {
    const links = [...line.matchAll(LINK)].map((m) => m[1]).filter(isReadmeLink)
    if (links.length === 0) return
    const dead = links.some((l) => !existsSync(path.resolve(catDir, l)))
    if (!dead) return
    if (/^\s*\|/.test(line)) drop.add(i)
    else prose.push({ n: i + 1, text: line.trim() })
  })
  if (drop.size > 0) {
    if (yes) {
      writeFileSync(file, lines.filter((_, i) => !drop.has(i)).join('\n'))
      console.log(`pruned ${drop.size} dead table row(s): ${path.relative(root, file)}`)
    } else {
      for (const i of [...drop].sort((a, b) => a - b)) console.log(`would prune ${path.relative(root, file)}:${i + 1}\n  ${lines[i].slice(0, 90)}`)
    }
    deadRows += drop.size
  }
  for (const p of prose) {
    proseHits++
    console.log(`PROSE (report only, not edited) ${path.relative(root, file)}:${p.n}\n  ${p.text}`)
  }
}

if (yes && deadRows > 0) {
  // re-verify: no dead table row may remain after the apply
  let leftovers = 0
  for (const { cat, file } of readmeFiles) {
    const catDir = path.dirname(file)
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      const links = [...line.matchAll(LINK)].map((m) => m[1]).filter(isReadmeLink)
      if (links.some((l) => !existsSync(path.resolve(catDir, l))) && /^\s*\|/.test(line)) leftovers++
    }
  }
  if (leftovers > 0) {
    console.error(`FAILED re-verify: ${leftovers} dead table row(s) remain`)
    process.exit(1)
  }
  console.log(`re-verify OK: 0 dead table rows remain (${deadRows} pruned)`)
} else if (!yes) {
  console.log(`dry-run complete: ${deadRows} dead table row(s) to drop, ${proseHits} prose hit(s) reported (add --yes to apply)`)
}
