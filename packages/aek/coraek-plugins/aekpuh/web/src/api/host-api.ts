/**
 * REST client for the aekpuh host API (`/api/aek/aekpuh`, served host-side
 * by `src/routes.ts` of this plugin). The SPA runs in the host's own origin
 * (webui iframe / desktop loadURL), so same-origin fetch needs no auth.
 */

export interface AekPuhMeta {
  protocol: string
  configFile: string
  settings: AekPuhSettings
  /** 当前槽 skill hub 里 aekpuh skill 的绝对目录；不存在时为 null。 */
  skillPath?: string | null
  hosts?: { webui?: boolean; electron?: boolean }
}

export interface AekPuhSettings {
  start: number
  gcDays: number
  frontierWindow: number
}

export interface AekPuhUsedEntry {
  port: number
  project: string
  purpose: string
}

export interface AekPuhBanEntry {
  port: number
  reason: string
  at: string
}

export interface AekPuhReservedEntry {
  port: number
  purpose: string
}

export interface AekPuhProjectSummary {
  name: string
  usedCount: number
  usedPorts: number[]
  span: null | { start: number; len: number; at: string }
  at: string
  touched: string
  gcEligible: boolean
}

export interface AekPuhSnapshot {
  configFile: string
  settings: AekPuhSettings
  used: AekPuhUsedEntry[]
  banned: AekPuhBanEntry[]
  reserved: AekPuhReservedEntry[]
  projects: AekPuhProjectSummary[]
  firstFree: number | null
  totalUsed: number
}

interface ApiErrorBody {
  code?: string
  message?: string
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/aek/aekpuh/${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  })
  if (!res.ok) {
    let detail = ''
    try {
      const body = (await res.json()) as ApiErrorBody
      detail = body.message ? `: ${body.message}` : ''
    } catch {
      /* non-JSON error body */
    }
    throw new Error(`HTTP ${res.status} ${path}${detail}`)
  }
  return (await res.json()) as T
}

function post(path: string, body: unknown): Promise<unknown> {
  return request(path, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

function put(path: string, body: unknown): Promise<unknown> {
  return request(path, {
    method: 'PUT',
    body: JSON.stringify(body),
  })
}

export const host = {
  meta: () => request<AekPuhMeta>('meta'),
  snapshot: () => request<AekPuhSnapshot>('ports'),

  renamePortPurpose(port: number, purpose: string, project?: string | null) {
    return put('ports/purpose', { port, purpose, ...(project ? { project } : {}) }) as Promise<{
      port: number
      project: string
      purpose: string
    }>
  },
  banPort(port: number, reason: string) {
    return post('ports/ban', { port, reason }) as Promise<{ port: number; reason: string }>
  },
  unbanPort(port: number) {
    return post('ports/unban', { port }) as Promise<{ port: number; wasBanned: boolean }>
  },
  releasePorts(ports: number[]) {
    return post('ports/release', { ports }) as Promise<{ released: number[]; skipped: number[] }>
  },
  usePort(project: string, port: number | null, purpose: string) {
    return post('ports/use', { project, port, purpose }) as Promise<{
      port: number
      project: string
      autoChosen: boolean
    }>
  },
  spanPort(project: string, n: number, purpose?: string) {
    return post('ports/span', { project, n, ...(purpose ? { purpose } : {}) }) as Promise<{
      project: string
      start: number
      len: number
      ports: number[]
    }>
  },
  registerProject(name: string) {
    return post('projects/register', { name }) as Promise<{ name: string; firstFree: number | null }>
  },
  releaseProject(name: string) {
    return post('projects/release', { name }) as Promise<{ project: string; releasedPorts: number[] }>
  },
  gc(dryRun: boolean) {
    return post('gc', { dryRun }) as Promise<{ reclaimed: string[]; dryRun: boolean }>
  },
  patchSettings(patch: Partial<AekPuhSettings>) {
    return put('settings', patch) as Promise<AekPuhSettings>
  },
}
