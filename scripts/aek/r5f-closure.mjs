#!/usr/bin/env node
// r5f 普查：活面依赖闭包（BFS 全传递 workspace deps/devDeps），判每个 dsh 包是否在活面
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';

const ws = new URL('../..', import.meta.url).pathname; // aek repo root (script sits in aek/scripts/aek/)

// 收集所有 workspace 包：dir → { name, deps:Set }
const pkgs = new Map(); // name → { dir, deps:Set }
function walk(dir, depth) {
  if (depth > 6) return;
  let ents;
  try { ents = readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of ents) {
    if (!e.isDirectory() || e.name === 'node_modules' || e.name === 'lib' || e.name === 'dist') continue;
    const p = join(dir, e.name);
    const pj = join(p, 'package.json');
    if (existsSync(pj)) {
      try {
        const j = JSON.parse(readFileSync(pj, 'utf8'));
        if (j.name) {
          const deps = new Set([...Object.keys(j.dependencies || {}), ...Object.keys(j.devDependencies || {}), ...Object.keys(j.optionalDependencies || {})]);
          pkgs.set(j.name, { dir: p, deps });
        }
      } catch {}
    }
    walk(p, depth + 1);
  }
}
walk(join(ws, 'packages'), 0);
walk(join(ws, 'apps'), 0);
walk(join(ws, 'vendor'), 0);

// 活面根（真实入口）。apps/cli = coraek 按路径 spawn 的 harness runtime 后端（aek web 真身）。
const LIVE_ROOTS = [
  '@deepseek-ai/dsh-web-app',            // aek web = web-app bundle 本体
  '@deepseek-ai/dsh',                    // apps/cli = harness runtime 后端（coraek spawn）
  '@cheezmil/coraek',                    // aek / aeksm 宿主 CLI
  '@cheezmil/coraek-profile',            // aek web profile（apply 服务模型）
  '@cheezmil/aek-web',                   // SPA 本体
];

// BFS
const live = new Set();
const q = [...LIVE_ROOTS];
const seen = new Set(q);
while (q.length) {
  const n = q.shift();
  live.add(n);
  const p = pkgs.get(n);
  if (!p) continue;
  for (const d of p.deps) {
    if (pkgs.has(d) && !seen.has(d)) { seen.add(d); q.push(d); }
  }
}

// 报告：每个 dsh 包是否活面
const dshPacks = [...pkgs.entries()].filter(([n]) => n.startsWith('@deepseek-ai/dsh')).sort((a, b) => a[0].localeCompare(b[0]));
console.log(`活面根: ${LIVE_ROOTS.join(', ')}`);
console.log(`活面闭包大小: ${live.size} 包\n`);
console.log('=== dsh 家族包活面判定 ===');
for (const [name, { dir }] of dshPacks) {
  const rel = relative(ws, dir).split('/').slice(0, 2).join('/');
  const inLive = live.has(name);
  console.log(`${inLive ? 'LIVE ' : 'ORPH'} ${name.padEnd(40)} ${rel}`);
}
// 非 dsh 的活面成员也列一下（确认 vendor/cosmokit/cordis 在闭包）
console.log('\n=== 非 dsh 活面成员（vendor/cosmokit/cordis/aek）===');
for (const n of live) if (!n.startsWith('@deepseek-ai/dsh')) console.log('  ', n);
