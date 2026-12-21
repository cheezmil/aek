/**
 * BQ19-6 (engine): the auto-paste trigger-click engine.
 *
 * The quick-prompt SPA copies its composed text to the clipboard on submit
 * and then `armTriggerClick`s this engine. While armed, the shell watches
 * the global mouse stream (uiohook-napi `mousedown`); when the user clicks
 * the target app `triggerClickCount` times inside the configured interval,
 * the shell synthesizes the aekqp action chain into the foreground app:
 *
 *   optional Esc × N  →  paste (platform combo)  →  [Enter]  →  Ctrl/Cmd+Enter
 *
 * This is the "paste into any program" core the quick-prompt row buttons
 * depend on; before this module the shell's `aek-aux:arm-trigger-click` was
 * a no-op. Faithful port of the aekqp `performTriggerClickAction` /
 * mousedown counter (aekqp/FE/electron/main.ts), rebased onto
 * `uiohook-napi` (`keyTap(key, modifiers[])` = the original
 * `keyTapWithModifiers` semantics) and the shared `input-feed`.
 *
 * macOS: key injection goes through CGEvent and is SILENTLY DROPPED unless
 * the Accessibility (TCC) permission is granted — the SPA prompts for it
 * via `aek-aux:ensure-accessibility` right before arming. The feed itself
 * (mousedown events) also needs that permission; `input-feed` reports
 * not-live when it is missing.
 *
 * 自动粘贴触发点击引擎：SPA 提交时把组合文本写进剪贴板并 `armTriggerClick`；
 * 布防期间壳监听全局鼠标流（uiohook-napi `mousedown`），当用户在目标应用内
 * `triggerClickCount` 次快速点击落在配置间隔内时，向前台应用合成 aekqp 动作链：
 * 可选 Esc × N → 粘贴（按平台组合键）→ [Enter] → Ctrl/Cmd+Enter。这就是
 * 「粘贴到任意程序」的核心；本模块之前 `aek-aux:arm-trigger-click` 是空操作。
 * 忠实移植 aekqp 的 performTriggerClickAction / 点击计数（重基到 uiohook-napi
 * 的 keyTap(key, modifiers[])，即原 keyTapWithModifiers 语义）与共享 input-feed。
 * macOS 上按键注入走 CGEvent，未授予 TCC 辅助功能权限时会被系统静默丢弃。
 */

import type { BrowserWindow } from 'electron'
import { uIOhook, UiohookKey } from 'uiohook-napi'
import type { UiohookMouseEvent } from 'uiohook-napi'
import log from 'electron-log/main'
import { acquireInputFeed, releaseInputFeed, isInputFeedLive } from './input-feed.js'

/** The automation config the SPA passes at arm-time (config.yaml keys). / 布防时 SPA 传过来的自动化配置（config.yaml 键）。 */
export interface TriggerClickAutomation {
  /** 1=single, 2=double, 3=triple click. 触发点击次数。 */
  triggerClickCount?: 1 | 2 | 3
  /** Max gap between consecutive trigger clicks, ms. 相邻触发点击的最大间隔。 */
  tripleClickIntervalMs?: number
  /** paste → bare-Enter delay, ms. 粘贴到裸 Enter 的延迟。 */
  tripleClickPasteToEnterDelayMs?: number
  /** bare-Enter → Ctrl/Cmd+Enter delay, ms. 裸 Enter 到 Ctrl/Cmd+Enter 的延迟。 */
  tripleClickEnterToCtrlEnterDelayMs?: number
  /** Use Ctrl/Cmd+Shift+V (paste-as-plain-text) instead of plain Ctrl/Cmd+V. 用 Shift 变体。 */
  tripleClickPasteUseCtrlShiftV?: boolean
  /** macOS only: paste-as-match-style = Cmd+Option+Shift+V. macOS 粘贴并匹配样式。 */
  tripleClickMacUsePasteMatchStyle?: boolean
  /** Skip the middle bare-Enter. 跳过中间的 Enter。 */
  tripleClickSkipEnterKey?: boolean
  /** Arm timeout, ms. 布防超时。 */
  tripleClickTimeoutMs?: number
  /** Press Esc (× count) before pasting. 粘贴前先按 Esc。 */
  escBeforePasteEnabled?: boolean
  escBeforePasteCount?: number
  /** interval between the pre-paste Esc presses, ms. 每次 Esc 的间隔。 */
  escIntervalMs?: number
}

/** A single key-tap with optional held modifiers (uiohook-napi semantics). */
function keyTapWithModifiers(key: number, modifiers: number[] = []): void {
  try {
    uIOhook.keyTap(key, modifiers)
  } catch (error) {
    log.warn('[trigger-click] keyTap failed (missing Accessibility permission?)', String(error))
  }
}

const isMac = process.platform === 'darwin'

function clamp(raw: unknown, fallback: number, min: number, max: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback
  return Math.max(min, Math.min(max, Math.floor(raw)))
}

/**
 * The auto-paste engine. A process singleton (one armed target app at a
 * time — the quick-prompt flow arms once per submit).
 * 自动粘贴引擎（进程内单例：每次提交布防一个目标应用）。
 */
class TriggerClickEngine {
  private armed = false
  private armedAtMs = 0
  private recentLeftClickMs: number[] = []
  private cfg: TriggerClickAutomation = {}
  private win: BrowserWindow | null = null
  private listenerAttached = false

  /**
   * Arm the engine for one submit. The caller has just hidden the window
   * and copied to the clipboard; the user will now click into the target
   * app to receive the paste.
   * 布防：调用方刚隐藏窗口并写剪贴板；用户接下来在目标应用里点击即可接收粘贴。
   */
  arm(automation: TriggerClickAutomation, win: BrowserWindow): boolean {
    this.cfg = automation ?? {}
    this.win = win
    this.armedAtMs = Date.now()
    this.recentLeftClickMs = []
    this.armed = true

    if (!this.listenerAttached) {
      this.listenerAttached = true
      uIOhook.on('mousedown', this.handleMouseDown)
    }
    // Start the shared feed so mousedown events flow (ref-counted, so a
    // concurrent double-tap registration is not disturbed).
    const live = acquireInputFeed()
    if (!live && isMac) {
      log.warn(
        '[trigger-click] armed but the HID feed could not start (Accessibility permission?) — trigger-click will stay inert until it is live',
      )
    }
    log.info('[trigger-click] armed', {
      platform: process.platform,
      count: this.triggerClickCount(),
      live,
    })
    return live
  }

  /** Disarm and stop counting. 解除布防并停止计数。 */
  disarm(reason: string): void {
    if (!this.armed) return
    this.armed = false
    this.armedAtMs = 0
    this.recentLeftClickMs = []
    this.win = null
    if (this.listenerAttached) {
      this.listenerAttached = false
      uIOhook.off('mousedown', this.handleMouseDown)
    }
    releaseInputFeed()
    log.info('[trigger-click] disarmed', { reason })
  }

  /** Quit path: drop the armed state and the engine's feed reference. 退出路径。 */
  dispose(): void {
    this.disarm('shell dispose')
  }

  /** True when armed and the HID feed is live. 是否已布防且事件流存活。 */
  isArmed(): boolean {
    return this.armed
  }

  private triggerClickCount(): 1 | 2 | 3 {
    const raw = this.cfg.triggerClickCount
    return raw === 1 || raw === 2 || raw === 3 ? raw : 3
  }

  private triggerClickIntervalMs(): number {
    return clamp(this.cfg.tripleClickIntervalMs, 300, 50, 1000)
  }

  private handleMouseDown = (event: UiohookMouseEvent): void => {
    try {
      if (!this.armed) return

      const win = this.win
      // Only act while the window is hidden (the user has left it for the
      // target app). A visible window means the click is inside our own
      // UI — disarm, never inject. 窗口可见时点击属于自家 UI，解除布防、绝不注入。
      if (win !== null && !win.isDestroyed() && win.isVisible()) {
        this.disarm('window is visible')
        return
      }

      // Left button only (uiohook button code 1). 仅左键。
      if (event?.button !== 1) return

      const now = Date.now()
      const requiredClicks = this.triggerClickCount()
      const interval = this.triggerClickIntervalMs()

      // Avoid arming forever. 防止长时间挂起。
      const armedTimeoutMs = clamp(this.cfg.tripleClickTimeoutMs, 10000, 1000, 60000)
      if (now - this.armedAtMs > armedTimeoutMs) {
        this.disarm('armed timeout')
        return
      }

      this.recentLeftClickMs.push(now)
      if (this.recentLeftClickMs.length > requiredClicks) {
        this.recentLeftClickMs = this.recentLeftClickMs.slice(-requiredClicks)
      }

      if (this.recentLeftClickMs.length === requiredClicks) {
        // All clicks inside the interval? 是否所有点击都落在间隔内？
        let allWithinInterval = true
        for (let i = 1; i < this.recentLeftClickMs.length; i++) {
          if (this.recentLeftClickMs[i] - this.recentLeftClickMs[i - 1] > interval) {
            allWithinInterval = false
            break
          }
        }
        if (allWithinInterval) {
          this.disarm('triggered')
          this.performTriggerClickAction()
        } else {
          this.recentLeftClickMs = [this.recentLeftClickMs[this.recentLeftClickMs.length - 1]]
        }
      }
    } catch (error) {
      log.error('[trigger-click] mousedown handler error', String(error))
    }
  }

  /**
   * Inject the aekqp action chain into the foreground app. Faithful port of
   * aekqp `performTriggerClickAction` (platform-pasted combo + optional Esc
   * prelude + Enter / Ctrl/Cmd+Enter).
   * 向前台应用注入 aekqp 动作链（平台粘贴组合 + 可选 Esc 前奏 + Enter / Ctrl/Cmd+Enter）。
   */
  private performTriggerClickAction(): void {
    const modifierKey = isMac ? UiohookKey.Meta : UiohookKey.Ctrl

    const pasteToEnterDelayMs = clamp(this.cfg.tripleClickPasteToEnterDelayMs, 80, 0, 2000)
    const enterToCtrlEnterDelayMs = clamp(this.cfg.tripleClickEnterToCtrlEnterDelayMs, 80, 0, 2000)
    const pasteUseCtrlShiftV = this.cfg.tripleClickPasteUseCtrlShiftV === true

    // Platform paste combo. macOS has NO Cmd+Shift+V binding; plain Cmd+V
    // already pastes plain text (the clipboard is written plain by the SPA).
    // 「粘贴并匹配样式」需要 tripleClickMacUsePasteMatchStyle。
    const macUsePasteMatchStyle = isMac && pasteUseCtrlShiftV && this.cfg.tripleClickMacUsePasteMatchStyle === true
    const pasteModifiers = isMac
      ? (macUsePasteMatchStyle ? [modifierKey, UiohookKey.Alt, UiohookKey.Shift] : [modifierKey])
      : (pasteUseCtrlShiftV ? [modifierKey, UiohookKey.Shift] : [modifierKey])

    const pasteComboLabel = isMac
      ? (macUsePasteMatchStyle ? 'cmd+option+shift+v' : 'cmd+v')
      : (pasteUseCtrlShiftV ? 'ctrl+shift+v' : 'ctrl+v')
    const skipEnterKey = this.cfg.tripleClickSkipEnterKey === true
    const escBeforePasteEnabled = this.cfg.escBeforePasteEnabled === true
    const escBeforePasteCount = clamp(this.cfg.escBeforePasteCount, 2, 1, 10)
    const escIntervalMs = clamp(this.cfg.escIntervalMs, 50, 0, 2000)

    log.info('[trigger-click] injecting keys', {
      platform: process.platform,
      paste: pasteComboLabel,
      skipEnter: skipEnterKey,
      feedLive: isInputFeedLive(),
    })

    const performPaste = (): void => {
      log.info(
        skipEnterKey
          ? `[trigger-click] action: ${pasteComboLabel} -> mod+enter (delay ${pasteToEnterDelayMs}ms)`
          : `[trigger-click] action: ${pasteComboLabel} -> enter -> mod+enter (${pasteToEnterDelayMs}ms, ${enterToCtrlEnterDelayMs}ms)`,
      )
      keyTapWithModifiers(UiohookKey.V, pasteModifiers)
      setTimeout(() => {
        if (skipEnterKey) {
          keyTapWithModifiers(UiohookKey.Enter, [modifierKey])
          return
        }
        keyTapWithModifiers(UiohookKey.Enter)
        setTimeout(() => {
          keyTapWithModifiers(UiohookKey.Enter, [modifierKey])
        }, enterToCtrlEnterDelayMs)
      }, pasteToEnterDelayMs)
    }

    if (escBeforePasteEnabled) {
      log.info(`[trigger-click] Esc ×${escBeforePasteCount} before paste (interval ${escIntervalMs}ms)`)
      let escPressCount = 0
      const pressEsc = (): void => {
        keyTapWithModifiers(UiohookKey.Escape)
        escPressCount += 1
        if (escPressCount < escBeforePasteCount) {
          setTimeout(pressEsc, escIntervalMs)
        } else {
          setTimeout(performPaste, escIntervalMs)
        }
      }
      pressEsc()
    } else {
      performPaste()
    }
  }
}

/** The process-singleton auto-paste engine. 进程内唯一的自动粘贴引擎。 */
export const triggerClickEngine = new TriggerClickEngine()
