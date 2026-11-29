import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './globals.css'

// 外部链接处理模块已随 aekqp 裁剪：本 SPA 无外部链接入口（页面均走宿主 REST + aekAux 桥）
const container = document.getElementById('app')
if (container) {
  createRoot(container).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}
