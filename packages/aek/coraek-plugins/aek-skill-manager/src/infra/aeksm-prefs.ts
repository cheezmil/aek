import { readFileSync } from 'node:fs'
import path from 'node:path'
import JSON5 from 'json5'
import { strictAekHomePath } from '@cheezmil/coraek/home'

/** The host-settings key owning the aeksm foreign-path takeover switch. */
export const TAKE_OVER_FOREIGN_PREF_KEY = 'aek-home.aeksm.takeOverForeign'

/** The host-settings key owning the aeksm exclusive-distribute switch
 *  (operator ruling 2026-12-28 m02891③): when distributing skills to a target
 *  agent set, strip those same skills from every non-target agent in the same
 *  host write — "分发给目标Agent时，自动取消非目标的已分发过的技能分发". */
export const EXCLUSIVE_DISTRIBUTE_PREF_KEY = 'aek-home.aeksm.exclusiveDistribute'

/**
 * Read the aeksm settings file — the slot's host-preferences file
 * (`<AEK_HOME>/preferences/aek-home.json`, JSON5), the same file the console's
 * settings panel writes through `GET/POST /api/aek/preferences`, so the web
 * switch and the `aeksm` CLI honor one setting. Zero-retention: read fresh on
 * every call, never cached (the file is tiny; a stale cache would make the
 * switch lag the UI by one process). The strict root resolution mirrors the
 * host's own preferences routes — a foreign `AEK_HOME` can never scatter a
 * second settings file into a working directory.
 * @param key - the settings key.
 * @param defaultValue - what a missing / unreadable / non-boolean value yields.
 * @returns the stored boolean, or `defaultValue`.
 */
export function readAeksmBooleanPref(key: string, defaultValue: boolean): boolean {
  try {
    const file = path.join(strictAekHomePath('preferences'), 'aek-home.json')
    const parsed: unknown = JSON5.parse(readFileSync(file, 'utf8'))
    if (parsed === null || typeof parsed !== 'object') return defaultValue
    const value = (parsed as Record<string, unknown>)[key]
    return typeof value === 'boolean' ? value : defaultValue
  } catch {
    return defaultValue
  }
}

/**
 * Whether unmanaged (foreign) same-name runtime paths are archived and
 * replaced by a distribute instead of refusing the write. ON by default
 * (operator ruling 2026-12-23): a toggle that only skips leaves the managed
 * set half-written and re-shows as OFF.
 */
export function readTakeOverForeignPref(): boolean {
  return readAeksmBooleanPref(TAKE_OVER_FOREIGN_PREF_KEY, true)
}

/**
 * Whether a user-scope distribute makes the distributed skills exclusive to
 * the target agents: every holder of the same skills outside the target set is
 * undistributed in the very same host write. ON by default (operator ruling
 * 2026-12-28 m02891③ "默认打开") — the SPA's fire-and-forget follow-up
 * (2026-12-28 m03318 failure) is superseded by this atomic host-side prune.
 */
export function readExclusiveDistributePref(): boolean {
  return readAeksmBooleanPref(EXCLUSIVE_DISTRIBUTE_PREF_KEY, true)
}
