/**
 * The DEV-AUTORELOAD switch + the headless build-stamp watcher (the "running
 * instance" page card + the auto-reload of the dev shell).
 *
 * The host route `/api/aek/dev-auto-reload` publishes two facts persisted under
 * the slot's `<AEK_HOME>` (served by `@cheezmil/coraek/dev-auto-reload-api`):
 *   - `autoReload` — the operator's switch (missing / corrupt = the default
 *     `true`; the dev shell SHOULD follow a finished dev build);
 *   - `stamp` — the dev build's completion marker (`null` until the first
 *     recorded build). The dev loop (`scripts/dev-web.ts`) rewrites it whenever
 *     a console build lands.
 *
 * `useDevAutoReload` is the live read/write of the switch for the 运行实例
 * card. `DevAutoReloadWatcher` is a headless component mounted once at the app
 * root: it captures the boot stamp, then polls the route — and, while
 * `autoReload` is on, reloads the window when the stamp advances past its
 * baseline, so a dev-web build reaches the open shell without a manual refresh.
 *
 * On a host without the route (an older build) the GET answers 404: the card
 * hides itself (`unsupported`) and the watcher simply does nothing — no reload
 * behavior is ever invented.
 *
 * @module @cheezmil/aek-web/src/useDevAutoReload
 */
import { useCallback, useEffect, useRef, useState } from 'react'

/** The host route publishing the dev-auto-reload switch + build stamp. */
export const DEV_AUTO_RELOAD_API = '/api/aek/dev-auto-reload'

/** Live dev-auto-reload switch state. */
export interface DevAutoReloadState {
  /** The persisted switch, `undefined` until the first read completes. */
  autoReload: boolean | undefined
  /** The current build stamp (`null` until the first recorded build). */
  stamp: string | null | undefined
  /** Last error message. */
  error: string | undefined
  /** True when the host has no route (an older build): hide the switch. */
  unsupported: boolean
  /** In-flight write, or undefined. */
  busy: boolean
  /** Force a fresh read. */
  refresh: () => void
  /** Persist the switch (428-confirmed on the host). */
  setAutoReload: (on: boolean) => Promise<void>
}

/**
 * One GET of the switch + stamp. Returns `null` when the host has no route
 * (404) or the read fails, so the caller can tell "unsupported" from "fresh".
 */
async function fetchDevAutoReload(): Promise<{ autoReload: boolean; stamp: string | null } | null> {
  try {
    const response = await fetch(DEV_AUTO_RELOAD_API, { cache: 'no-store' })
    if (response.status === 404 || !response.ok) return null
    const body = (await response.json()) as { autoReload: boolean; stamp: string | null }
    return { autoReload: body.autoReload, stamp: body.stamp === null ? null : body.stamp }
  } catch {
    return null
  }
}

/**
 * The live dev-auto-reload switch hook (the 运行实例 card's read / write).
 * @param refreshSignal - a number bump re-reads the switch.
 * @returns the state.
 */
export function useDevAutoReload(refreshSignal = 0): DevAutoReloadState {
  const [autoReload, setAutoReloadState] = useState<boolean | undefined>(undefined)
  const [stamp, setStamp] = useState<string | null | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)
  const [unsupported, setUnsupported] = useState(false)
  const [busy, setBusy] = useState(false)
  const seq = useRef(0)

  const refresh = useCallback((): void => {
    const mySeq = ++seq.current
    void fetchDevAutoReload().then((state) => {
      if (mySeq !== seq.current) return
      if (state === null) {
        setUnsupported(true)
        return
      }
      setUnsupported(false)
      setAutoReloadState(state.autoReload)
      setStamp(state.stamp)
      setError(undefined)
    })
  }, [])

  useEffect(() => {
    refresh()
  }, [refresh, refreshSignal])

  const setAutoReloadWrite = useCallback(async (next: boolean): Promise<void> => {
    setBusy(true)
    try {
      const response = await fetch(DEV_AUTO_RELOAD_API, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ autoReload: next, confirm: true }),
      })
      if (response.status === 404) {
        setUnsupported(true)
        return
      }
      if (!response.ok) throw new Error(`HTTP ${String(response.status)}`)
      setUnsupported(false)
      setAutoReloadState(next)
      refresh()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'network')
    } finally {
      setBusy(false)
    }
  }, [refresh])

  return { autoReload, stamp, error, unsupported, busy, refresh, setAutoReload: setAutoReloadWrite }
}

/**
 * A headless component that reloads the window when a dev-web build lands,
 * while the slot's auto-reload switch is on. Mount it once at the app root.
 *
 * It captures the stamp it booted with, then polls the host route; when the
 * stamp moves past that baseline it reloads, which re-boots the app against
 * the fresh bundle. On a host without the route (or with the switch off) it
 * never reloads.
 */
export function DevAutoReloadWatcher(): null {
  useEffect(() => {
    // An object holder, not a bare `let`: a plain captured flag is type-narrowed
    // to `false` at the post-await check, so the "did cleanup run meanwhile?"
    // guard reads through a property to stay honest.
    const state = { stopped: false }
    let timer: number | undefined

    void (async () => {
      const first = await fetchDevAutoReload()
      if (state.stopped || first === null) return // unsupported host: no reload behavior
      const baseline = first.stamp
      timer = window.setInterval(() => {
        if (state.stopped) return
        void fetchDevAutoReload().then((next) => {
          if (state.stopped || next === null) return
          if (!next.autoReload) return
          if (next.stamp === null) return
          if (next.stamp !== baseline) window.location.reload()
        })
      }, 3000)
    })()

    return () => {
      state.stopped = true
      if (timer !== undefined) window.clearInterval(timer)
    }
  }, [])
  return null
}
