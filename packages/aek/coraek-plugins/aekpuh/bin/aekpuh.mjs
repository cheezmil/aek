#!/usr/bin/env node
// aekpuh CLI entry (global install + `aeknext aekpuh` both land here).
// The engine is shared with the host plugin face (`lib/index.js`); this shim
// only runs the ctx-free CLI over the slot-scoped YAML record.
import { runCli } from '../lib/cli.js'

runCli(process.argv.slice(2))
