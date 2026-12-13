/**
 * Panel routing — the URL / pref / facts interplay that decides which panel
 * is active after a refresh or a typed deep link (panel-routing.ts).
 *
 * Pins the provisional-trust regression fix:
 * - a persisted panel value declared by a PLUGIN (e.g. `websearch`) must be
 *   TRUSTED while the host facts are still in flight — rejecting it is what
 *   made a refresh land on the fallback panel and jump the URL ("有些左侧
 *   边栏条目点击后刷新没有记忆，刷新后不知道跳转到哪里去了");
 * - once the facts have settled, only static ids or ids the facts DECLARE
 *   pass — a stale value (plugin disabled since it was written) falls back.
 *
 * @module aek-home/tests/panel-routing.spec
 */
import { describe, expect, it } from 'vitest'
import { panelFromPath, parsePanelId } from '../src/panel-routing.ts'

const STATIC = ['runtime', 'settings', 'about', 'prompts'] as const

describe('panelFromPath', () => {
  it('answers a static panel id from the pathname', () => {
    expect(panelFromPath('/runtime', STATIC)).toBe('runtime')
    expect(panelFromPath('/settings/', STATIC)).toBe('settings')
  })

  it('answers a plugin-declared id ONLY when the declared ids are available', () => {
    // Facts landed — the declared panel routes like a static one.
    expect(panelFromPath('/websearch', STATIC, ['websearch', 'skills'])).toBe('websearch')
    // Facts still in flight (extraIds absent) — unknown path, no claim.
    expect(panelFromPath('/websearch', STATIC)).toBe(undefined)
    expect(panelFromPath('/websearch', STATIC, [])).toBe(undefined)
  })

  it('answers nothing for an empty path or an unknown one', () => {
    expect(panelFromPath('/', STATIC)).toBe(undefined)
    expect(panelFromPath('/nope', STATIC, ['websearch'])).toBe(undefined)
    expect(panelFromPath('/a/b', STATIC)).toBe(undefined)
  })

  it('tolerates extra leading and trailing slashes', () => {
    expect(panelFromPath('//runtime///', STATIC)).toBe('runtime')
  })
})

describe('parsePanelId', () => {
  it('accepts a static id in every state', () => {
    expect(parsePanelId('runtime', STATIC, [], false)).toBe('runtime')
    expect(parsePanelId('settings', STATIC, [], true)).toBe('settings')
  })

  it('accepts a facts-DECLARED id once the facts have settled', () => {
    expect(parsePanelId('websearch', STATIC, ['websearch', 'skills'], false)).toBe('websearch')
  })

  it('PROVISIONALLY trusts a declared id while the facts are still in flight', () => {
    // THE regression: the persisted value was written against the facts;
    // the facts are about to arrive and re-validate. Rejecting it now is
    // what flashed the fallback panel and clobbered the deep-linked URL.
    expect(parsePanelId('websearch', STATIC, [], true)).toBe('websearch')
  })

  it('rejects a stale value only AFTER the facts have settled', () => {
    // The plugin that declared `ghost` is disabled — the settled facts no
    // longer name it, so the value falls back.
    expect(parsePanelId('ghost', STATIC, ['websearch'], false)).toBe(undefined)
    // …but while the facts are in flight it is still trusted.
    expect(parsePanelId('ghost', STATIC, [], true)).toBe('ghost')
  })

  it('rejects non-strings and the empty value in every state', () => {
    expect(parsePanelId(undefined, STATIC, [], false)).toBe(undefined)
    expect(parsePanelId(null, STATIC, [], true)).toBe(undefined)
    expect(parsePanelId('', STATIC, ['websearch'], true)).toBe(undefined)
  })
})
