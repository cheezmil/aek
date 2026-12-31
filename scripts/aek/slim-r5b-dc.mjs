#!/usr/bin/env node
/**
 * slim-r5b-dc.mjs — slim-r5b DC 轮：12 包删除 + 级联清扫（用户 2026-12-31 裁定「干啊，我都不需要」）。
 *
 * 删除 12 包（功能死判定，见 aek-todos #66 轮记录）：
 *   client: ui-approval / ui-workspace / ui-sidebar-right / ui-sidebar-documentpreview
 *           / ui-sidebar-browser / ui-directory-picker-browse / ui-directory-picker-native
 *   host:   directory-picker / directory-picker-auto / directory-picker-browse / directory-picker-native
 *
 * 默认只读（逐行校验编辑目标存在），--yes 才落盘。
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..', '..')
const yes = process.argv.includes('--yes')

const DEL12 = [
  'packages/client/ui-approval',
  'packages/client/ui-workspace',
  'packages/client/ui-sidebar-right',
  'packages/client/ui-sidebar-documentpreview',
  'packages/client/ui-sidebar-browser',
  'packages/client/ui-directory-picker-browse',
  'packages/client/ui-directory-picker-native',
  'packages/host/directory-picker',
  'packages/host/directory-picker-auto',
  'packages/host/directory-picker-browse',
  'packages/host/directory-picker-native',
]
const PKG_NAMES = [
  '@deepseek-ai/dsh-client-ui-approval',
  '@deepseek-ai/dsh-client-ui-workspace',
  '@deepseek-ai/dsh-client-ui-sidebar-right',
  '@deepseek-ai/dsh-client-ui-sidebar-documentpreview',
  '@deepseek-ai/dsh-client-ui-sidebar-browser',
  '@deepseek-ai/dsh-client-ui-directory-picker-browse',
  '@deepseek-ai/dsh-client-ui-directory-picker-native',
  '@deepseek-ai/dsh-host-directory-picker',
  '@deepseek-ai/dsh-host-directory-picker-auto',
  '@deepseek-ai/dsh-host-directory-picker-browse',
  '@deepseek-ai/dsh-host-directory-picker-native',
]

const edits = [] // { file, kind, desc, check(), apply(s)->s }
function lineFilters(file, patterns, desc) {
  edits.push({
    file, desc, kind: 'lines',
    check: () => {
      const s = readFileSync(resolve(root, file), 'utf8')
      const lines = s.split('\n').filter(l => patterns.some(p => l.includes(p)))
      return lines.length > 0 ? lines : ['NO TARGET LINES FOUND']
    },
    apply: s => s.split('\n').filter(l => !patterns.some(p => l.includes(p))).join('\n'),
  })
}
function replaceOnce(file, oldText, newText, desc) {
  edits.push({
    file, desc, kind: 'replace',
    check: () => {
      const n = readFileSync(resolve(root, file), 'utf8').split(oldText).length - 1
      return n === 1 ? ['ok'] : [`expected 1 occurrence, found ${n}`]
    },
    apply: s => {
      const n = s.split(oldText).length - 1
      if (n !== 1) throw new Error(`${file}: ${desc}: expected 1 occurrence, found ${n}`)
      return s.replace(oldText, newText)
    },
  })
}
function removeJsonKeyLine(file, key, desc) {
  lineFilters(file, [`"${key}": "workspace:*"`], desc)
}

// ── 1. web-app cordis.patch.json5：删 6 个挂载行（含嵌套 disabled 块）──
{
  const file = 'packages/bundle/web-app/cordis.patch.json5'
  const ids = ['directory-picker', 'ui-sidebar-right', 'ui-sidebar-documentpreview', 'ui-sidebar-browser', 'ui-approval', 'ui-workspace']
  edits.push({
    file, desc: `cordis.patch.json5: drop mount rows ${ids.join(', ')}`, kind: 'patch-rows',
    check: () => {
      const s = readFileSync(resolve(root, file), 'utf8')
      const lines = s.split('\n')
      const missing = ids.filter(id => !lines.some(l => l.trim() === `id: '${id}',`))
      return missing.length === 0 ? ['all 6 id rows present'] : [`missing id rows: ${missing.join(', ')}`]
    },
    apply: s => {
      const lines = s.split('\n')
      for (const id of ids) {
        const i = lines.findIndex(l => l.trim() === `id: '${id}',`)
        if (i < 0) throw new Error(`patch row ${id} not found`)
        // 向上找块起点（'{ ' 行），向下按花括号深度找块终点
        let start = i
        while (!/^\s*{/.test(lines[start])) start--
        let depth = 0
        let end = start
        for (let j = start; j < lines.length; j++) {
          depth += lines[j].split('{').length - 1 - (lines[j].split('}').length - 1)
          if (depth === 0) { end = j; break }
        }
        lines.splice(start, end - start + 1)
      }
      const out = lines.join('\n')
      // JSON5 解析校验（复用仓内 json5）
      const JSON5 = await_json5()
      JSON5.parse(out)
      return out
    },
  })
}
function await_json5() {
  const req = createRequire(resolve(root, 'package.json'))
  return req('json5')
}

// ── 2. web-app package.json：删 12 条 dep ──
{
  const file = 'packages/bundle/web-app/package.json'
  for (const p of [
    '@deepseek-ai/dsh-client-ui-approval', '@deepseek-ai/dsh-client-ui-directory-picker-browse',
    '@deepseek-ai/dsh-client-ui-directory-picker-native', '@deepseek-ai/dsh-client-ui-sidebar-browser',
    '@deepseek-ai/dsh-client-ui-sidebar-documentpreview', '@deepseek-ai/dsh-client-ui-sidebar-right',
    '@deepseek-ai/dsh-client-ui-workspace', '@deepseek-ai/dsh-host-directory-picker-auto',
    '@deepseek-ai/dsh-host-directory-picker-browse', '@deepseek-ai/dsh-host-directory-picker-native',
  ]) removeJsonKeyLine(file, p, 'web-app dep')
}

// ── 3. ui-sidebar package.json：inject 行 + devDep 行 ──
{
  const file = 'packages/client/ui-sidebar/package.json'
  const p = '@deepseek-ai/dsh-client-ui-workspace'
  replaceOnce(file, `        "${p}",\n`, '', 'ui-sidebar dsh.client.inject row')
  lineFilters(file, [`"${p}": "workspace:*"`], 'ui-sidebar devDependency row')
}

// ── 4. tsconfig.client.json：删 5 个 project 引用行 ──
lineFilters('tsconfig.client.json', [
  'packages/client/ui-sidebar-right', 'packages/client/ui-sidebar-documentpreview',
  'packages/client/ui-sidebar-browser', 'packages/client/ui-directory-picker-browse',
  'packages/client/ui-directory-picker-native',
], 'tsconfig.client project refs')

// ── 5. tsconfig.host.json：删 4 个 picker project 引用行 ──
lineFilters('tsconfig.host.json', [
  'packages/host/directory-picker"', 'packages/host/directory-picker-auto',
  'packages/host/directory-picker-browse', 'packages/host/directory-picker-native',
], 'tsconfig.host project refs')

// ── 6. tsconfig.base.json：删 12 包全部 paths 映射行（含 /* 通配）──
lineFilters('tsconfig.base.json', [
  'dsh-host-directory-picker', 'dsh-client-ui-sidebar-right', 'dsh-client-ui-sidebar-documentpreview',
  'dsh-client-ui-sidebar-browser', 'dsh-client-ui-approval', 'dsh-client-ui-workspace',
  'dsh-client-ui-directory-picker',
], 'tsconfig.base paths entries')

// ── 7. check-workspace-constraints.ts：删 documentpreview 白名单行 ──
lineFilters('scripts/check-workspace-constraints.ts',
  ["'@deepseek-ai/dsh-client-ui-sidebar-documentpreview': ['lib/client.*.js']"],
  'packageFileExtras row')

// ── 8. verify-cordis-config.ts：删 CHOOSER 常量与分支 ──
{
  const file = 'scripts/verify-cordis-config.ts'
  replaceOnce(file,
    `/** The adaptive directory-picker chooser package (mounts a backend row at boot). */
const CHOOSER_PACKAGE = '@deepseek-ai/dsh-host-directory-picker-auto'

`, '', 'CHOOSER_PACKAGE constant')
  replaceOnce(file,
    `/**
 * The packages the chooser mounts by runtime string (mirror of its exported
 * \`BACKEND_PACKAGES\` and \`SURFACE_PACKAGES\`), invisible to yml-row scanning: a
 * composition mounting the chooser must resolve every one, or keyless Linux CI
 * (which only ever resolves \`browse\`) hides a dropped \`-native\` dependency
 * until a macOS boot.
 */
const CHOOSER_BACKEND_PACKAGES = [
  '@deepseek-ai/dsh-host-directory-picker-native',
  '@deepseek-ai/dsh-host-directory-picker-browse',
  '@deepseek-ai/dsh-client-ui-directory-picker-browse',
  '@deepseek-ai/dsh-client-ui-directory-picker-native',
]
`, '', 'CHOOSER_BACKEND_PACKAGES constant')
  replaceOnce(file,
    `    require(packageName, reference.file)
    if (packageName === CHOOSER_PACKAGE) {
      for (const backend of CHOOSER_BACKEND_PACKAGES) require(backend, reference.file)
    }
`,
    `    require(packageName, reference.file)
`, 'chooser require branch')
}

// ── 9. package-dependency-policy.ts + spec：剪 5 个已死包条目 ──
{
  const policyLines = [
    "  '@deepseek-ai/dsh-client-ui-conversation': [\n    '@deepseek-ai/dsh-api-remotes',\n    '@deepseek-ai/dsh-client-ui-workspace',\n  ],\n",
    "  '@deepseek-ai/dsh-client-ui-model-selection': ['@deepseek-ai/dsh-client-ui-input-trigger'],\n",
    "  '@deepseek-ai/dsh-client-ui-sidebar': ['@deepseek-ai/dsh-client-ui-workspace'],\n",
    "  '@deepseek-ai/dsh-client-ui-subagent': ['@deepseek-ai/dsh-client-ui-input-trigger'],\n",
    "  '@deepseek-ai/dsh-client-ui-tool': ['@deepseek-ai/dsh-api-remotes'],\n",
  ]
  for (const line of policyLines) replaceOnce('scripts/package-dependency-policy.ts', line, '', 'policy stale entry')
  const specLines = [
    "      '@deepseek-ai/dsh-client-ui-conversation': [\n        '@deepseek-ai/dsh-api-remotes',\n        '@deepseek-ai/dsh-client-ui-workspace',\n      ],\n",
    "      '@deepseek-ai/dsh-client-ui-model-selection': ['@deepseek-ai/dsh-client-ui-input-trigger'],\n",
    "      '@deepseek-ai/dsh-client-ui-sidebar': ['@deepseek-ai/dsh-client-ui-workspace'],\n",
    "      '@deepseek-ai/dsh-client-ui-subagent': ['@deepseek-ai/dsh-client-ui-input-trigger'],\n",
    "      '@deepseek-ai/dsh-client-ui-tool': ['@deepseek-ai/dsh-api-remotes'],\n",
  ]
  for (const line of specLines) replaceOnce('scripts/verify-package-dependencies.spec.ts', line, '', 'spec stale literal')
}

// ── 10. web-agent-presets.e2e.ts：删 picker override 区 + 修注释 ──
{
  const file = 'apps/cli/tests/web-agent-presets.e2e.ts'
  replaceOnce(file,
    `    // Host rows with side effects outside this process: a bound port, a served
    // asset tree. \`api-gateway\` and \`directory-picker\`
    // stay ENABLED on purpose — the api-proxy is the host row that injects
    // \`subagents\`, \`workspace\`, and the rest of the agent plane, so disabling
    // it would hide exactly the breakage this file exists to catch: a service
    // moved into the presets that a host row still waits for. The boot audit
    // is that assertion.
`,
    `    // Host rows with side effects outside this process: a bound port, a served
    // asset tree. \`api-gateway\`
    // stays ENABLED on purpose — the api-proxy is the host row that injects
    // \`subagents\`, \`workspace\`, and the rest of the agent plane, so disabling
    // it would hide exactly the breakage this file exists to catch: a service
    // moved into the presets that a host row still waits for. The boot audit
    // is that assertion.
`, 'e2e comment')
  replaceOnce(file,
    `    // The shipped \`-auto\` chooser resolves its interaction from a running
    // host and so waits for the webserver disabled above; the browse variant
    // supplies \`directoryPicker\` without one.
    { id: 'directory-picker', disabled: true },
    { insert: [
      { id: 'directory-picker-browse', name: '@deepseek-ai/dsh-host-directory-picker-browse' },
      { id: 'ui-directory-picker-browse', name: '@deepseek-ai/dsh-client-ui-directory-picker-browse' },
    ] },
`, '', 'e2e picker override block')
}

// ── 11. web-app tests/browser-defaults.spec.ts：整文件删（import 已删包）──
edits.push({
  file: 'packages/bundle/web-app/tests/browser-defaults.spec.ts', desc: 'delete spec (imports deleted ui-sidebar-browser)',
  kind: 'delete-file',
  check: () => existsSync(resolve(root, 'packages/bundle/web-app/tests/browser-defaults.spec.ts')) ? ['present'] : ['ALREADY GONE'],
  apply: s => { rmSync(resolve(root, 'packages/bundle/web-app/tests/browser-defaults.spec.ts')); return s },
})

// ── 12. 删 12 个包目录 ──
for (const dir of DEL12) {
  edits.push({
    file: dir, desc: `rm -rf ${dir}`, kind: 'rm-dir',
    check: () => existsSync(resolve(root, dir)) ? ['present'] : ['ALREADY GONE'],
    apply: s => { rmSync(resolve(root, dir), { recursive: true, force: true }); return s },
  })
}

// ── run ──
let fail = 0
console.log(`slim-r5b-dc ${yes ? 'APPLY' : 'PLAN'} (${edits.length} edits)` )
for (const e of edits) {
  let report
  try { report = e.check() } catch (err) { report = [String(err)] }
  const bad = report.filter(r => /expected|missing|NO TARGET/.test(r))
  const tag = bad.length > 0 ? 'FAIL' : 'ok  '
  if (bad.length > 0) fail++
  console.log(`[${tag}] ${e.file} — ${e.desc} :: ${report.slice(0, 3).join(' | ')}`)
}
if (!yes) {
  console.log(fail === 0 ? '\nplan clean — rerun with --yes to apply' : `\n${fail} target(s) not found; fix plan first`)
  process.exit(fail === 0 ? 0 : 1)
}
// apply
for (const e of edits) {
  if (e.kind === 'replace') {
    const f = resolve(root, e.file)
    writeFileSync(f, e.apply(readFileSync(f, 'utf8')), 'utf8')
    console.log(`applied replace: ${e.file} (${e.desc})`)
    continue
  }
  if (e.kind === 'lines') {
    const f = resolve(root, e.file)
    const s = readFileSync(f, 'utf8')
    writeFileSync(f, e.apply(s), 'utf8')
    console.log(`applied lines: ${e.file} (${e.desc})`)
    continue
  }
  if (e.kind === 'patch-rows') {
    const f = resolve(root, e.file)
    const s = readFileSync(f, 'utf8')
    writeFileSync(f, e.apply(s), 'utf8')
    console.log(`applied patch-rows: ${e.file} (${e.desc})`)
    continue
  }
  // delete-file / rm-dir
  e.apply('')
  console.log(`applied ${e.kind}: ${e.file}`)
}
console.log('\nnext: pnpm install && pnpm typecheck')
