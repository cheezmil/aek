/**
 * App-wide reactive store (React replacement of the old Pinia store).
 *
 * A tiny module-level external store consumed through
 * `useSyncExternalStore`: `useAppStore()` returns the whole state object
 * (referentially stable between updates), and `actions` is a stable plain
 * object of state-mutating functions — mirroring the former Pinia usage
 * (`appStore.<field>` / `appStore.<action>()`) with framework-native
 * semantics and zero extra dependencies.
 */
import { useSyncExternalStore } from 'react'
import log from '@/utils/loglevel'
// 宿主桥：config 文档（REST）+ 窗口置顶（aekAux，webui 缺省时降级）
// host bridge: config doc (REST) + always-on-top (aekAux; no-op in webui)
import host from '@/api/host-api'
// 快捷键规范化（BQ24，react-hotkeys-hook 框架格式）/ hotkey normalization (BQ24, react-hotkeys-hook format)
import { normalizeHotkey, parseHotkey } from '@/lib/keymatch'

export interface HistoryItem {
  id: number
  content: string
}

// 快捷键缺省值（BQ24，react-hotkeys-hook 框架格式：小写、+ 分隔、mod 跨平台别名）。
// Default hotkey values (BQ24, react-hotkeys-hook framework format: lowercase,
// + separated, mod = cross-platform alias). 设置页「恢复默认」按钮据此回填。
export const DEFAULT_HOTKEYS = {
  shortcut: 'alt+shift+g',
  editorSubmitKey: 'enter',
  editorNewFileKey: 'alt+enter',
  editorLinebreakKey: 'shift+enter',
  // mod = 跨平台命令修饰键（mac ⌘ / win·linux Ctrl）—— 旧 'ctrl+enter'/'ctrl+s'
  // 在 mac 上要按物理 Ctrl 才命中，⌘+回车 不识别（BQ31）。改 mod 后两平台都对。
  editorCopyKey: 'mod+enter',
  editorSaveKey: 'mod+s',
} as const

export interface FolderPath {
  id: number
  path: string
}

export interface LlmTranslateHistoryItem {
  id: number
  sourceText: string
  translatedText: string
  phoneticText: string
  from: string
  to: string
  timestamp: number
}

export type LlmSourceLang = 'auto' | 'Chinese' | 'English' | 'Japanese'
export type LlmTargetLang = 'Chinese' | 'English' | 'Japanese'

export interface AppState {
  presetPrompt: string
  newContent: string
  history: HistoryItem[]
  folderPaths: FolderPath[]
  isPresetPromptEnabled: boolean
  fixedPromptDirEnabled: boolean
  // 默认为空：由用户/宿主配置决定；禁止携带本机绝对路径默认值
  // default empty — the path comes from host config; never seed a local absolute path
  fixedPromptDirPath: string
  showMainPromptAutoSaveNotification: boolean
  quickPromptPlainTextCopyEnabled: boolean
  codexClipboardCompatEnabled: boolean
  codexClipboardCompatLineSuffixMode: 'backslash_n' | 'space'
  codexClipboardCompatSpaceCount: number
  // Replace Chinese quotes to English quotes for Codex clipboard compat.
  // 将中文单、双引号替换为英文单、双引号（用于 Codex 剪贴板兼容）
  codexClipboardCompatReplaceCnQuotesEnabled: boolean
  appFontSizePx: number
  quickPromptHistoryPanelWidth: number
  // Trigger click count for automation (1=single, 2=double, 3=triple)
  // 触发自动化的点击次数（1=单击，2=双击，3=三连击）
  triggerClickCount: 1 | 2 | 3
  tripleClickIntervalMs: number
  tripleClickPasteToEnterDelayMs: number
  tripleClickEnterToCtrlEnterDelayMs: number
  // Use Ctrl/Cmd+Shift+V for trigger-click paste action
  // 触发点击自动化粘贴时使用 Ctrl/Cmd+Shift+V
  tripleClickPasteUseCtrlShiftV: boolean
  // Skip the middle Enter key in triple-click action / 三连击动作中跳过中间的 Enter 键
  tripleClickSkipEnterKey: boolean
  // Triple-click arming timeout in milliseconds / 三连击布防超时（毫秒）
  tripleClickTimeoutMs: number
  isAlwaysOnTop: boolean
  shortcut: string
  autoExtractFolderPath: boolean
  llmSourceLang: LlmSourceLang
  llmTargetLang: LlmTargetLang
  defaultPageOnShow: string
  translateSourceFocusRequestId: number
  quickPromptMainFocusRequestId: number
  llmTranslateSourceText: string
  llmTranslateTranslatedText: string
  llmTranslatePhoneticText: string
  llmTranslateHistoryList: LlmTranslateHistoryItem[]
  llmTranslateModelId: string
  llmTranslateIsHistoryCollapsed: boolean
  llmTranslateIsPhoneticCollapsed: boolean
  llmTranslateShowHistorySection: boolean
  llmTranslateShowPhoneticSection: boolean
  showFolderNameOnly: boolean
  quickResizeWidth: number
  quickResizeHeight: number
  lastVisitedPage: string
  // Quick prompt Monaco editor settings / 快捷提示词 Monaco 编辑器设置
  quickPromptMonacoShowLineNumbers: boolean
  quickPromptMonacoTheme: 'light' | 'dark'
  quickPromptHistoryPageSize: number
  historyAllItems: string[]
  // Press Esc before paste / 粘贴前按 Esc
  escBeforePasteEnabled: boolean
  escBeforePasteCount: number
  escIntervalMs: number
  // Title bar settings / 标题栏设置
  showTitleText: boolean
  sidebarVisible: boolean
  // Sidebar reveal mode: false = manual click toggle, true = hover to show + auto-hide.
  // 侧边栏显示模式：false=点击切换，true=悬停显示并自动隐藏
  sidebarHoverModeEnabled: boolean
  // Delay before hiding the hover sidebar after the pointer leaves.
  // 指针离开后自动隐藏侧边栏的延迟（毫秒）
  sidebarHideDelayMs: number
  // In hover mode, hide the sidebar immediately after clicking a menu item.
  // 悬停模式下，点击某个侧边栏图标跳转后立即隐藏
  sidebarHideOnClick: boolean
  // Transient visibility while hovering in hover mode. / 悬停模式下的临时可见状态
  sidebarHoverOpen: boolean
  // Swap Enter and Ctrl+Enter behaviors / 交换 Enter 和 Ctrl+Enter 行为
  quickPromptEnterCtrlEnterSwap: boolean
  // Active preset index for quick prompt switching / 当前激活的预设索引
  activePresetIndex: number
  // Total preset slots (unlimited via the "+" button; files 1.md..N.md).
  // 预设总数（可用「+」无限增加，对应 1.md..N.md）
  presetCount: number
  presetFavorites: number[]
  // Preset group 2 (预设提示词2) — parallel state to preset group 1.
  isPreset2PromptEnabled: boolean
  preset2Prompt: string
  activePreset2Index: number
  preset2Count: number
  preset2Favorites: number[]
  // Preset group 3 / 第三组预设
  isPreset3PromptEnabled: boolean
  preset3Prompt: string
  activePreset3Index: number
  preset3Count: number
  preset3Favorites: number[]
  // Preset groups 4-6 / 额外预设组（预设提示词4/5/6）
  isPreset4PromptEnabled: boolean
  preset4Prompt: string
  activePreset4Index: number
  preset4Count: number
  preset4Favorites: number[]
  isPreset5PromptEnabled: boolean
  preset5Prompt: string
  activePreset5Index: number
  preset5Count: number
  preset5Favorites: number[]
  isPreset6PromptEnabled: boolean
  preset6Prompt: string
  activePreset6Index: number
  preset6Count: number
  preset6Favorites: number[]
  // Display order of the six preset groups (user-reorderable; default [1,2,3,4,5,6]).
  // 六组预设的显示顺序（用户可调整，默认 [1,2,3,4,5,6]）
  presetGroupOrder: number[]
  // Quick prompt: history list panel visibility (toggled from title bar).
  // 快捷提示词：历史列表侧边栏可见性
  quickPromptHistoryPanelVisible: boolean
  // Quick prompt: preset prompt editor height in px. / 预设提示词文本框高度（px）
  quickPromptPresetPromptHeight: number
  // Quick prompt: preset number buttons row max height in px. / 预设数字按钮行最大高度（px）
  quickPromptPresetButtonsRowHeight: number
  // 可自定义的编辑器快捷键（BQ23-2）：accelerator 风格字符串（如 "Ctrl+Enter"）。
  // 编辑器内 5 个快捷键全部可自定义，缺省值即历史默认行为。
  editorSubmitKey: string
  editorNewFileKey: string
  editorLinebreakKey: string
  editorCopyKey: string
  editorSaveKey: string
}

const DEFAULT_CODEX_CLIPBOARD_SPACE_COUNT = 2
const MIN_CODEX_CLIPBOARD_SPACE_COUNT = 1
const MAX_CODEX_CLIPBOARD_SPACE_COUNT = 100

const normalizeCodexClipboardSpaceCount = (value: unknown): number => {
  const numericValue = Number(value)
  const fallback = DEFAULT_CODEX_CLIPBOARD_SPACE_COUNT
  if (!Number.isFinite(numericValue)) return fallback
  return Math.max(MIN_CODEX_CLIPBOARD_SPACE_COUNT, Math.min(MAX_CODEX_CLIPBOARD_SPACE_COUNT, Math.floor(numericValue)))
}

// macOS detection for platform-specific modifier keys
// 判断是否为 macOS，用于决定修饰键（Cmd vs Ctrl）
export const isMac =
  typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent)

const initialState: AppState = {
  presetPrompt: '',
  newContent: '',
  history: [],
  folderPaths: [],
  isPresetPromptEnabled: true,
  fixedPromptDirEnabled: false,
  fixedPromptDirPath: '',
  showMainPromptAutoSaveNotification: false,
  quickPromptPlainTextCopyEnabled: true,
  codexClipboardCompatEnabled: false,
  codexClipboardCompatLineSuffixMode: 'backslash_n',
  codexClipboardCompatSpaceCount: DEFAULT_CODEX_CLIPBOARD_SPACE_COUNT,
  codexClipboardCompatReplaceCnQuotesEnabled: false,
  appFontSizePx: 14,
  quickPromptHistoryPanelWidth: 250,
  triggerClickCount: 3,
  tripleClickIntervalMs: 300,
  tripleClickPasteToEnterDelayMs: 80,
  tripleClickEnterToCtrlEnterDelayMs: 80,
  tripleClickPasteUseCtrlShiftV: false,
  tripleClickSkipEnterKey: false,
  tripleClickTimeoutMs: 10000,
  isAlwaysOnTop: false,
  shortcut: DEFAULT_HOTKEYS.shortcut,
  autoExtractFolderPath: true,
  llmSourceLang: 'auto',
  llmTargetLang: 'Chinese',
  defaultPageOnShow: '/llm-translate',
  translateSourceFocusRequestId: 0,
  quickPromptMainFocusRequestId: 0,
  llmTranslateSourceText: '',
  llmTranslateTranslatedText: '',
  llmTranslatePhoneticText: '',
  llmTranslateHistoryList: [],
  llmTranslateModelId: '',
  llmTranslateIsHistoryCollapsed: false,
  llmTranslateIsPhoneticCollapsed: false,
  llmTranslateShowHistorySection: false,
  llmTranslateShowPhoneticSection: false,
  showFolderNameOnly: false,
  quickResizeWidth: 600,
  quickResizeHeight: 800,
  lastVisitedPage: '/',
  quickPromptMonacoShowLineNumbers: false,
  quickPromptMonacoTheme: 'light',
  quickPromptHistoryPageSize: 200,
  historyAllItems: [],
  escBeforePasteEnabled: false,
  escBeforePasteCount: 2,
  escIntervalMs: 50,
  showTitleText: true,
  sidebarVisible: true,
  sidebarHoverModeEnabled: false,
  sidebarHideDelayMs: 2000,
  sidebarHideOnClick: true,
  sidebarHoverOpen: false,
  quickPromptEnterCtrlEnterSwap: false,
  activePresetIndex: 0,
  presetCount: 10,
  presetFavorites: [],
  isPreset2PromptEnabled: true,
  preset2Prompt: '',
  activePreset2Index: 0,
  preset2Count: 10,
  preset2Favorites: [],
  // BQ25-4: by default only the first three preset groups are enabled
  // (groups 1-3 on, 4-6 off); stored config still wins over these defaults.
  isPreset3PromptEnabled: true,
  preset3Prompt: '',
  activePreset3Index: 0,
  preset3Count: 10,
  preset3Favorites: [],
  isPreset4PromptEnabled: false,
  preset4Prompt: '',
  activePreset4Index: 0,
  preset4Count: 10,
  preset4Favorites: [],
  isPreset5PromptEnabled: false,
  preset5Prompt: '',
  activePreset5Index: 0,
  preset5Count: 10,
  preset5Favorites: [],
  isPreset6PromptEnabled: false,
  preset6Prompt: '',
  activePreset6Index: 0,
  preset6Count: 10,
  preset6Favorites: [],
  presetGroupOrder: [1, 2, 3, 4, 5, 6],
  quickPromptHistoryPanelVisible: true,
  quickPromptPresetPromptHeight: 140,
  quickPromptPresetButtonsRowHeight: 120,
  // 编辑器快捷键缺省 = 历史默认行为（BQ24，react-hotkeys-hook 框架格式）
  editorSubmitKey: DEFAULT_HOTKEYS.editorSubmitKey,
  editorNewFileKey: DEFAULT_HOTKEYS.editorNewFileKey,
  editorLinebreakKey: DEFAULT_HOTKEYS.editorLinebreakKey,
  editorCopyKey: DEFAULT_HOTKEYS.editorCopyKey,
  editorSaveKey: DEFAULT_HOTKEYS.editorSaveKey,
}

// ── external store core ─────────────────────────────────────────────────────
let state: AppState = initialState
const listeners = new Set<() => void>()

export const app = {
  getState: (): AppState => state,
  set(patch: Partial<AppState> | ((prev: AppState) => Partial<AppState>)) {
    const next = typeof patch === 'function' ? patch(state) : patch
    state = { ...state, ...next }
    listeners.forEach(listener => listener())
  },
  subscribe(listener: () => void) {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  },
}

/** Subscribe to the whole app state (stable object between updates). */
export function useAppStore(): AppState {
  return useSyncExternalStore(app.subscribe, app.getState, app.getState)
}

// ── actions ──────────────────────────────────────────────────────────────────
// Sidebar hover reveal timer (non-reactive module state) / 侧边栏悬停隐藏计时器（非响应式）
let sidebarHoverHideTimer: ReturnType<typeof setTimeout> | null = null

export const actions = {
  // 添加历史记录
  addHistoryItem(content: string) {
    app.set(s => ({
      history: [{ id: Date.now(), content }, ...s.history],
    }))
  },

  // 从文件加载历史记录（分页）
  loadHistory(items: string[]) {
    app.set(s => ({
      historyAllItems: items,
      history: items.slice(0, s.quickPromptHistoryPageSize).map((content, index) => ({
        id: Date.now() + index,
        content,
      })),
    }))
  },

  // 加载下一页历史记录
  loadMoreHistory() {
    app.set((s) => {
      const currentCount = s.history.length
      const allItems = s.historyAllItems
      if (currentCount >= allItems.length) return {}
      const pageSize = s.quickPromptHistoryPageSize
      const nextSlice = allItems.slice(currentCount, currentCount + pageSize)
      const newItems = nextSlice.map((content, index) => ({
        id: Date.now() + currentCount + index,
        content,
      }))
      return { history: [...s.history, ...newItems] }
    })
  },

  // 获取历史记录总数（全部）
  getHistoryTotalCount(): number {
    return app.getState().historyAllItems.length
  },

  addFolderPath(path: string) {
    const s = app.getState()
    if (!path || s.folderPaths.some(p => p.path === path)) return
    app.set({
      folderPaths: [{ id: Date.now(), path }, ...s.folderPaths],
    })
  },

  removeFolderPath(id: number) {
    app.set(s => ({
      folderPaths: s.folderPaths.filter(p => p.id !== id),
    }))
  },

  loadFolderPaths(paths: string[]) {
    app.set({
      folderPaths: paths.map((path, index) => ({
        id: Date.now() + index,
        path,
      })),
    })
  },

  // 设置置顶状态
  setAlwaysOnTop(value: boolean) {
    app.set({ isAlwaysOnTop: value })
    // 同时调用宿主桥（aekAux；webui 缺省时静默降级）/ call the host bridge (no-op in webui)
    void host.setAlwaysOnTop(value)
  },

  // 设置快捷键
  setShortcut(value: string) {
    app.set({ shortcut: value })
    // 全局快捷键由桌面壳（BQ19-6）承担；SPA 仅持久化到配置 / shell owns the global shortcut; SPA only persists config
    void host.setShortcut(value)
  },

  // 加载配置
  async loadConfig() {
    try {
      const config = await host.getConfig()
      if (config) {
        const patch: Partial<AppState> = {}
        const anyConfig = config as Record<string, unknown>

        // 加载置顶状态
        if (config.isAlwaysOnTop !== undefined) {
          patch.isAlwaysOnTop = config.isAlwaysOnTop
          // 应用置顶状态到窗口 / apply to the window via the host bridge
          void host.setAlwaysOnTop(config.isAlwaysOnTop)
        }

        // 加载快捷键（BQ24：旧格式 "Alt+Shift+G" 规范化成框架格式 "alt+shift+g"）
        if (typeof config.shortcut === 'string' && config.shortcut.trim() !== '') {
          const normalized = normalizeHotkey(config.shortcut)
          if (normalized !== '') patch.shortcut = normalized
        }

        // 加载文件提示相关配置
        if (config.isPresetPromptEnabled !== undefined) {
          patch.isPresetPromptEnabled = config.isPresetPromptEnabled
        }

        if (config.fixedPromptDirEnabled !== undefined) {
          patch.fixedPromptDirEnabled = config.fixedPromptDirEnabled
        }

        if (config.fixedPromptDirPath) {
          patch.fixedPromptDirPath = config.fixedPromptDirPath
        }

        if (config.showMainPromptAutoSaveNotification !== undefined) {
          patch.showMainPromptAutoSaveNotification = config.showMainPromptAutoSaveNotification
        }

        if (config.quickPromptPlainTextCopyEnabled !== undefined) {
          patch.quickPromptPlainTextCopyEnabled = config.quickPromptPlainTextCopyEnabled
        }

        if (config.codexClipboardCompatEnabled !== undefined) {
          patch.codexClipboardCompatEnabled = config.codexClipboardCompatEnabled
        }

        if (config.codexClipboardCompatLineSuffixMode) {
          patch.codexClipboardCompatLineSuffixMode = config.codexClipboardCompatLineSuffixMode
        }

        if (config.codexClipboardCompatSpaceCount !== undefined) {
          patch.codexClipboardCompatSpaceCount = normalizeCodexClipboardSpaceCount(config.codexClipboardCompatSpaceCount)
        }

        if (config.codexClipboardCompatReplaceCnQuotesEnabled !== undefined) {
          patch.codexClipboardCompatReplaceCnQuotesEnabled = config.codexClipboardCompatReplaceCnQuotesEnabled
        }

        if (config.appFontSizePx !== undefined) {
          patch.appFontSizePx = config.appFontSizePx
        }

        if (config.historyPanelWidth !== undefined) {
          patch.quickPromptHistoryPanelWidth = config.historyPanelWidth
        }

        if (config.triggerClickCount !== undefined) {
          patch.triggerClickCount = config.triggerClickCount
        }

        if (config.tripleClickIntervalMs !== undefined) {
          patch.tripleClickIntervalMs = config.tripleClickIntervalMs
        }

        if (config.tripleClickPasteToEnterDelayMs !== undefined) {
          patch.tripleClickPasteToEnterDelayMs = config.tripleClickPasteToEnterDelayMs
        }

        if (config.tripleClickEnterToCtrlEnterDelayMs !== undefined) {
          patch.tripleClickEnterToCtrlEnterDelayMs = config.tripleClickEnterToCtrlEnterDelayMs
        }

        if (config.tripleClickPasteUseCtrlShiftV !== undefined) {
          patch.tripleClickPasteUseCtrlShiftV = config.tripleClickPasteUseCtrlShiftV
        }

        if (config.tripleClickSkipEnterKey !== undefined) {
          patch.tripleClickSkipEnterKey = config.tripleClickSkipEnterKey
        }

        if (config.tripleClickTimeoutMs !== undefined) {
          patch.tripleClickTimeoutMs = config.tripleClickTimeoutMs
        }

        if (config.autoExtractFolderPath !== undefined) {
          patch.autoExtractFolderPath = config.autoExtractFolderPath
        }

        if (config.llmTranslateSourceLang) {
          patch.llmSourceLang = config.llmTranslateSourceLang as LlmSourceLang
        }

        if (config.llmTranslateTargetLang) {
          patch.llmTargetLang = config.llmTranslateTargetLang as LlmTargetLang
        }

        if (typeof config.llmTranslateShowHistorySection === 'boolean') {
          patch.llmTranslateShowHistorySection = config.llmTranslateShowHistorySection
        }

        if (typeof config.llmTranslateShowPhoneticSection === 'boolean') {
          patch.llmTranslateShowPhoneticSection = config.llmTranslateShowPhoneticSection
        }

        if (config.defaultPageOnShow) {
          patch.defaultPageOnShow = config.defaultPageOnShow
        }

        if (config.lastVisitedPage) {
          patch.lastVisitedPage = config.lastVisitedPage
        }

        if (config.folderPaths) {
          app.set({
            folderPaths: config.folderPaths.map((path: string, index: number) => ({
              id: Date.now() + index,
              path,
            })),
          })
        }

        if (config.showFolderNameOnly !== undefined) {
          patch.showFolderNameOnly = config.showFolderNameOnly
        }

        if (config.quickResizePreset?.width !== undefined) {
          patch.quickResizeWidth = config.quickResizePreset.width
        }

        if (config.quickResizePreset?.height !== undefined) {
          patch.quickResizeHeight = config.quickResizePreset.height
        }

        // Monaco editor settings / Monaco 编辑器设置
        if (config.quickPromptMonacoShowLineNumbers !== undefined) {
          patch.quickPromptMonacoShowLineNumbers = config.quickPromptMonacoShowLineNumbers
        }
        if (config.quickPromptMonacoTheme === 'light' || config.quickPromptMonacoTheme === 'dark') {
          patch.quickPromptMonacoTheme = config.quickPromptMonacoTheme
        }

        // History page size / 历史记录分页大小
        if (config.quickPromptHistoryPageSize !== undefined) {
          const parsed = Number(config.quickPromptHistoryPageSize)
          if (Number.isFinite(parsed) && parsed >= 10) {
            patch.quickPromptHistoryPageSize = Math.floor(parsed)
          }
        }

        // Press Esc before paste / 粘贴前按 Esc
        if (typeof config.escBeforePasteEnabled === 'boolean') {
          patch.escBeforePasteEnabled = config.escBeforePasteEnabled
        }
        if (config.escBeforePasteCount !== undefined) {
          const parsed = Number(config.escBeforePasteCount)
          if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 10) {
            patch.escBeforePasteCount = Math.floor(parsed)
          }
        }
        if (config.escIntervalMs !== undefined) {
          const parsed = Number(config.escIntervalMs)
          if (Number.isFinite(parsed) && parsed >= 10 && parsed <= 500) {
            patch.escIntervalMs = Math.floor(parsed)
          }
        }

        // Title bar settings / 标题栏设置
        if (typeof config.showTitleText === 'boolean') {
          patch.showTitleText = config.showTitleText
        }
        if (typeof config.sidebarVisible === 'boolean') {
          patch.sidebarVisible = config.sidebarVisible
        }
        if (typeof config.sidebarHoverModeEnabled === 'boolean') {
          patch.sidebarHoverModeEnabled = config.sidebarHoverModeEnabled
        }
        if (typeof config.sidebarHideDelayMs === 'number' && Number.isFinite(config.sidebarHideDelayMs)) {
          patch.sidebarHideDelayMs = Math.max(300, Math.min(10000, Math.floor(config.sidebarHideDelayMs)))
        }
        if (typeof config.sidebarHideOnClick === 'boolean') {
          patch.sidebarHideOnClick = config.sidebarHideOnClick
        }
        // Active preset index (unlimited upper bound) / 当前激活的预设索引（数量不限）
        if (typeof config.activePresetIndex === 'number' && config.activePresetIndex >= 0) {
          patch.activePresetIndex = Math.floor(config.activePresetIndex)
        }
        // Preset count (>=1) / 预设数量
        if (typeof config.presetCount === 'number' && Number.isFinite(config.presetCount) && config.presetCount >= 1) {
          patch.presetCount = Math.floor(config.presetCount)
        }
        if (Array.isArray(config.presetFavorites)) {
          patch.presetFavorites = config.presetFavorites
            .filter((v: unknown) => typeof v === 'number')
            .map((v: number) => Math.floor(v))
        }

        // Preset group 2 (预设提示词2) / 第二组预设
        if (typeof config.isPreset2PromptEnabled === 'boolean') {
          patch.isPreset2PromptEnabled = config.isPreset2PromptEnabled
        }
        if (typeof config.activePreset2Index === 'number' && config.activePreset2Index >= 0) {
          patch.activePreset2Index = Math.floor(config.activePreset2Index)
        }
        if (typeof config.preset2Count === 'number' && Number.isFinite(config.preset2Count) && config.preset2Count >= 1) {
          patch.preset2Count = Math.floor(config.preset2Count)
        }
        if (Array.isArray(config.preset2Favorites)) {
          patch.preset2Favorites = config.preset2Favorites
            .filter((v: unknown) => typeof v === 'number')
            .map((v: number) => Math.floor(v))
        }

        // Preset groups 3-6 (预设提示词3/4/5/6) — parsed in a loop, same key naming as group 2.
        // 第三至第六组预设：循环解析，键名规则与预设2一致
        const presetGroupNs: Array<number> = [3, 4, 5, 6]
        for (const g of presetGroupNs) {
          if (typeof anyConfig[`isPreset${g}PromptEnabled`] === 'boolean') {
            ;(patch as Record<string, unknown>)[`isPreset${g}PromptEnabled`] = anyConfig[`isPreset${g}PromptEnabled`]
          }
          if (typeof anyConfig[`activePreset${g}Index`] === 'number' && (anyConfig[`activePreset${g}Index`] as number) >= 0) {
            ;(patch as Record<string, unknown>)[`activePreset${g}Index`] = Math.floor(anyConfig[`activePreset${g}Index`] as number)
          }
          if (typeof anyConfig[`preset${g}Count`] === 'number' && Number.isFinite(anyConfig[`preset${g}Count`] as number) && (anyConfig[`preset${g}Count`] as number) >= 1) {
            ;(patch as Record<string, unknown>)[`preset${g}Count`] = Math.floor(anyConfig[`preset${g}Count`] as number)
          }
          if (Array.isArray(anyConfig[`preset${g}Favorites`])) {
            ;(patch as Record<string, unknown>)[`preset${g}Favorites`] = (anyConfig[`preset${g}Favorites`] as unknown[])
              .filter((v: unknown) => typeof v === 'number')
              .map((v: number) => Math.floor(v))
          }
        }

        // Display order of the six preset groups / 六组预设的显示顺序
        if (Array.isArray(config.presetGroupOrder)) {
          const seen = new Set<number>()
          const normalized = (config.presetGroupOrder as unknown[])
            .filter((v): v is number => typeof v === 'number')
            .map(v => Math.floor(v))
            .filter(v => v >= 1 && v <= 6 && !seen.has(v) && seen.add(v))
          if (normalized.length > 0) patch.presetGroupOrder = normalized
        }

        // Quick prompt history panel visibility / 快捷提示词历史面板可见性
        if (typeof config.quickPromptHistoryPanelVisible === 'boolean') {
          patch.quickPromptHistoryPanelVisible = config.quickPromptHistoryPanelVisible
        }
        // Preset prompt editor height (px) / 预设提示词文本框高度
        if (typeof config.quickPromptPresetPromptHeight === 'number' && Number.isFinite(config.quickPromptPresetPromptHeight)) {
          patch.quickPromptPresetPromptHeight = Math.max(40, Math.floor(config.quickPromptPresetPromptHeight))
        }
        // Preset buttons row max height (px) / 预设数字按钮行最大高度
        if (typeof config.quickPromptPresetButtonsRowHeight === 'number' && Number.isFinite(config.quickPromptPresetButtonsRowHeight)) {
          patch.quickPromptPresetButtonsRowHeight = Math.max(20, Math.floor(config.quickPromptPresetButtonsRowHeight))
        }

        // 编辑器快捷键（BQ24：react-hotkeys-hook 框架格式；旧值规范化，
        // 解析失败 / 空值回落缺省）/ editor keys (framework format; legacy values
        // normalized, unparseable / empty fall back to defaults)
        const editorKeyDefaults: Record<string, string> = {
          editorSubmitKey: DEFAULT_HOTKEYS.editorSubmitKey,
          editorNewFileKey: DEFAULT_HOTKEYS.editorNewFileKey,
          editorLinebreakKey: DEFAULT_HOTKEYS.editorLinebreakKey,
          editorCopyKey: DEFAULT_HOTKEYS.editorCopyKey,
          editorSaveKey: DEFAULT_HOTKEYS.editorSaveKey,
        }
        for (const field of Object.keys(editorKeyDefaults)) {
          const val = (config as Record<string, unknown>)[field]
          if (typeof val === 'string' && val.trim() !== '') {
            const normalized = normalizeHotkey(val)
            ;(patch as Record<string, unknown>)[field] =
              normalized !== '' && parseHotkey(normalized) !== null ? normalized : editorKeyDefaults[field]
          }
        }

        if (typeof config.quickPromptEnterCtrlEnterSwap === 'boolean') {
          patch.quickPromptEnterCtrlEnterSwap = config.quickPromptEnterCtrlEnterSwap
        }

        app.set(patch)
      }
    } catch (error) {
      log.error('[App Store] Failed to load config:', error)
    }
  },

  requestTranslateSourceFocus() {
    app.set(s => ({ translateSourceFocusRequestId: s.translateSourceFocusRequestId + 1 }))
  },

  requestQuickPromptMainFocus() {
    app.set(s => ({ quickPromptMainFocusRequestId: s.quickPromptMainFocusRequestId + 1 }))
  },

  // Sidebar hover reveal helpers (shared by TitleBar trigger and the sidebar itself).
  // 侧边栏悬停显示的辅助函数（标题栏触发点与侧边栏本体共用）
  sidebarShowOnHover() {
    const s = app.getState()
    if (!s.sidebarHoverModeEnabled) return
    if (sidebarHoverHideTimer) {
      clearTimeout(sidebarHoverHideTimer)
      sidebarHoverHideTimer = null
    }
    app.set({ sidebarHoverOpen: true })
  },

  sidebarScheduleHide() {
    const s = app.getState()
    if (!s.sidebarHoverModeEnabled) return
    if (sidebarHoverHideTimer) clearTimeout(sidebarHoverHideTimer)
    sidebarHoverHideTimer = setTimeout(() => {
      app.set({ sidebarHoverOpen: false })
      sidebarHoverHideTimer = null
    }, s.sidebarHideDelayMs)
  },

  sidebarCancelHide() {
    if (sidebarHoverHideTimer) {
      clearTimeout(sidebarHoverHideTimer)
      sidebarHoverHideTimer = null
    }
  },

  // Hide immediately, e.g. right after a menu item is clicked. / 立即隐藏，例如点击某个菜单图标后
  sidebarHideNow() {
    this.sidebarCancelHide()
    app.set({ sidebarHoverOpen: false })
  },
}

// Effective visibility depends on the active mode. / 实际可见性取决于当前模式
export const sidebarEffectivelyVisible = (s: AppState): boolean =>
  s.sidebarHoverModeEnabled ? s.sidebarHoverOpen : s.sidebarVisible
