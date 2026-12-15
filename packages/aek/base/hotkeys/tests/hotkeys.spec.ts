/**
 * Unit tests for the hotkey standard module (`hotkeys.mjs`): parse /
 * capture / match / render. Pure logic — no I/O, no DOM. Every platform-
 * dependent assertion passes the platform explicitly so the suite is
 * host-independent.
 */
import { describe, expect, it } from 'vitest'
import {
  detectHotkeyPlatform,
  formatHotkey,
  hotkeyFromEvent,
  hotkeyCodeToToken,
  hotkeyMatches,
  hotkeyNormalizeKey,
  hotkeyToAccelerator,
  parseHotkeyBinding,
} from '../hotkeys.mjs'

/** A keydown shaped like the structural `HotkeyEventLike` (no DOM needed). */
function keydown(fields: Record<string, unknown>): Parameters<typeof hotkeyMatches>[1] {
  return {
    key: 's',
    code: 'KeyS',
    repeat: false,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    ...fields,
  } as Parameters<typeof hotkeyMatches>[1]
}

describe('hotkey platform detection', () => {
  it('maps the Node process platform when Node is present (vitest = Node)', () => {
    // vitest runs in Node, so `process.platform` is authoritative on every
    // CI / dev host — the detection must agree with it.
    const platform = detectHotkeyPlatform()
    const mapped = process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'win' : 'linux'
    expect(platform).toBe(mapped)
  })
})

describe('hotkeyCodeToToken (physical code → key token)', () => {
  it('maps letters, digits (top row + numpad), F keys and named keys', () => {
    expect(hotkeyCodeToToken('KeyS')).toBe('s')
    expect(hotkeyCodeToToken('KeyA')).toBe('a')
    expect(hotkeyCodeToToken('Digit5')).toBe('5')
    expect(hotkeyCodeToToken('Numpad5')).toBe('5')
    expect(hotkeyCodeToToken('F5')).toBe('f5')
    expect(hotkeyCodeToToken('Space')).toBe('space')
    expect(hotkeyCodeToToken('ArrowUp')).toBe('up')
    expect(hotkeyCodeToToken('Delete')).toBe('delete')
    expect(hotkeyCodeToToken('NumpadEnter')).toBe('enter')
  })

  it('rejects punctuation, the modifier keys themselves and empty codes', () => {
    expect(hotkeyCodeToToken('Comma')).toBeUndefined()
    expect(hotkeyCodeToToken('Semicolon')).toBeUndefined()
    expect(hotkeyCodeToToken('MetaLeft')).toBeUndefined()
    expect(hotkeyCodeToToken('ControlRight')).toBeUndefined()
    expect(hotkeyCodeToToken('')).toBeUndefined()
  })
})

describe('parseHotkeyBinding (store string → platform-interpreted binding)', () => {
  it('reads the written "Command" token as ⌘ on macOS', () => {
    expect(parseHotkeyBinding('Command+Option+S', 'mac')).toEqual({
      meta: true,
      alt: true,
      ctrl: false,
      shift: false,
      key: 's',
    })
  })

  it('reads the written "Command" token as Ctrl on the other OS (command=ctrl)', () => {
    expect(parseHotkeyBinding('Command+Option+S', 'win')).toEqual({
      meta: false,
      alt: true,
      ctrl: true,
      shift: false,
      key: 's',
    })
  })

  it('accepts the native spellings on the other OS', () => {
    expect(parseHotkeyBinding('Ctrl+Alt+S', 'win')).toEqual({
      meta: false,
      alt: true,
      ctrl: true,
      shift: false,
      key: 's',
    })
  })

  it('never accepts a bare key or a Shift-only combination', () => {
    expect(parseHotkeyBinding('S', 'mac')).toBeUndefined()
    expect(parseHotkeyBinding('Shift+S', 'mac')).toBeUndefined()
  })

  it('rejects empty / missing / unknown-token input (the hotkey is off)', () => {
    expect(parseHotkeyBinding('', 'mac')).toBeUndefined()
    expect(parseHotkeyBinding(undefined, 'mac')).toBeUndefined()
    expect(parseHotkeyBinding('Bogus+S', 'mac')).toBeUndefined()
    expect(parseHotkeyBinding('Command+Bogus', 'mac')).toBeUndefined()
  })

  it('accepts the named key tokens', () => {
    expect(parseHotkeyBinding('Control+Escape', 'win')?.key).toBe('escape')
    expect(parseHotkeyBinding('Command+Space', 'mac')?.key).toBe('space')
    expect(parseHotkeyBinding('Alt+F5', 'linux')?.key).toBe('f5')
  })
})

describe('hotkeyFromEvent (capture)', () => {
  it('captures ⌘⌥S on macOS even though Option rewrites the character', () => {
    // The physical press: the layout character is `σ` on US macOS — the
    // capture MUST read the physical code, not the character.
    const captured = hotkeyFromEvent(keydown({ key: 'σ', code: 'KeyS', metaKey: true, altKey: true }), 'mac')
    expect(captured.ok).toBe(true)
    if (captured.ok) {
      expect(captured.binding).toEqual({ meta: true, alt: true, ctrl: false, shift: false, key: 's' })
      expect(hotkeyToAccelerator(captured.binding, 'mac')).toBe('Command+Option+S')
    }
  })

  it('captures Ctrl+Alt+S on Windows and stores the native tokens', () => {
    const captured = hotkeyFromEvent(keydown({ key: 's', code: 'KeyS', ctrlKey: true, altKey: true }), 'win')
    expect(captured.ok).toBe(true)
    if (captured.ok) {
      expect(captured.binding).toEqual({ meta: false, alt: true, ctrl: true, shift: false, key: 's' })
      expect(hotkeyToAccelerator(captured.binding, 'win')).toBe('Ctrl+Alt+S')
    }
  })

  it('rejects a bare key (needModifier) and Shift-only (needModifier)', () => {
    expect(hotkeyFromEvent(keydown({ key: 'a', code: 'KeyA' }), 'mac').ok).toBe(false)
    const bare = hotkeyFromEvent(keydown({ key: 'a', code: 'KeyA' }), 'mac')
    expect(bare.ok ? undefined : bare.reason).toBe('needModifier')
    const shiftOnly = hotkeyFromEvent(keydown({ key: 'a', code: 'KeyA', shiftKey: true }), 'mac')
    expect(shiftOnly.ok ? undefined : shiftOnly.reason).toBe('needModifier')
  })

  it('rejects punctuation and the modifier keys themselves (invalidKey)', () => {
    const comma = hotkeyFromEvent(keydown({ key: ',', code: 'Comma', metaKey: true }), 'mac')
    expect(comma.ok ? undefined : comma.reason).toBe('invalidKey')
    const metaAlone = hotkeyFromEvent(keydown({ key: 'Meta', code: 'MetaLeft' }), 'mac')
    expect(metaAlone.ok ? undefined : metaAlone.reason).toBe('invalidKey')
  })

  it('ignores the non-mac Windows key as a hotkey modifier', () => {
    // Win+Alt+S on Windows: the Meta key is not a hotkey modifier here, so
    // only Alt counts — the capture is Alt+S.
    const captured = hotkeyFromEvent(keydown({ key: 's', code: 'KeyS', metaKey: true, altKey: true }), 'win')
    expect(captured.ok).toBe(true)
    if (captured.ok) {
      expect(captured.binding.meta).toBe(false)
      expect(captured.binding.alt).toBe(true)
    }
  })
})

describe('hotkeyMatches (live keydown vs stored binding)', () => {
  const macBinding = parseHotkeyBinding('Command+Option+S', 'mac')
  const winBinding = parseHotkeyBinding('Command+Option+S', 'win')

  it('fires on the macOS Option-rewritten character (the ⌥S → σ fix)', () => {
    expect(macBinding).toBeDefined()
    expect(hotkeyMatches(macBinding as NonNullable<typeof macBinding>, keydown({ key: 'σ', code: 'KeyS', metaKey: true, altKey: true }), 'mac')).toBe(true)
  })

  it('fires on the plain layout character too', () => {
    expect(hotkeyMatches(macBinding as NonNullable<typeof macBinding>, keydown({ key: 's', code: 'KeyS', metaKey: true, altKey: true }), 'mac')).toBe(true)
  })

  it('is layout-independent: Dvorak-style (key ≠ stored token, code = physical key)', () => {
    // A Dvorak user stored binding `s` = physical KeyS; the layout
    // character of KeyS is now `h` — the code fallback must still match.
    expect(hotkeyMatches(macBinding as NonNullable<typeof macBinding>, keydown({ key: 'h', code: 'KeyS', metaKey: true, altKey: true }), 'mac')).toBe(true)
  })

  it('does NOT fire on a different physical key', () => {
    expect(hotkeyMatches(macBinding as NonNullable<typeof macBinding>, keydown({ key: 'k', code: 'KeyK', metaKey: true, altKey: true }), 'mac')).toBe(false)
  })

  it('is strict on the modifiers: an extra Shift does not fire', () => {
    expect(hotkeyMatches(macBinding as NonNullable<typeof macBinding>, keydown({ key: 's', code: 'KeyS', metaKey: true, altKey: true, shiftKey: true }), 'mac')).toBe(false)
  })

  it('ignores auto-repeat', () => {
    expect(hotkeyMatches(macBinding as NonNullable<typeof macBinding>, keydown({ key: 's', code: 'KeyS', metaKey: true, altKey: true, repeat: true }), 'mac')).toBe(false)
  })

  it('the written "Command" binding fires on a plain Ctrl press on Windows (command=ctrl)', () => {
    expect(winBinding).toBeDefined()
    expect(hotkeyMatches(winBinding as NonNullable<typeof winBinding>, keydown({ key: 's', code: 'KeyS', ctrlKey: true, altKey: true }), 'win')).toBe(true)
  })

  it('digit bindings match the numpad and non-Latin digits', () => {
    const digit = parseHotkeyBinding('Ctrl+Alt+5', 'win')
    expect(hotkeyMatches(digit as NonNullable<typeof digit>, keydown({ key: '5', code: 'Numpad5', ctrlKey: true, altKey: true }), 'win')).toBe(true)
    // A non-Latin layout reports the layout digit character, not `5`.
    expect(hotkeyMatches(digit as NonNullable<typeof digit>, keydown({ key: '٥', code: 'Digit5', ctrlKey: true, altKey: true }), 'win')).toBe(true)
  })

  it('named keys match by their stable event.key', () => {
    const escape = parseHotkeyBinding('Command+Escape', 'mac')
    expect(hotkeyMatches(escape as NonNullable<typeof escape>, keydown({ key: 'Escape', code: 'Escape', metaKey: true }), 'mac')).toBe(true)
  })
})

describe('hotkeyToAccelerator / formatHotkey (rendering)', () => {
  it('renders the platform-native accelerator tokens', () => {
    expect(hotkeyToAccelerator(parseHotkeyBinding('Command+Option+S', 'mac') as NonNullable<ReturnType<typeof parseHotkeyBinding>>, 'mac')).toBe('Command+Option+S')
    expect(hotkeyToAccelerator(parseHotkeyBinding('Ctrl+Alt+S', 'win') as NonNullable<ReturnType<typeof parseHotkeyBinding>>, 'win')).toBe('Ctrl+Alt+S')
  })

  it('renders the mac modifier order ⌃⌥⇧⌘ without separators', () => {
    const binding = parseHotkeyBinding('Ctrl+Alt+Shift+Command+K', 'mac')
    expect(formatHotkey(binding as NonNullable<typeof binding>, 'mac')).toBe('\u2303\u2325\u21E7\u2318K')
  })

  it('renders the other-OS display with + separators and short names', () => {
    const binding = parseHotkeyBinding('Ctrl+Alt+Shift+K', 'win')
    expect(formatHotkey(binding as NonNullable<typeof binding>, 'win')).toBe('Ctrl+Alt+Shift+K')
  })

  it('uses the Electron grammar for named keys in accelerators, short forms for display', () => {
    const binding = parseHotkeyBinding('Command+Delete', 'mac')
    expect(hotkeyToAccelerator(binding as NonNullable<typeof binding>, 'mac')).toBe('Command+Delete')
    expect(formatHotkey(binding as NonNullable<typeof binding>, 'mac')).toBe('\u2318Del')
  })
})

describe('hotkeyNormalizeKey', () => {
  it('normalizes space, arrows and case', () => {
    expect(hotkeyNormalizeKey(' ')).toBe('space')
    expect(hotkeyNormalizeKey('ArrowUp')).toBe('up')
    expect(hotkeyNormalizeKey('S')).toBe('s')
    expect(hotkeyNormalizeKey('F5')).toBe('f5')
  })
})
