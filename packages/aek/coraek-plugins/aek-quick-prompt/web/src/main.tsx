import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { startHostThemeSync } from './lib/host-theme'
import './globals.css'

// BQ21-4: this SPA declares aek.uiStyle "follow" — adopt the webui host's live
// theme. The host (art-global-theme) pushes the derived --aek-* vars into the
// follow-style iframe; the listener applies them. No-op in the desktop popup
// window (no host engine to broadcast from).
startHostThemeSync()

// 外部链接处理模块已随 aekqp 裁剪：本 SPA 无外部链接入口（页面均走宿主 REST + aekAux 桥）
const container = document.getElementById('app')
if (container) {
  createRoot(container).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}
