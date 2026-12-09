// This SPA declares aek.uiStyle "follow" — adopt the webui host's live theme.
// The host (art-global-theme) pushes the derived --aek-* vars into the
// follow-style iframe; the listener applies them. No-op outside a host.
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { startHostThemeSync } from './lib/host-theme'
import { I18nProvider } from './i18n'
import { PrefProvider } from './preferences'
import './globals.css'

startHostThemeSync()

const container = document.getElementById('app')
if (container) {
  createRoot(container).render(
    <StrictMode>
      <PrefProvider>
        <I18nProvider>
          <App />
        </I18nProvider>
      </PrefProvider>
    </StrictMode>,
  )
}
