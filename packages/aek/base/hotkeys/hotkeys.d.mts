/**
 * Type declarations for `@cheezmil/hotkeys` — the standard
 * keyboard-shortcut module (capture / parse / match / render). See the
 * module doc in `hotkeys.mjs` for the contract.
 *
 * @module @cheezmil/hotkeys
 */

/** The three platforms the module understands. */
export type HotkeyPlatform = 'mac' | 'win' | 'linux'

/** The parsed, platform-interpreted shape of one hotkey binding. */
export interface HotkeyBinding {
  /** ⌘ (mac). On the other OS a stored `Command` token is read as Ctrl. */
  meta: boolean
  /** ⌥ / Alt. */
  alt: boolean
  /** ⌃ / Ctrl. */
  ctrl: boolean
  /** ⇧ / Shift. */
  shift: boolean
  /** The final key token, lowercase: `s`, `5`, `f1`, `space`, `up`, … */
  key: string
}

/** The structural subset of a keydown event the module reads. */
export interface HotkeyEventLike {
  readonly key: string
  readonly code: string
  readonly repeat: boolean
  readonly metaKey: boolean
  readonly ctrlKey: boolean
  readonly altKey: boolean
  readonly shiftKey: boolean
}

/** Why a capture was rejected. */
export type HotkeyRejectReason = 'needModifier' | 'invalidKey'

/** The capture result: a binding, or the rejection reason. */
export type HotkeyCapture =
  | { ok: true; binding: HotkeyBinding }
  | { ok: false; reason: HotkeyRejectReason }

/** The three platforms the module understands (the const tuple). */
export declare const HOTKEY_PLATFORMS: readonly ['mac', 'win', 'linux']

/**
 * Detect the platform this code runs on: `process.platform` when Node is
 * present (Electron main), otherwise the user agent (a pure browser / a
 * renderer without Node).
 */
export declare function detectHotkeyPlatform(): HotkeyPlatform

/**
 * Map a physical `KeyboardEvent.code` to the storable key token
 * (`KeyS` → `s`, `Digit5` / `Numpad5` → `5`, `F5` → `f5`, `Space` →
 * `space`, …) or `undefined` for non-storable codes (punctuation, the
 * modifier keys themselves).
 */
export declare function hotkeyCodeToToken(code: string): string | undefined

/**
 * Normalize a `KeyboardEvent.key` to the lowercase form (`' '` → `'space'`,
 * `'ArrowUp'` → `'up'`). The result is only accepted as a key token when it
 * is one — non-Latin layout characters are not.
 */
export declare function hotkeyNormalizeKey(key: string): string

/**
 * Parse a stored accelerator string (`Command+Option+S`, …) into a
 * platform-interpreted binding. Bare keys and Shift-only combinations are
 * never accepted; unparseable / empty → `undefined` (the hotkey is off).
 */
export declare function parseHotkeyBinding(
  value: string | undefined,
  platform?: HotkeyPlatform,
): HotkeyBinding | undefined

/**
 * Capture a keydown into a binding (the click-to-capture recorder
 * primitive): the key token comes from the physical code, at least one
 * strong modifier (⌘/⌃/⌥ on macOS; Ctrl/Alt elsewhere) must be held.
 */
export declare function hotkeyFromEvent(
  event: HotkeyEventLike,
  platform?: HotkeyPlatform,
): HotkeyCapture

/**
 * Does this live keydown fire the binding? Exact modifier match, no
 * auto-repeat, layout-independent key (a Latin / digit `event.key` wins
 * when equal, otherwise the physical `event.code` fallback — the macOS
 * ⌥S → `σ` fix).
 */
export declare function hotkeyMatches(
  binding: HotkeyBinding,
  event: HotkeyEventLike,
  platform?: HotkeyPlatform,
): boolean

/**
 * The platform-native accelerator string for a binding (what an Electron
 * shell hands to `globalShortcut.register`, what the recorder stores):
 * `Command+Option+S` on macOS, `Ctrl+Alt+S` elsewhere.
 */
export declare function hotkeyToAccelerator(
  binding: HotkeyBinding,
  platform?: HotkeyPlatform,
): string

/**
 * The human display form of a binding: `⌃⌥⇧⌘K` on macOS (Apple HIG order),
 * `Ctrl+Alt+K` elsewhere.
 */
export declare function formatHotkey(
  binding: HotkeyBinding,
  platform?: HotkeyPlatform,
): string
