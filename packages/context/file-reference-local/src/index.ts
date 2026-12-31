/**
 * Local-filesystem implementation of `ctx.fileReferences`.
 *
 * @module @deepseek-ai/dsh-file-reference-local
 */

import { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import FileReferenceService, {
  FILE_REFERENCE_PROMPT,
  type Agent,
  type FileReferenceCandidate,
} from '@deepseek-ai/dsh-file-reference'
import type {} from '@deepseek-ai/dsh-tools'
import {
  DEFAULT_FILE_SEARCH_EXCLUDED_DIRECTORIES,
  DEFAULT_FILE_SEARCH_MAX_ENTRIES,
  DEFAULT_FILE_SEARCH_MAX_RESULTS,
  WorkspaceFileSearch,
  type FileSearchConfig,
} from './search.ts'

// slim-r5b: dsh-working-directory / dsh-session cut (B族) — the local stand-ins below keep the
// cordis Context/Events augmentations compiling; the Agent face is the keep-side open object from
// @deepseek-ai/dsh-file-reference. The `workingDirectory` key is declared once in
// @deepseek-ai/dsh-tools (reached by the `import type {}` above) so this file must NOT re-declare
// it (a duplicate Context key with a different type/modifier breaks the merged declaration).
/** The live agent registry face this service reads. */
interface AgentsFacade {
  list(): Agent[]
  get(sessionId: string): Agent | undefined
}
declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Live agent registry. */
    agents: AgentsFacade
    /** Prompt-side service; optional in the slim host (dsh-system-prompt cut (B族)). */
    systemPrompt?: {
      section(section: {
        readonly name: string
        readonly order: number
        readonly interpolate?: boolean
        readonly text: string | (() => string)
      }): unknown
      getSectionOrder(name: string): number
    }
  }
  interface Events {
    /**
     * An agent entered the live registry. Emitted by the registry owner so
     * file-reference listeners can attach pending mentions to the agent.
     * @mode emit
     * @param payload - the created agent plus its registration source and cancellation signal.
     */
    'agent/created'(payload: { agent: Agent; source?: unknown; signal?: AbortSignal }): undefined | Promise<undefined>
    /**
     * An agent left the live registry. Listeners should discard cached
     * file-reference state owned by that agent.
     * @mode emit
     * @param payload - the disposed agent.
     */
    'agent/disposed'(payload: { agent: Agent }): void
    /**
     * A session bus event was observed on the local face. In the slim host
     * the upstream session bus was cut, so this declaration is a stand-in
     * that keeps listener signatures compiling; it never fires.
     * @mode emit
     * @param session - the owning session.
     * @param event - the observed bus event.
     */
    'session/event'(session: { readonly id: string }, event: { readonly type: string }): void
  }
}

export {
  DEFAULT_FILE_SEARCH_EXCLUDED_DIRECTORIES,
  DEFAULT_FILE_SEARCH_MAX_ENTRIES,
  DEFAULT_FILE_SEARCH_MAX_RESULTS,
  WorkspaceFileSearch,
} from './search.ts'
export type { FileSearchConfig } from './search.ts'
export { FILE_REFERENCE_PROMPT } from '@deepseek-ai/dsh-file-reference'
export { activeAtToken, formatFileMention } from '@deepseek-ai/dsh-file-reference/grammar'

/** Local file-reference discovery configuration. */
export interface Config {
  /** Maximum ranked candidates returned for one query. */
  maxResults?: number
  /** Maximum indexed files and directories per agent workspace. */
  maxEntries?: number
  /** Directory basenames never traversed or offered. */
  excludedDirectories?: string[]
}

/** Local-filesystem owner of the file-reference discovery service. */
export class LocalFileReferenceService extends FileReferenceService {
  static inject = ['agents', 'workingDirectory']
  static Config: z<Config> = z.object({
    maxResults: z.number().step(1).min(1).default(DEFAULT_FILE_SEARCH_MAX_RESULTS),
    maxEntries: z.number().step(1).min(1).default(DEFAULT_FILE_SEARCH_MAX_ENTRIES),
    excludedDirectories: z.array(z.string()).default([...DEFAULT_FILE_SEARCH_EXCLUDED_DIRECTORIES]),
  })

  private readonly config: FileSearchConfig
  private readonly searches = new Map<Agent, { cwd: string; search: WorkspaceFileSearch }>()
  private readonly promptFibers = new Map<Agent, ReturnType<Context['inject']>>()
  private readonly promptDisposals = new Set<Promise<void>>()

  constructor(ctx: Context, config: Config = {}) {
    super(ctx)
    this.config = {
      maxResults: config.maxResults ?? DEFAULT_FILE_SEARCH_MAX_RESULTS,
      maxEntries: config.maxEntries ?? DEFAULT_FILE_SEARCH_MAX_ENTRIES,
      excludedDirectories: config.excludedDirectories ?? DEFAULT_FILE_SEARCH_EXCLUDED_DIRECTORIES,
    }
    validateConfig(this.config)

    const installPrompt = (agent: Agent): ReturnType<Context['inject']> => {
      const existing = this.promptFibers.get(agent)
      if (existing !== undefined) return existing
      const fiber = (agent.ctx as Context).inject(['systemPrompt', 'tools'], (scope) => {
        // slim-r5b: dsh-system-prompt cut (B族) — the slim host composes no
        // prompt service; the registration is then skipped, not registered empty.
        if (scope.systemPrompt === undefined) return
        scope.systemPrompt.section({
          name: 'context:file-reference',
          order: scope.systemPrompt.getSectionOrder('FILE_REFERENCE'),
          // slim-r5b: dsh-agent cut (B族) — the scope argument is the Agent face the
          // surviving dsh-tools `get` names; the cast erases at the type level only.
          text: () => (agent.ctx as Context).tools.get('read', agent) === undefined ? '' : FILE_REFERENCE_PROMPT,
        })
      })
      this.promptFibers.set(agent, fiber)
      return fiber
    }
    const disposePrompt = (agent: Agent): void => {
      const fiber = this.promptFibers.get(agent)
      if (fiber === undefined) return
      this.promptFibers.delete(agent)
      const task = fiber.dispose().catch((error: unknown) => {
        ctx.logger.warn(`file-reference-local: prompt cleanup failed: ${error instanceof Error ? error.message : String(error)}`)
      })
      this.promptDisposals.add(task)
      void task.finally(() => {
        this.promptDisposals.delete(task)
      })
    }
    for (const agent of ctx.agents.list()) installPrompt(agent)
    ctx.on('agent/created', async ({ agent }) => { await installPrompt(agent) })
    ctx.on('agent/disposed', ({ agent }) => {
      this.searches.get(agent)?.search.dispose()
      this.searches.delete(agent)
      disposePrompt(agent)
    })
    ctx.on('session/event', (session, event) => {
      if (event.type !== 'tool/result') return
      const agent = ctx.agents.get(session.id)
      if (agent !== undefined) this.searches.get(agent)?.search.invalidate()
    })
    ctx.effect(() => async () => {
      for (const { search } of this.searches.values()) search.dispose()
      this.searches.clear()
      const promptFibers = [...this.promptFibers.values()]
      this.promptFibers.clear()
      await Promise.all([
        ...promptFibers.map(fiber => fiber.dispose()),
        ...this.promptDisposals,
      ])
    }, 'file-reference-local: search cache')
  }

  override async list(
    agent: Agent,
    query: string,
    signal: AbortSignal,
  ): Promise<FileReferenceCandidate[]> {
    // slim-r5b: `workingDirectory` now resolves to the optional @deepseek-ai/dsh-tools face,
    // so guard the possibly-absent service before use.
    const workingDirectory = this.ctx.workingDirectory
    if (workingDirectory === undefined) {
      throw new Error('file-reference-local: workingDirectory service is not composed on this host')
    }
    const cwd = await workingDirectory.ensure(agent, signal)
    let cached = this.searches.get(agent)
    if (cached?.cwd !== cwd) {
      cached?.search.dispose()
      cached = { cwd, search: new WorkspaceFileSearch(cwd, this.config) }
      this.searches.set(agent, cached)
    }
    return cached.search.list(query, signal)
  }
}

function validateConfig(config: FileSearchConfig): void {
  if (!Number.isSafeInteger(config.maxResults) || config.maxResults <= 0) {
    throw new Error('file-reference-local: maxResults must be a positive safe integer')
  }
  if (!Number.isSafeInteger(config.maxEntries) || config.maxEntries <= 0) {
    throw new Error('file-reference-local: maxEntries must be a positive safe integer')
  }
  if (config.excludedDirectories.some(name => name.length === 0 || name.includes('/') || name.includes('\\'))) {
    throw new Error('file-reference-local: excludedDirectories entries must be non-empty directory basenames')
  }
}

export default LocalFileReferenceService
