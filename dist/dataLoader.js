import { StorageManager } from './storage.js';

export const BODY_PART_IDS = [
  'hair',
  'neck',
  'mouth',
  'chest',
  'nipple',
  'waist',
  'hips',
  'vagina',
  'penis',
  'anus',
  'thigh',
  'foot'
];

export const BODY_PART_ID_SET = new Set(BODY_PART_IDS);

export const HOTSPOT_TARGET_IDS = [
  'hotspot_flat',
  'hotspot_upright',
  'hotspot_load'
];

export const HOTSPOT_TARGET_ID_SET = new Set(HOTSPOT_TARGET_IDS);

export const EVENT_IDS = [
  'sleep',
  'meal',
  'wash',
  'outing',
  'social',
  'lewd'
];

export const EVENT_ID_SET = new Set(EVENT_IDS);

export const DERIVED_CHAR_STAT_KEYS = [
  'eventWeights',
  'bodyParts',
  'availableActions',
  'dominanceLevel',
  'actionLevel',
  'hymen',
  'vaginaState',
  'awareness',
  'awarenessRate',
  'acceptance',
  'interveneCount',
  'orgasmCount',
  'vaginalCumCount',
  'analCumCount'
];

const CHAR_BODY_PART_IDS = BODY_PART_IDS.filter((id) => id !== 'penis');

export const ACTION_CATEGORIES = ['daily', 'lewd', 'mystic'];

const LEGACY_ACTION_CATEGORY_MAP = {
  observe: 'daily',
  guide: 'daily',
  environment: 'daily',
  intimate: 'lewd',
  command: 'mystic'
};

export function normalizeActionType(rawType) {
  const s = String(rawType || 'daily').trim();
  if (ACTION_CATEGORIES.includes(s)) return s;
  return LEGACY_ACTION_CATEGORY_MAP[s] || 'daily';
}

export const normalizeActionCategory = normalizeActionType;

function cleanPartLevelMap(rawMap) {
  /** @type {Record<string, number>} */
  const out = {};
  if (!rawMap || typeof rawMap !== 'object') return out;
  for (const [k, v] of Object.entries(rawMap)) {
    const bpId = LEGACY_BODYPART_MAP[k] || k;
    if (!BODY_PART_ID_SET.has(bpId)) continue;
    const lv = Math.max(0, Math.min(4, Math.round(Number(v) || 0)));
    if (lv > 0) out[bpId] = lv;
  }
  return out;
}

export function normalizeActionCard(card) {
  if (!card || typeof card !== 'object') return card;
  card.actionType = normalizeActionType(card.actionType || card.category);
  const clampLv = (v) => Math.max(0, Math.min(4, Math.round(Number(v) || 0)));
  /** @type {Record<string, [number, number]>} */
  const bpMap = {};

  if (card.bodyParts && typeof card.bodyParts === 'object' && !Array.isArray(card.bodyParts)) {
    for (const [k, pair] of Object.entries(card.bodyParts)) {
      const bpId = LEGACY_BODYPART_MAP[k] || k;
      if (!BODY_PART_ID_SET.has(bpId)) continue;
      const wLv = Array.isArray(pair) ? clampLv(pair[0]) : clampLv(pair);
      const sLv = Array.isArray(pair) ? clampLv(pair[1]) : 0;
      if (wLv > 0 || sLv > 0) bpMap[bpId] = [wLv, sLv];
    }
  }

  const legacyW = cleanPartLevelMap(card.bodyPartWeights);
  const legacyS = cleanPartLevelMap(card.bodyPartSens);
  for (const [bpId, wLv] of Object.entries(legacyW)) {
    const prev = bpMap[bpId] || [0, 0];
    bpMap[bpId] = [prev[0] || wLv, prev[1]];
  }
  for (const [bpId, sLv] of Object.entries(legacyS)) {
    const prev = bpMap[bpId] || [0, 0];
    bpMap[bpId] = [prev[0], prev[1] || sLv];
  }

  if (card.targetBodyPart) {
    const legacyBp = LEGACY_BODYPART_MAP[card.targetBodyPart] || card.targetBodyPart;
    if (BODY_PART_ID_SET.has(legacyBp) && Object.keys(bpMap).length === 0) {
      bpMap[legacyBp] = [2, 2];
    }
    delete card.targetBodyPart;
  }

  delete card.category;
  delete card.rarity;
  delete card.targetType;
  delete card.phaseCost;
  delete card.phaseWeights;
  delete card.itemSlots;
  delete card.allowedItemTypes;
  delete card.allowedItemTags;
  delete card.tags;
  delete card.bodyPartWeights;
  delete card.bodyPartSens;
  if (Object.keys(bpMap).length > 0) card.bodyParts = bpMap;
  else delete card.bodyParts;

  const rawKeywords = Array.isArray(card.keywords)
    ? Array.from(new Set(card.keywords.map((k) => String(k).trim()).filter(Boolean)))
    : [];
  const nextConds = Array.isArray(card.conditions)
    ? card.conditions
      .filter((c) => c && typeof c.field === 'string' && c.field.trim() && ['=', '<=', '>='].includes(c.op))
      .map((c) => ({ field: c.field.trim(), op: c.op, value: c.value }))
    : [];
  card.keywords = rawKeywords.filter((k) => {
    if (k.startsWith('costume_')) {
      if (!nextConds.some((c) => c.field === 'costumeState' && c.value === k)) {
        nextConds.push({ field: 'costumeState', op: '=', value: k });
      }
      return false;
    }
    return true;
  });
  if (nextConds.length > 0) card.conditions = nextConds;
  else delete card.conditions;
  const nextItemWhitelist = Array.isArray(card.itemWhitelist)
    ? Array.from(new Set(card.itemWhitelist.map((id) => String(id).trim()).filter(Boolean)))
    : [];
  if (nextItemWhitelist.length > 0) card.itemWhitelist = nextItemWhitelist;
  else delete card.itemWhitelist;
  if (card.spawnWeight !== undefined && card.spawnWeight !== null) {
    const sw = Number(card.spawnWeight);
    if (Number.isFinite(sw) && sw > 0 && sw !== 1) card.spawnWeight = Number(sw.toFixed(2));
    else delete card.spawnWeight;
  }
  card.parentActions = Array.isArray(card.parentActions)
    ? Array.from(new Set(card.parentActions.map((p) => String(p).trim()).filter(Boolean)))
    : ['root'];
  if (Array.isArray(card.templates)) {
    card.templates = card.templates
      .filter((t) => Array.isArray(t) && t[0])
      .map((t) => [
        String(t[0]).trim(),
        Number(Math.max(0, Math.min(10, Number(t[1] ?? 1.0))).toFixed(1))
      ]);
  } else {
    card.templates = [];
  }
  const nextCostumeChanges = {};
  if (card.costumeChanges && typeof card.costumeChanges === 'object' && !Array.isArray(card.costumeChanges)) {
    for (const slot of ['top', 'bottom', 'bra', 'panties']) {
      const mode = card.costumeChanges[slot];
      if (mode === 'wear' || mode === 'strip') {
        nextCostumeChanges[slot] = mode;
      }
    }
  }
  if (Object.keys(nextCostumeChanges).length > 0) card.costumeChanges = nextCostumeChanges;
  else delete card.costumeChanges;
  return card;
}

const PLACEABLE_HOTSPOT_TYPES = new Set(['hotspot_load', 'hotspot_flat', 'hotspot_upright']);

function clampVec2Delta(v) {
  if (!Array.isArray(v) || v.length < 2) return [0, 0];
  const x = Number(v[0]);
  const y = Number(v[1]);
  return [
    Number((Number.isFinite(x) ? Math.min(1, Math.max(-1, x)) : 0).toFixed(2)),
    Number((Number.isFinite(y) ? Math.min(1, Math.max(-1, y)) : 0).toFixed(2))
  ];
}

/**
 * 正規化道具卡資料（確保 toy/decor 的稀有度、價格、熱區類型與擺設專屬欄位完整）
 * @param {any} item
 */
export function normalizeItemCard(item) {
  if (!item || typeof item !== 'object') return item;
  const isToy = item.itemType === 'toy';
  const isDecor = item.itemType === 'decor';

  if (isToy) {
    const rawRod = Number(item.rodSize);
    item.rodSize = Number((Number.isFinite(rawRod) ? Math.min(5, Math.max(1, rawRod)) : 1).toFixed(1));
    const rawStim = Number(item.stimulationWeight);
    item.stimulationWeight = Number((Number.isFinite(rawStim) ? Math.min(10, Math.max(0, rawStim)) : 0).toFixed(1));
  } else {
    delete item.rodSize;
    delete item.stimulationWeight;
  }

  if (isToy || isDecor) {
    const rawRarity = Number(item.rarity);
    item.rarity = Number.isFinite(rawRarity) ? Math.min(3, Math.max(0, Math.round(rawRarity))) : 0;
    const rawPrice = Number(item.price);
    item.price = Number.isFinite(rawPrice) ? Math.max(1, Math.round(rawPrice)) : 1;
    item.allowedHotspotTypes = Array.isArray(item.allowedHotspotTypes)
      ? Array.from(new Set(item.allowedHotspotTypes.filter((t) => PLACEABLE_HOTSPOT_TYPES.has(t))))
      : [];
  } else {
    delete item.rarity;
    delete item.price;
    delete item.allowedHotspotTypes;
  }

  if (isDecor) {
    item.scope = item.scope === 'scene' ? 'scene' : 'hotspot';
    const rawTrig = Number(item.triggerCount);
    item.triggerCount = Number.isFinite(rawTrig) ? Math.max(0, Math.round(rawTrig)) : 1;
    const rawDur = Number(item.durationPhases);
    item.durationPhases = Number.isFinite(rawDur) ? Math.max(0, Math.round(rawDur)) : 1;
    const td = item.traitDelta && typeof item.traitDelta === 'object' ? item.traitDelta : {};
    item.traitDelta = {
      personality: clampVec2Delta(td.personality),
      lifestyle: clampVec2Delta(td.lifestyle),
      libido: clampVec2Delta(td.libido)
    };
    const numOr0 = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
    item.expDeltaFlat = Math.round(numOr0(item.expDeltaFlat));
    item.expDeltaPct = Math.round(numOr0(item.expDeltaPct));
    item.awarenessDeltaFlat = Math.round(numOr0(item.awarenessDeltaFlat));
    item.awarenessDeltaPct = Math.round(numOr0(item.awarenessDeltaPct));
    item.actionList = Array.isArray(item.actionList)
      ? item.actionList
        .filter((e) => Array.isArray(e) && e[0])
        .map((e) => [String(e[0]), Number(Math.min(10, Math.max(0.1, Number(e[1] ?? 1))).toFixed(1))])
      : [];
  } else if (isToy) {
    item.scope = 'hotspot';
    delete item.triggerCount;
    delete item.durationPhases;
    delete item.traitDelta;
    delete item.expDeltaFlat;
    delete item.expDeltaPct;
    delete item.awarenessDeltaFlat;
    delete item.awarenessDeltaPct;
    delete item.actionList;
  } else {
    delete item.scope;
    delete item.triggerCount;
    delete item.durationPhases;
    delete item.traitDelta;
    delete item.expDeltaFlat;
    delete item.expDeltaPct;
    delete item.awarenessDeltaFlat;
    delete item.awarenessDeltaPct;
    delete item.actionList;
  }
  return item;
}

/**
 * 將 usedActions 條目正規化為 5 元組：[actId, useCount, interveneCount, orgasmCount, cumCount]
 * @param {any} tuple
 * @param {Map<string, any> | null} [actionCardsMap]
 * @returns {[string, number, number, number, number]}
 */
export function normalizeUsedActionTuple(tuple, actionCardsMap = null) {
  if (!Array.isArray(tuple) || !tuple[0]) return ['', 0, 0, 0, 0];
  const actId = String(tuple[0]).trim();
  const useCount = Math.max(0, Math.round(Number(tuple[1] ?? 0)));
  const interveneCount = Math.max(0, Math.round(Number(tuple[2] ?? 0)));
  let orgasmCount = Math.max(0, Math.round(Number(tuple[3] ?? 0)));
  let cumCount = Math.max(0, Math.round(Number(tuple[4] ?? 0)));
  const card = actionCardsMap?.get(actId);
  if (card) {
    const actType = normalizeActionType(card.actionType || card.category);
    if (actType === 'daily') {
      orgasmCount = 0;
      cumCount = 0;
    } else if (actType === 'lewd') {
      cumCount = 0;
    }
  }
  return [actId, useCount, interveneCount, orgasmCount, cumCount];
}

/**
 * 彙整角色已用行動中的所有次數（取代原本獨立儲存的 4 個總次數欄位）
 * @param {any} st
 */
export function summarizeUsedActionCounts(st) {
  let useCount = 0;
  let interveneCount = 0;
  let orgasmCount = 0;
  let cumCount = 0;
  for (const row of st?.usedActions || []) {
    if (!Array.isArray(row) || !row[0]) continue;
    useCount += Math.max(0, Math.round(Number(row[1] ?? 0)));
    interveneCount += Math.max(0, Math.round(Number(row[2] ?? 0)));
    orgasmCount += Math.max(0, Math.round(Number(row[3] ?? 0)));
    cumCount += Math.max(0, Math.round(Number(row[4] ?? 0)));
  }
  return { useCount, interveneCount, orgasmCount, cumCount };
}

function createSeededRand(seed) {
  const s = Number(seed ?? 1337) || 1337;
  return (salt) => {
    let x = (s ^ (salt * 2654435761)) >>> 0;
    x = Math.imul(x ^ (x >>> 16), 0x45d9f3b) >>> 0;
    x = Math.imul(x ^ (x >>> 16), 0x45d9f3b) >>> 0;
    return ((x ^ (x >>> 16)) >>> 0) / 4294967295;
  };
}

/**
 * 僅透過象限與體質（年齡）決定：察覺倍率與心理接受度
 * @param {any} st
 */
export function deriveAcceptanceAndRateFromQuadrants(st) {
  const clampVal = (v, min, max) => Math.max(min, Math.min(max, v));
  const [px, py] = Array.isArray(st?.personality) ? st.personality : [0, 0];
  const [lx] = Array.isArray(st?.lifestyle) ? st.lifestyle : [0, 0];
  const [bx, by] = Array.isArray(st?.libido) ? st.libido : [0, 0];
  const age = clampVal(Number(st?.age ?? 16), 8, 28);
  const sleepy = clampVal(-lx, 0, 1);
  const lewdness = (bx + 1) / 2;
  const sensitivity = (by + 1) / 2;

  const awarenessRate = Number(
    clampVal(
      1.0 +
      px * 0.25 -
      py * 0.25 +
      (sensitivity - 0.5) * 0.5 +
      (age >= 18 ? 0.15 : -0.1) -
      lewdness * 0.15 -
      sleepy * 0.45,
      0.25,
      2.5
    ).toFixed(2)
  );
  const acceptance = clampVal(
    Math.round(-40 + lewdness * 115 + py * 16 - Math.max(0, px) * (1 - lewdness) * 14),
    -100,
    100
  );
  return { awarenessRate, acceptance };
}

/**
 * 依著衣完整度（0~4件）、坦率度與淫亂度推導「外出 (outing)」事件權重倍率
 * @param {any} equippedCostumes
 * @param {any} personality
 * @param {any} libido
 * @returns {number}
 */
export function computeOutingWearMultiplier(equippedCostumes, personality, libido) {
  const clampVal = (v, min, max) => Math.max(min, Math.min(max, v));
  const eq = equippedCostumes && typeof equippedCostumes === 'object' ? equippedCostumes : {};
  const wornCount = ['top', 'bottom', 'bra', 'panties'].filter((slot) => Boolean(eq[slot])).length;
  if (wornCount >= 4) return 1;
  const baseMult = wornCount === 0 ? 0.02 : wornCount === 1 ? 0.06 : wornCount === 2 ? 0.18 : 0.45;
  const persY = Array.isArray(personality) ? Number(personality[1] ?? 0) : 0;
  const lewdX = Array.isArray(libido) ? Number(libido[0] ?? 0) : 0;
  const frankness = clampVal((persY + 1) / 2, 0, 1);
  const lewdness = clampVal((lewdX + 1) / 2, 0, 1);
  const coverRatio = wornCount / 3;
  const wFrank = 0.15 + 0.6 * coverRatio;
  const wLewd = 1 - wFrank;
  const drive = wFrank * frankness + wLewd * lewdness;
  const pullback = Math.pow(Math.max(0, (drive - 0.35) / 0.65), 1.6);
  const normalMult = clampVal(baseMult + pullback * (1 - baseMult), baseMult, 1);
  const exhibit = Math.max(0, (lewdness - 0.75) / 0.25);
  const bareness = (4 - wornCount) / 4;
  return normalMult + exhibit * bareness * 1.2;
}

/**
 * 依角色目前缺衣狀況與性格象限，計算含有「穿衣 (wear)」效果行動的自主回復權重倍率
 * @param {any} card
 * @param {Record<string, any>} equippedCostumes
 * @param {number[] | undefined} personality
 * @param {number[] | undefined} libido
 * @returns {number}
 */
export function computeDressRecoveryWeightMultiplier(card, equippedCostumes, personality, libido) {
  const changes = card && typeof card.costumeChanges === 'object' ? card.costumeChanges : null;
  if (!changes) return 1;
  const wearSlots = Object.entries(changes)
    .filter(([, act]) => act === 'wear')
    .map(([slot]) => slot);
  if (wearSlots.length === 0) return 1;

  const eq = equippedCostumes && typeof equippedCostumes === 'object' ? equippedCostumes : {};
  const needWear = wearSlots.some((slot) => !eq[slot]);
  if (!needWear) return 1;

  const allSlots = ['top', 'bottom', 'bra', 'panties'];
  const wornCount = allSlots.filter((slot) => Boolean(eq[slot])).length;
  const missingCount = Math.max(1, 4 - wornCount);

  const clampVal = (v, min, max) => Math.max(min, Math.min(max, v));
  const persY = Array.isArray(personality) ? Number(personality[1] ?? 0) : 0;
  const lewdX = Array.isArray(libido) ? Number(libido[0] ?? 0) : 0;
  const frankness = clampVal((persY + 1) / 2, 0, 1);
  const lewdness = clampVal((lewdX + 1) / 2, 0, 1);
  const modesty = 1 - clampVal(0.65 * lewdness + 0.35 * frankness, 0, 1);

  return Number((1 + missingCount * (0.35 + 1.15 * modesty)).toFixed(2));
}

/**
 * 依生活作息、情慾象限與 traitSeed 即時推導 6 大事件 × 6 時段權重（不佔用遊戲記憶體）
 * @param {any} st
 */
export function deriveEventWeightsFromQuadrants(st) {
  const clampVal = (v, min, max) => Math.max(min, Math.min(max, v));
  const [lx, ly] = Array.isArray(st?.lifestyle) ? st.lifestyle : [0, 0];
  const [bx, by] = Array.isArray(st?.libido) ? st.libido : [0, 0];
  const seededRand = createSeededRand(st?.traitSeed);

  const sleepy = clampVal(-lx, 0, 1);
  const nightOwl = clampVal(lx, 0, 1);
  const extrovert = (ly + 1) / 2;
  const lewdness = Math.pow(clampVal((bx + 1) / 2, 0, 1), 2.8);
  const sensitivity = (by + 1) / 2;
  const round1 = (v) => Number(clampVal(v, 0, 10).toFixed(1));

  const outingSleepPenalty = 1 - sleepy * 0.55;
  const socialSleepPenalty = 1 - sleepy * 0.35;

  return {
    sleep: [
      round1(0.8 + sleepy * 3.0 + nightOwl * 3.6 + (seededRand(11) - 0.5) * 0.4),
      round1(0.2 + sleepy * 2.2 + nightOwl * 2.4),
      round1(0.4 + sleepy * 3.2 + (1 - extrovert) * 0.4),
      round1(0.2 + sleepy * 2.6),
      round1(1.4 + sleepy * 3.0 - nightOwl * 1.1),
      round1(5.2 + sleepy * 2.6 - nightOwl * 3.6 + (seededRand(12) - 0.5) * 0.5)
    ],
    meal: [
      round1(1.6 - sleepy * 0.9 - nightOwl * 1.2),
      round1(0.8 - sleepy * 0.3 + nightOwl * 1.0),
      round1(1.8 - sleepy * 0.5 + extrovert * 0.7),
      round1(1.5 - sleepy * 0.4),
      round1(1.6 - sleepy * 0.3 + nightOwl * 0.9),
      round1(0.1 + nightOwl * 1.1)
    ],
    wash: [
      round1(1.6 - sleepy * 0.8 - nightOwl * 1.1),
      round1(0.4 + nightOwl * 0.9),
      round1(0.3),
      round1(0.9 - sleepy * 0.3 + extrovert * 0.4),
      round1(1.8 + sleepy * 0.4 - nightOwl * 0.7),
      round1(0.5 + nightOwl * 1.1)
    ],
    outing: [
      round1((0.3 + extrovert * 0.5) * (1 - nightOwl) * outingSleepPenalty),
      round1((0.6 + extrovert * 2.4 * (1 - nightOwl * 0.4)) * outingSleepPenalty),
      round1((0.8 + extrovert * 3.0) * outingSleepPenalty),
      round1((0.6 + extrovert * 2.2) * outingSleepPenalty),
      round1(extrovert * (0.5 + nightOwl * 1.4) * outingSleepPenalty),
      round1(extrovert * nightOwl * 0.8)
    ],
    social: [
      round1((0.6 + extrovert * 1.1) * (1 - nightOwl * 0.5) * socialSleepPenalty),
      round1((0.8 + extrovert * 2.2) * socialSleepPenalty),
      round1((0.9 + extrovert * 2.4) * socialSleepPenalty),
      round1((0.8 + extrovert * 2.2) * socialSleepPenalty),
      round1((0.7 + extrovert * 2.0 + nightOwl * 0.8) * socialSleepPenalty),
      round1(extrovert * (0.1 + nightOwl * 1.4))
    ],
    lewd: [
      round1(lewdness * (0.6 + sensitivity * 0.8 + nightOwl * 0.8 + sleepy * 0.4)),
      round1(lewdness * (0.8 + sensitivity * 0.9 - sleepy * 0.25)),
      round1(lewdness * (1.0 + sensitivity * 1.1 - sleepy * 0.3)),
      round1(lewdness * (1.4 + sensitivity * 1.2 - sleepy * 0.25)),
      round1(lewdness * (2.2 + sensitivity * 1.6 + nightOwl * 0.4)),
      round1(lewdness * (2.6 + sensitivity * 1.7 + nightOwl * 0.6 - sleepy * 0.3))
    ]
  };
}

/**
 * 計算行動卡在當前角色與時段下的關聯事件最低權重（無關聯事件則回傳 null）
 * @param {any} card
 * @param {any} st
 * @param {number} [phase]
 * @returns {number | null}
 */
export function getActionMinEventWeight(card, st, phase = 1) {
  if (!card || !st) return null;
  const evSet = new Set();
  const actType = normalizeActionCategory(card.actionType || card.category);
  if (EVENT_IDS.includes(actType)) evSet.add(actType);
  if (Array.isArray(card.keywords)) {
    for (const kw of card.keywords) {
      if (EVENT_IDS.includes(kw)) evSet.add(kw);
    }
  }
  if (evSet.size === 0) return null;
  const weights = deriveEventWeightsFromQuadrants(st);
  const pIdx = Math.max(0, Math.min(5, Math.round(Number(phase || 1)) - 1));
  let minW = Infinity;
  for (const eid of evSet) {
    const arr = weights?.[eid];
    const w = Array.isArray(arr) ? Number(arr[pIdx] ?? 0) : 0;
    if (w < minW) minW = w;
  }
  return Number.isFinite(minW) ? minW : null;
}

/**
 * 判斷自由繼承行動是否通過事件權重機率門檻（w >= 1.0 必過；0 <= w < 1.0 以 w 作為通過機率）
 * @param {any} card
 * @param {any} st
 * @param {number} phase
 * @param {{ isRoot?: boolean, isExempt?: boolean, rng?: () => number }} [opts]
 * @returns {boolean}
 */
export function passesInheritedEventWeightGate(card, st, phase, { isRoot = false, isExempt = false, rng = Math.random } = {}) {
  if (isRoot || isExempt) return true;
  const minW = getActionMinEventWeight(card, st, phase);
  if (minW === null || minW >= 1.0) return true;
  if (minW <= 0) return false;
  const randFn = typeof rng === 'function' ? rng : Math.random;
  return randFn() < minW;
}

/**
 * 依「象限先天基底 + 行動部位等級 (Lv0~4) + 使用/干涉/高潮/中出次數」即時推導部位權重與敏感度：
 * - 先天權重：一般部位 2.3~3.8，敏感部位依情慾象限落於 0.2~1.6（開局不進前 6 名）
 * - 後天成長：7 天 × 6 階段 × 2 次 Lv4 行動（336 點經驗）約可將敏感度從 1.0 調教至 10.0
 * @param {any} st
 * @param {Map<string, any> | null} [actionCardsMap]
 * @returns {[string, number, number][]}
 */
export function deriveBodyPartsFromActions(st, actionCardsMap = null) {
  const clampVal = (v, min, max) => Math.max(min, Math.min(max, v));
  const [bx, by] = Array.isArray(st?.libido) ? st.libido : [0, 0];
  const breast = clampVal(Number(st?.breastSize ?? 1), 0, 4);
  const seededRand = createSeededRand(st?.traitSeed);

  const lewdness = (bx + 1) / 2;
  const lewdBoost = Math.pow(lewdness, 1.8);
  const sensitivity = (by + 1) / 2;
  const isErogenous = new Set(['chest', 'nipple', 'hips', 'vagina', 'anus']);
  const sensMult = 0.55 + sensitivity * 0.75;

  const usedMap = new Map();
  for (const row of st?.usedActions || []) {
    const norm = normalizeUsedActionTuple(row, actionCardsMap);
    if (norm[0]) usedMap.set(norm[0], norm);
  }

  /** @type {Record<string, number>} */
  const rawWeightScores = {};
  /** @type {Record<string, number>} */
  const baseSensMap = {};
  /** @type {Record<string, number>} */
  const expWeightMap = {};
  /** @type {Record<string, number>} */
  const expSensMap = {};

  CHAR_BODY_PART_IDS.forEach((bpId, i) => {
    const traitBias = seededRand(100 + i * 7);
    const sensBias = seededRand(200 + i * 11);
    let baseW = 2.6;
    let baseS = 0.6;

    if (bpId === 'hair' || bpId === 'foot') {
      baseW = 2.85 + (1 - lewdness) * 0.85 + traitBias * 0.22;
      baseS = 0.35 + sensBias * 0.45;
    } else if (bpId === 'neck') {
      baseW = 2.65 + (1 - lewdness) * 0.75 + traitBias * 0.22;
      baseS = 0.5 + sensBias * 0.6 + lewdness * 0.35;
    } else if (bpId === 'waist' || bpId === 'thigh') {
      baseW = 2.2 + (1 - lewdness) * 0.25 + traitBias * 0.25;
      baseS = 0.5 + sensBias * 0.6 + lewdness * 0.35;
    } else if (bpId === 'mouth') {
      baseW = 2.35 + traitBias * 0.25 + lewdBoost * 0.15;
      baseS = 0.5 + sensBias * 0.6 + lewdness * 0.35;
    } else if (bpId === 'hips') {
      baseW = 0.85 + lewdBoost * 1.85 + traitBias * 0.22;
      baseS = 0.45 + lewdness * 0.5 + sensBias * 0.45;
    } else if (bpId === 'chest') {
      baseW = 0.58 + lewdBoost * 1.75 + (breast / 4) * (0.1 + lewdBoost * 0.22) + traitBias * 0.2;
      baseS = 0.55 + lewdness * 0.65 + sensBias * 0.55;
    } else if (bpId === 'nipple') {
      baseW = 0.38 + lewdBoost * 1.85 + traitBias * 0.15;
      baseS = 0.55 + lewdness * 0.65 + sensBias * 0.55;
    } else if (bpId === 'anus') {
      baseW = 0.22 + lewdBoost * 1.8 + traitBias * 0.12;
      baseS = 0.3 + lewdness * 0.45 + sensBias * 0.35;
    } else if (bpId === 'vagina') {
      baseW = 0.12 + lewdBoost * 1.9 + traitBias * 0.12;
      baseS = 0.6 + lewdness * 0.8 + sensBias * 0.5;
    }

    baseS *= isErogenous.has(bpId) ? sensMult : 0.6 + sensitivity * 0.55;
    rawWeightScores[bpId] = isErogenous.has(bpId)
      ? clampVal(baseW, 0.1, 3.2)
      : clampVal(baseW, 2.2, 4.0);
    baseSensMap[bpId] = isErogenous.has(bpId)
      ? clampVal(baseS, 0.2, 1.9)
      : clampVal(baseS, 0.3, 1.6);
    expWeightMap[bpId] = 0;
    expSensMap[bpId] = 0;
  });

  if (actionCardsMap) {
    for (const used of usedMap.values()) {
      const actId = used[0];
      const card = actionCardsMap.get(actId);
      if (!card) continue;
      const uCount = used[1];
      const iCount = used[2];
      const oCount = used[3];
      const cCount = used[4];
      const expUnits = uCount + 1.2 * iCount + 2.0 * oCount + 2.5 * cCount;
      if (expUnits <= 0) continue;

      const bpLevels = card.bodyParts || {};
      for (const [bpId, pair] of Object.entries(bpLevels)) {
        const wLv = Math.max(0, Math.min(4, Number(Array.isArray(pair) ? pair[0] : pair) || 0));
        const sLv = Math.max(0, Math.min(4, Number(Array.isArray(pair) ? pair[1] : 0) || 0));
        if (wLv > 0 && bpId in expWeightMap) {
          expWeightMap[bpId] += wLv * expUnits;
        }
        if (sLv > 0 && bpId in expSensMap) {
          expSensMap[bpId] += sLv * expUnits;
        }
      }
    }
  }

  // 基準：7 天 × 6 階段 × 每階段 2 次 Lv4 行動 = 336 點經驗可將敏感度從 1.0 調教到 10.0
  const TARGET_LV4_EXP_7DAYS = 7 * 6 * 2 * 4;
  const WEIGHT_GAIN_PER_POINT = 8.5 / TARGET_LV4_EXP_7DAYS;
  const SENS_GAIN_PER_POINT = 9.0 / TARGET_LV4_EXP_7DAYS;
  const sensGrowthMult = 0.85 + 0.3 * sensitivity;

  const rawWeights = {};
  for (const bpId of CHAR_BODY_PART_IDS) {
    rawWeights[bpId] = clampVal(
      rawWeightScores[bpId] + expWeightMap[bpId] * WEIGHT_GAIN_PER_POINT,
      0.1,
      9.8
    );
  }
  const avgRawWeight =
    CHAR_BODY_PART_IDS.reduce((acc, bpId) => acc + rawWeights[bpId], 0) /
    CHAR_BODY_PART_IDS.length;
  const softScale = avgRawWeight > 4.5 ? 4.5 / avgRawWeight : 1.0;

  return CHAR_BODY_PART_IDS.map((bpId) => {
    const weight = Number(clampVal(rawWeights[bpId] * softScale, 0.1, 9.8).toFixed(1));
    const baseS = baseSensMap[bpId];
    const sensGain = expSensMap[bpId] * SENS_GAIN_PER_POINT * sensGrowthMult;
    const sens = Number(clampVal(baseS + sensGain, 0.2, 10.0).toFixed(1));
    return [bpId, weight, sens];
  });
}

function sampleWeightedIndex(weights, rng = Math.random) {
  const total = weights.reduce((a, b) => a + b, 0);
  if (total <= 0) return 0;
  let roll = rng() * total;
  for (let i = 0; i < weights.length; i++) {
    roll -= weights[i];
    if (roll <= 0) return i;
  }
  return weights.length - 1;
}

/**
 * 計算指定行動等級升級所需的熟練度上限：round(10 + 14 * (L - 1)^0.65)
 * @param {number} actionLevel
 */
export function getActionLevelMaxExp(actionLevel) {
  const lv = Math.max(1, Math.min(99, Math.round(Number(actionLevel ?? 1))));
  return Math.round(10 + 14 * Math.pow(Math.max(0, lv - 1), 0.65));
}

/**
 * 依行動的部位權重與行動等級計算單次獲得的行動熟練度（僅計權重、不計敏感度；首次執行新行動享 10 倍）
 * @param {any} card
 * @param {{ isFirstTime?: boolean }} [opts]
 */
export function computeActionExpGain(card, opts = {}) {
  if (!card || !card.bodyParts || typeof card.bodyParts !== 'object') return 0;
  let weightSum = 0;
  for (const tuple of Object.values(card.bodyParts)) {
    if (!Array.isArray(tuple)) continue;
    weightSum += Math.max(0, Number(tuple[0] ?? 0));
  }
  if (weightSum <= 0) return 0;
  const cardLv = Math.max(1, Number(card.level ?? 1));
  const baseExp = Math.round(weightSum * (1 + 0.08 * (cardLv - 1)));
  return opts?.isFirstTime ? baseExp * 10 : baseExp;
}

/**
 * 當異常察覺度 > 50% 時，溢出的比率作為該次成功干涉的行動經驗加成（例：75% -> +25%）
 * @param {number} awareness
 * @param {number} baseGain
 * @returns {{ totalGain: number, bonusPct: number }}
 */
export function computeImmoralAwarenessExpBonus(awareness, baseGain) {
  const base = Math.max(0, Math.round(Number(baseGain ?? 0)));
  const aw = Math.max(0, Math.min(100, Number(awareness ?? 0)));
  if (base <= 0 || aw <= 50) {
    return { totalGain: base, bonusPct: 0 };
  }
  const bonusRate = (aw - 50) / 100;
  const bonusPct = Math.round(aw - 50);
  return {
    totalGain: Math.max(base, Math.round(base * (1 + bonusRate))),
    bonusPct
  };
}

/**
 * 依角色性格強弱軸 (personality[0]: -1 弱氣 ~ +1 強氣) 計算干涉成功率的指數曲線補正
 * 弱氣給正加成、強氣給負抗性；日常行動為 0。
 * @param {number[] | undefined} personality
 * @param {string} actionType
 * @returns {number}
 */
export function computeIntervenePersonalityModifier(personality, actionType) {
  if (actionType !== 'mystic' && actionType !== 'lewd') return 0;
  const px = Math.max(-1, Math.min(1, Number(Array.isArray(personality) ? personality[0] : 0) || 0));
  if (Math.abs(px) < 1e-6) return 0;
  const k = 1.8;
  const expRatio = (Math.exp(k * Math.abs(px)) - 1) / (Math.exp(k) - 1);
  const maxSwing = actionType === 'mystic' ? 0.18 : 0.10;
  return Number((-Math.sign(px) * maxSwing * expRatio).toFixed(4));
}

/**
 * 依角色目前是否處於睡眠狀態與純潔/淫亂軸 (libido[0]: -1 純潔 ~ +1 淫亂) 計算成功率乘法縮放
 * 清醒時極端純潔為 0.35x、極端淫亂為 1.35x；睡眠時移除純潔抗性並給予 1.25x~1.40x 偷襲加成。
 * @param {number[] | undefined} libido
 * @param {string} actionType
 * @param {boolean} isSleeping
 * @returns {number}
 */
export function computeInterveneLibidoSleepScale(libido, actionType, isSleeping) {
  if (actionType !== 'mystic' && actionType !== 'lewd') return 1;
  const bx = Math.max(-1, Math.min(1, Number(Array.isArray(libido) ? libido[0] : 0) || 0));
  if (isSleeping) {
    const extra = bx > 0 ? 0.15 * Math.pow(bx, 1.3) : 0;
    return Number((1.25 + extra).toFixed(4));
  }
  if (bx < 0) {
    return Number((1 - 0.65 * Math.pow(-bx, 1.4)).toFixed(4));
  }
  return Number((1 + 0.35 * Math.pow(bx, 1.3)).toFixed(4));
}

/**
 * 不寫死 ID，依行動卡條件與關鍵字判斷是否屬於「在別人面前色色」或「野外露出」
 * @param {any} card
 * @returns {{ isSocialPublic: boolean, isOutdoor: boolean }}
 */
export function classifyExhibitionActionScope(card) {
  if (!card) return { isSocialPublic: false, isOutdoor: false };
  const actType = normalizeActionType(card.actionType || card.category);
  const kws = Array.isArray(card.keywords) ? card.keywords : [];
  const isLewd = actType === 'lewd' || actType === 'mystic' || kws.includes('lewd');
  if (!isLewd) return { isSocialPublic: false, isOutdoor: false };
  const conds = Array.isArray(card.conditions) ? card.conditions : [];
  const isSocialPublic = conds.some((c) => c?.field === 'sceneCharCount' && c?.op === '>=' && Number(c?.value ?? 0) >= 2);
  const isOutdoor =
    conds.some((c) => c?.field === 'hotspotLv:outing' && c?.op === '>=' && Number(c?.value ?? 0) >= 2) ||
    kws.includes('outing');
  return { isSocialPublic, isOutdoor };
}

/**
 * 計算公開色色（與社交外向正相關）與野外露出（與坦率淫亂正相關，無關社交）之自主倍率 (0.35x ~ 2.5x)
 * @param {any} card
 * @param {number[] | undefined} personality
 * @param {number[] | undefined} lifestyle
 * @param {number[] | undefined} libido
 * @returns {number}
 */
export function computeExhibitionSpawnMultiplier(card, personality, lifestyle, libido) {
  const { isSocialPublic, isOutdoor } = classifyExhibitionActionScope(card);
  if (!isSocialPublic && !isOutdoor) return 1;
  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const frank = clamp01(((Array.isArray(personality) ? Number(personality[1] ?? 0) : 0) + 1) / 2);
  const extrovert = clamp01(((Array.isArray(lifestyle) ? Number(lifestyle[1] ?? 0) : 0) + 1) / 2);
  const lewd = clamp01(((Array.isArray(libido) ? Number(libido[0] ?? 0) : 0) + 1) / 2);

  let mult = 1;
  if (isSocialPublic) {
    const socialDrive = ((extrovert + frank) / 2) * lewd;
    mult = 0.35 + 2.15 * socialDrive;
  }
  if (isOutdoor) {
    const outdoorDrive = frank * lewd;
    const outMult = 0.35 + 2.15 * outdoorDrive;
    mult = isSocialPublic ? Math.max(mult, outMult) : outMult;
  }
  return Number(mult.toFixed(2));
}

/**
 * 依行動等級與公開/深層性行為關鍵字計算目擊震撼度縮放 (1.0x ~ 1.8x)
 * @param {any} card
 * @returns {number}
 */
export function computeActionWitnessShockScale(card) {
  if (!card) return 1;
  const lv = Math.max(1, Number(card.level ?? 1));
  const lvBonus = Math.min(0.35, (lv - 1) * 0.008);
  const { isSocialPublic, isOutdoor } = classifyExhibitionActionScope(card);
  const kws = Array.isArray(card.keywords) ? card.keywords : [];
  const deepAct =
    kws.includes('insert_action') ||
    kws.includes('oral_action') ||
    kws.includes('paizuri_action') ||
    kws.includes('cum_liquid');
  const scale = 1 + lvBonus + (isSocialPublic || isOutdoor ? 0.35 : 0) + (deepAct ? 0.25 : 0);
  return Number(Math.min(1.8, scale).toFixed(2));
}

/**
 * 依主角與旁觀者雙方的性格象限連續乘算目擊連鎖的察覺度、熟練度與下階段動量
 * @param {{ actorStats: any, witnessStats: any, card: any, isClimax?: boolean, isOutdoorScene?: boolean }} params
 */
export function computeWitnessReactionOutcome({ actorStats, witnessStats, card, isClimax = false, isOutdoorScene = false }) {
  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const axis01 = (arr, idx) => clamp01(((Array.isArray(arr) ? Number(arr[idx] ?? 0) : 0) + 1) / 2);

  const wLewd = axis01(witnessStats?.libido, 0);
  const wPurity = 1 - wLewd;
  const wSens = axis01(witnessStats?.libido, 1);
  const wFrank = axis01(witnessStats?.personality, 1);
  const wHide = 1 - wFrank;

  const aLewd = axis01(actorStats?.libido, 0);
  const aPurity = 1 - aLewd;
  const aFrank = axis01(actorStats?.personality, 1);
  const aHide = 1 - aFrank;
  const aExtrovert = axis01(actorStats?.lifestyle, 1);

  const shockScale = computeActionWitnessShockScale(card);
  const { isSocialPublic, isOutdoor } = classifyExhibitionActionScope(card);

  const witnessAwarenessDelta = Math.round(
    (isClimax ? 6 : 3) * (0.2 + 0.8 * wPurity) * (0.5 + 0.7 * wHide) * shockScale
  );
  const witnessExpDelta = Math.round((isClimax ? 5 : 3) * wLewd * (0.5 + 0.5 * wSens) * shockScale);
  const witnessLewdBias = Number((2.5 * wLewd * (0.6 + 0.4 * wSens) * Math.min(1.4, shockScale)).toFixed(2));

  const actorAwarenessDelta = Math.round(
    (isClimax ? 7 : 4) * (0.15 + 0.85 * aPurity) * (0.4 + 0.6 * aHide) * (0.5 + 0.5 * wPurity) * shockScale
  );
  const actorSocialDrive = ((aExtrovert + aFrank) / 2) * aLewd;
  const actorOutdoorDrive = aFrank * aLewd;
  const actorLewdBias = Number((1.2 * aLewd * aFrank * Math.min(1.4, shockScale)).toFixed(2));
  const actorSocialBias = isSocialPublic || actorSocialDrive > 0.25 ? Number((1.4 * actorSocialDrive).toFixed(2)) : 0;
  const actorOutingBias = isOutdoor || isOutdoorScene ? Number((1.4 * actorOutdoorDrive).toFixed(2)) : 0;

  return {
    shockScale,
    witnessAwarenessDelta,
    witnessExpDelta,
    witnessLewdBias,
    actorAwarenessDelta,
    actorLewdBias,
    actorSocialBias,
    actorOutingBias
  };
}

/**
 * 維護角色最近 10 次部位觀察/互動的滑動視窗，當某部位出現 >= 5 次且領先第 2 名 >= 2 次時切換焦點部位
 * @param {string[] | undefined} recentParts
 * @param {string} partId
 * @param {string} [currentFocusPart]
 * @param {number} [repeatCount]
 */
export function updateRecentPartFocusWindow(recentParts, partId, currentFocusPart = '', repeatCount = 1) {
  const validPart = typeof partId === 'string' && CHAR_BODY_PART_IDS.includes(partId) ? partId : '';
  const list = Array.isArray(recentParts) ? recentParts.filter((p) => CHAR_BODY_PART_IDS.includes(p)) : [];
  if (!validPart) {
    return {
      recentParts: list.slice(-10),
      focusPart: currentFocusPart,
      newlyFocusedPart: ''
    };
  }
  const rep = Math.max(1, Math.min(5, Math.round(Number(repeatCount) || 1)));
  const added = Array.from({ length: rep }, () => validPart);
  const nextRecent = [...list, ...added].slice(-10);
  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const p of nextRecent) {
    counts.set(p, (counts.get(p) || 0) + 1);
  }
  const sorted = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  const top1 = sorted[0];
  const top2 = sorted[1];

  let nextFocus = '';
  if (top1 && top1[1] >= 4 && top1[1] - (top2 ? top2[1] : 0) >= 2) {
    nextFocus = top1[0];
  } else if (currentFocusPart && (counts.get(currentFocusPart) || 0) >= 2) {
    nextFocus = currentFocusPart;
  }

  return {
    recentParts: nextRecent,
    focusPart: nextFocus,
    newlyFocusedPart: nextFocus && nextFocus !== currentFocusPart ? nextFocus : ''
  };
}

/**
 * 判斷行動卡是否命中角色當前的最關注部位
 * @param {any} card
 * @param {string} focusPart
 * @returns {boolean}
 */
export function doesActionCardMatchFocusPart(card, focusPart) {
  if (!card || !focusPart) return false;
  const kws = Array.isArray(card.keywords) ? card.keywords : [];
  if (kws.includes(focusPart)) return true;
  const bp = card.bodyParts?.[focusPart];
  if (Array.isArray(bp)) return Number(bp[0] ?? 0) > 0 || Number(bp[1] ?? 0) > 0;
  return Number(bp ?? 0) > 0;
}

/**
 * 結算角色行動熟練度與行動等級提升
 * @param {number} actionLevel
 * @param {number} actionExp
 * @param {number} gainedExp
 */
export function applyActionExpProgress(actionLevel, actionExp, gainedExp) {
  let lv = Math.max(1, Math.min(99, Math.round(Number(actionLevel ?? 1))));
  let exp = Math.max(0, Math.round(Number(actionExp ?? 0))) + Math.max(0, Math.round(Number(gainedExp ?? 0)));
  if (lv >= 99) {
    return { actionLevel: 99, actionExp: 0, leveledUp: false, maxExp: getActionLevelMaxExp(99) };
  }
  const startLv = lv;
  while (lv < 99) {
    const maxExp = getActionLevelMaxExp(lv);
    if (exp < maxExp) break;
    exp -= maxExp;
    lv += 1;
  }
  if (lv >= 99) exp = 0;
  return { actionLevel: lv, actionExp: exp, leveledUp: lv > startLv, maxExp: getActionLevelMaxExp(lv) };
}

/**
 * 異常察覺度觸發檢定（awareness >= 50 開始，觸發時不改變 awareness 原值；不再提升 actionLevel）
 * @param {number} awareness
 * @param {number} acceptance
 * @param {() => number} [rng]
 */
export function rollAwarenessTrigger(awareness, acceptance, rng = Math.random) {
  const aw = Math.max(0, Math.min(100, Number(awareness ?? 0)));
  const acc = Math.max(-100, Math.min(100, Number(acceptance ?? 0)));
  if (aw < 50) {
    return { triggered: false, triggerChance: 0, actionLevelDelta: 0, dominanceLevelDelta: 0 };
  }
  const t = (aw - 50) / 50;
  const triggerChance = aw >= 100 ? 1 : 0.05 + 0.95 * Math.pow(t, 1.8);
  if (rng() >= triggerChance) {
    return { triggered: false, triggerChance, actionLevelDelta: 0, dominanceLevelDelta: 0 };
  }

  const v = Math.max(0, Math.min(1, (100 - acc) / 200));
  const lambda = 3.5 * (1 - 0.82 * v);
  const domWeights = Array.from({ length: 10 }, (_, i) => Math.exp(-lambda * i));
  const dominanceLevelDelta = 1 + sampleWeightedIndex(domWeights, rng);

  return { triggered: true, triggerChance, actionLevelDelta: 0, dominanceLevelDelta };
}

/**
 * 階段推進時，若該階段沒對角色進行干涉，異常察覺度依心理接受度 (-100~100 -> -1~-10) 與連續未干涉階段數指數加權減少
 * @param {number} awareness
 * @param {number} acceptance
 * @param {number} unintervenedStreak
 */
export function computeAwarenessDecay(awareness, acceptance, unintervenedStreak) {
  const aw = Math.max(0, Math.min(100, Number(awareness ?? 0)));
  const acc = Math.max(-100, Math.min(100, Number(acceptance ?? 0)));
  const streak = Math.max(0, Math.round(Number(unintervenedStreak ?? 0)));
  if (aw <= 0 || streak <= 0) return aw;
  const baseDecay = 1 + 9 * ((acc + 100) / 200);
  const delta = Math.max(1, Math.round(baseDecay * Math.pow(1.3, streak - 1)));
  return Math.max(0, aw - delta);
}

/**
 * 依角色「3 象限 + 外觀 + traitSeed」純函式推導初始數據與衍生數值
 * @param {any} st
 * @param {Map<string, any> | null} [actionCardsMap]
 */
export function deriveCharacterStatsFromQuadrants(st, actionCardsMap = null) {
  const clampVal = (v, min, max) => Math.max(min, Math.min(max, v));
  const [px, py] = Array.isArray(st?.personality) ? st.personality : [0, 0];
  const [bx] = Array.isArray(st?.libido) ? st.libido : [0, 0];
  const age = clampVal(Number(st?.age ?? 16), 8, 28);
  const seededRand = createSeededRand(st?.traitSeed);
  const lewdness = (bx + 1) / 2;

  const eventWeights = deriveEventWeightsFromQuadrants(st);
  const bodyParts = deriveBodyPartsFromActions(st, actionCardsMap);
  const { awarenessRate, acceptance } = deriveAcceptanceAndRateFromQuadrants(st);

  const hasInvasiveUsedAction =
    Boolean(actionCardsMap) &&
    (st?.usedActions || []).some((row) => {
      if (!Array.isArray(row) || !row[0]) return false;
      const countSum =
        Math.max(0, Number(row[1] ?? 0)) +
        Math.max(0, Number(row[2] ?? 0)) +
        Math.max(0, Number(row[3] ?? 0)) +
        Math.max(0, Number(row[4] ?? 0));
      if (countSum <= 0) return false;
      const card = actionCardsMap.get(String(row[0]).trim());
      const kws = Array.isArray(card?.keywords) ? card.keywords : [];
      return kws.includes('masturbation_insert') || kws.includes('insert_action');
    });

  const keepVirginContrast = seededRand(301) < 0.2;
  let hymen = 1.0;
  if (hasInvasiveUsedAction) {
    hymen = 0;
  } else if (bx > 0.1 && !keepVirginContrast) {
    const expFactor = clampVal((bx - 0.1) / 0.9, 0, 1);
    hymen = Number(clampVal(1.0 - expFactor * (0.55 + seededRand(302) * 0.45), 0, 1).toFixed(2));
  }

  const ageBonus = age >= 18 ? 1 : 0;
  const expBonus = hymen < 0.8 ? 1 : 0;
  const actionLevel = clampVal(
    Math.round(1 + lewdness * 2.5 + ageBonus * 0.6 + expBonus * 0.8),
    1,
    5
  );
  const ageBaseDom = 1.2 + 10.8 * Math.exp(-0.26 * (age - 8));
  const dominanceLevel = clampVal(
    Math.round(ageBaseDom + px * 1.5 - py * 1.0 + (0.5 - lewdness) * 1.2),
    1,
    99
  );

  return {
    eventWeights,
    bodyParts,
    hymen,
    vaginaState: 0,
    actionLevel,
    actionExp: 0,
    dominanceLevel,
    awareness: 0,
    awarenessRate,
    acceptance
  };
}

export const GARMENT_STYLES = [
  { id: 'button_front', label: 'button_front' },
  { id: 'ribbon_tie', label: 'ribbon_tie' },
  { id: 'pullover', label: 'pullover' },
  { id: 'elastic_waist', label: 'elastic_waist' },
  { id: 'zipper', label: 'zipper' },
  { id: 'back_clasp', label: 'back_clasp' },
  { id: 'front_clasp', label: 'front_clasp' }
];

export const GARMENT_STYLE_SET = new Set(GARMENT_STYLES.map((s) => s.id));

export const LEGACY_BODYPART_MAP = {
  bodypart_0: 'hair',
  bodypart_1: 'neck',
  bodypart_2: 'mouth',
  bodypart_3: 'chest',
  bodypart_4: 'nipple',
  bodypart_5: 'waist',
  bodypart_6: 'hips',
  bodypart_7: 'vagina',
  bodypart_8: 'penis',
  bodypart_9: 'anus',
  bodypart_10: 'thigh',
  bodypart_11: 'foot'
};

export class DataLoader {
  scenes = new Map();
  characters = new Map();
  actionCards = new Map();
  itemCards = new Map();
  achievements = new Map();
  vocab = this.getEmptyVocab();
  targets = { id: 'default_targets', categories: [] };
  templates = this.getEmptyTemplates();
  /** @type {((key: string, params?: Record<string, any>) => string) | null} */
  _t = null;

  t(key, fallback = '', params = undefined) {
    if (typeof this._t === 'function') {
      const res = this._t(key, params);
      if (res && res !== key) return res;
    }
    if (!params) return fallback || key;
    return String(fallback || key).replace(/\{([^}]+)\}/g, (m, k) => (k in params ? String(params[k]) : m));
  }

  resolveText(val, fallback = '') {
    if (val === null || val === undefined) return fallback;
    if (typeof val === 'string') return val;
    if (typeof val === 'object') {
      const lang =
        this.activeVocabLang ||
        (typeof document !== 'undefined' ? document.documentElement.lang || 'zh-TW' : 'zh-TW');
      const hit =
        val[lang] ||
        val['zh-TW'] ||
        val['ja-JP'] ||
        val['en-US'] ||
        Object.values(val).find((v) => typeof v === 'string' && v.trim());
      return typeof hit === 'string' ? hit : fallback;
    }
    return String(val);
  }

  getGarmentStyles() {
    return GARMENT_STYLES.map((s) => ({
      id: s.id,
      label: this.t(`data_enum.garment_style_${s.id}`, s.id)
    }));
  }

  getEmptyVocab() {
    return {
      id: 'default_vocab',
      topics: {},
      bodyparts: {},
      hymenStage: {},
      personalityEmotion: {},
      entries: {
        noun: [],
        adjective: [],
        verb: [],
        adverb: []
      },
      _source: 'builtin'
    };
  }

  getEmptyTemplates() {
    return {
      id: 'default_templates',
      observeTemplates: {},
      templates: [],
      _source: 'builtin'
    };
  }

  /**
   * 依語系載入對應詞庫與定型文分檔（如 default_vocab-ja.json / default_templates-ja.json），
   * 找不到檔案或條目為空時自動 Fallback 回 zh-TW 基底。
   * @param {string} lang
   */
  async loadLocalizedVocabAndTemplates(lang) {
    if (!this.builtinVocabZh && !this.builtinTemplatesZh) return;
    const targetLang = String(lang || 'zh-TW');
    this.activeVocabLang = targetLang;
    const resolveLangPath = (basePath) => {
      if (!basePath || targetLang === 'zh-TW') return basePath;
      return basePath.replace(/_zh-TW(\.json)$/i, `_${targetLang}$1`);
    };

    const baseVocab = this.builtinVocabZh
      ? JSON.parse(JSON.stringify(this.builtinVocabZh))
      : this.getEmptyVocab();
    const baseTpl = this.builtinTemplatesZh
      ? JSON.parse(JSON.stringify(this.builtinTemplatesZh))
      : this.getEmptyTemplates();

    if (targetLang === 'zh-TW') {
      this.vocab = baseVocab;
      this.templates = baseTpl;
      this.mergeLocalMods();
      return;
    }

    const vocabUrl = `./${resolveLangPath(this.baseVocabPath || 'data/vocab/default_vocab_zh-TW.json')}`;
    const tplUrl = `./${resolveLangPath(this.baseTemplatesPath || 'data/vocab/default_templates_zh-TW.json')}`;
    const [locVocabRes, locTplRes] = await Promise.all([
      fetch(vocabUrl).catch(() => null),
      fetch(tplUrl).catch(() => null)
    ]);

    if (locVocabRes && locVocabRes.ok) {
      try {
        const locVocab = await locVocabRes.json();
        const nextEntries = { ...baseVocab.entries };
        for (const pos of ['noun', 'adjective', 'verb', 'adverb']) {
          const arr = locVocab?.entries?.[pos];
          if (Array.isArray(arr) && arr.length > 0) {
            nextEntries[pos] = arr;
          }
        }
        this.vocab = { ...baseVocab, ...locVocab, entries: nextEntries, _source: 'builtin' };
      } catch {
        this.vocab = baseVocab;
      }
    } else {
      this.vocab = baseVocab;
    }

    if (locTplRes && locTplRes.ok) {
      try {
        const locTpl = await locTplRes.json();
        const hasTpls = Array.isArray(locTpl?.templates) && locTpl.templates.length > 0;
        this.templates = {
          ...baseTpl,
          ...locTpl,
          templates: hasTpls ? locTpl.templates : baseTpl.templates,
          observeTemplates: {
            ...(baseTpl.observeTemplates || {}),
            ...(locTpl?.observeTemplates || {})
          },
          _source: 'builtin'
        };
      } catch {
        this.templates = baseTpl;
      }
    } else {
      this.templates = baseTpl;
    }

    this.mergeLocalMods();
  }

  /**
   * 統一外觀數據與年齡區段規格對照表（供角色編輯器與詞彙條件判斷共用）
   */
  getConditionFieldMeta() {
    return [
      {
        field: 'ageStage',
        label: this.t('data_enum.cond_age_stage', 'ageStage'),
        type: 'int',
        options: [
          { value: 0, label: this.t('data_enum.cond_age_0', '0 (<14)') },
          { value: 1, label: this.t('data_enum.cond_age_1', '1 (14~17)') },
          { value: 2, label: this.t('data_enum.cond_age_2', '2 (18~24)') },
          { value: 3, label: this.t('data_enum.cond_age_3', '3 (25+)') }
        ]
      },
      {
        field: 'skinTone',
        label: this.t('data_enum.cond_skin_tone', 'skinTone'),
        type: 'int',
        options: [0, 1, 2, 3].map((v) => ({
          value: v,
          label: `${v} - ${this.getSkinToneLabel(v)}`
        }))
      },
      {
        field: 'breastSize',
        label: this.t('data_enum.cond_breast_size', 'breastSize'),
        type: 'int',
        options: [0, 1, 2, 3, 4].map((v) => ({
          value: v,
          label: this.t(`data_enum.cond_breast_${v}`, String(v))
        }))
      },
      {
        field: 'nippleAppearance',
        label: this.t('data_enum.cond_nipple_app', 'nippleAppearance'),
        type: 'int',
        options: [-1, 0, 1, 2, 3].map((v) => ({
          value: v,
          label: this.t(`data_enum.cond_nipple_${v}`, String(v))
        }))
      },
      {
        field: 'labiaAppearance',
        label: this.t('data_enum.cond_labia_app', 'labiaAppearance'),
        type: 'int',
        options: [0, 1, 2, 3].map((v) => ({
          value: v,
          label: this.t(`data_enum.cond_labia_${v}`, String(v))
        }))
      },
      {
        field: 'vaginaState',
        label: this.t('data_enum.cond_vagina_state', 'vaginaState'),
        type: 'int',
        options: [0, 1, 2, 3, 4].map((v) => ({
          value: v,
          label: this.t(`data_enum.cond_vagina_${v}`, String(v))
        }))
      },
      {
        field: 'hymenStage',
        label: this.t('data_enum.cond_hymen_stage', 'hymenStage'),
        type: 'int',
        options: [0, 1, 2, 3, 4].map((v) => ({
          value: v,
          label: this.t(`data_enum.cond_hymen_${v}`, String(v))
        }))
      },
      {
        field: 'personalityZoneX',
        label: this.t('data_enum.cond_personality_x', 'personalityZoneX'),
        type: 'enum',
        options: this.getPersonalityAxisDefs().xBands.map((b) => ({
          value: b.id,
          label: `${b.name} (X[${b.min}~${b.max}])`
        }))
      },
      {
        field: 'personalityZoneY',
        label: this.t('data_enum.cond_personality_y', 'personalityZoneY'),
        type: 'enum',
        options: this.getPersonalityAxisDefs().yBands.map((b) => ({
          value: b.id,
          label: `${b.name} (Y[${b.min}~${b.max}])`
        }))
      },
      {
        field: 'bodyShapeZone',
        label: this.t('data_enum.cond_body_shape', 'bodyShapeZone'),
        type: 'enum',
        options: this.getBodyShapeZoneDefs().map((z) => ({
          value: z.id,
          label: z.label
        }))
      },
      {
        field: 'awareness',
        label: this.t('data_enum.cond_awareness', 'awareness (0~100)'),
        type: 'int',
        min: 0,
        max: 100,
        defaultValue: 50
      },
      {
        field: 'acceptance',
        label: this.t('data_enum.cond_acceptance', 'acceptance (-100~100)'),
        type: 'int',
        min: -100,
        max: 100,
        defaultValue: 0
      },
      {
        field: 'sourceForce',
        label: this.t('data_enum.cond_source_force', 'sourceForce (0~10)'),
        type: 'int',
        min: 0,
        max: 10,
        defaultValue: 5
      },
      {
        field: 'phase',
        label: this.t('data_enum.cond_phase', 'phase (1~6)'),
        type: 'int',
        options: [1, 2, 3, 4, 5, 6].map((p) => ({
          value: p,
          label: this.t(`data_enum.cond_phase_${p}`, String(p))
        }))
      },
      {
        field: 'costumeState',
        label: this.t('data_enum.cond_costume_state', 'costumeState'),
        type: 'enum',
        options: [
          'costume_top_worn',
          'costume_top_none',
          'costume_bottom_worn',
          'costume_bottom_none',
          'costume_bra_worn',
          'costume_bra_none',
          'costume_panties_worn',
          'costume_panties_none'
        ].map((v) => ({
          value: v,
          label: this.t(`data_enum.cond_${v}`, v)
        }))
      },
      {
        field: 'sceneCharCount',
        label: this.t('data_enum.cond_scene_char_count', 'sceneCharCount (1~20)'),
        type: 'int',
        min: 1,
        max: 20,
        defaultValue: 2
      },
      ...EVENT_IDS.map((ev) => ({
        field: `hotspotLv:${ev}`,
        label: this.t('data_enum.cond_hotspot_lv', `hotspotLv:${ev} (0~4)`, {
          event: this.getVocabTerm('events', ev) || ev
        }),
        type: 'int',
        min: 0,
        max: 4,
        defaultValue: 1
      })),
      {
        field: 'prevPhaseKeyword',
        label: this.t('data_enum.cond_prev_phase_keyword', 'prevPhaseKeyword'),
        type: 'enum',
        allowNotEqual: true,
        options: (() => {
          const seen = new Set();
          const opts = [];
          const pushOpt = (id, label) => {
            if (!id || seen.has(id)) return;
            seen.add(id);
            opts.push({ value: id, label: label || id });
          };
          for (const ev of EVENT_IDS) pushOpt(ev, this.getVocabTerm('events', ev) || ev);
          for (const bp of BODY_PART_IDS) pushOpt(bp, this.getVocabTerm('bodyparts', bp) || bp);
          for (const cat of this.targets?.categories || []) {
            for (const item of cat.items || []) {
              pushOpt(item.id, this.resolveText(item.label) || item.id);
            }
          }
          return opts;
        })()
      },
      {
        field: 'prevPhaseActionId',
        label: this.t('data_enum.cond_prev_phase_action_id', 'prevPhaseActionId'),
        type: 'enum',
        allowNotEqual: true,
        options: Array.from(this.actionCards.values()).map((a) => ({
          value: a.id,
          label: `${a.id} (${this.resolveText(a.name) || a.id})`
        }))
      }
    ];
  }

  /**
   * 身高 (80~200cm) × 體重相對體態 (BMI: 輕盈/勻稱/豐腴) 九宮格定義
   */
  getBodyShapeZoneDefs() {
    const heightBands = [
      { id: 'short', name: this.t('data_enum.body_height_short', 'short'), desc: '80~147cm', sampleH: 130 },
      { id: 'medium', name: this.t('data_enum.body_height_medium', 'medium'), desc: '148~162cm', sampleH: 155 },
      { id: 'tall', name: this.t('data_enum.body_height_tall', 'tall'), desc: '163~200cm', sampleH: 170 }
    ];
    const bmiBands = [
      { id: 'slim', name: this.t('data_enum.body_bmi_slim', 'slim'), desc: 'BMI<18.0', sampleBmi: 16.5 },
      { id: 'balanced', name: this.t('data_enum.body_bmi_balanced', 'balanced'), desc: '18.0<=BMI<22.0', sampleBmi: 20.0 },
      { id: 'plump', name: this.t('data_enum.body_bmi_plump', 'plump'), desc: 'BMI>=22.0', sampleBmi: 24.0 }
    ];

    const zones = [];
    for (const hb of heightBands) {
      for (const bb of bmiBands) {
        const hM = hb.sampleH / 100;
        const sampleW = Math.max(10, Math.min(90, Math.round(bb.sampleBmi * hM * hM)));
        zones.push({
          id: `${hb.id}_${bb.id}`,
          label: `${hb.name}×${bb.name} (${hb.desc}, ${bb.desc})`,
          heightBand: hb.id,
          bmiBand: bb.id,
          sampleHeightCm: hb.sampleH,
          sampleWeightKg: sampleW
        });
      }
    }
    return zones;
  }

  /**
   * 3x3（9 宮格重疊緩衝）性格雙軸座標定義
   */
  getPersonalityAxisDefs() {
    return {
      xBands: [
        { id: 'weak', name: this.t('data_enum.pers_x_weak', 'weak'), min: -1.0, max: -0.25, sample: -0.65 },
        { id: 'mid', name: this.t('data_enum.pers_x_mid', 'mid'), min: -0.4, max: 0.4, sample: 0 },
        { id: 'strong', name: this.t('data_enum.pers_x_strong', 'strong'), min: 0.25, max: 1.0, sample: 0.65 }
      ],
      yBands: [
        { id: 'hide', name: this.t('data_enum.pers_y_hide', 'hide'), min: -1.0, max: -0.25, sample: -0.65 },
        { id: 'neutral', name: this.t('data_enum.pers_y_neutral', 'neutral'), min: -0.4, max: 0.4, sample: 0 },
        { id: 'frank', name: this.t('data_enum.pers_y_frank', 'frank'), min: 0.25, max: 1.0, sample: 0.65 }
      ]
    };
  }

  getPersonalityZoneDefs() {
    const { xBands, yBands } = this.getPersonalityAxisDefs();
    const zones = [];

    for (const xb of xBands) {
      for (const yb of yBands) {
        zones.push({
          id: `${xb.id}_${yb.id}`,
          label: `${xb.name}×${yb.name} (X[${xb.min}~${xb.max}], Y[${yb.min}~${yb.max}])`,
          xMin: xb.min,
          xMax: xb.max,
          yMin: yb.min,
          yMax: yb.max,
          sample: [xb.sample, yb.sample]
        });
      }
    }
    return zones;
  }

  getAgeStage(age) {
    const n = Number(age ?? 18);
    if (n < 14) return 0;
    if (n < 18) return 1;
    if (n < 25) return 2;
    return 3;
  }

  getHymenStageInt(hymenVal) {
    const v = Number(hymenVal ?? 0);
    if (v <= 0) return 0;
    if (v <= 0.25) return 1;
    if (v <= 0.5) return 2;
    if (v <= 0.85) return 3;
    return 4;
  }

  async initialize() {
    this.scenes.clear();
    this.characters.clear();
    this.actionCards.clear();
    this.itemCards.clear();
    this.achievements.clear();

    const manifestRes = await fetch('./data/packs/manifest.json');
    const manifest = await manifestRes.json();

    const vocabPath = manifest.builtinVocab || 'data/vocab/default_vocab_zh-TW.json';
    const targetsPath = manifest.builtinTargets || 'data/vocab/targets.json';
    const templatesPath = manifest.builtinTemplates || 'data/vocab/default_templates_zh-TW.json';
    this.baseVocabPath = vocabPath;
    this.baseTemplatesPath = templatesPath;

    const [actionsRes, itemsRes, achRes, vocabRes, targetsRes, templatesRes] = await Promise.all([
      fetch(`./${manifest.builtinActionCards}`),
      fetch(`./${manifest.builtinItemCards}`),
      fetch(`./${manifest.builtinAchievements}`),
      fetch(`./${vocabPath}`),
      fetch(`./${targetsPath}`).catch(() => null),
      fetch(`./${templatesPath}`).catch(() => null)
    ]);

    const actions = await actionsRes.json();
    for (const card of actions) {
      card._source = 'builtin';
      normalizeActionCard(card);
      this.actionCards.set(card.id, card);
    }

    const items = await itemsRes.json();
    for (const item of items) {
      item._source = 'builtin';
      normalizeItemCard(item);
      this.itemCards.set(item.id, item);
    }

    const achs = await achRes.json();
    for (const ach of achs) {
      this.achievements.set(ach.id, ach);
    }

    if (vocabRes.ok) {
      const loadedVocab = await vocabRes.json();
      this.vocab = {
        ...this.getEmptyVocab(),
        ...loadedVocab,
        entries: {
          noun: loadedVocab.entries?.noun || [],
          adjective: loadedVocab.entries?.adjective || [],
          verb: loadedVocab.entries?.verb || [],
          adverb: loadedVocab.entries?.adverb || []
        },
        _source: 'builtin'
      };
      if (loadedVocab.observeTemplates && Object.keys(this.templates.observeTemplates).length === 0) {
        this.templates.observeTemplates = { ...loadedVocab.observeTemplates };
      }
      this.builtinVocabZh = JSON.parse(JSON.stringify(this.vocab));
    }

    if (targetsRes && targetsRes.ok) {
      this.targets = await targetsRes.json();
    }

    if (templatesRes && templatesRes.ok) {
      const loadedTpl = await templatesRes.json();
      const normalizedList = Array.isArray(loadedTpl.templates)
        ? loadedTpl.templates.map((t, idx) => ({
          id: String(t?.id || `tpl_${idx + 1}`).trim(),
          type: t?.type === 'behavior' ? 'behavior' : 'observe',
          text: String(t?.text || '')
        }))
        : [];
      this.templates = {
        ...this.getEmptyTemplates(),
        ...loadedTpl,
        observeTemplates: {
          ...(this.templates.observeTemplates || {}),
          ...(loadedTpl.observeTemplates || {})
        },
        templates: normalizedList,
        _source: 'builtin'
      };
      this.builtinTemplatesZh = JSON.parse(JSON.stringify(this.templates));
    }

    const initialLang =
      typeof document !== 'undefined' ? document.documentElement.lang || 'zh-TW' : 'zh-TW';
    if (initialLang && !initialLang.startsWith('zh')) {
      await this.loadLocalizedVocabAndTemplates(initialLang);
    }

    for (const scenePath of manifest.builtinScenes) {
      const res = await fetch(`./${scenePath}`);
      const scene = await res.json();
      scene._source = 'builtin';
      this.scenes.set(scene.id, scene);
    }

    for (const charPath of manifest.builtinCharacters) {
      const res = await fetch(`./${charPath}`);
      const char = await res.json();
      char._source = 'builtin';
      this.normalizeCharacterStats(char);
      this.freezeCharacterBaseStats(char);
      this.characters.set(char.id, char);
    }

    this.mergeLocalMods();
  }

  mergeLocalMods() {
    const local = StorageManager.loadLocalMods();
    for (const s of local.scenes) {
      s._source = 'local';
      this.scenes.set(s.id, s);
    }
    for (const c of local.characters) {
      c._source = 'local';
      this.normalizeCharacterStats(c);
      this.freezeCharacterBaseStats(c);
      this.characters.set(c.id, c);
    }
    for (const a of local.actionCards) {
      a._source = 'local';
      normalizeActionCard(a);
      this.actionCards.set(a.id, a);
    }
    for (const i of local.itemCards) {
      i._source = 'local';
      normalizeItemCard(i);
      this.itemCards.set(i.id, i);
    }
    const applyVocabOverlay = (overlay) => {
      if (!overlay) return;
      this.vocab = {
        ...this.vocab,
        ...overlay,
        entries: {
          noun: overlay.entries?.noun || this.vocab.entries?.noun || [],
          adjective: overlay.entries?.adjective || this.vocab.entries?.adjective || [],
          verb: overlay.entries?.verb || this.vocab.entries?.verb || [],
          adverb: overlay.entries?.adverb || this.vocab.entries?.adverb || []
        },
        _source: 'local'
      };
    };
    const applyTemplatesOverlay = (overlay) => {
      if (!overlay) return;
      this.templates = {
        ...this.templates,
        ...overlay,
        observeTemplates: {
          ...(this.templates.observeTemplates || {}),
          ...(overlay.observeTemplates || {})
        },
        templates: Array.isArray(overlay.templates)
          ? overlay.templates
          : this.templates.templates || [],
        _source: 'local'
      };
    };

    const curLang =
      this.activeVocabLang ||
      (typeof document !== 'undefined' ? document.documentElement.lang || 'zh-TW' : 'zh-TW');
    if (local.vocabByLang?.[curLang]) applyVocabOverlay(local.vocabByLang[curLang]);
    if (local.vocab) applyVocabOverlay(local.vocab);

    if (local.templatesByLang?.[curLang]) applyTemplatesOverlay(local.templatesByLang[curLang]);
    if (local.templates) applyTemplatesOverlay(local.templates);

    const del = local.deleted || {};
    (del.scenes || []).forEach((id) => this.scenes.delete(id));
    (del.characters || []).forEach((id) => this.characters.delete(id));
    (del.actionCards || []).forEach((id) => this.actionCards.delete(id));
    (del.itemCards || []).forEach((id) => this.itemCards.delete(id));
  }

  async resetCategoryToBuiltin(category) {
    const cache = StorageManager.loadLocalMods();
    if (!cache.deleted) cache.deleted = { scenes: [], characters: [], actionCards: [], itemCards: [] };

    if (category === 'vocab') {
      delete cache.vocab;
      delete cache.vocabByLang;
    } else if (category === 'templates') {
      delete cache.templates;
      delete cache.templatesByLang;
    } else if (category in cache) {
      cache[category] = [];
      cache.deleted[category] = [];
    }
    StorageManager.saveLocalMods(cache);
    await this.initialize();
  }

  normalizeCharacterStats(char) {
    const st = char.initialStats;
    if (!st) return;
    if (Array.isArray(st.bodyParts)) {
      st.bodyParts = st.bodyParts.map((tuple) => {
        if (!Array.isArray(tuple)) return ['hair', 1.0, 0.0];
        const rawId = String(tuple[0] || 'hair');
        return [
          LEGACY_BODYPART_MAP[rawId] || rawId,
          Math.max(0, Math.min(10, Number(tuple[1] ?? 1.0))),
          Math.max(0, Math.min(10, Number(tuple[2] ?? 0.0)))
        ];
      });
    }
    st.breastSize = Math.max(0, Math.min(4, Math.round(Number(st.breastSize ?? 1))));
    st.nippleAppearance = Math.max(-1, Math.min(3, Math.round(Number(st.nippleAppearance ?? 1))));
    st.labiaAppearance = Math.max(0, Math.min(3, Math.round(Number(st.labiaAppearance ?? 0))));
    st.vaginaState = Math.max(0, Math.min(4, Math.round(Number(st.vaginaState ?? 0))));
    st.skinTone = this.normalizeSkinTone(st.skinTone);
    const clampVec = (vec) =>
      Array.isArray(vec) && vec.length >= 2
        ? [
          Math.max(-1, Math.min(1, Number(vec[0] ?? 0))),
          Math.max(-1, Math.min(1, Number(vec[1] ?? 0)))
        ]
        : [0, 0];
    st.personality = /** @type {[number, number]} */ (clampVec(st.personality));
    st.lifestyle = /** @type {[number, number]} */ (clampVec(st.lifestyle));
    st.libido = /** @type {[number, number]} */ (clampVec(st.libido));
    if (typeof st.traitSeed !== 'number' || Number.isNaN(st.traitSeed)) {
      st.traitSeed = Math.abs(
        String(char.id || 'char')
          .split('')
          .reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) | 0, 1337)
      );
    }
    if (Array.isArray(st.ownedItems)) {
      st.ownedItems = st.ownedItems
        .filter((tuple) => Array.isArray(tuple) && tuple[0])
        .filter((tuple) => (tuple.length >= 3 ? Number(tuple[1] ?? 0) > 0 : true))
        .map((tuple) => [
          String(tuple[0]),
          Math.max(0, Math.min(10, Number(tuple.length >= 3 ? tuple[2] ?? 1.0 : tuple[1] ?? 1.0)))
        ]);
    }
    if (!Array.isArray(st.outfits) || st.outfits.length === 0) {
      st.outfits = [{ items: [], phaseWeights: [1.0, 1.0, 1.0, 1.0, 1.0, 1.0] }];
    } else {
      st.outfits = st.outfits.slice(0, 4).map((o) => {
        const legacyW = Math.max(0, Math.min(10, Number(o?.weight ?? 1.0)));
        const pw =
          Array.isArray(o?.phaseWeights) && o.phaseWeights.length === 6
            ? o.phaseWeights.map((v) => Math.max(0, Math.min(10, Number(v ?? 0))))
            : [legacyW, legacyW, legacyW, legacyW, legacyW, legacyW];
        return {
          items: Array.isArray(o?.items) ? o.items.map(String).filter(Boolean) : [],
          phaseWeights: /** @type {[number, number, number, number, number, number]} */ (pw)
        };
      });
    }
    if (Array.isArray(st.usedActions)) {
      st.usedActions = st.usedActions
        .map((tuple) => normalizeUsedActionTuple(tuple, this.actionCards))
        .filter((tuple) => Boolean(tuple[0]));
    } else {
      st.usedActions = [];
    }

    const derived = deriveCharacterStatsFromQuadrants(st, this.actionCards);
    if (typeof st.hymen !== 'number' || derived.hymen === 0) st.hymen = derived.hymen;
    if (typeof st.vaginaState !== 'number') st.vaginaState = derived.vaginaState;
    if (typeof st.actionLevel !== 'number') st.actionLevel = derived.actionLevel;
    if (typeof st.actionExp !== 'number') st.actionExp = 0;
    if (typeof st.dominanceLevel !== 'number') st.dominanceLevel = derived.dominanceLevel;
    if (typeof st.awareness !== 'number') st.awareness = derived.awareness;

    delete st.eventWeights;
    delete st.bodyParts;
    delete st.availableActions;
    delete st.awarenessRate;
    delete st.acceptance;
    delete st.interveneCount;
    delete st.orgasmCount;
    delete st.vaginalCumCount;
    delete st.analCumCount;
    delete st.topicWeights;
    delete st.likedTopics;
    delete st.dislikedTopics;
    delete st.initialSceneId;
  }

  getDerivedEventWeights(st) {
    return deriveEventWeightsFromQuadrants(st);
  }

  getDerivedBodyParts(st) {
    return deriveBodyPartsFromActions(st, this.actionCards);
  }

  getDerivedAcceptanceAndRate(st) {
    return deriveAcceptanceAndRateFromQuadrants(st);
  }

  summarizeUsedActionCounts(st) {
    return summarizeUsedActionCounts(st);
  }

  normalizeSkinTone(raw) {
    if (typeof raw === 'number' && !Number.isNaN(raw)) {
      return Math.max(0, Math.min(3, Math.round(raw)));
    }
    const text = typeof raw === 'string' ? raw : raw?.['zh-TW'] || raw?.['ja-JP'] || raw?.['en-US'] || '';
    if (text.includes('黑') || text.includes('古銅')) return 3;
    if (text.includes('麥')) return 2;
    if (text.includes('白') || text.includes('雪')) return 0;
    return 1;
  }

  getSkinToneLabel(val) {
    const idx = this.normalizeSkinTone(val);
    const fallbacks = ['白皙', '粉潤', '麥色', '黝黑'];
    return this.t(`data_enum.skin_tone_${idx}`, fallbacks[idx] || '粉潤');
  }

  /**
   * 依膚色階級 (0~3) 取得高光/主色/中間調/陰影色票
   * @param {number | string | Object} val
   */
  getSkinTonePalette(val) {
    const idx = this.normalizeSkinTone(val);
    const palettes = [
      { highlight: '#fff3ea', base: '#fbdcc9', mid: '#ecc0aa', shadow: '#d6a08b', stroke: '#7a4b3a' },
      { highlight: '#fde4d4', base: '#f1bea5', mid: '#dd937c', shadow: '#c47061', stroke: '#4a261d' },
      { highlight: '#ebd0b3', base: '#d9a479', mid: '#be8054', shadow: '#9c5f38', stroke: '#422414' },
      { highlight: '#c49675', base: '#9e6848', mid: '#7d4a2f', shadow: '#5e331e', stroke: '#2c150c' }
    ];
    return palettes[idx] || palettes[1];
  }

  /**
   * 依陰唇外觀階級 (0~3) 取得淺緣/主色/深緣/陰影色票
   * @param {number} val
   */
  getLabiaPalette(val) {
    const idx = Math.max(0, Math.min(3, Math.round(Number(val ?? 0))));
    const palettes = [
      { light: '#f9cbc6', base: '#f09e9b', dark: '#d66e72', stroke: '#7d3437', cleft: '#9b353e' },
      { light: '#f3afa8', base: '#e27c7a', dark: '#bd5258', stroke: '#69282b', cleft: '#82232d' },
      { light: '#df8c8c', base: '#c75d64', dark: '#983942', stroke: '#541e24', cleft: '#6a1922' },
      { light: '#b3666c', base: '#8e3d46', dark: '#63222a', stroke: '#3d1318', cleft: '#471017' }
    ];
    return palettes[idx] || palettes[0];
  }

  freezeCharacterBaseStats(char) {
    if (char.initialStats && typeof char.initialStats === 'object') {
      Object.freeze(char.initialStats);
    }
  }

  getVocabTerm(category, key, random = false) {
    if (category === 'events' || category === 'topics') {
      const eventCat = (this.targets?.categories || []).find((c) => c.id === 'events' || c.id === 'topics');
      const hit = (eventCat?.items || []).find((it) => it.id === String(key));
      if (hit && hit.label) {
        if (typeof hit.label === 'string') return hit.label;
        return hit.label['zh-TW'] || Object.values(hit.label).find(Boolean) || String(key);
      }
      const arr = this.vocab?.events?.[String(key)];
      if (Array.isArray(arr) && arr.length > 0) {
        return random ? arr[Math.floor(Math.random() * arr.length)] : arr[0];
      }
      return this.t(`data_enum.event_${key}`, String(key));
    }
    const catMap = this.vocab?.[category];
    const arr = catMap?.[String(key)];
    if (!Array.isArray(arr) || arr.length === 0) {
      if (category === 'bodyparts') {
        return this.t(`editable_terms.bodyparts.${key}`, String(key));
      }
      return String(key);
    }
    const valid = arr.filter((s) => typeof s === 'string' && s.trim().length > 0);
    if (valid.length === 0) return arr[0] ?? '';
    if (!random) return valid[0];
    const idx = Math.floor(Math.random() * valid.length);
    return valid[idx];
  }

  commitEditorDrafts(drafts) {
    const cache = StorageManager.loadLocalMods();

    if (!cache.deleted) cache.deleted = { scenes: [], characters: [], actionCards: [], itemCards: [] };

    const applyMapDraft = (catKey, mapObj) => {
      const delSet = drafts.deleted?.[catKey];
      if (delSet) {
        for (const delId of delSet) {
          cache[catKey] = (cache[catKey] || []).filter((x) => x.id !== delId);
          if (!cache.deleted[catKey].includes(delId)) cache.deleted[catKey].push(delId);
        }
      }
      for (const entry of mapObj.values()) {
        const clean = this.stripInternalFields(entry);
        cache[catKey] = (cache[catKey] || []).filter((x) => x.id !== clean.id);
        cache[catKey].push(clean);
        cache.deleted[catKey] = (cache.deleted[catKey] || []).filter((id) => id !== clean.id);
      }
    };

    applyMapDraft('scenes', drafts.scenes);
    applyMapDraft('characters', drafts.characters);
    applyMapDraft('actionCards', drafts.actionCards);
    applyMapDraft('itemCards', drafts.itemCards);

    if (drafts.vocab) {
      cache.vocab = this.stripInternalFields(drafts.vocab);
    }
    if (drafts.templates) {
      cache.templates = this.stripInternalFields(drafts.templates);
    }

    StorageManager.saveLocalMods(cache);
    this.mergeLocalMods();
  }

  stripInternalFields(obj) {
    const copy = JSON.parse(JSON.stringify(obj));
    if (copy && typeof copy === 'object' && '_source' in copy) {
      delete copy._source;
    }
    if (copy && typeof copy === 'object' && copy.initialStats && typeof copy.initialStats === 'object') {
      for (const k of DERIVED_CHAR_STAT_KEYS) {
        delete copy.initialStats[k];
      }
    }
    return copy;
  }

  importLocalJsonObject(rawObj, fileName = '') {
    if (!rawObj || typeof rawObj !== 'object') {
      throw new Error('Invalid JSON root');
    }

    const cache = StorageManager.loadLocalMods();
    let importedLabel = '';
    const baseName = String(fileName || '').split(/[\\/]/).pop() || '';
    const vocabLangMatch = baseName.match(/^default_vocab_(zh-TW|ja-JP|en-US)\.json$/i);
    const tplLangMatch = baseName.match(/^default_templates_(zh-TW|ja-JP|en-US)\.json$/i);

    if (Array.isArray(rawObj)) {
      for (const entry of rawObj) {
        this.classifyAndStoreSingle(entry, cache);
      }
      importedLabel = `Array (${rawObj.length})`;
    } else {
      const obj = rawObj;
      if (('entries' in obj && obj.entries && typeof obj.entries === 'object') || ('topics' in obj && 'bodyparts' in obj)) {
        const cleaned = this.stripInternalFields(obj);
        if (vocabLangMatch) {
          if (!cache.vocabByLang || typeof cache.vocabByLang !== 'object') cache.vocabByLang = {};
          cache.vocabByLang[vocabLangMatch[1]] = cleaned;
          importedLabel = baseName;
        } else {
          cache.vocab = cleaned;
          importedLabel = String(obj.id || 'default_vocab');
        }
      } else if ('observeTemplates' in obj || ('templates' in obj && Array.isArray(obj.templates))) {
        const cleaned = this.stripInternalFields(obj);
        if (tplLangMatch) {
          if (!cache.templatesByLang || typeof cache.templatesByLang !== 'object') cache.templatesByLang = {};
          cache.templatesByLang[tplLangMatch[1]] = cleaned;
          importedLabel = baseName;
        } else {
          cache.templates = cleaned;
          importedLabel = String(obj.id || 'default_templates');
        }
      } else if ('scenes' in obj || 'characters' in obj || 'actionCards' in obj || 'itemCards' in obj) {
        if (Array.isArray(obj.scenes)) {
          for (const s of obj.scenes) this.classifyAndStoreSingle(s, cache);
        }
        if (Array.isArray(obj.characters)) {
          for (const c of obj.characters) this.classifyAndStoreSingle(c, cache);
        }
        if (Array.isArray(obj.actionCards)) {
          for (const a of obj.actionCards) this.classifyAndStoreSingle(a, cache);
        }
        if (Array.isArray(obj.itemCards)) {
          for (const i of obj.itemCards) this.classifyAndStoreSingle(i, cache);
        }
        if (obj.vocab && typeof obj.vocab === 'object') {
          cache.vocab = this.stripInternalFields(obj.vocab);
        }
        importedLabel = String(obj.packName || 'Mod Pack');
      } else {
        importedLabel = this.classifyAndStoreSingle(obj, cache);
      }
    }

    StorageManager.saveLocalMods(cache);
    this.mergeLocalMods();
    return importedLabel;
  }

  classifyAndStoreSingle(obj, cache) {
    if (!obj || typeof obj.id !== 'string') {
      throw new Error('Missing id field in JSON');
    }

    const upsertCacheEntry = (catKey, entry) => {
      entry._source = 'local';
      cache[catKey] = (cache[catKey] || []).filter((x) => x.id !== entry.id);
      cache[catKey].push(entry);
      if (Array.isArray(cache.deleted?.[catKey])) {
        cache.deleted[catKey] = cache.deleted[catKey].filter((id) => id !== entry.id);
      }
      return entry.id;
    };

    if ('hotspots' in obj && 'connectedScenes' in obj) {
      return upsertCacheEntry('scenes', obj);
    }

    if ('initialStats' in obj) {
      return upsertCacheEntry('characters', obj);
    }

    if ('actionType' in obj || 'phaseWeights' in obj || 'templates' in obj || 'parentActions' in obj || ('category' in obj && !('itemType' in obj))) {
      normalizeActionCard(obj);
      return upsertCacheEntry('actionCards', obj);
    }

    if ('itemType' in obj) {
      normalizeItemCard(obj);
      return upsertCacheEntry('itemCards', obj);
    }

    throw new Error(`Unrecognized JSON schema for id: ${obj.id}`);
  }
}

export const gameData = new DataLoader();
