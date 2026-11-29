// Settings page — BQ21-FIX full restyle (matches the console 「基础设置」 look).
// 设置页按宿主「基础设置」样式标准完全重写（BQ21 用户第二次警告）：
//   1) 节标题统一左侧竖条 accent-bar（before: 伪元素 + bg-primary），节内行统一
//      Field / ToggleRow 三种版式（标签上控件下、开关左右排、hint 灰字置底），
//      与 InfoPanels SettingControl 的三层版式对齐；
//   2) 整页可滚动（外层 h-full overflow-y-auto，globals.css #app overflow:hidden
//      下各路由页自滚）；
//   3) 「存储」节：数据目录（meta.dataRoot，宿主槽位感知）按宿主 pathStyle 展示
//      缩写/完整 + 复制按钮（复制恒绝对路径）；「固定目录模式」记录存数据根内单一
//      all.md，可选「记录子目录」相对数据根（留空 = 数据根本身）——不再让用户填
//      外部绝对路径（旧 standalone 遗留的外部路径不再接受，配置目录本就应是数据根）；
//   4) 全部既有设置项与 saveConfig 全量键位保持 1:1（约 45 键），不丢功能。
import { useEffect, useState, type ReactNode } from 'react'
import host, { type QuickPromptMeta } from '@/api/host-api'
import { app, useAppStore, actions, DEFAULT_HOTKEYS, type AppState } from '@/store'
import { formatDisplayPath, parsePathStyle, type PathStyle } from '@/lib/paths'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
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
import { KeyCapture } from '@/components/key-capture'
// BQ24: 快捷键规范化（react-hotkeys-hook 框架格式）/ hotkey normalization (framework format)
import { normalizeHotkey, parseHotkey } from '@/lib/keymatch'

// BQ22-1：Base UI Select 冷启动（弹窗未展开过）时 SelectValue 无法解析受控 value
// 对应的 item 文本，会回落显示原始 value（如 `__last__` 被 w-56 截成 "last_"）。
// 修法：给 SelectValue 传函数 child，按 value 查中文 label 兜底，选中态恒显 label。
const DEFAULT_PAGE_LABELS: Record<string, string> = {
  '__last__': '上次打开的最后一个页面',
  '/': '主页',
  '/settings': '设置',
  '/llm-translate': '翻译',
}
const MONACO_THEME_LABELS: Record<string, string> = {
  light: 'Light (modern)',
  dark: 'Dark',
}
const TRIGGER_CLICK_LABELS: Record<string, string> = {
  '1': '单击',
  '2': '双击',
  '3': '三连击',
}

const normalizeCodexClipboardSpaceCount = (value: unknown): number => {
  const numericValue = Number(value)
  if (!Number.isFinite(numericValue)) return 2
  return Math.max(1, Math.min(100, Math.floor(numericValue)))
}

// ————— 版式助手（对齐 InfoPanels SettingControl 的三层行版式）—————

/** 节标题：左侧竖条 accent-bar + 可选灰字 hint（与「基础设置」各节 h3 同式）。 */
function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="mb-8 last:mb-0">
      <h3 className="relative pl-3 text-base font-bold tracking-normal text-foreground before:content-[''] before:absolute before:left-0 before:top-0.75 before:w-1 before:h-4 before:rounded-sm before:bg-primary">
        {title}
      </h3>
      {hint ? <p className="mt-1.5 mb-3 pl-3 text-xs leading-5 text-muted-foreground">{hint}</p> : <div className="mb-3" />}
      <div className="flex flex-col gap-1.5">{children}</div>
    </section>
  )
}

/** 行版式 A：标签在上、控件在下、hint 灰字置底（输入/数字/下拉/说明类）。 */
function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="rounded-md p-3 transition-colors duration-120 hover:bg-muted/40">
      <div className="text-sm font-medium text-foreground">{label}</div>
      <div className="mt-2">{children}</div>
      {hint ? <p className="mt-1.5 text-xs leading-5 text-muted-foreground">{hint}</p> : null}
    </div>
  )
}

/** 行版式 B：标签在左、开关在右、hint 灰字置底（开关类，对齐 SettingControl toggle）。 */
function ToggleRow({
  label,
  hint,
  checked,
  onCheckedChange,
}: {
  label: string
  hint?: string
  checked: boolean
  onCheckedChange: (v: boolean) => void
}) {
  return (
    <div className="rounded-md p-3 transition-colors duration-120 hover:bg-muted/40">
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-medium text-foreground">{label}</span>
        <Switch checked={checked} onCheckedChange={onCheckedChange} />
      </div>
      {hint ? <p className="mt-1.5 text-xs leading-5 text-muted-foreground">{hint}</p> : null}
    </div>
  )
}

/**
 * BQ26-6: a number field that (a) clamps to [min, max] on commit — the user
 * cannot exceed the valid range — and (b) allows clean backspace: while the
 * field is focused the raw text (including empty / partial) is shown, and only
 * on blur / Enter is it parsed + clamped. Empty reverts to the committed value.
 * The old inline `onChange={Number(e.target.value)||default}` pattern forced the
 * field back to a default the instant it was cleared, so it could not be wiped.
 */
function NumberField({
  value,
  min,
  max,
  step,
  onCommit,
  className,
}: {
  value: number
  min?: number
  max?: number
  step?: number
  onCommit: (n: number) => void
  className?: string
}) {
  const [draft, setDraft] = useState<string>(String(value))
  const [editing, setEditing] = useState(false)

  // Keep the draft in sync with the committed value whenever it is not focused.
  useEffect(() => {
    if (!editing) setDraft(String(value))
  }, [value, editing])

  const clamp = (n: number): number => {
    let c = Math.floor(n)
    if (min !== undefined) c = Math.max(min, c)
    if (max !== undefined) c = Math.min(max, c)
    return c
  }

  const commit = (): void => {
    setEditing(false)
    const trimmed = draft.trim()
    const parsed = Number(trimmed)
    // Empty / not a number → revert to the last committed value.
    if (trimmed === '' || !Number.isFinite(parsed)) {
      setDraft(String(value))
      return
    }
    const c = clamp(parsed)
    onCommit(c)
    setDraft(String(c))
  }

  return (
    <Input
      type="number"
      min={min}
      max={max}
      step={step}
      className={className}
      value={editing ? draft : String(value)}
      onFocus={() => {
        setEditing(true)
        setDraft(String(value))
      }}
      onChange={e => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit()
      }}
    />
  )
}

export default function SettingsPage() {
  const s = useAppStore()

  // 宿主事实（数据目录 / home / platform）+ 宿主路径展示风格（aek-home.pathStyle，缺省 abbreviated）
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
    // 复制恒为原始绝对路径（宿主 console 路径行惯例）
    try {
      await host.copyToClipboard(meta.dataRoot)
      setCopiedDataRoot(true)
      setTimeout(() => setCopiedDataRoot(false), 1500)
    } catch {
      /* clipboard unavailable */
    }
  }

  // 挂载时读取最新配置（镜像 Vue onMounted load）
  useEffect(() => {
    void host.getConfig().then((config) => {
      const patch: Partial<AppState> = {}
      const take = <K extends keyof AppState>(key: K): void => {
        if (config[key] !== undefined) patch[key] = config[key]
      }
      // BQ24: 快捷键统一 react-hotkeys-hook 框架格式（旧值 "Alt+Shift+G" 规范化成 "alt+shift+g"）
      if (typeof config.shortcut === 'string' && config.shortcut.trim() !== '') {
        const normalizedShortcut = normalizeHotkey(config.shortcut)
        if (normalizedShortcut !== '') patch.shortcut = normalizedShortcut
      }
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
      // BQ24: 编辑器快捷键（react-hotkeys-hook 框架格式；旧值规范化，解析失败回落缺省）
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
      app.set(patch)
    })
  }, [])

  // 持久化全量键位（Vue saveConfig，1:1）
  const saveConfig = async () => {
    const st = app.getState()
    const config = await host.getConfig()
    config.shortcut = st.shortcut
    config.isAlwaysOnTop = st.isAlwaysOnTop
    config.defaultPageOnShow = st.defaultPageOnShow
    config.lastVisitedPage = st.lastVisitedPage
    config.isPresetPromptEnabled = st.isPresetPromptEnabled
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
    // BQ23-2: 可自定义的编辑器快捷键
    config.editorSubmitKey = st.editorSubmitKey
    config.editorNewFileKey = st.editorNewFileKey
    config.editorLinebreakKey = st.editorLinebreakKey
    config.editorCopyKey = st.editorCopyKey
    config.editorSaveKey = st.editorSaveKey
    await host.setConfig(config)
  }

  // 改 store 字段并持久化
  const set = <K extends keyof AppState>(key: K, value: AppState[K]) => {
    app.set({ [key]: value } as Partial<AppState>)
    void saveConfig()
  }

  const setShortcut = (value: string) => {
    actions.setShortcut(value)
    void saveConfig()
  }

  const openDevTools = () => {
    console.log('[aek-quick-prompt] openDevTools 在 webui 形态下不可用 / unavailable in webui mode')
  }

  const clickCountLabel = s.triggerClickCount === 1 ? '单击' : s.triggerClickCount === 2 ? '双击' : '三连击'

  const dataRootDisplay = meta ? formatDisplayPath(meta.dataRoot, meta.home, meta.platform, pathStyle) : undefined

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-3xl p-6 pb-12 text-foreground">
        <h2 className="mb-5 text-lg font-semibold text-foreground">快捷提示词设置</h2>

        {/* 快捷键（BQ24：置顶 + 全部可自定义 + 按键捕获 + 恢复默认；react-hotkeys-hook 框架格式） */}
        <Section
          title="快捷键"
          hint="所有快捷键都可自定义：点按下方按键框后按下组合键即可捕获（Esc 取消）。被改过的项会出现「恢复默认」。"
        >
          <Field label="快捷提示词 · 全局快捷键" hint="显示 / 隐藏快捷提示词窗口（系统全局热键，必须含修饰键）。">
            <KeyCapture value={s.shortcut} onChange={setShortcut} requireModifier defaultValue={DEFAULT_HOTKEYS.shortcut} />
          </Field>
          <Field label="编辑器 · 提交" hint="在最新的文件顶部添加提示词并复制到剪贴板。">
            <KeyCapture value={s.editorSubmitKey} onChange={v => set('editorSubmitKey', v)} defaultValue={DEFAULT_HOTKEYS.editorSubmitKey} />
          </Field>
          <Field label="编辑器 · 新建文件" hint="创建新文件并添加提示词。">
            <KeyCapture value={s.editorNewFileKey} onChange={v => set('editorNewFileKey', v)} defaultValue={DEFAULT_HOTKEYS.editorNewFileKey} />
          </Field>
          <Field label="编辑器 · 换行" hint="在输入框中换行。">
            <KeyCapture value={s.editorLinebreakKey} onChange={v => set('editorLinebreakKey', v)} defaultValue={DEFAULT_HOTKEYS.editorLinebreakKey} />
          </Field>
          <Field label="编辑器 · 组合复制" hint="组合预设和当前内容到剪贴板（不带预设正文）。">
            <KeyCapture value={s.editorCopyKey} onChange={v => set('editorCopyKey', v)} defaultValue={DEFAULT_HOTKEYS.editorCopyKey} />
          </Field>
          <Field label="编辑器 · 保存" hint="保存当前输入内容，以便之后加载。">
            <KeyCapture value={s.editorSaveKey} onChange={v => set('editorSaveKey', v)} defaultValue={DEFAULT_HOTKEYS.editorSaveKey} />
          </Field>
        </Section>

        {/* 存储 */}
        <Section title="存储" hint="提示词、历史与配置都保存在数据目录里（宿主按当前槽位解析）。">
          <Field
            label="数据目录"
            hint="提示词、历史与配置都存在这个目录里，无需在此填写。"
          >
            {meta?.dataRoot ? (
              <div className="flex flex-wrap items-center gap-2">
                <code
                  className="min-w-0 flex-1 break-all rounded bg-muted px-2 py-1 font-mono text-xs text-foreground"
                  title={meta.dataRoot}
                >
                  {dataRootDisplay}
                </code>
                <Button variant="outline" size="sm" onClick={() => void copyDataRoot()}>
                  {copiedDataRoot ? '已复制' : '复制'}
                </Button>
              </div>
            ) : (
              <span className="text-xs text-muted-foreground">加载中…</span>
            )}
          </Field>
          <ToggleRow
            label="固定目录模式"
            hint="开启后，所有提示词记录合并写入数据目录内的单一 all.md（不再散落成多条历史文件）。"
            checked={s.fixedPromptDirEnabled}
            onCheckedChange={v => set('fixedPromptDirEnabled', v)}
          />
          {s.fixedPromptDirEnabled && (
            <Field
              label="记录子目录（相对数据目录）"
              hint="留空 = 直接存 数据目录/all.md；填例如 records 即 数据目录/records/all.md。"
            >
              <Input
                className="w-full max-w-md"
                value={s.fixedPromptDirPath ?? ''}
                placeholder="留空 = 数据目录本身"
                onChange={e => set('fixedPromptDirPath', e.target.value)}
                onBlur={() => void saveConfig()}
              />
            </Field>
          )}
          {!s.fixedPromptDirEnabled && (
            <>
              <ToggleRow
                label="显示文件夹名称"
                checked={s.showFolderNameOnly}
                onCheckedChange={v => set('showFolderNameOnly', v)}
              />
              <ToggleRow
                label="Auto Extract Folder Path"
                checked={s.autoExtractFolderPath}
                onCheckedChange={v => set('autoExtractFolderPath', v)}
              />
            </>
          )}
          <Field label="历史列表每次加载数量" hint="每次加载的列表项数量，越大越占内存。">
            <NumberField
              value={s.quickPromptHistoryPageSize}
              min={10}
              max={5000}
              step={50}
              className="w-28"
              onCommit={n => set('quickPromptHistoryPageSize', n)}
            />
          </Field>
        </Section>

        {/* 窗口 */}
        <Section title="窗口">
          <Field label="显示窗口默认页面">
            <Select value={s.defaultPageOnShow} onValueChange={value => set('defaultPageOnShow', String(value ?? s.defaultPageOnShow))}>
              <SelectTrigger className="w-56">
                <SelectValue>{value => DEFAULT_PAGE_LABELS[String(value ?? '')] ?? String(value ?? '—')}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__last__">上次打开的最后一个页面</SelectItem>
                <SelectItem value="/llm-translate">翻译</SelectItem>
                <SelectItem value="/">主页</SelectItem>
                <SelectItem value="/settings">设置</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <ToggleRow label="Always on Top" checked={s.isAlwaysOnTop} onCheckedChange={v => set('isAlwaysOnTop', v)} />
          <ToggleRow label="显示标题栏文字" checked={s.showTitleText} onCheckedChange={v => set('showTitleText', v)} />
          <Field label="侧边菜单栏显示方式">
            <RadioGroup value={s.sidebarHoverModeEnabled ? 'hover' : 'click'} onValueChange={value => set('sidebarHoverModeEnabled', value === 'hover')}>
              <div className="flex flex-col gap-2">
                <Label className="flex cursor-pointer items-center gap-2 text-sm">
                  <RadioGroupItem value="click" />
                  点击切换
                </Label>
                <Label className="flex cursor-pointer items-center gap-2 text-sm">
                  <RadioGroupItem value="hover" />
                  悬停自动显示
                </Label>
              </div>
            </RadioGroup>
          </Field>
          {s.sidebarHoverModeEnabled && (
            <>
              <Field label="指针离开后延迟隐藏（毫秒）" hint="将指针移到标题栏侧边栏图标上即自动展开。">
                <NumberField
                  value={s.sidebarHideDelayMs}
                  min={300}
                  max={10000}
                  step={100}
                  className="w-28"
                  onCommit={n => set('sidebarHideDelayMs', n)}
                />
              </Field>
              <ToggleRow
                label="点击图标跳转后立即隐藏"
                checked={s.sidebarHideOnClick}
                onCheckedChange={v => set('sidebarHideOnClick', v)}
              />
            </>
          )}
          <Field label="快速窗口尺寸预设（宽 x 高）">
            <div className="flex flex-wrap items-center gap-2">
              <NumberField
                value={s.quickResizeWidth}
                min={200}
                max={4000}
                className="w-28"
                onCommit={n => set('quickResizeWidth', n)}
              />
              <span className="text-xs text-muted-foreground">×</span>
              <NumberField
                value={s.quickResizeHeight}
                min={200}
                max={4000}
                className="w-28"
                onCommit={n => set('quickResizeHeight', n)}
              />
            </div>
          </Field>
          <Field label="软件字体大小（px）">
            <NumberField
              value={s.appFontSizePx}
              min={10}
              max={30}
              className="w-24"
              onCommit={n => set('appFontSizePx', n)}
            />
          </Field>
          <div className="px-3">
            <Button variant="outline" size="sm" className="w-fit" onClick={openDevTools}>
              Open DevTools
            </Button>
          </div>
        </Section>

        {/* 编辑器 */}
        <Section title="编辑器">
          <Field label="main-prompt 编辑器主题">
            <Select
              value={s.quickPromptMonacoTheme}
              onValueChange={value => set('quickPromptMonacoTheme', String(value ?? 'light') === 'dark' ? 'dark' : 'light')}
            >
              <SelectTrigger className="w-40">
                <SelectValue>{value => MONACO_THEME_LABELS[String(value ?? 'light')] ?? String(value ?? '—')}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="light">Light (modern)</SelectItem>
                <SelectItem value="dark">Dark</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <ToggleRow label="main-prompt 显示行号" checked={s.quickPromptMonacoShowLineNumbers} onCheckedChange={v => set('quickPromptMonacoShowLineNumbers', v)} />
          <ToggleRow label="main-prompt 纯文本复制" checked={s.quickPromptPlainTextCopyEnabled} onCheckedChange={v => set('quickPromptPlainTextCopyEnabled', v)} />
          <ToggleRow label="显示 main-prompt 自动保存提示" checked={s.showMainPromptAutoSaveNotification} onCheckedChange={v => set('showMainPromptAutoSaveNotification', v)} />
          <ToggleRow
            label="交换 Enter 和 Ctrl+Enter 行为"
            hint="开启后 Enter 仅复制 main-prompt，Ctrl+Enter 含预设提交。"
            checked={s.quickPromptEnterCtrlEnterSwap}
            onCheckedChange={v => set('quickPromptEnterCtrlEnterSwap', v)}
          />
          <Field label="预设提示词文本框高度（px）">
            <NumberField
              value={s.quickPromptPresetPromptHeight}
              min={40}
              max={600}
              className="w-28"
              onCommit={n => set('quickPromptPresetPromptHeight', n)}
            />
          </Field>
          <Field label="预设数字按钮行最大高度（px）">
            <NumberField
              value={s.quickPromptPresetButtonsRowHeight}
              min={20}
              max={400}
              className="w-28"
              onCommit={n => set('quickPromptPresetButtonsRowHeight', n)}
            />
          </Field>
          {([2, 3, 4, 5, 6] as const).map(n => (
            <ToggleRow
              key={n}
              label={`启用预设提示词${n}`}
              hint={n >= 4 ? '开启后在快捷提示词页显示，并参与 Enter 提交。' : undefined}
              checked={s[`isPreset${n}PromptEnabled`] ?? false}
              onCheckedChange={(v) => {
                app.set({ [`isPreset${n}PromptEnabled`]: v } as Partial<AppState>)
                void saveConfig()
              }}
            />
          ))}
        </Section>

        {/* 剪贴板兼容 */}
        <Section title="剪贴板兼容">
          <ToggleRow
            label="将剪贴板文本兼容 codex"
            checked={s.codexClipboardCompatEnabled}
            onCheckedChange={v => set('codexClipboardCompatEnabled', v)}
          />
          {s.codexClipboardCompatEnabled && (
            <>
              <Field label="行尾追加内容">
                <RadioGroup
                  value={s.codexClipboardCompatLineSuffixMode}
                  onValueChange={value => set('codexClipboardCompatLineSuffixMode', value === 'backslash_n' ? 'backslash_n' : 'space')}
                >
                  <div className="flex flex-col gap-2">
                    <Label className="flex cursor-pointer items-center gap-2 text-sm">
                      <RadioGroupItem value="backslash_n" />
                      \n
                    </Label>
                    <Label className="flex cursor-pointer items-center gap-2 text-sm">
                      <RadioGroupItem value="space" />
                      空格
                    </Label>
                  </div>
                </RadioGroup>
              </Field>
              {s.codexClipboardCompatLineSuffixMode === 'space' && (
                <Field label="空格数量">
                  <NumberField
                    value={s.codexClipboardCompatSpaceCount}
                    min={1}
                    max={100}
                    step={1}
                    className="w-24"
                    onCommit={n => set('codexClipboardCompatSpaceCount', n)}
                  />
                </Field>
              )}
              <ToggleRow
                label="将中文单、双引号全部替换成英文单、双引号"
                checked={s.codexClipboardCompatReplaceCnQuotesEnabled}
                onCheckedChange={v => set('codexClipboardCompatReplaceCnQuotesEnabled', v)}
              />
            </>
          )}
        </Section>

        {/* 自动化 */}
        <Section title="自动化">
          <Field label="触发自动化的点击次数" hint="选择鼠标左键点击几次后触发自动化动作。">
            <Select
              value={String(s.triggerClickCount)}
              onValueChange={value => set('triggerClickCount', Number(value) === 2 ? 2 : Number(value) === 3 ? 3 : 1)}
            >
              <SelectTrigger className="w-28">
                <SelectValue>{value => TRIGGER_CLICK_LABELS[String(value ?? '')] ?? String(value ?? '—')}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="1">单击</SelectItem>
                <SelectItem value="2">双击</SelectItem>
                <SelectItem value="3">三连击</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <Field
            label={`${clickCountLabel}间隔（ms）`}
            hint={s.triggerClickCount === 1 ? '不适用（单击无间隔概念）' : '连续点击的最大时间间隔'}
          >
            <NumberField
              value={s.tripleClickIntervalMs}
              min={50}
              max={1000}
              className="w-28"
              onCommit={n => set('tripleClickIntervalMs', n)}
            />
          </Field>
          <Field label="动作间隔：粘贴 → Enter（ms）">
            <NumberField
              value={s.tripleClickPasteToEnterDelayMs}
              min={0}
              max={2000}
              className="w-28"
              onCommit={n => set('tripleClickPasteToEnterDelayMs', n)}
            />
          </Field>
          <Field label="动作间隔：Enter → Ctrl+Enter（ms）">
            <NumberField
              value={s.tripleClickEnterToCtrlEnterDelayMs}
              min={0}
              max={2000}
              className="w-28"
              onCommit={n => set('tripleClickEnterToCtrlEnterDelayMs', n)}
            />
          </Field>
          <ToggleRow
            label="省略中间的 Enter（粘贴后直接 Ctrl+Enter）"
            checked={s.tripleClickSkipEnterKey}
            onCheckedChange={v => set('tripleClickSkipEnterKey', v)}
          />
          <ToggleRow
            label="粘贴动作使用 Ctrl/Cmd+Shift+V"
            checked={s.tripleClickPasteUseCtrlShiftV}
            onCheckedChange={v => set('tripleClickPasteUseCtrlShiftV', v)}
          />
          <ToggleRow
            label="在粘贴 main-prompt 前按 Esc"
            checked={s.escBeforePasteEnabled}
            onCheckedChange={v => set('escBeforePasteEnabled', v)}
          />
          {s.escBeforePasteEnabled && (
            <>
              <Field label="Esc 按键次数" hint="按 Esc 的次数（1-10）。">
                <NumberField
                  value={s.escBeforePasteCount}
                  min={1}
                  max={10}
                  className="w-24"
                  onCommit={n => set('escBeforePasteCount', n)}
                />
              </Field>
              <Field label="Esc 间隔（ms）" hint="每次 Esc 按键之间的间隔时间。">
                <NumberField
                  value={s.escIntervalMs}
                  min={10}
                  max={500}
                  className="w-24"
                  onCommit={n => set('escIntervalMs', n)}
                />
              </Field>
            </>
          )}
          <Field label="布防超时（ms）" hint="超过此时间未触发则自动取消布防。">
            <NumberField
              value={s.tripleClickTimeoutMs}
              min={1000}
              max={60000}
              step={1000}
              className="w-32"
              onCommit={n => set('tripleClickTimeoutMs', n)}
            />
          </Field>
        </Section>
      </div>
    </div>
  )
}
