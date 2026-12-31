/**
 * slim-r5b: dsh-attachment cut (B族) — the Context key the surviving call
 * site reads: the aggregate image limits (RPC body-capacity guard). The
 * original was a composed service; the slim host leaves it optional and the
 * call site no-ops on `undefined`. The `webServer` key stays owned by the
 * surviving dsh-host-webserver package.
 * @module @deepseek-ai/dsh-connection/slim-r5b
 */

/** The image limits face the RPC body-capacity guard consults. */
export interface AttachmentsService {
  readonly imageLimits: { readonly maxMessageImageBytes: number }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /**
     * slim-r5b (B族): dsh-attachment husk — aggregate image limits
     * (`undefined` when uncomposed). The `webServer` key stays owned by the
     * surviving dsh-host-webserver package (its Context merge is pulled in by
     * the `WebRoute` import in `index.ts`).
     */
    attachments?: AttachmentsService
  }
}
