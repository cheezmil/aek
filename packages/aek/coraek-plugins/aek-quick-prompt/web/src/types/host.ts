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
  armTriggerClick(reason: string): Promise<void>
  checkAccessibility(): Promise<{ trusted: boolean; platform: string }>
  openAccessibilitySettings(): Promise<void>
  ensureAccessibilityForPaste(): Promise<boolean>
  onWindowShown(cb: (payload: { reason: string }) => void): void
}

/**
 * Read the live bridge (or `undefined` in webui-only mode).
 * / 读取当前桥；webui 模式下为 `undefined`。
 */
export function aekAux(): AekAuxBridge | undefined {
  return (window as unknown as { aekAux?: AekAuxBridge }).aekAux
}
