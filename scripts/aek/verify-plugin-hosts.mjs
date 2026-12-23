#!/usr/bin/env node
/**
 * verify-plugin-hosts — the host-support and sensitive-data gate for AEK
 * plugins (BQ19 round).
 *
 * A plugin that cannot be used in the webui must say so in its manifest —
 * and this gate enforces three rules that are only suggestions in the
 * plugin docs otherwise:
 *
 *   hosts        every plugin package under packages/aek/coraek-plugins/
 *                declares `aek.hosts: { webui, electron }` with real
 *                booleans. "Undeclared" is not a support level: the webui
 *                (and this gate) treat a missing declaration as FAIL, so a
 *                new plugin can never silently pretend to support the webui.
 *
 *   web-profile  every plugin that the web profile actually loads
 *                (coraek-profile/cordis.patch.json5 insert rows) must declare
 *                `aek.hosts.webui: true`. A webui-incompatible plugin is
 *                never wired into the webui — that is exactly the bug
 *                class this rule prevents.
 *
 *   sensitive    no file inside any plugin package ships user data:
 *                OpenAI-style API keys, LLM-translate prompt history
 *                records, Windows drive paths, or hardcoded user home
 *                paths. Real user data lives ONLY in the slot data root
 *                (<slotHome>/quick-prompt/), never in the repository —
 *                and the repository is what gets pushed to github.
 *
 * SAFETY: read-only. No arguments = run all three sub-gates.
 *
 * Usage:
 *   node scripts/aek/verify-plugin-hosts.mjs
 *   node scripts/aek/verify-plugin-hosts.mjs --json
 *   node scripts/aek/verify-plugin-hosts.mjs --only hosts|web-profile|sensitive
 *
 * @module scripts/aek/verify-plugin-hosts
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import JSON5 from 'json5'

const HERE = dirname(fileURLToPath(import.meta.url))

/**
 * Repository root: walk up from this file until the workspace marker appears.
 * @returns {string} absolute repository root.
 */
export function repoRoot() {
  let dir = HERE
  for (let i = 0; i < 10; i++) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return dir
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return process.cwd()
}

/**
 * The plugin buckets: every directory under packages/aek/coraek-plugins/
 * with a package.json is one plugin package.
 * @param {string} root - repository root.
 * @returns {string[]} repo-relative plugin package directories.
 */
export function pluginDirs(root) {
  const base = join(root, 'packages', 'aek', 'coraek-plugins')
  if (!existsSync(base)) return []
  const found = []
  for (const entry of readdirSync(base)) {
    const abs = join(base, entry)
    if (statSync(abs).isDirectory() && existsSync(join(abs, 'package.json'))) {
      found.push(relative(root, abs))
    }
  }
  return found.sort()
}

/** Read + parse one manifest. @returns {Record<string, unknown>|null} */
export function readManifest(root, pkgDir) {
  const file = join(root, pkgDir, 'package.json')
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

/**
 * Sub-gate 1: every plugin package declares a valid `aek.hosts` block.
 * @param {string} root - repository root.
 * @returns {{ ok: boolean, problems: string[], checked: number }} result.
 */
export function checkHosts(root = repoRoot()) {
  const problems = []
  let checked = 0
  for (const dir of pluginDirs(root)) {
    const manifest = readManifest(root, dir)
    if (manifest === null) {
      problems.push(`${dir}: package.json is missing or unparseable`)
      continue
    }
    checked += 1
    const name = typeof manifest.name === 'string' ? manifest.name : dir
    const aek = manifest.aek
    const hosts = aek !== null && typeof aek === 'object' ? aek.hosts : undefined
    if (hosts === null || typeof hosts !== 'object') {
      problems.push(`${name} (${dir}): 缺少 aek.hosts 声明（必须写明 webui/electron 是否支持，缺失=FAIL）`)
      continue
    }
    if (typeof hosts.webui !== 'boolean') {
      problems.push(`${name} (${dir}): aek.hosts.webui 必须是布尔值（现在 ${JSON.stringify(hosts.webui)}）`)
    }
    if (typeof hosts.electron !== 'boolean') {
      problems.push(`${name} (${dir}): aek.hosts.electron 必须是布尔值（现在 ${JSON.stringify(hosts.electron)}）`)
    }
  }
  return { ok: problems.length === 0, problems, checked }
}

/**
 * The packages the web profile loads: the `name` rows of every `insert`
 * section in coraek-profile/cordis.patch.json5, reduced to the root package
 * (an `/admin` sub-entry belongs to its root package's host support).
 * @param {string} root - repository root.
 * @returns {string[]} root package names, in file order.
 */
export function webProfilePackages(root = repoRoot()) {
  const file = join(root, 'packages', 'aek', 'base', 'coraek-profile', 'cordis.patch.json5')
  if (!existsSync(file)) return []
  let rows
  try {
    rows = JSON5.parse(readFileSync(file, 'utf8'))
  } catch {
    return []
  }
  if (!Array.isArray(rows)) return []
  const names = []
  for (const row of rows) {
    if (row === null || typeof row !== 'object') continue
    for (const entry of row.insert ?? []) {
      if (entry === null || typeof entry !== 'object') continue
      if (typeof entry.name !== 'string') continue
      // An `/admin` (or any sub-entry) row inherits its root package's hosts.
      const rootPkg = entry.name.split('/').slice(0, 2).join('/')
      if (!names.includes(rootPkg)) names.push(rootPkg)
    }
  }
  return names
}

/**
 * Sub-gate 2: every plugin in the web profile supports the webui.
 * Non-plugin rows (the coraek base identity layer) are skipped: they are
 * not plugin packages and have no host support concept of their own.
 * @param {string} root - repository root.
 * @returns {{ ok: boolean, problems: string[], checked: number }} result.
 */
export function checkWebProfile(root = repoRoot()) {
  const pluginNames = new Map(
    pluginDirs(root).map(dir => [readManifest(root, dir)?.name ?? dir, dir]),
  )
  const problems = []
  let checked = 0
  for (const pkg of webProfilePackages(root)) {
    const dir = pluginNames.get(pkg)
    if (dir === undefined) continue // not a plugin package (e.g. the coraek base)
    const manifest = readManifest(root, dir)
    const aek = manifest?.aek
    checked += 1
    if (aek?.hosts?.webui === false) {
      problems.push(
        `${pkg} (${dir}): 在 web profile (coraek-profile/cordis.patch.json5) 里，但 aek.hosts.webui=false —— webui 不支持的插件不能挂进 webui`,
      )
    } else if (aek?.hosts?.webui === undefined || typeof aek?.hosts?.webui !== 'boolean') {
      problems.push(
        `${pkg} (${dir}): 在 web profile 里，但没有 aek.hosts.webui 声明 —— 不允许默认当作支持 webui`,
      )
    }
  }
  return { ok: problems.length === 0, problems, checked }
}

/**
 * The BQ19 plugin packages carry real user data at runtime (provider API
 * keys in config-llm.json5, prompt records in config.json5, personal data
 * directories on disk). Those files live ONLY in the slot data root
 * (<slotHome>/quick-prompt/), never in the repository — and the repository
 * is what gets pushed to github. The scan is scoped to exactly those
 * packages; the pre-existing A1 packages (aek-prompt-manager, aek-ui-
 * gallery, ...) document Windows/WSL path handling and would drown the gate
 * in doc-comment false positives.
 */
const SENSITIVE_PLUGIN_DIRS = ['aek-quick-prompt', 'aek-translate']

/** Sensitive-data markers: any hit inside a scoped plugin package = FAIL. */
const SENSITIVE_PATTERNS = [
  {
    name: 'api-key',
    pattern: /\bsk-[A-Za-z0-9_-]{20,}/,
    hint: 'OpenAI 风格的真实 API key（只允许存在于 <slotHome>/quick-prompt/ 数据目录，永远不进仓库；占位符 sk-... 不算）',
  },
  {
    name: 'prompt-records',
    pattern: /llmTranslateHistory\s*:\s*\n\s*-\s*id\s*:/,
    hint: 'llm-translate 提示词历史记录条目（用户数据；仓库里 llmTranslateHistory 只能是空数组/类型声明）',
  },
  {
    name: 'drive-path',
    pattern: /[A-Za-z]:\\(?!\\|n|r|t|u|x)(?=[A-Za-z0-9_.-])/g,
    hint: 'Windows 盘符绝对路径（用户个人路径泄漏；仓库源码/种子文件禁止硬编码，测试夹具里的 \\\\" JS 转义形式不算）',
  },
  {
    name: 'user-home-path',
    pattern: /\/Users\/[A-Za-z0-9._-]+|\/home\/[A-Za-z0-9._-]+/,
    hint: '硬编码的用户 home 绝对路径（源码禁止；用 @cheezmil/coraek/home 解析）',
  },
]

/**
 * Recursively walk files under dir, skipping node_modules / .git / dist and
 * tsc incremental build info (`*.tsbuildinfo`). The tsbuildinfo files are
 * gitignored local build artifacts that inherently embed the machine's
 * absolute paths; scanning them would trip `user-home-path` after every
 * incremental compile (root `.gitignore` already excludes them from git).
 */
function walkFiles(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === '.git' || entry === 'dist') continue
    if (entry.endsWith('.tsbuildinfo')) continue
    const abs = join(dir, entry)
    const st = statSync(abs)
    if (st.isDirectory()) walkFiles(abs, out)
    else out.push(abs)
  }
  return out
}

/**
 * Sub-gate 3: the BQ19 plugin packages ship no sensitive user data.
 * @param {string} root - repository root.
 * @returns {{ ok: boolean, problems: string[], files: number }} result.
 */
export function checkSensitive(root = repoRoot()) {
  const problems = []
  let files = 0
  for (const dir of SENSITIVE_PLUGIN_DIRS) {
    const absRoot = join(root, 'packages', 'aek', 'coraek-plugins', dir)
    if (!existsSync(absRoot)) continue
    for (const abs of walkFiles(absRoot)) {
      let text
      try {
        text = readFileSync(abs, 'utf8')
      } catch {
        continue // binary or unreadable: the text-only markers cannot match it
      }
      files += 1
      const rel = relative(root, abs)
      for (const marker of SENSITIVE_PATTERNS) {
        const lines = text.split('\n')
        for (let i = 0; i < lines.length; i++) {
          marker.pattern.lastIndex = 0
          if (marker.pattern.test(lines[i])) {
            problems.push(`${rel}:${i + 1} [${marker.name}] ${marker.hint}\n    ${lines[i].trim().slice(0, 120)}`)
          }
        }
      }
    }
  }
  return { ok: problems.length === 0, problems, files }
}

/**
 * All three sub-gates. This is the function build entry points call.
 * @param {string} [root] - repository root override.
 * @returns {{ ok: boolean, gates: { name: string, ok: boolean, problems: string[] }[] }} result.
 */
export function checkPluginHosts(root = repoRoot()) {
  const hosts = checkHosts(root)
  const webProfile = checkWebProfile(root)
  const sensitive = checkSensitive(root)
  const gates = [
    { name: 'hosts', ok: hosts.ok, problems: hosts.problems },
    { name: 'web-profile', ok: webProfile.ok, problems: webProfile.problems },
    { name: 'sensitive', ok: sensitive.ok, problems: sensitive.problems },
  ]
  return { ok: gates.every(gate => gate.ok), gates }
}

/** CLI. @returns {number} exit code. */
function main() {
  const args = process.argv.slice(2)
  const json = args.includes('--json')
  const onlyAt = args.indexOf('--only')
  const only = onlyAt === -1 ? undefined : args[onlyAt + 1]
  const all = checkPluginHosts()
  const gates = only === undefined ? all.gates : all.gates.filter(gate => gate.name === only)
  if (gates.length === 0) {
    console.error(`verify-plugin-hosts: unknown --only '${only}' (expected hosts | web-profile | sensitive)`)
    return 2
  }
  if (json) {
    console.log(JSON.stringify({ ok: gates.every(gate => gate.ok), gates }, null, 2))
  } else {
    for (const gate of gates) {
      console.log(`  ${gate.ok ? 'PASS' : 'FAIL'}  ${gate.name}`)
      for (const problem of gate.problems) console.log(`        ${problem}`)
    }
  }
  if (!gates.every(gate => gate.ok)) {
    console.error('\nverify-plugin-hosts: 有插件未通过 host 支持 / 敏感数据检查。')
    return 1
  }
  console.log('verify-plugin-hosts: all gates passed.')
  return 0
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  process.exit(main())
}
