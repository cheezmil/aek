#!/usr/bin/env node
/**
 * AEK 包内死代码普查 —— 机械只读扫描（用户 m00063「干吧」授权 (a) 包内死 export 普查，
 * 承接 m21134 讨论轮选项 (a)；(c) 内联无活靶、整包删除已到不动点，见 live todo）
 *
 * 设计原则（犯过错 #30/#31 教训）：候选集 = 脚本机械产出，不手挑符号；本脚本零副作用，
 * 只打印分组清单给用户逐组拍板。双关门：--probe=<symbol> 先验已知必活符号应 ext>0。
 *
 * 对象面：
 *   候选面 = packages/** 非测试源码（.ts/.mts/.cts/.js/.mjs/.cjs，排除 node_modules/lib/
 *            dist/out/build/vendor/*.d.ts）的顶层具名 export（含 `export {a as b}` 的 b、
 *            `export {x} from '...'` 再导出、`export * as ns` 的 ns；不含 default）
 *   消费面 = 全仓源码（packages/** + apps/** + scripts/**，含测试；扩展面 .ts/.mts/.cts/.tsx/
 *            .js/.mjs/.cjs/.jsx —— #92：React webui 消费面是 .tsx，必须计入，否则 .ts 里仅被
 *            .tsx 消费的值符号被误判 DEAD 而误删）
 * 判定（保守，宁多勿少——误判活=漏删可再扫；误判死=误删靠双关门拦）：
 *   符号名 S 在文件 C（C≠声明文件）出现标识符词面，且：
 *     同包：C.pkgRoot === 声明包根            → int++
 *     异包：C import 了声明包 bare name（任意子路径），或 C 的相对/动态 specifier 可解析到
 *            声明文件绝对路径                → ext++（否则记 phantom，不计）
 * 分类：DEAD = ext=0 且 int=0（摘 export 关键字安全）；INT-ONLY = ext=0 且 int>0（仅包内
 * 用，可降为模块私有）；EXT-TESTS-ONLY = ext>0 但全部命中在测试文件（生产不用的公开 API）；
 * LIVE 其余。局限（已标注）：词面匹配含注释/字符串误命中（偏保守）；`export *` 匿名再导出
 * 靠目标文件自身声明覆盖；default 导出不在候选面；跨模块同名符号互相计入（偏保守）。
 *
 * 用法：node scripts/aek/dead-export-census.mjs            # 只读，stdout 打印分组 markdown
 *       node scripts/aek/dead-export-census.mjs --json     # JSON 输出（供后续删集脚本消费）
 *       node scripts/aek/dead-export-census.mjs --probe=cordis --probe=createScope
 */

import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import ts from 'typescript'

// scripts/aek/x.mjs → 仓根（犯过错 #85：先打印+验一次，不硬编码；同仓脚本 idiom）
const ROOT = path.resolve(new URL('..', import.meta.url).pathname, '..')
console.error(`[dead-export-census] repo root = ${ROOT}`)
if (!fs.existsSync(path.join(ROOT, 'packages')) || !fs.existsSync(path.join(ROOT, 'pnpm-workspace.yaml'))) {
  console.error(`[dead-export-census] FATAL: ${ROOT} 不像仓根（packages/pnpm-workspace.yaml 缺失），终止`)
  process.exit(1)
}

const SRC_EXTS = new Set(['.ts', '.mts', '.cts', '.tsx', '.js', '.mjs', '.cjs', '.jsx'])
const DENY_DIRS = new Set(['node_modules', 'lib', 'dist', 'out', 'build', 'vendor', '.git'])
const ARGS = new Set(process.argv.slice(2))
const PROBE = process.argv.slice(2).filter(a => a.startsWith('--probe=')).map(a => a.slice('--probe='.length))

// ---------- 1. 收集源码文件 ----------
function walk(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.') || DENY_DIRS.has(e.name)) continue
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p, out)
    else if (SRC_EXTS.has(path.extname(e.name)) && !e.name.endsWith('.d.ts')) out.push(p)
  }
}
const files = []
for (const top of ['packages', 'apps', 'scripts']) {
  const d = path.join(ROOT, top)
  if (fs.existsSync(d)) walk(d, files)
}
console.error(`[dead-export-census] source files = ${files.length}`)

// ---------- 2. 每文件元信息：包根（就近 package.json）/ 包名 / 测试标记 ----------
const pkgRootCache = new Map() // dir -> {dir,name}|null
function findPkgRoot(dir) {
  const chain = []
  let d = dir
  while (true) {
    if (pkgRootCache.has(d)) { const r = pkgRootCache.get(d); for (const k of chain) pkgRootCache.set(k, r); return r }
    chain.push(d)
    if (fs.existsSync(path.join(d, 'package.json'))) {
      let name = null
      try { name = JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')).name } catch { /* 解析失败按无包名 */ }
      const r = name ? { dir: d, name } : { dir: d, name: null }
      for (const k of chain) pkgRootCache.set(k, r)
      return r
    }
    if (d === ROOT) { for (const k of chain) pkgRootCache.set(k, null); return null }
    d = path.dirname(d)
  }
}
const fileMeta = new Map() // abs -> meta
for (const abs of files) {
  const rel = path.relative(ROOT, abs)
  const meta = { abs, rel, pkgRoot: null, pkgName: null, isTest: false, bare: new Set(), relResolved: new Set(), text: '' }
  if (rel.startsWith('packages/') || rel.startsWith('apps/')) {
    const pr = findPkgRoot(path.dirname(abs))
    meta.pkgRoot = pr ? pr.dir : null
    meta.pkgName = pr ? pr.name : null
  }
  meta.isTest = /(^|\/)(tests?|__tests__)(\/|$)/.test(rel) || /\.(test|spec)\.[cm]?[jt]s$/.test(path.basename(abs))
  fileMeta.set(abs, meta)
}

// ---------- 3. 解析：导出候选 + import specifier + 标识符倒排 ----------
const EXTS = ['.ts', '.mts', '.cts', '.js', '.mjs', '.cjs']
function resolveRelTargets(spec, fromDir) {
  const out = new Set()
  const joined = path.resolve(fromDir, spec)
  const lastSlash = joined.lastIndexOf('/')
  const base = lastSlash >= 0 ? joined.slice(lastSlash + 1) : joined
  const hasExt = EXTS.some(x => base.endsWith(x))
  const variants = [joined]
  if (hasExt) {
    const stem = base.slice(0, base.length - path.extname(base).length)
    const dirPart = lastSlash >= 0 ? joined.slice(0, lastSlash + 1) : ''
    for (const e of EXTS) variants.push(dirPart + stem + e)
    for (const e of EXTS) variants.push(dirPart + stem + '/index' + e)
  } else {
    for (const e of EXTS) variants.push(joined + e)
    for (const e of EXTS) variants.push(joined + '/index' + e)
  }
  for (const v of variants) {
    try { if (fs.statSync(v).isFile()) out.add(v) } catch { /* 不存在 */ }
  }
  return out
}

function bareRoot(spec) {
  const seg = spec.split('/')
  return seg.length > 1 && seg[0].startsWith('@') ? seg.slice(0, 2).join('/') : seg[0]
}

const candidates = [] // {name, file, start, kind, pkgRoot, pkgName}
const idIndex = new Map() // token -> Set<file abs>
const sfCache = new Map() // abs -> ts.SourceFile

for (const abs of files) {
  const meta = fileMeta.get(abs)
  meta.text = fs.readFileSync(abs, 'utf8')
  const kind = /\.(mjs|cjs|js|jsx)$/.test(abs) && !abs.endsWith('.ts') && !abs.endsWith('.tsx') ? ts.ScriptKind.JS : ts.ScriptKind.TS
  const sf = ts.createSourceFile(abs, meta.text, ts.ScriptTarget.Latest, true, kind)
  sfCache.set(abs, sf)

  // 静态 import / export-from / 动态 import('...') / require('...')
  const bare = new Set()
  const rel = new Set()
  const consume = (specNode) => {
    if (!specNode || specNode.kind !== ts.SyntaxKind.StringLiteral) return
    const spec = specNode.text
    if (spec.startsWith('.') || spec.startsWith('/') || spec.startsWith('data:')) {
      for (const t of resolveRelTargets(spec, path.dirname(abs))) rel.add(t)
      return
    }
    if (/^[a-z]+:/.test(spec)) return
    bare.add(bareRoot(spec))
  }
  ts.forEachChild(sf, (n) => {
    if (ts.isImportDeclaration(n)) consume(n.moduleSpecifier)
    else if (ts.isExportDeclaration(n) && n.moduleSpecifier) consume(n.moduleSpecifier)
    else if (ts.isExpressionStatement(n) && ts.isCallExpression(n.expression)
      && ts.isIdentifier(n.expression.expression) && n.expression.expression.text === 'import'
      && n.expression.arguments[0]?.kind === ts.SyntaxKind.StringLiteral) {
      consume(n.expression.arguments[0])
    } else if (ts.isVariableStatement(n)) {
      for (const d of n.declarationList.declarations) {
        if (ts.isVariableDeclaration(d) && d.initializer && ts.isCallExpression(d.initializer)
          && ts.isIdentifier(d.initializer.expression) && d.initializer.expression.text === 'require'
          && d.initializer.arguments[0]?.kind === ts.SyntaxKind.StringLiteral) {
          consume(d.initializer.arguments[0])
        }
      }
    }
  })
  meta.bare = bare
  meta.relResolved = rel

  // 顶层具名导出（候选只收 packages/** 非测试、且非 .tsx/.jsx —— 本轮候选面限定 .ts/.js 家族，
  // 消费面含 .tsx/.jsx（React webui）以正确计 int/ext；误判活=漏删可再扫，误判死=误删（#92 教训））
  if (abs.startsWith(path.join(ROOT, 'packages')) && !meta.isTest && !/\.(tsx|jsx)$/.test(abs)) {
    const decl = (name, node, kindTag) => candidates.push({ name, file: abs, start: node.getStart(sf), kind: kindTag, pkgRoot: meta.pkgRoot, pkgName: meta.pkgName })
    ts.forEachChild(sf, (n) => {
      const isExport = ts.getModifiers(n)?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)
      if (isExport && ts.isVariableStatement(n)) {
        for (const d of n.declarationList.declarations) if (ts.isIdentifier(d.name)) decl(d.name.text, d, 'var')
      } else if (isExport && (ts.isFunctionDeclaration(n) || ts.isClassDeclaration(n)) && n.name) {
        decl(n.name.text, n, ts.isFunctionDeclaration(n) ? 'fn' : 'class')
      } else if (isExport && (ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n) || ts.isEnumDeclaration(n) || ts.isModuleDeclaration(n))) {
        decl(n.name.text, n, 'type')
      } else if (ts.isExportDeclaration(n) && n.namedExports) {
        for (const se of n.namedExports.elements) {
          const name = se.propertyName ? se.propertyName.text : se.name.text
          decl(name, n, n.moduleSpecifier ? 'reexp' : 'named')
        }
      } else if (ts.isExportDeclaration(n) && n.star && n.exportClause && n.exportClause.kind === ts.SyntaxKind.Identifier) {
        decl(n.exportClause.text, n, 'ns')
      }
    })
  }

  // 标识符词面倒排（含注释/字符串误命中——保守方向）
  const re = /[A-Za-z_$][A-Za-z0-9_$]*/g
  let m
  while ((m = re.exec(meta.text))) {
    const tok = m[0]
    let s = idIndex.get(tok)
    if (!s) { s = new Set(); idIndex.set(tok, s) }
    s.add(abs)
  }
}

// ---------- 4. 消费面统计 ----------
const lineOfStart = new Map() // "abs:start" -> line
function lineOf(abs, start) {
  const key = abs + ':' + start
  if (!lineOfStart.has(key)) lineOfStart.set(key, fileMeta.get(abs).text.slice(0, start).split('\n').length)
  return lineOfStart.get(key)
}

for (const c of candidates) {
  c.ext = 0; c.extTests = 0; c.int = 0; c.intTests = 0; c.phantom = 0; c.consumers = []
  const s = idIndex.get(c.name)
  if (!s) continue
  for (const f of s) {
    if (f === c.file) continue
    const meta = fileMeta.get(f)
    if (meta.pkgRoot === c.pkgRoot) {
      c.int++
      if (meta.isTest) c.intTests++
      if (c.consumers.length < 5) c.consumers.push(meta.rel + ' (int)')
    } else {
      const bareEv = c.pkgName && meta.bare.has(c.pkgName)
      const relEv = meta.relResolved.has(c.file)
      if (bareEv || relEv) {
        c.ext++
        if (meta.isTest) c.extTests++
        if (c.consumers.length < 5) c.consumers.push(meta.rel + (bareEv ? ' (ext:bare)' : ' (ext:rel)'))
      } else c.phantom++
    }
  }
  if (c.ext === 0 && c.int === 0) c.cls = 'DEAD'
  else if (c.ext === 0) c.cls = 'INT-ONLY'
  else if (c.ext - c.extTests === 0) c.cls = 'EXT-TESTS-ONLY'
  else c.cls = 'LIVE'
}

// ---------- 5. 报告 ----------
function mdLine(c) {
  const f = path.relative(ROOT, c.file)
  return `- \`${c.name}\` (${c.kind}) ${f}:${lineOf(c.file, c.start)} — int:${c.int} ext:${c.ext} phantom:${c.phantom} — 例: ${c.consumers.join(', ') || '—'}`
}

if (ARGS.has('--json')) {
  for (const c of candidates) c.line = lineOf(c.file, c.start)
  console.log(JSON.stringify({ root: ROOT, files: files.length, candidates: candidates.length, probe: PROBE, items: candidates }, null, 0))
} else {
  const byPkg = new Map()
  for (const c of candidates) {
    const key = c.pkgRoot ?? '(root)'
    if (!byPkg.has(key)) byPkg.set(key, [])
    byPkg.get(key).push(c)
  }
  const totals = { DEAD: 0, 'INT-ONLY': 0, 'EXT-TESTS-ONLY': 0, LIVE: 0 }
  for (const c of candidates) totals[c.cls]++

  console.log(`# 包内死 export 普查（只读）— ${new Date().toISOString().slice(0, 10)}`)
  console.log(`\n消费面 ${files.length} 文件；候选 ${candidates.length}；DEAD=${totals.DEAD} INT-ONLY=${totals['INT-ONLY']} EXT-TESTS-ONLY=${totals['EXT-TESTS-ONLY']} LIVE=${totals.LIVE}`)
  if (PROBE.length) {
    for (const p of PROBE) {
      const hits = candidates.filter(c => c.name === p)
      console.log(`\n## probe \`${p}\``)
      if (!hits.length) { console.log('  （无候选——可能是 default 导出或不在候选面）'); continue }
      for (const c of hits) console.log('  ' + mdLine(c))
    }
  }
  const sorted = [...byPkg.entries()].sort((a, b) => {
    const da = a[1].filter(x => x.cls === 'DEAD').length, db = b[1].filter(x => x.cls === 'DEAD').length
    return db - da || a[0].localeCompare(b[0])
  })
  for (const [dir, cs] of sorted) {
    const dead = cs.filter(c => c.cls === 'DEAD')
    const intOnly = cs.filter(c => c.cls === 'INT-ONLY')
    const extT = cs.filter(c => c.cls === 'EXT-TESTS-ONLY')
    if (!dead.length && !intOnly.length && !extT.length) continue
    let pkgName
    if (dir === '(root)') pkgName = '(repo root / scripts 等)'
    else { try { pkgName = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).name } catch { pkgName = '(unknown)' } }
    const rel = path.relative(ROOT, dir)
    console.log(`\n## ${pkgName} (${rel}) — DEAD ${dead.length} / INT-ONLY ${intOnly.length} / EXT-TESTS-ONLY ${extT.length}`)
    if (dead.length) { console.log('### DEAD（全仓无 import 证据且包内无引用——摘 export 关键字安全）'); for (const c of dead) console.log(mdLine(c)) }
    if (extT.length) { console.log('### EXT-TESTS-ONLY（仅测试消费，生产不用）'); for (const c of extT) console.log(mdLine(c)) }
    if (intOnly.length) { console.log('### INT-ONLY（仅包内消费——可摘 export 降为模块私有）'); for (const c of intOnly) console.log(mdLine(c)) }
  }
}
