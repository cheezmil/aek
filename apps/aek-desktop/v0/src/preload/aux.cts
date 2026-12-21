/**
 * BQ19-6: the `window.aekAux` bridge for desktop aux-windows.
 *
 * Sister of `index.cts` (`window.aekShell`, the console install card + title
 * bar). Registered on the default session, so EVERY frame of the shell sees
 * it — the main console document simply never uses it. All channel handlers
 * resolve to the aux window that SENT (see `aux-windows.ts`
 * `auxWindowForSender`); calls from the console window are safe no-ops.
 *
 * The plugin SPA (aek-quick-prompt) talks to the bridge for the windowed
 * workflow — window control, always-on-top, clipboard, accessibility
 * gating — and degrades gracefully when the bridge is absent (webui mode):
 * every call site there is `aekAux()?.method() ?? no-op`.
 *
 * Emitted as CommonJS (`.cts`) exactly like `index.cts`: the package is
 * `"type": "module"` (Electron 44 ESM main) but a sandboxed preload cannot
 * load ESM.
 *
 * 桌面 aux-window 的 window.aekAux 桥。注册在 default session 上（主窗
 * 口也可用但不用），通道都解析到发送方所属的 aux 窗口；webui 下没有
 * 此桥，SPA 调用点全部 `?? 降级`。
 */
import { contextBridge, ipcRenderer } from 'electron'

export interface AuxShellMeta {
  platform: string
  slot: string
  version: string
}

export interface AuxAccessibilityStatus {
  trusted: boolean
  platform: string
}

/**
 * The auto-paste automation config the SPA persists (config.yaml keys).
 * Structural mirror of the shell's `TriggerClickAutomation` (the preload
 * stays import-free; the object is serialized over IPC).
 * 自动粘贴自动化配置（SPA 持久化的 config.yaml 键）；壳 `TriggerClickAutomation`
 * 的结构镜像（preload 不 import main，对象经 IPC 序列化）。
 */
export interface TriggerClickAutomation {
  triggerClickCount?: 1 | 2 | 3
  tripleClickIntervalMs?: number
  tripleClickPasteToEnterDelayMs?: number
  tripleClickEnterToCtrlEnterDelayMs?: number
  tripleClickPasteUseCtrlShiftV?: boolean
  tripleClickMacUsePasteMatchStyle?: boolean
  tripleClickSkipEnterKey?: boolean
  tripleClickTimeoutMs?: number
  escBeforePasteEnabled?: boolean
  escBeforePasteCount?: number
  escIntervalMs?: number
}

export type AuxWindowCommand = 'minimize' | 'maximize' | 'close' | 'hide'

contextBridge.exposeInMainWorld('aekAux', {
  getShellMeta: (): Promise<AuxShellMeta> => ipcRenderer.invoke('aek-aux:shell-meta'),
  windowControl: (cmd: AuxWindowCommand): Promise<void> =>
    ipcRenderer.invoke('aek-aux:window-control', cmd),
  setAlwaysOnTop: (on: boolean): Promise<void> =>
    ipcRenderer.invoke('aek-aux:set-always-on-top', on),
  /**
   * BQ25-7: resize the live aux window to the user's "快速窗口尺寸预设".
   * Resolves to `false` when the sender is not an aux window (webui).
   */
  setWindowSize: (width: number, height: number): Promise<boolean> =>
    ipcRenderer.invoke('aek-aux:set-window-size', width, height),
  copyToClipboard: (text: string, options?: { plainTextOnly?: boolean }): Promise<boolean> =>
    ipcRenderer.invoke('aek-aux:copy', text, options),
  /** Hide the aux window (the hotkey re-reveals it). */
  hideWindow: (): Promise<void> => ipcRenderer.invoke('aek-aux:window-control', 'hide'),
  /**
   * Ask the shell to arm the auto-paste trigger-click engine after the
   * window hides. The SPA copies to the clipboard first, then passes its
   * current automation snapshot so the shell synthesizes the exact aekqp
   * key chain into the target app. Resolves false when the sender is not a
   * live aux window (webui) or the HID feed could not start.
   */
  armTriggerClick: (
    reason: string,
    automation?: TriggerClickAutomation,
  ): Promise<boolean> => ipcRenderer.invoke('aek-aux:arm-trigger-click', reason, automation),
  checkAccessibility: (): Promise<AuxAccessibilityStatus> =>
    ipcRenderer.invoke('aek-aux:check-accessibility'),
  openAccessibilitySettings: (): Promise<void> =>
    ipcRenderer.invoke('aek-aux:open-accessibility-settings'),
  ensureAccessibilityForPaste: (): Promise<boolean> =>
    ipcRenderer.invoke('aek-aux:ensure-accessibility'),
  /**
   * Push channel: fired when the hotkey (or startup) reveals the window,
   * so the SPA can re-route to its configured default page.
   */
  onWindowShown: (callback: (payload: { reason: string }) => void): (() => void) => {
    const listener = (_event: unknown, payload: { reason: string }): void => {
      callback(payload)
    }
    ipcRenderer.on('aek-aux:window-shown', listener)
    return () => {
      ipcRenderer.removeListener('aek-aux:window-shown', listener)
    }
  },
})
