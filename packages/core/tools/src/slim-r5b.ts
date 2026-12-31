/**
 * slim-r5b (B族): local substitutes for the cut agent-conversation packages
 * (dsh-llm / dsh-agent / dsh-session / dsh-system-prompt / dsh-ptc-runtime /
 * dsh-sandbox / dsh-user-approval). The agent family is no longer composed in
 * the slim host; these minimal faces keep this package's public type surface
 * intact (call-site shapes unchanged) and fail closed where an approval
 * channel used to exist.
 * @internal
 */

import { brandString, type Branded } from '@deepseek-ai/dsh-brand'
import { Context, Service } from '@deepseek-ai/cordis'
import { assertNever, type JsonValue } from '@deepseek-ai/dsh-util-values'

// slim-r5b: dsh-llm cut (B族) — local HarnessError (original: dsh-llm)
export class HarnessError extends Error {
  readonly code: string
  constructor(message: string, code: string, options?: ErrorOptions) {
    super(message, options)
    this.name = new.target.name
    this.code = code
  }
}

// slim-r5b: dsh-llm cut (B族) — ToolCallId face (original: dsh-llm brand subpath)
export type ToolCallId = Branded<'ToolCallId'>
export function ToolCallId(id: string): ToolCallId {
  return brandString<ToolCallId>(id)
}

// slim-r5b: dsh-llm cut (B族) — minimal ContentBlock face (the original union had
// text/reasoning/image/file/tool-call/tool-addition/tool-removal members; call
// sites only read `type` and read fields after narrowing).
export interface ContentBlock {
  readonly type: string
  /** Present on `text` blocks; the only member surviving call sites read. */
  readonly text?: string
  readonly [key: string]: unknown
}

// slim-r5b: dsh-llm cut (B族) — ToolSchema face (original: dsh-llm)
export interface ToolSchema {
  /** Requests deferred loading of the tool definition; Anthropic's defer_loading terminology. */
  deferLoading?: true
  name: string
  description: string
  /** JSON Schema object for the arguments. */
  parameters: Record<string, unknown>
}

// slim-r5b: dsh-session cut (B族) — SessionId face
export type SessionId = Branded<'SessionId'>
export function SessionId(id: string): SessionId {
  return brandString<SessionId>(id)
}

// slim-r5b: dsh-agent cut (B族) — minimal Agent face (the original Agent was a
// composed service; the surviving call sites only read `session` and `ctx.effect`).
export interface Agent {
  readonly session: {
    readonly id: SessionId
    append(event: string, data?: unknown): void
  }
  readonly ctx: {
    effect(dispose: () => Promise<void> | void, label?: string): unknown
  }
}

// slim-r5b: dsh-session cut (B族) — UserMessage face and creator (the original
// minted a fresh id and froze the message).
export interface UserMessage {
  readonly id: string
  readonly role: 'user'
  readonly content: ContentBlock[]
  readonly source?: unknown
}
let messageId = 0
export function createUserMessage(input: { content: ContentBlock[]; source?: unknown }): UserMessage {
  messageId += 1
  return Object.freeze({ ...input, id: `user-${messageId}`, role: 'user' as const })
}

// slim-r5b: dsh-system-prompt cut (B族) — prompt assembly faces
/** Dynamic context of one prompt assembly; the minimal face the surviving tool code touches. */
export interface AssembleContext {
  readonly scope?: unknown
  readonly [key: string]: unknown
}
/** One contributed section of the system prompt (registry input). */
export interface PromptSection {
  readonly name: string
  readonly order: number
  readonly text: string | ((context: AssembleContext) => string)
  readonly interpolate?: boolean
  readonly complete?: boolean
}
/** Tool schemas visible in one assembly and their pre-restriction name set. */
export interface ToolProviderResult {
  readonly schemas: readonly ToolSchema[]
  readonly knownNames?: readonly string[]
}
/** The minimal SystemPrompt service face the tools registry registers into. */
export interface SystemPromptFacade {
  tools(register: (context: AssembleContext) => ToolProviderResult): () => void
  section(section: PromptSection): () => void
  getSectionOrder(name: string): number
}

// slim-r5b: dsh-ptc-runtime cut (B族) — minimal PTC runtime faces (the original
// abstract service; surviving read sites: language/isation/resolve/run/release/
// programFormat/executionInstructions/sandboxMode/timeout).
export interface PtcRunRequest {
  program: string
  signal: AbortSignal
  stateOwner?: object
  bindings?: PtcBindingNamespace[]
  cwd?: string
  sandboxPolicy?: SandboxExecutionPolicy
  timeoutMs?: number
}
export interface PtcRunSpec {
  program: string
  signal: AbortSignal
  stateOwner?: object
  bindings: PtcBindingNamespace[]
  sandboxPolicy?: SandboxExecutionPolicy
  cwd: string
  timeoutMs: number | null
}
export interface PtcBindingNamespace {
  global: string
  functions: Record<string, PtcBindingFunction>
  errorClass?: PtcBindingErrorClass
}

// slim-r5b: dsh-working-directory cut (B族) — the Agent-owned directory-state
// face the PTC transport's `resolveWorkingDirectory` option consults. `agent`
// is `unknown` so the key stays a single canonical declaration every consumer
// program can merge (tools / file-reference-local / …) without Agent-face
// drift between packages.
export interface ToolsWorkingDirectory {
  /** Resolve (creating when needed) the directory state owned by `agent`. */
  ensure(agent: unknown, signal?: AbortSignal): Promise<string>
}

// slim-r5b: dsh-sandbox-policy cut (B族) — the call-level policy provider the
// tool registry resolves before a confined PTC run.
export interface SandboxPolicyProvider {
  /** Resolve the execution policy for the given ownership scope. */
  resolve(scope: { session?: unknown }): SandboxExecutionPolicy
}
/** One bound function the runtime exposes to a program namespace. */
export type PtcBindingFunction = (...args: unknown[]) => unknown
/** A runtime error class the program can catch. */
export interface PtcBindingErrorClass {
  readonly name: string
  readonly memberNameProperty?: string
}
export interface PtcRunSandbox {
  mode: SandboxMode
  denied: boolean
  enforcement?: 'full' | 'partial'
}
export interface PtcRunResult {
  sandbox?: PtcRunSandbox
  value?: JsonValue
  logs: string[]
  error?: { kind: string; message: string }
}
export abstract class PtcRuntime extends Service {
  constructor(ctx: Context) {
    super(ctx, 'ptcRuntime')
  }
  abstract readonly language: string
  abstract readonly isolation: string
  abstract resolve(request: PtcRunRequest): PtcRunSpec
  abstract run(spec: PtcRunSpec): Promise<PtcRunResult>
  get programFormat(): 'function-body' | 'repl' {
    return 'function-body'
  }
  get executionInstructions(): string {
    return ''
  }
  get sandboxMode(): SandboxMode | undefined {
    return undefined
  }
  get timeout(): { defaultMs: number; maxMs: number } | undefined {
    return undefined
  }
  release(_owner: object): Promise<void> {
    return Promise.resolve()
  }
}

// slim-r5b: dsh-sandbox cut (B族) — sandbox mode vocabulary and escalation
// substitutes (originals: dsh-sandbox and its types subpath).
export type SandboxMode = 'read-only' | 'workspace-write' | 'danger-full-access'
/** The call-level execution policy the owning tool registry resolves. */
export interface SandboxExecutionPolicy {
  readonly mode: SandboxMode
  readonly workspaceRoot: string
  readonly sessionId?: string
}
export const WIDER_MODES: Record<string, readonly SandboxMode[]> = {
  'read-only': ['workspace-write', 'danger-full-access'],
  'workspace-write': ['danger-full-access'],
}
/** The closed escalation-target vocabulary. */
export const ESCALATION_TARGETS: readonly SandboxMode[] = ['workspace-write', 'danger-full-access']

/**
 * Validate the escalation argument pairing a tool schema cannot express:
 * `sandbox_permissions` and `justification` travel together — an approval
 * prompt without a reason, or a reason driving nothing, is a malformed ask —
 * and the justification must be a non-empty sentence.
 * @param sandboxPermissions - the raw `sandbox_permissions` argument, if given.
 * @param justification - the raw `justification` argument, if given.
 */
export function validateEscalationArgs(sandboxPermissions: unknown, justification: unknown): void {
  if (sandboxPermissions !== undefined && justification === undefined) {
    throw new Error('invalid escalation: sandbox_permissions requires a justification')
  }
  if (sandboxPermissions === undefined && justification !== undefined) {
    throw new Error('invalid escalation: justification is only valid together with sandbox_permissions')
  }
  if (justification !== undefined && (typeof justification !== 'string' || justification.trim() === '')) {
    throw new Error('invalid justification: expected a non-empty sentence')
  }
}

// slim-r5b: dsh-user-approval cut (B族) — minimal approval channel face
export type ApprovalOutcome = 'allowed-once' | 'rejected' | 'cancelled' | 'unavailable'
export interface ApprovalService {
  request(req: {
    agent: unknown
    toolName: string
    callId: string
    reason?: string
    displayReason?: { readonly en: string; readonly [locale: string]: string }
    signal?: AbortSignal
  }): Promise<ApprovalOutcome>
}

/**
 * Resolve a sandbox permission request before execution. Repeating the call's
 * effective mode returns it without approval. A strictly wider mode requires
 * approval and applies only to this call. Narrower or unsupported targets,
 * missing approval services or agents for widening, and non-grant outcomes
 * throw before execution (fail closed — the approval channel is no longer
 * composed in the slim host).
 * @param request - the escalation to judge.
 * @param approval - the approval ingredients the tool holds.
 * @returns the granted mode, consumed by the one call that asked.
 */
export function approveEscalation(
  request: { requestedMode: SandboxMode; justification: string; effectiveMode: SandboxMode; subject: string },
  approval: { approver: ApprovalService | undefined; agent: unknown; callId: string; toolName: string; signal?: AbortSignal },
): Promise<SandboxMode> {
  const { requestedMode: mode, justification, effectiveMode, subject } = request
  if (mode === effectiveMode) return Promise.resolve(effectiveMode)
  const wider = WIDER_MODES[effectiveMode]
  if (wider === undefined || !wider.includes(mode)) {
    throw new Error(`sandbox escalation to "${mode}" is not strictly wider than this call's current "${effectiveMode}" mode`)
  }
  const { approver, agent, callId, toolName, signal } = approval
  if (approver === undefined) {
    throw new Error(`sandbox escalation to "${mode}" requires approval, but no approval service is composed`)
  }
  if (agent === undefined) {
    throw new Error(`sandbox escalation to "${mode}" requires approval, but the call has no agent to route it through`)
  }
  return approver.request({
    agent, toolName, callId,
    reason: `escalate sandbox to ${mode}: ${justification}`,
    displayReason: { en: `Allow this operation with ${mode} permissions: ${justification}`, zh: `允许本次操作使用 ${mode} 权限：${justification}` },
    ...(signal === undefined ? {} : { signal }),
  }).then((outcome) => {
    switch (outcome) {
      case 'allowed-once': return mode
      case 'rejected': throw new Error(`the user rejected escalating this ${subject} to "${mode}"; it stays denied, so stop and explain instead of working around it`)
      case 'cancelled': throw new Error(`approval for escalating to "${mode}" was cancelled`)
      case 'unavailable': throw new Error(`sandbox escalation to "${mode}" requires approval, but no approval channel is available`)
      default: return assertNever(outcome, 'ApprovalOutcome')
    }
  })
}
