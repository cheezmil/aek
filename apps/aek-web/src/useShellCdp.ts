/**
 * The per-slot shell CDP port override (m11254, 2026-12-11): the live
 * read/write of the host-persisted `<slotHome>/shell-cdp-port.json5` store,
 * served by the coraek host half (`@cheezmil/coraek` shell-cdp API,
 * `GET/POST /api/aek/shell-cdp`). The operator picks a CDP port freely from
 * the 运行实例 panel; the launcher (`launchShellForSlot`) and the packaged
 * shell's main process both honour the override, and the kill / inspect
 * paths detect the shell on either the table default or the custom port.
 *
 * `unsupported` is a 404: an older host without the route still renders the
 * rest of the panel — the CDP port rows hide themselves, they never invent
 * a state.
 *
 * @module @cheezmil/aek-web/src/useShellCdp
 */
import { useCallback, useEffect, useRef, useState } from 'react'

/** The host route publishing the per-slot CDP port overrides. */
export const SHELL_CDP_API = '/api/aek/shell-cdp'

/** One slot's CDP port view. */
export interface SlotShellCdp {
  /** The slot-table default CDP port (1686 / 1688). */
  defaultPort: number
  /** The effective CDP port: the override when set, the default otherwise. */
  port: number
  /** True when an operator override is persisted. */
  overridden: boolean
}

/** Live shell-cdp state. */
export interface ShellCdpState {
  /** Per-slot views; `undefined` until the first read completes. */
  slots: Partial<Record<'aek' | 'next', SlotShellCdp>>
  /** Last error message. */
  error: string | undefined
  /** True when the host has no route (an older build): hide the rows. */
  unsupported: boolean
  /** In-flight write key (`slot`), or undefined. */
  busy: string | undefined
  /** Force a fresh read. */
  refresh: () => void
  /** Persist (or clear, `null`) the override. Resolves true on success. */
  setPort: (slot: 'aek' | 'next', port: number | null) => Promise<boolean>
}

/**
 * The live shell-cdp hook.
 * @param refreshSignal - a number bump re-reads the overrides.
 * @returns the state.
 */
export function useShellCdp(refreshSignal = 0): ShellCdpState {
  const [slots, setSlots] = useState<Partial<Record<'aek' | 'next', SlotShellCdp>>>({})
  const [error, setError] = useState<string | undefined>(undefined)
  const [unsupported, setUnsupported] = useState(false)
  const [busy, setBusy] = useState<string | undefined>(undefined)
  const seq = useRef(0)

  const refresh = useCallback((): void => {
    const mySeq = ++seq.current
    void fetch(SHELL_CDP_API).then(async (response) => {
      if (response.status === 404) {
        setUnsupported(true)
        return
      }
      if (!response.ok) {
        setError(`HTTP ${response.status}`)
        return
      }
      const body = (await response.json()) as {
        slots?: Partial<Record<'aek' | 'next', SlotShellCdp>>
      }
      if (mySeq !== seq.current) return
      setUnsupported(false)
      setSlots(body.slots ?? {})
      setError(undefined)
    }).catch(() => {
      if (mySeq !== seq.current) return
      setSlots({})
      setError('network')
    })
  }, [])

  useEffect(() => {
    refresh()
  }, [refresh, refreshSignal])

  const setPort = useCallback(async (slot: 'aek' | 'next', port: number | null): Promise<boolean> => {
    setBusy(slot)
    try {
      const response = await fetch(SHELL_CDP_API, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ slot, port, confirm: true }),
      })
      if (response.status === 404) throw new Error('404')
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      refresh()
      return true
    } catch {
      return false
    } finally {
      setBusy(undefined)
    }
  }, [refresh])

  return { slots, error, unsupported, busy, refresh, setPort }
}
