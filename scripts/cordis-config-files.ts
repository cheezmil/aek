/** Cordis Loader configuration file discovery. */

import { globSync } from 'node:fs'

/**
 * Return repository-relative Cordis Loader config paths under `root`.
 *
 * Loader configs are JSON5 (with plain-JSON twin support); legacy YAML is
 * still discovered so a not-yet-migrated checkout keeps passing. Translation
 * consistency records are sidecars, never Loader inputs.
 *
 * @param root Repository root to scan.
 * @returns Sorted repository-relative Loader configuration paths.
 */
export function cordisConfigFiles(root: string): string[] {
  return globSync(['**/*cordis*.json5', '**/*cordis*.yml', '**/*cordis*.yaml'], {
    cwd: root,
    exclude: ['.claude/**', 'node_modules/**', 'vendor/**', '**/*.i18n.json5'],
  }).sort()
}
