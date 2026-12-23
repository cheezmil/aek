/**
 * Host-persisted Web Storage for the AEK console (C11+, BI round).
 *
 * The web console's `window.localStorage` is redirected at boot by
 * `@cheezmil/aek-web`'s `host-storage.ts` shim: every read/write lands in an
 * in-memory Map and is flushed to this file, so the SAME value is seen from
 * the Electron shell, a plain browser, and on other machines serving the
 * same data root. Plugin authors keep writing `localStorage.setItem(...)` —
 * they never have to think about where the value lives (user rule, 2026-11-22:
 * "直接让插件现有的 localstorage 存储方式自动变成存储到本地为 yml" — the
 * on-disk format followed the 2026-12-22 JSON5 cutover and is JSON5 now).
 *
 * On-disk shape: `<AEK_HOME>/preferences/web-storage.json5` — a JSON5
 * document:
 *
 *     // AEK web storage — auto-migrated from browser localStorage (C11+)
 *     {
 *       "version": 1,
 *       "entries": {
 *         "aek-art-global-theme": "style-aec-base",
 *         "aek-art-favorites": "[\"style-aec-base\",\"uix:Neumorphic\"]"
 *       }
 *     }
 *
 * Machine writes are canonical JSON (a JSON5 document, byte-stable); the read
 * side is JSON5-tolerant, so a hand edit with a comment, a trailing comma or
 * single-quoted strings still parses. Values are the Web Storage string
 * values themselves — arbitrary strings (newlines, quotes, unicode) round
 * trip exactly.
 *
 * A pre-JSON5 `web-storage.yml` twin is migrated on the first read: parsed by
 * the legacy subset reader, re-serialized as JSON5, and unlinked.
 *
 * This module is the ONLY place that knows the file location. The web-server
 * half (`@cheezmil/aek-websearch` web-storage routes) and every resolver go
 * through it, so renaming the folder is still a one-line manifest edit.
 *
 * @module @cheezmil/coraek/web-storage
 */
import JSON5 from 'json5'
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { aekHomePath } from './home.mjs'
import { parseYamlSubset } from './paths.mjs'

/** The settings directory + file name (relative to the AEK data root). */
export const WEB_STORAGE_DIR = 'preferences'
export const WEB_STORAGE_FILENAME = 'web-storage.json5'

/** Pre-JSON5 legacy twin (migrated on first read, then unlinked). */
export const WEB_STORAGE_LEGACY_FILENAME = 'web-storage.yml'

/**
 * Absolute path of the web-storage file for the current data root.
 * @returns {string} `<AEK_HOME>/preferences/web-storage.json5`.
 */
export function webStorageFile() {
  return aekHomePath(WEB_STORAGE_DIR, WEB_STORAGE_FILENAME)
}

/**
 * Read every stored entry. A missing or malformed file is the normal
 * first-run state and reads as "no entries yet" — the console keeps working
 * on its in-memory values.
 *
 * A pre-JSON5 `web-storage.yml` twin is migrated on the first read: its
 * legacy document is parsed, re-serialized as JSON5, and the twin unlinked.
 * @returns {Record<string, string>} the entries (string values, as Web
 *   Storage mandates).
 */
export function readWebStorageEntries() {
  const file = webStorageFile()
  let document = null
  if (existsSync(file)) {
    try {
      document = JSON5.parse(readFileSync(file, 'utf8'))
    } catch {
      return {}
    }
  } else {
    document = migrateLegacyWebStorage()
  }
  const entries = extractEntries(document)
  if (entries === null) return {}
  /** @type {Record<string, string>} */
  const out = {}
  for (const [key, value] of Object.entries(entries)) {
    out[key] = String(value ?? '')
  }
  return out
}

/**
 * Migrate a pre-JSON5 `web-storage.yml` twin into the JSON5 store (canonical
 * re-serialization + twin unlink). Returns the parsed document, or `null` when
 * no twin exists or it was unreadable.
 */
function migrateLegacyWebStorage() {
  const target = webStorageFile()
  const legacy = aekHomePath(WEB_STORAGE_DIR, WEB_STORAGE_LEGACY_FILENAME)
  if (!existsSync(legacy) || existsSync(target)) return null
  let document
  try {
    document = parseYamlSubset(readFileSync(legacy, 'utf8'), WEB_STORAGE_LEGACY_FILENAME)
  } catch {
    return null
  }
  if (document === null || typeof document !== 'object' || Array.isArray(document)) document = {}
  const entries = extractEntries(document)
  writeWebStorageEntries(entries ?? {})
  return document
}

/**
 * @param {unknown} document
 * @returns {Record<string, unknown> | null} the `entries` map, or null when
 * absent / not a mapping.
 */
function extractEntries(document) {
  if (document === null || typeof document !== 'object' || Array.isArray(document)) return null
  const raw = /** @type {Record<string, unknown>} */ (document).entries
  if (raw === null || raw === undefined || typeof raw !== 'object' || Array.isArray(raw)) return {}
  return /** @type {Record<string, unknown>} */ (raw)
}

/**
 * Render the JSON5 document for a set of entries.
 *
 * Kept next to the reader so the writer can never drift from the parser:
 * canonical JSON body (a JSON5 document, byte-stable) under a `//` comment
 * header.
 * @param {Record<string, unknown>} entries - the full entry map.
 * @returns {string} file contents.
 */
export function dumpWebStorageJson5(entries) {
  const header = [
    '// AEK web storage — 由 web 控制台的 localStorage 自动重定向写入（C11+）',
    '// 手改也可以：JSON5 容忍注释、尾逗号、单引号字符串。',
  ]
  const keys = Object.keys(entries).sort()
  const body = {
    version: 1,
    entries: keys.length === 0 ? null : Object.fromEntries(keys.map(key => [key, String(entries[key] ?? '')])),
  }
  return `${header.join('\n')}\n${JSON.stringify(body, null, 2)}\n`
}

/**
 * Write the store from an already-parsed document (used by the legacy
 * migration; preserves whatever `entries` shape the legacy file carried).
 * @param {Record<string, unknown>} document
 * @returns {string} the written file path.
 */
function writeWebStorageEntriesFromDocument(document) {
  const file = webStorageFile()
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.tmp`
  writeFileSync(tmp, `${JSON.stringify(document, null, 2)}\n`, 'utf8')
  renameSync(tmp, file)
  return file
}

/**
 * Replace the whole entry map (the shim posts the full map on every flush,
 * so a replace is the natural atomic unit).
 * @param {Record<string, string>} entries - the full entry map.
 * @returns {string} the written file path.
 */
export function writeWebStorageEntries(entries) {
  const file = webStorageFile()
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.tmp`
  writeFileSync(tmp, dumpWebStorageJson5(entries), 'utf8')
  renameSync(tmp, file)
  try {
    const legacy = aekHomePath(WEB_STORAGE_DIR, WEB_STORAGE_LEGACY_FILENAME)
    if (existsSync(legacy)) unlinkSync(legacy)
  } catch {
    /* best effort: the .json5 store itself is already the truth */
  }
  return file
}

/**
 * @deprecated pre-JSON5 writer, kept so in-flight consumers keep compiling.
 */
export function dumpWebStorageYaml(entries) {
  return dumpWebStorageJson5(entries)
}
