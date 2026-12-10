/**
 * The skill-manager SPA shell: a two-route hash router (m04192③).
 *
 * The host embeds this document through the plugin's declared `aek.panels`
 * (the host renders an iframe at the declared URLs, never plugin code):
 *
 * - `/ui/skills/`          → the panel face (the dashboard + its panel-local
 *                            drill-throughs; the 各个agent list lives in the
 *                            host tree, driven back over the extras bridge)
 * - `/ui/skills/#/settings` → the skill settings form (hub root + mode)
 *
 * The hash-only routing means the host serves one static index.html for both
 * routes; no per-route host wiring is needed. The two faces are independent
 * (the panel owns its `useSkills`; the settings face owns its
 * `useDraftSettings`), so the router simply swaps the rendered face.
 *
 * The SPA shell owns the page gutter: the host renders the iframe full-bleed
 * (a declared panel is `data-pad='none'`), so every face sits inside this
 * padded, self-scrolling shell — the same 24px convention the quick-prompt
 * and web-search settings faces use. The panel face's `h-full` resolves
 * against the shell's content box, so the library's virtual list pins 24px
 * above the window bottom instead of touching the edge.
 *
 * @module @cheezmil/aek-skill-manager/web/src/App
 */
import { useEffect, useState, type ReactNode } from 'react'
import { SkillsManagerPanel } from './pages/panel.tsx'
import { SkillsSettingsPage } from './pages/settings.tsx'

const KNOWN_ROUTES = new Set(['', '/settings'])

/** The hash of `#/settings` as the host-declared settings URL. */
function currentRoute(): string {
  const hash = window.location.hash.replace(/^#/, '')
  return KNOWN_ROUTES.has(hash) ? hash : ''
}

/** The two SPA faces. */
function Pages(): ReactNode {
  const [route, setRoute] = useState(currentRoute)

  useEffect(() => {
    const onHash = () => setRoute(currentRoute())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  if (route === '/settings') return <SkillsSettingsPage />
  // The panel face: the SPA has no sidebar refresh button — the panel's own
  // refresh() covers post-action reloads, so the external signal stays 0
  // (the web-search SPA's precedent).
  return <SkillsManagerPanel refreshSignal={0} />
}

export default function App(): ReactNode {
  return (
    <div className="h-full overflow-y-auto p-6">
      <Pages />
    </div>
  )
}
