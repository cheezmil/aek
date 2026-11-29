/**
 * Shipping defaults for the quick-prompt data root.
 *
 * These are the CLEAN first-run values: no user paths, no prompt history,
 * no LLM models or keys. Real user data (including `fixedPromptDirPath`
 * absolute paths, `llmTranslateHistory` prompt records and `config-llm.yml`
 * API keys) lives ONLY in the slot data root (`aekHomePath('quick-prompt')`),
 * never in this repository.
 *
 * Key names mirror the aekqp (cheezmil-toolbox) `config.yaml` 1:1 so an
 * existing user data root keeps working without migration.
 *
 * @module @cheezmil/aek-quick-prompt/defaults
 */

/** The live default quick-prompt settings document. */
export interface QuickPromptConfig {
  /** aux-window size/position (the desktop shell owns the window; bounds persisted here). */
  window?: { width?: number; height?: number; x?: number; y?: number }
  asideWidth?: number
  isPresetPromptEnabled?: boolean
  historyPanelWidth?: number
  isAlwaysOnTop?: boolean
  /** Global hotkey (e.g. `Alt+Shift+G`), registered by the desktop shell. */
  shortcut?: string
  folderPaths?: string[]
  selectedFolderPath?: string | null
  autoExtractFolderPath?: boolean
  llmTranslateSourceLang?: string
  llmTranslateTargetLang?: string
  llmTranslateModelId?: string
  defaultPageOnShow?: string
  llmTranslateIsHistoryCollapsed?: boolean
  llmTranslateIsPhoneticCollapsed?: boolean
  showFolderNameOnly?: boolean
  quickResizePreset?: { width?: number; height?: number }
  lastVisitedPage?: string
  fixedPromptDirEnabled?: boolean
  /** Absolute user-chosen history dir (kept out of this repo; user data only). */
  fixedPromptDirPath?: string
  showMainPromptAutoSaveNotification?: boolean
  codexClipboardCompatEnabled?: boolean
  appFontSizePx?: number
  /** Mouse clicks before the trigger-click paste runs: 1, 2 or 3. */
  triggerClickCount?: 1 | 2 | 3
  tripleClickIntervalMs?: number
  codexClipboardCompatLineSuffixMode?: 'backslash_n' | 'space'
  tripleClickPasteToEnterDelayMs?: number
  tripleClickEnterToCtrlEnterDelayMs?: number
  codexClipboardCompatReplaceCnQuotesEnabled?: boolean
  llmTranslateRequestOptions?: { maxOutputTokens?: number; temperature?: number }
  /** LLM translation history records (cap 100, newest first). SENSITIVE user data. */
  llmTranslateHistory?: LlmTranslateHistoryItem[]
  llmTranslateLocalInputLimit?: number
  quickPromptMonacoShowLineNumbers?: boolean
  quickPromptMonacoTheme?: 'light' | 'dark'
  tripleClickSkipEnterKey?: boolean
  tripleClickTimeoutMs?: number
  quickPromptPlainTextCopyEnabled?: boolean
  codexClipboardCompatSpaceCount?: number
  tripleClickPasteUseCtrlShiftV?: boolean
  doubleEscBeforePasteEnabled?: boolean
  doubleEscIntervalMs?: number
  quickPromptHistoryPageSize?: number
  showTitleText?: boolean
  escBeforePasteEnabled?: boolean
  escBeforePasteCount?: number
  escIntervalMs?: number
  activePresetIndex?: number
  quickPromptEnterCtrlEnterSwap?: boolean
  sidebarVisible?: boolean
  sidebarHoverModeEnabled?: boolean
  sidebarHideDelayMs?: number
  sidebarHideOnClick?: boolean
  presetCount?: number
  /** Display order of the six preset groups (user-reorderable; default [1,2,3,4,5,6]). */
  presetGroupOrder?: number[]
  /** 可自定义的编辑器快捷键（accelerator 字符串，BQ23-2）。缺省时前端用历史默认值。 */
  editorSubmitKey?: string
  editorNewFileKey?: string
  editorLinebreakKey?: string
  editorCopyKey?: string
  editorSaveKey?: string
  // Preset-group 2–6 enable flags + editor/panel geometry (all config-backed,
  // persisted by the settings page; group 1 = presetCount above).
  // 预设组 2–6 开关 + 编辑器/面板几何（均 config 持久化；组 1 = 上方 presetCount）。
  isPreset2PromptEnabled?: boolean
  isPreset3PromptEnabled?: boolean
  isPreset4PromptEnabled?: boolean
  isPreset5PromptEnabled?: boolean
  isPreset6PromptEnabled?: boolean
  quickPromptHistoryPanelVisible?: boolean
  /** Preset monaco editor height (px). */
  quickPromptPresetPromptHeight?: number
  /** Max height of the preset number-button row (px). */
  quickPromptPresetButtonsRowHeight?: number
}

/** One LLM translation history record (user prompt data — never committed). */
export interface LlmTranslateHistoryItem {
  id: string | number
  sourceText: string
  translatedText: string
  phoneticText?: string
  from?: string
  to?: string
  timestamp?: string | number
}

/**
 * The LLM backend config document (`config-llm.yml` shape). The plugin ships
 * it EMPTY — no baseUrl, no models, no keys — and seeds the file on first
 * run; the user fills it in through the settings page.
 */
export interface LlmConfig {
  defaultModelId?: string
  baseUrl?: string
  apiKey?: string
  maxLocalInputTokens?: number
  models?: LlmModel[]
}

/** One OpenAI-compatible model entry inside `config-llm.yml`. */
export interface LlmModel {
  id: string
  name?: string
  vendor?: string
  baseUrl?: string
  /** SENSITIVE: user key, per-model override of the root apiKey. */
  apiKey?: string
  model?: string
  disableThinking?: boolean
  maxLocalInputTokens?: number
  maxOutputTokens?: number
  temperature?: number
}

/** Clean first-run config (mirrors aekqp defaults; no user data). */
export const DEFAULT_QUICK_PROMPT_CONFIG: QuickPromptConfig = {
  window: { width: 500, height: 800 },
  asideWidth: 445,
  isPresetPromptEnabled: true,
  historyPanelWidth: 101,
  isAlwaysOnTop: true,
  shortcut: 'Alt+Shift+G',
  folderPaths: [],
  selectedFolderPath: null,
  autoExtractFolderPath: true,
  llmTranslateSourceLang: 'Chinese',
  llmTranslateTargetLang: 'English',
  llmTranslateModelId: '',
  defaultPageOnShow: '__last__',
  llmTranslateIsHistoryCollapsed: true,
  llmTranslateIsPhoneticCollapsed: true,
  showFolderNameOnly: true,
  quickResizePreset: { width: 500, height: 800 },
  lastVisitedPage: '/',
  fixedPromptDirEnabled: false,
  fixedPromptDirPath: '',
  showMainPromptAutoSaveNotification: false,
  codexClipboardCompatEnabled: false,
  appFontSizePx: 12,
  // aekqp runtime defaults (main.ts getTriggerClickCount / getTriggerClickIntervalMs):
  triggerClickCount: 3,
  tripleClickIntervalMs: 300,
  codexClipboardCompatLineSuffixMode: 'space',
  tripleClickPasteToEnterDelayMs: 350,
  tripleClickEnterToCtrlEnterDelayMs: 370,
  codexClipboardCompatReplaceCnQuotesEnabled: true,
  llmTranslateRequestOptions: { maxOutputTokens: 1000, temperature: 0.3 },
  llmTranslateHistory: [],
  llmTranslateLocalInputLimit: 6000,
  quickPromptMonacoShowLineNumbers: false,
  quickPromptMonacoTheme: 'light',
  tripleClickSkipEnterKey: false,
  tripleClickTimeoutMs: 10000,
  quickPromptPlainTextCopyEnabled: true,
  codexClipboardCompatSpaceCount: 2,
  tripleClickPasteUseCtrlShiftV: true,
  doubleEscBeforePasteEnabled: true,
  doubleEscIntervalMs: 100,
  quickPromptHistoryPageSize: 200,
  showTitleText: false,
  escBeforePasteEnabled: true,
  escBeforePasteCount: 2,
  escIntervalMs: 10,
  activePresetIndex: 0,
  quickPromptEnterCtrlEnterSwap: false,
  sidebarVisible: true,
  sidebarHoverModeEnabled: true,
  sidebarHideDelayMs: 500,
  sidebarHideOnClick: true,
  presetCount: 1,
  // Preset-group 2–6 enable flags + geometry: shipping base mirrors the store
  // initial state (groups 1–3 on, 4–6 off; editor/panel geometry below).
  // 预设组 2–6 开关 + 几何：发布基线镜像 store 初始态（组 1–3 开，4–6 关）。
  isPreset2PromptEnabled: true,
  isPreset3PromptEnabled: true,
  isPreset4PromptEnabled: false,
  isPreset5PromptEnabled: false,
  isPreset6PromptEnabled: false,
  quickPromptHistoryPanelVisible: true,
  quickPromptPresetPromptHeight: 140,
  quickPromptPresetButtonsRowHeight: 120,
  // Editor hotkeys (BQ23-2 / BQ24, react-hotkeys-hook framework format,
  // lowercase + `+` + cross-platform `mod` alias). Mirrors the store's
  // DEFAULT_HOTKEYS so the export script treats them as interface settings.
  // 编辑器快捷键（框架格式），镜像 store 的 DEFAULT_HOTKEYS，供导出脚本识别。
  editorSubmitKey: 'enter',
  editorNewFileKey: 'alt+enter',
  editorLinebreakKey: 'shift+enter',
  editorCopyKey: 'ctrl+enter',
  editorSaveKey: 'ctrl+s',
}

/** The empty shipping `config-llm.yml` (structure only, no keys). */
export const DEFAULT_LLM_CONFIG: LlmConfig = {
  defaultModelId: '',
  models: [],
}

/** YAML header comments explaining the config-llm.yml shape (seed only). */
export const LLM_CONFIG_SEED_COMMENT =
  '# LLM backend config for quick-prompt translation. Fill in baseUrl + apiKey + models[].\n' +
  '# Per-model baseUrl/apiKey override the root-level values. SENSITIVE: never commit real keys.\n'
