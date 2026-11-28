import { defineStore } from 'pinia'
import { ref, computed, watch } from 'vue'
import log from 'loglevel'
// 宿主桥：config 文档（REST）+ 窗口置顶（aekAux，webui 缺省时降级）
// host bridge: config doc (REST) + always-on-top (aekAux; no-op in webui)
import host from '@/api/host-api'

export interface HistoryItem {
  id: number
  content: string
}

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

type LlmSourceLang = 'auto' | 'Chinese' | 'English' | 'Japanese'
type LlmTargetLang = 'Chinese' | 'English' | 'Japanese'
const DEFAULT_CODEX_CLIPBOARD_SPACE_COUNT = 2
const MIN_CODEX_CLIPBOARD_SPACE_COUNT = 1
const MAX_CODEX_CLIPBOARD_SPACE_COUNT = 100

const normalizeCodexClipboardSpaceCount = (value: unknown): number => {
  const numericValue = Number(value)
  const fallback = DEFAULT_CODEX_CLIPBOARD_SPACE_COUNT
  if (!Number.isFinite(numericValue)) return fallback
  return Math.max(MIN_CODEX_CLIPBOARD_SPACE_COUNT, Math.min(MAX_CODEX_CLIPBOARD_SPACE_COUNT, Math.floor(numericValue)))
}

export const useAppStore = defineStore('app', () => {
  // macOS detection for platform-specific modifier keys / 判断是否为 macOS，用于决定修饰键（Cmd vs Ctrl）
  const isMac =
    typeof navigator !== 'undefined' &&
    /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent)

  const presetPrompt = ref('')
  const newContent = ref('')
  const history = ref<HistoryItem[]>([])
  const folderPaths = ref<FolderPath[]>([])
  const isPresetPromptEnabled = ref(true)
  const isFilePromptEnabled = ref(false)
  const fixedPromptDirEnabled = ref(false)
  // 默认为空：由用户/宿主配置决定；禁止携带本机绝对路径默认值
  // default empty — the path comes from host config; never seed a local absolute path
  const fixedPromptDirPath = ref('')
  const showMainPromptAutoSaveNotification = ref(false)
  const quickPromptPlainTextCopyEnabled = ref(true)
  const codexClipboardCompatEnabled = ref(false)
  const codexClipboardCompatLineSuffixMode = ref<'backslash_n' | 'space'>('backslash_n')
  const codexClipboardCompatSpaceCount = ref(DEFAULT_CODEX_CLIPBOARD_SPACE_COUNT)
  // Replace Chinese quotes to English quotes for Codex clipboard compat. / 将中文单、双引号替换为英文单、双引号（用于 Codex 剪贴板兼容）
  const codexClipboardCompatReplaceCnQuotesEnabled = ref(false)
  const appFontSizePx = ref(14)
  const quickPromptHistoryPanelWidth = ref(250)
  // Trigger click count for automation (1=single, 2=double, 3=triple) / 触发自动化的点击次数（1=单击，2=双击，3=三连击）
  const triggerClickCount = ref<1 | 2 | 3>(3)
  const tripleClickIntervalMs = ref(300)
  const tripleClickPasteToEnterDelayMs = ref(80)
  const tripleClickEnterToCtrlEnterDelayMs = ref(80)
  // Use Ctrl/Cmd+Shift+V for trigger-click paste action / 触发点击自动化粘贴时使用 Ctrl/Cmd+Shift+V
  const tripleClickPasteUseCtrlShiftV = ref(false)
  // Skip the middle Enter key in triple-click action / 三连击动作中跳过中间的 Enter 键
  const tripleClickSkipEnterKey = ref(false)
  // Triple-click arming timeout in milliseconds / 三连击布防超时（毫秒）
  const tripleClickTimeoutMs = ref(10000)
  const isAlwaysOnTop = ref(false)
  const shortcut = ref('Shift+Alt+D')
  const autoExtractFolderPath = ref(true)
  const llmSourceLang = ref<LlmSourceLang>('auto')
  const llmTargetLang = ref<LlmTargetLang>('Chinese')
  const defaultPageOnShow = ref('/llm-translate')
  const translateSourceFocusRequestId = ref(0)
  const quickPromptMainFocusRequestId = ref(0)
  const llmTranslateSourceText = ref('')
  const llmTranslateTranslatedText = ref('')
  const llmTranslatePhoneticText = ref('')
  const llmTranslateHistoryList = ref<LlmTranslateHistoryItem[]>([])
  const llmTranslateModelId = ref('')
  const llmTranslateIsHistoryCollapsed = ref(false)
  const llmTranslateIsPhoneticCollapsed = ref(false)
  const llmTranslateShowHistorySection = ref(false)
  const llmTranslateShowPhoneticSection = ref(false)
  const showFolderNameOnly = ref(false)
  const quickResizeWidth = ref(600)
  const quickResizeHeight = ref(800)
  const lastVisitedPage = ref('/')
  // Quick prompt Monaco editor settings / 快捷提示词 Monaco 编辑器设置
  const quickPromptMonacoShowLineNumbers = ref(false)
  const quickPromptMonacoTheme = ref<'light' | 'dark'>('light')
  const quickPromptHistoryPageSize = ref(200)
  const historyAllItems = ref<string[]>([])
  // Press Esc before paste / 粘贴前按 Esc
  const escBeforePasteEnabled = ref(false)
  const escBeforePasteCount = ref(2)
  const escIntervalMs = ref(50)
  // Title bar settings / 标题栏设置
  const showTitleText = ref(true)
  const sidebarVisible = ref(true)
  // Sidebar reveal mode: false = manual click toggle, true = hover to show + auto-hide. / 侧边栏显示模式：false=点击切换，true=悬停显示并自动隐藏
  const sidebarHoverModeEnabled = ref(false)
  // Delay before hiding the hover sidebar after the pointer leaves. / 指针离开后自动隐藏侧边栏的延迟（毫秒）
  const sidebarHideDelayMs = ref(2000)
  // In hover mode, hide the sidebar immediately after clicking a menu item.
  // 悬停模式下，点击某个侧边栏图标跳转后立即隐藏
  const sidebarHideOnClick = ref(true)
  // Transient visibility while hovering in hover mode. / 悬停模式下的临时可见状态
  const sidebarHoverOpen = ref(false)
  let sidebarHoverHideTimer: ReturnType<typeof setTimeout> | null = null
  // Swap Enter and Ctrl+Enter behaviors: when true, Enter acts as Ctrl+Enter and vice versa / 交换 Enter 和 Ctrl+Enter 行为
  const quickPromptEnterCtrlEnterSwap = ref(false)
  // Active preset index (1-8) for quick prompt switching / 当前激活的预设索引（1-8）
  const activePresetIndex = ref(0)
  // Total preset slots (unlimited via the "+" button; files 1.md..N.md). / 预设总数（可用「+」无限增加，对应 1.md..N.md）
  const presetCount = ref(10)
  const presetFavorites = ref<number[]>([])

  // Preset group 2 (预设提示词2) — parallel state to preset group 1. / 第二组预设（预设提示词2），与预设1结构一致
  const isPreset2PromptEnabled = ref(false)
  const preset2Prompt = ref('')
  const activePreset2Index = ref(0)
  const preset2Count = ref(10)
  const preset2Favorites = ref<number[]>([])

  // Preset group 3 (预设提示词3) — same structure as group 2. / 第三组预设（预设提示词3），结构与预设2一致
  const isPreset3PromptEnabled = ref(false)
  const preset3Prompt = ref('')
  const activePreset3Index = ref(0)
  const preset3Count = ref(10)
  const preset3Favorites = ref<number[]>([])

  // Preset groups 4-6 (预设提示词4/5/6) — additional groups, toggled on from the settings page. / 额外预设组（预设提示词4/5/6），由设置页开关启用
  const isPreset4PromptEnabled = ref(false)
  const preset4Prompt = ref('')
  const activePreset4Index = ref(0)
  const preset4Count = ref(10)
  const preset4Favorites = ref<number[]>([])
  const isPreset5PromptEnabled = ref(false)
  const preset5Prompt = ref('')
  const activePreset5Index = ref(0)
  const preset5Count = ref(10)
  const preset5Favorites = ref<number[]>([])
  const isPreset6PromptEnabled = ref(false)
  const preset6Prompt = ref('')
  const activePreset6Index = ref(0)
  const preset6Count = ref(10)
  const preset6Favorites = ref<number[]>([])

  // Quick prompt: history list panel visibility (toggled from title bar). / 快捷提示词：历史列表侧边栏可见性（标题栏切换）
  const quickPromptHistoryPanelVisible = ref(true)
  // Quick prompt: preset prompt editor height in px (applies to both preset groups). / 快捷提示词：预设提示词文本框高度（px，两组预设共用）
  const quickPromptPresetPromptHeight = ref(140)
  // Quick prompt: preset number buttons row max height in px (applies to both preset groups). / 快捷提示词：预设数字按钮行最大高度（px，两组预设共用）
  const quickPromptPresetButtonsRowHeight = ref(120)

  // 添加历史记录
  const addHistoryItem = (content: string) => {
    const newItem: HistoryItem = {
      id: Date.now(),
      content,
    }
    history.value.unshift(newItem) // 添加到最前面
  }

  // 从文件加载历史记录（分页）
  const loadHistory = (items: string[]) => {
    historyAllItems.value = items
    const pageSize = quickPromptHistoryPageSize.value
    const sliced = items.slice(0, pageSize)
    history.value = sliced.map((content, index) => ({
      id: Date.now() + index,
      content,
    }))
  }

  // 加载下一页历史记录
  const loadMoreHistory = () => {
    const currentCount = history.value.length
    const allItems = historyAllItems.value
    if (currentCount >= allItems.length) return
    const pageSize = quickPromptHistoryPageSize.value
    const nextSlice = allItems.slice(currentCount, currentCount + pageSize)
    const newItems = nextSlice.map((content, index) => ({
      id: Date.now() + currentCount + index,
      content,
    }))
    history.value = [...history.value, ...newItems]
  }

  // 获取历史记录总数（全部）
  const getHistoryTotalCount = () => historyAllItems.value.length

  const addFolderPath = (path: string) => {
    if (!path || folderPaths.value.some(p => p.path === path)) return
    const newPath: FolderPath = {
      id: Date.now(),
      path,
    }
    folderPaths.value.unshift(newPath)
  }

  const removeFolderPath = (id: number) => {
    folderPaths.value = folderPaths.value.filter(p => p.id !== id)
  }

  const loadFolderPaths = (paths: string[]) => {
    folderPaths.value = paths.map((path, index) => ({
      id: Date.now() + index,
      path,
    }))
  }

  // 设置置顶状态
  const setAlwaysOnTop = (value: boolean) => {
    isAlwaysOnTop.value = value
    // 同时调用宿主桥（aekAux；webui 缺省时静默降级）/ call the host bridge (no-op in webui)
    void host.setAlwaysOnTop(value)
  }

  // 设置快捷键
  const setShortcut = (value: string) => {
    shortcut.value = value
    // 全局快捷键由桌面壳（BQ19-6）承担；SPA 仅持久化到配置 / shell owns the global shortcut; SPA only persists config
    void host.setShortcut(value)
  }

  // 加载配置
  const loadConfig = async () => {
    try {
      const config = await host.getConfig()
      if (config) {
        // 加载置顶状态
        if (config.isAlwaysOnTop !== undefined) {
          isAlwaysOnTop.value = config.isAlwaysOnTop
          // 应用置顶状态到窗口 / apply to the window via the host bridge
          void host.setAlwaysOnTop(config.isAlwaysOnTop)
        }

        // 加载快捷键
        if (config.shortcut) {
          shortcut.value = config.shortcut
        }

        // 加载文件提示相关配置
        if (config.isPresetPromptEnabled !== undefined) {
          isPresetPromptEnabled.value = config.isPresetPromptEnabled
        }

        if (config.isFilePromptEnabled !== undefined) {
          isFilePromptEnabled.value = config.isFilePromptEnabled
        }

        if (config.fixedPromptDirEnabled !== undefined) {
          fixedPromptDirEnabled.value = config.fixedPromptDirEnabled
        }

        if (config.fixedPromptDirPath) {
          fixedPromptDirPath.value = config.fixedPromptDirPath
        }

        if (config.showMainPromptAutoSaveNotification !== undefined) {
          showMainPromptAutoSaveNotification.value = config.showMainPromptAutoSaveNotification
        }

        if (config.quickPromptPlainTextCopyEnabled !== undefined) {
          quickPromptPlainTextCopyEnabled.value = config.quickPromptPlainTextCopyEnabled
        }

        if (config.codexClipboardCompatEnabled !== undefined) {
          codexClipboardCompatEnabled.value = config.codexClipboardCompatEnabled
        }

        if (config.codexClipboardCompatLineSuffixMode) {
          codexClipboardCompatLineSuffixMode.value = config.codexClipboardCompatLineSuffixMode
        }

        if (config.codexClipboardCompatSpaceCount !== undefined) {
          codexClipboardCompatSpaceCount.value = normalizeCodexClipboardSpaceCount(config.codexClipboardCompatSpaceCount)
        }

        if (config.codexClipboardCompatReplaceCnQuotesEnabled !== undefined) {
          codexClipboardCompatReplaceCnQuotesEnabled.value = config.codexClipboardCompatReplaceCnQuotesEnabled
        }

        if (config.appFontSizePx !== undefined) {
          appFontSizePx.value = config.appFontSizePx
        }

        if (config.historyPanelWidth !== undefined) {
          quickPromptHistoryPanelWidth.value = config.historyPanelWidth
        }

        if (config.triggerClickCount !== undefined) {
          triggerClickCount.value = config.triggerClickCount
        }

        if (config.tripleClickIntervalMs !== undefined) {
          tripleClickIntervalMs.value = config.tripleClickIntervalMs
        }

        if (config.tripleClickPasteToEnterDelayMs !== undefined) {
          tripleClickPasteToEnterDelayMs.value = config.tripleClickPasteToEnterDelayMs
        }

        if (config.tripleClickEnterToCtrlEnterDelayMs !== undefined) {
          tripleClickEnterToCtrlEnterDelayMs.value = config.tripleClickEnterToCtrlEnterDelayMs
        }

        if (config.tripleClickPasteUseCtrlShiftV !== undefined) {
          tripleClickPasteUseCtrlShiftV.value = config.tripleClickPasteUseCtrlShiftV
        }

        if (config.tripleClickSkipEnterKey !== undefined) {
          tripleClickSkipEnterKey.value = config.tripleClickSkipEnterKey
        }

        if (config.tripleClickTimeoutMs !== undefined) {
          tripleClickTimeoutMs.value = config.tripleClickTimeoutMs
        }

        if (config.autoExtractFolderPath !== undefined) {
          autoExtractFolderPath.value = config.autoExtractFolderPath
        }

        if (config.llmTranslateSourceLang) {
          llmSourceLang.value = config.llmTranslateSourceLang as LlmSourceLang
        }

        if (config.llmTranslateTargetLang) {
          llmTargetLang.value = config.llmTranslateTargetLang as LlmTargetLang
        }

        if (typeof config.llmTranslateShowHistorySection === 'boolean') {
          llmTranslateShowHistorySection.value = config.llmTranslateShowHistorySection
        }

        if (typeof config.llmTranslateShowPhoneticSection === 'boolean') {
          llmTranslateShowPhoneticSection.value = config.llmTranslateShowPhoneticSection
        }

        if (config.defaultPageOnShow) {
          defaultPageOnShow.value = config.defaultPageOnShow
        }

        if (config.lastVisitedPage) {
          lastVisitedPage.value = config.lastVisitedPage
        }

        if (config.folderPaths) {
          loadFolderPaths(config.folderPaths)
        }

        if (config.showFolderNameOnly !== undefined) {
          showFolderNameOnly.value = config.showFolderNameOnly
        }

        if (config.quickResizePreset?.width !== undefined) {
          quickResizeWidth.value = config.quickResizePreset.width
        }

        if (config.quickResizePreset?.height !== undefined) {
          quickResizeHeight.value = config.quickResizePreset.height
        }

        // Monaco editor settings / Monaco 编辑器设置
        if (config.quickPromptMonacoShowLineNumbers !== undefined) {
          quickPromptMonacoShowLineNumbers.value = config.quickPromptMonacoShowLineNumbers
        }
        if (config.quickPromptMonacoTheme === 'light' || config.quickPromptMonacoTheme === 'dark') {
          quickPromptMonacoTheme.value = config.quickPromptMonacoTheme
        }

        // History page size / 历史记录分页大小
        if (config.quickPromptHistoryPageSize !== undefined) {
          const parsed = Number(config.quickPromptHistoryPageSize)
          if (Number.isFinite(parsed) && parsed >= 10) {
            quickPromptHistoryPageSize.value = Math.floor(parsed)
          }
        }

        // Press Esc before paste / 粘贴前按 Esc
        if (typeof config.escBeforePasteEnabled === 'boolean') {
          escBeforePasteEnabled.value = config.escBeforePasteEnabled
        }
        if (config.escBeforePasteCount !== undefined) {
          const parsed = Number(config.escBeforePasteCount)
          if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 10) {
            escBeforePasteCount.value = Math.floor(parsed)
          }
        }
        if (config.escIntervalMs !== undefined) {
          const parsed = Number(config.escIntervalMs)
          if (Number.isFinite(parsed) && parsed >= 10 && parsed <= 500) {
            escIntervalMs.value = Math.floor(parsed)
          }
        }

        // Title bar settings / 标题栏设置
        if (typeof config.showTitleText === 'boolean') {
          showTitleText.value = config.showTitleText
        }
        if (typeof config.sidebarVisible === 'boolean') {
          sidebarVisible.value = config.sidebarVisible
        }
        if (typeof config.sidebarHoverModeEnabled === 'boolean') {
          sidebarHoverModeEnabled.value = config.sidebarHoverModeEnabled
        }
        if (typeof config.sidebarHideDelayMs === 'number' && Number.isFinite(config.sidebarHideDelayMs)) {
          sidebarHideDelayMs.value = Math.max(300, Math.min(10000, Math.floor(config.sidebarHideDelayMs)))
        }
        if (typeof config.sidebarHideOnClick === 'boolean') {
          sidebarHideOnClick.value = config.sidebarHideOnClick
        }
        // Active preset index (unlimited upper bound) / 当前激活的预设索引（数量不限）
        if (typeof config.activePresetIndex === 'number' && config.activePresetIndex >= 0) {
          activePresetIndex.value = Math.floor(config.activePresetIndex)
        }
        // Preset count (>=1) / 预设数量
        if (typeof config.presetCount === 'number' && Number.isFinite(config.presetCount) && config.presetCount >= 1) {
          presetCount.value = Math.floor(config.presetCount)
        }
        if (Array.isArray(config.presetFavorites)) {
          presetFavorites.value = config.presetFavorites.filter((v: unknown) => typeof v === 'number').map((v: number) => Math.floor(v))
        }

        // Preset group 2 (预设提示词2) / 第二组预设
        if (typeof config.isPreset2PromptEnabled === 'boolean') {
          isPreset2PromptEnabled.value = config.isPreset2PromptEnabled
        }
        if (typeof config.activePreset2Index === 'number' && config.activePreset2Index >= 0) {
          activePreset2Index.value = Math.floor(config.activePreset2Index)
        }
        if (typeof config.preset2Count === 'number' && Number.isFinite(config.preset2Count) && config.preset2Count >= 1) {
          preset2Count.value = Math.floor(config.preset2Count)
        }
        if (Array.isArray(config.preset2Favorites)) {
          preset2Favorites.value = config.preset2Favorites.filter((v: unknown) => typeof v === 'number').map((v: number) => Math.floor(v))
        }

        // Preset groups 3-6 (预设提示词3/4/5/6) — parsed in a loop, same key naming as group 2. / 第三至第六组预设：循环解析，键名规则与预设2一致
        type PresetGroupRef = {
          n: number
          enabled: ReturnType<typeof ref>
          active: ReturnType<typeof ref>
          count: ReturnType<typeof ref>
          favorites: ReturnType<typeof ref>
        }
        const presetGroupRefs: Array<PresetGroupRef> = [
          { n: 3, enabled: isPreset3PromptEnabled, active: activePreset3Index, count: preset3Count, favorites: preset3Favorites },
          { n: 4, enabled: isPreset4PromptEnabled, active: activePreset4Index, count: preset4Count, favorites: preset4Favorites },
          { n: 5, enabled: isPreset5PromptEnabled, active: activePreset5Index, count: preset5Count, favorites: preset5Favorites },
          { n: 6, enabled: isPreset6PromptEnabled, active: activePreset6Index, count: preset6Count, favorites: preset6Favorites },
        ]
        for (const g of presetGroupRefs) {
          const anyConfig = config as Record<string, unknown>
          if (typeof anyConfig[`isPreset${g.n}PromptEnabled`] === 'boolean') {
            g.enabled.value = anyConfig[`isPreset${g.n}PromptEnabled`]
          }
          if (typeof anyConfig[`activePreset${g.n}Index`] === 'number' && (anyConfig[`activePreset${g.n}Index`] as number) >= 0) {
            g.active.value = Math.floor(anyConfig[`activePreset${g.n}Index`] as number)
          }
          if (typeof anyConfig[`preset${g.n}Count`] === 'number' && Number.isFinite(anyConfig[`preset${g.n}Count`] as number) && (anyConfig[`preset${g.n}Count`] as number) >= 1) {
            g.count.value = Math.floor(anyConfig[`preset${g.n}Count`] as number)
          }
          if (Array.isArray(anyConfig[`preset${g.n}Favorites`])) {
            g.favorites.value = (anyConfig[`preset${g.n}Favorites`] as unknown[])
              .filter((v: unknown) => typeof v === 'number')
              .map((v: number) => Math.floor(v))
          }
        }

        // Quick prompt history panel visibility / 快捷提示词历史面板可见性
        if (typeof config.quickPromptHistoryPanelVisible === 'boolean') {
          quickPromptHistoryPanelVisible.value = config.quickPromptHistoryPanelVisible
        }
        // Preset prompt editor height (px) / 预设提示词文本框高度
        if (typeof config.quickPromptPresetPromptHeight === 'number' && Number.isFinite(config.quickPromptPresetPromptHeight)) {
          quickPromptPresetPromptHeight.value = Math.max(40, Math.floor(config.quickPromptPresetPromptHeight))
        }
        // Preset buttons row max height (px) / 预设数字按钮行最大高度
        if (typeof config.quickPromptPresetButtonsRowHeight === 'number' && Number.isFinite(config.quickPromptPresetButtonsRowHeight)) {
          quickPromptPresetButtonsRowHeight.value = Math.max(20, Math.floor(config.quickPromptPresetButtonsRowHeight))
        }

        if (typeof config.quickPromptEnterCtrlEnterSwap === 'boolean') {
          quickPromptEnterCtrlEnterSwap.value = config.quickPromptEnterCtrlEnterSwap
        }
      }
    } catch (error) {
      log.error('[Pinia Store] Failed to load config:', error)
    }
  }

  const requestTranslateSourceFocus = () => {
    translateSourceFocusRequestId.value += 1
  }

  const requestQuickPromptMainFocus = () => {
    quickPromptMainFocusRequestId.value += 1
  }

  // Sidebar hover reveal helpers (shared by TitleBar trigger and the sidebar itself).
  // 侧边栏悬停显示的辅助函数（标题栏触发点与侧边栏本体共用）
  const sidebarShowOnHover = () => {
    if (!sidebarHoverModeEnabled.value) return
    if (sidebarHoverHideTimer) {
      clearTimeout(sidebarHoverHideTimer)
      sidebarHoverHideTimer = null
    }
    sidebarHoverOpen.value = true
  }

  const sidebarScheduleHide = () => {
    if (!sidebarHoverModeEnabled.value) return
    if (sidebarHoverHideTimer) clearTimeout(sidebarHoverHideTimer)
    sidebarHoverHideTimer = setTimeout(() => {
      sidebarHoverOpen.value = false
      sidebarHoverHideTimer = null
    }, sidebarHideDelayMs.value)
  }

  const sidebarCancelHide = () => {
    if (sidebarHoverHideTimer) {
      clearTimeout(sidebarHoverHideTimer)
      sidebarHoverHideTimer = null
    }
  }

  // Hide immediately, e.g. right after a menu item is clicked. / 立即隐藏，例如点击某个菜单图标后
  const sidebarHideNow = () => {
    sidebarCancelHide()
    sidebarHoverOpen.value = false
  }

  // Effective visibility depends on the active mode. / 实际可见性取决于当前模式
  const sidebarEffectivelyVisible = computed(() =>
    sidebarHoverModeEnabled.value ? sidebarHoverOpen.value : sidebarVisible.value,
  )

  // Reset transient hover state when leaving hover mode. / 退出悬停模式时重置临时状态
  watch(sidebarHoverModeEnabled, (enabled) => {
    if (!enabled) {
      sidebarCancelHide()
      sidebarHoverOpen.value = false
    }
  })

  return {
    newContent,
    presetPrompt,
    history,
    folderPaths,
    addHistoryItem,
    loadHistory,
    addFolderPath,
    removeFolderPath,
    loadFolderPaths,
    isPresetPromptEnabled,
    isFilePromptEnabled,
    fixedPromptDirEnabled,
    fixedPromptDirPath,
    showMainPromptAutoSaveNotification,
    quickPromptPlainTextCopyEnabled,
    codexClipboardCompatEnabled,
    codexClipboardCompatLineSuffixMode,
    codexClipboardCompatSpaceCount,
    codexClipboardCompatReplaceCnQuotesEnabled,
    appFontSizePx,
    quickPromptHistoryPanelWidth,
    triggerClickCount,
    tripleClickIntervalMs,
    tripleClickPasteToEnterDelayMs,
    tripleClickEnterToCtrlEnterDelayMs,
    tripleClickPasteUseCtrlShiftV,
    tripleClickSkipEnterKey,
    tripleClickTimeoutMs,
    isAlwaysOnTop,
    shortcut,
    setAlwaysOnTop,
    setShortcut,
    loadConfig,
    autoExtractFolderPath,
    llmSourceLang,
    llmTargetLang,
    defaultPageOnShow,
    translateSourceFocusRequestId,
    requestTranslateSourceFocus,
    quickPromptMainFocusRequestId,
    requestQuickPromptMainFocus,
    llmTranslateSourceText,
    llmTranslateTranslatedText,
    llmTranslatePhoneticText,
    llmTranslateHistoryList,
    llmTranslateModelId,
    llmTranslateIsHistoryCollapsed,
    llmTranslateIsPhoneticCollapsed,
    llmTranslateShowHistorySection,
    llmTranslateShowPhoneticSection,
    showFolderNameOnly,
    quickResizeWidth,
    quickResizeHeight,
    lastVisitedPage,
    quickPromptMonacoShowLineNumbers,
    quickPromptMonacoTheme,
    quickPromptHistoryPageSize,
    historyAllItems,
    loadMoreHistory,
    getHistoryTotalCount,
    escBeforePasteEnabled,
    escBeforePasteCount,
    escIntervalMs,
    showTitleText,
    sidebarVisible,
    sidebarHoverModeEnabled,
    sidebarHideDelayMs,
    sidebarHoverOpen,
    sidebarEffectivelyVisible,
    sidebarShowOnHover,
    sidebarScheduleHide,
    sidebarCancelHide,
    sidebarHideNow,
    sidebarHideOnClick,
    activePresetIndex,
    presetCount,
    presetFavorites,
    isPreset2PromptEnabled,
    preset2Prompt,
    activePreset2Index,
    preset2Count,
    preset2Favorites,
    isPreset3PromptEnabled,
    preset3Prompt,
    activePreset3Index,
    preset3Count,
    preset3Favorites,
    isPreset4PromptEnabled,
    preset4Prompt,
    activePreset4Index,
    preset4Count,
    preset4Favorites,
    isPreset5PromptEnabled,
    preset5Prompt,
    activePreset5Index,
    preset5Count,
    preset5Favorites,
    isPreset6PromptEnabled,
    preset6Prompt,
    activePreset6Index,
    preset6Count,
    preset6Favorites,
    quickPromptHistoryPanelVisible,
    quickPromptPresetPromptHeight,
    quickPromptPresetButtonsRowHeight,
    quickPromptEnterCtrlEnterSwap,
    isMac,
  }
})
