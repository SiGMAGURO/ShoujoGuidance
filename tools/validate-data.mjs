#!/usr/bin/env node
/**
 * SWH01 資料完整性與靜態規範驗證器
 * 檢查項目：
 * 1. data/ 目錄下所有 JSON 語法合法性
 * 2. data/packs/manifest.json 指向檔案存在性
 * 3. 場景 connectedScenes 參照完整性與 ID 重複檢查
 * 4. i18n zh-TW.json 葉節點非空檢查 & dist/*.js 中靜態 i18n.t() 鍵值存在性
 * 5. dist/*.js 相對 ES Module import 路徑存在性
 */

import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const errors = [];
const warnings = [];

function addError(msg) {
  errors.push(msg);
}

function addWarning(msg) {
  warnings.push(msg);
}

function walkFiles(dir, extFilter) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, extFilter));
    } else if (!extFilter || entry.name.endsWith(extFilter)) {
      results.push(full);
    }
  }
  return results.sort();
}

function readJsonChecked(relPath) {
  const full = path.join(ROOT, relPath);
  if (!fs.existsSync(full)) {
    addError(`Missing file: ${relPath}`);
    return null;
  }
  try {
    return JSON.parse(fs.readFileSync(full, 'utf8'));
  } catch (err) {
    addError(`Invalid JSON in ${relPath}: ${err.message}`);
    return null;
  }
}

// 1. 驗證 data/ 下所有 JSON 語法
const jsonFiles = walkFiles(path.join(ROOT, 'data'), '.json');
for (const abs of jsonFiles) {
  const rel = path.relative(ROOT, abs);
  readJsonChecked(rel);
}

// 2. 驗證 manifest.json 與各類別資料
const manifest = readJsonChecked('data/packs/manifest.json');
const sceneMap = new Map();

if (manifest) {
  const sceneFiles = Array.isArray(manifest.builtinScenes) ? manifest.builtinScenes : [];
  for (const rel of sceneFiles) {
    const scene = readJsonChecked(rel);
    if (!scene) continue;
    if (!scene.id) {
      addError(`Scene missing "id": ${rel}`);
      continue;
    }
    if (sceneMap.has(scene.id)) {
      addError(`Duplicate scene id "${scene.id}" in ${rel}`);
    }
    sceneMap.set(scene.id, { rel, scene });
  }

  // 驗證場景連結
  for (const [id, { rel, scene }] of sceneMap.entries()) {
    for (const targetId of scene.connectedScenes || []) {
      if (!sceneMap.has(targetId)) {
        addError(`Scene "${id}" (${rel}) references unknown connectedScene "${targetId}"`);
      }
    }
  }

  const charFiles = Array.isArray(manifest.builtinCharacters) ? manifest.builtinCharacters : [];
  const charIds = new Set();
  for (const rel of charFiles) {
    const char = readJsonChecked(rel);
    if (!char) continue;
    if (!char.id) {
      addError(`Character missing "id": ${rel}`);
      continue;
    }
    if (charIds.has(char.id)) {
      addError(`Duplicate character id "${char.id}" in ${rel}`);
    }
    charIds.add(char.id);
  }

  const singleKeys = [
    'builtinActionCards',
    'builtinItemCards',
    'builtinAchievements',
    'builtinVocab',
    'builtinTargets',
    'builtinTemplates'
  ];
  for (const key of singleKeys) {
    if (manifest[key]) {
      readJsonChecked(manifest[key]);
    } else {
      addWarning(`manifest.json missing key "${key}"`);
    }
  }
}

// 3. 驗證 i18n zh-TW.json 與 dist/*.js 中的靜態 i18n.t('...') 呼叫
const zhTw = readJsonChecked('data/i18n/zh-TW.json');

function lookupPath(obj, dotPath) {
  let cur = obj;
  for (const part of dotPath.split('.')) {
    if (!cur || typeof cur !== 'object' || !(part in cur)) return undefined;
    cur = cur[part];
  }
  return cur;
}

function checkEmptyLeaves(obj, prefix = '') {
  if (!obj || typeof obj !== 'object') return;
  for (const [k, v] of Object.entries(obj)) {
    const nextKey = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'string') {
      if (v.trim().length === 0) {
        addError(`zh-TW.json has empty translation for "${nextKey}"`);
      }
    } else if (v && typeof v === 'object' && !Array.isArray(v)) {
      checkEmptyLeaves(v, nextKey);
    }
  }
}

if (zhTw) {
  checkEmptyLeaves(zhTw);
}

// 4. 掃描 dist/*.js 的靜態 import 與 i18n.t()
const jsFiles = walkFiles(path.join(ROOT, 'dist'), '.js');
for (const abs of jsFiles) {
  const rel = path.relative(ROOT, abs);
  const content = fs.readFileSync(abs, 'utf8');
  const lines = content.split(/\r?\n/);

  lines.forEach((line, idx) => {
    const lineNo = idx + 1;

    // 檢查相對 ES Module import
    const importMatch = line.match(/^\s*import\s+.*?\s+from\s+['"](\.[^'"]+)['"]/);
    if (importMatch) {
      const targetAbs = path.resolve(path.dirname(abs), importMatch[1]);
      if (!fs.existsSync(targetAbs)) {
        addError(`${rel}:${lineNo} imports missing module "${importMatch[1]}"`);
      }
    }

    // 檢查靜態 i18n.t('...')（跳過含模板插值或動態前綴）
    if (zhTw) {
      const tMatches = line.matchAll(/\bi18n\.t\(\s*['"]([a-zA-Z0-9_.-]+)['"]/g);
      for (const m of tMatches) {
        const keyPath = m[1];
        if (keyPath.endsWith('.')) continue;
        const val = lookupPath(zhTw, keyPath);
        if (typeof val !== 'string') {
          addError(`${rel}:${lineNo} references missing zh-TW i18n key "${keyPath}"`);
        }
      }
    }
  });
}

// 輸出結果
console.log(
  `Validated ${jsonFiles.length} JSON files and ${jsFiles.length} JS modules.`
);

if (warnings.length > 0) {
  console.log(`\nWarnings (${warnings.length}):`);
  for (const w of warnings) console.log(`  [WARN] ${w}`);
}

if (errors.length > 0) {
  console.error(`\nErrors (${errors.length}):`);
  for (const e of errors) console.error(`  [ERR]  ${e}`);
  process.exit(1);
}

console.log('All data & static checks passed.');
