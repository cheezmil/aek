// 修正版 probe（#45/#45b）：exact-top-level-name 匹配 + import type / export type / declare module 全捕。
// 三种口径：
//   V = 活文件里的 VALUE 边（import 默认/命名/星号、export from、动态 import()、require）—— 运行时承重
//   T = TYPE 边（import type、export type ... from、declare module）—— 仅编译期承重
//   S = 运行时字符串挂载（非 import 行、引号内点名 del 集）—— 动态注册表
import fs from 'node:fs'
import path from 'node:path'

const repoRoot = process.cwd()
const j = JSON.parse(fs.readFileSync('/tmp/final-keep.json', 'utf8'))
const del = new Set(j.del)
const SKIP = new Set(['node_modules', 'dist', 'lib', 'coverage'])

const dir2name = new Map()
for (const p of fs.readdirSync(path.join(repoRoot, 'packages'))) {
  const top = path.join(repoRoot, 'packages', p)
  if (!fs.statSync(top).isDirectory()) continue
  const scan = (d) => {
    for (const f of fs.readdirSync(d)) {
      const fp = path.join(d, f)
      const st = fs.statSync(fp)
      if (st.isDirectory()) { if (!SKIP.has(f)) scan(fp) }
      else if (f === 'package.json') {
        try {
          const pj = JSON.parse(fs.readFileSync(fp, 'utf8'))
          if (pj.name) dir2name.set(path.relative(repoRoot, d), pj.name)
        } catch {}
      }
    }
  }
  scan(top)
}

// 归一：specifier 顶层包名
const topLevel = (spec) => spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]
// 精确判断顶层名是否在 del 集（前缀假阳性如 dsh-agent-preset ⊂ dsh-agent-preset-registry 由此消除）
const inDel = (spec) => del.has(topLevel(spec))

const V = [], T = [], S = []
for (const [dir, ownName] of dir2name) {
  if (del.has(ownName)) continue // 只扫活(keep)目录
  const src = path.join(repoRoot, dir, 'src')
  if (!fs.existsSync(src)) continue
  const files = []
  const walk = (d) => {
    for (const f of fs.readdirSync(d)) {
      const fp = path.join(d, f)
      const st = fs.statSync(fp)
      if (st.isDirectory()) { if (!SKIP.has(f)) walk(fp) }
      else files.push(fp)
    }
  }
  walk(src)
  for (const f of files) {
    const rel = path.relative(repoRoot, f)
    if (!/\.(ts|tsx|mjs|cjs|js)$/.test(rel)) continue
    if (/(^|\/)(tests?|__tests__|__fixtures__|e2e|benchmark)(\/|$)/.test(rel)) continue
    if (/\.(spec|test|e2e|fixture|snap|mock)\./i.test(rel)) continue
    const lines = fs.readFileSync(f, 'utf8').split('\n')
    lines.forEach((line, i) => {
      const ln = i + 1
      const specs = [...line.matchAll(/(?:from|import)\s*\(?\s*(['"])([^'"]+)\1/g)].map((m) => m[2])
      specs.push(...[...line.matchAll(/\brequire\(\s*(['"])([^'"]+)\1\s*\)/g)].map((m) => m[2]))
      // V: value import/export（非 type）
      const vHits = specs.filter((s) => inDel(s) && !/^\s*import\s+type\b|^import\s+type\b|^\s*export\s+type\b/.test(line))
      if (vHits.length) V.push(`${rel}:${ln} ${[...new Set(vHits)].join(' ')} | ${line.trim().slice(0, 120)}`)
      // T: type 边
      const tHits = specs.filter((s) => inDel(s) && /import\s+type\b|export\s+type\b/.test(line))
      if (tHits.length) T.push(`${rel}:${ln} ${[...new Set(tHits)].join(' ')} | ${line.trim().slice(0, 140)}`)
      const dm = line.match(/^(\s*)declare\s+module\s+(['"])([^'"]+)\2/)
      if (dm && inDel(dm[3])) T.push(`${rel}:${ln} declare-module ${dm[3]} | ${line.trim().slice(0, 120)}`)
      // S: 非 import/export 行里的引号字符串点名
      const bare = line.replace(/import\b.*$/s, '').replace(/^.*?(from\s*(['"]))/s, '$1')
      if (!/^\s*(import|export)\b/.test(line)) {
        const qs = [...line.matchAll(/(['"])([^'"`]*(dsh-[a-z0-9-]+)[^'"`]*)\1/g)]
        const sHits = [...new Set(qs.map((m) => m[2]))].filter((s) => inDel(s))
        if (sHits.length) S.push(`${rel}:${ln} ${sHits.join(' ')} | ${line.trim().slice(0, 140)}`)
      }
    })
  }
}
console.log(`\n== V value-edges: ${V.length}`)
V.forEach((x) => console.log(' ', x))
console.log(`\n== T type-edges: ${T.length}`)
T.forEach((x) => console.log(' ', x))
console.log(`\n== S string-mounts: ${S.length}`)
S.forEach((x) => console.log(' ', x))
