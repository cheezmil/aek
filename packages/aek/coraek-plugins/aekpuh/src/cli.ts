import path from 'node:path'
import process from 'node:process'
import { existsSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs'
import {
  getConfigFilePath,
  getDisplayConfigFilePath,
  loadConfig,
  saveConfig,
  formatTimestamp,
  parseTimestamp,
  MAX_PORT,
  type AekPuhConfig,
  type ProjectRecord,
} from './state.js'
import {
  buildPortContext,
  getPortBlockedReason,
  findFirstFree,
  findConsecutiveRun,
  findFrontierPort,
} from './port-rules.js'

const CLI_NAME = 'aekpuh'
const MARKER_FILE_NAME = '.aekpuh'
const COMMANDS = new Set(['help', '-h', '--help', 'ban', 'unban', 'unuse', 'baned', 'use', 'used', 'list', 'ls', 'span', 'gc'])

function normalizeProjectName(name: string): string {
  return name.trim().toLowerCase()
}

function parsePort(raw: string): number {
  const port = Number.parseInt(raw, 10)
  if (!Number.isInteger(port) || port < 1 || port > MAX_PORT) {
    throw new Error(`端口必须是 1-${MAX_PORT} 的整数，收到: ${raw}`)
  }
  return port
}

// ---------- 项目身份（.aekpuh 标记文件 + 环境变量 + 目录名兜底） ----------

// 从 cwd 逐级向上找 .aekpuh 标记文件（到达盘符/文件系统根时停止）
function findMarker(): { name: string; dir: string; markerFile: string } | null {
  let dir = process.cwd()
  for (;;) {
    const marker = path.join(dir, MARKER_FILE_NAME)
    if (existsSync(marker)) {
      const content = readFileSync(marker, 'utf8').trim()
      const name = content || path.basename(dir).toLowerCase()
      return {
        name,
        dir,
        markerFile: marker,
      }
    }
    const parent = path.dirname(dir)
    if (parent === dir) return null // 到达根目录
    dir = parent
  }
}

// 解析项目身份。
// 优先级: 显式项目名参数 > 环境变量 AEKPUH_PROJECT > .aekpuh 标记(向上查找) > 目录名兜底。
// 兜底仅在注册表中已存在同名项目时可用（写操作给出警告）；注册表里没有且 forWrite 时直接失败，
// 要求先 `aekpuh <项目名>` 登记或设置 AEKPUH_PROJECT，避免目录名拼错就静默新建项目。
function resolveIdentity(
  config: AekPuhConfig,
  explicitName: string | null,
  { forWrite = false }: { forWrite?: boolean } = {},
): { name: string; source: 'explicit' | 'env' | 'marker' | 'guessed' } {
  if (explicitName) {
    return { name: normalizeProjectName(explicitName), source: 'explicit' }
  }
  const envName = process.env.AEKPUH_PROJECT?.trim()
  if (envName) {
    return { name: normalizeProjectName(envName), source: 'env' }
  }
  const marker = findMarker()
  if (marker?.name) {
    return { name: normalizeProjectName(marker.name), source: 'marker' }
  }
  const cwd = process.cwd()
  const guessed = path.basename(cwd).toLowerCase()
  if (guessed && guessed !== '.' && config.projects?.[guessed]) {
    if (forWrite) {
      console.error(`警告: 当前目录没有 ${MARKER_FILE_NAME} 标记，按目录名猜测项目为 ${guessed}。`)
      console.error(`建议执行 \`${CLI_NAME} ${guessed}\` 创建标记文件，避免误操作。`)
    }
    return { name: guessed, source: 'guessed' }
  }
  if (!forWrite) {
    return { name: guessed || '(unknown)', source: 'guessed' }
  }
  throw new Error(
    `无法确定项目身份（目录名 "${guessed}" 未在注册表中登记）。` +
      `请先执行 \`${CLI_NAME} <项目名>\` 登记并创建 ${MARKER_FILE_NAME} 标记，` +
      '或设置环境变量 AEKPUH_PROJECT。',
  )
}

// 在 cwd 创建 .aekpuh 标记，并确保 .gitignore 忽略它
function createMarkerInCwd(name: string): void {
  const cwd = process.cwd()
  const markerFile = path.join(cwd, MARKER_FILE_NAME)
  if (!existsSync(markerFile)) {
    writeFileSync(markerFile, `${name}\n`, 'utf8')
    console.log(`已创建 ${markerFile}（内容: ${name}）`)
  }
  const gitignore = path.join(cwd, '.gitignore')
  if (
    existsSync(gitignore) &&
    !readFileSync(gitignore, 'utf8').split(/\r?\n/).some(line => line.trim() === MARKER_FILE_NAME)
  ) {
    appendFileSync(gitignore, `${MARKER_FILE_NAME}\n`, 'utf8')
    console.log(`已在 .gitignore 中追加 ${MARKER_FILE_NAME}`)
  }
}

function ensureProject(config: AekPuhConfig, name: string): ProjectRecord {
  const key = normalizeProjectName(name)
  if (!config.projects[key]) {
    const now = formatTimestamp()
    config.projects[key] = { used: {}, span: null, at: now, touched: now }
  }
  return config.projects[key]
}

function touchProject(project: ProjectRecord): void {
  project.touched = formatTimestamp()
}

function describeProject(project: ProjectRecord): string {
  const used = Object.entries(project.used ?? {})
    .map(([port, purpose]) => `${port} ${purpose}`)
    .join('、')
  return used ? used : '（无在用端口）'
}

// ---------- 各命令 ----------

function printHelp(): void {
  console.log(`${CLI_NAME} - 端口使用登记（全局配置: ${MARKER_FILE_NAME} 标记项目身份）`)
  console.log('')
  console.log('用法:')
  console.log(`  ${CLI_NAME}                    查询当前项目（按 .aekpuh 标记/目录名）`)
  console.log(`  ${CLI_NAME} <项目名>            登记项目并创建 .aekpuh 标记（幂等）`)
  console.log(`  ${CLI_NAME} use <端口> <用途>   标记当前项目使用某端口（端口需可用）`)
  console.log(`  ${CLI_NAME} use <用途>          不传端口时自动选: 优先贴项目已有端口后 frontier 增长，否则全局最小可用`)
  console.log(`  ${CLI_NAME} span <N> [用途]     为当前项目稠密预留 N 个连续可用端口（monorepo 相邻子服务）`)
  console.log(`  ${CLI_NAME} unuse <端口...>     释放一个或多个端口（全局查找属主）`)
  console.log(`  ${CLI_NAME} unuse <项目名>      释放整个项目`)
  console.log(`  ${CLI_NAME} gc                  回收空闲超过 gcDays 天且无在用端口的项目`)
  console.log(`  ${CLI_NAME} ban <端口> <原因>   禁用端口（全局）`)
  console.log(`  ${CLI_NAME} unban <端口>        解除禁用（全局）`)
  console.log(`  ${CLI_NAME} baned               列出禁用端口`)
  console.log(`  ${CLI_NAME} used                列出所有项目使用中的端口`)
  console.log(`  ${CLI_NAME} list                列出所有项目及在用端口`)
  console.log('')
  console.log('提示: 写操作（use/span/unuse/gc/登记）需先有项目身份: 目录含 .aekpuh 标记、AEKPUH_PROJECT 环境变量或显式项目名；')
  console.log('ban/unban/used/baned/list 任意目录可用。环境变量 AEKPUH_CONFIG 可指向自定义配置文件。')
}

function printQuery(config: AekPuhConfig): void {
  const ctx = buildPortContext(config)
  const identity = resolveIdentity(config, null, { forWrite: false })
  const name = identity.name
  const project = config.projects[name]
  const start = config.settings.start

  if (!project) {
    console.log(`项目名: ${name}（尚未登记）`)
    const first = findFirstFree(ctx, config, start)
    console.log(first ? `首个建议端口: ${first}` : '没有可分配的端口')
    console.log(`登记并创建标记: ${CLI_NAME} ${name}`)
    console.log(`配置文件: ${getDisplayConfigFilePath()}`)
    return
  }

  console.log(`项目名: ${name}（身份来源: ${identity.source}）`)
  console.log(`在用端口: ${describeProject(project)}`)
  if (project.span) {
    console.log(`span 预留: ${project.span.start}-${project.span.start + project.span.len - 1}（连续 ${project.span.len} 个）`)
  }
  const frontier = findFrontierPort(ctx, project, config.settings.frontierWindow)
  const fallback = findFirstFree(ctx, config, start)
  const next = frontier ?? fallback
  if (next) {
    const usedPorts = Object.keys(project.used ?? {})
      .map(key => Number.parseInt(key, 10))
      .filter(Number.isInteger)
    const maxUsed = usedPorts.length > 0 ? Math.max(...usedPorts) : null
    const hint = frontier && maxUsed !== null ? `（贴 ${maxUsed} 的 frontier 窗口内）` : '（全局最小可用）'
    console.log(`下一个建议端口: ${next}${hint}`)
  }
  console.log(`配置文件: ${getDisplayConfigFilePath()}`)
  console.log('')
  console.log(`使用提示: ${CLI_NAME} use <端口> <用途>  # 务必具体标记用途，例如: ${CLI_NAME} use 1260 "backend server"`)
}

function handleRegister(config: AekPuhConfig, rawName: string): void {
  const name = normalizeProjectName(rawName)
  ensureProject(config, name)
  saveConfig(config)
  // 只要 cwd 自己没有标记就创建（父目录有标记也没关系：monorepo 子目录可各自登记）
  if (!existsSync(path.join(process.cwd(), MARKER_FILE_NAME))) {
    createMarkerInCwd(name)
  }
  const ctx = buildPortContext(config)
  const first = findFirstFree(ctx, config, config.settings.start)
  console.log(`项目 ${name} 已登记。`)
  console.log(first ? `首个建议端口: ${first}` : '没有可分配的端口')
  console.log(`后续可用: ${CLI_NAME} use 1150 "backend server"`)
  console.log(`配置文件: ${getDisplayConfigFilePath()}`)
}

function handleUse(config: AekPuhConfig, args: string[]): void {
  // use <端口> <用途> 或 use <用途>（自动选端口）
  let port: number | null = null
  let rest = args
  if (args.length > 0 && /^\d+$/.test(args[0].trim())) {
    port = parsePort(args[0])
    rest = args.slice(1)
  }
  const purpose = rest.join(' ').trim()
  if (!purpose) {
    throw new Error(`用法: ${CLI_NAME} use <端口> <用途> 或 ${CLI_NAME} use <用途>（自动选端口）`)
  }

  const identity = resolveIdentity(config, null, { forWrite: true })
  const key = identity.name
  ensureProject(config, key)
  const project = config.projects[key]
  const ctx = buildPortContext(config)

  if (port === null) {
    const chosen =
      findFrontierPort(ctx, project, config.settings.frontierWindow) ?? findFirstFree(ctx, config, config.settings.start)
    if (!chosen) throw new Error('没有可分配的端口')
    port = chosen
    console.log(`未指定端口，自动选择: ${port}`)
  }

  const reason = getPortBlockedReason(ctx, config, port)
  if (reason) {
    const owner = ctx.portOwner.get(port)
    if (owner) {
      throw new Error(`端口 ${port} 不可用（${reason}），请改用其他端口或先 \`${CLI_NAME} unuse ${port}\` 释放`)
    }
    throw new Error(`端口 ${port} 不可用: ${reason}`)
  }

  project.used[String(port)] = purpose
  touchProject(project)
  saveConfig(config)

  console.log(`已标记端口 ${port} 被项目 ${key} 使用，用途: ${purpose}`)
  console.log(`配置文件: ${getDisplayConfigFilePath()}`)
}

function handleSpan(config: AekPuhConfig, args: string[]): void {
  if (args.length < 1) {
    throw new Error(`用法: ${CLI_NAME} span <数量> [用途]`)
  }
  const n = Number.parseInt(args[0], 10)
  if (!Number.isInteger(n) || n < 1) {
    throw new Error('span 数量必须是正整数')
  }
  const purpose = args.slice(1).join(' ').trim() || `span 预留（连续 ${n} 端口）`

  const identity = resolveIdentity(config, null, { forWrite: true })
  const key = identity.name
  ensureProject(config, key)
  const project = config.projects[key]
  const ctx = buildPortContext(config)

  const start = findConsecutiveRun(ctx, config, n)
  if (start === null) {
    throw new Error(`找不到连续 ${n} 个全部可用的端口区间`)
  }

  const now = formatTimestamp()
  for (let port = start; port < start + n; port += 1) {
    project.used[String(port)] = purpose
  }
  project.span = { start, len: n, at: now }
  touchProject(project)
  saveConfig(config)

  console.log(`已为项目 ${key} 预留连续端口: ${start}-${start + n - 1}`)
  console.log(`配置文件: ${getDisplayConfigFilePath()}`)
}

function handleUnuse(config: AekPuhConfig, args: string[]): void {
  if (args.length === 0) {
    console.log(`用法: ${CLI_NAME} unuse <端口...> 或 ${CLI_NAME} unuse <项目名>`)
    console.log(`  释放多个端口可一次传多个: ${CLI_NAME} unuse 1702 1703`)
    return
  }

  if (args.every(raw => /^\d+$/.test(raw.trim()))) {
    const released: string[] = []
    for (const raw of args) {
      const port = Number.parseInt(raw, 10)
      let found = false
      for (const [name, project] of Object.entries(config.projects ?? {})) {
        if (project.used?.[String(port)]) {
          delete project.used[String(port)]
          touchProject(project)
          // span 预留完整性校验: 有空缺则降级为普通记录
          if (project.span && !project.used[String(project.span.start)]) {
            project.span = null
          }
          found = true
          released.push(`${port}（项目 ${name}）`)
        }
      }
      if (!found) console.error(`端口 ${port} 未被任何项目使用，已跳过。`)
    }
    saveConfig(config)
    if (released.length > 0) {
      console.log(`已释放端口 ${released.join('、')}`)
      console.log(`配置文件: ${getDisplayConfigFilePath()}`)
    } else {
      console.log('没有端口被实际释放。')
    }
    return
  }

  if (args.length !== 1 || /^\d+$/.test(args[0].trim())) {
    throw new Error('多参数时请全部传端口号;释放整个项目请单独传项目名。')
  }

  const projectName = normalizeProjectName(args[0].trim())
  if (!config.projects?.[projectName]) {
    throw new Error(`项目 ${projectName} 不存在`)
  }
  delete config.projects[projectName]
  saveConfig(config)
  console.log(`已释放项目 ${projectName} 的全部登记`)
  console.log(`配置文件: ${getDisplayConfigFilePath()}`)
}

function handleGc(config: AekPuhConfig, args: string[]): void {
  const dryRun = args.includes('--dry-run')
  const gcDays = config.settings.gcDays ?? 30
  const now = Date.now()
  const cutoff = now - gcDays * 24 * 60 * 60 * 1000

  const reclaims: string[] = []
  for (const [name, project] of Object.entries(config.projects ?? {})) {
    if (Object.keys(project.used ?? {}).length !== 0) continue
    const touched = parseTimestamp(project.touched)
    if (!touched || touched.getTime() > cutoff) continue
    reclaims.push(name)
  }

  if (reclaims.length === 0) {
    console.log(`没有可回收项目（空闲超过 ${gcDays} 天且无在用端口）。`)
    return
  }

  console.log(`${dryRun ? '可回收（dry-run）' : '已回收'}项目: ${reclaims.join('、')}`)
  if (dryRun) {
    console.log(`去掉 --dry-run 实际回收: ${CLI_NAME} gc`)
    return
  }
  for (const name of reclaims) {
    delete config.projects[name]
  }
  saveConfig(config)
  console.log(`配置文件: ${getDisplayConfigFilePath()}`)
}

function handleBan(config: AekPuhConfig, args: string[]): void {
  if (args.length < 2) {
    throw new Error(`用法: ${CLI_NAME} ban <端口> <原因>`)
  }
  const port = parsePort(args[0])
  const reason = args.slice(1).join(' ').trim()
  if (!reason) {
    throw new Error('禁用端口时必须提供原因')
  }

  if (!config.baned) config.baned = {}
  config.baned[String(port)] = {
    reason,
    at: formatTimestamp(),
  }
  saveConfig(config)

  console.log(`已禁用端口 ${port}，原因: ${reason}`)
  console.log(`配置文件: ${getDisplayConfigFilePath()}`)
}

function handleUnban(config: AekPuhConfig, args: string[]): void {
  if (args.length !== 1) {
    throw new Error(`用法: ${CLI_NAME} unban <端口>`)
  }
  const port = parsePort(args[0])
  const key = String(port)

  if (!config.baned?.[key]) {
    console.log(`端口 ${port} 当前不在禁用列表中。`)
    return
  }

  delete config.baned[key]
  saveConfig(config)

  console.log(`已解除端口 ${port} 的禁用`)
  console.log(`配置文件: ${getDisplayConfigFilePath()}`)
}

function printBaned(config: AekPuhConfig): void {
  const entries = Object.entries(config.baned ?? {})
    .map(([port, value]) => ({
      port: Number.parseInt(port, 10),
      reason: value?.reason ?? '',
      at: value?.at ?? '',
    }))
    .filter(item => Number.isInteger(item.port))
    .sort((a, b) => a.port - b.port)

  if (entries.length === 0) {
    console.log('当前没有禁用端口。')
    return
  }

  console.log('禁用端口列表:')
  for (const item of entries) {
    console.log(`  ${item.port}: ${item.reason}${item.at ? ` (${item.at})` : ''}`)
  }
}

function printList(config: AekPuhConfig): void {
  const projects = Object.entries(config.projects ?? {}).sort((a, b) => {
    const firstUsed = (project: ProjectRecord) => {
      const ports = Object.keys(project.used ?? {})
        .map(key => Number.parseInt(key, 10))
        .filter(Number.isInteger)
        .sort((x, y) => x - y)
      return ports.length > 0 ? ports[0] : Number.POSITIVE_INFINITY
    }
    return firstUsed(a[1]) - firstUsed(b[1])
  })
  if (projects.length === 0) {
    console.log('当前没有已登记的项目。')
    return
  }

  const gcDays = config.settings.gcDays ?? 30
  const cutoff = Date.now() - gcDays * 24 * 60 * 60 * 1000
  console.log('已登记的项目:')
  for (const [name, project] of projects) {
    let line = `  ${name}: ${describeProject(project)}`
    if (project.span) {
      line += ` [span ${project.span.start}-${project.span.start + project.span.len - 1}]`
    }
    const touched = parseTimestamp(project.touched)
    if (Object.keys(project.used ?? {}).length === 0 && touched && touched.getTime() <= cutoff) {
      line += `（空闲超 ${gcDays} 天，可 aekpuh gc 回收）`
    }
    console.log(line)
  }
}

function printUsed(config: AekPuhConfig): void {
  const entries: Array<{ port: number; project: string; purpose: string }> = []
  for (const [name, project] of Object.entries(config.projects ?? {})) {
    const used = project?.used
    if (!used || typeof used !== 'object') continue
    for (const [portKey, purpose] of Object.entries(used)) {
      const port = Number.parseInt(portKey, 10)
      if (!Number.isInteger(port)) continue
      entries.push({ port, project: name, purpose })
    }
  }

  if (entries.length === 0) {
    console.log('当前没有任何项目标记使用中的端口。')
    return
  }

  entries.sort((a, b) => a.port - b.port)
  console.log('所有项目使用中的端口:')
  for (const item of entries) {
    console.log(`  ${item.port}: [${item.project}] ${item.purpose}`)
  }
  console.log(`共 ${entries.length} 个端口在用。`)
}

export function runCli(argv: string[] | undefined | null): void {
  try {
    const args = Array.isArray(argv) ? argv : []
    const first = args[0]

    if (first === 'help' || first === '-h' || first === '--help') {
      printHelp()
      return
    }

    const config = loadConfig()

    if (!first) {
      printQuery(config)
      return
    }

    const command = first.toLowerCase()

    if (command === 'ban') {
      handleBan(config, args.slice(1))
      return
    }
    if (command === 'unban') {
      handleUnban(config, args.slice(1))
      return
    }
    if (command === 'use') {
      handleUse(config, args.slice(1))
      return
    }
    if (command === 'span') {
      handleSpan(config, args.slice(1))
      return
    }
    if (command === 'unuse') {
      handleUnuse(config, args.slice(1))
      return
    }
    if (command === 'gc') {
      handleGc(config, args.slice(1))
      return
    }
    if (command === 'baned') {
      printBaned(config)
      console.log(`配置文件: ${getDisplayConfigFilePath()}`)
      return
    }
    if (command === 'used') {
      printUsed(config)
      console.log(`配置文件: ${getDisplayConfigFilePath()}`)
      return
    }
    if (command === 'list' || command === 'ls') {
      printList(config)
      console.log(`配置文件: ${getDisplayConfigFilePath()}`)
      return
    }

    if (COMMANDS.has(command)) {
      printHelp()
      return
    }

    // 未知命令视为项目名 → 登记
    handleRegister(config, first)
  } catch (error) {
    console.error(`${CLI_NAME} 执行失败: ${(error as Error).message}`)
    process.exitCode = 1
  }
}
