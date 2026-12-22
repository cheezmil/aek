/**
 * Type declarations for `@cheezmil/coraek/plugin-roots` (per-slot extra
 * plugin roots — out-of-repo personal A2 plugins declared in
 * `<AEK_HOME>/plugin-roots.json5`).
 *
 * @module @cheezmil/coraek/plugin-roots
 */

/**
 * The plugin-roots declaration file name inside a slot's data root.
 */
export declare const PLUGIN_ROOTS_FILE: string

/**
 * Absolute path of the plugin-roots declaration file for the current slot
 * (resolved through `AEK_HOME`, never hardcoded).
 * @param env - environment override (default `process.env`).
 */
export declare function pluginRootsPath(env?: NodeJS.ProcessEnv): string

/**
 * Read the extra plugin roots declared for the current slot. Each entry must
 * be an absolute path to an existing directory whose immediate children are
 * plugin package directories. Missing / unreadable / malformed files yield
 * an empty array (never an error).
 * @param env - environment override (default `process.env`).
 */
export declare function extraPluginRoots(env?: NodeJS.ProcessEnv): string[]
