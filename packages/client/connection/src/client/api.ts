/** Browser-safe Connection protocol and shared application value exports. */

export type {
  ClientRequest,
  RpcMessage,
  RpcRequest,
  RpcResponse,
  RpcResult,
  ServerResponse,
} from '../rpc.ts'
export { RpcId, transportError } from '../rpc.ts'
// slim-r5b: dsh-session cut (B族) — minimal local stub of the session wire identity
export type SessionId = string
/** Minimal session event envelope; event-specific payloads are opaque. */
export interface SessionEvent {
  readonly type: string
  readonly seq: number
  readonly time: number
  readonly data: unknown
  readonly ignorable?: boolean
}
// slim-r5b: dsh-llm cut (B族) — minimal local stubs of the LLM wire types
export type MessageId = string
export interface ContentBlock {
  readonly type: string
  [key: string]: unknown
}
export interface StreamChunk {
  readonly type: string
  [key: string]: unknown
}

import type { RpcResponse, RpcResult } from '../rpc.ts'

/**
 * Return the business result carried by an RPC response.
 * @param response - RPC response to unwrap.
 * @returns the response's business result.
 */
export function resultOf<T>(response: RpcResponse<T>): RpcResult<T> {
  return response.result
}
