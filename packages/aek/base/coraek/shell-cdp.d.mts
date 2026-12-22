/**
 * Type declarations for `@cheezmil/coraek/shell-cdp` — the per-slot CDP port
 * override store (m11254, 2026-12-11).
 *
 * The desktop shell of each slot opens a Chrome DevTools Protocol port at
 * launch. The operator can override that port per slot from the console's
 * 运行实例 panel; the override lives in the slot's own home root and is read
 * by the launcher and the kill/inspect paths so a restarted shell is found
 * on its custom port.
 *
 * @module @cheezmil/coraek/shell-cdp
 */

/** A builtin slot name. */
export type ShellCdpSlot = 'aek' | 'next'

/** The file name inside a slot's home root. */
export declare const SHELL_CDP_FILE: 'shell-cdp-port.json5'

/** The valid range for a user-set port. */
export declare const SHELL_CDP_PORT_RANGE: Readonly<{
  min: number
  max: number
}>

/** The override store path inside a slot's home root. */
export declare function shellCdpPath(slot: ShellCdpSlot, env?: Record<string, string | undefined>): string

/**
 * Read the slot's CDP port override.
 * @returns The override port, or `null` when absent/corrupt (the slot table's
 *   `cdpPort` applies then).
 */
export declare function readShellCdpPort(
  slot: ShellCdpSlot,
  env?: Record<string, string | undefined>,
): number | null

/** The slot's effective CDP port: the override when set, else the slot table default. */
export declare function effectiveCdpPort(
  slot: ShellCdpSlot,
  env?: Record<string, string | undefined>,
): number

/**
 * Persist (or clear) the slot's CDP port override. `null` clears it.
 * @returns `{ ok, problems }`; the file is untouched on invalid input.
 */
export declare function writeShellCdpPort(
  slot: ShellCdpSlot,
  port: number | null,
  env?: Record<string, string | undefined>,
): { ok: boolean; problems: string[] }
