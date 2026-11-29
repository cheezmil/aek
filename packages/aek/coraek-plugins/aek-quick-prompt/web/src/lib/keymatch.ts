// 快捷键解析 / 匹配工具（BQ23-2）。
// 快捷键解析 / 匹配：把 Electron accelerator 风格字符串（如 "Alt+Shift+G"、
// "Ctrl+Enter"）解析成修饰键集合 + 主键，并判断一个 KeyboardEvent 是否命中。
// 用于让设置页里可自定义的快捷键真正驱动编辑器的 keydown 逻辑。
//
// 支持的修饰键：Ctrl / Cmd(=Mac 的 Command, 也接受 Cmd) / Alt / Shift。
// 支持的主键：字母（a-z）、数字（0-9）、Enter、Escape、Tab、Backspace、
// Delete、Insert、Home/End/PageUp/PageDown、方向键（ArrowUp/Down/Left/Right）、
// 空格（Space）、F1-F12、标点等（按 KeyboardEvent.key 原样小写比较）。

export interface ParsedAccelerator {
  /** 期望按下的修饰键（小写）。 */
  modifiers: ReadonlySet<'ctrl' | 'alt' | 'shift' | 'meta'>
  /** 期望的主键（KeyboardEvent.key 的规范化形态，大写单字母 / 特殊键原名）。 */
  key: string
}

/** 修饰键的 KeyboardEvent 布尔属性映射。 */
const MODIFIER_FLAGS: Record<string, (e: KeyboardEvent) => boolean> = {
  ctrl: e => e.ctrlKey,
  alt: e => e.altKey,
  shift: e => e.shiftKey,
  meta: e => e.metaKey,
}

/** 特殊键名：KeyboardEvent.key 的规范大写形态。 */
const SPECIAL_KEYS = new Set([
  'Enter', 'Escape', 'Tab', 'Backspace', 'Delete', 'Insert',
  'Home', 'End', 'PageUp', 'PageDown',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'Space', 'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12',
])

function normalizeKey(raw: string): string {
  const t = raw.trim()
  if (!t) return ''
  // 字母 / 数字：统一大写单字符
  if (t.length === 1) return t.toUpperCase()
  if (SPECIAL_KEYS.has(t)) return t
  // 其它（标点等）：按 KeyboardEvent.key 原样
  return t
}

/**
 * 解析 "Ctrl+Alt+G" 风格字符串。无主键或全修饰键时返回 null（非法捕获）。
 * 解析失败 / 空串 → null。
 */
export function parseAccelerator(input: string | undefined | null): ParsedAccelerator | null {
  if (!input) return null
  const parts = input
    .split('+')
    .map(p => p.trim())
    .filter(Boolean)
  if (parts.length === 0) return null

  const modifiers = new Set<'ctrl' | 'alt' | 'shift' | 'meta'>()
  let key = ''
  for (const part of parts) {
    const lower = part.toLowerCase()
    if (lower === 'ctrl' || lower === 'control') {
      modifiers.add('ctrl')
    } else if (lower === 'cmd' || lower === 'command' || lower === 'meta') {
      modifiers.add('meta')
    } else if (lower === 'alt' || lower === 'option') {
      modifiers.add('alt')
    } else if (lower === 'shift') {
      modifiers.add('shift')
    } else {
      key = normalizeKey(part)
    }
  }
  if (!key) return null // 只有修饰键没有主键 → 无效
  return { modifiers, key }
}

/** 任意来源（DOM / monaco）的按键描述。 */
export interface KeyDescriptor {
  key: string
  ctrl: boolean
  alt: boolean
  shift: boolean
  meta: boolean
}

function descriptorFromEvent(e: KeyboardEvent): KeyDescriptor {
  return {
    key: e.key.length === 1 ? e.key.toUpperCase() : e.key,
    ctrl: e.ctrlKey,
    alt: e.altKey,
    shift: e.shiftKey,
    meta: e.metaKey,
  }
}

/**
 * 判断按键描述是否命中解析后的 accelerator。
 * 命中 = 主键匹配 且 修饰键集合完全一致（多按 / 少按修饰键都不命中）。
 */
export function descriptorMatches(parsed: ParsedAccelerator | null, d: KeyDescriptor): boolean {
  if (!parsed) return false
  if (d.key !== parsed.key) return false
  if (d.ctrl !== parsed.modifiers.has('ctrl')) return false
  if (d.alt !== parsed.modifiers.has('alt')) return false
  if (d.shift !== parsed.modifiers.has('shift')) return false
  if (d.meta !== parsed.modifiers.has('meta')) return false
  return true
}

/** 判断 DOM KeyboardEvent 是否命中解析后的 accelerator。 */
export function eventMatches(parsed: ParsedAccelerator | null, e: KeyboardEvent): boolean {
  return descriptorMatches(parsed, descriptorFromEvent(e))
}

/** 解析 + 匹配一步完成（供 DOM keydown handler 直接用）。 */
export function acceleratorMatches(input: string | undefined | null, e: KeyboardEvent): boolean {
  return eventMatches(parseAccelerator(input), e)
}

/**
 * 把 DOM / monaco 的 KeyboardEvent.code（如 "Enter"、"KeyG"、"Digit5"）
 * 映射成 accelerator 主键名（"Enter" / "G" / "5"）。monaco 的 onKeyDown
 * 事件没有 e.key，只有 e.code，故需此映射。
 */
export function codeToKey(code: string): string {
  if (!code) return ''
  if (code.startsWith('Key') && code.length === 3) return code.slice(3)
  if (code.startsWith('Digit') && code.length === 5) return code.slice(5)
  // Enter / Space / Escape / Tab / Backspace / Delete / 方向键 / F 键等：原样
  return code
}

/** 由 monaco 事件（code + 修饰键）构造 KeyDescriptor。 */
export function descriptorFromMonacoEvent(e: {
  code?: string
  ctrlKey: boolean
  altKey: boolean
  shiftKey: boolean
  metaKey: boolean
}): KeyDescriptor {
  return {
    key: codeToKey(e.code ?? ''),
    ctrl: e.ctrlKey,
    alt: e.altKey,
    shift: e.shiftKey,
    meta: e.metaKey,
  }
}

/**
 * 把 KeyboardEvent 捕获成 accelerator 字符串（KeyCapture 用）。
 * 返回形如 "Alt+Shift+G"；主键用规范名。至少一个修饰键才算有效捕获，
 * 否则（裸字母 / 裸功能键）返回 null 让调用方拒绝。
 */
export function captureAccelerator(e: KeyboardEvent): string | null {
  const parts: string[] = []
  if (e.ctrlKey) parts.push('Ctrl')
  if (e.metaKey) parts.push('Cmd')
  if (e.altKey) parts.push('Alt')
  if (e.shiftKey) parts.push('Shift')
  const key = normalizeKey(e.key)
  if (!key) return null
  // 裸键（无修饰键）不允许作为全局 / 提交快捷键，避免误触发
  if (parts.length === 0) return null
  parts.push(key)
  return parts.join('+')
}
