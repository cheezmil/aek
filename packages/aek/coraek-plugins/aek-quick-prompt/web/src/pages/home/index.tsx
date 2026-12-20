// Quick-prompt home page — the console sidebar's "快捷提示词首页" (BQ21-2).
// 快捷提示词首页：console 侧边栏一级入口落点。本页面不内嵌编辑器 —— 编辑器只在
// 全局快捷键弹出的桌面窗口里使用；首页只提示用户按当前快捷键弹出弹窗。
// BQ23-1：首页不跳转到设置页（跳到设置就回不去首页了）—— 快捷键 / 数据目录
// 均为纯展示，修改一律从侧边栏「快捷提示词设置」入口进。
// 桌面弹窗窗口（window.aekAux 存在）里 '/' 路由仍是编辑器，该分流在 App.tsx 完成。
// BQ24：快捷键显示按平台格式化（mac ⌘⌥⇧ 符号 / 其它 Ctrl/Alt/Shift 名）。
import { useEffect, useState } from 'react'
import { Keyboard } from 'lucide-react'
import host, { type QuickPromptMeta } from '@/api/host-api'
import { useAppStore, DEFAULT_HOTKEYS } from '@/store'
import { formatHotkeyDisplay, isMacOS } from '@/lib/keymatch'
import { formatDisplayPath, parsePathStyle } from '@/lib/paths'
import { useI18n } from '@/i18n'

export default function HomePage() {
  const s = useAppStore()
  const { t } = useI18n()
  const [meta, setMeta] = useState<QuickPromptMeta | null>(null)
  const [pathStyle, setPathStyle] = useState<'abbreviated' | 'full'>('abbreviated')

  useEffect(() => {
    let disposed = false
    void host
      .getMeta()
      .then((m) => {
        if (!disposed) setMeta(m)
      })
      .catch(() => {
        /* meta unavailable: the data-row stays hidden */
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

  // BQ24: 快捷键统一 react-hotkeys-hook 框架格式（小写 + mod 跨平台别名），
  // 显示按平台格式化（mac ⌘⌥⇧ 符号 / 其它 Ctrl/Alt/Shift 名）
  const shortcut = s.shortcut?.trim() || DEFAULT_HOTKEYS.shortcut
  const shortcutLabel = formatHotkeyDisplay(shortcut, isMacOS())
  const dataRoot = meta?.dataRoot

  return (
    <div className="flex h-full items-center justify-center overflow-y-auto p-6">
      <div className="w-full max-w-md">
        <div className="flex flex-col gap-4 rounded-lg border border-border bg-background p-6 shadow-sm">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-md bg-muted">
              <Keyboard className="h-5 w-5 text-foreground" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-foreground">{t('panel.quickPrompt')}</h2>
              <p className="text-xs text-muted-foreground">{t('home.subtitle')}</p>
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <p className="text-sm text-foreground">
              {t('home.hint')}
            </p>
            <div className="flex items-center gap-2">
              <kbd className="rounded-md border border-border bg-muted px-3 py-1.5 font-mono text-sm font-semibold text-foreground">
                {shortcutLabel}
              </kbd>
            </div>
            <p className="text-xs text-muted-foreground">
              {t('home.note')}
            </p>
          </div>

          {dataRoot && (
            <div className="flex flex-col gap-1 border-t border-border pt-3">
              <span className="text-xs font-medium text-muted-foreground">{t('home.dataDir')}</span>
              <span
                className="break-all font-mono text-xs text-foreground"
                title={dataRoot}
              >
                {formatDisplayPath(dataRoot, meta?.home, meta?.platform, pathStyle)}
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
