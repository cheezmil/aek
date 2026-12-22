/**
 * Type declarations for `@cheezmil/coraek/dev-auto-reload` (the dev-loop
 * "auto-reload the shell after a dev-web build" switch + its build stamp).
 *
 * @module @cheezmil/coraek/dev-auto-reload
 */

/** The switch file name inside the AEK home directory. */
export declare const DEV_AUTO_RELOAD_FILE: 'dev-auto-reload.json5'

/** The build-stamp file name inside the AEK home directory. */
export declare const DEV_RELOAD_STAMP_FILE: 'dev-reload-stamp.json5'

/**
 * The safe default. Unlike `ai-release.allowed` (default off) this defaults
 * ON: a dev shell that follows a finished dev build is the expected dev
 * behavior, so an absent file means "keep auto-reloading".
 */
export declare const DEV_AUTO_RELOAD_DEFAULTS: Readonly<{
  autoReload: true
}>

/** The switch document. Missing / corrupt file = `{ autoReload: true }`. */
export interface DevAutoReloadDoc {
  /**
   * Whether the running dev shell should reload itself when a dev-web
   * console build finishes (the dev loop writes the build stamp; the shell
   * polls it and reloads while this is on).
   */
  autoReload: boolean
}

/** The store path inside the AEK home. */
export declare function devAutoReloadPath(aekHome: string): string

/** Read the switch (missing / corrupt / not-a-boolean = `{ autoReload: true }`, never an error). */
export declare function readDevAutoReload(aekHome: string): DevAutoReloadDoc

/** Persist the switch (atomic tmp + rename). */
export declare function writeDevAutoReload(
  aekHome: string,
  on: boolean,
): { ok: boolean; problems: string[] }

/** The stamp store path inside the AEK home. */
export declare function devReloadStampPath(aekHome: string): string

/**
 * Read the dev build stamp. Returns the `ts` marker when a stamp is present,
 * or `null` when no build has been recorded (the normal "nothing new" case).
 * Never throws on a missing / corrupt file.
 */
export declare function readDevReloadStamp(aekHome: string): string | null

/** Write the dev build stamp (atomic tmp + rename); one call per finished build. */
export declare function writeDevReloadStamp(
  aekHome: string,
  ts: string,
): { ok: boolean; problems: string[] }
