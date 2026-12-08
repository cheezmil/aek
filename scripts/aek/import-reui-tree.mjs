#!/usr/bin/env node
/**
 * import-reui-tree.mjs — pull ReUI's headless-tree base + c-tree-3 example
 * into aek-web via the shadcn CLI, then strip ReUI site-local pieces
 * (IconPlaceholder / 5-icon-lib switcher) down to host `lucide-react` icons.
 *
 * WHY: the primary sidebar needs a tree-row rendering layer that scales to
 * "very many rows in the future". ReUI's tree = @headless-tree data-driven
 * model (only expanded branches materialize); beUI's file-tree flattens ALL
 * visible rows into motion.div springs — decided against for this use.
 *
 *   node scripts/aek/import-reui-tree.mjs            # read-only plan (no network, no writes)
 *   node scripts/aek/import-reui-tree.mjs --yes      # execute: registry entry + CLI add + icon swap + tsc check
 *
 * Idempotence: re-running --yes after a successful import re-applies the
 * icon swap to whatever files exist and re-runs the check (harmless).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..', '..')
const WEB = join(ROOT, 'apps', 'aek-web')
const COMPONENTS_JSON = join(WEB, 'components.json')
const OXLINTRC = join(ROOT, '.oxlintrc.json')
const BASE_TREE = join(WEB, 'src', 'components', 'reui', 'tree.tsx')
const EXAMPLE = join(WEB, 'src', 'components', 'examples', 'c-tree-3.tsx')
const REUI_SCOPE_URL = 'https://reui.io/r/styles/base-nova/{name}.json'

// ReUI registry output keeps upstream style (double quotes / semicolons) and
// `any` seams; the house gate (oxlint type-aware + @stylistic + @shadcn/lint)
// would flag ~150 hits. The repo precedent for byte-verbatim registry output
// is the exempt layer (see .oxlintrc.json: `ui/**`, aek-ui-gallery ported).
// These two ignorePatterns entries mirror that.
const OX_EXEMPTIONS = [
  'apps/aek-web/src/components/reui/**', // ReUI (MIT) registry base component (shadcn CLI output) keeps upstream style and idioms; regenerable via `shadcn add @reui/c-tree-3` (scripts/aek/import-reui-tree.mjs).
  'apps/aek-web/src/components/examples/**', // ReUI (MIT) registry examples kept upstream as reference for the primary-sidebar tree row layer; house adaptations live outside this folder and are linted normally.
]

/** Ensure both exemption lines are present in .oxlintrc.json ignorePatterns. */
function ensureOxExemptions() {
  const src = readFileSync(OXLINTRC, 'utf8')
  const missing = OX_EXEMPTIONS.filter((line) => !src.includes(line.trimStart()))
  if (missing.length === 0) return false
  const marker = '"**/node_modules/**",'
  const next = src.replace(marker, `${marker}\n${missing.map((m) => `    ${m}`).join('\n')}`)
  writeFileSync(OXLINTRC, next)
  return true
}

const args = process.argv.slice(2)
const execute = args.includes('--yes')
if (args.includes('--help') || args.includes('-h')) {
  console.log('usage: node scripts/aek/import-reui-tree.mjs [--yes]')
  process.exit(0)
}

// ── icon swap (shared by plan display and execution) ────────────────────────
// ReUI's IconPlaceholder picks among 5 icon libs (lucide/tabler/hugeicons/
// phosphor/remixicon); the host uses lucide-react (declared stack). The
// `lucide="XxxIcon"` attribute names the lucide component (drop "Icon").
const LUCIDE_FALLBACK = { Minus: 'Minus', Plus: 'Plus', ChevronDown: 'ChevronDown', Folder: 'Folder', FolderOpen: 'FolderOpen', File: 'File' }

/**
 * Rewrite one ReUI component file: replace the IconPlaceholder import with a
 * lucide-react import and every IconPlaceholder element with its lucide form.
 * @returns {boolean} true when the file existed and was (re)written
 */
function swapIcons(file) {
  if (!existsSync(file)) return false
  let src = readFileSync(file, 'utf8')
  const before = src
  const used = new Set()
  // Each IconPlaceholder element: capture the lucide= value, keep className /
  // stroke / strokeWidth, drop the four foreign-lib attributes.
  src = src.replace(/<IconPlaceholder\s+lucide="([A-Za-z0-9]+)Icon"([\s\S]*?)\/>/g, (m, name, rest) => {
    used.add(name)
    const kept = rest
      .split(/\n/)
      .map((l) => l.replace(/\s*(tabler|hugeicons|phosphor|remixicon)="[^"]*"/g, ''))
      .join('\n')
      .replace(/\s{2,}/g, ' ')
      .replace(/\s+\/>$/, ' />')
    const comp = LUCIDE_FALLBACK[name] ?? name
    return `<${comp}${kept}>`
  })
  src = src.replace(
    /import\s*\{\s*IconPlaceholder\s*\}\s*from\s*["']@\/app\/\(create\)\/components\/icon-placeholder["']\n?/,
    '',
  )
  if (used.size > 0) {
    const list = [...used].sort().join(', ')
    const importLine = `import { ${list} } from "lucide-react"\n`
    if (!/import \{[^}]*\} from "lucide-react"/.test(src)) {
      // insert after the first existing import line
      src = src.replace(/^(\s*import [\s\S]*?\n)(?!\s*import)/, `$1${importLine}`)
    } else {
      src = src.replace(/import \{([^}]*)\} from "lucide-react"/, (m, inner) => {
        const merged = new Set(inner.split(',').map((s) => s.trim()).concat([...used]))
        return `import { ${[...merged].filter(Boolean).join(', ')} } from "lucide-react"`
      })
    }
  }
  if (src !== before) writeFileSync(file, src)
  return src !== before
}

// ── plan (read-only) ─────────────────────────────────────────────────────────
if (!execute) {
  console.log('import-reui-tree — dry-run plan (read-only; no network, no writes):')
  console.log(`  1. components.json: ensure registries["@reui"] = ${REUI_SCOPE_URL}`)
  console.log(`  2. pnpm exec shadcn add @reui/c-tree-3   (in ${WEB})`)
  console.log(`       - writes ${join('src', 'components', 'reui', 'tree.tsx').split('apps/aek-web/')[1] || 'src/components/reui/tree.tsx'}`)
  console.log(`       - writes src/components/examples/c-tree-3.tsx`)
  console.log('       - installs: @headless-tree/core, @headless-tree/react, @base-ui/react (cn, lucide-react already present)')
  console.log('  3. icon swap: ReUI site-local IconPlaceholder (5-lib switcher) -> host lucide-react')
  console.log(`       - ${BASE_TREE}`)
  console.log(`       - ${EXAMPLE}`)
  console.log('  4. .oxlintrc.json: exempt reui/** + examples/** (upstream-verbatim registry output, same layer as ui/**)')
  console.log('  5. verify: pnpm exec tsc --noEmit in apps/aek-web')
  console.log('\nno-args is safe/dry-run; run with --yes to execute.')
  process.exit(0)
}

// ── execute ──────────────────────────────────────────────────────────────────
console.log('[1/5] components.json: ensure @reui registry scope…')
const cj = JSON.parse(readFileSync(COMPONENTS_JSON, 'utf8'))
cj.registries ??= {}
const hadScope = Object.hasOwn(cj.registries, '@reui')
cj.registries['@reui'] = REUI_SCOPE_URL
if (!hadScope) {
  writeFileSync(COMPONENTS_JSON, JSON.stringify(cj, null, 2) + '\n')
  console.log(`      + registries["@reui"] = ${REUI_SCOPE_URL}`)
} else {
  console.log('      already present, untouched')
}

console.log('[2/5] shadcn CLI: add @reui/c-tree-3…')
const localBin = join(WEB, 'node_modules', '.bin', 'shadcn')
let cli = ['pnpm', 'exec', 'shadcn', 'add', '@reui/c-tree-3', '-y', '--overwrite']
if (!existsSync(localBin)) {
  console.log('      local shadcn binary missing -> falling back to pnpm dlx shadcn@latest')
  cli = ['pnpm', 'dlx', 'shadcn@latest', 'add', '@reui/c-tree-3', '-y', '--overwrite']
}
const run = spawnSync(cli[0], cli.slice(1), { cwd: WEB, stdio: 'inherit' })
if (run.status !== 0) {
  console.error(`shadcn add failed (exit ${run.status}) — aborting; components.json kept (harmless, git-tracked).`)
  process.exit(1)
}
console.log(`      CLI done. base tree: ${existsSync(BASE_TREE) ? 'written' : 'MISSING'}; example: ${existsSync(EXAMPLE) ? 'written' : 'MISSING'}`)
if (!existsSync(BASE_TREE) || !existsSync(EXAMPLE)) {
  console.error('      expected output files missing — check CLI output / target layout, aborting before the icon swap.')
  process.exit(1)
}

console.log('[3/5] icon swap (IconPlaceholder -> lucide-react)…')
for (const f of [BASE_TREE, EXAMPLE]) {
  console.log(`      ${swapIcons(f) ? 'rewritten' : 'unchanged'}: ${f}`)
}

console.log('[4/5] .oxlintrc.json: upstream-verbatim exemption…')
if (ensureOxExemptions()) {
  console.log('      + reui/** + examples/** ignorePatterns added')
} else {
  console.log('      already exempt, untouched')
}

console.log('[5/5] typecheck (tsc --noEmit)…')
const tsc = spawnSync('pnpm', ['exec', 'tsc', '--noEmit'], { cwd: WEB, stdio: 'inherit' })
if (tsc.status !== 0) {
  console.error(`\ntsc reported issues (exit ${tsc.status}) — fix before promoting this UI; files are in place.`)
  process.exit(1)
}
console.log('\nimport-reui-tree: OK — ReUI tree base + c-tree-3 example in aek-web, icons swapped to lucide-react, tsc clean.')
console.log('next: wire the example into the primary sidebar (data model from nav-model.ts) and run `pnpm run lint` at the repo root.')
