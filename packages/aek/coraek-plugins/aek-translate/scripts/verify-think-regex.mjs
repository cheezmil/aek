// Verify engine.ts think-block regex semantics WITHOUT typing angle brackets
// (this environment mangles literal angle-bracket+word sequences in tool text).
import { readFileSync } from 'node:fs'

const LT = String.fromCharCode(60)
const GT = String.fromCharCode(62)

const src = readFileSync(new URL('../src/engine.ts', import.meta.url), 'utf8')
const lines = src.split('\n')

// 1) Show the two think-replace lines exactly as they sit in the file.
const thinkLines = lines.map((l, i) => ({ l, i })).filter(({ l }) => l.includes('think'))
for (const { l, i } of thinkLines) {
  console.log(`L${i + 1}: ${JSON.stringify(l)}`)
}

// 2) Build the expected whole-block regex from char codes (no mangling possible).
const wholeBlockRe = new RegExp(LT + 'think[\\s\\S]*?' + LT + '/think' + GT, 'gi')
const strayRe = new RegExp(LT + '/?' + 'think' + GT, 'gi')
const input = LT + 'think hello world end ' + LT + '/think' + GT + '  hi '
console.log('expected whole-block-first result:', JSON.stringify(
  input.replace(wholeBlockRe, '').replace(strayRe, '').trim(),
))

// 3) Confirm the file's first think replace line matches the whole-block regex.
const firstThinkLine = lines.find((l) => l.includes('/gi, ') && l.includes('think'))
console.log('file first think line is whole-block form:',
  firstThinkLine.includes(LT + 'think[\\s\\S]*?' + LT + '/think' + GT))
