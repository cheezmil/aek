#!/usr/bin/env node
// One-shot CDP DOM probe against the dev shell's CDP endpoint (default 1688).
// Usage: node scripts/aek/cdp-probe.mjs -f probe.js [url-match]
//        (the probe expression JS is read from the file, so shell quoting is moot)
// The expression is evaluated in the matched page target (returnByValue).
// Default port 1688 (next dev shell); override with $AEK_CDP_PORT.
// Read-only: attaches, evaluates, closes. Does not navigate or click.
import { readFileSync } from 'node:fs'

const args = process.argv.slice(2)
const port = Number(process.env.AEK_CDP_PORT ?? 1688)
let expr = ''
let urlMatch = ''
if (args[0] === '-f') {
  expr = readFileSync(args[1], 'utf8')
  urlMatch = args[2] ?? ''
} else {
  expr = args[0] ?? ''
  urlMatch = args[1] ?? ''
}
if (!expr.trim()) {
  process.stdout.write('usage: node scripts/aek/cdp-probe.mjs -f <probe.js> [url-match]\n')
  process.exit(2)
}

const base = `http://127.0.0.1:${port}`
async function getTargets() {
  const res = await fetch(`${base}/json`)
  if (!res.ok) throw new Error(`GET /json failed: ${res.status}`)
  return await res.json()
}

const targets = await getTargets()
const pages = targets.filter((t) => t.type === 'page')
const match = urlMatch ? pages.filter((t) => t.url.includes(urlMatch)) : pages
const target = match[0] ?? pages.find((p) => /skillsLibrary|ui\/skills/i.test(p.url)) ?? pages[0]
if (!target) {
  process.stdout.write(`no page target found on ${port}; targets:\n${pages.map((p) => p.url).join('\n')}\n`)
  process.exit(3)
}
process.stdout.write(`[probe] ${target.title} → ${target.url}\n`)

const ws = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((resolve, reject) => {
  ws.onopen = resolve
  ws.onerror = (e) => reject(new Error('ws error'))
  ws.onclose = () => reject(new Error('ws closed early'))
})

let seq = 0
const pending = new Map()
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data)
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id)
    pending.delete(msg.id)
    msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result)
  }
}
function send(method, params = {}) {
  const id = ++seq
  ws.send(JSON.stringify({ id, method, params }))
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }))
}

try {
  await send('Runtime.enable')
  const out = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
  process.stdout.write(JSON.stringify(out.result?.value ?? out, null, 2) + '\n')
} finally {
  ws.close()
}
