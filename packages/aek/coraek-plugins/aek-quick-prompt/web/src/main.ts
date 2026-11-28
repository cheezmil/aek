import { createApp } from 'vue'
import ElementPlus from 'element-plus'
import 'element-plus/dist/index.css'
import { createPinia } from 'pinia'
import App from './App.vue'
import router from './router'
// 外部链接处理模块已随 aekqp 裁剪：本 SPA 无外部链接入口（页面均走宿主 REST + aekAux 桥）
import VueVirtualScroller from 'vue3-virtual-scroller'
import 'vue3-virtual-scroller/dist/vue3-virtual-scroller.css'
import log from '@/utils/loglevel'
const app = createApp(App)

// 使用 Element Plus
app.use(ElementPlus)
// 使用 Pinia
app.use(createPinia())
// 使用 Router
app.use(router)
// 使用 VueVirtualScroller
app.use(VueVirtualScroller)

// 全局注册 log 对象
app.config.globalProperties.$log = log
app.provide('log', log)

app.mount('#app')
