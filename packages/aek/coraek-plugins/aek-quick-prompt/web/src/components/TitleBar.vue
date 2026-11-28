<template>
  <div class="title-bar">
    <div class="left-section">
      <img
        class="app-icon"
        :src="iconPath"
        alt="App Icon"
      />
      <div class="title" v-if="showTitleText">cheezmil-toolbox</div>
    </div>
    <div class="window-controls">
      <el-button
        v-if="isQuickPromptRoute"
        text
        class="control-button"
        :class="{ 'active-button': quickPromptHistoryPanelVisible }"
        @click="toggleQuickPromptHistoryPanel"
        title="显示或隐藏历史列表侧边栏"
      >
        <el-icon><Document /></el-icon>
      </el-button>
      <el-button
        text
        class="control-button"
        :class="{ 'active-button': sidebarRevealed }"
        @click="toggleSidebar"
        @mouseenter="onSidebarMouseEnter"
        @mouseleave="onSidebarMouseLeave"
        title="显示或隐藏侧边菜单栏"
      >
        <el-icon><Expand v-if="!sidebarRevealed" /><Fold v-else /></el-icon>
      </el-button>
      <el-button
        text
        class="control-button"
        @click="goToSettings"
        title="Settings"
      >
        <el-icon><Setting /></el-icon>
      </el-button>
      <el-button
        text
        class="control-button"
        @click="applyQuickResize"
        title="快速窗口尺寸"
      >
        <el-icon><ScaleToOriginal /></el-icon>
      </el-button>
      <el-button
        text
        class="control-button"
        :class="{ 'active-button': isAlwaysOnTop }"
        @click="toggleAlwaysOnTop"
        title="置顶"
      >
        <el-icon><TopRight /></el-icon>
      </el-button>
      <el-button
        text
        class="control-button"
        @click="minimizeWindow"
      >
        <el-icon><Minus /></el-icon>
      </el-button>
      <el-button
        text
        class="control-button"
        @click="toggleMaximize"
      >
        <el-icon>
          <FullScreen v-if="!isMaximized" />
          <CopyDocument v-else />
        </el-icon>
      </el-button>
      <el-button
        text
        class="control-button close-button"
        @click="closeWindow"
      >
        <el-icon><Close /></el-icon>
      </el-button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, onUnmounted, computed } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { Minus, FullScreen, CopyDocument, Close, TopRight, Setting, ScaleToOriginal, Expand, Fold, Document } from '@element-plus/icons-vue'
import { useAppStore } from '@/stores'
import log from '@/utils/loglevel'
// 宿主桥：窗口控制 / 置顶 / 尺寸（BQ19-6 aekAux；webui 缺省时降级）
// host bridge: window control / always-on-top / resize (aekAux BQ19-6; degrades in webui)
import host from '@/api/host-api'

const appStore = useAppStore()
const isMaximized = ref(false)
const iconPath = new URL('../assets/icon/app_icon.png', import.meta.url).href
const router = useRouter()
const route = useRoute()

const isAlwaysOnTop = computed(() => appStore.isAlwaysOnTop)
const isQuickPromptRoute = computed(() => route.path === '/')
const quickPromptHistoryPanelVisible = computed(() => appStore.quickPromptHistoryPanelVisible)
const showTitleText = computed(() => appStore.showTitleText)
const sidebarRevealed = computed(() => appStore.sidebarEffectivelyVisible)

const updateMaximizedState = () => {
  try {
    const removeMaximized = host.onMaximized(() => {
      log.log('Window maximized')
      isMaximized.value = true
    })

    const removeUnmaximized = host.onUnmaximized(() => {
      log.log('Window unmaximized')
      isMaximized.value = false
    })

    return () => {
      removeMaximized?.()
      removeUnmaximized?.()
    }
  } catch (error) {
    log.error('Error setting up window state listeners:', error)
    return undefined
  }
}

const minimizeWindow = () => {
  try {
    log.log('Minimizing window')
    void host.minimizeWindow()
  } catch (error) {
    log.error('Error minimizing window:', error)
  }
}

const toggleMaximize = () => {
  try {
    log.log('Toggling maximize')
    void host.toggleMaximize()
  } catch (error) {
    log.error('Error toggling maximize:', error)
  }
}

const closeWindow = () => {
  try {
    log.log('Closing window')
    void host.closeWindow()
  } catch (error) {
    log.error('Error closing window:', error)
  }
}

const toggleAlwaysOnTop = () => {
  try {
    const newValue = !isAlwaysOnTop.value
    log.log('Toggling always on top:', newValue)
    appStore.setAlwaysOnTop(newValue)
  } catch (error) {
    log.error('Error toggling always on top:', error)
  }
}

const goToSettings = () => {
  try {
    router.push('/settings')
  } catch (error) {
    log.error('Error navigating to settings:', error)
  }
}

const applyQuickResize = () => {
  try {
    void host.setWindowSize(appStore.quickResizeWidth, appStore.quickResizeHeight)
  } catch (error) {
    log.error('Error applying quick resize:', error)
  }
}

const toggleQuickPromptHistoryPanel = () => {
  appStore.quickPromptHistoryPanelVisible = !appStore.quickPromptHistoryPanelVisible
}

const toggleSidebar = () => {
  // Hover mode: click also reveals the sidebar; manual mode: click toggles persistent visibility.
  // 悬停模式：点击也唤出侧边栏；手动模式：点击切换持久可见性
  if (appStore.sidebarHoverModeEnabled) {
    appStore.sidebarShowOnHover()
  } else {
    appStore.sidebarVisible = !appStore.sidebarVisible
  }
}

const onSidebarMouseEnter = () => {
  if (appStore.sidebarHoverModeEnabled) appStore.sidebarShowOnHover()
}

const onSidebarMouseLeave = () => {
  if (appStore.sidebarHoverModeEnabled) appStore.sidebarScheduleHide()
}

onMounted(() => {
  const cleanup = updateMaximizedState()
  if (cleanup) {
    onUnmounted(cleanup)
  }
})
</script>

<style scoped>
.title-bar {
  height: 32px;
  background: #f5f7fa;
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 0;
  -webkit-app-region: drag;
  user-select: none;
  border-bottom: 1px solid #dcdfe6;
}

.left-section {
  display: flex;
  align-items: center;
  padding-left: 8px;
}

.app-icon {
  width: 16px;
  height: 16px;
  margin-right: 8px;
}

.title {
  font-size: 14px;
  color: #606266;
}

.window-controls {
  display: flex;
  -webkit-app-region: no-drag;
}

.control-button {
  width: 46px;
  height: 32px;
  padding: 0;
  border-radius: 0;
}

.close-button:hover {
  background-color: #f56c6c;
  color: white;
}

:deep(.el-button.is-text.control-button) {
  box-shadow: none !important;
}

:deep(.el-button.is-text.control-button:hover) {
  background-color: #e4e7ed;
}

:deep(.el-button.is-text.control-button:focus),
:deep(.el-button.is-text.control-button:active) {
  box-shadow: none !important;
}

:deep(.el-button.is-text.control-button.active-button) {
  background-color: #e4e7ed;
  color: #409eff;
  box-shadow: none !important;
}

:deep(.el-button.is-text.control-button.active-button:focus),
:deep(.el-button.is-text.control-button.active-button:active) {
  box-shadow: none !important;
}
</style>

<style>
/* Global override: remove all shadows from title bar control buttons / 全局覆盖：移除标题栏控制按钮所有阴影 */
.window-controls .el-button.is-text.control-button,
.window-controls .el-button.is-text.control-button:hover,
.window-controls .el-button.is-text.control-button:focus,
.window-controls .el-button.is-text.control-button:active,
.window-controls .el-button.is-text.control-button.active-button,
.window-controls .el-button.is-text.control-button.active-button:hover,
.window-controls .el-button.is-text.control-button.active-button:focus,
.window-controls .el-button.is-text.control-button.active-button:active {
  box-shadow: none !important;
  outline: none !important;
  -webkit-box-shadow: none !important;
  border-color: transparent !important;
}

.window-controls .el-button.is-text.control-button.active-button {
  color: #409eff !important;
}
</style>
