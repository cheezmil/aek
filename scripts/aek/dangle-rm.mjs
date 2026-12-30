#!/usr/bin/env node
/**
 * dangle-rm — fixpoint sweep: git rm surviving test/spec/helper files that still
 * reference (a) files deleted in the current uncommitted round, or (b) the retired
 * package names, then re-scan until stable.
 *
 * Rationale: when a test-support package (or a tests/ helper) is git rm'd, its
 * importers are left dangling; slim-r4 only classified direct del-package
 * specifiers, so relative-import chains (spec → harness → del pkg) survive the
 * deletion with TS2307. This sweep closes that chain mechanically.
 *
 * Default invocation is a read-only plan (zero side effects).
 * `node scripts/aek/dangle-rm.mjs --yes` applies the git rm's.
 *
 * Inputs (repo-relative):
 *   /tmp/final-keep.json  { del: [pkg names] }        — retired package names
 *   git diff HEAD (uncommitted deletions)             — files deleted this round
 *
 * A file is a "test file" (rm candidate) when it lives under tests/|__tests__/|
 * e2e/|benchmark/ or matches *.spec.* / *.e2e.* ; a NON-test file with a dangle
 * is reported FATAL and left alone.
 */
import { execSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { relative, resolve, join, dirname } from 'node:path'
import ts from 'typescript'

const ROOT = resolve(new URL('..', import.meta.url).pathname, '..')
process.chdir(ROOT)
const APPLY = process.argv.includes('--yes')
const KEEP_JSON = process.env.DANGLE_RM_KEEP_JSON || '/tmp/final-keep.json'

const sh = (cmd) => execSync(cmd, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] })
const say = (...a) => console.log(...a)

const SKIP_DIRS = new Set(['node_modules', 'dist', 'lib', 'coverage', '.git', 'snapshots'])
const liveFiles = []
const walk = (d) => {
  for (const f of readdirSync(d)) {
    const p = join(d, f)
    const st = statSync(p)
    if (st.isDirectory()) { if (!SKIP_DIRS.has(f)) walk(p) }
    else if (/\.(ts|tsx|mjs|cjs)$/.test(f)) liveFiles.push(relative(ROOT, p))
  }
}
for (const top of ['packages', 'apps', 'vendor', 'scripts', 'py']) if (existsSync(top)) walk(top)
say(`scan corpus: ${liveFiles.length} live files`)

// --- deleted-file universe: uncommitted deletions (D) outside deleted pkg dirs ---
const delPkgDirs = sh('git diff HEAD --name-only --diff-filter=D | grep -E "package\\.json$" | sed -E "s|/package\\.json$||" | sort -u').trim().split('\n').filter(Boolean)
const deletedAll = sh('git diff HEAD --name-only --diff-filter=D').trim().split('\n').filter(Boolean)
const deletedRel = new Set(deletedAll.filter((f) => !delPkgDirs.some((d) => f.startsWith(d + '/'))))
say(`deleted-this-round files (outside deleted pkg dirs): ${deletedRel.size}`)

const delNames = new Set(JSON.parse(readFileSync(KEEP_JSON, 'utf8')).del)
// Packages that stay on disk this round (value-imported by surviving src) are
// NOT dangling: exclude them from the del set.
try {
  const mustKeep = new Set(JSON.parse(readFileSync('/tmp/must-keep.json', 'utf8')).mustKeep)
  for (const n of mustKeep) delNames.delete(n)
} catch { /* no must-keep file: full del set */ }
say(`retired package names: ${delNames.size}`)

const isTestFile = (f) =>
  /(^|\/)(tests?|__tests__|__fixtures__|e2e|benchmark)(\/|$)/.test(f) || /\.(spec|e2e)\.[tj]sx?$/.test(f)

/** relative import targets that count as dangling */
const extraDeleted = new Set() // test files rm'd by earlier rounds of THIS sweep
const isDeletedTarget = (dir, spec) => {
  const base = resolve(dir, spec.replace(/\.tsx?$/, ''))
  const cands = [base, base + '.ts', base + '.tsx', join(base, 'index.ts'), join(base, 'index.tsx'), resolve(dir, spec)]
  return cands.some((c) => deletedRel.has(relative(ROOT, c)) || extraDeleted.has(relative(ROOT, c)))
}

/** collect every module specifier a file references (AST — comment-safe) */
const specifiersOf = (f, text) => {
  const specs = new Set()
  const sf = ts.createSourceFile(f, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const visit = (node) => {
    if (ts.isImportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) specs.add(node.moduleSpecifier.text)
    else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) specs.add(node.moduleSpecifier.text)
    else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const a = node.arguments[0]
      if (ts.isStringLiteral(a)) specs.add(a.text)
    } else if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'require') {
      const a = node.arguments[0]
      if (ts.isStringLiteral(a)) specs.add(a.text)
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return specs
}

/** one pass over a set of files; returns { rm, fatal } */
const scan = (files) => {
  const rm = new Set(), fatal = new Set()
  for (const f of files) {
    if (!existsSync(f)) continue
    const text = readFileSync(f, 'utf8')
    const dir = dirname(f)
    let hit = false
    for (const spec of specifiersOf(f, text)) {
      const pkgTop = spec.startsWith('.') ? null : spec.split('/').slice(0, 2).join('/')
      hit = spec.startsWith('.') ? isDeletedTarget(dir, spec) : delNames.has(pkgTop)
      if (hit) break
    }
    if (hit) { if (isTestFile(f)) rm.add(f); else fatal.add(f) }
  }
  return { rm, fatal }
}

const universe = new Set(liveFiles)
const totalRm = []
let round = 0
while (true) {
  round++
  const { rm, fatal } = scan(universe)
  if (rm.size === 0) break
  say(`round ${round}: dangling test files: ${rm.size}`)
  if (APPLY) {
    for (const f of [...rm].sort()) { sh(`git rm -q "${f}"`); totalRm.push(f); universe.delete(f) }
  } else {
    for (const f of [...rm].sort()) { say('  RM ', f); universe.delete(f) }
  }
  for (const f of rm) extraDeleted.add(f)
  if (fatal.size) {
    say('FATAL non-test files with dangling refs — aborting before applying:')
    for (const f of [...fatal].sort()) say('  FATAL', f)
    process.exit(1)
  }
  if (round > 12) { say('fixpoint not reached — aborting'); process.exit(1) }
}
say(`${APPLY ? 'git rm' : 'would rm'} total: ${totalRm.length}`)
if (APPLY && totalRm.length) say('done. re-run typecheck; iterate remaining non-dangle errors manually.')
