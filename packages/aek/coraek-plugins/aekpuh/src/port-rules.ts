import { MAX_PORT, type AekPuhConfig, type ProjectRecord } from './state.js'

export type PortContext = {
  available: Uint8Array
  portOwner: Map<number, string>
}

// v2 端口上下文：把白名单/黑名单/预留/手动禁用/各占用的端口合并成一张 65536 位的可用位图。
// 每次 CLI 启动构建一次，O(65535)，查询均为 O(1) 或 O(n) 扫描。
export function buildPortContext(config: AekPuhConfig): PortContext {
  const available = new Uint8Array(MAX_PORT + 1)

  for (const [start, end] of config.allowedRanges) {
    for (let port = start; port <= end; port += 1) {
      available[port] = 1
    }
  }
  for (const [start, end] of config.forbiddenRanges) {
    for (let port = start; port <= end; port += 1) {
      available[port] = 0
    }
  }
  for (const port of config.extraForbiddenPorts) {
    if (port >= 1 && port <= MAX_PORT) available[port] = 0
  }
  for (const portKey of Object.keys(config.reservedPorts)) {
    const port = Number.parseInt(portKey, 10)
    if (Number.isInteger(port) && port >= 1 && port <= MAX_PORT) available[port] = 0
  }
  for (const portKey of Object.keys(config.baned)) {
    const port = Number.parseInt(portKey, 10)
    if (Number.isInteger(port) && port >= 1 && port <= MAX_PORT) available[port] = 0
  }

  const portOwner = new Map<number, string>()
  for (const [name, project] of Object.entries(config.projects ?? {})) {
    for (const portKey of Object.keys(project.used ?? {})) {
      const port = Number.parseInt(portKey, 10)
      if (Number.isInteger(port) && port >= 1 && port <= MAX_PORT) {
        portOwner.set(port, name)
        available[port] = 0
      }
    }
  }

  return { available, portOwner }
}

export function isPortAvailable(ctx: PortContext, config: AekPuhConfig, port: number): boolean {
  return Number.isInteger(port) && port >= 1 && port <= MAX_PORT && ctx.available[port] === 1
}

// 诊断用：某端口当前为何不可用（可用时返回 null）
export function getPortBlockedReason(ctx: PortContext, config: AekPuhConfig, port: number): string | null {
  if (!Number.isInteger(port) || port < 1 || port > MAX_PORT) return `端口必须是 1-${MAX_PORT} 的整数`
  const inAllowed = config.allowedRanges.some(([start, end]) => port >= start && port <= end)
  if (!inAllowed) return '端口不在允许区间'
  if (config.forbiddenRanges.some(([start, end]) => port >= start && port <= end)) {
    return '端口位于禁止范围'
  }
  const owner = ctx.portOwner.get(port)
  if (owner) return `端口已被项目 ${owner} 使用`
  if (config.extraForbiddenPorts.includes(port)) return '端口命中额外禁用列表'
  const reserved = config.reservedPorts[String(port)]
  if (reserved) return `端口在文档中已占用: ${reserved}`
  const baned = config.baned[String(port)]
  if (baned) return `端口被手动禁用: ${baned.reason}`
  if (ctx.available[port] !== 1) return '端口当前不可用'
  return null
}

// 从 from（默认 settings.start）起找第一个可用端口
function toInt(value: unknown, fallback: number): number {
  const parsed = Number.parseInt(String(value ?? ''), 10)
  return Number.isFinite(parsed) ? parsed : fallback
}

export function findFirstFree(ctx: PortContext, config: AekPuhConfig, from?: number | string | null): number | null {
  const start = Math.max(toInt(config.settings?.start, 1150), toInt(from, 1))
  for (let port = start; port <= MAX_PORT; port += 1) {
    if (ctx.available[port] === 1) return port
  }
  return null
}

// 稠密打包：找第一个"连续 N 个全可用"的区段，返回起点（monorepo 相邻端口场景）
export function findConsecutiveRun(ctx: PortContext, config: AekPuhConfig, n: number): number | null {
  if (!Number.isInteger(n) || n < 1) return null
  const start = Math.max(toInt(config.settings?.start, 1150), 1)
  let runStart: number | null = null
  let runLen = 0
  for (let port = start; port <= MAX_PORT; port += 1) {
    if (ctx.available[port] === 1) {
      if (runLen === 0) runStart = port
      runLen += 1
      if (runLen === n) return runStart
    } else {
      runLen = 0
    }
  }
  return null
}

// frontier 增长：项目已有端口贴着 maxUsed+1 往 frontierWindow 内找第一个可用端口
export function findFrontierPort(ctx: PortContext, project: Pick<ProjectRecord, 'used'>, frontierWindow: number | undefined): number | null {
  const usedPorts = Object.keys(project.used ?? {})
    .map(key => Number.parseInt(key, 10))
    .filter(Number.isInteger)
  if (usedPorts.length === 0) return null
  const maxUsed = Math.max(...usedPorts)
  const win = typeof frontierWindow === 'number' && frontierWindow > 0 ? frontierWindow : 4
  for (let port = maxUsed + 1; port <= maxUsed + win && port <= MAX_PORT; port += 1) {
    if (ctx.available[port] === 1) return port
  }
  return null
}

export { MAX_PORT }
