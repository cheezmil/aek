<template>
  <div class="settings-page">
    <h2>Settings</h2>

    <!-- ===== 窗口 ===== -->
    <h3 class="settings-section-title">窗口</h3>
    <div class="setting-item">
      <label for="shortcut-input">Global Shortcut:</label>
      <el-input
        id="shortcut-input"
        v-model="shortcut"
        placeholder="e.g., Shift+Alt+D"
        @change="updateShortcut"
      />
    </div>
    <div class="setting-item">
      <label for="default-page-select">显示窗口默认页面:</label>
      <el-select id="default-page-select" v-model="defaultPageOnShow" size="small" style="width: 260px">
        <el-option label="上次打开的最后一个页面" value="__last__" />
        <el-option label="翻译" value="/llm-translate" />
        <el-option label="主页" value="/" />
        <el-option label="设置" value="/settings" />
      </el-select>
    </div>
    <div class="setting-item">
      <label for="always-on-top-checkbox">Always on Top:</label>
      <el-checkbox
        id="always-on-top-checkbox"
        v-model="isAlwaysOnTop"
        @change="updateAlwaysOnTop"
      />
    </div>
    <div class="setting-item">
      <label for="show-title-text-checkbox">显示标题栏文字:</label>
      <el-checkbox
        id="show-title-text-checkbox"
        v-model="showTitleText"
        @change="saveConfig"
      />
    </div>
    <div class="setting-item">
      <label>侧边菜单栏显示方式:</label>
      <el-radio-group v-model="sidebarHoverModeEnabled" @change="saveConfig">
        <el-radio :label="false">点击切换</el-radio>
        <el-radio :label="true">悬停自动显示</el-radio>
      </el-radio-group>
    </div>
    <div class="setting-item" v-if="sidebarHoverModeEnabled">
      <label>指针离开后延迟隐藏(毫秒):</label>
      <el-input-number
        v-model="sidebarHideDelayMs"
        :min="300"
        :max="10000"
        :step="100"
        controls-position="right"
        @change="saveConfig"
      />
      <span class="setting-hint">将指针移到标题栏侧边栏图标上即自动展开</span>
    </div>
    <div class="setting-item" v-if="sidebarHoverModeEnabled">
      <label for="sidebar-hide-on-click-checkbox">点击图标跳转后立即隐藏:</label>
      <el-checkbox
        id="sidebar-hide-on-click-checkbox"
        v-model="sidebarHideOnClick"
        @change="saveConfig"
      />
    </div>
    <div class="setting-item">
      <label>快速窗口尺寸预设:</label>
      <el-input-number v-model="quickResizeWidth" :min="200" :max="4000" controls-position="right" />
      <span>x</span>
      <el-input-number v-model="quickResizeHeight" :min="200" :max="4000" controls-position="right" />
    </div>
    <div class="setting-item">
      <label>软件字体大小(px):</label>
      <el-input-number
        v-model="appFontSizePx"
        :min="10"
        :max="30"
        controls-position="right"
        @change="saveConfig"
      />
    </div>
    <div class="setting-item">
      <el-button @click="openDevTools">Open DevTools</el-button>
    </div>

    <!-- ===== 快捷提示词 - 存储 ===== -->
    <h3 class="settings-section-title">快捷提示词 - 存储</h3>
    <div class="setting-item">
      <label for="fixed-prompt-dir-enabled-checkbox">固定目录模式（所有提示词存到一个目录）:</label>
      <el-checkbox
        id="fixed-prompt-dir-enabled-checkbox"
        v-model="appStore.fixedPromptDirEnabled"
        @change="saveConfig"
      />
    </div>
    <div class="setting-item" v-if="appStore.fixedPromptDirEnabled">
      <label for="fixed-prompt-dir-path-input">固定目录绝对路径:</label>
      <el-input
        id="fixed-prompt-dir-path-input"
        v-model="fixedPromptDirPath"
        placeholder="例如：~/prompts 或绝对路径"
        @change="saveConfig"
      />
    </div>
    <div class="setting-item" v-if="!appStore.fixedPromptDirEnabled">
      <label for="show-folder-name-only-checkbox">显示文件夹名称:</label>
      <el-checkbox
        id="show-folder-name-only-checkbox"
        v-model="showFolderNameOnly"
        @change="saveConfig"
      />
    </div>
    <div class="setting-item" v-if="!appStore.fixedPromptDirEnabled">
      <label for="auto-extract-folder-path-checkbox">Auto Extract Folder Path:</label>
      <el-checkbox
        id="auto-extract-folder-path-checkbox"
        v-model="appStore.autoExtractFolderPath"
        @change="saveConfig"
      />
    </div>
    <div class="setting-item">
      <label for="quick-prompt-history-page-size-input">历史列表每次加载数量:</label>
      <el-input-number
        id="quick-prompt-history-page-size-input"
        v-model="quickPromptHistoryPageSize"
        :min="10"
        :max="5000"
        :step="50"
        controls-position="right"
        @change="saveConfig"
      />
      <span class="setting-hint">每次加载的列表项数量，数量越大可能影响性能</span>
    </div>

    <!-- ===== 快捷提示词 - 编辑器 ===== -->
    <h3 class="settings-section-title">快捷提示词 - 编辑器</h3>
    <div class="setting-item">
      <label for="quick-prompt-monaco-theme-select">main-prompt 编辑器主题:</label>
      <el-select
        id="quick-prompt-monaco-theme-select"
        v-model="quickPromptMonacoTheme"
        size="small"
        style="width: 260px"
        @change="saveConfig"
      >
        <el-option label="Light (modern)" value="light" />
        <el-option label="Dark" value="dark" />
      </el-select>
    </div>
    <div class="setting-item">
      <label for="quick-prompt-monaco-line-numbers-checkbox">main-prompt 显示行号:</label>
      <el-checkbox
        id="quick-prompt-monaco-line-numbers-checkbox"
        v-model="quickPromptMonacoShowLineNumbers"
        @change="saveConfig"
      />
    </div>
    <div class="setting-item">
      <label for="quick-prompt-plain-text-copy-checkbox">main-prompt 纯文本复制:</label>
      <el-checkbox
        id="quick-prompt-plain-text-copy-checkbox"
        v-model="quickPromptPlainTextCopyEnabled"
        @change="saveConfig"
      />
    </div>
    <div class="setting-item">
      <label for="main-prompt-autosave-notification-checkbox">显示main-prompt自动保存提示:</label>
      <el-checkbox
        id="main-prompt-autosave-notification-checkbox"
        v-model="showMainPromptAutoSaveNotification"
        @change="saveConfig"
      />
    </div>
    <div class="setting-item">
      <label for="quick-prompt-enter-ctrlenter-swap-checkbox">交换 Enter 和 Ctrl+Enter 行为:</label>
      <el-checkbox
        id="quick-prompt-enter-ctrlenter-swap-checkbox"
        v-model="quickPromptEnterCtrlEnterSwap"
        @change="saveConfig"
      />
      <span class="setting-hint">开启后 Enter 仅复制 main-prompt，Ctrl+Enter 含预设提交</span>
    </div>
    <div class="setting-item">
      <label for="quick-prompt-preset-height-input">预设提示词文本框高度(px):</label>
      <el-input-number
        id="quick-prompt-preset-height-input"
        v-model="quickPromptPresetPromptHeight"
        :min="40"
        :max="600"
        controls-position="right"
        @change="saveConfig"
      />
    </div>
    <div class="setting-item">
      <label for="quick-prompt-preset-btn-height-input">预设数字按钮行最大高度(px):</label>
      <el-input-number
        id="quick-prompt-preset-btn-height-input"
        v-model="quickPromptPresetButtonsRowHeight"
        :min="20"
        :max="400"
        controls-position="right"
        @change="saveConfig"
      />
    </div>
    <div class="setting-item">
      <label for="quick-prompt-preset2-enabled-checkbox">启用预设提示词2:</label>
      <el-checkbox
        id="quick-prompt-preset2-enabled-checkbox"
        v-model="isPreset2PromptEnabled"
        @change="saveConfig"
      />
    </div>
    <div class="setting-item">
      <label for="quick-prompt-preset3-enabled-checkbox">启用预设提示词3:</label>
      <el-checkbox
        id="quick-prompt-preset3-enabled-checkbox"
        v-model="isPreset3PromptEnabled"
        @change="saveConfig"
      />
    </div>
    <div class="setting-item">
      <label for="quick-prompt-preset4-enabled-checkbox">启用预设提示词4:</label>
      <el-checkbox
        id="quick-prompt-preset4-enabled-checkbox"
        v-model="isPreset4PromptEnabled"
        @change="saveConfig"
      />
      <span class="setting-hint">开启后在快捷提示词页显示，并参与 Enter 提交</span>
    </div>
    <div class="setting-item">
      <label for="quick-prompt-preset5-enabled-checkbox">启用预设提示词5:</label>
      <el-checkbox
        id="quick-prompt-preset5-enabled-checkbox"
        v-model="isPreset5PromptEnabled"
        @change="saveConfig"
      />
      <span class="setting-hint">开启后在快捷提示词页显示，并参与 Enter 提交</span>
    </div>
    <div class="setting-item">
      <label for="quick-prompt-preset6-enabled-checkbox">启用预设提示词6:</label>
      <el-checkbox
        id="quick-prompt-preset6-enabled-checkbox"
        v-model="isPreset6PromptEnabled"
        @change="saveConfig"
      />
      <span class="setting-hint">开启后在快捷提示词页显示，并参与 Enter 提交</span>
    </div>

    <!-- ===== 快捷提示词 - 剪贴板兼容 ===== -->
    <h3 class="settings-section-title">快捷提示词 - 剪贴板兼容</h3>
    <div class="setting-item">
      <label for="codex-clipboard-compat-checkbox">将剪贴板文本兼容codex:</label>
      <el-checkbox
        id="codex-clipboard-compat-checkbox"
        v-model="codexClipboardCompatEnabled"
        @change="saveConfig"
      />
    </div>
    <div class="setting-item" v-if="codexClipboardCompatEnabled">
      <label>行尾追加内容:</label>
      <el-radio-group v-model="codexClipboardCompatLineSuffixMode" @change="saveConfig">
        <el-radio label="backslash_n">\\n</el-radio>
        <el-radio label="space">空格</el-radio>
      </el-radio-group>
    </div>
    <div class="setting-item" v-if="codexClipboardCompatEnabled && codexClipboardCompatLineSuffixMode === 'space'">
      <label for="codex-clipboard-compat-space-count-input">空格数量:</label>
      <el-input-number
        id="codex-clipboard-compat-space-count-input"
        v-model="codexClipboardCompatSpaceCount"
        :min="1"
        :max="100"
        :step="1"
        controls-position="right"
        @change="saveConfig"
      />
    </div>
    <div class="setting-item" v-if="codexClipboardCompatEnabled">
      <label for="codex-clipboard-compat-replace-cn-quotes-checkbox">将中文单、双引号全部替换成英文单、双引号:</label>
      <el-checkbox
        id="codex-clipboard-compat-replace-cn-quotes-checkbox"
        v-model="codexClipboardCompatReplaceCnQuotesEnabled"
        @change="saveConfig"
      />
    </div>

    <!-- ===== 自动化 ===== -->
    <h3 class="settings-section-title">自动化</h3>
    <div class="setting-item">
      <label for="trigger-click-count-select">触发自动化的点击次数:</label>
      <el-select
        id="trigger-click-count-select"
        v-model="triggerClickCount"
        size="small"
        style="width: 200px"
        @change="saveConfig"
      >
        <el-option label="单击" :value="1" />
        <el-option label="双击" :value="2" />
        <el-option label="三连击" :value="3" />
      </el-select>
      <span class="setting-hint">选择鼠标左键点击几次后触发自动化动作</span>
    </div>
    <div class="setting-item">
      <label for="triple-click-interval-input">
        {{ triggerClickCount === 1 ? '单击' : triggerClickCount === 2 ? '双击' : '三连击' }}间隔(ms):
      </label>
      <el-input-number
        id="triple-click-interval-input"
        v-model="tripleClickIntervalMs"
        :min="50"
        :max="1000"
        controls-position="right"
        @change="saveConfig"
      />
      <span class="setting-hint">
        {{ triggerClickCount === 1 ? '不适用（单击无间隔概念）' : '连续点击的最大时间间隔' }}
      </span>
    </div>
    <div class="setting-item">
      <label for="triple-click-paste-enter-delay-input">动作间隔：粘贴→Enter(ms):</label>
      <el-input-number
        id="triple-click-paste-enter-delay-input"
        v-model="tripleClickPasteToEnterDelayMs"
        :min="0"
        :max="2000"
        controls-position="right"
        @change="saveConfig"
      />
    </div>
    <div class="setting-item">
      <label for="triple-click-enter-ctrlenter-delay-input">动作间隔：Enter→Ctrl+Enter(ms):</label>
      <el-input-number
        id="triple-click-enter-ctrlenter-delay-input"
        v-model="tripleClickEnterToCtrlEnterDelayMs"
        :min="0"
        :max="2000"
        controls-position="right"
        @change="saveConfig"
      />
    </div>
    <div class="setting-item">
      <label>自动化动作选项：</label>
      <el-checkbox v-model="tripleClickSkipEnterKey" @change="saveConfig">省略中间的 Enter（粘贴后直接 Ctrl+Enter）</el-checkbox>
      <el-checkbox v-model="tripleClickPasteUseCtrlShiftV" @change="saveConfig">粘贴动作使用 Ctrl/Cmd+Shift+V</el-checkbox>
    </div>
    <div class="setting-item">
      <label for="esc-before-paste-checkbox">在粘贴 main-prompt 前按 Esc：</label>
      <el-checkbox
        id="esc-before-paste-checkbox"
        v-model="escBeforePasteEnabled"
        @change="saveConfig"
      />
    </div>
    <div class="setting-item" v-if="escBeforePasteEnabled">
      <label for="esc-before-paste-count-input">Esc 按键次数：</label>
      <el-input-number
        id="esc-before-paste-count-input"
        v-model="escBeforePasteCount"
        :min="1"
        :max="10"
        controls-position="right"
        @change="saveConfig"
      />
      <span class="setting-hint">按 Esc 的次数（1-10）</span>
    </div>
    <div class="setting-item" v-if="escBeforePasteEnabled">
      <label for="esc-interval-input">Esc 间隔(ms):</label>
      <el-input-number
        id="esc-interval-input"
        v-model="escIntervalMs"
        :min="10"
        :max="500"
        controls-position="right"
        @change="saveConfig"
      />
      <span class="setting-hint">每次 Esc 按键之间的间隔时间</span>
    </div>
    <div class="setting-item">
      <label for="triple-click-timeout-input">布防超时(ms):</label>
      <el-input-number
        id="triple-click-timeout-input"
        v-model="tripleClickTimeoutMs"
        :min="1000"
        :max="60000"
        :step="1000"
        controls-position="right"
        @change="saveConfig"
      />
      <span class="setting-hint">超过此时间未触发则自动取消布防</span>
    </div>

    <!-- ===== 文件提示词 ===== -->
    <h3 class="settings-section-title">文件提示词</h3>
    <div class="setting-item">
      <label for="file-prompt-checkbox">Enable File Prompt:</label>
      <el-checkbox
        id="file-prompt-checkbox"
        v-model="appStore.isFilePromptEnabled"
        @change="saveConfig"
      />
    </div>
    <div class="setting-item" v-if="appStore.isFilePromptEnabled">
       <label for="file-prompt-path-input">File Prompt Path:</label>
       <el-input
         id="file-prompt-path-input"
         v-model="filePromptPath"
         placeholder="例如：~/notes/prompts.md"
         @change="saveConfig"
       />
    </div>

    <!-- ===== 快捷键说明 ===== -->
    <div class="shortcut-descriptions">
      <h3>快捷键说明</h3>
      <el-descriptions :column="1" border>
        <el-descriptions-item label="全局快捷键 (可自定义)">显示/隐藏窗口</el-descriptions-item>
        <el-descriptions-item label="Enter">在最新的文件中顶部添加提示词</el-descriptions-item>
        <el-descriptions-item label="Alt + Enter">创建新文件并添加提示词</el-descriptions-item>
        <el-descriptions-item label="Shift + Enter">在输入框中换行</el-descriptions-item>
        <el-descriptions-item label="Ctrl + Enter">组合预设和当前内容到剪贴板</el-descriptions-item>
        <el-descriptions-item label="Ctrl + S">保存当前输入内容，以便之后加载</el-descriptions-item>
      </el-descriptions>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, watch, computed } from 'vue';
import { useAppStore } from '@/stores';
// 宿主桥：config 文档（REST merge-patch）/ host bridge: config doc (REST merge-patch)
import host from '@/api/host-api';

const appStore = useAppStore();

// 使用Pinia store中的状态
const shortcut = computed({
  get: () => appStore.shortcut,
  set: (value) => appStore.setShortcut(value)
});

const defaultPageOnShow = computed({
  get: () => appStore.defaultPageOnShow,
  set: (value) => (appStore.defaultPageOnShow = value)
});

const isAlwaysOnTop = computed({
  get: () => appStore.isAlwaysOnTop,
  set: (value) => appStore.setAlwaysOnTop(value)
});

const updateShortcut = () => {
  appStore.setShortcut(shortcut.value);
};

const updateAlwaysOnTop = () => {
  appStore.setAlwaysOnTop(isAlwaysOnTop.value);
};

// webui 无壳 DevTools；保留入口并降级为控制台提示
// no shell DevTools in webui; keep the entry, degrade to a console notice
const openDevTools = () => {
  console.log('[aek-quick-prompt] openDevTools 在 webui 形态下不可用 / unavailable in webui mode');
};

const normalizeCodexClipboardSpaceCount = (value: unknown): number => {
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) return 2;
  return Math.max(1, Math.min(100, Math.floor(numericValue)));
};

const filePromptPath = ref('');
const fixedPromptDirPath = computed({
  get: () => appStore.fixedPromptDirPath,
  set: (value) => (appStore.fixedPromptDirPath = value)
});

const quickResizeWidth = computed({
  get: () => appStore.quickResizeWidth,
  set: (value) => (appStore.quickResizeWidth = value)
});

const quickResizeHeight = computed({
  get: () => appStore.quickResizeHeight,
  set: (value) => (appStore.quickResizeHeight = value)
});

const showFolderNameOnly = computed({
  get: () => appStore.showFolderNameOnly,
  set: (value) => (appStore.showFolderNameOnly = value)
});

const showMainPromptAutoSaveNotification = computed({
  get: () => appStore.showMainPromptAutoSaveNotification,
  set: (value) => (appStore.showMainPromptAutoSaveNotification = value)
});

const quickPromptPlainTextCopyEnabled = computed({
  get: () => appStore.quickPromptPlainTextCopyEnabled,
  set: (value) => (appStore.quickPromptPlainTextCopyEnabled = value)
});

const quickPromptEnterCtrlEnterSwap = computed({
  get: () => appStore.quickPromptEnterCtrlEnterSwap,
  set: (value) => (appStore.quickPromptEnterCtrlEnterSwap = value)
});

const codexClipboardCompatEnabled = computed({
  get: () => appStore.codexClipboardCompatEnabled,
  set: (value) => (appStore.codexClipboardCompatEnabled = value)
});

const codexClipboardCompatLineSuffixMode = computed({
  get: () => appStore.codexClipboardCompatLineSuffixMode,
  set: (value) => (appStore.codexClipboardCompatLineSuffixMode = value)
});

const codexClipboardCompatSpaceCount = computed({
  get: () => appStore.codexClipboardCompatSpaceCount,
  set: (value) => (appStore.codexClipboardCompatSpaceCount = normalizeCodexClipboardSpaceCount(value))
});

const codexClipboardCompatReplaceCnQuotesEnabled = computed({
  get: () => appStore.codexClipboardCompatReplaceCnQuotesEnabled,
  set: (value) => (appStore.codexClipboardCompatReplaceCnQuotesEnabled = value)
});

const appFontSizePx = computed({
  get: () => appStore.appFontSizePx,
  set: (value) => (appStore.appFontSizePx = value)
});

const quickPromptMonacoShowLineNumbers = computed({
  get: () => appStore.quickPromptMonacoShowLineNumbers,
  set: (value) => (appStore.quickPromptMonacoShowLineNumbers = value)
});

const quickPromptMonacoTheme = computed({
  get: () => appStore.quickPromptMonacoTheme,
  set: (value) => (appStore.quickPromptMonacoTheme = value)
});

const quickPromptHistoryPageSize = computed({
  get: () => appStore.quickPromptHistoryPageSize,
  set: (value) => (appStore.quickPromptHistoryPageSize = value)
});

const quickPromptPresetPromptHeight = computed({
  get: () => appStore.quickPromptPresetPromptHeight,
  set: (value) => (appStore.quickPromptPresetPromptHeight = value)
});

const quickPromptPresetButtonsRowHeight = computed({
  get: () => appStore.quickPromptPresetButtonsRowHeight,
  set: (value) => (appStore.quickPromptPresetButtonsRowHeight = value)
});

const isPreset2PromptEnabled = computed({
  get: () => appStore.isPreset2PromptEnabled,
  set: (value) => (appStore.isPreset2PromptEnabled = value)
});

const isPreset3PromptEnabled = computed({
  get: () => appStore.isPreset3PromptEnabled,
  set: (value) => (appStore.isPreset3PromptEnabled = value)
});

const isPreset4PromptEnabled = computed({
  get: () => appStore.isPreset4PromptEnabled,
  set: (value) => (appStore.isPreset4PromptEnabled = value)
});

const isPreset5PromptEnabled = computed({
  get: () => appStore.isPreset5PromptEnabled,
  set: (value) => (appStore.isPreset5PromptEnabled = value)
});

const isPreset6PromptEnabled = computed({
  get: () => appStore.isPreset6PromptEnabled,
  set: (value) => (appStore.isPreset6PromptEnabled = value)
});

const triggerClickCount = computed({
  get: () => appStore.triggerClickCount,
  set: (value) => (appStore.triggerClickCount = value)
});

const tripleClickIntervalMs = computed({
  get: () => appStore.tripleClickIntervalMs,
  set: (value) => (appStore.tripleClickIntervalMs = value)
});

const tripleClickPasteToEnterDelayMs = computed({
  get: () => appStore.tripleClickPasteToEnterDelayMs,
  set: (value) => (appStore.tripleClickPasteToEnterDelayMs = value)
});

const tripleClickEnterToCtrlEnterDelayMs = computed({
  get: () => appStore.tripleClickEnterToCtrlEnterDelayMs,
  set: (value) => (appStore.tripleClickEnterToCtrlEnterDelayMs = value)
});

const tripleClickPasteUseCtrlShiftV = computed({
  get: () => appStore.tripleClickPasteUseCtrlShiftV,
  set: (value) => (appStore.tripleClickPasteUseCtrlShiftV = value)
});

const tripleClickSkipEnterKey = computed({
  get: () => appStore.tripleClickSkipEnterKey,
  set: (value) => (appStore.tripleClickSkipEnterKey = value)
});

const tripleClickTimeoutMs = computed({
  get: () => appStore.tripleClickTimeoutMs,
  set: (value) => (appStore.tripleClickTimeoutMs = value)
});

const showTitleText = computed({
  get: () => appStore.showTitleText,
  set: (value) => (appStore.showTitleText = value)
});

const sidebarHoverModeEnabled = computed({
  get: () => appStore.sidebarHoverModeEnabled,
  set: (value) => (appStore.sidebarHoverModeEnabled = value)
});

// Hide delay in milliseconds (matches the store). / 隐藏延迟（毫秒），与 store 一致
const sidebarHideDelayMs = computed({
  get: () => appStore.sidebarHideDelayMs,
  set: (value) => (appStore.sidebarHideDelayMs = Math.max(300, Math.min(10000, Math.round(Number(value) || 2000))))
});

const sidebarHideOnClick = computed({
  get: () => appStore.sidebarHideOnClick,
  set: (value) => (appStore.sidebarHideOnClick = value)
});

const escBeforePasteEnabled = computed({
  get: () => appStore.escBeforePasteEnabled,
  set: (value) => (appStore.escBeforePasteEnabled = value)
});

const escBeforePasteCount = computed({
  get: () => appStore.escBeforePasteCount,
  set: (value) => (appStore.escBeforePasteCount = value)
});

const escIntervalMs = computed({
  get: () => appStore.escIntervalMs,
  set: (value) => (appStore.escIntervalMs = value)
});

const saveConfig = async () => {
 const config = await host.getConfig();
 config.filePromptPath = filePromptPath.value;
 config.shortcut = appStore.shortcut;
 config.isAlwaysOnTop = appStore.isAlwaysOnTop;
 config.defaultPageOnShow = appStore.defaultPageOnShow;
 config.lastVisitedPage = appStore.lastVisitedPage;
 config.isPresetPromptEnabled = appStore.isPresetPromptEnabled;
 config.isFilePromptEnabled = appStore.isFilePromptEnabled;
 config.fixedPromptDirEnabled = appStore.fixedPromptDirEnabled;
 config.fixedPromptDirPath = appStore.fixedPromptDirPath;
 config.showMainPromptAutoSaveNotification = appStore.showMainPromptAutoSaveNotification;
 config.quickPromptPlainTextCopyEnabled = appStore.quickPromptPlainTextCopyEnabled;
 config.quickPromptEnterCtrlEnterSwap = appStore.quickPromptEnterCtrlEnterSwap;
 config.codexClipboardCompatEnabled = appStore.codexClipboardCompatEnabled;
 config.codexClipboardCompatLineSuffixMode = appStore.codexClipboardCompatLineSuffixMode;
 config.codexClipboardCompatSpaceCount = appStore.codexClipboardCompatSpaceCount;
 config.codexClipboardCompatReplaceCnQuotesEnabled = appStore.codexClipboardCompatReplaceCnQuotesEnabled;
 config.appFontSizePx = appStore.appFontSizePx;
 config.triggerClickCount = appStore.triggerClickCount;
 config.tripleClickIntervalMs = appStore.tripleClickIntervalMs;
 config.tripleClickPasteToEnterDelayMs = appStore.tripleClickPasteToEnterDelayMs;
 config.tripleClickEnterToCtrlEnterDelayMs = appStore.tripleClickEnterToCtrlEnterDelayMs;
 config.tripleClickPasteUseCtrlShiftV = appStore.tripleClickPasteUseCtrlShiftV;
 config.tripleClickSkipEnterKey = appStore.tripleClickSkipEnterKey;
 config.tripleClickTimeoutMs = appStore.tripleClickTimeoutMs;
 config.escBeforePasteEnabled = appStore.escBeforePasteEnabled;
 config.escBeforePasteCount = appStore.escBeforePasteCount;
 config.escIntervalMs = appStore.escIntervalMs;
 config.showTitleText = appStore.showTitleText;
 config.sidebarVisible = appStore.sidebarVisible;
 config.sidebarHoverModeEnabled = appStore.sidebarHoverModeEnabled;
 config.sidebarHideDelayMs = appStore.sidebarHideDelayMs;
 config.sidebarHideOnClick = appStore.sidebarHideOnClick;
 config.autoExtractFolderPath = appStore.autoExtractFolderPath;
 config.showFolderNameOnly = appStore.showFolderNameOnly;
 config.quickResizePreset = { width: appStore.quickResizeWidth, height: appStore.quickResizeHeight };
 config.quickPromptMonacoShowLineNumbers = appStore.quickPromptMonacoShowLineNumbers;
 config.quickPromptMonacoTheme = appStore.quickPromptMonacoTheme;
 config.quickPromptPresetPromptHeight = appStore.quickPromptPresetPromptHeight;
 config.quickPromptPresetButtonsRowHeight = appStore.quickPromptPresetButtonsRowHeight;
 config.isPreset2PromptEnabled = appStore.isPreset2PromptEnabled;
 config.isPreset3PromptEnabled = appStore.isPreset3PromptEnabled;
 config.isPreset4PromptEnabled = appStore.isPreset4PromptEnabled;
 config.isPreset5PromptEnabled = appStore.isPreset5PromptEnabled;
 config.isPreset6PromptEnabled = appStore.isPreset6PromptEnabled;
 config.quickPromptHistoryPanelVisible = appStore.quickPromptHistoryPanelVisible;
 config.quickPromptHistoryPageSize = appStore.quickPromptHistoryPageSize;
 await host.setConfig(config);
};

// 监听所有配置变化
watch([() => appStore.isFilePromptEnabled, filePromptPath, () => appStore.fixedPromptDirEnabled, () => appStore.fixedPromptDirPath, () => appStore.showMainPromptAutoSaveNotification, () => appStore.quickPromptPlainTextCopyEnabled, () => appStore.quickPromptEnterCtrlEnterSwap, () => appStore.codexClipboardCompatEnabled, () => appStore.codexClipboardCompatLineSuffixMode, () => appStore.codexClipboardCompatSpaceCount, () => appStore.codexClipboardCompatReplaceCnQuotesEnabled, () => appStore.appFontSizePx, () => appStore.triggerClickCount, () => appStore.tripleClickIntervalMs, () => appStore.tripleClickPasteToEnterDelayMs, () => appStore.tripleClickEnterToCtrlEnterDelayMs, () => appStore.tripleClickPasteUseCtrlShiftV, () => appStore.tripleClickSkipEnterKey, () => appStore.tripleClickTimeoutMs, () => appStore.escBeforePasteEnabled, () => appStore.escBeforePasteCount, () => appStore.escIntervalMs, () => appStore.showTitleText, () => appStore.sidebarHoverModeEnabled, () => appStore.sidebarHideDelayMs, () => appStore.sidebarHideOnClick, () => appStore.shortcut, () => appStore.defaultPageOnShow, () => appStore.isAlwaysOnTop, () => appStore.autoExtractFolderPath, () => appStore.showFolderNameOnly, () => appStore.quickResizeWidth, () => appStore.quickResizeHeight, () => appStore.quickPromptMonacoShowLineNumbers, () => appStore.quickPromptMonacoTheme, () => appStore.quickPromptHistoryPageSize,
 () => appStore.quickPromptPresetPromptHeight, () => appStore.quickPromptPresetButtonsRowHeight, () => appStore.isPreset2PromptEnabled, () => appStore.isPreset3PromptEnabled, () => appStore.isPreset4PromptEnabled, () => appStore.isPreset5PromptEnabled, () => appStore.isPreset6PromptEnabled, () => appStore.quickPromptHistoryPanelVisible], saveConfig, { deep: true });

onMounted(async () => {
  const config = await host.getConfig();
  if (config.filePromptPath) {
    filePromptPath.value = config.filePromptPath;
  }
  if (config.isFilePromptEnabled !== undefined) {
    appStore.isFilePromptEnabled = config.isFilePromptEnabled;
  }
  if (config.shortcut) {
    appStore.shortcut = config.shortcut;
  }
  if (config.defaultPageOnShow) {
    appStore.defaultPageOnShow = config.defaultPageOnShow;
  }
  if (config.lastVisitedPage) {
    appStore.lastVisitedPage = config.lastVisitedPage;
  }
  if (config.isAlwaysOnTop !== undefined) {
    appStore.isAlwaysOnTop = config.isAlwaysOnTop;
  }
  if (config.autoExtractFolderPath !== undefined) {
    appStore.autoExtractFolderPath = config.autoExtractFolderPath;
  }
  if (config.showFolderNameOnly !== undefined) {
    appStore.showFolderNameOnly = config.showFolderNameOnly;
  }
  if (config.fixedPromptDirEnabled !== undefined) {
    appStore.fixedPromptDirEnabled = config.fixedPromptDirEnabled;
  }
  if (config.fixedPromptDirPath) {
    appStore.fixedPromptDirPath = config.fixedPromptDirPath;
  }
  if (config.showMainPromptAutoSaveNotification !== undefined) {
    appStore.showMainPromptAutoSaveNotification = config.showMainPromptAutoSaveNotification;
  }
  if (config.quickPromptPlainTextCopyEnabled !== undefined) {
    appStore.quickPromptPlainTextCopyEnabled = config.quickPromptPlainTextCopyEnabled;
  }
  if (config.quickPromptEnterCtrlEnterSwap !== undefined) {
    appStore.quickPromptEnterCtrlEnterSwap = config.quickPromptEnterCtrlEnterSwap;
  }
  if (config.codexClipboardCompatEnabled !== undefined) {
    appStore.codexClipboardCompatEnabled = config.codexClipboardCompatEnabled;
  }
  if (config.codexClipboardCompatLineSuffixMode) {
    appStore.codexClipboardCompatLineSuffixMode = config.codexClipboardCompatLineSuffixMode;
  }
  if (config.codexClipboardCompatSpaceCount !== undefined) {
    appStore.codexClipboardCompatSpaceCount = normalizeCodexClipboardSpaceCount(config.codexClipboardCompatSpaceCount);
  }
  if (config.codexClipboardCompatReplaceCnQuotesEnabled !== undefined) {
    appStore.codexClipboardCompatReplaceCnQuotesEnabled = config.codexClipboardCompatReplaceCnQuotesEnabled;
  }
  if (config.appFontSizePx !== undefined) {
    appStore.appFontSizePx = config.appFontSizePx;
  }
  if (config.tripleClickIntervalMs !== undefined) {
    appStore.tripleClickIntervalMs = config.tripleClickIntervalMs;
  }
  if (config.tripleClickPasteToEnterDelayMs !== undefined) {
    appStore.tripleClickPasteToEnterDelayMs = config.tripleClickPasteToEnterDelayMs;
  }
  if (config.tripleClickEnterToCtrlEnterDelayMs !== undefined) {
    appStore.tripleClickEnterToCtrlEnterDelayMs = config.tripleClickEnterToCtrlEnterDelayMs;
  }
  if (config.tripleClickPasteUseCtrlShiftV !== undefined) {
    appStore.tripleClickPasteUseCtrlShiftV = config.tripleClickPasteUseCtrlShiftV;
  }
  if (config.tripleClickSkipEnterKey !== undefined) {
    appStore.tripleClickSkipEnterKey = config.tripleClickSkipEnterKey;
  }
  if (config.tripleClickTimeoutMs !== undefined) {
    appStore.tripleClickTimeoutMs = config.tripleClickTimeoutMs;
  }
  if (config.quickResizePreset?.width !== undefined) {
    appStore.quickResizeWidth = config.quickResizePreset.width;
  }
  if (config.quickResizePreset?.height !== undefined) {
    appStore.quickResizeHeight = config.quickResizePreset.height;
  }
  if (config.quickPromptMonacoShowLineNumbers !== undefined) {
    appStore.quickPromptMonacoShowLineNumbers = config.quickPromptMonacoShowLineNumbers;
  }
  if (config.quickPromptMonacoTheme === 'light' || config.quickPromptMonacoTheme === 'dark') {
    appStore.quickPromptMonacoTheme = config.quickPromptMonacoTheme;
  }
  if (config.quickPromptHistoryPageSize !== undefined) {
    const parsed = Number(config.quickPromptHistoryPageSize);
    if (Number.isFinite(parsed) && parsed >= 10) {
      appStore.quickPromptHistoryPageSize = Math.floor(parsed);
    }
  }
  if (config.quickPromptPresetPromptHeight !== undefined) {
    const parsed = Number(config.quickPromptPresetPromptHeight);
    if (Number.isFinite(parsed) && parsed >= 40) {
      appStore.quickPromptPresetPromptHeight = Math.floor(parsed);
    }
  }
  if (config.quickPromptPresetButtonsRowHeight !== undefined) {
    const parsed = Number(config.quickPromptPresetButtonsRowHeight);
    if (Number.isFinite(parsed) && parsed >= 20) {
      appStore.quickPromptPresetButtonsRowHeight = Math.floor(parsed);
    }
  }
  if (typeof config.isPreset2PromptEnabled === 'boolean') {
    appStore.isPreset2PromptEnabled = config.isPreset2PromptEnabled;
  }
  if (typeof config.isPreset3PromptEnabled === 'boolean') {
    appStore.isPreset3PromptEnabled = config.isPreset3PromptEnabled;
  }
  if (typeof config.isPreset4PromptEnabled === 'boolean') {
    appStore.isPreset4PromptEnabled = config.isPreset4PromptEnabled;
  }
  if (typeof config.isPreset5PromptEnabled === 'boolean') {
    appStore.isPreset5PromptEnabled = config.isPreset5PromptEnabled;
  }
  if (typeof config.isPreset6PromptEnabled === 'boolean') {
    appStore.isPreset6PromptEnabled = config.isPreset6PromptEnabled;
  }
  if (typeof config.quickPromptHistoryPanelVisible === 'boolean') {
    appStore.quickPromptHistoryPanelVisible = config.quickPromptHistoryPanelVisible;
  }
});
</script>

<style scoped>
.settings-page {
  padding: 20px;
  height: calc(100vh - 30px); /* 假设标题栏高度为30px */
  overflow-y: auto;
}

/* 隐藏滚动条 */
.settings-page::-webkit-scrollbar {
  display: none;
}

.setting-item {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 20px;
}

.shortcut-descriptions {
  margin-top: 30px;
}

.settings-section-title {
  margin-top: 24px;
  margin-bottom: 8px;
}

.shortcut-descriptions h3 {
  margin-bottom: 15px;
}
</style>
