// shell-cdp.mjs — per-slot CDP port override (m11254, 2026-12-11)
//
// Each slot's desktop shell opens a Chrome DevTools Protocol port at launch
// (`--remote-debugging-port=<port>`), taken from the static slot table
// (`SLOTS.<slot>.cdpPort`: 1686 / 1688). This store lets the operator pick a
// different port per slot from the console's 运行实例 panel: the override
// lives in the slot's own home root (`<AEK_HOME>/shell-cdp-port.json`,
// sibling of ai-release.json) and is read by the launcher
// (`launchShellForSlot`) and the kill/inspect paths (`slotOwnedPids` /
// `slotShellPids`) so a restarted shell is found on its custom port.
//
// Zero-dep module: fs/path only; every read degrades to "no override"
// (null) on missing or corrupt file — never throws, never blocks launch.

import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { SLOTS, slotConfig, slotHome } from './slots.mjs'

/** The file name inside a slot's home root. */
export const SHELL_CDP_FILE = 'shell-cdp-port.json'

/** Override range: a user-set port must be a real TCP port. */
export const SHELL_CDP_PORT_RANGE = Object.freeze({ min: 1024, max: 65535 })

/**
 * The override store path for a slot.
 * @param {string} slot 'aek' | 'next'
 * @param {Record<string, string|undefined>} [env]
 * @returns {string}
 */
export function shellCdpPath(slot, env = process.env) {
  return join(slotHome(slot, env), SHELL_CDP_FILE)
}

function isPort(value) {
  return Number.isInteger(value) && value >= SHELL_CDP_PORT_RANGE.min && value <= SHELL_CDP_PORT_RANGE.max
}

/**
 * Read the slot's CDP port override.
 * @param {string} slot
 * @param {Record<string, string|undefined>} [env]
 * @returns {number|null} null = no override (the slot table's cdpPort applies).
 */
export function readShellCdpPort(slot, env = process.env) {
  if (!Object.hasOwn(SLOTS, slot)) return null
  let path
  try {
    path = shellCdpPath(slot, env)
  } catch {
    return null
  }
  if (!existsSync(path)) return null
  try {
    const raw = readFileSync(path, 'utf8')
    if (raw.trim() === '') return null
    const parsed = JSON.parse(raw)
    const port = parsed && typeof parsed === 'object' ? parsed.port : null
    return isPort(port) ? port : null
  } catch {
    // Corrupt store: fall back to the slot table default rather than
    // blocking every launch / kill.
    return null
  }
}

/**
 * The slot's effective CDP port: the operator override when set, else the
 * slot table default.
 * @param {string} slot
 * @param {Record<string, string|undefined>} [env]
 * @returns {number}
 */
export function effectiveCdpPort(slot, env = process.env) {
  return readShellCdpPort(slot, env) ?? slotConfig(slot).cdpPort
}

/**
 * Persist (or clear) the slot's CDP port override. `null` clears it — the
 * slot table default applies again. Atomic write (tmp + rename); the file
 * is untouched on invalid input.
 * @param {string} slot
 * @param {number|null} port 1024–65535, or null to clear.
 * @param {Record<string, string|undefined>} [env]
 * @returns {{ok: boolean, problems: string[]}}
 */
export function writeShellCdpPort(slot, port, env = process.env) {
  if (!Object.hasOwn(SLOTS, slot)) return { ok: false, problems: [`unknown slot '${slot}'`] }
  if (port !== null && !isPort(port)) {
    return {
      ok: false,
      problems: [`port must be an integer ${SHELL_CDP_PORT_RANGE.min}–${SHELL_CDP_PORT_RANGE.max}`],
    }
  }
  const path = shellCdpPath(slot, env)
  mkdirSync(dirname(path), { recursive: true })
  if (port === null || port === slotConfig(slot).cdpPort) {
    // No need to persist the table default — delete the file so "no
    // override" is the on-disk truth.
    try {
      if (existsSync(path)) unlinkSync(path)
    } catch {
      /* best-effort clear; a stale file is harmless (read validates it) */
    }
    return { ok: true, problems: [] }
  }
  const tmp = `${path}.tmp`
  writeFileSync(tmp, JSON.stringify({ port }, null, 2) + '\n', 'utf8')
  renameSync(tmp, path)
  return { ok: true, problems: [] }
}
