// Quick-prompt page (React port of quick-prompt-in-any-program.vue, 2232 lines).
// 快捷提示词页面（quick-prompt-in-any-program.vue 的 React 移植版）。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type * as monacoNs from 'monaco-editor'
// 宿主桥：config/文件/prompt 目录走宿主 REST，窗口/剪贴板/布防走 aekAux（webui 缺省降级）
// host bridge: config/files/dirs via host REST, window/clipboard/trigger via aekAux (degrades in webui)
import host from '@/api/host-api'
import log from '@/utils/loglevel'
import { app, useAppStore, type AppState } from '@/store'
import {
  formatHotkeyDisplay,
  hotkeyMatches,
  isMacOS,
  matchHotkey,
  parseHotkey,
} from '@/lib/keymatch'
import { usePresetGroup, type PresetGroupConfig } from './usePresetGroup'
import { loadMonaco, type MonacoModule } from './monaco-env'
import { cn } from '@/lib/utils'
import { FileDownIcon, SearchIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useI18n } from '@/i18n'

const promptsDir = 'prompts'
const presetFilesDir = 'pages/quick-prompt-in-any-program/md'
const presetDir = (n: number) => `pages/quick-prompt-in-any-program/md${n}`
const ALL_MD_FILENAME = 'all.md'
const MAIN_PROMPT_FILE = `${promptsDir}/main-prompt.md`

// 固定目录模式下 all.md 的解析路径（BQ21-FIX）：目录为空/空白 → 数据根 all.md（相对）；
// 相对目录 → 数据根内 <dir>/all.md；绝对目录 → 原样外部 <dir>/all.md（power user）。
// 旧逻辑 `${fixedPromptDirPath}/${ALL_MD_FILENAME}` 在空值时拼出 `/all.md`（POSIX 前导
// 斜杠 = 文件系统根，paths.ts isAbsolute=true 越界），此处杜绝该危险值。
const fixedDirAllMdPath = (dirPath: string | undefined): string => {
  const trimmed = (dirPath ?? '').trim()
  return trimmed ? `${trimmed}/${ALL_MD_FILENAME}` : ALL_MD_FILENAME
}

// ---- Codex clipboard helpers (pure text, byte-identical to the Vue version) ----
// 将剪贴板文本兼容 codex / Codex clipboard compat
function makeClipboardTextCodexCompatible(text: string, mode: 'backslash_n' | 'space', spaceCount = 2): string {
  const normalizedSpaceCount = Number.isFinite(spaceCount) ? Math.max(1, Math.min(100, Math.floor(spaceCount))) : 2
  const suffix = mode === 'space' ? ' '.repeat(normalizedSpaceCount) : '\\n'
  const normalizedText = (text ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  return normalizedText
    .split('\n')
    .map(line => (line.length > 0 ? `${line}${suffix}` : line))
    .join('\n')
}

// 将中文单、双引号替换为英文单、双引号 / Replace Chinese quotes with English quotes
function replaceChineseQuotesWithEnglishQuotes(text: string): string {
  return text
    .replace(/[‘’‚‛＇]/g, "'")
    .replace(/[“”„‟＂]/g, '"')
    .replace(/[「」『』]/g, '"')
}

// ---- monaco base options (shared VSCode-style config) ----
// 两个编辑器共用的 VSCode 风格配置
function monacoBaseOptions(s: AppState, value: string): monacoNs.editor.IStandaloneEditorConstructionOptions {
  const lineNumbers = s.quickPromptMonacoShowLineNumbers
  return {
    value: value ?? '',
    language: 'markdown',
    theme: s.quickPromptMonacoTheme === 'dark' ? 'xdx-dark-modern' : 'xdx-light-modern',
    automaticLayout: true,
    wordWrap: 'on',
    minimap: { enabled: false },
    scrollBeyondLastLine: false,
    fontSize: 14,
    lineNumbers: lineNumbers ? 'on' : 'off',
    lineNumbersMinChars: lineNumbers ? 5 : 0,
    lineDecorationsWidth: lineNumbers ? 10 : 0,
    glyphMargin: false,
    folding: false,
    renderLineHighlight: 'none',
    quickSuggestions: false,
    suggestOnTriggerCharacters: false,
    overviewRulerBorder: false,
    overviewRulerLanes: 0,
    hideCursorInOverviewRuler: true,
    unicodeHighlight: { ambiguousCharacters: false, invisibleCharacters: false, nonBasicASCII: false },
    padding: { top: 10, bottom: 10 },
    scrollbar: { vertical: 'hidden', horizontal: 'hidden', useShadows: false, handleMouseWheel: true, alwaysConsumeMouseWheel: false },
  }
}

// Preset store-field / config-key mapping per group.
// 每组预设对应的 store 字段名与配置键（预设1 沿用旧键名以向后兼容）
const PRESET_KEYS: Record<number, Omit<PresetGroupConfig, 'group' | 'label' | 'filesDir' | 'getMonacoModule' | 'monacoBaseOptions'>> = {
  1: {
    enabledKey: 'isPresetPromptEnabled',
    promptKey: 'presetPrompt',
    activeKey: 'activePresetIndex',
    countKey: 'presetCount',
    favoritesKey: 'presetFavorites',
    configActiveKey: 'activePresetIndex',
    configCountKey: 'presetCount',
    configFavoritesKey: 'presetFavorites',
  },
  2: {
    enabledKey: 'isPreset2PromptEnabled',
    promptKey: 'preset2Prompt',
    activeKey: 'activePreset2Index',
    countKey: 'preset2Count',
    favoritesKey: 'preset2Favorites',
    configActiveKey: 'activePreset2Index',
    configCountKey: 'preset2Count',
    configFavoritesKey: 'preset2Favorites',
  },
  3: {
    enabledKey: 'isPreset3PromptEnabled',
    promptKey: 'preset3Prompt',
    activeKey: 'activePreset3Index',
    countKey: 'preset3Count',
    favoritesKey: 'preset3Favorites',
    configActiveKey: 'activePreset3Index',
    configCountKey: 'preset3Count',
    configFavoritesKey: 'preset3Favorites',
  },
  4: {
    enabledKey: 'isPreset4PromptEnabled',
    promptKey: 'preset4Prompt',
    activeKey: 'activePreset4Index',
    countKey: 'preset4Count',
    favoritesKey: 'preset4Favorites',
    configActiveKey: 'activePreset4Index',
    configCountKey: 'preset4Count',
    configFavoritesKey: 'preset4Favorites',
  },
  5: {
    enabledKey: 'isPreset5PromptEnabled',
    promptKey: 'preset5Prompt',
    activeKey: 'activePreset5Index',
    countKey: 'preset5Count',
    favoritesKey: 'preset5Favorites',
    configActiveKey: 'activePreset5Index',
    configCountKey: 'preset5Count',
    configFavoritesKey: 'preset5Favorites',
  },
  6: {
    enabledKey: 'isPreset6PromptEnabled',
    promptKey: 'preset6Prompt',
    activeKey: 'activePreset6Index',
    countKey: 'preset6Count',
    favoritesKey: 'preset6Favorites',
    configActiveKey: 'activePreset6Index',
    configCountKey: 'preset6Count',
    configFavoritesKey: 'preset6Favorites',
  },
}

const presetFiles = (n: number) => (n === 1 ? presetFilesDir : presetDir(n))

interface PresetGroupViewProps {
  n: number
  monacoModule: MonacoModule | null
  s: AppState
  order: number[]
  onMove: (n: number, dir: -1 | 1) => void
}

function PresetGroupView({ n, monacoModule, s, order, onMove }: PresetGroupViewProps) {
  const { tf } = useI18n()
  const presetLabelN = tf('quick.presetLabel', { index: n })
  const keys = PRESET_KEYS[n]
  const handle = usePresetGroup({
    group: n,
    label: presetLabelN,
    filesDir: presetFiles(n),
    ...keys,
    getMonacoModule: () => monacoModule,
    monacoBaseOptions: v => monacoBaseOptions(app.getState(), v),
  } as PresetGroupConfig)

  const presetPromptHeight = s.quickPromptPresetPromptHeight
  const presetButtonsRowHeight = s.quickPromptPresetButtonsRowHeight
  const orderIndex = order.indexOf(n)
  const canMoveUp = orderIndex > 0
  const canMoveDown = orderIndex >= 0 && orderIndex < order.length - 1

  // Mount the editor once monaco is ready and the group is enabled.
  // monaco 就绪且启用后挂载编辑器
  useEffect(() => {
    if (monacoModule && handle.enabled) handle.mount()
  }, [monacoModule, handle.enabled])

  // BQ29-3: when the preset-height setting resizes the container div,
  // re-layout the monaco editor so it fills the new height.
  useEffect(() => {
    const el = handle.containerRef.current
    if (!el) return
    const ro = new ResizeObserver(() => handle.layout())
    ro.observe(el)
    return () => ro.disconnect()
  }, [handle.enabled])

  // Context menu rendered at document level.
  const contextMenu = handle.contextMenu
  useEffect(() => {
    const closeAll = () => handle.closePresetContextMenu()
    document.addEventListener('click', closeAll)
    return () => document.removeEventListener('click', closeAll)
  })

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
        <Label className="flex items-center gap-2 text-xs">
          <Checkbox
            checked={handle.enabled}
            onCheckedChange={(v) => {
              const next = v === true
              app.set({ [keys.enabledKey]: next } as Partial<AppState>)
              if (next && monacoModule) handle.mount()
            }}
          />
          {tf('quick.enablePreset', { label: presetLabelN })}
        </Label>
        <Button variant="outline" size="xs" title={tf('quick.addPreset', { index: n })} onClick={() => void handle.addPreset()}>
          +
        </Button>
        <Button
          variant="outline"
          size="xs"
          title={tf('quick.removePreset', { index: n })}
          disabled={handle.count <= 0}
          onClick={() => void handle.removePreset()}
        >
          −
        </Button>
        <Button variant="outline" size="xs" title={tf('quick.movePresetUp', { label: presetLabelN })} disabled={!canMoveUp} onClick={() => onMove(n, -1)}>
          ↑
        </Button>
        <Button variant="outline" size="xs" title={tf('quick.movePresetDown', { label: presetLabelN })} disabled={!canMoveDown} onClick={() => onMove(n, 1)}>
          ↓
        </Button>
      </div>

      {handle.enabled && (
        <>
          <div
            ref={handle.containerRef}
            className="monaco-prompt-editor w-full"
            style={{ height: `${presetPromptHeight}px` }}
          />
          {/* BQ26-5: more breathing room above/below the number-button row. */}
          <div
            className="my-2.5 flex flex-wrap gap-[3px] overflow-y-auto"
            style={{ maxHeight: `${presetButtonsRowHeight}px` }}
            ref={handle.buttonsRowRef}
          >
            {Array.from({ length: handle.count }, (_, i) => i + 1).map(num => (
              <button
                key={num}
                type="button"
                className={cn(
                  'relative flex h-5 w-5 items-center justify-center rounded border text-[10px] leading-none',
                  handle.activeIndex === num
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border hover:border-primary hover:text-primary',
                )}
                onClick={() => void handle.loadPresetFile(num)}
                onDoubleClick={(e) => {
                  e.preventDefault()
                  handle.toggleFavorite(num)
                }}
                onContextMenu={(e) => {
                  e.preventDefault()
                  handle.openPresetContextMenu(e, num)
                }}
              >
                <span>{num}</span>
                {handle.favorites.includes(num) && (
                  // BQ26-3: the favorite star sits INSIDE the button's top-right
                  // corner (was outside at -right/-top) and is smaller (7px→5px).
                  <span className="absolute right-px top-px text-[5px] leading-none" aria-hidden>
                    ⭐
                  </span>
                )}
              </button>
            ))}
          </div>
          {contextMenu.visible && (
            <div
              className="fixed z-50 min-w-[140px] rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
              style={{ left: contextMenu.x, top: contextMenu.y }}
              onClick={e => e.stopPropagation()}
            >
              <div
                className="cursor-pointer rounded-sm px-2.5 py-1.5 text-xs text-destructive hover:bg-muted"
                onClick={() => void handle.confirmDeletePreset()}
              >
                {tf('quick.deletePreset', { group: n, index: contextMenu.index })}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}

export default function QuickPromptPage() {
  const s = useAppStore()
  const { t, tf } = useI18n()
  const monacoModuleRef = useRef<MonacoModule | null>(null)
  const [, forceRender] = useState(0)
  const monacoContainerRef = useRef<HTMLDivElement | null>(null)
  const mainEditorRef = useRef<monacoNs.editor.IStandaloneCodeEditor | null>(null)
  const suppressModelToStateSync = useRef(false)
  const suppressStateToModelSync = useRef(false)

  // history panel
  const [historyHoverOpen, setHistoryHoverOpen] = useState(false)
  const historyHoverHideTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [historySearchKeyword, setHistorySearchKeyword] = useState('')
  const [selectedHistoryIndex, setSelectedHistoryIndex] = useState(-1)
  const [selectedHistoryItemId, setSelectedHistoryItemId] = useState<number | null>(null)
  const [selectedHistoryItem, setSelectedHistoryItem] = useState('')
  const [showHistoryItemEditor, setShowHistoryItemEditor] = useState(false)
  const historyListContainerRef = useRef<HTMLDivElement | null>(null)

  // BQ25-3: the "输入文件夹绝对路径 / 仅显示文件夹名称" UI was removed; keep
  // only the selected-folder state (drives `mainPromptReadonly` + the mount
  // select-folder restore). `newFolderPath` is now always empty.
  const [newFolderPath] = useState('')
  const [selectedFolderPath, setSelectedFolderPath] = useState<string | null>(null)

  // main prompt autosave
  const lastSavedContent = useRef('')
  const hasUnsavedChanges = useRef(false)
  const autoSaveTimer = useRef<ReturnType<typeof setInterval> | null>(null)

  const isHistoryVisible = s.quickPromptHistoryPanelVisible
  const historyFloating = !isHistoryVisible && historyHoverOpen
  const historyPanelShown = isHistoryVisible || historyHoverOpen
  const swap = s.quickPromptEnterCtrlEnterSwap
  // BQ24: 工具条按钮显示按平台格式化（mac ⌘⌥⇧⌃ 符号 / win Ctrl+Alt+Shift）
  const isMacEnv = isMacOS()
  const submitKeyLabel = formatHotkeyDisplay(swap ? s.editorCopyKey : s.editorSubmitKey, isMacEnv)
  const copyKeyLabel = formatHotkeyDisplay(swap ? s.editorSubmitKey : s.editorCopyKey, isMacEnv)
  const linebreakKeyLabel = formatHotkeyDisplay(s.editorLinebreakKey, isMacEnv)
  // BQ25-3: folder UI removed → `newFolderPath` is always '' and the readonly
  // gate reduces to (not fixed-dir mode) AND no folder selected.
  const mainPromptReadonly = !s.fixedPromptDirEnabled && !selectedFolderPath

  // ---- fixed-dir in-memory entries + parse ----
  const fixedPromptEntriesRef = useRef<{ ts: string; content: string }[]>([])
  const parseAllMd = (raw: string) => {
    const entries: { ts: string; content: string }[] = []
    const regex = /---(\d{8}_\d{6})_head---\n([\s\S]*?)\n---\d{8}_\d{6}_end---/g
    let match: RegExpExecArray | null
    while ((match = regex.exec(raw)) !== null) {
      entries.push({ ts: match[1], content: match[2] })
    }
    return entries
  }
  const formatTsForDisplay = (ts: string): string => {
    const m = ts.match(/^(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})$/)
    if (!m) return ts
    return `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:${m[6]}`
  }

  const getHistoryItemDisplayText = (content: string): string => {
    if (s.fixedPromptDirEnabled) return formatTsForDisplay(content)
    return content.length > 100 ? content.substring(0, 100) + '...' : content
  }

  // ---- history filtering / pagination ----
  const history = s.history
  const historyAllItems = s.historyAllItems
  const historyTotalCount = historyAllItems.length
  const historyLoadedCount = history.length
  const hasMoreHistory = historyLoadedCount < historyTotalCount
  const loadMoreItems = useCallback(() => {
    app.set(() => {
      const st = app.getState()
      const currentCount = st.history.length
      const allItems = st.historyAllItems
      if (currentCount >= allItems.length) return {}
      const pageSize = st.quickPromptHistoryPageSize
      const nextSlice = allItems.slice(currentCount, currentCount + pageSize)
      const newItems = nextSlice.map((content, index) => ({ id: Date.now() + currentCount + index, content }))
      return { history: [...st.history, ...newItems] }
    })
  }, [])

  const normalizedKeyword = historySearchKeyword.trim().toLowerCase()
  const filteredHistoryItems = useMemo(() => {
    if (!normalizedKeyword) return history
    if (!s.fixedPromptDirEnabled) return history.filter(item => item.content.toLowerCase().includes(normalizedKeyword))
    const entries = fixedPromptEntriesRef.current
    return history.filter((item) => {
      const ts = item.content
      const entry = entries.find(e => e.ts === ts)
      if (!entry) return ts.toLowerCase().includes(normalizedKeyword)
      return entry.ts.toLowerCase().includes(normalizedKeyword) || entry.content.toLowerCase().includes(normalizedKeyword)
    })
  }, [normalizedKeyword, history, s.fixedPromptDirEnabled])

  const scrollHistoryItemIntoView = (index: number) => {
    if (index < 0) return
    const listContainer = historyListContainerRef.current
    if (!listContainer) return
    listContainer.querySelector<HTMLElement>(`[data-history-index="${index}"]`)?.scrollIntoView({ block: 'nearest' })
  }

  const setHistorySelectionByIndex = useCallback(
    (index: number) => {
      const items = filteredHistoryItems
      if (!items.length) {
        setSelectedHistoryIndex(-1)
        setSelectedHistoryItemId(null)
        return
      }
      const normalizedIndex = Math.max(0, Math.min(index, items.length - 1))
      setSelectedHistoryIndex(normalizedIndex)
      setSelectedHistoryItemId(items[normalizedIndex].id)
      requestAnimationFrame(() => scrollHistoryItemIntoView(normalizedIndex))
    },
    [filteredHistoryItems],
  )

  const focusHistoryListContainer = () => {
    historyListContainerRef.current?.focus()
    if (selectedHistoryIndex < 0 && filteredHistoryItems.length > 0) setHistorySelectionByIndex(0)
  }

  const handleHistoryListArrow = (offset: number) => {
    if (!filteredHistoryItems.length) return
    if (selectedHistoryIndex < 0) {
      const fallbackIndex = offset > 0 ? 0 : filteredHistoryItems.length - 1
      setHistorySelectionByIndex(fallbackIndex)
      const firstSelectedItem = filteredHistoryItems[filteredHistoryItems.length - 1]
      if (firstSelectedItem) void copyHistoryItem(firstSelectedItem.content)
      return
    }
    setHistorySelectionByIndex(selectedHistoryIndex + offset)
    const selectedItem = filteredHistoryItems[selectedHistoryIndex]
    if (selectedItem) void copyHistoryItem(selectedItem.content)
  }

  // Keep selection in sync when the filtered list changes.
  useEffect(() => {
    if (!filteredHistoryItems.length) {
      setSelectedHistoryIndex(-1)
      setSelectedHistoryItemId(null)
      return
    }
    const matchedIndex =
      selectedHistoryItemId == null ? -1 : filteredHistoryItems.findIndex(item => item.id === selectedHistoryItemId)
    if (matchedIndex >= 0) {
      setSelectedHistoryIndex(matchedIndex)
      requestAnimationFrame(() => scrollHistoryItemIntoView(matchedIndex))
      return
    }
    setHistorySelectionByIndex(0)
  }, [filteredHistoryItems])

  // ---- history hover helpers ----
  const historyHoverCancelHide = () => {
    if (historyHoverHideTimer.current) {
      clearTimeout(historyHoverHideTimer.current)
      historyHoverHideTimer.current = null
    }
  }
  const historyHoverShow = () => {
    historyHoverCancelHide()
    setHistoryHoverOpen(true)
  }
  const historyHoverScheduleHide = () => {
    if (isHistoryVisible) return
    historyHoverCancelHide()
    historyHoverHideTimer.current = setTimeout(() => {
      setHistoryHoverOpen(false)
      historyHoverHideTimer.current = null
    }, s.sidebarHideDelayMs)
  }
  const hideFloatingHistoryIfOnClick = () => {
    if (historyFloating && s.sidebarHideOnClick) {
      historyHoverCancelHide()
      setHistoryHoverOpen(false)
    }
  }
  useEffect(() => {
    if (isHistoryVisible) {
      historyHoverCancelHide()
      setHistoryHoverOpen(false)
    }
  }, [isHistoryVisible])
  useEffect(() => {
    return () => historyHoverCancelHide()
  }, [])

  // ---- prompt dir history load ----
  const loadPromptHistoryFromPromptsDir = useCallback(async () => {
    const st = app.getState()
    if (st.fixedPromptDirEnabled) {
      const allMdPath = fixedDirAllMdPath(st.fixedPromptDirPath)
      const raw = await host.readFile(allMdPath)
      fixedPromptEntriesRef.current = raw ? parseAllMd(raw).reverse() : []
      app.set({ historyAllItems: fixedPromptEntriesRef.current.map(e => e.ts) })
      // recompute paged history from the all-items
      app.set((prev) => {
        const items = prev.historyAllItems.slice(0, prev.quickPromptHistoryPageSize)
        return {
          history: items.map((content, index) => ({ id: Date.now() + index, content })),
        }
      })
      return
    }
    fixedPromptEntriesRef.current = []
    const files = await host.getFilesInDirectory(promptsDir)
    files.sort((a, b) => {
      const numA = parseInt(a.match(/(\d+)\.md$/)?.[1] || '0', 10)
      const numB = parseInt(b.match(/(\d+)\.md$/)?.[1] || '0', 10)
      return numB - numA
    })
    const historyItems: string[] = []
    const BATCH_SIZE = 10
    for (let i = 0; i < files.length; i += BATCH_SIZE) {
      const batch = files.slice(i, i + BATCH_SIZE)
      const contents = await Promise.all(batch.map(file => host.readFile(file)))
      for (const content of contents) {
        if (content) {
          const items = content
            .split('```plaintext')
            .slice(1)
            .map(item => item.split('```')[0].trim())
            .filter(Boolean)
          historyItems.push(...items)
        }
      }
    }
    app.set({
      historyAllItems: historyItems,
      history: historyItems.slice(0, st.quickPromptHistoryPageSize).map((content, index) => ({ id: Date.now() + index, content })),
    })
  }, [])

  // ---- copy a history item into the main editor ----
  const copyHistoryItem = useCallback((text: string) => {
    const st = app.getState()
    if (st.fixedPromptDirEnabled) {
      const entry = fixedPromptEntriesRef.current.find(e => e.ts === text)
      if (entry) app.set({ newContent: entry.content })
      return
    }
    app.set({ newContent: text })
  }, [])

  const onHistoryItemClick = useCallback(
    async (text: string, index: number) => {
      setHistorySelectionByIndex(index)
      await copyHistoryItem(text)
      hideFloatingHistoryIfOnClick()
    },
    [setHistorySelectionByIndex, copyHistoryItem],
  )

  // ---- config persistence (subset touched by the quick-prompt page) ----
  const saveConfig = useCallback(async () => {
    const st = app.getState()
    const config = await host.getConfig()
    config.historyPanelWidth = st.quickPromptHistoryPanelWidth
    config.isPresetPromptEnabled = st.isPresetPromptEnabled
    config.isPreset2PromptEnabled = st.isPreset2PromptEnabled
    config.isPreset3PromptEnabled = st.isPreset3PromptEnabled
    config.isPreset4PromptEnabled = st.isPreset4PromptEnabled
    config.isPreset5PromptEnabled = st.isPreset5PromptEnabled
    config.isPreset6PromptEnabled = st.isPreset6PromptEnabled
    config.quickPromptHistoryPanelVisible = st.quickPromptHistoryPanelVisible
    config.quickPromptPresetPromptHeight = st.quickPromptPresetPromptHeight
    config.quickPromptPresetButtonsRowHeight = st.quickPromptPresetButtonsRowHeight
    config.showFolderNameOnly = st.showFolderNameOnly
    config.folderPaths = st.folderPaths.map(p => p.path)
    config.selectedFolderPath = selectedFolderPath
    await host.setConfig(config)
  }, [selectedFolderPath])

  useEffect(() => {
    void saveConfig()
  }, [
    s.isPresetPromptEnabled,
    s.isPreset2PromptEnabled,
    s.isPreset3PromptEnabled,
    s.isPreset4PromptEnabled,
    s.isPreset5PromptEnabled,
    s.isPreset6PromptEnabled,
    s.quickPromptHistoryPanelVisible,
    s.quickPromptPresetPromptHeight,
    s.quickPromptPresetButtonsRowHeight,
    s.showFolderNameOnly,
    s.folderPaths,
    selectedFolderPath,
    saveConfig,
  ])

  // BQ25-3: addFolderPath / removeFolderPath removed with the folder-input UI.
  const selectFolderPath = useCallback(
    async (path: string) => {
      if (newFolderPath.trim()) return
      const pathExists = await host.checkDirectoryExists(path)
      if (!pathExists) {
        const st = app.getState()
        const folderToRemove = st.folderPaths.find(p => p.path === path)
        if (folderToRemove) {
          app.set(prev => ({ folderPaths: prev.folderPaths.filter(p => p.id !== folderToRemove.id) }))
        }
        if (selectedFolderPath === path) setSelectedFolderPath(null)
        return
      }
      setSelectedFolderPath(path)
      await loadPromptHistoryFromPromptsDir()
    },
    [newFolderPath, selectedFolderPath, loadPromptHistoryFromPromptsDir],
  )

  // ---- submit（BQ23-2：编辑器快捷键全部由 config 驱动，mode 分流） ----
  const handleEnter = useCallback(
    async (mode: 'submit' | 'copy' | 'newfile') => {
      const st = app.getState()
      const contentToSave = st.newContent
      const isMainEmpty = !contentToSave.trim()

      if (!isMainEmpty) {
        if (st.fixedPromptDirEnabled) {
          const now = new Date()
          const pad2 = (n: number) => String(n).padStart(2, '0')
          const ts = `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}_${pad2(now.getHours())}${pad2(now.getMinutes())}${pad2(now.getSeconds())}`
          const block = `\n---${ts}_head---\n${contentToSave}\n---${ts}_end---`
          const allMdPath = fixedDirAllMdPath(st.fixedPromptDirPath)
          const existing = (await host.readFile(allMdPath)) || ''
          await host.writeFile(allMdPath, existing + block)
          fixedPromptEntriesRef.current = [{ ts, content: contentToSave }, ...fixedPromptEntriesRef.current]
          await loadPromptHistoryFromPromptsDir()
        } else {
          const formattedContent = `\`\`\`plaintext\n${contentToSave}\n\`\`\``
          const shouldCreateNewFile = mode === 'newfile'
          if (shouldCreateNewFile) {
            const nextFilename = await host.getNextFilename(promptsDir)
            if (nextFilename) await host.writeFile(nextFilename, formattedContent)
          } else {
            const latestFilename = await host.getLatestFilename(promptsDir)
            if (latestFilename) {
              const existingContent = (await host.readFile(latestFilename)) || ''
              const newFileContent = formattedContent + (existingContent ? `\n${existingContent}` : '')
              await host.writeFile(latestFilename, newFileContent)
            }
          }
          await loadPromptHistoryFromPromptsDir()
        }
      }

      // Build combined text. / 组合文本（copy 模式不带预设正文）
      let combinedText = ''
      const parts: string[] = []
      if (mode !== 'copy') {
        if (st.isPresetPromptEnabled && st.presetPrompt) parts.push(st.presetPrompt)
        if (st.isPreset2PromptEnabled && st.preset2Prompt) parts.push(st.preset2Prompt)
        if (st.isPreset3PromptEnabled && st.preset3Prompt) parts.push(st.preset3Prompt)
        if (st.isPreset4PromptEnabled && st.preset4Prompt) parts.push(st.preset4Prompt)
        if (st.isPreset5PromptEnabled && st.preset5Prompt) parts.push(st.preset5Prompt)
        if (st.isPreset6PromptEnabled && st.preset6Prompt) parts.push(st.preset6Prompt)
      }
      parts.push(st.newContent)
      combinedText = parts.join('\n')

      if (st.codexClipboardCompatEnabled) {
        if (st.codexClipboardCompatReplaceCnQuotesEnabled) {
          combinedText = replaceChineseQuotesWithEnglishQuotes(combinedText)
        }
        const lineSuffixMode = st.codexClipboardCompatLineSuffixMode
        const spaceCount = st.codexClipboardCompatSpaceCount
        combinedText = makeClipboardTextCodexCompatible(combinedText, lineSuffixMode, spaceCount)
      }

      app.set({ newContent: '' })
      if (!combinedText.trim()) {
        await host.hideWindow()
        return
      }

      await host.copyToClipboard(combinedText, { plainTextOnly: st.quickPromptPlainTextCopyEnabled })
      await host.ensureAccessibilityForPaste().catch(() => true)
      host.armTriggerClick('enter-hide')
      await host.hideWindow()
    },
    [loadPromptHistoryFromPromptsDir],
  )

  const triggerEnter = useCallback(async () => {
    await handleEnter('submit')
  }, [handleEnter])

  const triggerCtrlEnter = useCallback(async () => {
    await handleEnter('copy')
  }, [handleEnter])

  /** 换行（BQ23-2：由 config.editorLinebreakKey 触发的动作）。 */
  const triggerLinebreak = useCallback(() => {
    if (mainPromptReadonlyRef.current) return
    const ed = mainEditorRef.current
    if (!ed) {
      app.set(prev => ({ newContent: `${prev.newContent}\n` }))
      return
    }
    const selection = ed.getSelection()
    if (!selection) {
      app.set(prev => ({ newContent: `${prev.newContent}\n` }))
      return
    }
    ed.executeEdits('linebreak-key', [{ range: selection, text: '\n', forceMoveMarkers: true }])
    ed.focus()
  }, [])

  // ---- main monaco editor ----
  const mainPromptReadonlyRef = useRef(mainPromptReadonly)
  useEffect(() => {
    mainPromptReadonlyRef.current = mainPromptReadonly
  }, [mainPromptReadonly])
  const syncEditorReadonly = useCallback(() => {
    const ed = mainEditorRef.current
    if (ed) ed.updateOptions({ readOnly: mainPromptReadonlyRef.current })
  }, [])

  const syncMonacoLineNumbers = useCallback(() => {
    const st = app.getState()
    const lineNumbers = st.quickPromptMonacoShowLineNumbers
    const opts = {
      lineNumbers: (lineNumbers ? 'on' : 'off') as monacoNs.editor.IEditorOptions['lineNumbers'],
      lineNumbersMinChars: lineNumbers ? 5 : 0,
      lineDecorationsWidth: lineNumbers ? 10 : 0,
    }
    mainEditorRef.current?.updateOptions(opts)
  }, [])

  const syncMonacoTheme = useCallback(() => {
    const st = app.getState()
    const monaco = monacoModuleRef.current
    if (!monaco) return
    monaco.editor.setTheme(st.quickPromptMonacoTheme === 'dark' ? 'xdx-dark-modern' : 'xdx-light-modern')
  }, [])

  const focusMainPromptEditor = useCallback(() => {
    const ed = mainEditorRef.current
    if (!ed) return
    ed.layout?.()
    ed.focus()
  }, [])

  // mount the main editor once monaco loads
  useEffect(() => {
    let disposed = false
    void loadMonaco().then((monaco) => {
      if (disposed) return
      monacoModuleRef.current = monaco
      if (monacoContainerRef.current && !mainEditorRef.current) {
        const st = app.getState()
        const ed = monaco.editor.create(monacoContainerRef.current, monacoBaseOptions(st, st.newContent))
        mainEditorRef.current = ed
        ed.onKeyDown((e) => {
          // BQ24: 编辑器快捷键由 config 驱动（react-hotkeys-hook 框架格式，settings 页按键捕获录入）。
          // monaco 事件有 e.code + 修饰键布尔，matchHotkey 主键 + 修饰键精确匹配（mod 按平台解析）。
          const st = app.getState()
          const isMac = isMacOS()
          const swp = st.quickPromptEnterCtrlEnterSwap
          // swap 选项只交换 提交/复制 两个键的角色（保留旧行为；键本身都可自定义）
          const submitKey = parseHotkey(swp ? st.editorCopyKey : st.editorSubmitKey)
          const copyKey = parseHotkey(swp ? st.editorSubmitKey : st.editorCopyKey)
          const newFileKey = parseHotkey(st.editorNewFileKey)
          const linebreakKey = parseHotkey(st.editorLinebreakKey)
          if (newFileKey && matchHotkey(newFileKey, e, isMac)) {
            e.preventDefault()
            e.stopPropagation()
            void handleEnter('newfile')
            return
          }
          if (linebreakKey && matchHotkey(linebreakKey, e, isMac)) {
            e.preventDefault()
            e.stopPropagation()
            triggerLinebreak()
            return
          }
          if (submitKey && matchHotkey(submitKey, e, isMac)) {
            e.preventDefault()
            e.stopPropagation()
            void handleEnter('submit')
            return
          }
          if (copyKey && matchHotkey(copyKey, e, isMac)) {
            e.preventDefault()
            e.stopPropagation()
            void handleEnter('copy')
          }
        })
        ed.onDidChangeModelContent(() => {
          const cur = mainEditorRef.current
          if (!cur || suppressModelToStateSync.current) return
          suppressStateToModelSync.current = true
          app.set({ newContent: cur.getValue() })
          suppressStateToModelSync.current = false
        })
      }
      // preset editors mount via their own components (monacoModule state)
      forceRender(n => n + 1)
      syncEditorReadonly()
      syncMonacoTheme()
      syncMonacoLineNumbers()
    })
    return () => {
      disposed = true
    }
  }, [triggerEnter, triggerCtrlEnter, syncEditorReadonly, syncMonacoTheme, syncMonacoLineNumbers])

  // sync main editor content from store (e.g. loadMainPrompt)
  useEffect(() => {
    const ed = mainEditorRef.current
    if (!ed || suppressStateToModelSync.current) return
    const nextValue = s.newContent ?? ''
    if (ed.getValue() === nextValue) return
    suppressModelToStateSync.current = true
    ed.setValue(nextValue)
    suppressModelToStateSync.current = false
  }, [s.newContent])

  useEffect(() => {
    syncEditorReadonly()
  }, [s.fixedPromptDirEnabled, selectedFolderPath, newFolderPath, syncEditorReadonly])

  useEffect(() => {
    syncMonacoLineNumbers()
    syncMonacoTheme()
  }, [s.quickPromptMonacoShowLineNumbers, s.quickPromptMonacoTheme, syncMonacoLineNumbers, syncMonacoTheme])

  useEffect(() => {
    if (s.quickPromptMainFocusRequestId > 0) focusMainPromptEditor()
  }, [s.quickPromptMainFocusRequestId, focusMainPromptEditor])

  // ---- main prompt autosave + Ctrl/Cmd+S + preset load-on-mount ----
  const saveMainPrompt = useCallback(async (showNotification = false) => {
    try {
      if (!hasUnsavedChanges.current) return
      const st = app.getState()
      await host.writeFile(MAIN_PROMPT_FILE, st.newContent)
      lastSavedContent.current = st.newContent
      hasUnsavedChanges.current = false
      if (showNotification && st.showMainPromptAutoSaveNotification) {
        // small notification via console (element-plus notifications removed)
        log.log(t('quick.autosavedLog'))
      }
    } catch (error) {
      log.error('Failed to save main prompt:', error)
    }
  }, [t])

  const loadMainPrompt = useCallback(async () => {
    try {
      const content = await host.readFile(MAIN_PROMPT_FILE)
      app.set({ newContent: content ?? '' })
      lastSavedContent.current = content ?? ''
      hasUnsavedChanges.current = false
    } catch (error) {
      log.error('Failed to load main prompt:', error)
    }
  }, [])

  // detect content changes on store newContent updates
  useEffect(() => {
    if (s.newContent !== lastSavedContent.current) hasUnsavedChanges.current = true
  }, [s.newContent])

  // on mount: load config (already done in App), load active presets, folder, autosave timer, Ctrl+S
  useEffect(() => {
    const st = app.getState()
    if (st.fixedPromptDirEnabled) {
      void loadPromptHistoryFromPromptsDir()
    } else {
      void host
        .getConfig()
        .then(c => c as Record<string, unknown>)
        .then((c) => {
          if (typeof c.selectedFolderPath === 'string' && app.getState().folderPaths.some(p => p.path === c.selectedFolderPath)) {
            setSelectedFolderPath(c.selectedFolderPath)
            void selectFolderPath(c.selectedFolderPath)
          } else if (app.getState().folderPaths.length > 0) {
            const first = app.getState().folderPaths[0].path
            setSelectedFolderPath(first)
            void selectFolderPath(first)
          }
        })
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      // BQ24: 保存快捷键由 config.editorSaveKey 驱动（react-hotkeys-hook 框架格式，settings 页按键捕获录入）
      const saveKey = app.getState().editorSaveKey
      if (hotkeyMatches(saveKey, event, isMacOS())) {
        event.preventDefault()
        void saveMainPrompt()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    lastSavedContent.current = st.newContent
    autoSaveTimer.current = setInterval(() => {
      void saveMainPrompt(app.getState().showMainPromptAutoSaveNotification)
    }, 30000)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      if (autoSaveTimer.current) clearInterval(autoSaveTimer.current)
      mainEditorRef.current?.dispose()
      mainEditorRef.current = null
      monacoModuleRef.current = null
    }
  }, [loadPromptHistoryFromPromptsDir, selectFolderPath, saveMainPrompt])

  // Preset groups render in the user-configurable display order (store.presetGroupOrder),
  // normalized to a full 1..6 permutation (valid unique values first, missing appended).
  // 预设组按用户可自定义的显示顺序渲染，规整为完整的 1..6 排列。
  const presetGroups = useMemo(() => {
    const base = s.presetGroupOrder ?? []
    const seen = new Set<number>()
    const valid = base.filter((v): v is number => typeof v === 'number').filter(v => v >= 1 && v <= 6 && !seen.has(v) && seen.add(v))
    for (const n of [1, 2, 3, 4, 5, 6]) if (!seen.has(n)) valid.push(n)
    // BQ27-1: only show groups that are enabled (matches old aekqp behavior).
    // The isPresetXPromptEnabled flag is the gate; the count is just how many
    // preset slots exist WITHIN an enabled group, not whether the group shows.
    const presetEnabled: Record<number, boolean> = {
      1: s.isPresetPromptEnabled, 2: s.isPreset2PromptEnabled, 3: s.isPreset3PromptEnabled,
      4: s.isPreset4PromptEnabled, 5: s.isPreset5PromptEnabled, 6: s.isPreset6PromptEnabled,
    }
    return valid.filter(n => Boolean(presetEnabled[n]))
  }, [
    s.presetGroupOrder, s.isPresetPromptEnabled, s.isPreset2PromptEnabled,
    s.isPreset3PromptEnabled, s.isPreset4PromptEnabled, s.isPreset5PromptEnabled, s.isPreset6PromptEnabled,
  ])

  // Move a preset group up/down in the display order and persist.
  // 上移/下移某个预设组并持久化
  const movePresetGroup = useCallback((n: number, dir: -1 | 1) => {
    const order = [...presetGroups]
    const i = order.indexOf(n)
    const j = i + dir
    if (i < 0 || j < 0 || j >= order.length) return
    ;[order[i], order[j]] = [order[j], order[i]]
    app.set({ presetGroupOrder: order } as Partial<AppState>)
    void (async () => {
      try {
        const config = await host.getConfig()
        config.presetGroupOrder = order
        await host.setConfig(config)
      } catch (err) {
        log.error('[preset-order] failed to persist order:', err)
      }
    })()
  }, [presetGroups])

  return (
    <div
      className="relative flex h-full w-full flex-row overflow-hidden bg-background text-foreground text-[var(--app-font-size,14px)]"
    >
      <div
        className={cn(
          'flex h-full shrink-0 flex-col gap-2 bg-card p-2',
          historyFloating && 'absolute z-30 shadow-lg',
        )}
        style={{ width: s.quickPromptHistoryPanelWidth, display: historyPanelShown ? undefined : 'none' }}
        onMouseEnter={historyHoverCancelHide}
        onMouseLeave={historyHoverScheduleHide}
      >
        {showHistoryItemEditor ? (
          <div className="flex flex-col gap-2">
            <Button variant="ghost" size="xs" onClick={() => setShowHistoryItemEditor(false)}>
              ← Back
            </Button>
            <Textarea value={selectedHistoryItem} onChange={e => setSelectedHistoryItem(e.target.value)} className="flex-1 resize-none" />
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col gap-2">
            <div className="relative">
              <SearchIcon
                className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                aria-label={t('quick.historySearchAria')}
                className="h-6 pl-7 text-xs"
                value={historySearchKeyword}
                onChange={e => setHistorySearchKeyword(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowUp') {
                    e.preventDefault()
                    e.stopPropagation()
                    handleHistoryListArrow(-1)
                  } else if (e.key === 'ArrowDown') {
                    e.preventDefault()
                    e.stopPropagation()
                    handleHistoryListArrow(1)
                  }
                }}
              />
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              <div ref={historyListContainerRef} tabIndex={0} className="outline-none" onMouseDown={focusHistoryListContainer}>
                {filteredHistoryItems.map((item, index) => (
                  <button
                    key={item.id}
                    type="button"
                    data-history-index={index}
                    className={cn(
                      'block w-full cursor-pointer px-2.5 py-2 text-left text-xs',
                      selectedHistoryIndex === index ? 'bg-accent' : 'hover:bg-muted',
                    )}
                    onClick={() => void onHistoryItemClick(item.content, index)}
                  >
                    {getHistoryItemDisplayText(item.content)}
                  </button>
                ))}
                {hasMoreHistory && (
                  <div
                    className="cursor-pointer px-2.5 py-1.5 text-xs text-primary hover:bg-muted"
                    onClick={loadMoreItems}
                  >
                    {tf('quick.loadMore', { loaded: historyLoadedCount, total: historyTotalCount })}
                  </div>
                )}
                {!hasMoreHistory && historyTotalCount > 0 && (
                  <div className="px-2.5 py-1.5 text-[11px] text-muted-foreground">{tf('quick.records', { count: historyTotalCount })}</div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {isHistoryVisible && (
        <div
          className="h-full w-1 shrink-0 cursor-col-resize bg-border/50 transition-colors hover:bg-primary/40"
          onPointerDown={(e) => {
            // BQ27-3: pointer events + setPointerCapture fix the "stuck to
            // mouse" bug (old mousedown/mousemove/mouseup on documentElement
            // lost the mouseup when the divider re-rendered mid-drag).
            e.currentTarget.setPointerCapture(e.pointerId)
            ;(e.currentTarget as HTMLElement).dataset.dragStartX = String(e.clientX)
            ;(e.currentTarget as HTMLElement).dataset.dragStartWidth = String(app.getState().quickPromptHistoryPanelWidth)
          }}
          onPointerMove={(e) => {
            const el = e.currentTarget as HTMLElement
            if (el.dataset.dragStartX === undefined) return
            const startX = Number(el.dataset.dragStartX)
            const startWidth = Number(el.dataset.dragStartWidth)
            const newWidth = startWidth + (e.clientX - startX)
            if (newWidth > 100) app.set({ quickPromptHistoryPanelWidth: newWidth })
          }}
          onPointerUp={(e) => {
            const el = e.currentTarget as HTMLElement
            if (el.dataset.dragStartX === undefined) return
            delete el.dataset.dragStartX
            delete el.dataset.dragStartWidth
            el.releasePointerCapture(e.pointerId)
            void saveConfig()
          }}
          onPointerCancel={(e) => {
            const el = e.currentTarget as HTMLElement
            if (el.dataset.dragStartX !== undefined) {
              delete el.dataset.dragStartX
              delete el.dataset.dragStartWidth
              el.releasePointerCapture(e.pointerId)
            }
          }}
        />
      )}

      <main className={cn('flex min-w-0 flex-1 flex-col gap-2 overflow-hidden p-5', isHistoryVisible && 'border-l border-border')}>
        <div className="flex flex-col gap-2">
          {/* BQ25-3: folder-path input / list removed (no longer surfaced). */}

          {presetGroups.map(n => (
            <PresetGroupView
              key={n}
              n={n}
              monacoModule={monacoModuleRef.current}
              s={s}
              order={presetGroups}
              onMove={movePresetGroup}
            />
          ))}

          {/* BQ30: bottom action row = three glyph buttons (⏎ / ⌘⏎ or Ctrl⏎ / ⇧⏎) + a
               "加载临时保存" icon button, all in one row; each carries a floating Tooltip
               (shadcn Tooltip) with a detailed description, not a native title. */}
          <TooltipProvider delayDuration={200}>
            <div className="flex flex-wrap items-center gap-1.5">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="outline"
                    size="sm"
                    className="shrink-0"
                    onClick={() => void handleEnter(swap ? 'copy' : 'submit')}
                  >
                    ⏎
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  {swap
                    ? tf('quick.tooltipCopyPlain', { hotkey: submitKeyLabel })
                    : tf('quick.tooltipSubmit', { hotkey: submitKeyLabel })}
                </TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="outline"
                    size="sm"
                    className="shrink-0"
                    onClick={() => void handleEnter(swap ? 'submit' : 'copy')}
                  >
                    {isMacEnv ? '⌘⏎' : 'Ctrl⏎'}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  {swap
                    ? tf('quick.tooltipSubmit', { hotkey: copyKeyLabel })
                    : tf('quick.tooltipCopy', { hotkey: copyKeyLabel })}
                </TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="outline"
                    size="sm"
                    className="shrink-0"
                    onClick={triggerLinebreak}
                    disabled={mainPromptReadonly}
                  >
                    ⇧⏎
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{tf('quick.tooltipLinebreak', { hotkey: linebreakKeyLabel })}</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="outline"
                    size="sm"
                    className="shrink-0"
                    onClick={() => void loadMainPrompt()}
                  >
                    <FileDownIcon className="size-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  {t('quick.tooltipLoad')}
                </TooltipContent>
              </Tooltip>
            </div>
          </TooltipProvider>

          <div
            ref={monacoContainerRef}
            className={cn(
              'monaco-prompt-editor min-h-[300px] flex-1',
              mainPromptReadonly && 'opacity-70',
            )}
          />
        </div>
      </main>

      {!isHistoryVisible && (
        <div
          className="absolute inset-y-0 left-0 z-20 w-2 hover:bg-muted-foreground/15"
          onMouseEnter={historyHoverShow}
          onMouseLeave={historyHoverScheduleHide}
        />
      )}
    </div>
  )
}
