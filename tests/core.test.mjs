import test from 'node:test';
import assert from 'node:assert/strict';

// 提供極簡記憶體 localStorage 替身，供測試 StorageManager / DataLoader 使用
const memStorage = new Map();
globalThis.localStorage = {
  getItem: (k) => (memStorage.has(k) ? memStorage.get(k) : null),
  setItem: (k, v) => memStorage.set(k, String(v)),
  removeItem: (k) => memStorage.delete(k),
  clear: () => memStorage.clear()
};

const { StorageManager } = await import('../dist/storage.js');
const {
  DataLoader,
  gameData,
  normalizeActionCard,
  deriveEventWeightsFromQuadrants,
  deriveBodyPartsFromActions,
  deriveAcceptanceAndRateFromQuadrants,
  deriveCharacterStatsFromQuadrants,
  rollAwarenessTrigger,
  computeAwarenessDecay,
  getActionLevelMaxExp,
  computeActionExpGain,
  computeImmoralAwarenessExpBonus,
  computeIntervenePersonalityModifier,
  computeInterveneLibidoSleepScale,
  classifyExhibitionActionScope,
  computeExhibitionSpawnMultiplier,
  computeActionWitnessShockScale,
  computeWitnessReactionOutcome,
  updateRecentPartFocusWindow,
  doesActionCardMatchFocusPart,
  applyActionExpProgress,
  computeOutingWearMultiplier,
  computeDressRecoveryWeightMultiplier
} = await import('../dist/dataLoader.js');
const { I18nManager } = await import('../dist/i18n.js');
const { computeForceMapLayout } = await import('../dist/mapLayout.js');
const {
  computeVitalTelemetry,
  getSomaticLayerProfile,
  buildSomaticStepKeyframes,
  buildVitalOrbHtml
} = await import('../dist/vitalPulse.js');

test('StorageManager: loadMeta returns defaults and persists changes', () => {
  memStorage.clear();
  const meta = StorageManager.loadMeta();
  assert.equal(meta.language, 'zh-TW');
  assert.equal(meta.ageVerified, false);

  meta.ageVerified = true;
  meta.language = 'ja-JP';
  StorageManager.saveMeta(meta);

  const reloaded = StorageManager.loadMeta();
  assert.equal(reloaded.ageVerified, true);
  assert.equal(reloaded.language, 'ja-JP');
});

test('DataLoader: getAgeStage & getHymenStageInt boundaries', () => {
  const loader = new DataLoader();
  assert.equal(loader.getAgeStage(12), 0);
  assert.equal(loader.getAgeStage(16), 1);
  assert.equal(loader.getAgeStage(20), 2);
  assert.equal(loader.getAgeStage(28), 3);

  assert.equal(loader.getHymenStageInt(0), 0);
  assert.equal(loader.getHymenStageInt(0.25), 1);
  assert.equal(loader.getHymenStageInt(0.5), 2);
  assert.equal(loader.getHymenStageInt(0.85), 3);
  assert.equal(loader.getHymenStageInt(1), 4);
});

test('DataLoader: importLocalJsonObject classifies scene without overwriting unrelated data', () => {
  memStorage.clear();
  const loader = new DataLoader();
  const customScene = {
    id: 'scene_test_garden',
    name: { 'zh-TW': '測試庭園' },
    connectedScenes: [],
    hotspots: []
  };

  const label = loader.importLocalJsonObject(customScene);
  assert.ok(label);
  assert.equal(loader.scenes.get('scene_test_garden')?.id, 'scene_test_garden');

  // 匯入行動陣列：新 id 新增、同 id 覆蓋、其餘保留，並解除 deleted 標記
  loader.actionCards.set('act_keep', { id: 'act_keep', actionType: 'daily', name: { 'zh-TW': '保留' } });
  loader.actionCards.set('act_old', { id: 'act_old', actionType: 'daily', name: { 'zh-TW': '舊行動' } });
  loader.actionCards.set('act_deleted', { id: 'act_deleted', actionType: 'daily', name: { 'zh-TW': '被刪' } });
  const modsCache = StorageManager.loadLocalMods();
  modsCache.deleted = { scenes: [], characters: [], actionCards: ['act_deleted'], itemCards: [] };
  StorageManager.saveLocalMods(modsCache);
  loader.mergeLocalMods();
  assert.equal(loader.actionCards.has('act_deleted'), false);

  loader.importLocalJsonObject([
    { id: 'act_old', name: { 'zh-TW': '覆蓋行動' }, actionType: 'lewd' },
    { id: 'act_new', name: { 'zh-TW': '新增行動' }, actionType: 'daily' },
    { id: 'act_deleted', name: { 'zh-TW': '復活行動' }, actionType: 'daily' }
  ]);
  assert.equal(loader.actionCards.get('act_keep')?.name['zh-TW'], '保留');
  assert.equal(loader.actionCards.get('act_old')?.name['zh-TW'], '覆蓋行動');
  assert.equal(loader.actionCards.get('act_new')?.name['zh-TW'], '新增行動');
  assert.equal(loader.actionCards.get('act_deleted')?.name['zh-TW'], '復活行動');
});

test('I18nManager: t() falls back to zh-TW when current language is empty or missing', () => {
  const manager = new I18nManager();
  manager.dictionaries['zh-TW'] = {
    menu: { start: '開始遊戲', greet: '歡迎，{name}' }
  };
  manager.dictionaries['en-US'] = {
    menu: { start: '', greet: 'Hello, {name}' }
  };

  manager.currentLang = 'en-US';
  assert.equal(manager.t('menu.start'), '開始遊戲');
  assert.equal(manager.t('menu.greet', { name: 'Elena' }), 'Hello, Elena');
  assert.equal(manager.t('menu.unknown_key'), 'menu.unknown_key');
});

test('I18nManager: resolve() handles string and LocalizedString fallback', () => {
  const manager = new I18nManager();
  manager.currentLang = 'ja-JP';

  assert.equal(manager.resolve('純字串'), '純字串');
  assert.equal(manager.resolve({ 'zh-TW': '繁中標題', 'ja-JP': '' }), '繁中標題');
  assert.equal(manager.resolve({ 'zh-TW': '繁中標題', 'ja-JP': '日本語' }), '日本語');
});

test('I18nManager: usedVocabWeights decays and expires at >= 1', () => {
  const manager = new I18nManager();
  manager.recordUsedVocabWord('測試詞');
  assert.equal(manager.usedVocabWeights.get('測試詞'), 0.01);

  for (let i = 0; i < 4; i++) {
    manager.advanceUsedVocabWeights();
  }
  assert.equal(manager.usedVocabWeights.get('測試詞'), 0.81);

  manager.advanceUsedVocabWeights();
  assert.equal(manager.usedVocabWeights.has('測試詞'), false);
});

test('vitalPulse: computeVitalTelemetry scales bpm and somaticStyle accurately', () => {
  const calm = computeVitalTelemetry({
    charId: 'char_test',
    st: { personality: [0.5, 0.5], bodyParts: [], orgasmCount: 0 },
    equippedCostumes: { top: 'a', bottom: 'b', bra: 'c', panties: 'd' }
  });
  assert.equal(calm.somaticMode, 'idle');
  assert.ok(calm.bpm >= 52 && calm.bpm <= 75);

  const fierce = computeVitalTelemetry({
    charId: 'char_test',
    st: { personality: [-0.8, -0.5], bodyParts: [['hair', 1, 80, []]], orgasmCount: 3 },
    equippedCostumes: {},
    activeSomatosensory: { charId: 'char_test', mode: 'insert', expiresAt: Date.now() + 60000 }
  });
  assert.equal(fierce.somaticMode, 'insert');
  assert.equal(fierce.somaticStyle, 'insert-fierce');
  assert.ok(fierce.arousal >= 8.5 && fierce.arousal <= 10);
  assert.ok(fierce.bpm > calm.bpm);
});

test('vitalPulse: buildSomaticStepKeyframes & buildVitalOrbHtml produce valid structures', () => {
  const prof = getSomaticLayerProfile('oral', 6);
  assert.equal(prof.coreSwapXY, true);

  const kf = buildSomaticStepKeyframes({ style: 'deep_oral', peak: 1.2 }, 0.92, 0.96, 60, prof, true);
  assert.equal(kf.core.length, 4);
  assert.equal(kf.inner.length, 4);
  assert.equal(kf.cleft.length, 4);

  const orbHtml = buildVitalOrbHtml('impact', {
    breathSec: 2.0,
    heartSec: 0.6,
    somaticMode: 'oral',
    somaticStyle: 'oral',
    somaticSec: 0.8
  });
  assert.ok(orbHtml.includes('mode-impact'));
  assert.ok(orbHtml.includes('somatic-oral'));
});

test('I18nManager: personalityZone 3x3 (9-zone) overlapping matching works cleanly', () => {
  const i18n = new I18nManager();

  // 中心 [0, 0] 應命中 mid_neutral
  const centerZones = i18n.getPersonalityZones([0, 0]);
  assert.deepEqual(centerZones, ['mid_neutral']);

  // 坦率且性格平和 [-0.15, 0.85] 應命中 mid_frank
  const midFrank = i18n.getPersonalityZones([-0.15, 0.85]);
  assert.deepEqual(midFrank, ['mid_frank']);

  // 邊界重疊 [-0.35, -0.35] 應同時命中 weak_hide、weak_neutral、mid_hide、mid_neutral
  const overlapZones = i18n.getPersonalityZones([-0.35, -0.35]);
  assert.ok(overlapZones.includes('weak_hide'));
  assert.ok(overlapZones.includes('weak_neutral'));
  assert.ok(overlapZones.includes('mid_hide'));
  assert.ok(overlapZones.includes('mid_neutral'));

  // matchesVocabConditions 對 personalityZone 支援陣列成員匹配
  const cond = [{ field: 'personalityZone', op: '=', value: 'mid_frank' }];
  assert.equal(i18n.matchesVocabConditions(cond, { personality: [-0.15, 0.85] }), true);
  assert.equal(i18n.matchesVocabConditions(cond, { personality: [0.85, -0.85] }), false);
});

test('I18nManager: bodyShapeZone 9-grid matching handles height and BMI cleanly', () => {
  const i18n = new I18nManager();

  // 128cm / 26kg (BMI ~ 15.87) -> short_slim
  assert.equal(i18n.getBodyShapeZone(128, 26), 'short_slim');
  // 152cm / 45kg (BMI ~ 19.48) -> medium_balanced
  assert.equal(i18n.getBodyShapeZone(152, 45), 'medium_balanced');
  // 167cm / 54kg (BMI ~ 19.36) -> tall_balanced
  assert.equal(i18n.getBodyShapeZone(167, 54), 'tall_balanced');
  // 165cm / 65kg (BMI ~ 23.88) -> tall_plump
  assert.equal(i18n.getBodyShapeZone(165, 65), 'tall_plump');

  const cond = [{ field: 'bodyShapeZone', op: '=', value: 'medium_balanced' }];
  assert.equal(i18n.matchesVocabConditions(cond, { heightCm: 152, weightKg: 45 }), true);
  assert.equal(i18n.matchesVocabConditions(cond, { heightCm: 128, weightKg: 26 }), false);
});

test('DataLoader & I18nManager: skinTone 0~3 normalization and condition matching work', () => {
  const loader = new DataLoader();
  assert.equal(loader.normalizeSkinTone(0), 0);
  assert.equal(loader.normalizeSkinTone({ 'zh-TW': '粉裡透紅' }), 1);
  assert.equal(loader.normalizeSkinTone({ 'zh-TW': '小麥色' }), 2);
  assert.equal(loader.normalizeSkinTone({ 'zh-TW': '黝黑' }), 3);
  assert.equal(loader.getSkinToneLabel(1), '粉潤');

  const i18n = new I18nManager();
  const cond = [{ field: 'skinTone', op: '=', value: 1 }];
  assert.equal(i18n.matchesVocabConditions(cond, { skinTone: 1 }), true);
  assert.equal(i18n.matchesVocabConditions(cond, { skinTone: 0 }), false);
});

test('I18nManager: hotspot targets resolve scene hotspot name and fallback when missing in scene', () => {
  const i18n = new I18nManager();
  const prevTemplates = gameData.templates;
  try {
    gameData.templates = {
      id: 'test_templates',
      templates: [
        {
          type: 'observe',
          keywords: ['vagina', 'labia_appearance'],
          text: '{data:charName}躺在{noun:hotspot_flat}上敞開雙腿'
        },
        {
          type: 'observe',
          keywords: ['vagina'],
          text: '{data:charName}原地站立接受觀察'
        }
      ]
    };

    const charDef = { id: 'c1', name: { 'zh-TW': '梨月' } };
    const stats = { age: 16 };

    // 場景有 hotspot_flat 時：命中最高關鍵字數模板並代入天蓬床
    const bedroom = {
      hotspots: [{ id: 'hs_bed', name: { 'zh-TW': '天蓬床' }, targetTypes: ['hotspot_flat'] }]
    };
    const withFlat = i18n.renderCompositeTemplate({
      type: 'observe',
      keywords: ['vagina', 'labia_appearance'],
      charDef,
      stats,
      context: { scene: bedroom }
    });
    assert.ok(withFlat.includes('梨月躺在天蓬床上敞開雙腿'));

    // 場景只有 hotspot_upright、沒有 hotspot_flat 時：自動遞選為不含缺失熱區目標的模板
    const hall = {
      hotspots: [{ id: 'hs_clock', name: { 'zh-TW': '古董立鐘' }, targetTypes: ['hotspot_upright'] }]
    };
    const withoutFlat = i18n.renderCompositeTemplate({
      type: 'observe',
      keywords: ['vagina', 'labia_appearance'],
      charDef,
      stats,
      context: { scene: hall }
    });
    assert.equal(withoutFlat, '梨月原地站立接受觀察。');
  } finally {
    gameData.templates = prevTemplates;
  }
});

test('I18nManager: condition-count weighting favors specific entries and allows fallback after decay', () => {
  const i18n = new I18nManager();
  const prevVocab = gameData.vocab;
  try {
    gameData.vocab = {
      id: 'test_vocab',
      entries: {
        noun: [],
        adjective: [],
        verb: [],
        adverb: [
          {
            text: '專屬詞',
            conditions: [
              { field: 'awareness', op: '>=', value: 50 },
              { field: 'acceptance', op: '<=', value: -30 }
            ],
            targets: ['personality_emotion']
          },
          {
            text: '次層詞',
            conditions: [{ field: 'awareness', op: '>=', value: 50 }],
            targets: ['personality_emotion']
          }
        ]
      }
    };

    const stats = { awareness: 80, acceptance: -50 };
    // 連續抽取 20 次應能同時抽到高權重的「專屬詞」，且當專屬詞衰減為 0.01 時「次層詞」也能被輪替抽出
    const counts = { '專屬詞': 0, '次層詞': 0 };
    for (let i = 0; i < 30; i++) {
      const picked = i18n.pickConditionalVocab('adverb', 'personality_emotion', stats);
      if (picked === '專屬詞' || picked === '次層詞') counts[picked]++;
    }
    assert.ok(counts['專屬詞'] > 0, 'should pick higher-condition entry');
    assert.ok(counts['次層詞'] > 0, 'should allow lower-condition entry after decay');
  } finally {
    gameData.vocab = prevVocab;
  }
});

test('I18nManager: $item_wear and $item_strip resolve item.garmentStyle to style_<style>_wear / _strip verbs', () => {
  const i18n = new I18nManager();
  const prevVocab = gameData.vocab;
  try {
    gameData.vocab = {
      id: 'test_garment_vocab',
      entries: {
        noun: [],
        adjective: [],
        adverb: [],
        verb: [
          { text: '解開鈕扣', targets: ['style_button_front_strip'], conditions: [] },
          { text: '扣上鈕扣', targets: ['style_button_front_wear'], conditions: [] },
          { text: '拉下拉鍊', targets: ['style_zipper_strip'], conditions: [] }
        ]
      }
    };

    const charDef = { id: 'char_test', name: { 'zh-TW': '梨月' } };
    const stats = { awareness: 0, acceptance: 0 };
    const buttonTop = { id: 'item_shirt', itemType: 'costume', garmentStyle: 'button_front', name: { 'zh-TW': '白襯衫' } };
    const zipperSkirt = { id: 'item_skirt', itemType: 'costume', garmentStyle: 'zipper', name: { 'zh-TW': '百褶裙' } };

    assert.equal(
      i18n.interpolateVocabTags('{data:charName}{verb:$item_strip}{data:topItem}', charDef, stats, {
        item: buttonTop,
        topItemName: '白襯衫'
      }),
      '梨月解開鈕扣白襯衫'
    );
    assert.equal(
      i18n.interpolateVocabTags('{verb:道具穿上}', charDef, stats, { item: buttonTop }),
      '扣上鈕扣'
    );
    assert.equal(
      i18n.interpolateVocabTags('{verb:道具脫下}', charDef, stats, { item: zipperSkirt }),
      '拉下拉鍊'
    );
  } finally {
    gameData.vocab = prevVocab;
  }
});

test('DataLoader & I18nManager: character memory slimming and event hotspot behavior rendering work', () => {
  const legacyChar = {
    initialStats: {
      lifestyle: [-0.8, 0.4],
      libido: [0.2, 0.3],
      traitSeed: 12345,
      topicWeights: {
        topic_0: [0.3, 0.3, 0.3, 0.3, 0.3, 0.3]
      }
    }
  };
  gameData.normalizeCharacterStats(legacyChar);
  assert.equal(legacyChar.initialStats.topicWeights, undefined);
  assert.equal(legacyChar.initialStats.eventWeights, undefined);
  assert.equal(legacyChar.initialStats.bodyParts, undefined);
  assert.equal(legacyChar.initialStats.interveneCount, undefined);
  assert.equal(legacyChar.initialStats.orgasmCount, undefined);
  assert.equal(legacyChar.initialStats.vaginalCumCount, undefined);
  assert.equal(legacyChar.initialStats.analCumCount, undefined);

  const ew = deriveEventWeightsFromQuadrants(legacyChar.initialStats);
  assert.equal(ew.sleep.length, 6);
  assert.equal(ew.lewd.length, 6);

  const i18n = new I18nManager();
  const prevTemplates = gameData.templates;
  const prevVocab = gameData.vocab;
  try {
    gameData.vocab = {
      id: 'test_event_vocab',
      entries: {
        noun: [{ text: '話題', targets: ['social'], conditions: [] }],
        adjective: [],
        verb: [{ text: '駐足', targets: ['hotspot_upright'], conditions: [] }],
        adverb: [{ text: '冷靜', targets: ['personality_emotion'], conditions: [] }]
      }
    };
    gameData.templates = {
      id: 'test_event_templates',
      templates: [
        {
          type: 'behavior',
          keywords: ['social'],
          text: '{data:charName}{verb:$hotspot}在{noun:$hotspot}前，{adv:personality_emotion}地聊著{noun:social}'
        },
        {
          type: 'behavior',
          keywords: ['social'],
          text: '{data:charName}{adv:personality_emotion}地聊著{noun:social}'
        }
      ]
    };
    const paintingHotspot = {
      id: 'hs_painting',
      name: { 'zh-TW': '古典油畫掛畫' },
      targetTypes: ['hotspot_upright', 'social']
    };
    const hallScene = { hotspots: [paintingHotspot] };
    const charDef = { id: 'char_rigetsu', name: { 'zh-TW': '梨月' } };
    const out = i18n.renderCompositeTemplate({
      type: 'behavior',
      keywords: ['social'],
      charDef,
      stats: { age: 22, skinTone: 0, personality: [0, 0] },
      context: { scene: hallScene, hotspot: paintingHotspot }
    });
    assert.ok(
      out === '梨月駐足在古典油畫掛畫前，冷靜地聊著話題。' ||
        out === '梨月冷靜地聊著話題。'
    );
    const outNoHotspot = i18n.renderCompositeTemplate({
      type: 'behavior',
      keywords: ['social'],
      charDef,
      stats: { age: 22, skinTone: 0, personality: [0, 0] },
      context: { scene: hallScene, hotspot: null }
    });
    assert.equal(outNoHotspot, '梨月冷靜地聊著話題。');
  } finally {
    gameData.templates = prevTemplates;
    gameData.vocab = prevVocab;
  }
});

test('StorageManager: scene whitelist supports 6-phase filtering and legacy string entries', () => {
  const sceneWithPhases = {
    id: 'scene_test',
    characterWhitelist: [
      { charId: 'char_rigetsu', phases: [5, 6] },
      'char_rika'
    ]
  };
  assert.equal(StorageManager.isCharacterAllowedInScene('char_rigetsu', sceneWithPhases, null, 1), false);
  assert.equal(StorageManager.isCharacterAllowedInScene('char_rigetsu', sceneWithPhases, null, 5), true);
  assert.equal(StorageManager.isCharacterAllowedInScene('char_rigetsu', sceneWithPhases, null, 6), true);
  assert.equal(StorageManager.isCharacterAllowedInScene('char_rika', sceneWithPhases, null, 2), true);
  assert.equal(StorageManager.isCharacterAllowedInScene('char_elena', sceneWithPhases, null, 5), false);
});

test('StorageManager: recordCharacterStatMutation safely handles undefined initialStats fields', () => {
  const run = {
    day: 1,
    phase: 1,
    currentSceneId: 'scene_hall',
    enabledSceneIds: ['scene_hall'],
    enabledCharIds: ['char_test'],
    charDeltas: {},
    sceneWhitelistDeltas: {},
    stagedDiffs: [],
    commits: [],
    logs: []
  };
  const charDef = { id: 'char_test', initialStats: { age: 18 } };
  StorageManager.recordCharacterStatMutation(run, charDef, 'currentSceneId', 'scene_hall');
  StorageManager.recordCharacterStatMutation(run, charDef, 'currentHotspotId', 'hs_painting');
  assert.equal(run.charDeltas.char_test.currentSceneId, 'scene_hall');
  assert.equal(run.charDeltas.char_test.currentHotspotId, 'hs_painting');
});

test('StorageManager: commits only record once on phase transition and rewind restores last action state', () => {
  const run = {
    slotId: 1,
    savedAt: '',
    day: 1,
    phase: 1,
    currentSceneId: 'scene_hall',
    enabledSceneIds: ['scene_hall'],
    enabledCharIds: ['char_test'],
    charDeltas: {},
    sceneWhitelistDeltas: {},
    stagedDiffs: [],
    commits: [],
    itemDailyUses: {},
    logs: ['day 1 phase 1']
  };
  const charDef = { id: 'char_test', initialStats: { awareness: 0 } };

  // 階段內操作不會自動建立時光機節點
  StorageManager.recordCharacterStatMutation(run, charDef, 'awareness', 15);
  StorageManager.recordCharacterStatMutation(run, charDef, 'awareness', 30);
  assert.equal(run.commits.length, 0);

  // 進入下一階段時只建立 1 筆前階段 (D1-P1) 至最後操作 (awareness=30) 的紀錄
  StorageManager.commitPhaseNode(run, 'D1 P1 end');
  run.phase = 2;
  StorageManager.recordCharacterStatMutation(run, charDef, 'awareness', 55);
  assert.equal(run.commits.length, 1);
  assert.equal(run.commits[0].day, 1);
  assert.equal(run.commits[0].phase, 1);
  assert.equal(run.commits[0].diffs[0][3], 30);

  // 回溯至該節點應還原至 awareness=30 與 D1-P1，並保留該節點以供再次回溯當階段
  const ok = StorageManager.rewindToCommit(run, 0);
  assert.equal(ok, true);
  assert.equal(run.day, 1);
  assert.equal(run.phase, 1);
  assert.equal(run.charDeltas.char_test.awareness, 30);
  assert.equal(run.commits.length, 1);
});

test('mapLayout: computeForceMapLayout is deterministic and resolves all rectangle overlaps', () => {
  const nodes = Array.from({ length: 10 }, (_, i) => ({
    id: `scene_${i}`,
    w: 122,
    h: i % 2 === 0 ? 58 : 34
  }));
  const edges = [
    ['scene_0', 'scene_1'],
    ['scene_0', 'scene_2'],
    ['scene_0', 'scene_3'],
    ['scene_0', 'scene_4'],
    ['scene_0', 'scene_5'],
    ['scene_0', 'scene_6'],
    ['scene_0', 'scene_7'],
    ['scene_7', 'scene_8'],
    ['scene_8', 'scene_9']
  ];
  const layout1 = computeForceMapLayout({ nodes, edges, width: 720, height: 340, padding: 10 });
  const layout2 = computeForceMapLayout({ nodes, edges, width: 720, height: 340, padding: 10 });
  assert.deepEqual(layout1, layout2);

  for (let i = 0; i < layout1.length; i++) {
    const a = layout1[i];
    assert.ok(a.x >= a.w / 2 && a.x <= 720 - a.w / 2, 'node within horizontal bounds');
    assert.ok(a.y >= a.h / 2 && a.y <= 340 - a.h / 2, 'node within vertical bounds');
    for (let j = i + 1; j < layout1.length; j++) {
      const b = layout1[j];
      const overlapX = (a.w + b.w) / 2 + 10 - Math.abs(a.x - b.x);
      const overlapY = (a.h + b.h) / 2 + 10 - Math.abs(a.y - b.y);
      assert.ok(overlapX <= 0.01 || overlapY <= 0.01, `nodes ${a.id} and ${b.id} must not overlap`);
    }
  }
});

test('deriveBodyPartsFromActions: prevents all weights reaching 10.0 while allowing sensitivities to reach 10.0', () => {
  const actionsMap = new Map([
    [
      'act_all',
      normalizeActionCard({
        id: 'act_all',
        category: 'lewd',
        bodyParts: {
          hair: [4, 4], neck: [4, 4], mouth: [4, 4], chest: [4, 4], nipple: [4, 4], waist: [4, 4],
          hips: [4, 4], vagina: [4, 4], anus: [4, 4], thigh: [4, 4], foot: [4, 4]
        }
      })
    ]
  ]);
  const legacyMigrated = normalizeActionCard({
    id: 'act_legacy',
    category: 'intimate',
    rarity: 2,
    phaseCost: 1,
    itemSlots: 2,
    allowedItemTypes: ['toy'],
    tags: ['intimate'],
    bodyPartWeights: { vagina: 3 },
    bodyPartSens: { vagina: 4, chest: 2 }
  });
  assert.equal(legacyMigrated.actionType, 'lewd');
  assert.equal(legacyMigrated.category, undefined);
  assert.equal(legacyMigrated.rarity, undefined);
  assert.equal(legacyMigrated.phaseCost, undefined);
  assert.equal(legacyMigrated.itemSlots, undefined);
  assert.equal(legacyMigrated.allowedItemTypes, undefined);
  assert.equal(legacyMigrated.tags, undefined);
  assert.deepEqual(legacyMigrated.bodyParts, { vagina: [3, 4], chest: [0, 2] });
  assert.equal(legacyMigrated.bodyPartWeights, undefined);
  assert.equal(legacyMigrated.bodyPartSens, undefined);

  const costumeAct = normalizeActionCard({
    id: 'act_costume_test',
    actionType: 'daily',
    costumeChanges: { top: 'strip', panties: 'wear', bottom: 'invalid', unknown: 'strip' }
  });
  assert.deepEqual(costumeAct.costumeChanges, { top: 'strip', panties: 'wear' });
  const unchangedAct = normalizeActionCard({
    id: 'act_no_costume',
    actionType: 'daily',
    costumeChanges: {}
  });
  assert.equal(unchangedAct.costumeChanges, undefined);
  const st = {
    libido: [0.6, 0.8],
    breastSize: 2,
    traitSeed: 4242,
    usedActions: [['act_all', 9999, 5000, 1000, 0]]
  };
  const parts = deriveBodyPartsFromActions(st, actionsMap);
  assert.equal(parts.length, 11);
  assert.ok(parts.every(([, w]) => w < 10.0), 'soft-scaled weights should not saturate all to 10.0');
  assert.ok(parts.every(([, , s]) => s === 10.0), 'extreme usage/orgasms can saturate all sensitivities to 10.0');

  // 7 天 × 6 階段 × 2 次 Lv4 敏感度行動（共 84 次）將敏感度從 1.0 調教至 10.0
  const baseParts = deriveBodyPartsFromActions(
    { libido: [0, 0], breastSize: 1, traitSeed: 4242, usedActions: [] },
    actionsMap
  );
  const after84Parts = deriveBodyPartsFromActions(
    { libido: [0, 0], breastSize: 1, traitSeed: 4242, usedActions: [['act_all', 84, 0, 0, 0]] },
    actionsMap
  );
  const after1Parts = deriveBodyPartsFromActions(
    { libido: [0, 0], breastSize: 1, traitSeed: 4242, usedActions: [['act_all', 1, 0, 0, 0]] },
    actionsMap
  );
  const baseVag = baseParts.find(([bp]) => bp === 'vagina');
  const oneVag = after1Parts.find(([bp]) => bp === 'vagina');
  const maxVag = after84Parts.find(([bp]) => bp === 'vagina');
  assert.ok(oneVag[2] - baseVag[2] <= 0.2, 'single Lv4 action should only slightly increase sensitivity');
  assert.ok(oneVag[1] - baseVag[1] <= 0.2, 'single Lv4 action should only slightly increase weight');
  assert.equal(maxVag[2], 10.0, '84 Lv4 actions (7 days * 6 phases * 2/phase) should train sensitivity to 10.0');
});

test('rollAwarenessTrigger & computeAwarenessDecay: threshold, acceptance ranges, and streak exponential decay work', () => {
  assert.equal(rollAwarenessTrigger(49, 0, () => 0).triggered, false);

  const bothRange = rollAwarenessTrigger(100, 0, () => 0.01);
  assert.equal(bothRange.triggered, true);
  assert.equal(bothRange.actionLevelDelta, 0);
  assert.ok(bothRange.dominanceLevelDelta >= 1 && bothRange.dominanceLevelDelta <= 10);

  const highAcc = rollAwarenessTrigger(100, 80, () => 0.99);
  assert.equal(highAcc.triggered, true);
  assert.equal(highAcc.actionLevelDelta, 0);
  assert.ok(highAcc.dominanceLevelDelta >= 1 && highAcc.dominanceLevelDelta <= 10);

  let callIdx = 0;
  const seqRng = () => [0.0, 0.99][callIdx++ % 2];
  const highAccRollHigh = rollAwarenessTrigger(100, 100, seqRng);
  assert.equal(highAccRollHigh.triggered, true);
  assert.equal(highAccRollHigh.actionLevelDelta, 0);
  assert.ok(highAccRollHigh.dominanceLevelDelta >= 1);

  const lowAcc = rollAwarenessTrigger(100, -80, () => 0.01);
  assert.equal(lowAcc.triggered, true);
  assert.equal(lowAcc.actionLevelDelta, 0);

  // acceptance = -100 -> baseDecay = 1, streak 1 -> -1, streak 3 -> -round(1 * 1.3^2) = -2
  assert.equal(computeAwarenessDecay(50, -100, 1), 49);
  assert.equal(computeAwarenessDecay(50, -100, 3), 48);
  // acceptance = 100 -> baseDecay = 10, streak 1 -> -10, streak 2 -> -13
  assert.equal(computeAwarenessDecay(50, 100, 1), 40);
  assert.equal(computeAwarenessDecay(50, 100, 2), 37);
});

test('ActionProficiency: getActionLevelMaxExp, computeActionExpGain (weight only + first-time 10x), and applyActionExpProgress work', () => {
  assert.equal(getActionLevelMaxExp(1), 10);
  assert.equal(getActionLevelMaxExp(2), 24);
  assert.equal(getActionLevelMaxExp(60), 208);

  // 僅計權重，不計敏感度；首次行動 10 倍
  assert.equal(computeActionExpGain({ level: 88, bodyParts: { vagina: [0, 4], hips: [0, 2] } }), 0);
  assert.equal(computeActionExpGain({ level: 88, bodyParts: { vagina: [0, 4], hips: [0, 2] } }, { isFirstTime: true }), 0);
  assert.equal(computeActionExpGain({ level: 1, bodyParts: { chest: [1, 0] } }), 1);
  assert.equal(computeActionExpGain({ level: 1, bodyParts: { chest: [1, 0] } }, { isFirstTime: true }), 10);
  assert.equal(computeActionExpGain({ level: 72, bodyParts: { vagina: [4, 3], hips: [3, 2], chest: [2, 1] } }), 60);

  const lvUp = applyActionExpProgress(1, 6, 6);
  assert.equal(lvUp.actionLevel, 2);
  assert.equal(lvUp.actionExp, 2);
  assert.equal(lvUp.leveledUp, true);
  assert.equal(lvUp.maxExp, 24);

  const multiUp = applyActionExpProgress(1, 0, 146);
  assert.equal(multiUp.actionLevel, 5);
  assert.equal(multiUp.leveledUp, true);
});

test('I18nManager: pickActionBodyPartByLevels picks max without decay for behavior and sets 0.01 for observe', () => {
  const i18n = new I18nManager();
  const levels = { vagina: 4, nipple: 2, chest: 1 };
  const obsPool = new Map(Object.entries(levels));

  assert.equal(i18n.pickActionBodyPartByLevels(levels, 'max', obsPool), 'vagina');
  // 行為取最高部位不應調低 obsPool 的重抽權重
  assert.equal(obsPool.get('vagina'), 4);

  const firstObs = i18n.pickActionBodyPartByLevels(levels, 'weighted_decay', obsPool);
  assert.ok(firstObs in levels);
  assert.equal(obsPool.get(firstObs), 0.01);

  // 僅有單一部位時，設為 0.01 仍可保底抽到該部位
  const singlePool = new Map([['vagina', 4]]);
  assert.equal(i18n.pickActionBodyPartByLevels({ vagina: 4 }, 'weighted_decay', singlePool), 'vagina');
  assert.equal(singlePool.get('vagina'), 0.01);
  assert.equal(i18n.pickActionBodyPartByLevels({ vagina: 4 }, 'weighted_decay', singlePool), 'vagina');
});

test('I18nManager: renderActionTemplateList prioritizes behavior templates over observe and runs observe combo when observe-only', () => {
  const i18n = new I18nManager();
  const prevTemplates = gameData.templates;
  try {
    gameData.templates = {
      id: 'test_act_tpls',
      templates: [
        { id: 'tpl_b1', type: 'behavior', text: '{data:charName}執行行為' },
        { id: 'tpl_o1', type: 'observe', text: '觀察一' },
        { id: 'tpl_o2', type: 'observe', text: '觀察二' }
      ]
    };
    const charDef = { id: 'c1', name: { 'zh-TW': '梨月' } };
    const stats = { age: 16 };

    const mixedCard = {
      id: 'act_mix',
      templates: [
        ['tpl_b1', 0.1],
        ['tpl_o1', 10.0]
      ]
    };
    const outMixed = i18n.renderActionTemplateList(mixedCard, charDef, stats, {});
    assert.ok(outMixed.includes('梨月執行行為'), 'behavior template must always be selected as main when present');

    const obsOnlyCard = {
      id: 'act_obs',
      templates: [
        ['tpl_o1', 1.0],
        ['tpl_o2', 1.0]
      ]
    };
    const outObs = i18n.renderActionTemplateList(obsOnlyCard, charDef, stats, {});
    assert.ok(outObs === '觀察一。' || outObs === '觀察二。' || outObs.includes('，'));
  } finally {
    gameData.templates = prevTemplates;
  }
});

test('Quadrants: sleepy lowers awarenessRate and low libido reduces erogenous base weights', () => {
  const sleepyRate = deriveAcceptanceAndRateFromQuadrants({
    personality: [0, 0],
    lifestyle: [-1.0, 0],
    libido: [0, 0],
    age: 16
  }).awarenessRate;
  const normalRate = deriveAcceptanceAndRateFromQuadrants({
    personality: [0, 0],
    lifestyle: [0.5, 0],
    libido: [0, 0],
    age: 16
  }).awarenessRate;
  assert.ok(sleepyRate < normalRate, 'sleepy character should have lower awarenessRate');

  const lowLibidoParts = deriveBodyPartsFromActions({
    libido: [-0.95, 0.2],
    breastSize: 2,
    traitSeed: 10241,
    usedActions: []
  });
  const partMap = new Map(lowLibidoParts.map(([bp, w]) => [bp, w]));
  const erogenousAvg = ['chest', 'nipple', 'hips', 'vagina', 'anus']
    .reduce((s, bp) => s + (partMap.get(bp) || 0), 0) / 5;
  const normalAvg = ['hair', 'neck', 'mouth', 'waist', 'thigh', 'foot']
    .reduce((s, bp) => s + (partMap.get(bp) || 0), 0) / 6;
  assert.ok(erogenousAvg < normalAvg * 0.5, 'low libido character erogenous base weights should be much lower than normal parts');

  const highLibidoParts = deriveBodyPartsFromActions({
    libido: [0.95, 0.8],
    breastSize: 4,
    traitSeed: 30723,
    usedActions: []
  });
  const highSortedTop6 = [...highLibidoParts]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([bp]) => bp);
  assert.ok(highSortedTop6.includes('hips'), 'high libido character without masturbation should have hips in top 6');
  assert.ok(highSortedTop6.includes('chest'), 'high libido character without masturbation should have chest in top 6');
  const highMinIntimate = Math.min(
    ...highLibidoParts.filter(([bp]) => ['nipple', 'vagina', 'anus'].includes(bp)).map(([, w]) => w)
  );
  const highMaxW = Math.max(...highLibidoParts.map(([, w]) => w));
  const highMinW = Math.min(...highLibidoParts.map(([, w]) => w));
  assert.ok(highMinIntimate >= 1.8, 'high libido untrained nipple/vagina/anus should also rise significantly');
  assert.ok(highMaxW - highMinW <= 1.5, 'high libido body part weights should converge close to balanced');

  // 驗證非淫蕩角色排序：頭髮≒足部 >= 頸部 > 大腿≒腰部≒口腔 > 臀部 > 胸部 > 乳頭 > 肛門 >= 陰道
  const w = (bp) => partMap.get(bp) || 0;
  assert.ok(w('hair') >= w('neck') && w('foot') >= w('neck'), 'hair/foot >= neck');
  assert.ok(
    w('neck') > w('thigh') && w('neck') > w('waist') && w('neck') > w('mouth'),
    'neck > thigh/waist/mouth'
  );
  assert.ok(
    w('thigh') > w('hips') && w('waist') > w('hips') && w('mouth') > w('hips'),
    'thigh/waist/mouth > hips'
  );
  assert.ok(w('hips') > w('chest'), 'hips > chest');
  assert.ok(w('chest') > w('nipple'), 'chest > nipple');
  assert.ok(w('nipple') > w('anus'), 'nipple > anus');
  assert.ok(w('anus') >= w('vagina'), 'anus >= vagina');

  const domAge8 = deriveCharacterStatsFromQuadrants({ age: 8, personality: [0, 0], lifestyle: [0, 0], libido: [0, 0] }).dominanceLevel;
  const domAge13 = deriveCharacterStatsFromQuadrants({ age: 13, personality: [0, 0], lifestyle: [0, 0], libido: [0, 0] }).dominanceLevel;
  const domAge18 = deriveCharacterStatsFromQuadrants({ age: 18, personality: [0, 0], lifestyle: [0, 0], libido: [0, 0] }).dominanceLevel;
  assert.equal(domAge8, 12, '8-year-old base dominanceLevel should be Lv12');
  assert.equal(domAge18, 2, '18-year-old base dominanceLevel should be Lv2');
  assert.ok(domAge8 - domAge13 > domAge13 - domAge18, 'dominanceLevel should increase exponentially as age decreases');

  const testActions = new Map([
    ['act_ins', normalizeActionCard({ id: 'act_ins', actionType: 'lewd', keywords: ['lewd', 'masturbation_insert'] })],
    ['act_insert', normalizeActionCard({ id: 'act_insert', actionType: 'mystic', keywords: ['insert_action'] })],
    ['act_rub', normalizeActionCard({ id: 'act_rub', actionType: 'lewd', keywords: ['lewd', 'masturbation_rub'] })]
  ]);
  const pureWithMastInsert = deriveCharacterStatsFromQuadrants(
    { age: 16, personality: [0, 0], lifestyle: [0, 0], libido: [-0.95, 0.2], usedActions: [['act_ins', 1, 0, 0, 0]] },
    testActions
  );
  const pureWithInsertAct = deriveCharacterStatsFromQuadrants(
    { age: 16, personality: [0, 0], lifestyle: [0, 0], libido: [-0.95, 0.2], usedActions: [['act_insert', 1, 0, 0, 0]] },
    testActions
  );
  const pureWithRubOnly = deriveCharacterStatsFromQuadrants(
    { age: 16, personality: [0, 0], lifestyle: [0, 0], libido: [-0.95, 0.2], usedActions: [['act_rub', 3, 0, 0, 0]] },
    testActions
  );
  assert.equal(pureWithMastInsert.hymen, 0, 'masturbation_insert in usedActions sets initial hymen to 0 regardless of libido');
  assert.equal(pureWithInsertAct.hymen, 0, 'insert_action in usedActions sets initial hymen to 0 regardless of libido');
  assert.equal(pureWithRubOnly.hymen, 1.0, 'non-invasive usedActions keeps pure character hymen intact');

  // 驗證 phase 時間階段條件與 env_light 分時段詞彙過濾
  const phaseI18n = new I18nManager();
  assert.equal(phaseI18n.matchesVocabConditions([{ field: 'phase', op: '<=', value: 2 }], {}, { phase: 1 }), true);
  assert.equal(phaseI18n.matchesVocabConditions([{ field: 'phase', op: '<=', value: 2 }], {}, { phase: 3 }), false);
  assert.equal(
    phaseI18n.matchesVocabConditions(
      [{ field: 'phase', op: '>=', value: 3 }, { field: 'phase', op: '<=', value: 4 }],
      {},
      { phase: 4 }
    ),
    true
  );
  assert.equal(phaseI18n.matchesVocabConditions([{ field: 'phase', op: '>=', value: 5 }], {}, { phase: 6 }), true);
});

test('ActionConditions: costumeState & sceneCharCount matching and keyword migration work', () => {
  const i18n = new I18nManager();
  const char = {
    equippedCostumes: { top: '', bottom: '', bra: 'item_bra', panties: 'item_panties' }
  };
  assert.equal(
    i18n.matchesVocabConditions(
      [
        { field: 'costumeState', op: '=', value: 'costume_top_none' },
        { field: 'costumeState', op: '=', value: 'costume_panties_worn' },
        { field: 'sceneCharCount', op: '>=', value: 2 }
      ],
      char,
      { sceneCharCount: 2 }
    ),
    true
  );
  assert.equal(
    i18n.matchesVocabConditions(
      [{ field: 'costumeState', op: '=', value: 'costume_top_worn' }],
      char,
      { sceneCharCount: 2 }
    ),
    false
  );
  assert.equal(
    i18n.matchesVocabConditions(
      [{ field: 'sceneCharCount', op: '>=', value: 3 }],
      char,
      { sceneCharCount: 2 }
    ),
    false
  );

  const migrated = normalizeActionCard({
    id: 'act_test_migrate',
    keywords: ['sleep', 'costume_bottom_none']
  });
  assert.deepEqual(migrated.keywords, ['sleep']);
  assert.deepEqual(migrated.conditions, [
    { field: 'costumeState', op: '=', value: 'costume_bottom_none' }
  ]);
});

test('ToyItems: rodSize affects telemetry visuals only while stimulationWeight increases arousal', async () => {
  const { normalizeItemCard } = await import('../dist/dataLoader.js');
  const { computeVitalTelemetry } = await import('../dist/vitalPulse.js');

  const toySmall = normalizeItemCard({
    id: 't_small',
    itemType: 'toy',
    rodSize: 1,
    stimulationWeight: 3.5
  });
  const toyBig = normalizeItemCard({
    id: 't_big',
    itemType: 'toy',
    rodSize: 5,
    stimulationWeight: 9.5
  });
  const clamped = normalizeItemCard({
    id: 't_clamp',
    itemType: 'toy',
    rodSize: 99,
    stimulationWeight: 99
  });
  assert.equal(clamped.rodSize, 5.0);
  assert.equal(clamped.stimulationWeight, 10.0);

  const st = { personality: [0, 0], lifestyle: [0, 0], libido: [0, 0], bodyParts: [['vagina', 1.0, 2.0]] };

  // rodSize 不同但 stimulationWeight 相同時，arousal 應一致（尺寸單純影響體感視覺外觀）
  const telRod1 = computeVitalTelemetry({
    charId: 'c_test',
    st,
    equippedCostumes: {},
    activeSomatosensory: { charId: 'c_test', mode: 'insert', rodSize: 1, stimulationWeight: 5.0, expiresAt: Date.now() + 5000 }
  });
  const telRod5 = computeVitalTelemetry({
    charId: 'c_test',
    st,
    equippedCostumes: {},
    activeSomatosensory: { charId: 'c_test', mode: 'insert', rodSize: 5, stimulationWeight: 5.0, expiresAt: Date.now() + 5000 }
  });
  assert.equal(telRod1.rodSize, 1);
  assert.equal(telRod5.rodSize, 5);
  assert.equal(telRod1.arousal, telRod5.arousal);

  // stimulationWeight 越高，arousal 增加越多
  const telSmallStim = computeVitalTelemetry({
    charId: 'c_test',
    st,
    equippedCostumes: {},
    activeSomatosensory: { charId: 'c_test', mode: 'insert', rodSize: toySmall.rodSize, stimulationWeight: toySmall.stimulationWeight, expiresAt: Date.now() + 5000 }
  });
  const telBigStim = computeVitalTelemetry({
    charId: 'c_test',
    st,
    equippedCostumes: {},
    activeSomatosensory: { charId: 'c_test', mode: 'insert', rodSize: toyBig.rodSize, stimulationWeight: toyBig.stimulationWeight, expiresAt: Date.now() + 5000 }
  });
  assert.ok(telBigStim.arousal > telSmallStim.arousal);
});

test('ActionItemWhitelist: itemWhitelist normalizes cleanly and {data:toyItem} falls back to masturbation_insert noun', () => {
  const actDefault = normalizeActionCard({ id: 'act_wl_empty', itemWhitelist: [] });
  assert.equal(actDefault.itemWhitelist, undefined);

  const actWithWl = normalizeActionCard({
    id: 'act_wl_set',
    itemWhitelist: ['item_toy_pink_egg', 'item_toy_pink_egg', 'item_toy_black_kong']
  });
  assert.deepEqual(actWithWl.itemWhitelist, ['item_toy_pink_egg', 'item_toy_black_kong']);

  const prevVocab = gameData.vocab;
  const i18n = new I18nManager();
  try {
    gameData.vocab = {
      entries: {
        noun: [
          { id: 'n_finger', text: '手指', targets: ['masturbation_insert'], weight: 1, conditions: [] }
        ],
        adjective: [],
        verb: [],
        adverb: []
      }
    };
    // 有傳入 toyItemName 時回傳該玩具名稱
    assert.equal(
      i18n.interpolateVocabTags('{data:toyItem}輕輕進入', {}, {}, { toyItemName: '粉色跳蛋' }),
      '粉色跳蛋輕輕進入'
    );
    // 沒有可使用玩具（無 toyItemName）時，{data:toyItem} 與 {data:玩具名稱} 回傳 {noun:masturbation_insert}
    assert.equal(
      i18n.interpolateVocabTags('{data:toyItem}輕輕進入', {}, {}, {}),
      '手指輕輕進入'
    );
    assert.equal(
      i18n.interpolateVocabTags('{data:玩具名稱}輕輕進入', {}, {}, {}),
      '手指輕輕進入'
    );
  } finally {
    gameData.vocab = prevVocab;
  }
});

test('ActionTree & Somatosensory: rebuilt action tree integrity and arousalBonus telemetry', async () => {
  const fs = await import('node:fs');
  const { computeVitalTelemetry } = await import('../dist/vitalPulse.js');
  const actions = JSON.parse(fs.readFileSync('data/actions/actions.json', 'utf8'));
  const actionIds = new Set(actions.map((a) => a.id));

  assert.ok(actions.length >= 90);
  for (const act of actions) {
    const zhName = act.name?.['zh-TW'] || '';
    assert.ok(!zhName.includes('（玩家）') && !zhName.includes('-道具'), `Unexpected suffix in ${act.id}: ${zhName}`);
    for (const p of act.parentActions || []) {
      assert.ok(p === 'root' || actionIds.has(p), `Missing parentAction ${p} on ${act.id}`);
    }
  }

  const st = { personality: [0, 0], lifestyle: [0, 0], libido: [0, 0], bodyParts: [['vagina', 1.0, 2.0]] };
  const telBase = computeVitalTelemetry({
    charId: 'c_test',
    st,
    equippedCostumes: {},
    activeSomatosensory: { charId: 'c_test', mode: 'insert', arousalBonus: 0, expiresAt: Date.now() + 5000 }
  });
  const telBoost = computeVitalTelemetry({
    charId: 'c_test',
    st,
    equippedCostumes: {},
    activeSomatosensory: { charId: 'c_test', mode: 'insert', arousalBonus: 2.5, expiresAt: Date.now() + 5000 }
  });
  assert.ok(telBoost.arousal > telBase.arousal);

  const { buildVitalOrbHtml } = await import('../dist/vitalPulse.js');
  const telBreast0 = computeVitalTelemetry({
    charId: 'c_test',
    st: { ...st, breastSize: 0, nippleAppearance: -1 },
    equippedCostumes: {},
    activeSomatosensory: { charId: 'c_test', mode: 'nipple_pull', charForce: 5, expiresAt: Date.now() + 5000 }
  });
  const telBreast4 = computeVitalTelemetry({
    charId: 'c_test',
    st: { ...st, breastSize: 4, nippleAppearance: 3 },
    equippedCostumes: {},
    activeSomatosensory: { charId: 'c_test', mode: 'breast_knead', charForce: 5, expiresAt: Date.now() + 5000 }
  });
  const html0 = buildVitalOrbHtml('impact', telBreast0);
  const html4 = buildVitalOrbHtml('impact', telBreast4);
  assert.ok(html0.includes('vital-breasts') && html0.includes('vital-nipple-left'));
  assert.ok(html4.includes('vital-breasts') && html4.includes('vital-breast-right'));
});

test('StorageManager & I18nManager: showDetailedAge masks ages < 18 when disabled', () => {
  memStorage.clear();
  const meta = StorageManager.loadMeta();
  assert.equal(meta.showDetailedAge, false);

  assert.equal(StorageManager.formatDisplayAge(8, false), '??');
  assert.equal(StorageManager.formatDisplayAge(9, false), '??');
  assert.equal(StorageManager.formatDisplayAge(10, false), '1?');
  assert.equal(StorageManager.formatDisplayAge(16, false), '1?');
  assert.equal(StorageManager.formatDisplayAge(17, false), '1?');
  assert.equal(StorageManager.formatDisplayAge(18, false), '18');
  assert.equal(StorageManager.formatDisplayAge(24, false), '24');
  assert.equal(StorageManager.formatDisplayAge(undefined, false), '?');

  assert.equal(StorageManager.formatDisplayAge(8, true), '8');
  assert.equal(StorageManager.formatDisplayAge(16, true), '16');
  assert.equal(StorageManager.formatDisplayAge(18, true), '18');

  const i18n = new I18nManager();
  assert.equal(i18n.interpolateVocabTags('{data:age}歲', {}, { age: 9 }, {}), '??歲');
  assert.equal(i18n.interpolateVocabTags('{data:年齡}歲', {}, { age: 16 }, {}), '1?歲');
  assert.equal(i18n.interpolateVocabTags('{data:age}歲', {}, { age: 18 }, {}), '18歲');

  meta.showDetailedAge = true;
  StorageManager.saveMeta(meta);
  assert.equal(i18n.interpolateVocabTags('{data:age}歲', {}, { age: 9 }, {}), '9歲');
  assert.equal(i18n.interpolateVocabTags('{data:年齡}歲', {}, { age: 16 }, {}), '16歲');

  const reset = StorageManager.resetSystemSettings(meta);
  assert.equal(reset.showDetailedAge, false);
});

test('DataLoader: passesInheritedEventWeightGate filters low-weight inherited actions and exempts root/intervened', async () => {
  const { getActionMinEventWeight, passesInheritedEventWeightGate, deriveEventWeightsFromQuadrants } = await import(
    '../dist/dataLoader.js'
  );
  const lowLewdSt = { lifestyle: [-0.8, 0], libido: [-1, 0], traitSeed: 1 };
  const weights = deriveEventWeightsFromQuadrants(lowLewdSt);
  assert.equal(weights.lewd[0], 0);

  const sleepLewdCard = { id: 'act_sleep_expose', actionType: 'lewd', keywords: ['sleep', 'lewd'] };
  const sleepOnlyCard = { id: 'act_sleep_deep', actionType: 'daily', keywords: ['sleep'] };
  const noEventCard = { id: 'act_obs', actionType: 'observe', keywords: [] };

  // 同時掛 sleep 與 lewd 時取最低權重（lewd = 0）
  assert.equal(getActionMinEventWeight(sleepLewdCard, lowLewdSt, 1), 0);
  assert.ok(getActionMinEventWeight(sleepOnlyCard, lowLewdSt, 1) >= 1);
  assert.equal(getActionMinEventWeight(noEventCard, lowLewdSt, 1), null);

  // 自由繼承時，lewd=0 必被過濾；root 與玩家干涉豁免時則通過
  assert.equal(passesInheritedEventWeightGate(sleepLewdCard, lowLewdSt, 1, { isRoot: false, isExempt: false }), false);
  assert.equal(passesInheritedEventWeightGate(sleepLewdCard, lowLewdSt, 1, { isRoot: true, isExempt: false }), true);
  assert.equal(passesInheritedEventWeightGate(sleepLewdCard, lowLewdSt, 1, { isRoot: false, isExempt: true }), true);
  assert.equal(passesInheritedEventWeightGate(sleepOnlyCard, lowLewdSt, 1, { isRoot: false, isExempt: false }), true);

  // 0 < w < 1 時以 w 為通過機率
  const midLewdSt = { lifestyle: [0, 0], libido: [0, 0], traitSeed: 1 };
  const midW = getActionMinEventWeight(sleepLewdCard, midLewdSt, 6);
  assert.ok(midW > 0 && midW < 1);
  assert.equal(
    passesInheritedEventWeightGate(sleepLewdCard, midLewdSt, 6, { isRoot: false, isExempt: false, rng: () => midW - 0.01 }),
    true
  );
  assert.equal(
    passesInheritedEventWeightGate(sleepLewdCard, midLewdSt, 6, { isRoot: false, isExempt: false, rng: () => midW + 0.01 }),
    false
  );

  // 情慾中立無作息加減深夜 lewd = 0.5；純潔-淫亂中立疊滿敏感與夜貓深夜 <= 0.7
  const neutralWeights = deriveEventWeightsFromQuadrants({ lifestyle: [0, 0], libido: [0, 0], traitSeed: 1 });
  assert.equal(neutralWeights.lewd[5], 0.5);
  const maxMidWeights = deriveEventWeightsFromQuadrants({ lifestyle: [1, 0], libido: [0, 1], traitSeed: 1 });
  assert.ok(maxMidWeights.lewd[5] <= 0.7);
});

test('StoryGenerator: builds multi-act appreciation story and highlights impact keywords', async () => {
  const fs = await import('node:fs');
  const { i18n } = await import('../dist/i18n.js');
  const zh = JSON.parse(fs.readFileSync('data/i18n/zh-TW.json', 'utf8'));
  i18n.dictionaries['zh-TW'] = zh;
  i18n.currentLang = 'zh-TW';

  const actions = JSON.parse(fs.readFileSync('data/actions/actions.json', 'utf8'));
  for (const raw of actions) {
    const card = normalizeActionCard(raw);
    gameData.actionCards.set(card.id, card);
  }
  const elena = JSON.parse(fs.readFileSync('data/characters/char_elena.json', 'utf8'));
  gameData.characters.set(elena.id, elena);
  const bath = JSON.parse(fs.readFileSync('data/scenes/scene_bathroom.json', 'utf8'));
  gameData.scenes.set(bath.id, bath);
  const items = JSON.parse(fs.readFileSync('data/items/items.json', 'utf8'));
  for (const it of items) gameData.itemCards.set(it.id, it);
  gameData.vocab = JSON.parse(fs.readFileSync('data/vocab/default_vocab_zh-TW.json', 'utf8'));

  const {
    getStoryGoalPresets,
    findActionChainToGoal,
    createReaderSession,
    advanceReaderSessionStep,
    formatImpactStoryHtml
  } = await import('../dist/storyGenerator.js');

  const goals = getStoryGoalPresets();
  assert.ok(goals.length >= 5, 'should discover climax/afterglow goal presets');

  const chain = findActionChainToGoal(goals[0].id);
  assert.ok(chain.length >= 1 && chain[chain.length - 1].id === goals[0].id);

  const session = createReaderSession({
    charId: elena.id,
    sceneId: bath.id,
    hotspotId: bath.hotspots?.[0]?.id || '',
    phase: 5,
    costumePreset: 'clothed',
    virginMode: 'virgin',
    tone: 'hesitant',
    goalActionId: goals[0].id,
    seed: 12345
  });

  const steps = [];
  for (let i = 0; i < 20 && !session.finished; i++) {
    const step = advanceReaderSessionStep(session);
    if (!step) break;
    steps.push(step);
  }

  assert.ok(steps.length >= 4);
  assert.ok(steps.some((s) => s.isClimax), 'should reach climax step');
  const impactHtml = formatImpactStoryHtml('小穴在高潮中劇烈痙攣');
  assert.ok(impactHtml.includes('impact-part') && impactHtml.includes('impact-climax'));
});

test('CostumeWeights: computeDressRecoveryWeightMultiplier favors modest bare chars & computeOutingWearMultiplier penalizes bare modest chars', () => {
  const dressTopCard = { id: 'act_daily_dress_upper', costumeChanges: { top: 'wear', bra: 'wear' } };
  const fullWear = { top: 't1', bottom: 'b1', bra: 'br1', panties: 'p1' };
  const topless = { top: null, bottom: 'b1', bra: null, panties: 'p1' };

  assert.equal(computeDressRecoveryWeightMultiplier(dressTopCard, fullWear, [0, -1], [-1, 0]), 1);
  const modestBoost = computeDressRecoveryWeightMultiplier(dressTopCard, topless, [0, -1], [-1, 0]);
  const lewdBoost = computeDressRecoveryWeightMultiplier(dressTopCard, topless, [0, 1], [1, 0]);
  assert.ok(modestBoost > lewdBoost && modestBoost >= 3.5, `expected modestBoost (${modestBoost}) > lewdBoost (${lewdBoost})`);

  const fullOuting = computeOutingWearMultiplier(fullWear, [0, -1], [-1, 0]);
  const bareModestOuting = computeOutingWearMultiplier({ top: null, bottom: null, bra: null, panties: null }, [0, -1], [-1, 0]);
  const bareLewdOuting = computeOutingWearMultiplier({ top: null, bottom: null, bra: null, panties: null }, [0, 1], [1, 0]);
  assert.equal(fullOuting, 1);
  assert.ok(bareModestOuting < 0.1 && bareLewdOuting > 1, `expected bareModestOuting=${bareModestOuting}, bareLewdOuting=${bareLewdOuting}`);
});

test('ActionContinuity: prevPhaseKeyword supports = and != operators in matchesVocabConditions', () => {
  const i18n = new I18nManager();
  const condNotSleep = [{ field: 'prevPhaseKeyword', op: '!=', value: 'sleep' }];
  const condIsSleep = [{ field: 'prevPhaseKeyword', op: '=', value: 'sleep' }];

  assert.equal(i18n.matchesVocabConditions(condNotSleep, {}, { prevPhaseKeywords: [] }), true);
  assert.equal(i18n.matchesVocabConditions(condNotSleep, {}, { prevPhaseKeywords: ['sleep'] }), false);
  assert.equal(i18n.matchesVocabConditions(condIsSleep, {}, { prevPhaseKeywords: ['sleep', 'chest'] }), true);
  assert.equal(i18n.matchesVocabConditions(condIsSleep, {}, { prevPhaseKeywords: ['outing'] }), false);
});

test('ImmoralBonus: computeImmoralAwarenessExpBonus grants overflow over 50% awareness', () => {
  assert.deepEqual(computeImmoralAwarenessExpBonus(50, 20), { totalGain: 20, bonusPct: 0 });
  assert.deepEqual(computeImmoralAwarenessExpBonus(75, 20), { totalGain: 25, bonusPct: 25 });
  assert.deepEqual(computeImmoralAwarenessExpBonus(100, 20), { totalGain: 30, bonusPct: 50 });
});

test('PersonalityCurve: computeIntervenePersonalityModifier applies exponential curve for mystic and lewd', () => {
  assert.equal(computeIntervenePersonalityModifier([-1, 0], 'daily'), 0);
  assert.equal(computeIntervenePersonalityModifier([0, 0], 'mystic'), 0);
  const weakMid = computeIntervenePersonalityModifier([-0.5, 0], 'mystic');
  const weakMax = computeIntervenePersonalityModifier([-1, 0], 'mystic');
  const strongMax = computeIntervenePersonalityModifier([1, 0], 'mystic');
  assert.ok(weakMid > 0 && weakMax > weakMid * 2.5, `expected exponential growth: mid=${weakMid}, max=${weakMax}`);
  assert.equal(weakMax, 0.18);
  assert.equal(strongMax, -0.18);
  assert.equal(computeIntervenePersonalityModifier([1, 0], 'lewd'), -0.1);
});

test('SleepLibidoScale: computeInterveneLibidoSleepScale scales pure/lewd across awake and sleeping', () => {
  assert.equal(computeInterveneLibidoSleepScale([-1, 0], 'daily', false), 1);
  assert.equal(computeInterveneLibidoSleepScale([-1, 0], 'mystic', false), 0.35);
  assert.equal(computeInterveneLibidoSleepScale([0, 0], 'mystic', false), 1);
  assert.equal(computeInterveneLibidoSleepScale([1, 0], 'mystic', false), 1.35);
  assert.equal(computeInterveneLibidoSleepScale([-1, 0], 'mystic', true), 1.25);
  assert.equal(computeInterveneLibidoSleepScale([1, 0], 'mystic', true), 1.4);
});

test('WitnessChain: orthogonal social/outdoor multipliers, shock scale, and continuous quadrant outcome', () => {
  const socialLewdCard = {
    id: 'custom_social_lewd',
    actionType: 'lewd',
    level: 30,
    keywords: ['lewd', 'chest'],
    conditions: [{ field: 'sceneCharCount', op: '>=', value: 2 }]
  };
  const outdoorLewdCard = {
    id: 'custom_outdoor_lewd',
    actionType: 'lewd',
    level: 24,
    keywords: ['lewd', 'outing'],
    conditions: [{ field: 'hotspotLv:outing', op: '>=', value: 2 }]
  };

  assert.deepEqual(classifyExhibitionActionScope(socialLewdCard), { isSocialPublic: true, isOutdoor: false });
  assert.deepEqual(classifyExhibitionActionScope(outdoorLewdCard), { isSocialPublic: false, isOutdoor: true });

  // 內向(lifestyle[1]=-1)但坦率淫亂(personality[1]=1, libido[0]=1) -> 野外露出依然高倍率，社交露出較低
  const introOutMult = computeExhibitionSpawnMultiplier(outdoorLewdCard, [0, 1], [0, -1], [1, 0]);
  const introSocMult = computeExhibitionSpawnMultiplier(socialLewdCard, [0, 1], [0, -1], [1, 0]);
  assert.equal(introOutMult, 2.5);
  assert.ok(introOutMult > introSocMult, `outdoor (${introOutMult}) should exceed social (${introSocMult}) for introverted character`);

  const baseCard = { id: 'mild_touch', actionType: 'lewd', level: 1, keywords: ['lewd'] };
  const shockMild = computeActionWitnessShockScale(baseCard);
  const shockSocial = computeActionWitnessShockScale(socialLewdCard);
  assert.ok(shockSocial > shockMild, `shockSocial (${shockSocial}) should exceed shockMild (${shockMild})`);

  // 淫亂但掩飾的旁觀者：同時提升察覺度與熟練度/lewd動量
  const lewdHideWitness = { personality: [0, -1], libido: [1, 1] };
  const pureActor = { personality: [0, -1], lifestyle: [0, -1], libido: [-1, 0] };
  const out = computeWitnessReactionOutcome({
    actorStats: pureActor,
    witnessStats: lewdHideWitness,
    card: socialLewdCard,
    isClimax: false,
    isOutdoorScene: false
  });
  assert.ok(out.witnessAwarenessDelta > 0 && out.witnessExpDelta > 0 && out.witnessLewdBias > 0);
  assert.ok(out.actorAwarenessDelta > 0 && out.actorOutingBias === 0);
});

test('PartFocus: 10-entry sliding window with 2x first multi-observe weight switches focus at >=5 & >=+2 lead', () => {
  let recent = [];
  let focus = '';
  // 模擬每階段 4 部位觀察（首次觀察主點 chest 計 2 筆，其餘 3 格計 1 筆）
  const phases = [
    ['chest', 'hair', 'neck', 'mouth'],
    ['chest', 'waist', 'hips', 'thigh'],
    ['chest', 'foot', 'hair', 'neck']
  ];
  let triggered = '';
  for (const ph of phases) {
    for (let i = 0; i < ph.length; i++) {
      const r = updateRecentPartFocusWindow(recent, ph[i], focus, i === 0 ? 2 : 1);
      recent = r.recentParts;
      focus = r.focusPart;
      if (r.newlyFocusedPart) triggered = r.newlyFocusedPart;
    }
  }
  assert.equal(focus, 'chest');
  assert.equal(triggered, 'chest');
  assert.equal(recent.length, 10);

  // 再多點 1 次 chest，已經是焦點不重複發通知
  const repeatChest = updateRecentPartFocusWindow(recent, 'chest', focus, 1);
  assert.equal(repeatChest.newlyFocusedPart, '');
  assert.equal(repeatChest.focusPart, 'chest');

  assert.equal(doesActionCardMatchFocusPart({ keywords: ['chest', 'lewd'] }, 'chest'), true);
  assert.equal(doesActionCardMatchFocusPart({ bodyParts: { chest: [2, 1] } }, 'chest'), true);
  assert.equal(doesActionCardMatchFocusPart({ keywords: ['vagina'] }, 'chest'), false);
});




