/**
 * cdp-eval — run a read-only CDP expression against a dev shell's webui.
 *
 * The dev shell (next slot, `AEK_CDP_PORT` default 1688) exposes Chrome
 * DevTools Protocol over its HTTP endpoint; this runner evaluates one
 * expression in the page context with node's global WebSocket (no deps)
 * and prints the result as JSON. It existed as a throwaway in /tmp during
 * the III/III+ spacing rounds and was promoted here (repo rule: reusable
 * one-liners live in `scripts/aek`, no ad-hoc command stitching).
 *
 * CONVENTION (this repo's zero-arg-dry-run rule): a missing expression is
 * a safe no-op that prints usage — the script never navigates, writes, or
 * restarts anything by itself. Callers may navigate with the optional
 * `route` argument (a shell document, e.g. `aek-next.localhost:1687<route>`),
 * but every expression must stay READ-ONLY (DOM queries, computed styles,
 * `localStorage`-free state reads); UI mutation belongs to cua-driver. Works
 * on either slot shell: pass the slot's CDP port (1688 next / 1686 current,
 * `AEK_CDP_PORT` overrides) and set `AEK_CDP_HOST` to the slot's web host
 * (`aek-next.localhost` / `aek.localhost`); the web document port is
 * derived as CDP − 1.
 *
 * Usage:
 *   node scripts/aek/cdp-eval.mjs [port] [route] <expression>
 *   port    shell CDP port (default 1688; `AEK_CDP_PORT` overrides)
 *   route   optional document route to load first (e.g. `/` or none)
 *   expression  JS evaluated in the page, awaited if it is a promise
 *
 * @module aek/scripts/aek/cdp-eval
 */
const host = process.env.AEK_CDP_HOST ?? 'aek-next.localhost'
// Positional interface (kept exactly as the throwaway /tmp version used it):
//   node scripts/aek/cdp-eval.mjs [port] [route] <expression>
// `route` may be the empty string (skip navigation, eval in the current page).
const port = process.argv[2] || process.env.AEK_CDP_PORT || '1688'
const route = process.argv[3]
const expr = process.argv[4]
if (!expr) {
  console.log('cdp-eval: usage: node scripts/aek/cdp-eval.mjs [port] [route] <readOnlyExpression>')
  console.log('          (no expression = safe no-op; route="" skips navigation)')
  process.exit(0)
}

const res = await fetch(`http://127.0.0.1:${port}/json`)
const targets = await res.json()
// Prefer the MAIN window document (the host console) over aux-window pages
// (e.g. the quick-prompt floating layer) that share the shell's CDP
// endpoint; fall back to the first page target when no main document exists.
// Slot port convention (cpuh): web = CDP − 1 (aek 1685/1686, next 1687/1688).
const webPort = Number(port) - 1
const mainUrl = `http://${host}:${webPort}/`
const pages = targets.filter(t => t.type === 'page')
// SPA panel documents live under the host's `/ui/<panel>/` prefix; aux
// windows share that prefix, so an aux target must never win over the
// main console document. Prefer the exact main URL, then any page target
// NOT under the SPA prefix, then fall back to the first page.
// m02356 follow-up: when a `route` is given, prefer the target already
// parked on that document — the dev shell loads each SPA panel as its own
// window, so the main skills document IS a `/ui/skills/` target and the
// no-route heuristic above would pick an aux window instead.
const routeUrl = route === undefined ? undefined : (/^https?:\/\//.test(route) ? route : `http://${host}:${webPort}${route}`)
// The SPA router may normalize a trailing slash (`/ui/skills` ↔ `/ui/skills/`).
const page = (routeUrl !== undefined && pages.find(t => t.url === routeUrl || t.url.replace(/\/$/, '') === routeUrl.replace(/\/$/, '')))
  ?? pages.find(t => t.url === mainUrl)
  ?? pages.find(t => t.url.startsWith(mainUrl) && !t.url.startsWith(mainUrl + 'ui/'))
  ?? pages[0]
if (!page) {
  console.error(`cdp-eval: no page target on ${host}:${port} (is the dev shell running?)`)
  process.exit(1)
}
const ws = new WebSocket(page.webSocketDebuggerUrl)
let seq = 0
const send = (method, params) => {
  const id = ++seq
  ws.send(JSON.stringify({ id, method, params }))
  return id
}
let evalId = 0
ws.onopen = async () => {
  if (route) {
    const url = /^https?:\/\//.test(route) ? route : `http://${host}:${webPort}${route}`
    send('Page.navigate', { url })
    await new Promise(resolve => setTimeout(resolve, 4000))
  }
  // The evaluate id depends on whether a navigation was sent first
  // (navigate=1, evaluate=2 vs evaluate=1) — track it, don't hardcode.
  evalId = send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
}
ws.onmessage = (event) => {
  const msg = JSON.parse(event.data)
  if (msg.id !== evalId) return
  if (msg.result?.exceptionDetails) {
    console.log(`EXC: ${JSON.stringify(msg.result.exceptionDetails).slice(0, 300)}`)
    process.exit(1)
  }
  console.log(JSON.stringify(msg.result?.result?.value ?? null, null, 1))
  ws.close()
  process.exit(0)
}
setTimeout(() => {
  console.error('cdp-eval: timeout (25s)')
  process.exit(2)
}, 25000)
