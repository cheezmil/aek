/**
 * slim-r5b: dsh-agent / dsh-llm / dsh-session cut (B族) — minimal faces the
 * surviving call sites read. The originals were composed services; this file
 * keeps only the identity + steering verbs, a frozen user-message creator, and
 * the merge-extensible content-block shape.
 * @module @deepseek-ai/dsh-cordis-host-runner/slim-r5b
 */

/** Opaque Session identity; the original branded type widened to plain string for the slim host. */
export type SessionId = string

/** One content block; downstream consumers dispatch on `type` and tolerate unknown tags. */
export interface ContentBlock {
  readonly type: string
  readonly [key: string]: unknown
}

/** A user-role message steered or injected into an Agent's Session. */
export interface UserMessage {
  readonly id: string
  readonly role: 'user'
  readonly content: readonly ContentBlock[]
  readonly source?: unknown
}

let messageId = 0
/** Mint a frozen user message (the original dsh-llm creator minted a fresh id and froze the record). */
export function createUserMessage(input: { content: readonly ContentBlock[]; source?: unknown }): UserMessage {
  messageId += 1
  return Object.freeze({ ...input, id: `user-${messageId}`, role: 'user' as const })
}

/**
 * Minimal Agent face: identity only.
 * typert rule (analyzer `assertRemoteJsonType`): a Remote boundary type may not
 * carry callable or constructable data — this face crosses `@Remote`
 * signatures, so it stays data-only, mirroring the upstream boundary Agent
 * (dsh-agent `types.ts`: `readonly id` only; runtime verbs live in a separate
 * module-merged runtime face outside the typert program).
 */
export interface Agent {
  readonly id: SessionId
}

/**
 * Local registry handle face: the steering verbs the runner's live call sites
 * use. The `ctx.get('agents')` registry hands out handles with these methods
 * (open-structured in dsh-file-reference's Agent), so any registry value is
 * assignable here. Never used in `@Remote` signatures.
 */
export interface SteeringAgent extends Agent {
  steer(message: UserMessage): unknown
  inject(message: UserMessage): unknown
}

// slim-r5b: dsh-agent husk (B族) — the 'agents' Context key the cut agent
// package used to declare. The slim host does not compose a live registry, so
// `ctx.get('agents')` is `undefined` and every steer/inject site no-ops.
export interface AgentsRegistry {
  /** Look up the live steering handle for a session; `undefined` when idle. */
  get(id: string): SteeringAgent | undefined
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** slim-r5b (B族): dsh-agent husk — steering registry face (undefined unless a host composes one). */
    agents?: AgentsRegistry
  }
}
