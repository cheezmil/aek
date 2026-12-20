/**
 * AEK base identity layer, host half. Prints the `aek web:` readiness line.
 * The AEK web-app bundle's legacy `dsh`-prefixed readiness line is suppressed via
 * `printUrl: false` in the web profile's cordis patch, so AEK surfaces the
 * AEK-prefixed URL instead. Set `DSH_CLIENT_TITLE` at build time to rebrand
 * the document title; this host half owns the process-stdout announcement.
 *
 * 类型 re-export 说明：
 *   所有 AEK 插件通过 `@cheezmil/coraek/types` 导入 Context/Volatile/ClientContext，
 *   而不是直接 import `@deepseek-ai/cordis`（框架底层，保持不变）。这做了两件事：
 *     1. AEK 插件和 dsh 插件在 import 来源上一眼可辨（对话中 AI 能区分）
 *     2. 未来若切换框架底层，只需改 coraek 一处，所有插件自动跟随
 *
 *   - AEK 插件导入：`import type { Context } from '@cheezmil/coraek/types'`
 *   - dsh 插件导入：`import type { Context } from '@deepseek-ai/cordis'`（框架底层，保持不变）
 *
 * @module @cheezmil/coraek
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { CapabilitySupervisor } from '../external-supervisor.mjs'
import { markHostRestartOps } from '../ops.mjs'
import { resolveAekHome } from '../home.mjs'
import { registerCapabilityApi } from './capability-api.ts'
import { registerRuntimeApi } from './runtime-api.ts'
import { registerAiReleaseApi } from './ai-release-api.ts'
import { AuxWindowRegistryService, registerAuxWindowsApi } from './aux-windows-api.ts'
import { registerBuildFlagsApi } from './build-flags-api.ts'
import { registerDevAutoReloadApi } from './dev-auto-reload-api.ts'
import { registerIconSetsApi } from './icon-sets-api.ts'
import { registerShellCdpApi } from './shell-cdp-api.ts'

// Re-export AEK framework types so plugins don't import cordis/cosmokit directly.
export type { Context } from '@deepseek-ai/cordis'
export type { Volatile } from '@deepseek-ai/cosmokit'

/** Stable Coraek plugin name. */
export const name = 'coraek'

/** Services required before the AEK URL line can print. */
export const inject = ['webServer']

const ANNOUNCED_ROOTS = new WeakSet<Context>()

/**
 * Print the `aek web:` readiness line once the connection service mounts, and
 * mount the generic external-capability provider API, the numbered runtime
 * API, and the AI auto-release switch on the web server seam.
 *
 * The capability and runtime routes share ONE `CapabilitySupervisor` instance:
 * a single owner of the spawned capability children (a second instance would
 * lose the child handles to the first — `stop` from the other side would be a
 * no-op). The auto-release switch only persists a boolean, so it shares no
 * process state.
 *
 * The capability API is protocol-generic (descriptors + supervisor); it never
 * knows a specific upstream. In a headless composition the seam is absent and
 * all three registrations are no-ops.
 * @param ctx - plugin context carrying the webServer service.
 */
export function apply(ctx: Context): void {
  // X2: this host process just started — any operation that was waiting on
  // the host itself to restart (an in-host plugin's restart) is now applied.
  // Best-effort: a ledger read failure must never block plugin boot.
  try {
    markHostRestartOps(resolveAekHome())
  } catch { /* the ledger is advisory; never fatal to boot */ }
  const supervisor = new CapabilitySupervisor()
  registerCapabilityApi(ctx, { supervisor })
  registerRuntimeApi(ctx, { supervisor })
  registerAiReleaseApi(ctx)
  registerBuildFlagsApi(ctx)
  registerDevAutoReloadApi(ctx)
  registerIconSetsApi(ctx)
  registerShellCdpApi(ctx)
  // The aux-window registry is created unconditionally (it needs no seam), so
  // `ctx.auxWindows` exists even in headless compositions; only the merged
  // GET /api/aek/aux-windows route is registered when the webServer seam is
  // present (registerAuxWindowsApi no-ops otherwise).
  registerAuxWindowsApi(ctx, { registry: new AuxWindowRegistryService(ctx) })
  ctx.inject(['connection'], (connectionCtx) => {
    if (ANNOUNCED_ROOTS.has(connectionCtx.root)) return
    const url = connectionCtx.connection.authenticatedUrl(ctx.webServer.getOrigin())
    ANNOUNCED_ROOTS.add(connectionCtx.root)
    console.log(`aek web: ${url}`)
  })
}

// CLI re-exports — plugins import from '@cheezmil/coraek/cli'
export * from './cli.ts'

// Command namespace guard — every AEK plugin CLI validates its operator face
export * from './command-namespace.ts'

// Coraek framework layer identity
export * from './coraek.ts'

// Aux-window seam (BQ19): plugins declare native windows the desktop shell
// opens on a global hotkey; the merged manifest serves GET /api/aek/aux-windows.
export {
  AUX_WINDOWS_API_PATH,
  AUX_WINDOWS_PROTOCOL,
  AuxWindowRegistryService,
  registerAuxWindowsApi,
} from './aux-windows-api.ts'
export type { AuxWindowDeclaration } from './aux-windows-api.ts'

// i18n resource serving (hot-reload): a plugin registers a per-plugin route
// that serves its translation catalog at runtime instead of baking it into the
// bundle, so an edited copy is picked up on the next fetch with no rebuild.
// The route is owned by the CALLING plugin (it knows its own prefix/seed), so
// this is re-exported — a plugin's `web-ui.ts` calls it — not invoked from the
// coraek `apply()` above.
export { registerI18nResources } from './i18n-resources-api.ts'
export type { I18nResourcesOptions } from './i18n-resources-api.ts'
