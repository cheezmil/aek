/**
 * HotkeyRecorder — the click-to-capture hotkey input for 基础设置 → 快捷键
 * (2026-12-15, user demand: a text box where one TYPES the Electron
 * accelerator string is wrong; the user clicks the box and presses the
 * combination on the physical keyboard instead).
 *
 * Click the box → recording: the next keydown carrying at least one
 * strong modifier is captured and shown as platform key symbols
 * (`⌘⌥S` on macOS, `Ctrl+Alt+S` elsewhere). Capture + storage + display
 * all go through THE hotkey standard module (`@cheezmil/hotkeys`)
 * so the recorder, the in-window listeners, and the Electron shell's
 * `globalShortcut` registration speak one language:
 * - the key token is read from the PHYSICAL `event.code`, not the layout
 *   character — macOS Option rewrites the character (⌥S is `σ` on a US
 *   layout) but `event.code` stays `KeyS`, so the capture works on every
 *   layout;
 * - the STORED value is the platform-neutral accelerator string
 *   (`hotkeyToAccelerator`: `Command+Option+S` on macOS, `Ctrl+Alt+S`
 *   elsewhere), so every downstream consumer keeps working unchanged:
 *   - the shell's window keydown listener (Home.tsx,
 *     `parseHotkeyBinding` + `hotkeyMatches`),
 *   - the shell's `globalShortcut` poll for `aek-home.shellHotkey`
 *     (registered with the platform-native accelerator).
 *
 * Capture rules (the module contract, `hotkeyFromEvent`):
 * - keydown is heard on `window` in the CAPTURE phase and swallowed there,
 *   so the combination being recorded cannot fire while recording
 *   (pressing ⌘⌥S mid-capture does not toggle the sidebar).
 * - A bare key without any modifier is NOT swallowed (plain typing is let
 *   through so a focused text box still works) and gets the inline
 *   `needModifier` hint; a held-modifier press of an un-capturable key
 *   (punctuation, the modifier keys themselves) gets `invalidKey`.
 * - Esc (no modifiers) cancels; the × button clears (empty = disabled).
 *
 * @module @cheezmil/aek-web/src/hotkey-recorder
 */
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Icon } from './Icons.tsx'
import { useI18n } from './i18n.tsx'
import {
  formatHotkey,
  hotkeyFromEvent,
  hotkeyToAccelerator,
  parseHotkeyBinding,
} from '@cheezmil/hotkeys'
import { cn } from '@/lib/utils'

/**
* A held-modifier keydown (⌘ / ⌃ / ⌥ alone, while the user is building the
* combo) has no capturable key, so `hotkeyFromEvent` reports `invalidKey` —
* but flashing that hint mid-combo is noise. These physical codes mark the
* pure-modifier presses to stay silent on; only an actual un-capturable key
* (punctuation, a stray non-modifier letter, …) shows the `invalidKey` hint.
*/
const MODIFIER_KEY_CODES = new Set([
  'MetaLeft', 'MetaRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'ShiftLeft', 'ShiftRight',
])

const BOX = 'grow h-7 min-w-0 flex items-center justify-center px-2 border border-input rounded-xs bg-card text-xs text-text cursor-pointer select-none transition-colors'

export function HotkeyRecorder({ label, value, onChange }: {
  label: string
  value: string
  onChange: (next: string) => void
}): ReactNode {
  const { t } = useI18n()
  const [recording, setRecording] = useState(false)
  /** Which inline rejection hint to show while recording (i18n key). */
  const [reject, setReject] = useState<'needModifier' | 'invalidKey' | null>(null)

  useEffect(() => {
    if (!recording) return
    const onKeyDown = (event: KeyboardEvent): void => {
      // Plain Esc = cancel; a modified Esc is a legitimate capture key.
      if (event.key === 'Escape' && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
        event.preventDefault()
        event.stopPropagation()
        setRecording(false)
        setReject(null)
        return
      }
      const anyModifier = event.ctrlKey || event.metaKey || event.altKey || event.shiftKey
      if (!anyModifier) {
        // A bare key (no modifiers at all): let plain typing through so a
        // focused text box still works; just hint that a hotkey needs one.
        setReject('needModifier')
        return
      }
      // Some modifier held: swallow the physical combination — it must not
      // fire (e.g. ⌘⌥S) while capturing.
      event.preventDefault()
      event.stopPropagation()
      const captured = hotkeyFromEvent(event)
      if (!captured.ok) {
        // Silent on a pure-modifier press (the user is still building the
        // combo); the `invalidKey` hint is reserved for a real un-capturable
        // key the user actually pressed.
        if (captured.reason === 'invalidKey' && MODIFIER_KEY_CODES.has(event.code)) return
        setReject(captured.reason)
        return
      }
      // Store the platform-neutral accelerator string; display re-renders
      // from it on the next render (formatHotkey over the parsed value).
      onChange(hotkeyToAccelerator(captured.binding))
      setRecording(false)
      setReject(null)
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => { window.removeEventListener('keydown', onKeyDown, true) }
  }, [recording, onChange])

  const parsed = parseHotkeyBinding(value)
  const shown = value === '' ? null : (parsed !== undefined ? formatHotkey(parsed) : value)

  return (
    <>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          className={cn(BOX, recording && 'border-primary ring-2 ring-primary/15', shown !== null && !recording && 'font-mono')}
          aria-label={`${label}（${recording ? t('settings.hotkey.recording') : shown !== null ? shown : t('settings.hotkey.empty')}）`}
          onClick={() => {
            setRecording(next => !next)
            setReject(null)
          }}
        >
          {recording
            ? <span className="text-text-secondary animate-pulse">{t('settings.hotkey.recording')}</span>
            : shown !== null
              ? <span>{shown}</span>
              : <span className="text-text-muted">{t('settings.hotkey.empty')}</span>}
        </button>
        {value !== ''
          ? (
            <button
              type="button"
              className="size-7 shrink-0 flex items-center justify-center border border-input rounded-xs bg-card text-text-muted cursor-pointer hover:text-text hover:border-accent-border"
              aria-label={`${t('settings.hotkey.clear')} ${label}`}
              title={t('settings.hotkey.clear')}
              onClick={() => {
                setRecording(false)
                setReject(null)
                onChange('')
              }}
            >
              <Icon name="close" size={14} />
            </button>
          )
          : null}
      </div>
      {recording
        ? (
          <>
            <p className="mt-1 text-2xs text-text-muted">{t('settings.hotkey.recordingHint')}</p>
            {reject === 'needModifier'
              ? <p className="text-2xs text-danger">{t('settings.hotkey.needModifier')}</p>
              : reject === 'invalidKey'
                ? <p className="text-2xs text-danger">{t('settings.hotkey.invalidKey')}</p>
                : null}
          </>
        )
        : null}
    </>
  )
}
