/**
 * The `aekt` CLI — run the LLM translate engine from the shell.
 *
 * The aekt CLI (A1, publishable) always runs from the local repo / install
 * context, so it resolves the shared slot data root via
 * `@cheezmil/coraek/home` (no hardcoded paths) and reuses the host-side
 * `translateText` engine directly. The API key never leaves this process.
 *
 * Commands:
 *   aekt models                                   list resolvable models (no keys)
 *   aekt translate [text...] [--model ID]
 *                     [--from auto|<lang>] [--to <lang>]
 *                     [--max-tokens N] [--temperature N] [--limit N]
 *                     [--json]
 *                     text: arguments joined by spaces; omit to read stdin.
 *   aekt config                                   where the data lives (no keys printed)
 *
 * @module @cheezmil/aek-translate/cli
 */

import { aekHomePath } from '@cheezmil/coraek/home'
import {
  LlmTranslateError,
  LLM_CONFIG_SEED_COMMENT,
  resolveModelList,
  translateText,
  type TranslateResult,
} from './engine.js'
import { LlmTranslateStore } from './store.js'

export { LLM_CONFIG_SEED_COMMENT }

/** The resolved CLI options. */
interface CliOptions {
  command: string
  text?: string
  model?: string
  from?: string
  to?: string
  maxTokens?: number
  temperature?: number
  limit?: number
  json: boolean
  help: boolean
}

/** Parse the argv tail (after the command word) into `CliOptions`. */
export function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = {
    command: argv[0] ?? '',
    json: false,
    help: false,
  }
  // A leading `--help` / `-h` is a flag, not the command word: `aekt --help`
  // must print the usage and exit 0 (the cicd smoke contract for every
  // known bin), not fall into the "unknown command" branch.
  if (opts.command === '--help' || opts.command === '-h') {
    opts.help = true
    opts.command = ''
  }
  const positionals: string[] = []
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i]
    switch (arg) {
      case '--json':
        opts.json = true
        break
      case '--help':
      case '-h':
        opts.help = true
        break
      case '--model':
      case '--from':
      case '--to': {
        const key = arg.slice(2) as 'model' | 'from' | 'to'
        const value = argv[++i]
        if (value === undefined) throw new LlmTranslateError('llm-error', `missing value for ${arg}`)
        opts[key] = value
        break
      }
      case '--max-tokens':
      case '--temperature':
      case '--limit': {
        const key = arg.slice(2) as 'maxTokens' | 'temperature' | 'limit'
        const raw = argv[++i]
        if (raw === undefined) throw new LlmTranslateError('llm-error', `missing value for ${arg}`)
        const num = Number(raw)
        if (!Number.isFinite(num)) throw new LlmTranslateError('llm-error', `${arg} must be a number, got "${raw}"`)
        if (key === 'temperature') opts.temperature = num
        else if (key === 'maxTokens') opts.maxTokens = num
        else opts.limit = num
        break
      }
      case '--':
        // Everything after `--` is raw text (read as stdin by the caller
        // only when there are still no positionals — see `run`).
        break
      default:
        positionals.push(arg)
    }
  }
  if (positionals.length > 0) opts.text = positionals.join(' ')
  return opts
}

/** The help text (stable, machine-checkable). */
export function usage(): string {
  return [
    'aekt — host-side LLM translate (aekqp llm-translate page logic)',
    '',
    'Usage:',
    '  aekt models',
    '  aekt translate [text...] [--model ID] [--from auto] [--to English]',
    '                 [--max-tokens N] [--temperature N] [--limit N]',
    '                 [--json]',
    '  aekt config',
    '',
    'Text may be passed as arguments (joined by spaces) or piped on stdin',
    'when no text argument is given. The provider call runs in THIS process',
    'against config-llm.json5; the API key never leaves it.',
  ].join('\n')
}

/** Read all of stdin as a string. */
async function readStdin(): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  }
  return Buffer.concat(chunks).toString('utf8')
}

/**
 * Run the CLI entry point.
 * @param argv - the full argv tail (argv[0] = the command word).
 * @returns the process exit code.
 */
export async function run(argv: string[]): Promise<number> {
  const opts = parseArgs(argv)
  if (opts.help || opts.command === '' || opts.command === 'help') {
    console.log(usage())
    return 0
  }

  const store = new LlmTranslateStore(aekHomePath('quick-prompt'))
  store.ensureSeeded()

  switch (opts.command) {
    case 'models': {
      const models = resolveModelList(store.llmConfigOrEmpty())
      if (models.length === 0) {
        console.log(`no usable model in ${store.dataRoot}/config-llm.json5`)
        console.log('fill it in (template):')
        console.log(LLM_CONFIG_SEED_COMMENT)
        return 0
      }
      for (const m of models) {
        console.log(
          `${m.id.padEnd(24)} ${m.name}  [${m.vendor ?? '-'}]  model=${m.model}  baseUrl=${m.baseUrl}` +
            `  key=${m.apiKey?.trim() ? 'set' : 'MISSING'}  inputLimit=${m.maxLocalInputTokens || '∞'}`,
        )
      }
      return 0
    }

    case 'config': {
      const doc = store.llmConfigOrEmpty()
      const models = resolveModelList(doc)
      console.log(`data root     : ${store.dataRoot}`)
      console.log(`llm config    : ${store.dataRoot}/config-llm.json5 (SENSITIVE — keys never printed)`)
      console.log(`default model : ${doc.defaultModelId ?? '(none)'}`)
      console.log(`models        : ${models.length}`)
      return 0
    }

    case 'translate': {
      let sourceText = opts.text?.trim() ?? ''
      if (!sourceText) sourceText = (await readStdin()).trim()
      if (!sourceText) {
        console.error('aekt: empty input (pass text as arguments or pipe it on stdin)')
        return 2
      }

      const doc = store.llmConfigOrEmpty()
      const models = resolveModelList(doc)
      if (models.length === 0) {
        console.error(`aekt: no usable model in ${store.dataRoot}/config-llm.json5`)
        console.error('fill it in (template):')
        console.error(LLM_CONFIG_SEED_COMMENT)
        return 1
      }

      const wantedId = opts.model || doc.defaultModelId || models[0].id
      const hasExplicit = opts.model !== undefined
      if (hasExplicit && models.every(m => m.id !== wantedId)) {
        console.error(`aekt: unknown modelId "${wantedId}"`)
        console.error(`available: ${models.map(m => m.id).join(', ')}`)
        return 1
      }
      const model = models.find(m => m.id === wantedId) ?? models[0]

      let result: TranslateResult
      try {
        result = await translateText(sourceText, {
          model,
          from: opts.from ?? 'auto',
          to: opts.to ?? 'English',
          requestOptions: {
            maxOutputTokens: opts.maxTokens ?? model.maxOutputTokens ?? 0,
            temperature:
              opts.temperature ??
              (typeof model.temperature === 'number' ? model.temperature : 0.3),
          },
          localInputLimit: opts.limit ?? model.maxLocalInputTokens,
        })
      } catch (error) {
        if (error instanceof LlmTranslateError) {
          console.error(`aekt: [${error.code}] ${error.message}`)
        } else {
          const message = error instanceof Error ? error.message : String(error)
          console.error(`aekt: [llm-error] ${message}`)
        }
        return 1
      }

      if (opts.json) {
        console.log(
          JSON.stringify(
            {
              translation: result.translation,
              phonetic: result.phonetic,
              raw: result.raw,
              model: result.model,
              attempts: result.attempts,
            },
            null,
            2,
          ),
        )
      } else {
        process.stdout.write(result.translation)
        if (!result.translation.endsWith('\n')) process.stdout.write('\n')
        if (result.phonetic.trim()) process.stdout.write(`\n[phonetic]\n${result.phonetic}\n`)
      }
      return 0
    }

    default: {
      console.error(`aekt: unknown command "${opts.command}"`)
      console.error(usage())
      return 2
    }
  }
}
