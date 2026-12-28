/**
 * `@cheezmil/coraek/i18n-usage` — the "ship → CONSUME" half of the i18n gate.
 *
 * `plugin-meta.mjs` owns the declare→ship rules (no heavy deps: the module is
 * imported by command bundles and the host About page, and it must stay
 * cheap). The i18n USAGE gate below needs a real TS/TSX parser
 * (`typescript.createSourceFile` + AST walk), so it lives HERE with its own
 * top-level `typescript` import: bundling it into a command module would
 * inline the whole ~8MB tsc source into that module (which is how the
 * `aek runtime` oclif command broke — the inlined CommonJS `sys` block
 * references `__filename`, undefined in ESM scope, at module top level).
 *
 * Gate rules (2026-12-21 user ruling — a 100% "did the AI actually do i18n"
 * net), scoped to the SPA source (`web/src` or `src/web`), with the
 * package's i18n MODULE file (basename `i18n.*` or `*-i18n.*`) the ONLY
 * allowed home for copy:
 *
 *   W1  WIRED      — if i18n resources are shipped, the SPA exports an i18n
 *                    module AND ≥1 non-module file consumes it
 *                    (`useI18n` / `I18nValue`). Catches a dead i18n.
 *   W2  NO-CJK     — no string literal containing a CJK character anywhere
 *                    outside the i18n module (JSX text, attribute,
 *                    assignment, array item — position-independent).
 *   W3  NO-RAW-UI  — no JSX text node / string child containing CJK, or a
 *                    phrase of ≥2 space-separated alphabetic words, outside
 *                    the i18n module. Admits single tokens, code samples
 *                    and CSS values.
 *   W4  NO-UNTRAN  — a shipped `en-US` resource must not carry CJK: the
 *                    English console showing Chinese means the i18n was not
 *                    actually done. (zh-CN is the only allowed CJK home.)
 *
 * Known (accepted) boundary: a CJK/phrase split across a template
 * SUBSTITUTION (`` `中文${x}` ``) is not seen as one literal; the no-sub
 * part is still caught when it carries CJK.
 *
 * This module is a build-time gate utility: it is NOT imported by any
 * runtime command or host module. The one that IS wired into the release
 * chain is `checkPluginI18n` (declare→ship) in `plugin-meta.mjs`.
 *
 * @module @cheezmil/coraek/i18n-usage
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, join, relative } from 'node:path'
import typescript from 'typescript'
import { findAekPackageDirs, i18nMetaOf, I18N_RESOURCE_EXTS, pluginClassOf } from './plugin-meta.mjs'

/**
 * i18n USAGE gate (W1–W4, see module header).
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
