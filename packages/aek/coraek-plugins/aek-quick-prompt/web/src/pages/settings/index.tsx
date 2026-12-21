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
import { useI18n } from '@/i18n'

// BQ22-1：Base UI Select 冷启动（弹窗未展开过）时 SelectValue 无法解析受控 value
// 对应的 item 文本，会回落显示原始 value（如 `__last__` 被 w-56 截成 "last_"）。
// 修法：给 SelectValue 传函数 child，按 value 查 i18n label 兜底，选中态恒显 label。
// The maps hold i18n KEYS; resolution happens in the component via t() — the
// i18n gate allows copy literals only inside the i18n module / JSON resources.
const DEFAULT_PAGE_LABEL_KEYS: Record<string, string> = {
  '__last__': 'page.last',
  '/': 'page.home',
  '/settings': 'page.settings',
  '/llm-translate': 'page.translate',
}
const MONACO_THEME_LABEL_KEYS: Record<string, string> = {
  light: 'theme.light',
  dark: 'theme.dark',
}
// BQ19-6: 自动粘贴触发点击次数选项 → i18n key（值 1/2/3）。
// Click-count option value → i18n key (1/2/3).
const TRIGGER_CLICK_LABEL_KEYS: Record<string, string> = {
  '1': 'settings.auto.click1',
  '2': 'settings.auto.click2',
  '3': 'settings.auto.click3',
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
  const { t, tf } = useI18n()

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
    console.log(t('settings.devToolsLog'))
  }


  const dataRootDisplay = meta ? formatDisplayPath(meta.dataRoot, meta.home, meta.platform, pathStyle) : undefined

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-3xl p-6 pb-12 text-foreground">
        <h2 className="mb-5 text-lg font-semibold text-foreground">{t('panel.quickPromptSettings')}</h2>

        {/* 快捷键（BQ24：置顶 + 全部可自定义 + 按键捕获 + 恢复默认；react-hotkeys-hook 框架格式） */}
        <Section
          title={t('settings.section.hotkeys')}
          hint={t('settings.hint.hotkeys')}
        >
          <Field label={t('settings.globalHotkey')} hint={t('settings.hint.globalHotkey')}>
            <KeyCapture value={s.shortcut} onChange={setShortcut} requireModifier defaultValue={DEFAULT_HOTKEYS.shortcut} />
          </Field>
          <Field label={t('settings.editorSubmit')} hint={t('settings.hint.editorSubmit')}>
            <KeyCapture value={s.editorSubmitKey} onChange={v => set('editorSubmitKey', v)} defaultValue={DEFAULT_HOTKEYS.editorSubmitKey} />
          </Field>
          <Field label={t('settings.editorNewFile')} hint={t('settings.hint.editorNewFile')}>
            <KeyCapture value={s.editorNewFileKey} onChange={v => set('editorNewFileKey', v)} defaultValue={DEFAULT_HOTKEYS.editorNewFileKey} />
          </Field>
          <Field label={t('settings.editorLinebreak')} hint={t('settings.hint.editorLinebreak')}>
            <KeyCapture value={s.editorLinebreakKey} onChange={v => set('editorLinebreakKey', v)} defaultValue={DEFAULT_HOTKEYS.editorLinebreakKey} />
          </Field>
          <Field label={t('settings.editorCopy')} hint={t('settings.hint.editorCopy')}>
            <KeyCapture value={s.editorCopyKey} onChange={v => set('editorCopyKey', v)} defaultValue={DEFAULT_HOTKEYS.editorCopyKey} />
          </Field>
          <Field label={t('settings.editorSave')} hint={t('settings.hint.editorSave')}>
            <KeyCapture value={s.editorSaveKey} onChange={v => set('editorSaveKey', v)} defaultValue={DEFAULT_HOTKEYS.editorSaveKey} />
          </Field>
        </Section>

        {/* 存储 */}
        <Section title={t('settings.section.storage')} hint={t('settings.hint.storage')}>
          <Field
            label={t('settings.dataDir')}
            hint={t('settings.hint.dataDir')}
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
                  {copiedDataRoot ? t('settings.copied') : t('common.copy')}
                </Button>
              </div>
            ) : (
              <span className="text-xs text-muted-foreground">{t('settings.loading')}</span>
            )}
          </Field>
          <ToggleRow
            label={t('settings.fixedDirMode')}
            hint={t('settings.hint.fixedDirMode')}
            checked={s.fixedPromptDirEnabled}
            onCheckedChange={v => set('fixedPromptDirEnabled', v)}
          />
          {s.fixedPromptDirEnabled && (
            <Field
              label={t('settings.recordsSubdir')}
              hint={t('settings.hint.recordsSubdir')}
            >
              <Input
                className="w-full max-w-md"
                value={s.fixedPromptDirPath ?? ''}
                placeholder={t('settings.recordsSubdirPlaceholder')}
                onChange={e => set('fixedPromptDirPath', e.target.value)}
                onBlur={() => void saveConfig()}
              />
            </Field>
          )}
          {/* BQ27-4: "显示文件夹名称" and "Auto Extract Folder Path" removed —
              the folder-input UI was dropped in BQ25-3, so these toggles had no
              visible effect (stale settings). */}
          <Field label={t('settings.historyPageSize')} hint={t('settings.hint.historyPageSize')}>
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
        <Section title={t('settings.section.window')}>
          <Field label={t('settings.defaultPage')}>
            <Select value={s.defaultPageOnShow} onValueChange={value => set('defaultPageOnShow', String(value ?? s.defaultPageOnShow))}>
              <SelectTrigger className="w-56">
                <SelectValue>{value => t(DEFAULT_PAGE_LABEL_KEYS[String(value ?? '')] ?? String(value ?? '—'))}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__last__">{t('page.last')}</SelectItem>
                <SelectItem value="/llm-translate">{t('page.translate')}</SelectItem>
                <SelectItem value="/">{t('page.home')}</SelectItem>
                <SelectItem value="/settings">{t('page.settings')}</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <ToggleRow label={t('settings.alwaysOnTop')} checked={s.isAlwaysOnTop} onCheckedChange={v => set('isAlwaysOnTop', v)} />
          <ToggleRow label={t('settings.titleText')} checked={s.showTitleText} onCheckedChange={v => set('showTitleText', v)} />
          <Field label={t('settings.sidebarMode')}>
            <RadioGroup value={s.sidebarHoverModeEnabled ? 'hover' : 'click'} onValueChange={value => set('sidebarHoverModeEnabled', value === 'hover')}>
              <div className="flex flex-col gap-2">
                <Label className="flex cursor-pointer items-center gap-2 text-sm">
                  <RadioGroupItem value="click" />
                  {t('settings.sidebarClick')}
                </Label>
                <Label className="flex cursor-pointer items-center gap-2 text-sm">
                  <RadioGroupItem value="hover" />
                  {t('settings.sidebarHover')}
                </Label>
              </div>
            </RadioGroup>
          </Field>
          {s.sidebarHoverModeEnabled && (
            <Field label={t('settings.sidebarHideDelay')} hint={t('settings.hint.sidebarHideDelay')}>
              <NumberField
                value={s.sidebarHideDelayMs}
                min={300}
                max={10000}
                step={100}
                className="w-28"
                onCommit={n => set('sidebarHideDelayMs', n)}
              />
            </Field>
          )}
          <Field label={t('settings.quickResize')}>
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
          <Field label={t('settings.fontSize')}>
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
              {t('settings.openDevTools')}
            </Button>
          </div>
        </Section>

        {/* 编辑器 */}
        <Section title={t('settings.section.editor')}>
          <Field label={t('settings.editorTheme')}>
            <Select
              value={s.quickPromptMonacoTheme}
              onValueChange={value => set('quickPromptMonacoTheme', String(value ?? 'light') === 'dark' ? 'dark' : 'light')}
            >
              <SelectTrigger className="w-40">
                <SelectValue>{value => t(MONACO_THEME_LABEL_KEYS[String(value ?? 'light')] ?? String(value ?? '—'))}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="light">{t('theme.light')}</SelectItem>
                <SelectItem value="dark">{t('theme.dark')}</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <ToggleRow label={t('settings.showLineNumbers')} checked={s.quickPromptMonacoShowLineNumbers} onCheckedChange={v => set('quickPromptMonacoShowLineNumbers', v)} />
          <ToggleRow label={t('settings.plainTextCopy')} checked={s.quickPromptPlainTextCopyEnabled} onCheckedChange={v => set('quickPromptPlainTextCopyEnabled', v)} />
          <ToggleRow label={t('settings.autoSaveNotification')} checked={s.showMainPromptAutoSaveNotification} onCheckedChange={v => set('showMainPromptAutoSaveNotification', v)} />
          <ToggleRow
            label={t('settings.swapEnter')}
            hint={t('settings.hint.swapEnter')}
            checked={s.quickPromptEnterCtrlEnterSwap}
            onCheckedChange={v => set('quickPromptEnterCtrlEnterSwap', v)}
          />
          <Field label={t('settings.presetHeight')}>
            <NumberField
              value={s.quickPromptPresetPromptHeight}
              min={40}
              max={600}
              className="w-28"
              onCommit={n => set('quickPromptPresetPromptHeight', n)}
            />
          </Field>
          <Field label={t('settings.presetRowHeight')}>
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
              label={tf('settings.enablePreset', { index: n })}
              checked={s[`isPreset${n}PromptEnabled`] ?? false}
              onCheckedChange={(v) => {
                app.set({ [`isPreset${n}PromptEnabled`]: v } as Partial<AppState>)
                void saveConfig()
              }}
            />
          ))}
        </Section>

        {/* 剪贴板兼容 */}
        <Section title={t('settings.section.clipboard')}>
          <ToggleRow
            label={t('settings.codexCompat')}
            checked={s.codexClipboardCompatEnabled}
            onCheckedChange={v => set('codexClipboardCompatEnabled', v)}
          />
          {s.codexClipboardCompatEnabled && (
            <>
              <Field label={t('settings.lineSuffix')}>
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
                      {t('settings.spaceSuffix')}
                    </Label>
                  </div>
                </RadioGroup>
              </Field>
              {s.codexClipboardCompatLineSuffixMode === 'space' && (
                <Field label={t('settings.spaceCount')}>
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
                label={t('settings.cnQuotes')}
                checked={s.codexClipboardCompatReplaceCnQuotesEnabled}
                onCheckedChange={v => set('codexClipboardCompatReplaceCnQuotesEnabled', v)}
              />
            </>
          )}
        </Section>

        {/* BQ19-6: 自动化节 —— 引擎已接入，恢复该节让用户可微调粘贴动作链。 */}
        <Section title={t('settings.section.automation')} hint={t('settings.hint.automation')}>
          <Field label={t('settings.auto.clickCount')} hint={t('settings.auto.hint.clickCount')}>
            <Select
              value={String(s.triggerClickCount)}
              onValueChange={value => set('triggerClickCount', Number(value) === 2 ? 2 : Number(value) === 3 ? 3 : 1)}
            >
              <SelectTrigger className="w-28">
                <SelectValue>{value => t(TRIGGER_CLICK_LABEL_KEYS[String(value ?? '')] ?? 'settings.auto.click1')}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="1">{t('settings.auto.click1')}</SelectItem>
                <SelectItem value="2">{t('settings.auto.click2')}</SelectItem>
                <SelectItem value="3">{t('settings.auto.click3')}</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <Field label={t('settings.auto.clickInterval')}>
            <NumberField
              value={s.tripleClickIntervalMs}
              min={50}
              max={1000}
              className="w-28"
              onCommit={n => set('tripleClickIntervalMs', n)}
            />
          </Field>
          <Field label={t('settings.auto.pasteToEnter')}>
            <NumberField
              value={s.tripleClickPasteToEnterDelayMs}
              min={0}
              max={2000}
              className="w-28"
              onCommit={n => set('tripleClickPasteToEnterDelayMs', n)}
            />
          </Field>
          <Field label={t('settings.auto.enterToCtrlEnter')}>
            <NumberField
              value={s.tripleClickEnterToCtrlEnterDelayMs}
              min={0}
              max={2000}
              className="w-28"
              onCommit={n => set('tripleClickEnterToCtrlEnterDelayMs', n)}
            />
          </Field>
          <ToggleRow
            label={t('settings.auto.skipEnter')}
            checked={s.tripleClickSkipEnterKey}
            onCheckedChange={v => set('tripleClickSkipEnterKey', v)}
          />
          <ToggleRow
            label={t('settings.auto.useCtrlShiftV')}
            checked={s.tripleClickPasteUseCtrlShiftV}
            onCheckedChange={v => set('tripleClickPasteUseCtrlShiftV', v)}
          />
          <ToggleRow
            label={t('settings.auto.escBeforePaste')}
            checked={s.escBeforePasteEnabled}
            onCheckedChange={v => set('escBeforePasteEnabled', v)}
          />
          {s.escBeforePasteEnabled && (
            <>
              <Field label={t('settings.auto.escCount')}>
                <NumberField
                  value={s.escBeforePasteCount}
                  min={1}
                  max={10}
                  className="w-24"
                  onCommit={n => set('escBeforePasteCount', n)}
                />
              </Field>
              <Field label={t('settings.auto.escInterval')}>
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
          <Field label={t('settings.auto.armTimeout')} hint={t('settings.auto.hint.armTimeout')}>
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
