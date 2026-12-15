#!/usr/bin/env node
/**
 * npm-cache-guard.mjs — 防「巨型 npm tarball 堆进缓存」的只读巡检 + 显式清理。
 *
 * 背景（2026-12-16 W 轮）：~/（或任何工作区根目录）若躺着一个没有 `files`
 * 白名单的 package.json（如 @cheezmil/aek-desktop 的 scratch manifest），
 * 在该目录跑 `npm pack` / `npm install .` / `npm publish` 会把**整棵目录树**
 * （含 chrome-src 等 6G+ 资产）打成一个 10G 级 tarball；npm 的中转 tarball
 * 落在 ~/.npm/_cacache/tmp/，操作被打断后残留，反复 pack 反复膨胀。
 *
 * 默认只读（零副作用），报告两类问题：
 *   1. cache/tmp 下超过阈值（默认 100MB）的残留 tarball；
 *   2. 「pack 危险」manifest：受审目录里存在无 `files` 白名单的 package.json
 *      —— 在该目录任何 pack 操作都会吞掉整棵树。
 *
 * 用法：
 *   node scripts/aek/npm-cache-guard.mjs                  # 只读报告（默认审 $HOME）
 *   node scripts/aek/npm-cache-guard.mjs --dir <path>     # 追加审某个目录（可重复）
 *   node scripts/aek/npm-cache-guard.mjs --clean --yes    # 删除超阈值 tmp 残留 + npm cache verify
 *   node scripts/aek/npm-cache-guard.mjs --threshold <mb> # 改阈值（默认 100）
 *
 * 退出码：0 = 干净或已清理；10 = 报告到问题（只读）；2 = 致命错误。
 */
import { readdirSync, readFileSync, statSync, rmSync, existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { homedir } from 'node:os'

function parseArgs(argv) {
  const args = { dirs: [homedir()], thresholdMb: 100, cacheRoot: join(homedir(), '.npm', '_cacache'), clean: false, yes: false, quiet: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--dir') args.dirs.push(join(argv[++i] ?? ''))
    else if (a === '--threshold') args.thresholdMb = Number(argv[++i] ?? 100)
    else if (a === '--cache-root') args.cacheRoot = join(argv[++i] ?? '')
    else if (a === '--clean') args.clean = true
    else if (a === '--yes') args.yes = true
    else if (a === '--quiet') args.quiet = true
    else if (a === '--help' || a === '-h') {
      console.log('用法：node scripts/aek/npm-cache-guard.mjs [--dir <path>]… [--threshold <mb>] [--clean --yes]')
      process.exit(0)
    } else {
      console.error(`未知参数：${a}`)
      process.exit(2)
    }
  }
  return args
}

function humanBytes(n) {
  if (n >= 1e12) return `${(n / 1e12).toFixed(1)} TB`
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)} GB`
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)} MB`
  return `${Math.round(n / 1024)} KB`
}

/** 1) cache/tmp 超大残留扫描 */
function scanTmp(cacheRoot, thresholdMb) {
  const tmpDir = join(cacheRoot, 'tmp')
  if (!existsSync(tmpDir)) return { tmpDir, missing: true, oversized: [] }
  const oversized = []
  for (const name of readdirSync(tmpDir)) {
    const p = join(tmpDir, name)
    let st
    try { st = statSync(p) } catch { continue }
    if (!st.isFile()) continue
    if (st.size > thresholdMb * 1e6) oversized.push({ path: p, size: st.size, mtime: st.mtime })
  }
  oversized.sort((a, b) => b.size - a.size)
  return { tmpDir, missing: false, oversized }
}

/** 2) pack 危险 manifest 审计：目录里有 package.json 但无 files 白名单 */
function auditManifest(dir) {
  const manifest = join(dir, 'package.json')
  if (!existsSync(manifest)) return { dir, hasManifest: false }
  let pkg
  try { pkg = JSON.parse(readFileSync(manifest, 'utf8')) } catch { return { dir, hasManifest: true, parseError: true } }
  const files = Array.isArray(pkg.files) && pkg.files.length > 0 ? pkg.files : null
  // 估计目录体量（du -sk；超时 = 非常大）
  let treeBytes = null
  const du = spawnSync('du', ['-sk', dir], { timeout: 120_000, encoding: 'utf8' })
  if (du.status === 0) treeBytes = Number(du.stdout.trim().split(/\s+/)[0] ?? NaN) * 1024
  else if (du.error?.message?.includes('ETIMEDOUT') || du.status === null) treeBytes = Infinity
  const dangerous = files === null && treeBytes > 500 * 1e6
  return { dir, hasManifest: true, name: pkg.name, version: pkg.version, files, treeBytes, dangerous }
}

function cleanTmp(oversized, thresholdMb) {
  const removed = []
  for (const f of oversized) {
    rmSync(f.path, { force: true })
    removed.push(f)
  }
  const verify = spawnSync('npm', ['cache', 'verify'], { encoding: 'utf8', timeout: 120_000 })
  return { removed, verify }
}

function fmt(v, pad = 46) {
  return String(v).padEnd(pad)
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const { oversized, tmpDir } = scanTmp(args.cacheRoot, args.thresholdMb)
  const audits = args.dirs.map((d) => auditManifest(d))
  const totalOversized = oversized.reduce((s, f) => s + f.size, 0)
  const findings = oversized.length + audits.filter((a) => a.dangerous).length

  if (!args.quiet) {
    console.log(`[npm-cache-guard] cache tmp: ${tmpDir}（阈值 ${args.thresholdMb}MB）`)
    if (oversized.length === 0) console.log(fmt('  无超大残留 ✓'))
    for (const f of oversized) {
      console.log(`  ${fmt(f.path)} ${humanBytes(f.size)}  (${f.mtime.toISOString().slice(0, 10)})`)
    }
    if (totalOversized > 0) console.log(`  可回收合计：${humanBytes(totalOversized)}`)
    console.log('[npm-cache-guard] manifest 审计：')
    for (const a of audits) {
      if (!a.hasManifest) { console.log(`  ${fmt(a.dir)} 无 package.json ✓`); continue }
      if (a.parseError) { console.log(`  ${fmt(a.dir)} package.json 解析失败 ⚠`); continue }
      const tree = a.treeBytes === Infinity ? '极大（du 超时 120s）' : a.treeBytes === null ? '未知' : humanBytes(a.treeBytes)
      const mark = a.dangerous ? '⚠ pack 危险' : '✓ 安全'
      console.log(`  ${fmt(a.dir)} ${a.name ?? '(未命名)'}@${a.version ?? '?'} files=${JSON.stringify(a.files)} 目录≈${tree} ${mark}`)
      if (a.dangerous) {
        console.log('    修法：给该 manifest 加 "files" 白名单（只列真实包内容），')
        console.log('    或删掉这个 stray manifest（若该目录本就不是 npm 包根）。')
      }
    }
  }

  if (args.clean) {
    if (!args.yes) {
      console.log(`[npm-cache-guard] 需 --yes 才执行清理（将删除 ${oversized.length} 个 tmp 残留，合计 ${humanBytes(totalOversized)}，并跑 npm cache verify）`)
      return 10
    }
    const { removed, verify } = cleanTmp(oversized, args.thresholdMb)
    console.log(`[npm-cache-guard] 已删除 ${removed.length} 个 tmp 残留（${humanBytes(removed.reduce((s, f) => s + f.size, 0))}）`)
    if (verify.error) console.log(`[npm-cache-guard] npm cache verify 未执行：${verify.error.message}`)
    else if (verify.status !== 0) console.log(`[npm-cache-guard] npm cache verify 退出码 ${verify.status}（可忽略则手工复核）`)
    else console.log('[npm-cache-guard] npm cache verify 完成 ✓')
    // 清理后再扫一遍确认
    const again = scanTmp(args.cacheRoot, args.thresholdMb)
    const rest = again.oversized.reduce((s, f) => s + f.size, 0)
    console.log(`[npm-cache-guard] 清理后 tmp 残留：${again.oversized.length} 个 / ${humanBytes(rest)}`)
    if (rest === 0 && audits.every((a) => !a.dangerous)) return 0
  }

  return findings > 0 ? 10 : 0
}

process.exitCode = await main()
