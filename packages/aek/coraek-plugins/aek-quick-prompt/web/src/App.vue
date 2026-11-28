<template>
  <el-container class="layout-container">
    <el-header class="title-header" height="32px">
      <TitleBar />
    </el-header>
    <el-container class="main-content">
      <el-aside
        v-show="sidebarEffectivelyVisible"
        width="64px"
        class="icon-menu-sidebar"
        :class="{ 'is-overlay': sidebarHoverModeEnabled }"
        @mouseenter="onSidebarMouseEnter"
        @mouseleave="onSidebarMouseLeave"
      >
        <el-menu :default-active="$route.path" router @select="onSidebarMenuSelect">
          <el-menu-item index="/">
            <el-icon><HomeFilled /></el-icon>
          </el-menu-item>
          <el-menu-item index="/llm-translate">
            <el-icon><Document /></el-icon>
          </el-menu-item>
          <!-- 添加空的菜单项来让分界线看起来连续 -->
          <el-menu-item disabled style="visibility: hidden;">
            <el-icon></el-icon>
          </el-menu-item>
          <el-menu-item disabled style="visibility: hidden;">
            <el-icon></el-icon>
          </el-menu-item>
          <el-menu-item disabled style="visibility: hidden;">
            <el-icon></el-icon>
          </el-menu-item>
          <el-menu-item disabled style="visibility: hidden;">
            <el-icon></el-icon>
          </el-menu-item>
          <el-menu-item disabled style="visibility: hidden;">
            <el-icon></el-icon>
          </el-menu-item>
          <el-menu-item disabled style="visibility: hidden;">
            <el-icon></el-icon>
          </el-menu-item>
          <el-menu-item disabled style="visibility: hidden;">
            <el-icon></el-icon>
          </el-menu-item>
          <el-menu-item disabled style="visibility: hidden;">
            <el-icon></el-icon>
          </el-menu-item>
          <el-menu-item disabled style="visibility: hidden;">
            <el-icon></el-icon>
          </el-menu-item>
          <el-menu-item disabled style="visibility: hidden;">
            <el-icon></el-icon>
          </el-menu-item>

        </el-menu>
      </el-aside>
      <el-main class="content-main">
        <router-view v-slot="{ Component }">
          <component :is="Component" />
        </router-view>
      </el-main>
    </el-container>
  </el-container>
</template>

<script setup lang="ts">
import { HomeFilled, Document } from '@element-plus/icons-vue'
import TitleBar from '@/components/TitleBar.vue'
import { useAppStore } from '@/stores'
import { computed, onMounted, nextTick, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
// 宿主桥：REST（config 文档）+ aekAux 窗口事件（BQ19-6；webui 缺省时降级）
// host bridge: REST (config doc) + aekAux window events (BQ19-6; degrades in webui)
import host from '@/api/host-api'

const appStore = useAppStore()
const router = useRouter()
const currentPath = computed(() => router.currentRoute.value.path)
const sidebarEffectivelyVisible = computed(() => appStore.sidebarEffectivelyVisible)
const sidebarHoverModeEnabled = computed(() => appStore.sidebarHoverModeEnabled)

// Keep the sidebar open while the pointer is over it; schedule hide when leaving.
// 指针在侧边栏上时保持显示，离开后调度隐藏
const onSidebarMouseEnter = () => {
  if (appStore.sidebarHoverModeEnabled) appStore.sidebarCancelHide()
}
const onSidebarMouseLeave = () => {
  if (appStore.sidebarHoverModeEnabled) appStore.sidebarScheduleHide()
}

// In hover mode, optionally hide the sidebar right after navigating to a page.
// 悬停模式下，跳转页面后可选择立即隐藏侧边栏
const onSidebarMenuSelect = () => {
  if (appStore.sidebarHoverModeEnabled && appStore.sidebarHideOnClick) appStore.sidebarHideNow()
}

onMounted(async () => {
  // 在应用启动时加载配置
  await appStore.loadConfig()

  // 设置全局字体大小（实时生效）/ Apply global font size (live)
  watch(
    () => appStore.appFontSizePx,
    (sizePx) => {
      const safeSizePx = Number.isFinite(sizePx) ? sizePx : 14
      document.documentElement.style.setProperty(
        '--app-font-size',
        `${Math.min(30, Math.max(10, safeSizePx))}px`
      )
    },
    { immediate: true }
  )

  // Persist last visited page so "Last opened page" can restore and keep state.
  // 持久化最后访问的页面（宿主 merge-patch，无需先读整份配置）
  watch(
    () => router.currentRoute.value.path,
    async (path) => {
      appStore.lastVisitedPage = path
      try {
        await host.setConfig({ lastVisitedPage: path })
      } catch {
        // ignore
      }
    },
    { immediate: true }
  )

  host.onWindowShown(async () => {
    // 裁剪构建后仅剩三个页面；旧配置里的 defaultPageOnShow 可能指向已移除的页面，回退到翻译页
    // After the selective build only 3 pages exist; fall back to translate if a stale config names a removed page
    const knownPaths = ['/', '/settings', '/llm-translate']
    let targetPath = appStore.defaultPageOnShow || '/llm-translate'
    const shouldKeepCurrentRoute = targetPath === '__last__'
    if (!shouldKeepCurrentRoute && !knownPaths.includes(targetPath)) {
      targetPath = '/llm-translate'
    }

    if (!shouldKeepCurrentRoute && router.currentRoute.value.path !== targetPath) {
      await router.push(targetPath)
    }

    await nextTick()

    const activePath = shouldKeepCurrentRoute ? router.currentRoute.value.path : targetPath
    if (activePath === '/llm-translate') {
      appStore.requestTranslateSourceFocus()
    }
    if (activePath === '/') {
      appStore.requestQuickPromptMainFocus()
    }
  })
})
</script>

<style>
:root {
  --app-font-size: 14px;
}

html, body, #app, .layout-container {
  height: 100%;
  margin: 0;
  padding: 0;
}

html,
body {
  font-size: var(--app-font-size);
}

/* Ensure Element Plus inputs follow global font size / 确保 Element Plus 输入框跟随全局字号 */
:root .el-input__inner,
:root .el-textarea__inner {
  font-size: var(--app-font-size) !important;
}

.layout-container {
  width: 100vw;
  height: 100vh;
  display: flex;
  flex-direction: column;
  position: fixed;
  top: 0;
  left: 0;
  overflow: hidden;
}

.title-header {
  padding: 0;
  border-bottom: 1px solid #dcdfe6;
  background-color: #ffffff;
}

.main-content {
  flex: 1;
  display: flex;
  overflow: hidden;
  position: relative; /* anchor for overlay sidebar / 作为悬浮侧边栏的定位父级 */
}

.icon-menu-sidebar {
  background-color: #ffffff;
  overflow-x: hidden !important;
  overflow-y: hidden !important;
  transition: width 0.3s ease;
}

/* Hover mode: sidebar floats above content instead of pushing it.
   悬停模式：侧边栏悬浮覆盖在内容之上，而非挤压布局 */
.icon-menu-sidebar.is-overlay {
  position: absolute;
  top: 0;
  left: 0;
  bottom: 0;
  z-index: 20;
  box-shadow: 2px 0 8px rgba(0, 0, 0, 0.12);
}

/* 隐藏侧边栏菜单的滚动条 */
.icon-menu-sidebar :deep(.el-menu) {
  overflow-y: hidden !important;
}

.icon-menu-sidebar :deep(.el-menu::-webkit-scrollbar) {
  display: none !important;
}

.content-main {
  padding: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden; /* Prevent scrolling on the main content area */
}
</style>
