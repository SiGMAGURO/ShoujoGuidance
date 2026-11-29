#!/usr/bin/env node
/**
 * SWH01 專案結構與資料 ID 索引器
 * 目的：讓 AI 與開發者無需讀取整份大型檔案（如 editor.js、main.js、05_roadmap.md）
 * 或完整自訂文案，即可快速定位函式行號、資料 ID 與未完成任務。
 *
 * 用法：
 *   node tools/ai-index.mjs             # 輸出完整精簡摘要
 *   node tools/ai-index.mjs --code      # 僅輸出 dist/*.js 函式與型別索引
 *   node tools/ai-index.mjs --data      # 僅輸出 data/ ID 註冊表
 *   node tools/ai-index.mjs --roadmap   # 僅輸出 docs/05_roadmap.md 未完成項目
 *   node tools/ai-index.mjs --json      # 以 JSON 格式輸出
 */

import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const args = new Set(process.argv.slice(2));
const showAll = !args.has('--code') && !args.has('--data') && !args.has('--roadmap');
const asJson = args.has('--json');

function readJsonSafe(relPath) {
  const fullPath = path.join(ROOT, relPath);
  if (!fs.existsSync(fullPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(fullPath, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * 掃描 dist/*.js 中的 export 符號、class 方法與 @typedef
 */
function indexCode() {
  const distDir = path.join(ROOT, 'dist');
  if (!fs.existsSync(distDir)) return [];

  const files = fs
    .readdirSync(distDir)
    .filter((f) => f.endsWith('.js'))
    .sort();

  const controlKeywords = new Set([
    'if',
    'for',
    'while',
    'switch',
    'catch',
    'else',
    'return',
    'throw',
    'new',
    'await',
    'typeof',
    'function'
  ]);

  return files.map((file) => {
    const fullPath = path.join(distDir, file);
    const content = fs.readFileSync(fullPath, 'utf8');
    const lines = content.split(/\r?\n/);
    const sizeKb = Number((Buffer.byteLength(content, 'utf8') / 1024).toFixed(1));

    const exports = [];
    const typedefs = [];
    const classes = [];
    let currentClass = null;

    lines.forEach((line, idx) => {
      const lineNo = idx + 1;

      const tdMatch = line.match(/@typedef\s+\{[^}]+\}\s+([A-Za-z0-9_]+)/);
      if (tdMatch) {
        typedefs.push({ name: tdMatch[1], line: lineNo });
      }

      const classMatch = line.match(/^(?:export\s+)?class\s+([A-Za-z0-9_]+)/);
      if (classMatch) {
        currentClass = { name: classMatch[1], line: lineNo, methods: [] };
        classes.push(currentClass);
        return;
      }

      const exportMatch = line.match(/^export\s+(?:async\s+)?(?:function|const|let)\s+([A-Za-z0-9_]+)/);
      if (exportMatch) {
        exports.push({ name: exportMatch[1], line: lineNo });
        return;
      }

      if (currentClass && /^\s{2}(?:static\s+)?(?:async\s+)?([A-Za-z0-9_]+)\s*\([^)]*\)\s*\{/.test(line)) {
        const m = line.match(/^\s{2}(?:static\s+)?(?:async\s+)?([A-Za-z0-9_]+)\s*\(/);
        if (m && !controlKeywords.has(m[1])) {
          currentClass.methods.push({ name: m[1], line: lineNo });
        }
      }
    });

    return {
      file: `dist/${file}`,
      lines: lines.length,
      sizeKb,
      typedefs,
      exports,
      classes
    };
  });
}

/**
 * 僅索引 data/ 的 ID、結構與數量，不輸出實際劇情/詞彙文本
 */
function indexData() {
  const manifest = readJsonSafe('data/packs/manifest.json') || {};
  const scenes = (manifest.builtinScenes || []).map((rel) => {
    const data = readJsonSafe(rel);
    return {
      file: rel,
      id: data?.id || '(invalid)',
      connectedScenes: data?.connectedScenes || [],
      hotspotIds: (data?.hotspots || []).map((h) => h.id)
    };
  });

  const characters = (manifest.builtinCharacters || []).map((rel) => {
    const data = readJsonSafe(rel);
    return {
      file: rel,
      id: data?.id || '(invalid)'
    };
  });

  const actionCardsRaw = readJsonSafe(manifest.builtinActionCards || 'data/actions/actions.json');
  const actionCards = Array.isArray(actionCardsRaw)
    ? actionCardsRaw.map((c) => c.id)
    : Object.keys(actionCardsRaw || {});

  const itemCardsRaw = readJsonSafe(manifest.builtinItemCards || 'data/items/items.json');
  const itemCards = Array.isArray(itemCardsRaw)
    ? itemCardsRaw.map((c) => c.id)
    : Object.keys(itemCardsRaw || {});

  const achievementsRaw = readJsonSafe(
    manifest.builtinAchievements || 'data/achievements/default_achievements.json'
  );
  const achievements = Array.isArray(achievementsRaw)
    ? achievementsRaw.map((a) => a.id)
    : Object.keys(achievementsRaw || {});

  const targetsRaw = readJsonSafe(manifest.builtinTargets || 'data/vocab/targets.json');
  const targetCategories = (targetsRaw?.categories || []).map((cat) => ({
    id: cat.id,
    count: (cat.items || []).length,
    itemIds: (cat.items || []).map((it) => it.id)
  }));

  const vocabRaw = readJsonSafe(manifest.builtinVocab || 'data/vocab/default_vocab_zh-TW.json');
  const vocabStats = {
    events: Object.keys(vocabRaw?.events || {}).length,
    bodyparts: Object.keys(vocabRaw?.bodyparts || {}).length,
    entries: {
      noun: (vocabRaw?.entries?.noun || []).length,
      adjective: (vocabRaw?.entries?.adjective || []).length,
      verb: (vocabRaw?.entries?.verb || []).length,
      adverb: (vocabRaw?.entries?.adverb || []).length
    }
  };

  const zhTw = readJsonSafe('data/i18n/zh-TW.json') || {};
  const i18nNamespaces = Object.fromEntries(
    Object.entries(zhTw).map(([ns, val]) => [
      ns,
      val && typeof val === 'object' ? Object.keys(val).length : 1
    ])
  );

  return {
    scenes,
    characters,
    actionCards,
    itemCards,
    achievements,
    targetCategories,
    vocabStats,
    i18nNamespaces
  };
}

/**
 * 擷取 05_roadmap.md 的完成統計與未完成項目
 */
function indexRoadmap() {
  const relPath = 'docs/05_roadmap.md';
  const fullPath = path.join(ROOT, relPath);
  if (!fs.existsSync(fullPath)) return null;

  const lines = fs.readFileSync(fullPath, 'utf8').split(/\r?\n/);
  const counts = { done: 0, inProgress: 0, todo: 0, question: 0 };
  const pending = [];
  let currentHeading = '';

  lines.forEach((line, idx) => {
    const headingMatch = line.match(/^(#{1,3})\s+(.+)/);
    if (headingMatch) {
      currentHeading = headingMatch[2].trim();
      return;
    }
    const taskMatch = line.match(/^\s*[-*]\s+\[([ x/?])\]\s+(.+)/i);
    if (!taskMatch) return;

    const mark = taskMatch[1].toLowerCase();
    const text = taskMatch[2].trim();
    if (mark === 'x') counts.done++;
    else if (mark === '/') {
      counts.inProgress++;
      pending.push({ status: '/', line: idx + 1, section: currentHeading, text });
    } else if (mark === '?') {
      counts.question++;
      pending.push({ status: '?', line: idx + 1, section: currentHeading, text });
    } else {
      counts.todo++;
      pending.push({ status: ' ', line: idx + 1, section: currentHeading, text });
    }
  });

  const total = counts.done + counts.inProgress + counts.todo + counts.question;
  return {
    file: relPath,
    totalLines: lines.length,
    counts,
    completionRate: total > 0 ? `${((counts.done / total) * 100).toFixed(1)}%` : '0%',
    pending
  };
}

const result = {};
if (showAll || args.has('--code')) result.code = indexCode();
if (showAll || args.has('--data')) result.data = indexData();
if (showAll || args.has('--roadmap')) result.roadmap = indexRoadmap();

if (asJson) {
  console.log(JSON.stringify(result, null, 2));
  process.exit(0);
}

if (result.code) {
  console.log('=== CODE INDEX (dist/*.js) ===');
  for (const f of result.code) {
    console.log(`\n${f.file} (${f.lines} lines, ${f.sizeKb} KB)`);
    if (f.typedefs.length > 0) {
      console.log(`  @typedef (${f.typedefs.length}): ${f.typedefs.map((t) => `${t.name}@L${t.line}`).join(', ')}`);
    }
    if (f.exports.length > 0) {
      console.log(`  exports: ${f.exports.map((e) => `${e.name}@L${e.line}`).join(', ')}`);
    }
    for (const c of f.classes) {
      console.log(`  class ${c.name}@L${c.line}:`);
      const methodStr = c.methods.map((m) => `${m.name}@L${m.line}`).join(', ');
      console.log(`    methods (${c.methods.length}): ${methodStr || '(none)'}`);
    }
  }
}

if (result.data) {
  const d = result.data;
  console.log('\n=== DATA REGISTRY (data/) ===');
  console.log(`Scenes (${d.scenes.length}):`);
  for (const s of d.scenes) {
    console.log(`  - ${s.id} (${s.file}) -> links: [${s.connectedScenes.join(', ')}], hotspots: [${s.hotspotIds.join(', ')}]`);
  }
  console.log(`Characters (${d.characters.length}): ${d.characters.map((c) => c.id).join(', ')}`);
  console.log(`ActionCards (${d.actionCards.length}): ${d.actionCards.join(', ')}`);
  console.log(`ItemCards (${d.itemCards.length}): ${d.itemCards.join(', ')}`);
  console.log(`Achievements (${d.achievements.length}): ${d.achievements.join(', ')}`);
  console.log(
    `Targets: ${d.targetCategories.map((c) => `${c.id}(${c.count})`).join(', ')}`
  );
  console.log(
    `Vocab: events=${d.vocabStats.events}, bodyparts=${d.vocabStats.bodyparts}, entries=${JSON.stringify(d.vocabStats.entries)}`
  );
  console.log(`i18n namespaces (zh-TW): ${JSON.stringify(d.i18nNamespaces)}`);
}

if (result.roadmap) {
  const r = result.roadmap;
  console.log(`\n=== ROADMAP PENDING (${r.file}, ${r.totalLines} lines) ===`);
  console.log(
    `Progress: ${r.completionRate} (done=${r.counts.done}, inProgress=${r.counts.inProgress}, todo=${r.counts.todo}, question=${r.counts.question})`
  );
  for (const p of r.pending) {
    console.log(`  [${p.status}] L${p.line} (${p.section}): ${p.text}`);
  }
}
