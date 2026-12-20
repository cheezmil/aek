import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { startHostThemeSync } from './lib/host-theme'
import { I18nProvider } from './i18n'
import { PrefProvider } from './preferences'
import './globals.css'

// uiStyle "follow": adopt the webui host's live theme (no-op in the desktop
// popup window, where no host engine broadcasts). / 跟随宿主主题。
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
