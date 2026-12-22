/**
 * Type face of `@cheezmil/coraek/json5` (the JSON5 store pair; see
 * `json5-store.mjs` for the semantics: canonical-JSON writes, JSON5-tolerant
 * reads, one-shot `.json` → `.json5` legacy migration).
 */

/** One migration report row (a corrupt twin is reported, never thrown). */
export type Json5MigrationReport = {
  name: string
  migrated: boolean
  error?: string
}

/**
 * Normalize a store name to its canonical `.json5` form
 * (`'x.json'` → `'x.json5'`; a `.json5` name passes through).
 */
export function canonicalJson5Name(name: string): string

/** The pre-JSON5 legacy twin of a store name (`'x.json5'` → `'x.json'`). */
export function legacyJsonName(json5Name: string): string

/** The canonical `.json5` store path under a data root. */
export function json5StorePath(json5Name: string, root: string): string

/** The legacy `.json` twin path under a data root. */
export function legacyJsonPath(json5Name: string, root: string): string

/**
 * Read a store under `root`.
 * @returns the parsed document, or `null` when neither the store nor its
 * legacy twin exists. THROWS on a corrupt document — callers degrade.
 */
export function readJson5Store(json5Name: string, root: string): unknown | null

/**
 * Write a store under `root` (atomic; canonical JSON, 2-space indent +
 * trailing newline). A surviving legacy `.json` twin is removed.
 */
export function writeJson5Store(json5Name: string, root: string, doc: unknown): void

/** Remove a store and its legacy twin (best-effort). */
export function removeJson5Store(json5Name: string, root: string): void

/**
 * Migrate every named store from its legacy `.json` twin to `.json5`
 * (byte-verbatim copy; corrupt twins are left in place and reported).
 */
export function migrateJson5Stores(root: string, names: readonly string[]): Json5MigrationReport[]
