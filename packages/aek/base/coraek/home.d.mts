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
 * Is this absolute path a data root a slot on this machine may actually use
 * (manifest-declared slot, historical `<container>/current|next`, or a lane
 * root `<container>/lanes/<name>`)?
 */
export declare function isAekSlotRoot(
  home: string,
  env?: Record<string, string | undefined>,
): boolean

/**
 * `resolveAekHome` with a foreign-root check: an `AEK_HOME` value is honored
 * only when {@link isAekSlotRoot} accepts it; anything else is ignored with a
 * one-time warning and the container manifest's default slot is used.
 */
export declare function resolveAekHomeStrict(
  env?: Record<string, string | undefined>,
): string

/**
 * Join segments under the data root. The FIRST segment is looked up in the
 * manifest `dirs` table, so a renamed folder is followed automatically.
 */
export declare function aekHomePath(...segments: string[]): string

/**
 * `aekHomePath` on the strict root: manifest-aware, and a foreign `AEK_HOME`
 * can never scatter data into the caller's working directory.
 */
export declare function strictAekHomePath(...segments: string[]): string

/** Absolute path of the container's backups directory. */
export declare function aekBackupsPath(...segments: string[]): string

export declare function applyAekHomeEnvironment(
  env?: Record<string, string | undefined>,
): string
