/**
 * The ref-counted `uiohook-napi` global input feed.
 *
 * `uIOhook` is a process singleton (one native HID feed). Two independent
 * features consume it:
 *   - `double-tap.ts`   (aux-window "X+X" hotkey, key events)  (BQ35-1)
 *   - `trigger-click.ts`(auto-paste engine, mouse + key injection)
 *
 * Each feature `acquire()`s a reference while it wants events and
 * `release()`s it when done. The native feed starts on the 0→1 transition
 * and stops on the 1→0 transition only, so one feature releasing never
 * steals the feed from the other (and vice versa). Without this the two
 * modules would each call `uIOhook.start()/stop()` directly and could
 * double-start or stop a peer that still needs the feed.
 *
 * macOS: the HID event tap needs the Accessibility (TCC) permission the
 * shell requests at boot (`registerAccessibility()`); without it
 * `uIOhook.start()` fails, so `acquire()` reports not-live and the caller
 * retries on its next refresh (same contract `double-tap` already uses).
 *
 * uiohook-napi 全局输入事件的引用计数封装。`uIOhook` 是进程级单例（一条原生
 * HID 事件流），两个特性共用：双击检测（键事件）与自动粘贴（鼠标 + 按键注入）。
 * 每个特性在使用前 `acquire()`、用完 `release()`；原生事件流仅在 0→1 时 start、
 * 1→0 时 stop，避免一方 stop 时把仍在用的事件流抢走。无 TCC 权限时
 * `uIOhook.start()` 失败，`acquire()` 报「未存活」，调用方下次刷新重试。
 */

import { uIOhook } from 'uiohook-napi'

/** Number of live owners of the feed. 当前持有事件流引用数的数量。 */
let refs = 0
/** Whether the native feed is currently running. 原生事件流是否已在运行。 */
let live = false

/**
 * Take a reference and start the feed if no one else holds it.
 * 申请一个引用；若无他人持有则启动事件流。
 *
 * @returns true when the feed is live (or already was); false when it could
 *   not start (e.g. missing macOS Accessibility permission) — the caller
 *   retries on its next refresh.
 */
export function acquireInputFeed(): boolean {
  refs += 1
  if (!live) {
    try {
      uIOhook.start()
      live = true
    } catch {
      // A failed start (TCC denied) leaves `live` false; the next
      // acquire/refresh retries. Never crash the shell over a missing
      // permission — the caller reports not-live and degrades.
      live = false
    }
  }
  return live
}

/**
 * Drop a reference; stop the feed when the last owner releases it.
 * 释放一个引用；最后一个持有者释放时停止事件流。
 */
export function releaseInputFeed(): void {
  refs = Math.max(0, refs - 1)
  if (refs === 0) {
    try {
      uIOhook.stop()
    } catch {
      /* a stop failure just means the feed lingers until process exit */
    }
    live = false
  }
}

/** True when the native feed is running. 原生事件流是否存活。 */
export function isInputFeedLive(): boolean {
  return live
}
