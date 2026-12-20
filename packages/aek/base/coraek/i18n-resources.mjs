/**
 * `@cheezmil/coraek/i18n-resources` — the zero-dependency I/O half of the
 * i18n resource serving face (same split as `icon-sets.mjs` +
 * `icon-sets-api.ts`): this module owns the node-builtin file reads; the
 * route layer (`src/i18n-resources-api.ts`) is node-builtin-free because
 * coraek's main tsconfig is a CLIENT shape (no ambient `node` types).
 *
 * Serve order for a plugin's translation file:
 *   1. `<aekHome>/i18n/<pluginId>/<file>` — the slot's user-editable HOT
 *      source (a dropped-in edit is picked up on the next fetch, no rebuild);
 *   2. `<seedDir>/<file>` — the plugin's SHIPPED seed (first-boot default,
 *      the same files the i18n gate audits).
 *
 * @module @cheezmil/coraek/i18n-resources
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { resolveAekHome } from './home.mjs'

/** The data-root subdirectory that holds user-editable i18n resources. */
export const AEK_I18N_DATA_DIR = 'i18n'

/**
 * The hot data directory for one plugin's i18n resources.
 * @param pluginId - the plugin's data-root identity.
 * @param aekHome - optional slot-home override (tests).
 * @returns the absolute directory `<aekHome>/i18n/<pluginId>`.
 */
export function aekI18nDataDir(pluginId, aekHome) {
  return join(aekHome ?? resolveAekHome(), AEK_I18N_DATA_DIR, pluginId)
}

/**
 * Read one i18n resource file for a plugin, hot-source-first.
 * @param pluginId - data-root identity.
 * @param file - the bare file name, e.g. `zh-CN.json` (the caller guards it).
 * @param seedDir - the plugin's shipped `i18n/` fallback directory.
 * @param aekHome - optional slot-home override (tests).
 * @returns the file's string content, or `undefined` when neither source
 *   exists.
 */
export function readI18nResource(pluginId, file, seedDir, aekHome) {
  const hot = join(aekI18nDataDir(pluginId, aekHome), file)
  if (existsSync(hot)) return readFileSync(hot, 'utf8')
  const seed = join(seedDir, file)
  if (existsSync(seed)) return readFileSync(seed, 'utf8')
  return undefined
}
