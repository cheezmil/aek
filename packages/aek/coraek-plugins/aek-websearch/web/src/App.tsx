/**
 * The web-search SPA shell: a two-route hash router.
 *
 * The host embeds this SPA through the plugin's declared `aek.panels`
 * (m04192: plugin panels moved OUT of apps/aek-web — the host renders an
 * iframe at the declared URLs, never plugin code):
 *
 * - `/ui/websearch/`          → the management panel (keys / ranking / status)
 * - `/ui/websearch/#/settings` → the web-search settings form
 *
 * The hash-only routing means the host serves one static index.html for both
 * routes; no per-route host wiring is needed. The panel's host state
 * (web-search status + console facts) is built here, in the SPA, from the
 * same host REST routes the console uses.
 *
 * @module @cheezmil/aek-websearch/web/src/App
 */
import { useEffect, useState, type ReactNode } from 'react'
import { WebSearchPanel } from './pages/websearch/panel'
import { WebSearchSettingsPage } from './pages/websearch/settings'
import { useWebsearchStatus } from './hooks/useWebsearchStatus'
import { useConsoleFacts } from './useConsoleFacts'

const KNOWN_ROUTES = new Set(['', '/settings'])

/** The hash of `#/settings` as the host-declared settings URL. */
function currentRoute(): string {
  const hash = window.location.hash.replace(/^#/, '')
  return KNOWN_ROUTES.has(hash) ? hash : ''
}

/** The two SPA pages. */
function Pages(): ReactNode {
  const [route, setRoute] = useState(currentRoute)

  useEffect(() => {
    const onHash = () => setRoute(currentRoute())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  // Panel route state: owned here (not inside the panel), so the panel stays
  // a pure presentational component, exactly like the host's. The SPA has no
  // sidebar refresh button — the panel's own refresh() covers post-action
  // reloads — so the external force signal stays at zero. The hooks run on
  // BOTH routes (rules of hooks): the settings route simply ignores the
  // results.
  const state = useWebsearchStatus()
  const facts = useConsoleFacts()

  if (route === '/settings') return <WebSearchSettingsPage />
  return <WebSearchPanel state={state} refreshSignal={0} facts={facts} />
}

export default function App(): ReactNode {
  return (
    <div className="h-full overflow-y-auto p-6">
      {/* The panel face centers in wide host iframes; the settings face
          centers itself. */}
      <div className="mx-auto w-full max-w-[1080px]">
        <Pages />
      </div>
    </div>
  )
}
