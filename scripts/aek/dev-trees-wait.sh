#!/bin/sh
# dev-trees-wait.sh <agent> [timeout_ms] — block until a dev-trees notice
# wakes you. PORTABLE FALLBACK for shell-only waiters (m01503 重做；m01501
# 并发维度订正；m01617 地板分析后降级为 fallback): the waiting side is only
# tail(1) + sleep, ~1MB RSS each (measured 2026-12-29: `tail -F` = 1056KB
# vs one node watch process = 49MB). 100 shell waiters ≈ 100MB, ~4.7GB if
# each held a node watcher.
# PRIMARY when the waiting side is a LIVE agent/harness (zero extra
# processes, 0MB marginal): use its in-process wait on the SAME event file
# (DSH: wait_until kind=log path=<root>/.broker/events.<agent> matches=/.*/)
# or an agent-messaging push; this script is only for waiters without that.
#
# How it works: `node scripts/aek/dev-trees.mjs watch --agent <agent>` arms
# a fan-out cursor under <root>/.broker/watching/<agent>; every state-
# changing verb (new/merge/remove/note/announce) appends fresh notice lines
# into <root>/.broker/events.<agent>. This script just tails that file, so
# you stay woken with CPU ≈ 0. Node appears only in ONE one-shot call
# (resolving the dev-trees root, ~0.2s, exits) — nothing node lives in the
# wait.
#
# usage (from any worktree of the repo):
#   node scripts/aek/dev-trees.mjs watch --agent <agent>     # arm first
#   sh scripts/aek/dev-trees-wait.sh <agent> [timeout_ms]   # then block
#   node scripts/aek/dev-trees.mjs unwatch --agent <agent>  # disarm later
# timeout_ms: default 30min; 0 = until killed (Ctrl-C).
set -u
agent=${1:?usage: sh scripts/aek/dev-trees-wait.sh <agent> [timeout_ms]   (arm first: node scripts/aek/dev-trees.mjs watch --agent <agent>)}
timeout_ms=${2:-1800000}
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)

# One-shot root resolution (exits immediately — the ONLY node this ever runs).
root=$(node "$here/dev-trees.mjs" root) || exit 1
ef="$root/.broker/events.$agent"
if [ ! -f "$ef" ]; then
  echo "events file missing — arm first: node scripts/aek/dev-trees.mjs watch --agent $agent"
  exit 1
fi

# Print what has already been delivered since arming (tail from byte 0 of
# lines not yet ack'd is handled by `watch`'s marker; here we simply stream
# from the start of new appends — tail -n 0 -F prints only lines written
# AFTER this call starts).
if [ "$timeout_ms" = "0" ]; then
  tail -n 0 -F "$ef"
  exit 0
fi
timeout_s=$(( (timeout_ms + 999) / 1000 ))
tail -n 0 -F "$ef" &
tp=$!
sleep "$timeout_s" &
sp=$!
wait "$sp"
kill "$tp" 2>/dev/null
echo "[dev-trees: no notice within ${timeout_ms}ms — catch up with: node scripts/aek/dev-trees.mjs inbox --agent $agent]"
exit 0
