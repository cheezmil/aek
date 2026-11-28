import { readFileSync } from 'node:fs'
const LT = String.fromCharCode(60)
const GT = String.fromCharCode(62)
const src = readFileSync(new URL('../src/engine.ts', import.meta.url), 'utf8')
const lines = src.split('\n')
const line = lines[208] // L209
// expected whole-block regex body
const expected = LT + 'think[\\s\\S]*?' + LT + '/think' + GT
console.log('L209 raw :', JSON.stringify(line))
console.log('expected :', JSON.stringify(expected))
// find where they diverge
const hay = line.includes('/gi') ? line : ''
console.log('line contains expected substring?', line.includes(expected))
// dump char codes of the "think" area
const idx = line.indexOf('think')
for (let i = idx - 1; i < Math.min(line.length, idx + 30); i++) {
  process.stdout.write(String.fromCharCode(line.charCodeAt(i)) === line[i] ? line[i] : '?')
}
console.log('')
// Print the exact code points of chars 0..24 of the substring starting at "  .replace"
const seg = line.slice(line.indexOf('.replace') + 8, line.indexOf('/gi'))
console.log('regex body codepoints:', [...seg].map(c => c.charCodeAt(0)).join(','))
