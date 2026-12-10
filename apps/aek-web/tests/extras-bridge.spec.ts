/**
 * The extras-bridge row-click activation rule (m11322): a tree row published
 * by a panel SPA must ACTIVATE its owning panel before the `drill` message
 * is posted — the host's keep-alive (Home.tsx) keeps visited panels'
 * iframes mounted but HIDDEN, so a bare drill reaches a hidden document and
 * the user sees no reaction. The bridge's `panelNavigator` hook (wired by
 * the host to its raw panel setter) is invoked on every row click; the
 * drill post still lands on the owning iframe either way.
 *
 * The host half (`../src/extras-bridge.ts`) is exercised over a real
 * registered `<iframe>` element: SPA→host messages are dispatched as
 * `MessageEvent`s with `source` = the frame's `contentWindow` (the live
 * element-match the registry relies on), and the host→SPA drill is
 * captured on that same `contentWindow`.
 *
 * @module aek-home/tests/extras-bridge.spec
 */
/** @vitest-environment jsdom */
import { beforeEach, describe, expect, it, vi } from 'vitest'

/* The tree-extras store is NOT under test here — the bridge merely writes
   into it; capturing `setTreeExtras` calls keeps the spec focused on the
   row-click wiring and avoids the store's module-level state. */
vi.mock('../src/tree-extras.ts', () => ({
  setTreeExtras: vi.fn(),
  useAllTreeExtras: () => new Map<string, unknown[]>(),
}))

import { registerExtrasIframe, setExtrasPanelNavigator, unregisterExtrasIframe } from '../src/extras-bridge.ts'
import { setTreeExtras } from '../src/tree-extras.ts'

const setExtras = vi.mocked(setTreeExtras)

/** Register a bare iframe as the 'skills' panel and return its element. */
function mountPanel(): HTMLIFrameElement {
  const iframe = document.createElement('iframe')
  document.body.appendChild(iframe)
  registerExtrasIframe(iframe, 'skills')
  return iframe
}

/** Simulate the SPA publishing one family's extras groups over the bridge. */
function publishGroups(iframe: HTMLIFrameElement, groups: Parameters<typeof setExtras>[1]): void {
  window.dispatchEvent(new MessageEvent('message', {
    data: { aek: 'aek-extras', op: 'publish', family: 'skills', groups },
    origin: window.location.origin,
    source: iframe.contentWindow,
  }))
}

describe('extras-bridge row click', () => {
  beforeEach(() => {
    setExtras.mockClear()
    setExtrasPanelNavigator(undefined)
    // A leftover frame from a previous case must not leak into this one.
    document.querySelectorAll('iframe').forEach((el) => { el.remove() })
  })

  it('activates the owning panel BEFORE posting the drill', () => {
    const iframe = mountPanel()
    const events: string[] = []
    setExtrasPanelNavigator((id) => { events.push(`navigate:${id}`) })
    const seen = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => { reject(new Error('drill not received')) }, 1000)
      iframe.contentWindow?.addEventListener('message', (event: MessageEvent) => {
        const data = event.data as { aek?: string; op?: string; rowId?: string }
        if (data.aek === 'aek-extras' && data.op === 'drill' && data.rowId === 'aiderdesk') {
          clearTimeout(timer)
          events.push('drill:aiderdesk')
          resolve()
        }
      })
    })
    publishGroups(iframe, [{
      key: 'agents',
      title: '各个 agent',
      icon: 'globe',
      rows: [{ id: 'aiderdesk', label: 'AiderDesk' }],
    }])
    const hostRows = setExtras.mock.calls.at(-1)?.[1]
    expect(hostRows).not.toBeUndefined()
    const click = (hostRows?.[0].rows[0] as { onClick?: () => void }).onClick
    expect(click).toBeTypeOf('function')
    click?.()
    // The navigate is synchronous; the drill lands on a jsdom macrotask.
    // Their relative order is pinned by the single shared event array.
    return seen.then(() => {
      expect(events).toEqual(['navigate:skills', 'drill:aiderdesk'])
    })
  })

  it('still posts the drill when no navigator is wired', () => {
    const iframe = mountPanel()
    const seen = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => { reject(new Error('drill not received')) }, 1000)
      iframe.contentWindow?.addEventListener('message', (event: MessageEvent) => {
        const data = event.data as { aek?: string; op?: string; rowId?: string }
        if (data.aek === 'aek-extras' && data.op === 'drill' && data.rowId === 'all') {
          clearTimeout(timer)
          resolve()
        }
      })
    })
    publishGroups(iframe, [{
      key: 'agents',
      title: '各个 agent',
      icon: 'globe',
      rows: [{ id: 'all', label: '支持的 Agent 概览' }],
    }])
    const click = (setExtras.mock.calls.at(-1)?.[1]?.[0].rows[0] as { onClick?: () => void }).onClick
    click?.()
    return seen
  })

  it('ignores publishes from an unregistered frame', () => {
    const stranger = document.createElement('iframe')
    document.body.appendChild(stranger)
    window.dispatchEvent(new MessageEvent('message', {
      data: { aek: 'aek-extras', op: 'publish', family: 'skills', groups: [] },
      origin: window.location.origin,
      source: stranger.contentWindow,
    }))
    expect(setExtras).not.toHaveBeenCalled()
  })

  it('unpublish on teardown clears the family and drops the registration', () => {
    const iframe = mountPanel()
    publishGroups(iframe, [{
      key: 'agents',
      title: '各个 agent',
      icon: 'globe',
      rows: [{ id: 'all', label: '支持' }],
    }])
    expect(setExtras.mock.calls.at(-1)?.[0]).toBe('skills')
    // SPA teardown: it posts an unpublish over the bridge.
    window.dispatchEvent(new MessageEvent('message', {
      data: { aek: 'aek-extras', op: 'unpublish', family: 'skills' },
      origin: window.location.origin,
      source: iframe.contentWindow,
    }))
    const last = setExtras.mock.calls.at(-1)
    expect(last?.[0]).toBe('skills')
    expect(last?.[1]).toEqual([])
    unregisterExtrasIframe(iframe)
    // After unregister, a stray publish from the dead frame is ignored.
    const callsBefore = setExtras.mock.calls.length
    window.dispatchEvent(new MessageEvent('message', {
      data: { aek: 'aek-extras', op: 'publish', family: 'skills', groups: [] },
      origin: window.location.origin,
      source: iframe.contentWindow,
    }))
    expect(setExtras.mock.calls.length).toBe(callsBefore)
  })
})
