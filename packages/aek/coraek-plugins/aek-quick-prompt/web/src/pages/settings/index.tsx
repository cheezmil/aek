// Settings page (React port of settings/index.vue, 867 lines).
// 设置页（settings/index.vue 的 React 移植版）
import { useEffect, useState } from 'react'
import host from '@/api/host-api'
import { app, useAppStore, actions, type AppState } from '@/store'
import './settings.css'

const normalizeCodexClipboardSpaceCount = (value: unknown): number => {
  const numericValue = Number(value)
  if (!Number.isFinite(numericValue)) return 2
  return Math.max(1, Math.min(100, Math.floor(numericValue)))
}

export default function SettingsPage() {
  const s = useAppStore()
  const [filePromptPath, setFilePromptPath] = useState('')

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

  return (
    <div className="qsp-settings">
      <h2>Settings</h2>

      <h3 className="qsp-section-title">窗口</h3>
      <div className="qsp-item">
        <label htmlFor="qsp-shortcut">Global Shortcut:</label>
        <input id="qsp-shortcut" value={s.shortcut} placeholder="e.g., Shift+Alt+D" onChange={e => setShortcut(e.target.value)} onBlur={() => void saveConfig()} />
      </div>
      <div className="qsp-item">
        <label htmlFor="qsp-default-page">显示窗口默认页面:</label>
        <select id="qsp-default-page" value={s.defaultPageOnShow} onChange={e => set('defaultPageOnShow', e.target.value)}>
          <option value="__last__">上次打开的最后一个页面</option>
          <option value="/llm-translate">翻译</option>
          <option value="/">主页</option>
          <option value="/settings">设置</option>
        </select>
      </div>
      <div className="qsp-item">
        <label>
          <input type="checkbox" checked={s.isAlwaysOnTop} onChange={e => setAlwaysOnTop(e.target.checked)} />
          Always on Top
        </label>
      </div>
      <div className="qsp-item">
        <label>
          <input type="checkbox" checked={s.showTitleText} onChange={e => set('showTitleText', e.target.checked)} />
          显示标题栏文字
        </label>
      </div>
      <div className="qsp-item">
        <label>侧边菜单栏显示方式:</label>
        <label>
          <input type="radio" name="qsp-sidebar-mode" checked={!s.sidebarHoverModeEnabled} onChange={() => set('sidebarHoverModeEnabled', false)} />
          点击切换
        </label>
        <label>
          <input type="radio" name="qsp-sidebar-mode" checked={s.sidebarHoverModeEnabled} onChange={() => set('sidebarHoverModeEnabled', true)} />
          悬停自动显示
        </label>
      </div>
      {s.sidebarHoverModeEnabled && (
        <>
          <div className="qsp-item">
            <label>指针离开后延迟隐藏(毫秒):</label>
            <input type="number" min={300} max={10000} step={100} value={s.sidebarHideDelayMs} onChange={e => set('sidebarHideDelayMs', Math.max(300, Math.min(10000, Math.round(Number(e.target.value) || 2000))))} />
            <span className="qsp-hint">将指针移到标题栏侧边栏图标上即自动展开</span>
          </div>
          <div className="qsp-item">
            <label>
              <input type="checkbox" checked={s.sidebarHideOnClick} onChange={e => set('sidebarHideOnClick', e.target.checked)} />
              点击图标跳转后立即隐藏
            </label>
          </div>
        </>
      )}
      <div className="qsp-item">
        <label>快速窗口尺寸预设:</label>
        <input type="number" min={200} max={4000} value={s.quickResizeWidth} onChange={e => set('quickResizeWidth', Number(e.target.value))} />
        <span>x</span>
        <input type="number" min={200} max={4000} value={s.quickResizeHeight} onChange={e => set('quickResizeHeight', Number(e.target.value))} />
      </div>
      <div className="qsp-item">
        <label>软件字体大小(px):</label>
        <input type="number" min={10} max={30} value={s.appFontSizePx} onChange={e => set('appFontSizePx', Number(e.target.value))} />
      </div>
      <div className="qsp-item">
        <button onClick={openDevTools}>Open DevTools</button>
      </div>

      <h3 className="qsp-section-title">快捷提示词 - 存储</h3>
      <div className="qsp-item">
        <label>
          <input type="checkbox" checked={s.fixedPromptDirEnabled} onChange={e => set('fixedPromptDirEnabled', e.target.checked)} />
          固定目录模式（所有提示词存到一个目录）
        </label>
      </div>
      {s.fixedPromptDirEnabled && (
        <div className="qsp-item">
          <label>固定目录绝对路径:</label>
          <input value={s.fixedPromptDirPath} placeholder="例如：~/prompts 或绝对路径" onChange={e => set('fixedPromptDirPath', e.target.value)} onBlur={() => void saveConfig()} />
        </div>
      )}
      {!s.fixedPromptDirEnabled && (
        <>
          <div className="qsp-item">
            <label>
              <input type="checkbox" checked={s.showFolderNameOnly} onChange={e => set('showFolderNameOnly', e.target.checked)} />
              显示文件夹名称
            </label>
          </div>
          <div className="qsp-item">
            <label>
              <input type="checkbox" checked={s.autoExtractFolderPath} onChange={e => set('autoExtractFolderPath', e.target.checked)} />
              Auto Extract Folder Path
            </label>
          </div>
        </>
      )}
      <div className="qsp-item">
        <label>历史列表每次加载数量:</label>
        <input type="number" min={10} max={5000} step={50} value={s.quickPromptHistoryPageSize} onChange={e => set('quickPromptHistoryPageSize', Math.max(10, Math.floor(Number(e.target.value) || 200)))} />
        <span className="qsp-hint">每次加载的列表项数量，数量越大可能影响性能</span>
      </div>

      <h3 className="qsp-section-title">快捷提示词 - 编辑器</h3>
      <div className="qsp-item">
        <label>main-prompt 编辑器主题:</label>
        <select value={s.quickPromptMonacoTheme} onChange={e => set('quickPromptMonacoTheme', e.target.value as 'light' | 'dark')}>
          <option value="light">Light (modern)</option>
          <option value="dark">Dark</option>
        </select>
      </div>
      <div className="qsp-item">
        <label>
          <input type="checkbox" checked={s.quickPromptMonacoShowLineNumbers} onChange={e => set('quickPromptMonacoShowLineNumbers', e.target.checked)} />
          main-prompt 显示行号
        </label>
      </div>
      <div className="qsp-item">
        <label>
          <input type="checkbox" checked={s.quickPromptPlainTextCopyEnabled} onChange={e => set('quickPromptPlainTextCopyEnabled', e.target.checked)} />
          main-prompt 纯文本复制
        </label>
      </div>
      <div className="qsp-item">
        <label>
          <input type="checkbox" checked={s.showMainPromptAutoSaveNotification} onChange={e => set('showMainPromptAutoSaveNotification', e.target.checked)} />
          显示main-prompt自动保存提示
        </label>
      </div>
      <div className="qsp-item">
        <label>
          <input type="checkbox" checked={s.quickPromptEnterCtrlEnterSwap} onChange={e => set('quickPromptEnterCtrlEnterSwap', e.target.checked)} />
          交换 Enter 和 Ctrl+Enter 行为
        </label>
        <span className="qsp-hint">开启后 Enter 仅复制 main-prompt，Ctrl+Enter 含预设提交</span>
      </div>
      <div className="qsp-item">
        <label>预设提示词文本框高度(px):</label>
        <input type="number" min={40} max={600} value={s.quickPromptPresetPromptHeight} onChange={e => set('quickPromptPresetPromptHeight', Math.max(40, Math.floor(Number(e.target.value) || 140)))} />
      </div>
      <div className="qsp-item">
        <label>预设数字按钮行最大高度(px):</label>
        <input type="number" min={20} max={400} value={s.quickPromptPresetButtonsRowHeight} onChange={e => set('quickPromptPresetButtonsRowHeight', Math.max(20, Math.floor(Number(e.target.value) || 120)))} />
      </div>
      {([2, 3, 4, 5, 6] as const).map(n => (
        <div className="qsp-item" key={n}>
          <label>
            <input type="checkbox" checked={s[`isPreset${n}PromptEnabled`]} onChange={e => (app.set({ [`isPreset${n}PromptEnabled`]: e.target.checked } as Partial<AppState>), void saveConfig())} />
            启用预设提示词{n}
          </label>
          {n >= 4 && <span className="qsp-hint">开启后在快捷提示词页显示，并参与 Enter 提交</span>}
        </div>
      ))}

      <h3 className="qsp-section-title">快捷提示词 - 剪贴板兼容</h3>
      <div className="qsp-item">
        <label>
          <input type="checkbox" checked={s.codexClipboardCompatEnabled} onChange={e => set('codexClipboardCompatEnabled', e.target.checked)} />
          将剪贴板文本兼容codex
        </label>
      </div>
      {s.codexClipboardCompatEnabled && (
        <>
          <div className="qsp-item">
            <label>行尾追加内容:</label>
            <label>
              <input type="radio" name="qsp-codex-suffix" checked={s.codexClipboardCompatLineSuffixMode === 'backslash_n'} onChange={() => set('codexClipboardCompatLineSuffixMode', 'backslash_n')} />
              \n
            </label>
            <label>
              <input type="radio" name="qsp-codex-suffix" checked={s.codexClipboardCompatLineSuffixMode === 'space'} onChange={() => set('codexClipboardCompatLineSuffixMode', 'space')} />
              空格
            </label>
          </div>
          {s.codexClipboardCompatLineSuffixMode === 'space' && (
            <div className="qsp-item">
              <label>空格数量:</label>
              <input type="number" min={1} max={100} step={1} value={s.codexClipboardCompatSpaceCount} onChange={e => set('codexClipboardCompatSpaceCount', normalizeCodexClipboardSpaceCount(e.target.value))} />
            </div>
          )}
          <div className="qsp-item">
            <label>
              <input type="checkbox" checked={s.codexClipboardCompatReplaceCnQuotesEnabled} onChange={e => set('codexClipboardCompatReplaceCnQuotesEnabled', e.target.checked)} />
              将中文单、双引号全部替换成英文单、双引号
            </label>
          </div>
        </>
      )}

      <h3 className="qsp-section-title">自动化</h3>
      <div className="qsp-item">
        <label>触发自动化的点击次数:</label>
        <select value={s.triggerClickCount} onChange={e => set('triggerClickCount', Number(e.target.value) as 1 | 2 | 3)}>
          <option value={1}>单击</option>
          <option value={2}>双击</option>
          <option value={3}>三连击</option>
        </select>
        <span className="qsp-hint">选择鼠标左键点击几次后触发自动化动作</span>
      </div>
      <div className="qsp-item">
        <label>{clickCountLabel}间隔(ms):</label>
        <input type="number" min={50} max={1000} value={s.tripleClickIntervalMs} onChange={e => set('tripleClickIntervalMs', Number(e.target.value))} />
        <span className="qsp-hint">{s.triggerClickCount === 1 ? '不适用（单击无间隔概念）' : '连续点击的最大时间间隔'}</span>
      </div>
      <div className="qsp-item">
        <label>动作间隔：粘贴→Enter(ms):</label>
        <input type="number" min={0} max={2000} value={s.tripleClickPasteToEnterDelayMs} onChange={e => set('tripleClickPasteToEnterDelayMs', Number(e.target.value))} />
      </div>
      <div className="qsp-item">
        <label>动作间隔：Enter→Ctrl+Enter(ms):</label>
        <input type="number" min={0} max={2000} value={s.tripleClickEnterToCtrlEnterDelayMs} onChange={e => set('tripleClickEnterToCtrlEnterDelayMs', Number(e.target.value))} />
      </div>
      <div className="qsp-item">
        <label>
          <input type="checkbox" checked={s.tripleClickSkipEnterKey} onChange={e => set('tripleClickSkipEnterKey', e.target.checked)} />
          省略中间的 Enter（粘贴后直接 Ctrl+Enter）
        </label>
        <label>
          <input type="checkbox" checked={s.tripleClickPasteUseCtrlShiftV} onChange={e => set('tripleClickPasteUseCtrlShiftV', e.target.checked)} />
          粘贴动作使用 Ctrl/Cmd+Shift+V
        </label>
      </div>
      <div className="qsp-item">
        <label>
          <input type="checkbox" checked={s.escBeforePasteEnabled} onChange={e => set('escBeforePasteEnabled', e.target.checked)} />
          在粘贴 main-prompt 前按 Esc
        </label>
      </div>
      {s.escBeforePasteEnabled && (
        <>
          <div className="qsp-item">
            <label>Esc 按键次数：</label>
            <input type="number" min={1} max={10} value={s.escBeforePasteCount} onChange={e => set('escBeforePasteCount', Number(e.target.value))} />
            <span className="qsp-hint">按 Esc 的次数（1-10）</span>
          </div>
          <div className="qsp-item">
            <label>Esc 间隔(ms):</label>
            <input type="number" min={10} max={500} value={s.escIntervalMs} onChange={e => set('escIntervalMs', Number(e.target.value))} />
            <span className="qsp-hint">每次 Esc 按键之间的间隔时间</span>
          </div>
        </>
      )}
      <div className="qsp-item">
        <label>布防超时(ms):</label>
        <input type="number" min={1000} max={60000} step={1000} value={s.tripleClickTimeoutMs} onChange={e => set('tripleClickTimeoutMs', Number(e.target.value))} />
        <span className="qsp-hint">超过此时间未触发则自动取消布防</span>
      </div>

      <h3 className="qsp-section-title">文件提示词</h3>
      <div className="qsp-item">
        <label>
          <input type="checkbox" checked={s.isFilePromptEnabled} onChange={e => set('isFilePromptEnabled', e.target.checked)} />
          Enable File Prompt
        </label>
      </div>
      {s.isFilePromptEnabled && (
        <div className="qsp-item">
          <label>File Prompt Path:</label>
          <input value={filePromptPath} placeholder="例如：~/notes/prompts.md" onChange={e => setFilePromptPath(e.target.value)} onBlur={() => void saveConfig()} />
        </div>
      )}

      <div className="qsp-shortcuts">
        <h3>快捷键说明</h3>
        <table className="qsp-shortcut-table">
          <tbody>
            <tr><td>全局快捷键 (可自定义)</td><td>显示/隐藏窗口</td></tr>
            <tr><td>Enter</td><td>在最新的文件中顶部添加提示词</td></tr>
            <tr><td>Alt + Enter</td><td>创建新文件并添加提示词</td></tr>
            <tr><td>Shift + Enter</td><td>在输入框中换行</td></tr>
            <tr><td>Ctrl + Enter</td><td>组合预设和当前内容到剪贴板</td></tr>
            <tr><td>Ctrl + S</td><td>保存当前输入内容，以便之后加载</td></tr>
          </tbody>
        </table>
      </div>
    </div>
  )
}
