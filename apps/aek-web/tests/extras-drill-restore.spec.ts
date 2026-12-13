/**
 * Regression gate for the post-refresh sidebar-memory bug (m00586): a
 * tree-extras row clicked inside a panel SPA lives in that SPA's own React
 * state and DIES on a host full refresh. The host therefore (a) remembers the
 * last clicked row per panel via a `drillReporter` pref write, and (b) re-arms
 * a restore on boot (`armExtrasDrillRestore`) that re-posts the `drill` once
 * the owning SPA (re)publishes its rows. If that persistence/restore path is
 * ever broken, these cases turn red under `pnpm test` and the release gate
 * blocks — a regression to the "some rows remember, some don't" bug can no
 * longer sail through green.
 *
 * The host half (`../src/extras-bridge.ts`) is exercised over a real
 * registered `<iframe>` element, exactly as the existing row-click spec does:
 * SPA→host publishes are dispatched as `MessageEvent`s whose `source` is the
 * frame's live `contentWindow`, and host→SPA drills are captured by spying on
 * that same `contentWindow.postMessage` (so both "delivered" and "NOT
 * delivered" are asserted synchronously, with no timing flake).
 *
 * Module-level state (`pendingDrill` / `lastPublished`) is shared across the
 * cases in this file, so each case uses a DISTINCT panel id + family and a
 * `beforeEach` clears the pending map through `notifyExtrasRailNav`.
 *
 * @module aek-web/tests/extras-drill-restore.spec
 */
/** @vitest-environment jsdom */
import { beforeEach, describe, expect, it, vi } from 'vitest'

/* The tree-extras store is NOT under test here — the bridge merely writes
   into it; capturing `setTreeExtras` keeps the spec focused on the drill
   persistence/restore wiring. */
vi.mock('../src/tree-extras.ts', () => ({
  setTreeExtras: vi.fn(),
  useAllTreeExtras: () => new Map<string, unknown[]>(),
}))

import {
  armExtrasDrillRestore,
  notifyExtrasRailNav,
  registerExtrasIframe,
  setExtrasDrillReporter,
  unregisterExtrasIframe,
} from '../src/extras-bridge.ts'
import { setTreeExtras } from '../src/tree-extras.ts'

const setExtras = vi.mocked(setTreeExtras)

type Drill = { aek?: string; op?: string; family?: string; rowId?: string }

/** Register a bare iframe as one panel and return its element. */
function mountPanel(panelId: string): HTMLIFrameElement {
  const iframe = document.createElement('iframe')
  document.body.appendChild(iframe)
  registerExtrasIframe(iframe, panelId)
  return iframe
}

/** Simulate the SPA publishing one family's extras groups over the bridge. */
function publishGroups(iframe: HTMLIFrameElement, family: string, groups: unknown[]): void {
  window.dispatchEvent(new MessageEvent('message', {
    data: { aek: 'aek-extras', op: 'publish', family, groups },
    origin: window.location.origin,
    source: iframe.contentWindow,
  }))
}

/** Spy the host→SPA post; returns a helper to find a drill for one rowId. */
function watchDrills(iframe: HTMLIFrameElement) {
  const spy = vi.spyOn(iframe.contentWindow, 'postMessage')
  const drillsFor = (rowId: string): boolean =>
    spy.mock.calls.some(
      (call) => {
        const msg = call[0] as Drill
        return msg?.aek === 'aek-extras' && msg?.op === 'drill' && msg?.rowId === rowId
      },
    )
  return { spy, drillsFor }
}

beforeEach(() => {
  setExtras.mockClear()
  setExtrasDrillReporter(undefined)
  // Drop any pending restore armed by a previous case + any registered frame
  // so this case starts from a clean module state.
  document.querySelectorAll('iframe').forEach((el) => {
    unregisterExtrasIframe(el)
    el.remove()
  })
  notifyExtrasRailNav()
})

describe('extras-drill persistence + post-refresh restore', () => {
  it('a row click persists the drill through the host reporter (write side)', () => {
    const iframe = mountPanel('skills')
    const captured: string[][] = []
    setExtrasDrillReporter((panelId, family, rowId) => { captured.push([panelId, family, rowId]) })
    publishGroups(iframe, 'skills', [{
      key: 'agents',
      title: '各个 agent',
      icon: 'globe',
      rows: [{ id: 'aiderdesk', label: 'AiderDesk' }],
    }])
    const hostRows = setExtras.mock.calls.at(-1)?.[1] as unknown as {
      rows?: { onClick?: () => void }[]
    }[]
    const click = hostRows?.[0]?.rows[0]?.onClick
    expect(click).toBeTypeOf('function')
    click?.()
    // The write side of the memory: a click MUST report (panelId, family,
    // rowId) so the host can persist it. Drop this call and the row forgets
    // itself on refresh.
    expect(captured).toEqual([['skills', 'skills', 'aiderdesk']])
  })

  it('delivers the armed restore only when the SPA (re)publishes that row', () => {
    const iframe = mountPanel('skills2')
    const { drillsFor } = watchDrills(iframe)
    // Arm before the family exists: the restore must stay ARMED (no row is
    // known yet, so nothing is delivered early).
    armExtrasDrillRestore('skills2', 'skills2', 'aiderdesk')
    expect(drillsFor('aiderdesk')).toBe(false)
    // The SPA (re)publishes on boot with the remembered row present:
    // the drill must now land, landing the SPA back in that row.
    publishGroups(iframe, 'skills2', [{
      key: 'agents',
      title: '各个 agent',
      icon: 'globe',
      rows: [{ id: 'aiderdesk', label: 'AiderDesk' }],
    }])
    expect(drillsFor('aiderdesk')).toBe(true)
  })

  it('keeps a restore armed for a row the SPA has not (re)published (ghost guard)', () => {
    const iframe = mountPanel('skills3')
    const { drillsFor } = watchDrills(iframe)
    armExtrasDrillRestore('skills3', 'skills3', 'ghostrow')
    // First publish WITHOUT the remembered row: nothing may be activated.
    publishGroups(iframe, 'skills3', [{
      key: 'agents',
      title: '各个 agent',
      icon: 'globe',
      rows: [{ id: 'all', label: '支持' }],
    }])
    expect(drillsFor('ghostrow')).toBe(false)
    // A later republish that DOES carry the row now delivers it.
    publishGroups(iframe, 'skills3', [{
      key: 'agents',
      title: '各个 agent',
      icon: 'globe',
      rows: [
        { id: 'all', label: '支持' },
        { id: 'ghostrow', label: 'Ghost' },
      ],
    }])
    expect(drillsFor('ghostrow')).toBe(true)
  })

  it('delivers immediately when the family was published before the host pref landed', () => {
    const iframe = mountPanel('skills4')
    const { drillsFor } = watchDrills(iframe)
    // Boot race: the SPA loaded ahead of the host pref and already published
    // its rows, so arming the restore must deliver synchronously.
    publishGroups(iframe, 'skills4', [{
      key: 'agents',
      title: '各个 agent',
      icon: 'globe',
      rows: [{ id: 'aiderdesk', label: 'AiderDesk' }],
    }])
    armExtrasDrillRestore('skills4', 'skills4', 'aiderdesk')
    expect(drillsFor('aiderdesk')).toBe(true)
  })

  it('a rail nav clears an armed restore so a stale drill is not re-posted', () => {
    const iframe = mountPanel('skills5')
    const { drillsFor } = watchDrills(iframe)
    armExtrasDrillRestore('skills5', 'skills5', 'aiderdesk')
    // The user clicked a host rail row: every SPA drill is reset, so the
    // remembered restore is stale and must NOT be delivered on republish.
    notifyExtrasRailNav()
    publishGroups(iframe, 'skills5', [{
      key: 'agents',
      title: '各个 agent',
      icon: 'globe',
      rows: [{ id: 'aiderdesk', label: 'AiderDesk' }],
    }])
    expect(drillsFor('aiderdesk')).toBe(false)
  })
})
