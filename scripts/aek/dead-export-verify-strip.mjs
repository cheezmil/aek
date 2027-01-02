#!/usr/bin/env node
// 核对：diff 中「摘 export 但保留声明」的语句，其保留的 declarator 必须全是普查 DEAD 候选
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const diff = execSync('git diff -U0 -- packages/aek/coraek-plugins/', { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const census = JSON.parse(readFileSync('/tmp/dead-export-census.json', 'utf8'));
// 普查候选名（按文件分组，DEAD/INT-ONLY 都算——摘 export 面对的是所有「零外部消费者」候选）
const byFile = new Map();
const prefix = root + '/';
for (const it of census.items) {
  if (it.cls !== 'DEAD') continue; // 只有零消费者候选允许被摘 export；INT-ONLY/LIVE/EXT* 保留名出现即红旗
  const rel = it.file.startsWith(prefix) ? it.file.slice(prefix.length) : it.file;
  if (!byFile.has(rel)) byFile.set(rel, new Set());
  byFile.get(rel).add(it.name);
}

// 按文件切分 diff（split 后块内首行形态为 `a/<path> b/<path>`）
const fileRe = /^a\/(.+?) b\/.+/m;
const blocks = diff.split(/^diff --git /m).slice(1);
let stripKept = 0, pairs = 0, suspects = [];
for (const b of blocks) {
  const m = b.match(fileRe);
  if (!m) continue;
  const rel = m[1];
  const lines = b.split('\n');
  // 找配对：-export X 行 紧跟的 + 行（同 statement 摘要后保留）
  for (let i = 0; i < lines.length; i++) {
    const neg = lines[i].startsWith('-') && lines[i] !== '---';
    const pos = lines[i + 1]?.startsWith('+') && lines[i + 1] !== '+++';
    if (!neg || !pos) continue;
    const oldL = lines[i].slice(1), newL = lines[i + 1].slice(1);
    // 只关心摘 export（旧行 export 开头，新行同类声明但无 export）
    if (!/^export /.test(oldL.trim()) || newL.trim().startsWith('export')) continue;
    pairs++;
    // 抽新行的顶层声明名（const/let/var declarator、function/class/type/interface 名）
    const t = newL.trim();
    const names = [];
    const m2 = t.match(/^(?:declare\s+|abstract\s+|readonly\s+|declare\s+readonly\s+)*(?:const|let|var)\s+(.+?)(;|=|,|\{)?/);
    if (m2) {
      for (const part of m2[1].split(',')) {
        const id = part.trim().match(/^[A-Za-z_$][\w$]*/);
        if (id) names.push(id[0]);
      }
    } else {
      const m3 = t.match(/^(?:function|class|type|interface|enum)\s+([A-Za-z_$][\w$]*)/);
      if (m3) names.push(m3[1]);
    }
    if (names.length === 0) continue;
    stripKept++;
    const cands = byFile.get(rel);
    for (const n of names) {
      if (cands && cands.has(n)) continue; // 是普查候选 → OK
      // 可能不在普查 JSON（普查只收 8 包内符号）或文件路径形态不同 → 收集人工核
      suspects.push({ rel, name: n, old: oldL.trim().slice(0, 90), cands: cands ? [...cands].slice(0, 8) : null });
    }
  }
}
console.log(`摘export保留声明的配对 = ${pairs}，含可解析名的 = ${stripKept}`);
if (suspects.length === 0) console.log('✅ 所有保留 declarator 均为普查候选（零消费者），无活名误摘');
else { console.log(`⚠️ ${suspects.length} 个疑似非候选名：`); for (const s of suspects.slice(0, 20)) console.log(JSON.stringify(s)); }
