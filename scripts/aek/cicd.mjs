#!/usr/bin/env node
/**
 * cicd.mjs — local CI/CD pipeline for the AEK plugin packages.
 *
 * No git, no remote runner: it runs straight on this checkout.
 *
 *   node scripts/aek/cicd.mjs                     # all plugins, all stages (release chain)
 *   node scripts/aek/cicd.mjs aek-skill-manager   # one plugin + its @cheezmil dependency closure
 *   node scripts/aek/cicd.mjs aek-websearch aek-skill-manager test test-dev
 *
 * PLUGIN SCOPING (per-plugin CI, 2026-12-09 user rule): every plugin's CI is
 * separate; a plugin that lists other AEK plugins as dependencies runs its
 * closure together with it — but never the whole tree unless asked.
 *
 *   - A selector matches a package by directory name (`aek-skill-manager`)
 *     or npm name (`@cheezmil/aek-skill-manager`).
 *   - The closure = the selected packages + their transitive `@cheezmil/*`
 *     dependencies (dependencies + devDependencies, read from each
 *     package.json — one source of truth, nothing hardcoded).
 *   - With NO selector: closure = every AEK package (the old all-at-once
 *     release behavior).
 *
 * Stages (closure-scoped unless noted):
 *   install   pnpm install at the repo root (repo-wide, never scoped)
 *   i18n      the i18n hard rule (2026-12-09): the AEK core and every PUBLIC
 *             plugin (official + community) must support i18n in at least
 *             zh-CN AND en-US (each A1 plugin declares aek.i18n.locales +
 *             ships a non-empty i18n/<locale> resource; the core's console
 *             dictionaries pass verify-i18n.mjs). Exclusive (A2) exempt.
 *             Scoped runs fail only on closure problems; the AEK-core face
 *             is reported, not failed (it belongs to a no-selector run).
 *   build     `pnpm --filter <npm> run build` per closure package in
 *             topological order (workspace deps first).
 *   test      per closure package: its `test` script if declared, else the
 *             root vitest over `<pkg>/tests` when spec files exist.
 *   test-dev  BARE-COMMAND smoke of the repo checkout: symlinks the CLIs of
 *             the closure into .ci/dev-bin and runs them by name — no
 *             relative/absolute path invocations anywhere. CLIs outside the
 *             closure are skipped.
 *   test-npm  BARE-COMMAND smoke of the PUBLISHED artifact:
 *             `pnpm add -g @cheezmil/<pkg>@<local version>` for each
 *             selected top-level CLI package, then bare commands from the
 *             global bin dir on PATH. Release-chain stage; skipped in the
 *             scoped dev loop.
 *
 * Default stages: no selector → install i18n build test-dev test-npm
 * (the release chain, unchanged); with a selector and no explicit stages →
 * i18n build test test-dev (the fast per-plugin loop: no repo-wide install,
 * no npm-global publish smoke).
 *
 * Every CLI invocation in the smoke stages is a bare command (PATH lookup).
 * Disposables live under .ci/ (safe to rm -rf; re-created each run).
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import process from 'node:process'
import { checkPluginI18n, publishablePlugins, readPluginMeta } from '../../packages/aek/base/coraek/plugin-meta.mjs'
import { checkPluginLeak, checkLocaleSync } from './verify-build-rules.mjs'

// ── repo discovery (no hardcoded layout) ─────────────────────────────────
function findRepoRoot(start) {
  let dir = start
  for (;;) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return dir
    const parent = dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}
const REPO_ROOT = findRepoRoot(dirname(new URL(import.meta.url).pathname)) ?? process.cwd()

// pnpm v12+ is mandatory for AEK. A machine whose PATH resolves to an old
// pnpm (e.g. a bundled toolchain earlier on PATH) can pin the binary here:
//   AEK_PNPM=/opt/homebrew/bin/pnpm node scripts/aek/cicd.mjs
const PNPM_BIN = process.env.AEK_PNPM || 'pnpm'

// ── discovery: package set + dependency closure ──────────────────────────
/** Every AEK package (plugins + host apps), metadata only (no language scan). */
const ALL_PKGS = readPluginMeta(REPO_ROOT, { languages: false })
const BY_NPM = new Map(ALL_PKGS.map((p) => [p.packageName, p]))

/** @param {string} npm @returns the parsed package.json of a workspace package. */
function manifestOf(npm) {
  const meta = BY_NPM.get(npm)
  if (!meta) throw new Error(`unknown @cheezmil package: ${npm}`)
  return JSON.parse(readFileSync(join(REPO_ROOT, meta.dir, 'package.json'), 'utf8'))
}

/**
 * Transitive `@cheezmil/*` dependency closure of the given packages
 * (dependencies + devDependencies). The closure of everything is everything.
 * @param {string[]} topNpm selected top-level packages (npm names).
 * @returns {Set<string>} npm names in the closure.
 */
function closureOf(topNpm) {
  /** @type {Map<string, string[]>} cache: npm → @cheezmil deps. */
  const depCache = new Map()
  const depsOf = (npm) => {
    if (!depCache.has(npm)) {
      const m = manifestOf(npm)
      const list = [...Object.keys(m.dependencies ?? {}), ...Object.keys(m.devDependencies ?? {})]
      depCache.set(npm, list.filter((d) => d.startsWith('@cheezmil/')))
    }
    return depCache.get(npm)
  }
  const inClosure = new Set()
  const queue = [...topNpm]
  while (queue.length > 0) {
    const npm = queue.pop()
    if (inClosure.has(npm) || !BY_NPM.has(npm)) continue
    inClosure.add(npm)
    for (const dep of depsOf(npm)) queue.push(dep)
  }
  return inClosure
}

/** Topological order (workspace deps first) of a closure. */
function topoOrder(closure) {
  const directDeps = new Map()
  for (const npm of closure) {
    const m = manifestOf(npm)
    directDeps.set(npm, [...Object.keys(m.dependencies ?? {}), ...Object.keys(m.devDependencies ?? {})]
      .filter((d) => d.startsWith('@cheezmil/')))
  }
  const remaining = new Set(closure)
  const order = []
  while (remaining.size > 0) {
    // A package is ready when none of its direct workspace deps is pending.
    const ready = [...remaining].filter((npm) => directDeps.get(npm).every((d) => !remaining.has(d)))
    if (ready.length === 0) throw new Error(`dependency cycle in @cheezmil closure: ${[...remaining].join(', ')}`)
    for (const npm of ready) {
      remaining.delete(npm)
      order.push(npm)
    }
  }
  return order
}

// ── bare-command helpers (smoke stages) ───────────────────────────────────
const CI_DIR = join(REPO_ROOT, '.ci')
const DEV_BIN = join(CI_DIR, 'dev-bin')

/** Run a BARE command with an extra PATH prefix. */
function bare(bin, args, pathPrefix, expect) {
  const env = { ...process.env, PATH: `${pathPrefix}:${process.env.PATH}` }
  const r = spawnSync(bin, args, { env, stdio: 'pipe' })
  const out = `${r.stdout?.toString() ?? ''}${r.stderr?.toString() ?? ''}`
  const ok = r.status === 0 && (expect ? expect(out) : true)
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${bin} ${args.join(' ')}${expect && r.status === 0 && !ok ? '  (output mismatch)' : ''}`)
  if (!ok) console.log(out.split('\n').slice(0, 12).join('\n').padEnd(2, ' '))
  return ok
}

function sh(args, opts = {}) {
  const r = spawnSync(PNPM_BIN, args, { stdio: 'inherit', cwd: REPO_ROOT, ...opts })
  return r.status ?? 0
}

/** True when a package ships spec files under its tests/ dir. */
function hasSpecs(pkgDir) {
  const dirHasSpecs = (dir, depth) => {
    if (depth > 4) return false
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return false
    }
    for (const entry of entries) {
      if (entry.isFile() && (entry.name.endsWith('.spec.ts') || entry.name.endsWith('.spec.tsx'))) return true
      if (entry.isDirectory() && !entry.name.startsWith('.') && dirHasSpecs(join(dir, entry.name), depth + 1)) return true
    }
    return false
  }
  return dirHasSpecs(join(REPO_ROOT, pkgDir, 'tests'), 0)
}

// Per-CLI bare-command smoke expectations, keyed by the SHORT bin name. The
// table stays small on purpose: a new CLI adds one row. Generic fallback for
// a known bin without a row: `--help` must exit 0.
const SMOKE = {
  aekws: [
    ['--version', (o) => o.includes('aek-websearch')],
    ['--help', (o) => o.includes('COMMANDS')],
    // Bare query (no subcommand) must route to search — the primary usage
    // shape. Query text may contain spaces.
    ['macos arm64', 'node', 'version', (o) => o.includes('tavily') || o.includes('Source')],
  ],
  aekpm: [
    ['--help', (o) => o.includes('patch')],
    // `use` (no args) prints the mode; local is the auto default. Read-only.
    ['use', (o) => o.includes('mode:')],
  ],
  aeksm: [
    // hub-independent read-only smoke (no hub touched)
    ['echo', 'smoke', (o) => o.includes('smoke')],
    ['--help', (o) => o.includes('aek-skill-manager')],
  ],
  aekt: [['--help', () => true]],
}
/** @returns {[string[], (o: string) => boolean][]} */
function smokeRows(bin) {
  if (SMOKE[bin]) return SMOKE[bin].map((row) => [...row])
  return [['--help', () => true]]
}

/** @returns {{ meta: object, bin: string, repoBin: string }[]} CLI packages of a set of npm names. */
function cliPackages(npmNames) {
  const out = []
  for (const npm of [...npmNames].sort()) {
    if (!BY_NPM.has(npm)) continue
    const manifest = manifestOf(npm)
    const bins = manifest.bin && typeof manifest.bin === 'object' ? Object.entries(manifest.bin) : []
    if (bins.length === 0) continue
    const [binName, repoBin] = bins[0]
    out.push({ meta: BY_NPM.get(npm), bin: binName, repoBin })
  }
  return out
}

// ── stages ────────────────────────────────────────────────────────────────
/** @type {{ closure: Set<string>, scoped: boolean, tops: string[], order: string[] }} */
let SCOPE = { closure: new Set(), scoped: false, tops: [], order: [] }

const stages = {
  install() {
    console.log('\n── stage: install (repo-wide, never scoped) ──')
    const r = spawnSync(PNPM_BIN, ['install'], { stdio: 'pipe', cwd: REPO_ROOT })
    const out = `${r.stdout?.toString() ?? ''}${r.stderr?.toString() ?? ''}`
    if (r.status === 0) {
      console.log('  pnpm install OK')
      return
    }
    // Pre-existing repo state: pnpm exits non-zero when dependency build
    // scripts are ignored (the repo blocks all dep builds via allowBuilds in
    // pnpm-workspace.yaml: @google/genai, protobufjs, …). Only real pnpm
    // errors (fetch/link/lockfile) fail this stage.
    const realError = out.split('\n').find((l) => l.includes('[ERR_PNPM_') && !l.includes('ERR_PNPM_IGNORED_BUILDS'))
    if (realError) {
      console.error(out)
      throw new Error(`pnpm install failed: ${realError.trim()}`)
    }
    console.log('  pnpm install OK (note: pre-existing ignored dep build scripts — see allowBuilds in pnpm-workspace.yaml)')
  },

  // Fast fail: the i18n gate is a pure source check (no install needed), so
  // it runs BEFORE the heavier build stage — a missing language stops the
  // pipeline early.
  i18n() {
    const label = SCOPE.scoped ? `i18n (aek core + public plugins: zh-CN + en-US mandatory; exclusive A2 exempt; scoped to closure: ${[...SCOPE.closure].join(', ')})` : 'i18n (aek core + public plugins: zh-CN + en-US mandatory; exclusive A2 exempt)'
    console.log(`\n── stage: ${label} ──`)
    const result = checkPluginI18n(REPO_ROOT)
    const closureDirs = new Set([...SCOPE.closure].map((npm) => BY_NPM.get(npm)?.dir).filter(Boolean))
    const ownerOf = (problem) => {
      if (problem.startsWith('AEK core')) return null
      const idx = problem.indexOf(': ')
      return idx > 0 ? problem.slice(0, idx) : problem
    }
    const inScope = result.problems.filter((p) => {
      const owner = ownerOf(p)
      if (owner === null) return !SCOPE.scoped // the AEK-core face only fails in whole-tree runs
      return SCOPE.closure.has(owner) || closureDirs.has(owner)
    })
    for (const problem of result.problems) {
      const scopedOut = !inScope.includes(problem)
      console.log(`  ${scopedOut ? '·  out of closure' : '✗'} ${problem}`)
    }
    if (inScope.length > 0) {
      throw new Error(`i18n gate failed: ${inScope.length} problem(s) in this run's scope — aek 本体、官方插件、社区插件必须支持 i18n（至少简体中文 + 英文）`)
    }
    console.log(`  i18n OK — ${result.checked} checked, ${result.exempt.length} exclusive (A2) exempt${result.exempt.length ? `: ${result.exempt.join(', ')}` : ''}${result.problems.length > inScope.length ? `, ${result.problems.length - inScope.length} out-of-scope problem(s) reported` : ''}`)
  },

  // Whole-tree host check (not plugin-scoped): apps/aek-web must NOT contain
  // any plugin-specific frontend/backend code — plugin UIs live in the plugin
  // package's own web/ SPA, reached through the aek.panels manifest (iframe),
  // never inlined into the host app. Runs before build so a leak fails fast.
  pluginLeak() {
    const label = SCOPE.scoped ? `pluginLeak (host aek-web source scan; whole-tree check, reported even in scoped run)` : 'pluginLeak (host aek-web source scan: no plugin frontend/backend in the host app)'
    console.log(`\n── stage: ${label} ──`)
    const result = checkPluginLeak(REPO_ROOT)
    for (const problem of result.problems) console.log(`  ✗ ${problem}`)
    if (!result.ok) {
      throw new Error(`pluginLeak gate failed: ${result.problems.length} problem(s) — 插件前端/后端严禁写进宿主 aek-web，必须写在插件包自己的 web/ SPA 里`)
    }
    console.log(`  pluginLeak OK — ${result.scanned} host files scanned, 0 plugin leaks`)
  },

  // Whole-tree host+plugin structural check (not plugin-scoped): the host
  // console SPA must publish every locale change into its registered plugin
  // iframes, and every plugin SPA that reads the host locale pref must listen
  // for that broadcast. A language switch that silently desyncs a panel is a
  // regression that must fail the pipeline, not surface as a stale panel.
  localeSync() {
    const label = 'localeSync (host ↔ plugin-SPA language sync: bridge + publisher + iframe registration + every SPA reader listens for the broadcast)'
    console.log(`\n── stage: ${label} ──`)
    const result = checkLocaleSync(REPO_ROOT)
    for (const problem of result.problems) console.log(`  ✗ ${problem}`)
    if (!result.ok) {
      throw new Error(`localeSync gate failed: ${result.problems.length} problem(s) — 宿主切语言必须实时到达每个插件面板；读了 aek-home.locale 的 SPA 必须监听宿主广播`)
    }
    console.log(`  localeSync OK — ${result.readers} host-locale reader plugin SPA(s) all listen for the broadcast`)
  },

  build() {
    console.log(`\n── stage: build (${SCOPE.scoped ? 'closure' : 'all'} in topological order) ──`)
    const targets = SCOPE.order.filter((npm) => {
      // Host apps (apps/**) are built by the host pipeline (build.mjs), not
      // by the plugin CI — only plugin packages under packages/aek ship here.
      const meta = BY_NPM.get(npm)
      if (!meta || !meta.dir.startsWith('packages/aek/')) return false
      const manifest = manifestOf(npm)
      return Boolean(manifest.scripts?.build)
    })
    if (targets.length === 0) {
      console.log('  nothing to build in scope (no build scripts)')
      return
    }
    for (const npm of targets) {
      const code = sh(['--filter', npm, 'run', 'build'])
      if (code !== 0) throw new Error(`${npm} build exited ${code}`)
      const meta = BY_NPM.get(npm)
      console.log(`  built ${npm}@${meta?.version || '?'}`)
    }
  },

  test() {
    console.log(`\n── stage: test (${SCOPE.scoped ? 'closure' : 'all'} plugin test suites) ──`)
    let any = false
    for (const npm of SCOPE.order) {
      const meta = BY_NPM.get(npm)
      if (!meta || !meta.dir.startsWith('packages/aek/')) continue
      const manifest = manifestOf(npm)
      if (manifest.scripts?.test) {
        any = true
        console.log(`  ${npm}: pnpm --filter ${npm} run test`)
        const code = sh(['--filter', npm, 'run', 'test'])
        if (code !== 0) throw new Error(`${npm} test exited ${code}`)
      } else if (hasSpecs(meta.dir)) {
        any = true
        console.log(`  ${npm}: pnpm exec vitest run ${meta.dir}/tests`)
        const r = spawnSync(PNPM_BIN, ['exec', 'vitest', 'run', `${meta.dir}/tests`], { stdio: 'inherit', cwd: REPO_ROOT })
        if (r.status !== 0) throw new Error(`${npm} vitest exited ${r.status ?? '?'}`)
      }
    }
    if (!any) console.log('  no test suites in scope (no test script, no spec files)')
  },

  'test-dev'() {
    console.log(`\n── stage: test-dev (bare commands against the repo checkout; CLIs in closure only) ──`)
    const clis = cliPackages(SCOPE.closure)
    if (clis.length === 0) {
      console.log('  no CLIs in scope — skipped')
      return
    }
    rmSync(DEV_BIN, { recursive: true, force: true })
    mkdirSync(DEV_BIN, { recursive: true })
    for (const c of clis) {
      const link = join(DEV_BIN, c.bin)
      if (!existsSync(join(REPO_ROOT, c.meta.dir, c.repoBin))) throw new Error(`repo bin missing: ${relative(REPO_ROOT, join(c.meta.dir, c.repoBin))}`)
      rmSync(link, { force: true })
      symlinkSync(resolve(join(REPO_ROOT, c.meta.dir, c.repoBin)), link)
    }
    let ok = true
    for (const c of clis) {
      for (const row of smokeRows(c.bin)) {
        const args = row.slice(0, -1)
        const expect = row[row.length - 1]
        ok = bare(c.bin, args, DEV_BIN, expect) && ok
      }
    }
    const outOfClosure = [...new Set(Object.keys(SMOKE))].filter((b) => !clis.some((c) => c.bin === b))
    for (const b of outOfClosure) console.log(`  SKIP  ${b}: its CLI package is outside this run's closure`)
    if (!ok) throw new Error('dev bare-command smoke failed')
  },

  'test-npm'() {
    console.log(`\n── stage: test-npm (bare commands against the published artifact, pnpm global; ${SCOPE.scoped ? 'selected top-level CLIs' : 'all known CLIs'}) ──`)
    const pnpmVer = (spawnSync(PNPM_BIN, ['-v'], { encoding: 'utf8' }).stdout ?? '').trim()
    const major = Number(pnpmVer.split('.')[0])
    if (Number.isNaN(major) || major < 12) {
      const which = (spawnSync('which', [PNPM_BIN], { encoding: 'utf8' }).stdout ?? '').trim()
      throw new Error(`pnpm v12+ required (found ${pnpmVer || 'none'} at ${which || 'PATH'}). ` +
        `Fix: upgrade it (npm i -g pnpm@12), or pin the v12 binary for this run: AEK_PNPM=<path-to-pnpm12> node scripts/aek/cicd.mjs`)
    }
    const binDir = (spawnSync(PNPM_BIN, ['config', 'get', 'global-bin-dir'], { encoding: 'utf8', cwd: REPO_ROOT }).stdout ?? '').trim().split('\n')[0]
    if (!binDir || binDir.includes('undefined')) throw new Error('cannot resolve the pnpm global bin dir')
    // A2 (exclusive / 个人独享) plugins are excluded from the npm-install
    // roster even if they ever get a bin + smoke row. The class is the
    // authority.
    const publishable = new Set(publishablePlugins(REPO_ROOT).map((p) => p.packageName))
    // Scoped runs install only the SELECTED top-level CLIs: transitive
    // workspace deps are published separately and land as their own npm deps.
    const targets = cliPackages(SCOPE.scoped ? SCOPE.tops : Object.keys(SMOKE)).filter((c) =>
      publishable.has(c.meta.packageName))
    if (targets.length === 0) {
      console.log('  no installable CLIs in scope — skipped')
      return
    }
    for (const c of targets) {
      const spec = `${c.meta.packageName}@${c.meta.version}`
      // Fresh publishes can lag the registry for a few minutes; retry.
      let code = 1
      for (let i = 0; i < 8 && code !== 0; i += 1) {
        code = sh(['add', '-g', spec])
        if (code !== 0) {
          console.log(`  registry not ready for ${spec} (try ${i + 1}/8), waiting 30s…`)
          spawnSync('sleep', ['30'])
        }
      }
      if (code !== 0) throw new Error(`pnpm add -g ${spec} failed (is ${spec} actually published?)`)
      console.log(`  pnpm add -g ${spec} → global bin dir ${binDir}`)
    }
    let ok = true
    for (const c of targets) {
      // --version outputs differ per CLI (aekpm/aekws print `<npm>/<version>`,
      // aeksm prints the bare version) — assert the LOCAL version string, which
      // is what the spec `pkg@<localVersion>` just installed.
      ok = bare(c.bin, ['--version'], binDir, (o) => o.includes(c.meta.version)) && ok
      ok = bare(c.bin, ['--help'], binDir, () => true) && ok
    }
    if (!ok) throw new Error('pnpm-global bare-command smoke failed')
  },
}

// ── run ────────────────────────────────────────────────────────────────────
const ARGV = process.argv.slice(2)
const STAGE_NAMES = new Set(Object.keys(stages))
const knownSelectors = new Set([
  ...ALL_PKGS.map((p) => p.id),
  ...ALL_PKGS.map((p) => p.packageName),
  ...ALL_PKGS.map((p) => p.packageName.replace(/^@cheezmil\//, '')),
])

const selectorTokens = []
const stageTokens = []
for (const token of ARGV) {
  if (STAGE_NAMES.has(token)) stageTokens.push(token)
  else if (knownSelectors.has(token)) selectorTokens.push(token)
  else {
    console.error(`unknown argument: ${token}\n  stages: ${[...STAGE_NAMES].join(', ')}\n  plugins: ${[...new Set(ALL_PKGS.map((p) => p.id))].join(', ')}`)
    process.exit(1)
  }
}
const unknownStage = stageTokens.filter((s) => !STAGE_NAMES.has(s))
if (unknownStage.length > 0) {
  console.error(`unknown stage(s): ${unknownStage.join(', ')} — available: ${[...STAGE_NAMES].join(', ')}`)
  process.exit(1)
}

const topMetas = selectorTokens.map((tok) => {
  const hit = ALL_PKGS.find((p) => p.id === tok || p.packageName === tok || p.packageName.replace(/^@cheezmil\//, '') === tok)
  if (!hit) {
    console.error(`unknown plugin: ${tok} — available: ${[...new Set(ALL_PKGS.map((p) => p.id))].join(', ')}`)
    process.exit(1)
  }
  return hit
})
const tops = [...new Set(topMetas.map((m) => m.packageName))]
const closure = closureOf(topMetas.length > 0 ? tops : ALL_PKGS.map((p) => p.packageName))
SCOPE = { closure, scoped: tops.length > 0, tops, order: topoOrder(closure) }

const requested = stageTokens.length > 0
  ? stageTokens
  : (tops.length > 0 ? ['i18n', 'build', 'test', 'test-dev'] : ['install', 'i18n', 'pluginLeak', 'localeSync', 'build', 'test-dev', 'test-npm'])

console.log(`cicd (local, no git) — root: ${REPO_ROOT}`)
console.log(`  scope: ${tops.length > 0 ? tops.join(', ') + '  (' + [...closure].length + ' packages in closure)' : 'all plugins'}`)
console.log(`  stages: ${requested.join(' ')}`)
for (const s of requested) {
  stages[s]()
  console.log(`── ${s} ✓ ──`)
}
console.log('\nALL STAGES PASSED' + (tops.length > 0 ? ` — ${tops.join(', ')} closure verified by bare command only.` : ' — CLIs verified by bare command only.'))
