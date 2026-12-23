import {
  loadConfig,
  saveConfig,
  getConfigFilePath,
  formatTimestamp,
  parseTimestamp,
  normalizeConfig,
  MAX_PORT,
  ALLOCATION_START,
  type AekPuhConfig,
  type AekPuhSettings,
  type ProjectRecord,
} from './state.js'
import { buildPortContext, findFirstFree, findConsecutiveRun, findFrontierPort, getPortBlockedReason } from './port-rules.js'

export type { AekPuhSettings } from './state.js'

export class AekPuhError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message)
  }
}

export type AekPuhUsedEntry = { port: number; project: string; purpose: string }
export type AekPuhBanEntry = { port: number; reason: string; at: string }
export type AekPuhReservedEntry = { port: number; purpose: string }
export type AekPuhProjectSummary = {
  name: string
  usedCount: number
  usedPorts: number[]
  span: null | { start: number; len: number; at: string }
  at: string
  touched: string
  gcEligible: boolean
}

export type AekPuhSnapshot = {
  configFile: string
  settings: AekPuhSettings
  allowedRanges: Array<[number, number]>
  forbiddenRanges: number[][]
  reservedPorts: Record<string, string>
  extraForbiddenPorts: number[]
  used: AekPuhUsedEntry[]
  banned: AekPuhBanEntry[]
  reserved: AekPuhReservedEntry[]
  projects: AekPuhProjectSummary[]
  firstFree: number | null
}

export type AekPuhSnapshotMeta = {
  configFile: string
  settings: AekPuhSettings
  used: AekPuhUsedEntry[]
  banned: AekPuhBanEntry[]
  reserved: AekPuhReservedEntry[]
  projects: AekPuhProjectSummary[]
  firstFree: number | null
  totalUsed: number
}

function normalizeProjectName(name: string): string {
  return name.trim().toLowerCase()
}

function parsePortValue(raw: unknown): number {
  const port = Number.parseInt(String(raw ?? ''), 10)
  if (!Number.isInteger(port) || port < 1 || port > MAX_PORT) {
    throw new AekPuhError(`端口必须是 1-${MAX_PORT} 的整数，收到: ${String(raw)}`, 'invalid-port')
  }
  return port
}

function projectUsedPortsMap(project: ProjectRecord): Array<[number, string]> {
  return Object.entries(project.used ?? {})
    .map(([key, purpose]) => [Number.parseInt(key, 10), purpose] as [number, string])
    .filter(([port]) => Number.isInteger(port) && port >= 1 && port <= MAX_PORT)
    .sort((a, b) => a[0] - b[0])
}

/**
 * aekpuh 引擎：配置读写 + 全部端口操作。不依赖 cordis Context——
 * CLI（bin/aekpuh.mjs）与宿主插件（src/service.ts + src/routes.ts）共用同一套实现。
 * 所有写操作落同一份槽内配置文件（`<activeSlotHome>/aekpuh/aekpuh-port-usage-record.json5`）。
 */
export class AekPuhEngine {
  snapshot(): AekPuhSnapshotMeta {
    const config = loadConfig()
    const ctx = buildPortContext(config)

    const used: AekPuhUsedEntry[] = []
    for (const [name, project] of Object.entries(config.projects ?? {})) {
      for (const [port, purpose] of projectUsedPortsMap(project)) {
        used.push({ port, project: name, purpose })
      }
    }
    used.sort((a, b) => a.port - b.port)

    const banned: AekPuhBanEntry[] = Object.entries(config.baned ?? {})
      .map(([port, value]) => ({
        port: Number.parseInt(port, 10),
        reason: value.reason,
        at: value.at,
      }))
      .filter(item => Number.isInteger(item.port))
      .sort((a, b) => a.port - b.port)

    const reserved: AekPuhReservedEntry[] = Object.entries(config.reservedPorts ?? {})
      .map(([port, purpose]) => ({ port: Number.parseInt(port, 10), purpose }))
      .filter(item => Number.isInteger(item.port))
      .sort((a, b) => a.port - b.port)

    const gcDays = config.settings.gcDays
    const cutoff = Date.now() - gcDays * 24 * 60 * 60 * 1000
    const projects: AekPuhProjectSummary[] = Object.entries(config.projects ?? {})
      .map(([name, project]) => {
        const usedPorts = projectUsedPortsMap(project).map(([port]) => port)
        const touched = parseTimestamp(project.touched)
        const gcEligible =
          usedPorts.length === 0 && !!touched && touched.getTime() <= cutoff
        return {
          name,
          usedCount: usedPorts.length,
          usedPorts,
          span: project.span ? { start: project.span.start, len: project.span.len, at: project.span.at } : null,
          at: project.at,
          touched: project.touched,
          gcEligible,
        }
      })
      .sort((a, b) => (a.usedPorts[0] ?? Infinity) - (b.usedPorts[0] ?? Infinity))

    const firstFree = findFirstFree(ctx, config, config.settings.start)

    return {
      configFile: getConfigFilePath(),
      settings: config.settings,
      used,
      banned,
      reserved,
      projects,
      firstFree,
      totalUsed: used.length,
    }
  }

  /** 改某端口的用途名称（用户在前端随时改名）。指定 project 则改该项目的登记；否则全局查属主。 */
  renamePortPurpose(port: number, purpose: string, projectName?: string | null): { port: number; project: string; purpose: string } {
    const value = purpose.trim()
    if (!value) {
      throw new AekPuhError('用途名称不能为空', 'invalid-purpose')
    }
    const config = loadConfig()
    let target: string | null = null
    if (projectName) {
      const key = normalizeProjectName(projectName)
      if (!config.projects[key]?.used[String(port)]) {
        throw new AekPuhError(`项目 ${key} 未登记端口 ${port}`, 'project-does-not-own-port')
      }
      target = key
    } else {
      for (const [name, project] of Object.entries(config.projects ?? {})) {
        if (project.used[String(port)]) {
          target = name
          break
        }
      }
    }
    if (!target) {
      throw new AekPuhError(`端口 ${port} 未被任何项目登记，无法改名（可先 \`aekpuh <项目名> use ${port} "用途"\` 登记）`, 'port-not-registered')
    }
    const project = config.projects[target]
    project.used[String(port)] = value
    project.touched = formatTimestamp()
    saveConfig(config)
    return { port, project: target, purpose: value }
  }

  ban(port: number, reason: string): { port: number; reason: string } {
    const value = reason.trim()
    if (!value) {
      throw new AekPuhError('禁用端口时必须提供原因', 'ban-reason-required')
    }
    const config = loadConfig()
    if (!config.baned) config.baned = {}
    config.baned[String(port)] = { reason: value, at: formatTimestamp() }
    saveConfig(config)
    return { port, reason: value }
  }

  unban(port: number): { port: number; wasBanned: boolean } {
    const config = loadConfig()
    const key = String(port)
    if (!config.baned?.[key]) {
      return { port, wasBanned: false }
    }
    delete config.baned[key]
    saveConfig(config)
    return { port, wasBanned: true }
  }

  /** 释放端口（全局查找属主）；带 span 完整性降级。返回实际释放的端口与未找到的端口。 */
  releasePorts(ports: number[]): { released: number[]; skipped: number[] } {
    const config = loadConfig()
    const released: number[] = []
    const skipped: number[] = []
    for (const port of ports) {
      let found = false
      for (const [name, project] of Object.entries(config.projects ?? {})) {
        if (project.used?.[String(port)]) {
          delete project.used[String(port)]
          project.touched = formatTimestamp()
          if (project.span && !project.used[String(project.span.start)]) {
            project.span = null
          }
          found = true
          released.push(port)
        }
      }
      if (!found) skipped.push(port)
    }
    if (released.length > 0) {
      saveConfig(config)
    }
    return { released, skipped }
  }

  releaseProject(name: string): { project: string; releasedPorts: number[] } {
    const config = loadConfig()
    const key = normalizeProjectName(name)
    if (!config.projects?.[key]) {
      throw new AekPuhError(`项目 ${key} 不存在`, 'project-not-found')
    }
    const releasedPorts = projectUsedPortsMap(config.projects[key]).map(([port]) => port)
    delete config.projects[key]
    saveConfig(config)
    return { project: key, releasedPorts }
  }

  registerProject(name: string): { name: string; firstFree: number | null } {
    const config = loadConfig()
    const key = normalizeProjectName(name)
    if (key.trim() === '') {
      throw new AekPuhError('项目名不能为空', 'invalid-project-name')
    }
    if (!config.projects[key]) {
      const now = formatTimestamp()
      config.projects[key] = { used: {}, span: null, at: now, touched: now }
    }
    saveConfig(config)
    const ctx = buildPortContext(config)
    return { name: key, firstFree: findFirstFree(ctx, config, config.settings.start) }
  }

  /** 登记使用某端口；port 传 null 时自动选（frontier 优先，全局最小兜底）。 */
  use(projectName: string, port: number | null, purpose: string): { port: number; project: string; autoChosen: boolean } {
    const value = purpose.trim()
    if (!value) {
      throw new AekPuhError('用途不能为空', 'invalid-purpose')
    }
    const config = loadConfig()
    const key = normalizeProjectName(projectName)
    if (!config.projects[key]) {
      const now = formatTimestamp()
      config.projects[key] = { used: {}, span: null, at: now, touched: now }
    }
    const project = config.projects[key]
    const ctx = buildPortContext(config)

    let chosen = port
    let autoChosen = false
    if (chosen === null) {
      chosen = findFrontierPort(ctx, project, config.settings.frontierWindow) ?? findFirstFree(ctx, config, config.settings.start)
      if (chosen === null) {
        throw new AekPuhError('没有可分配的端口', 'no-port-available')
      }
      autoChosen = true
    }

    const reason = getPortBlockedReason(ctx, config, chosen)
    if (reason) {
      const owner = ctx.portOwner.get(chosen)
      if (owner) {
        throw new AekPuhError(`端口 ${chosen} 不可用（${reason}），请改用其他端口或先 unuse ${chosen} 释放`, 'port-in-use')
      }
      throw new AekPuhError(`端口 ${chosen} 不可用: ${reason}`, 'port-unavailable')
    }

    project.used[String(chosen)] = value
    project.touched = formatTimestamp()
    saveConfig(config)
    return { port: chosen, project: key, autoChosen }
  }

  /** 稠密预留 N 个连续可用端口（monorepo 相邻子服务场景）。 */
  span(projectName: string, n: number, purpose?: string): { project: string; start: number; len: number; ports: number[] } {
    if (!Number.isInteger(n) || n < 1) {
      throw new AekPuhError('span 数量必须是正整数', 'invalid-span')
    }
    const config = loadConfig()
    const key = normalizeProjectName(projectName)
    if (!config.projects[key]) {
      const now = formatTimestamp()
      config.projects[key] = { used: {}, span: null, at: now, touched: now }
    }
    const project = config.projects[key]
    const ctx = buildPortContext(config)

    const start = findConsecutiveRun(ctx, config, n)
    if (start === null) {
      throw new AekPuhError(`找不到连续 ${n} 个全部可用的端口区间`, 'no-consecutive-run')
    }

    const now = formatTimestamp()
    const ports: number[] = []
    for (let port = start; port < start + n; port += 1) {
      project.used[String(port)] = purpose?.trim() || `span 预留（连续 ${n} 端口）`
      ports.push(port)
    }
    project.span = { start, len: n, at: now }
    project.touched = now
    saveConfig(config)
    return { project: key, start, len: n, ports }
  }

  /** 回收空闲超过 gcDays 且无在用端口的项目。dryRun 时不落盘。 */
  gc(dryRun = false): { reclaimed: string[]; dryRun: boolean } {
    const config = loadConfig()
    const gcDays = config.settings.gcDays
    const cutoff = Date.now() - gcDays * 24 * 60 * 60 * 1000
    const reclaimed: string[] = []
    for (const [name, project] of Object.entries(config.projects ?? {})) {
      if (Object.keys(project.used ?? {}).length !== 0) continue
      const touched = parseTimestamp(project.touched)
      if (!touched || touched.getTime() > cutoff) continue
      reclaimed.push(name)
    }
    if (!dryRun) {
      for (const name of reclaimed) {
        delete config.projects[name]
      }
      saveConfig(config)
    }
    return { reclaimed, dryRun }
  }

  /** 更新全局设置（start 不得低于 ALLOCATION_START；gcDays ≥ 1；frontierWindow ≥ 1）。 */
  patchSettings(patch: Partial<AekPuhSettings>): AekPuhSettings {
    const config = loadConfig()
    const merged: AekPuhConfig = { ...config, settings: { ...config.settings, ...patch } }
    const normalized = normalizeConfig(merged)
    saveConfig(normalized)
    return normalized.settings
  }
}
