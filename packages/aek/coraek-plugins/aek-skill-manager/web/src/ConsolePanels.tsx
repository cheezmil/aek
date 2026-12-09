/**
 * The degraded CLI-bridge console (m04192③).
 *
 * When the host's skill-hub API is unreachable (an older host without the
 * `/api/aek/skills` route), the Skill Manager panel degrades to this generic
 * command console instead of rendering a dead page. This is the SPA's own
 * copy of the host's ManagerPanel (apps/aek-web/src/ConsolePanels.tsx) —
 * the plugin's degraded face lives in the plugin package, not the host.
 *
 * The console:
 * - shows the read-only quick actions (one click runs them immediately);
 * - lists the full command roster, searchable, with an editable args box;
 * - write commands need an explicit confirmation checkbox;
 * - renders the output (stdout / stderr / exit / duration) inline, copyable.
 *
 * @module @cheezmil/aek-skill-manager/web/src/ConsolePanels
 */
import { useEffect, useState } from 'react'
import { Icon } from './Icons.tsx'
import { useI18n } from './i18n.tsx'
import { CopyButton, OutputView, PanelCard, PanelSearch, Spinner } from './ui-kit.tsx'
import { usePluginConsole } from './usePluginConsole.ts'
import type { ConsoleCommand } from './usePluginConsole.ts'

/** Number of one-click read-only buttons shown at the top. */
const QUICK_LIMIT = 8

function ManagerPanel({ pluginId, refreshSignal }: {
  pluginId: string
  /** How many sidebar refresh clicks are pending for this page. */
  refreshSignal: number
}) {
  const { t } = useI18n()
  const state = usePluginConsole()

  // Sidebar-row refresh (Q round): re-read the command catalogue.
  useEffect(() => {
    if (refreshSignal > 0) state.refresh()
  }, [refreshSignal, state.refresh])
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<ConsoleCommand | undefined>(undefined)
  const [commandLine, setCommandLine] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [notice, setNotice] = useState('')

  const plugin = state.catalog?.plugins.find(item => item.id === pluginId)
  const commands = plugin?.commands ?? []
  const needle = query.trim().toLowerCase()
  const visible = needle.length === 0
    ? commands
    : commands.filter(command => `${command.name} ${command.label}`.toLowerCase().includes(needle))
  const quick = commands.filter(command => !command.mutating).slice(0, QUICK_LIMIT)

  const pick = (command: ConsoleCommand): void => {
    setSelected(command)
    setCommandLine(command.args.join(' '))
    setConfirm(false)
    setNotice('')
  }

  const execute = (command: ConsoleCommand, line: string, confirmed: boolean): void => {
    if (command.mutating && !confirmed) {
      setNotice(t('managers.confirmNeeded'))
      return
    }
    // Tolerate a leading CLI token — `aeksm status` and `status` both run.
    const tokens = line.trim().split(/\s+/u).filter(Boolean)
    if (plugin?.cli !== undefined && tokens[0] === plugin.cli) tokens.shift()
    if (tokens.length === 0) return
    setNotice('')
    void state.run(pluginId, tokens, confirmed)
  }

  const output = state.result === undefined
    ? ''
    : [state.result.stdout, state.result.stderr].filter(Boolean).join('\n')
  const outputLabel = state.result === undefined
    ? ''
    : `${plugin?.cli ?? ''} ${state.result.command.join(' ')}`

  return (
    <PanelCard>
      <div className="p-8">
        {state.error !== undefined
          ? <div className="mb-4 flex items-center gap-2 rounded-sm border border-danger-border bg-danger-soft p-5 text-xs-plus text-danger"><Icon name="alert" size={16} /><span>{state.error}</span></div>
          : null}
        {notice !== ''
          ? <div className="mb-4 flex items-center gap-2 rounded-sm border border-danger-border bg-danger-soft p-5 text-xs-plus text-danger"><Icon name="alert" size={16} /><span>{notice}</span></div>
          : null}
        {state.loading ? <div className="flex min-h-30 items-center justify-center gap-2 text-xs-plus text-text-muted"><Spinner />{t('common.loading')}</div> : null}

        <h3 className="relative mt-8 mb-4 first:mt-0 pl-3 text-base font-bold tracking-normal text-text before:absolute before:content-[''] before:left-0 before:top-0.75 before:h-4 before:w-1 before:rounded-3xs before:bg-primary">{t('managers.allCommands')}</h3>
        <PanelSearch value={query} onChange={setQuery} placeholder={t('managers.searchCommands')} />
        <ul className="flex max-h-80 flex-col gap-2 overflow-y-auto">
          {visible.map(command => (
            <li key={command.name} className="flex items-center gap-2 rounded-sm border border-border bg-secondary p-1 px-2">
              <button
                type="button"
                className="group flex-1 min-w-0 items-baseline gap-3 cursor-pointer bg-transparent py-0.5 text-left text-text"
                onClick={() => { pick(command) }}
                aria-pressed={selected?.name === command.name}
              >
                <span className="flex-none text-xs font-semibold group-hover:text-accent-ink">{command.name}</span>
                <span className="flex-1 min-w-0 truncate text-2xs text-text-muted">{command.label}</span>
              </button>
              <span className={command.mutating
                ? 'flex-none rounded-full bg-secondary px-2 py-0.25 text-xs font-semibold text-danger'
                : 'bg-success-soft text-success'}>
                {command.mutating ? t('managers.write') : t('managers.readonly')}
              </span>
            </li>
          ))}
        </ul>
        {visible.length === 0 && !state.loading
          ? <div className="flex min-h-30 items-center justify-center gap-2 text-xs-plus text-text-muted">{t('managers.empty')}</div>
          : null}

        <div className="my-6 h-px bg-border" />
        <h3 className="relative mt-8 mb-4 first:mt-0 pl-3 text-base font-bold tracking-normal text-text before:absolute before:content-[''] before:left-0 before:top-0.75 before:h-4 before:w-1 before:rounded-3xs before:bg-primary">{t('managers.quick')}</h3>
        <div className="flex flex-wrap gap-2">
          {quick.map(command => (
            <button
              key={command.name}
              type="button"
              className="cursor-pointer rounded-sm border border-border bg-secondary p-1.25 px-3 text-xs text-text enabled:hover:border-accent-border enabled:hover:bg-accent-soft disabled:cursor-default disabled:opacity-45"
              disabled={state.running || plugin?.available !== true}
              onClick={() => { execute(command, command.args.join(' '), false) }}
              title={command.label}
            >
              {command.name}
            </button>
          ))}
          {quick.length === 0 && !state.loading
            ? <div className="flex min-h-30 items-center justify-center gap-2 text-xs-plus text-text-muted">{t('managers.empty')}</div>
            : null}
        </div>

        <div className="my-6 h-px bg-border" />
        <h3 className="relative mt-8 mb-4 first:mt-0 pl-3 text-base font-bold tracking-normal text-text before:absolute before:content-[''] before:left-0 before:top-0.75 before:h-4 before:w-1 before:rounded-3xs before:bg-primary">{t('managers.run')}</h3>
        <div className="flex flex-nowrap items-center gap-2">
          <input
            className="w-full flex-1 min-w-30 rounded-xs border border-input bg-card p-1.25 px-2 text-xs text-text"
            value={commandLine}
            onChange={(event) => { setCommandLine(event.target.value); setNotice('') }}
            spellCheck={false}
            aria-label={t('managers.args')}
          />
          <button
            type="button"
            className="flex-none whitespace-nowrap cursor-pointer rounded-sm border border-accent-border bg-accent-soft p-1.25 px-3 text-xs font-semibold text-text enabled:hover:border-accent-border enabled:hover:bg-accent-soft disabled:cursor-default disabled:opacity-45"
            disabled={state.running || commandLine.trim().length === 0 || plugin?.available !== true}
            onClick={() => { execute(
              selected ?? { name: commandLine.trim(), args: commandLine.trim().split(/\s+/u), label: '', mutating: true },
              commandLine,
              confirm,
            ) }}
          >
            {state.running ? t('managers.running') : t('managers.run')}
          </button>
        </div>
        {confirm || (selected?.mutating === true)
          ? <label className="flex items-center gap-2 text-xs text-muted">
            <input type="checkbox" checked={confirm} onChange={(event) => { setConfirm(event.target.checked) }} />
            <span>{t('managers.confirm')}</span>
          </label>
          : null}
        <div className="mt-4 text-xs text-text-secondary">{t('managers.hint')}</div>

        <div className="my-6 h-px bg-border" />
        <div className="mb-2 flex flex-wrap items-center gap-3">
          <h3 className="relative mt-8 mb-4 first:mt-0 first:mb-0 pl-3 text-base font-bold tracking-normal text-text before:absolute before:content-[''] before:left-0 before:top-0.75 before:h-4 before:w-1 before:rounded-3xs before:bg-primary">{t('managers.output')}</h3>
          {state.result !== undefined
            ? <>
              <span className="text-xs text-muted">{t('managers.exit')} {state.result.exitCode}</span>
              <span className="text-xs text-muted">{t('managers.duration')} {state.result.durationMs} ms</span>
              <CopyButton value={output} label={t('managers.copy')} />
              <button type="button" className="inline-flex size-8.5 items-center justify-center rounded-sm border border-border bg-card p-0 text-text-secondary transition duration-150 ease-aek hover:border-accent-border hover:bg-accent-soft hover:text-primary disabled:cursor-not-allowed disabled:opacity-50" onClick={state.clear}>{t('managers.clear')}</button>
            </>
            : null}
        </div>
        {state.result === undefined
          ? <div className="flex min-h-30 items-center justify-center gap-2 text-xs-plus text-text-muted">{t('managers.noOutput')}</div>
          : (
            <OutputView
              text={outputLabel + '\n' + (output || '(no output)')}
              failed={state.result.exitCode !== 0}
            />
          )}
      </div>
    </PanelCard>
  )
}

/** @returns the Skill Manager command console (the degraded face). */
export function SkillsPanel({ refreshSignal }: { refreshSignal: number }) {
  return <ManagerPanel pluginId="aek-skill-manager" refreshSignal={refreshSignal} />
}
