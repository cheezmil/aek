// Settings page — BQ21-3 rewrite.
// 设置页重写（BQ21-3）：
//   1) 整页可滚动（外层 h-full overflow-y-auto，globals.css #app overflow:hidden
//      下各路由页自行滚动；旧版根 div 无滚动容器 → 内容超出视口滚不动，修复）；
//   2) 存储节按宿主「基础设置」的路径行惯例重写：数据目录（meta.dataRoot，宿主
//      槽位感知）按宿主 pathStyle 偏好展示缩写/完整两种形式 + 复制按钮（复制
//      恒为绝对路径）；「固定目录」输入改为「相对数据目录或绝对路径」语义
//      （paths.ts resolvePromptPath：相对→数据根内解析，绝对→直通）；
//   3) 全部既有设置项与 saveConfig 全量键位保持 1:1（约 45 键），不丢功能。
import { useEffect, useState } from 'react'
import host, { type QuickPromptMeta } from '@/api/host-api'
import { app, useAppStore, actions, type AppState } from '@/store'
import { formatDisplayPath, parsePathStyle, type PathStyle } from '@/lib/paths'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  RadioGroup,
  RadioGroupItem,
} from '@/components/ui/radio-group'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

const normalizeCodexClipboardSpaceCount = (value: unknown): number => {
  const numericValue = Number(value)
  if (!Number.isFinite(numericValue)) return 2
  return Math.max(1, Math.min(100, Math.floor(numericValue)))
}

export default function SettingsPage() {
  const s = useAppStore()
  const [filePromptPath, setFilePromptPath] = useState('')

  // BQ21-3: host facts (data root / home / platform) + host path-display style.
  // 宿主事实（数据目录等）+ 宿主路径展示风格（aek-home.pathStyle 偏好，缺省 abbreviated）
  const [meta, setMeta] = useState<QuickPromptMeta | null>(null)
  const [pathStyle, setPathStyle] = useState<PathStyle>('abbreviated')
  const [copiedDataRoot, setCopiedDataRoot] = useState(false)

  useEffect(() => {
    let disposed = false
    void host
      .getMeta()
      .then((m) => {
        if (!disposed) setMeta(m)
      })
      .catch(() => {
        /* meta unavailable: the data-row shows the placeholder */
      })
    void host
      .getPreferences()
      .then((prefs) => {
        if (!disposed) setPathStyle(parsePathStyle(prefs['aek-home.pathStyle']))
      })
      .catch(() => {
        /* host defaults */
      })
    return () => {
      disposed = true
    }
  }, [])

  const copyDataRoot = async (): Promise<void> => {
    if (!meta?.dataRoot) return
    // 复制恒为原始绝对路径（宿主 console 路径行惯例）/ copy always the raw absolute path
    try {
      await host.copyToClipboard(meta.dataRoot)
      setCopiedDataRoot(true)
      setTimeout(() => setCopiedDataRoot(false), 1500)
    } catch {
      /* clipboard unavailable */
    }
  }

  // Read the latest config on mount (mirrors the Vue onMounted load).
  useEffect(() => {
    void host.getConfig().then((config) => {
      const patch: Partial<AppState> = {}
      const take = <K extends keyof AppState>(key: K): void => {
        if (config[key] !== undefined) patch[key] = config[key]
      }
      if (config.filePromptPath) setFilePromptPath(config.filePromptPath)
      if (config.isFilePromptEnabled !== undefined) patch.isFilePromptEnabled = config.isFilePromptEnabled
      if (config.shortcut) patch.shortcut = config.shortcut
      if (config.defaultPageOnShow) patch.defaultPageOnShow = config.defaultPageOnShow
      if (config.lastVisitedPage) patch.lastVisitedPage = config.lastVisitedPage
      if (config.isAlwaysOnTop !== undefined) patch.isAlwaysOnTop = config.isAlwaysOnTop
      if (config.autoExtractFolderPath !== undefined) patch.autoExtractFolderPath = config.autoExtractFolderPath
      if (config.showFolderNameOnly !== undefined) patch.showFolderNameOnly = config.showFolderNameOnly
      if (config.fixedPromptDirEnabled !== undefined) patch.fixedPromptDirEnabled = config.fixedPromptDirEnabled
      if (config.fixedPromptDirPath) patch.fixedPromptDirPath = config.fixedPromptDirPath
      take('showMainPromptAutoSaveNotification')
      take('quickPromptPlainTextCopyEnabled')
      if (config.quickPromptEnterCtrlEnterSwap !== undefined) patch.quickPromptEnterCtrlEnterSwap = config.quickPromptEnterCtrlEnterSwap
      if (config.codexClipboardCompatEnabled !== undefined) patch.codexClipboardCompatEnabled = config.codexClipboardCompatEnabled
      if (config.codexClipboardCompatLineSuffixMode) patch.codexClipboardCompatLineSuffixMode = config.codexClipboardCompatLineSuffixMode
      if (config.codexClipboardCompatSpaceCount !== undefined) {
        patch.codexClipboardCompatSpaceCount = normalizeCodexClipboardSpaceCount(config.codexClipboardCompatSpaceCount)
      }
      take('codexClipboardCompatReplaceCnQuotesEnabled')
      if (config.appFontSizePx !== undefined) patch.appFontSizePx = config.appFontSizePx
      if (config.tripleClickIntervalMs !== undefined) patch.tripleClickIntervalMs = config.tripleClickIntervalMs
      if (config.tripleClickPasteToEnterDelayMs !== undefined) patch.tripleClickPasteToEnterDelayMs = config.tripleClickPasteToEnterDelayMs
      take('tripleClickEnterToCtrlEnterDelayMs')
      if (config.tripleClickPasteUseCtrlShiftV !== undefined) patch.tripleClickPasteUseCtrlShiftV = config.tripleClickPasteUseCtrlShiftV
      if (config.tripleClickSkipEnterKey !== undefined) patch.tripleClickSkipEnterKey = config.tripleClickSkipEnterKey
      if (config.tripleClickTimeoutMs !== undefined) patch.tripleClickTimeoutMs = config.tripleClickTimeoutMs
      if (config.quickResizePreset?.width !== undefined) patch.quickResizeWidth = config.quickResizePreset.width
      if (config.quickResizePreset?.height !== undefined) patch.quickResizeHeight = config.quickResizePreset.height
      take('quickPromptMonacoShowLineNumbers')
      if (config.quickPromptMonacoTheme === 'light' || config.quickPromptMonacoTheme === 'dark') patch.quickPromptMonacoTheme = config.quickPromptMonacoTheme
      if (config.quickPromptHistoryPageSize !== undefined) {
        const parsed = Number(config.quickPromptHistoryPageSize)
        if (Number.isFinite(parsed) && parsed >= 10) patch.quickPromptHistoryPageSize = Math.floor(parsed)
      }
      if (config.quickPromptPresetPromptHeight !== undefined) {
        const parsed = Number(config.quickPromptPresetPromptHeight)
        if (Number.isFinite(parsed) && parsed >= 40) patch.quickPromptPresetPromptHeight = Math.floor(parsed)
      }
      if (config.quickPromptPresetButtonsRowHeight !== undefined) {
        const parsed = Number(config.quickPromptPresetButtonsRowHeight)
        if (Number.isFinite(parsed) && parsed >= 20) patch.quickPromptPresetButtonsRowHeight = Math.floor(parsed)
      }
      for (const n of [2, 3, 4, 5, 6]) {
        const anyConfig = config as Record<string, unknown>
        if (typeof anyConfig[`isPreset${n}PromptEnabled`] === 'boolean') {
          ;(patch as Record<string, unknown>)[`isPreset${n}PromptEnabled`] = anyConfig[`isPreset${n}PromptEnabled`]
        }
      }
      if (typeof config.quickPromptHistoryPanelVisible === 'boolean') patch.quickPromptHistoryPanelVisible = config.quickPromptHistoryPanelVisible
      app.set(patch)
    })
  }, [])

  // Persist the full key set (the Vue saveConfig, 1:1).
  const saveConfig = async () => {
    const st = app.getState()
    const config = await host.getConfig()
    config.filePromptPath = filePromptPath
    config.shortcut = st.shortcut
    config.isAlwaysOnTop = st.isAlwaysOnTop
    config.defaultPageOnShow = st.defaultPageOnShow
    config.lastVisitedPage = st.lastVisitedPage
    config.isPresetPromptEnabled = st.isPresetPromptEnabled
    config.isFilePromptEnabled = st.isFilePromptEnabled
    config.fixedPromptDirEnabled = st.fixedPromptDirEnabled
    config.fixedPromptDirPath = st.fixedPromptDirPath
    config.showMainPromptAutoSaveNotification = st.showMainPromptAutoSaveNotification
    config.quickPromptPlainTextCopyEnabled = st.quickPromptPlainTextCopyEnabled
    config.quickPromptEnterCtrlEnterSwap = st.quickPromptEnterCtrlEnterSwap
    config.codexClipboardCompatEnabled = st.codexClipboardCompatEnabled
    config.codexClipboardCompatLineSuffixMode = st.codexClipboardCompatLineSuffixMode
    config.codexClipboardCompatSpaceCount = st.codexClipboardCompatSpaceCount
    config.codexClipboardCompatReplaceCnQuotesEnabled = st.codexClipboardCompatReplaceCnQuotesEnabled
    config.appFontSizePx = st.appFontSizePx
    config.triggerClickCount = st.triggerClickCount
    config.tripleClickIntervalMs = st.tripleClickIntervalMs
    config.tripleClickPasteToEnterDelayMs = st.tripleClickPasteToEnterDelayMs
    config.tripleClickEnterToCtrlEnterDelayMs = st.tripleClickEnterToCtrlEnterDelayMs
    config.tripleClickPasteUseCtrlShiftV = st.tripleClickPasteUseCtrlShiftV
    config.tripleClickSkipEnterKey = st.tripleClickSkipEnterKey
    config.tripleClickTimeoutMs = st.tripleClickTimeoutMs
    config.escBeforePasteEnabled = st.escBeforePasteEnabled
    config.escBeforePasteCount = st.escBeforePasteCount
    config.escIntervalMs = st.escIntervalMs
    config.showTitleText = st.showTitleText
    config.sidebarVisible = st.sidebarVisible
    config.sidebarHoverModeEnabled = st.sidebarHoverModeEnabled
    config.sidebarHideDelayMs = st.sidebarHideDelayMs
    config.sidebarHideOnClick = st.sidebarHideOnClick
    config.autoExtractFolderPath = st.autoExtractFolderPath
    config.showFolderNameOnly = st.showFolderNameOnly
    config.quickResizePreset = { width: st.quickResizeWidth, height: st.quickResizeHeight }
    config.quickPromptMonacoShowLineNumbers = st.quickPromptMonacoShowLineNumbers
    config.quickPromptMonacoTheme = st.quickPromptMonacoTheme
    config.quickPromptPresetPromptHeight = st.quickPromptPresetPromptHeight
    config.quickPromptPresetButtonsRowHeight = st.quickPromptPresetButtonsRowHeight
    config.isPreset2PromptEnabled = st.isPreset2PromptEnabled
    config.isPreset3PromptEnabled = st.isPreset3PromptEnabled
    config.isPreset4PromptEnabled = st.isPreset4PromptEnabled
    config.isPreset5PromptEnabled = st.isPreset5PromptEnabled
    config.isPreset6PromptEnabled = st.isPreset6PromptEnabled
    config.quickPromptHistoryPanelVisible = st.quickPromptHistoryPanelVisible
    config.quickPromptHistoryPageSize = st.quickPromptHistoryPageSize
    await host.setConfig(config)
  }

  // set a store field then persist
  const set = <K extends keyof AppState>(key: K, value: AppState[K]) => {
    app.set({ [key]: value } as Partial<AppState>)
    void saveConfig()
  }

  const setShortcut = (value: string) => {
    actions.setShortcut(value)
    void saveConfig()
  }
  const setAlwaysOnTop = (value: boolean) => {
    actions.setAlwaysOnTop(value)
    void saveConfig()
  }

  const openDevTools = () => {
    console.log('[aek-quick-prompt] openDevTools 在 webui 形态下不可用 / unavailable in webui mode')
  }

  const clickCountLabel = s.triggerClickCount === 1 ? '单击' : s.triggerClickCount === 2 ? '双击' : '三连击'

  const dataRootDisplay = meta ? formatDisplayPath(meta.dataRoot, meta.home, meta.platform, pathStyle) : undefined

  return (
    // BQ21-3 滚动修复：外层滚动容器（#app overflow:hidden，路由页自滚）
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-3xl p-6 pb-10 text-foreground">
        <h2 className="mb-4 text-lg font-semibold">Settings</h2>

        <h3 className="mb-2 text-sm font-semibold">快捷提示词 - 存储</h3>
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Label className="text-xs">数据目录:</Label>
            {meta?.dataRoot ? (
              <>
                <span
                  className="min-w-0 flex-1 break-all font-mono text-xs text-muted-foreground"
                  title={meta.dataRoot}
                >
                  {dataRootDisplay}
                </span>
                <Button variant="outline" size="sm" onClick={() => void copyDataRoot()}>
                  {copiedDataRoot ? '已复制' : '复制'}
                </Button>
              </>
            ) : (
              <span className="text-xs text-muted-foreground">加载中…</span>
            )}
          </div>
          <span className="-mt-2 text-xs text-muted-foreground">
            提示词、历史与配置都存在这个目录里（宿主按当前槽位解析，无需在本页填写）。
          </span>
          <Label className="flex cursor-pointer items-center gap-2 text-xs">
            <Checkbox checked={s.fixedPromptDirEnabled} onCheckedChange={v => set('fixedPromptDirEnabled', v === true)} />
            固定目录模式（所有提示词存到一个目录）
          </Label>
          {s.fixedPromptDirEnabled && (
            <div className="flex flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <Label className="text-xs">固定目录:</Label>
                <Input
                  className="flex-1 min-w-52"
                  value={s.fixedPromptDirPath ?? ''}
                  placeholder="例如：prompts（相对数据目录）或绝对路径"
                  onChange={e => set('fixedPromptDirPath', e.target.value)}
                  onBlur={() => void saveConfig()}
                />
              </div>
              <span className="text-xs text-muted-foreground">
                相对路径解析在数据目录之下（例如 prompts 即 数据目录/prompts）；绝对路径原样使用。
              </span>
            </div>
          )}
          {!s.fixedPromptDirEnabled && (
            <>
              <Label className="flex cursor-pointer items-center gap-2 text-xs">
                <Checkbox checked={s.showFolderNameOnly} onCheckedChange={v => set('showFolderNameOnly', v === true)} />
                显示文件夹名称
              </Label>
              <Label className="flex cursor-pointer items-center gap-2 text-xs">
                <Checkbox checked={s.autoExtractFolderPath} onCheckedChange={v => set('autoExtractFolderPath', v === true)} />
                Auto Extract Folder Path
              </Label>
            </>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Label className="text-xs">历史列表每次加载数量:</Label>
            <Input
              type="number"
              min={10}
              max={5000}
              step={50}
              className="w-24"
              value={s.quickPromptHistoryPageSize}
              onChange={e => set('quickPromptHistoryPageSize', Math.max(10, Math.floor(Number(e.target.value) || 200)))}
            />
            <span className="text-xs text-muted-foreground">每次加载的列表项数量，数量越大可能影响性能</span>
          </div>
        </div>

        <h3 className="mb-2 mt-6 text-sm font-semibold">窗口</h3>
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Label className="text-xs">Global Shortcut:</Label>
            <Input
              className="w-48"
              value={s.shortcut}
              placeholder="e.g., Alt+Shift+G"
              onChange={e => setShortcut(e.target.value)}
              onBlur={() => void saveConfig()}
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Label className="text-xs">显示窗口默认页面:</Label>
            <Select value={s.defaultPageOnShow} onValueChange={value => set('defaultPageOnShow', String(value ?? s.defaultPageOnShow))}>
              <SelectTrigger className="w-56">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__last__">上次打开的最后一个页面</SelectItem>
                <SelectItem value="/llm-translate">翻译</SelectItem>
                <SelectItem value="/">主页</SelectItem>
                <SelectItem value="/settings">设置</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <Label className="flex cursor-pointer items-center gap-2 text-xs">
            <Checkbox checked={s.isAlwaysOnTop} onCheckedChange={v => setAlwaysOnTop(v === true)} />
            Always on Top
          </Label>
          <Label className="flex cursor-pointer items-center gap-2 text-xs">
            <Checkbox checked={s.showTitleText} onCheckedChange={v => set('showTitleText', v === true)} />
            显示标题栏文字
          </Label>
          <div className="flex flex-wrap items-center gap-3">
            <Label className="text-xs">侧边菜单栏显示方式:</Label>
            <RadioGroup value={s.sidebarHoverModeEnabled ? 'hover' : 'click'} onValueChange={value => set('sidebarHoverModeEnabled', value === 'hover')}>
              <Label className="flex cursor-pointer items-center gap-2 text-xs">
                <RadioGroupItem value="click" />
                点击切换
              </Label>
              <Label className="flex cursor-pointer items-center gap-2 text-xs">
                <RadioGroupItem value="hover" />
                悬停自动显示
              </Label>
            </RadioGroup>
          </div>
          {s.sidebarHoverModeEnabled && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <Label className="text-xs">指针离开后延迟隐藏(毫秒):</Label>
                <Input
                  type="number"
                  min={300}
                  max={10000}
                  step={100}
                  className="w-24"
                  value={s.sidebarHideDelayMs}
                  onChange={e => set('sidebarHideDelayMs', Math.max(300, Math.min(10000, Math.round(Number(e.target.value) || 2000))))}
                />
                <span className="text-xs text-muted-foreground">将指针移到标题栏侧边栏图标上即自动展开</span>
              </div>
              <Label className="flex cursor-pointer items-center gap-2 text-xs">
                <Checkbox checked={s.sidebarHideOnClick} onCheckedChange={v => set('sidebarHideOnClick', v === true)} />
                点击图标跳转后立即隐藏
              </Label>
            </>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Label className="text-xs">快速窗口尺寸预设:</Label>
            <Input
              type="number"
              min={200}
              max={4000}
              className="w-24"
              value={s.quickResizeWidth}
              onChange={e => set('quickResizeWidth', Number(e.target.value))}
            />
            <span className="text-xs text-muted-foreground">x</span>
            <Input
              type="number"
              min={200}
              max={4000}
              className="w-24"
              value={s.quickResizeHeight}
              onChange={e => set('quickResizeHeight', Number(e.target.value))}
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Label className="text-xs">软件字体大小(px):</Label>
            <Input
              type="number"
              min={10}
              max={30}
              className="w-20"
              value={s.appFontSizePx}
              onChange={e => set('appFontSizePx', Number(e.target.value))}
            />
          </div>
          <Button variant="outline" size="sm" className="w-fit" onClick={openDevTools}>
            Open DevTools
          </Button>
        </div>

        <h3 className="mb-2 mt-6 text-sm font-semibold">快捷提示词 - 编辑器</h3>
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Label className="text-xs">main-prompt 编辑器主题:</Label>
            <Select value={s.quickPromptMonacoTheme} onValueChange={value => set('quickPromptMonacoTheme', String(value ?? 'light') === 'dark' ? 'dark' : 'light')}>
              <SelectTrigger className="w-40">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="light">Light (modern)</SelectItem>
                <SelectItem value="dark">Dark</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <Label className="flex cursor-pointer items-center gap-2 text-xs">
            <Checkbox checked={s.quickPromptMonacoShowLineNumbers} onCheckedChange={v => set('quickPromptMonacoShowLineNumbers', v === true)} />
            main-prompt 显示行号
          </Label>
          <Label className="flex cursor-pointer items-center gap-2 text-xs">
            <Checkbox checked={s.quickPromptPlainTextCopyEnabled} onCheckedChange={v => set('quickPromptPlainTextCopyEnabled', v === true)} />
            main-prompt 纯文本复制
          </Label>
          <Label className="flex cursor-pointer items-center gap-2 text-xs">
            <Checkbox checked={s.showMainPromptAutoSaveNotification} onCheckedChange={v => set('showMainPromptAutoSaveNotification', v === true)} />
            显示 main-prompt 自动保存提示
          </Label>
          <div className="flex flex-col gap-1">
            <Label className="flex cursor-pointer items-center gap-2 text-xs">
              <Checkbox checked={s.quickPromptEnterCtrlEnterSwap} onCheckedChange={v => set('quickPromptEnterCtrlEnterSwap', v === true)} />
              交换 Enter 和 Ctrl+Enter 行为
            </Label>
            <span className="pl-6 text-xs text-muted-foreground">开启后 Enter 仅复制 main-prompt，Ctrl+Enter 含预设提交</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Label className="text-xs">预设提示词文本框高度(px):</Label>
            <Input
              type="number"
              min={40}
              max={600}
              className="w-24"
              value={s.quickPromptPresetPromptHeight}
              onChange={e => set('quickPromptPresetPromptHeight', Math.max(40, Math.floor(Number(e.target.value) || 140)))}
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Label className="text-xs">预设数字按钮行最大高度(px):</Label>
            <Input
              type="number"
              min={20}
              max={400}
              className="w-24"
              value={s.quickPromptPresetButtonsRowHeight}
              onChange={e => set('quickPromptPresetButtonsRowHeight', Math.max(20, Math.floor(Number(e.target.value) || 120)))}
            />
          </div>
          {([2, 3, 4, 5, 6] as const).map(n => (
            <div key={n} className="flex flex-col gap-1">
              <Label className="flex cursor-pointer items-center gap-2 text-xs">
                <Checkbox
                  checked={s[`isPreset${n}PromptEnabled`] ?? false}
                  onCheckedChange={(v) => {
                    app.set({ [`isPreset${n}PromptEnabled`]: v === true } as Partial<AppState>)
                    void saveConfig()
                  }}
                />
                启用预设提示词{n}
              </Label>
              {n >= 4 && <span className="pl-6 text-xs text-muted-foreground">开启后在快捷提示词页显示，并参与 Enter 提交</span>}
            </div>
          ))}
        </div>

        <h3 className="mb-2 mt-6 text-sm font-semibold">快捷提示词 - 剪贴板兼容</h3>
        <div className="flex flex-col gap-3">
          <Label className="flex cursor-pointer items-center gap-2 text-xs">
            <Checkbox checked={s.codexClipboardCompatEnabled} onCheckedChange={v => set('codexClipboardCompatEnabled', v === true)} />
            将剪贴板文本兼容codex
          </Label>
          {s.codexClipboardCompatEnabled && (
            <>
              <div className="flex flex-wrap items-center gap-3">
                <Label className="text-xs">行尾追加内容:</Label>
                <RadioGroup
                  value={s.codexClipboardCompatLineSuffixMode}
                  onValueChange={value => set('codexClipboardCompatLineSuffixMode', value === 'backslash_n' ? 'backslash_n' : 'space')}
                >
                  <Label className="flex cursor-pointer items-center gap-2 text-xs">
                    <RadioGroupItem value="backslash_n" />
                    \n
                  </Label>
                  <Label className="flex cursor-pointer items-center gap-2 text-xs">
                    <RadioGroupItem value="space" />
                    空格
                  </Label>
                </RadioGroup>
              </div>
              {s.codexClipboardCompatLineSuffixMode === 'space' && (
                <div className="flex flex-wrap items-center gap-2">
                  <Label className="text-xs">空格数量:</Label>
                  <Input
                    type="number"
                    min={1}
                    max={100}
                    step={1}
                    className="w-20"
                    value={s.codexClipboardCompatSpaceCount}
                    onChange={e => set('codexClipboardCompatSpaceCount', normalizeCodexClipboardSpaceCount(e.target.value))}
                  />
                </div>
              )}
              <Label className="flex cursor-pointer items-center gap-2 text-xs">
                <Checkbox checked={s.codexClipboardCompatReplaceCnQuotesEnabled} onCheckedChange={v => set('codexClipboardCompatReplaceCnQuotesEnabled', v === true)} />
                将中文单、双引号全部替换成英文单、双引号
              </Label>
            </>
          )}
        </div>

        <h3 className="mb-2 mt-6 text-sm font-semibold">自动化</h3>
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Label className="text-xs">触发自动化的点击次数:</Label>
            <Select value={s.triggerClickCount} onValueChange={value => set('triggerClickCount', Number(value) === 2 ? 2 : Number(value) === 3 ? 3 : 1)}>
              <SelectTrigger className="w-24">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="1">单击</SelectItem>
                <SelectItem value="2">双击</SelectItem>
                <SelectItem value="3">三连击</SelectItem>
              </SelectContent>
            </Select>
            <span className="text-xs text-muted-foreground">选择鼠标左键点击几次后触发自动化动作</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Label className="text-xs">{clickCountLabel}间隔(ms):</Label>
            <Input
              type="number"
              min={50}
              max={1000}
              className="w-24"
              value={s.tripleClickIntervalMs}
              onChange={e => set('tripleClickIntervalMs', Number(e.target.value))}
            />
            <span className="text-xs text-muted-foreground">
              {s.triggerClickCount === 1 ? '不适用（单击无间隔概念）' : '连续点击的最大时间间隔'}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Label className="text-xs">动作间隔：粘贴→Enter(ms):</Label>
            <Input
              type="number"
              min={0}
              max={2000}
              className="w-24"
              value={s.tripleClickPasteToEnterDelayMs}
              onChange={e => set('tripleClickPasteToEnterDelayMs', Number(e.target.value))}
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Label className="text-xs">动作间隔：Enter→Ctrl+Enter(ms):</Label>
            <Input
              type="number"
              min={0}
              max={2000}
              className="w-24"
              value={s.tripleClickEnterToCtrlEnterDelayMs}
              onChange={e => set('tripleClickEnterToCtrlEnterDelayMs', Number(e.target.value))}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label className="flex cursor-pointer items-center gap-2 text-xs">
              <Checkbox checked={s.tripleClickSkipEnterKey} onCheckedChange={v => set('tripleClickSkipEnterKey', v === true)} />
              省略中间的 Enter（粘贴后直接 Ctrl+Enter）
            </Label>
            <Label className="flex cursor-pointer items-center gap-2 text-xs">
              <Checkbox checked={s.tripleClickPasteUseCtrlShiftV} onCheckedChange={v => set('tripleClickPasteUseCtrlShiftV', v === true)} />
              粘贴动作使用 Ctrl/Cmd+Shift+V
            </Label>
          </div>
          <Label className="flex cursor-pointer items-center gap-2 text-xs">
            <Checkbox checked={s.escBeforePasteEnabled} onCheckedChange={v => set('escBeforePasteEnabled', v === true)} />
            在粘贴 main-prompt 前按 Esc
          </Label>
          {s.escBeforePasteEnabled && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <Label className="text-xs">Esc 按键次数：</Label>
                <Input
                  type="number"
                  min={1}
                  max={10}
                  className="w-20"
                  value={s.escBeforePasteCount}
                  onChange={e => set('escBeforePasteCount', Number(e.target.value))}
                />
                <span className="text-xs text-muted-foreground">按 Esc 的次数（1-10）</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Label className="text-xs">Esc 间隔(ms):</Label>
                <Input
                  type="number"
                  min={10}
                  max={500}
                  className="w-20"
                  value={s.escIntervalMs}
                  onChange={e => set('escIntervalMs', Number(e.target.value))}
                />
                <span className="text-xs text-muted-foreground">每次 Esc 按键之间的间隔时间</span>
              </div>
            </>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Label className="text-xs">布防超时(ms):</Label>
            <Input
              type="number"
              min={1000}
              max={60000}
              step={1000}
              className="w-28"
              value={s.tripleClickTimeoutMs}
              onChange={e => set('tripleClickTimeoutMs', Number(e.target.value))}
            />
            <span className="text-xs text-muted-foreground">超过此时间未触发则自动取消布防</span>
          </div>
        </div>

        <h3 className="mb-2 mt-6 text-sm font-semibold">文件提示词</h3>
        <div className="flex flex-col gap-3">
          <Label className="flex cursor-pointer items-center gap-2 text-xs">
            <Checkbox checked={s.isFilePromptEnabled} onCheckedChange={v => set('isFilePromptEnabled', v === true)} />
            Enable File Prompt
          </Label>
          {s.isFilePromptEnabled && (
            <div className="flex flex-wrap items-center gap-2">
              <Label className="text-xs">File Prompt Path:</Label>
              <Input
                className="flex-1 min-w-52"
                value={filePromptPath}
                placeholder="例如：~/notes/prompts.md"
                onChange={e => setFilePromptPath(e.target.value)}
                onBlur={() => void saveConfig()}
              />
            </div>
          )}
        </div>

        <div className="mt-6">
          <h3 className="mb-2 text-sm font-semibold">快捷键说明</h3>
          <table className="w-full border-separate border-spacing-y-1 text-xs">
            <tbody>
              <tr>
                <td className="w-48 py-1 pr-4 font-medium">全局快捷键 (可自定义)</td>
                <td className="py-1 text-muted-foreground">显示/隐藏窗口</td>
              </tr>
              <tr>
                <td className="py-1 pr-4 font-medium">Enter</td>
                <td className="py-1 text-muted-foreground">在最新的文件中顶部添加提示词</td>
              </tr>
              <tr>
                <td className="py-1 pr-4 font-medium">Alt + Enter</td>
                <td className="py-1 text-muted-foreground">创建新文件并添加提示词</td>
              </tr>
              <tr>
                <td className="py-1 pr-4 font-medium">Shift + Enter</td>
                <td className="py-1 text-muted-foreground">在输入框中换行</td>
              </tr>
              <tr>
                <td className="py-1 pr-4 font-medium">Ctrl + Enter</td>
                <td className="py-1 text-muted-foreground">组合预设和当前内容到剪贴板</td>
              </tr>
              <tr>
                <td className="py-1 pr-4 font-medium">Ctrl + S</td>
                <td className="py-1 text-muted-foreground">保存当前输入内容，以便之后加载</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
