/**
 * `@cheezmil/coraek/dev-auto-reload` — the dev-loop "auto-reload the shell
 * after a dev-web build" switch + the build-stamp fact it watches.
 *
 * The dev loop (`scripts/dev-web.ts`) runs `vite build --watch` against the
 * aek-web console and rewrites `apps/aek-web/dist`. The dev shell (the slot's
 * Electron window, the webui debug surface) loads that dist from the slot's
 * host, but the host is a plain static server: it keeps serving the URL while
 * the running renderer still holds the PREVIOUS in-memory bundle. A rebuild
 * therefore does not reach the open shell until somebody reloads it — the
 * "I edited the UI but the shell is stale" trap. This module closes that gap
 * with two persisted facts under `<AEK_HOME>`:
 *
 *   `dev-auto-reload.json`   = `{ "autoReload": true }`
 *     the operator's switch, written through the host route
 *     (`/api/aek/dev-auto-reload`, see `src/dev-auto-reload-api.ts`).
 *
 *   `dev-reload-stamp.json`  = `{ "ts": "<ms>" }`
 *     the dev build's completion marker. `dev-web.ts` rewrites it whenever a
 *     console build lands; the running renderer polls the host route for the
 *     stamp and, while `autoReload` is on, reloads the window when the stamp
 *     moves past the one it booted with.
 *
 * Per-key default, evaluated independently (same convention as `ai-release.mjs`):
 *   - `autoReload`   missing / corrupt / not-a-boolean = `true`
 *     (user ruling 2026-12-15: the dev shell SHOULD follow a finished dev
 *     build automatically; only an explicit `false` opts out).
 *
 * The stamp file is a dev-only fact: absent means "no build since boot", so a
 * reader returns `null` rather than an error.
 *
 * Zero-dependency I/O half at the package root (node builtins allowed, same
 * convention as `ai-release.mjs` / `build-flags.mjs`); the route layer lives
 * in `src/dev-auto-reload-api.ts` (client-shaped tsconfig, no ambient node
 * types).
 *
 * @module @cheezmil/coraek/dev-auto-reload
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** The switch file name inside the AEK home directory. */
export const DEV_AUTO_RELOAD_FILE = 'dev-auto-reload.json'

/** The build-stamp file name inside the AEK home directory. */
export const DEV_RELOAD_STAMP_FILE = 'dev-reload-stamp.json'

/**
 * The safe default. Unlike `ai-release.allowed` (default off, ask in
 * conversation) this one defaults ON: a dev shell that follows a finished
 * dev build is the expected dev behavior, so the absence of a file means
 * "keep auto-reloading", not "stop".
 */
export const DEV_AUTO_RELOAD_DEFAULTS = Object.freeze({
  autoReload: true,
})

/** The store path inside the AEK home. */
export function devAutoReloadPath(aekHome) {
  return join(aekHome, DEV_AUTO_RELOAD_FILE)
}

/**
 * Read the switch. Missing / corrupt / not-a-boolean = the default
 * `{ autoReload: true }`, never an error.
 * @param {string} aekHome
 * @returns {{ autoReload: boolean }}
 */
export function readDevAutoReload(aekHome) {
  const doc = { ...DEV_AUTO_RELOAD_DEFAULTS }
  let raw
  try {
    raw = readFileSync(devAutoReloadPath(aekHome), 'utf8')
  } catch {
    return doc
  }
  try {
    const parsed = JSON.parse(raw)
    if (typeof parsed?.autoReload === 'boolean') doc.autoReload = parsed.autoReload
  } catch {
    // corrupt file: the default stands
  }
  return doc
}

/**
 * Persist the switch (atomic tmp + rename).
 * @param {string} aekHome
 * @param {boolean} on
 * @returns {{ ok: boolean, problems: string[] }}
 */
export function writeDevAutoReload(aekHome, on) {
  const problems = []
  if (typeof on !== 'boolean') {
    problems.push('autoReload must be a boolean')
    return { ok: false, problems }
  }
  if (typeof aekHome !== 'string' || aekHome.length === 0) {
    problems.push('aekHome must be a non-empty string')
    return { ok: false, problems }
  }
  const target = devAutoReloadPath(aekHome)
  const tmp = join(dirname(target), `${DEV_AUTO_RELOAD_FILE}.tmp`)
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(tmp, JSON.stringify({ autoReload: on }, null, 2) + '\n', 'utf8')
  renameSync(tmp, target)
  return { ok: true, problems }
}

/** The stamp store path inside the AEK home. */
export function devReloadStampPath(aekHome) {
  return join(aekHome, DEV_RELOAD_STAMP_FILE)
}

/**
 * Read the dev build stamp. Returns the `ts` string when a stamp is present,
 * or `null` when there has been no recorded build (the normal "nothing new"
 * case). Never throws on a missing / corrupt file.
 * @param {string} aekHome
 * @returns {string|null}
 */
export function readDevReloadStamp(aekHome) {
  if (!existsSync(devReloadStampPath(aekHome))) return null
  let raw
  try {
    raw = readFileSync(devReloadStampPath(aekHome), 'utf8')
  } catch {
    return null
  }
  try {
    const parsed = JSON.parse(raw)
    const ts = parsed?.ts
    return typeof ts === 'string' ? ts : null
  } catch {
    return null
  }
}

/**
 * Write the dev build stamp (atomic tmp + rename). The dev loop calls this
 * once per finished console build.
 * @param {string} aekHome
 * @param {string} ts - a monotonically-advancing marker (epoch ms as a string).
 * @returns {{ ok: boolean, problems: string[] }}
 */
export function writeDevReloadStamp(aekHome, ts) {
  const problems = []
  if (typeof ts !== 'string' || ts.length === 0) {
    problems.push('ts must be a non-empty string')
    return { ok: false, problems }
  }
  if (typeof aekHome !== 'string' || aekHome.length === 0) {
    problems.push('aekHome must be a non-empty string')
    return { ok: false, problems }
  }
  const target = devReloadStampPath(aekHome)
  const tmp = join(dirname(target), `${DEV_RELOAD_STAMP_FILE}.tmp`)
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(tmp, JSON.stringify({ ts }, null, 2) + '\n', 'utf8')
  renameSync(tmp, target)
  return { ok: true, problems }
}
