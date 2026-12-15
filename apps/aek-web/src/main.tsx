/**
 * AEK web console entry: renders the application root directly into `#root`.
 * The dsh shell / slot system is not involved — the host serves this build as
 * the web surface, and the app talks to the host's REST APIs through
 * same-origin `fetch` (see useConsoleFacts and siblings).
 *
 * BI round: `./host-storage` is deliberately the FIRST import — it replaces
 * `window.localStorage` with the host-data-root redirect (C11+) at module
 * evaluation, before any other module can read or write storage.
 *
 * @module @cheezmil/aek-web/src/main
 */
import { Component } from 'react'
import type { ReactNode } from 'react'
import { hostStorageReady } from './host-storage.ts'
import { createRoot } from 'react-dom/client'
import { AekHome } from './Home.tsx'
import { DevAutoReloadWatcher } from './useDevAutoReload.ts'
import { TooltipProvider } from './components/ui/tooltip'
import { bootGlobalTheme } from './art-global-theme.ts'
import { setBaseAppearance } from './base-theme.ts'
import type { BaseTheme } from './base-theme.ts'
import './index.css'

/**
 * m04546: the console previously had NO error boundary — a single uncaught
 * render exception (e.g. the rail tree rebuilding after a favorite toggle)
 * blanked the ENTIRE `#root` into a dead white screen ("白屏什么都不显示").
 * This boundary contains that failure: on a render crash it renders a readable
 * fallback (the message + a reload), never a blank page.
 */
class RootErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error }
  }

  componentDidCatch(error: Error, info: { componentStack?: string }): void {
    console.error('aek-web render crash (contained by the root boundary)', error, info.componentStack)
  }

  render(): ReactNode {
    const { error } = this.state
    if (error === null) return this.props.children
    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'flex',
          flexDirection: 'column',
          gap: '12px',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '24px',
          fontFamily: 'system-ui, sans-serif',
          color: '#333',
        }}
      >
        <div style={{ fontWeight: 700, fontSize: '16px' }}>AEK hit an unexpected error.</div>
        <div style={{ fontSize: '13px', color: '#666', maxWidth: '420px', textAlign: 'center', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
          {error.message}
        </div>
        <button
          type="button"
          onClick={() => {
            window.location.reload()
          }}
          style={{
            fontSize: '13px',
            padding: '6px 14px',
            borderRadius: '6px',
            border: '1px solid #ccc',
            background: '#fff',
            cursor: 'pointer',
          }}
        >
          Reload to recover
        </button>
      </div>
    )
  }
}

// BP round (m02138 BP-13): the null check must narrow before any closure can
// use the element — a plain module-scope `const el` with the guard at the top
// level does NOT narrow inside the boot() function below.
const rootEl = document.getElementById('root')
if (rootEl === null) throw new Error('aek-web: missing #root')
const el: HTMLElement = rootEl

/**
 * Boot sequence. The build target (es2020) does not allow top-level await,
 * so the hydration wait lives inside this function: it guarantees
 * 1. the host web-storage map is live (so the persisted skin value comes
 *    from the data root, not a stale browser profile), and
 * 2. the localStorage proxy is installed before first paint.
 * Rendering without hydration would only flash the native-seed value for a
 * moment; a single same-origin GET is far cheaper than that.
 */
async function boot(): Promise<void> {
  // BP round: re-apply the persisted whole-webui skin before first paint.
  await hostStorageReady
  bootGlobalTheme()
  // m02094: the style-gallery iframe picks a base/texture entry and posts its
  // tone up as `aek-set-base-theme`; route it through the ONE shared base
  // appearance writer so the host chrome + the SPA stage move together.
  window.addEventListener('message', (event: MessageEvent) => {
    if (event.origin !== window.location.origin) return
    const message = event.data as { type?: string; theme?: string } | null
    if (message?.type !== 'aek-set-base-theme') return
    const theme = message.theme as BaseTheme | undefined
    if (theme === 'light' || theme === 'dark' || theme === 'auto') setBaseAppearance(theme)
  })
  createRoot(el).render(
    <TooltipProvider>
      <RootErrorBoundary>
        {/* Reloads the window when a dev-web build lands (the 运行实例
            auto-reload switch); headless, renders nothing. */}
        <DevAutoReloadWatcher />
        <AekHome />
      </RootErrorBoundary>
    </TooltipProvider>,
  )
}

void boot()
