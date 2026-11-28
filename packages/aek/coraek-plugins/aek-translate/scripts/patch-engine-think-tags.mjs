// One-shot patch: restore the literal  think-tag bytes in engine.ts so it is
// byte-identical to the aekqp .vue source (verified via od -c on both sides).
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const p = fileURLToPath(new URL('../src/engine.ts', import.meta.url))
let s = readFileSync(p, 'utf8')
const LT = String.fromCharCode(60) // '<'
const GT = String.fromCharCode(62) // '>'

// 1) thinking-block regex line.
const oldRe = '/ think[\\s\\S]*?' + LT + '\\/think>/gi'
const newRe = '/ ' + LT + 'think[\\s\\S]*?' + LT + '\\/think>/gi'
if (!s.includes(oldRe)) {
  const m = s.match(/\.replace\(\/ \S*think\[\\s\\S\]\*?\S*\/gi/)
  console.error('oldRe not found. actual first regex line:', m && m[0])
  process.exit(1)
}
s = s.replace(oldRe, newRe)

// 2) prompt line (the .vue has a single space + think tag + single space).
const oldLine = '- Never output   blocks or hidden reasoning.'
const newLine = '- Never output ' + LT + 'think' + GT + ' blocks or hidden reasoning.'
if (!s.includes(oldLine)) {
  const m = s.match(/' - Never output +blocks or hidden reasoning\.'/)
  console.error('oldLine not found. actual:', m && m[0])
  process.exit(1)
}
s = s.replace(oldLine, newLine)

writeFileSync(p, s)
console.log('patched ok')
