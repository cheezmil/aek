/** Type surface for the dependency-free `@cheezmil/coraek/home` subpath. */

export declare const AEK_HOME_ENV: 'AEK_HOME'
export declare const AEK_ROOT_ENV: 'AEK_ROOT'
export declare const DSH_HOME_ENV: 'DSH_HOME'
export declare const AEK_HOME_DIRNAME: '.aek'
export declare const AEK_DEFAULT_SLOT_DIRNAME: 'current'

/**
 * Normalize a raw `AEK_HOME` / `AEK_ROOT` env value to an absolute path that is
 * NEVER anchored to the caller's working directory: a bare relative value (or a
 * leading `~`) is anchored to the OS home directory; absolute values pass
 * through unchanged; an empty value stays empty.
 */
export declare function normalizeAekHomeEnvValue(value: string): string

/** The container that holds every slot's data root (`~/.aek`). */
export declare function resolveAekRoot(
  env?: Record<string, string | undefined>,
): string

export declare function resolveAekHome(
  env?: Record<string, string | undefined>,
): string

/** Absolute data root of one slot, read from `<container>/aek.yaml`. */
export declare function resolveDefaultSlotHome(
  slot: 'aek' | 'next',
  env?: Record<string, string | undefined>,
): string

/**
 * Join segments under the data root. The FIRST segment is looked up in the
 * manifest `dirs` table, so a renamed folder is followed automatically.
 */
export declare function aekHomePath(...segments: string[]): string

/** Absolute path of the container's backups directory. */
export declare function aekBackupsPath(...segments: string[]): string

export declare function applyAekHomeEnvironment(
  env?: Record<string, string | undefined>,
): string
