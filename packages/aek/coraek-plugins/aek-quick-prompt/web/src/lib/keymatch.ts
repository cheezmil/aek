// 快捷键解析 / 匹配 / 显示工具（BQ24，基于 react-hotkeys-hook 框架格式）。
//
// 快捷键统一用 react-hotkeys-hook（3.5k★，MIT）的字符串格式存储与交换：
// 小写、`+` 分隔、`mod` 跨平台别名（mac = ⌘/Cmd，win/linux = Ctrl）。
// 框架负责「录入」（useRecordHotkeys 按键捕获，见 components/key-capture.tsx）；
// 本文件负责「解析 / 匹配 / 显示」三件框架未导出的事（框架只导出
// useHotkeys / useRecordHotkeys / HotkeysProvider，解析器 parseHotkeys 非公共 API）。
//
// 支持的修饰键：ctrl / alt / shift / meta / mod（mod 按平台解析：
// macOS 上 = meta/⌘，其它平台 = ctrl）。
// 支持的主键：字母、数字、enter、escape、tab、backspace、delete、home/end、
// pageup/pagedown、arrows、space、f1-f12、标点（mapCode 形式：
// `Key`/`Digit`/`Numpad` 前缀剥掉后小写，与框架 mapCode 对齐）。

export interface ParsedHotkey {
  /** 期望按下的修饰键（小写，可能含 'mod'）。 */
  modifiers: ReadonlySet<'ctrl' | 'alt' | 'shift' | 'meta' | 'mod'>
  /** 期望的主键（mapCode 规范形态，如 'g' / 'enter' / '5'）。 */
  key: string
  /** 原始输入串。 */
  raw: string
}

/** 修饰键的规范化顺序（重组 / 拼接用）。 */
const MOD_ORDER = ['ctrl', 'alt', 'shift', 'meta', 'mod'] as const
type ModName = (typeof MOD_ORDER)[number]

/** 修饰键别名映射（'control'→'ctrl'、'cmd'/'command'→'mod'）。 */
const MOD_ALIAS: Record<string, ModName> = {
  ctrl: 'ctrl',
  control: 'ctrl',
  alt: 'alt',
  option: 'alt',
  shift: 'shift',
  meta: 'meta',
  cmd: 'mod',
  command: 'mod',
  mod: 'mod',
}

/**
 * 该 KeyboardEvent.code / key 值归一后是哪个修饰键别名（'ctrl'/'alt'/'shift'
 * /'meta'/'mod'）；非修饰键返回 null。捕获「双击修饰键」（BQ35-1）时用。
 */
export function modifierAliasOf(codeOrKey: string): ModName | null {
  const c = codeOrKey.toUpperCase()
  if (!c) return null
  if (c === 'META' || c === 'OS' || c.startsWith('META')) return 'meta'
  if (c === 'CONTROL' || c.startsWith('CONTROL')) return 'ctrl'
  if (c === 'ALT' || c.startsWith('ALT')) return 'alt'
  if (c === 'SHIFT' || c.startsWith('SHIFT')) return 'shift'
  if (c === 'CMD' || c === 'COMMAND' || c === 'MOD') return 'mod'
  return null
}

/** 主键名映射（与框架 parseHotkeys.mapCode 对齐）。 */
const MAPPED_KEYS: Record<string, string> = {
  esc: 'escape',
  return: 'enter',
  left: 'arrowleft',
  right: 'arrowright',
  up: 'arrowup',
  down: 'arrowdown',
  shiftleft: 'shift',
  shiftright: 'shift',
  altright: 'alt',
  altleft: 'alt',
  metaleft: 'meta',
  metaright: 'meta',
  osleft: 'meta',
  osright: 'meta',
  controlleft: 'ctrl',
  controlright: 'ctrl',
}

/**
 * 与 react-hotkeys-hook 的 mapCode 对齐：`KeyG`→`g`、`Digit5`→`5`、
 * `Numpad5`→`5`、`Enter`→`enter`（小写规范名）。
 */
export function mapCode(key: string): string {
  const t = key.trim()
  if (!t) return ''
  const lowered = t.toLowerCase()
  return (MAPPED_KEYS[lowered] || lowered).replace(/key|digit|numpad/, '')
}

/** 该 KeyboardEvent.key / code 值是否是修饰键（纯修饰键按下不算有效捕获）。 */
export function isModifierKey(codeOrKey: string): boolean {
  if (!codeOrKey) return false
  const c = codeOrKey.toUpperCase()
  return (
    c === 'SHIFT' || c.startsWith('SHIFT') ||
    c === 'ALT' || c.startsWith('ALT') ||
    c === 'CONTROL' || c.startsWith('CONTROL') ||
    c === 'META' || c.startsWith('META') ||
    c === 'OS' || c.startsWith('OS')
  )
}

/**
 * BQ35-1: 该值是否为「X+X 同修饰键」双击触发器（小写框架形式：
 * "alt+alt" / "option+option" / "mod+mod" / "ctrl+ctrl" / "shift+shift"）。
 * 无主键但合法：壳按 "X+X" 路由到 uiohook HID 事件流双击检测器
 * （双击该修饰键呼出窗口），不进 Carbon 加速器表。
 */
export function isDoubleTapHotkey(input: string | null | undefined): boolean {
  const tokens = (input ?? '')
    .trim()
    .toLowerCase()
    .split('+')
    .map((t) => t.trim())
    .filter(Boolean)
  return tokens.length === 2 && tokens[0] === tokens[1] && MOD_ALIAS[tokens[0]] !== undefined
}

/**
 * 解析 react-hotkeys-hook 格式串（"alt+shift+g" / "mod+enter" / 旧式
 * "Alt+Shift+G" / "Ctrl+Enter" 都能解析）。无主键（纯修饰键 / 空串）→ null。
 * BQ35-1 例外："X+X" 同修饰键对是合法的双击触发器，编码为
 * modifiers={alias} + key=alias（让 normalizeHotkey 重组幂等）。
 */
export function parseHotkey(input: string | null | undefined): ParsedHotkey | null {
  const raw = (input ?? '').trim()
  if (!raw) return null
  const tokens = raw
    .toLowerCase()
    .split('+')
    .map((t) => t.trim())
    .filter(Boolean)
  if (isDoubleTapHotkey(raw)) {
    const alias = MOD_ALIAS[tokens[0]]
    return { modifiers: new Set([alias]), key: alias, raw }
  }
  const modifiers = new Set<ModName>()
  let key = ''
  for (const tok of tokens) {
    const alias = MOD_ALIAS[tok]
    if (alias) {
      modifiers.add(alias)
      continue
    }
    const mapped = mapCode(tok)
    if (mapped) key = mapped
  }
  if (!key) return null
  return { modifiers, key, raw }
}

/**
 * 规范化重组：修饰键按固定顺序 + 主键（"ctrl+alt+shift+meta+mod+key" 子集）。
 * 解析失败 / 空 → ''。幂等（已规范化的输入原样输出，仅顺序固定）。
 */
export function normalizeHotkey(input: string | null | undefined): string {
  const parsed = parseHotkey(input)
  if (!parsed) return ''
  const parts: string[] = MOD_ORDER.filter((m) => parsed.modifiers.has(m))
  parts.push(parsed.key)
  return parts.join('+')
}

/** 事件匹配所需的字段（DOM KeyboardEvent / monaco 事件都满足）。 */
export interface KeyLikeEvent {
  code?: string
  key?: string
  ctrlKey: boolean
  altKey: boolean
  shiftKey: boolean
  metaKey: boolean
}

/** 匹配时用到的「有效修饰键」（macOS 上 ctrl/meta/mod 归并为 command）。 */
type EffMod = 'ctrl' | 'alt' | 'shift' | 'meta' | 'command'

/**
 * 把期望的修饰键集合归并到「有效修饰键」：
 * - macOS：ctrl / meta / mod 三者都算「命令修饰键」，归并为单一 `command`
 *   （这样无论用户存的是 'ctrl+enter' / 'meta+enter' / 'mod+enter'，
 *   在 mac 上按 ⌘ 或 Ctrl 都命中；BQ31 弹窗 ⌘+回车 不识别的根因修复）。
 * - 非 mac：mod 展开为 ctrl（框架语义），ctrl / meta(Win) 各自独立不混淆。
 */
function collapseCommand(modifiers: ReadonlySet<ModName>, isMac: boolean): Set<EffMod> {
  const out = new Set<EffMod>()
  for (const m of modifiers) {
    if (isMac) {
      if (m === 'ctrl' || m === 'meta' || m === 'mod') out.add('command')
      else out.add(m)
    } else {
      out.add(m === 'mod' ? 'ctrl' : m)
    }
  }
  return out
}

/** 把事件的修饰键布尔归并成「有效修饰键」集合（与 collapseCommand 对称）。 */
function actualCommandModifiers(ev: { ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean }, isMac: boolean): Set<EffMod> {
  const out = new Set<EffMod>()
  if (isMac) {
    if (ev.ctrlKey || ev.metaKey) out.add('command')
  } else {
    if (ev.ctrlKey) out.add('ctrl')
    if (ev.metaKey) out.add('meta')
  }
  if (ev.altKey) out.add('alt')
  if (ev.shiftKey) out.add('shift')
  return out
}

/**
 * 精确匹配：主键一致 且 修饰键集合完全一致（多按 / 少按都不命中）。
 * 修饰键按平台归并（macOS 上 ctrl/meta/mod 等价，见 collapseCommand）。
 */
export function matchHotkey(parsed: ParsedHotkey, ev: KeyLikeEvent, isMac: boolean): boolean {
  const targetKey = mapCode(ev.code && ev.code !== 'Unidentified' ? ev.code : ev.key ?? '')
  if (targetKey !== parsed.key) return false
  const expected = collapseCommand(parsed.modifiers, isMac)
  const actual = actualCommandModifiers(ev, isMac)
  if (expected.size !== actual.size) return false
  for (const m of expected) if (!actual.has(m)) return false
  return true
}

/** 解析 + 匹配一步完成（DOM / monaco keydown handler 直接用）。 */
export function hotkeyMatches(
  input: string | null | undefined,
  ev: KeyLikeEvent,
  isMac: boolean,
): boolean {
  const parsed = parseHotkey(input)
  if (!parsed) return false
  return matchHotkey(parsed, ev, isMac)
}

/** navigator 判定 macOS（与框架 isMacOS 同式，排除移动设备）。 */
export function isMacOS(): boolean {
  if (typeof navigator === 'undefined') return false
  return /mac/i.test(navigator.userAgent) && !/iphone|ipad|ipod/i.test(navigator.userAgent)
}

/**
 * 平台感知的显示名（用户投诉「alt 不是所有系统的快捷键词」—— 由框架
 * 统一管的称呼：macOS 显示 ⌃⌥⇧⌘ 符号序，其它平台显示 Ctrl/Alt/Shift/Win 名序）。
 * 无法解析时回显原串。
 */
export function formatHotkeyDisplay(input: string | null | undefined, isMac: boolean): string {
  const parsed = parseHotkey(input)
  if (!parsed) return (input ?? '').trim()
  // BQ35-1: "X+X" 双击触发器 —— 主键就是修饰键本身，显示成「双写」
  // （mac ⌥⌥ / 非 mac Alt+Alt），提示语见 i18n key.doubleTap。
  if (MOD_ORDER.includes(parsed.key as ModName) && parsed.modifiers.has(parsed.key as ModName)) {
    const m = parsed.key as ModName
    const label =
      m === 'ctrl' ? (isMac ? '⌃' : 'Ctrl')
      : m === 'alt' ? (isMac ? '⌥' : 'Alt')
      : m === 'shift' ? (isMac ? '⇧' : 'Shift')
      : m === 'meta' ? (isMac ? '⌘' : 'Win')
      : (isMac ? '⌘' : 'Ctrl')
    return isMac ? label + label : label + '+' + label
  }
  const mod = (m: ModName): string | null => {
    if (!parsed.modifiers.has(m)) return null
    switch (m) {
      case 'ctrl':
        return isMac ? '⌃' : 'Ctrl'
      case 'alt':
        return isMac ? '⌥' : 'Alt'
      case 'shift':
        return isMac ? '⇧' : 'Shift'
      case 'meta':
        return isMac ? '⌘' : 'Win'
      case 'mod':
        return isMac ? '⌘' : 'Ctrl'
    }
  }
  const mods = isMac
    ? (MOD_ORDER as readonly ModName[]).map(mod).filter((x): x is string => x !== null)
    : (['ctrl', 'alt', 'shift', 'meta', 'mod'] as readonly ModName[]).map(mod).filter((x): x is string => x !== null)
  const keyName = displayKeyName(parsed.key, isMac)
  return [...mods, keyName].join(isMac ? '' : '+')
}

const SPECIAL_DISPLAY: Record<string, { mac: string; win: string }> = {
  enter: { mac: '⏎', win: 'Enter' },
  escape: { mac: '⎋', win: 'Esc' },
  tab: { mac: '⇥', win: 'Tab' },
  space: { mac: '␣', win: 'Space' },
  backspace: { mac: '⌫', win: 'Backspace' },
  delete: { mac: '⌦', win: 'Del' },
  home: { mac: '↖', win: 'Home' },
  end: { mac: '↘', win: 'End' },
  pageup: { mac: '⇞', win: 'PgUp' },
  pagedown: { mac: '⇟', win: 'PgDn' },
  arrowleft: { mac: '←', win: '←' },
  arrowright: { mac: '→', win: '→' },
  arrowup: { mac: '↑', win: '↑' },
  arrowdown: { mac: '↓', win: '↓' },
}

function displayKeyName(key: string, isMac: boolean): string {
  const special = SPECIAL_DISPLAY[key]
  if (special) return isMac ? special.mac : special.win
  if (/^f\d{1,2}$/.test(key)) return key.toUpperCase()
  if (key.length === 1) return key.toUpperCase()
  return key
}

/**
 * 由框架 useRecordHotkeys 的 `keys` 集合 + 主键组装 accelerator 字符串
 * （修饰键取集合里的修饰键 ∪ 主键，规范化输出）。
 */
export function assembleHotkey(keys: Iterable<string>, primaryKey: string): string {
  const parts: string[] = []
  for (const k of keys) {
    // 框架 useRecordHotkeys(useKey=false) 存的是 code 形态（shiftleft/controlleft…），
    // 而 MOD_ALIAS 只认规范名（shift/ctrl…）。先经 mapCode 归一（shiftleft→shift），
    // 再查 MOD_ALIAS，否则按住的修饰键会被丢掉（BQ24 捕获 bug 根因）。
    const norm = mapCode(k)
    const alias = norm ? MOD_ALIAS[norm] : undefined
    if (alias && MOD_ORDER.includes(alias)) parts.push(alias)
  }
  parts.push(primaryKey)
  return normalizeHotkey(parts.join('+'))
}
