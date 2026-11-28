import log from 'loglevel'

// FE\src\utils\loglevel.ts也就是本文件必须自动导入，不能一个一个手动导入。

// 设置默认日志级别为 'silent' 来关闭所有日志
log.setLevel('silent')

// 创建日志管理器
export class LoggerManager {
  private static instance: LoggerManager
  private enabledLoggers: Set<string> = new Set()
  private originalFactory: (
    methodName: log.LogLevelNames,
    level: log.LogLevelNumbers,
    loggerName: string | symbol,
  ) => (...message: unknown[]) => void

  private constructor() {
    this.originalFactory = log.methodFactory
    this.applyCustomFactory()
  }

  static getInstance(): LoggerManager {
    if (!LoggerManager.instance) {
      LoggerManager.instance = new LoggerManager()
    }
    return LoggerManager.instance
  }

  private applyCustomFactory(): void {
    const self = this
    log.methodFactory = (methodName, level, loggerName) => {
      const rawMethod = self.originalFactory(methodName, level, loggerName)
      const identifier = typeof loggerName === 'string' ? loggerName : 'default'

      return (...message) => {
        if (self.enabledLoggers.has(identifier) || self.enabledLoggers.has('all')) {
          rawMethod(...message)
        }
      }
    }
    log.rebuild()
  }

  // 启用指定组件或文件夹的日志
  enableLogger(identifier: string): void {
    this.enabledLoggers.add(identifier)
    log.setLevel('trace') // Set to the most verbose level to catch all enabled logs
  }

  // 禁用指定组件或文件夹的日志
  disableLogger(identifier: string): void {
    this.enabledLoggers.delete(identifier)
    if (this.enabledLoggers.size === 0) {
      log.setLevel('silent')
    }
  }

  // 获取日志实例
  getLogger(identifier: string): log.Logger {
    return log.getLogger(identifier)
  }
}

export const loggerManager = LoggerManager.getInstance()
export default log
