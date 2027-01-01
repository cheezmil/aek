import { readFileSync } from 'node:fs'
import { isBuiltin } from 'node:module'
import { dirname, join } from 'node:path'
import { defineConfig } from 'tsdown'

const dir = import.meta.dirname

/**
 * Root `.mjs` siblings (`../home.mjs`, `../ops.mjs`, `../external-supervisor.mjs`,
 * …) are checked-in ES sources shipped verbatim via `files`, not tsdown output.
 * The host half imports them as `../<name>.mjs`; that specifier only resolves
 * from the OUTPUT location (`lib/index.js` → package root), never from
 * `lib/types/` during bundling — so keep those specifiers verbatim as imports
 * instead of resolving/bundling them here.
 */
const ROOT_MJS = /^\.\.\/[a-z0-9-]+\.mjs$/u

/** Production dependencies (deps + peer + optional) stay external, matched by
 *  bare specifier (name or `name/subpath`). Everything else inlines. */
const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
  dependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
}
const productionNames = [
  ...Object.keys(manifest.dependencies ?? {}),
  ...Object.keys(manifest.peerDependencies ?? {}),
  ...Object.keys(manifest.optionalDependencies ?? {}),
]
const isProductionDependency = (specifier: string): boolean =>
  productionNames.some(name => specifier === name || specifier.startsWith(`${name}/`))

export default defineConfig([
  {
    // Host (node) half: the tsc pass (tsconfig.json → lib/types) emits
    // `lib/types/index.js`; this re-bundles it into the single `lib/index.js`
    // that package.json `main` / `exports["."]` points at. Production deps and
    // the checked-in root `.mjs` siblings stay as imports; every other local
    // module inlines. Declarations come from tsc (`lib/types/*.d.ts`), so no
    // tsdown dts pass.
    entry: ['lib/types/index.js'],
    outDir: 'lib',
    format: ['esm'],
    platform: 'node',
    target: 'es2024',
    fixedExtension: false,
    dts: false,
    clean: false,
    sourcemap: false,
    deps: {
      neverBundle: (specifier: string) => isProductionDependency(specifier) || ROOT_MJS.test(specifier),
      alwaysBundle: (specifier: string) => !isBuiltin(specifier) && !isProductionDependency(specifier) && !ROOT_MJS.test(specifier),
    },
  },
])
