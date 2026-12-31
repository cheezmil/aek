/**
 * Browser-safe failure vocabulary of the configuration surfaces this package
 * serves, plus the redacted settings-seam views. The remote boundary types
 * must be reachable from a public non-root type subpath for the typert
 * cross-face link, so the B-clause inlined seam face landed in this
 * `./types` module rather than the package root.
 *
 * @module @deepseek-ai/dsh-api-settings-controller/types
 */
import type { JsonValue } from '@deepseek-ai/dsh-util-values'

// slim-r5b: dsh-settings/dsh-native-command cut (B族) — minimal settings-seam
// face this package consumes: the provider's form views, path ops, and the
// document-opener fallback. The 'settings' Context key the cut settings
// package used to declare is re-declared here so `ctx.get('settings')` keeps
// its typed face instead of degrading to the `any` overload.
export interface SettingsDescriptor {
  readonly ns: string
  readonly autoGenerate: boolean
  readonly schema: unknown
  readonly value: unknown
  readonly base?: unknown
  readonly user?: unknown
  readonly applies: 'live'
  readonly secrets?: readonly { readonly path: readonly string[]; readonly set: boolean }[]
  readonly revision: number
}
export interface SettingsNamespaceView {
  readonly autoGenerate: boolean
  readonly ns: string
  readonly schema: JsonValue
  readonly value: JsonValue
  readonly base?: JsonValue
  readonly user?: JsonValue
  readonly applies: 'live'
  readonly secrets: readonly { readonly path: string[]; readonly set: boolean }[]
  readonly revision: number
}
export interface SettingsDescribeValue {
  readonly writable: boolean
  readonly hasDocument: boolean
  readonly namespaces: SettingsNamespaceView[]
}
export type SettingsPathOpView =
  | { readonly op: 'set'; readonly path: string[]; readonly value: JsonValue }
  | { readonly op: 'unset'; readonly path: string[] }
export type SettingsPathOp =
  | { readonly op: 'set'; readonly path: readonly string[]; readonly value: unknown }
  | { readonly op: 'unset'; readonly path: readonly string[] }
export interface SettingsForms {
  readonly writable: boolean
  describe(options?: { readonly redactSecrets?: boolean }): SettingsDescriptor[]
  update(ns: string, patch: object, expectedRevision?: number): Promise<void>
  replace(ns: string, section: object, expectedRevision?: number): Promise<void>
  mutate(ns: string, ops: readonly SettingsPathOp[], expectedRevision?: number): Promise<void>
  prepareDocument(): Promise<string>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /**
     * slim-r5b (B族): dsh-settings husk — the settings service face
     * (`SettingsForms` above), `undefined` until a settings provider is
     * composed into the profile.
     */
    settings?: SettingsForms
  }
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /**
     * Every seam refusal that is not a stale write: an unregistered or malformed
     * namespace, a read-only provider, schema validation, storage.
     */
    'settings/rejected': { readonly ns: string }
    /**
     * The stored revision moved after the caller read it. Its own outcome rather
     * than an invalid request: the caller must re-read and re-apply.
     */
    'settings/conflict': { readonly ns: string; readonly expected: number; readonly actual: number }
    /**
     * The provider refused a valid credential write, for example because the
     * stored document no longer parses. The details name only the reference,
     * never the value.
     */
    'credential/rejected': { readonly ref: string }
  }
}

/** Confirmation that the settings document was handed to the native editor. */
export interface SettingsDocumentOpenValue {
  readonly opened: true
}
