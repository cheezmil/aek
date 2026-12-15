/**
 * Type declarations for `scripts/aek/dev-auto-reload.mjs` (the dev-loop
 * auto-reload switch reader + build-stamp writer for the dev scripts,
 * 2026-12-15).
 */

/** The persisted dev-auto-reload switch. Missing / corrupt file = ON default. */
export interface DevAutoReloadDoc {
  /** Whether the dev shell should reload itself when a dev-web build lands. */
  autoReload: boolean
}

/**
 * The persisted dev-auto-reload switch of one slot.
 * @param slot - `aek` = the live current slot, `next` = the dev slot.
 * @returns the switch; missing / corrupt = `{ autoReload: true }`.
 */
export declare function devAutoReloadForSlot(slot: 'aek' | 'next'): DevAutoReloadDoc

/**
 * Persist the dev-auto-reload switch for one slot.
 * @param slot - the slot whose console wrote the switch.
 * @param on - the switch value.
 * @returns `{ ok: true, problems: [] }` on success, problems on refusal.
 */
export declare function writeDevAutoReloadForSlot(slot: 'aek' | 'next', on: boolean): { ok: boolean; problems: string[] }

/**
 * The current dev build stamp of one slot.
 * @param slot - the slot whose dev loop recorded a build.
 * @returns the `ts` marker string, or `null` until the first recorded build.
 */
export declare function devReloadStampForSlot(slot: 'aek' | 'next'): string | null

/**
 * Record a dev build completion for one slot (rewrite the stamp so the
 * running renderer's poll sees it move past its boot baseline).
 * @param slot - the slot whose dev loop just finished a console build.
 * @returns `{ ok: true, problems: [] }` on success, problems on refusal.
 */
export declare function writeDevReloadStampForSlot(slot: 'aek' | 'next'): { ok: boolean; problems: string[] }
