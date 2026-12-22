/**
 * `@cheezmil/coraek/json5` — the JSON5 store: one read/write pair for every
 * fact file under a slot's data root (2026-12-22 ruling: all data-root
 * `.json` stores become `.json5` — hand-editable AND machine-owned alike).
 *
 * The store name carries the `.json5` suffix. Writes are CANONICAL JSON
 * (2-space indent + trailing newline, `JSON.stringify`), which is valid
 * JSON5, so a machine-written store round-trips byte-stable. The read side
 * is JSON5-tolerant: a hand edit that adds a comment, a trailing comma, an
 * unquoted key or a single-quoted string still parses — the shapes humans
 * actually reach for in a quick editor pass stop being "corrupt".
 *
 * One-shot legacy migration: a store that still exists as its `.json` twin
 * (pre-JSON5) is migrated on the FIRST READ — the twin's bytes are copied
 * verbatim into the `.json5` store (JSON ⊂ JSON5: no re-serialization, no
 * value drift) and the twin is unlinked. Writers remove a surviving twin
 * because the write supersedes it (callers read-merge first, so nothing is
 * lost). `migrateJson5Stores` is the batch form for explicit migration.
 *
 * A CORRUPT store (a `.json5` document JSON5 cannot parse) THROWS on read —
 * every caller degrades to its own default, exactly as the pre-JSON5
 * `JSON.parse` try/catch did. A corrupt LEGACY twin is left in place (the
 * copy is validated first), so a read retry can still migrate it.
 *
 * @module @cheezmil/coraek/json5
 */

import JSON5 from 'json5'
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/**
 * Normalize a store name to its canonical `.json5` form
 * (`'x.json'` → `'x.json5'`; a `.json5` name passes through).
 * @param {string} name
 * @returns {string}
 */
export function canonicalJson5Name(name) {
  return name.endsWith('.json') ? `${name.slice(0, -'.json'.length)}.json5` : name
}

/**
 * The pre-JSON5 legacy twin of a store name (`'x.json5'` → `'x.json'`).
 * @param {string} json5Name
 * @returns {string}
 */
export function legacyJsonName(json5Name) {
  return json5Name.endsWith('.json5')
    ? `${json5Name.slice(0, -'.json5'.length)}.json`
    : `${json5Name}.json`
}

/**
 * The canonical `.json5` store path under a data root.
 * @param {string} json5Name - `.json` or `.json5` (canonicalized).
 * @param {string} root - the slot's AEK home.
 * @returns {string}
 */
export function json5StorePath(json5Name, root) {
  return join(root, canonicalJson5Name(json5Name))
}

/**
 * The legacy `.json` twin path under a data root.
 * @param {string} json5Name
 * @param {string} root
 * @returns {string}
 */
export function legacyJsonPath(json5Name, root) {
  return join(root, legacyJsonName(canonicalJson5Name(json5Name)))
}

/**
 * Migrate the legacy twin into the `.json5` store when the store is absent
 * and the twin is present. Byte-verbatim copy (no re-serialization); the
 * copy is parse-validated BEFORE any file is touched, so a corrupt twin
 * leaves both files as they were.
 * @param {string} json5Name
 * @param {string} root
 */
function copyLegacyIntoStore(json5Name, root) {
  const target = json5StorePath(json5Name, root)
  const legacy = legacyJsonPath(json5Name, root)
  if (existsSync(target) || !existsSync(legacy)) return
  const text = readFileSync(legacy, 'utf8')
  JSON5.parse(text) // throws BEFORE touching the files when the twin is corrupt
  mkdirSync(dirname(target), { recursive: true })
  const tmp = `${target}.tmp-${process.pid}`
  writeFileSync(tmp, text, 'utf8')
  renameSync(tmp, target)
  unlinkSync(legacy)
}

/**
 * Read a store under `root`.
 * @param {string} json5Name - the store name, `.json` or `.json5`.
 * @param {string} root - a data root (the slot's AEK home).
 * @returns {unknown|null} the parsed document, or `null` when neither the
 * store nor its legacy twin exists. THROWS on a corrupt document — callers
 * degrade to their own default (the pre-JSON5 read contract).
 */
export function readJson5Store(json5Name, root) {
  copyLegacyIntoStore(json5Name, root)
  const target = json5StorePath(json5Name, root)
  if (!existsSync(target)) return null
  return JSON5.parse(readFileSync(target, 'utf8'))
}

/**
 * Write a store under `root` (atomic tmp + rename; canonical JSON, 2-space
 * indent + trailing newline — a byte-stable JSON5 document). A surviving
 * legacy `.json` twin is removed: the write supersedes it.
 * @param {string} json5Name
 * @param {string} root
 * @param {unknown} doc
 */
export function writeJson5Store(json5Name, root, doc) {
  const target = json5StorePath(json5Name, root)
  mkdirSync(dirname(target), { recursive: true })
  const tmp = `${target}.tmp-${process.pid}`
  writeFileSync(tmp, `${JSON.stringify(doc, null, 2)}\n`, 'utf8')
  renameSync(tmp, target)
  try {
    const legacy = legacyJsonPath(json5Name, root)
    if (existsSync(legacy)) unlinkSync(legacy)
  } catch {
    /* best effort: the .json5 store itself is already the truth */
  }
}

/**
 * Remove a store AND its legacy twin (both best-effort — absence of both is
 * the success condition, so there is nothing to check afterwards).
 * @param {string} json5Name
 * @param {string} root
 */
export function removeJson5Store(json5Name, root) {
  for (const path of [json5StorePath(json5Name, root), legacyJsonPath(json5Name, root)]) {
    try {
      if (existsSync(path)) unlinkSync(path)
    } catch {
      /* best effort */
    }
  }
}

/**
 * Migrate every named store from its legacy `.json` twin to `.json5`
 * (byte-verbatim copy; a corrupt twin is left in place and reported).
 * @param {string} root
 * @param {string[]} names
 * @returns {{name: string, migrated: boolean, error?: string}[]}
 */
export function migrateJson5Stores(root, names) {
  return names.map(name => {
    if (existsSync(json5StorePath(name, root)) || !existsSync(legacyJsonPath(name, root))) {
      return { name, migrated: false }
    }
    try {
      copyLegacyIntoStore(name, root)
      return { name, migrated: true }
    } catch (error) {
      return { name, migrated: false, error: String(error?.message ?? error) }
    }
  })
}
