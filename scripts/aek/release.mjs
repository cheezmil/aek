#!/usr/bin/env node
/**
 * release.mjs — the S-round release loop (git-native, zero pointer files).
 *
 * Shape (user-ruling, S round): the WORK 树 (main worktree) is where work
 * happens; the RELEASE 树 (a linked git worktree, never hand-edited) runs
 * the `current` slot. Releasing = cut a tag on the work 树, check that tag
 * out in the release 树, rebuild it from the frozen checkout, gate the
 * candidate web behind a smoke probe, and ONLY THEN swap current. Rollback
 * = check an old tag out + rebuild + swap. The current slot is never left
 * crashable by work 树 edits; a failed release touches current not one byte.
 *
 * Layout derivation (zero hardcoding): run the script from either tree.
 *   - this tree is the MAIN worktree  → it is the work 树; the release 树
 *     is the sole linked worktree of the shared repo (or --release-dir)
 *   - this tree is a linked worktree   → it is the release 树; the work 树
 *     is the main worktree (or --work-dir / $AEK_WORK_TREE)
 *   Overrides: --work-dir / $AEK_WORK_TREE, --release-dir / $AEK_RELEASE_TREE.
 *
 * Machine-local state (NOT in the repo): <slot data root>/release-state.json5
 * records currentTag / previousTag so `--rollback` without a ref restores
 * the pre-release pin.
 *
 * THE RUN (only with --yes, in this order — the dev-cycle order is kept):
 *   1  work 树: tag current-HEAD (auto name aek-<shortsha>, or --tag <ref>)
 *   2  release 树: tracked-clean check → git checkout <tag> (detached)
 *   3  release 树 bootstrap (the verified cold-tree recipe):
 *        pnpm install --frozen-lockfile   (+ one lefthook re-anchor retry)
 *        tsx scripts/generate-typert.ts   (typert artifacts, pre-tsc)
 *        pnpm -r --filter './packages/aek/**' --filter './apps/aek-web' run build      (tsc/tsdown libs + aek-web vite dist)
 *        pnpm -r --filter './packages/aek/**' run build:cli  (coraek oclif commands)
 *        pnpm -r --filter './packages/aek/**' run bundle     (no AEK package carries it anymore)
 *        lib/types backfill (package-level host tsconfigs, discovered)
 *        pnpm run build:artifacts
 *   4  smoke gate: candidate web from the release 树 on port 1689,
 *      probe / until 200, then every resource the page references (plugin
 *      combos + app assets) until all 200 (90s cap); kill immediately.
 *      Fail = current untouched.
 *   5  swap: service.mjs uninstall all --yes → slots.mjs --stop-all --yes
 *      → slots.mjs --only aek --yes --health-timeout 90000 → service.mjs install aek --yes
 *      (the agent is installed FROM the release 树, so its plist points at
 *       the release 树's serve-slot.mjs) → wait for 1685, and the listener
 *      must belong to the agent's child chain (`serve-slot.mjs` in the
 *      ancestors) — a foreign work 树-era holder does NOT pass the gate (II
 *      round: the 2026-11-17 false-positive left current wedged 43 min)
 *   6  record state (previousTag = old currentTag) and print the rollback ref
 *
 * ROLLBACK (--rollback [tag] --yes): steps 2-6 with the target ref; when the
 * ref is omitted the state file's previousTag is used.
 *
 * SAFETY
 *   - no arguments = plan only (read-only, zero side effects)
 *   - `--yes` executes; `--skip-smoke` weakens the smoke gate
 *   - `--skip-test` weakens the aek-owned behavior-test gate (m01528)
 *     (regressions must turn the gate red; skipping is printed as a warning)
 *   - main 记账门：发布目标必须可达自 work 树 main（mistake④ 的自动机制，
 *     m01528 再犯）——release 树 detached 头上的孤儿 commit 会被拒，并给出
 *     `git merge --ff-only` + 推送的补救；plan 只读时同检（✗ 即预警）
 *   - the release worktree must be tracked-clean before checkout (build
 *     artifacts are untracked and never block)
 *   - aek-* tags are local structural refs: created with plain `git tag`
 *     (same exemption as `git worktree add` in two-tree-migrate.mjs)
 *
 * @module scripts/aek/release
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { get as httpGet } from 'node:http'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { listenPids, SLOTS, slotHome, dualTreeLayout, isBuildFresh, slotWebUp, pruneDistApp, settleSlotShells } from './shared-logic.mjs'
import { buildFlagsEnv } from './build-flags.mjs'
import { readJson5Store, writeJson5Store } from '../../packages/aek/base/coraek/json5-store.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const NODE = process.execPath
const SMOKE_PORT = 1689 // cpuh range 1680-1689; 1685-1688 are slot pairs
const CURRENT_WEB_PORT = SLOTS.aek.webPort

const argv = process.argv.slice(2)
const flag = (name) => argv.includes(`--${name}`)
const value = (name) => {
  const i = argv.indexOf(`--${name}`)
  return i === -1 ? null : (argv[i + 1] ?? null)
}
const YES = flag('yes')
const JSON_OUT = flag('json')
const SKIP_SMOKE = flag('skip-smoke')
const SKIP_TEST = flag('skip-test')
const ROLLBACK = flag('rollback')
const ROLLBACK_REF = value('rollback') // `--rollback <tag>` (explicit target)
const TAG_ARG = value('tag')
const WORK_DIR_ARG = value('work-dir')
const RELEASE_DIR_ARG = value('release-dir')

/** @param {string} message @returns {never} */
function fail(message) {
  console.error(`[release] ${message}`)
  process.exit(1)
}

/** @returns {string} repo root: walk up from start to pnpm-workspace.yaml. */
function findRepoRoot(start) {
  let dir = start
  for (let i = 0; i < 10; i++) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return dir
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return start
}

// ── Layout (current / release trees, derived — never hardcoded) ─────────────────

const THIS_ROOT = findRepoRoot(HERE)
const layout = dualTreeLayout(THIS_ROOT) // main worktree = work 树; detached linked worktree = release 树

const WORK_DIR = resolve(WORK_DIR_ARG ?? process.env.AEK_WORK_TREE ?? layout.work)
const RELEASE_DIR = resolve(
  RELEASE_DIR_ARG ?? process.env.AEK_RELEASE_TREE ?? (layout.release ?? ''),
)

if (!WORK_DIR || !existsSync(join(WORK_DIR, 'pnpm-workspace.yaml'))) fail(`无法确定 work 树（--work-dir / $AEK_WORK_TREE 可覆盖）：${WORK_DIR}`)
if (!RELEASE_DIR || !existsSync(join(RELEASE_DIR, 'pnpm-workspace.yaml'))) fail(`无法确定 release 树：本仓 detached linked worktree 数 ≠ 1（或布局异常）；请用 --release-dir / $AEK_RELEASE_TREE 显式指定`)
if (WORK_DIR === RELEASE_DIR) fail('current 与 next 解析到同一棵树，布局异常：请显式 --work-dir / --release-dir')

// ── Git helpers ──────────────────────────────────────────────────────────────

/** @param {string[]} args @param {string} cwd @returns {string} */
function git(args, cwd) {
  return execFileSync('git', args, { encoding: 'utf8', cwd }).trim()
}

/** @returns {{ clean: boolean, dirtyLines: string[] }} tracked-only status. */
function trackedStatus(root) {
  const out = git(['status', '--porcelain', '--untracked-files=no'], root)
  const lines = out ? out.split('\n') : []
  return { clean: lines.length === 0, dirtyLines: lines }
}

/** @returns {string} work 树 HEAD sha. */
function workHead() {
  return git(['rev-parse', 'HEAD'], WORK_DIR)
}

// ── Release state (machine-local, per-slot data root) ───────────────────────

const STATE_ROOT = slotHome('aek')
const STATE_FILE_NAME = 'release-state.json5'

/** @returns {{ currentTag?: string, previousTag?: string, history?: { tag: string, at: string }[] }} */
function readState() {
  try {
    const parsed = readJson5Store(STATE_FILE_NAME, STATE_ROOT)
    return parsed !== null && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

/** @param {{ currentTag?: string, previousTag?: string, history?: { tag: string, at: string }[] }} state */
function writeState(state) {
  writeJson5Store(STATE_FILE_NAME, STATE_ROOT, state)
}

/** @returns {string} the tag the release 树 currently pins, if any. */
function releasePin() {
  try {
    return git(['describe', '--tags', '--exact-match', 'HEAD'], RELEASE_DIR)
  } catch {
    return git(['rev-parse', '--short', 'HEAD'], RELEASE_DIR)
  }
}

/**
 * main bookkeeping check (mistake④, recurred in the m01528 round): a commit
 * made on the release 树's DETACHED head is unreachable from the work 树's
 * main, and cqg's push from that head fails (no branch refspec). If the
 * released target is not an ancestor of main, the repo bookkeeping is broken:
 * the next release auto-tags from an orphaned HEAD. Read-only.
 * @param {string} target tag/ref to resolve @returns {{ok: boolean, branch: string, targetSha: string, mainShort: string}}
 */
function mainBookkeeping(target) {
  let branch = 'main'
  try { branch = git(['branch', '--show-current'], WORK_DIR) || 'main' } catch { /* detached → default */ }
  let targetSha = ''
  try { targetSha = git(['rev-parse', '--verify', '--quiet', `${target}^{commit}`], WORK_DIR) } catch { /* unresolvable */ }
  const mainShort = targetSha ? git(['rev-parse', '--short', branch], WORK_DIR) : ''
  const ok = targetSha !== '' &&
    spawnSync('git', ['merge-base', '--is-ancestor', targetSha, branch], { cwd: WORK_DIR, stdio: 'ignore' }).status === 0
  return { ok, branch, targetSha, mainShort }
}

// ── Target resolution ───────────────────────────────────────────────────────

const state = readState()
let TARGET // tag name (or sha-ish ref) the release 树 will check out
let CREATES_TAG = false

if (ROLLBACK) {
  TARGET = ROLLBACK_REF ?? state.previousTag ?? null
} else {
  const head = workHead()
  const auto = `aek-${head.slice(0, 7)}`
  if (TAG_ARG) {
    TARGET = TAG_ARG
  } else if (existsSync(join(WORK_DIR, '.git')) && git(['tag', '-l'], WORK_DIR).split('\n').includes(auto)) {
    fail(`自动 tag 名 ${auto} 已存在：提交新内容或 --tag <name> 显式命名`)
  } else {
    TARGET = auto
    CREATES_TAG = true
  }
  // resolve to verify it points somewhere
  try {
    git(['rev-parse', '--verify', '--quiet', `${TARGET}^{commit}`], WORK_DIR)
    if (git(['rev-parse', TARGET], WORK_DIR) === head) {
      console.log(`[release] 提示：目标 ${TARGET} 即 current HEAD，next 当前钉 ${releasePin()}（相同则本次为空发布）`)
    }
  } catch {
    if (CREATES_TAG) CREATES_TAG = true // auto name: will be created now
    else fail(`${TAG_ARG} 解析不到 commit（打 tag 前确认它指向 work 树已知 ref）`)
  }
}

// ── Candidate steps (shared by release and rollback) ────────────────────────

/** @param {string} root @param {string[]} args @returns {boolean} */
function pnpmRun(root, args) {
  console.log(`[release] → pnpm ${args.join(' ')} (in ${basename(root)})`)
  const result = spawnSync('pnpm', args, { cwd: root, stdio: 'inherit', timeout: 600_000 })
  return result.status === 0
}

/** @param {string} root @param {string} script @param {string[]} args @returns {boolean} */
function runStep(root, script, args) {
  console.log(`[release] → node scripts/aek/${script} ${args.join(' ')}`)
  const result = spawnSync(NODE, [join(root, 'scripts', 'aek', script), ...args], {
    cwd: root, stdio: 'inherit', timeout: 600_000,
  })
  return result.status === 0
}

/**
 * The verified cold-tree recipe (S1 execution): typert bootstrap, the AEK
 * package builds (workspace cycle allowed via pnpm-workspace.yaml), the
 * lib/types backfill for package-level host tsconfigs, then build:artifacts.
 * @param {string} root @returns {void} throws via fail()
 */
function bootstrap(root) {
  // BB round: the source-map build flag. The console's toggle persists
  // `<AEK_HOME>/build-flags.json` (the 'aek' slot — the one this release
  // builds and serves). Export it so the aek-web vite build (run via the
  // pnpm task below, which inherits process.env) honors it. Absent / off
  // keeps the historical no-map build.
  process.env.AEK_WEB_SOURCEMAP = buildFlagsEnv('aek').AEK_WEB_SOURCEMAP
  console.log(`[release] source-map build flag: AEK_WEB_SOURCEMAP=${process.env.AEK_WEB_SOURCEMAP}`)
  let installed = pnpmRun(root, ['install', '--frozen-lockfile'])
  if (!installed) {
    // Lefthook re-anchor self-heal: a worktree-scoped core.hooksPath that
    // outlived a directory move makes the postinstall refuse. Clear both
    // trees, re-anchor the work 树, retry once.
    console.warn('[release] pnpm install 失败；尝试 lefthook 重锚后重试一次')
    for (const r of [WORK_DIR, root]) {
      try { execFileSync('git', ['config', '--worktree', '--unset', 'core.hooksPath'], { cwd: r, stdio: 'ignore' }) } catch { /* not set */ }
    }
    const reanchor = spawnSync(NODE, [join(WORK_DIR, 'scripts', 'install-lefthook.mjs')], {
      cwd: WORK_DIR, stdio: 'inherit', timeout: 120_000,
    })
    if (reanchor.status !== 0) console.warn('[release] work 树 lefthook 重锚失败（不影响构建）')
    if (!pnpmRun(root, ['install', '--frozen-lockfile'])) fail('release 树 pnpm install 失败；current 未动')
  }
  if (!pnpmRun(root, ['exec', 'tsx', 'scripts/generate-typert.ts'])) fail('typert 产物生成失败；current 未动')
  // lib/types backfill (verified cold-tree: coraek / apps-cli have no package
  // tsconfig.host.json — their tsdown lib entries are emitted by the package
  // tsconfig.json itself, outDir lib/types; the original host-only backfill
  // only covered warm trees where lib/types already existed). MUST run before
  // the build loop: tsdown resolves its lib entries from lib/types, so a cold
  // tree fails the whole pnpm -r build without this. Warm trees: every entry
  // exists, the set stays empty, zero cost (tsc -b is incremental anyway).
  const cfgFiles = spawnSync('sh', [
    '-c', 'grep -rl --include=tsdown.config.ts "lib/types/" packages apps 2>/dev/null || true',
  ], { cwd: root, encoding: 'utf8' })
  const pkgDirs = [...new Set(
    (cfgFiles.stdout || '').trim().split('\n').filter(Boolean)
      .map((f) => f.slice(0, f.length - '/tsdown.config.ts'.length)),
  )]
  const tscConfigs = []
  for (const dir of pkgDirs) {
    const cfgText = readFileSync(join(root, dir, 'tsdown.config.ts'), 'utf8')
    const missing = [...new Set(cfgText.match(/lib\/types\/[\w./-]+\.js/g) ?? [])]
      .filter((entry) => !existsSync(join(root, dir, entry)))
    if (missing.length === 0) continue
    let cfg = join(dir, 'tsconfig.host.json')
    if (!existsSync(join(root, cfg))) {
      // Fallback (cold coraek / apps-cli): the package tsconfig emits JS into
      // lib/types itself (outDir declared package-locally — no extends-chain
      // resolution; a future package inheriting outDir hits the manual-fix
      // error below and gets an explicit entry, same as today).
      const base = JSON.parse(readFileSync(join(root, dir, 'tsconfig.json'), 'utf8'))
      if (base.compilerOptions?.outDir !== 'lib/types') {
        fail(`${dir} 的 tsdown 入口缺 ${missing.join(', ')} 且无包级 tsconfig.host.json 可补发；需人工修复，current 未动`)
      }
      cfg = join(dir, 'tsconfig.json')
    }
    tscConfigs.push(cfg)
  }
  if (tscConfigs.length > 0 &&
    !pnpmRun(root, ['exec', 'tsc', '-b', ...tscConfigs])) {
    fail('lib/types 补发（包级 tsc）失败；current 未动')
  }

  // The AEK runtime artifact surface. pnpm -r run <script> skips packages
  // without that script, so the three task names cover the whole set:
  //   build      — tsc/tsdown lib bundles (+ aek-websearch postbuild oclif readme)
  //                and the aek-web console's vite dist (apps/aek-web)
  //   build:cli  — coraek's oclif commands (lib/commands/*.mjs, incl. `web`)
  //   bundle     — (historically aek-home; no AEK package carries it anymore)
  for (const task of ['build', 'build:cli', 'bundle']) {
    if (!pnpmRun(root, ['-r', '--filter', './packages/aek/**', '--filter', './apps/aek-web', 'run', task])) {
      fail(`AEK 包 ${task} 失败（需 pnpm-workspace.yaml 的 ignoreWorkspaceCycles）；current 未动`)
    }
  }

  if (!pnpmRun(root, ['run', 'build:artifacts'])) fail('release 树构建失败；current 未动')

  // 犯过错 #39 (2026-12-30): the current slot's profile links may still point
  // at a deleted dev work 树 (aek-next era), leaving no @deepseek-ai
  // resolution entry in the profile's node_modules — the candidate web host
  // then cannot import @deepseek-ai/dsh-web-app and the smoke gate goes
  // blind for its whole 90s cap before failing. Re-anchor the aek slot's
  // profiles at THIS release 树 before the smoke; rollback reuses this same
  // bootstrap, so a rollback re-anchors too.
  if (!runStep(root, 'reanchor-slot-profile.mjs', ['--slot', 'aek', '--yes'])) {
    fail('current 槽 profile 重锚定失败；current 未动')
  }

  // 犯过错 #62 (2026-12-31): `git checkout <tag>` only manages TRACKED content
  // — husk package dirs (zero tracked files, gitignored lib/ + node_modules
  // residue from earlier releases) survive in the release 树 and mislead
  // post-release triage ("75 dirs all present"). Prune them post re-anchor;
  // rollback reuses this bootstrap, so it re-prunes too. Husk is inert, so a
  // prune hiccup warns instead of failing the release.
  if (!runStep(root, 'prune-pkg-residue.mjs', ['--tree', root, '--yes'])) {
    console.warn(
      '[release] pkg residue prune 报告残留（不影响发布；manifest 在 /tmp/aek-prune-residue.*.txt）',
    )
  }
}

/**
 * The aek-owned behavior-test gate (m01528: a regression to the fixed bug
 * must NOT pass the ship gate). Runs ONLY the AEK-owned spec surface —
 * `apps/aek-web`, `apps/aek-desktop`, `packages/aek/**` — NOT the 1670
 * inherited dsh governance specs (AGENTS.md §3: those are 不用管). The
 * positional filters narrow `vitest run` to that subset in the release 树
 * (post-bootstrap, node_modules ready). A red gate fails the release BEFORE
 * the swap — the candidate is never promoted to current.
 * @param {string} root @returns {boolean} gate passed
 */
function runAekTestGate(root) {
  const filters = ['apps/aek-web', 'apps/aek-desktop', 'packages/aek']
  console.log(`[release] → pnpm exec vitest run ${filters.join(' ')}（AEK 自有行为测试门禁；dsh 治理 spec 不在内）`)
  const result = spawnSync('pnpm', ['exec', 'vitest', 'run', ...filters], {
    cwd: root, stdio: 'inherit', timeout: 600_000,
  })
  return result.status === 0
}

/**
 * Runtime-chain syntax gate. The agent's boot path is
 * serve-slot.mjs → launch.mjs → aek.mjs, but smokeWeb below spawns aek.mjs
 * directly, so a syntax error in launch.mjs sails through every other gate
 * and crash-loops the agent after the swap (58ed92a6 轮：删 lanes 时把 USAGE
 * 模板串闭引号一并删掉——tsc/vitest/lint 都不碰 .mjs，只有 node --check 看得见)。
 * @param {string} root @returns {boolean}
 */
function runtimeChainSyntaxGate(root) {
  const chain = ['scripts/aek/serve-slot.mjs', 'scripts/aek/launch.mjs', 'scripts/aek/slots.mjs']
  let ok = true
  for (const rel of chain) {
    const result = spawnSync(process.execPath, ['--check', join(root, rel)], { stdio: 'pipe' })
    if (result.status !== 0) {
      console.error(`[release] 运行时链语法检查失败 ${rel}：\n${String(result.stderr)}`)
      ok = false
    }
  }
  return ok
}

/** @param {string} root @returns {Promise<boolean>} start candidate web, probe /, kill. */
async function smokeWeb(root) {
  const bin = join(root, 'packages', 'aek', 'base', 'coraek', 'bin', 'aek.mjs')
  const home = slotHome('aek')
  // `detached` makes the child its own process-group leader so teardown can
  // kill the WHOLE tree: the candidate web spawns a nested host that is the
  // process actually owning SMOKE_PORT — a plain SIGTERM to the direct child
  // leaks it (observed: a leaked 1689 listener blocks the next release).
  const child = spawn(NODE, [bin, 'web', '--port', String(SMOKE_PORT), '--no-open'], {
    cwd: root,
    env: { ...process.env, AEK_HOME: home, DSH_HOME: home },
    stdio: 'ignore',
    detached: true,
  })
  // Attach the exit/error listener BEFORE the child can die — a lost 'exit'
  // event leaves the teardown promise unsettled and Node exits with an
  // "unsettled top-level await" warning (a false "success" for the gate).
  const exited = new Promise((r) => {
    child.once('exit', () => r())
    child.once('error', () => r()) // spawn failure emits 'error', not 'exit'
  })
  // A root 200 is NOT enough: the SPA only boots when every resource the
  // page references is served — the dsh-client-modules bootstrap combo first
  // (if it 404s the module system is never created and the user stares at a
  // blank, "no change at all" page), then the app bundle + CSS. One 404 in
  // that set fails the gate and the current slot stays untouched.
  const fetchBody = (url) => new Promise((resolveFetch) => {
    let body = ''
    httpGet(url, (res) => {
      res.on('data', (chunk) => { body += chunk })
      res.on('end', () => resolveFetch({ status: res.statusCode, body }))
    }).on('error', () => resolveFetch({ status: 0, body: '' }))
  })
  const base = `http://127.0.0.1:${String(SMOKE_PORT)}`
  const ok = await (async () => {
    const start = Date.now()
    let lastBad = null
    while (Date.now() - start < 90_000) {
      const root = await fetchBody(`${base}/`)
      if (root.status === 200 && root.body !== '') {
        // Local references only: `plugins/??…` combos (+ `&amp;rev=…` as the
        // raw body escapes it) and the `assets/` bundle/CSS.
        const paths = [...new Set(
          [...root.body.matchAll(/(?:src|href)="([^"]+)"/g)]
            .map((match) => match[1])
            .filter((ref) => ref.startsWith('plugins/') || ref.startsWith('./assets/') || ref.startsWith('assets/'))
            .map((ref) => ref.replace(/^\.\/|&amp;/g, (token) => (token === './' ? '' : '&'))),
        )].sort()
        const bad = []
        for (const path of paths) {
          const resource = await fetchBody(`${base}/${path}`)
          if (resource.status !== 200) bad.push(`${path} -> HTTP ${resource.status}`)
        }
        if (bad.length === 0) return true
        if (JSON.stringify(bad) !== JSON.stringify(lastBad)) {
          console.warn(`[release] smoke: page is up but ${String(bad.length)} referenced resource(s) are not 200 yet — the candidate will not swap until every one serves:\n  ${bad.join('\n  ')}`)
          lastBad = bad
        }
      }
      await new Promise((sleep) => { setTimeout(sleep, 2_000) })
    }
    if (lastBad !== null) console.warn(`[release] smoke: still failing after 90s:\n  ${lastBad.join('\n  ')}`)
    return false
  })()
  // Kill the whole process group (detached child is a group leader), with a
  // SIGTERM → SIGKILL escalation, so the nested web host that owns
  // SMOKE_PORT cannot leak and block the next release/rollback.
  const killGroup = (sig) => {
    try { process.kill(-child.pid, sig) } catch { /* already gone */ }
  }
  killGroup('SIGTERM')
  await Promise.race([exited, new Promise((r) => setTimeout(r, 5_000))])
  if (child.exitCode === null && child.signalCode === null) {
    killGroup('SIGKILL')
    await Promise.race([exited, new Promise((r) => setTimeout(r, 5_000))])
  }
  return ok
}

/** @param {number} port @param {number} timeoutMs @returns {Promise<boolean>} */
function describePid(pid) {
  try {
    const cmd = execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8', timeout: 3_000 }).trim()
    return `pid ${String(pid)} — ${cmd.slice(0, 160)}`
  } catch {
    return `pid ${String(pid)} (command unknown)`
  }
}

/**
 * II round: the ownership probe for the health gate. A listener belongs to the
 * slot's agent when its ANCESTOR CHAIN contains the slot's `serve-slot.mjs`
 * supervisor (launchd → serve-slot.mjs → launch.mjs → … → the web host).
 * Anything else — a terminal current-树 session, a stale holder, a current-树-era tsx —
 * may be missing the launcher flags the agent passes (`--trusted-host`),
 * which degrades the backend silently.
 * @param {string} slot
 * @param {number} pid
 * @returns {boolean}
 */
function listenerOwnedBySlot(slot, pid) {
  const marker = `serve-slot.mjs --slot ${slot}`
  let current = Number(pid)
  for (let hop = 0; hop < 12 && current > 1; hop++) {
    let ppid = 1
    try {
      const out = execFileSync('ps', ['-o', 'ppid=,command=', '-p', String(current)], { encoding: 'utf8', timeout: 3_000 }).trim()
      const [head, ...rest] = out.split(' ')
      ppid = Number.parseInt(head, 10) || 1
      if (rest.join(' ').includes(marker)) return true
    } catch {
      break // the holder died between the lsof and this probe
    }
    current = ppid
  }
  return false
}

/**
 * Wait until the port answers AND the listener belongs to the slot's agent.
 * II round: the 2026-11-17 release false-positive — a stray current-树-era tsx held
 * the slot port, so a plain "someone is listening" check reported success
 * while the real agent child stayed wedged behind the supervisor for 43
 * minutes (the user's "新建运行时白屏" incident). Foreign holders are reported
 * once per pid with the kill path, and the gate stays closed until the
 * listener is agent-owned; at the deadline the caller fails with a rollback.
 */
async function waitForPortOwned(slot, port, timeoutMs) {
  const start = Date.now()
  const warned = new Set()
  while (Date.now() - start < timeoutMs) {
    for (const pid of listenPids(port)) {
      if (listenerOwnedBySlot(slot, pid)) return true
      if (!warned.has(pid)) {
        warned.add(pid)
        console.warn(`[release] ⚠️ ${String(port)} is held by a process that is NOT the ${slot} agent's child: ${describePid(pid)}`)
        console.warn(`[release]    It may lack the launcher flags the agent passes — the backend would run degraded. The gate stays closed: kill ${String(pid)} (or reload the slot's LaunchAgent) to hand the port back; at the deadline this release fails with a rollback.`)
      }
      break
    }
    await new Promise((r) => setTimeout(r, 3_000))
  }
  return false
}

/**
 * BF round: wait until the slot's web answers on its port (1s poll, listener +
 * marker — shared-logic `slotWebUp`). Run AFTER the slot's supervisor agent is
 * installed, so the expected owner is the agent's KeepAlive web. The OWNERSHIP
 * commit gate (`waitForPortOwned`) still runs afterwards; this gate only says
 * "something is serving the candidate".
 * @param {string} slot @param {number} timeoutMs @returns {Promise<boolean>}
 */
async function waitSlotWebUp(slot, timeoutMs) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (slotWebUp(slot)) return true
    await new Promise((r) => setTimeout(r, 1_000))
  }
  return false
}

// ── Plan (read-only) ────────────────────────────────────────────────────────

function plan() {
  const head = workHead()
  const pin = releasePin()
  const releaseClean = trackedStatus(RELEASE_DIR)
  const smokeBusy = listenPids(SMOKE_PORT).length > 0
  const lines = []
  lines.push(`[release] 动作 = ${ROLLBACK ? `回滚 → ${TARGET ?? '（无目标：state 无 previousTag 且未显式给 --rollback <tag>，执行会拒）'}` : `发布 ${CREATES_TAG ? `（新建 tag ${TARGET} @ work 树 HEAD ${String(head).slice(0, 8)}）` : `（现有 ref ${TARGET}）`}`}`)
  lines.push(`  current ${WORK_DIR}（HEAD ${String(head).slice(0, 8)}）`)
  lines.push(`  next    ${RELEASE_DIR}（现钉 ${pin}；tracked ${releaseClean.clean ? '干净' : `不干净 ${String(releaseClean.dirtyLines.length)} 条——冻结树漂移，执行会先拒`}）`)
  lines.push(`  state   ${join(STATE_ROOT, STATE_FILE_NAME)} → current=${state.currentTag ?? '（无）'} previous=${state.previousTag ?? '（无）'}`)
  {
    const bk = mainBookkeeping(TARGET)
    lines.push(bk.ok
      ? `  main  记账 ✓ 发布目标 ${TARGET} 可达自 work 树 ${bk.branch}（@ ${bk.mainShort}）`
      : `  main  记账 ✗ 发布目标 ${TARGET} 不可达自 work 树 ${bk.branch}（@ ${bk.mainShort || '未解析'}）——执行将拒；先 git -C ${WORK_DIR} merge --ff-only ${TARGET} + push（mistake④：别在 release 树 detached 头上造 commit）`)
  }
  if (ROLLBACK) {
    lines.push(`  2  next: checkout ${TARGET}（detached）+ 冷树引导 + build:artifacts`)
  } else {
    lines.push(CREATES_TAG ? `  1  current: git tag ${TARGET}` : '  1  current: 使用现有 ref')
    lines.push(`  2  next: checkout ${TARGET}（detached）+ 冷树引导 + build:artifacts`)
  }
  lines.push(`  3  行为测试门禁：候选树跑 AEK 自有 spec（apps/aek-web + apps/aek-desktop + packages/aek；回归必红、阻断换槽）${SKIP_TEST ? '（已 --skip-test，注意门禁被削弱）' : ''}`)
  lines.push('  3b  运行时链语法检查：node --check serve-slot.mjs / launch.mjs / slots.mjs（agent 实际启动链；58ed92a6 坑：launch.mjs 语法坏 = 冒烟仍绿但换槽后崩溃循环）')
  lines.push(`  4  冒烟门禁：候选 web ${SMOKE_PORT} 探针${SKIP_SMOKE ? '（已 --skip-smoke，注意门禁被削弱）' : smokeBusy ? `（${SMOKE_PORT} 当前被占用，执行时会先要求腾空或 --skip-smoke）` : ''}`)
  lines.push('  5  换 current：service.mjs uninstall all → slots.mjs --stop-all → service.mjs install aek（agent 起 web）→ 等 web 健康（darwin 再加 agent-child 属主门）')
  lines.push(`  6  记录 state（previousTag = 旧 ${state.currentTag ?? '（无）'}）；回滚：node scripts/aek/release.mjs --rollback --yes`)
  // Y round: read-only shell-staleness probe in the plan too (B-round
  // near-miss: release ships the web plane; the packaged shell asar is a
  // separate desktop.mjs concern and must at least be WARNED about).
  lines.push(isBuildFresh('aek')
    ? '  壳  打包壳 asar 与 electron 层输入一致（isBuildFresh ✓）'
    : '  壳  ⚠️ 打包壳 asar 可能过期（electron 层输入自上次 desktop.mjs build 后有变更，或本树从未打包）——发布后按需：node scripts/aek/desktop.mjs build aek --yes && node scripts/aek/desktop.mjs install aek --yes（纯 webui 改动可忽略）')
  return lines
}

if (JSON_OUT) {
  console.log(JSON.stringify({
    action: ROLLBACK ? 'rollback' : 'release',
    target: TARGET,
    createsTag: CREATES_TAG,
    work: WORK_DIR,
    release: RELEASE_DIR,
    workHead: workHead(),
    releasePin: releasePin(),
    state,
    skipSmoke: SKIP_SMOKE,
    skipTest: SKIP_TEST,
  }, null, 2))
  process.exit(0)
}

if (!YES) {
  for (const line of plan()) console.log(line)
  console.log('')
  console.log(`[release] 真正执行：node scripts/aek/release.mjs ${ROLLBACK ? `--rollback${ROLLBACK_REF ? ` ${ROLLBACK_REF}` : ''}` : ''} --yes`)
  process.exit(0)
}

// ── Execute ──────────────────────────────────────────────────────────────────

if (ROLLBACK && !TARGET) {
  fail('回滚目标缺失：state 里没有 previousTag 且未显式给 --rollback <tag>（第一次发布前回滚无意义）')
}

if (!ROLLBACK && CREATES_TAG) {
  git(['tag', TARGET], WORK_DIR)
  console.log(`[release] work 树已打 tag ${TARGET}`)
}

try {
  git(['rev-parse', '--verify', '--quiet', `${TARGET}^{commit}`], RELEASE_DIR)
} catch {
  fail(`目标 ${TARGET} 解析不到 commit（tag 是仓级 ref，两树可见）；current 未动`)
}

// main 记账门（mistake④ 自动机制）：发布目标必须可达自 work 树 main。
// 在 release 树 detached 头上造的 commit（cqg acp push 必失败的那类）若放行，
// 换槽后 main 就落后于在跑的 current，下次自动 tag 落在孤儿 HEAD 上。
{
  const bk = mainBookkeeping(TARGET)
  if (!bk.ok) {
    fail(`发布目标 ${TARGET}（@ ${bk.targetSha.slice(0, 8) || '未解析'}）不可达自 work 树 ${bk.branch}（@ ${bk.mainShort || '未解析'}）——像是 release 树 detached 头上的孤儿 commit。先 git -C ${WORK_DIR} merge --ff-only ${TARGET} && 推送，再重跑本发布。current 未动`)
  }
}

const nextStatus = trackedStatus(RELEASE_DIR)
if (!nextStatus.clean) {
  fail(`release 树 tracked 不干净（${String(nextStatus.dirtyLines.length)} 条：${nextStatus.dirtyLines.slice(0, 3).join(' / ')}…）——冻结树漂移了；先人工修复（checkout 旧 tag 或清理）再发布/回滚，current 未动`)
}
git(['checkout', TARGET], RELEASE_DIR)
console.log(`[release] release 树已钉 ${TARGET}`)

bootstrap(RELEASE_DIR)

// Prune EVERY dist .app left in the RELEASE 树 (all arch halves — the x64
// half `dist/<slot>/mac/` was the one the old single-path prune missed,
// 复盘 §200 坑 131/132). The release 树 is where release builds happen, and
// its dist copies had no cleanup flow, so an 8-day-old 0.1.0 .app survived
// in a Spotlight-indexed path (user principle m02053: one app per slot).
for (const s of Object.keys(SLOTS)) {
  if (pruneDistApp(s, RELEASE_DIR)) {
    console.log(`[release] release 树 dist 里的 ${s} .app 副本已清理（全 arch）`)
  }
}

// The aek-owned behavior-test gate: a regression to a fixed bug (e.g. the
// m00586 sidebar-refresh memory bug) must turn this red and block the swap.
// Runs before the 90s smoke so a red test fails fast without burning the probe.
if (!runtimeChainSyntaxGate(RELEASE_DIR)) {
  fail('运行时链脚本语法不通过（node --check serve-slot/launch/slots）——agent 会崩溃循环。current 未动；修 work 树、推上 main 后重跑本发布')
} else {
  console.log('[release] 运行时链语法检查通过（serve-slot / launch / slots）')
}

if (SKIP_TEST) {
  console.warn('[release] 行为测试门禁被 --skip-test 跳过（门禁已削弱，请知悉）')
} else if (!runAekTestGate(RELEASE_DIR)) {
  fail('AEK 行为测试门禁未通过：候选树的 apps/aek-web + apps/aek-desktop + packages/aek spec 有红（current 未动；修复后重发，或 --skip-test 自担风险）')
} else {
  console.log('[release] 行为测试门禁通过：AEK 自有 spec 全绿')
}

if (SKIP_SMOKE) {
  console.warn(`[release] 冒烟被 --skip-smoke 跳过（门禁已削弱，请知悉）`)
} else if (listenPids(SMOKE_PORT).length > 0) {
  fail(`冒烟端口 ${SMOKE_PORT} 被占用，无法验证候选代码；current 未动（先腾空端口或 --skip-smoke 自担风险）`)
} else if (!(await smokeWeb(RELEASE_DIR))) {
  fail('冒烟失败：候选 web 90s 内没回 200。current 未动；回退：git -C release 树 checkout 旧 tag 即可')
}
console.log('[release] 冒烟通过：候选代码可启动')

// The ONLY swap point: candidate built + smoked. Now (dev-cycle order):
if (!runStep(RELEASE_DIR, 'service.mjs', ['uninstall', 'all', '--yes'])) fail('卸 LaunchAgent 失败；current 已停但 agent 未卸——手动：node scripts/aek/service.mjs uninstall all --yes（release 树）')
if (!runStep(RELEASE_DIR, 'slots.mjs', ['--stop-all', '--yes'])) fail('stop-all 失败；current 已停——手动：node scripts/aek/slots.mjs --stop-all --yes（release 树）')
// 2026-12-27 教训（用户震怒 m00982）：上面若把 current 壳报为 stuck，那是设计内
// 的预期状态（BQ12：current 壳故意留着，等下方 LaunchAgent 重启后端后 reconnect
// 自愈），绝不是"残留实例"。任何 AI / 操作员都不得在此手动 kill 它；要重启壳
// 唯一入口 = node scripts/aek/launch-shell.mjs aek（内置先净旧实例再拉新）。
console.log('[release] 提示：若 stop-all 把 current 壳报为仍存活（stuck），属预期——不要手动 kill；后端重启后它会自动 reconnect，要重拉壳用 node scripts/aek/launch-shell.mjs aek')
// BQ12: stop-all SIGTERMs both slots' shells with a short 3s bounded wait and
// reports a survivor as `stuck` without escalating. The CURRENT slot's web is
// re-claimed by the LaunchAgent right below, so a current shell self-heals —
// but the NEXT slot's backend stays down, leaving its shell stranded on the
// blank "正在等待后端" data-page (the recurring white screen the operator must
// never be left with). Settle the next shell now: SIGTERM→poll→SIGKILL for the
// dev bundle we spawned; a prod install is reported, not killed.
{
  const settled = await settleSlotShells('next')
  if (settled.remaining.length) console.warn(`[release] next 壳未净（剩余 ${settled.remaining.join(' ')}）——手动：node scripts/aek/close-next.mjs --yes`)
  if (settled.kind === 'prod') console.warn(`[release] next 运行的是 prod 壳（${settled.remaining.join(' ')}），未 kill；若它停在等待页，请手动关闭`)
}
// BF round: the slot supervisor (serve-slot.mjs, KeepAlive) is the ONLY
// reliable owner of the slot port. The OLD step here started current through
// the arbiter (`slots.mjs --only aek`), whose web child died the moment the
// arbiter exited (piped stdio → EPIPE on the first console write; root-caused
// 2026-11-22, 复盘 §170), so the 90s health gate could never pass and the swap
// aborted BEFORE the agent was (re)installed — leaving the port down with no
// supervisor (复盘 §169 定案 1). New order: install the agent FIRST and let
// its own web claim the port; the wait below proves the candidate is
// serving, and `waitForPortOwned` (darwin) is the ownership commit point.
// Y round: the old code trusted the exit code alone, but service.mjs used to
// swallow bootstrap failures (agent left UNLOADED while exit 0 said OK) —
// now verify the real launchd state, auto-retry ONCE, then warn loudly.
const svcInstall = [join(RELEASE_DIR, 'scripts', 'aek', 'service.mjs'), 'install', 'aek', '--yes']
const runSvcInstall = () => spawnSync(NODE, svcInstall, { cwd: RELEASE_DIR, stdio: 'inherit', timeout: 120_000 })
const agentLoadedAek = () => {
  if (process.platform !== 'darwin') return null // no launchd → nothing to check
  try {
    execFileSync('launchctl', ['print', `gui/${String(process.getuid())}/com.cheezmil.aek.web.aek`], {
      stdio: ['ignore', 'pipe', 'ignore'], timeout: 5_000,
    })
    return true
  } catch {
    return false
  }
}
runSvcInstall()
let agentLoaded = agentLoadedAek()
if (agentLoaded === false) {
  console.warn('[release] current 的 LaunchAgent 注册后未加载（静默失败实查）——自动补装重试一次（release 树）')
  runSvcInstall()
  agentLoaded = agentLoadedAek()
}
if (agentLoaded === false) {
  console.warn('[release] 警告：LaunchAgent 补装后仍未加载（开机自启需手动：node <release 树>/scripts/aek/service.mjs install aek --yes 或 launchctl bootstrap gui/<uid> <plist>）——下方健康门仍会拦住未起服的 current')
}
if (agentLoaded === null) {
  // non-darwin: there is no launchd supervisor — fall back to the arbiter
  // start; since the BF round its web child logs to a file and survives the
  // arbiter exit, so the health gate below can actually pass.
  if (!runStep(RELEASE_DIR, 'slots.mjs', ['--only', 'aek', '--yes', '--health-timeout', '90000'])) fail('起 current 失败（90s 内未健康）——回滚：node scripts/aek/release.mjs --rollback --yes')
}
if (!(await waitSlotWebUp('aek', 90_000))) fail('起 current 失败（web 90s 内未健康）——回滚：node scripts/aek/release.mjs --rollback --yes')
if (agentLoaded !== null && !(await waitForPortOwned('aek', CURRENT_WEB_PORT, 90_000))) fail(`current web（${CURRENT_WEB_PORT}）90s 内没有由槽 agent 的子进程持有（外部长占进程会在上方逐次告警）——先 kill 告警里的 pid（或 reload 该槽 LaunchAgent）后重跑本步骤；或回滚：node scripts/aek/release.mjs --rollback --yes`)
console.log(`[release] current 已起（${CURRENT_WEB_PORT}，${RELEASE_DIR} @ ${TARGET}）`)

// record state
const prev = state.currentTag
writeState({
  currentTag: TARGET,
  previousTag: prev ?? null,
  updatedAt: new Date().toISOString(),
  history: [...(state.history ?? []), { tag: TARGET, at: new Date().toISOString() }].slice(-20),
})
console.log(`[release] state 已记录：previousTag=${prev ?? '（无）'} → 回滚：node scripts/aek/release.mjs --rollback --yes`)

// Y round tail (B-round near-miss): release ships the web plane only. If the
// electron-layer inputs changed since the last shell build, the installed
// AEK.app asar no longer matches the released code — say so. Warn only: a
// pure-webui round may ignore it (AGENTS §6: shell re-package is NOT a
// release step), but the operator now sees the gap instead of discovering it
// a round later.
if (!isBuildFresh('aek')) {
  console.warn('[release] ⚠️ 壳 asar 与本次发布可能不一致：apps/aek-desktop/v0 的 electron 层输入（src/、builder 配置、manifest、entitlements）自上次 desktop.mjs build 后有变更（或本树从未打包过壳）。')
  console.warn('         纯 webui 改动可忽略；需同步打包壳：node scripts/aek/desktop.mjs build aek --yes && node scripts/aek/desktop.mjs install aek --yes')
} else {
  console.log('[release] 壳 asar 与 electron 层输入一致（isBuildFresh ✓）')
}
