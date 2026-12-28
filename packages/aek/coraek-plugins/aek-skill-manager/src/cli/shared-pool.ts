// The pool-discovery policy now lives in core (`../core/services/pool-discovery.js`)
// so the in-process host face (AgentAdoptService's pool refusal) and this CLI
// share ONE source of truth; this module re-exports it for the CLI import
// sites (`cli/main.ts`, `cli/bootstrap.ts`).
export { defaultDistributeAgents, sharedPoolAgentIds, sharedPoolDirs } from '../core/services/pool-discovery.js'
