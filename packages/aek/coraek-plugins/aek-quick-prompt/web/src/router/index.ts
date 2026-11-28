import { createRouter, createWebHashHistory } from 'vue-router'

// 选择性构建：只保留 快捷提示词(/)、设置、翻译 三个页面 / Selective build: only quick-prompt, settings, translate
const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    {
      path: '/',
      name: 'Home',
      component: () => import('@/pages/quick-prompt-in-any-program/quick-prompt-in-any-program.vue'),
    },
    {
      path: '/settings',
      name: 'Settings',
      component: () => import('@/pages/settings/index.vue'),
    },
    {
      path: '/llm-translate',
      name: 'LlmTranslate',
      component: () => import('@/pages/llm-translate/index.vue'),
    },
  ],
})

// ── Navigate to last visited page on startup / 启动时恢复上次访问的页面 ──
// Use localStorage to persist last page across app restarts
// 使用与 aekqp 无关的键名（禁止携带真实用户名）/ neutral key, no real username
const STORAGE_KEY = 'aek_quick_prompt_lastVisitedPage'

// Save last visited page when route changes
router.afterEach((to) => {
  try {
    localStorage.setItem(STORAGE_KEY, to.path)
  } catch { /* ignore */ }
})

// Navigate to last page on initial load
const lastPage = (() => {
  try {
    return localStorage.getItem(STORAGE_KEY) || '/'
  } catch {
    return '/'
  }
})()

if (lastPage !== '/' && lastPage !== router.currentRoute.value.path) {
  router.push(lastPage).catch(() => {})
}

export default router
