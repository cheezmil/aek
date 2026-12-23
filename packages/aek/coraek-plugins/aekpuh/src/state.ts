import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import JSON5 from 'json5'
import YAML from 'yaml'
import { aekHomePath } from '@cheezmil/coraek/home'

/**
 * aekpuh 状态模型（v2）—— 由 aekpuh CLI（原 cheezmil-port-usage-history / cpuh）移植，
 * 数据文件逐字段兼容。
 *
 * 配置文件位置由 aek 槽清单决定（active slot 数据根下 `aekpuh/`，经
 * `@cheezmil/coraek/home` 解析，见 aek AGENTS.md §4「数据目录的位置由清单决定」），
 * 不再硬编码 `~/.aek/current`。调试 / 迁移可用环境变量 `AEKPUH_CONFIG` 指向自定义文件。
 */

export const MAX_PORT = 65535
export const ALLOCATION_START = 1150
export const CONFIG_FILE_NAME = 'aekpuh-port-usage-record.json5'
/** Pre-JSON5 twin (migrated on first load, then unlinked). */
export const CONFIG_LEGACY_FILENAME = 'aekpuh-port-usage-record.yml'

/**
 * 槽内默认配置文件：`<activeSlotHome>/aekpuh/aekpuh-port-usage-record.json5`。
 * 宿主在哪个槽跑，就落到哪个槽的数据根——next 槽宿主天然写 next 数据根。
 */
function defaultConfigFile(): string {
  return join(aekHomePath('aekpuh'), CONFIG_FILE_NAME)
}

export function getConfigFilePath(): string {
  return process.env.AEKPUH_CONFIG?.trim() || defaultConfigFile()
}

export function getDisplayConfigFilePath(): string {
  return getConfigFilePath()
}

export function formatTimestamp(date?: Date | null): string {
  const d = date ?? new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  const h = String(d.getHours()).padStart(2, '0')
  const min = String(d.getMinutes()).padStart(2, '0')
  const s = String(d.getSeconds()).padStart(2, '0')
  return `${y}${m}${day}-${h}${min}${s}`
}

export function parseTimestamp(ts: unknown): Date | null {
  const match = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/.exec(String(ts ?? ''))
  if (!match) return null
  return new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
    Number(match[6]),
  )
}

export type ProjectRecord = {
  used: Record<string, string>
  span: null | { start: number; len: number; at: string }
  at: string
  touched: string
}

export type AekPuhSettings = {
  start: number
  gcDays: number
  frontierWindow: number
}

export type AekPuhConfig = {
  version: number
  settings: AekPuhSettings
  allowedRanges: Array<[number, number]>
  forbiddenRanges: number[][]
  reservedPorts: Record<string, string>
  extraForbiddenPorts: number[]
  projects: Record<string, ProjectRecord>
  baned: Record<string, { reason: string; at: string }>
}

// 旧仓库项目名 → 现名（v1 文件里注册过自身时的键名迁移）
const LEGACY_PROJECT_NAME_ALIASES: Record<string, string> = {
  'cheezmil-port-usage-history': 'aekpuh',
}

// v2: 项目不再固定 10 端口段。项目 = { used: {port: purpose}, span: null | {start, len, at}, at, touched }
// 端口按需分配：首个端口 = 全局最小可用；后续端口优先贴着项目已有最大端口往后长（frontier 窗口内跳过空洞），
// 否则回退全局最小可用。span 命令用稠密打包预留 N 个连续端口（monorepo 相邻子服务场景）。
export function getDefaultConfig(): AekPuhConfig {
  return {
    version: 2,
    settings: {
      start: ALLOCATION_START,
      gcDays: 30,
      frontierWindow: 4,
    },
    allowedRanges: [[1024, MAX_PORT]],
    forbiddenRanges: [],
    reservedPorts: {},
    extraForbiddenPorts: [],
    projects: {},
    baned: {},
  }
}

function normalizeRanges(input: unknown): number[][] {
  if (!Array.isArray(input)) return []
  return input
    .filter((range): range is [number, number] => {
      if (!Array.isArray(range) || range.length !== 2) return false
      const [start, end] = range
      return (
        Number.isInteger(start) && Number.isInteger(end) && start >= 0 && end <= MAX_PORT && start <= end
      )
    })
    .map(range => [range[0], range[1]])
}

export function normalizeConfig(config: unknown): AekPuhConfig {
  const source = (config ?? {}) as Record<string, any>
  const defaults = getDefaultConfig()
  const settings = {
    start: Number.parseInt(source?.settings?.start, 10),
    gcDays: Number.parseInt(source?.settings?.gcDays, 10),
    frontierWindow: Number.parseInt(source?.settings?.frontierWindow, 10),
  }

  if (!Number.isInteger(settings.start) || settings.start < ALLOCATION_START) {
    settings.start = ALLOCATION_START
  }
  if (!Number.isInteger(settings.gcDays) || settings.gcDays < 1) {
    settings.gcDays = defaults.settings.gcDays
  }
  if (!Number.isInteger(settings.frontierWindow) || settings.frontierWindow < 1) {
    settings.frontierWindow = defaults.settings.frontierWindow
  }

  // v1 文件没有 allowedRanges 白名单（默认全可用）；v2 白名单为空时同样回退全可用，
  // 避免新文件缺失字段导致所有端口都被判定为"不在允许区间"。
  const allowedRanges: number[][] = source?.allowedRanges?.length
    ? normalizeRanges(source.allowedRanges)
    : (defaults.allowedRanges as number[][])
  const forbiddenRanges = normalizeRanges(source?.forbiddenRanges)

  const reservedPorts: Record<string, string> = {}
  if (source?.reservedPorts && typeof source.reservedPorts === 'object') {
    for (const [portKey, note] of Object.entries(source.reservedPorts)) {
      const port = Number.parseInt(portKey, 10)
      if (!Number.isInteger(port) || port < 1 || port > MAX_PORT) continue
      if (typeof note !== 'string' || !note.trim()) continue
      reservedPorts[String(port)] = note.trim()
    }
  }

  const extraForbiddenPorts: number[] = []
  if (Array.isArray(source?.extraForbiddenPorts)) {
    for (const value of source.extraForbiddenPorts) {
      const p = Number.parseInt(value, 10)
      if (Number.isInteger(p) && p >= 1 && p <= MAX_PORT) {
        extraForbiddenPorts.push(p)
      }
    }
  }

  const projects: Record<string, ProjectRecord> = {}
  if (source?.projects && typeof source.projects === 'object') {
    for (const [rawName, rawValue] of Object.entries(source.projects) as [string, unknown][]) {
      if (!rawName || typeof rawName !== 'string') continue
      let name = rawName.toLowerCase()
      if (LEGACY_PROJECT_NAME_ALIASES[name]) name = LEGACY_PROJECT_NAME_ALIASES[name]
      const value = rawValue as Record<string, any> | null
      if (!value) continue

      const used: Record<string, string> = {}
      if (value.used && typeof value.used === 'object') {
        for (const [portKey, purpose] of Object.entries(value.used)) {
          const port = Number.parseInt(portKey, 10)
          if (!Number.isInteger(port) || port < 1 || port > MAX_PORT) continue
          if (typeof purpose !== 'string' || !purpose.trim()) continue
          used[String(port)] = purpose.trim()
        }
      }

      // v1 的 from 字段在 v2 中作废（不再固定端口段）；v2 的 span 需与 used 一致，否则丢弃
      let span: ProjectRecord['span'] = null
      if (value.span && typeof value.span === 'object') {
        const start = Number.parseInt(value.span.start, 10)
        const len = Number.parseInt(value.span.len, 10)
        const consistent =
          Number.isInteger(start) &&
          Number.isInteger(len) &&
          len > 0 &&
          Array.from({ length: len }, (_, i) => used[String(start + i)]).every(Boolean)
        if (consistent) {
          span = { start, len, at: typeof value.span.at === 'string' ? value.span.at : formatTimestamp() }
        }
      }

      const at = typeof value.at === 'string' ? value.at : formatTimestamp()
      const touched = typeof value.touched === 'string' ? value.touched : at

      projects[name] = { used, span, at, touched }
    }
  }

  const baned: AekPuhConfig['baned'] = {}
  if (source?.baned && typeof source.baned === 'object') {
    for (const [portKey, rawValue] of Object.entries(source.baned) as [string, unknown][]) {
      const port = Number.parseInt(portKey, 10)
      if (!Number.isInteger(port) || port < 1 || port > MAX_PORT) continue
      const value = rawValue as Record<string, any> | null
      if (!value) continue
      const reason = typeof value.reason === 'string' ? value.reason.trim() : ''
      if (!reason) continue
      baned[String(port)] = {
        reason,
        at: typeof value.at === 'string' ? value.at : formatTimestamp(),
      }
    }
  }

  return {
    version: 2,
    settings,
    allowedRanges: allowedRanges as AekPuhConfig['allowedRanges'],
    forbiddenRanges,
    reservedPorts,
    extraForbiddenPorts,
    projects,
    baned,
  }
}

export function loadConfig(): AekPuhConfig {
  const file = getConfigFilePath()

  if (!existsSync(file)) {
    // Pre-JSON5 twin: the default slot file may still sit as `aekpuh-port-usage-record.yml`
    // (or under a custom `AEKPUH_CONFIG`). Migrate it once, then keep the JSON5 twin.
    const legacy = file === defaultConfigFile()
      ? join(dirname(file), CONFIG_LEGACY_FILENAME)
      : `${file}.yml`
    if (existsSync(legacy)) {
      let parsed: unknown
      try {
        parsed = YAML.parse(readFileSync(legacy, 'utf8'))
      } catch {
        return getDefaultConfig()
      }
      saveConfig(normalizeConfig(parsed ?? {}))
      try { unlinkSync(legacy) } catch { /* best effort */ }
      return normalizeConfig(parsed ?? {})
    }
    return getDefaultConfig()
  }

  const raw = readFileSync(file, 'utf8')
  let parsed: unknown
  try {
    parsed = raw.trim() ? JSON5.parse(raw) : null
  } catch (error) {
    throw new Error(`配置文件 JSON5 解析失败: ${file}\n${(error as Error).message}`)
  }
  return normalizeConfig(parsed ?? {})
}

// 原子写: 先写同目录临时文件再 rename。
// Windows 的 fs.renameSync 不能覆盖已存在文件，需要先删目标（小概率竞态可接受）。
export function saveConfig(config: AekPuhConfig): void {
  const normalized = normalizeConfig(config)
  const target = getConfigFilePath()
  mkdirSync(dirname(target), { recursive: true })
  const tmp = `${target}.tmp-${process.pid}`
  writeFileSync(tmp, `${JSON.stringify(normalized, null, 2)}\n`, 'utf8')
  if (process.platform === 'win32' && existsSync(target)) {
    unlinkSync(target)
  }
  renameSync(tmp, target)
  try {
    const legacy = target === defaultConfigFile()
      ? join(dirname(target), CONFIG_LEGACY_FILENAME)
      : `${target}.yml`
    if (existsSync(legacy)) unlinkSync(legacy)
  } catch { /* best effort */ }
}
