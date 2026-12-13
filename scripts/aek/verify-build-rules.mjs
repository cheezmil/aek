#!/usr/bin/env node
/**
 * verify-build-rules — the machine-enforceable half of the project rules.
 *
 * A rule written in AGENTS.md is only a suggestion to a script. This gate is
 * what makes it real: it runs BEFORE any TypeScript compile, electron-builder
 * package, or web host boot, and exits non-zero with a friendly message.
 *
 * Gates:
 *   - classes   every AEK package declares aek.distribution ∈ {A1, A2};
 *               undeclared / illegal = build failure (no fallback, no default)
 *   - signing   macOS build uses a self-signed development identity, never
 *               adhoc; missing certificate = build failure + setup guide
 *   - publish   no A2 package appears in any publish / installable roster
 *   - external  every `aek.external` wrapper is structurally out-of-process:
 *               required provider license (`spdx`), whitelisted `attach.kind`,
 *               and NO in-process entry point (`main` / `exports["."]`);
 *               plus the runtime face: every `aek.runtime` block is legal
 *               (`isolate.bin` relative + shell-free, `share` keeps an
 *               in-process entry, never combined with `aek.external`)
 *   - hosts     (BQ19) every coraek plugin declares `aek.hosts {webui,
 *               electron}`; a plugin wired into the web profile must support
 *               the webui; no plugin package ships sensitive user data
 *               (API keys, prompt records, absolute user paths) — see
 *               scripts/aek/verify-plugin-hosts.mjs
 *   - uiStyle   (BQ21-4) every coraek plugin declares `aek.uiStyle` ∈
 *               {follow, custom}: follow = the plugin's console SPA follows
 *               the webui host style (the host broadcasts the live theme
 *               into its iframes); custom = the plugin owns its look.
 *               Undeclared / illegal = build failure (no fallback, no
 *               default — same posture as the classes gate).
 *   - uiNotices (m00015②, 2026-12-11) a plugin's console SPA must never
 *               announce an operation result as a document-flow notice bar /
 *               pill (an in-flow bordered `mb-… rounded … px-… py-… text-xs`
 *               line that shifts the layout). Result notices are FLOATING
 *               overlays only (a fixed/absolute layer or a portaled toast,
 *               e.g. the vendored beUI `AnimatedToastStack`). Scans every
 *               plugin `web/src/**` house source (the lint-exempt vendored
 *               `components/beui/**` subtree is skipped) for the in-flow
 *               notice-pill signature; any hit blocks the build.
 *   - localeSync (2026-12-12) a host ↔ plugin-SPA LANGUAGE sync must stay
 *               structurally intact: the host console SPA publishes every
 *               locale change into its registered plugin iframes
 *               (locale-bridge.ts, the host's twin of the theme bridge), and
 *               every plugin SPA that reads the host `aek-home.locale` pref
 *               must also LISTEN for that broadcast — otherwise a language
 *               switch that does not reach a panel silently desyncs it.
 *               Host face: locale-bridge.ts + i18n.tsx publisher + Home.tsx
 *               iframe registration. Plugin face: any plugin `web/src`/
 *               `src/web` SPA source containing the `'aek-home.locale'`
 *               literal must contain the host's OWN broadcast literal
 *               (extracted from locale-bridge.ts, so the two sides cannot
 *               drift apart); a desync blocks the build (pair with the
 *               localeSync rules-selftest for the negative case).
 *   - navLabels (m05137) the primary-rail ENTRY-label iron rule is intact:
 *               home entries show exactly 首页 / Home, settings entries exactly
 *               设置 / Settings (never a family-name duplicate), and every tree
 *               level shares one icon size (no big/small mix). A pre-compile
 *               textual check on i18n.tsx + nav-labels.ts + Sidebar.tsx +
 *               NavTree.tsx — a drift blocks the build (pair with the
 *               nav-labels.spec.ts CI test for the behavioural half).
 *   - i18n    (2026-12-09) the AEK core and every PUBLIC plugin (official +
 *               community) must support i18n in at least `zh-CN` and `en-US`:
 *               each A1 plugin package declares `aek.i18n.locales` (both
 *               required, no default) and ships one non-empty `i18n/<locale>`
 *               resource per declared locale; the core's i18n face — the
 *               console's two-language dictionaries — must pass
 *               scripts/aek/verify-i18n.mjs. Exclusive (A2) packages are
 *               exempt. Missing either language = build/CI failure.
 *
 * SAFETY: no arguments = read-only check. `--json` for CI. `--only <gate>`
 * narrows the run. `--skip-signing` is ONLY for pure source compiles that
 * never produce a .app (used by build.mjs), never for packaging.
 *
 * Usage:
 *   node scripts/aek/verify-build-rules.mjs
 *   node scripts/aek/verify-build-rules.mjs --json
 *   node scripts/aek/verify-build-rules.mjs --only classes
 *
 * @module scripts/aek/verify-build-rules
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkExternalPackages, checkPluginI18n, checkRuntimePackages, readPluginMeta } from '../../packages/aek/base/coraek/plugin-meta.mjs'
import { runCheck, repoRoot } from './plugin-class.mjs'
import { resolveSigningIdentity, setupGuide } from './signing-identity.mjs'
import { checkPluginHosts, pluginDirs, readManifest } from './verify-plugin-hosts.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))

/**
 * Find A2 packages named in the local CI/CD publishable roster.
 * @param {string} root - repository root.
 * @returns {{ ok: boolean, problems: string[], a2: string[] }} result.
 */
export function checkPublishScope(root = repoRoot()) {
  // Read the roster straight from the source of truth instead of duplicating it.
  const packages = readPluginMeta(root, { languages: false })
  const a2 = packages.filter(pkg => pkg.distribution.value === 'A2').map(pkg => pkg.packageName)
  const problems = []
  for (const file of ['scripts/aek/cicd.mjs', 'scripts/release/publish-order.txt']) {
    const path = join(root, file)
    if (!existsSync(path)) continue
    const text = readFileSync(path, 'utf8')
    for (const name of a2) {
      if (text.includes(name)) {
        problems.push(`${file} 里出现了 A2 个人独享包（不对外公开）${name} —— 它绝不能进入发布 / 安装清单`)
      }
    }
  }
  return { ok: problems.length === 0, problems, a2 }
}

/**
 * @typedef {object} GateResult
 * @property {boolean} ok - all requested gates passed.
 * @property {{ name: string, ok: boolean, problems: string[] }[]} gates - each gate.
 * @property {string} root - repository root.
 */

/**
 * Structural half of the external-capability license boundary: every
 * `aek.external` wrapper must keep its provider out-of-process, and every
 * `aek.runtime` block must stay legal (the selective share/isolate marker for
 * TS/JS capabilities). Reuses the shared validators in `plugin-meta.mjs` so
 * there is one source of truth.
 * @param {string} root - repository root.
 * @returns {{ ok: boolean, problems: string[] }} result.
 */
export function checkExternalGate(root = repoRoot()) {
  const external = checkExternalPackages(root)
  const runtime = checkRuntimePackages(root)
  const problems = [...external.violations, ...runtime.violations]
  return { ok: external.ok && runtime.ok, problems }
}

/**
 * BQ21-4 (style rule): every coraek plugin declares `aek.uiStyle` —
 * `follow` (its console SPA follows the webui host style; the host broadcasts
 * the live theme into the plugin's iframes) or `custom` (the plugin owns its
 * look). Undeclared / any other value = build failure: same posture as the
 * classes gate — no fallback, no default, no third option.
 * @param {string} [root] - repository root.
 * @returns {{ ok: boolean, problems: string[], checked: number }} result.
 */
export function checkUiStyle(root = repoRoot()) {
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
    const uiStyle = aek !== null && typeof aek === 'object' ? aek.uiStyle : undefined
    if (uiStyle !== 'follow' && uiStyle !== 'custom') {
      problems.push(
        `${name}: package.json → aek.uiStyle 必须是 "follow"（跟随 webui 宿主样式）或 "custom"（插件自定义样式）；实际为 ${JSON.stringify(uiStyle)}。`
      )
    }
  }
  return { ok: problems.length === 0, problems, checked }
}

/**
 * m00015② (2026-12-11 user ruling): a coraek plugin's console SPA must NEVER
 * announce an operation result as a document-flow notice bar/pill — the kind
 * of in-flow bordered line (`mb-4 rounded-md border px-3 py-2 text-xs …
 * 「已分发 1 项技能 ✕」`) that shifts the layout and reads as cheap. Result
 * notifications are FLOATING overlays only (a fixed/absolute layer or a
 * portaled toast island, e.g. the vendored beUI `AnimatedToastStack`).
 *
 * This gate scans every coraek plugin's `web/src/**` house source (the
 * vendored `components/beui/**` subtree stays lint-exempt and is skipped)
 * for the in-flow notice-pill signature:
 *   - a className string carrying ALL of `border` + `rounded` + `px-` +
 *     `py-` + a vertical margin (`mb-`/`mt-`/`mx-`/`my-`) + small text
 *     (`text-xs`/`text-sm`/`text-2xs`), AND
 *   - NOT a floating layer (no `fixed`/`absolute`/`sticky` in the string), AND
 *   - the surrounding element (±8 lines) references a notice/status keyword
 *     (`notice`, `toast`, `notify`, `status`, `message`, `kind`,
 *     `destructive`, `ok`, `error`).
 * Any hit is a build failure: the plugin must float its notices instead.
 * @param {string} [root] - repository root.
 * @returns {{ ok: boolean, problems: string[], checked: number, hits: number }} result.
 */
export function checkUiNotices(root = repoRoot()) {
  const problems = []
  let checked = 0
  let hits = 0

  // ── the in-flow notice-pill signature (all required, order-independent) ──
  const REQUIRED = ['border', 'rounded', 'px-', 'py-']
  const VERTICAL_MARGIN = /(^|\s|['"])(mb|mt|mx|my)-/
  const SMALL_TEXT = /(^|\s|['"])text-(xs|sm|2xs)(\s|['"]|$)/
  const FLOATING = /(^|\s|['"])(fixed|absolute|sticky)(\s|['"]|$)/
  // A line near the hit that proves it is a notice/status surface, not a
  // generic bordered card.
  const NOTICE_KEYWORD =
    /notice|Notice|toast|Toast|notify|Notify|status|message|kind|destructive|'ok'|"ok"|'error'|"error"/

  // Quoted class strings on a line: single/double/backtick literals.
  const CLASS_LITERAL = /(['"`])((?:[^'"`\\]|\\.)*)\1/g

  function fileHits(source, rel) {
    const lines = source.split('\n')
    const found = []
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]
      if (!line.includes('className')) continue
      let m
      CLASS_LITERAL.lastIndex = 0
      while ((m = CLASS_LITERAL.exec(line)) !== null) {
        const cls = m[2]
        if (!cls.includes('border') || !cls.includes('rounded')) continue
        if (!cls.includes('px-') || !cls.includes('py-')) continue
        if (!VERTICAL_MARGIN.test(cls)) continue
        if (!SMALL_TEXT.test(cls)) continue
        if (FLOATING.test(cls)) continue // a floating layer is allowed
        // ±8-line notice-context window (the element rendering the notice).
        const lo = Math.max(0, i - 8)
        const hi = Math.min(lines.length, i + 9)
        const context = lines.slice(lo, hi).join('\n')
        if (!NOTICE_KEYWORD.test(context)) continue
        found.push({ line: i + 1, cls })
        hits += 1
      }
    }
    return found
  }

  function walk(dirPath, onFile) {
    if (!existsSync(dirPath)) return
    for (const entry of readdirSync(dirPath)) {
      const abs = join(dirPath, entry)
      if (statSync(abs).isDirectory()) {
        // The vendored beUI subtree stays lint-exempt and is not house code.
        if (entry === 'beui') continue
        walk(abs, onFile)
      } else if (/\.(tsx|jsx|ts|js|mjs)$/.test(entry)) {
        onFile(abs)
      }
    }
  }

  for (const dir of pluginDirs(root)) {
    const webSrc = join(root, dir, 'web', 'src')
    if (!existsSync(webSrc)) continue
    walk(webSrc, abs => {
      checked += 1
      const source = readFileSync(abs, 'utf8')
      for (const hit of fileHits(source, relative(root, abs))) {
        problems.push(
          `${relative(root, abs)}:${hit.line} — 文档流里的通知条（${hit.cls.trim()}）`
          + ` 违反了「操作结果必须悬浮、严禁进入文档流」的规则（m00015②，2026-12-11）。`
          + ' 请改用悬浮 toast（如 beUI 的 AnimatedToastStack，fixed/portal 渲染），不要渲染一个带 border/rounded/mb 的内联条。',
        )
      }
    })
  }
  return { ok: problems.length === 0, problems, checked, hits }
}

/**
 * m05137 iron rule, pre-compile half: the primary-rail ENTRY labels are pinned
 * to the exact two-character / two-word literals (home → 首页 / Home,
 * settings → 设置 / Settings, never a family-name duplicate) and every tree
 * level shares one icon size. This gate asserts those source-of-truth literals
 * are still intact, so a regression blocks the build. The behavioural half
 * (no entry actually repeats a group name, over the live families) lives in
 * apps/aek-web/tests/nav-labels.spec.ts.
 * @param {string} [root] - repository root.
 * @returns {{ ok: boolean, problems: string[] }} result.
 */
export function checkNavLabels(root = repoRoot()) {
  const problems = []
  const read = rel => {
    const p = join(root, rel)
    return existsSync(p) ? readFileSync(p, 'utf8') : null
  }

  const i18n = read('apps/aek-web/src/i18n.tsx')
  if (i18n === null) {
    problems.push('apps/aek-web/src/i18n.tsx 不存在（铁律文案源）')
  } else {
    for (const line of [
      "'nav.home': '首页'",
      "'nav.settings': '设置'",
      "'nav.home': 'Home'",
      "'nav.settings': 'Settings'",
    ]) {
      if (!i18n.includes(line)) problems.push(`i18n.tsx 缺失铁律文案 ${line}（首页/设置 不可改）`)
    }
  }

  const navLabels = read('apps/aek-web/src/nav-labels.ts')
  if (navLabels === null) {
    problems.push('apps/aek-web/src/nav-labels.ts 不存在（铁律标签契约模块）')
  } else {
    for (const marker of [
      "NAV_HOME_KEY = 'nav.home'",
      "NAV_SETTINGS_KEY = 'nav.settings'",
      "zh-CN': '首页'",
      "en-US': 'Home'",
      "zh-CN': '设置'",
      "en-US': 'Settings'",
      'export function isSettingsEntry',
      'export function entryLabelKey',
    ]) {
      if (!navLabels.includes(marker)) problems.push(`nav-labels.ts 缺失契约 ${marker}`)
    }
  }

  const sidebar = read('apps/aek-web/src/Sidebar.tsx')
  if (sidebar !== null) {
    for (const marker of ['entryLabelKey(', 'NAV_HOME_KEY', 'NAV_SETTINGS_KEY']) {
      if (!sidebar.includes(marker)) problems.push(`Sidebar.tsx 未接入铁律标签（缺 ${marker}）`)
    }
  }

  const navTree = read('apps/aek-web/src/NavTree.tsx')
  if (navTree !== null) {
    // m05137: every expanded-row level shares one icon size — a reintroduced
    // level-differential size (一大一小) blocks the build.
    if (navTree.includes('level === 0 ? 13 : 16') || navTree.includes('level===0?13:16')) {
      problems.push('NavTree.tsx 出现级别差异字号（一大一小）——各级图标/文字须统一 13px')
    }
  }

  return { ok: problems.length === 0, problems }
}

/**
 * i18n hard rule (2026-12-09 user ruling): the AEK core, official plugins and
 * community plugins must support i18n in at least `zh-CN` and `en-US` —
 * missing either language fails the build/CI. Exclusive (A2) packages are
 * exempt. Delegates to the shared `checkPluginI18n` reader in coraek so the
 * rule has one source of truth.
 * @param {string} [root] - repository root.
 * @returns {{ ok: boolean, problems: string[] }} result.
 */
export function checkI18nGate(root = repoRoot()) {
  const result = checkPluginI18n(root)
  return { ok: result.ok, problems: result.problems }
}

/**
 * localeSync gate (2026-12-12 user ruling): host ↔ plugin language sync must
 * stay structurally intact — a language switch that does not reach a plugin
 * panel is a regression, and it must fail the build/CI instead of surfacing
 * as a desynced panel.
 *
 * The mechanism it pins (host `apps/aek-web/src` + the four official plugin
 * SPAs):
 *   host side:
 *     - locale-bridge.ts owns the `aek-host-locale` message literal and the
 *       iframe registry (registerLocaleIframe / unregisterLocaleIframe /
 *       publishHostLocale);
 *     - the host I18nProvider publishes every locale change (publishHostLocale);
 *     - Home.tsx registers every console SPA iframe (registerLocaleIframe).
 *   plugin side:
 *     - ANY package whose SPA source reads the host `aek-home.locale` pref
 *       must also LISTEN for the broadcast — its source contains the very
 *       same `aek-host-locale` literal the host publishes (extracted from
 *       locale-bridge.ts, so the two sides can never drift apart).
 *
 * Both SPA layouts are covered: `web/src` (websearch / skill-manager /
 * icon-manager / quick-prompt / prompt-manager / translate) and `src/web`
 * (ui-gallery). The vendored `beui` subtree is house-exempt like uiNotices.
 *
 * @param {string} [root] - repository root.
 * @returns {{ ok: boolean, problems: string[], readers: number, missing: number }} result.
 */
export function checkLocaleSync(root = repoRoot()) {
  const problems = []
  const read = rel => {
    const p = join(root, rel)
    return existsSync(p) ? readFileSync(p, 'utf8') : null
  }

  // ── host face: the bridge, its publisher, and the iframe registration ──
  const bridge = read('apps/aek-web/src/locale-bridge.ts')
  const BRIDGE_REL = 'apps/aek-web/src/locale-bridge.ts'
  if (bridge === null) {
    problems.push(`${BRIDGE_REL} 不存在（宿主语言同步桥缺失——宿主切语言无法到达插件 SPA）`)
  } else {
    for (const marker of [
      "const HOST_LOCALE_MSG = 'aek-host-locale'",
      'export const registerLocaleIframe',
      'export const unregisterLocaleIframe',
      'export const publishHostLocale',
    ]) {
      if (!bridge.includes(marker)) problems.push(`locale-bridge.ts 缺失契约 ${marker}`)
    }
  }

  const hostI18n = read('apps/aek-web/src/i18n.tsx')
  if (hostI18n === null) {
    problems.push('apps/aek-web/src/i18n.tsx 不存在（宿主 I18nProvider 是语言切换的源）')
  } else if (!hostI18n.includes('publishHostLocale(')) {
    problems.push('i18n.tsx 未调用 publishHostLocale( — 宿主语言切换没有广播给插件 iframe')
  }

  const hostHome = read('apps/aek-web/src/Home.tsx')
  if (hostHome === null) {
    problems.push('apps/aek-web/src/Home.tsx 不存在（宿主控制台壳缺失）')
  } else if (!hostHome.includes('registerLocaleIframe(')) {
    problems.push('Home.tsx 未调用 registerLocaleIframe( — 插件 SPA iframe 没有注册进语言广播')
  }

  // The broadcast literal the host publishes — extracted from the bridge so
  // the plugin face is checked against the host's OWN literal (drift fails).
  // Fallback = the canonical literal when the bridge is broken/absent.
  const hostLiteral = (bridge ?? '').match(/HOST_LOCALE_MSG\s*=\s*'([^']+)'/)
  const canonical = hostLiteral !== null ? hostLiteral[1] : 'aek-host-locale'

  // ── plugin face: every SPA that READS the host locale pref must LISTEN ──
  let readers = 0
  let missing = 0

  function walk(dirPath, onFile) {
    if (!existsSync(dirPath)) return
    for (const entry of readdirSync(dirPath)) {
      const abs = join(dirPath, entry)
      if (statSync(abs).isDirectory()) {
        // The vendored beUI subtree stays lint-exempt and is not house code.
        if (entry === 'beui') continue
        walk(abs, onFile)
      } else if (/\.(tsx|jsx|ts|js|mjs)$/.test(entry)) {
        onFile(abs)
      }
    }
  }

  for (const dir of pluginDirs(root)) {
    // Both SPA layouts: web/src (most plugins) and src/web (ui-gallery).
    const spaRoots = [join(root, dir, 'web', 'src'), join(root, dir, 'src', 'web')]
    let readsHostLocale = false
    let listensForBroadcast = false
    for (const spaRoot of spaRoots) {
      walk(spaRoot, abs => {
        const source = readFileSync(abs, 'utf8')
        if (source.includes("'aek-home.locale'")) readsHostLocale = true
        if (source.includes(`'${canonical}'`)) listensForBroadcast = true
      })
    }
    if (!readsHostLocale) continue
    readers += 1
    if (!listensForBroadcast) {
      missing += 1
      problems.push(
        `${dir} 的 SPA 读了宿主语言偏好 'aek-home.locale' 却没有监听宿主广播 '${canonical}'`
        + ' — 宿主切换语言不会实时到达这个面板，'
        + ' 请在该插件的 I18nProvider 加 message 监听（参照 aek-websearch/web/src/i18n.tsx）。',
      )
    }
  }

  return { ok: problems.length === 0, problems, readers, missing }
}

/**
 * m04192③ (2026-12-10 user ruling): the host console app (`apps/aek-web`)
 * must NOT contain any plugin-specific frontend or backend code. Every
 * coraek plugin's console UI lives in the plugin's OWN `web/` SPA
 * (served at `/ui/<plugin>/` and embedded by the host via iframe); the
 * host only knows about a plugin through the `aek.panels` manifest
 * (data-driven, zero per-plugin literals).
 *
 * Three mechanical checks:
 *   1. File-name scan — aek-web/src + aek-web/tests file names must not
 *      contain a plugin's leak token (the capability word that identifies
 *      the plugin's UI surface, e.g. "websearch", "skill", "iconmanager").
 *   2. Import scan — aek-web source must not import from any
 *      `@cheezmil/aek-*` plugin package.
 *   3. i18n namespace scan — aek-web/src/i18n.tsx must not carry a
 *      plugin-owned top-level i18n namespace (e.g. `websearch.*`,
 *      `skills.*`, `icons.*`, `prompts.*`, `art.*`).
 *
 * The token table is keyed by plugin package directory name. Each entry
 * lists the forbidden file-name substrings (case-insensitive) and the
 * forbidden i18n top-level namespaces. A NEW plugin that adds a `web/`
 * SPA needs a row here the moment its host surface would otherwise leak
 * into aek-web — the gate auto-derives the base token from the package
 * suffix; the alias table covers the divergent forms.
 *
 * @param {string} [root] - repository root.
 * @returns {{ ok: boolean, problems: string[], scanned: number }} result.
 */

/**
 * Per-plugin leak tokens: forbidden file-name substrings (case-insensitive)
 * and forbidden i18n top-level namespaces in aek-web.
 *
 * The base token for each plugin is the package suffix (after `aek-`,
 * hyphens stripped, lowercased). The `aliases` field adds the divergent
 * forms that actually appear in host file names / i18n keys.
 *
 * NOTE: "icon" is intentionally NOT a token for aek-icon-manager — the
 * host owns `Icons.tsx` and `icon-registry.ts` (the host icon system).
 * Only "iconmanager" / "icon-manager" (the panel component) is a leak.
 */
const PLUGIN_LEAK_TABLE = {
  'aek-websearch': {
    fileTokens: ['websearch', 'keypool'],
    i18nNamespaces: ['websearch'],
  },
  'aek-skill-manager': {
    fileTokens: ['skill'],
    i18nNamespaces: ['skills'],
  },
  'aek-icon-manager': {
    fileTokens: ['iconmanager', 'icon-manager'],
    i18nNamespaces: ['icons'],
  },
  'aek-prompt-manager': {
    fileTokens: ['prompt'],
    i18nNamespaces: ['prompts'],
  },
  'aek-ui-gallery': {
    fileTokens: ['uigallery', 'ui-gallery'],
    i18nNamespaces: ['art'],
  },
  'aek-translate': {
    fileTokens: [],
    i18nNamespaces: [],
  },
  'aek-quick-prompt': {
    fileTokens: [],
    i18nNamespaces: [],
  },
}

export function checkPluginLeak(root = repoRoot()) {
  const problems = []
  let scanned = 0
  const webSrc = join(root, 'apps', 'aek-web', 'src')
  const webTests = join(root, 'apps', 'aek-web', 'tests')

  // ── 1. file-name scan ────────────────────────────────────────────────
  function walk(dirPath, onFile) {
    if (!existsSync(dirPath)) return
    for (const entry of readdirSync(dirPath)) {
      const abs = join(dirPath, entry)
      if (statSync(abs).isDirectory()) walk(abs, onFile)
      else onFile(abs)
    }
  }

  // Only CODE files leak plugin front/back-ends: source (ts/tsx/js/jsx/mjs/
  // cjs/mts) under src/ or tests/. Data assets (agent brand-logo .svg, .json,
  // .css, …) are NOT plugin code — an agent named "PromptScript" shipping its
  // own logo at `assets/agent-icons/promptscript.svg` is a legitimate host
  // asset, not a leak. (Token "prompt" would otherwise false-positive on it.)
  const CODE_EXT = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts'])
  for (const base of [webSrc, webTests]) {
    walk(base, abs => {
      const ext = abs.slice(abs.lastIndexOf('.')).toLowerCase()
      if (!CODE_EXT.has(ext)) return
      scanned += 1
      const fileName = basename(abs).toLowerCase()
      for (const [pkg, spec] of Object.entries(PLUGIN_LEAK_TABLE)) {
        for (const token of spec.fileTokens) {
          if (token.length >= 4 && fileName.includes(token)) {
            const rel = relative(root, abs)
            problems.push(
              `${rel}: 文件名包含插件 ${pkg} 的 token "${token}"——插件前端/后端严禁写进宿主 aek-web，必须写在插件包自己的 web/ SPA 里`
            )
            break // one problem per file
          }
        }
      }
    })
  }

  // ── 2. import scan (aek-web must not import from @cheezmil/aek-* plugin packages) ──
  // Non-plugin packages that aek-web MAY reference (host infrastructure / npm install strings):
  const NON_PLUGIN_AEK = new Set(['web', 'console', 'base', 'desktop', 'coraek'])
  const pkgRefRe = /['"]@cheezmil\/aek-([a-z-]+)(?:\/[a-z0-9_-]+)*['"]/
  const importCtxRe = /\b(import|require)\b/
  for (const base of [webSrc]) {
    walk(base, abs => {
      if (!/\.(ts|tsx|js|jsx|mjs)$/.test(abs)) return
      const lines = readFileSync(abs, 'utf8').split('\n')
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]
        const m = pkgRefRe.exec(line)
        if (!m) continue
        const pkgName = m[1]
        if (NON_PLUGIN_AEK.has(pkgName)) continue
        // Only flag when the reference is in an import/require context:
        // the line itself has `import`/`require`, OR the previous line ends
        // an `import { … }` multi-line statement.
        const inImportCtx = importCtxRe.test(line)
          || (i > 0 && /from\s*$/.test(lines[i - 1]) && importCtxRe.test(lines[i - 1]))
        if (!inImportCtx) continue
        const rel = relative(root, abs)
        problems.push(
          `${rel}:${i + 1}: 宿主 aek-web 不准 import 插件包 @cheezmil/aek-${pkgName}（插件前端必须走 iframe SPA，宿主只认 aek.panels manifest）`
        )
      }
    })
  }

  // ── 3. i18n top-level namespace scan ────────────────────────────────
  // The host i18n dict is FLAT: keys are dotted strings (`'websearch.loading'`,
  // `'skills.dash.title'`). A plugin-owned namespace is a key whose first
  // segment (before the first dot) matches a plugin's i18n namespace.
  const i18nPath = join(root, 'apps', 'aek-web', 'src', 'i18n.tsx')
  if (existsSync(i18nPath)) {
    const i18n = readFileSync(i18nPath, 'utf8')
    for (const [pkg, spec] of Object.entries(PLUGIN_LEAK_TABLE)) {
      for (const ns of spec.i18nNamespaces) {
        // Match a flat i18n key that starts with this namespace: `'ns.`
        const prefixRe = new RegExp(`['"]${ns}\\.`)
        if (prefixRe.test(i18n)) {
          problems.push(
            `apps/aek-web/src/i18n.tsx: i18n 键前缀 "${ns}." 属于插件 ${pkg}——插件 i18n 资源必须放在插件包自己的 i18n/ 目录，宿主 i18n.tsx 只放宿主自有文案`
          )
        }
      }
    }
  }

  return { ok: problems.length === 0, problems, scanned }
}

/**
 * Run the gates. This is the function the build entry points call.
 * @param {{ root?: string, only?: string, skipSigning?: boolean }} [options] - controls.
 * @returns {GateResult} result.
 */
export function verifyBuildRules(options = {}) {
  const root = options.root ?? repoRoot()
  const requested = options.only === undefined
    ? ['classes', 'signing', 'publish', 'external', 'hosts', 'uiStyle', 'uiNotices', 'localeSync', 'navLabels', 'i18n', 'pluginLeak']
    : [options.only]
  /** @type {{ name: string, ok: boolean, problems: string[] }[]} */
  const gates = []

  if (requested.includes('classes')) {
    const result = runCheck(root)
    gates.push({ name: 'classes', ok: result.ok, problems: result.violations })
  }
  if (requested.includes('signing') && options.skipSigning !== true) {
    const result = resolveSigningIdentity(process.env, root)
    gates.push({ name: 'signing', ok: result.ok, problems: result.problems })
  }
  if (requested.includes('publish')) {
    const result = checkPublishScope(root)
    gates.push({ name: 'publish', ok: result.ok, problems: result.problems })
  }
  if (requested.includes('external')) {
    const result = checkExternalGate(root)
    gates.push({ name: 'external', ok: result.ok, problems: result.problems })
  }
  if (requested.includes('hosts')) {
    const result = checkPluginHosts(root)
    // Flatten the three sub-gates (hosts / web-profile / sensitive) into one
    // build gate: all problems from every sub-gate block the build.
    gates.push({
      name: 'hosts',
      ok: result.ok,
      problems: result.gates.flatMap(gate => gate.problems),
    })
  }
  if (requested.includes('uiStyle')) {
    const result = checkUiStyle(root)
    gates.push({ name: 'uiStyle', ok: result.ok, problems: result.problems })
  }
  if (requested.includes('uiNotices')) {
    const result = checkUiNotices(root)
    gates.push({ name: 'uiNotices', ok: result.ok, problems: result.problems })
  }
  if (requested.includes('localeSync')) {
    const result = checkLocaleSync(root)
    gates.push({ name: 'localeSync', ok: result.ok, problems: result.problems })
  }
  if (requested.includes('navLabels')) {
    const result = checkNavLabels(root)
    gates.push({ name: 'navLabels', ok: result.ok, problems: result.problems })
  }
  if (requested.includes('i18n')) {
    const result = checkI18nGate(root)
    gates.push({ name: 'i18n', ok: result.ok, problems: result.problems })
  }
  if (requested.includes('pluginLeak')) {
    const result = checkPluginLeak(root)
    gates.push({ name: 'pluginLeak', ok: result.ok, problems: result.problems })
  }
  return { ok: gates.every(gate => gate.ok), gates, root }
}

/**
 * Throw a friendly, aggregated error when any gate fails.
 * @param {{ root?: string, skipSigning?: boolean }} [options] - controls.
 * @returns {GateResult} the passing result.
 * @throws {Error} with the complete actionable report.
 */
export function assertBuildRules(options = {}) {
  const result = verifyBuildRules(options)
  if (result.ok) return result
  const lines = [
    '',
    '╭──────────────────────────────────────────────────────────────────────╮',
    '│  构建中止：项目规则未通过（详见下方）                                │',
    '╰──────────────────────────────────────────────────────────────────────╯',
  ]
  for (const gate of result.gates.filter(item => !item.ok)) {
    lines.push('', `[${gate.name}]`)
    for (const problem of gate.problems) lines.push(`  ✗ ${problem}`)
    if (gate.name === 'classes') {
      lines.push('', '  给每个包补上 package.json → aek.distribution: "A1" 或 "A2"。')
      lines.push('  A1 = 将来发布到互联网给全球使用；A2 = 个人独享的插件，不对外公开（发布链自动排除）。')
      lines.push('  没有第三类，也没有默认值。改已有分类必须经用户同意：')
      lines.push('    node scripts/aek/plugin-class.mjs set <pkg> A2 --reason "..." --confirm')
    }
    if (gate.name === 'signing') {
      lines.push('', ...setupGuide().split('\n').map(line => `  ${line}`))
    }
    if (gate.name === 'external') {
      lines.push('', '  外部能力包（aek.external）必须保持「只出进程」的结构：')
      lines.push('    · 必填 aek.external.spdx（provider 许可证，如 "AGPL-3.0-or-later"）；')
      lines.push('    · attach.kind 限白名单（mcp-stdio / jsonrpc-stdio / http / cli）；')
      lines.push('    · 不得声明 main 或 exports["."] 运行时入口（host 永远不能 import 到 provider 代码）。')
      lines.push('  TS/JS 能力包（aek.runtime，选择性 share/isolate）必须合法：')
      lines.push('    · aek.runtime.isolate 必填相对、无 shell 元字符的 bin（宿主将 spawn 它）；')
      lines.push('    · share（缺省为开）须保留进程内入口 main / exports["."]；')
      lines.push('    · 不得与 aek.external 同时声明（外部包天生出进程）。')
      lines.push('  详见 packages/aek/base/coraek/external-supervisor.mjs 与 runtime.mjs 的模块说明。')
    }
    if (gate.name === 'uiStyle') {
      lines.push('', '  每个 coraek 插件必须在 package.json 声明 aek.uiStyle（样式跟随策略）：')
      lines.push('    · "follow" = 插件 console SPA 跟随 webui 宿主样式（宿主把 live 主题广播进其 iframe）；')
      lines.push('    · "custom" = 插件自定义样式（宿主不向其 iframe 广播主题）。')
      lines.push('  没有第三类，也没有默认值。宿主据此决定是否向该插件的 iframe 注入主题变量。')
    }
    if (gate.name === 'uiNotices') {
      lines.push('', '  操作结果通知必须「悬浮」，严禁进入文档流（m00015②，2026-12-11 用户裁定）：')
      lines.push('    · 结果通知一律用悬浮 toast 岛（fixed/absolute/portal 渲染，如 beUI 的 AnimatedToastStack）；')
      lines.push('    · 禁止渲染一个带 border/rounded/px/py/mb 的内联文档流通知条（那种「已分发 1 项技能 ✕」式提示）。')
      lines.push('  修复：把命中处改成悬浮 toast（如各插件 web 已 vendored 的 beUI AnimatedToastStack，position=fixed + portal）。')
      lines.push('  单独复查（只读）：node scripts/aek/verify-build-rules.mjs --only uiNotices')
    }
    if (gate.name === 'localeSync') {
      lines.push('', '  宿主 ↔ 插件 SPA 语言同步必须保持完好（2026-12-12 用户裁定）：')
      lines.push('    · 宿主 I18nProvider 每次语言切换都要经 apps/aek-web/src/locale-bridge.ts')
      lines.push('      publishHostLocale( 广播进所有已注册的插件 iframe（registerLocaleIframe）；')
      lines.push('    · 任何读了宿主语言偏好 aek-home.locale 的插件 SPA，必须同时监听该广播')
      lines.push('      （监听宿主发布的那个消息字面量），宿主切语言时面板实时跟随。')
      lines.push('  修复：在插件的 I18nProvider 加 window message 监听（参照 aek-websearch/web/src/i18n.tsx）。')
      lines.push('  单独复查（只读）：node scripts/aek/verify-build-rules.mjs --only localeSync')
    }
    if (gate.name === 'navLabels') {
      lines.push('', '  一级侧边栏条目标签铁律（m05137）：')
      lines.push('    · 每个家族的「首页」条目只写「首页」（zh）/ "Home"（en）——绝不复用家族名；')
      lines.push('    · 每个家族的「设置」条目（任意 *Settings 面板）只写「设置」/ "Settings"；')
      lines.push('    · 树各级图标/文字统一大小，不准一大一小。')
      lines.push('  改回违规字面量或删掉 nav-labels.ts 契约都会让编译失败。')
    }
    if (gate.name === 'i18n') {
      lines.push('', '  i18n 硬规则（2026-12-09）：aek 本体、官方插件、社区插件必须支持 i18n，')
      lines.push('  至少「简体中文（zh-CN）+ 英文（en-US）」——缺任一门即 CI 不通过；独享（A2）插件不做要求。')
      lines.push('    · 每个公开（A1）插件包在 package.json 声明 aek.i18n.locales（两个都必须有，没有默认值）；')
      lines.push('    · 每声明一个 locale 就要配一个非空的 i18n/<locale>.{json|yaml|yml|ts|tsx|js|mjs} 资源文件')
      lines.push('      （声明 → 发货；JSON 资源必须解析为非空对象）；')
      lines.push('    · 本体（aek core）的 i18n 面 = 控制台双语文案 apps/aek-web/src/i18n.tsx，')
      lines.push('      须通过 node scripts/aek/verify-i18n.mjs（zh-CN + en-US 全键对齐）。')
      lines.push('  修复后单独复查（只读）：node scripts/aek/verify-build-rules.mjs --only i18n')
    }
    if (gate.name === 'pluginLeak') {
      lines.push('', '  插件隔离铁律（m04192③，2026-12-10）：宿主 aek-web 严禁写任何插件的前端/后端代码。')
      lines.push('    · 每个 coraek 插件的控制台 UI 必须写在插件包自己的 web/ SPA 里（vite 构建 → dist/，')
      lines.push('      由插件的 src/web-ui.ts 在 /ui/<plugin>/ 前缀下提供，宿主经 iframe 嵌入）；')
      lines.push('    · 宿主只通过插件 manifest 的 aek.panels 声明认识插件（数据驱动，零插件字面量）；')
      lines.push('    · 宿主 aek-web/src + tests 里不得出现插件文件名、插件 import、插件 i18n 命名空间。')
      lines.push('  修复：把违规文件搬到对应插件包的 web/src/ 下，宿主 i18n.tsx 里的插件文案搬到插件 i18n/ 目录。')
      lines.push('  单独复查（只读）：node scripts/aek/verify-build-rules.mjs --only pluginLeak')
    }
  }
  lines.push('', '  单独复查（只读）：node scripts/aek/verify-build-rules.mjs', '')
  throw new Error(lines.join('\n'))
}

/** CLI. @returns {number} exit code. */
function main() {
  const args = process.argv.slice(2)
  const json = args.includes('--json')
  const onlyAt = args.indexOf('--only')
  const only = onlyAt === -1 ? undefined : args[onlyAt + 1]
  const result = verifyBuildRules({
    only,
    skipSigning: args.includes('--skip-signing'),
  })
  if (json) {
    console.log(JSON.stringify(result, null, 2))
    return result.ok ? 0 : 1
  }
  for (const gate of result.gates) {
    console.log(`  ${gate.ok ? 'PASS' : 'FAIL'}  ${gate.name}`)
    for (const problem of gate.problems) console.log(`        ${problem}`)
  }
  if (!result.ok) {
    console.error('\nverify-build-rules: BUILD BLOCKED — see details above.')
    console.error('Run `node scripts/aek/verify-build-rules.mjs --json` for the machine-readable report.')
    return 1
  }
  console.log(`verify-build-rules: ${result.gates.length} gates passed.`)
  return 0
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  process.exit(main())
}
