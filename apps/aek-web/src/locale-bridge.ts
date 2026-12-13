/**
 * Host → plugin-SPA locale broadcast (the language-sync twin of
 * art-global-theme's BQ21-4 theme bridge).
 *
 * Every plugin console SPA seeds its copy of the host locale pref
 * (`aek-home.locale`) ONCE at mount (its own `usePref` GET against the
 * same-origin `/api/aek/preferences` endpoint). The host I18nProvider
 * persists a language switch, re-renders the sidebar, but an
 * already-mounted SPA iframe keeps showing the STALE language — the
 * exact desync this module closes: on every host locale change the host
 * posts `{ type: 'aek-host-locale', locale }` into every registered
 * console iframe, and the SPAs listen and re-render.
 *
 * Registration is style-AGNOSTIC, unlike the theme bridge: a `custom`
 * panel (e.g. the style gallery) may still speak the console language,
 * so EVERY console iframe registers — follow and custom alike. The
 * message is one-way (host → SPA); a SPA that writes the pref through
 * its own path simply re-syncs on the next host broadcast or remount.
 *
 * Gate: `scripts/aek/verify-build-rules.mjs --only localeSync` keeps the
 * host face (this module + I18nProvider publish + Home.tsx registration)
 * and every SPA face (each package that reads `aek-home.locale` must
 * listen for `aek-host-locale`) intact — a drift blocks the build.
 *
 * @module @cheezmil/aek-web/src/locale-bridge
 */
const HOST_LOCALE_MSG = 'aek-host-locale'

/** The console iframes currently registered for locale broadcasts. */
const localeIframes = new Set<HTMLIFrameElement>()

/**
 * Register a console iframe for locale broadcasts (on mount).
 * @param iframe - the host-rendered panel iframe.
 */
export const registerLocaleIframe = (iframe: HTMLIFrameElement): void => {
  localeIframes.add(iframe)
}

/**
 * Unregister a console iframe (on unmount).
 * @param iframe - the host-rendered panel iframe.
 */
export const unregisterLocaleIframe = (iframe: HTMLIFrameElement): void => {
  localeIframes.delete(iframe)
}

/**
 * Broadcast a host locale change into every registered console iframe.
 * No-op when nothing is registered; a detached frame is dropped silently
 * (its unmount already unregistered it).
 * @param locale - the host's active locale (`'zh-CN'` / `'en-US'`).
 */
export const publishHostLocale = (locale: string): void => {
  if (localeIframes.size === 0) return
  const payload = { type: HOST_LOCALE_MSG, locale }
  for (const iframe of localeIframes) {
    try {
      iframe.contentWindow?.postMessage(payload, '*')
    } catch {
      // detached / cross-origin frame — drop it, the next publish retries.
    }
  }
}
