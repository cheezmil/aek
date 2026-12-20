/**
 * repro-panel-refresh — empirically test which sidebar panels survive a page
 * refresh, against a LIVE shell (CDP), to pin down the "some items forget,
 * some don't" bug. Read-mostly: it flips the host `aek-home.panel` pref to
 * the value a sidebar click would commit, parks the URL at `/<id>`, reloads
 * the shell document, and reports where the app actually lands.
 *
 * Zero-arg / no-id invocation is a safe diagnostic: it connects, dumps the
 * current state, and exits without touching anything.
 *
 * Usage:
 *   node scripts/aek/repro-panel-refresh.mjs                       # diagnose current live state, no writes
 *   node scripts/aek/repro-panel-refresh.mjs <cdpPort> <webHost> <webPort> [id1,id2,...]
 *   e.g. node scripts/aek/repro-panel-refresh.mjs 24317 aek.localhost 1685 websearch,websearchSettings,settings
 *
 * Defaults: cdpPort=24317 webHost=aek.localhost webPort=1685
 *
 * @module aek/scripts/aek/repro-panel-refresh
 */
const cdpPort = process.argv[2] || '24317'
const webHost = process.argv[3] || 'aek.localhost'
const webPort = process.argv[4] || '1685'
// When no ids are passed: pure read-only diagnostic of the live shell.
const ids = process.argv[5] ? process.argv[5].split(',').map(s => s.trim()).filter(Boolean) : []

// ---- CDP plumbing (node global WebSocket, like cdp-eval.mjs) ----------------
const json = await (await fetch(`http://127.0.0.1:${cdpPort}/json`)).json()
const pages = json.filter(t => t.type === 'page')
// The main shell document is the one whose URL is the SPA route (e.g.
// `/<panel>` or `/`), NOT the `/ui/<aux>/` floating windows. Prefer a URL
// that is not under the SPA aux prefix; else the first page.
const mainUrl = `http://${webHost}:${webPort}/`
const page =
  pages.find(t => t.url === mainUrl) ??
  pages.find(t => t.url.startsWith(mainUrl) && !t.url.replace(/\/$/, '').endsWith('ui/') && !/\/ui\//.test(t.url)) ??
  pages[0]
if (!page) { console.error(`no page target on ${cdpPort} (is the shell running?)`); process.exit(1) }

const ws = new WebSocket(page.webSocketDebuggerUrl)
let seq = 0
const pending = new Map()
const events = []
const consoleLines = []
function send(method, params = {}) {
  const id = ++seq
  ws.send(JSON.stringify({ id, method, params }))
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject, method }))
}
ws.onmessage = (msg) => {
  const m = JSON.parse(msg.data)
  if (m.id && pending.has(m.id)) {
    const p = pending.get(m.id); pending.delete(m.id)
    m.error ? p.reject(new Error(`${m.method}: ${m.error.message}`)) : p.resolve(m.result)
    return
  }
  if (m.method === 'Runtime.consoleAPICalled') {
    const txt = (m.params.args ?? []).map(a => a.value ?? a.description ?? '').join(' ')
    if (m.params.type === 'error' || m.params.type === 'warning') consoleLines.push(`[${m.params.type}] ${txt}`)
  }
  if (m.method === 'Runtime.exceptionThrown') {
    const d = m.params.exceptionDetails
    consoleLines.push(`[exception] ${d.exception?.description ?? d.text ?? 'unknown'}`)
  }
  if (m.method === 'Page.loadEventFired') events.push('load')
}
await new Promise(r => (ws.onopen = r))
await send('Runtime.enable'); await send('Page.enable')

const sleep = ms => new Promise(r => setTimeout(r, ms))
async function evalExpr(expr) {
  const res = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
  if (res.exceptionDetails) throw new Error('eval: ' + (res.exceptionDetails.exception?.description ?? res.exceptionDetails.text))
  return res.result.value
}
async function captureDom() {
  return evalExpr(`(() => {
    const rows = [...document.querySelectorAll('div[data-panel]')]
    return {
      url: location.pathname + location.search,
      title: document.title,
      // which rail row is visually lit: the c-tree marks it with
      // aria-current="page" on the row's label span; walk up to the
      // data-panel row.
      activeRows: [...document.querySelectorAll('span[aria-current="page"]')]
        .map(s => s.closest('div[data-panel]'))
        .filter(Boolean)
        .map(r => r.dataset.panel),
      // which main-content div is actually shown (keep-alive: display
      // block vs none) and whether it embeds a plugin SPA iframe.
      visibleContent: [...document.querySelectorAll('main.aek-content-main > div')].map(d => {
        const f = d.querySelector(':scope > iframe, iframe')
        return { display: d.style.display || getComputedStyle(d).display, iframeSrc: f ? f.src.split('/').slice(-2).join('/') : null }
      }),
      allRows: rows.map(r => r.dataset.panel),
      h1: document.querySelector('main h1, main h2, [role=main] h1')?.textContent?.trim()?.slice(0,60) ?? null,
      // the host facts + prefs read the app did (diagnostic): does the
      // declared universe actually exist client-side right now?
      factsUrlGuess: location.href,
      panelPref: window.__panelPrefProbe ?? null
    }
  })()`)
}

// ---- host pref setter (what a click's commitOne does) ----------------------
async function setPanelPref(id) {
  const r = await fetch(`http://127.0.0.1:${webPort}/api/aek/preferences`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ key: 'aek-home.panel', value: id }),
  })
  return { status: r.status, ok: r.ok }
}

console.log(`\n=== live shell diagnostic — CDP ${cdpPort} · web ${webHost}:${webPort} ===`)
console.log(`main target: ${page.url}`)
let cur
try { cur = await captureDom() } catch (e) { console.log('(dom read failed before any test:', e.message, ')'); cur = null }
if (cur) {
  console.log(`  current URL: ${cur.url}   title: ${cur.title}`)
  console.log(`  lit row(s): ${JSON.stringify(cur.activeRows)}`)
  console.log(`  visible content: ${JSON.stringify(cur.visibleContent)}`)
  console.log(`  all rail rows: ${JSON.stringify(cur.allRows)}`)
}
if (ids.length === 0) { console.log('\n(no ids → read-only diagnostic; done.)'); ws.close(); process.exit(0) }

console.log(`\n=== refresh-repro over ${ids.length} panels ===`)
for (const id of ids) {
  consoleLines.length = 0
  const pref = await setPanelPref(id)
  // park the URL at the deep link (what a click's navigate() leaves behind)
  await send('Page.navigate', { url: `http://${webHost}:${webPort}/${id}` }).catch(() => {})
  await sleep(150)
  // THE user action: refresh (Cmd-R) while parked on /<id> with pref=<id>
  await send('Page.reload', { ignoreCache: false }).catch(() => {})
  await sleep(1400) // let the SPA mount, facts fetch, panel settle
  const errs = consoleLines.slice()
  consoleLines.length = 0
  let landed
  try { landed = await captureDom() } catch (e) { landed = { error: e.message } }
  const urlOk = landed.url && decodeURIComponent(landed.url).includes(id)
  const lit = landed.activeRows ?? []
  // the rail row that should light up is `id` (or its home/family). The
  // visible-content check tells us whether the RENDERED panel matches.
  const shown = (landed.visibleContent ?? []).filter(v => v.display === 'block').length
  console.log(`\n  • ${id}  pref=${pref.ok ? 'ok' : 'HTTP '+pref.status}  → url ${urlOk ? '✔' : '✘'} "${landed?.url}"  lit=${JSON.stringify(lit)}  visibleContentBlocks=${shown}`)
  if (landed.visibleContent?.length) console.log(`      visible: ${JSON.stringify(landed.visibleContent)}`)
  if (errs.length) console.log(`      console errors: ${JSON.stringify(errs.slice(0, 4))}`)
}
ws.close()
console.log('\n(done.)')
