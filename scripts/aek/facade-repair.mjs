#!/usr/bin/env node
/**
 * facade-repair.mjs — regenerate packages/util/live-types/src/index.ts
 *
 * Context: slim-r4.mjs applied (consumer rewrites + git rm of the 75 del
 * dirs) but its first facade emission had broken TS6 rendering. Consumer
 * files already point at the facade, so slim-r4's plan cannot re-derive
 * `needed` names. This script derives needed names from the LIVE facade
 * imports, resolves each name back into the (temporarily restored) del
 * package sources, and re-emits the facade with the fixed renderer.
 *
 * Usage (run from repo root, del dirs restored on disk):
 *   node scripts/aek/facade-repair.mjs
 */
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'
import { inventory, findDeclaration, renderDeclaration, pkgTop, ROOT, FACADE, FACADE_DIR } from './slim-r4.mjs'

const KEEP_JSON = process.env.SLIM_R4_KEEP_JSON || '/tmp/final-keep.json'
const j = JSON.parse(readFileSync(KEEP_JSON, 'utf8'))
const del = [...new Set(j.del)].sort()
const delNames = new Set(del)

const dir2name = inventory()
const name2dir = new Map([...dir2name].map(([d, n]) => [n, d]))

// del packages that are actually on disk right now
const delDirs = del.map((n) => name2dir.get(n)).filter(Boolean)
console.log(`del on disk: ${delDirs.length}/${del.length} (need all 75 for repair)`)
if (delDirs.length < del.length) {
  console.log('MISSING:', del.filter((n) => !name2dir.get(n)).join(', '))
  process.exit(1)
}

// ---- 1. needed names = every named import from the facade in live files ----
const SKIP_DIRS = new Set(['node_modules', 'lib', 'dist', 'coverage', '.git'])
const needed = new Set() // import name (post-alias)
const directDel = [] // any leftover direct del-spec imports (should be none)

const walk = (dir) => {
  for (const e of readdirSync(dir)) {
    if (SKIP_DIRS.has(e)) continue
    const p = join(dir, e)
    const st = statSync(p)
    if (st.isDirectory()) { walk(p); continue }
    if (!/\.(ts|tsx)$/.test(e)) continue
    const rel = relative(ROOT, p)
    if (rel.startsWith(FACADE_DIR + '/')) continue
    const text = readFileSync(p, 'utf8')
    const sf = ts.createSourceFile(p, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
    const visit = (n) => {
      if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier)) {
        const spec = n.moduleSpecifier.text
        if (spec === FACADE) {
          // TS 6: namedBindings has no .names — walk children
          ts.forEachChild(n.importClause?.namedBindings, (c) => {
            if (ts.isImportSpecifier(c)) needed.add(c.propertyName?.text ?? c.name.text)
          })
        } else {
          const top = pkgTop(spec)
          if (delNames.has(top) && !(spec === top && top.startsWith('@cheezmil'))) directDel.push(`${rel} -> ${spec}`)
        }
      }
      // re-export from the facade: the facade must carry those names too
      if (ts.isExportDeclaration(n) && n.moduleSpecifier?.text === FACADE && !n.exportClause) {
        ts.forEachChild(n, (c) => {
          if (ts.isNamedExports(c)) ts.forEachChild(c, (s) => { if (ts.isExportSpecifier(s)) needed.add(s.propertyName?.text ?? s.name.text) })
        })
      }
      ts.forEachChild(n, visit)
    }
    visit(sf)
  }
}
for (const top of ['packages', 'apps']) walk(join(ROOT, top))
console.log(`needed facade names: ${needed.size} | leftover direct del imports: ${directDel.length}`)
if (directDel.length) directDel.slice(0, 20).forEach((x) => console.log('  LEFTOVER', x))

// ---- 2. resolve each name into a del package source (provenance + decl) ----
// subpaths per del package from its package.json exports; wildcard keys
// (e.g. "./src/*") are additionally covered by a recursive src/ fallback
const subpathsOf = new Map()
const wildcardSrc = new Map() // pkg -> srcDir when exports has a "./src/*" style key
for (const n of del) {
  const d = name2dir.get(n)
  if (!d) continue
  const mj = JSON.parse(readFileSync(join(d, 'package.json'), 'utf8'))
  const subs = new Set([''])
  for (const k of Object.keys(mj.exports ?? {})) {
    if (!k.startsWith('./')) continue
    const s = k === './' ? '' : k.slice(2)
    subs.add(s)
    if (k.includes('*')) wildcardSrc.set(n, join(d, 'src'))
  }
  subpathsOf.set(n, [...subs])
}

// recursive fallback: scan every src/**/*.ts for a top-level decl named `want`
function findRecursive(name2dir, delNames, pkgName, want) {
  const d = name2dir.get(pkgName)
  const srcDir = join(d, 'src')
  if (!existsSync(srcDir)) return null
  const queue = [srcDir]
  while (queue.length) {
    const dir = queue.shift()
    for (const e of readdirSync(dir)) {
      const p = join(dir, e)
      if (e === 'node_modules') continue
      const st = statSync(p)
      if (st.isDirectory()) { queue.push(p); continue }
      if (!e.endsWith('.ts') && !e.endsWith('.tsx')) continue
      const text = readFileSync(p, 'utf8')
      const sf = ts.createSourceFile(p, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
      let found = null
      const topLevel = (n) => {
        if (found) return
        if (ts.isClassDeclaration(n) && n.name?.text === want) { found = n; return }
        if (ts.isInterfaceDeclaration(n) && n.name.text === want) { found = n; return }
        if (ts.isTypeAliasDeclaration(n) && n.name.text === want) { found = n; return }
        if (ts.isFunctionDeclaration(n) && n.name?.text === want) { found = n; return }
        if (ts.isEnumDeclaration(n) && n.name.text === want) { found = n; return }
        if (ts.isVariableStatement(n)) for (const x of n.declarationList.declarations) if (ts.isIdentifier(x.name) && x.name.text === want) { found = n; return }
        ts.forEachChild(n, topLevel)
      }
      for (const c of sf.statements) {
        if (ts.isExportDeclaration(c) && c.moduleSpecifier && c.moduleSpecifier.text.startsWith('.')) continue
        if (ts.isExportAssignment(c)) continue
        topLevel(c)
        if (found) break
      }
      if (found) return { name: want, file: p, node: found, text, sf, isClass: ts.isClassDeclaration(found) }
    }
  }
  return null
}

const resolved = new Map() // name -> { spec, decl }
const unresolved = []
for (const name of needed) {
  let hit = null
  for (const n of del) {
    const subs = subpathsOf.get(n) ?? ['']
    for (const sub of subs) {
      const d = findDeclaration(name2dir, delNames, n, sub, name)
      if (d) { hit = { spec: sub ? `${n}/${sub}` : n, top: n, decl: d }; break }
    }
    if (hit) break
  }
  if (!hit) {
    for (const n of del) {
      const d = findRecursive(name2dir, delNames, n, name)
      if (d) { hit = { spec: n, top: n, decl: d, recursive: true }; break }
    }
  }
  if (hit) resolved.set(name, hit)
  else unresolved.push(name)
}
console.log(`resolved: ${resolved.size} / ${needed.size} | unresolved: ${unresolved.length}`)
if (unresolved.length) console.log('UNRESOLVED:', unresolved.join(', '))

// ---- 3. emit the facade (same structure as slim-r4 apply) ----
const sections = new Map() // spec -> [rendered strings]
const used = new Map() // name -> spec
for (const [name, { spec, top, decl }] of [...resolved.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
  if (used.has(name)) { console.log(`DUP NAME ${name} (${used.get(name)} vs ${spec}) — keeping first`); continue }
  used.set(name, spec)
  const rendered = renderDeclaration(top, decl)
  if (!sections.has(spec)) sections.set(spec, [])
  sections.get(spec).push(rendered)
}

const body = []
body.push('/**')
body.push(' * @module ' + FACADE)
body.push(' *')
body.push(' * Type-only facade. Extracted verbatim from the del packages of the slim-r4 round so that')
body.push(' * live (keep-dir) consumers compile without the runtime packages being present.')
body.push(' * Sections are provenance-ordered; no runtime code lives here (classes are declare-only).')
body.push(' *')
body.push(' * Regenerated by scripts/aek/facade-repair.mjs after the TS6 rendering fix.')
body.push(' */')
const importSpecs = new Set()
for (const rendered of [...sections.values()].flat()) {
  if (rendered.includes('Branded<')) importSpecs.add('@deepseek-ai/dsh-brand')
  if (/\bJsonValue\b/.test(rendered)) importSpecs.add('@deepseek-ai/dsh-util-values')
  if (/\bService\b/.test(rendered)) importSpecs.add('@deepseek-ai/cordis')
}
for (const imp of [...importSpecs].sort()) {
  const names = imp === '@deepseek-ai/cordis' ? ['Service'] : imp === '@deepseek-ai/dsh-brand' ? ['Branded'] : ['JsonValue']
  body.push(`import type { ${names.join(', ')} } from '${imp}'`)
}
for (const [spec, rendered] of sections) {
  const top = pkgTop(spec)
  body.push(`\n// ---- from ${top} (${spec}) ----`)
  body.push(...rendered)
}
const out = body.join('\n') + '\n'
writeFileSync(join(ROOT, FACADE_DIR, 'src', 'index.ts'), out)
console.log(`facade written: ${FACADE_DIR}/src/index.ts (${out.split('\n').length} lines)`)

// ---- 4. parse-verify the emitted facade ----
const check = ts.createSourceFile(join(FACADE_DIR, 'src', 'index.ts'), out, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
const diags = check.parseDiagnostics ?? []
if (diags.length) {
  for (const d of diags.slice(0, 20)) {
    const msg = ts.flattenDiagnosticMessageText(d.messageText, '\n')
    console.log(`PARSE ERROR ${d.start}: ${msg}`)
  }
  process.exit(1)
}
console.log('facade parse: clean')
