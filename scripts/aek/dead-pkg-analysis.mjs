#!/usr/bin/env node
/**
 * AEK 最小控制台剔除轮 —— 机械闭包分析 + 原子执行（b79 权威规格 + 用户 m01718/m01719 批准方案）
 *
  * 设计原则（犯过错 #30 的教训）：删除集 = 脚本算出的闭包补集，绝不手挑包名。
  *   keep = 固定根 ∪ 瘦 patch 后注册目标 ∪ apps/cli 源码 import
  *   delete = 全仓命名包 − keep（BFS 闭包，沿 workspace 依赖边）
  *   犯过错 #34 修复：BFS 不沿两个 bundle 根（packages/bundle/{base,web-app}）的
  *   manifest deps 边走——bundle manifest 是 npm 打包便利（过声明），运行时真源
  *   是 patch 注册行；沿 manifest 边走会让 LLM/agent 家族（如 packages/llm/*）
  *   被"用过声明的依赖"永久保留。
 *
 * 用法（默认只读，零副作用；`--yes` 才动）：
 *   node scripts/aek/dead-pkg-analysis.mjs            # 分析 + 打印删集
 *   node scripts/aek/dead-pkg-analysis.mjs --json     # 分析，JSON 输出（供脚本消费）
 *   node scripts/aek/dead-pkg-analysis.mjs --yes      # 原子执行：瘦 patch → git rm 删集
 *                                                      #   → 剪幸存 manifest/tsconfig/vitest 依赖行
 *
 * 瘦 composition 规格（b79 权威规格，按 patch 条目的 id 键控）：
 *   base insert 79 → 21（BASE_KEEP）；web-app insert 86 → 33（WEBAPP_KEEP 27 + CLIENT_INFRA 7），
 *   disable 操作 16 → 1（仅目标仍存活者），config 操作 3 → 0（目标全随 base 引擎删除）。
 *   coraek-profile 9 条不动。
 */

import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import JSON5 from 'json5'

const REPO = path.resolve(new URL('..', import.meta.url).pathname, '..')

// ---------------------------------------------------------------- keep 规格
/** base insert 注册（79 条）中保留的 21 条 id（b79 BASE_KEEP） */
const BASE_KEEP = new Set([
  'tool-plugin-manager',
  'plugin-manager',
  'timer',
  'hmr',
  'session',
  'typert',
  'typert-loader',
  'typert-gateway',
  'remote-access',
  'plugin-package-inventory-deepseek',
  'config-editor',
  'settings',
  'authorization',
  'deepseek-account',
  'credentials',
  'session-persistence-jsonl',
  'storage',
  'storage-json',
  'storage-domain',
  'session-projection',
  'session-projection-cache',
])

/** web-app insert 注册（86 条）中保留的 27 条 id（b79 WEBAPP_KEEP） */
const WEBAPP_KEEP = new Set([
  'open-in-app',
  'workspace',
  'session-reference',
  'file-reference-local',
  'session-stats',
  'session-turn-outline',
  'directory-picker',
  'plugin-inventory',
  'session-controller',
  'job-controller',
  'terminal-controller',
  'workspace-files',
  'schedule',
  'account-controller',
  'settings-controller',
  'workspace-controller',
  'cordis-host-runner',
  'cordis-inspect-providers',
  'web-startup',
  'webserver',
  'web-runtime',
  'harness-dev-context',
  'api-remotes',
  'cordis-client-runner',
  'office-to-pdf',
  'workspace-changes',
  'agent-preset-registry',
])

/**
 * client 基础设施注册（7 条 id）——宿主/控制台承重（m05084 的 45 包承重组）：
 * browser session 认证（connection，trustLoopback 修复所在）、client module 注册表
 * （modules/resources）、locale/shortcuts、dev HMR、file-upload。旧 webui 面板
 * （dsh-client-ui-*，52 条）全部剔除。
 */
const CLIENT_INFRA = new Set(['client-hmr', 'modules', 'connection', 'file-upload', 'locale', 'shortcuts', 'resources'])

/** apps/cli 源码真实 import 的 6 个包（其余 manifest 行全剪） */
const CLI_IMPORTS = [
  '@deepseek-ai/dsh-app-boot',
  '@deepseek-ai/dsh-home-paths',
  '@deepseek-ai/dsh-launch-environment',
  '@deepseek-ai/dsh-http-proxy',
  '@deepseek-ai/dsh-cmdline',
  '@deepseek-ai/dsh-atomic-write',
]

/** 固定根目录（永不删） */
const FIXED_ROOT_DIRS = [
  'apps/aek-web',
  'apps/aek-desktop/v0',
  'apps/cli',
  'packages/bundle/base',
  'packages/bundle/web-app',

  'packages/aek/base/coraek-profile',
  'python/sdk-runtime',
]
const FIXED_ROOT_PREFIXES = [
  'packages/aek',
  'vendor',
  'packages/typert',
  'native/system',
]
/** 测试 fixture 永不删（@fixture 命名包 / tests/fixtures 子树） */
const isFixture = (dirRel, name) =>
  name?.startsWith('@fixture') || dirRel.includes('/tests/fixtures/')

/**
 * 犯过错 #35：数据目录里的 package.json（skill 模板、脚手架等）不是 pnpm workspace 包。
 * pnpm-workspace.yaml 的包 glob 是 packages 两层子目录、packages/aek 家族、
 * vendor 一层、apps 一层等——
 * 任何「嵌套在另一个包目录内部」的 package.json 都是数据，不是包。
 * 判据：向上走到仓库根，途中出现任何 package.json = 在别的包内 = 数据目录。
 */
function isInsideAnotherPackage(dir) {
  let p = path.dirname(dir)
  while (p.length >= REPO.length) {
    if (p === REPO) return false
    if (fs.existsSync(path.join(p, 'package.json'))) return true
    p = path.dirname(p)
  }
  return false
}

// ---------------------------------------------------------------- 工具
function rel(dir) {
  return path.relative(REPO, dir).split(path.sep).join('/')
}

/** 枚举所有带 name 的 workspace 包目录 */
function findNamedPackages() {
  const found = []
  const seen = new Set()
  const walk = (dir) => {
    let entries
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (!e.isDirectory() || e.name === 'node_modules') continue
      const p = path.join(dir, e.name)
      if (seen.has(p)) continue
      seen.add(p)
      if (fs.existsSync(path.join(p, 'package.json')) && !isInsideAnotherPackage(p)) found.push(p)
      walk(p)
    }
  }
  for (const r of ['packages', 'apps', 'vendor', 'native', 'python']) walk(path.join(REPO, r))
  return found.sort()
}

function readManifest(pkgDir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'))
  } catch {
    return null
  }
}

const DEP_FIELDS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']

/** 注册名 → 包名（剥掉 /sub-entry 后缀，取 name 表里存在的最长前缀） */
function resolveRegistrationName(name, nameToDirs) {
  if (nameToDirs.has(name)) return name
  const parts = name.split('/')
  for (let i = parts.length - 2; i >= 0; i--) {
    const prefix = parts.slice(0, i + 1).join('/')
    if (nameToDirs.has(prefix)) return prefix
  }
  return null
}

function analysis() {
  const pkgDirs = findNamedPackages()
  const nameToDirs = new Map()
  const manifests = new Map()
  for (const d of pkgDirs) {
    const m = readManifest(d)
    if (!m || !m.name) continue
    manifests.set(d, m)
    if (!nameToDirs.has(m.name)) nameToDirs.set(m.name, [])
    nameToDirs.get(m.name).push(d)
  }

  // ---- 读三份 patch，算瘦后注册集
  const loadPatch = (f) => JSON5.parse(fs.readFileSync(path.join(REPO, f), 'utf8'))
  const basePatch = loadPatch('packages/bundle/base/cordis.patch.json5')
  const webAppPatch = loadPatch('packages/bundle/web-app/cordis.patch.json5')
  const coraekPatch = loadPatch('packages/aek/base/coraek-profile/cordis.patch.json5')

  const baseInsert = basePatch.find((op) => Array.isArray(op?.insert))?.insert ?? []
  const baseKeep = baseInsert.filter((e) => e && BASE_KEEP.has(e.id))
  const slimBaseIds = new Set(baseKeep.map((e) => e.id))

  const webKeepAll = new Set([...WEBAPP_KEEP, ...CLIENT_INFRA])
  const slimWebInsert = []
  const slimWebDisabled = []
  for (const op of webAppPatch) {
    if (Array.isArray(op?.insert)) {
      for (const e of op.insert) if (e && webKeepAll.has(e.id)) slimWebInsert.push(e)
    } else if (op?.disabled === true) {
      // disable 操作只在目标 id 瘦后 base 仍存活时保留
      if (slimBaseIds.has(op.id)) slimWebDisabled.push(op)
    }
    // config 操作（{id, config}）：目标 id 不在瘦后 base → 丢弃
  }

  const coraekNames = []
  ;(function collect(o) {
    if (Array.isArray(o)) return o.forEach(collect)
    if (o && typeof o === 'object') {
      if (typeof o.name === 'string') coraekNames.push(o.name)
      for (const v of Object.values(o)) collect(v)
    }
  })(coraekPatch)

  const regNames = [
    ...baseKeep.map((e) => e.name),
    ...slimWebInsert.map((e) => e.name),
    ...coraekNames,
    ...CLI_IMPORTS,
  ]
  const regDirs = new Set()
  const unresolved = []
  for (const n of regNames) {
    const pkg = resolveRegistrationName(n, nameToDirs)
    if (pkg === null) {
      unresolved.push(n)
      continue
    }
    for (const d of nameToDirs.get(pkg)) regDirs.add(rel(d))
  }

  // ---- 固定根
  const fixedDirs = new Set()
  for (const d of pkgDirs) {
    const r = rel(d)
    if (FIXED_ROOT_DIRS.some((x) => r === x || r.startsWith(`${x}/`))) fixedDirs.add(r)
    else if (FIXED_ROOT_PREFIXES.some((x) => r === x || r.startsWith(`${x}/`))) fixedDirs.add(r)
  }

  // ---- BFS 闭包（沿幸存 manifest 的 workspace 依赖边）
  const keep = new Set([...fixedDirs, ...regDirs])
  const byDir = new Map([...manifests.keys()].map((d) => [rel(d), readManifest(d)]))
  const pkgNameOf = (d) => byDir.get(d)?.name
  /** apps/cli 按瘦后 manifest 走 BFS（与 execute 的 trimCliManifest 同规格），其余目录读原 manifest */
  const manifestOf = (d) => {
    const m = byDir.get(d)
    if (!m) return m
    // 犯过错 #34：bundle 根的 manifest deps 是打包过声明，不作为运行时依赖边
    if (d === 'packages/bundle/base' || d === 'packages/bundle/web-app') return null
    if (d !== 'apps/cli') return m
    const t = { ...m }
    for (const field of DEP_FIELDS) {
      const deps = t[field]
      if (!deps) continue
      const out = {}
      for (const [name, spec] of Object.entries(deps)) {
        if (!name.startsWith('@deepseek-ai') || CLI_IMPORTS.includes(name)) out[name] = spec
      }
      if (Object.keys(out).length === 0) delete t[field]
      else t[field] = out
    }
    return t
  }
  const queue = [...keep]
  while (queue.length) {
    const cur = queue.pop()
    const m = manifestOf(cur)
    if (!m) continue
    for (const field of DEP_FIELDS) {
      for (const depName of Object.keys(m[field] ?? {})) {
        if (!nameToDirs.has(depName)) continue
        for (const d of nameToDirs.get(depName)) {
          const r = rel(d)
          if (!keep.has(r)) {
            keep.add(r)
            queue.push(r)
          }
        }
      }
    }
  }

  const allDirs = new Set(pkgDirs.map(rel))
  const deleteDirs = [...allDirs]
    .filter((d) => !keep.has(d) && !isFixture(d, byDir.get(d)?.name))
    .sort()
  const deleteNames = new Set()
  for (const d of deleteDirs) {
    const m = byDir.get(d)
    if (m?.name) deleteNames.add(m.name)
  }

  return {
    pkgDirs: allDirs.size,
    keepCount: keep.size,
    deleteCount: deleteDirs.length,
    deleteDirs,
    deleteNames,
    keep,
    fixedDirs,
    regDirs,
    unresolved,
    baseKeep: baseKeep,
    slimWebInsert,
    slimWebDisabled,
    coraekNames,
    // 瘦后 patch（写回用）
    slimBasePatch: [{ insert: baseKeep }],
    slimWebPatch: buildSlimWebPatch(webAppPatch, slimWebInsert, slimWebDisabled),
  }
}

/** 生成瘦后 web-app patch：保留 insert（按 id 过滤）+ 存活的 disable；丢弃 config 操作 */
function buildSlimWebPatch(orig, keepEntries, disabledOps) {
  const keepIds = new Set(keepEntries.map((e) => e.id))
  const out = []
  let insertDone = false
  for (const op of orig) {
    if (Array.isArray(op?.insert)) {
      if (!insertDone) {
        out.push({ insert: keepEntries })
        insertDone = true
      }
      continue
    }
    if (op?.disabled === true) {
      if (disabledOps.some((o) => o.id === op.id)) out.push(op)
      continue
    }
    // config / 其他操作：目标 id 不在瘦后 base 注册 → 丢弃（slimBaseIds 校验在 analysis 里做）
  }
  void keepIds
  return out
}

// ---------------------------------------------------------------- 执行
function hasTrackedFiles(relDir) {
  return execFileSync('git', ['ls-files', '--', relDir], { cwd: REPO, stdio: 'pipe' }).toString().trim().length > 0
}

/** git rm 有 tracked 文件的目录；再清掉 node_modules 等未跟踪残留 */
function rmPkgDir(relDir) {
  if (hasTrackedFiles(relDir)) execFileSync('git', ['rm', '-r', '-q', '--', relDir], { cwd: REPO, stdio: 'pipe' })
  const abs = path.join(REPO, relDir)
  if (fs.existsSync(abs)) fs.rmSync(abs, { recursive: true, force: true })
}

/** apps/cli manifest 瘦身（BFS 前）：只留 CLI_IMPORTS 的 @deepseek-ai 依赖 + 非 workspace 依赖 */
function trimCliManifest() {
  const file = path.join(REPO, 'apps/cli/package.json')
  const m = JSON.parse(fs.readFileSync(file, 'utf8'))
  let changed = false
  for (const field of DEP_FIELDS) {
    const deps = m[field]
    if (!deps) continue
    for (const name of Object.keys(deps)) {
      if (name.startsWith('@deepseek-ai') && !CLI_IMPORTS.includes(name)) {
        delete deps[name]
        changed = true
      }
    }
    if (Object.keys(deps).length === 0) delete m[field]
  }
  if (changed) fs.writeFileSync(file, JSON.stringify(m, null, 2) + '\n')
}

function execute() {
  trimCliManifest() // 0) 先瘦 apps/cli manifest，再让 BFS 看见瘦后依赖图
  const a = analysis()
  if (a.unresolved.length) {
    console.error('UNRESOLVED registration names (refusing to run):', a.unresolved.join(', '))
    process.exit(1)
  }
  console.log(`analysis: ${a.pkgDirs} named pkgs → keep ${a.keepCount}, delete ${a.deleteCount}`)
  if (a.deleteCount === 0) {
    console.log('nothing to delete; patch/trim still checked below')
  }

  // 1) 瘦 patch 写回
  const baseFile = path.join(REPO, 'packages/bundle/base/cordis.patch.json5')
  const webFile = path.join(REPO, 'packages/bundle/web-app/cordis.patch.json5')
  fs.writeFileSync(baseFile, JSON5.stringify(a.slimBasePatch, null, 2) + '\n')
  fs.writeFileSync(webFile, JSON5.stringify(a.slimWebPatch, null, 2) + '\n')

  // 2) git rm 删集（tracked 走 git rm，未跟踪残留 rmSync 清掉）
  for (const d of a.deleteDirs) rmPkgDir(d)

  // 3) 剪幸存 manifest 的删集依赖行
  const prunedManifests = []
  const trimManifest = (file) => {
    let m
    try {
      m = JSON.parse(fs.readFileSync(file, 'utf8'))
    } catch {
      return
    }
    let changed = false
    for (const field of DEP_FIELDS) {
      const deps = m[field]
      if (!deps) continue
      for (const depName of Object.keys(deps)) {
        if (a.deleteNames.has(depName)) {
          delete deps[depName]
          changed = true
        }
      }
      if (Object.keys(deps).length === 0 && field !== 'dependencies') delete m[field]
      else if (field === 'dependencies' && Object.keys(deps).length === 0) delete m[field]
    }
    if (changed) {
      fs.writeFileSync(file, JSON.stringify(m, null, 2) + '\n')
      prunedManifests.push(rel(file))
    }
  }
  for (const d of [...new Set([...a.deleteDirs])].map((x) => x)) {
    // no-op: keep loop shape for clarity; actual survivors below
  }
  const survivors = []
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory() || e.name === 'node_modules') continue
      const p = path.join(dir, e.name)
      const mf = path.join(p, 'package.json')
      if (fs.existsSync(mf)) survivors.push(mf)
      walk(p)
    }
  }
  for (const root of ['packages', 'apps', 'vendor', 'native', 'python', '.']) {
    const start = root === '.' ? REPO : path.join(REPO, root)
    if (root === '.') {
      const mf = path.join(REPO, 'package.json')
      if (fs.existsSync(mf)) survivors.push(mf)
      continue
    }
    walk(start)
  }
  for (const f of survivors) trimManifest(f)

  // 4) 所有 tsconfig references 剪行（含根 tsconfig.host/client 与 apps/cli 等）：
  //    指向已删目录的 reference 条目（单行 {"path":...} 或多行 { "path":... } 块）一律剔除
  const prunedTsconfigs = []
  const allTsconfigs = execFileSync('git', ['ls-files', '*tsconfig*.json'], { cwd: REPO, stdio: 'pipe' })
    .toString().split('\n').filter((l) => l && !l.includes('node_modules'))
  for (const f of allTsconfigs) {
    const abs = path.join(REPO, f)
    if (!fs.existsSync(abs)) continue
    const text = fs.readFileSync(abs, 'utf8')
    const lines = text.split('\n')
    const out = []
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      // 单行 reference 条目：{ "path": "./x" }
      const single = line.match(/^\s*\{\s*"path":\s*"(\.[^"]+)"\s*\}/)
      if (single) {
        const refPath = single[1]
        const dirPart = refPath.split('/tsconfig')[0] || refPath
        const target = path.resolve(REPO, path.dirname(f), refPath)
        const stale = a.deleteDirs.some((d) => dirPart === d || dirPart.startsWith(`${d}/`)) || !fs.existsSync(target)
        if (!stale) out.push(line)
        continue
      }
      // 多行块：{ 起、"path" 行、} 止（apps/cli/tsconfig.json 形态）
      const openOnly = line.match(/^\s*\{\s*$/)
      if (openOnly) {
        const next = lines[i + 1] ?? ''
        const pm = next.match(/^\s*"path":\s*"(\.[^"]+)"\s*,?\s*$/)
        if (pm) {
          const refPath = pm[1]
          const dirPart = refPath.split('/tsconfig')[0] || refPath
          const target = path.resolve(REPO, path.dirname(f), refPath)
          const stale = a.deleteDirs.some((d) => dirPart === d || dirPart.startsWith(`${d}/`)) || !fs.existsSync(target)
          if (stale) { i += 2; continue }
        }
      }
      out.push(line)
    }
    if (out.join('\n') !== text) {
      fs.writeFileSync(abs, out.join('\n'))
      prunedTsconfigs.push(f)
    }
  }

  // 5) vitest.config.ts 剪行：processBoundTests 指向已删目录的条目 + claude-code-mods alias/测试源行
  const vitestFile = path.join(REPO, 'vitest.config.ts')
  {
    const text = fs.readFileSync(vitestFile, 'utf8')
    const lines = text.split('\n')
    const out = lines.filter((line) => {
      if (line.includes('claude-code-mods') || line.includes("Claude Code's test-kit")) return false
      const m = line.match(/^\s*'((?:packages|apps|vendor|native|python)\/[^']+)'/)
      if (!m) return true
      const p = m[1]
      return a.deleteDirs.every((d) => !(p === d || p.startsWith(`${d}/`)))
    })
    fs.writeFileSync(vitestFile, out.join('\n'))
  }

  console.log(`\nexecuted: slimmed base patch → ${a.baseKeep.length} insert entries`)
  console.log(`slimmed web-app patch → ${a.slimWebInsert.length} insert + ${a.slimWebDisabled.length} disable ops`)
  console.log(`git rm ${a.deleteCount} package dirs; pruned ${prunedManifests.length} manifests, ${prunedTsconfigs.length} tsconfigs, vitest processBoundTests`)
  console.log('next: pnpm install && pnpm build && pnpm typecheck && next slot boot smoke')
}

const argv = process.argv.slice(2)
if (argv.includes('--debug')) {
  const probes = argv.filter((x) => x.startsWith('--probe=')).map((x) => x.slice('--probe='.length))
  const a = analysis()
  for (const p of probes) {
    console.log(`${p}: fixed=${a.fixedDirs.has(p)} reg=${a.regDirs.has(p)} keep=${a.keep.has(p)} delete=${a.deleteDirs.includes(p)}`)
  }
  process.exit(0)
}
if (argv.includes('--yes')) {
  execute()
} else if (argv.includes('--json')) {
  const a = analysis()
  console.log(
    JSON.stringify(
      {
        totals: { workspacePkg: a.pkgDirs, keep: a.keepCount, delete: a.deleteCount },
        baseKeepIds: [...BASE_KEEP],
        webAppKeepIds: [...WEBAPP_KEEP, ...CLIENT_INFRA],
        unresolved: a.unresolved,
        deleteDirs: a.deleteDirs,
      },
      null,
      2,
    ),
  )
} else {
  const a = analysis()
  console.log(`workspace named pkgs: ${a.pkgDirs}`)
  console.log(`keep closure: ${a.keepCount}`)
  console.log(`delete set: ${a.deleteCount}`)
  if (a.unresolved.length) console.log(`UNRESOLVED registration names: ${a.unresolved.join(', ')}`)
  console.log('\n--- delete dirs ---')
  for (const d of a.deleteDirs) console.log(d)
}
