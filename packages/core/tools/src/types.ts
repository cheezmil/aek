/**
 * Durable Tool event vocabulary shared with type-only consumers.
 *
 * @module @deepseek-ai/dsh-tools/types
 */

import type { ToolCallId } from './slim-r5b.ts'
import type { ContentBlock } from './slim-r5b.ts'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'

/** Payload recorded when one nested PTC mode Tool dispatch starts. */
export interface PtcDispatchStartEventData {
  rootCallId: ToolCallId
  parentCallId: ToolCallId
  subCallId: ToolCallId
  name: string
  arguments: unknown
}

/** Payload recorded when one nested PTC mode Tool dispatch settles. */
export interface PtcDispatchEventData extends PtcDispatchStartEventData {
  isError: boolean
  content: ContentBlock[]
  /** Replayable tool-owned presentation metadata, separate from model content. */
  meta?: JsonValue
  /** Optional failure identity and raw user-facing detail, outside model-facing content. */
  error?: { name: string; code: string; reason?: string }
}

// slim-r5b: dsh-session cut (B族) — the SessionEventMap 'tool/ptc-dispatch*'
// augmentation lived in the cut session package's types; the payload
// interfaces above remain exported for the durable log vocabulary.
