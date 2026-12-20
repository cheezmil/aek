/**
 * Type declarations for the `@cheezmil/coraek/i18n-resources` zero-dep I/O
 * module (`i18n-resources.mjs`, same convention as `icon-sets.d.mts`).
 */

/** The data-root subdirectory that holds user-editable i18n resources. */
export declare const AEK_I18N_DATA_DIR: string

/**
 * The hot data directory for one plugin's i18n resources.
 * @param pluginId - the plugin's data-root identity.
 * @param aekHome - optional slot-home override (tests).
 * @returns the absolute directory `<aekHome>/i18n/<pluginId>`.
 */
export declare function aekI18nDataDir(pluginId: string, aekHome?: string): string

/**
 * Read one i18n resource file for a plugin, hot-source-first (data root, then
 * the shipped seed).
 * @param pluginId - data-root identity.
 * @param file - the bare file name, e.g. `zh-CN.json`.
 * @param seedDir - the plugin's shipped `i18n/` fallback directory.
 * @param aekHome - optional slot-home override (tests).
 * @returns the file's string content, or `undefined` when neither exists.
 */
export declare function readI18nResource(
  pluginId: string,
  file: string,
  seedDir: string,
  aekHome?: string
): string | undefined
