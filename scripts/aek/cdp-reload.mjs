/**
 * cdp-reload — hard-reload a dev shell's webui window over CDP.
 *
 * Sibling of cdp-eval.mjs: cdp-eval is strictly read-only (DOM/style probes);
 * this one performs the single permitted dev-loop mutation — a full page
 * reload (Page.reload, ignoreCache) so the running shell re-fetches the
 * freshly rebuilt aek-web dist. Use it after `pnpm --filter @cheezmil/aek-web
 * build` to verify a client change on the live shell without restarting the
 * whole dev-web host.
 *
 * No argument = safe no-op that prints usage (repo zero-arg rule). The
 * optional route selects which target to reload (match on the target's URL
 * substring, default = the first `page` target).
 *
 * Usage:
 *   node scripts/aek/cdp-reload.mjs [port] [route]
 *   port    dev shell CDP port (default 1688; `AEK_CDP_PORT` overrides)
 *   route   URL substring to pick the target (e.g. `/skillsLibrary` or empty)
 *
 * @module aek/scripts/aek/cdp-reload
 */
const port = process.argv[2] || process.env.AEK_CDP_PORT || '1688'
const route = process.argv[3] ?? ''

if (process.argv.length < 4 && !route) {
  console.log('cdp-reload: usage: node scripts/aek/cdp-reload.mjs [port] [route]')
  console.log('           (no route argument = safe no-op; pass a route to reload that window)')
  process.exit(0)
}

const res = await fetch(`http://127.0.0.1:${port}/json`)
const targets = await res.json()
const pages = targets.filter((t) => t.type === 'page' && t.webSocketDebuggerUrl)
const target = route ? pages.find((t) => t.url.includes(route)) ?? pages[0] : pages[0]
if (!target) {
  console.log('cdp-reload: no reloadable CDP page target on port ' + port)
  process.exit(1)
}

console.log('cdp-reload: reloading ' + target.url + ' (ignoreCache)')
const ws = new WebSocket(target.webSocketDebuggerUrl)
const done = new Promise((resolve, reject) => {
  ws.onopen = () => {
    ws.send(JSON.stringify({ id: 1, method: 'Page.enable' }))
    setTimeout(() => {
      ws.send(JSON.stringify({ id: 2, method: 'Page.reload', params: { ignoreCache: true } }))
    }, 150)
  }
  ws.onmessage = (ev) => {
    const msg = JSON.parse(String(ev.data))
    if (msg.id === 2) {
      console.log('cdp-reload: Page.reload issued; shell will re-fetch the bundle')
      ws.close()
      resolve()
    }
  }
  ws.onerror = (e) => reject(e)
})
await Promise.race([done, new Promise((_, rej) => setTimeout(() => rej(new Error('cdp-reload: 8s timeout')), 8000))])
process.exit(0)
