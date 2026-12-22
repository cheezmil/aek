/**
 * Per-slot extra plugin roots (A2 out-of-repo 个人独享的插件，不对外公开).
 *
 * The console roster and the plugin-panel aggregation (`aek-websearch`'s
 * `scanPackageDirs`) walk the repository tree (dev) or the install scope dir
 * (production). A user's personal A2 plugins live OUTSIDE the repository
 * (a private plugins directory the user keeps under their own home), so the
 * per-slot data root declares them: `<AEK_HOME>/plugin-roots.json5` —
 *
 *   { "roots": [ "/abs/dir/containing/plugin/packages" ] }
 *
 * Each root is a directory whose IMMEDIATE children are plugin package
 * directories (each with its own `package.json`). The file is per-slot local
 * data (the running slot pins `AEK_HOME`), so machine-specific absolute paths
 * are allowed HERE — unlike repository source, which never hardcodes them.
 *
 * Read-only and defensive: a missing / unreadable / malformed file yields an
 * empty list; it must never take the host down. Invalid entries (non-string,
 * relative, or not an existing directory) are silently skipped.
 *
 * @module @cheezmil/coraek/plugin-roots
 */

import { existsSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { resolveAekHome } from './home.mjs'
import { readJson5Store } from './json5-store.mjs'

/** The plugin-roots declaration file name inside a slot's data root. */
export const PLUGIN_ROOTS_FILE = 'plugin-roots.json5'

/**
 * Absolute path of the plugin-roots declaration file for the current slot.
 * @param {NodeJS.ProcessEnv} [env] - environment override (default process.env).
 * @returns {string} the file path (may not exist yet).
 */
export function pluginRootsPath(env = process.env) {
  return join(resolveAekHome(env), PLUGIN_ROOTS_FILE)
}

/**
 * Read the extra plugin roots declared for the current slot.
 * @param {NodeJS.ProcessEnv} [env] - environment override (default process.env).
 * @returns {string[]} absolute, existing root directories (empty when the
 * file is absent or every entry is invalid).
 */
export function extraPluginRoots(env = process.env) {
  let doc
  try {
    doc = readJson5Store(PLUGIN_ROOTS_FILE, resolveAekHome(env))
  } catch {
    // a corrupt store (or an unmigratable legacy twin) yields the empty
    // list — this module must never take the host down.
    return []
  }
  const list = doc && Array.isArray(doc.roots) ? doc.roots : []
  const out = []
  for (const entry of list) {
    if (typeof entry !== 'string' || entry.trim() === '') continue
    const dir = entry.trim()
    if (!isAbsolute(dir)) continue
    if (!existsSync(dir)) continue
    out.push(dir)
  }
  return out
}
