/**
 * BQ21-4 sibling channel: host → SPA BASE-appearance broadcast.
 *
 * The host's base look (`.dark` on <html>, owned by base-theme.ts —
 * `aek-home.baseTheme` light/dark/auto) is a STYLE-AGNOSTIC matter, just like
 * the locale broadcast (locale-bridge.ts). Follow-style iframes receive the
 * RESOLVED shadcn vars through the theme bridge (art-global-theme.ts
 * pushHostThemeToIframes), but CUSTOM-style SPAs (aek.uiStyle: "custom",
 * e.g. the style gallery, follow={false}) own their token layer — and a
 * custom SPA that renders the host's BASE look (the gallery's AEK base
 * entries) must still track the host's light/dark flip, or the console goes
 * half-dark / half-light (chrome dark, stage light, 2026-12-14 m01651).
 *
 * Registered SPAs receive `{ type: 'aek-host-appearance', dark }` on
 * register, on iframe load (the SPA's listener may not be attached yet),
 * and on EVERY base-appearance change (base-theme.ts setDark — footer
 * cycle, settings-page toggle, auto-mode live OS switch).
 *
 * The SPA side (aek-ui-gallery theme-bridge.ts) applies it only while it is
 * in "follow the host base" mode (no texture skin pinned); a pinned texture
 * spec keeps its own dark class, user's explicit choice.
 *
 * @module @cheezmil/aek-web/src/appearance-bridge
 */

const MSG = 'aek-host-appearance'

const appearanceIframes = new Set<HTMLIFrameElement>()

/** Post the host's current base appearance (`.dark` on <html>) to every
 *  registered appearance-following iframe. No-op when none is registered. */
export const pushHostAppearance = (): void => {
  if (appearanceIframes.size === 0) return
  const payload = { type: MSG, dark: document.documentElement.classList.contains('dark') }
  for (const iframe of appearanceIframes) {
    try {
      iframe.contentWindow?.postMessage(payload, '*')
    } catch {
      // Detached / cross-origin frame — drop it; the next push retries.
    }
  }
}

/**
 * Register an iframe for base-appearance broadcasts; it gets the current
 * state immediately AND a re-push on its next load event (same race the
 * theme bridge's registerThemeIframe guards against: the SPA's own listener
 * may not be attached while its document is still loading).
 */
export const registerAppearanceIframe = (iframe: HTMLIFrameElement): void => {
  appearanceIframes.add(iframe)
  const onIframeLoad = (): void => {
    pushHostAppearance()
  }
  iframe.addEventListener('load', onIframeLoad, { once: true })
  pushHostAppearance()
}

/** Unregister an appearance-following iframe (panel unmount). */
export const unregisterAppearanceIframe = (iframe: HTMLIFrameElement): void => {
  appearanceIframes.delete(iframe)
}
