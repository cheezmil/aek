/**
 * `AekAuxBridge` — the desktop aux-window bridge exposed by the AEK desktop
 * shell (BQ19-6) on `window.aekAux`. The SPA may run in webui mode where the
 * bridge is ABSENT: every consumer must degrade gracefully
 * (`host-api.ts` handles that).
 *
 * 桌面 aux-window 壳（BQ19-6）在 `window.aekAux` 上暴露的桥。
 * 在 webui 模式下桥可能不存在：所有调用方必须优雅降级（见 host-api.ts）。
 */

export interface AekAuxBridge {
  getShellMeta(): Promise<{ platform: string; slot: string; version: string }>
  windowControl(cmd: 'minimize' | 'maximize' | 'close' | 'hide'): Promise<void>
  setAlwaysOnTop(on: boolean): Promise<void>
  /**
   * BQ25-7: resize the live aux window to the user's size preset. Resolves to
   * `false` when the caller is not an aux window (e.g. the webui).
   */
  setWindowSize(width: number, height: number): Promise<boolean>
  copyToClipboard(text: string, opts?: { plainTextOnly?: boolean }): Promise<void>
  hideWindow(): Promise<void>
  /**
   * Arm the shell's auto-paste trigger-click engine. The SPA copies to the
   * clipboard first, then passes its current automation snapshot so the shell
   * synthesizes the exact aekqp key chain into the target app (BQ19-6).
   * / 布防壳的自动粘贴引擎；SPA 先写剪贴板，再传当前自动化配置快照。
   */
  armTriggerClick(reason: string, automation?: TriggerClickAutomation): Promise<boolean>
  checkAccessibility(): Promise<{ trusted: boolean; platform: string }>
  openAccessibilitySettings(): Promise<void>
  ensureAccessibilityForPaste(): Promise<boolean>
  onWindowShown(cb: (payload: { reason: string }) => void): void
}

/**
 * The auto-paste automation config the SPA persists (config.json5 keys) — a
 * structural mirror of the shell's `TriggerClickAutomation`.
 * 自动粘贴自动化配置（SPA 持久化的 config.json5 键）；壳侧 `TriggerClickAutomation`
 * 的结构镜像。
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

/**
 * Read the live bridge (or `undefined` in webui-only mode).
 * / 读取当前桥；webui 模式下为 `undefined`。
 */
export function aekAux(): AekAuxBridge | undefined {
  return (window as unknown as { aekAux?: AekAuxBridge }).aekAux
}
