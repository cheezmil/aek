// 快捷键捕获组件（BQ23-2）。
// 快捷键捕获：点击 / 聚焦后按下组合键即被记录成 Electron accelerator 风格字符串
// （如 "Alt+Shift+G"）。取代旧的自由文本输入 —— 文本输入既不能识别真实按键、
// 也常写出壳层 globalShortcut.register 解析不了的格式，导致快捷键注册失败。
// 只接受带至少一个修饰键的组合（裸字母 / 裸功能键不捕获，防误触发）。
// Esc = 取消捕获、恢复原值。
import { useEffect, useRef, useState } from 'react'
import { captureAccelerator } from '@/lib/keymatch'

interface KeyCaptureProps {
  /** 当前 accelerator 值（如 "Alt+Shift+G"）。 */
  value: string
  /** 捕获到合法组合键时回传。 */
  onChange: (accelerator: string) => void
  /** 捕获态提示文案。 */
  placeholder?: string
}

export function KeyCapture({ value, onChange, placeholder }: KeyCaptureProps) {
  const [capturing, setCapturing] = useState(false)
  const [hint, setHint] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!capturing) return
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Escape') {
        setCapturing(false)
        setHint('')
        return
      }
      const acc = captureAccelerator(e)
      if (acc) {
        onChange(acc)
        setHint('')
      } else {
        setHint('需含 Ctrl / Alt / Cmd / Shift 之一')
      }
      setCapturing(false)
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [capturing, onChange])

  return (
    <div className="flex flex-wrap items-center gap-2">
      <input
        ref={inputRef}
        type="text"
        readOnly
        value={capturing ? '' : value}
        placeholder={placeholder ?? '点击后按下组合键'}
        aria-label="快捷键"
        onClick={() => {
          setCapturing(true)
          setHint('')
        }}
        className="h-9 w-56 cursor-pointer rounded-md border border-input bg-muted/40 px-3 font-mono text-sm text-foreground outline-none focus:ring-1 focus:ring-primary"
      />
      {capturing && (
        <span className="text-xs text-primary">
          {hint || '按下组合键（Esc 取消）…'}
        </span>
      )}
    </div>
  )
}
