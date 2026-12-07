/**
 * cdp-hover — trusted hover against a dev shell's webui via CDP.
 *
 * Radix/shadcn tooltips (and hover states in general) only react to TRUSTED
 * input events; synthetic `PointerEvent`s from `Runtime.evaluate` are
 * ignored (`isTrusted:false`). This runner issues `Input.dispatchMouseEvent`
 * (CDP-injected, trusted by the page) so hover-gated UI — tooltips,
 * dropdown previews — can actually be exercised headlessly.
 *
 * Usage:
 *   node scripts/aek/cdp-hover.mjs [port] [route] <selector> [hoverExpr]
 *   port       dev shell CDP port (default 1688; `AEK_CDP_PORT` overrides)
 *   route      optional document route to load first ("" = skip navigation)
 *   selector   CSS selector of the element to hover (first match, must be visible)
 *   hoverExpr  optional read-only JS expression evaluated AFTER the hover,
 *              in the page context; the default probe reports the element
 *              actually under the pointer (`hit`) plus every
 *              `[role=tooltip]` / `[data-slot=tooltip-content]` node, so a
 *              missing tooltip is diagnosed (usually an overlay covering
 *              the trigger) instead of guessed.
 *
 * Zero-arg / missing-selector calls are safe no-ops (print usage, exit 0)
 * per this repo's dry-run rule. All expressions stay read-only: navigation,
 * the hover, and the probe. Mutation belongs to cua-driver.
 *
 * @module aek/scripts/aek/cdp-hover
 */
const host = process.env.AEK_CDP_HOST ?? 'aek-next.localhost'
const port = process.argv[2] || process.env.AEK_CDP_PORT || '1688'
const route = process.argv[3]
const selector = process.argv[4]
if (!selector) {
  console.log('cdp-hover: usage: node scripts/aek/cdp-hover.mjs [port] [route] <selector> [hoverExpr]')
  console.log('          (no selector = safe no-op; route="" skips navigation)')
  process.exit(0)
}

const res = await fetch(`http://127.0.0.1:${port}/json`)
const targets = await res.json()
const page = targets.find(t => t.type === 'page')
if (!page) {
  console.error(`cdp-hover: no page target on ${host}:${port} (is the dev shell running?)`)
  process.exit(1)
}
const ws = new WebSocket(page.webSocketDebuggerUrl)
let seq = 0
const pending = new Map()
const send = (method, params = {}) => new Promise(resolve => {
  const id = ++seq
  pending.set(id, resolve)
  ws.send(JSON.stringify({ id, method, params }))
})
ws.onmessage = (event) => {
  const msg = JSON.parse(event.data)
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg.result ?? null)
    pending.delete(msg.id)
  }
}
const sleep = ms => new Promise(r => setTimeout(r, ms))
// Ship the selector as a JSON string literal: always a valid JS string, no
// manual quote-escaping that breaks on `"` inside attribute selectors.
const selLit = JSON.stringify(selector)
const useDefaultProbe = !process.argv[5]
ws.onopen = async () => {
  try {
    if (route) {
      const url = /^https?:\/\//.test(route) ? route : `http://${host}:1687${route}`
      await send('Page.navigate', { url })
      await sleep(4000)
    }
    const found = await send('Runtime.evaluate', {
      expression: `(function(){const sel=${selLit}; const el=document.querySelector(sel); if(!el) return {found:false}; el.scrollIntoView({block:"center"}); const r=el.getBoundingClientRect(); return {found:true, x:Math.round(r.left+r.width/2), y:Math.round(r.top+r.height/2), visible: el.offsetParent!==null};})()`,
      returnByValue: true,
    })
    const loc = found?.result?.value
    if (!loc?.found) {
      console.error(`cdp-hover: selector not found: ${selector}`)
      process.exit(1)
    }
    if (!loc.visible) console.error('cdp-hover: warning: target element is not visible (offsetParent null)')
    // Trusted hover: first park the pointer at a neutral corner so any
    // tooltip left open by a PREVIOUS process/page state fully closes
    // (each run is a fresh WS but the page persists between runs), then
    // move onto the target in distinct steps so Radix' enter+move logic
    // arms its open-delay timer. Wait past delayDuration (300ms) before
    // probing.
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2, steps: 2 })
    await sleep(300)
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: loc.x - 6, y: loc.y, steps: 2 })
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: loc.x, y: loc.y, steps: 2 })
    await sleep(900)
    // The default probe gains a hit-test at the hover point: when a tooltip
    // fails to appear, `hit` says which element actually sits under the
    // pointer (an overlay covering the trigger is the usual suspect).
    let expr = process.argv[5]
    if (useDefaultProbe) {
      expr =
        "(function(){var xy=" + JSON.stringify({ x: loc.x, y: loc.y }) + ";" +
        "var hit=document.elementFromPoint(xy.x,xy.y);" +
        "var tips=Array.prototype.slice.call(document.querySelectorAll('[role=tooltip],[data-slot=tooltip-content]'));" +
        "var out=tips.map(function(t){return {text:(t.textContent||'').slice(0,100),state:t.getAttribute('data-state'),visible:t.offsetParent!==null};});" +
        "return {hit:hit?{tag:hit.tagName,al:hit.getAttribute?hit.getAttribute('aria-label'):null,txt:(hit.textContent||'').slice(0,40)}:null,tipCount:tips.length,tips:out};})()"
    }
    const probe = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
    if (probe?.exceptionDetails) {
      console.log(`EXC: ${JSON.stringify(probe.exceptionDetails).slice(0, 300)}`)
      process.exit(1)
    }
    console.log(JSON.stringify(probe?.result?.value ?? null, null, 1))
    ws.close()
    process.exit(0)
  } catch (err) {
    console.error(`cdp-hover: ${err?.message ?? err}`)
    process.exit(1)
  }
}
setTimeout(() => {
  console.error('cdp-hover: timeout (30s)')
  process.exit(2)
}, 30000)
