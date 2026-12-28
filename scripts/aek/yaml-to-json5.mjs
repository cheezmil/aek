#!/usr/bin/env node
/**
 * yaml-to-json5.mjs — bulk-convert AEK's own YAML config files to JSON5.
 *
 * Background (2026-12-22, user directive m00001): "检查aek的所有配置，yml都
 * 改成使用json5，不再使用yml和yaml。" Every aek-owned config file (cordis /
 * snapshot / i18n-record / manifest fixtures) is re-emitted as JSON5:
 *
 *   - `!!js <expr>` scalars (js-yaml `tag:yaml.org,2002:js`) become plain
 *     `{ "__jsExpr": "<expr>" }` objects — byte-identical to what the loader's
 *     `!!js` construct produced, so `isJsExpr` / `evaluate` need no changes.
 *   - Everything else round-trips through `JSON.stringify(value, null, 2)`.
 *   - `.yml` / `.yaml` files are renamed to `.json5` (via `git mv` when the
 *     file is tracked, plain rename otherwise).
 *
 * OUT OF SCOPE (tool-owned — the tool mandates the YAML format):
 *   pnpm-lock.yaml, pnpm-workspace.yaml, lefthook.yml, .gitlab-ci.yml,
 *   .github/workflows/*.yml, and build artifacts under `dist/`.
 *
 * Usage:
 *   node scripts/aek/yaml-to-json5.mjs            # dry-run: list + validate, no writes
 *   node scripts/aek/yaml-to-json5.mjs --yes      # convert + rename
 *   node scripts/aek/yaml-to-json5.mjs --only <substr>   # filter by path substring
 */

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = join(dirname(HERE), '..')
const YES = process.argv.includes('--yes')
const ONLY_ARG = process.argv.indexOf('--only')
const ONLY = ONLY_ARG !== -1 ? process.argv[ONLY_ARG + 1] : undefined

// js-yaml ships as a workspace dependency (vendor/include → node_modules).
// Resolve it from the repo root so the script runs on a global clone without
// a package-local install. CJS `require` keeps this shell-free and dependency-
// free on this script's own side.
const requireRoot = createRequire(join(REPO_ROOT, 'package.json'))
const yaml = requireRoot('js-yaml')

// `!!js` scalar → `{ __jsExpr }` object, matching the loader's construct.
const JS_EXPR_TYPE = new yaml.Type('tag:yaml.org,2002:js', {
  kind: 'scalar',
  resolve: (data) => data,
  construct: (data) => ({ __jsExpr: data }),
  predicate: (data) => data !== null && typeof data === 'object' && '__jsExpr' in data,
  represent: (data) => data.__jsExpr,
})
const ENTRY_SCHEMA = yaml.JSON_SCHEMA.extend([JS_EXPR_TYPE])

// Topological walk that prunes build/output trees and the tool-owned files.
function collect(root, out) {
  const prune = new Set(['node_modules', 'dist', 'lib', '.git', 'build', 'coverage', 'out', '.turbo'])
  const skipNames = new Set([
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    'lefthook.yml',
    '.gitlab-ci.yml',
    'electron.yml',
  ])
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (prune.has(entry.name)) continue
        walk(join(dir, entry.name))
        continue
      }
      if (!/\.(yml|yaml)$/u.test(entry.name)) continue
      const absolute = join(dir, entry.name)
      const rel = relative(REPO_ROOT, absolute).split(join()).join('/')
      if (rel.startsWith('.github/')) continue
      if (skipNames.has(entry.name)) continue
      if (ONLY !== undefined && !rel.includes(ONLY)) continue
      out.push(absolute)
    }
  }
  walk(root)
  out.sort()
  return out
}

function toJson5Text(parsed, originalText) {
  if (parsed === null || parsed === undefined) {
    // Empty document: keep the file, emit an empty entry list only when the
    // source was already an explicit empty list; otherwise a JSON null.
    return /^\s*\[\]\s*$/u.test(originalText) ? '[]\n' : 'null\n'
  }
  return `${JSON.stringify(parsed, null, 2)}\n`
}

function gitMv(from, to) {
  try {
    execFileSync('git', ['mv', from, to], { cwd: REPO_ROOT, stdio: 'pipe' })
    return 'git'
  } catch {
    renameSync(from, to)
    return 'fs'
  }
}

function main() {
  const files = collect(REPO_ROOT, [])
  /** @type {{file: string, mode: string, note?: string}[]} */
  const report = []

  for (const file of files) {
    const rel = relative(REPO_ROOT, file)
    const target = file.replace(/\.ya?ml$/u, '.json5')
    const text = readFileSync(file, 'utf8')
    let parsed
    try {
      parsed = yaml.load(text, { schema: ENTRY_SCHEMA, filename: rel })
    } catch (error) {
      console.error(`  FAILED ${rel}: ${String(error instanceof Error ? error.message : error)}`)
      report.push({ file: rel, mode: 'FAILED' })
      continue
    }
    const body = toJson5Text(parsed, text)
    if (!YES) {
      report.push({ file: rel, mode: 'dry-run', note: `→ ${rel.replace(/\.ya?ml$/u, '.json5')} (${body.length}B)` })
      continue
    }
    writeFileSync(file, body, 'utf8')
    if (target !== file) {
      const moved = gitMv(file, target)
      report.push({ file: rel, mode: `ok (${moved})`, note: `→ ${relative(REPO_ROOT, target)}` })
    } else {
      report.push({ file: rel, mode: 'ok (no rename)' })
    }
  }

  const failed = report.filter(row => row.mode === 'FAILED')
  const converted = report.filter(row => row.mode.startsWith('ok'))
  const dry = report.filter(row => row.mode === 'dry-run')
  console.log(`yaml-to-json5 ${YES ? '(applied)' : '(dry-run)'}: ${converted.length} converted, ${dry.length} listed, ${failed.length} failed, of ${files.length} aek-owned files`)
  if (ONLY !== undefined) console.log(`  (filtered by --only ${JSON.stringify(ONLY)})`)
  if (failed.length > 0 && YES) process.exitCode = 1
}

main()
