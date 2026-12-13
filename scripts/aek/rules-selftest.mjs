#!/usr/bin/env node
/**
 * rules-selftest — prove that the hard rules actually FAIL when broken.
 *
 * A rule that only passes on a clean tree is not a rule, it is a decoration.
 * This script builds throwaway repositories in the temp directory (never
 * inside the checkout) and asserts that each gate rejects the violation it
 * claims to reject. Zero side effects on the real project.
 *
 * Cases:
 *   - undeclared / illegal plugin class → classes gate fails
 *   - A2 package named in a publish roster → publish gate fails
 *   - AEK_SIGN_IDENTITY=- (adhoc) → signing gate fails
 *   - assertBuildRules() throws a friendly certificate-setup guide
 *   - `plugin-class.mjs set` without --confirm stays a dry run
 *   - `aek.external` wrapper with an in-process entry / missing spdx /
 *     off-whitelist attach.kind → external gate fails; legal wrapper passes
 *   - `aek.runtime` block: legal share+isolate passes; missing isolate.bin /
 *     absolute-or-shell bin / combined with aek.external / share without an
 *     in-process entry → external gate (runtime face) fails
 *   - i18n (2026-12-09): A1 without `aek.i18n` / missing a required locale /
 *     empty resource → i18n gate fails; A1 with zh-CN + en-US declared and
 *     shipped passes; A2 (exclusive) without i18n is exempt
  *   - localeSync (2026-12-12): a host <-> plugin-SPA language sync must stay
  *     intact. A plugin SPA that reads the host `aek-home.locale` pref but
  *     does NOT listen for the host's `aek-host-locale` broadcast is a
  *     desync and must fail the gate; the host bridge (locale-bridge.ts)
  *     being absent also fails the gate.
 *
 * Usage: node scripts/aek/rules-selftest.mjs [--json]
 *
 * @module scripts/aek/rules-selftest
 */
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { verifyBuildRules, assertBuildRules } from './verify-build-rules.mjs'
import { repoRoot } from './plugin-class.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = repoRoot()
const NODE = process.execPath

/**
 * Build a fake repository with one plugin and (optionally) a publish roster.
 * @param {{ distribution?: string | null, roster?: boolean, external?: Record<string, unknown>, main?: string, exports?: Record<string, unknown>, runtime?: Record<string, unknown>, i18n?: { locales?: string[], ship?: Record<string, string> } }} options - shape.
 * @returns {string} the throwaway root.
 */
function fakeRepo(options) {
  const root = mkdtempSync(join(tmpdir(), 'aek-rules-'))
  const dir = join(root, 'packages', 'aek', 'coraek-plugins', 'fake')
  mkdirSync(dir, { recursive: true })
  const aek = options.distribution === null || options.distribution === undefined
    ? {}
    : { distribution: options.distribution }
  if (options.external !== undefined) aek.external = options.external
  if (options.runtime !== undefined) aek.runtime = options.runtime
  if (options.i18n !== undefined) aek.i18n = { locales: options.i18n.locales ?? [] }
  const manifest = { name: '@cheezmil/fake', version: '0.0.1', aek }
  if (options.main !== undefined) manifest.main = options.main
  if (options.exports !== undefined) manifest.exports = options.exports
  writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest, null, 2))
  // Ship i18n resource files (locale → content) the way a real plugin would.
  if (options.i18n?.ship !== undefined) {
    for (const [locale, content] of Object.entries(options.i18n.ship)) {
      mkdirSync(join(dir, 'i18n'), { recursive: true })
      writeFileSync(join(dir, 'i18n', `${locale}.json`), content)
    }
  }
  if (options.roster === true) {
    mkdirSync(join(root, 'scripts', 'aek'), { recursive: true })
    writeFileSync(join(root, 'scripts', 'aek', 'cicd.mjs'),
      "// fake roster that wrongly includes a local-only plugin\n'@cheezmil/fake'\n")
  }
  return root
}

/** A valid, non-empty i18n resource body (JSON object of locale → string). */
const I18N_RESOURCE = (locale) => JSON.stringify({
  'cli.name': locale === 'zh-CN' ? 'fake — AEK 测试插件' : 'fake — AEK test plugin',
})

/** @type {{ name: string, ok: boolean, detail: string }[]} */
const checks = []
/** @param {string} name @param {boolean} ok @param {string} detail */
const record = (name, ok, detail) => checks.push({ name, ok, detail })

/**
 * Materialize the host-side locale bridge in a throwaway repo so the host
 * face of the localeSync gate passes; cases then exercise the plugin face.
 * @param {string} root - the fake repository root.
 */
function writeHostBridge(root) {
  const dir = join(root, 'apps', 'aek-web', 'src')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'locale-bridge.ts'),
    "const HOST_LOCALE_MSG = 'aek-host-locale'\n"
    + 'export const registerLocaleIframe = (_iframe) => {}\n'
    + 'export const unregisterLocaleIframe = (_iframe) => {}\n'
    + 'export const publishHostLocale = (_locale) => {}\n')
  writeFileSync(join(dir, 'i18n.tsx'),
    "import { publishHostLocale } from './locale-bridge.ts'\npublishHostLocale('zh-CN')\n")
  writeFileSync(join(dir, 'Home.tsx'),
    "import { registerLocaleIframe } from './locale-bridge.ts'\nregisterLocaleIframe(iframe)\n")
}

/** Run each case, cleaning up its temp tree. */
function run() {
  // 1. A legal tree passes (sanity: the gate is not simply always red).
  {
    const root = fakeRepo({ distribution: 'A1' })
    try {
      const result = verifyBuildRules({ root, only: 'classes' })
      record('A1 declaration passes', result.ok, JSON.stringify(result.gates))
    } finally { rmSync(root, { recursive: true, force: true }) }
  }

  // 2. Undeclared class fails, with an actionable message.
  {
    const root = fakeRepo({ distribution: null })
    try {
      const result = verifyBuildRules({ root, only: 'classes' })
      const problem = result.gates[0]?.problems.join(' ') ?? ''
      record('undeclared class fails', !result.ok && problem.includes('MISSING'), problem.slice(0, 120))
      let threw = false
      try { assertBuildRules({ root, only: 'classes' }) } catch { threw = true }
      record('assertBuildRules throws', threw, threw ? 'threw as expected' : 'did NOT throw')
    } finally { rmSync(root, { recursive: true, force: true }) }
  }

  // 3. A third class is rejected too.
  {
    const root = fakeRepo({ distribution: 'A3' })
    try {
      const result = verifyBuildRules({ root, only: 'classes' })
      record('third class fails', !result.ok, result.gates[0]?.problems[0] ?? '')
    } finally { rmSync(root, { recursive: true, force: true }) }
  }

  // 4. A2 in a publish roster fails (and A2 with a clean roster passes).
  {
    const root = fakeRepo({ distribution: 'A2' })
    try {
      const clean = verifyBuildRules({ root, only: 'publish' })
      record('A2 alone is fine', clean.ok, JSON.stringify(clean.gates))
      mkdirSync(join(root, 'scripts', 'aek'), { recursive: true })
      writeFileSync(join(root, 'scripts', 'aek', 'cicd.mjs'), "'@cheezmil/fake'\n")
      const dirty = verifyBuildRules({ root, only: 'publish' })
      record('A2 in publish roster fails', !dirty.ok, dirty.gates[0]?.problems[0] ?? '')
    } finally { rmSync(root, { recursive: true, force: true }) }
  }

  // 5. adhoc signing intent fails in a child process (env is read there).
  {
    const result = spawnSync(NODE, [join(HERE, 'verify-build-rules.mjs'), '--only', 'signing', '--json'], {
      cwd: ROOT, encoding: 'utf8',
      env: { ...process.env, AEK_SIGN_IDENTITY: '-' },
    })
    let parsed
    try { parsed = JSON.parse(result.stdout) } catch { parsed = {} }
    const failed = result.status !== 0 && parsed.ok === false
    record('adhoc intent fails the build', failed,
      parsed.gates?.[0]?.problems?.[0] ?? String(result.stdout).slice(0, 120))
  }

  // 6. The friendly guide is part of the failure, not a separate doc.
  {
    const result = spawnSync(NODE, ['-e', `
      import('${join(HERE, 'signing-identity.mjs').replace(/'/gu, "\\'")}').then(m => {
        try { m.assertBuildIdentity({ AEK_SIGN_IDENTITY: '-' }) }
        catch (e) { process.stdout.write(e.message) }
      })
    `], { cwd: ROOT, encoding: 'utf8' })
    const text = result.stdout ?? ''
    record('adhoc failure includes setup guide',
      text.includes('自签名') && text.includes('证书助理'),
      text.slice(0, 80).replace(/\n/gu, ' '))
  }

  // 7. `set` without --confirm must not write anything.
  {
    const file = join(ROOT, 'packages', 'aek', 'coraek-plugins', 'aek-quick-prompt', 'package.json')
    const before = readFileSync(file, 'utf8')
    const result = spawnSync(NODE, [join(HERE, 'plugin-class.mjs'),
      'set', 'aek-quick-prompt', 'A1', '--reason', 'selftest'], { cwd: ROOT, encoding: 'utf8' })
    const after = readFileSync(file, 'utf8')
    const dry = String(result.stdout).includes('DRY RUN') && before === after
    record('set without --confirm is a dry run', dry,
      dry ? 'class unchanged (still A2)' : 'FILE WAS MODIFIED')
  }

  // 8. A legal external wrapper (out-of-process only) passes the gate.
  {
    const root = fakeRepo({
      distribution: 'A1',
      external: {
        spdx: 'AGPL-3.0-or-later',
        attach: { kind: 'mcp-stdio', command: 'fake-provider', args: ['mcp'] },
      },
    })
    try {
      const result = verifyBuildRules({ root, only: 'external' })
      record('legal external wrapper passes', result.ok, result.gates[0]?.problems.join(' ') ?? '')
    } finally { rmSync(root, { recursive: true, force: true }) }
  }

  // 9. An in-process `main` entry is a structural violation.
  {
    const root = fakeRepo({
      distribution: 'A1',
      main: './index.js',
      external: { spdx: 'AGPL-3.0-or-later', attach: { kind: 'mcp-stdio', command: 'fake-provider' } },
    })
    try {
      const result = verifyBuildRules({ root, only: 'external' })
      const problem = result.gates[0]?.problems.join(' ') ?? ''
      record('external with main fails', !result.ok && problem.includes('main'), problem.slice(0, 120))
    } finally { rmSync(root, { recursive: true, force: true }) }
  }

  // 10. Missing provider license is a violation.
  {
    const root = fakeRepo({
      distribution: 'A1',
      external: { attach: { kind: 'mcp-stdio', command: 'fake-provider' } },
    })
    try {
      const result = verifyBuildRules({ root, only: 'external' })
      const problem = result.gates[0]?.problems.join(' ') ?? ''
      record('external missing spdx fails', !result.ok && problem.includes('spdx'), problem.slice(0, 120))
    } finally { rmSync(root, { recursive: true, force: true }) }
  }

  // 11. An off-whitelist attach kind (shared memory / custom IPC) is rejected.
  {
    const root = fakeRepo({
      distribution: 'A1',
      external: { spdx: 'AGPL-3.0-or-later', attach: { kind: 'shared-memory', command: 'fake-provider' } },
    })
    try {
      const result = verifyBuildRules({ root, only: 'external' })
      const problem = result.gates[0]?.problems.join(' ') ?? ''
      record('off-whitelist attach kind fails', !result.ok && problem.includes('attach.kind'), problem.slice(0, 120))
    } finally { rmSync(root, { recursive: true, force: true }) }
  }

  // 12. An in-process `exports["."]` runtime entry is a violation.
  {
    const root = fakeRepo({
      distribution: 'A1',
      exports: { '.': { types: './lib/types/index.d.ts', default: './lib/index.js' } },
      external: { spdx: 'AGPL-3.0-or-later', attach: { kind: 'jsonrpc-stdio', command: 'fake-provider' } },
    })
    try {
      const result = verifyBuildRules({ root, only: 'external' })
      const problem = result.gates[0]?.problems.join(' ') ?? ''
      record('external with exports["."] fails', !result.ok && problem.includes('exports["."]'), problem.slice(0, 120))
    } finally { rmSync(root, { recursive: true, force: true }) }
  }

  // 13. A legal aek.runtime block (share + spawnable isolate bin, in-process
  //     entry present) passes the gate (runtime face of the external gate).
  {
    const root = fakeRepo({
      distribution: 'A1',
      main: './lib/index.js',
      runtime: { share: true, isolate: { bin: 'bin/aekws.mjs', spdx: 'MIT' } },
    })
    try {
      const result = verifyBuildRules({ root, only: 'external' })
      record('legal aek.runtime passes', result.ok, result.gates[0]?.problems.join(' ') ?? '')
    } finally { rmSync(root, { recursive: true, force: true }) }
  }

  // 14. An isolate topology without a spawnable bin is a violation.
  {
    const root = fakeRepo({
      distribution: 'A1',
      main: './lib/index.js',
      runtime: { isolate: { spdx: 'MIT' } },
    })
    try {
      const result = verifyBuildRules({ root, only: 'external' })
      const problem = result.gates[0]?.problems.join(' ') ?? ''
      record('runtime isolate missing bin fails', !result.ok && problem.includes('bin'), problem.slice(0, 120))
    } finally { rmSync(root, { recursive: true, force: true }) }
  }

  // 15. share with no in-process entry is a violation (share needs main/exports).
  {
    const root = fakeRepo({
      distribution: 'A1',
      runtime: { isolate: { bin: 'bin/aekws.mjs' } },
    })
    try {
      const result = verifyBuildRules({ root, only: 'external' })
      const problem = result.gates[0]?.problems.join(' ') ?? ''
      record('runtime share without entry fails', !result.ok && problem.includes('in-process entry'), problem.slice(0, 120))
    } finally { rmSync(root, { recursive: true, force: true }) }
  }

  // 16. aek.runtime must not ride on an aek.external wrapper.
  {
    const root = fakeRepo({
      distribution: 'A1',
      external: { spdx: 'AGPL-3.0-or-later', attach: { kind: 'mcp-stdio', command: 'fake-provider' } },
      runtime: { share: false, isolate: { bin: 'bin/fake.mjs' } },
    })
    try {
      const result = verifyBuildRules({ root, only: 'external' })
      const problem = result.gates[0]?.problems.join(' ') ?? ''
      record('runtime on external wrapper fails', !result.ok && problem.includes('aek.external'), problem.slice(0, 120))
    } finally { rmSync(root, { recursive: true, force: true }) }
  }

  // 17. An absolute / shell-bearing isolate bin is rejected.
  {
    const root = fakeRepo({
      distribution: 'A1',
      main: './lib/index.js',
      runtime: { isolate: { bin: '/usr/local/bin/aekws' } },
    })
    try {
      const result = verifyBuildRules({ root, only: 'external' })
      const problem = result.gates[0]?.problems.join(' ') ?? ''
      record('absolute runtime bin fails', !result.ok && problem.includes('relative'), problem.slice(0, 120))
    } finally { rmSync(root, { recursive: true, force: true }) }
  }

  // ── i18n gate (2026-12-09): aek 本体、官方插件、社区插件必须支持 i18n，
  //    至少简体中文 (zh-CN) + 英文 (en-US)；独享 (A2) 不做要求。 ───────────
  // 18. An A1 public package with no aek.i18n block at all fails.
  {
    const root = fakeRepo({ distribution: 'A1' })
    try {
      const result = verifyBuildRules({ root, only: 'i18n' })
      const problem = result.gates[0]?.problems.join(' ') ?? ''
      record('A1 without aek.i18n fails', !result.ok && problem.includes('aek.i18n'), problem.slice(0, 120))
    } finally { rmSync(root, { recursive: true, force: true }) }
  }

  // 19. A1 that declares BOTH locales and ships both resources passes.
  {
    const root = fakeRepo({
      distribution: 'A1',
      i18n: { locales: ['zh-CN', 'en-US'], ship: { 'zh-CN': I18N_RESOURCE('zh-CN'), 'en-US': I18N_RESOURCE('en-US') } },
    })
    try {
      const result = verifyBuildRules({ root, only: 'i18n' })
      record('A1 with zh-CN + en-US passes', result.ok, result.gates[0]?.problems.join(' ') ?? '')
    } finally { rmSync(root, { recursive: true, force: true }) }
  }

  // 20. A1 that declares only zh-CN (missing en-US) fails.
  {
    const root = fakeRepo({
      distribution: 'A1',
      i18n: { locales: ['zh-CN'], ship: { 'zh-CN': I18N_RESOURCE('zh-CN') } },
    })
    try {
      const result = verifyBuildRules({ root, only: 'i18n' })
      const problem = result.gates[0]?.problems.join(' ') ?? ''
      record('A1 missing en-US fails', !result.ok && problem.includes('en-US'), problem.slice(0, 120))
    } finally { rmSync(root, { recursive: true, force: true }) }
  }

  // 21. A1 that declares both locales but ships an EMPTY resource fails.
  {
    const root = fakeRepo({
      distribution: 'A1',
      i18n: { locales: ['zh-CN', 'en-US'], ship: { 'zh-CN': I18N_RESOURCE('zh-CN'), 'en-US': '{}' } },
    })
    try {
      const result = verifyBuildRules({ root, only: 'i18n' })
      const problem = result.gates[0]?.problems.join(' ') ?? ''
      record('empty i18n resource fails', !result.ok && (problem.includes('empty') || problem.includes('non-empty') || problem.includes('en-US')), problem.slice(0, 140))
    } finally { rmSync(root, { recursive: true, force: true }) }
  }

  // 22. A2 (exclusive) without any aek.i18n is EXEMPT and passes.
  {
    const root = fakeRepo({ distribution: 'A2' })
    try {
      const result = verifyBuildRules({ root, only: 'i18n' })
      record('A2 without i18n is exempt', result.ok, result.gates[0]?.problems.join(' ') ?? '')
    } finally { rmSync(root, { recursive: true, force: true }) }
  }

  // ── pluginLeak gate (m04192③, 2026-12-10): the host console app must NOT
  //    contain any plugin-specific frontend/backend code. ───────────────
  // 23. A clean aek-web (no plugin files) passes.
  {
    const root = fakeRepo({ distribution: 'A1' })
    try {
      const srcDir = join(root, 'apps', 'aek-web', 'src')
      mkdirSync(srcDir, { recursive: true })
      writeFileSync(join(srcDir, 'Home.tsx'), 'export function Home() { return null }\n')
      writeFileSync(join(srcDir, 'i18n.tsx'), 'const ZH = { "nav.home": "首页" }\nexport default ZH\n')
      const result = verifyBuildRules({ root, only: 'pluginLeak' })
      record('clean aek-web passes pluginLeak', result.ok, result.gates[0]?.problems.join(' ') ?? '')
    } finally { rmSync(root, { recursive: true, force: true }) }
  }

  // 24. A aek-web with a plugin-named file (WebSearchPanel.tsx) fails.
  {
    const root = fakeRepo({ distribution: 'A1' })
    try {
      const srcDir = join(root, 'apps', 'aek-web', 'src')
      mkdirSync(srcDir, { recursive: true })
      writeFileSync(join(srcDir, 'WebSearchPanel.tsx'), 'export function WebSearchPanel() { return null }\n')
      const result = verifyBuildRules({ root, only: 'pluginLeak' })
      const problem = result.gates[0]?.problems.join(' ') ?? ''
      record('plugin file in aek-web fails', !result.ok && problem.includes('aek-websearch'), problem.slice(0, 120))
    } finally { rmSync(root, { recursive: true, force: true }) }
  }

  // 25. A aek-web with a plugin i18n namespace (websearch.*) fails.
  {
    const root = fakeRepo({ distribution: 'A1' })
    try {
      const srcDir = join(root, 'apps', 'aek-web', 'src')
      mkdirSync(srcDir, { recursive: true })
      writeFileSync(join(srcDir, 'i18n.tsx'), "const ZH = { 'websearch.loading': 'loading' }\nexport default ZH\n")
      const result = verifyBuildRules({ root, only: 'pluginLeak' })
      const problem = result.gates[0]?.problems.join(' ') ?? ''
      record('plugin i18n ns in aek-web fails', !result.ok && problem.includes('websearch'), problem.slice(0, 120))
    } finally { rmSync(root, { recursive: true, force: true }) }
  }

  // 26. A aek-web that imports a plugin package fails.
  {
    const root = fakeRepo({ distribution: 'A1' })
    try {
      const srcDir = join(root, 'apps', 'aek-web', 'src')
      mkdirSync(srcDir, { recursive: true })
      writeFileSync(join(srcDir, 'Home.tsx'), "import { admin } from '@cheezmil/aek-websearch/admin'\nexport function Home() { return null }\n")
      const result = verifyBuildRules({ root, only: 'pluginLeak' })
      const problem = result.gates[0]?.problems.join(' ') ?? ''
      record('plugin import in aek-web fails', !result.ok && problem.includes('@cheezmil/aek-websearch'), problem.slice(0, 120))
    } finally { rmSync(root, { recursive: true, force: true }) }
  }

  // 27. A non-code data asset (agent brand logo .svg) does NOT fail:
  //    the file-name token scan covers code files only (m04192③ fix —
  //    `promptscript.svg` in assets/ is a legitimate host asset, not a leak).
  {
    const root = fakeRepo({ distribution: 'A1' })
    try {
      const assetsDir = join(root, 'apps', 'aek-web', 'src', 'assets', 'agent-icons')
      mkdirSync(assetsDir, { recursive: true })
      writeFileSync(join(assetsDir, 'promptscript.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>\n')
      const result = verifyBuildRules({ root, only: 'pluginLeak' })
      record('data asset named after a plugin token passes', result.ok, result.gates[0]?.problems.join(' ') ?? '')
    } finally { rmSync(root, { recursive: true, force: true }) }
  }

  // 28. A CODE file carrying the same token still fails (the exclusion is
  //    extension-scoped, not a blanket waiver).
  {
    const root = fakeRepo({ distribution: 'A1' })
    try {
      const srcDir = join(root, 'apps', 'aek-web', 'src')
      mkdirSync(srcDir, { recursive: true })
      writeFileSync(join(srcDir, 'prompt-utils.ts'), 'export const prompt = ""\n')
      const result = verifyBuildRules({ root, only: 'pluginLeak' })
      const problem = result.gates[0]?.problems.join(' ') ?? ''
      record('code file with plugin token fails', !result.ok && problem.includes('aek-prompt-manager'), problem.slice(0, 120))
    } finally { rmSync(root, { recursive: true, force: true }) }
  }

  // ── uiNotices gate (m00015②, 2026-12-11): a plugin SPA must never render
  //    an operation result as a document-flow notice bar. ─────────────────
  // 29. A clean plugin web/src (no notice bar) passes.
  {
    const root = fakeRepo({ distribution: 'A1' })
    try {
      const srcDir = join(root, 'packages', 'aek', 'coraek-plugins', 'fake', 'web', 'src')
      mkdirSync(srcDir, { recursive: true })
      writeFileSync(join(srcDir, 'Panel.tsx'), 'export function Panel() { return null }\n')
      const result = verifyBuildRules({ root, only: 'uiNotices' })
      record('clean plugin web passes uiNotices', result.ok, result.gates[0]?.problems.join(' ') ?? '')
    } finally { rmSync(root, { recursive: true, force: true }) }
  }

  // 30. The exact in-flow notice bar (the user's 2026-12-11 example) fails.
  {
    const root = fakeRepo({ distribution: 'A1' })
    try {
      const srcDir = join(root, 'packages', 'aek', 'coraek-plugins', 'fake', 'web', 'src')
      mkdirSync(srcDir, { recursive: true })
      writeFileSync(join(srcDir, 'Panel.tsx'),
        [
          'export function Panel() {',
          '  const notice = { kind: "ok", text: "distributed" }',
          '  return notice.kind !== null && (',
          '    <div className="mb-4 rounded-md border px-3 py-2 text-xs border-destructive/40 bg-destructive/10 text-destructive">',
          '      {notice.text}',
          '    </div>',
          '  )',
          '}',
          '',
        ].join('\n'))
      const result = verifyBuildRules({ root, only: 'uiNotices' })
      const problem = result.gates[0]?.problems.join(' ') ?? ''
      record('in-flow notice bar fails uiNotices', !result.ok && problem.includes('Panel.tsx'), problem.slice(0, 140))
    } finally { rmSync(root, { recursive: true, force: true }) }
  }

  // 31. The SAME pill classes on a FLOATING layer (fixed) pass — floating
  //    overlays are exactly what the rule asks for.
  {
    const root = fakeRepo({ distribution: 'A1' })
    try {
      const srcDir = join(root, 'packages', 'aek', 'coraek-plugins', 'fake', 'web', 'src')
      mkdirSync(srcDir, { recursive: true })
      writeFileSync(join(srcDir, 'Toast.tsx'),
        [
          'export function Toast() {',
          '  const notice = "ok"',
          '  return (',
          '    <div className="fixed bottom-4 right-4 z-[200] mb-2 rounded-md border px-3 py-2 text-xs">',
          '      {notice}',
          '    </div>',
          '  )',
          '}',
          '',
        ].join('\n'))
      const result = verifyBuildRules({ root, only: 'uiNotices' })
      record('floating notice layer passes uiNotices', result.ok, result.gates[0]?.problems.join(' ') ?? '')
    } finally { rmSync(root, { recursive: true, force: true }) }
  }

  // 32. A plain bordered card (no vertical margin, no small text, no notice
  //    keyword context) is NOT a notice bar and passes.
  {
    const root = fakeRepo({ distribution: 'A1' })
    try {
      const srcDir = join(root, 'packages', 'aek', 'coraek-plugins', 'fake', 'web', 'src')
      mkdirSync(srcDir, { recursive: true })
      writeFileSync(join(srcDir, 'Card.tsx'),
        'export function Card() {\n  return <div className="rounded-lg border bg-card p-4">body</div>\n}\n')
      const result = verifyBuildRules({ root, only: 'uiNotices' })
      record('plain bordered card passes uiNotices', result.ok, result.gates[0]?.problems.join(' ') ?? '')
    } finally { rmSync(root, { recursive: true, force: true }) }
  }

  // ── localeSync gate (2026-12-12): host ↔ plugin-SPA language sync. ──────
  // 33. A synced plugin SPA (reads the host pref AND listens for the host
  //     broadcast) with an intact host bridge passes.
  {
    const root = fakeRepo({ distribution: 'A1' })
    try {
      writeHostBridge(root)
      const srcDir = join(root, 'packages', 'aek', 'coraek-plugins', 'fake', 'web', 'src')
      mkdirSync(srcDir, { recursive: true })
      writeFileSync(join(srcDir, 'i18n.tsx'),
        "const LOCALE_KEY = 'aek-home.locale'\n"
        + "const BROADCAST = 'aek-host-locale'\n"
        + "window.addEventListener('message', (e) => { if (e.data && e.data.type === BROADCAST) {} })\n")
      const result = verifyBuildRules({ root, only: 'localeSync' })
      record('synced plugin passes localeSync', result.ok, result.gates[0]?.problems.join(' ') ?? '')
    } finally { rmSync(root, { recursive: true, force: true }) }
  }

  // 34. A plugin SPA that READS the host pref but does NOT listen for the
  //     broadcast is a desync and must fail.
  {
    const root = fakeRepo({ distribution: 'A1' })
    try {
      writeHostBridge(root)
      const srcDir = join(root, 'packages', 'aek', 'coraek-plugins', 'fake', 'web', 'src')
      mkdirSync(srcDir, { recursive: true })
      writeFileSync(join(srcDir, 'i18n.tsx'),
        "const LOCALE_KEY = 'aek-home.locale'\n// no broadcast listener\n")
      const result = verifyBuildRules({ root, only: 'localeSync' })
      const problem = result.gates[0]?.problems.join(' ') ?? ''
      record('unsynced reader fails localeSync', !result.ok && problem.includes('fake'), problem.slice(0, 140))
    } finally { rmSync(root, { recursive: true, force: true }) }
  }

  // 35. A missing host bridge (no locale-bridge.ts) fails the gate even when
  //     the plugin is self-consistent.
  {
    const root = fakeRepo({ distribution: 'A1' })
    try {
      const srcDir = join(root, 'packages', 'aek', 'coraek-plugins', 'fake', 'web', 'src')
      mkdirSync(srcDir, { recursive: true })
      writeFileSync(join(srcDir, 'i18n.tsx'),
        "const LOCALE_KEY = 'aek-home.locale'\nconst BROADCAST = 'aek-host-locale'\n")
      const result = verifyBuildRules({ root, only: 'localeSync' })
      const problem = result.gates[0]?.problems.join(' ') ?? ''
      record('missing host bridge fails localeSync', !result.ok && problem.includes('locale-bridge.ts'), problem.slice(0, 140))
    } finally { rmSync(root, { recursive: true, force: true }) }
  }
}

run()
const ok = checks.every(check => check.ok)
if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ ok, checks }, null, 2))
} else {
  for (const check of checks) console.log(`  ${check.ok ? 'PASS' : 'FAIL'}  ${check.name.padEnd(38)} ${check.detail}`)
  console.log(ok
    ? `\nrules-selftest: ${checks.length}/${checks.length} passed — every gate rejects its violation.`
    : '\nrules-selftest: FAILED — a hard rule is not being enforced.')
}
process.exit(ok ? 0 : 1)
