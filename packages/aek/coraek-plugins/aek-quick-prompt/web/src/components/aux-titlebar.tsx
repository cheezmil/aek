/**
 * BQ23-3: the aux-window top bar drawn by the SPA — mirrors the main window's
 * `ShellTitleBar` policy (BC round m13881) so the popup window looks the same
 * as the main shell, not a second hand-drawn chrome:
 *
 *   darwin — `titleBarStyle: 'hidden'` keeps the native traffic lights in the
 *            top-left; the bar is a PURE window-move grip: no text, no icon,
 *            no buttons (the lights already do close/min). No drawn controls.
 *   win32 / linux — the native control strip is gone, so the bar draws its
 *            own minimize + hide buttons via `aekAux.windowControl` (aux
 *            windows hide instead of close, and never maximize, so only
 *            those two).
 *
 * Rendered only inside the desktop aux window (`window.aekAux` present); in
 * the webui console iframe the bridge is absent and the component returns
 * null, so the console view keeps its full-bleed layout.
 *
 * 桌面 aux 窗顶栏 = 镜像主窗 ShellTitleBar 的平台策略；webui iframe 桥缺席时
 * 返回 null。
 */
import { useEffect, useState } from 'react'
import { Maximize2, PanelLeft } from 'lucide-react'
import { cn } from '@/lib/utils'
import { aekAux } from '@/types/host'
import host from '@/api/host-api'
import { app, useAppStore } from '@/store'
import { useI18n } from '../i18n'

interface AuxMeta {
  platform: string
  slot: string
  version: string
}

/**
 * The desktop aux window's custom title bar. Returns `null` outside the shell.
 * / 桌面 aux 窗自绘标题栏；壳外（webui iframe）返回 null。
 */
export function AuxTitleBar() {
  const s = useAppStore()
  const { t, tf } = useI18n()
  const aux = aekAux()
  const [meta, setMeta] = useState<AuxMeta | undefined>(undefined)

  useEffect(() => {
    if (!aux) return
    let disposed = false
    void aux.getShellMeta().then((m) => {
      if (!disposed) setMeta(m)
    }).catch(() => undefined)
    return () => {
      disposed = true
    }
  }, [aux])

  if (!aux || meta === undefined) return null

  const darwin = meta.platform === 'darwin'

  /** Drive one aux-window control; both no-op on the webui (no bridge). */
  const control = (cmd: 'minimize' | 'hide'): void => {
    void aux.windowControl(cmd).catch(() => undefined)
  }

  /**
   * BQ25-6: toggle the editor's sidebar (history) container. The state lives
   * in the store (`quickPromptHistoryPanelVisible`), so the editor page and
   * the settings page stay in sync with this icon.
   */
  const toggleHistoryPanel = (): void => {
    app.set({ quickPromptHistoryPanelVisible: !app.getState().quickPromptHistoryPanelVisible })
  }

  /**
   * BQ25-7: apply the "快速窗口尺寸预设" (config `quickResizePreset`) to the
   * live aux window via the shell IPC (`aek-aux:set-window-size`). No-op in
   * the webui (the bridge is absent).
   */
  const applyQuickResizePreset = (): void => {
    const st = app.getState()
    void host.setWindowSize(st.quickResizeWidth, st.quickResizeHeight)
  }

  /**
   * BQ26-2: the icon cluster now lives at the FAR LEFT of the bar (was right).
   * The show/hide-sidebar icon is the leftmost one, per the user. On darwin the
   * native traffic lights occupy the very top-left, so a spacer precedes the
   * cluster; the cluster itself is [PanelLeft, Maximize2].
   */
  const iconCluster = (
    <div className="aek-aux-titlebar-ctrls flex h-full items-stretch">
      <button
        type="button"
        className="aek-aux-titlebar-ctrl aek-aux-titlebar-btn"
        title={t(s.quickPromptHistoryPanelVisible ? 'aux.hideSidebar' : 'aux.showSidebar')}
        aria-label={t('aux.toggleSidebar')}
        onClick={toggleHistoryPanel}
      >
        <PanelLeft className="size-3.5" aria-hidden />
      </button>
      <button
        type="button"
        className="aek-aux-titlebar-ctrl aek-aux-titlebar-btn"
        title={tf('aux.resizeTitle', { w: String(s.quickResizeWidth), h: String(s.quickResizeHeight) })}
        aria-label={t('aux.resizeApply')}
        onClick={applyQuickResizePreset}
      >
        <Maximize2 className="size-3.5" aria-hidden />
      </button>
    </div>
  )

  /** BQ26-2: on win/linux the native control strip is gone, so we draw our own
      minimize/hide — placed AFTER the feature icons so the sidebar toggle stays
      leftmost, matching the user's priority. */
  const winControls = darwin ? null : (
    <div className="aek-aux-titlebar-ctrls flex h-full items-stretch">
      <button
        type="button"
        className="aek-aux-titlebar-ctrl aek-aux-titlebar-btn"
        title={t('aux.minimize')}
        aria-label={t('aux.minimize')}
        onClick={() => control('minimize')}
      >
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
          <line x1="0" y1="9.5" x2="10" y2="9.5" stroke="currentColor" strokeWidth="1" />
        </svg>
      </button>
      <button
        type="button"
        className="aek-aux-titlebar-ctrl aek-aux-titlebar-btn aek-aux-titlebar-hide"
        title={t('aux.hide')}
        aria-label={t('aux.hide')}
        onClick={() => control('hide')}
      >
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
          <line x1="0" y1="0" x2="10" y2="10" stroke="currentColor" strokeWidth="1" />
          <line x1="10" y1="0" x2="0" y2="10" stroke="currentColor" strokeWidth="1" />
        </svg>
      </button>
    </div>
  )

  return (
    <header
      className={cn(
        // The whole bar is a drag grip; the button clusters opt out.
        'aek-aux-titlebar flex shrink-0 items-center border-b border-border bg-background text-foreground',
      )}
      data-platform={meta.platform}
    >
      {/* darwin: reserve the top-left for the native traffic lights. */}
      {darwin && <div className="w-20 shrink-0" aria-hidden />}
      {iconCluster}
      {winControls}
      <span
        className={cn(
          'ml-2 truncate text-xs text-muted-foreground select-none',
          darwin && 'sr-only',
        )}
      >
        {s.showTitleText ? t('panel.quickPrompt') : ''}
      </span>
      {/* Fill the remaining width; the bar is a pure window-move grip. */}
      <span className="flex-1" />
    </header>
  )
}
