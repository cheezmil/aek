/**
 * `host-api` — the single electronAPI→host mapping for the ported aekqp SPA.
 *
 * Every `window.electronAPI.*` call the three pages (quick-prompt,
 * llm-translate, settings) used maps onto, in ONE place:
 *
 *   1) same-origin REST to this plugin's own routes (`src/routes.ts`),
 *      prefix `/api/aek/quick-prompt`;
 *   2) the desktop aux-window bridge `window.aekAux` (BQ19-6) — MAY BE ABSENT
 *      in webui mode; all shell ops degrade gracefully;
 *   3) the llm-translate provider call, which now happens HOST-SIDE
 *      (`POST /api/aek/translate/translate`, keys never reach the SPA).
 *
 * Pages import the default export `host` and keep their old call shapes:
 * `window.electronAPI.getConfig()` → `host.getConfig()`.
 *
 * 三个页面的 electronAPI 调用全部集中映射到这一处：REST（同源，本插件路由）
 * + 桌面 aux-window 桥 window.aekAux（BQ19-6；webui 模式下缺省则优雅降级）
 * + 宿主侧 LLM 翻译接口（密钥永不出宿主）。页面 `import host from` 本模块，
 * 调用形态不变。
 */

import { aekAux, type TriggerClickAutomation } from '../types/host'

// ---------- raw REST (typed loosely: the config doc is a big bag of keys) ----------

/**
 * Loose shape of the config.json5 document (SPA-side view).
 * aekqp typed the electronAPI config as `any`; keep that so the ~80 keys the
 * pages read/write need no per-site casts. / 保持 any 语义：页面读写的约 80 个键
 * 无需逐处断言。
 */
export type ConfigDoc = Record<string, any>

/** A model entry of the config-llm.json5 document. / config-llm.json5 模型条目。 */
export interface LlmModelEntry {
  id?: string
  name?: string
  vendor?: string
  baseUrl?: string
  apiKey?: string
  model?: string
  disableThinking?: boolean
  maxLocalInputTokens?: number
  maxOutputTokens?: number
  temperature?: number
}

/** The config-llm.json5 document served by `GET /llm-config`. */
export interface LlmConfigDoc {
  defaultModelId?: string
  baseUrl?: string
  apiKey?: string
  maxLocalInputTokens?: number
  models?: LlmModelEntry[]
}

/**
 * `GET /meta` — host-side facts (BQ21-3): the quick-prompt data root plus the
 * host home dir and platform, so the SPA can render paths in the host's own
 * display convention (the console's `aek-home.pathStyle` preference).
 * 宿主侧事实：数据根 + 宿主 home 目录 + 平台（路径展示惯例与宿主 console 一致）。
 */
export interface QuickPromptMeta {
  protocol: string
  dataRoot: string
  /** Host user home dir (`os.homedir()`); absent in older hosts. */
  home?: string
  /** Host platform (`os.platform()`); absent in older hosts. */
  platform?: string
  seeded: boolean
  hosts: { webui: boolean; electron: boolean }
}

/** Body of the host-side translate call (aek-translate, BQ19-5). */
export interface TranslateBody {
  sourceText: string
  from?: string
  to?: string
  modelId: string
  requestOptions?: { maxOutputTokens?: number; temperature?: number }
  localInputLimit?: number
}

/** Result of the host-side translate call. */
export interface TranslateResult {
  translation: string
  phonetic: string
  raw: string
  model: string
  attempts: number
}

/** Error thrown for non-2xx translate responses (400/404/422). */
export class TranslateHttpError extends Error {
  readonly status: number
  readonly code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'TranslateHttpError'
    this.status = status
    this.code = code
  }
}

const API = '/api/aek/quick-prompt'
const LLM = '/api/aek/translate'

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, { cache: 'no-store' })
  if (!res.ok) {
    let code = 'http-error'
    let message = `HTTP ${res.status}`
    try {
      const body = (await res.json()) as { code?: unknown; message?: unknown }
      if (typeof body.code === 'string') code = body.code
      if (typeof body.message === 'string') message = body.message
    } catch {
      /* body not json */
    }
    throw new Error(`${url} → ${code}: ${message}`)
  }
  return res.json()
}

/** The raw REST mapping. / 裸 REST 映射。 */
export const hostApi = {
  /** GET /config — the whole config.json5 document. */
  async getConfig(): Promise<ConfigDoc> {
    return (await getJson(`${API}/config`)) as ConfigDoc
  },
  /** PUT /config — merge patch; returns the merged document. */
  async putConfig(patch: Record<string, unknown>): Promise<ConfigDoc> {
    const res = await fetch(`${API}/config`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(patch),
    })
    if (!res.ok) throw new Error(`PUT /config → HTTP ${res.status}`)
    return (await res.json()) as ConfigDoc
  },
  /** GET /llm-config — the config-llm.json5 document (host-side keys). */
  async getLlmConfig(): Promise<LlmConfigDoc> {
    return (await getJson(`${API}/llm-config`)) as LlmConfigDoc
  },
  /** GET /meta — host-side facts (dataRoot + home + platform). / 宿主侧事实。 */
  async getMeta(): Promise<QuickPromptMeta> {
    return (await getJson(`${API}/meta`)) as QuickPromptMeta
  },
  /**
   * GET /api/aek/preferences — the host-stored UI settings (aek-websearch
   * schema owner). `{}` when the endpoint is absent (headless compositions):
   * callers fall back to their own defaults.
   * 宿主偏好（aek-websearch 拥有 schema）；端点缺省时返回 {} 由调用方自定缺省。
   */
  async getPreferences(): Promise<Record<string, unknown>> {
    try {
      const res = await fetch('/api/aek/preferences', { cache: 'no-store' })
      if (!res.ok) return {}
      const body = (await res.json()) as Record<string, unknown>
      return body && typeof body === 'object' ? body : {}
    } catch {
      return {}
    }
  },
  /**
   * GET /file — read a prompt file relative to the quick-prompt data root.
   * 404 `file-missing` → `null` (aekqp electronAPI.readFile semantics).
   */
  async readFile(path: string): Promise<string | null> {
    try {
      const body = (await getJson(`${API}/file?path=${encodeURIComponent(path)}`)) as {
        content: string
      }
      return body.content
    } catch (error) {
      if (error instanceof Error && error.message.includes('file-missing')) return null
      throw error
    }
  },
  /** PUT /file — write (create/overwrite). / 写入（创建/覆盖）。 */
  async writeFile(path: string, content: string): Promise<void> {
    const res = await fetch(`${API}/file`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path, content }),
    })
    if (!res.ok) throw new Error(`PUT /file ${path} → HTTP ${res.status}`)
  },
  /** DELETE /file. */
  async deleteFile(path: string): Promise<void> {
    const res = await fetch(`${API}/file?path=${encodeURIComponent(path)}`, { method: 'DELETE' })
    if (!res.ok) throw new Error(`DELETE /file ${path} → HTTP ${res.status}`)
  },
  /** GET /directory — { exists, files[] } (.md only, sorted). */
  async listDirectory(path: string): Promise<{ exists: boolean; files: string[] }> {
    return (await getJson(`${API}/directory?path=${encodeURIComponent(path)}`)) as {
      exists: boolean
      files: string[]
    }
  },
  /** GET /next-filename — next free `N.md` (or ts-name when `ts`). */
  async nextFilename(path: string, ts = false): Promise<string> {
    const body = (await getJson(
      `${API}/next-filename?path=${encodeURIComponent(path)}${ts ? '&ts=1' : ''}`,
    )) as { path: string }
    return body.path
  },
  /** GET /latest-filename — newest `N.md` or `null`. / 最新 N.md，无则 null。 */
  async latestFilename(path: string): Promise<string | null> {
    const body = (await getJson(`${API}/latest-filename?path=${encodeURIComponent(path)}`)) as {
      path: string | null
    }
    return body.path
  },
  /** POST /api/aek/translate/translate — provider call stays host-side. */
  async translate(
    body: TranslateBody,
    signal?: AbortSignal,
  ): Promise<TranslateResult> {
    const res = await fetch(`${LLM}/translate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    })
    if (!res.ok) {
      let code = 'llm-error'
      let message = `HTTP ${res.status}`
      try {
        const parsed = (await res.json()) as { code?: unknown; message?: unknown }
        if (typeof parsed.code === 'string') code = parsed.code
        if (typeof parsed.message === 'string') message = parsed.message
      } catch {
        /* not json */
      }
      throw new TranslateHttpError(res.status, code, message)
    }
    return (await res.json()) as TranslateResult
  },
}

// ---------- shell (aux-window bridge) with graceful webui fallbacks ----------

/**
 * The compatibility object: the OLD `window.electronAPI` surface, mapped onto
 * host REST + `window.aekAux`. Exported as default so pages need only
 * `import host from '@/api/host-api'` and rename `window.electronAPI` → `host`.
 *
 * webui fallbacks (bridge absent):
 *  - clipboard → `navigator.clipboard.writeText` (plain text);
 *  - window control buttons are no-ops (shell-only capabilities);
 *  - accessibility/trigger-arm → no-op resolve.
 *
 * 兼容对象：旧 window.electronAPI 面，映射到宿主 REST + aekAux 桥。
 * webui 缺桥时的降级：剪贴板走 navigator.clipboard（纯文本）；窗口控制类
 * 无操作；辅助功能/布防无操作 resolve。
 */
const host = {
  // ----- config (REST) -----
  getConfig: hostApi.getConfig,
  setConfig: hostApi.putConfig,

  // ----- prompt files (REST, data-root relative) -----
  readFile: hostApi.readFile,
  writeFile: hostApi.writeFile,
  deleteFile: hostApi.deleteFile,
  getFilesInDirectory: async (path: string): Promise<string[]> =>
    (await hostApi.listDirectory(path)).files,
  checkDirectoryExists: async (path: string): Promise<boolean> =>
    (await hostApi.listDirectory(path)).exists,
  getNextFilename: (path: string): Promise<string> => hostApi.nextFilename(path, false),
  getNextPromptFilename: (path: string): Promise<string> => hostApi.nextFilename(path, true),
  getLatestFilename: async (path: string): Promise<string> => {
    const latest = await hostApi.latestFilename(path)
    return latest ?? ''
  },

  // ----- llm config + translate (REST, host-side keys) -----
  getLlmConfig: hostApi.getLlmConfig,
  translate: hostApi.translate,

  // ----- host-side facts (BQ21-3: path display + data root) -----
  getMeta: hostApi.getMeta,
  getPreferences: hostApi.getPreferences,

  // ----- clipboard: bridge when present, else navigator (plain text) -----
  async copyToClipboard(text: string, opts?: { plainTextOnly?: boolean }): Promise<void> {
    const aux = aekAux()
    if (aux) {
      await aux.copyToClipboard(text, opts)
      return
    }
    // plainTextOnly is honored client-side: writeText is plain text only.
    await navigator.clipboard.writeText(text)
  },

  // ----- window controls: bridge only; no-op in webui -----
  minimizeWindow: (): Promise<void> => aekAux()?.windowControl('minimize') ?? Promise.resolve(),
  toggleMaximize: (): Promise<void> => aekAux()?.windowControl('maximize') ?? Promise.resolve(),
  closeWindow: (): Promise<void> => aekAux()?.windowControl('close') ?? Promise.resolve(),
  hideWindow: (): Promise<void> => aekAux()?.hideWindow() ?? Promise.resolve(),
  setAlwaysOnTop: (on: boolean): Promise<void> =>
    aekAux()?.setAlwaysOnTop(on) ?? Promise.resolve(),
  /**
   * BQ25-7: apply the "快速窗口尺寸预设" to the live aux window via the shell
   * IPC. In webui mode (no bridge) this is a no-op — the size stays in config.
   * / 通过壳 IPC 把尺寸预设应用到弹出的 aux 窗口；webui 下无桥，no-op。
   */
  setWindowSize: (w?: number, h?: number): Promise<void> =>
    aekAux()?.setWindowSize(w ?? 0, h ?? 0).then(
      () => undefined,
      () => undefined,
    ) ?? Promise.resolve(),

  // ----- trigger / accessibility: bridge only; no-op in webui -----
  armTriggerClick: (reason?: string, automation?: TriggerClickAutomation): Promise<boolean> =>
    aekAux()?.armTriggerClick(reason ?? 'enter-hide', automation) ?? Promise.resolve(true),
  checkAccessibilityPermission: (): Promise<{ trusted: boolean; platform: string }> =>
    aekAux()?.checkAccessibility() ??
    Promise.resolve({ trusted: false, platform: 'web' }),
  requestAccessibilityPermission: async (): Promise<void> => {
    await aekAux()?.openAccessibilitySettings()
  },
  openAccessibilitySettings: (): void => {
    void aekAux()?.openAccessibilitySettings()
  },
  ensureAccessibilityForPaste: (): Promise<boolean> =>
    aekAux()?.ensureAccessibilityForPaste() ?? Promise.resolve(true),

  // ----- lifecycle / state events -----
  /**
   * Bridge: `onWindowShown(cb)` (reason 'startup'|'shown'). Unsubscribable
   * no-op when absent. / 桥缺省时返回 no-op 退订函数。
   */
  onWindowShown: (cb: (payload: { reason: string }) => void): (() => void) => {
    const aux = aekAux()
    if (!aux) return () => {}
    aux.onWindowShown(cb)
    return () => {}
  },
  /**
   * The bridge has no maximize-state events: these register no-ops so the
   * TitleBar keeps working; `isMaximized` stays best-effort in webui mode.
   * / 桥无最大化事件：注册空回调，TitleBar 保持可用。
   */
  onMaximized: (_cb: () => void): (() => void) => () => {},
  onUnmaximized: (_cb: () => void): (() => void) => () => {},
  /** Global shortcuts are a desktop-shell concern (BQ19-6); config-only here. */
  setShortcut: async (_shortcut: string): Promise<void> => {
    /* no-op */
  },
  /** DevTools are a shell capability; the SPA is a plain web page. */
  openDevTools: (): void => {
    console.log('[aek-quick-prompt] openDevTools is a desktop-shell capability; no-op in webui')
  },
}

export type HostApi = typeof hostApi
export type CompatApi = typeof host

export default host
