// live-src 字符串引用 probe：keep(活) 包 src 里以字符串形式点名 del 集的包。
// 只报非 import 行（import 边 probe3 已=0）；manifest/package.json 单独列。
// 引号字符串记 `L行号`；非引号（注释/标识符）记 `nL行号`。
import fs from 'node:fs'
import path from 'node:path'

const repoRoot = process.cwd()
const j = JSON.parse(fs.readFileSync('/tmp/final-keep.json', 'utf8'))
const delNames = j.del
const keepNames = new Set(j.keep)
const SKIP = new Set(['node_modules', 'dist', 'lib', 'coverage', '.git'])

// 全仓 name -> 目录 映射（磁盘 220 包）
const byName = new Map()
for (const p of fs.readdirSync(path.join(repoRoot, 'packages'))) {
  const scan = (d) => {
    for (const f of fs.readdirSync(d)) {
      const fp = path.join(d, f)
      const st = fs.statSync(fp)
      if (st.isDirectory()) { if (!SKIP.has(f)) scan(fp) }
      else if (f === 'package.json') {
        try {
          const pj = JSON.parse(fs.readFileSync(fp, 'utf8'))
          if (pj.name) byName.set(pj.name, path.relative(repoRoot, d))
        } catch {}
      }
    }
  }
  const top = path.join(repoRoot, 'packages', p)
  if (!fs.statSync(top).isDirectory()) continue
  scan(top)
}
console.error(`name-map: ${byName.size} dirs; del-missing-dir: ${j.del.filter((n) => !byName.has(n)).length} keep-missing-dir: ${[...keepNames].filter((n) => !byName.has(n)).length}`)

for (const dir of byName.values()) {
  const src = path.join(repoRoot, dir, 'src')
  if (!fs.existsSync(src)) continue
  const files = []
  const walk = (d) => {
    for (const f of fs.readdirSync(d)) {
      const p = path.join(d, f)
      const st = fs.statSync(p)
      if (st.isDirectory()) { if (!SKIP.has(f)) walk(p) }
      else files.push(p)
    }
  }
  walk(src)
  for (const f of files) {
    const rel = path.relative(repoRoot, f)
    if (!/\.(ts|tsx|mjs|cjs|js|json5)$/.test(rel)) continue
    if (/(^|\/)(tests?|__tests__|__fixtures__|e2e|benchmark)(\/|$)/.test(rel)) continue
    if (/\.(spec|test|e2e|fixture|snap|mock)\./i.test(rel)) continue
    if (rel.endsWith('package.json')) continue
    const lines = fs.readFileSync(f, 'utf8').split('\n')
    const found = new Map() // bare -> {q:[], n:[]}
    lines.forEach((line, i) => {
      const isImport = /^\s*(import|export)\s/.test(line) && /from\s|require\(/i.test(line)
      for (const dn of delNames) {
        const bare = dn.replace(/^@deepseek-ai\//, '')
        if (!line.includes(bare)) continue
        const rec = found.get(bare) ?? (found.set(bare, { q: [], n: [] }), found.get(bare))
        const qm = line.match(new RegExp('["\u0027`]([^"\u0027`]*' + bare.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')[^"\u0027`]*["\u0027`]'))
        if (qm) rec.q.push(i + 1)
        else if (!isImport) rec.n.push(i + 1)
        break
      }
    })
    if (!found.size) continue
    const parts = [...found.entries()]
      .map(([b, r]) => `${b} ${r.q.length ? 'L' + r.q.slice(0, 8).join(',') : ''}${r.n.length ? ' nL' + r.n.slice(0, 8).join(',') : ''}`)
      .join(' | ')
    console.log(`${rel}\n    ${parts}`)
  }
}
