// This SPA declares aek.uiStyle "follow" — adopt the webui host's live theme.
// The host (art-global-theme) pushes the derived --aek-* vars into the
// follow-style iframe; the listener applies them. No-op outside a host.
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { TooltipProvider } from './components/ui/tooltip'
import { startHostThemeSync } from './lib/host-theme'
import { I18nProvider } from './i18n'
import { PrefProvider } from './preferences'
import './globals.css'

startHostThemeSync()

const container = document.getElementById('app')
if (container) {
  createRoot(container).render(
    <StrictMode>
      {/* m04192③: the host used to wrap its whole console in a TooltipProvider
          (apps/aek-web/src/main.tsx); the SPA now owns its face, so the
          provider moves with the tree — without it every shadcn Tooltip in
          the panel crashes on useContext. */}
      <TooltipProvider delayDuration={300}>
        <PrefProvider>
          <I18nProvider>
            <App />
          </I18nProvider>
        </PrefProvider>
      </TooltipProvider>
    </StrictMode>,
  )
}
