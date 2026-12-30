#!/usr/bin/env node
/**
 * audit-facade-value-use — read-only: find surviving src files that import the
 * type-only facade `@deepseek-ai/dsh-live-types` and use any imported name in a
 * value position (new/call/property-access). The facade emits no runtime
 * exports, so any value use is a latent runtime break left by slim-r4's
 * mis-classification of value imports as type-only (TS 6 dropped ImportKind).
 */
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { execSync } from 'node:child_process'
import ts from 'typescript'

process.chdir(execSync('git rev-parse --show-toplevel', { encoding: 'utf8' }).trim())
const SKIP = new Set(['node_modules', 'dist', 'lib', 'coverage', '.git', 'snapshots'])
const files = []
for (const top of ['packages', 'apps', 'vendor']) {
  if (!existsSync(top)) continue
  ;(function walk(d) {
    for (const f of readdirSync(d)) {
      const p = join(d, f)
      let st
      try { st = lstatSync(p) } catch { continue }
      if (st.isDirectory()) { if (!SKIP.has(f)) walk(p) }
      else if (st.isFile() && /\.(ts|tsx|mjs|cjs)$/.test(f)) files.push(p)
    }
  })(top)
}

const FACADE = '@deepseek-ai/dsh-live-types'
const isTest = (f) => /(^|\/)(tests?|__tests__|__fixtures__|e2e|benchmark)(\/|$)/.test(f) || /\.(spec|e2e)\.[tj]sx?$/.test(f)
let facFiles = 0
const hits = []
for (const f of files) {
  const text = readFileSync(f, 'utf8')
  if (!text.includes(FACADE)) continue
  const sf = ts.createSourceFile(f, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const names = new Set()
  const visit = (n) => {
    if (ts.isImportDeclaration(n) && n.moduleSpecifier?.text === FACADE && n.importClause) {
      const c = n.importClause
      if (c.name) names.add(c.name.escapedText)
      if (c.namedBindings && ts.isNamespaceImport(c.namedBindings)) names.add('*')
      if (c.namedBindings && ts.isNamedImports(c.namedBindings))
        for (const x of c.namedBindings.elements) names.add(x.propertyName ? x.propertyName.escapedText : x.name.escapedText)
    }
    ts.forEachChild(n, visit)
  }
  visit(sf)
  if (names.size === 0) continue
  facFiles++
  const bad = new Set()
  for (const nm of names) {
    if (nm === '*' || !nm) continue
    const esc = nm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    if (new RegExp('new\\s+' + esc + '\\b').test(text)) bad.add('new ' + nm)
    if (new RegExp('(^|[.(,=[!:?&|;{\\s])' + esc + '(\\s*\\.)?\\s*\\(').test(text)) bad.add(nm + '(call-or-chain)')
    if (new RegExp('(^|[^.\\w$])' + esc + '\\.\\w').test(text)) bad.add(nm + '(prop)')
    if (new RegExp('return\\s+' + esc + '\\b').test(text)) bad.add(nm + '(return)')
    if (new RegExp('=>\\s*(' + esc + '|[\\s{]*' + esc + ')[\\s.)]').test(text)) bad.add(nm + '(arrow-body)')
  }
  if (bad.size) hits.push({ f: relative(process.cwd(), f), test: isTest(f), bad: [...bad].sort() })
}
for (const h of hits) console.log((h.test ? 'test ' : 'SRC  ') + h.f + '  =>  ' + h.bad.join(' | '))
console.log('\nfacade-importing files: ' + facFiles + ', with value-position probes: ' + hits.length + ' (prop probe may false-positive on comments; verify each)')
