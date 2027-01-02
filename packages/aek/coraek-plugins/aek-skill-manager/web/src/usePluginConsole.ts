/**
 * Front-end state for the Prompt Manager / Skill Manager command consoles.
 *
 * The command catalogue and every execution go through the host bridge
 * `/api/aek/plugin-console`; the client never spawns a process and never
 * hardcodes a CLI path. Mutating commands need an explicit confirmation flag,
 * which the UI turns into a checkbox the user must tick.
 *
 * @module @cheezmil/aek-home/src/client/usePluginConsole
 */
import { useCallback, useEffect, useState } from 'react'

/** Host route publishing the complete command catalogue. */
export const PLUGIN_CONSOLE_API = '/api/aek/plugin-console'
/** Host route running one whitelisted command. */
export const PLUGIN_CONSOLE_RUN_API = '/api/aek/plugin-console/run'

/** One CLI command exposed by a manager plugin. */
interface ConsoleCommand {
  name: string
  args: string[]
  label: string
  mutating: boolean
}

/** One manager plugin's catalogue entry. */
interface ManagerPlugin {
  id: string
  packageName: string
  cli: string
  version: string
  distribution: string
  languages: string[]
  primaryLanguage: string
  bin: string
  binSource: string
  available: boolean
  commands: ConsoleCommand[]
}

/** The catalogue payload. */
interface ConsoleCatalog {
  plugins: ManagerPlugin[]
  generatedAt: string
}

/** Result of one CLI invocation. */
interface CommandResult {
  plugin: string
  command: string[]
  mutating: boolean
  exitCode: number
  stdout: string
  stderr: string
  durationMs: number
  bin: string
  timedOut?: boolean
  code?: string
  message?: string
}

/** Live console state. */
interface PluginConsoleState {
  catalog: ConsoleCatalog | undefined
  loading: boolean
  error: string | undefined
  refresh: () => void
  running: boolean
  result: CommandResult | undefined
  run: (plugin: string, command: string[], confirm: boolean) => Promise<void>
  clear: () => void
}
