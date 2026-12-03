#!/usr/bin/env node
// aekt — the LLM translate CLI of @cheezmil/aek-translate.
//
// The aekt CLI (A1, publishable) always runs from the local repo / install
// context, so it imports the built lib directly (no global-install
// bootstrap).
import { run } from '../lib/cli.js'

try {
  process.exitCode = await run(process.argv.slice(2))
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
}
