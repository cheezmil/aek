/**
 * `@cheezmil/hotkeys` — THE standard keyboard-shortcut module:
 * capture, parse, match, and render user-defined hotkey bindings.
 *
 * Who reads this file
 * -------------------
 * - the aek-web console (browser / Electron renderer): the click-to-capture
 *   recorder (`hotkey-recorder.tsx` captures with `hotkeyFromEvent`, the
 *   sidebar-toggle listener in `Home.tsx` matches with `hotkeyMatches`),
 * - the Electron shell main process: the `globalShortcut` poll registers the
 *   platform-native accelerator rendered by `hotkeyToAccelerator`,
 * - any other aek / coraek package (plugin, shell) that needs a user-defined
 *   keyboard shortcut (store the binding as the accelerator string, match
 *   live keydowns with
 *   `parseHotkeyBinding` + `hotkeyMatches`, display with `formatHotkey`).
 *
 * This module owns the WHOLE hotkey lifecycle so no consumer invents its
 * own matching rules (the 2026-12-15 incident: a hand-rolled
 * `event.key`-only matcher silently broke on macOS because Option
 * rewrites the US-layout character — ⌥S is `σ`, not `s`):
 *
 * 1. STORE form = a platform-neutral accelerator string (Electron grammar):
 *    `Command+Option+S` / `Ctrl+Alt+S` / … The written `Command` token is
 *    interpreted per machine: on macOS it means ⌘, on every other OS it
 *    means Ctrl (user spec: command=ctrl, option=alt) — the string travels
 *    with the data root, the interpretation follows the machine.
 * 2. CAPTURE = `hotkeyFromEvent` (the click-to-capture recorder). The key
 *    token is derived from `event.code` (the physical key), not `event.key`
 *    (the layout character), so capture works on Dvorak / Colemak /
 *    non-Latin layouts alike.
 * 3. MATCH = `hotkeyMatches`: EXACT modifier flags (an extra modifier held
 *    does NOT fire the binding — deliberately NOT hotkeys-js's
 *    includes-semantics) + layout-independent key: a Latin / digit
 *    `event.key` wins when it equals the stored key (Dvorak-friendly),
 *    otherwise the physical `event.code` fallback matches (this is what
 *    makes ⌘⌥S fire even though macOS reports `event.key === 'σ'` —
 *    `event.code === 'KeyS'`).
 * 4. RENDER = `formatHotkey` (human display: `⌃⌥⇧⌘K` on macOS HIG order,
 *    `Ctrl+Alt+K` elsewhere) and `hotkeyToAccelerator` (the Electron
 *    grammar string a shell registers with `globalShortcut`).
 *
 * Zero dependencies, zero I/O: the module is pure logic over strings and
 * structural event shapes, so it bundles into a browser SPA, runs in an
 * Electron main process, and works in any coraek plugin. It is DOM-free on
 * purpose (structural `HotkeyEventLike`, not `KeyboardEvent`) so Node-only
 * consumers typecheck without a DOM lib.
 *
 * @module @cheezmil/hotkeys
 */

/** The three platforms the module understands. */
export const HOTKEY_PLATFORMS = /** @type {const} */ (['mac', 'win', 'linux'])

/**
 * Detect the platform this code runs on.
 * - Electron main / any Node: `process.platform` is authoritative.
 * - a pure browser / a renderer without Node: the user agent.
 * @returns {'mac' | 'win' | 'linux'}
 */
export function detectHotkeyPlatform() {
  try {
    if (typeof process !== 'undefined' && typeof process.platform === 'string') {
      return process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'win' : 'linux'
    }
  } catch {
    // `process` is declared-but-absent in some runtimes; fall through.
  }
  if (typeof navigator !== 'undefined' && typeof navigator.userAgent === 'string') {
    if (/Mac/i.test(navigator.userAgent)) return 'mac'
    if (/Win/i.test(navigator.userAgent)) return 'win'
  }
  return 'linux'
}

// ---------------------------------------------------------------------------
// Key tokens
// ---------------------------------------------------------------------------

/** Named key tokens and their physical `KeyboardEvent.code` values. */
const NAMED_KEY_CODES = Object.freeze({
  space: 'Space',
  enter: 'Enter',
  tab: 'Tab',
  backspace: 'Backspace',
  delete: 'Delete',
  escape: 'Escape',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  up: 'ArrowUp',
  down: 'ArrowDown',
  left: 'ArrowLeft',
  right: 'ArrowRight',
})

/** Physical code → named token (the inverse of {@link NAMED_KEY_CODES}). */
const CODE_TO_NAMED_TOKEN = Object.freeze(
  Object.fromEntries(Object.entries(NAMED_KEY_CODES).map(([token, code]) => [code, token])),
)

/**
 * Every storable key token: `a`-`z`, `0`-`9`, `f1`-`f35` (Electron's
 * accelerator grammar accepts F1-F35; hardware keyboards top out at F24),
 * plus the named keys. A captured / stored hotkey ALWAYS lands in this set.
 */
const ACCEPTED_KEY_TOKENS = new Set([
  ...'abcdefghijklmnopqrstuvwxyz'.split(''),
  ...'0123456789'.split(''),
  ...Array.from({ length: 35 }, (_, index) => `f${index + 1}`),
  ...Object.keys(NAMED_KEY_CODES),
])

/**
 * Map a physical `KeyboardEvent.code` to the storable key token
 * (layout-INDEPENDENT — the token is the physical key, not the layout
 * character, which is what makes capture work on Dvorak / non-Latin
 * layouts). Letters `KeyA`-`KeyZ` → `a`-`z`, `Digit0`-`Digit9` and
 * `Numpad0`-`Numpad9` → `0`-`9`, `F1`-`F24` → `f1`-`f24`, named keys per
 * the table above.
 * @param {string} code - the `KeyboardEvent.code` (e.g. `'KeyS'`).
 * @returns the lowercase key token, or `undefined` when the code is not a
 *   storable hotkey key (punctuation, punctuation-heavy layout keys, the
 *   modifier keys themselves, …).
 */
export function hotkeyCodeToToken(code) {
  if (typeof code !== 'string' || code === '') return undefined
  const letter = /^Key([A-Z])$/.exec(code)
  if (letter !== null) return letter[1].toLowerCase()
  const digit = /^Digit([0-9])$/.exec(code)
  if (digit !== null) return digit[1]
  const numpad = /^Numpad([0-9])$/.exec(code)
  if (numpad !== null) return numpad[1]
  if (code === 'NumpadEnter') return 'enter'
  const fn = /^F([1-9][0-9]?)$/.exec(code)
  if (fn !== null) return `f${fn[1]}`
  return CODE_TO_NAMED_TOKEN[code]
}

/**
 * Normalize a `KeyboardEvent.key` (the layout character) to the storable
 * lowercase form: `' '` → `'space'`, `'ArrowUp'` → `'up'`, everything else
 * lower-cased. The result is only ACCEPTED when it is in the key-token
 * set; non-Latin layout characters (Cyrillic `ы` for `KeyS`, Option-
 * rewritten `σ`, …) are NOT in the set, which is exactly when the caller
 * falls back to the physical code.
 * @param {string} key - the `KeyboardEvent.key`.
 * @returns the normalized token (may not be an accepted key token).
 */
export function hotkeyNormalizeKey(key) {
  if (key === ' ') return 'space'
  switch (String(key).toLowerCase()) {
    case 'arrowup': return 'up'
    case 'arrowdown': return 'down'
    case 'arrowleft': return 'left'
    case 'arrowright': return 'right'
    default: return String(key).toLowerCase()
  }
}

// ---------------------------------------------------------------------------
// Parse (store string → binding)
// ---------------------------------------------------------------------------

/**
 * Parse a stored accelerator string into a platform-interpreted binding.
 *
 * Grammar: `Modifier[+Modifier…]+Key`, modifier tokens
 * `command|cmd|meta` (the "command" token: ⌘ on macOS, Ctrl elsewhere —
 * the cross-platform rule), `control|ctrl`, `option|alt|altgr`,
 * `shift`; the key is the last token. A bare key (no modifier) and
 * Shift-only combinations are NEVER accepted — they would hijack ordinary
 * typing.
 *
 * @param {string | undefined} value - the stored setting
 *   (e.g. `Command+Option+S`); `''` / undefined / unparseable → `undefined`
 *   (the hotkey is disabled).
 * @param {'mac' | 'win' | 'linux'} [platform] - which machine interprets
 *   the string; defaults to {@link detectHotkeyPlatform}.
 * @returns the binding, or `undefined` when the hotkey is off.
 */
export function parseHotkeyBinding(value, platform) {
  if (typeof value !== 'string') return undefined
  const resolved = platform ?? detectHotkeyPlatform()
  const tokens = value.split('+').map(token => token.trim()).filter(token => token !== '')
  if (tokens.length < 2) return undefined
  const key = tokens[tokens.length - 1].toLowerCase()
  if (!ACCEPTED_KEY_TOKENS.has(key)) return undefined
  /** @type {{ meta: boolean, alt: boolean, ctrl: boolean, shift: boolean, key: string }} */
  const binding = { meta: false, alt: false, ctrl: false, shift: false, key }
  for (let i = 0; i < tokens.length - 1; i++) {
    switch (tokens[i].toLowerCase()) {
      case 'command':
      case 'cmd':
      case 'meta':
        // The cross-platform rule: the written "Command" means ⌘ on macOS,
        // plain Ctrl everywhere else (command=ctrl).
        if (resolved === 'mac') binding.meta = true
        else binding.ctrl = true
        break
      case 'control':
      case 'ctrl':
        binding.ctrl = true
        break
      case 'option':
      case 'alt':
      case 'altgr':
        binding.alt = true
        break
      case 'shift':
        binding.shift = true
        break
      default:
        return undefined
    }
  }
  if (!binding.meta && !binding.alt && !binding.ctrl) return undefined
  return binding
}

// ---------------------------------------------------------------------------
// Capture (live keydown → binding)
// ---------------------------------------------------------------------------

/**
 * Capture a keydown into a hotkey binding (the click-to-capture recorder
 * primitive). The key token comes from the PHYSICAL code (layout-
 * independent); a missing / unknown code falls back to the normalized
 * `event.key` (synthetic events without a code, e.g. in tests).
 *
 * Rules (the recorder contract, 2026-12-15):
 * - at least one "strong" modifier must be held: ⌘ or ⌃ or ⌥/Alt on
 *   macOS; Ctrl or Alt on the other OS (a lone Shift is not a hotkey —
 *   typing must stay possible; the non-mac Windows key is not a hotkey
 *   modifier here);
 * - the key must be a storable token ({@link hotkeyCodeToToken}).
 *
 * @param {import('./hotkeys.d.mts').HotkeyEventLike} event - the keydown.
 * @param {'mac' | 'win' | 'linux'} [platform]
 * @returns `{'ok': true, 'binding': …}` on success, or
 *   `{'ok': false, 'reason': 'needModifier' | 'invalidKey'}`.
 */
export function hotkeyFromEvent(event, platform) {
  const resolved = platform ?? detectHotkeyPlatform()
  let token = hotkeyCodeToToken(event.code)
  if (token === undefined) {
    // Synthetic events (tests, CDP) sometimes carry no code: fall back to
    // the normalized layout character, accepted only if it is a key token.
    const normalized = hotkeyNormalizeKey(event.key)
    if (ACCEPTED_KEY_TOKENS.has(normalized)) token = normalized
  }
  if (token === undefined) return { ok: false, reason: 'invalidKey' }
  const meta = resolved === 'mac' ? Boolean(event.metaKey) : false
  const ctrl = Boolean(event.ctrlKey)
  const alt = Boolean(event.altKey)
  if (!meta && !ctrl && !alt) {
    // A bare key or a Shift-only press: not capturable.
    return { ok: false, reason: 'needModifier' }
  }
  return { ok: true, binding: { meta, alt, ctrl, shift: Boolean(event.shiftKey), key: token } }
}

// ---------------------------------------------------------------------------
// Match (live keydown vs stored binding)
// ---------------------------------------------------------------------------

/**
 * Does this live keydown fire the binding?
 *
 * - EXACT modifier match (all four flags must line up; an extra modifier
 *   held does NOT fire the binding — deliberately strict, unlike
 *   hotkeys-js's includes-semantics), no auto-repeat.
 * - layout-independent key: a Latin / digit `event.key` equal to the
 *   stored key matches directly (Dvorak / Colemak friendly); otherwise the
 *   PHYSICAL code fallback matches — this is the macOS ⌥S → `σ` fix:
 *   the event reports `key === 'σ'` but `code === 'KeyS'`, and the stored
 *   key is `s`.
 *
 * @param {import('./hotkeys.d.mts').HotkeyBinding} binding - a parsed hotkey.
 * @param {import('./hotkeys.d.mts').HotkeyEventLike} event - the keydown.
 * @param {'mac' | 'win' | 'linux'} [platform]
 * @returns true only on an exact match.
 */
export function hotkeyMatches(binding, event, platform) {
  const resolved = platform ?? detectHotkeyPlatform()
  if (event.repeat) return false
  if (Boolean(event.metaKey) !== binding.meta) return false
  if (Boolean(event.ctrlKey) !== binding.ctrl) return false
  if (Boolean(event.altKey) !== binding.alt) return false
  if (Boolean(event.shiftKey) !== binding.shift) return false
  if (hotkeyNormalizeKey(event.key) === binding.key) return true
  return hotkeyCodeToToken(event.code) === binding.key
}

// ---------------------------------------------------------------------------
// Render (binding → display / accelerator)
// ---------------------------------------------------------------------------

/** Human display names for the named keys (`Del`, `Esc`, `PgUp`, …). */
const DISPLAY_KEY_NAMES = Object.freeze({
  space: 'Space',
  enter: 'Enter',
  tab: 'Tab',
  backspace: 'Backspace',
  delete: 'Del',
  escape: 'Esc',
  home: 'Home',
  end: 'End',
  pageup: 'PgUp',
  pagedown: 'PgDn',
  up: 'Up',
  down: 'Down',
  left: 'Left',
  right: 'Right',
})

/** Electron accelerator grammar names for the named keys. */
const ACCELERATOR_KEY_NAMES = Object.freeze({
  space: 'Space',
  enter: 'Enter',
  tab: 'Tab',
  backspace: 'Backspace',
  delete: 'Delete',
  escape: 'Escape',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  up: 'Up',
  down: 'Down',
  left: 'Left',
  right: 'Right',
})

/** The display form of one key token (`s` → `S`, `f5` → `F5`, `delete` → `Del`). */
function displayKeyToken(key) {
  if (key in DISPLAY_KEY_NAMES) return DISPLAY_KEY_NAMES[key]
  return key.charAt(0).toUpperCase() + key.slice(1)
}

/** The Electron accelerator form of one key token (`s` → `S`, `delete` → `Delete`). */
function acceleratorKeyToken(key) {
  if (key in ACCELERATOR_KEY_NAMES) return ACCELERATOR_KEY_NAMES[key]
  return key.charAt(0).toUpperCase() + key.slice(1)
}

/**
 * The platform-native accelerator string for a binding (what an Electron
 * shell hands to `globalShortcut.register`, what the recorder STORES).
 * Canonical token order: `Command+Option+Shift+Control` on macOS
 * (`Ctrl+Alt+Shift+Meta` elsewhere) — so the platform default
 * `Command+Option+S` round-trips byte-for-byte. The order is
 * semantically irrelevant (Electron and the parser both ignore it); the
 * canonical order keeps stored values stable across re-captures.
 *
 * @param {import('./hotkeys.d.mts').HotkeyBinding} binding
 * @param {'mac' | 'win' | 'linux'} [platform]
 * @returns the accelerator string, e.g. `Command+Option+S` / `Ctrl+Alt+S`.
 */
export function hotkeyToAccelerator(binding, platform) {
  const resolved = platform ?? detectHotkeyPlatform()
  const mac = resolved === 'mac'
  const parts = []
  if (mac) {
    if (binding.meta) parts.push('Command')
    if (binding.alt) parts.push('Option')
    if (binding.shift) parts.push('Shift')
    if (binding.ctrl) parts.push('Control')
  } else {
    if (binding.ctrl) parts.push('Ctrl')
    if (binding.alt) parts.push('Alt')
    if (binding.shift) parts.push('Shift')
    if (binding.meta) parts.push('Meta')
  }
  parts.push(acceleratorKeyToken(binding.key))
  return parts.join('+')
}

/**
 * The human display form of a binding: `⌃⌥⇧⌘K` on macOS (Apple HIG
 * order, no separators), `Ctrl+Alt+K` elsewhere.
 *
 * @param {import('./hotkeys.d.mts').HotkeyBinding} binding
 * @param {'mac' | 'win' | 'linux'} [platform]
 * @returns the display string.
 */
export function formatHotkey(binding, platform) {
  const resolved = platform ?? detectHotkeyPlatform()
  const mac = resolved === 'mac'
  const parts = []
  if (binding.ctrl) parts.push(mac ? '\u2303' : 'Ctrl')
  if (binding.alt) parts.push(mac ? '\u2325' : 'Alt')
  if (binding.shift) parts.push(mac ? '\u21E7' : 'Shift')
  if (binding.meta) parts.push(mac ? '\u2318' : 'Meta')
  parts.push(displayKeyToken(binding.key))
  return mac ? parts.join('') : parts.join('+')
}
