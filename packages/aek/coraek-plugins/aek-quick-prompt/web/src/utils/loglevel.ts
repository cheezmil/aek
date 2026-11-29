// Console-based logger shim (loglevel 依赖已剔除；API 与旧默认导出兼容)。
// Console-based logger shim (the loglevel dependency was removed; the default
// export keeps the same surface the pages used: .log / .error / .warn / ...).
type LogFn = (...message: unknown[]) => void

const safe = (fn: LogFn): LogFn => {
  try {
    return fn
  } catch {
    return () => {}
  }
}

const logger = {
  trace: safe(console.trace.bind(console)),
  debug: safe(console.debug.bind(console)),
  log: safe(console.log.bind(console)),
  info: safe(console.info.bind(console)),
  warn: safe(console.warn.bind(console)),
  error: safe(console.error.bind(console)),
  // 空实现：旧 loglevel 的级别/重建 API，shim 里无需行为。
  // No-op stand-ins for the old loglevel level/rebuild APIs.
  setLevel: (): void => {},
  rebuild: (): void => {},
  getLogger: (): unknown => logger,
}

export default logger
