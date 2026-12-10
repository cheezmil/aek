/**
 * The icon-manager SPA shell: a hash router (m04192③).
 *
 * The host embeds this document through the plugin's declared `aek.panels`
 * (the host renders an iframe at the declared URLs, never plugin code):
 *
 * - `/ui/icons/`                 → the compendium face (family root)
 * - `/ui/icons/#/Lucide` …       → one curated set in focus mode (the
 *                                  declared set sub-rows)
 * - `/ui/icons/#/settings`       → the icon settings page
 *
 * Hash-only routing means the host serves one static index.html for every
 * route; no per-route host wiring is needed. An unknown set falls back to
 * the full compendium inside the panel.
 *
 * The SPA shell owns the page gutter: the host renders the iframe
 * full-bleed (a declared panel is `data-pad='none'`), so every face sits
 * inside this padded, self-scrolling shell — the same 24px convention the
 * quick-prompt and web-search faces use.
 *
 * @module @cheezmil/aek-icon-manager/web/src/App
 */
import { useEffect, useState, type ReactNode } from 'react'
import { IconManagerPanel } from './pages/panel.tsx'
import { IconsSettingsPage } from './pages/settings.tsx'

/** The settings face. */
const SETTINGS_ROUTE = '/settings'

/**
 * @param hash - the raw hash (without the leading `#`).
 * @returns the focused set name, or undefined for the full compendium.
 */
function activeSetOf(hash: string): string | undefined {
  if (hash === '' || hash === SETTINGS_ROUTE) return undefined
  return hash.replace(/^\//, '')
}

function Pages(): ReactNode {
  const [hash, setHash] = useState(() => window.location.hash.replace(/^#/, ''))

  useEffect(() => {
    const onHash = () => setHash(window.location.hash.replace(/^#/, ''))
    window.addEventListener('hashchange', onHash)
    return () => { window.removeEventListener('hashchange', onHash) }
  }, [])

  if (hash === SETTINGS_ROUTE) return <IconsSettingsPage />
  // The panel face: no sidebar refresh button — the panel's own load-on-mount
  // covers (re)loads, so the external refresh signal stays 0 (the web-search
  // SPA's precedent).
  return <IconManagerPanel activeSet={activeSetOf(hash)} />
}

export default function App(): ReactNode {
  return (
    <div className="h-full overflow-y-auto p-6">
      <Pages />
    </div>
  )
}
