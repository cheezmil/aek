#!/usr/bin/env node
/**
 * capture-dark.mjs — capture the AEK console with the `.dark` base theme forced.
 *
 * The base theme is applied as the `.dark` class on <html> (see
 * apps/aek-web/src/base-theme.ts + index.css dark palette). To verify the
 * dark-mode look matches the shadcnspace demo without permanently flipping
 * the user's stored preference, this drives the dev shell's CDP port, toggles
 * the class, captures, then restores the class. READ-ONLY with respect to
 * stored preferences: it only mutates the live page state.
 *
 * Usage:
 *   node scripts/aek/capture-dark.mjs --slot next --out /tmp/aek-verify
 *   node scripts/aek/capture-dark.mjs --slot next --reload
 *
 * Prereqs: the NEXT slot dev shell is up (CDP 1688) and its web host (1687).
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { slotHome, slotConfig } from './shared-logic.mjs'

const argv = process.argv.slice(2)
const slotIndex = argv.indexOf('--slot')
const slotName = slotIndex >= 0 ? argv[slotIndex + 1] : 'next'
const outIndex = argv.indexOf('--out')
const OUT = outIndex >= 0 ? argv[outIndex + 1] : join(slotHome(slotName), 'shots')
const reload = argv.includes('--reload')
const CDP_PORT = Number(process.env.AEK_CDP_PORT ?? slotConfig(slotName).cdpPort)

async function getJson(path) {
  const url = `http://127.0.0.1:${String(CDP_PORT)}${path}`
  let last
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(5000) })
      return await res.json()
    } catch (err) { last = err }
  }
  throw last
}

class Cdp {
  constructor(url) { this.url = url; this.seq = 0; this.pending = new Map(); this.handlers = new Map() }
  open() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.url)
      this.ws.onopen = () => resolve()
      this.ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data)
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve: r, reject: j } = this.pending.get(msg.id)
          this.pending.delete(msg.id)
          msg.error ? j(new Error(JSON.stringify(msg.error))) : r(msg.result)
        }
      }
      this.ws.onerror = (err) => reject(new Error('cdp ws error'))
    })
  }
  send(method, params = {}, { timeoutMs = 15000 } = {}) {
    const id = ++this.seq
    const payload = JSON.stringify({ id, method, params })
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`cdp timeout: ${method}`)) }, timeoutMs)
      this.pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v) }, reject: (e) => { clearTimeout(timer); reject(e) } })
      this.ws.send(payload)
    })
  }
}

const targets = await getJson('/json/list')
const page = targets.find((t) => t.type === 'page' && (t.url.includes('/ui/') || t.url.endsWith('/') || t.url.includes('1687')))
if (!page) { console.error('[dark] no console CDP page target found'); process.exit(2) }
process.stdout.write(`[cdp] ${page.title} → ${page.url} (port ${CDP_PORT})\n`)

const cdp = new Cdp(page.webSocketDebuggerUrl)
await cdp.open()
await cdp.send('Page.enable')

if (reload) {
  await cdp.send('Page.reload', { ignoreCache: true }, { timeoutMs: 20000 })
  process.stdout.write('[dark] page reloaded (ignoreCache)\n')
}

// Wait for the React root so the class toggle lands on a live tree.
let ready = false
for (let i = 0; i < 40; i++) {
  const probe = await cdp.send('Runtime.evaluate', {
    expression: "document.querySelector('aside nav') !== null || document.querySelector('main') !== null",
    returnByValue: true,
  })
  if (probe.result?.value === true) { ready = true; break }
  await new Promise((r) => setTimeout(r, 250))
}
process.stdout.write(`[dark] console ready=${String(ready)}\n`)

// Force the dark base theme on the live page, snapshot the computed bg to
// prove the tokens actually resolved, then capture.
const before = await cdp.send('Runtime.evaluate', {
  expression: "document.documentElement.classList.add('dark'); getComputedStyle(document.documentElement).getPropertyValue('--aek-bg').trim()",
  returnByValue: true,
})
process.stdout.write(`[dark] forced .dark; --aek-bg = ${JSON.stringify(before.result?.value)}\n`)
await new Promise((r) => setTimeout(r, 600))

mkdirSync(OUT, { recursive: true })
const shot = await cdp.send('Page.captureScreenshot', { format: 'png' })
const file = join(OUT, 'console-dark.png')
writeFileSync(file, Buffer.from(shot.data, 'base64'))
process.stdout.write(`[dark] ${file}\n`)

// Restore the previous class state (remove the forced .dark) so we leave the
// page as we found it; the renderer's own theme controller re-applies on next
// paint from its stored preference.
await cdp.send('Runtime.evaluate', {
  expression: "document.documentElement.classList.remove('dark'); 'restored'",
  returnByValue: true,
})
process.stdout.write('[dark] restored class (page state only; preference untouched)\n')
await cdp.ws.close()
