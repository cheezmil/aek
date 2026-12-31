#!/usr/bin/env node
/**
 * slim-r5b — B 方案轮（用户 m16039 拍板）：连根剔 agent 对话族，宿主只留
 * 「cordis 底座 + webserver 宿主 + coraek + 8 插件 + 控制台 UI 族」。
 *
 * 默认无参 = 只读 plan（零副作用）：
 *   1. inventory（packages/vendor/apps 全量 @deepseek-ai/@cheezmil/@fixture 包）
 *   2. B 族 = 名字片段机械判定（见 B_FAMILY，cordis/typert/vendor/coraek/extensions 硬根 0 命中门）
 *   3. 产品根 seeds（web-app patch + 各 cordis.patch 字符串表 + coraek 全家 + aek 13 包 +
 *      scope 硬根 + 宿主 CLI 壳 + 桌面壳 + directory-picker 4 + credentials-local）
 *      —— 其中 B 族条目【不 seed】（= 待 scrub 的 patch 挂载行），其余 value-import BFS 闭包 = keep
 *   4. del = 全部 @deepseek-ai 包 − keep（fixture 永不进 del）
 *   5. 输出：del 清单 / 手术边（keep 侧活源码 value-import → del，逐文件）/ patch scrub 行 /
 *      manifest deps prune 行 / 硬根 0 命中 / B族∩keep（live 承重待裁名单）
 *
 * 规矩 ⑱ 两关门：plan 阶段人工通读 + probe（slim-r4-probe 同型探 keep 根）全过才谈 --apply。
 * 本脚本当前只有 plan 面（--apply 未实现，动盘另走轮内手术脚本）。
 */
import { execSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

const ROOT = resolve(new URL('..', import.meta.url).pathname, '..')
process.chdir(ROOT)
const APPLY = process.argv.includes('--apply')
if (APPLY) { console.error('slim-r5b: --apply 未实现（轮内手术另走）'); process.exit(2) }

/** ---------------------------------------------------------------- inventory */
function inventory() {
  const SKIP = new Set(['node_modules', 'dist', 'lib', 'coverage', '.git'])
  const dir2name = new Map()
  const scan = (d) => {
    for (const f of readdirSync(d)) {
      const fp = join(d, f)
      const st = statSync(fp)
      if (st.isDirectory() && !SKIP.has(f)) scan(fp)
      else if (f === 'package.json') {
        try {
          const pj = JSON.parse(readFileSync(fp, 'utf8'))
          if (pj.name) dir2name.set(pj.name, relative(ROOT, fp).replace(/\/package\.json$/, ''))
        } catch {}
      }
    }
  }
  for (const p of readdirSync('packages')) { const t = join('packages', p); if (statSync(t).isDirectory()) scan(t) }
  for (const p of readdirSync('apps')) { const t = join('apps', p); if (statSync(t).isDirectory()) scan(t) }
  for (const p of readdirSync('vendor')) { const t = join('vendor', p); if (statSync(t).isDirectory()) scan(t) }
  return dir2name
}

/** value-import 依赖（多行/子路径安全，type-only 边跳过；与 /tmp/final-keep.mjs 同口径） */
function valDeps(pkg, dir) {
  const deps = new Set()
  const walk = (d) => {
    let es; try { es = readdirSync(d, { withFileTypes: true }) } catch { return }
    for (const e of es) {
      if (e.isDirectory()) {
        if (!['node_modules', 'dist', 'lib', 'coverage', 'tests', 'test', '__tests__', 'fixtures', 'esbuild'].includes(e.name)) walk(join(d, e.name))
        continue
      }
      if (!/\.(ts|tsx|mts|cts|mjs|js|cjs)$/.test(e.name)) continue
      if (/\.d\.ts$|\.spec\.|\.test\.|\.e2e\.|fixture|mock|\.min\.js/i.test(e.name)) continue
      const txt = readFileSync(join(d, e.name), 'utf8')
      const top = (t) => t.split('/').slice(0, 2).join('/')
      const reMl = /(?:import|export)\s+(type\s+)?([A-Za-z0-9_$\s{},*]+?)\s+from\s+["'](@deepseek-ai\/[^"']+|@cheezmil\/[^"']+)["']/g
      for (const m of txt.matchAll(reMl)) { if (m[1]) continue; deps.add(top(m[3])) }
      for (const m of txt.matchAll(/(?:^|\n)\s*import\s+["'](@deepseek-ai\/[^"']+|@cheezmil\/[^"']+)["']/g)) deps.add(top(m[1]))
      for (const m of txt.matchAll(/require\(\s*["'](@deepseek-ai\/[^"']+|@cheezmil\/[^"']+)["']/g)) deps.add(top(m[1]))
      for (const m of txt.matchAll(/import\(\s*["'](@deepseek-ai\/[^"']+|@cheezmil\/[^"']+)["']/g)) deps.add(top(m[1]))
    }
  }
  for (const sub of ['src', 'lib', 'electron', '.']) { const p = join(dir, sub); if (existsSync(p)) walk(p) }
  return deps
}

/** patch 字符串表 name: 行（单/双引号都认 —— #65 教训；子路径归顶层包） */
function patchNames(file) {
  const txt = readFileSync(file, 'utf8')
  const out = []
  for (const m of txt.matchAll(/["']?name["']?\s*:\s*["'](@[^"']+)["']/g)) out.push(m[1].split('/').slice(0, 2).join('/'))
  return out
}
function allPatchFiles() {
  const out = []
  const walk = (d) => {
    let es; try { es = readdirSync(d, { withFileTypes: true }) } catch { return }
    for (const e of es) {
      if (e.isDirectory()) { if (!SKIP.has(e.name)) walk(join(d, e.name)); continue }
      if (e.name === 'cordis.patch.json5' || e.name === 'cordis.patch.yml') out.push(relative(ROOT, join(d, e.name)))
    }
  }
  const SKIP = new Set(['node_modules', 'dist', 'lib', 'coverage'])
  for (const base of ['packages', 'apps']) walk(base)
  return out
}

/** ---------------------------------------------------------------- B 族判定 */
/** 名字片段：命中即 B 族（agent 对话引擎 + 其配套）。fixture/cordis/typert/coraek 永不命中（见 redline）。 */
const B_FAMILY = [
  'agent',            // dsh-agent / dsh-agent-default-model / dsh-agent-preset-registry
  'subagent',         // dsh-subagent / dsh-tool-subagent
  'llm',              // dsh-llm / dsh-llm-retry / dsh-session-title-llm / dsh-deepseek-*
  'deepseek',         // dsh-deepseek-account（m15985 点名）
  'compaction',
  'session',          // 15 个 session-* 全族
  'goal',
  'skill',            // dsh-skill（@cheezmil/aek-skill-manager 不命中）
  'feedback',         // dsh-message-feedback / dsh-command-feedback
  'command',          // dsh-commands / dsh-command / dsh-native-command
  'token-meter',
  'system-prompt',
  'spill',
  'shell',
  'jobs',
  'ptc',
  'subprocess',
  'attachment',
  'office-to-pdf',
  'output-retention',
  'schedule',
  'user-approval',
  'user-questions',
  'permission',
  'chat',             // 对话 UI 族 dsh-client-ui-chat
  'conversation',     // 对话 UI 族 dsh-client-ui-conversation
  'todo',             // dsh-tool-todo
  'account',          // dsh-api-account-controller（deepseek-account 配套）
  'terminal',         // dsh-api-terminal-controller（对话终端工具）
  'sandbox',          // dsh-sandbox / dsh-sandbox-policy（对话工具沙箱）
  'storage',          // 对话存储域 3 包
  'input-trigger',    // 对话输入条 @ 触发器
  'working-directory',// dsh-working-directory（会话工作目录）
  'workspace-changes',// 对话产物跟踪
  'workspace-controller', // 对话 workspace API
  'workspace-files',  // 对话 workspace files API
  'open-in-app',      // dsh-host-open-in-app（会话文件 open-in-app）
]
const B_EXACT = ['dsh-workspace'] // 局部名精确匹配（'workspace' 片段会误伤 util-workspace-path）
const isB = (name) => {
  // ⚠ 匹配对象必须是局部名（去掉 @deepseek-ai/ scope）——首跑 bug：片段 'deepseek' 命中 scope 本身，89 seeds 全被误剔（m16132）
  if (!name.startsWith('@deepseek-ai/')) return false
  const local = name.slice('@deepseek-ai/'.length)
  if (/cordis|typert|coraek/.test(local)) return false // 硬根永不 B
  if (B_EXACT.includes(local)) return true
  return B_FAMILY.some((f) => local.includes(f))
}

/** 硬根（规矩 ㉑）：cordis 底层 + coraek + extensions + typert + vendor，del 命中即 fatal */
const REDLINE = (rel) =>
  rel.startsWith('vendor/') ||
  rel.startsWith('packages/typert/') ||
  rel.startsWith('packages/extensions/') ||
  rel.includes('cordis') ||
  rel.startsWith('packages/aek/base/coraek') ||
  rel.includes('coraek')
const isRedlinePkg = (name, dir) => REDLINE(dir) || /cordis|typert/.test(name)

/** ---------------------------------------------------------------- 计算 */
const dir2name = inventory()
const all = [...dir2name.keys()].sort()
const dsai = all.filter((n) => n.startsWith('@deepseek-ai/'))
console.log(`磁盘总包 ${all.length}（@deepseek-ai ${dsai.length}）`)

// seeds：产品根（B 族条目也入种子算闭包——闭包决定 keep 形状；B 族包随后经 bKeep 手术拔除）
const seeds = new Set()
for (const f of allPatchFiles()) for (const n of patchNames(join(ROOT, f))) seeds.add(n)
for (const n of ['@deepseek-ai/dsh', '@cheezmil/aek-desktop']) if (dir2name.has(n)) seeds.add(n)
for (const [n] of dir2name) if (n.startsWith('@cheezmil/')) seeds.add(n) // aek 全家 + coraek + hotkeys + aekpuh + prevent…
for (const [n, d] of dir2name) {
  const rel = d
  if (rel.startsWith('vendor/') || rel.startsWith('packages/typert') || rel.startsWith('packages/extensions')) seeds.add(n)
}
for (const n of [
  '@deepseek-ai/dsh-host-directory-picker-native',
  '@deepseek-ai/dsh-host-directory-picker-browse',
  '@deepseek-ai/dsh-client-ui-directory-picker-native',
  '@deepseek-ai/dsh-client-ui-directory-picker-browse',
  '@deepseek-ai/dsh-credentials-local', // #58 有意恢复的 required provider
  '@deepseek-ai/dsh-hmr',              // 宿主 dev HMR 链（coraek-profile patch id:"hmr" 字符串表挂载）
  '@deepseek-ai/dsh-client-hmr',
]) if (dir2name.has(n)) seeds.add(n)

const missingSeeds = [...seeds].filter((s) => !dir2name.has(s))
console.log(`seeds ${seeds.size}（其中 B 族 ${[...seeds].filter((s) => isB(s)).length}；缺目录 ${missingSeeds.length ? missingSeeds.join(' ') : '无'}）`)

// value BFS 闭包
const parent = new Map()
const queue = [...seeds].filter((s) => dir2name.has(s))
for (const s of queue) parent.set(s, null)
while (queue.length) {
  const p = queue.shift()
  for (const d of valDeps(p, dir2name.get(p))) {
    if (dir2name.has(d) && !parent.has(d)) { parent.set(d, p); queue.push(d) }
  }
}
const keepAll = [...parent.keys()]
const baseDel = dsai.filter((n) => !parent.has(n))          // 闭包外 → 直接删
const bKeep = keepAll.filter((n) => isB(n))                  // B 族承重 → 手术拔除（本轮同删）
const del = [...new Set([...baseDel, ...bKeep])].sort()      // 最终删集
const finalDel = new Set(del)
const keep = keepAll.filter((n) => !bKeep.includes(n))       // 最终留集
console.log(`KEEP 闭包 ${keepAll.length} | 闭包外删 ${baseDel.length} | B族承重手术删 ${bKeep.length} → 最终 KEEP ${keep.length} | DELETE ${del.length}`)

// 硬根 0 命中门
const redHits = del.filter((n) => isRedlinePkg(n, dir2name.get(n)))
console.log(`\n===== 硬根门：del 命中 ${redHits.length}（必须 0）=====`)
for (const n of redHits) console.log('  FATAL ' + n + ' @ ' + dir2name.get(n))

// B 族 ∩ keep（本轮要手术拔除的名单）
console.log(`\n===== B族承重（闭包内，本轮手术拔除）${bKeep.length} =====`)
for (const n of bKeep.sort()) console.log('  ' + n + ' @ ' + dir2name.get(n))

// 手术边：最终 keep 侧活源码 → 最终 del（逐文件；value 与 type-only 分列）
console.log('\n===== 手术边（keep 侧 value-import → 最终 del，逐文件，必须切）=====')
const surgery = new Map() // delPkg -> Set<line>
const typeOnly = new Map() // delPkg -> Set<file>
for (const k of keep) {
  const dir = dir2name.get(k)
  const files = []
  const walk = (d) => {
    let es; try { es = readdirSync(d, { withFileTypes: true }) } catch { return }
    for (const e of es) {
      if (e.isDirectory()) {
        if (!['node_modules', 'dist', 'lib', 'coverage', 'tests', 'test', '__tests__', 'fixtures', 'esbuild'].includes(e.name)) walk(join(d, e.name))
        continue
      }
      if (!/\.(ts|tsx|mts|cts|mjs|js|cjs)$/.test(e.name)) continue
      if (/\.d\.ts$|\.spec\.|\.test\.|\.e2e\.|fixture|mock|\.min\.js/i.test(e.name)) continue
      files.push(relative(ROOT, join(d, e.name)))
    }
  }
  for (const sub of ['src', 'electron', '.']) { const p = join(dir, sub); if (existsSync(p)) walk(p) }
  for (const f of files) {
    const txt = readFileSync(join(ROOT, f), 'utf8')
    for (const m of txt.matchAll(/(?:import|export)\s+(type\s+)?([A-Za-z0-9_$\s{},*]+?)\s+from\s+["'](@deepseek-ai\/[^"']+|@cheezmil\/[^"']+)["']/g)) {
      const topPkg = m[3].split('/').slice(0, 2).join('/')
      if (!finalDel.has(topPkg)) continue
      if (m[1]) { if (!typeOnly.has(topPkg)) typeOnly.set(topPkg, new Set()); typeOnly.get(topPkg).add(f) }
      else { if (!surgery.has(topPkg)) surgery.set(topPkg, new Set()); surgery.get(topPkg).add(`${f}  (from ${k})`) }
    }
    for (const m of txt.matchAll(/(?:^|\n)\s*import\s+["'](@deepseek-ai\/[^"']+|@cheezmil\/[^"']+)["']/g)) {
      const topPkg = m[1].split('/').slice(0, 2).join('/')
      if (finalDel.has(topPkg)) { if (!surgery.has(topPkg)) surgery.set(topPkg, new Set()); surgery.get(topPkg).add(`${f}  (from ${k}, 副作用 import)`) }
    }
  }
}
let surgeryEdges = 0
for (const [t, fs] of [...surgery].sort()) {
  surgeryEdges += fs.size
  console.log(`\n  → ${t}（${dir2name.get(t)}）被 ${[...fs].length} 处 keep 活源码 value 引用（必须切）：`)
  for (const l of [...fs].sort()) console.log('      ' + l)
}
console.log(`\nvalue 手术边合计 ${surgeryEdges} 处，涉及 ${surgery.size} 个 del 包`)
let typeOnlyN = 0
for (const [t, fs] of [...typeOnly].sort()) {
  typeOnlyN += fs.size
  console.log(`  type-only → ${t}：${fs.size} 文件（${[...fs].slice(0, 5).join(', ')}${fs.size > 5 ? ' …' : ''}）← 删包后 d.ts 缺失，typecheck 会红，顺手切`)
}
console.log(`type-only 边合计 ${typeOnlyN} 文件，涉及 ${typeOnly.size} 个 del 包`)

// patch scrub 行
console.log('\n===== patch 挂载行指向最终 del（scrub 名单）=====')
for (const f of allPatchFiles()) {
  const lines = readFileSync(join(ROOT, f), 'utf8').split('\n')
  lines.forEach((ln, i) => {
    const m = ln.match(/["']?name["']?\s*:\s*["'](@[^"']+)["']/)
    if (!m) return
    const topPkg = m[1].split('/').slice(0, 2).join('/')
    if (finalDel.has(topPkg)) console.log(`  ${f}:${i + 1}  name: "${topPkg}"`)
  })
}

// manifest deps prune
console.log('\n===== manifest workspace deps 指向 del（prune 名单）=====')
for (const [n, d] of dir2name) {
  if (!finalDel.has(n)) continue
  const pjf = join(ROOT, d, 'package.json')
  try {
    const pj = JSON.parse(readFileSync(pjf, 'utf8'))
    const deps = { ...pj.dependencies, ...pj.devDependencies, ...pj.peerDependencies, ...pj.optionalDependencies }
    const bad = Object.keys(deps).filter((dd) => dir2name.has(dd) && !finalDel.has(dd))
    if (bad.length) console.log(`  ${n}（del）deps 还挂着 keep 包：${bad.join(' ')} ← 无需 prune（del 目录整体消失）`)
  } catch {}
}
for (const [n, d] of dir2name) {
  if (finalDel.has(n)) continue
  const pjf = join(ROOT, d, 'package.json')
  try {
    const pj = JSON.parse(readFileSync(pjf, 'utf8'))
    const deps = { ...pj.dependencies, ...pj.devDependencies, ...pj.peerDependencies }
    const bad = Object.keys(deps).filter((dd) => finalDel.has(dd))
    if (bad.length) console.log(`  ${n}（keep）deps 指向 del：${bad.join(' ')} ← prune 行`)
  } catch {}
}

console.log('\n===== del 清单 =====')
for (const n of del.sort()) console.log(`  ${n}  (${dir2name.get(n)})`)
