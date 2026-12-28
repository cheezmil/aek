/**
 * `@cheezmil/coraek/ai-release` — the AI auto-release switch (S7, 2026-11-15)
 * + the auto-close-next switch (S9, 2026-11-18).
 *
 * The operator can pre-authorize the AI agent to merge a finished current
 * tree build into the release tree and run it (`release.mjs --yes`, which
 * interrupts the live release-tree instance). That authorization is a
 * GLOBAL operator fact — it concerns the whole container, not one slot —
 * so it lives in the CONTAINER's path manifest, `<AEK_ROOT>/aek.json5`, as
 * the `aiRelease` section: `{ "aiRelease": { "allowed": false,
 * "autoCloseNext": true } }` (2026-12-29 ruling: the switch is NOT
 * per-slot; the two slot-root copies were a duplicate source of truth).
 *
 * The second switch (S9) pre-authorizes the AI to CLOSE the AEK Next
 * instances it opened during a dev round (the next-slot backend + the dev
 * shell), so a dev-only round that never releases leaves no residual next
 * instances behind. `close-next.mjs` reads this section as its gate.
 *
 * Consumers read the manifest section, not an API:
 * - the console's "运行实例" switches write through the host route
 *   (`/api/aek/ai-release`, see `src/ai-release-api.ts`, 428 confirm rule);
 * - release scripts, `close-next.mjs` and the AI agent itself read it
 *   directly, so the switches stay meaningful even when no host is running.
 *
 * The manifest file is machine-owned canonical JSON5 (the `manifest-align`
 * schema step already re-serializes it, dropping hand comments by documented
 * design), so writing the section back as a canonical full-document
 * re-serialization follows the exact same pattern: parse the whole
 * document, set `aiRelease`, re-emit. The manifest NEVER loses its other
 * fields — unknown top-level keys survive the round-trip.
 *
 * Legacy store (pre-2026-12-29): a per-slot `<slot>/ai-release.json5` file.
 * On every read and write, missing keys are back-filled from the legacy
 * slot files (the `aek` slot wins a conflict). When the manifest ALREADY
 * exists, the back-fill persists immediately and both legacy files are
 * unlinked — the one-shot migration in the spirit of the JSON5-store
 * legacy-twin migration. When no manifest exists yet, the read back-fills
 * without writing anything (reads create no files); the NEXT write creates
 * the default manifest and persists the merged section there. A CORRUPT
 * manifest is never overwritten: reads degrade to the defaults (legacy
 * values included), writes fail with a problem instead of clobbering.
 *
 * Per-key defaults, evaluated INDEPENDENTLY (S9 ruling 2026-11-18):
 *   - `allowed`         missing / corrupt / not-a-boolean = `false`
 *     (the safe default: the AI must ask in conversation);
 *   - `autoCloseNext`   missing / corrupt / not-a-boolean = `true`
 *     (user ruling: auto-closing the AI's own dev instances is the expected
 *     behavior; only an EXPLICIT `false` opts out).
 * A valid document missing one key still defaults that key alone —
 * never "corrupt file = all fields to defaults" one-size-fits-all.
 *
 * The route layer lives in `src/ai-release-api.ts` (client-shaped tsconfig,
 * no ambient node types); the I/O half is this zero-dep package-root
 * module, same split as `runtime-api.ts` + `runtimes.mjs`.
 *
 * @module @cheezmil/coraek/ai-release
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import JSON5 from 'json5'

import { AEK_MANIFEST_FILENAME, containerOf, DEFAULT_SLOT_DIRS, manifestFor, writeDefaultManifest } from './paths.mjs'
import { readJson5Store, removeJson5Store } from './json5-store.mjs'

/** Legacy per-slot store file name (migrated into the manifest, then removed). */
export const AI_RELEASE_FILE = 'ai-release.json5'

/** The manifest section that now holds the switches. */
export const AI_RELEASE_SECTION = 'aiRelease'

/**
 * The per-key safe defaults. The two keys intentionally differ: `allowed`
 * defaults to `false` (asking is the safe behavior), `autoCloseNext` to
 * `true` (closing the AI's own dev instances is the expected behavior —
 * S9 user ruling 2026-11-18).
 */
export const AI_RELEASE_DEFAULTS = Object.freeze({
  allowed: false,
  autoCloseNext: true,
})

/** The switch keys. */
const KEYS = Object.freeze(['allowed', 'autoCloseNext'])

/**
 * @typedef {Object} AiReleaseDoc
 * @property {boolean} allowed
 * @property {boolean} autoCloseNext
 */

/**
 * @typedef {Partial<AiReleaseDoc>} AiReleasePatch
 */

/**
 * The manifest file that governs `home` — the single home of the switch
 * section. Resolved through the manifest (which claims the slot or governs
 * its container), falling back to the historical container layout.
 * @param {string} aekHome - a slot data root.
 * @returns {string} absolute manifest path.
 */
export function aiReleasePath(aekHome) {
  const manifest = manifestFor(aekHome)
  if (manifest) return manifest.file
  return join(containerOf(aekHome), AEK_MANIFEST_FILENAME)
}

/**
 * The legacy per-slot store roots, `aek` slot first (its value wins a
 * conflict). Derived from the manifest's slot table when a manifest claims
 * the homes, else from the historical container layout.
 * @param {string} aekHome
 * @returns {string[]}
 */
function legacySlotHomes(aekHome) {
  const manifest = manifestFor(aekHome)
  if (manifest) return [manifest.slots.aek, manifest.slots.next]
  const container = containerOf(aekHome)
  return [join(container, DEFAULT_SLOT_DIRS.aek), join(container, DEFAULT_SLOT_DIRS.next)]
}

/**
 * The first legacy boolean for `key` across the legacy slot stores
 * (`readJson5Store` also migrates a surviving `.json` twin); `undefined`
 * when no slot carries that key as a boolean.
 * @param {string} aekHome
 * @param {string} key
 * @returns {boolean|undefined}
 */
function legacyKey(aekHome, key) {
  for (const slot of legacySlotHomes(aekHome)) {
    /** @type {unknown} */
    let doc
    try {
      doc = readJson5Store(AI_RELEASE_FILE, slot)
    } catch {
      continue // corrupt legacy store: skip, the default stands for this key
    }
    if (doc !== null && typeof doc === 'object' && !Array.isArray(doc) && typeof doc[key] === 'boolean') {
      return /** @type {boolean} */ (doc[key])
    }
  }
  return undefined
}

/**
 * Read the manifest file's raw document; `null` text = absent file, `null`
 * doc = present-but-unparseable (a corrupt manifest must never be
 * overwritten or unlinked-over).
 * @param {string} aekHome
 * @returns {{ file: string, raw: string|null, doc: Record<string, unknown>|null }}
 */
function manifestDocument(aekHome) {
  const file = aiReleasePath(aekHome)
  const raw = existsSync(file) ? readFileSync(file, 'utf8') : null
  let doc = null
  if (raw !== null) {
    try {
      const parsed = JSON5.parse(raw)
      if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
        doc = /** @type {Record<string, unknown>} */ (parsed)
      }
    } catch {
      doc = null // corrupt: caller degrades / refuses
    }
  }
  return { file, raw, doc }
}

/**
 * The section object currently stored in the manifest, or null.
 * @param {Record<string, unknown>|null} doc
 * @returns {Record<string, unknown>|null}
 */
function sectionOf(doc) {
  if (doc === null) return null
  const section = doc[AI_RELEASE_SECTION]
  return section !== null && typeof section === 'object' && !Array.isArray(section)
    ? /** @type {Record<string, unknown>} */ (section)
    : null
}

/**
 * Back-fill the defaults from the legacy slot stores for every key the
 * manifest section does not set explicitly; when anything was back-filled
 * and the manifest exists, persist the merged section and unlink both
 * legacy stores (one-shot migration).
 * @param {string} aekHome
 * @param {{ raw: string|null, doc: Record<string, unknown>|null }} manifest
 * @param {AiReleaseDoc} doc
 */
function migrateLegacy(aekHome, manifest, doc) {
  const explicit = sectionOf(manifest.doc)
  const explicitKeys = new Set(KEYS.filter(key => explicit !== null && typeof explicit[key] === 'boolean'))
  let migrated = false
  for (const key of KEYS) {
    if (explicitKeys.has(key)) continue // explicit manifest value wins
    const legacy = legacyKey(aekHome, key)
    if (legacy === undefined) continue
    doc[key] = legacy
    migrated = true
  }
  // The legacy files are fully superseded either by the back-fill that just
  // happened or by a manifest section that already covers every key.
  const superseded = explicitKeys.size === KEYS.length
  if ((!migrated && !superseded) || manifest.raw === null || manifest.doc === null) return
  writeManifestSection(aekHome, manifest.doc, doc)
}

/**
 * Persist the switch section into the manifest document (canonical
 * full-document re-serialization — the `manifest-align` pattern, so no
 * other field can be lost) and unlink the legacy slot stores, which the
 * manifest now supersedes.
 * @param {string} aekHome
 * @param {Record<string, unknown>} doc - the parsed manifest document.
 * @param {AiReleaseDoc} section - the section values to store.
 * @returns {string[]} problems (empty on success).
 */
function writeManifestSection(aekHome, doc, section) {
  doc[AI_RELEASE_SECTION] = {
    allowed: section.allowed,
    autoCloseNext: section.autoCloseNext,
  }
  const file = aiReleasePath(aekHome)
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}`
  writeFileSync(tmp, `${JSON.stringify(doc, null, 2)}\n`, 'utf8')
  renameSync(tmp, file)
  for (const slot of legacySlotHomes(aekHome)) {
    removeJson5Store(AI_RELEASE_FILE, slot)
  }
  return []
}

/**
 * Read the switches from the manifest `aiRelease` section (back-filled from
 * the legacy slot stores on their first sight, which persists the merge).
 * Each key falls back to its own default when neither source sets it —
 * independently, so `{ "allowed": true }` (the pre-S9 shape) still yields
 * `{ allowed: true, autoCloseNext: true }`.
 * @param {string} aekHome - a slot data root.
 * @returns {AiReleaseDoc}
 */
export function readAiRelease(aekHome) {
  const doc = { ...AI_RELEASE_DEFAULTS }
  const manifest = manifestDocument(aekHome)
  const explicit = sectionOf(manifest.doc)
  for (const key of KEYS) {
    if (explicit && typeof explicit[key] === 'boolean') doc[key] = explicit[key]
  }
  migrateLegacy(aekHome, manifest, doc)
  return doc
}

/**
 * Validate a partial patch: a plain object carrying at least one known key,
 * and every carried key typed `boolean`. Returns a problem string or null.
 * @param {unknown} patch
 * @returns {string|null}
 */
function patchProblem(patch) {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) {
    return 'patch must be an object of boolean fields'
  }
  let carried = 0
  for (const key of KEYS) {
    if (key in patch) {
      if (typeof patch[key] !== 'boolean') return `${key} must be a boolean`
      carried++
    }
  }
  for (const key of Object.keys(patch)) {
    if (!KEYS.includes(key)) return `unknown switch: ${key}`
  }
  if (carried === 0) return 'pass at least one of: allowed, autoCloseNext'
  return null
}

/**
 * Persist a partial patch into the manifest `aiRelease` section, merged
 * over the stored document (absent keys keep their stored value, absent
 * stored keys keep their defaults; legacy slot-store values are picked up
 * and unlinked the same way a read would). Atomic write; a corrupt
 * manifest is reported, never clobbered.
 * @param {string} aekHome - a slot data root.
 * @param {AiReleasePatch} patch
 * @returns {{ ok: boolean, problems: string[] }}
 */
export function writeAiRelease(aekHome, patch) {
  const problems = []
  if (typeof aekHome !== 'string' || aekHome.length === 0) {
    problems.push('aekHome must be a non-empty string')
    return { ok: false, problems }
  }
  const problem = patchProblem(patch)
  if (problem) {
    problems.push(problem)
    return { ok: false, problems }
  }
  const manifest = manifestDocument(aekHome)
  if (manifest.raw !== null && manifest.doc === null) {
    problems.push(`${AEK_MANIFEST_FILENAME} 解析失败，拒绝覆盖（修复清单后重试）`)
    return { ok: false, problems }
  }
  let doc
  if (manifest.doc !== null) {
    doc = manifest.doc
  } else {
    // No manifest yet: declare the default layout first (the align step's
    // own pattern), then the section goes into the created file.
    const created = writeDefaultManifest(containerOf(aekHome))
    if (!created.written) {
      // A manifest exists but did not parse — covered by the check above.
      problems.push(`无法定位或创建 ${AEK_MANIFEST_FILENAME}`)
      return { ok: false, problems }
    }
    doc = JSON5.parse(readFileSync(created.file, 'utf8'))
    if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) {
      problems.push(`${AEK_MANIFEST_FILENAME} 解析失败，拒绝覆盖`)
      return { ok: false, problems }
    }
  }
  const next = { ...AI_RELEASE_DEFAULTS }
  const explicit = sectionOf(doc)
  for (const key of KEYS) {
    if (explicit && typeof explicit[key] === 'boolean') next[key] = explicit[key]
    else {
      const legacy = legacyKey(aekHome, key)
      if (legacy !== undefined) next[key] = legacy
    }
  }
  for (const key of KEYS) {
    if (key in patch) next[key] = /** @type {boolean} */ (patch[key])
  }
  problems.push(...writeManifestSection(aekHome, doc, next))
  return { ok: problems.length === 0, problems }
}
