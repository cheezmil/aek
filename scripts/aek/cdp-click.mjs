/**
 * cdp-click — dispatch a mouse click at viewport coordinates in a dev shell.
 *
 * Sibling of cdp-eval / cdp-reload: performs the single dev-loop UI mutation
 * needed to exercise a control (here, the skill-row SkillSwitch) so the
 * verify step can confirm a control actually toggles, not just renders.
 * Read-only state checks still go through cdp-eval.
 *
 * No argument = safe no-op that prints usage (repo zero-arg rule).
 *
 * Usage:
 *   node scripts/aek/cdp-click.mjs [port] [x] [y]
 *   x/y are viewport CSS pixels (from a getBoundingClientRect probe).
 *
 * @module aek/scripts/aek/cdp-click
 */
const port = process.argv[2] || process.env.AEK_CDP_PORT || '1688'
const x = process.argv[3]
const y = process.argv[4]
if (x === undefined || y === undefined) {
  console.log('cdp-click: usage: node scripts/aek/cdp-click.mjs [port] [x] [y]')
  console.log('           (no x/y = safe no-op)')
  process.exit(0)
}

const res = await fetch(`http://127.0.0.1:${port}/json`)
const targets = await res.json()
const target = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
if (!target) {
  console.log('cdp-click: no CDP page target on port ' + port)
  process.exit(1)
}
console.log('cdp-click: clicking (' + x + ', ' + y + ') in ' + target.url)
const ws = new WebSocket(target.webSocketDebuggerUrl)
let id = 0
const send = (method, params = {}) => new Promise((resolve) => {
  const mid = ++id
  ws.onmessage = (ev) => {
    const msg = JSON.parse(String(ev.data))
    if (msg.id === mid) resolve(msg.result ?? {})
  }
  ws.send(JSON.stringify({ id: mid, method, params }))
})
await new Promise((r) => (ws.onopen = r))
await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: +x, y: +y, button: 'left', clickCount: 1 })
await new Promise((r) => setTimeout(r, 60))
await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: +x, y: +y, button: 'left', clickCount: 1 })
console.log('cdp-click: done')
ws.close()
process.exit(0)
