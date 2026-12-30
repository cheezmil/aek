#!/usr/bin/env node
/**
 * facade-closure.mjs — regenerate packages/util/live-types/src/index.ts with a
 * CORRECT transitive type closure.
 *
 * The first renderer (slim-r4 / facade-repair) only emitted the 41 leaf types
 * that live files import, without (a) re-adding `export` to non-class top-level
 * declarations and (b) pulling in the transitive type surface those leaf types
 * reference plus the `import type` lines that resolve them -> ~7940 "Cannot find
 * name" errors.
 *
 * This generator (run with the 75 del dirs RESTORED on disk):
 *   1. needed = every name live files import from the facade.
 *   2. resolve each needed name to its declaring del source file.
 *   3. BFS the del-import graph from those files to every contributing del pkg.
 *   4. emit, per reached del pkg, ALL its top-level type declarations (with
 *      `export`), plus `import type` lines for names that come from kept /
 *      vendor packages (del targets are emitted inline, so no import for them).
 *
 * Usage:
 *   node scripts/aek/facade-closure.mjs            # plan + write + parse-verify
 *   node scripts/aek/facade-closure.mjs --dry      # plan only, no write
 */
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'
import { inventory, pkgTop, findDeclaration, ROOT, FACADE, FACADE_DIR } from './slim-r4.mjs'

const KEEP_JSON = process.env.SLIM_R4_KEEP_JSON || '/tmp/final-keep.json'
const DRY = process.argv.includes('--dry')
const j = JSON.parse(readFileSync(KEEP_JSON, 'utf8'))
const delNames = new Set(j.del)
const dir2name = inventory()
const dirOf = (pkgName) => { const d = new Map([...dir2name].map(([dd, nn]) => [nn, dd])); return d.get(pkgName) }
const name2dir = dirOf // alias

// ---- helper: list a package's src files (recursive) ----
function pkgSrcFiles(pkgName) {
  const d = dirOf(pkgName); if (!d) return []
  const srcd = join(d, 'src'); if (!existsSync(srcd)) return []
  const out = []
  const q = [srcd]
  while (q.length) {
    const dir = q.shift()
    for (const e of readdirSync(dir)) {
      const p = join(dir, e); const st = statSync(p)
      if (st.isDirectory()) { if (e !== 'node_modules') q.push(p); continue }
      if (/\.(ts|tsx)$/.test(e)) out.push(p)
    }
  }
  return out
}

/** top-level type-ish declaration */
const isTopType = (n) =>
  ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n) ||
  ts.isClassDeclaration(n) || ts.isEnumDeclaration(n) ||
  (ts.isVariableStatement(n) && n.modifiers?.some((m) => m.text === 'export'))

/** render one top-level declaration to facade text (export preserved) */
function renderTop(decl, text, sf) {
  const raw = text.slice(decl.getStart(sf), decl.end)
  if (ts.isClassDeclaration(decl)) {
    const cls = decl
    const printer = ts.createPrinter({ omitTrailingSemicolons: false })
    const name = cls.name?.text || 'Anonymous'
    let head = `export declare class ${name}`
    if (cls.heritageClauses) for (const h of cls.heritageClauses) head += ' ' + printer.printNode(ts.EmitHint.Unspecified, h, sf)
    const mt = (m) => {
      if (ts.isConstructorDeclaration(m)) {
        const p = m.parameters.map((x) => printer.printNode(ts.EmitHint.Unspecified, x, sf)).join(', ')
        return `constructor(${p});`
      }
      if (ts.isMethodDeclaration(m)) {
        const p = m.parameters.map((x) => printer.printNode(ts.EmitHint.Unspecified, x, sf)).join(', ')
        return `${m.name.text} (${p})${m.type ? ': ' + printer.printNode(ts.EmitHint.Unspecified, m.type, sf) : ''};`
      }
      if (ts.isPropertyDeclaration(m)) {
        return `${m.name.text}${m.questionToken ? '?' : ''}${m.type ? ': ' + printer.printNode(ts.EmitHint.Unspecified, m.type, sf) : ': unknown'};`
      }
      if (ts.isGetAccessor(m)) return `get ${m.name.text()}${m.type ? ': ' + printer.printNode(ts.EmitHint.Unspecified, m.type, sf) : ''};`
      if (ts.isSetAccessor(m)) return `set ${m.name.text}(${printer.printNode(ts.EmitHint.Unspecified, m.parameters[0], sf)});`
      if (ts.isIndexSignature(m)) return printer.printNode(ts.EmitHint.Unspecified, m, sf)
      return null
    }
    const members = []
    for (const m of cls.members ?? []) { const t = mt(m); if (t) members.push(t) }
    return `${head} {\n${members.map((x) => '  ' + x).join('\n')}\n}\n`
  }
  const body = raw.replace(/^export\s+(default\s+)?/, '')
  return `export ${body.replace(/^export\s+/, '')}`
}

/** import statements of a source file -> Map<localName, spec> */
function importMap(sf) {
  const m = new Map()
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st)) continue
    const ms = st.moduleSpecifier
    if (!ts.isStringLiteral(ms)) continue
    const spec = ms.text
    if (st.importClause?.name) m.set(st.importClause.name.text, spec)
    const nb = st.importClause?.namedBindings
    if (nb && ts.isNamedImports(nb)) for (const c of nb.elements) m.set(c.propertyName?.text ?? c.name.text, spec)
    if (nb && ts.isNamespaceImport(nb)) m.set(nb.name.text, spec)
  }
  return m
}

// ---- 1. needed = every name live files import from the facade ----
const SKIP = new Set(['node_modules', 'lib', 'dist', 'coverage', '.git'])
const needed = new Set()
const walk = (dir) => {
  for (const e of readdirSync(dir)) {
    if (SKIP.has(e)) continue
    const p = join(dir, e); const st = statSync(p)
    if (st.isDirectory()) { walk(p); continue }
    if (!/\.(ts|tsx)$/.test(e)) continue
    const rel = relative(ROOT, p)
    if (rel.startsWith(FACADE_DIR + '/')) continue
    const text = readFileSync(p, 'utf8')
    const sf = ts.createSourceFile(p, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
    const visit = (n) => {
      if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier) && n.moduleSpecifier.text === FACADE) {
        const nb = n.importClause?.namedBindings
        if (nb && ts.isNamedImports(nb)) for (const c of nb.elements) needed.add(c.propertyName?.text ?? c.name.text)
      }
      if (ts.isExportDeclaration(n) && n.moduleSpecifier?.text === FACADE) {
        const nb = n.exportClause
        if (nb && ts.isNamedExports(nb)) for (const c of nb.elements) { const nm = ts.isExportSpecifier(c) ? c.propertyName?.text ?? c.name.text : null; if (nm) needed.add(nm) }
      }
      ts.forEachChild(n, visit)
    }
    visit(sf)
  }
}
for (const top of ['packages', 'apps']) walk(join(ROOT, top))
console.log(`needed facade names: ${needed.size}`)

// ---- 2. resolve each needed name to its declaring del source file ----
const resolvedFrom = new Map()
const unresolvedNeeded = []
for (const name of needed) {
  let hit = null
  for (const pn of delNames) {
    const d = findDeclaration(dir2name, delNames, pn, '', name)
    if (d) { hit = { pkg: pn, file: d.file }; break }
  }
  if (!hit) {
    outer: for (const pn of delNames) {
      for (const f of pkgSrcFiles(pn)) {
        const text = readFileSync(f, 'utf8')
        const sf = ts.createSourceFile(f, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
        let found = null
        const tl = (n) => {
          if (found) return
          if ((ts.isClassDeclaration(n) || ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n) || ts.isEnumDeclaration(n)) && n.name?.text === name) { found = n; return }
          ts.forEachChild(n, tl)
        }
        for (const c of sf.statements) { tl(c); if (found) break }
        if (found) { hit = { pkg: pn, file: f }; break outer }
      }
    }
  }
  if (hit) resolvedFrom.set(name, hit)
  else unresolvedNeeded.push(name)
}
console.log(`resolved ${resolvedFrom.size}/${needed.size} | unresolved: ${unresolvedNeeded.length}`)
if (unresolvedNeeded.length) console.log('  UNRESOLVED', unresolvedNeeded.join(', '))

// ---- 3. BFS the del-import graph -> every reached del pkg + kept imports ----
const seedPkgs = [...new Set([...resolvedFrom.values()].map((h) => h.pkg))]
const reached = new Set(seedPkgs)
const queue = [...seedPkgs]
const keptImports = new Map() // spec -> Set<localName>
while (queue.length) {
  const pn = queue.shift()
  for (const f of pkgSrcFiles(pn)) {
    const text = readFileSync(f, 'utf8')
    const sf = ts.createSourceFile(f, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
    for (const [local, spec] of importMap(sf)) {
      if (spec.startsWith('./') || spec.startsWith('../')) continue // intra-pkg, emitted inline
      const top = pkgTop(spec)
      if (delNames.has(top)) {
        if (!reached.has(top)) { reached.add(top); queue.push(top) }
      } else {
        if (!keptImports.has(spec)) keptImports.set(spec, new Set())
        keptImports.get(spec).add(local)
      }
    }
  }
}
console.log(`BFS reached ${reached.size} del packages:\n  ${[...reached].sort().join('\n  ')}`)
console.log(`kept/vendor import specs: ${keptImports.size}`)

// ---- 4. emit the facade ----
const out = []
out.push('/**')
out.push(' * @module ' + FACADE)
out.push(' *')
out.push(' * Type-only facade. Extracted from the del packages of the slim-r4 round so that')
out.push(' * live (keep-dir) consumers compile without the runtime packages being present.')
out.push(' * Regenerated by scripts/aek/facade-closure.mjs (transitive type closure).')
out.push(' * Pure types — never loaded at runtime.')
out.push(' */')
for (const spec of [...keptImports.keys()].sort()) {
  const names = [...keptImports.get(spec)].sort()
  if (!names.length) continue
  out.push(`import type { ${names.join(', ')} } from '${spec}'`)
}

const emitted = new Set() // top-level names emitted (dedupe across reached pkgs)
for (const pn of [...reached].sort()) {
  const files = pkgSrcFiles(pn)
  const pkgDecls = []
  for (const f of files) {
    const text = readFileSync(f, 'utf8')
    const sf = ts.createSourceFile(f, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
    for (const st of sf.statements) {
      if (!isTopType(st)) continue
      let nm = null
      if (ts.isVariableStatement(st)) nm = st.declarationList.declarations.map((d) => d.name?.text).filter(Boolean).join(',')
      else nm = st.name?.text
      if (nm && st.modifiers?.some((m) => m.text === 'export') === false && !ts.isInterfaceDeclaration(st) && !ts.isTypeAliasDeclaration(st)) continue
      // only emit exported (or interface/type which we always treat as the surface)
      const isExported = st.modifiers?.some((m) => m.text === 'export')
      if (!isExported && !ts.isInterfaceDeclaration(st) && !ts.isTypeAliasDeclaration(st)) continue
      for (const one of nm.split(',')) if (emitted.has(one.trim())) continue
      out.push(`\n// ---- ${pn} :: ${relative(ROOT, f)} ----`)
      out.push(renderTop(st, text, sf))
      for (const one of nm.split(',')) emitted.add(one.trim())
    }
  }
}
const bodyText = out.join('\n') + '\n'
if (!DRY) writeFileSync(join(ROOT, FACADE_DIR, 'src', 'index.ts'), bodyText)

// ---- 5. parse-verify ----
const check = ts.createSourceFile(join(FACADE_DIR, 'src', 'index.ts'), bodyText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
const diags = check.parseDiagnostics ?? []
console.log(`\nfacade ${DRY ? 'planned' : 'written'}: ${FACADE_DIR}/src/index.ts (${bodyText.split('\n').length} lines, ${emitted.size} top-level names)`)
if (diags.length) {
  for (const d of diags.slice(0, 30)) console.log(`PARSE ERR ${d.start}: ${ts.flattenDiagnosticMessageText(d.messageText, '\n')}`)
  process.exit(1)
} else console.log('facade parse: clean')
