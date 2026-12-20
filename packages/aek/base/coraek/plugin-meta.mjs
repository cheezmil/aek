/**
 * AEK plugin metadata — ONE reader for classification and language detection.
 *
 * Three hard rules live here (and nowhere else):
 *
 *   1. Every AEK package MUST declare `aek.distribution` as exactly `A1`
 *      (published to the internet for global use) or `A2` (个人独享的插件，
 *      不对外公开 — exclusive, never published). There is NO third class and
 *      NO default. An undeclared plugin does not get a fallback — it fails the
 *      build. A2 (exclusive) packages are excluded from every npm / release
 *      publish path.
 *   2. The class may only be changed by an explicit, confirmed user action.
 *      This module is READ-ONLY; `scripts/aek/plugin-class.mjs` owns writes
 *      and its audit log.
 *   3. i18n (2026-12-09 user ruling): the AEK core, every official plugin and
 *      every community plugin must support i18n in AT LEAST `zh-CN` (Simplified
 *      Chinese) and `en-US` (English) — missing either language is a CI
 *      failure. Exclusive (A2) packages are EXEMPT. Machine face: an A1
 *      plugin package declares `aek.i18n.locales` (both required; no default)
 *      and ships one non-empty `i18n/<locale>` resource file per locale it
 *      declares ("declare → ship"); the core's i18n face is the console's
 *      two-language dictionaries (checked via scripts/aek/verify-i18n.mjs).
 *
 * Language detection is deliberately cheap: it reads directory entries and
 * file EXTENSIONS only. It never opens a source file, never parses a manifest
 * dependency tree, and stops after a bounded number of files. That is what
 * makes it safe to call from the About page on every request.
 *
 * No absolute path is hardcoded. Callers pass the repository root they are
 * running in; the module itself works on any checkout, on any OS.
 *
 * @module @cheezmil/coraek/plugin-meta
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { basename, join, relative, sep } from 'node:path'
import { ATTACH_KINDS, isSafeArgvToken, isSafeCommand, isSpdxExpression } from './external.mjs'
import typescript from 'typescript'

/** The only two legal audience classes. */
export const PLUGIN_CLASSES = /** @type {const} */ (['A1', 'A2'])

/** Manifest key holding the audience class. */
export const DISTRIBUTION_KEY = 'distribution'

/** Human-readable meaning of each class (used by gates and the About page). */
export const CLASS_LABELS = /** @type {const} */ ({
  A1: 'public — may be published to npm / release',
  A2: 'exclusive — 个人独享的插件，不对外公开 (MUST be excluded from every publish)',
})

/**
 * The two locale tags every PUBLIC (A1) AEK package must support.
 * Missing either one is a CI failure (2026-12-09 user ruling).
 */
export const REQUIRED_I18N_LOCALES = Object.freeze(['zh-CN', 'en-US'])

/** Resource file extensions accepted for an `i18n/<locale>` resource. */
export const I18N_RESOURCE_EXTS = Object.freeze(['json', 'yaml', 'yml', 'ts', 'tsx', 'js', 'mjs'])

/** Directories that never hold hand-written source. */
const SKIP_DIRS = new Set([
  'node_modules', 'lib', 'dist', 'build', 'out', 'coverage', '.git',
  'skills', 'docs', 'licenses', 'snapshots', '__snapshots__',
])

/** Directories that DO hold hand-written source, relative to a package root. */
const SOURCE_DIRS = ['src', 'client', 'bin', 'scripts', 'native', 'python', 'server']

/** Extension → language. Ordered so the first match wins for a file. */
const LANGUAGE_BY_EXT = new Map(Object.entries({
  '.ts': 'TypeScript', '.tsx': 'TypeScript', '.mts': 'TypeScript', '.cts': 'TypeScript',
  '.js': 'JavaScript', '.mjs': 'JavaScript', '.cjs': 'JavaScript', '.jsx': 'JavaScript',
  '.go': 'Go', '.py': 'Python', '.rs': 'Rust', '.rb': 'Ruby', '.java': 'Java',
  '.sh': 'Shell', '.bash': 'Shell', '.zsh': 'Shell',
  '.css': 'CSS', '.scss': 'CSS', '.sass': 'CSS',
  '.vue': 'Vue', '.svelte': 'Svelte', '.html': 'HTML',
}))

/** Languages that describe styling/markup rather than a plugin's base stack. */
const AUX_LANGUAGES = new Set(['CSS', 'HTML', 'Shell'])

/** Hard bounds — the scan must stay cheap even in a huge checkout. */
const MAX_FILES = 300
const MAX_DEPTH = 3
const CACHE_TTL_MS = 60_000

/** @type {Map<string, { at: number, value: LanguageScan }>} */
const languageCache = new Map()

/**
 * @typedef {object} LanguageScan
 * @property {string[]} languages - every detected language, by file count desc.
 * @property {string} primary - the main implementation language.
 * @property {number} files - number of source files counted.
 * @property {boolean} truncated - true when the file cap was reached.
 */

/**
 * @typedef {object} PluginClass
 * @property {'A1' | 'A2' | ''} value - the declared class, empty when absent.
 * @property {boolean} ok - whether the declaration is legal.
 * @property {'missing' | 'invalid' | ''} reason - why it is not ok.
 */

/**
 * Read the declared class out of a parsed package.json.
 * @param {Record<string, unknown>} manifest - parsed package.json.
 * @returns {PluginClass} the class and its validity.
 */
export function pluginClassOf(manifest) {
  const aek = manifest.aek
  const declared = aek && typeof aek === 'object' && !Array.isArray(aek)
    ? /** @type {Record<string, unknown>} */ (aek)[DISTRIBUTION_KEY]
    : undefined
  if (declared === undefined || declared === null || declared === '') {
    return { value: '', ok: false, reason: 'missing' }
  }
  if (declared === 'A1' || declared === 'A2') {
    return { value: declared, ok: true, reason: '' }
  }
  return { value: String(declared), ok: false, reason: 'invalid' }
}

/**
 * Explain a bad declaration in a way a developer can act on.
 * @param {PluginClass} result - result of `pluginClassOf`.
 * @param {string} packageName - package name for the message.
 * @returns {string} friendly, actionable text.
 */
export function classViolationMessage(result, packageName) {
  const where = `${packageName}: package.json → aek.distribution`
  if (result.reason === 'invalid') {
    return `${where} is '${result.value}' — only 'A1' (public) or 'A2' (exclusive) are allowed.`
  }
  return `${where} is MISSING. Every AEK package must declare its audience: ` +
    `'A1' = will be published to npm / release for global use, ` +
    `'A2' = 个人独享的插件，不对外公开 (exclusive, MUST be excluded from every publish). ` +
    `There is no default and no third class.`
}

/**
 * @typedef {object} ExternalMeta
 * @property {boolean} ok - whether the block is absent or fully legal.
 * @property {Record<string, unknown> | null} value - the block, null when absent.
 * @property {string[]} problems - deterministic, human-readable.
 */

/**
 * @typedef {object} RuntimeMeta
 * @property {boolean} ok - whether the block is absent or fully legal.
 * @property {Record<string, unknown> | null} value - the block, null when absent.
 * @property {string[]} problems - deterministic, human-readable.
 */

/**
 * Read and validate the `aek.external` block, the marker that a package is a
 * THIN WRAPPER around an external capability provider.
 *
 * Wrappers may only talk to their provider out-of-process (spawn / connect
 * per `attach`), so the marker enforces the structural half of the license
 * boundary in the manifest itself:
 *   - `spdx` (provider license, e.g. `AGPL-3.0-or-later`) is REQUIRED;
 *   - `attach.kind` must be a whitelisted protocol (the ATTACH_KINDS table);
 *   - argv material is shell-free and the command name is never absolute;
 *   - the package must expose NO in-process entry point: no `main` field and
 *     no `exports["."]` runtime entry (a `bin` CLI face stays allowed — it is
 *     launched, never imported, by the host).
 *
 * The block is optional: ordinary plugins without it are untouched.
 * @param {Record<string, unknown>} manifest - parsed package.json.
 * @returns {ExternalMeta}
 */
export function externalMetaOf(manifest) {
  const aek = manifest.aek
  const block = aek !== null && typeof aek === 'object' && !Array.isArray(aek)
    ? /** @type {Record<string, unknown>} */ (aek).external
    : undefined
  if (block === undefined || block === null) {
    return { ok: true, value: null, problems: [] }
  }
  if (typeof block !== 'object' || Array.isArray(block)) {
    return { ok: false, value: null, problems: ['aek.external must be an object'] }
  }
  /** @type {string[]} */
  const problems = []

  const spdx = block.spdx
  if (typeof spdx !== 'string' || spdx.length === 0) {
    problems.push('aek.external.spdx is required (the provider license, e.g. "AGPL-3.0-or-later")')
  } else if (!isSpdxExpression(spdx)) {
    problems.push(`aek.external.spdx is not a valid SPDX expression (got '${spdx}')`)
  }

  if (block.source !== undefined) {
    let url
    try { url = new URL(block.source) } catch { url = null }
    if (url === null || (url.protocol !== 'http:' && url.protocol !== 'https:')) {
      problems.push(`aek.external.source must be an http(s) URL (got ${JSON.stringify(block.source)})`)
    }
  }

  const attach = block.attach
  if (attach === null || typeof attach !== 'object' || Array.isArray(attach)) {
    problems.push('aek.external.attach is required (an object)')
  } else {
    const a = /** @type {Record<string, unknown>} */ (attach)
    if (!ATTACH_KINDS.includes(/** @type {string} */ (a.kind))) {
      problems.push(`aek.external.attach.kind must be one of ${JSON.stringify(ATTACH_KINDS)} (got ${JSON.stringify(a.kind)})`)
    }
    if (a.command !== undefined && !isSafeCommand(a.command)) {
      problems.push(`aek.external.attach.command must be a relative, shell-free executable name (got ${JSON.stringify(a.command)})`)
    }
    if (a.args !== undefined) {
      if (!Array.isArray(a.args)) {
        problems.push('aek.external.attach.args must be an array')
      } else {
        a.args.forEach((arg, i) => {
          if (!isSafeArgvToken(arg)) {
            problems.push(`aek.external.attach.args[${i}] must be a non-empty, shell-free token`)
          }
        })
      }
    }
  }

  // The structural heart: no in-process entry point, so the host can never
  // import provider code. `bin` is allowed and encouraged (operator face).
  if (manifest.main !== undefined && manifest.main !== '') {
    problems.push('aek.external packages must not declare a `main` field (the host must not be able to import them)')
  }
  const exportsField = manifest.exports
  if (exportsField !== undefined && exportsField !== null && typeof exportsField === 'object' && !Array.isArray(exportsField)) {
    const root = /** @type {Record<string, unknown>} */ (exportsField)['.']
    if (root !== undefined && root !== null && typeof root === 'object' && !Array.isArray(root)) {
      const runtimeKeys = Object.keys(/** @type {Record<string, unknown>} */ (root)).filter(k => !k.startsWith('.'))
      if (runtimeKeys.length > 0) {
        problems.push('aek.external packages must not expose an in-process `exports["."]` runtime entry (use `bin` for the operator face)')
      }
    }
  }

  if (problems.length > 0) return { ok: false, value: block, problems }
  return { ok: true, value: block, problems: [] }
}

/**
 * Explain a bad `aek.external` declaration in a way a developer can act on.
 * @param {ExternalMeta} result - result of `externalMetaOf`.
 * @param {string} packageName - package name for the message.
 * @returns {string[]} one line per problem.
 */
export function externalViolationMessages(result, packageName) {
  const where = `${packageName}: package.json → aek.external`
  return result.problems.map(problem => `${where} — ${problem}`)
}

/** Whether the manifest exposes an in-process runtime entry. */
function hasInProcessEntry(manifest) {
  if (typeof manifest.main === 'string' && manifest.main.length > 0) return true
  const ex = manifest.exports
  if (typeof ex === 'string' && ex.length > 0) return true
  if (ex !== undefined && ex !== null && typeof ex === 'object' && !Array.isArray(ex)) {
    const root = ex['.']
    if (typeof root === 'string' && root.length > 0) return true
    if (root !== undefined && root !== null && typeof root === 'object' && !Array.isArray(root)) {
      return Object.keys(root).some(key => !key.startsWith('.'))
    }
  }
  return false
}

/**
 * Read and validate the `aek.runtime` block, the marker that a TS/JS AEK
 * capability (class ①) MAY also run as a separate process.
 *
 * `share` (default true) keeps the capability in-process on the shared coraek
 * Node runtime — the memory-lean default. `isolate` declares that the
 * capability can ALSO be spawned as its own process (the `isolate` bin),
 * speaking `aek-capability/1` under the external supervisor. A capability
 * offers `isolate` only when it ships that `bin`.
 *
 * The block is optional: ordinary in-process plugins without it are untouched.
 * A package that already carries `aek.external` (a thin out-of-process wrapper)
 * must NOT also declare `aek.runtime` — it is isolated by construction.
 * @param {Record<string, unknown>} manifest - parsed package.json.
 * @returns {RuntimeMeta}
 */
export function runtimeMetaOf(manifest) {
  const aek = manifest.aek
  const block = aek !== null && typeof aek === 'object' && !Array.isArray(aek)
    ? /** @type {Record<string, unknown>} */ (aek).runtime
    : undefined
  if (block === undefined || block === null) {
    return { ok: true, value: null, problems: [] }
  }
  if (typeof block !== 'object' || Array.isArray(block)) {
    return { ok: false, value: block, problems: ['aek.runtime must be an object'] }
  }
  /** @type {string[]} */
  const problems = []

  if (externalMetaOf(manifest).value !== null) {
    problems.push('aek.runtime must not be declared on aek.external wrapper packages (out-of-process by construction; drop the block)')
  }

  if (block.share !== undefined && typeof block.share !== 'boolean') {
    problems.push(`aek.runtime.share must be a boolean (got ${JSON.stringify(block.share)})`)
  }

  const isolate = block.isolate
  if (isolate !== undefined) {
    if (isolate === null || typeof isolate !== 'object' || Array.isArray(isolate)) {
      problems.push('aek.runtime.isolate must be an object')
    } else {
      const bin = isolate.bin
      if (typeof bin !== 'string' || bin.length === 0) {
        problems.push('aek.runtime.isolate.bin is required (the process entry the host spawns, e.g. "bin/aekws.mjs")')
      } else if (!isSafeCommand(bin)) {
        problems.push(`aek.runtime.isolate.bin must be a relative, shell-free path (got '${bin}')`)
      }
      if (isolate.spdx !== undefined && !isSpdxExpression(isolate.spdx)) {
        problems.push(`aek.runtime.isolate.spdx is not a valid SPDX expression (got '${isolate.spdx}')`)
      }
    }
  }

  // share is on by default (undefined means "still shareable"), so an
  // in-process entry must exist unless it is explicitly turned off.
  if (block.share !== false && !hasInProcessEntry(manifest)) {
    problems.push('aek.runtime.share packages must expose an in-process entry (`main` or an `exports["."]` runtime entry)')
  }

  if (problems.length > 0) return { ok: false, value: block, problems }
  return { ok: true, value: block, problems: [] }
}

/**
 * Explain a bad `aek.runtime` declaration in a way a developer can act on.
 * @param {RuntimeMeta} result - result of `runtimeMetaOf`.
 * @param {string} packageName - package name for the message.
 * @returns {string[]} one line per problem.
 */
export function runtimeViolationMessages(result, packageName) {
  const where = `${packageName}: package.json → aek.runtime`
  return result.problems.map(problem => `${where} — ${problem}`)
}

/**
 * Assert the runtime-marker rule for the whole tree.
 * @param {string} repoRoot - absolute repository root.
 * @returns {{ ok: boolean, violations: string[], packages: PluginMeta[] }} result.
 */
export function checkRuntimePackages(repoRoot) {
  const packages = readPluginMeta(repoRoot, { languages: false })
  const violations = packages
    .filter(pkg => pkg.runtime !== undefined && !pkg.runtime.ok)
    .flatMap(pkg => runtimeViolationMessages(pkg.runtime, pkg.packageName))
  return { ok: violations.length === 0, violations, packages }
}

/**
 * Assert the external-wrapper rule for the whole tree.
 * @param {string} repoRoot - absolute repository root.
 * @returns {{ ok: boolean, violations: string[], packages: PluginMeta[] }} result.
 */
export function checkExternalPackages(repoRoot) {
  const packages = readPluginMeta(repoRoot, { languages: false })
  const violations = packages
    .filter(pkg => pkg.external !== undefined && !pkg.external.ok)
    .flatMap(pkg => externalViolationMessages(pkg.external, pkg.packageName))
  return { ok: violations.length === 0, violations, packages }
}

/**
 * @typedef {object} I18nMeta
 * @property {boolean} ok - the block is absent-with-explanation or fully legal.
 * @property {Record<string, unknown> | null} value - the block, null when absent.
 * @property {string[]} locales - the declared locale tags (valid entries, in order).
 * @property {string[]} problems - deterministic, human-readable.
 */

/** Loose locale-tag shape: BCP-47-ish language + optional subtags. */
const I18N_TAG_RE = /^[a-z]{2,8}(-[a-z0-9]{1,8})*$/i

/**
 * Read and validate the `aek.i18n` block — the marker that a PUBLIC package
 * supports i18n, and for which locales.
 *
 * Rule (2026-12-09 user ruling): the AEK core, every official plugin and
 * every community plugin must support i18n in at least `zh-CN` and `en-US`;
 * missing either language fails the build/CI. Exclusive (A2) packages are
 * exempt — callers skip them BEFORE consulting this function, so a missing
 * block is only a problem on packages that are actually checked.
 *
 *   - `aek.i18n.locales` is a non-empty array of locale tags;
 *   - the caller MUST assert the required pair with `i18nLocalesOf` /
 *     `REQUIRED_I18N_LOCALES` (this function validates shape only — the
 *     "which locales are obligatory" rule belongs to the gate);
 *   - every declared locale must be paired with a resource file — enforced
 *     by `checkPluginI18n`, not here.
 * @param {Record<string, unknown>} manifest - parsed package.json.
 * @returns {I18nMeta}
 */
export function i18nMetaOf(manifest) {
  const aek = manifest.aek
  const block = aek !== null && typeof aek === 'object' && !Array.isArray(aek)
    ? /** @type {Record<string, unknown>} */ (aek).i18n
    : undefined
  /** @type {I18nMeta} */
  const result = { ok: true, value: null, locales: [], problems: [] }
  if (block === undefined || block === null) {
    result.problems.push(
      'aek.i18n is missing — public (A1) packages must declare the locales they support i18n for ' +
      `(at least "${REQUIRED_I18N_LOCALES.join('" and "')}", both required); exclusive (A2) packages are exempt`
    )
    return result
  }
  result.value = block
  if (typeof block !== 'object' || Array.isArray(block)) {
    result.problems.push('aek.i18n must be an object')
    result.ok = false
    return result
  }
  const locales = block.locales
  if (!Array.isArray(locales) || locales.length === 0) {
    result.problems.push('aek.i18n.locales is required (a non-empty array of locale tags, e.g. ["zh-CN", "en-US"])')
    result.ok = false
    return result
  }
  /** @type {Set<string>} */
  const seen = new Set()
  for (const tag of locales) {
    if (typeof tag !== 'string' || !I18N_TAG_RE.test(tag)) {
      result.problems.push(`aek.i18n.locales entry ${JSON.stringify(tag)} is not a valid locale tag (BCP-47 style, e.g. "zh-CN")`)
      continue
    }
    const key = tag.toLowerCase()
    if (seen.has(key)) {
      result.problems.push(`aek.i18n.locales lists "${tag}" more than once`)
    }
    seen.add(key)
    result.locales.push(tag)
  }
  result.ok = result.problems.length === 0
  return result
}

/**
 * Assert the i18n rule for the whole tree — the machine face of "the AEK core,
 * official plugins and community plugins must support i18n in at least
 * zh-CN + en-US; exclusive (A2) is exempt":
 *
 *   - every PUBLIC plugin package (a package.json under
 *     `packages/aek/coraek-plugins/` or `packages/aek/community-coraek-plugins/`
 *     with `aek.distribution === "A1"`) must declare `aek.i18n.locales`
 *     containing BOTH `zh-CN` and `en-US` and must ship a non-empty
 *     `i18n/<locale>` resource file for EVERY locale it declares
 *     (the required pair plus any extras — "declare → ship");
 *   - the AEK core (the main body / 本体) must keep its i18n face alive: the
 *     console's two-language dictionaries `apps/aek-web/src/i18n.tsx` must
 *     pass `scripts/aek/verify-i18n.mjs` (zh-CN + en-US key parity, every key
 *     resolving in both). When the console source is absent (e.g. a
 *     throwaway fixture tree) this half is skipped, not failed.
 *
 * @param {string} repoRoot - absolute repository root.
 * @returns {{ ok: boolean, problems: string[], checked: number, exempt: string[] }} result.
 */
export function checkPluginI18n(repoRoot) {
  /** @type {string[]} */
  const problems = []
  /** Package names skipped because they are exclusive (A2). */
  const exempt = []
  let checked = 0
  const pluginDirs = findAekPackageDirs(repoRoot).filter(dir =>
    dir.startsWith('packages/aek/coraek-plugins/') || dir.startsWith('packages/aek/community-coraek-plugins/'))
  for (const dir of pluginDirs) {
    const abs = join(repoRoot, ...dir.split('/'))
    /** @type {Record<string, unknown>} */
    let manifest = {}
    try { manifest = JSON.parse(readFileSync(join(abs, 'package.json'), 'utf8')) }
    catch { problems.push(`${dir}: package.json is missing or unparseable`); continue }
    const name = typeof manifest.name === 'string' ? manifest.name : dir
    const dist = pluginClassOf(manifest)
    if (!dist.ok) continue // the classes gate owns this package; don't double-report
    if (dist.value === 'A2') { exempt.push(name); continue } // exclusive: no i18n requirement
    checked += 1
    const meta = i18nMetaOf(manifest)
    for (const problem of meta.problems) problems.push(`${name}: ${problem}`)
    const missingRequired = REQUIRED_I18N_LOCALES.filter(locale => !meta.locales.includes(locale))
    for (const locale of missingRequired) {
      problems.push(`${name}: aek.i18n.locales must contain "${locale}" — public packages support i18n in at least ${REQUIRED_I18N_LOCALES.join(' + ')} (exclusive A2 is the only exemption)`)
    }
    for (const locale of [...new Set([...REQUIRED_I18N_LOCALES, ...meta.locales])]) {
      const resource = I18N_RESOURCE_EXTS
        .map(ext => join(abs, 'i18n', `${locale}.${ext}`))
        .find(path => {
          try { return readFileSync(path, 'utf8').trim().length > 0 } catch { return false }
        })
      if (resource === undefined) {
        problems.push(`${name}: no i18n resource for ${locale} — ship a non-empty i18n/${locale}.{${I18N_RESOURCE_EXTS.join('|')}} file`)
        continue
      }
      if (resource.endsWith('.json')) {
        let data
        try {
          data = JSON.parse(readFileSync(resource, 'utf8'))
        } catch (error) {
          problems.push(`${name}: ${relative(repoRoot, resource)} is not valid JSON (${error.message})`)
          continue
        }
        if (data === null || typeof data !== 'object' || Array.isArray(data) || Object.keys(data).length === 0) {
          problems.push(`${name}: ${relative(repoRoot, resource)} must be a non-empty JSON object (locale key → translated string)`)
        }
      }
    }
  }
  // The main body (aek 本体): the console dictionaries are its i18n face.
  const consoleI18n = join(repoRoot, 'apps', 'aek-web', 'src', 'i18n.tsx')
  if (existsSync(consoleI18n)) {
    checked += 1
    const verifyScript = join(repoRoot, 'scripts', 'aek', 'verify-i18n.mjs')
    if (!existsSync(verifyScript)) {
      problems.push('AEK core i18n gate missing: scripts/aek/verify-i18n.mjs not found')
    } else {
      const result = spawnSync(process.execPath, [verifyScript, '--quiet'], { encoding: 'utf8' })
      if (result.status !== 0) {
        const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim()
        problems.push(
          'AEK core (apps/aek-web/src/i18n.tsx) failed verify-i18n — both zh-CN and en-US must cover every key:\n'
          + output.split('\n').map(line => `  ${line}`).join('\n')
        )
      }
    }
  }
  return { ok: problems.length === 0, problems, checked, exempt }
}

/**
 * i18n USAGE gate (2026-12-21 user ruling — a 100% "did the AI actually do
 * i18n" net). The `i18n` gate enforces "declare → ship" (resources exist);
 * this gate enforces "ship → CONSUME": a public plugin whose console SPA
 * never uses the shipped resources, or that hardcodes UI copy outside the i18n
 * module, ships a panel that cannot follow the console language. It must fail
 * the build instead of surfacing as a desynced / wrong-language panel.
 *
 * Three mechanical rules, scoped to the SPA source (web/src or src/web), with
 * the package's i18n MODULE file (basename i18n.* or *-i18n.*) the ONLY
 * allowed home for copy:
 *   W1  WIRED   — if i18n resources are shipped, the SPA exports an i18n
 *                 module AND ≥1 non-module file consumes it (useI18n /
 *                 I18nValue). Catches a dead i18n (module absent or unused).
 *   W2  NO-CJK  — no string literal containing a CJK character anywhere
 *                 outside the i18n module (JSX text, attribute, assignment,
 *                 array item — position-independent). CJK is the dev-language
 *                 fingerprint of hardcoded UI copy: zero false-positives.
 *   W3  NO-RAW-UI — no JSX text node / string-child containing CJK, or a
 *                 phrase of ≥2 space-separated alphabetic words, outside the
 *                 i18n module. Closes the "hardcoded English UI" hole while
 *                 admitting single tokens, code samples and CSS values.
 *   W4  NO-UNTRANS — a shipped `en-US` resource must not carry CJK: the
 *                 English console showing Chinese means the i18n was not
 *                 actually done. (zh-CN is the only allowed CJK home.)
 *
 * Known (accepted) boundary: a CJK/phrase split across a template
 * SUBSTITUTION (`` `中文${x}` ``) is not seen as one literal; the no-sub
 * part is still caught when it carries CJK.
 *
 * @param {string} repoRoot
 * @returns {{ ok: boolean, problems: string[], checked: number, dead: number, cjk: number, rawui: number, en: number }} result.
 */
export function checkPluginI18nUsage(repoRoot) {
  /** @type {string[]} */
  const problems = []
  let checked = 0
  let dead = 0
  let cjk = 0
  let rawui = 0
  let en = 0

  const CJK = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/
  /** A phrase = ≥2 whitespace-separated tokens that each carry a letter. */
  const isPhrase = (s) => s.split(/\s+/).filter((w) => /[A-Za-z]/.test(w)).length >= 2
  const isI18nModule = (file) => {
    const b = basename(file)
    return /^i18n\.[cm]?[jt]sx?$/.test(b) || /-i18n\.[cm]?[jt]sx?$/.test(b)
  }

  const pluginDirs = findAekPackageDirs(repoRoot).filter((dir) =>
    dir.startsWith('packages/aek/coraek-plugins/') || dir.startsWith('packages/aek/community-coraek-plugins/'))

  for (const dir of pluginDirs) {
    const abs = join(repoRoot, ...dir.split('/'))
    /** @type {Record<string, unknown>} */
    let manifest = {}
    try { manifest = JSON.parse(readFileSync(join(abs, 'package.json'), 'utf8')) }
    catch { continue }
    const dist = pluginClassOf(manifest)
    if (!dist.ok || dist.value === 'A2') continue // A2 exempt from all i18n rules

    const spaRoots = [join(abs, 'web', 'src'), join(abs, 'src', 'web')].filter((p) => existsSync(p))
    if (spaRoots.length === 0) continue // no console SPA → no SPA i18n face
    checked += 1
    const name = typeof manifest.name === 'string' ? manifest.name : dir

    const locales = i18nMetaOf(manifest).locales
    const shipsResources = locales.some((locale) =>
      I18N_RESOURCE_EXTS.some((ext) => existsSync(join(abs, 'i18n', `${locale}.${ext}`))))

    /**
     * W4 NO-UNTRANSLATED-EN — a shipped `en-US` resource carrying CJK is an
     * unfinished translation: the English console would show Chinese. That is
     * "i18n not done", and it must fail the build, not ship. (zh-CN resources
     * are the ONE allowed home for CJK; en-US is not.)
     */
    for (const ext of I18N_RESOURCE_EXTS) {
      const p = join(abs, 'i18n', `en-US.${ext}`)
      if (!existsSync(p)) continue
      const rel = relative(repoRoot, p)
      const lines = readFileSync(p, 'utf8').split('\n')
      for (let i = 0; i < lines.length; i += 1) {
        if (CJK.test(lines[i])) {
          en += 1
          problems.push(`${name}: un-translated en-US resource (CJK in i18n/en-US.${ext}) — ${rel}:${i + 1} ${JSON.stringify(lines[i].trim().slice(0, 40))}\n  translate the value (or drop the key) so the English console never shows Chinese.`)
        }
      }
    }

    /** @type {string[]} */
    const files = []
    const SKIP = new Set(['node_modules', 'lib', 'dist', 'build', 'out', 'ported', '.git'])
    const walk = (d) => {
      for (const e of readdirSync(d)) {
        const p = join(d, e)
        if (statSync(p).isDirectory()) { if (!SKIP.has(e)) walk(p) }
        else if (/\.[cm]?[jt]sx?$/.test(e) && !e.endsWith('.d.ts')) files.push(p)
      }
    }
    for (const r of spaRoots) walk(r)

    /** W1 consumer count + W2/W3 violation lists (module files exempt). */
    let moduleFound = false
    let consumers = 0
    /** @type {string[]} */
    const cjkHits = []
    /** @type {string[]} */
    const rawuiHits = []

    for (const f of files) {
      const rel = relative(repoRoot, f)
      const text = readFileSync(f, 'utf8')
      const isModule = isI18nModule(f)
      if (isModule) moduleFound = true
      else if (/\buseI18n\b/.test(text)) consumers += 1
      if (isModule) continue // the module is the allowed copy home; never flag it

      const sf = typescript.createSourceFile(f, text, typescript.ScriptTarget.Latest, true,
        f.endsWith('.tsx') || f.endsWith('.jsx') ? typescript.ScriptKind.TSX : typescript.ScriptKind.TS)
      const lineOf = (node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1
      /** @param {typescript.Node} node */
      const visit = (node) => {
        const kind = node.kind
        if (kind === typescript.SyntaxKind.StringLiteral || kind === typescript.SyntaxKind.NoSubstitutionTemplateLiteral) {
          const val = /** @type {string} */ (node.text)
          if (CJK.test(val)) cjkHits.push(`${rel}:${lineOf(node)} ${JSON.stringify(val.slice(0, 40))}`)
          // W3: a raw string used as a JSX expression child (e.g. { 'text' }).
          else if (isPhrase(val)) {
            const parent = node.parent
            if (parent !== undefined && parent.kind === typescript.SyntaxKind.JsxExpression) {
              rawuiHits.push(`${rel}:${lineOf(node)} {${JSON.stringify(val.slice(0, 40))}}`)
            }
          }
        } else if (kind === typescript.SyntaxKind.JsxText) {
          const val = /** @type {string} */ (node.text)
          const trimmed = val.trim()
          if (trimmed !== '') {
            if (CJK.test(val)) cjkHits.push(`${rel}:${lineOf(node)} [jsx] ${JSON.stringify(trimmed.slice(0, 40))}`)
            else if (isPhrase(trimmed)) rawuiHits.push(`${rel}:${lineOf(node)} [jsx] ${JSON.stringify(trimmed.slice(0, 40))}`)
          }
        }
        typescript.forEachChild(node, visit)
      }
      visit(sf)
    }

    // W1: shipped resources must be CONSUMED (module present + ≥1 consumer).
    if (shipsResources) {
      if (!moduleFound) {
        dead += 1
        problems.push(`${name}: i18n resources shipped but the SPA has NO i18n module (i18n.tsx / *-i18n.*) — the panel cannot follow the console language. Add an I18nProvider + useI18n and load the shipped i18n/<locale> resources (see aekpuh/web/src/i18n.tsx).`)
      } else if (consumers === 0) {
        dead += 1
        problems.push(`${name}: i18n module exists but NO SPA file consumes useI18n — the panel is wired to nothing and cannot switch language. Call useI18n() in the panel root and route its copy through t()/tf().`)
      }
    }
    cjk += cjkHits.length
    rawui += rawuiHits.length
    for (const hit of cjkHits) {
      problems.push(`${name}: hardcoded CJK outside the i18n module — ${hit}\n  move the copy into the i18n module / shipped i18n/<locale> resources and reference it via t().`)
    }
    for (const hit of rawuiHits) {
      problems.push(`${name}: raw UI phrase outside the i18n module — ${hit}\n  reference it via t() instead of a literal.\n`)
    }
  }

  return { ok: problems.length === 0, problems, checked, dead, cjk, rawui, en }
}

/**
 * Detect a package's implementation languages without opening any file.
 *
 * @param {string} packageDir - absolute path of one package.
 * @param {{ now?: number }} [options] - clock override for tests.
 * @returns {LanguageScan} detected languages.
 */
export function scanLanguages(packageDir, options = {}) {
  const now = options.now ?? Date.now()
  const cached = languageCache.get(packageDir)
  if (cached !== undefined && now - cached.at < CACHE_TTL_MS) return cached.value

  /** @type {Map<string, number>} */
  const counts = new Map()
  let files = 0
  let truncated = false

  const visit = (dir, depth) => {
    if (truncated || depth > MAX_DEPTH) return
    let entries
    try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      if (files >= MAX_FILES) { truncated = true; return }
      if (entry.name.startsWith('.') && entry.name !== '.mjs') continue
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue
        visit(full, depth + 1)
        continue
      }
      if (!entry.isFile()) continue
      const dot = entry.name.lastIndexOf('.')
      if (dot === -1) continue
      const language = LANGUAGE_BY_EXT.get(entry.name.slice(dot).toLowerCase())
      if (language === undefined) continue
      files += 1
      counts.set(language, (counts.get(language) ?? 0) + 1)
    }
  }

  // Prefer real source roots; fall back to the package root so a tiny plugin
  // with everything at top level is still detected.
  const roots = SOURCE_DIRS.map(name => join(packageDir, name))
  let foundAny = false
  for (const root of roots) {
    try { if (statSync(root).isDirectory()) foundAny = true } catch { /* absent */ }
    visit(root, 0)
  }
  if (!foundAny) visit(packageDir, 0)

  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  const value = {
    languages: sorted.map(([name]) => name),
    primary: sorted.find(([name]) => !AUX_LANGUAGES.has(name))?.[0] ?? sorted[0]?.[0] ?? 'unknown',
    files,
    truncated,
  }
  languageCache.set(packageDir, { at: now, value })
  return value
}

/** Forget cached language scans (tests / after a source change). */
export function clearLanguageCache() {
  languageCache.clear()
}

/**
 * @typedef {object} PluginMeta
 * @property {string} id - directory name of the package.
 * @property {string} dir - repository-relative package directory (posix).
 * @property {string} packageName - name from package.json.
 * @property {string} version - version from package.json.
 * @property {boolean} private - the npm `private` flag.
 * @property {PluginClass} distribution - declared class and validity.
 * @property {ExternalMeta} [external] - the `aek.external` block, absent when undeclared.
 * @property {RuntimeMeta} [runtime] - the `aek.runtime` block, absent when undeclared.
 * @property {LanguageScan} languages - detected implementation languages.
 * @property {string} description - package description.
 */

/**
 * Walk `packages/aek/**` for every package.json. Bounded, skips build output.
 * @param {string} repoRoot - absolute repository root.
 * @returns {string[]} repository-relative package directories, sorted.
 */
export function findAekPackageDirs(repoRoot) {
  /** @type {Set<string>} */
  const found = new Set()
  /** Every `packages/aek/**` dir that owns a package.json is an AEK package. */
  const visitPackages = (dir, depth) => {
    if (depth > 6 || found.size > 100) return
    let entries
    try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
    if (entries.some(entry => entry.isFile() && entry.name === 'package.json')) {
      found.add(relative(repoRoot, dir).split(sep).join('/'))
      return
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue
      visitPackages(join(dir, entry.name), depth + 1)
    }
  }
  visitPackages(join(repoRoot, 'packages', 'aek'), 0)
  /**
   * `apps/**` mixes AEK apps (`@cheezmil` scope, e.g. the standalone `aek-web`
   * console) with upstream shell packages (`@deepseek-ai`, private) — only the
   * `@cheezmil` ones are AEK packages.
   */
  const manifestName = (file) => {
    try { return JSON.parse(readFileSync(file, 'utf8')).name } catch { return undefined }
  }
  const visitApps = (dir, depth) => {
    if (depth > 3 || found.size > 200) return
    let entries
    try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
    if (entries.some(entry => entry.isFile() && entry.name === 'package.json')) {
      if (String(manifestName(join(dir, 'package.json')) ?? '').startsWith('@cheezmil/')) {
        found.add(relative(repoRoot, dir).split(sep).join('/'))
      }
      return
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue
      visitApps(join(dir, entry.name), depth + 1)
    }
  }
  visitApps(join(repoRoot, 'apps'), 0)
  return [...found].sort()
}

/**
 * Read every AEK package's metadata (classification + languages).
 * @param {string} repoRoot - absolute repository root.
 * @param {{ now?: number, languages?: boolean }} [options] - scan controls.
 * @returns {PluginMeta[]} one entry per package, sorted by directory.
 */
export function readPluginMeta(repoRoot, options = {}) {
  return findAekPackageDirs(repoRoot).map((dir) => {
    const abs = join(repoRoot, ...dir.split('/'))
    let manifest = /** @type {Record<string, unknown>} */ ({})
    try { manifest = JSON.parse(readFileSync(join(abs, 'package.json'), 'utf8')) } catch { /* missing */ }
    const scan = options.languages === false
      ? { languages: [], primary: 'unknown', files: 0, truncated: false }
      : scanLanguages(abs, options)
    const external = externalMetaOf(manifest)
    const runtime = runtimeMetaOf(manifest)
    const meta = {
      id: basename(dir),
      dir,
      packageName: typeof manifest.name === 'string' ? manifest.name : basename(dir),
      version: typeof manifest.version === 'string' ? manifest.version : '',
      private: manifest.private === true,
      distribution: pluginClassOf(manifest),
      languages: scan,
      description: typeof manifest.description === 'string' ? manifest.description : '',
    }
    if (external.value !== null) meta.external = external
    if (runtime.value !== null) meta.runtime = runtime
    return meta
  })
}

/**
 * Assert the classification rule for the whole tree.
 * @param {string} repoRoot - absolute repository root.
 * @returns {{ ok: boolean, violations: string[], packages: PluginMeta[] }} result.
 */
export function checkPluginClasses(repoRoot) {
  const packages = readPluginMeta(repoRoot, { languages: false })
  const violations = packages
    .filter(pkg => !pkg.distribution.ok)
    .map(pkg => classViolationMessage(pkg.distribution, pkg.packageName))
  return { ok: violations.length === 0, violations, packages }
}

/**
 * Packages that a publish path is ALLOWED to include.
 *
 * A2 is excluded unconditionally, even when someone forgot `private: true`.
 * An undeclared package is excluded too, so a broken manifest can never be
 * published by accident.
 * @param {string} repoRoot - absolute repository root.
 * @returns {PluginMeta[]} publishable packages.
 */
export function publishablePlugins(repoRoot) {
  return readPluginMeta(repoRoot, { languages: false })
    .filter(pkg => pkg.distribution.ok && pkg.distribution.value === 'A1' && !pkg.private)
}
