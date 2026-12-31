/** Browser-safe request and receipt types for staged file uploads. */

import type { Branded } from '@deepseek-ai/dsh-brand'

// slim-r5b: dsh-agent / dsh-session cut (B族) — the shared failure vocabulary no longer
// carries the session codes; this package owns the one wire site that still reports it.
declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** Session identity the upload was addressed to. */
    'session/not-found': { readonly sessionId: string }
  }
}

// slim-r5b: dsh-session cut (B族) — minimal local stubs keep the wire shapes compiling
/** Session identity used to address uploads; the wire shape is unchanged. */
export type SessionId = Branded<'SessionId'>
/** Minimal session face consumed by the staged-receipt maps. */
export interface Session {
  readonly header: { readonly origin: string }
}
// slim-r5b: dsh-agent cut (B族) — minimal local stub of the receiving Agent identity
export interface Agent {
  readonly id: SessionId
  readonly session: Session
}
// slim-r5b: dsh-attachment cut (B族) — minimal local stub of the durable file reference
export interface FileAttachmentRef {
  attachmentId: string
  name: string
  bytes: number
}
// slim-r5b: dsh-commands cut (B族) — minimal local stub of the receipt resolver
export type CommandFileReceiptResolver = (agent: Agent, receiptId: string) => FileAttachmentRef | undefined

/** Canonical encoded upload accepted by the Remote fallback. */
export interface EncodedFileUploadRequest {
  /** Canonical base64 encoding of the exact file bytes. */
  readonly data: string
  /** Optional display name; the Host sanitizes it into the stored leaf name. */
  readonly name?: string
}

/** Durable receipt for one staged file upload. */
export interface FileUploadValue {
  /** Per-upload authority accepted only inside the receiving Agent scope. */
  readonly receiptId: FileUploadReceiptId
  readonly file: FileAttachmentRef
}

/** Host-minted authority for one staged file upload in one Agent scope. */
export type FileUploadReceiptId = Branded<'file-upload-receipt-id'>

/**
 * Fetch-shaped carrier installed by a page that owns its Host transport.
 * @param input - document-relative upload route; a carrier that needs an
 * absolute URL resolves it against its own base.
 * @param init - raw request body, headers, and cancellation signal.
 * @returns the Host response.
 */
export type FileUploadFetch = (input: string | URL, init: RequestInit) => Promise<Response>

/** Pre-Cordis hook supplied by a page whose Host runs in another execution context. */
export interface ClientFileUploadHooks {
  readonly fetch: FileUploadFetch
}
