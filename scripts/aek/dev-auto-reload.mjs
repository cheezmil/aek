/**
 * Dev-auto-reload reader / stamp writer for the dev-loop scripts.
 *
 * The dev loop (`scripts/dev-web.ts`) serves the `next` slot; the running dev
 * shell polls the host route `/api/aek/dev-auto-reload` (served from this same
 * slot's home) and reloads the window when the build stamp advances while the
 * `autoReload` switch is on. The build scripts write the stamp here so the
 * switch + marker live under the slot's `<AEK_HOME>` exactly where the host
 * route reads them (`@cheezmil/coraek/dev-auto-reload`), the zero-dep
 * fact-file pattern `build-flags.mjs` set.
 *
 * @module scripts/aek/dev-auto-reload
 */
import { slotHome } from './shared-logic.mjs'
import {
  readDevAutoReload,
  readDevReloadStamp,
  writeDevAutoReload,
  writeDevReloadStamp,
} from '../../packages/aek/base/coraek/dev-auto-reload.mjs'

/**
 * The persisted dev-auto-reload switch of one slot (the file the slot's
 * console writes through the host route).
 * @param {'aek' | 'next'} slot - `aek` = the live current slot (1685),
 *   `next` = the dev slot (1687).
 * @returns {{ autoReload: boolean }} the switch; missing / corrupt =
 *   `true` (the dev shell follows a finished dev build by default).
 */
export function devAutoReloadForSlot(slot) {
  return readDevAutoReload(slotHome(slot))
}

/**
 * Persist the switch for one slot.
 * @param {'aek' | 'next'} slot
 * @param {boolean} on
 * @returns {{ ok: boolean, problems: string[] }}
 */
export function writeDevAutoReloadForSlot(slot, on) {
  return writeDevAutoReload(slotHome(slot), on)
}

/**
 * The current build stamp of one slot (`null` until the first recorded build).
 * @param {'aek' | 'next'} slot
 * @returns {string|null}
 */
export function devReloadStampForSlot(slot) {
  return readDevReloadStamp(slotHome(slot))
}

/**
 * Record a build completion for one slot: rewrite the stamp so the running
 * renderer's poll sees it move past its boot baseline.
 * @param {'aek' | 'next'} slot
 * @returns {{ ok: boolean, problems: string[] }}
 */
export function writeDevReloadStampForSlot(slot) {
  return writeDevReloadStamp(slotHome(slot), String(Date.now()))
}
