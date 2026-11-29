// Quick-prompt home page — the console sidebar's "快捷提示词首页" (BQ21-2).
// 快捷提示词首页：console 侧边栏一级入口落点。本页面不内嵌编辑器 —— 编辑器只在
// 全局快捷键弹出的桌面窗口里使用；首页只提示用户按当前快捷键弹出弹窗，并提供
// 进入设置的入口。桌面弹窗窗口（window.aekAux 存在）里 '/' 路由仍是编辑器，
// 该分流在 App.tsx 完成。
import { useEffect, useState } from 'react'
import { Keyboard } from 'lucide-react'
import host, { type QuickPromptMeta } from '@/api/host-api'
import { useAppStore } from '@/store'
import { useHashRouter } from '@/router'
import { formatDisplayPath, parsePathStyle } from '@/lib/paths'
import { Button } from '@/components/ui/button'

const FALLBACK_SHORTCUT = 'Alt+Shift+G'

export default function HomePage() {
  const s = useAppStore()
  const { navigate } = useHashRouter()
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

  const shortcut = s.shortcut?.trim() || FALLBACK_SHORTCUT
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
              <h2 className="text-base font-semibold text-foreground">快捷提示词</h2>
              <p className="text-xs text-muted-foreground">编辑在弹出的窗口里进行</p>
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <p className="text-sm text-foreground">
              按下面这个全局快捷键弹出快捷提示词窗口，在里面编辑 / 复制提示词：
            </p>
            <div className="flex items-center gap-2">
              <kbd className="rounded-md border border-border bg-muted px-3 py-1.5 font-mono text-sm font-semibold text-foreground">
                {shortcut}
              </kbd>
              <button
                type="button"
                className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
                onClick={() => navigate('/settings')}
              >
                修改快捷键
              </button>
            </div>
            <p className="text-xs text-muted-foreground">
              窗口弹出后的编辑、预设、复制等全部功能都在那个窗口里；本页（console 首页）
              不再内嵌编辑器。快捷键在「设置 → 窗口 → Global Shortcut」里自定义。
            </p>
          </div>

          {dataRoot && (
            <div className="flex flex-col gap-1 border-t border-border pt-3">
              <span className="text-xs font-medium text-muted-foreground">数据目录</span>
              <span
                className="break-all font-mono text-xs text-foreground"
                title={dataRoot}
              >
                {formatDisplayPath(dataRoot, meta?.home, meta?.platform, pathStyle)}
              </span>
            </div>
          )}

          <div className="flex gap-2 border-t border-border pt-4">
            <Button size="sm" onClick={() => navigate('/settings')}>
              打开设置
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
