/**
 * Local web-search contract. The upstream `@deepseek-ai/dsh-web` package (and its
 * `packages/web/web` tree) was deleted in slim-r5e; the symbols this plugin needs
 * are inlined here so the plugin owns its vocabulary. Mirrors the deleted
 * `packages/web/web/src/types.ts` definitions verbatim (HarnessError stub + WebError
 * + the search request/result/source/provider shapes).
 *
 * @module aek-websearch/web-contract
 */

// slim-r5b/r5e: dsh-llm/dsh-web cut — local minimal base keeps the WebError signature
class HarnessError extends Error {
  /** Stable machine-routable failure class; route on this, never by parsing `message`. */
  readonly code: string
  constructor(message: string, code: string, options?: ErrorOptions) {
    super(message, options)
    this.code = code
    this.name = new.target.name
  }
}

/**
 * What one search-capable backend is asked to search. Each request carries one
 * query; a consumer may issue several requests. `maxResults` is a layer bound
 * passed through unchanged and enforced on the way back by the seam.
 */
export interface WebSearchRequest {
  readonly query: string
  /**
   * Upper bound on returned sources; the seam truncates to it. Omitted = no
   * bound. A provider whose API supports a result-count control (Exa's
   * `numResults`) should apply it at the request layer as a cost/latency
   * optimization; the seam enforces the bound regardless.
   */
  readonly maxResults?: number
}

/**
 * Normalized search outcome. `content` is optional provider-generated answer
 * text or summary (Exa and DeepSeek return none; Perplexity returns a
 * generated answer). `sources[]` is the portable citation shape. `truncated`
 * is set by the seam when it cut `sources[]` down to `maxResults`.
 */
export interface WebSearchResult {
  /** Optional provider-generated answer text, search context, or summary. */
  readonly content?: string
  /** Citeable sources, already truncated to the request's `maxResults`. */
  readonly sources: readonly WebSearchSource[]
  /** True when the seam dropped sources to honor `maxResults`. */
  readonly truncated: boolean
}

/**
 * One citeable source. A source always has a URL; `title`, `snippet`, and
 * `publishedAt` are optional because not every provider returns them — forcing
 * adapters to invent them would make the seam lie (Perplexity citations may be
 * URL-only).
 */
export interface WebSearchSource {
  readonly url: string
  readonly title?: string
  readonly snippet?: string
  /** Publication/crawl timestamp as a provider-supplied ISO-8601 string. */
  readonly publishedAt?: string
}

/**
 * A search-capable backend. Registered with `ctx.web.registerSearchProvider`.
 * `id` is a stable string, unique within the search capability kind.
 */
export interface WebSearchProvider {
  readonly id: string
  /** Cheap local usability check; must not make network calls. */
  available(): boolean
  /** Run one search; honor `signal` for cancellation. */
  search(request: WebSearchRequest, signal?: AbortSignal): Promise<WebSearchResult>
}

/**
 * Typed web error with a machine-routable, open-string `code` and chained `cause`.
 * Consumers must tolerate provider-specific codes. Shared codes cover unavailable,
 * missing, unusable, ambiguous, or duplicate providers, cancellation, and provider
 * failure; tool execution exposes the code in structured error metadata.
 */
export class WebError extends HarnessError {}
