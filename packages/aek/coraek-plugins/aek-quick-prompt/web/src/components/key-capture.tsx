// 快捷键捕获组件（BQ24，框架版）。
// 捕获生命周期由 react-hotkeys-hook（3.5k★，MIT）的 useRecordHotkeys 托管：
// 录入态 / 按键防串（preventDefault + stopPropagation）/ 黑名单（Esc 取消不
// 被吞）/ keys 集合累计都由框架做。本组件只补两件事：
// 1. 提交时机——按下「主键」（非修饰键）的瞬间提交：此刻框架 keys 集合
//    = 已按住的修饰键 ∪ 主键，拼出的就是完整组合。纯修饰键按下（单独按
//    Ctrl 等）忽略，不产生 "Ctrl+Control" 这类垃圾值（BQ24 修捕获 bug）。
// 2. 平台化显示——输入框展示 formatHotkeyDisplay（mac ⌃⌥⇧⌘ 符号 / 其它
//    Ctrl/Alt/Shift 名），而非裸 accelerator 串。
// Esc = 取消捕获（黑名单，框架不拦截，本组件监听并停止）。
import { useEffect, useState } from 'react'
import { useRecordHotkeys } from 'react-hotkeys-hook'
import {
  assembleHotkey,
  formatHotkeyDisplay,
  isMacOS,
  isModifierKey,
  mapCode,
  normalizeHotkey,
  parseHotkey,
} from '@/lib/keymatch'
import { useI18n } from '../i18n'

interface KeyCaptureProps {
  /** 当前快捷键值（react-hotkeys-hook 格式，如 "alt+shift+g"）。 */
  value: string
  /** 捕获到合法组合键时回传（规范化串）。 */
  onChange: (hotkey: string) => void
  /** 缺省值：非缺省时显示「恢复默认」；点击 = onChange(defaultValue 规范化)。 */
  defaultValue?: string
  /** 全局快捷键类 = true：必须含至少一个修饰键；编辑器内键（裸 Enter 合法）= false。 */
  requireModifier?: boolean
  /** 捕获态提示文案。 */
  placeholder?: string
}

export function KeyCapture({ value, onChange, defaultValue, requireModifier = false, placeholder }: KeyCaptureProps) {
  const { t, tf } = useI18n()
  const [capturing, setCapturing] = useState(false)
  const [hint, setHint] = useState('')
  const [keys, { start, stop, isRecording }] = useRecordHotkeys(false, ['escape'])

  // 提交 / 取消监听（捕获阶段，先于框架的 document 监听，保证 commit 后
  // 框架 stop() 已生效、本次按键不重复入集合）。
  useEffect(() => {
    if (!capturing) return
    const onDown = (e: KeyboardEvent) => {
      const code = e.code ?? ''
      if (e.key === 'Escape') {
        stop()
        setCapturing(false)
        setHint('')
        return
      }
      // 纯修饰键按下：忽略（组合还没按完，等主键）
      if (isModifierKey(code) || isModifierKey(e.key)) return
      const primary = mapCode(code)
      if (!primary) {
        setHint(t('key.invalidKey'))
        stop()
        setCapturing(false)
        return
      }
      const acc = assembleHotkey(keys, primary)
      const parsed = parseHotkey(acc)
      if (requireModifier && (parsed === null || parsed.modifiers.size === 0)) {
        setHint(t('key.needsModifier'))
        stop()
        setCapturing(false)
        return
      }
      onChange(acc)
      stop()
      setCapturing(false)
      setHint('')
    }
    document.addEventListener('keydown', onDown, true)
    return () => document.removeEventListener('keydown', onDown, true)
  }, [capturing, keys, onChange, requireModifier, stop, t])

  // 框架 isRecording 与本地 capturing 状态同步（框架 stop() 后回落）。
  useEffect(() => {
    if (!isRecording && capturing) setCapturing(false)
  }, [isRecording, capturing])

  const display = formatHotkeyDisplay(value, isMacOS())
  const normalizedDefault = defaultValue !== undefined ? normalizeHotkey(defaultValue) : ''
  const isModified =
    normalizedDefault !== '' && normalizeHotkey(value) !== normalizedDefault

  return (
    <div className="flex flex-wrap items-center gap-2">
      <input
        type="text"
        readOnly
        value={capturing ? '' : display}
        placeholder={capturing ? (hint || t('key.capturing')) : placeholder ?? t('key.clickToCapture')}
        aria-label={t('key.label')}
        onClick={() => {
          setHint('')
          setCapturing(true)
          start()
        }}
        className="h-9 w-56 cursor-pointer rounded-md border border-input bg-muted/40 px-3 font-mono text-sm text-foreground outline-none focus:ring-1 focus:ring-primary"
      />
      {capturing && <span className="text-xs text-primary">{hint || t('key.capturing')}</span>}
      {!capturing && isModified && (
        <button
          type="button"
          onClick={() => onChange(normalizedDefault)}
          className="cursor-pointer text-xs text-muted-foreground underline hover:text-foreground"
          title={tf('key.resetTitle', { display: formatHotkeyDisplay(normalizedDefault, isMacOS()) })}
        >
          {t('key.resetDefault')}
        </button>
      )}
    </div>
  )
}
