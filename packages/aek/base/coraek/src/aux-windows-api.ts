/**
 * Host API for auxiliary native windows (BQ19: aek-quick-prompt new window).
 *
 * Some AEK plugins need their own native window, summoned by a global hotkey,
 * instead of a panel inside the aek-web console — e.g. aek-quick-prompt
 * ("aekqg"): the user's original quick-prompt tool popped a floating window
 * on `Shift+Alt+D`. The desktop shell (aek-desktop) is a thin client that
 * attaches to the host URL, so it cannot know about each plugin's windows on
 * its own. This seam is the contract:
 *
 *   - `AuxWindowRegistryService` (registered as `ctx.auxWindows`): the
 *     in-process registry. A plugin's host service declares its window via
 *     `auxWindows.declare({...})`; the Cordis `Service` base self-registers
 *     the instance and auto-disposes it with the owning fiber.
 *   - `GET /api/aek/aux-windows`: the merged manifest the shell fetches while
 *     the backend is alive. Body: `{ protocol: 'aek-aux-windows/1',
 *     windows: [...] }` — an empty list is the normal state, not an error.
 *
 * The shell owns every Electron-side mechanism (globalShortcut, the aux
 * BrowserWindow, tray linkage, the optional uiohook auto-paste engine); the
 * host only declares WHAT to open, the shell decides HOW. A plugin that
 * does not support the webui declares no panel of its own in the console —
 * it is reachable through its aux window only (see `aek.hosts` in each
 * plugin manifest, enforced by scripts/aek/verify-plugin-hosts.mjs).
 *
 * The registry is created unconditionally in `apply()` (it needs no seam),
 * so headless compositions still expose `ctx.auxWindows` to plugins; only
 * the HTTP route is registered when the webServer seam is present.
 *
 * @module @cheezmil/coraek/aux-windows-api
 */

import { Service } from '@deepseek-ai/cordis'
import type { Context } from '@deepseek-ai/cordis'

/** The merged manifest path the desktop shell polls on startup. */
export const AUX_WINDOWS_API_PATH = '/api/aek/aux-windows'

/** The wire protocol id of the manifest body. */
export const AUX_WINDOWS_PROTOCOL = 'aek-aux-windows/1'

/**
 * One plugin-declared auxiliary window. The shell turns this into a real
 * BrowserWindow: `url` is resolved against the host origin, `hotkey` is an
 * Electron `globalShortcut` accelerator, `alwaysOnTop` maps to
 * `setAlwaysOnTop(true, 'floating')` on macOS.
 */
export interface AuxWindowDeclaration {
  /** Stable unique id, e.g. `'aekqg'`. Re-declaring replaces in place. */
  id: string
  /** Window title (native title bar is hidden; used for tray/menu labels). */
  title: string
  /** Electron globalShortcut accelerator, e.g. `'Shift+Alt+D'`. */
  hotkey: string
  /** SPA path under the host origin, e.g. `'/ui/quick-prompt/'`. */
  url: string
  /** Initial width in DIP (default 560 when omitted). */
  width?: number
  /** Initial height in DIP (default 720 when omitted). */
  height?: number
  /** Floating always-on-top (macOS 'floating' level; default true). */
  alwaysOnTop?: boolean
  /** Whether the window is revealed on shell start (default false). */
  showOnStartup?: boolean
  /**
   * Top-bar chrome declaration (BQ23-3): `true` (or omitted — old hosts) =
   * the plugin's SPA draws the shared top bar (drag region + minimize/hide)
   * over `titleBarStyle: 'hidden'`; `false` = the plugin draws its own
   * window chrome. Either way the shell loads the SPA URL directly as the
   * top-level document (never an iframe wrapper), so `window.aekAux` is
   * always defined. Every plugin that declares an aux window must state
   * this field explicitly; absence is tolerated and defaults to the SPA
   * drawn top bar.
   */
  topBar?: boolean
  /** Declaring plugin name, for shell diagnostics. */
  plugin?: string
}

/**
 * `ctx.auxWindows` — the in-process aux-window registry.
 *
 * Plain (non-`#`) members on purpose: Cordis delivers traceable services
 * across fibers as a Proxy that re-binds `this` per method call, so ES
 * private fields throw "Receiver must be an instance of class …" (same
 * constraint the skills-manager service documents).
 */
export class AuxWindowRegistryService extends Service {
  /** Registered declarations, in declaration order. */
  windows: AuxWindowDeclaration[] = []

  constructor(ctx: Context) {
    // Self-registers as `ctx.auxWindows`; auto-disposes with the owning fiber.
    super(ctx, 'auxWindows')
  }

  /** Declare (or replace, by `id`) one aux window. */
  declare(decl: AuxWindowDeclaration): void {
    const index = this.windows.findIndex(w => w.id === decl.id)
    if (index === -1) {
      this.windows.push(decl)
    } else {
      this.windows[index] = decl
    }
  }

  /** Remove a declaration (idempotent). */
  undeclare(id: string): void {
    this.windows = this.windows.filter(w => w.id !== id)
  }

  /** The current manifest snapshot (copy-safe for the route). */
  list(): AuxWindowDeclaration[] {
    return this.windows.slice()
  }
}

/**
 * A narrow structural spelling of the response the seam passes to a handler
 * (same convention as `ai-release-api.ts`).
 */
interface SeamResponse {
  statusCode: number
  setHeader(key: string, value: string): void
  end(payload?: string): void
}

/** A narrow structural spelling of the request the seam passes to a handler. */
interface SeamRequest {
  readonly method?: string
}

/**
 * The narrow `webServer` seam, spelled locally (same convention as
 * `ai-release-api.ts`).
 * @param ctx - plugin context.
 * @returns the server seam, or undefined in a headless composition.
 */
function serverOf(ctx: Context): {
  register(route: {
    kind: 'exact' | 'prefix'
    path: string
    handler: (req: SeamRequest, res: SeamResponse) => void | Promise<void>
  }): () => void
} | undefined {
  return (ctx as unknown as {
    webServer?: {
      register(route: {
        kind: 'exact' | 'prefix'
        path: string
        handler: (req: SeamRequest, res: SeamResponse) => void | Promise<void>
      }): () => void
    }
  }).webServer
}

/**
 * Register the merged aux-window manifest route on the current host.
 *
 * The registry instance is injected by the caller (coraek's `apply()` owns
 * it so that the service exists even when this route is a no-op); tests
 * may point the route at a fixture registry.
 * @param ctx - the coraek plugin context.
 * @param options - injection seam for the registry.
 */
export function registerAuxWindowsApi(
  ctx: Context,
  options: { registry?: AuxWindowRegistryService } = {},
): void {
  const server = serverOf(ctx)
  if (server === undefined) return
  const registry = options.registry ?? new AuxWindowRegistryService(ctx)

  const json = (res: SeamResponse, status: number, body: unknown): void => {
    res.statusCode = status
    res.setHeader('content-type', 'application/json; charset=utf-8')
    res.setHeader('cache-control', 'no-store')
    res.end(JSON.stringify(body))
  }

  ctx.effect(() => {
    const unsubscribe = server.register({
      kind: 'exact',
      path: AUX_WINDOWS_API_PATH,
      handler: (req, res) => {
        if (req.method !== 'GET') {
          json(res, 405, { code: 'method-not-allowed', message: 'GET only' })
          return
        }
        json(res, 200, { protocol: AUX_WINDOWS_PROTOCOL, windows: registry.list() })
      },
    })
    return () => {
      unsubscribe()
    }
  }, 'coraek: aux-windows manifest route')
}
