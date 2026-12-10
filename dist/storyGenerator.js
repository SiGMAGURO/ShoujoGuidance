import {
  gameData,
  EVENT_IDS,
  normalizeActionCategory,
  deriveCharacterStatsFromQuadrants,
  passesInheritedEventWeightGate
} from './dataLoader.js';
import { i18n } from './i18n.js';

function createStoryRng(seed) {
  let a = (Number(seed) || 1) >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 取得可作為欣賞模式劇情終點的行動卡清單（高潮 / 餘韻 / 破處）
 * @returns {any[]}
 */
export function getStoryGoalPresets() {
  const goals = Array.from(gameData.actionCards.values()).filter((card) => {
    if (!card || !card.id) return false;
    if (card.actionType === 'daily') return false;
    if (Array.isArray(card.conditions) && card.conditions.some((c) => c?.field === 'prevPhaseKeyword')) return false;
    const kws = Array.isArray(card.keywords) ? card.keywords : [];
    return (
      kws.includes('climax_state') ||
      kws.includes('hymen_break') ||
      card.id.includes('orgasm') ||
      card.id.includes('afterglow') ||
      card.id.includes('creampie')
    );
  });
  return goals.sort((a, b) => Number(a.level ?? 1) - Number(b.level ?? 1));
}

/**
 * 從 root 回溯至目標行動卡的最短路徑
 * @param {string} goalActionId
 * @returns {any[]}
 */
export function findActionChainToGoal(
  goalActionId,
  { st = null, phase = 3, sceneCharCount = null, hymen = null, costumeTags = null } = {}
) {
  const goalCard = gameData.actionCards.get(goalActionId);
  if (!goalCard) return [];

  const costumeSet = Array.isArray(costumeTags) ? new Set(costumeTags) : null;
  const isCardEnvCompatible = (card) => {
    const conds = Array.isArray(card?.conditions) ? card.conditions : [];
    for (const c of conds) {
      if (!c) continue;
      if (sceneCharCount !== null && c.field === 'sceneCharCount') {
        const val = Number(c.value ?? 1);
        if (c.op === '>=' && sceneCharCount < val) return false;
        if (c.op === '>' && sceneCharCount <= val) return false;
        if (c.op === '<=' && sceneCharCount > val) return false;
        if (c.op === '=' && sceneCharCount !== val) return false;
      }
      if (hymen !== null && c.field === 'hymenStage') {
        const hStage = hymen >= 0.99 ? 4 : hymen >= 0.75 ? 3 : hymen >= 0.5 ? 2 : hymen >= 0.25 ? 1 : 0;
        const val = Number(c.value ?? 0);
        if (c.op === '>=' && hStage < val) return false;
        if (c.op === '=' && hStage !== val) return false;
      }
      if (costumeSet && c.field === 'costumeState') {
        const hasTag = costumeSet.has(c.value);
        if (c.op === '=' && !hasTag) return false;
        if (c.op === '!=' && hasTag) return false;
      }
    }
    if (st && conds.length > 0) {
      const envOnlyConds = conds.filter(
        (c) => c && c.field !== 'sourceForce' && c.field !== 'costumeState' && c.field !== 'hymenStage' && c.field !== 'sceneCharCount'
      );
      if (
        envOnlyConds.length > 0 &&
        !i18n.matchesVocabConditions(envOnlyConds, st, { phase, sceneCharCount: sceneCharCount ?? 1, sourceForce: 10 })
      ) {
        return false;
      }
    }
    return true;
  };

  const goalCat = normalizeActionCategory(goalCard.actionType || goalCard.category);
  const candidates = [];
  const maxDepth = 8;

  const dfs = (path, visited) => {
    if (candidates.length >= 120) return;
    const head = path[0];
    const parents = Array.isArray(head.parentActions) && head.parentActions.length > 0
      ? head.parentActions
      : ['root'];
    if (parents.includes('root')) {
      candidates.push(path);
    }
    if (path.length >= maxDepth) return;
    const sortedParents = [...parents].sort((a, b) => {
      const ca = gameData.actionCards.get(a);
      const cb = gameData.actionCards.get(b);
      const sa = ca && normalizeActionCategory(ca.actionType || ca.category) === goalCat ? 0 : ca && normalizeActionCategory(ca.actionType || ca.category) !== 'daily' ? 1 : 2;
      const sb = cb && normalizeActionCategory(cb.actionType || cb.category) === goalCat ? 0 : cb && normalizeActionCategory(cb.actionType || cb.category) !== 'daily' ? 1 : 2;
      return sa - sb;
    });
    for (const pid of sortedParents) {
      if (!pid || pid === 'root' || visited.has(pid)) continue;
      const pCard = gameData.actionCards.get(pid);
      if (!pCard || !isCardEnvCompatible(pCard)) continue;
      const nextVisited = new Set(visited);
      nextVisited.add(pid);
      dfs([pCard, ...path], nextVisited);
    }
  };

  dfs([goalCard], new Set([goalCard.id]));
  if (candidates.length > 0) {
    candidates.sort((a, b) => {
      const aNonDaily = a.filter((c) => normalizeActionCategory(c.actionType || c.category) !== 'daily').length;
      const bNonDaily = b.filter((c) => normalizeActionCategory(c.actionType || c.category) !== 'daily').length;
      if (bNonDaily !== aNonDaily) return bNonDaily - aNonDaily;
      const aSameCat = a.filter((c) => normalizeActionCategory(c.actionType || c.category) === goalCat).length;
      const bSameCat = b.filter((c) => normalizeActionCategory(c.actionType || c.category) === goalCat).length;
      if (bSameCat !== aSameCat) return bSameCat - aSameCat;
      return b.length - a.length;
    });
    return candidates[0];
  }
  return [goalCard];
}

function getActionRequiredForce(card) {
  if (!card || !Array.isArray(card.conditions)) return 0;
  const cond = card.conditions.find((c) => c && c.field === 'sourceForce');
  return cond ? Math.max(0, Number(cond.value ?? 0)) : 0;
}

function getEffectiveEquippedFromSt(st) {
  const best = { top: null, bottom: null, bra: null, panties: null };
  for (const tuple of st.ownedItems || []) {
    if (!Array.isArray(tuple) || !tuple[0]) continue;
    const itemId = String(tuple[0]);
    const weight = tuple.length >= 3 ? tuple[2] : tuple[1];
    if (tuple.length >= 3 && Number(tuple[1] ?? 0) <= 0) continue;
    const item = gameData.itemCards.get(itemId);
    if (!item || item.itemType !== 'costume') continue;
    const slot = item.equipSlot;
    if (!slot || !(slot in best)) continue;
    const w = Number(weight ?? 0);
    if (!best[slot] || w > best[slot].weight) {
      best[slot] = { id: itemId, weight: w };
    }
  }
  return {
    top: best.top?.id ?? null,
    bottom: best.bottom?.id ?? null,
    bra: best.bra?.id ?? null,
    panties: best.panties?.id ?? null
  };
}

function getCostumeStateTagsFromEquipped(eq) {
  return [
    eq.top ? 'costume_top_worn' : 'costume_top_none',
    eq.bottom ? 'costume_bottom_worn' : 'costume_bottom_none',
    eq.bra ? 'costume_bra_worn' : 'costume_bra_none',
    eq.panties ? 'costume_panties_worn' : 'costume_panties_none'
  ];
}

function applyCostumePresetToVirtualSt(st, preset) {
  const removeSlot = (slotName) => {
    st.ownedItems = (st.ownedItems || []).filter((tuple) => {
      if (!Array.isArray(tuple) || !tuple[0]) return true;
      const item = gameData.itemCards.get(String(tuple[0]));
      return !item || item.itemType !== 'costume' || item.equipSlot !== slotName;
    });
  };
  if (preset === 'underwear') {
    removeSlot('top');
    removeSlot('bottom');
  } else if (preset === 'topless') {
    removeSlot('top');
    removeSlot('bra');
  } else if (preset === 'nude') {
    removeSlot('top');
    removeSlot('bra');
    removeSlot('bottom');
    removeSlot('panties');
  }
}

function applyCostumeChangeForCard(st, card) {
  if (!card) return;
  const kws = Array.isArray(card.keywords) ? card.keywords : [];
  const removeSlot = (slotName) => {
    st.ownedItems = (st.ownedItems || []).filter((tuple) => {
      if (!Array.isArray(tuple) || !tuple[0]) return true;
      const item = gameData.itemCards.get(String(tuple[0]));
      return !item || item.itemType !== 'costume' || item.equipSlot !== slotName;
    });
  };
  if (card.costumeChanges && typeof card.costumeChanges === 'object') {
    for (const [slotName, action] of Object.entries(card.costumeChanges)) {
      if (action === 'strip' || action === 'remove' || action === 'none') {
        removeSlot(slotName);
      }
    }
  }
  if (kws.includes('undress_top') || (card.id.includes('_top') && (card.id.includes('undress') || card.id.includes('strip')))) {
    removeSlot('top');
  }
  if (kws.includes('undress_bra') || (card.id.includes('_bra') && (card.id.includes('undress') || card.id.includes('strip')))) {
    removeSlot('bra');
  }
  if (kws.includes('undress_bottom') || (card.id.includes('_bottom') && (card.id.includes('undress') || card.id.includes('strip')))) {
    removeSlot('bottom');
  }
  if (kws.includes('undress_panties') || (card.id.includes('_panties') && (card.id.includes('undress') || card.id.includes('strip')))) {
    removeSlot('panties');
  }
}

function collectRequiredEmptySlots(chain) {
  const needed = new Set();
  for (const card of chain) {
    const conds = Array.isArray(card?.conditions) ? card.conditions : [];
    for (const c of conds) {
      if (c?.field !== 'costumeState') continue;
      if (c.value === 'costume_top_none') needed.add('top');
      if (c.value === 'costume_bra_none') needed.add('bra');
      if (c.value === 'costume_bottom_none') needed.add('bottom');
      if (c.value === 'costume_panties_none') needed.add('panties');
    }
    const kws = Array.isArray(card?.keywords) ? card.keywords : [];
    if (kws.includes('nipple') || kws.includes('paizuri_action')) {
      needed.add('top');
      needed.add('bra');
    }
    if (kws.includes('vagina') || kws.includes('insert_action') || kws.includes('masturbation_insert') || kws.includes('hymen')) {
      needed.add('bottom');
      needed.add('panties');
    }
  }
  return ['top', 'bra', 'bottom', 'panties'].filter((s) => needed.has(s));
}

function computeVisualSomaticMode(card, postEquipped) {
  if (!card) return 'idle';
  const kws = Array.isArray(card.keywords) ? card.keywords : [];
  const actType = normalizeActionCategory(card.actionType || card.category);
  const isDailyObserve = actType === 'daily' || (kws.includes('observe_action') && actType !== 'lewd' && actType !== 'mystic' && !kws.includes('labia_appearance'));
  if (isDailyObserve) return 'idle';

  const pantiesWorn = Boolean(postEquipped?.panties);
  if (kws.includes('mouth')) return 'oral';
  if ((!postEquipped?.bottom && !pantiesWorn && kws.includes('vagina')) || kws.includes('labia_appearance')) {
    if (kws.includes('climax_state')) return 'orgasm';
    if (kws.includes('insert_action')) return 'insert_player';
    if (kws.includes('masturbation_insert')) return 'insert';
    return 'masturbation';
  }
  if (!postEquipped?.top && !postEquipped?.bra && (kws.includes('chest') || kws.includes('nipple'))) {
    if (kws.includes('nipple') && !kws.includes('paizuri_action')) return 'nipple_pull';
    return 'breast_knead';
  }
  return 'idle';
}

function getOwnedToyWeights(st) {
  const entries = [];
  for (const tuple of st?.ownedItems || []) {
    if (!Array.isArray(tuple) || !tuple[0]) continue;
    const itemId = String(tuple[0]);
    const rawWeight = tuple.length >= 3 ? tuple[2] : tuple[1];
    if (tuple.length >= 3 && Number(tuple[1] ?? 0) <= 0) continue;
    const weight = Number(rawWeight ?? 0);
    if (!(weight > 0)) continue;
    const item = gameData.itemCards.get(itemId);
    if (!item || item.itemType !== 'toy') continue;
    entries.push({ item, weight });
  }
  return entries;
}

/**
 * 建立欣賞模式的記憶體虛擬執行環境（不寫入存檔，每次點擊「繼續」即時抽取與繼承）
 * @param {object} opts
 */
export function createReaderSession(opts = {}) {
  const charDef = gameData.characters.get(opts.charId) || Array.from(gameData.characters.values())[0];
  const scene = gameData.scenes.get(opts.sceneId) || Array.from(gameData.scenes.values())[0];
  const hotspot =
    (scene?.hotspots || []).find((h) => h.id === opts.hotspotId) ||
    (scene?.hotspots || [])[0] ||
    null;
  const phase = Math.min(6, Math.max(1, Number(opts.phase ?? 3)));
  const sceneCharCount = Math.max(1, Number(opts.sceneCharCount ?? 1));
  const costumePreset = opts.costumePreset || 'clothed';
  const virginMode = opts.virginMode || 'auto';
  const toneMode = opts.tone || 'auto';
  const toyItem = opts.toyId ? gameData.itemCards.get(opts.toyId) || null : null;
  const seed = Number(opts.seed || Date.now()) >>> 0;
  const rng = createStoryRng(seed);

  const presets = getStoryGoalPresets();
  const goalCard =
    gameData.actionCards.get(opts.goalActionId) ||
    presets[0] ||
    Array.from(gameData.actionCards.values())[0];

  const baseInit = JSON.parse(JSON.stringify(charDef?.initialStats || {}));
  const derived = deriveCharacterStatsFromQuadrants(baseInit, gameData.actionCards);
  const st = { ...baseInit, ...derived };
  st.ownedItems = JSON.parse(JSON.stringify(charDef?.initialStats?.ownedItems || []));
  st.usedActions = [];
  st.actionLevel = 99;
  st.dominanceLevel = 1;
  st.awareness = 20;
  st.vaginaState = 0;

  if (virginMode === 'virgin') st.hymen = 1.0;
  else if (virginMode === 'experienced') st.hymen = 0.0;

  // 若角色原始資料未配發服飾，依預設服飾槽位補齊基礎衣物，確保「完整著裝」真實有效
  for (const slot of ['top', 'bra', 'bottom', 'panties']) {
    const hasSlot = (st.ownedItems || []).some((t) => {
      const it = Array.isArray(t) && t[0] ? gameData.itemCards.get(String(t[0])) : null;
      return it && it.itemType === 'costume' && it.equipSlot === slot;
    });
    if (!hasSlot) {
      const fallbackCostume = Array.from(gameData.itemCards.values()).find(
        (it) => it && it.itemType === 'costume' && it.equipSlot === slot
      );
      if (fallbackCostume) st.ownedItems.push([fallbackCostume.id, 1.0]);
    }
  }

  applyCostumePresetToVirtualSt(st, costumePreset);
  if (toyItem) {
    st.ownedItems.push([toyItem.id, 3.0]);
  }

  let effectiveTone = toneMode;
  if (effectiveTone === 'auto') {
    const px = Number(st.personality?.[0] ?? 0);
    const lx = Number(st.libido?.[0] ?? 0);
    if (lx >= 0.25) effectiveTone = 'willing';
    else if (px >= 0.2) effectiveTone = 'reluctant';
    else effectiveTone = 'hesitant';
  }
  if (effectiveTone === 'willing') {
    st.personality = [Math.min(-0.2, Number(st.personality?.[0] ?? 0)), 0.7];
    st.libido = [0.8, 0.7];
  } else if (effectiveTone === 'reluctant') {
    st.personality = [0.8, -0.7];
    st.libido = [-0.4, 0.4];
  } else {
    st.personality = [-0.4, -0.2];
    st.libido = [0.2, 0.5];
  }

  const hsTargets = Array.isArray(hotspot?.targetTypes)
    ? hotspot.targetTypes.filter((t) => EVENT_IDS.includes(t))
    : [];
  const initialEvents = hsTargets.length > 0 ? hsTargets : ['daily'];

  const goalChain = findActionChainToGoal(goalCard.id, { st, phase, sceneCharCount, hymen: st.hymen });
  const goalChainIds = new Set(goalChain.map((c) => c.id));
  const requiredEmptySlots = collectRequiredEmptySlots(goalChain);

  const otherChars = sceneCharCount >= 2
    ? Array.from(gameData.characters.values()).filter((c) => c.id !== charDef.id).slice(0, 1)
    : [];

  const cname = charDef ? i18n.resolve(charDef.name) : '';
  const sceneName = scene ? i18n.resolve(scene.name) : '';
  const hsName = hotspot ? i18n.resolve(hotspot.name) : '';
  const goalName = goalCard ? i18n.resolve(goalCard.name) : '';
  const phaseLabel = i18n.t(`phases.${phase}`);

  return {
    seed,
    rng,
    title: `${cname} × ${goalName}`,
    subtitle: `${phaseLabel} · ${sceneName}${hsName ? `（${hsName}）` : ''}`,
    charDef,
    st,
    scene,
    hotspot,
    phase,
    sceneCharCount,
    otherChars,
    initialEvents,
    toyItem,
    goalCard,
    goalChain,
    goalChainIds,
    requiredEmptySlots,
    effectiveTone,
    currentActionId: 'root',
    arousalBonus: 0,
    stepCount: 0,
    goalReached: false,
    afterglowDone: false,
    finished: false,
    usedCardIds: new Set(),
    steps: []
  };
}

/**
 * 依原版行動抽選與繼承樹邏輯，即時推進欣賞模式的下一步驟
 * @param {any} session
 * @param {(card: any, opts: any) => number} [weightCalculator]
 * @returns {any | null}
 */
export function advanceReaderSessionStep(session, weightCalculator = null) {
  if (!session || session.finished) return null;
  const { charDef, st, scene, hotspot, phase, sceneCharCount, otherChars, goalCard, goalChainIds, requiredEmptySlots, rng } = session;
  const cname = charDef ? i18n.resolve(charDef.name) : '';
  const sceneName = scene ? i18n.resolve(scene.name) : '';
  const hsName = hotspot ? i18n.resolve(hotspot.name) : '';
  const phaseLabel = i18n.t(`phases.${phase}`);

  // 第 0 步：場景與熱區導入
  if (session.stepCount === 0) {
    session.stepCount += 1;
    const eq = getEffectiveEquippedFromSt(st);
    const sceneDesc = scene ? i18n.resolve(scene.observeText) : '';
    const hsDesc = hotspot ? i18n.resolve(hotspot.observeText) : '';
    const introText = [
      i18n.t('reader.intro_lead', { phase: phaseLabel, scene: sceneName, hotspot: hsName, char: cname }),
      sceneDesc || hsDesc
    ].filter(Boolean).join('\n');

    const step = {
      index: session.steps.length,
      actTitle: phaseLabel,
      kind: 'intro',
      cardId: '',
      title: `${sceneName}${hsName ? ` · ${hsName}` : ''}`,
      text: introText,
      isClimax: false,
      reqForce: 0,
      somaticMode: 'idle',
      rodSize: 3,
      stimulationWeight: 0,
      arousalBonus: 0,
      vaginaState: st.vaginaState || 0,
      hymen: Number(st.hymen ?? 1),
      equipped: eq,
      stSnapshot: JSON.parse(JSON.stringify(st))
    };
    session.steps.push(step);
    return step;
  }

  const equippedBefore = getEffectiveEquippedFromSt(st);
  const costumeTags = getCostumeStateTagsFromEquipped(equippedBefore);
  const hsTargets = Array.isArray(hotspot?.targetTypes) ? hotspot.targetTypes : [];
  const missingSlots = requiredEmptySlots.filter((slot) => Boolean(equippedBefore[slot]));
  let allowGoalHeadFallback = false;
  if (session.stepCount >= 4 && missingSlots.length === 0) {
    const headCard = session.goalChain?.[0];
    const headParents = Array.isArray(headCard?.parentActions) ? headCard.parentActions : ['root'];
    const headStillUsable =
      headCard &&
      !session.usedCardIds.has(headCard.id) &&
      headParents.includes('root') &&
      i18n.matchesVocabConditions(
        (headCard.conditions || []).filter((c) => c && c.field !== 'sourceForce'),
        st,
        { phase, costumeStateTags: costumeTags, sceneCharCount, sourceForce: 10 }
      );
    if (!headStillUsable) {
      const refreshedChain = findActionChainToGoal(goalCard.id, {
        st,
        phase,
        sceneCharCount,
        hymen: st.hymen
      });
      if (refreshedChain.length > 0) {
        session.goalChain = refreshedChain;
        session.goalChainIds = new Set(refreshedChain.map((c) => c.id));
      }
      const nextHead = session.goalChain?.[0];
      const nextHeadUsable =
        nextHead &&
        !session.usedCardIds.has(nextHead.id) &&
        (Array.isArray(nextHead.parentActions) ? nextHead.parentActions : ['root']).includes('root') &&
        i18n.matchesVocabConditions(
          (nextHead.conditions || []).filter((c) => c && c.field !== 'sourceForce'),
          st,
          { phase, costumeStateTags: costumeTags, sceneCharCount, sourceForce: 10 }
        );
      if (!nextHeadUsable) {
        allowGoalHeadFallback = true;
      }
    }
  }
  const activeGoalChainIds = session.goalChainIds;
  const isGoalStepCondMet = (c) =>
    !Array.isArray(c?.conditions) ||
    c.conditions.length === 0 ||
    i18n.matchesVocabConditions(
      c.conditions.filter((cond) => cond && cond.field !== 'sourceForce'),
      st,
      { phase, costumeStateTags: costumeTags, sceneCharCount, sourceForce: 10 }
    );
  const nextGoalChainCard =
    (session.goalChain || []).find((c) => !session.usedCardIds.has(c.id) && isGoalStepCondMet(c)) ||
    (session.goalChain || []).find((c) => !session.usedCardIds.has(c.id)) ||
    goalCard;
  const stripAncestorIds = new Set();
  if (missingSlots.length > 0) {
    const missingSet = new Set(missingSlots);
    const stripQueue = [];
    for (const c of gameData.actionCards.values()) {
      if (c?.costumeChanges && Object.entries(c.costumeChanges).some(([slot, act]) => act === 'strip' && missingSet.has(slot))) {
        stripAncestorIds.add(c.id);
        stripQueue.push(c);
      }
    }
    while (stripQueue.length > 0) {
      const cur = stripQueue.shift();
      for (const pid of cur.parentActions || []) {
        if (!pid || pid === 'root' || stripAncestorIds.has(pid)) continue;
        const pCard = gameData.actionCards.get(pid);
        if (pCard) {
          stripAncestorIds.add(pid);
          stripQueue.push(pCard);
        }
      }
    }
  }

  const pickCardFromParent = (parentId) => {
    const isRoot = parentId === 'root';
    const rawPool = Array.from(gameData.actionCards.values()).filter((card) => {
      if (!card || !card.id) return false;
      if (session.goalReached && !session.afterglowDone) {
        return card.id === 'act_lewd_orgasm_afterglow';
      }
      const parents = Array.isArray(card.parentActions) && card.parentActions.length > 0 ? card.parentActions : ['root'];
      if (isRoot) {
        const allowStripShortcut =
          session.stepCount >= 4 &&
          missingSlots.some((slot) => card.costumeChanges?.[slot] === 'strip');
        const allowGoalFallbackShortcut =
          allowGoalHeadFallback && card.id === nextGoalChainCard?.id;
        if (!parents.includes('root') && !allowStripShortcut && !allowGoalFallbackShortcut) return false;
      } else {
        const allowVirginResume =
          parentId.includes('break_hymen') &&
          card.id === nextGoalChainCard?.id;
        if (!parents.includes(parentId) && !allowVirginResume) return false;
      }
      if (card.id !== goalCard.id && session.usedCardIds.has(card.id)) {
        return false;
      }
      if (session.stepCount >= 4 && card.id.includes('giveup')) {
        return false;
      }
      return true;
    });

    const scored = [];
    for (const card of rawPool) {
      const kws = Array.isArray(card.keywords) ? card.keywords : [];
      const actType = normalizeActionCategory(card.actionType || card.category);
      const condCtx = {
        phase,
        costumeStateTags: costumeTags,
        sceneCharCount,
        sourceForce: 10
      };
      if (Array.isArray(card.conditions) && card.conditions.length > 0 && !i18n.matchesVocabConditions(card.conditions, st, condCtx)) {
        continue;
      }
      if (!passesInheritedEventWeightGate(card, st, phase, { isRoot, isExempt: true, rng })) {
        continue;
      }

      let w = typeof weightCalculator === 'function'
        ? weightCalculator(card, {
            charDef,
            st,
            targetEvents: session.stepCount <= 3 ? session.initialEvents : [...session.initialEvents, 'lewd'],
            hotspotTargets: hsTargets,
            phase,
            sceneCharCount,
            allowMystic: true,
            ignoreActionLevel: true,
            ignoreSourceForce: true
          })
        : Math.max(1, Number(card.spawnWeight ?? 1));
      if (w <= 0) continue;

      // 階段 A（前 3 步）：優先走場景熱區對應的日常/情境行動（例如洗澡、外出）並沿其繼承鏈發展
      if (session.stepCount <= 3) {
        if (actType === 'daily' && hsTargets.some((t) => kws.includes(t))) w *= 4;
        if (kws.includes('observe_action')) w *= 0.4;
      } else {
        // 階段 B：若有阻擋目標的著裝，大幅提高對應脫衣鏈權重，並避免重新穿回衣物
        if (card.id === 'act_daily_dress_upper' || card.id === 'act_daily_dress_lower') {
          w *= 0.001;
        }
        if (missingSlots.some((slot) => card.costumeChanges?.[slot] === 'strip')) {
          w *= 1200;
        } else if (stripAncestorIds.has(card.id)) {
          w *= 300;
        }
        // 階段 C：從該目標鏈的最根部行動依序推進至目標結局
        if (card.id === nextGoalChainCard?.id) {
          w *= session.stepCount >= 5 ? 1500 : 300;
        } else if (activeGoalChainIds.has(card.id)) {
          w *= session.stepCount >= 5 ? 600 : 150;
        }
      }

      scored.push({ card, weight: w });
    }

    if (scored.length === 0) return null;
    const total = scored.reduce((acc, s) => acc + s.weight, 0) || 1;
    let roll = rng() * total;
    for (const s of scored) {
      roll -= s.weight;
      if (roll <= 0) return s.card;
    }
    return scored[scored.length - 1].card;
  };

  const nextGoalParents = Array.isArray(nextGoalChainCard?.parentActions) ? nextGoalChainCard.parentActions : [];
  const stayOnCurrentNode =
    session.stepCount < 4 ||
    session.currentActionId === 'root' ||
    activeGoalChainIds.has(session.currentActionId) ||
    session.currentActionId.includes('break_hymen') ||
    nextGoalParents.includes(session.currentActionId);
  let pickedCard = stayOnCurrentNode ? pickCardFromParent(session.currentActionId) : null;
  if (!pickedCard && session.currentActionId !== 'root') {
    session.currentActionId = 'root';
    pickedCard = pickCardFromParent('root');
  }
  if (!pickedCard) {
    session.finished = true;
    return null;
  }

  session.stepCount += 1;
  session.usedCardIds.add(pickedCard.id);
  session.currentActionId = pickedCard.id;

  // 模擬數值、服裝、處女膜與玩具抽選
  const actType = normalizeActionCategory(pickedCard.actionType || pickedCard.category);
  const kws = Array.isArray(pickedCard.keywords) ? pickedCard.keywords : [];
  if (actType === 'lewd' || actType === 'mystic') {
    session.arousalBonus = Math.min(6.0, session.arousalBonus + 0.9);
  }
  const hasInsertKw = kws.includes('insert_action') || kws.includes('masturbation_insert');
  const hasHymenWearKw = kws.includes('hymen') && !kws.includes('observe_action');
  if (hasInsertKw) {
    if (Number(st.hymen ?? 0) > 0) {
      st.hymen = 0;
    }
  } else if (hasHymenWearKw) {
    const curHymen = Number(st.hymen ?? 1.0);
    if (curHymen > 0) {
      st.hymen = Math.max(0.25, Number((curHymen - 0.25).toFixed(2)));
    }
  }

  applyCostumeChangeForCard(st, pickedCard);
  const postEquipped = getEffectiveEquippedFromSt(st);

  // 玩具抽選（手指固定 1.0 權重 + 持有玩具權重）
  let usedToy = null;
  const needsToyPick =
    kws.includes('masturbation_insert') ||
    (actType === 'lewd' && kws.includes('hymen') && !kws.includes('observe_action'));
  if (needsToyPick) {
    const wl = Array.isArray(pickedCard.itemWhitelist) && pickedCard.itemWhitelist.length > 0
      ? new Set(pickedCard.itemWhitelist)
      : null;
    const availableToys = getOwnedToyWeights(st).filter((e) => !wl || wl.has(e.item.id));
    if (availableToys.length > 0) {
      const totalToyW = 1 + availableToys.reduce((s, e) => s + e.weight, 0);
      let tRoll = rng() * totalToyW;
      if (tRoll >= 1) {
        tRoll -= 1;
        usedToy = availableToys[availableToys.length - 1].item;
        for (const e of availableToys) {
          tRoll -= e.weight;
          if (tRoll <= 0) {
            usedToy = e.item;
            break;
          }
        }
      }
    }
  }

  const topCard = postEquipped.top ? gameData.itemCards.get(postEquipped.top) : null;
  const bottomCard = postEquipped.bottom ? gameData.itemCards.get(postEquipped.bottom) : null;
  const braCard = postEquipped.bra ? gameData.itemCards.get(postEquipped.bra) : null;
  const pantiesCard = postEquipped.panties ? gameData.itemCards.get(postEquipped.panties) : null;

  const text = i18n.withRng(rng, () =>
    i18n.renderActionTemplateList(pickedCard, charDef, st, {
      scene,
      hotspot,
      otherChars,
      phase,
      sourceForce: Math.max(4, getActionRequiredForce(pickedCard)),
      topItemName: topCard ? i18n.resolve(topCard.name) : undefined,
      bottomItemName: bottomCard ? i18n.resolve(bottomCard.name) : undefined,
      braItemName: braCard ? i18n.resolve(braCard.name) : undefined,
      pantiesItemName: pantiesCard ? i18n.resolve(pantiesCard.name) : undefined,
      toyItemName: usedToy ? i18n.resolve(usedToy.name) : i18n.t('intervene.default_toy_finger')
    })
  ) || i18n.resolve(pickedCard.description) || i18n.resolve(pickedCard.name);

  const isClimax = kws.includes('climax_state') || pickedCard.id === goalCard.id;
  if (isClimax) st.vaginaState = Math.max(Number(st.vaginaState ?? 0), 4);
  else if (session.arousalBonus >= 4.0) st.vaginaState = Math.max(Number(st.vaginaState ?? 0), 3);
  else if (session.arousalBonus >= 2.0) st.vaginaState = Math.max(Number(st.vaginaState ?? 0), 2);
  else if (session.arousalBonus >= 1.0) st.vaginaState = Math.max(Number(st.vaginaState ?? 0), 1);

  if (pickedCard.id === goalCard.id) {
    session.goalReached = true;
    if (goalCard.id.includes('afterglow')) {
      session.afterglowDone = true;
      session.finished = true;
    }
  } else if (pickedCard.id === 'act_lewd_orgasm_afterglow' && session.goalReached) {
    session.afterglowDone = true;
    session.finished = true;
  }

  const somaticMode = computeVisualSomaticMode(pickedCard, postEquipped);
  const cardReqForce = getActionRequiredForce(pickedCard);
  const stepReqForce =
    somaticMode !== 'idle' && !session.finished
      ? Math.max(cardReqForce, isClimax ? 5.0 : 3.0)
      : 0;

  const step = {
    index: session.steps.length,
    actTitle: i18n.resolve(pickedCard.name),
    kind: isClimax ? 'climax' : pickedCard.id.includes('afterglow') ? 'afterglow' : 'action',
    cardId: pickedCard.id,
    title: i18n.resolve(pickedCard.name),
    text: String(text || '').trim(),
    isClimax,
    reqForce: stepReqForce,
    somaticMode,
    rodSize: usedToy ? Math.min(5, Math.max(1, Number(usedToy.rodSize ?? 1))) : 3,
    stimulationWeight: usedToy ? Math.min(10, Math.max(0, Number(usedToy.stimulationWeight ?? 0))) : 0,
    arousalBonus: Number(session.arousalBonus.toFixed(2)),
    vaginaState: Number(st.vaginaState ?? 0),
    hymen: Number(st.hymen ?? 1),
    equipped: postEquipped,
    stSnapshot: JSON.parse(JSON.stringify(st))
  };
  session.steps.push(step);
  return step;
}

const IMPACT_VOCAB_GROUPS = [
  {
    cls: 'impact-climax',
    posList: ['noun', 'verb'],
    targets: new Set(['climax_state', 'cum_liquid'])
  },
  {
    cls: 'impact-mystic',
    posList: ['noun'],
    targets: new Set(['mystic_force', 'penis', 'masturbation_insert'])
  },
  {
    cls: 'impact-part',
    posList: ['noun'],
    targets: new Set([
      'vagina', 'labia_appearance', 'hymen', 'nipple', 'chest',
      'hips', 'thigh', 'mouth', 'anus', 'waist', 'neck', 'foot'
    ])
  },
  {
    cls: 'impact-verb',
    posList: ['verb'],
    targets: new Set([
      'insert_action', 'masturbation_insert', 'masturbation_rub',
      'oral_action', 'paizuri_action', 'intercrural_action', 'lewd'
    ])
  }
];

function collectImpactTokensFromVocab(extraToyName = '') {
  const entries = gameData.vocab?.entries || {};
  const clsMap = new Map();

  for (const group of IMPACT_VOCAB_GROUPS) {
    for (const pos of group.posList) {
      const list = Array.isArray(entries[pos]) ? entries[pos] : [];
      for (const item of list) {
        const text = String(item?.text || '').trim();
        if (text.length < 2) continue;
        const targets = Array.isArray(item?.targets) ? item.targets : [];
        if (!targets.some((t) => group.targets.has(t))) continue;
        if (!clsMap.has(text)) {
          clsMap.set(text, group.cls);
        }
      }
    }
  }

  const extra = String(extraToyName || '').trim();
  if (extra) {
    clsMap.set(extra, 'impact-mystic');
  }
  return clsMap;
}

/**
 * 將劇情文字中的重點身體部位、高潮動詞、液體與神秘力量詞彙轉為視覺衝擊 HTML
 * 詞彙自動從當前語系詞庫（gameData.vocab.entries）依類別讀取
 * @param {string} rawText
 * @param {string} [extraToyName]
 * @returns {string}
 */
export function formatImpactStoryHtml(rawText, extraToyName = '') {
  const esc = String(rawText || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  const clsMap = collectImpactTokensFromVocab(extraToyName);
  if (clsMap.size === 0) return esc.replace(/\n/g, '<br>');

  const sortedWords = Array.from(clsMap.keys()).sort((a, b) => b.length - a.length);
  const pattern = new RegExp(
    `(${sortedWords.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`,
    'g'
  );

  return esc
    .replace(pattern, (m) => {
      const cls = clsMap.get(m) || 'impact-part';
      return `<span class="reader-impact-tok ${cls}">${m}</span>`;
    })
    .replace(/\n/g, '<br>');
}
