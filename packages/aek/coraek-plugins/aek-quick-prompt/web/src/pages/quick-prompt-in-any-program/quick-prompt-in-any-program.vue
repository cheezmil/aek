<template>
  <el-container class="home-container">
    <!-- 历史面板与左侧菜单栏同一套悬浮逻辑 / Same hover-float logic as the left menu sidebar:
         固定时（isHistoryVisible）在布局内占位并可用 resizer 拖宽；
         未固定时鼠标进左侧 8px 触发条即悬浮弹出（overlay 不挤压内容），移出后延时收起 -->
    <el-aside
      v-show="historyPanelShown"
      :width="historyPanelWidth + 'px'"
      class="history-list-panel"
      :class="{ 'is-overlay': historyFloating }"
      @mouseenter="historyHoverCancelHide"
      @mouseleave="historyHoverScheduleHide"
    >
      <div v-if="showHistoryItemEditor" class="editor-container">
          <el-button @click="backToList">Back</el-button>
          <el-input
            type="textarea"
            v-model="selectedHistoryItem"
            class="history-item-editor"
          ></el-input>
        </div>
        <div v-else class="history-list-content">
          <el-input
            v-model="historySearchKeyword"
            placeholder="搜索已加载的列表（输入即过滤）"
            clearable
            class="history-search-input"
            @keydown.up.stop
            @keydown.down.stop
          ></el-input>
          <el-scrollbar class="scroller history-scroller">
            <div
              ref="historyListContainerRef"
              class="history-list-focus-container"
              tabindex="0"
              @mousedown="focusHistoryListContainer"
              @keydown.up.prevent="handleHistoryListArrow(-1)"
              @keydown.down.prevent="handleHistoryListArrow(1)"
            >
              <div
                v-for="(item, index) in filteredHistoryItems"
                :key="item.id"
                class="history-item"
                :class="{ selected: selectedHistoryIndex === index }"
                :data-history-index="index"
                @click="onHistoryItemClick(item.content, index)"
              >
                {{ getHistoryItemDisplayText(item.content) }}
              </div>
              <div v-if="hasMoreHistory" class="history-load-more" @click="loadMoreItems">
                加载更多... ({{ historyLoadedCount }}/{{ historyTotalCount }})
              </div>
              <div v-else-if="historyTotalCount > 0" class="history-count-info">
                {{ historyTotalCount }} 条记录
              </div>
            </div>
          </el-scrollbar>
        </div>
    </el-aside>

    <div v-if="isHistoryVisible" class="resizer" @mousedown="initResize"></div>

    <el-main class="input-main-content" :class="{ 'panel-hidden': !isHistoryVisible }">
      <div class="input-area">
       <div class="folder-path-management" v-if="!appStore.fixedPromptDirEnabled">
         <div class="folder-path-input-container">
           <el-input
             v-model="newFolderPath"
             placeholder="输入文件夹绝对路径"
             @keydown.enter="addFolderPath"
             class="folder-path-input"
           ></el-input>
           <el-checkbox v-model="showFolderNameOnly" class="show-folder-name-checkbox">显示文件夹名称而不是绝对路径</el-checkbox>
         </div>
         <el-scrollbar class="folder-path-scroller">
           <div
             v-for="folder in appStore.folderPaths"
             :key="folder.id"
             class="folder-path-item"
             :class="{ selected: selectedFolderPath === folder.path, disabled: newFolderPath.trim() }"
             @click="selectFolderPath(folder.path)"
             :title="folder.path"
           >
             <span class="folder-path-text">{{ showFolderNameOnly ? getFolderName(folder.path) : folder.path }}</span>
             <el-button @click.stop="removeFolderPath(folder.id)" type="danger" :icon="Close" size="small" circle />
           </div>
         </el-scrollbar>
       </div>
        <!-- ===== Preset group 1 / 预设提示词1 ===== -->
        <div class="prompt-control-group">
          <div class="inline-controls">
            <el-checkbox v-model="appStore.isPresetPromptEnabled" label="启用预设提示词1"></el-checkbox>
            <el-button class="load-main-prompt-btn" @click="loadMainPrompt">加载临时保存的main-prompt</el-button>
            <el-button class="preset-add-btn-inline" @click="addPreset1" title="新增预设1">+</el-button>
          </div>
          <div
            v-if="appStore.isPresetPromptEnabled"
            class="prompt-textarea preset-prompt monaco-preset-prompt"
            ref="preset1ContainerRef"
            :style="{ height: presetPromptHeight + 'px' }"
          ></div>
        </div>

        <div
          v-if="appStore.isPresetPromptEnabled"
          class="preset-buttons-row"
          ref="preset1ButtonsRowRef"
          :style="{ maxHeight: presetButtonsRowHeight + 'px' }"
        >
          <div
            v-for="n in appStore.presetCount"
            :key="n"
            class="preset-btn"
            :class="{ active: appStore.activePresetIndex === n, favorite: appStore.presetFavorites.includes(n) }"
            @click="loadPreset1File(n)"
            @dblclick.prevent="togglePreset1Favorite(n)"
            @contextmenu.prevent="openPreset1ContextMenu($event, n)"
          >
            <span class="preset-btn-num">{{ n }}</span>
            <span v-if="appStore.presetFavorites.includes(n)" class="preset-star">⭐</span>
          </div>
        </div>

        <!-- Right-click context menu for preset1 buttons / 预设1 按钮右键菜单 -->
        <Teleport to="body">
          <div
            v-if="preset1ContextMenu.visible"
            class="preset-context-menu"
            :style="{ left: preset1ContextMenu.x + 'px', top: preset1ContextMenu.y + 'px' }"
            @click.stop
            @contextmenu.prevent
          >
            <div class="preset-context-item danger" @click="confirmDeletePreset1">
              删除预设1 {{ preset1ContextMenu.index }}
            </div>
          </div>
        </Teleport>

        <!-- ===== Preset group 2 / 预设提示词2 ===== -->
        <div class="prompt-control-group">
          <div class="inline-controls">
            <el-checkbox v-model="appStore.isPreset2PromptEnabled" label="启用预设提示词2"></el-checkbox>
            <el-button class="preset-add-btn-inline" @click="addPreset2" title="新增预设2">+</el-button>
          </div>
          <div
            v-if="appStore.isPreset2PromptEnabled"
            class="prompt-textarea preset-prompt monaco-preset-prompt"
            ref="preset2ContainerRef"
            :style="{ height: presetPromptHeight + 'px' }"
          ></div>
        </div>

        <div
          v-if="appStore.isPreset2PromptEnabled"
          class="preset-buttons-row"
          ref="preset2ButtonsRowRef"
          :style="{ maxHeight: presetButtonsRowHeight + 'px' }"
        >
          <div
            v-for="n in appStore.preset2Count"
            :key="n"
            class="preset-btn"
            :class="{ active: appStore.activePreset2Index === n, favorite: appStore.preset2Favorites.includes(n) }"
            @click="loadPreset2File(n)"
            @dblclick.prevent="togglePreset2Favorite(n)"
            @contextmenu.prevent="openPreset2ContextMenu($event, n)"
          >
            <span class="preset-btn-num">{{ n }}</span>
            <span v-if="appStore.preset2Favorites.includes(n)" class="preset-star">⭐</span>
          </div>
        </div>

        <!-- Right-click context menu for preset2 buttons / 预设2 按钮右键菜单 -->
        <Teleport to="body">
          <div
            v-if="preset2ContextMenu.visible"
            class="preset-context-menu"
            :style="{ left: preset2ContextMenu.x + 'px', top: preset2ContextMenu.y + 'px' }"
            @click.stop
            @contextmenu.prevent
          >
            <div class="preset-context-item danger" @click="confirmDeletePreset2">
              删除预设2 {{ preset2ContextMenu.index }}
            </div>
          </div>
        </Teleport>

        <!-- ===== Preset group 3 / 预设提示词3（与预设2同理） ===== -->
        <div class="prompt-control-group">
          <div class="inline-controls">
            <el-checkbox v-model="appStore.isPreset3PromptEnabled" label="启用预设提示词3"></el-checkbox>
            <el-button class="preset-add-btn-inline" @click="addPreset3" title="新增预设3">+</el-button>
          </div>
          <div
            v-if="appStore.isPreset3PromptEnabled"
            class="prompt-textarea preset-prompt monaco-preset-prompt"
            ref="preset3ContainerRef"
            :style="{ height: presetPromptHeight + 'px' }"
          ></div>
        </div>

        <div
          v-if="appStore.isPreset3PromptEnabled"
          class="preset-buttons-row"
          ref="preset3ButtonsRowRef"
          :style="{ maxHeight: presetButtonsRowHeight + 'px' }"
        >
          <div
            v-for="n in appStore.preset3Count"
            :key="n"
            class="preset-btn"
            :class="{ active: appStore.activePreset3Index === n, favorite: appStore.preset3Favorites.includes(n) }"
            @click="loadPreset3File(n)"
            @dblclick.prevent="togglePreset3Favorite(n)"
            @contextmenu.prevent="openPreset3ContextMenu($event, n)"
          >
            <span class="preset-btn-num">{{ n }}</span>
            <span v-if="appStore.preset3Favorites.includes(n)" class="preset-star">⭐</span>
          </div>
        </div>

        <!-- Right-click context menu for preset3 buttons / 预设3 按钮右键菜单 -->
        <Teleport to="body">
          <div
            v-if="preset3ContextMenu.visible"
            class="preset-context-menu"
            :style="{ left: preset3ContextMenu.x + 'px', top: preset3ContextMenu.y + 'px' }"
            @click.stop
            @contextmenu.prevent
          >
            <div class="preset-context-item danger" @click="confirmDeletePreset3">
              删除预设3 {{ preset3ContextMenu.index }}
            </div>
          </div>
        </Teleport>

        <!-- ===== Preset group 4 / 预设提示词4（设置页开关启用后显示 / 由设置页开关控制显示） ===== -->
        <template v-if="appStore.isPreset4PromptEnabled">
          <div class="prompt-control-group">
            <div class="inline-controls">
              <el-checkbox v-model="appStore.isPreset4PromptEnabled" label="启用预设提示词4"></el-checkbox>
              <el-button class="preset-add-btn-inline" @click="addPreset4" title="新增预设4">+</el-button>
            </div>
            <div
              class="prompt-textarea preset-prompt monaco-preset-prompt"
              ref="preset4ContainerRef"
              :style="{ height: presetPromptHeight + 'px' }"
            ></div>
          </div>

          <div
            class="preset-buttons-row"
            ref="preset4ButtonsRowRef"
            :style="{ maxHeight: presetButtonsRowHeight + 'px' }"
          >
            <div
              v-for="n in appStore.preset4Count"
              :key="n"
              class="preset-btn"
              :class="{ active: appStore.activePreset4Index === n, favorite: appStore.preset4Favorites.includes(n) }"
              @click="loadPreset4File(n)"
              @dblclick.prevent="togglePreset4Favorite(n)"
              @contextmenu.prevent="openPreset4ContextMenu($event, n)"
            >
              <span class="preset-btn-num">{{ n }}</span>
              <span v-if="appStore.preset4Favorites.includes(n)" class="preset-star">⭐</span>
            </div>
          </div>

          <!-- Right-click context menu for preset4 buttons / 预设4 按钮右键菜单 -->
          <Teleport to="body">
            <div
              v-if="preset4ContextMenu.visible"
              class="preset-context-menu"
              :style="{ left: preset4ContextMenu.x + 'px', top: preset4ContextMenu.y + 'px' }"
              @click.stop
              @contextmenu.prevent
            >
              <div class="preset-context-item danger" @click="confirmDeletePreset4">
                删除预设4 {{ preset4ContextMenu.index }}
              </div>
            </div>
          </Teleport>
        </template>

        <!-- ===== Preset group 5 / 预设提示词5（设置页开关启用后显示 / 由设置页开关控制显示） ===== -->
        <template v-if="appStore.isPreset5PromptEnabled">
          <div class="prompt-control-group">
            <div class="inline-controls">
              <el-checkbox v-model="appStore.isPreset5PromptEnabled" label="启用预设提示词5"></el-checkbox>
              <el-button class="preset-add-btn-inline" @click="addPreset5" title="新增预设5">+</el-button>
            </div>
            <div
              class="prompt-textarea preset-prompt monaco-preset-prompt"
              ref="preset5ContainerRef"
              :style="{ height: presetPromptHeight + 'px' }"
            ></div>
          </div>

          <div
            class="preset-buttons-row"
            ref="preset5ButtonsRowRef"
            :style="{ maxHeight: presetButtonsRowHeight + 'px' }"
          >
            <div
              v-for="n in appStore.preset5Count"
              :key="n"
              class="preset-btn"
              :class="{ active: appStore.activePreset5Index === n, favorite: appStore.preset5Favorites.includes(n) }"
              @click="loadPreset5File(n)"
              @dblclick.prevent="togglePreset5Favorite(n)"
              @contextmenu.prevent="openPreset5ContextMenu($event, n)"
            >
              <span class="preset-btn-num">{{ n }}</span>
              <span v-if="appStore.preset5Favorites.includes(n)" class="preset-star">⭐</span>
            </div>
          </div>

          <!-- Right-click context menu for preset5 buttons / 预设5 按钮右键菜单 -->
          <Teleport to="body">
            <div
              v-if="preset5ContextMenu.visible"
              class="preset-context-menu"
              :style="{ left: preset5ContextMenu.x + 'px', top: preset5ContextMenu.y + 'px' }"
              @click.stop
              @contextmenu.prevent
            >
              <div class="preset-context-item danger" @click="confirmDeletePreset5">
                删除预设5 {{ preset5ContextMenu.index }}
              </div>
            </div>
          </Teleport>
        </template>

        <!-- ===== Preset group 6 / 预设提示词6（设置页开关启用后显示 / 由设置页开关控制显示） ===== -->
        <template v-if="appStore.isPreset6PromptEnabled">
          <div class="prompt-control-group">
            <div class="inline-controls">
              <el-checkbox v-model="appStore.isPreset6PromptEnabled" label="启用预设提示词6"></el-checkbox>
              <el-button class="preset-add-btn-inline" @click="addPreset6" title="新增预设6">+</el-button>
            </div>
            <div
              class="prompt-textarea preset-prompt monaco-preset-prompt"
              ref="preset6ContainerRef"
              :style="{ height: presetPromptHeight + 'px' }"
            ></div>
          </div>

          <div
            class="preset-buttons-row"
            ref="preset6ButtonsRowRef"
            :style="{ maxHeight: presetButtonsRowHeight + 'px' }"
          >
            <div
              v-for="n in appStore.preset6Count"
              :key="n"
              class="preset-btn"
              :class="{ active: appStore.activePreset6Index === n, favorite: appStore.preset6Favorites.includes(n) }"
              @click="loadPreset6File(n)"
              @dblclick.prevent="togglePreset6Favorite(n)"
              @contextmenu.prevent="openPreset6ContextMenu($event, n)"
            >
              <span class="preset-btn-num">{{ n }}</span>
              <span v-if="appStore.preset6Favorites.includes(n)" class="preset-star">⭐</span>
            </div>
          </div>

          <!-- Right-click context menu for preset6 buttons / 预设6 按钮右键菜单 -->
          <Teleport to="body">
            <div
              v-if="preset6ContextMenu.visible"
              class="preset-context-menu"
              :style="{ left: preset6ContextMenu.x + 'px', top: preset6ContextMenu.y + 'px' }"
              @click.stop
              @contextmenu.prevent
            >
              <div class="preset-context-item danger" @click="confirmDeletePreset6">
                删除预设6 {{ preset6ContextMenu.index }}
              </div>
            </div>
          </Teleport>
        </template>

        <div class="inline-controls">
          <!-- Enter button: glyph label, behavior swaps with Ctrl/Cmd+Enter when setting enabled / Enter 按钮：图标标签，开启交换后功能变为 Ctrl/Cmd+Enter（仅复制 main-prompt） -->
          <!-- Always clickable, even when main-prompt is empty (an empty main still copies the enabled presets). / 始终可点击，main-prompt 为空时仍会复制已启用的预设 -->
          <el-button @click="swap ? triggerCtrlEnter() : triggerEnter()" title="Enter">⏎</el-button>
          <!-- Ctrl/Cmd+Enter button: platform glyph label, behavior swaps with Enter when setting enabled / Ctrl/Cmd+Enter 按钮：按平台显示 ⌘/Ctrl 图标，开启交换后功能变为 Enter（含预设提交） -->
          <el-button @click="swap ? triggerEnter() : triggerCtrlEnter()" :title="isMac ? 'Cmd+Enter' : 'Ctrl+Enter'">{{ isMac ? '⌘⏎' : 'Ctrl⏎' }}</el-button>
          <el-button @click="triggerShiftEnter" :disabled="mainPromptReadonly" title="Shift+Enter">⇧⏎</el-button>
        </div>

        <div
          class="prompt-textarea main-prompt monaco-main-prompt"
          ref="monacoContainerRef"
          :class="{
            disabled: mainPromptReadonly,
          }"
        ></div>
      </div>
    </el-main>

    <!-- 悬浮触发条：未固定时贴在最左缘的 8px 区域，鼠标进入即弹出历史面板（悬浮态）
         / Hover trigger strip: 8px at the left edge when not pinned; entering pops the panel up (floating) -->
    <div
      v-if="!isHistoryVisible"
      class="history-hover-zone"
      @mouseenter="historyHoverShow"
      @mouseleave="historyHoverScheduleHide"
    ></div>
  </el-container>
</template>

<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount, onUnmounted, computed, nextTick, watch, getCurrentInstance } from 'vue';
import { storeToRefs } from 'pinia';
import { useAppStore } from '@/stores';
// 宿主桥：config/文件/prompt 目录走宿主 REST，窗口/剪贴板/布防走 aekAux（webui 缺省降级）
// host bridge: config/files/dirs via host REST, window/clipboard/trigger via aekAux (degrades in webui)
import host from '@/api/host-api';
import { usePresetGroup } from './usePresetGroup';
import { ElScrollbar, ElInput, ElCheckbox, ElButton, ElMessage, ElNotification } from 'element-plus';
import { Close } from '@element-plus/icons-vue';

// Monaco workers setup for Vite / Vite 下 Monaco worker 配置
// Ref: common Vite pattern via `?worker` imports / 常见的 Vite `?worker` 导入方式
import editorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker';
import jsonWorker from 'monaco-editor/esm/vs/language/json/json.worker?worker';
import cssWorker from 'monaco-editor/esm/vs/language/css/css.worker?worker';
import htmlWorker from 'monaco-editor/esm/vs/language/html/html.worker?worker';
import tsWorker from 'monaco-editor/esm/vs/language/typescript/ts.worker?worker';

// 获取当前组件实例以访问全局属性
const instance = getCurrentInstance();
const $log = instance?.appContext.config.globalProperties.$log;

// 提升初始化：后面早期定义的 computed/watch（如 isHistoryVisible 的 watch）会在 setup 阶段立即求值，
// 必须在它们之前完成 store 获取，否则会触发 TDZ（Cannot access 'appStore' before initialization）
// Hoisted: earlier-defined computeds/watchers evaluate during setup and need the store before them
const appStore = useAppStore();

// Configure MonacoEnvironment for workers / 配置 MonacoEnvironment 以正确加载 workers
const setupMonacoEnvironment = () => {
  // In browser/electron renderer, `globalThis` is window/self. / 在浏览器/Electron 渲染进程里 globalThis 等同于 window/self
  (globalThis as any).MonacoEnvironment = {
    getWorker(_: any, label: string) {
      switch (label) {
        case 'json':
          return new (jsonWorker as any)();
        case 'css':
        case 'scss':
        case 'less':
          return new (cssWorker as any)();
        case 'html':
        case 'handlebars':
        case 'razor':
          return new (htmlWorker as any)();
        case 'typescript':
        case 'javascript':
          return new (tsWorker as any)();
        default:
          return new (editorWorker as any)();
      }
    },
  };
};

const selectedHistoryItem = ref('');
const showHistoryItemEditor = ref(false);
const monacoContainerRef = ref<HTMLElement | null>(null);
const historyListContainerRef = ref<HTMLElement | null>(null);
const filePromptPath = ref('');
const newFolderPath = ref('');
const selectedFolderPath = ref<string | null>(null);
// History list panel visibility is controlled from the title bar and persisted via the store.
// 历史列表侧边栏可见性由标题栏图标控制，并通过 store 持久化。
const isHistoryVisible = computed({
  get: () => appStore.quickPromptHistoryPanelVisible,
  set: (value: boolean) => (appStore.quickPromptHistoryPanelVisible = value),
});

// ===== 历史面板悬浮逻辑（与左侧菜单栏侧边栏同一套行为）/ History panel hover-float (mirrors the main sidebar) =====
// 临时悬停态：未固定时鼠标进入左缘触发条弹出，移出后延时收起（延时复用侧边栏设置 sidebarHideDelayMs）
// Transient hover state: popped up by the left-edge strip when not pinned, auto-hides after sidebarHideDelayMs
const historyHoverOpen = ref(false);
let historyHoverHideTimer: ReturnType<typeof setTimeout> | null = null;

// 悬浮态 = 未固定 且 被悬停弹出 / Floating = not pinned but revealed by hover
const historyFloating = computed(() => !isHistoryVisible.value && historyHoverOpen.value);
// 实际可见 = 固定 或 悬停弹出 / Effectively visible = pinned OR hover-revealed
const historyPanelShown = computed(() => isHistoryVisible.value || historyHoverOpen.value);

// 取消待执行的收起 / Cancel a pending auto-hide
const historyHoverCancelHide = () => {
  if (historyHoverHideTimer) {
    clearTimeout(historyHoverHideTimer);
    historyHoverHideTimer = null;
  }
};

// 鼠标进入触发条 / 面板：立即（取消收起并）弹出 / Enter zone or panel: cancel hide and reveal
const historyHoverShow = () => {
  historyHoverCancelHide();
  historyHoverOpen.value = true;
};

// 鼠标移出：延时收起（与侧边栏一致；固定态下不收起）/ Leave: schedule hide (same as sidebar; pinned never auto-hides)
const historyHoverScheduleHide = () => {
  if (isHistoryVisible.value) return;
  historyHoverCancelHide();
  historyHoverHideTimer = setTimeout(() => {
    historyHoverOpen.value = false;
    historyHoverHideTimer = null;
  }, appStore.sidebarHideDelayMs);
};

// 悬浮态下点「历史条目」立即收起（与侧边栏点菜单项收起一致，复用 sidebarHideOnClick）
// In floating mode, clicking a history item hides the panel now (like the sidebar's hide-on-click)
const hideFloatingHistoryIfOnClick = () => {
  if (historyFloating.value && appStore.sidebarHideOnClick) {
    historyHoverCancelHide();
    historyHoverOpen.value = false;
  }
};

// 从标题栏固定面板时清掉临时悬停态 / Reset transient hover state when pinned via the title bar
watch(isHistoryVisible, (pinned) => {
  if (pinned) {
    historyHoverCancelHide();
    historyHoverOpen.value = false;
  }
});

// 组件卸载时清理定时器 / Clean up the timer on unmount
onUnmounted(() => {
  historyHoverCancelHide();
});

const historySearchKeyword = ref('');
const selectedHistoryIndex = ref(-1);
const selectedHistoryItemId = ref<number | null>(null);
const showFolderNameOnly = computed({
  get: () => appStore.showFolderNameOnly,
  set: (value) => (appStore.showFolderNameOnly = value)
});

// Pagination / 分页相关
const historyTotalCount = computed(() => appStore.getHistoryTotalCount());
const historyLoadedCount = computed(() => appStore.history.length);
const hasMoreHistory = computed(() => historyLoadedCount.value < historyTotalCount.value);
const loadMoreItems = () => {
  appStore.loadMoreHistory();
};

const getFolderName = (path: string): string => {
  const parts = path.replace(/\\/g, '/').split('/');
  return parts[parts.length - 1] || parts[parts.length - 2];
};

const getFilenameFromPath = (filePath: string): string => {
  const parts = filePath.replace(/\\/g, '/').split('/');
  return parts[parts.length - 1] || filePath;
};


const getHistoryItemDisplayText = (content: string): string => {
  if (appStore.fixedPromptDirEnabled) {
    // content is ts string like "20260705_183000" / content 是时间戳字符串
    return formatTsForDisplay(content);
  }
  return content.length > 100 ? content.substring(0, 100) + '...' : content;
};

// 将剪贴板文本兼容codex：每个非空行末尾追加字面量“\\n”或指定数量的空格 / Codex clipboard compat: append literal "\\n" or configured spaces to each non-empty line
const makeClipboardTextCodexCompatible = (text: string, mode: 'backslash_n' | 'space', spaceCount = 2): string => {
  const normalizedSpaceCount = Number.isFinite(spaceCount) ? Math.max(1, Math.min(100, Math.floor(spaceCount))) : 2
  const suffix = mode === 'space' ? ' '.repeat(normalizedSpaceCount) : '\\n'
  // Normalize CRLF/CR to LF first, otherwise trailing '\r' will shift suffix position (e.g. "\r \n"). / 先统一换行为 LF，避免残留 '\r' 让后缀错位（例如 "\r \n"）
  const normalizedText = (text ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  return normalizedText
    .split('\n')
    .map((line) => (line.length > 0 ? `${line}${suffix}` : line))
    .join('\n');
};

// 将中文单、双引号替换为英文单、双引号 / Replace Chinese single/double quotes with English quotes
const replaceChineseQuotesWithEnglishQuotes = (text: string): string => {
  return text
    // Curly single quotes and fullwidth apostrophe / 弯引号单引号与全角单引号
    .replace(/[‘’‚‛＇]/g, "'")
    // Curly double quotes and fullwidth quote / 弯引号双引号与全角双引号
    .replace(/[“”„‟＂]/g, '"')
    // Corner quotes used in Chinese/Japanese typography / 中文/日文常见的角引号
    .replace(/[「」『』]/g, '"');
};

// 自动保存相关变量
const autoSaveTimer = ref<NodeJS.Timeout | null>(null);
const lastSavedContent = ref('');
const hasUnsavedChanges = ref(false);


// Whether the app is running on macOS (for Cmd vs Ctrl key hints) / 是否运行在 macOS（决定显示 ⌘ 还是 Ctrl）
const isMac = computed(() => appStore.isMac);
// Whether to swap Enter and Ctrl+Enter behaviors / 是否交换 Enter 和 Ctrl+Enter 行为
const swap = computed(() => appStore.quickPromptEnterCtrlEnterSwap);
// Total preset slots (grows via "+") / 预设槽位总数（点「+」增长）
const presetCount = computed(() => appStore.presetCount);
const normalizedHistorySearchKeyword = computed(() => historySearchKeyword.value.trim().toLowerCase());
const filteredHistoryItems = computed(() => {
  const keyword = normalizedHistorySearchKeyword.value;
  if (!keyword) {
    return appStore.history;
  }

  if (!appStore.fixedPromptDirEnabled) {
    return appStore.history.filter(item => item.content.toLowerCase().includes(keyword));
  }

  // Fixed mode: search in-memory entries by ts + content / 固定目录模式：直接搜索内存中的条目
  const lowerKeyword = keyword.toLowerCase();
  return appStore.history.filter(item => {
    const ts = item.content; // in fixed mode, content is the ts string
    const entry = fixedPromptEntries.value.find(e => e.ts === ts);
    if (!entry) return ts.toLowerCase().includes(lowerKeyword);
    return entry.ts.toLowerCase().includes(lowerKeyword) || entry.content.toLowerCase().includes(lowerKeyword);
  });
});

const scrollHistoryItemIntoView = (index: number) => {
  if (index < 0) return;
  const listContainer = historyListContainerRef.value;
  if (!listContainer) return;
  const itemElement = listContainer.querySelector<HTMLElement>(`[data-history-index="${index}"]`);
  itemElement?.scrollIntoView({ block: 'nearest' });
};

const setHistorySelectionByIndex = (index: number) => {
  const items = filteredHistoryItems.value;
  if (!items.length) {
    selectedHistoryIndex.value = -1;
    selectedHistoryItemId.value = null;
    return;
  }

  const normalizedIndex = Math.max(0, Math.min(index, items.length - 1));
  selectedHistoryIndex.value = normalizedIndex;
  selectedHistoryItemId.value = items[normalizedIndex].id;
  void nextTick(() => scrollHistoryItemIntoView(normalizedIndex));
};

const focusHistoryListContainer = () => {
  historyListContainerRef.value?.focus();
  if (selectedHistoryIndex.value < 0 && filteredHistoryItems.value.length > 0) {
    setHistorySelectionByIndex(0);
  }
};

const handleHistoryListArrow = (offset: number) => {
  if (!filteredHistoryItems.value.length) return;
  if (selectedHistoryIndex.value < 0) {
    const fallbackIndex = offset > 0 ? 0 : filteredHistoryItems.value.length - 1;
    setHistorySelectionByIndex(fallbackIndex);
    const firstSelectedItem = filteredHistoryItems.value[selectedHistoryIndex.value];
    if (firstSelectedItem) {
      void copyHistoryItem(firstSelectedItem.content);
    }
    return;
  }
  setHistorySelectionByIndex(selectedHistoryIndex.value + offset);
  const selectedItem = filteredHistoryItems.value[selectedHistoryIndex.value];
  if (selectedItem) {
    void copyHistoryItem(selectedItem.content);
  }
};

watch(
  filteredHistoryItems,
  (items) => {
    if (!items.length) {
      selectedHistoryIndex.value = -1;
      selectedHistoryItemId.value = null;
      return;
    }

    const matchedIndex = selectedHistoryItemId.value == null
      ? -1
      : items.findIndex(item => item.id === selectedHistoryItemId.value);

    if (matchedIndex >= 0) {
      selectedHistoryIndex.value = matchedIndex;
      void nextTick(() => scrollHistoryItemIntoView(matchedIndex));
      return;
    }

    setHistorySelectionByIndex(0);
  },
  { immediate: true }
);

// Parsed entries from merged all.md / 从合并文件解析出的条目数组
interface FixedPromptEntry { ts: string; content: string }
const fixedPromptEntries = ref<FixedPromptEntry[]>([]);

// Parse all.md content into entries array / 将 all.md 内容解析为条目数组
const parseAllMd = (raw: string): FixedPromptEntry[] => {
  const entries: FixedPromptEntry[] = [];
  const regex = /---(\d{8}_\d{6})_head---\n([\s\S]*?)\n---\d{8}_\d{6}_end---/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(raw)) !== null) {
    entries.push({ ts: match[1], content: match[2] });
  }
  return entries;
};

// Format timestamp for display / 格式化时间戳用于显示
const formatTsForDisplay = (ts: string): string => {
  // "20260705_183000" → "2026-07-05 18:30:00"
  const m = ts.match(/^(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})$/);
  if (!m) return ts;
  return `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:${m[6]}`;
};

const saveConfig = async () => {
  const config = await host.getConfig();
  config.historyPanelWidth = appStore.quickPromptHistoryPanelWidth;
  config.isPresetPromptEnabled = appStore.isPresetPromptEnabled;
  config.isPreset2PromptEnabled = appStore.isPreset2PromptEnabled;
  config.isPreset3PromptEnabled = appStore.isPreset3PromptEnabled;
  config.isPreset4PromptEnabled = appStore.isPreset4PromptEnabled;
  config.isPreset5PromptEnabled = appStore.isPreset5PromptEnabled;
  config.isPreset6PromptEnabled = appStore.isPreset6PromptEnabled;
  config.quickPromptHistoryPanelVisible = appStore.quickPromptHistoryPanelVisible;
  config.quickPromptPresetPromptHeight = appStore.quickPromptPresetPromptHeight;
  config.quickPromptPresetButtonsRowHeight = appStore.quickPromptPresetButtonsRowHeight;
  config.showFolderNameOnly = appStore.showFolderNameOnly;
  config.folderPaths = appStore.folderPaths.map(p => p.path);
  config.selectedFolderPath = selectedFolderPath.value; // 保存选中的路径
  await host.setConfig(config);
};

watch([() => appStore.isPresetPromptEnabled, () => appStore.isPreset2PromptEnabled, () => appStore.isPreset3PromptEnabled, () => appStore.isPreset4PromptEnabled, () => appStore.isPreset5PromptEnabled, () => appStore.isPreset6PromptEnabled, () => appStore.quickPromptHistoryPanelVisible, () => appStore.quickPromptPresetPromptHeight, () => appStore.quickPromptPresetButtonsRowHeight, () => appStore.showFolderNameOnly, () => appStore.folderPaths, () => selectedFolderPath.value], saveConfig, { deep: true });

const newContent = computed({
  get: () => appStore.newContent,
  set: (value: string) => {
    appStore.newContent = value;
    // 检测内容是否有变化
    if (value !== lastSavedContent.value) {
      hasUnsavedChanges.value = true;
    }
  },
});
// Prompt storage directory, relative to the app data root
// ($AEK_HOME/quick-prompt/). Never climb out with `..`: the data root sits
// inside the AEK slot, so `../x` would drop a stray directory next to it.
// / 提示词存放目录，相对应用数据根；不要用 `..` 往外爬
const promptsDir = 'prompts';
// Preset prompt files directory (1.md ~ N.md) / 预设提示词文件目录
// 相对于数据根的路径
const presetFilesDir = 'pages/quick-prompt-in-any-program/md';

const ALL_MD_FILENAME = 'all.md';

const loadPromptHistoryFromPromptsDir = async () => {
  if (appStore.fixedPromptDirEnabled) {
    const allMdPath = `${appStore.fixedPromptDirPath}/${ALL_MD_FILENAME}`;
    const raw = await host.readFile(allMdPath);

    if (raw) {
      fixedPromptEntries.value = parseAllMd(raw).reverse(); // newest first / 最新的在前
    } else {
      fixedPromptEntries.value = [];
    }

    // Convert entries to history items (ts as content identifier) / 将条目转为历史记录（ts 作为标识）
    const historyItems = fixedPromptEntries.value.map(e => e.ts);
    appStore.loadHistory(historyItems);
    return;
  }

  fixedPromptEntries.value = [];
  const files = await host.getFilesInDirectory(promptsDir);

  // Sort files numerically in descending order
  files.sort((a, b) => {
    const numA = parseInt(a.match(/(\d+)\.md$/)?.[1] || '0', 10);
    const numB = parseInt(b.match(/(\d+)\.md$/)?.[1] || '0', 10);
    return numB - numA;
  });

  const historyItems: string[] = [];
  // Read files in parallel batches / 分批并行读取文件
  const BATCH_SIZE = 10;
  for (let i = 0; i < files.length; i += BATCH_SIZE) {
    const batch = files.slice(i, i + BATCH_SIZE);
    const contents = await Promise.all(batch.map(file => host.readFile(file)));
    for (const content of contents) {
      if (content) {
        const items = content
          .split('```plaintext')
          .slice(1)
          .map(item => item.split('```')[0].trim())
          .filter(Boolean);
        historyItems.push(...items);
      }
    }
  }
  appStore.loadHistory(historyItems);
};

const handleEnter = async (event: KeyboardEvent) => {
  // Shift+Enter: insert newline, do NOT submit / Shift+Enter：换行，不提交
  if (event.shiftKey) return;

  // Allow pressing Enter / Ctrl+Enter even when the main prompt is empty:
  // when empty we skip writing to history, but still copy the enabled preset(s)
  // so the user can submit a preset alone. If there is nothing to paste at all,
  // we just hide the window.
  // 允许 main-prompt 为空时也能按 Enter / Ctrl+Enter：为空时跳过写入历史，
  // 仍会复制已启用的预设，便于单独提交预设；若确实无可粘贴内容则仅隐藏窗口。
  const isCtrlEnter = event.ctrlKey;
  const contentToSave = newContent.value;
  const isMainEmpty = !contentToSave.trim();

  // Only persist to history when main content is non-empty. / 仅当 main 内容非空时才写入历史
  if (!isMainEmpty) {
    if (appStore.fixedPromptDirEnabled) {
      // Generate timestamp and append to all.md / 生成时间戳并追加到 all.md
      const now = new Date();
      const pad2 = (n: number) => String(n).padStart(2, '0');
      const ts = `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}_${pad2(now.getHours())}${pad2(now.getMinutes())}${pad2(now.getSeconds())}`;
      const block = `\n---${ts}_head---\n${contentToSave}\n---${ts}_end---`;

      const allMdPath = `${appStore.fixedPromptDirPath}/${ALL_MD_FILENAME}`;
      const existing = await host.readFile(allMdPath) || '';
      await host.writeFile(allMdPath, existing + block);

      // Update in-memory entries and history / 更新内存中的条目和历史记录
      fixedPromptEntries.value = [{ ts, content: contentToSave }, ...fixedPromptEntries.value];
      appStore.loadHistory(fixedPromptEntries.value.map(e => e.ts));
    } else {
      const formattedContent = `\`\`\`plaintext\n${contentToSave}\n\`\`\``;

      // Enter: write to latest numbered file (1.md/2.md/...) by prepending a plaintext block.
      // Alt+Enter: create the next numbered file and write the plaintext block into it.
      const shouldCreateNewFile = event.altKey;
      if (shouldCreateNewFile) {
        const nextFilename = await host.getNextFilename(promptsDir);
        if (nextFilename) {
          await host.writeFile(nextFilename, formattedContent);
        }
      } else {
        const latestFilename = await host.getLatestFilename(promptsDir);
        if (latestFilename) {
          const existingContent = (await host.readFile(latestFilename)) || '';
          const newFileContent = formattedContent + (existingContent ? `\n${existingContent}` : '');
          await host.writeFile(latestFilename, newFileContent);
        }
      }

      // Refresh history view (it now reads from the same prompts directory).
      await loadPromptHistoryFromPromptsDir();
    }
  }

  // Build combined text: Enter/Alt+Enter include enabled presets; Ctrl+Enter is main-only.
  // 组合文本：Enter/Alt+Enter 含已启用预设；Ctrl+Enter 仅 main。
  let combinedText = '';
  const parts: string[] = [];
  if (!isCtrlEnter) {
    if (appStore.isPresetPromptEnabled && appStore.presetPrompt) {
      parts.push(appStore.presetPrompt);
    }
    if (appStore.isPreset2PromptEnabled && appStore.preset2Prompt) {
      parts.push(appStore.preset2Prompt);
    }
    if (appStore.isPreset3PromptEnabled && appStore.preset3Prompt) {
      parts.push(appStore.preset3Prompt);
    }
    if (appStore.isPreset4PromptEnabled && appStore.preset4Prompt) {
      parts.push(appStore.preset4Prompt);
    }
    if (appStore.isPreset5PromptEnabled && appStore.preset5Prompt) {
      parts.push(appStore.preset5Prompt);
    }
    if (appStore.isPreset6PromptEnabled && appStore.preset6Prompt) {
      parts.push(appStore.preset6Prompt);
    }
  }
  parts.push(newContent.value);
  combinedText = parts.join('\n');

  if (appStore.codexClipboardCompatEnabled) {
    if (appStore.codexClipboardCompatReplaceCnQuotesEnabled) {
      combinedText = replaceChineseQuotesWithEnglishQuotes(combinedText);
    }
    combinedText = makeClipboardTextCodexCompatible(combinedText, appStore.codexClipboardCompatLineSuffixMode, appStore.codexClipboardCompatSpaceCount);
  }

  // Clear main prompt (no-op when already empty). / 清空 main（已为空时无操作）
  appStore.newContent = '';

  // Nothing meaningful to paste: just hide the window without arming the click.
  // 无可粘贴内容时仅隐藏窗口，不布防点击。
  if (!combinedText.trim()) {
    await host.hideWindow();
    return;
  }

  await host.copyToClipboard(combinedText, {
    plainTextOnly: appStore.quickPromptPlainTextCopyEnabled,
  });

  // 自动粘贴依赖主进程模拟按键。macOS 上未获「辅助功能」权限时系统会静默丢弃，
  // 表现为「按了 Enter 没反应」。这里做一次门禁：已授权则照常布防；
  // 未授权则弹窗说明并给出授权入口，然后仍然布防（避免权限问题被误判为功能失效）。
  // 非 macOS 平台该 IPC 直接返回 true，无额外开销。
  await host
    .ensureAccessibilityForPaste()
    .catch(() => true); // 旧版主进程无此 IPC 时不阻断流程

  host.armTriggerClick('enter-hide');
  await host.hideWindow();
};

const addFolderPath = () => {
  let path = newFolderPath.value.trim();

  // 粘贴的路径可能带引号：剥离成对的外层引号 / allow pasted paths wrapped in quotes; strip them
  if ((path.startsWith('"') && path.endsWith('"')) || (path.startsWith("'") && path.endsWith("'"))) {
    path = path.slice(1, -1).trim();
  }

  // Normalize separators for validation/parsing
  const normalizedForValidation = path.replace(/\//g, '\\');

  // 如果启用了自动提取文件夹路径功能
  if (appStore.autoExtractFolderPath) {
    // 检查是否是文件路径（包含文件扩展名）
    const fileExtensionRegex = /\.[a-zA-Z0-9]+$/;
    if (fileExtensionRegex.test(normalizedForValidation)) {
      // 提取文件夹路径
      const lastBackslashIndex = normalizedForValidation.lastIndexOf('\\');
      if (lastBackslashIndex > 0) {
        path = normalizedForValidation.substring(0, lastBackslashIndex + 1); // 保留末尾的反斜杠
      }
    }
  }

  // 验证路径是否为有效的 Windows 风格绝对路径（盘符开头）/ validate a Windows-style drive-letter path
  const isValidPath = /^[a-zA-Z]:[\\/]/.test(normalizedForValidation);

  if (path && isValidPath) {
    appStore.addFolderPath(normalizedForValidation);
    newFolderPath.value = '';
  } else if (path) {
    // 如果输入了内容但格式不正确，则提示用户
    ElMessage.error('请输入有效的文件夹绝对路径。');
  }
};

const removeFolderPath = (id: number) => {
  appStore.removeFolderPath(id);
};

const selectFolderPath = async (path: string) => {
  if (newFolderPath.value.trim()) return;

  // 检查文件夹是否存在
  const pathExists = await host.checkDirectoryExists(path);
  if (!pathExists) {
    // 如果路径不存在，从配置中删除并显示提示
    const folderToRemove = appStore.folderPaths.find(p => p.path === path);
    if (folderToRemove) {
      appStore.removeFolderPath(folderToRemove.id);
      // 显示小提示
      ElNotification({
        title: '',
        message: '路径不存在，自动剔除',
        type: 'warning',
        duration: 2000,
        position: 'top-right',
        offset: 20,
        customClass: 'small-notification'
      });
    }
    // 如果删除的是当前选中的路径，清空选中状态
    if (selectedFolderPath.value === path) {
      selectedFolderPath.value = null;
    }
    return;
  }

  selectedFolderPath.value = path;

  await loadPromptHistoryFromPromptsDir();
};

const copyHistoryItem = async (text: string) => {
  if (appStore.fixedPromptDirEnabled) {
    // text is the ts string, look up content from in-memory entries / text 是 ts，从内存查找内容
    const entry = fixedPromptEntries.value.find(e => e.ts === text);
    if (entry) {
      newContent.value = entry.content;
    }
    return;
  }
  newContent.value = text;
};

const onHistoryItemClick = async (text: string, index: number) => {
  setHistorySelectionByIndex(index);
  await copyHistoryItem(text);
  // 悬浮态下点击条目后收起（与侧边栏行为一致）/ Floating: collapse after clicking an item
  hideFloatingHistoryIfOnClick();
};

const backToList = () => {
  showHistoryItemEditor.value = false;
};

const mainPromptReadonly = computed(() => !appStore.fixedPromptDirEnabled && !selectedFolderPath.value && !newFolderPath.value.trim());

// Trigger Enter programmatically / 点击按钮等价于按 Enter
const triggerEnter = async () => {
  await handleEnter({ shiftKey: false, altKey: false, ctrlKey: false } as KeyboardEvent);
};

// Trigger Shift+Enter programmatically / 点击按钮等价于按 Shift+Enter
const triggerShiftEnter = () => {
  if (mainPromptReadonly.value) return;

  if (!monacoEditor) {
    newContent.value = `${newContent.value}\n`;
    return;
  }

  const selection = monacoEditor.getSelection?.();
  if (!selection) {
    newContent.value = `${newContent.value}\n`;
    return;
  }

  monacoEditor.executeEdits('shift-enter-button', [
    {
      range: selection,
      text: '\n',
      forceMoveMarkers: true,
    },
  ]);
  monacoEditor.focus();
};

// Trigger Ctrl+Enter programmatically / 点击按钮等价于按 Ctrl+Enter：保存 prompt 并复制 main-prompt（不带预设提示词）
const triggerCtrlEnter = async () => {
  await handleEnter({ shiftKey: false, altKey: false, ctrlKey: true } as KeyboardEvent);
};

// Monaco editor instance / Monaco 编辑器实例
let monacoEditor: any | null = null;
let monacoModule: any | null = null;
let suppressModelToStateSync = false;
let suppressStateToModelSync = false;

const syncEditorReadonly = () => {
  const isDisabled = mainPromptReadonly.value;
  if (monacoEditor) {
    monacoEditor.updateOptions({ readOnly: isDisabled });
  }
};

const syncMonacoLineNumbers = () => {
  const lineNumbers = appStore.quickPromptMonacoShowLineNumbers ? 'on' : 'off';
  const opts = {
    lineNumbers,
    // Remove line number gutter spacing when line numbers are off / 行号关闭时移除左侧占位
    lineNumbersMinChars: appStore.quickPromptMonacoShowLineNumbers ? 5 : 0,
    lineDecorationsWidth: appStore.quickPromptMonacoShowLineNumbers ? 10 : 0,
  };
  if (monacoEditor) monacoEditor.updateOptions(opts);
  presetGroup1.updateOptions(opts);
  presetGroup2.updateOptions(opts);
  presetGroup3.updateOptions(opts);
  presetGroup4.updateOptions(opts);
  presetGroup5.updateOptions(opts);
  presetGroup6.updateOptions(opts);
};

const syncMonacoTheme = () => {
  if (!monacoModule) return;
  const theme = appStore.quickPromptMonacoTheme === 'dark' ? 'xdx-dark-modern' : 'xdx-light-modern';
  monacoModule.editor.setTheme(theme);
};

const focusMainPromptEditor = async () => {
  await nextTick();
  if (!monacoEditor) return;
  monacoEditor.layout?.();
  monacoEditor.focus();
};

// Shared VSCode-style options for both editors / 两个编辑器共用的 VSCode 风格配置
const monacoBaseOptions = (value: string) => ({
  value: value ?? '',
  language: 'markdown',
  theme: appStore.quickPromptMonacoTheme === 'dark' ? 'xdx-dark-modern' : 'xdx-light-modern',
  automaticLayout: true,
  wordWrap: 'on',
  minimap: { enabled: false },
  scrollBeyondLastLine: false,
  fontSize: 14,
  lineNumbers: appStore.quickPromptMonacoShowLineNumbers ? 'on' : 'off',
  lineNumbersMinChars: appStore.quickPromptMonacoShowLineNumbers ? 5 : 0,
  lineDecorationsWidth: appStore.quickPromptMonacoShowLineNumbers ? 10 : 0,
  glyphMargin: false,
  folding: false,
  renderLineHighlight: 'none',
  quickSuggestions: false,
  suggestOnTriggerCharacters: false,
  // Remove the right-side black marker (cursor/overview ruler) / 去掉右侧黑色定位标记（overview ruler 光标）
  overviewRulerBorder: false,
  overviewRulerLanes: 0,
  hideCursorInOverviewRuler: true,
  // Disable unicode highlight boxes (e.g. CJK punctuation yellow boxes) / 禁用 Unicode 高亮框（例如中文标点黄色框）
  unicodeHighlight: {
    ambiguousCharacters: false,
    invisibleCharacters: false,
    nonBasicASCII: false,
  },
  // Add padding so text doesn't touch the border / 增加内边距，避免文字贴边
  padding: { top: 10, bottom: 10 },
  // Hide native/editor scrollbars (use mouse wheel to scroll) / 隐藏滚动条（依赖滚轮/触控板滚动）
  scrollbar: {
    vertical: 'hidden',
    horizontal: 'hidden',
    useShadows: false,
    handleMouseWheel: true,
    alwaysConsumeMouseWheel: false,
  },
});

// --- Preset groups via composable / 通过组合式函数创建两组预设 ---
// 注意：必须定义在 monacoBaseOptions 之后（TDZ 约束），且 monacoModule 的引用
// 都包在闭包里延迟到运行时求值，因此这里不再有时序问题。
// Note: must be placed after monacoBaseOptions (TDZ constraint); the
// monacoModule reference is deferred in a closure, so no ordering issue.
// Preset group 1 keeps the legacy config keys for backward compatibility;
// preset group 2 uses the *2-suffixed keys and its own md2 directory.
// 预设1 沿用旧配置键以向后兼容；预设2 使用带 *2 后缀的键与独立的 md2 目录。
const preset2FilesDir = 'pages/quick-prompt-in-any-program/md2';
// Preset groups 3-6 use their own mdN directories, created on demand by the file writer.
// 预设3~6 各自独立 mdN 目录，首次写入时由 write-file 自动创建。
const preset3FilesDir = 'pages/quick-prompt-in-any-program/md3';
const preset4FilesDir = 'pages/quick-prompt-in-any-program/md4';
const preset5FilesDir = 'pages/quick-prompt-in-any-program/md5';
const preset6FilesDir = 'pages/quick-prompt-in-any-program/md6';

// Reactive refs straight from the store so the composable can read/write them.
// 直接从 store 取响应式引用，供组合式函数读写。
const {
  isPresetPromptEnabled: preset1EnabledRef,
  presetPrompt: preset1PromptRef,
  activePresetIndex: preset1ActiveRef,
  presetCount: preset1CountRef,
  presetFavorites: preset1FavoritesRef,
  isPreset2PromptEnabled: preset2EnabledRef,
  preset2Prompt: preset2PromptRef,
  activePreset2Index: preset2ActiveRef,
  preset2Count: preset2CountRef,
  preset2Favorites: preset2FavoritesRef,
  isPreset3PromptEnabled: preset3EnabledRef,
  preset3Prompt: preset3PromptRef,
  activePreset3Index: preset3ActiveRef,
  preset3Count: preset3CountRef,
  preset3Favorites: preset3FavoritesRef,
  isPreset4PromptEnabled: preset4EnabledRef,
  preset4Prompt: preset4PromptRef,
  activePreset4Index: preset4ActiveRef,
  preset4Count: preset4CountRef,
  preset4Favorites: preset4FavoritesRef,
  isPreset5PromptEnabled: preset5EnabledRef,
  preset5Prompt: preset5PromptRef,
  activePreset5Index: preset5ActiveRef,
  preset5Count: preset5CountRef,
  preset5Favorites: preset5FavoritesRef,
  isPreset6PromptEnabled: preset6EnabledRef,
  preset6Prompt: preset6PromptRef,
  activePreset6Index: preset6ActiveRef,
  preset6Count: preset6CountRef,
  preset6Favorites: preset6FavoritesRef,
} = storeToRefs(appStore);

const presetGroup1 = usePresetGroup({
  group: 1,
  label: '预设提示词1',
  filesDir: presetFilesDir,
  enabled: preset1EnabledRef,
  prompt: preset1PromptRef,
  activeIndex: preset1ActiveRef,
  count: preset1CountRef,
  favorites: preset1FavoritesRef,
  configActiveKey: 'activePresetIndex',
  configCountKey: 'presetCount',
  configFavoritesKey: 'presetFavorites',
  getMonacoModule: () => monacoModule,
  monacoBaseOptions,
  $log,
});
const {
  containerRef: preset1ContainerRef,
  buttonsRowRef: preset1ButtonsRowRef,
  contextMenu: preset1ContextMenu,
  loadPresetFile: loadPreset1File,
  addPreset: addPreset1,
  confirmDeletePreset: confirmDeletePreset1,
  openPresetContextMenu: openPreset1ContextMenu,
  closePresetContextMenu: closePreset1ContextMenu,
  toggleFavorite: togglePreset1Favorite,
} = presetGroup1;

const presetGroup2 = usePresetGroup({
  group: 2,
  label: '预设提示词2',
  filesDir: preset2FilesDir,
  enabled: preset2EnabledRef,
  prompt: preset2PromptRef,
  activeIndex: preset2ActiveRef,
  count: preset2CountRef,
  favorites: preset2FavoritesRef,
  configActiveKey: 'activePreset2Index',
  configCountKey: 'preset2Count',
  configFavoritesKey: 'preset2Favorites',
  getMonacoModule: () => monacoModule,
  monacoBaseOptions,
  $log,
});
const {
  containerRef: preset2ContainerRef,
  buttonsRowRef: preset2ButtonsRowRef,
  contextMenu: preset2ContextMenu,
  loadPresetFile: loadPreset2File,
  addPreset: addPreset2,
  confirmDeletePreset: confirmDeletePreset2,
  openPresetContextMenu: openPreset2ContextMenu,
  closePresetContextMenu: closePreset2ContextMenu,
  toggleFavorite: togglePreset2Favorite,
} = presetGroup2;

const presetGroup3 = usePresetGroup({
  group: 3,
  label: '预设提示词3',
  filesDir: preset3FilesDir,
  enabled: preset3EnabledRef,
  prompt: preset3PromptRef,
  activeIndex: preset3ActiveRef,
  count: preset3CountRef,
  favorites: preset3FavoritesRef,
  configActiveKey: 'activePreset3Index',
  configCountKey: 'preset3Count',
  configFavoritesKey: 'preset3Favorites',
  getMonacoModule: () => monacoModule,
  monacoBaseOptions,
  $log,
});
const {
  containerRef: preset3ContainerRef,
  buttonsRowRef: preset3ButtonsRowRef,
  contextMenu: preset3ContextMenu,
  loadPresetFile: loadPreset3File,
  addPreset: addPreset3,
  confirmDeletePreset: confirmDeletePreset3,
  openPresetContextMenu: openPreset3ContextMenu,
  closePresetContextMenu: closePreset3ContextMenu,
  toggleFavorite: togglePreset3Favorite,
} = presetGroup3;

const presetGroup4 = usePresetGroup({
  group: 4,
  label: '预设提示词4',
  filesDir: preset4FilesDir,
  enabled: preset4EnabledRef,
  prompt: preset4PromptRef,
  activeIndex: preset4ActiveRef,
  count: preset4CountRef,
  favorites: preset4FavoritesRef,
  configActiveKey: 'activePreset4Index',
  configCountKey: 'preset4Count',
  configFavoritesKey: 'preset4Favorites',
  getMonacoModule: () => monacoModule,
  monacoBaseOptions,
  $log,
});
const {
  containerRef: preset4ContainerRef,
  buttonsRowRef: preset4ButtonsRowRef,
  contextMenu: preset4ContextMenu,
  loadPresetFile: loadPreset4File,
  addPreset: addPreset4,
  confirmDeletePreset: confirmDeletePreset4,
  openPresetContextMenu: openPreset4ContextMenu,
  closePresetContextMenu: closePreset4ContextMenu,
  toggleFavorite: togglePreset4Favorite,
} = presetGroup4;

const presetGroup5 = usePresetGroup({
  group: 5,
  label: '预设提示词5',
  filesDir: preset5FilesDir,
  enabled: preset5EnabledRef,
  prompt: preset5PromptRef,
  activeIndex: preset5ActiveRef,
  count: preset5CountRef,
  favorites: preset5FavoritesRef,
  configActiveKey: 'activePreset5Index',
  configCountKey: 'preset5Count',
  configFavoritesKey: 'preset5Favorites',
  getMonacoModule: () => monacoModule,
  monacoBaseOptions,
  $log,
});
const {
  containerRef: preset5ContainerRef,
  buttonsRowRef: preset5ButtonsRowRef,
  contextMenu: preset5ContextMenu,
  loadPresetFile: loadPreset5File,
  addPreset: addPreset5,
  confirmDeletePreset: confirmDeletePreset5,
  openPresetContextMenu: openPreset5ContextMenu,
  closePresetContextMenu: closePreset5ContextMenu,
  toggleFavorite: togglePreset5Favorite,
} = presetGroup5;

const presetGroup6 = usePresetGroup({
  group: 6,
  label: '预设提示词6',
  filesDir: preset6FilesDir,
  enabled: preset6EnabledRef,
  prompt: preset6PromptRef,
  activeIndex: preset6ActiveRef,
  count: preset6CountRef,
  favorites: preset6FavoritesRef,
  configActiveKey: 'activePreset6Index',
  configCountKey: 'preset6Count',
  configFavoritesKey: 'preset6Favorites',
  getMonacoModule: () => monacoModule,
  monacoBaseOptions,
  $log,
});
const {
  containerRef: preset6ContainerRef,
  buttonsRowRef: preset6ButtonsRowRef,
  contextMenu: preset6ContextMenu,
  loadPresetFile: loadPreset6File,
  addPreset: addPreset6,
  confirmDeletePreset: confirmDeletePreset6,
  openPresetContextMenu: openPreset6ContextMenu,
  closePresetContextMenu: closePreset6ContextMenu,
  toggleFavorite: togglePreset6Favorite,
} = presetGroup6;

// Preset prompt editor height (px), shared by both groups. / 预设提示词文本框高度（px），两组共用。
const presetPromptHeight = computed(() => appStore.quickPromptPresetPromptHeight);
// Preset number buttons row max height (px), shared by both groups. / 预设数字按钮行最大高度（px），两组共用。
const presetButtonsRowHeight = computed(() => appStore.quickPromptPresetButtonsRowHeight);

// Close all preset context menus on any outside click / 点击外部时关闭所有预设右键菜单
const closeAllPresetContextMenus = () => {
  closePreset1ContextMenu();
  closePreset2ContextMenu();
  closePreset3ContextMenu();
  closePreset4ContextMenu();
  closePreset5ContextMenu();
  closePreset6ContextMenu();
};
onMounted(() => {
  document.addEventListener('click', closeAllPresetContextMenus);
});
onBeforeUnmount(() => {
  document.removeEventListener('click', closeAllPresetContextMenus);
});

const mountMonaco = async () => {
  if (!monacoContainerRef.value) return;

  setupMonacoEnvironment();

  // Lazy import to ensure MonacoEnvironment is set first / 懒加载以确保先设置 MonacoEnvironment
  monacoModule = await import('monaco-editor');

  // Define custom themes once / 定义自定义主题（只需一次）
  if (!monacoModule.editor._xdxThemesDefined) {
    monacoModule.editor.defineTheme('xdx-light-modern', {
      base: 'vs',
      inherit: true,
      rules: [
        // Markdown headings / Markdown 标题
        { token: 'keyword.md', foreground: '569CD6' },
        { token: 'keyword.md.header', foreground: '569CD6' },
        { token: 'markup.heading', foreground: '569CD6' },
        { token: 'markup.heading.markdown', foreground: '569CD6' },
      ],
      colors: {},
    });
    monacoModule.editor.defineTheme('xdx-dark-modern', {
      base: 'vs-dark',
      inherit: true,
      rules: [
        { token: 'keyword.md', foreground: '569CD6' },
        { token: 'keyword.md.header', foreground: '569CD6' },
        { token: 'markup.heading', foreground: '569CD6' },
        { token: 'markup.heading.markdown', foreground: '569CD6' },
      ],
      colors: {},
    });
    monacoModule.editor._xdxThemesDefined = true;
  }

  // Shared VSCode-style options for both editors / 两个编辑器共用的 VSCode 风格配置
  monacoEditor = monacoModule.editor.create(monacoContainerRef.value, monacoBaseOptions(newContent.value));

  // Preset editors mount dynamically via usePresetGroup watchers (not here) / 预设编辑器通过 composable 的 watch 动态挂载
  presetGroup1.mount();
  presetGroup2.mount();
  presetGroup3.mount();
  presetGroup4.mount();
  presetGroup5.mount();
  presetGroup6.mount();

  // Shortcut behavior / 快捷键行为
  // - Enter / Alt+Enter: submit (no newline) / 提交（不换行）
  // - Ctrl+Enter: copy main-prompt only and hide window / 仅复制 main-prompt 并隐藏窗口
  // - Shift+Enter: newline / 换行
  monacoEditor.onKeyDown((e: any) => {
    const monacoKeyCodeEnter = monacoModule?.KeyCode?.Enter;
    if (!monacoKeyCodeEnter) return;
    if (e.keyCode !== monacoKeyCodeEnter) return;

    // Allow Shift+Enter to be the normal newline behavior / Shift+Enter 保持默认换行
    if (e.shiftKey) return;

    e.preventDefault();
    e.stopPropagation();

    // Route keyboard shortcuts to the same functions the buttons call,
    // so they always stay in sync — no duplicate logic.
    // 快捷键直接复用按钮的触发函数，保证行为永远一致，不再单独计算。
    const modifierPressed = !!(e.ctrlKey || e.metaKey);
    if (modifierPressed) {
      void (swap.value ? triggerEnter() : triggerCtrlEnter());
    } else {
      void (swap.value ? triggerCtrlEnter() : triggerEnter());
    }
  });

  // Model -> state sync / 编辑器内容同步到状态
  monacoEditor.onDidChangeModelContent(() => {
    if (!monacoEditor) return;
    if (suppressModelToStateSync) return;
    suppressStateToModelSync = true;
    newContent.value = monacoEditor.getValue();
    suppressStateToModelSync = false;
  });

  syncEditorReadonly();
  syncMonacoTheme();
  syncMonacoLineNumbers();
};

onMounted(async () => {
  await mountMonaco();
});

onBeforeUnmount(() => {
  try {
    monacoEditor?.dispose?.();
  } finally {
    monacoEditor = null;
    monacoModule = null;
  }
});

// State -> model sync (e.g. loadMainPrompt) / 状态变化同步到编辑器（例如 loadMainPrompt）
watch(
  () => newContent.value,
  (value) => {
    if (!monacoEditor) return;
    if (suppressStateToModelSync) return;
    const nextValue = value ?? '';
    const currentValue = monacoEditor.getValue();
    if (currentValue === nextValue) return;

    suppressModelToStateSync = true;
    monacoEditor.setValue(nextValue);
    suppressModelToStateSync = false;
  }
);

watch([() => appStore.fixedPromptDirEnabled, () => selectedFolderPath.value, () => newFolderPath.value], () => {
  syncEditorReadonly();
});

watch([() => appStore.quickPromptMonacoShowLineNumbers, () => appStore.quickPromptMonacoTheme], () => {
  syncMonacoLineNumbers();
  syncMonacoTheme();
});

watch(
  () => appStore.quickPromptMainFocusRequestId,
  () => {
    void focusMainPromptEditor();
  }
);

onMounted(async () => {
  // 1. 首先加载所有配置，包括 folderPaths
  await appStore.loadConfig();

  // 2. 从 store 中获取已加载的配置来设置本地状态
  const config = await host.getConfig(); // 再次获取以确保是最新的，或者直接从 appStore 获取

  if (config.filePromptPath) {
    filePromptPath.value = config.filePromptPath;
  }
  // isFilePromptEnabled 和 isPresetPromptEnabled 已经由 loadConfig 处理

  // Auto-load last active preset files (if any) on mount / 启动时自动加载上次激活的预设文件
  await presetGroup1.loadActiveIfAny();
  await presetGroup2.loadActiveIfAny();
  await presetGroup3.loadActiveIfAny();
  await presetGroup4.loadActiveIfAny();
  await presetGroup5.loadActiveIfAny();
  await presetGroup6.loadActiveIfAny();

  // 固定目录模式：进入页面后立刻加载时间戳命名与旧命名的 md 列表 / Fixed directory mode: load timestamp-named and legacy-named md files immediately on page entry
  if (appStore.fixedPromptDirEnabled) {
    await loadPromptHistoryFromPromptsDir();
    return;
  }

  // 3. 如果配置中存在上次选中的文件夹路径，则选中它并加载历史
  if (config.selectedFolderPath && appStore.folderPaths.some(p => p.path === config.selectedFolderPath)) {
    selectedFolderPath.value = config.selectedFolderPath;
    await selectFolderPath(config.selectedFolderPath);
  } else if (appStore.folderPaths.length > 0) {
    // 如果没有上次选中的路径，但有保存的路径，则选中第一个
    selectedFolderPath.value = appStore.folderPaths[0].path;
    await selectFolderPath(appStore.folderPaths[0].path);
  }
  // 否则，不加载任何历史记录，历史列表为空
});

// 添加日志调试信息
onMounted(() => {
  $log?.log?.('Component mounted successfully');
});

const historyPanelWidth = computed({
  get: () => appStore.quickPromptHistoryPanelWidth,
  set: (value: number) => (appStore.quickPromptHistoryPanelWidth = value),
});

const initResize = (e: MouseEvent) => {
  const startX = e.clientX;
  const startWidth = historyPanelWidth.value;
  const doDrag = (e: MouseEvent) => {
    const newWidth = startWidth + (e.clientX - startX);
    if (newWidth > 100) { // Minimum width
      historyPanelWidth.value = newWidth;
    }
  };
  const stopDrag = async () => {
    document.documentElement.removeEventListener('mousemove', doDrag, false);
    document.documentElement.removeEventListener('mouseup', stopDrag, false);
    await saveConfig();
  };
  document.documentElement.addEventListener('mousemove', doDrag, false);
  document.documentElement.addEventListener('mouseup', stopDrag, false);
};

const mainPromptFilePath = `${promptsDir}/main-prompt.md`;

const saveMainPrompt = async (showNotification = false) => {
  try {
    // 只有当内容有变化时才保存
    if (!hasUnsavedChanges.value) {
      return;
    }

    await host.writeFile(mainPromptFilePath, newContent.value);
    lastSavedContent.value = newContent.value;
    hasUnsavedChanges.value = false;

    // 显示保存成功通知
    if (showNotification && appStore.showMainPromptAutoSaveNotification) {
      ElNotification({
        title: '自动保存成功',
        message: '提示词已自动保存',
        type: 'success',
        duration: 2000,
        position: 'top-right',
        icon: 'Check',
        customClass: 'small-notification'
      });
    }

    $log?.log?.('Main prompt saved successfully.');
  } catch (error) {
    $log?.error?.('Failed to save main prompt:', error);
  }
};

// 启动自动保存计时器
const startAutoSaveTimer = () => {
  // 清除现有计时器
  if (autoSaveTimer.value) {
    clearInterval(autoSaveTimer.value);
  }

  // 设置新的计时器，每30秒执行一次
  autoSaveTimer.value = setInterval(() => {
    saveMainPrompt(appStore.showMainPromptAutoSaveNotification); // 传入true表示需要显示通知
  }, 30000);
};

const loadMainPrompt = async () => {
  try {
    const content = await host.readFile(mainPromptFilePath);
    newContent.value = content;
    $log?.log?.('Main prompt loaded successfully.');
  } catch (error) {
    $log?.error?.('Failed to load main prompt:', error);
  }
};

onMounted(() => {
  const handleKeyDown = (event: KeyboardEvent) => {
    // Accept Ctrl+S (Win/Linux) and Cmd+S (macOS) / 同时支持 Ctrl+S（Win/Linux）与 ⌘+S（macOS）
    if ((event.ctrlKey || event.metaKey) && event.key === 's') {
      event.preventDefault();
      saveMainPrompt();
    }
  };

  window.addEventListener('keydown', handleKeyDown);

  // 初始化最后保存的内容
  lastSavedContent.value = newContent.value;

  // 启动自动保存计时器
  startAutoSaveTimer();

  return () => {
    window.removeEventListener('keydown', handleKeyDown);
    // 清除自动保存计时器
    if (autoSaveTimer.value) {
      clearInterval(autoSaveTimer.value);
    }
  };
});

// 添加日志调试信息
onMounted(() => {
  $log?.log?.('Keyboard event listener added for Ctrl+S');
});
</script>

<style scoped>
.folder-path-management {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-bottom: 8px;
  border-bottom: 1px solid #dcdfe6;
  margin-bottom: 8px;
  font-size: 12px;
}

.folder-path-management .folder-path-scroller {
  max-height: 100px; /* Limit height in main view */
}

.folder-path-management :deep(.el-input__inner) {
  font-size: 12px;
  height: 24px;
}

.folder-path-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 2px 5px;
  cursor: pointer;
  transition: background-color 0.2s;
}

.folder-path-item.disabled {
  cursor: not-allowed;
  background-color: #f5f7fa;
  color: #c0c4cc;
}

.folder-path-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  margin-right: 8px;
  font-size: 11px; /* Further reduce font size */
}

.folder-path-item .el-button.is-circle {
  width: 18px;
  height: 18px;
}

.folder-path-item .el-button.is-circle :deep(.el-icon) {
  font-size: 10px;
}

.history-list-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 5px 0;
}

.folder-path-item.selected {
  background-color: #ecf5ff;
}

.home-container {

  height: 100vh; /* Fallback for browsers that do not support Custom Properties */
  height: calc(var(--vh, 1vh) * 100);
  display: flex;
  flex-direction: row;
  overflow: hidden;
  position: relative; /* 悬浮历史面板的定位父级 / Anchor for the floating history panel */
}

.prompt-control-group {
  display: flex;
  flex-direction: column;
  gap: 6px; /* Space between "加载临时保存的main-prompt" row and textarea / 按钮行与预设文本框间距 */
  margin-bottom: 0;
  scrollbar-width: none;
  -ms-overflow-style: none;
}

.inline-controls {
  display: flex;
  align-items: center;
  gap: 2px; /* Reduce gap */
  overflow: visible;
  /* Leave 1px room so Element Plus button borders won't be clipped by any ancestor overflow/rounding / 预留 1px 空间，避免按钮边框被祖先 overflow/像素取整裁切 */
  padding-top: 0;
  padding-bottom: 0;
  /* Prevent any scrollbar gutters from appearing in this row / 避免这一行右侧出现滚动条沟槽 */
  scrollbar-width: none;
  -ms-overflow-style: none;
}

.prompt-control-group::-webkit-scrollbar,
.inline-controls::-webkit-scrollbar {
  width: 0 !important;
  height: 0 !important;
  display: none !important;
}

.inline-controls .el-checkbox {
  transform: scale(0.9); /* Scale down checkbox */
  /* Pivot from the left so the scaled checkbox stays flush with the editor's left edge.
     以左边缘为缩放原点，使缩放后的复选框与文本框左边缘对齐 */
  transform-origin: left center;
  margin-right: 0; /* Adjust margin */
}

.inline-controls .el-button {
  font-size: 12px;
  padding: 0 4px;
}

/* Ensure this button participates in the same flex sizing rules / 保持该按钮与其他按钮相同的自适应行为 */
.inline-controls :deep(.load-main-prompt-btn) {
  width: 100%;
  height: 24px;
  font-size: 11px;
  padding: 0 4px;
  line-height: 22px;
}

/* Make buttons responsive: single button fills row; multiple buttons share space / 按钮响应式：单个占满；多个均分 */
.inline-controls :deep(.el-button) {
  flex: 1 1 0;
  min-width: 0;
}

.prompt-control-group .el-checkbox {
  margin-bottom: 0;
}

.history-list-panel {
  background-color: #ffffff;
  padding: 8px;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

/* 悬浮态（未固定时被悬停弹出）：盖在主内容之上，不挤压布局，与左侧菜单栏侧边栏的 is-overlay 同风格
   / Floating state (hover-revealed while not pinned): overlays the main content like the main sidebar's is-overlay */
.history-list-panel.is-overlay {
  position: absolute;
  top: 0;
  left: 0;
  bottom: 0;
  z-index: 30;
  box-shadow: 2px 0 8px rgba(0, 0, 0, 0.12);
}

/* 悬停触发条：未固定时贴在最左缘的 8px 区域，鼠标进入即弹出面板 / 8px left-edge strip that reveals the panel on hover */
.history-hover-zone {
  position: absolute;
  top: 0;
  left: 0;
  bottom: 0;
  width: 8px;
  z-index: 25;
  cursor: pointer;
  /* 轻微提示：悬停时显示淡色竖条，让用户知道这里可以拉出历史面板 / Subtle affordance on hover */
  background: transparent;
  transition: background-color 0.15s ease;
}

.history-hover-zone:hover {
  background: rgba(144, 147, 153, 0.15);
}

.history-list-content {
  display: flex;
  flex: 1;
  min-height: 0;
  flex-direction: column;
  gap: 6px;
}

.history-search-input {
  flex: 0 0 auto;
}

.scroller::-webkit-scrollbar,
.folder-path-scroller::-webkit-scrollbar,
.prompt-textarea :deep(.el-textarea__inner::-webkit-scrollbar) {
  display: none;
}

.scroller {
  flex-grow: 1;
  height: 0; /* Allow flex-grow to control the height */
}

.history-list-focus-container {
  min-height: 100%;
  outline: none;
}

.history-item {
  padding: 8px 10px; /* Adjust padding */
  cursor: pointer;
  border-bottom: 1px solid #eee;
  white-space: pre-wrap;
  word-break: break-all;
  font-size: 12px; /* Reduce font size */
  line-height: 1.4; /* Adjust line height */
}

.history-item:hover {
  background-color: #f5f5f5;
}

.history-item.selected {
  background-color: #e6f4ff;
}

.history-load-more {
  padding: 8px 10px;
  cursor: pointer;
  text-align: center;
  font-size: 12px;
  color: #409eff;
  border-bottom: 1px solid #eee;
  transition: background-color 0.2s;
}

.history-load-more:hover {
  background-color: #ecf5ff;
}

.history-count-info {
  padding: 8px 10px;
  text-align: center;
  font-size: 11px;
  color: #909399;
}

.input-main-content {
  padding: 20px;
  display: flex;
  flex-direction: column;
  border-left: 1px solid #dcdfe6;
  flex-grow: 1; /* Allow this panel to grow */
  min-height: 0; /* Allow children to shrink in flex layout / 允许子元素在 flex 下收缩，避免撑破导致裁切 */
  /* 纵向可滚动（细滚动条），禁止横向 / Vertical scrolling (thin scrollbar), horizontal disabled */
  overflow-x: hidden;
  overflow-y: auto;
}

/* Quick-prompt main content: vertical scroll only, with a thin elegant scrollbar; horizontal scrolling disabled.
   快捷提示词主内容区：仅允许纵向滚动并显示细滚动条，禁止横向滚动。
   注意：全局 style.css 对 *::-webkit-scrollbar 设了 display:none!important，
   这里用更高的选择器优先级覆盖它。
   Note: global style.css hides all scrollbars with !important; the selectors below
   have higher specificity, so they win and re-enable this element's vertical bar. */
.home-container :deep(.el-main.input-main-content) {
  overflow-x: hidden !important;
  overflow-y: auto !important;
  /* Firefox: thin vertical scrollbar + custom thumb/track colors */
  scrollbar-width: thin !important;
  scrollbar-color: rgba(144, 147, 153, 0.45) transparent !important;
  /* IE/Edge legacy */
  -ms-overflow-style: auto !important;
}

/* 只显示 6px 细竖向滚动条，横向条高度为 0（不显示）/ Thin vertical bar only, horizontal bar has zero height */
.home-container :deep(.el-main.input-main-content)::-webkit-scrollbar {
  width: 6px !important;
  height: 0 !important;
  display: block !important;
  background: transparent !important;
}

/* 横向滚动条彻底隐藏 / Horizontal scrollbar fully hidden */
.home-container :deep(.el-main.input-main-content)::-webkit-scrollbar:horizontal {
  display: none !important;
}

/* 轨道透明，悬浮时轻微高亮 / Transparent track, subtle hover highlight */
.home-container :deep(.el-main.input-main-content)::-webkit-scrollbar-track {
  background: transparent !important;
}

/* 圆角半透明滑块，可拖拽 / Rounded semi-transparent thumb, draggable */
.home-container :deep(.el-main.input-main-content)::-webkit-scrollbar-thumb {
  background: rgba(144, 147, 153, 0.45) !important;
  border-radius: 3px !important;
  min-height: 24px !important;
}

.home-container :deep(.el-main.input-main-content)::-webkit-scrollbar-thumb:hover {
  background: rgba(144, 147, 153, 0.75) !important;
}

/* 历史面板隐藏时去掉主内容区左侧分隔线 / 面板隐藏后不留左侧边框线 */
.input-main-content.panel-hidden {
  border-left: none;
}

.input-area {
  display: flex;
  flex-direction: column;
  /* 提示词文本框边距调整位置 */
  gap: 8px;
  /* 内容超出视口时随父容器（.input-main-content）滚动，不再被裁切 / Content taller than the viewport scrolls with the parent instead of being clipped */
  flex: 0 0 auto;
  min-height: 100%;
  overflow: hidden;
}

/* Prevent wheel/trackpad scroll propagation in the control area / 防止滚轮/触控板在控件区触发滚动 */
.home-container :deep(.prompt-control-group),
.home-container :deep(.inline-controls) {
  overscroll-behavior: none;
}

.prompt-textarea.file-prompt-path {
  flex-grow: 0;
}

.prompt-textarea {
  font-size: 14px;
  display: flex;
  flex-direction: column;
  flex-grow: 1;
}

.prompt-textarea :deep(.el-textarea) {
  flex-grow: 1;
  height: 100%;
  display: flex;
}

.prompt-textarea.preset-prompt {
  flex-grow: 0;
}

.prompt-textarea.main-prompt {
  flex-grow: 1;
}

.monaco-main-prompt {
  width: 100%;
  flex: 1 1 0;
  /* 内容超过视口可滚动时，主编辑器保持足够高度 / Keeps the editor comfortably tall when the page scrolls */
  min-height: 300px;
  border: 0;
  box-shadow: inset 0 0 0 1px #dcdfe6;
  border-radius: 4px;
  overflow: hidden;
  background: #ffffff;
  box-sizing: border-box;
}

.monaco-main-prompt.disabled {
  opacity: 0.7;
}

.monaco-main-prompt :deep(.monaco-scrollable-element) {
  scrollbar-width: none;
  -ms-overflow-style: none;
}

.monaco-main-prompt :deep(.monaco-scrollable-element::-webkit-scrollbar) {
  width: 0 !important;
  height: 0 !important;
}

/* Preset prompt editor: same VSCode feel as main prompt, but fixed height.
   预设提示词编辑器：与 main-prompt 同款观感，固定高度 */
.monaco-preset-prompt {
  width: 100%;
  height: 140px;
  flex: 0 0 auto;
  border: 0;
  box-shadow: inset 0 0 0 1px #dcdfe6;
  border-radius: 4px;
  overflow: hidden;
  background: #ffffff;
  box-sizing: border-box;
}

.monaco-preset-prompt :deep(.monaco-scrollable-element) {
  scrollbar-width: none;
  -ms-overflow-style: none;
}

.monaco-preset-prompt :deep(.monaco-scrollable-element::-webkit-scrollbar) {
  width: 0 !important;
  height: 0 !important;
}

:deep(.el-textarea__inner) {
  flex-grow: 1;
  resize: none !important;
}

.history-item-editor {
  flex-grow: 1;
  width: 100%;
  display: flex;
  flex-direction: column;
}

.history-item-editor :deep(.el-textarea) {
  flex-grow: 1;
  height: 100%;
  display: flex;
}

.editor-container {
  display: flex;
  flex-direction: column;
  height: 100%;
}

.resizer {
  width: 2px;
  cursor: col-resize;
  background-color: #ebeef5;
  transition: background-color 0.2s;
}

.resizer:hover {
  background-color: #dcdfe6;
}

/* 确保主内容区及其子元素不产生横向滚动条 */
.input-main-content,
.input-area,
.prompt-control-group {
  overflow-x: hidden !important;
}

/* Preset buttons row (1-8) / 预设按钮行 */
.preset-buttons-row {
  display: grid;
  grid-template-columns: repeat(auto-fill, 20px);
  gap: 3px;
  padding: 2px 4px 8px;
  max-height: 120px;
  overflow-y: auto;
  scrollbar-width: thin;
}

.preset-btn {
  position: relative;
  width: 20px;
  height: 20px;
  min-width: 20px;
  min-height: 20px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 10px;
  border: 1px solid #dcdfe6;
  border-radius: 3px;
  cursor: pointer;
  background: #fff;
  color: #606266;
  transition: all 0.2s;
  user-select: none;
  padding: 0;
  line-height: 1;
}

/* The trailing "+" add button: dashed to read as "add" / 末尾「+」按钮用虚线表示新增 */
.preset-btn.preset-add-btn {
  font-size: 12px;
  line-height: 1;
  border-style: dashed;
}

.preset-add-btn-inline {
  flex: 0 0 auto !important;
  width: 24px !important;
  margin-left: 4px;
  height: 24px;
  padding: 0 4px;
  font-size: 14px;
  line-height: 1;
}

/* Number + star layout / 数字与星标布局 */
.preset-btn-num {
  display: inline;
}

.preset-star {
  position: absolute;
  top: -1px;
  right: -1px;
  font-size: 7px;
  line-height: 1;
  pointer-events: none;
}

/* Preset right-click context menu / 预设右键菜单 */
.preset-context-menu {
  position: fixed;
  z-index: 3000;
  min-width: 140px;
  background: #fff;
  border: 1px solid #dcdfe6;
  border-radius: 6px;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.14);
  padding: 4px;
}

.preset-context-item {
  padding: 6px 10px;
  font-size: 12px;
  border-radius: 4px;
  cursor: pointer;
  color: #606266;
  user-select: none;
}

.preset-context-item:hover {
  background: #f5f7fa;
}

.preset-context-item.danger {
  color: #f56c6c;
}

.preset-context-item.danger:hover {
  background: #fef0f0;
}

.preset-btn:hover {
  border-color: #409eff;
  color: #409eff;
}

.preset-btn.active {
  background-color: #409eff;
  border-color: #409eff;
  color: #fff;
}

/* 自定义小通知样式 */
:deep(.small-notification) {
  font-size: 10px;
  padding: 4px 8px;
  min-width: 120px;
}

:deep(.small-notification .el-notification__content) {
  font-size: 10px;
  line-height: 1.2;
  margin: 0;
}

:deep(.small-notification .el-notification__title) {
  display: none;
}

:deep(.small-notification .el-notification__closeBtn) {
  font-size: 10px;
  top: 2px;
  right: 2px;
}
</style>
