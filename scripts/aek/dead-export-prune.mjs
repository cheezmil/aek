#!/usr/bin/env node
/**
 * dead-export-prune.mjs — 插件面死 export 符号级整理（零功能变化）
 *
 * 背景（01-02 死 export 普查轮，m00189 三条铁律裁定后）：
 *   整包删除面 = 0（cordis 支柱 / aek 全部插件 / prevent-agent-directly-seeing-key 都不能删）。
 *   唯一开着的项 = aek 插件包【内部】的「零消费者」顶层具名 export 做符号级整理：
 *     - DELETE：纯类型声明（type/interface）且本文件内 0 引用 → 整条删（无运行时，零功能变化）；
 *     - DELETE-VALUE：值声明（fn/class 无加载期行为；var 初始化式纯字面量）且本文件 0 引用 → 整条删（真死代码）；
 *     - SKIP-VALUE：var 初始化式有模块加载期行为（调用 / new / IIFE / 标识符读）→ 保留 export 原样不动（保副作用，零功能变化）；
 *     - STRIP-EXPORT：类型本文件内有引用（不能整删）→ 仅摘 `export ` 关键字（降模块私有，不触发 TS6133）；
 *     - PRUNE-SPEC：`export { … }` 列表摘除死项（列表全死则整条删）；
 *     - DELETE-EXPORT-NS：`export * as ns`（ns 死）整条删。
 *   摘 export 后 noUnusedLocals（TS6133）会报「声明未读」，故值符号一律整删或原样保留，不做「摘 export 留值」的中间态。
 *
 * 铁律（犯过错 #90）：protected 清单面（cordis 架构 AGENTS §2 保留清单 / aek 插件包本身 /
 * prevent-agent-directly-seeing-key）永不进入动作面——本脚本只动 8 个 aek 插件包内部的符号。
 *
 * 用法（默认 dry-run，只打印计划，零副作用）：
 *   node scripts/aek/dead-export-prune.mjs [--census /tmp/dead-export-census.json] [--yes]
 * 普查 JSON 缺失/过旧时先跑：node scripts/aek/dead-export-census.mjs --json > /tmp/dead-export-census.json
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import ts from 'typescript';

const ws = resolve(new URL('..', import.meta.url).pathname, '..'); // = aek 仓根（scripts/aek 两级上）
console.error(`[dead-export-prune] repo root = ${ws}`);
if (!existsSync(join(ws, 'tsconfig.base.json'))) { console.error('FATAL: 仓根校验失败（缺 tsconfig.base.json）'); process.exit(2); }

const args = process.argv.slice(2);
const yes = args.includes('--yes');
const ci = args.indexOf('--census');
const censusPath = ci >= 0 ? args[ci + 1] : '/tmp/dead-export-census.json';

// 目标面：只有 8 个 aek 插件包
const TARGET_PKGS = new Set([
  '@cheezmil/aek-skill-manager',
  '@cheezmil/aek-websearch',
  '@cheezmil/aek-ui-gallery',
  '@cheezmil/aek-quick-prompt',
  '@cheezmil/aek-prompt-manager',
  '@cheezmil/aekpuh',
  '@cheezmil/aek-translate',
  '@cheezmil/aek-icon-manager',
]);
// #90 防护：这些名字哪怕普查误报也绝不进入动作面
const PROTECTED = new Set(['@cheezmil/coraek', '@cheezmil/prevent-agent-directly-seeing-key', '@cheezmil/hotkeys']);

// #46/#58 教训：boot 期机械注册面（字符串注册表 / patch name 行 / 入口约定导出）对词面 import
// 扫描不可见。插件入口 `src/index.ts` 的 `inject`（required 服务注入）与 `apply`（插件应用钩子）
// 被 coraek/cordis boot 按约定读取，仓内「零 import」≠「死」——一律排除。
const BOOT_SURFACE_NAMES = new Set(['inject', 'apply']);
function isBootSurface(rel, name) {
  return BOOT_SURFACE_NAMES.has(name) && /(^|\/)src\/index\.ts$/.test(rel);
}

let census;
try { census = JSON.parse(readFileSync(censusPath, 'utf8')); }
catch (e) { console.error(`FATAL: 读普查 JSON 失败（${censusPath}）：${e.message}。先跑 node scripts/aek/dead-export-census.mjs --json > ${censusPath}`); process.exit(1); }
const items = census.items ?? [];
const dead = items.filter((r) => r.cls === 'DEAD' && TARGET_PKGS.has(r.pkgName));
if (dead.length === 0) { console.error('无目标面 DEAD 符号（普查过旧或已清完？）'); process.exit(0); }

const byFile = new Map(); // relPath -> Set<symbolName>
for (const r of dead) {
  if (PROTECTED.has(r.pkgName)) { console.error(`FATAL: protected 包 ${r.pkgName} 进入目标面（#90 违规）`); process.exit(2); }
  const rel = relative(ws, r.file);
  if (rel.startsWith('..')) { console.error(`FATAL: 普查条目越出仓根：${r.file}`); process.exit(2); }
  if (isBootSurface(rel, r.name)) { console.error(`[skip-boot-surface] ${rel}：${r.name}（boot 机械注册面，#46/#58 教训）`); continue; }
  const arr = byFile.get(rel) ?? new Set();
  arr.add(r.name);
  byFile.set(rel, arr);
}
console.error(`[dead-export-prune] ${dead.length} DEAD 符号 / ${byFile.size} 文件（8 插件包）`);

// ---- 辅助 ----
function declNames(st, file) {
  // 顶层具名声明 → 名字列表（变量语句多 declarator 也全列）
  if (ts.isVariableStatement(st)) return st.declarationList.declarations.map((d) => d.name).filter((n) => ts.isIdentifier(n)).map((n) => n.text);
  const n = st.name;
  if (n && ts.isIdentifier(n)) return [n.text];
  if (n && n.text !== undefined) return [n.getText(file)];
  return [];
}
function isTypeLike(st) {
  return ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st) || ts.isEnumDeclaration(st);
}

// 值声明删除安全性：初始化式是否「模块加载期零行为」
function isPureInitializer(init) {
  if (!init) return true; // 裸声明（let x;）
  switch (init.kind) {
    case ts.SyntaxKind.StringLiteral:
    case ts.SyntaxKind.NumericLiteral:
    case ts.SyntaxKind.NoSubstitutionTemplateLiteral:
    case ts.SyntaxKind.TemplateHead:
    case ts.SyntaxKind.TemplateTail:
    case ts.SyntaxKind.TrueKeyword:
    case ts.SyntaxKind.FalseKeyword:
    case ts.SyntaxKind.NullKeyword:
    case ts.SyntaxKind.UndefinedKeyword:
      return true;
    case ts.SyntaxKind.PrefixUnaryExpression:
      return isPureInitializer(init.operand);
    case ts.SyntaxKind.ParenthesizedExpression:
      return isPureInitializer(init.expression);
    case ts.SyntaxKind.FunctionExpression:
    case ts.SyntaxKind.ArrowFunction:
      return true; // 定义本身不执行
    case ts.SyntaxKind.ObjectLiteralExpression:
      return init.properties.every((p) => {
        if (ts.isShorthandPropertyAssignment(p)) return true; // 属性名=局部/参数，无加载期行为
        if (ts.isMethodDeclaration(p) || ts.isPropertySignature(p)) return true;
        const v = p.initializer ?? p.expression;
        return v ? isPureInitializer(v) : true;
      });
    case ts.SyntaxKind.ArrayLiteralExpression:
      return init.elements.every((e) => isPureInitializer(e));
    case ts.SyntaxKind.TemplateExpression:
      // TS6 AST：TemplateExpression 的 spans 字段名为 templateSpans
      return (init.templateSpans ?? []).every((s) => isPureInitializer(s.expression));
    default:
      // 调用 / new / 标识符读 / 属性访问（getter）等一律不纯
      return false;
  }
}
// class/enum 是否有加载期行为（static block 执行、decorator 调用）
function valueDeclLoadTimeBehavior(st) {
  if (ts.isClassDeclaration(st)) {
    if ((st.members ?? []).some((m) => m.kind === ts.SyntaxKind.StaticBlock)) return true;
    if ((st.decorators ?? []).length > 0) return true;
  }
  if (ts.isEnumDeclaration(st)) return false; // 死 enum 无消费者，删掉不影响行为
  return false;
}
function collectSpecNodes(file, out) {
  for (const st of file.statements) {
    if (!ts.isExportDeclaration(st) || !st.exportClause || !st.exportClause.entries) continue;
    for (const sp of st.exportClause.entries) {
      if (ts.isIdentifier(sp.name)) out.add(sp.name);
      if (sp.exported && ts.isIdentifier(sp.exported)) out.add(sp.exported);
      if (sp.propertyName && ts.isIdentifier(sp.propertyName)) out.add(sp.propertyName);
    }
  }
  return out;
}
function usageCount(file, name, declNode, specNodes) {
  let n = 0;
  const walk = (node) => {
    if (ts.isIdentifier(node) && node.text === name) {
      if (node === declNode) return; // 声明本体
      if (specNodes.has(node)) return; // export 列表条目
      n++;
    }
    ts.forEachChild(node, walk);
  };
  // 跳过声明本体子树（walk 里 node===declNode 直接 return，不递归其内部）
  walk(file);
  return n;
}
function setParents(node, parent) {
  ts.forEachChild(node, (c) => { c.parent = parent; setParents(c, node); });
}

// ---- 逐文件规划 ----
const plan = [];
for (const [rel, deadNames] of byFile) {
  const abs = join(ws, rel);
  if (!existsSync(abs)) { console.error(`[missing] ${rel}（普查条目指向不存在的文件，跳过）`); continue; }
  const text = readFileSync(abs, 'utf8');
  const ext = rel.slice(rel.lastIndexOf('.') + 1);
  const file = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, ext === 'js' || ext === 'mjs' ? ts.ScriptKind.JS : ts.ScriptKind.TS);
  setParents(file, null);

  const edits = []; // { start, end, kind, detail, replace }
  const usedStarts = new Set();

  for (const st of file.statements) {
    const names = declNames(st, file);
    const hits = names.filter((nm) => deadNames.has(nm));

    // 1) 具名声明带 export
    if (hits.length > 0 && (st.modifiers ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) {
      const m = st.modifiers.find((x) => x.kind === ts.SyntaxKind.ExportKeyword);
      // export default class/function/expr：普查按声明名误收的候选，default 导出是模块入口面，一律跳过
      {
        const following = file.text.slice(m.getStart(file) + 6);
        if (/^default\b/.test(following.trimStart())) { console.error(`[skip-default] ${rel}：${hits.join('/')}（export default，非 named export 面）`); continue; }
      }
      const specNodes = collectSpecNodes(file, new Set());
      const usedIn = (nm, self) => usageCount(file, nm, self, specNodes) > 0;

      if (isTypeLike(st)) {
        if (names.length === 1 && st.name && !usedIn(hits[0], st.name)) {
          edits.push({ start: st.pos, end: st.getEnd(), kind: 'DELETE', detail: hits[0], replace: '' });
        } else {
          // 类型本文件内有引用 → 不能整删；摘 export（仍在用 = 不触发 TS6133）
          edits.push({ start: m.getStart(file), end: m.getEnd() + 1, kind: 'STRIP-EXPORT', detail: hits.join('/'), replace: '' });
        }
        continue;
      }

      // fn / class / enum：定义本身无加载期行为（static block / decorator 除外）
      if (ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st) || ts.isEnumDeclaration(st)) {
        if (valueDeclLoadTimeBehavior(st)) { console.error(`[skip-value] ${rel}：${hits.join('/')}（class 有 static block/decorator 加载期行为，保留 export）`); continue; }
        if (st.name && hits.includes(st.name.text)) {
          if (usedIn(st.name.text, st.name)) {
            // 普查 DEAD 只统计 import 型消费；文件内直接引用不是消费 → 摘 export 零功能变化且不触发 TS6133
            edits.push({ start: m.getStart(file), end: m.getEnd() + 1, kind: 'STRIP-EXPORT', detail: st.name.text, replace: '' });
          } else {
            edits.push({ start: st.pos, end: st.getEnd(), kind: 'DELETE-VALUE', detail: st.name.text, replace: '' });
          }
        }
        continue;
      }

      if (ts.isVariableStatement(st)) {
        const decls = st.declarationList.declarations;
        // 分类：drop = 普查候选 && 文件内 0 引用 && 初始化式纯 → 真死代码可整删；rest = 其余（文件内被引用 / 初始化式不纯 / 非候选活名）
        const dropped = new Set();
        for (let i = 0; i < decls.length; i++) {
          const d = decls[i];
          if (!ts.isIdentifier(d.name) || !hits.includes(d.name.text)) continue;
          if (usedIn(d.name.text, d.name)) continue; // 文件内被引用 → 不能整删
          if (!isPureInitializer(d.initializer)) { console.error(`[skip-value] ${rel}：${d.name.text}（初始化式有模块加载期行为，保留 export）`); continue; }
          dropped.add(i);
        }
        if (dropped.size === 0) continue;
        const rest = decls.filter((_, i) => !dropped.has(i));
        if (rest.length === 0) {
          edits.push({ start: st.pos, end: st.getEnd(), kind: 'DELETE-VALUE', detail: decls.map((d) => d.name.text).join('/'), replace: '' });
        } else {
          // 摘除 drop 的 declarator（从后往前，含尾随逗号）
          const idxs = [...dropped].sort((a, b) => b - a);
          for (const i of idxs) {
            const d = decls[i];
            let start = d.pos, end = d.getEnd();
            if (i < decls.length - 1) {
              let j = end; const t = file.text;
              while (j < t.length && (t[j] === ' ' || t[j] === '\t')) j++;
              end = t[j] === ',' ? j + 1 : Math.max(end, j);
            }
            edits.push({ start, end, kind: 'DELETE-VALUE', detail: d.name.text, replace: '' });
          }
          // 语句级摘 export 关键字：仅当剩余 declarator 全是普查候选（import 消费者均为 0）；混有非候选活名必须保留 export
          if (rest.every((d) => hits.includes(d.name.text))) {
            edits.push({ start: m.getStart(file), end: m.getEnd() + 1, kind: 'STRIP-EXPORT', detail: rest.map((d) => d.name.text).join('/'), replace: '' });
          }
        }
        continue;
      }
      continue;
    }

    // 2) export { a, b }（本地 re-export）与 export { a } from './x'（re-export）
    if (ts.isExportDeclaration(st) && st.exportClause && Array.isArray(st.exportClause.entries)) {
      const keep = [], drop = [];
      for (const sp of st.exportClause.entries) {
        const exported = sp.exported ? sp.exported.text : sp.name.text;
        (deadNames.has(exported) ? drop : keep).push(sp);
      }
      if (drop.length === 0) continue;
      if (keep.length === 0) edits.push({ start: st.pos, end: st.getEnd(), kind: 'DELETE-EXPORT', detail: drop.map((s) => s.name.text).join(','), replace: '' });
      else {
        // 逐个摘除（含尾随逗号）；从后往前推区间避免错位
        const drops = [...drop].sort((a, b) => b.getStart(file) - a.getStart(file));
        for (const sp of drops) {
          let end = sp.getEnd();
          const t = file.text;
          // 尾随逗号（中间条目）
          let i = end; while (i < t.length && (t[i] === ' ' || t[i] === '\t')) i++;
          if (t[i] === ',') end = i + 1;
          edits.push({ start: sp.pos, end, kind: 'PRUNE-SPEC', detail: sp.name.text, replace: '' });
        }
      }
      continue;
    }

    // 3) export * as ns from './x'
    if (ts.isExportDeclaration(st) && st.asteriskToken) {
      const txt = file.text.slice(st.fullStart, st.getEnd());
      const mm = /^export\s+\*\s+as\s+([A-Za-z_$][\w$]*)/.exec(txt);
      if (mm && deadNames.has(mm[1])) edits.push({ start: st.pos, end: st.getEnd(), kind: 'DELETE-EXPORT-NS', detail: mm[1], replace: '' });
      continue; // 裸 export * 无法按符号判定，跳过
    }
  }

  if (edits.length === 0) continue;
  // 区间重叠检查（同一条目多个 PRUNE-SPEC 时已排序不重叠；声明类互斥）
  edits.sort((a, b) => a.start - b.start);
  let overlapped = false;
  for (let i = 1; i < edits.length; i++) if (edits[i].start < edits[i - 1].end) { console.error(`[overlap] ${rel}：区间重叠（${edits[i-1].kind}@${edits[i-1].start} vs ${edits[i].kind}@${edits[i].start}），整文件跳过`); overlapped = true; break; }
  if (overlapped) continue;

  let out = text;
  for (let i = edits.length - 1; i >= 0; i--) {
    const e = edits[i];
    out = out.slice(0, e.start) + e.replace + out.slice(e.end);
  }
  // 语法自检：产物必须可解析（不比原文多错）
  const outFile = ts.createSourceFile(rel, out, ts.ScriptTarget.Latest, false, ext === 'js' || ext === 'mjs' ? ts.ScriptKind.JS : ts.ScriptKind.TS);
  const outErrs = outFile.parseDiagnostics?.length ?? 0;
  const inErrs = file.parseDiagnostics?.length ?? 0;
  if (outErrs > inErrs) { console.error(`[syntax-guard] ${rel}：产物解析错 ${outErrs} > 原文 ${inErrs}，整文件回滚`); continue; }

  const acts = edits.map((e) => `${e.kind} ${e.detail ?? ''}`).join(' | ');
  plan.push({ rel, acts, out });
}

// ---- 输出/落地 ----
let nStrip = 0, nDel = 0, nPrune = 0, nNs = 0;
for (const p of plan) {
  for (const a of p.acts.split(' | ')) {
    if (a.startsWith('STRIP')) nStrip++;
    else if (a.startsWith('DELETE')) nDel++;
    else if (a.startsWith('PRUNE')) nPrune++;
    else if (a.startsWith('DELETE-EXPORT-NS')) nNs++;
  }
  if (yes) writeFileSync(join(ws, p.rel), p.out, 'utf8');
  console.log(`${yes ? 'APPLY ' : 'PLAN  '}${p.rel}  ${p.acts}`);
}
console.error(`\n[dead-export-prune] ${yes ? '已应用' : 'dry-run'}：STRIP ${nStrip} / DELETE ${nDel} / PRUNE-SPEC ${nPrune} / DELETE-NS ${nNs}（${plan.length} 文件）${yes ? '。落地后跑 typecheck + lint 四门。' : '。加 --yes 落地。'}`);
