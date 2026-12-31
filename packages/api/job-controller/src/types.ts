/**
 * Wire types of the generated `job` Remote namespace: the per-session roster
 * stream, the per-job observation stream, and the human kill. Client-safe: no
 * Host imports.
 * @module @deepseek-ai/dsh-api-job-controller/types
 */

// slim-r5b: dsh-jobs / dsh-session cut (B族) — the minimal job-registry and wire types
// this controller projects, previously the jobs package's view and id types and the
// session package's session-id brand.
export type JobId = string
export type SessionId = string
export type JobStatus = 'running' | 'stopping' | 'completed' | 'killed' | 'failed'
export type JobChannel = 'stdout' | 'stderr' | 'log'
export interface JobChunk {
  /** Absolute byte offset where this chunk starts in the job's retained ring. */
  readonly at: number
  readonly text: string
  readonly channel?: JobChannel
  /** Bytes before this chunk in the ring were already evicted. */
  readonly gapBefore?: true
}
export interface JobView {
  readonly id: JobId
  readonly kind: string
  readonly label: string
  readonly owner?: SessionId
  readonly outputLimitBytes?: number
  readonly status: JobStatus
  readonly progress?: string
  readonly detail?: string
  readonly startedAt: number
  readonly finishedAt?: number
  readonly output: {
    readonly total: number
    readonly earliest: number
    readonly spillPaths?: readonly string[]
  }
}
/** One windowed read of a job's retained output. */
export interface JobOutputRead {
  readonly chunks: readonly JobChunk[]
  /** Absolute byte offset to resume from after this read. */
  readonly next: number
  /** Bytes before the read's first chunk were already evicted. */
  readonly lossy: boolean
}
export type JobEvent =
  | { readonly type: 'registered' | 'progress' | 'stopping' | 'removed'; readonly job: JobView }
  | {
    readonly type: 'settled'
    readonly job: JobView
    readonly cause: 'producer' | 'kill' | 'teardown'
    readonly awaited: boolean
  }
  | { readonly type: 'output'; readonly id: JobId; readonly owner?: SessionId; readonly total: number }
export type JobEventFilter = { readonly owner: SessionId } | { readonly owners: 'all' | 'scope' }
export interface JobEvents {
  subscribe(filter: JobEventFilter, listener: (event: JobEvent) => void): () => void
}
/** Minimal host job-registry face this controller projects; the registry package was cut in slim-r5b. */
export interface JobsFacade {
  readonly events: JobEvents
  /**
   * Fetch the job view for one job id, optionally restricted to a caller session.
   * @param id - the job to fetch.
   * @param caller - the session that may see the job, when access is session-scoped.
   * @returns the job view.
   */
  get(id: JobId, caller?: SessionId): JobView
  /**
   * Read a job's output from an offset, optionally restricted to a caller session.
   * @param id - the job whose output is read.
   * @param from - the output offset to start reading at.
   * @param caller - the session that may read the job, when access is session-scoped.
   * @returns the output read from the offset.
   */
  readAt(id: JobId, from: number, caller?: SessionId): JobOutputRead
  /**
   * List the visible jobs, optionally restricted to a caller session.
   * @param caller - the session whose visible jobs are listed, when access is session-scoped.
   * @returns the visible job views.
   */
  list(caller?: SessionId): JobView[]
  /**
   * Request a job stop; reports whether the stop was new or the job had already finished.
   * @param id - the job to stop.
   * @param caller - the session that may stop the job, when access is session-scoped.
   * @param reason - optional operator reason recorded on the stop request.
   * @returns whether the stop was just requested or the job had already finished.
   */
  kill(id: JobId, caller?: SessionId, reason?: string): 'requested' | 'already-finished'
}

/** Target of one `job.list` stream: the session whose visible jobs the stream mirrors. */
export interface JobListRequest {
  readonly sessionId: SessionId
}

/**
 * One `job.list` frame: the complete set the session can see — its own jobs
 * plus every unowned job — after a lifecycle change. Whole-set replacement,
 * so a reconnect's first frame is already the truth.
 */
export interface JobListFrame {
  readonly type: 'rows'
  readonly jobs: readonly JobView[]
}

/** Human-initiated cancellation of one background job visible to a session. */
export interface JobKillRequest {
  /** Session whose job list carries the job; the fenced lookup reads as it. */
  readonly sessionId: SessionId
  readonly jobId: JobId
}

/** Receipt after the registry accepted the human kill request. */
export interface JobKillValue {
  readonly outcome: 'requested' | 'already-finished'
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** The session's job list no longer carries a killable row under that id. */
    'job/not-found': { readonly sessionId: SessionId; readonly jobId: JobId }
  }
}

/** Target of one `job.follow` stream: the job, its owning session, and an optional resume offset. */
export interface JobFollowRequest {
  /**
   * Owning session for the fenced read. Omitted for an unowned job, which any
   * caller may observe.
   */
  readonly sessionId?: SessionId
  readonly jobId: JobId
  /**
   * Absolute byte offset to resume from (a prior frame's `next`). Omitted, the
   * stream starts at the oldest retained byte.
   */
  readonly from?: number
}

/**
 * Job observation stream frames: one `opened` anchor carrying the job's
 * projection (its `output.earliest` and `output.total` at open time) and the
 * offset the first `output` frame continues from, then coalesced `output`
 * batches, then — once the job has settled and its ring is drained — one
 * terminal `status` carrying the settled projection, after which the stream
 * closes normally. Status rides the same stream as output so settlement can
 * never race a still-open output channel.
 */
export type JobFollowFrame =
  | {
    readonly type: 'opened'
    readonly job: JobView
    /** Offset the first `output` frame continues from. */
    readonly from: number
  }
  | {
    readonly type: 'output'
    readonly chunks: readonly JobChunk[]
    /** Offset to resume from after this frame. */
    readonly next: number
    /** Bytes between the requested offset and `chunks` were already evicted. */
    readonly lossy?: true
  }
  | {
    readonly type: 'status'
    readonly job: JobView
  }
