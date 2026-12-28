/**
 * The AEK path manifest: where every AEK folder actually lives.
 *
 * `~/.aek` used to be a data root, then became a CONTAINER holding one
 * directory per slot (`current/`, `next/`) plus `backups/`. Every time the
 * shape changed, the derived paths were rebuilt by CODE — `join(container,
 * 'current')` was spelled out in `home.mjs`, `slots.mjs`, `cqg`, the quick
 * prompt app and several scripts — so moving one parent folder meant editing
 * every repository at once.
 *
 * That is a configuration problem, not a code problem. This module reads
 *
 *     <container>/aek.json5
 *
 * and answers "where is slot X", "where is the backups folder", "where does
 * `skill-manager` live inside a slot" from that file alone. Inserting a parent
 * folder (`current/` → `v2/current/`) is then a ONE-LINE edit to the manifest,
 * with zero code changes anywhere.
 *
 * The manifest is optional. When it is absent the module falls back to the
 * historical defaults (`<container>/current`, `<container>/next`,
 * `<container>/backups`), so a fresh install and an old install both work.
 *
 * The on-disk format is JSON5 (2026-12-22: no more YAML anywhere in AEK):
 * machine writes are canonical JSON with a `//` comment header, and the read
 * side is JSON5-tolerant, so a hand edit that adds a comment, a trailing
 * comma, an unquoted key or a single-quoted string still parses.
 *
 * The module stays plain ESM and dependency-light: `@cheezmil/coraek/home`
 * is imported directly by bin bootstraps and installed tarballs. The only
 * runtime import is `json5` (a declared coraek dependency) for the tolerant
 * read side.
 *
 * @module @cheezmil/coraek/paths
 */

import JSON5 from 'json5'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { homedir } from 'node:os'

/** File name of the manifest inside the container. */
export const AEK_MANIFEST_FILENAME = 'aek.json5'

/** Manifest schema version understood by this module. */
export const AEK_MANIFEST_VERSION = 1

/**
 * Directory name of each slot when the manifest says nothing.
 *
 * `current` is the default slot: it is the only word that pairs with `next`
 * without implying anything about stability.
 */
export const DEFAULT_SLOT_DIRS = /** @type {const} */ ({ aek: 'current', next: 'next' })

/** Backups directory name when the manifest says nothing. */
export const DEFAULT_BACKUPS_DIR = 'backups'

/**
 * Named folders inside a slot, with the identity mapping as the default.
 *
 * Keys are the names callers pass to `aekHomePath()` — `aekHomePath('websearch',
 * 'providers.json5')` resolves the `websearch` key through the manifest before
 * joining the rest of the segments. That is what makes the twenty-odd existing
 * call sites manifest-aware without touching any of them: renaming a folder is
 * a manifest edit, not a code edit.
 */
export const DEFAULT_DIRS = /** @type {Record<string, string>} */ ({
  browser: 'browser',
  desktop: 'desktop',
  'desktop-dev': 'desktop-dev',
  dev: 'dev',
  logs: 'logs',
  mcp: 'mcp',
  preferences: 'preferences',
  profiles: 'profiles',
  'prompt-manager': 'prompt-manager',
  'quick-git': 'quick-git',
  'quick-prompt': 'quick-prompt',
  rollback: 'rollback',
  sessions: 'sessions',
  shots: 'shots',
  'skill-manager': 'skill-manager',
  storages: 'storages',
  test: 'test',
  websearch: 'websearch',
})

/** @typedef {object} AekManifest
 * @property {string} file - absolute path of the manifest file.
 * @property {string} container - directory the manifest was found in.
 * @property {number} version - schema version declared by the file.
 * @property {string} root - absolute base for every relative path in the file.
 * @property {Record<'aek' | 'next', string>} slots - absolute data root per slot.
 * @property {string} backups - absolute path of the backups directory.
 * @property {Record<string, string>} dirs - folder name inside a slot → path (relative to the slot root unless absolute).
 * @property {string[]} warnings - non-fatal problems found while reading.
 */

/** @type {Map<string, { key: string, manifest: AekManifest | null }>} */
const MANIFEST_CACHE = new Map()

/**
 * Expand `~` and resolve a manifest path value against a base directory.
 * @param {string} base - directory relative values are resolved against.
 * @param {unknown} value - raw scalar from the manifest.
 * @returns {string} an absolute path.
 */
export function resolveManifestPath(base, value) {
  const raw = String(value ?? '').trim()
  if (raw === '' || raw === '.' || raw === './') return resolve(base)
  if (raw === '~') return homedir()
  if (raw.startsWith('~/') || raw.startsWith('~' + '\\')) return resolve(join(homedir(), raw.slice(2)))
  return resolve(base, raw)
}

/**
 * Normalise a parsed document into a manifest.
 * @param {string} file - manifest path.
 * @param {Record<string, unknown>} document - parsed JSON5 document.
 * @returns {AekManifest} the normalised manifest.
 */
function normaliseManifest(file, document) {
  const container = dirname(file)
  /** @type {string[]} */
  const warnings = []

  const version = Number(document.version ?? AEK_MANIFEST_VERSION)
  if (!Number.isFinite(version) || version !== AEK_MANIFEST_VERSION) {
    warnings.push(`version: ${String(document.version)} 不是本模块认识的 ${AEK_MANIFEST_VERSION}，按 ${AEK_MANIFEST_VERSION} 处理`)
  }

  const rootValue = document.root ?? '.'
  const root = resolveManifestPath(container, rootValue)

  const rawSlots = /** @type {Record<string, unknown>} */ (
    document.slots && typeof document.slots === 'object' ? document.slots : {}
  )
  /** @type {Record<'aek' | 'next', string>} */
  const slots = {
    aek: resolveManifestPath(root, rawSlots.aek ?? DEFAULT_SLOT_DIRS.aek),
    next: resolveManifestPath(root, rawSlots.next ?? DEFAULT_SLOT_DIRS.next),
  }
  for (const key of Object.keys(rawSlots)) {
    if (key !== 'aek' && key !== 'next') warnings.push(`slots.${key}: 未知槽名，已忽略（只支持 aek / next）`)
  }

  const backups = resolveManifestPath(root, document.backups ?? DEFAULT_BACKUPS_DIR)

  /** @type {Record<string, string>} */
  const dirs = { ...DEFAULT_DIRS }
  const rawDirs = /** @type {Record<string, unknown>} */ (
    document.dirs && typeof document.dirs === 'object' ? document.dirs : {}
  )
  for (const [key, value] of Object.entries(rawDirs)) {
    if (value === null || value === undefined) continue
    const text = String(value).trim()
    if (text === '') continue
    dirs[key] = text
  }

  if (slots.aek === slots.next) warnings.push('slots.aek 与 slots.next 指向同一个目录：两个槽会互相覆盖')

  return { file, container, version: AEK_MANIFEST_VERSION, root, slots, backups, dirs, warnings }
}

/**
 * Read (and cache) the manifest of a container.
 *
 * The cache is keyed by the resolved file path and invalidated by mtime+size,
 * so editing `aek.json5` takes effect on the next process without a restart of
 * anything long-lived.
 *
 * @param {string} container - directory that may hold `aek.json5`.
 * @returns {AekManifest | null} the manifest, or null when the file is absent.
 */
export function readAekManifest(container) {
  const file = join(resolve(container), AEK_MANIFEST_FILENAME)
  if (!existsSync(file)) return null

  let stat
  try {
    stat = statSync(file)
  } catch {
    return null
  }
  const key = `${String(stat.mtimeMs)}:${String(stat.size)}`
  const cached = MANIFEST_CACHE.get(file)
  if (cached && cached.key === key) return cached.manifest

  let manifest = null
  try {
    const document = JSON5.parse(readFileSync(file, 'utf8'))
    manifest = normaliseManifest(file, document)
  } catch (error) {
    // A broken manifest must never brick the app: fall back to defaults, but
    // say so loudly on stderr so `paths check` / the console can surface it.
    console.error(`[aek] ${AEK_MANIFEST_FILENAME} 解析失败，回退到默认布局：${String(error instanceof Error ? error.message : error)}`)
    manifest = normaliseManifest(file, {})
    manifest.warnings.push(`解析失败，已按默认布局运行：${String(error instanceof Error ? error.message : error)}`)
  }
  MANIFEST_CACHE.set(file, { key, manifest })
  return manifest
}

/**
 * Find the container a slot data root belongs to.
 *
 * Walks up to four ancestor levels looking for an `aek.json5` that declares
 * the given path as one of its slots. This is what makes nested parents work: with
 * `slots.aek: v2/current`, a process that only knows `~/.aek/v2/current` can
 * still find `~/.aek/aek.json5` — and therefore the sibling slot — instead of
 * guessing from the directory name.
 * @param {string} home - absolute data-root path.
 * @returns {AekManifest | null} the manifest that claims this path, if any.
 */
export function findManifestFor(home) {
  const abs = resolve(home)
  let dir = abs
  for (let depth = 0; depth < 4; depth++) {
    const manifest = readAekManifest(dir)
    if (manifest && (manifest.slots.aek === abs || manifest.slots.next === abs)) return manifest
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return null
}

/**
 * Container that a given data root lives in.
 *
 * A manifest that claims the path wins. Without one, the historical rule
 * applies: `<container>/current` and `<container>/next` recover their parent,
 * and anything else is its own container.
 * @param {string} home - absolute data-root path.
 * @returns {string} the container path.
 */
export function containerOf(home) {
  const abs = resolve(home)
  const manifest = findManifestFor(abs)
  if (manifest) return manifest.container
  const name = basename(abs)
  if (name === DEFAULT_SLOT_DIRS.aek || name === DEFAULT_SLOT_DIRS.next) return dirname(abs)
  return abs
}

/**
 * Manifest that governs a data root: the one claiming it, else the container's.
 * @param {string} home - absolute data-root path.
 * @returns {AekManifest | null} the governing manifest, or null.
 */
export function manifestFor(home) {
  return findManifestFor(home) ?? readAekManifest(containerOf(home))
}

/**
 * Resolve a named folder inside a slot.
 * @param {Record<string, string>} dirs - the manifest `dirs` table.
 * @param {string} home - the slot data root.
 * @param {string} name - folder name as used in code (`websearch`, `skill-manager`, …).
 * @returns {string} absolute path, honouring absolute overrides.
 */
export function resolveDir(dirs, home, name) {
  const configured = dirs[name]
  if (configured === undefined || configured === '') return join(home, name)
  if (isAbsolute(configured)) return configured
  if (configured === name) return join(home, name)
  return join(home, configured)
}

/**
 * Render the default manifest for a container.
 *
 * Kept next to the reader so the writer can never drift from the parser: the
 * body is canonical JSON (a JSON5 document) and the read side is
 * JSON5-tolerant, so users may add `//` comments, trailing commas, or quote
 * styles at will.
 *
 * The template is deliberately path-free: it must never embed the absolute
 * container path of whichever machine generated the file. Users on every
 * platform get this file, so a `/Users/<someone>` or `C:\Users\<someone>`
 * comment would leak one developer's home directory into everyone's install —
 * and it would be wrong the moment the container is moved or mounted elsewhere.
 * "Relative to this file" is the only statement that stays true.
 * @returns {string} manifest contents.
 */
export function renderManifest() {
  /** @type {Record<string, string>} */
  const dirs = {}
  for (const key of Object.keys(DEFAULT_DIRS).sort()) dirs[key] = DEFAULT_DIRS[key]
  const body = {
    version: AEK_MANIFEST_VERSION,
    root: '.',
    slots: { ...DEFAULT_SLOT_DIRS },
    backups: DEFAULT_BACKUPS_DIR,
    dirs,
  }
  const header = [
    '// AEK 路径清单 —— 「文件夹到底在哪」的唯一真相',
    '//',
    '// 改这个文件即可搬家，不用改任何代码。所有相对路径都以本文件所在目录',
    '// 为基准；也接受绝对路径和 ~ 开头。手改也可以：JSON5 容忍注释、尾逗号、',
    '// 单引号字符串。',
    '//',
    '// 想插一层父文件夹：把 slots.aek 的值从 "current" 改成比如 "v2/current"，',
    '// 再把目录挪过去就行。想放到外置盘：root 写绝对路径。',
  ]
  return `${header.join('\n')}\n${JSON.stringify(body, null, 2)}\n`
}

/**
 * Write the default manifest into a container, if it does not exist yet.
 * @param {string} container - target container directory.
 * @param {{ force?: boolean }} [options] - `force` overwrites an existing file.
 * @returns {{ file: string, written: boolean }} what happened.
 */
export function writeDefaultManifest(container, options = {}) {
  const dir = resolve(container)
  const file = join(dir, AEK_MANIFEST_FILENAME)
  if (existsSync(file) && options.force !== true) return { file, written: false }
  mkdirSync(dir, { recursive: true })
  writeFileSync(file, renderManifest(), 'utf8')
  MANIFEST_CACHE.delete(file)
  return { file, written: true }
}
