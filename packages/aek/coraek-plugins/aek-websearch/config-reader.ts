/**
 * Config reader for `~/.aek/websearch/`.
 *
 * Reads:
 * - `providers.json5` — provider list (enabled/disabled); a pre-JSON5
 *   `providers.yml` twin is honored on the read path
 * - `{kind}.db` — API keys via encrypted KeyStore
 *
 * @module aek-websearch/config-reader
 */

import { existsSync, readFileSync } from 'node:fs'
import JSON5 from 'json5'
import { parse } from 'yaml'
import { aekHomePath } from '@cheezmil/coraek/home'
import { KeyStore } from '@cheezmil/encrypted-key-store'
import { PROVIDER_KINDS } from './defaults.ts'
import type { QueueEntry } from './types.ts'

/** providers.json5 shape. */
interface ProvidersConfig {
  providers?: Record<string, { enabled?: boolean; [key: string]: unknown }>
}

/**
 * Read `~/.aek/websearch/providers.json5` (falling back to the pre-JSON5
 * `providers.yml` twin).
 * Returns default config when file is absent or malformed.
 */
export function readProviders(): QueueEntry[] {
  let data: ProvidersConfig | null = null
  const json5Path = aekHomePath('websearch', 'providers.json5')
  const legacyPath = aekHomePath('websearch', 'providers.yml')

  if (existsSync(json5Path)) {
    try {
      data = JSON5.parse(readFileSync(json5Path, 'utf-8')) as ProvidersConfig
    } catch {
      return []
    }
  } else if (existsSync(legacyPath)) {
    // Pre-JSON5 twin: the same document serialized as YAML.
    try {
      data = parse(readFileSync(legacyPath, 'utf-8')) as ProvidersConfig
    } catch {
      return []
    }
  }

  const entries: QueueEntry[] = []
  if (data?.providers) {
    for (const [kind, cfg] of Object.entries(data.providers)) {
      if (!PROVIDER_KINDS.includes(kind as typeof PROVIDER_KINDS[number])) continue
      entries.push({ kind: kind as QueueEntry['kind'], enabled: cfg.enabled !== false })
    }
  }
  return entries
}

/**
 * Read keys from the encrypted KeyStore for the given provider kind.
 * Returns comma-joined keys, or undefined if none found.
 */
export function readKeys(kind: string): string | undefined {
  const store = new KeyStore(kind)
  const entries = store.load()
  store.close()
  if (entries.length === 0) return undefined
  return entries.map(e => e.key).join(',')
}
