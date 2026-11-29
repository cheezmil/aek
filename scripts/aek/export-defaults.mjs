#!/usr/bin/env node
/**
 * BQ29-2 — "export my current quick-prompt config as the global shipping default".
 *
 * The user is the first person to use the app and wants their *tunable
 * settings* to become what every new install ships with. Private data
 * (absolute paths, LLM history/keys, prompt records) is NEVER exported —
 * it is scrubbed to the clean shipping values.
 *
 * Usage (run from the repo root, or anywhere — it resolves its own paths):
 *   node scripts/aek/export-defaults.mjs            # dry-run: show the new default + diff
 *   node scripts/aek/export-defaults.mjs --yes      # write src/defaults.ts
 *
 * Safe default = dry-run (zero side effects). Only `--yes` touches the file.
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { resolveAekRoot } from '../../packages/aek/base/coraek/home.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const pkgDir = join(repoRoot, 'packages/aek/coraek-plugins/aek-quick-prompt')
const defaultsTsPath = join(pkgDir, 'src/defaults.ts')
const defaultsJsPath = join(pkgDir, 'lib/defaults.js')

// Load `yaml` from the plugin's workspace copy (pnpm does not hoist it to the
// repo root), and the current shipping defaults from the built lib.
const requireFromPlugin = createRequire(join(pkgDir, 'package.json'))
const { parse } = requireFromPlugin('yaml')
const { DEFAULT_QUICK_PROMPT_CONFIG } = await import(pathToFileURL(defaultsJsPath))

/**
 * Keys that hold private / machine-specific or personal-state data. They are
 * ALWAYS reset to the clean shipping value on export, whatever the user's
 * file contains. 用户私有数据 / 个人状态键，导出时一律清空，绝不进默认值。
 */
const CLEAN = {
  folderPaths: [],
  selectedFolderPath: null,
  llmTranslateHistory: [],
  llmTranslateModelId: '',
  fixedPromptDirPath: '',
  lastVisitedPage: '/',
  // personal picks — not a meaningful "default" for a fresh install.
  // 个人选择项：全新安装无意义，一律回干净值。
  presetFavorites: [],
  activePresetIndex: 0,
}
const cleanKeys = new Set(Object.keys(CLEAN))

// `window` ships only width/height (a fresh install has no user x/y position).
function cleanWindow(userWindow) {
  const base = DEFAULT_QUICK_PROMPT_CONFIG.window ?? {}
  const width = typeof userWindow?.width === 'number' ? userWindow.width : base.width
  const height = typeof userWindow?.height === 'number' ? userWindow.height : base.height
  return { width, height }
}

/** @returns {string} the current-slot quick-prompt data root (manifest-aware). */
function resolveDataRoot() {
  const container = resolveAekRoot()
  const aekYaml = join(container, 'aek.yaml')
  const doc = parse(readFileSync(aekYaml, 'utf8')) ?? {}
  const slot = doc.slots?.aek ?? 'current'
  const dir = doc.dirs?.['quick-prompt'] ?? 'quick-prompt'
  const root = doc.root ? resolve(container, String(doc.root)) : container
  return join(root, String(slot), String(dir))
}

/** Format a value as a TS literal matching the project's lint rules
 *  (single-quoted strings, spaces inside object/array curly/bracket). */
function tsLiteral(value) {
  if (value === null || value === undefined) return String(value)
  if (typeof value === 'string') return `'${value.replace(/'/g, "\\'")}'`
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]'
    return `[ ${value.map(tsLiteral).join(', ')} ]`
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value)
    if (entries.length === 0) return '{}'
    const body = entries.map(([k, v]) => `${k}: ${tsLiteral(v)}`).join(', ')
    return `{ ${body} }`
  }
  return String(value)
}

/** Emit the full `DEFAULT_QUICK_PROMPT_CONFIG = { ... }` object body. */
function buildBlock(exported) {
  const lines = Object.entries(exported).map(([k, v]) => `  ${k}: ${tsLiteral(v)},`)
  return lines.join('\n')
}

function main() {
  const yes = process.argv.includes('--yes')
  const dataRoot = resolveDataRoot()
  const userConfig = parse(readFileSync(join(dataRoot, 'config.yaml'), 'utf8')) ?? {}

  // Only keys the quick-prompt interface actually understands are exported.
  // Leaked toolbox keys (diagram/goJs/threeJs/weixin/imageCompare/d3Js/…) and
  // their private Windows paths are excluded by construction.
  // 只导出 quick-prompt 接口认识的键；泄漏的工具箱键与私有 Windows 路径天然被排除。
  const interfaceKeys = Object.keys(DEFAULT_QUICK_PROMPT_CONFIG)
  const exported = {}
  for (const key of interfaceKeys) {
    if (key === 'window') {
      exported.window = cleanWindow(userConfig.window)
    } else if (cleanKeys.has(key)) {
      exported[key] = CLEAN[key]
    } else if (key in userConfig && userConfig[key] !== undefined) {
      exported[key] = userConfig[key]
    } else {
      exported[key] = DEFAULT_QUICK_PROMPT_CONFIG[key]
    }
  }

  const body = buildBlock(exported)
  const block = `export const DEFAULT_QUICK_PROMPT_CONFIG: QuickPromptConfig = {\n${body}\n}`

  // Show what changed vs the shipping base.
  const changed = interfaceKeys.filter(
    (k) => JSON.stringify(exported[k]) !== JSON.stringify(DEFAULT_QUICK_PROMPT_CONFIG[k]),
  )
  const scrubbed = Object.keys(userConfig).filter(
    (k) => cleanKeys.has(k) || !interfaceKeys.includes(k) || (k === 'window' && (userConfig.window?.x !== undefined || userConfig.window?.y !== undefined)),
  )

  console.log(`# export-defaults (data root: ${dataRoot})`)
  console.log(`# mode: ${yes ? 'WRITE (--yes)' : 'dry-run (pass --yes to apply)'}`)
  if (changed.length === 0) {
    console.log('# no interface setting differs from the current shipping default — nothing to export.')
    return
  }
  console.log(`# ${changed.length} interface setting(s) would be exported as the new default:`)
  for (const k of changed) console.log(`  - ${k}: ${tsLiteral(exported[k])}`)
  if (scrubbed.length > 0) {
    console.log(`# ${scrubbed.length} key(s) in user config were SCRUBBED or excluded (not exported):`)
    for (const k of scrubbed) {
      const reason = !interfaceKeys.includes(k) ? 'leaked toolbox key (not a quick-prompt setting)' : 'private/personal data → clean value'
      console.log(`  - ${k} → ${reason}`)
    }
  }

  if (!yes) {
    console.log('# (dry-run) no file written.')
    return
  }

  // Splice the DEFAULT block into src/defaults.ts (from its `export const` to
  // the line-anchored closing `}` that precedes the next `/**`).
  const src = readFileSync(defaultsTsPath, 'utf8')
  const start = src.indexOf('export const DEFAULT_QUICK_PROMPT_CONFIG')
  if (start === -1) throw new Error('DEFAULT_QUICK_PROMPT_CONFIG block not found in defaults.ts')
  const close = src.indexOf('\n}', start)
  if (close === -1) throw new Error('closing brace of DEFAULT block not found')
  const next = close + 2 // past `}\n`
  const updated = src.slice(0, start) + block + '\n' + src.slice(next)
  writeFileSync(defaultsTsPath, updated)
  console.log(`# wrote ${defaultsTsPath}`)
  console.log('# NOTE: rebuild the plugin (pnpm build) before the new default ships.')
}

main()
