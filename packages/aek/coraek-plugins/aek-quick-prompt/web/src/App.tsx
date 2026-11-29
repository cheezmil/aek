import { useEffect, useRef } from 'react'
// 宿主桥：REST（config 文档）+ aekAux 窗口事件（BQ19-6；webui 缺省时降级）
// host bridge: REST (config doc) + aekAux window events (BQ19-6; degrades in webui)
import host from '@/api/host-api'
import { aekAux } from '@/types/host'
import { app, actions, useAppStore } from '@/store'
import { useHashRouter } from '@/router'
import { cn } from '@/lib/utils'
import { AuxTitleBar } from '@/components/aux-titlebar'
import QuickPromptPage from '@/pages/quick-prompt'
import HomePage from '@/pages/home'
import SettingsPage from '@/pages/settings'
import TranslatePage from '@/pages/translate'

export default function App() {
  const s = useAppStore()
  const { path, navigate } = useHashRouter()
  // BQ21-2: '/' is the EDITOR inside the desktop popup window (window.aekAux
  // injected by the shell), and the HOME hint card inside the console iframe
  // (no bridge): the editor is reached via the global-shortcut popup, never
  // embedded in the console sidebar view.
  const isAuxWindow = aekAux() !== undefined

  // 当前路径的 ref：onWindowShown 回调注册时不捕获旧值
  const pathRef = useRef(path)
  useEffect(() => {
    pathRef.current = path
  }, [path])

  useEffect(() => {
    let disposed = false
    let hashListener: (() => void) | undefined

    // 持久化最后访问的页面（宿主 merge-patch，无需先读整份配置）
    // Persist the last visited page (host merge-patch; no full config read needed)
    const persistLastVisitedPage = (nextPath: string) => {
      app.set({ lastVisitedPage: nextPath })
      host.setConfig({ lastVisitedPage: nextPath }).catch(() => {
        // ignore
      })
    }

    const onHashChange = () => {
      pathRef.current = window.location.hash.replace(/^#/, '') || '/'
      persistLastVisitedPage(pathRef.current)
    }

    // 在应用启动时加载配置 / load the config on startup
    void actions.loadConfig().then(() => {
      if (disposed) return
      persistLastVisitedPage(pathRef.current)
      hashListener = onHashChange
      window.addEventListener('hashchange', onHashChange)

      host.onWindowShown(async () => {
        // 裁剪构建后仅剩三个页面；旧配置里的 defaultPageOnShow 可能指向已移除的页面，回退到翻译页
        // After the selective build only 3 pages exist; fall back to translate if a stale config names a removed page
        const knownPaths = ['/', '/settings', '/llm-translate']
        const state = app.getState()
        let targetPath = state.defaultPageOnShow || '/llm-translate'
        const shouldKeepCurrentRoute = targetPath === '__last__'
        if (!shouldKeepCurrentRoute && !knownPaths.includes(targetPath)) {
          targetPath = '/llm-translate'
        }

        if (!shouldKeepCurrentRoute && pathRef.current !== targetPath) {
          navigate(targetPath)
          // 让 hashchange → 目标页挂载完成后再发聚焦请求
          await new Promise((resolve) => {
            setTimeout(resolve, 0)
          })
        }

        const activePath = shouldKeepCurrentRoute ? pathRef.current : targetPath
        if (activePath === '/llm-translate') {
          actions.requestTranslateSourceFocus()
        }
        if (activePath === '/') {
          actions.requestQuickPromptMainFocus()
        }
      })
    })

    return () => {
      disposed = true
      if (hashListener) window.removeEventListener('hashchange', hashListener)
    }
  }, [navigate])

  // 设置全局字体大小（实时生效）/ Apply the global font size (live)
  useEffect(() => {
    const safeSizePx = Number.isFinite(s.appFontSizePx) ? s.appFontSizePx : 14
    document.documentElement.style.setProperty('--app-font-size', `${Math.min(30, Math.max(10, safeSizePx))}px`)
  }, [s.appFontSizePx])

  // 退出悬停模式时重置临时状态（原 Pinia watch 等价）
  useEffect(() => {
    if (!s.sidebarHoverModeEnabled) {
      actions.sidebarCancelHide()
      app.set({ sidebarHoverOpen: false })
    }
  }, [s.sidebarHoverModeEnabled])

  // BQ23-3: inside the desktop aux window the SPA is the top-level document
  // (the shell loads the SPA URL directly), so `window.aekAux` is defined and
  // we draw the window's own title bar (drag + minimize/hide) above the page
  // content — mirroring the main window's `ShellTitleBar` platform policy.
  // In the webui console iframe the bridge is absent and the view is full-bleed.
  return (
    <div className={cn('w-full', isAuxWindow ? 'flex h-full flex-col' : 'h-full')}>
      {isAuxWindow && <AuxTitleBar />}
      <div className={isAuxWindow ? 'min-h-0 flex-1' : 'h-full'}>
        {path === '/'
          ? isAuxWindow ? <QuickPromptPage /> : <HomePage />
          : path === '/settings' ? <SettingsPage /> : path === '/llm-translate' ? <TranslatePage /> : isAuxWindow ? <QuickPromptPage /> : <HomePage />}
      </div>
    </div>
  )
}
