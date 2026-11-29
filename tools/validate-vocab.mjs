#!/usr/bin/env node
/**
 * SWH01 詞彙表、定型文與卡牌標籤交叉驗證器
 *
 * 用法：
 *   node tools/validate-vocab.mjs            # 執行靜態與相容性檢查（串接至 npm run validate）
 *   node tools/validate-vocab.mjs --audit    # 額外輸出全值域覆蓋缺口與卡牌標籤交叉審計報告
 *   node tools/validate-vocab.mjs --preview  # 額外輸出每條定型文的實句合成預覽
 */

import fs from 'node:fs';
import path from 'node:path';

// 提供極簡記憶體 localStorage 替身，供匯入 dist 模組使用
const memStorage = new Map();
if (!globalThis.localStorage) {
  globalThis.localStorage = {
    getItem: (k) => (memStorage.has(k) ? memStorage.get(k) : null),
    setItem: (k, v) => memStorage.set(k, String(v)),
    removeItem: (k) => memStorage.delete(k),
    clear: () => memStorage.clear(),
    key: (i) => Array.from(memStorage.keys())[i] ?? null,
    get length() {
      return memStorage.size;
    }
  };
}

const { gameData, BODY_PART_ID_SET, HOTSPOT_TARGET_ID_SET, GARMENT_STYLES, GARMENT_STYLE_SET } = await import('../dist/dataLoader.js');
const { I18nManager } = await import('../dist/i18n.js');

const ROOT = process.cwd();
const args = new Set(process.argv.slice(2));
const showAudit = args.has('--audit');
const showPreview = args.has('--preview');

const errors = [];
const warnings = [];
const auditItems = [];

function addError(msg) {
  errors.push(msg);
}

function addWarning(msg) {
  warnings.push(msg);
}

function addAudit(section, msg) {
  auditItems.push({ section, msg });
}

function readJson(relPath) {
  const fullPath = path.join(ROOT, relPath);
  if (!fs.existsSync(fullPath)) {
    addError(`Missing file: ${relPath}`);
    return null;
  }
  try {
    return JSON.parse(fs.readFileSync(fullPath, 'utf8'));
  } catch (err) {
    addError(`Invalid JSON in ${relPath}: ${err.message}`);
    return null;
  }
}

const targetsData = readJson('data/vocab/targets.json');
const vocabData = readJson('data/vocab/default_vocab_zh-TW.json');
const templatesData = readJson('data/vocab/default_templates_zh-TW.json');
const actionCards = readJson('data/actions/actions.json') || [];
const itemCards = readJson('data/items/items.json') || [];

// 建立合法 target 註冊表
const validTargets = new Set();
if (targetsData && Array.isArray(targetsData.categories)) {
  for (const cat of targetsData.categories) {
    for (const item of cat.items || []) {
      if (item && item.id) validTargets.add(item.id);
    }
  }
}

// 取得欄位值域規格（Single Source of Truth: DataLoader.getConditionFieldMeta）
const fieldMetaList = gameData.getConditionFieldMeta();
const fieldMetaMap = new Map(fieldMetaList.map((m) => [m.field, m]));

// matchesVocabConditions 實際支援的白名單欄位與運算子
const SUPPORTED_FIELDS = new Set([
  'ageStage',
  'skinTone',
  'breastSize',
  'nippleAppearance',
  'labiaAppearance',
  'vaginaState',
  'hymenStage',
  'personalityZone',
  'personalityZoneX',
  'personalityZoneY',
  'bodyShapeZone',
  'awareness',
  'acceptance',
  'sourceForce',
  'phase',
  'costumeState',
  'sceneCharCount',
  'personalityX',
  'personalityY'
]);
const SUPPORTED_OPS = new Set(['=', '<=', '>=']);

// 1. 驗證 default_vocab.json 結構、詞性、target 與條件值域
const VALID_POS = ['noun', 'adjective', 'verb', 'adverb'];
const entriesByPos = vocabData?.entries || {};

for (const key of Object.keys(entriesByPos)) {
  if (!VALID_POS.includes(key)) {
    addError(`default_vocab.json contains unsupported POS key "${key}" (allowed: ${VALID_POS.join(', ')})`);
  }
}

for (const pos of VALID_POS) {
  const list = Array.isArray(entriesByPos[pos]) ? entriesByPos[pos] : [];
  list.forEach((entry, idx) => {
    const loc = `default_vocab.json entries.${pos}[${idx}]`;
    if (!entry || typeof entry.text !== 'string' || !entry.text.trim()) {
      addError(`${loc} missing non-empty "text"`);
      return;
    }
    const text = entry.text.trim();

    if (pos === 'adjective' && text.endsWith('的')) {
      addWarning(`${loc} ("${text}") ends with "的" — violates 去助詞化規範`);
    }
    if (pos === 'adverb' && text.endsWith('地')) {
      addWarning(`${loc} ("${text}") ends with "地" — violates 去助詞化規範`);
    }
    if (pos === 'verb' && /^(微微|輕輕|細微|劇烈|上下|產生)/.test(text)) {
      addWarning(`${loc} ("${text}") carries modifier/prefix — violates 詞性原子化規範`);
    }
    if (pos === 'noun' && Array.isArray(entry.targets) && entry.targets.includes('thigh') && text.startsWith('雙')) {
      addError(`${loc} ("${text}") on "thigh" must not be plural ("雙...")`);
    }

    const targets = Array.isArray(entry.targets) ? entry.targets : [];
    if (targets.length === 0) {
      addWarning(`${loc} ("${text}") has empty targets`);
    }
    for (const t of targets) {
      if (!validTargets.has(t)) {
        addWarning(`${loc} ("${text}") references target "${t}" not listed in targets.json`);
      }
    }

    // 檢查 conditions 合法性與值域
    const conds = Array.isArray(entry.conditions) ? entry.conditions : [];
    const perFieldConds = new Map();

    for (const cond of conds) {
      if (!cond || !cond.field) {
        addError(`${loc} ("${text}") has condition missing "field"`);
        continue;
      }
      if (!SUPPORTED_FIELDS.has(cond.field)) {
        addError(`${loc} ("${text}") uses unsupported condition field "${cond.field}"`);
        continue;
      }
      if (!SUPPORTED_OPS.has(cond.op)) {
        addError(`${loc} ("${text}") uses unsupported condition op "${cond.op}"`);
        continue;
      }

      const meta = fieldMetaMap.get(cond.field);
      if (meta && meta.type === 'enum') {
        if (cond.op !== '=') {
          addError(`${loc} ("${text}") enum condition ${cond.field} only supports op "=" (got "${cond.op}")`);
        }
        const allowedVals = new Set((meta.options || []).map((o) => String(o.value)));
        if (!allowedVals.has(String(cond.value))) {
          addError(`${loc} ("${text}") condition ${cond.field} = "${cond.value}" is not a valid option`);
        }
      } else if (meta && meta.type === 'int' && Array.isArray(meta.options)) {
        const nums = meta.options.map((o) => Number(o.value));
        const minVal = Math.min(...nums);
        const maxVal = Math.max(...nums);
        const val = Number(cond.value);
        if (Number.isNaN(val) || val < minVal || val > maxVal) {
          addError(
            `${loc} ("${text}") condition ${cond.field} ${cond.op} ${cond.value} is outside valid range [${minVal}, ${maxVal}]`
          );
        }
      }

      if (!perFieldConds.has(cond.field)) perFieldConds.set(cond.field, []);
      perFieldConds.get(cond.field).push(cond);
    }

    // 檢查同一欄位是否矛盾（例如 >= 3 與 <= 1，或 = 1 與 = 2）
    for (const [field, fConds] of perFieldConds.entries()) {
      const meta = fieldMetaMap.get(field);
      if (meta && meta.type === 'int' && Array.isArray(meta.options)) {
        const validMatch = meta.options.some((opt) =>
          fConds.every((c) => {
            const v = Number(opt.value);
            const expected = Number(c.value);
            if (c.op === '=') return v === expected;
            if (c.op === '<=') return v <= expected;
            if (c.op === '>=') return v >= expected;
            return false;
          })
        );
        if (!validMatch) {
          addError(
            `${loc} ("${text}") has contradictory conditions on "${field}": ${JSON.stringify(fConds)}`
          );
        }
      }
    }
  });
}

// 2. 驗證 default_templates.json 佔位符與詞庫相容性
const POS_SHORT_TO_FULL = {
  noun: 'noun',
  adj: 'adjective',
  verb: 'verb',
  adv: 'adverb'
};
const VALID_DATA_FIELDS = new Set([
  'charName',
  '角色名稱',
  'age',
  '年齡',
  'skinTone',
  '膚色',
  'topItem',
  '道具-上衣',
  'pantiesItem',
  '道具-內褲',
  'toyItem',
  '道具-玩具',
  'useMethod',
  '道具使用方式'
]);
const ENGINE_FALLBACK_TARGETS = new Map([
  ['noun:hymen', true],
  ['adjective:hymen', true],
  ['adverb:personality_emotion', true]
]);

function hasVocabForTarget(posFull, targetId) {
  const list = Array.isArray(entriesByPos[posFull]) ? entriesByPos[posFull] : [];
  if (list.some((e) => Array.isArray(e.targets) && e.targets.includes(targetId))) return true;
  if (posFull === 'noun' && BODY_PART_ID_SET.has(targetId)) return true;
  if (posFull === 'noun' && HOTSPOT_TARGET_ID_SET.has(targetId)) return true;
  if (ENGINE_FALLBACK_TARGETS.has(`${posFull}:${targetId}`)) return true;
  return false;
}

const templates = Array.isArray(templatesData?.templates) ? templatesData.templates : [];

// 準備 I18nManager 做實句合成測試
gameData.vocab = vocabData;
gameData.targets = targetsData;
gameData.templates = templates;
const i18n = new I18nManager();

const sampleStatsList = [
  {
    name: { 'zh-TW': '測試角色A' },
    skinTone: { 'zh-TW': '白皙' },
    age: 12,
    breastSize: 0,
    nippleAppearance: -1,
    labiaAppearance: 0,
    vaginaState: 0,
    hymen: 100,
    personality: [-0.5, -0.5]
  },
  {
    name: { 'zh-TW': '測試角色B' },
    skinTone: 2,
    age: 26,
    breastSize: 4,
    nippleAppearance: 3,
    labiaAppearance: 3,
    vaginaState: 4,
    hymen: 0,
    personality: [0.5, 0.5]
  }
];

const previewLines = [];

templates.forEach((tpl, idx) => {
  const loc = `default_templates.json templates[${idx}]`;
  const text = String(tpl?.text || '');
  if (!text.trim()) {
    addError(`${loc} has empty "text"`);
    return;
  }

  // 檢查尚未實作或誤寫的佔位符
  const rawBraces = text.matchAll(/\{([^}]+)\}/g);
  for (const m of rawBraces) {
    const inner = m[1].trim();
    if (inner === 'conj' || inner.startsWith('conj:')) {
      addError(`${loc} uses "{${inner}}" which is NOT YET IMPLEMENTED in dist/i18n.js`);
      continue;
    }
    if (/^(adjective|adverb):/i.test(inner)) {
      addError(`${loc} uses "{${inner}}" — use "{adj:...}" or "{adv:...}" instead`);
      continue;
    }

    const colonMatch = inner.match(/^(data|noun|adj|verb|adv):(.+)$/);
    if (colonMatch) {
      const kind = colonMatch[1];
      const ref = colonMatch[2].trim();
      if (kind === 'data') {
        if (!VALID_DATA_FIELDS.has(ref)) {
          addWarning(`${loc} references data field "{data:${ref}}" — verify resolveDataField() supports it`);
        }
      } else {
        const posFull = POS_SHORT_TO_FULL[kind];
        if (
          ref !== '$target' &&
          ref !== '指定部位' &&
          ref !== '$hotspot' &&
          ref !== '指定熱區' &&
          ref !== '$item_wear' &&
          ref !== '道具穿上' &&
          ref !== '$item_strip' &&
          ref !== '道具脫下'
        ) {
          if (!validTargets.has(ref)) {
            addWarning(`${loc} references target "${ref}" not listed in targets.json`);
          }
          if (!hasVocabForTarget(posFull, ref)) {
            addError(`${loc} requires {${kind}:${ref}}, but no matching ${posFull} entries exist in default_vocab.json`);
          }
        }
      }
    }
  }

  // 實句合成 Smoke Test
  const sampleTarget =
    (tpl.keywords || []).find((k) => BODY_PART_ID_SET.has(k)) || 'hair';
  const charDef = { id: 'char_test', name: { 'zh-TW': '小夜' } };
  const sampleScene = {
    hotspots: [
      { id: 'hs_flat', name: { 'zh-TW': '天蓬床' }, targetTypes: ['hotspot_flat', 'sleep', 'lewd'] },
      { id: 'hs_upright', name: { 'zh-TW': '古典油畫掛畫' }, targetTypes: ['hotspot_upright', 'social'] },
      { id: 'hs_load', name: { 'zh-TW': '雕花茶几' }, targetTypes: ['hotspot_load', 'meal', 'outing', 'wash'] }
    ]
  };
  const rendered = i18n.interpolateVocabTags(text, charDef, sampleStatsList[idx % 2], {
    targetBodyPart: sampleTarget,
    scene: sampleScene,
    item: {
      id: 'item_test_costume',
      itemType: 'costume',
      garmentStyle: 'button_front',
      name: { 'zh-TW': '測試服裝' }
    }
  });

  if (/\{[^}]+\}/.test(rendered)) {
    addError(`${loc} left unresolved placeholder after render: "${rendered}"`);
  }
  if (/的的|地地/.test(rendered)) {
    addError(`${loc} produced duplicate particle (的的/地地) after render: "${rendered}"`);
  }
  if (showPreview) {
    previewLines.push(`[${tpl.type || 'unknown'}] (${(tpl.keywords || []).join(', ')}) => ${rendered}`);
  }
});

// 性格 17 區重疊覆蓋檢查：確保通用與被注視語境每格至少 1 詞，且 [-1, 1] x [-1, 1] 平面無任何死角
const zoneDefs = gameData.getPersonalityZoneDefs();
const advList = Array.isArray(entriesByPos.adverb) ? entriesByPos.adverb : [];
for (const pTarget of ['personality_emotion', 'personality_exposed']) {
  for (const zone of zoneDefs) {
    const matched = advList.filter(
      (e) =>
        Array.isArray(e.targets) &&
        e.targets.includes(pTarget) &&
        i18n.matchesVocabConditions(e.conditions, { personality: zone.sample })
    );
    if (matched.length === 0) {
      addError(`adverb / "${pTarget}" has 0 entries covering zone "${zone.id}" (${zone.label})`);
    }
  }
}

for (let xi = -10; xi <= 10; xi++) {
  for (let yi = -10; yi <= 10; yi++) {
    const px = Number((xi / 10).toFixed(1));
    const py = Number((yi / 10).toFixed(1));
    const zones = i18n.getPersonalityZones([px, py]);
    if (zones.length === 0) {
      addError(`Personality coordinate [${px}, ${py}] does not match any personalityZone!`);
    }
  }
}

// 身材 9 宮格覆蓋檢查：確保每格至少 1 詞，且 (80~200cm, 10~90kg) 無死角
const bodyShapeDefs = gameData.getBodyShapeZoneDefs();
const adjList = Array.isArray(entriesByPos.adjective) ? entriesByPos.adjective : [];
for (const zone of bodyShapeDefs) {
  const matched = adjList.filter(
    (e) =>
      Array.isArray(e.targets) &&
      e.targets.includes('body_shape') &&
      i18n.matchesVocabConditions(e.conditions, {
        heightCm: zone.sampleHeightCm,
        weightKg: zone.sampleWeightKg
      })
  );
  if (matched.length === 0) {
    addError(`adjective / "body_shape" has 0 entries covering zone "${zone.id}" (${zone.label})`);
  }
}

// 3. 審計項目：全值域覆蓋矩陣 + 卡牌標籤交叉關聯
const FIELD_TO_TARGET = {
  skinTone: { pos: 'adjective', target: 'skin' },
  breastSize: { pos: 'adjective', target: 'chest' },
  nippleAppearance: { pos: 'adjective', target: 'nipple' },
  labiaAppearance: { pos: 'noun', target: 'labia_appearance' },
  vaginaState: { pos: 'adjective', target: 'vagina_state' },
  hymenStage: { pos: 'adjective', target: 'hymen' }
};

for (const [field, spec] of Object.entries(FIELD_TO_TARGET)) {
  const meta = fieldMetaMap.get(field);
  if (!meta || !Array.isArray(meta.options)) continue;
  const list = Array.isArray(entriesByPos[spec.pos]) ? entriesByPos[spec.pos] : [];

  for (const opt of meta.options) {
    const testStats = {
      age: 20,
      breastSize: 1,
      nippleAppearance: 1,
      labiaAppearance: 0,
      vaginaState: 0,
      hymen: 100,
      personality: [0, 0]
    };
    if (field === 'hymenStage') {
      // 反推對應 hymen 數值使 getHymenStageInt 命中 opt.value
      const stageToVal = { 0: 0, 1: 20, 2: 50, 3: 80, 4: 100 };
      testStats.hymen = stageToVal[opt.value] ?? 100;
    } else {
      testStats[field] = opt.value;
    }

    const matched = list.filter(
      (e) =>
        Array.isArray(e.targets) &&
        e.targets.includes(spec.target) &&
        i18n.matchesVocabConditions(e.conditions, testStats)
    );

    if (matched.length === 0) {
      addAudit(
        'GAP',
        `${spec.pos} / "${spec.target}" has 0 entries when ${field} = ${opt.value} (${opt.label})`
      );
    } else if (matched.length < 3) {
      addAudit(
        'LOW-VARIETY',
        `${spec.pos} / "${spec.target}" has only ${matched.length} entries when ${field} = ${opt.value} (${opt.label}) — recommend >= 3`
      );
    }
  }
}

for (const style of GARMENT_STYLES) {
  for (const suffix of ['wear', 'strip']) {
    const targetId = `style_${style.id}_${suffix}`;
    if (!hasVocabForTarget('verb', targetId)) {
      addError(`Garment style "${style.id}" is missing verb vocab for target "${targetId}"`);
    }
  }
}

for (const hsTarget of ['hotspot_flat', 'hotspot_upright', 'hotspot_load']) {
  if (!hasVocabForTarget('verb', hsTarget)) {
    addError(`Hotspot target "${hsTarget}" is missing verb vocab`);
  }
}

// 卡牌標籤交叉關聯審計
const VALID_ITEM_TYPES = new Set(['costume', 'decor', 'toy']);
for (const item of itemCards) {
  if (item.itemType === 'costume') {
    if (!item.garmentStyle) {
      addError(`Costume item "${item.id}" is missing garmentStyle`);
    } else if (!GARMENT_STYLE_SET.has(item.garmentStyle)) {
      addError(`Costume item "${item.id}" has unknown garmentStyle "${item.garmentStyle}"`);
    }
  }
}

const allActionBehaviorRefs = new Set();
for (const act of actionCards) {
  for (const itemType of act.allowedItemTypes || []) {
    if (!VALID_ITEM_TYPES.has(itemType)) {
      addError(`Action "${act.id}" allowedItemTypes contains unknown itemType "${itemType}"`);
    }
  }
  for (const tag of act.tags || []) allActionBehaviorRefs.add(tag);
  if (act.targetBodyPart) allActionBehaviorRefs.add(act.targetBodyPart);
}

const allTemplateKeywords = new Set();
for (const tpl of templates) {
  for (const kw of tpl.keywords || []) allTemplateKeywords.add(kw);
}

for (const act of actionCards) {
  if (act.targetBodyPart && !allTemplateKeywords.has(act.targetBodyPart)) {
    addAudit(
      'TEMPLATE-GAP',
      `Action "${act.id}" targetBodyPart "${act.targetBodyPart}" has no matching template keyword`
    );
  }
}

for (const kw of allTemplateKeywords) {
  if (!validTargets.has(kw) && !allActionBehaviorRefs.has(kw)) {
    addAudit(
      'TEMPLATE-ORPHAN',
      `Template keyword "${kw}" is not in targets.json or any action card`
    );
  }
}

// 輸出報告
console.log(
  `Validated vocab (${VALID_POS.reduce((sum, p) => sum + (entriesByPos[p]?.length || 0), 0)} entries) and ${templates.length} templates.`
);

if (showPreview && previewLines.length > 0) {
  console.log(`\nTemplate Render Previews (${previewLines.length}):`);
  for (const line of previewLines) console.log(`  ${line}`);
}

if (showAudit) {
  console.log(`\nAudit Findings (${auditItems.length}):`);
  if (auditItems.length === 0) {
    console.log('  (No coverage gaps or tag cross-reference issues found.)');
  } else {
    for (const item of auditItems) console.log(`  [${item.section}] ${item.msg}`);
  }
}

if (warnings.length > 0) {
  console.log(`\nWarnings (${warnings.length}):`);
  for (const w of warnings) console.log(`  [WARN] ${w}`);
}

if (errors.length > 0) {
  console.error(`\nErrors (${errors.length}):`);
  for (const e of errors) console.error(`  [ERR]  ${e}`);
  process.exit(1);
}

console.log('Vocab & template checks passed.');
