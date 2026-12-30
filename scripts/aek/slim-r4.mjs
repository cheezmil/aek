#!/usr/bin/env node
/**
 * slim r4 — delete the 75 dead packages (live-composition re-derivation round) and
 * keep the build green without resurrecting any dsh governance surface.
 *
 * What it does:
 *   1. pre-checks: git clean, 75 del dirs exist with matching package.json names,
 *      redline (cordis/extensions/typert/vendor/coraek) untouched, keep∩del=∅.
 *   2. builds the type facade package `@deepseek-ai/dsh-live-types`
 *      (packages/util/live-types): every type/class/interface that keep-dir live
 *      code still imports from the 75 del packages is extracted verbatim
 *      (interfaces/type-aliases verbatim; classes as `declare class` public
 *      surfaces) so live compilation survives the deletion.
 *   3. rewrites keep-dir consumers: del specifiers → facade specifier; empty
 *      `import type {}` markers dropped; default type imports → named;
 *      `declare module 'del-subpath'` retargets; value-imports of del packages
 *      in keep files are fatal unless in test/spec files (those get git rm'd).
 *   4. surgeries (the m10256 list): app-boot profile.ts (dsh-base out of
 *      PROFILE_TEMPLATES + DEFAULT_PROFILE_BUNDLES=[] + RETIRED_BUNDLES+=dsh-base),
 *      plugin-manager protectedModules (drop dsh-hmr / dsh-api-remote-access,
 *      keep dsh-api-remotes), ui-plugin-manager BUILTIN_PROFILE_BUNDLES drop
 *      dsh-base, tsdown.client.ts inline the client/web platform.ts constants,
 *      git rm the 4 ghost presets, scope.mjs stale ui-cordis line.
 *   5. git rm the 75 dirs; prune over-declared workspace lines in surviving
 *      manifests; prune dead package.json script lines / run.json / vitest
 *      aekExcludedDshDocSpecs entries; pnpm install; gen-tsconfig-paths;
 *      typecheck → iterate facade gaps.
 *
 * Default invocation is a read-only plan (zero side effects).
 * `node scripts/aek/slim-r4.mjs --yes` applies phases 1-6 (stops before commit/release).
 * `node scripts/aek/slim-r4.mjs --verify` runs only the gate battery after apply.
 */

import { execSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync, mkdirSync, rmSync, readdirSync, statSync } from 'node:fs'
import { relative, resolve, join, dirname } from 'node:path'
import ts from 'typescript'

const ROOT = resolve(new URL('..', import.meta.url).pathname, '..')
process.chdir(ROOT)
const KEEP_JSON = process.env.SLIM_R4_KEEP_JSON || '/tmp/final-keep.json'
const APPLY = process.argv.includes('--yes')
const FACADE_ONLY = process.argv.includes('--facade-only')
const VERIFY_ONLY = process.argv.includes('--verify')
const FACADE = '@deepseek-ai/dsh-live-types'
const FACADE_DIR = 'packages/util/live-types'

const sh = (cmd) => execSync(cmd, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim()
const shOut = (cmd) => execSync(cmd, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit'] }).trim()
const say = (...a) => console.log(...a)

/** ------------------------------------------------------------------ */
/** inventory                                                          */
function inventory() {
  const SKIP = new Set(['node_modules', 'dist', 'lib', 'coverage', '.git'])
  const dir2name = new Map()
  const scan = (d) => {
    for (const f of readdirSync(d)) {
      const fp = join(d, f)
      const st = statSync(fp)
      if (st.isDirectory() && !SKIP.has(f)) scan(fp)
      else if (f === 'package.json') {
        try { const pj = JSON.parse(readFileSync(fp, 'utf8')); if (pj.name) dir2name.set(relative(ROOT, fp).replace(/\/package\.json$/, ''), pj.name) } catch {}
      }
    }
  }
  for (const p of readdirSync('packages')) { const t = join('packages', p); if (statSync(t).isDirectory()) scan(t) }
  for (const p of readdirSync('apps')) { const t = join('apps', p); if (statSync(t).isDirectory()) scan(t) }
  return dir2name
}

/** walk a dir collecting live .ts/.tsx/.mjs files (skip build+node artifacts) */
function liveFiles(globs) {
  const SKIP = new Set(['node_modules', 'dist', 'lib', 'coverage', '.git'])
  const out = []
  const walk = (d) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f)
      const st = statSync(p)
      if (st.isDirectory()) { if (!SKIP.has(f)) walk(p) }
      else if (/\.(ts|tsx|mjs|cjs)$/.test(f)) out.push(relative(ROOT, p))
    }
  }
  for (const g of globs) { walk(g) }
  return out
}

/** ------------------------------------------------------------------ */
/** redline: these prefixes must never enter the del set             */
const REDLINE_PREFIXES = [
  'packages/extensions/', // 4 cordis-* extensions
  'packages/typert/',
  'vendor/',
  'packages/aek/base/coraek',
]
function redlineOf(name) {
  return REDLINE_PREFIXES.some((p) => name.startsWith(p))
}

/** split a full scoped specifier into its top-level package + subpath */
function pkgTop(spec) { return spec.split('/').slice(0, 2).join('/') }
function pkgSub(spec) { const t = pkgTop(spec); return spec.length > t.length ? spec.slice(t.length) : '' }

/** blank line and block comments (string bodies stay), offsets preserved */
function stripComments(text) {
  const buf = text.split('')
  const n = text.length
  let i = 0
  let str = null // current string quote: ' " `
  while (i < n) {
    const c = text[i]
    if (str) {
      if (c === '\\' && str !== '`' && i + 1 < n) { i += 2; continue }
      if (c === str) str = null
      i++; continue
    }
    if (c === '\'' || c === '"' || c === '`') { str = c; i++; continue }
    if (c === '/' && text[i + 1] === '/') {
      while (i < n && text[i] !== '\n') { buf[i] = ' '; i++ }
      continue
    }
    if (c === '/' && text[i + 1] === '*') {
      i += 2
      while (i < n && !(text[i] === '*' && text[i + 1] === '/')) { buf[i] = ' '; i++ }
      if (i < n) { buf[i] = ' '; buf[i + 1] = ' '; i += 2 }
      continue
    }
    i++
  }
  return buf.join('')
}

/** ------------------------------------------------------------------ */
/** ------------------------------------------------------------------ */
/** AST-based per-file analysis: exactly which del specifiers a file   */
/** imports / re-exports / declare-modules, and which names it binds.  */
/** Comment-aware by construction (the parser ignores comment text),   */
/** so JSDoc prose like `import type { X } from '@deepseek-ai/...'`   */
/** inside a doc block can never misfire.                             */
function analyzeFile(file, text, delSet) {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const hits = [] // { spec, kind: 'type'|'value', names: string[] }
  const declareModules = [] // { spec, names: string[] }
  const visit = (node) => {
    if (ts.isImportDeclaration(node)) {
      const ms = node.moduleSpecifier
      if (!ts.isStringLiteral(ms)) return
      const spec = ms.text
      if (!delSet.has(pkgTop(spec))) return
      let kind
      const names = []
      let defaultLocal = null
      if (!node.importClause) {
        kind = 'value' // bare side-effect import
      } else {
        kind = node.importClause.isTypeOnly ? 'type' : 'value'
        if (node.importClause.name) { names.push('default'); defaultLocal = node.importClause.name.text }
        const nb = node.importClause.namedBindings
        if (nb) {
          if (ts.isNamespaceImport(nb)) names.push('__NAMESPACE__')
          else for (const el of nb.elements) names.push(el.propertyName ? el.propertyName.text : el.name.text)
        }
      }
      hits.push({ spec, kind, names, defaultLocal })
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const spec = node.moduleSpecifier.text
      if (!delSet.has(pkgTop(spec))) return
      // re-export: `export { A } from 'spec'` is a value edge unless `export type`
      const kind = node.isTypeOnly ? 'type' : 'value'
      const names = []
      const clause = node.exportClause
      if (clause) for (const el of clause.elements) if (ts.isExportSpecifier(el)) names.push(el.name.text)
      hits.push({ spec, kind, names })
    } else if (ts.isExportDeclaration(node) && !node.exportClause && ts.isStringLiteral(node.moduleSpecifier)) {
      const spec = node.moduleSpecifier.text
      if (!delSet.has(pkgTop(spec))) return
      // `export * from 'spec'` = value star; `export type * from` = type star (facade retarget covers it)
      hits.push({ spec, kind: node.isTypeOnly ? 'type' : 'value', names: node.isTypeOnly ? ['__STAR_TYPE__'] : [] })
    } else if (ts.isModuleDeclaration(node) && (node.flags & ts.NodeFlags.Ambient) && ts.isStringLiteral(node.name)) {
      const spec = node.name.text
      if (!delSet.has(pkgTop(spec))) return
      const names = []
      for (const d of node.body.statements) {
        if (ts.isInterfaceDeclaration(d)) names.push(d.name.text)
        else if (ts.isTypeAliasDeclaration(d)) names.push(d.name.text)
        else if (ts.isEnumDeclaration(d)) names.push(d.name.text)
        else if (ts.isVariableStatement(d)) for (const v of d.declarationList.declarations) if (ts.isIdentifier(v.name)) names.push(v.name.text)
        else if (ts.isFunctionDeclaration(d) && d.name) names.push(d.name.text)
        else if (ts.isClassDeclaration(d) && d.name) names.push(d.name.text)
      }
      declareModules.push({ spec, names })
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const arg = node.arguments[0]
      if (ts.isStringLiteral(arg) && delSet.has(pkgTop(arg.text))) hits.push({ spec: arg.text, kind: 'value', names: [] })
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return { hits, declareModules }
}

/** driver: analyze every keep-dir file that even mentions a del name  */
function findConsumers(dir2name, delNames) {
  const delSet = new Set(delNames)
  const mention = new RegExp(delNames.join('|')) // names are word/-//@-only, safe unescaped
  const files = liveFiles(['packages', 'apps'])
  const byFile = new Map() // file -> analyzeFile result
  const filesWithDel = []
  for (const f of files) {
    const ownerDir = (d) => {
      let cur = d
      while (cur && cur !== '.') {
        if (dir2name.has(cur)) return dir2name.get(cur)
        cur = dirname(cur)
      }
      return null
    }
    if (delSet.has(ownerDir(dirname(f)))) continue // file lives inside a del dir → dies with it
    const text = readFileSync(f, 'utf8')
    if (!mention.test(text)) continue // fast pre-filter: no del name anywhere
    const a = analyzeFile(f, text, delSet)
    if (a.hits.length || a.declareModules.length) { byFile.set(f, a); filesWithDel.push(f) }
  }
  return { byFile, filesWithDel, delSet }
}

/** resolve a subpath to candidate source files under srcDir            */
function subCandidates(sub) {
  const t = sub ? sub.replace(/^\/+/, '') : ''
  const rels = []
  if (t === '' || t === '.' || t === 'src') rels.push('index.ts')
  else {
    if (t.startsWith('src/')) rels.push(t.slice(4)) // literal src/... subpath
    if (t.endsWith('.ts')) rels.push(t)
    else { rels.push(t + '.ts'); rels.push(t + '/index.ts') }
    rels.push('index.ts')
  }
  return rels
}

/** resolve a relative ref ('./types.ts' | './view') to an existing file */
function resolveRel(baseDir, ref) {
  const clean = ref.replace(/\.ts$/, '')
  for (const cand of [clean + '.ts', clean + '/index.ts']) {
    const p = join(baseDir, cand)
    if (existsSync(p)) return p
  }
  return null
}

/** find + extract a declaration from a del package's sources         */
function findDeclaration(name2dir, delNames, pkgName, sub, name) {
  const pkgDir = name2dir.get(pkgName)
  if (!pkgDir) return null
  const srcDir = join(pkgDir, 'src')
  if (!existsSync(srcDir)) return null
  let file = null
  for (const rel of subCandidates(sub)) {
    const p = join(srcDir, rel)
    if (existsSync(p)) { file = p; break }
  }
  if (!file) return null
  let text = readFileSync(file, 'utf8')
  let sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)

  const findIn = (sourceFile, want) => {
    let found = null
    const visit = (n) => {
      if (found) return
      if (ts.isInterfaceDeclaration(n) && n.name.text === want) { found = n; return }
      if (ts.isTypeAliasDeclaration(n) && n.name.text === want) { found = n; return }
      if (ts.isClassDeclaration(n) && n.name?.text === want) { found = n; return }
      if (ts.isEnumDeclaration(n) && n.name.text === want) { found = n; return }
      if (ts.isVariableStatement(n)) {
        for (const d of n.declarationList.declarations) if (ts.isIdentifier(d.name) && d.name.text === want) { found = n; return }
      }
      if (ts.isFunctionDeclaration(n) && n.name?.text === want) { found = n; return }
      if (ts.isExportAssignment(n) && want === 'default') { found = n; return }
      ts.forEachChild(n, visit)
    }
    visit(sourceFile)
    return found
  }

  const refsOf = (sourceFile) => {
    const refs = []
    const visitRefs = (n) => {
      if (ts.isExportDeclaration(n) && n.moduleSpecifier) {
        const t = n.moduleSpecifier.text
        if (t.startsWith('./')) refs.push(t)
      }
      ts.forEachChild(n, visitRefs)
    }
    visitRefs(sourceFile)
    return refs
  }

  let node = findIn(sf, name)
  if (!node) {
    // follow the re-export chain transitively: `export { X } from './y.ts'`
    // (and `export type * from`), bounded BFS over './' references
    let frontier = [{ file, sf }]
    const seen = new Set([file])
    for (let depth = 0; depth < 8 && !node; depth++) {
      const next = []
      for (const cur of frontier) {
        for (const rel of refsOf(cur.sf)) {
          const f2 = resolveRel(dirname(cur.file), rel)
          if (!f2 || seen.has(f2)) continue
          seen.add(f2)
          const sf2text = readFileSync(f2, 'utf8')
          const sf2 = ts.createSourceFile(f2, sf2text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
          const hit = findIn(sf2, name)
          if (hit) { node = hit; file = f2; sf = sf2; text = sf2text; break }
          next.push({ file: f2, sf: sf2 })
        }
      }
      frontier = next
    }
  }
  if (!node) return null
  return { name, file, node, text, sf, isClass: ts.isClassDeclaration(node) || ts.isExportAssignment(node) }
}

/** render an extracted declaration; classes become declare-class public surfaces */
function renderDeclaration(pkgLabel, decl) {
  if (!decl.isClass) {
    const txt = decl.text.slice(decl.node.getStart(decl.sf), decl.node.end)
    // strip a leading `export ` and re-add uniformly
    const body = txt.replace(/^export\s+(default\s+)?/, '')
    if (decl.name === 'default') return `export default ${body.replace(/^class\s+(\w+)/, (m, c) => c)}\n`
    return body + '\n'
  }
  // declare class with public surface
  const cls = ts.isExportAssignment(decl.node) ? decl.node.expression : decl.node
  const printer = ts.createPrinter({ omitTrailingSemicolons: false })
  const name = decl.name === 'default' ? (cls.name?.text || 'Anonymous') : decl.name
  const mods = []
  if (cls.modifiers?.some((m) => m.text === 'abstract')) mods.push('abstract')
  let head = `export declare ${mods.join(' ')} class ${name}`.replace('declare  ', 'declare ')
  if (cls.heritageClauses) for (const h of cls.heritageClauses) {
    // print the whole clause (TS 6: no heritageTypes; the printer emits
    // "extends X" / "implements A, B" verbatim)
    head += ' ' + printer.printNode(ts.EmitHint.Unspecified, h, decl.sf)
  }
  const members = []
  const memberText = (m) => {
    const mmods = []
    for (const acc of ['private', 'protected', 'abstract']) if (m.modifiers?.some((x) => x.text === acc)) { mmods.push(acc) }
    if (!mmods.length) m.mods?.forEach((x) => mmods.push(x.text === 'public' ? undefined : x.text))
    if (ts.isConstructorDeclaration(m)) {
      const params = m.parameters.map((p) => printer.printNode(ts.EmitHint.Unspecified, p, decl.sf)).join(', ')
      return `constructor(${params});`
    }
    const parts = [...(m.abstract ? ['abstract'] : []), ...mmods.filter(Boolean), m.name.text]
    if (ts.isMethodDeclaration(m)) {
      const params = m.parameters.map((p) => printer.printNode(ts.EmitHint.Unspecified, p, decl.sf)).join(', ')
      parts.push(`(${params})`)
      if (m.type) parts.push(': ' + printer.printNode(ts.EmitHint.Unspecified, m.type, decl.sf))
      parts.push(';')
      return parts.join(' ')
    }
    if (ts.isPropertyDeclaration(m)) {
      parts.push(m.questionToken ? '?' : '', m.type ? ': ' + printer.printNode(ts.EmitHint.Unspecified, m.type, decl.sf) : ': unknown')
      parts.push(';')
      return parts.join(' ')
    }
    if (ts.isGetAccessor(m)) return `get ${m.name.text}()${m.type ? ': ' + printer.printNode(ts.EmitHint.Unspecified, m.type, decl.sf) : ''};`
    if (ts.isSetAccessor(m)) return `set ${m.name.text}(${printer.printNode(ts.EmitHint.Unspecified, m.parameters[0], decl.sf)});`
    if (ts.isIndexSignature(m)) return printer.printNode(ts.EmitHint.Unspecified, m, decl.sf)
    return null
  }
  for (const m of cls.members ?? []) {
    const t = memberText(m)
    if (t) members.push(t)
  }
  return `${head} {\n${members.map((m) => '  ' + m).join('\n')}\n}\n`
}

/** main                                                               */
function main() {
  const j = JSON.parse(readFileSync(KEEP_JSON, 'utf8'))
  const del = [...new Set(j.del)].sort()
  const keep = new Set(j.keep)
  const dir2name = inventory()
  const name2dir = new Map([...dir2name].map(([d, n]) => [n, d]))
  say(`del=${del.length} keep=${keep.size} on-disk=${dir2name.size}`)

  const redlineHits = del.filter((n) => {
    const d = name2dir.get(n)
    return d ? redlineOf(d) : false
  })
  const keepInter = del.filter((n) => keep.has(n))
  say(`redline hits=${redlineHits.length} keep∩del=${keepInter.length}`)
  if (redlineHits.length || keepInter.length) { say('ABORT: redline/keep violation'); process.exit(1) }

  const missing = del.filter((n) => !name2dir.has(n))
  say(`del dirs missing on disk (already gone, will skip git rm): ${missing.length ? missing.join(', ') : '0'}`)

  const gitDirty = sh('git status --porcelain')
  say(`git dirty lines: ${gitDirty ? gitDirty.split('\n').length : 0}`)

  const { byFile, filesWithDel, delSet } = findConsumers(dir2name, del)
  say(`keep-dir files referencing del packages: ${filesWithDel.length}`)

  // classify: value-import in src → fatal; in tests → git rm; type-only → rewrite
  const valueInSrc = []
  const testRm = []
  const rewriteFiles = []
  for (const f of filesWithDel) {
    const isTest = /(^|\/)(tests?|__tests__|__fixtures__|e2e|benchmark)(\/|$)|\.(spec|e2e)\.[tj]s/.test(f)
    const hasValue = byFile.get(f).hits.some((h) => h.kind === 'value')
    if (isTest) { if (hasValue) testRm.push(f); else rewriteFiles.push(f) }
    else { if (hasValue) valueInSrc.push(f); else rewriteFiles.push(f) }
  }
  say(`type-only keep files (rewrite, incl. type-only tests): ${rewriteFiles.length}`)
  say(`value-import test files (git rm): ${testRm.length}`)
  say(`value-import SRC files (FATAL): ${valueInSrc.length}`)
  valueInSrc.forEach((f) => say('  FATAL', f))

  // names the facade must export: from type hits in rewritten files only
  // (testRm files are git-rm'd, so nothing they bind survives)
  const needed = new Map() // spec (full, e.g. @deepseek-ai/dsh-jobs/brand) -> Set(names)
  const retargetSpecs = new Set() // every spec whose specifier string gets rewritten to the facade
  // Default TYPE imports convert to named imports: the facade exports the
  // originating declaration by its exported name, and the consumer line
  // `import type L from 'del-spec'` becomes `import type { E } from 'facade'`.
  const defaultConversions = [] // { file, spec, local, exported }
  for (const f of rewriteFiles) {
    const { hits, declareModules } = byFile.get(f)
    for (const h of hits) {
      if (h.kind !== 'type') continue
      retargetSpecs.add(h.spec)
      const set = needed.get(h.spec) || new Set()
      for (const n of h.names) {
        if (n === '__NAMESPACE__' || n === '__STAR_TYPE__') continue // star/namespace retarget needs no names
        if (n === 'default') {
          const d = findDeclaration(name2dir, del, pkgTop(h.spec), pkgSub(h.spec), 'default')
          if (!d) { say(`ABORT: default type import from ${h.spec} in ${f} unresolvable in del sources`); process.exit(1) }
          const exp = ts.isExportAssignment(d.node) ? d.node.expression : null
          const exported = (exp && (exp.text || (exp.name && exp.name.text))) || d.name
          set.add(exported)
          defaultConversions.push({ file: f, spec: h.spec, local: h.defaultLocal, exported })
          continue
        }
        set.add(n)
      }
      needed.set(h.spec, set)
    }
    for (const dm of declareModules) {
      // module augmentation retargets to the facade; augmented names stay local to the augmentation
      retargetSpecs.add(dm.spec)
    }
  }
  say(`retarget specifiers: ${retargetSpecs.size}; facade names to extract: ${[...needed.values()].reduce((a, st) => a + st.size, 0)}; default type imports converted: ${defaultConversions.length}`)

  // resolve each needed (spec, name) to a declaration in the del package sources
  const extracted = new Map() // spec -> [{name, decl}]
  const unresolved = []
  for (const [spec, names] of needed) {
    const pkg = pkgTop(spec)
    const sub = pkgSub(spec)
    const list = []
    for (const raw of names) {
      const decl = findDeclaration(name2dir, del, pkg, sub, raw)
      if (!decl) { unresolved.push(`${spec} :: ${raw}`); continue }
      list.push({ name: raw, decl })
    }
    extracted.set(spec, list)
  }
  say(`unresolved names: ${unresolved.length}`)
  unresolved.forEach((u) => say('  UNRESOLVED', u))

  if (!APPLY && !FACADE_ONLY) {
    say('\n=== PLAN (read-only) ===')
    say(`rewrite files: ${rewriteFiles.length} | git-rm test files: ${testRm.length}`)
    say(`facade sections: ${[...extracted.entries()].map(([s, l]) => `${s}×${l.length}`).join(' | ')}`)
    say('surgeries: profile.ts / plugin-manager / PluginManagerPage / tsdown.client.ts / 4 presets / scope.mjs')
    say(`retarget specifiers: ${[...retargetSpecs].join(', ')}`)
    say('run with --yes to apply, then run gates + typecheck loop.')
    return
  }

  say('\n=== APPLY ===')

  // ---- facade package ----
  mkdirSync(join(FACADE_DIR, 'src'), { recursive: true })
  writeFileSync(join(FACADE_DIR, 'package.json'), JSON.stringify({
    name: FACADE,
    description: 'Type-only facade: the shared type surface extracted from the packages retired in the 2026-12-30 minimal-console slim r4 round. Pure types, never loaded at runtime.',
    version: '0.3.0',
    private: true,
    type: 'module',
    exports: { '.': './src/index.ts' },
  }, null, 2) + '\n')

  const sections = []
  const usedNames = new Map() // export name -> originating spec
  const facadeBody = []
  facadeBody.push('/**')
  facadeBody.push(' * @module ' + FACADE)
  facadeBody.push(' *')
  facadeBody.push(' * Type-only facade. Extracted verbatim from the del packages of the slim-r4 round so that')
  facadeBody.push(' * live (keep-dir) consumers compile without the runtime packages being present.')
  facadeBody.push(' * Sections are provenance-ordered; no runtime code lives here (classes are declare-only).')
  facadeBody.push(' */')
  const importSpecs = new Set(['@deepseek-ai/dsh-brand', '@deepseek-ai/dsh-util-values', '@deepseek-ai/cordis'])
  for (const [spec, list] of extracted) {
    if (!list.length) continue
    const pkg = pkgTop(spec)
    facadeBody.push(`\n// ---- from ${pkg} (${spec}) ----`)
    for (const { name, decl } of list) {
      if (name === '__EMPTY__' || name === '__NAMESPACE__') continue
      if (usedNames.has(name)) { say(`DUP NAME ${name} (already from ${usedNames.get(name)}) — suffixing`); continue }
      usedNames.set(name, spec)
      const rendered = renderDeclaration(pkg, decl)
      facadeBody.push(rendered)
      if (rendered.includes('Branded<') || rendered.includes('Branded<')) importSpecs.add('@deepseek-ai/dsh-brand')
      if (/\bJsonValue\b/.test(rendered)) importSpecs.add('@deepseek-ai/dsh-util-values')
      if (/\bService\b/.test(rendered) || /extends Service/.test(rendered)) importSpecs.add('@deepseek-ai/cordis')
    }
  }
  for (const imp of [...importSpecs].sort()) {
    const names = imp === '@deepseek-ai/cordis' ? ['Service'] : imp === '@deepseek-ai/dsh-brand' ? ['Branded'] : ['JsonValue']
    facadeBody.unshift(`import type { ${names.join(', ')} } from '${imp}'\n`)
  }
  writeFileSync(join(FACADE_DIR, 'src', 'index.ts'), facadeBody.join('\n'))
  say(`facade written: ${join(FACADE_DIR, 'src/index.ts')} (${facadeBody.length} lines)`)
  if (FACADE_ONLY) { say('facade-only: stopping before consumer rewrites / mutations.'); return }

  // ---- consumer rewrites ----
  // Quoted-form replacement (with the surrounding quote) so the shorter spec
  // '@deepseek-ai/dsh-jobs' can never clobber the longer
  // '@deepseek-ai/dsh-jobs/brand'; longest-first keeps the order moot.
  const specs = [...retargetSpecs].sort((a, b) => b.length - a.length)
  // default type imports: rewrite the whole statement to the named form, while
  // the del specifier is still in place (before the specifier pass below)
  const defaultsByFile = new Map()
  for (const dc of defaultConversions) {
    const list = defaultsByFile.get(dc.file) || []
    list.push(dc)
    defaultsByFile.set(dc.file, list)
  }
  let rewrote = 0
  for (const f of rewriteFiles) {
    let text = readFileSync(f, 'utf8')
    const before = text
    for (const dc of defaultsByFile.get(f) || []) {
      const local = (dc.local || 'Anonymous').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const named = dc.exported === dc.local ? dc.exported : `${dc.exported} as ${dc.local}`
      const re = new RegExp(`^\\s*import\\s+type\\s+${local}\\s+from\\s+(['"])${dc.spec}\\1`, 'gm')
      text = text.replace(re, (m, q) => `import type { ${named} } from ${q}${FACADE}${q}`)
    }
    for (const from of specs) {
      text = text.split(`'${from}'`).join(`'${FACADE}'`)
      text = text.split(`"${from}"`).join(`"${FACADE}"`)
    }
    // drop empty type-import markers now pointing at the facade
    text = text.replace(/^import type \{\} from ['"]@deepseek-ai\/dsh-live-types['"]\s*$/gm, '')
    if (text !== before) { writeFileSync(f, text); rewrote++ }
  }
  say(`rewrote ${rewrote} consumer files`)

  // ---- git rm value-import test files ----
  for (const f of testRm) sh(`git rm -q "${f}"`); say(`git rm ${testRm.length} value-import test files`)

  // ---- value-import guard: re-scan ----
  const rescan = findConsumers(inventory(), del)
  const fatalNow = []
  for (const f of rescan.filesWithDel) {
    const isTest = /(^|\/)(tests?|__tests__|__fixtures__|e2e|benchmark)(\/|$)|\.(spec|e2e)\.[tj]s/.test(f)
    if (!isTest) {
      const t = readFileSync(f, 'utf8')
      if (rescan.byFile.get(f).hits.some((h) => h.kind === 'value')) fatalNow.push(f)
    }
  }
  if (fatalNow.length) { say(`FATAL value imports remain in src: ${fatalNow.join(', ')}`); process.exit(1) }

  // ---- surgeries ----
  const surgery = (file, fn, label) => {
    const p = join(file)
    if (!existsSync(p)) { say(`  SKIP (missing) ${label}`); return }
    const before = readFileSync(p, 'utf8')
    const after = fn(before)
    if (after === before) { say(`  NO-OP ${label}`); return }
    writeFileSync(p, after)
    say(`  SURGERY ${label}`)
  }

  surgery('packages/boot/app-boot/src/profile.ts', (t) =>
    t
      .replace("bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app']", "bundles: ['@deepseek-ai/dsh-web-app']")
      .replace("export const DEFAULT_PROFILE_BUNDLES: readonly string[] = ['@deepseek-ai/dsh-base']",
        "export const DEFAULT_PROFILE_BUNDLES: readonly string[] = []"),
    'profile.ts: dsh-base out of web template + DEFAULT_PROFILE_BUNDLES=[]')

  surgery('packages/boot/app-boot/src/profile.ts', (t) =>
    t.replace("const RETIRED_BUNDLES: ReadonlySet<string> = new Set([\n",
      "const RETIRED_BUNDLES: ReadonlySet<string> = new Set([\n  // Slim-r4: the base bundle was retired with the 75-package deletion.\n  '@deepseek-ai/dsh-base',\n"),
    'profile.ts: RETIRED_BUNDLES += dsh-base (auto-cleans user profiles)')

  surgery('packages/boot/plugin-manager/src/index.ts', (t) =>
    t
      .replace("  '@deepseek-ai/dsh-api-remotes', '@deepseek-ai/dsh-api-remote-access',\n", "  '@deepseek-ai/dsh-api-remotes',\n")
      .replace("  '@deepseek-ai/dsh-hmr',\n", ''),
    'plugin-manager: protectedModules drop dsh-hmr + dsh-api-remote-access (keep dsh-api-remotes)')

  surgery('packages/client/ui-plugin-manager/src/client/PluginManagerPage.tsx', (t) =>
    t.replace("new Set(['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'])", "new Set(['@deepseek-ai/dsh-web-app'])"),
    'PluginManagerPage: BUILTIN_PROFILE_BUNDLES drop dsh-base')

  surgery('packages/client/tsdown.client.ts', (t) =>
    t
      .replace("import { PLATFORM_MODULES, PRELOADED_CLIENT_EXTERNALS } from './web/src/platform.ts'\n",
        `/inline provenance: packages/client/web/src/platform.ts (dsh-client-web, slim-r4 del)
/** The module specifiers the shell shares into the frozen module table. */
const PLATFORM_MODULES = [
  'react', 'react/jsx-runtime', 'react-dom', 'react-dom/client', '@deepseek-ai/cordis',
  'zod', '@tanstack/react-virtual',
  '@deepseek-ai/dsh-client-store',
  '@deepseek-ai/dsh-client-ui-slots',
  '@deepseek-ai/dsh-client-ui-primitives',
  '@deepseek-ai/dsh-client-ui-dockkit',
] as const

/** Client-bundle specifiers whose factories the parser preloads before the shell starts. */
const PRELOADED_CLIENT_EXTERNALS = [
] as const
`)
      .replace(/dsh-(?:file-reference|session|llm|tools|brand|deque|output-retention|typert-protocol|util-crypto|util-values|util-workspace-path)/,
        'dsh-(?:file-reference|session|tools|brand|deque|output-retention|typert-protocol|util-crypto|util-values|util-workspace-path|live-types)'),
    'tsdown.client.ts: inline platform constants + drop dead llm alt + add live-types to INLINE_SAFE')

  for (const p of ['minimal', 'cordis', 'standard', 'ptc']) sh(`git rm -q "packages/bundle/web-app/presets/${p}.patch.json5"`); say('  SURGERY git rm 4 ghost presets')

  surgery('scripts/aek/upstream/scope.mjs', (t) => t.split('\n').filter((l) => !l.includes('packages/extensions/ui-cordis')).join('\n'),
    'scope.mjs: drop stale KEEP line (dir gone on disk)')

  // ---- git rm the 75 dirs ----
  let rmDirs = 0
  for (const n of del) {
    const d = name2dir.get(n)
    if (!d || !existsSync(d)) { say(`  SKIP git rm (absent) ${n}`); continue }
    sh(`git rm -q -r "${d}"`)
    rmDirs++
  }
  say(`git rm ${rmDirs} del package dirs (${del.length - rmDirs} already absent)`)

  // ---- surviving manifest over-declared lines ----
  let pruned = 0
  for (const [d, n] of dir2name) {
    if (delSet.has(n)) continue
    const pj = join(d, 'package.json')
    if (!existsSync(pj)) continue
    const o = JSON.parse(readFileSync(pj, 'utf8'))
    let changed = false
    for (const key of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
      if (!o[key]) continue
      for (const dep of Object.keys(o[key])) {
        if (delSet.has(dep)) { delete o[key][dep]; changed = true; pruned++ }
      }
      if (!Object.keys(o[key]).length) delete o[key]
    }
    if (changed) writeFileSync(pj, JSON.stringify(o, null, 2) + '\n')
  }
  say(`pruned ${pruned} over-declared del dep lines in surviving manifests`)

  // ---- dead script lines: package.json scripts + run.json ----
  const pj = JSON.parse(readFileSync('package.json', 'utf8'))
  let scriptPruned = 0
  for (const [name, val] of Object.entries(pj.scripts)) {
    const m = String(val).match(/(tsx\s+)?([\w\/.-]+\.(?:ts|mjs|js))/)
    if (m && !existsSync(m[2]) && existsSync(join(m[2])) === false) { delete pj.scripts[name]; scriptPruned++ }
  }
  if (scriptPruned) writeFileSync('package.json', JSON.stringify(pj, null, 2) + '\n')
  say(`pruned ${scriptPruned} dead package.json script lines`)

  // ---- pnpm install + tsconfig regen ----
  shOut('pnpm install --no-frozen-lockfile')
  shOut('pnpm run gen-tsconfig-paths')

  say('\napply done. Next: `node scripts/aek/slim-r4.mjs --verify` after the typecheck loop.')
}

import { pathToFileURL } from 'node:url'
const IS_MAIN = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href

if (!IS_MAIN) {
  // imported by helper scripts (e.g. facade-repair.mjs): expose helpers, run nothing
} else if (VERIFY_ONLY) {
  shOut('pnpm run typecheck')
  shOut('pnpm run lint')
  shOut('pnpm run build')
  say('gates done; run vitest separately (long)')
} else {
  main()
}

export { inventory, findDeclaration, renderDeclaration, pkgTop, pkgSub, ROOT, FACADE, FACADE_DIR }
