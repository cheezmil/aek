/**
 * BQ35-1: double-tap modifier-key detector for aux-window hotkeys.
 *
 * A `globalShortcut` accelerator is an OS-level Carbon registration; it
 * cannot express "tap a modifier key twice" (there is no primary key) and it
 * is subject to the OS-level double-claim flakiness (BQ33-1,
 * electron/electron#53770). The double-tap mode instead watches the HID
 * event stream via `uiohook-napi` and fires when the SAME physical modifier
 * key is tapped (quick down+up) twice within a 400 ms window — independent
 * of the Carbon accelerator table and of user-side remapping of other keys.
 *
 * Port of the ZTools (MIT) `doubleTapManager` + `globalInputManager` pair,
 * collapsed to the single aux-windows consumer: the uiohook instance is a
 * process singleton started on the first double-tap registration and
 * stopped when the last one is unregistered.
 *
 * Optional feature: nothing runs until an aux window declares an "X+X"
 * same-modifier hotkey (e.g. `Alt+Alt`); ordinary combo hotkeys keep the
 * globalShortcut path untouched.
 *
 * macOS: the HID event tap needs the Accessibility (TCC) permission the
 * shell already requests at boot (`registerAccessibility()`); without it
 * `start()` fails and the registration reports not-live — the 30 s aux
 * refresh retries it.
 * 双击修饰键检测器（移植 ZTools MIT 双连击机制，收敛为 aux-windows 单一
 * 消费者）：仅当某个 aux 窗声明了 "X+X" 同修饰键热键（如 `Alt+Alt`）时才
 * 启动 uiohook 全局键盘监听；普通组合热键仍走 globalShortcut，互不影响。
 */

import { uIOhook, UiohookKey } from 'uiohook-napi'
import type { UiohookKeyboardEvent } from 'uiohook-napi'
import type { EventEmitter } from 'node:events'
import log from 'electron-log/main'
import { acquireInputFeed, releaseInputFeed } from './input-feed.js'

/**
 * Tokens accepted as a double-tap trigger in the manifest's accelerator form
 * (case-sensitive, what `toElectronAccelerator` produces). "X+X" = the
 * double-tap of that one physical modifier key.
 * 可作双击触发的 accelerator token（manifest 里的 accelerator 形式）。
 */
const DOUBLE_TAP_TOKENS = [
  'Command',
  'Meta',
  'Cmd',
  'Alt',
  'Option',
  'Ctrl',
  'Control',
  'Shift',
  'CommandOrControl',
]

const uiohookEvents = uIOhook as unknown as EventEmitter

/**
 * uiohook keycode → normalized modifier name. Mirrors ZTools' map: both
 * physical instances of a modifier (left/right) collapse onto one name, so
 * a tap on either key counts.
 */
const MODIFIER_KEYCODES: Record<number, string> = {
  [UiohookKey.Meta]: 'Command',
  [UiohookKey.MetaRight]: 'Command',
  [UiohookKey.Ctrl]: 'Ctrl',
  [UiohookKey.CtrlRight]: 'Ctrl',
  [UiohookKey.Alt]: 'Alt',
  [UiohookKey.AltRight]: 'Alt',
  [UiohookKey.Shift]: 'Shift',
  [UiohookKey.ShiftRight]: 'Shift',
}

/**
 * The uiohook-side modifier to watch for a "X+X" accelerator.
 * `CommandOrControl` resolves per platform (⌘ on macOS, Ctrl elsewhere);
 * any other token maps onto its family (Alt/Option → Alt, Ctrl/Control →
 * Ctrl, Command/Meta/Cmd → Command).
 */
export function doubleTapModifier(hotkey: string): string {
  const token = hotkey.split('+')[0].trim()
  switch (token) {
    case 'Alt':
    case 'Option':
      return 'Alt'
    case 'Ctrl':
    case 'Control':
      return 'Ctrl'
    case 'Shift':
      return 'Shift'
    case 'CommandOrControl':
      return process.platform === 'darwin' ? 'Command' : 'Ctrl'
    default:
      return 'Command'
  }
}

/**
 * True when the manifest hotkey is an "X+X" same-modifier pair, i.e. a
 * double-tap trigger rather than a Carbon accelerator.
 * manifest hotkey 是否为 "X+X" 同修饰键对（双击触发，而非 Carbon 加速器）。
 */
export function isDoubleTapHotkey(hotkey: string): boolean {
  const parts = hotkey.split('+').map(t => t.trim()).filter(Boolean)
  return parts.length === 2 && parts[0] === parts[1] && DOUBLE_TAP_TOKENS.includes(parts[0])
}

interface DoubleTapRegistration {
  modifier: string
  callback: () => void
}

/**
 * HID-layer double-tap detector (ZTools' detection state machine, verbatim
 * timing: 400 ms window, 10–300 ms tap, 50 ms minimum gap). One process
 * instance; uiohook starts on first registration, stops on the last
 * unregistration.
 *
 * 同一修饰键双击检测器（ZTools 检测状态机，时序原样：400ms 窗口、单次
 * 按压 10–300ms、两次最小间隔 50ms）。进程内单例：首个注册时启动
 * uiohook，最后一个注销时停止。
 */
class DoubleTapManager {
  /** aux id → { modifier, callback }. */
  private registrations = new Map<string, DoubleTapRegistration>()
  private started = false
  private listenersAttached = false
  private lastTap: { keycode: number; time: number } | null = null
  private nonModifierPressed = false
  private pressedKeycodes = new Set<number>()
  private downTimeByKeycode = new Map<number, number>()

  private readonly DOUBLE_TAP_INTERVAL = 400
  private readonly MAX_TAP_DURATION = 300
  private readonly MIN_TAP_DURATION = 10
  private readonly MIN_TAP_GAP = 50

  private handleKeyDown = (e: UiohookKeyboardEvent): void => {
    if (!this.started) return
    this.pressedKeycodes.add(e.keycode)

    const modifier = MODIFIER_KEYCODES[e.keycode]
    if (modifier) {
      if (!this.downTimeByKeycode.has(e.keycode)) {
        this.downTimeByKeycode.set(e.keycode, Date.now())
      }
      // A modifier down with no OTHER modifier held resets the combo flag:
      // the tap sequence must be modifier-only.
      const otherModifierHeld = [...this.pressedKeycodes].some(
        k => k !== e.keycode && MODIFIER_KEYCODES[k],
      )
      if (!otherModifierHeld) this.nonModifierPressed = false
    } else {
      this.nonModifierPressed = true
      this.lastTap = null
    }
  }

  /**
   * Global keyup: maintain press state and fire the double-tap callbacks.
   * 处理全局 keyup：维护按键状态并在双击成立时触发回调。
   */
  private handleKeyUp = (e: UiohookKeyboardEvent): void => {
    if (!this.started) return
    this.pressedKeycodes.delete(e.keycode)

    const modifier = MODIFIER_KEYCODES[e.keycode]
    if (!modifier) return

    const now = Date.now()
    const downTime = this.downTimeByKeycode.get(e.keycode)
    this.downTimeByKeycode.delete(e.keycode)

    // Bare keyup without a matching keydown (injected event) → reset.
    if (downTime === undefined) {
      this.lastTap = null
      return
    }

    const hold = now - downTime
    // Held too short (injected down+up pair) or too long (a hold, not a
    // tap) → not a tap.
    if (hold < this.MIN_TAP_DURATION || hold > this.MAX_TAP_DURATION) {
      this.lastTap = null
      return
    }
    // A non-modifier key was pressed in between → consume the flag, not a
    // tap.
    if (this.nonModifierPressed) {
      this.nonModifierPressed = false
      this.lastTap = null
      return
    }

    // Double tap: same physical key, gap inside the legal window.
    if (
      this.lastTap !== null
      && this.lastTap.keycode === e.keycode
      && now - this.lastTap.time >= this.MIN_TAP_GAP
      && now - this.lastTap.time < this.DOUBLE_TAP_INTERVAL
    ) {
      this.lastTap = null
      this.fireHandlers(modifier)
      return
    }
    this.lastTap = { keycode: e.keycode, time: now }
  }

  /**
   * Register the double-tap trigger for one aux window. Idempotent per id
   * (re-registering replaces the callback).
   *
   * @param id - the aux window id (stable, from the manifest).
   * @param hotkey - the "X+X" accelerator (e.g. `Alt+Alt`).
   * @param callback - fired on a clean double tap.
   * @returns true when the global input listener is live (or started now);
   *   false when it could not start (e.g. missing Accessibility
   *   permission) — the caller then retries on the next refresh.
   */
  register(id: string, hotkey: string, callback: () => void): boolean {
    this.registrations.set(id, { modifier: doubleTapModifier(hotkey), callback })
    if (!this.ensureStarted()) return false
    log.info('aux-window double-tap trigger registered', { id, hotkey, modifier: doubleTapModifier(hotkey) })
    return true
  }

  /**
   * Remove one aux window's trigger; the global listener stops with the
   * last one.
   * 移除某个 aux 窗的双击触发；最后一个移除时停止全局监听。
   *
   * @param id - the aux window id.
   */
  unregister(id: string): void {
    if (this.registrations.delete(id)) {
      if (this.registrations.size === 0) this.stop()
    }
  }

  /** Remove every trigger and stop the global listener. 移除全部触发并停止监听。 */
  unregisterAll(): void {
    this.registrations.clear()
    this.stop()
  }

  /** True when the uiohook listener is live. 全局键盘监听是否存活。 */
  isRunning(): boolean {
    return this.started
  }

  /**
   * Start the global input listener exactly once; attach the keydown/keyup
   * listeners a single time so a stop→start cycle never double-fires.
   * 确保 uiohook 启动；事件监听只挂一次，避免 stop→start 后重复触发。
   */
  private ensureStarted(): boolean {
    if (this.started) return true
    if (!this.listenersAttached) {
      this.listenersAttached = true
      uiohookEvents.on('keydown', this.handleKeyDown)
      uiohookEvents.on('keyup', this.handleKeyUp)
    }
    // Route the native feed start through the shared ref-counted feed so a
    // concurrent auto-paste engine (trigger-click) is not disturbed.
    // 经共享引用计数 feed 启动原生事件流，避免与自动粘贴引擎互扰。
    this.started = acquireInputFeed()
    if (this.started) {
      log.info('global input listener started (uiohook)')
    } else {
      // Start failed (TCC denied) — keep the original detach-on-failure
      // contract so the next register() retry re-attaches cleanly.
      // 启动失败（TCC 未授权）——保留原「失败即 detach」契约，下次 register() 重新挂接。
      this.listenersAttached = false
      uiohookEvents.off('keydown', this.handleKeyDown)
      uiohookEvents.off('keyup', this.handleKeyUp)
      log.warn(
        'global input listener not live (Accessibility permission?) — double-tap hotkeys stay inactive until retried',
      )
    }
    return this.started
  }

  /**
   * Stop the listener and drop all transient tap state (a lingering event
   * after stop must not look like the first half of a double tap).
   * 停止监听并清空瞬态状态（stop 后的残留事件不能当成双击的前半段）。
   */
  private stop(): void {
    if (!this.started) return
    // Release this feature's reference to the shared feed — it only actually
    // stops the native event stream when no other owner (e.g. the auto-paste
    // engine) still holds it. 释放本特性对共享 feed 的引用；仅当无其他持有者时才真正停止。
    releaseInputFeed()
    this.started = false
    this.listenersAttached = false
    this.lastTap = null
    this.nonModifierPressed = false
    this.downTimeByKeycode.clear()
    this.pressedKeycodes.clear()
    uiohookEvents.off('keydown', this.handleKeyDown)
    uiohookEvents.off('keyup', this.handleKeyUp)
    log.info('global input listener stopped (uiohook)')
  }

  /**
   * Dispatch a clean double tap to every trigger on that modifier.
   * Deferred one tick so the window reveal never runs inside the uiohook
   * keyup call stack (focus-race avoidance, same as ZTools).
   * 双击成立时分发到该修饰键上的全部触发（延后一拍，避免在 uiohook
   * keyup 调用栈内直接 show/focus 窗口）。
   */
  private fireHandlers(modifier: string): void {
    for (const [id, registration] of this.registrations) {
      if (registration.modifier !== modifier) continue
      setTimeout(() => {
        if (!this.started) return
        try {
          registration.callback()
        } catch (error) {
          log.error('double-tap callback failed', { id, modifier, error: String(error) })
        }
      }, 0)
    }
  }
}

/** The process-singleton double-tap detector. 进程内唯一的双击检测器。 */
export const doubleTapManager = new DoubleTapManager()
