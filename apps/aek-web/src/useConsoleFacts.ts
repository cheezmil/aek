/**
 * Read-only host facts for the management surfaces.
 *
 * The host scans the real `apps/` and `packages/aek/coraek-plugins/`
 * directories and resolves URLs, ports, platform and the copyable skill path.
 * Nothing about the machine is hardcoded in the client bundle.
 *
 * @module @cheezmil/aek-home/src/client/useConsoleFacts
 */
import { useCallback, useEffect, useState } from 'react'

/** The host route that serves console facts. */
export const CONSOLE_FACTS_API = '/api/aek/console/facts'

/** One app entry point. */
export interface AppEntry {
  id: string
  packageName: string
  description: string
  entry: true
  /** Version from its package.json (AA round); absent on older hosts. */
  version?: string
  /** Declared audience A1 / A2 (AA round); absent or '' when undeclared. */
  distribution?: 'A1' | 'A2' | ''
  /** Detected implementation languages, most source files first (AA round). */
  languages?: string[]
  /** Main implementation language (AA round). */
  primaryLanguage?: string
  /** How the running host was installed (BQ11 round); absent on older hosts. */
  origin?: PluginOrigin
  /**
   * Runtime memory fact (CC round, basis/attribution fixed DD round;
   * absent on older hosts, where the entry row renders no memory chip at
   * all). Never an invented number: the `shell` reading is the measured
   * physical footprint of the whole app process tree (`footprintMb` set
   * only when `running`); the other kinds ship the honest reason instead
   * of a fake zero — `in-host` = the webui runs under the shared host
   * runtime0, `transient` = the CLI runs and exits.
   */
  memory?:
    | { kind: 'shell'; state: 'running' | 'stopped' | 'unavailable'; footprintMb?: number }
    | { kind: 'in-host' }
    | { kind: 'transient' }
}

/** The source buckets of the user's disk layout (T round). */
/**
 * `exclusive` (2026-12-04 m06123 三分): the A2 (个人独享的插件，不对外公开)
 * class — any A2-distribution package lands here, so the 官方 / 社区 / 独享
 * split reads straight off the bucket.
 */
export type PluginBucket = 'plugins' | 'public' | 'base' | 'extensions' | 'community' | 'exclusive'

/**
 * How the running host was installed (BQ11 round): `dev` = the main git
 * worktree (local current tree), `built` = the release-pinned next tree
 * (local build), `global` = a pnpm global install. Absent on older hosts.
 */
export type PluginOrigin = 'dev' | 'built' | 'global'

/** One scanned AEK package. */
export interface PluginEntry {
  id: string
  packageName: string
  version: string
  description: string
  capabilities: { backend: boolean; cli: boolean; mcp: boolean }
  /** Persisted enable flag from `<AEK_HOME>/plugins.json`. */
  enabled: boolean
  /** TRUE when the plugin cannot be switched off (console root / this API). */
  locked: boolean
  /** Why it is locked; empty for normal plugins. */
  lockReason: '' | 'root' | 'api'
  /**
   * Whether the enable switch is offered at all (T round): only
   * cordis-loadable packages are switchable; host-identity / library /
   * bundle rows are read-only roster facts. Absent on older hosts, where
   * every listed row is switchable.
   */
  switchable?: boolean
  /**
   * The bucket this package lives in (the user's disk classification,
   * T round). Absent on older hosts.
   */
  bucket?: PluginBucket
  /** Declared audience: A1 (public) / A2 (exclusive, 个人独享), empty when invalid. */
  distribution: 'A1' | 'A2' | ''
  /**
   * BQ19-7: host support declared in the manifest (`aek.hosts`). Absent on
   * older hosts and on library / bundle rows.
   */
  hosts?: { webui: boolean; electron: boolean }
  /** Detected implementation languages, most source files first. */
  languages: string[]
  /** Main implementation language. */
  primaryLanguage: string
  /** How the running host was installed (BQ11 round); absent on older hosts. */
  origin?: PluginOrigin
}

/**
 * BQ19-8 (console seam): one management-console panel a coraek plugin
 * declares in its manifest (`aek.panels`). The host aggregates every
 * plugin's declarations into `ConsoleFacts.panels` and the console renders
 * them generically — so adding a new first-class sidebar row is a
 * MANIFEST-ONLY change on the owning plugin (no console source edit).
 * Absent on older hosts.
 */
export interface ConsolePanel {
  /** The owning plugin's scanned package id (e.g. `aek-quick-prompt`). */
  plugin: string
  /** Stable panel id, unique across the whole console. */
  id: string
  /** Simplified-Chinese row label. */
  titleZh: string
  /** English row label. */
  titleEn: string
  /** Console icon name (a console `IconName`; unknown names fall back to `puzzle`). */
  icon: string
  /** The URL the console embeds (the plugin's SPA route). */
  url: string
  /**
   * Which drawer the row belongs to. A2 (exclusive, not published) plugins
   * render in their dedicated `exclusive` drawer; others honor the manifest.
   */
  group: 'plugins' | 'other' | 'exclusive'
  /**
   * The owning plugin's roster bucket (m06123 三分), echoed by hosts that
   * carry it — the sidebar splits the 插件 drawer into 官方 / 社区 / 独享 on
   * this fact. Absent on older hosts (treated as the 官方 default).
   */
  bucket?: PluginBucket
  /** Optional parent panel id (the row nests under it, like a family route). */
  subOf?: string
  /**
   * BQ21-4: the plugin's style policy — `follow` (the host broadcasts its live
   * theme into this panel's iframe) or `custom` (the panel owns its look).
   * Absent on older hosts / undeclared.
   */
  uiStyle?: 'follow' | 'custom'
  /** Search-box aliases. */
  keywords?: string[]
}

/** One slot's endpoints. */
export interface SlotEndpoint {
  slot: string
  productName: string
  url: string
  webPort: number
  cdpPort: number
  bundleId: string
}

/** The read-only fact snapshot. */
export interface ConsoleFacts {
  platform: string
  arch: string
  /** The host user's home directory, for the path display-style setting. */
  home: string
  entries: AppEntry[]
  plugins: PluginEntry[]
  /**
   * BQ19-8: plugin-declared console panels (`aek.panels`), aggregated by the
   * host. Absent on older hosts (the renderer treats this as an empty list).
   */
  panels?: ConsolePanel[]
  /** Absolute plugin directory path resolved on the host (copyable). */
  pluginsDir: string
  endpoints: SlotEndpoint[]
  skillPath: string
  permissions: {
    kind: string
    deepLink: string
    bundles: readonly { id: string; name: string }[]
    noteKey: string
  }
}

/** The live state the panels consume. */
export interface ConsoleFactsState {
  /** `undefined` until the first host response. */
  facts: ConsoleFacts | undefined
  /** Human-readable failure message. */
  error: string | undefined
  /** True while a request is in flight (drives the spinner / progress bar). */
  loading: boolean
  /** Force a fresh host read. */
  refresh: () => void
}

/** @param cause - unknown thrown value. @returns a displayable message. */
function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

/**
 * Fetch console facts once on mount and expose a manual refresh.
 * @param pollMs - optional polling interval in milliseconds (EE round):
 *   when > 0 the hook re-reads the host facts on a timer so the runtime
 *   memory readings keep moving on their own. The host read is a non-blocking
 *   async top sample (DD+ round), so a poll costs no event-loop stall.
 * @returns the live state.
 */
export function useConsoleFacts(pollMs = 0): ConsoleFactsState {
  const [facts, setFacts] = useState<ConsoleFacts | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)
  const [loading, setLoading] = useState(true)
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    void fetch(CONSOLE_FACTS_API, { headers: { accept: 'application/json' } })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${String(response.status)}`)
        return await response.json() as ConsoleFacts
      })
      .then((data) => {
        if (cancelled) return
        setFacts(data)
        setError(undefined)
        setLoading(false)
      })
      .catch((cause: unknown) => {
        if (cancelled) return
        setError(messageOf(cause))
        setLoading(false)
      })
    return () => { cancelled = true }
  }, [revision])

  // EE round: optional background polling — bump the revision on a timer so
  // the same fetch path re-reads the host. The timer resets when the
  // interval changes (the user's 内存检测间隔 input), and an in-flight poll
  // can never overlap the mount-time one because both ride on `revision`.
  useEffect(() => {
    if (pollMs <= 0) return
    const timer = window.setInterval(() => {
      setRevision(value => value + 1)
    }, pollMs)
    return () => {
      window.clearInterval(timer)
    }
  }, [pollMs])

  const refresh = useCallback(() =>{  setRevision(value => value + 1) }, [])
  return { facts, error, loading, refresh }
}
