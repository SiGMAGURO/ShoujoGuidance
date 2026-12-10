import { gameData, BODY_PART_ID_SET, HOTSPOT_TARGET_ID_SET, GARMENT_STYLE_SET, EVENT_ID_SET } from './dataLoader.js';
import { StorageManager } from './storage.js';

export class I18nManager {
  currentLang = 'zh-TW';
  dictionaries = {};
  /** @type {Map<string, number>} 不保存、退出即刪除之詞彙去重權重紀錄檔 */
  usedVocabWeights = new Map();
  /** 編輯器預覽用：非 null 時 interpolateVocabTags 會記錄每個標籤的詞彙來源並輸出標記 */
  _trace = null;
  _lastPick = null;
  /** @type {(() => number) | null} */
  _rng = null;

  rand() {
    return typeof this._rng === 'function' ? this._rng() : Math.random();
  }

  withRng(rngFn, fn) {
    const prev = this._rng;
    this._rng = typeof rngFn === 'function' ? rngFn : null;
    try {
      return fn();
    } finally {
      this._rng = prev;
    }
  }

  async loadLanguage(lang) {
    if (!this.dictionaries['zh-TW']) {
      const zhRes = await fetch('./data/i18n/zh-TW.json');
      if (zhRes.ok) {
        this.dictionaries['zh-TW'] = await zhRes.json();
      }
    }

    if (!this.dictionaries[lang]) {
      const res = await fetch(`./data/i18n/${lang}.json`);
      if (!res.ok) {
        throw new Error(`Failed to load language file: ${lang}`);
      }
      this.dictionaries[lang] = await res.json();
    }
    this.currentLang = lang;
    document.documentElement.lang = lang;
    if (typeof gameData?.loadLocalizedVocabAndTemplates === 'function') {
      await gameData.loadLocalizedVocabAndTemplates(lang);
    }
  }

  getLang() {
    return this.currentLang;
  }

  t(keyPath, params) {
    const parts = keyPath.split('.');
    const rawVal = this.lookup(this.dictionaries[this.currentLang], parts);
    const fallbackVal =
      typeof rawVal === 'string' && rawVal.trim().length > 0
        ? rawVal
        : this.lookup(this.dictionaries['zh-TW'], parts);

    let text =
      typeof fallbackVal === 'string' && fallbackVal.length > 0
        ? fallbackVal
        : keyPath;

    if (params) {
      for (const [k, v] of Object.entries(params)) {
        text = text.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
      }
    }
    return text;
  }

  resolve(val) {
    if (!val) return '';
    if (typeof val === 'string') return val;
    const current = val[this.currentLang];
    if (typeof current === 'string' && current.trim().length > 0) {
      return current;
    }
    return (
      val['zh-TW'] ||
      Object.values(val).find((v) => typeof v === 'string' && v.trim().length > 0) ||
      ''
    );
  }

  getEventName(eventId, random = false) {
    return gameData.getVocabTerm('events', eventId, random);
  }

  getTopicName(topicId, random = false) {
    return this.getEventName(topicId, random);
  }

  getBodyPartName(partId, random = false) {
    if (random) {
      const nounList = gameData.vocab?.entries?.noun || [];
      const cands = nounList
        .filter((e) => Array.isArray(e.targets) && e.targets.includes(partId) && e.text)
        .map((e) => e.text);
      if (cands.length > 0) {
        return this.pickWeightedVocabWord(cands);
      }
    }
    for (const cat of gameData.targets?.categories || []) {
      const hit = (cat.items || []).find((it) => it.id === partId);
      if (hit) return this.resolve(hit.label);
    }
    return gameData.getVocabTerm('bodyparts', partId, random);
  }

  /**
   * 每次生成新文本前：將紀錄檔中每個已使用詞彙權重 +0.2，>= 1 時移除
   */
  advanceUsedVocabWeights() {
    for (const [word, w] of this.usedVocabWeights.entries()) {
      const next = w + 0.2;
      if (next >= 1) {
        this.usedVocabWeights.delete(word);
      } else {
        this.usedVocabWeights.set(word, Number(next.toFixed(2)));
      }
    }
  }

  /**
   * 每次輸出詞彙時：加入紀錄檔並設定／重設權重為 0.01
   */
  recordUsedVocabWord(word) {
    if (typeof word === 'string' && word.trim().length > 0) {
      this.usedVocabWeights.set(word, 0.01);
    }
  }

  /**
   * 依不重複權重池（與可選條件數加權）抽選詞彙並紀錄
   * @param {Array<string | { text: string, condCount?: number }>} candidates
   */
  pickWeightedVocabWord(candidates) {
    const valid = (candidates || [])
      .map((item) =>
        typeof item === 'string'
          ? { text: item, condCount: 0 }
          : { text: item?.text || '', condCount: Number(item?.condCount ?? 0) }
      )
      .filter((item) => typeof item.text === 'string' && item.text.trim().length > 0);
    if (valid.length === 0) return '';
    const weights = valid.map((item) => {
      const baseWeight = this.usedVocabWeights.has(item.text)
        ? this.usedVocabWeights.get(item.text)
        : 1.0;
      const specificityBoost = Math.pow(10, Math.min(4, Math.max(0, item.condCount)));
      return baseWeight * specificityBoost;
    });
    const total = weights.reduce((a, b) => a + b, 0);
    let roll = this.rand() * total;
    let chosen = valid[0].text;
    for (let i = 0; i < valid.length; i++) {
      roll -= weights[i];
      if (roll <= 0) {
        chosen = valid[i].text;
        break;
      }
    }
    this.recordUsedVocabWord(chosen);
    return chosen;
  }

  resolveTargetId(targetRaw, context = {}) {
    const t = String(targetRaw || '').trim();
    if (t === '$hotspot' || t === '指定熱區') {
      return '$hotspot';
    }
    if (t === '指定部位') {
      return context.targetBodyPart || 'nipple';
    }
    if (t === '$item_wear' || t === '道具穿上' || t === '$item_strip' || t === '道具脫下') {
      const rawStyle = context.garmentStyle || context.item?.garmentStyle || 'elastic_waist';
      const style = GARMENT_STYLE_SET.has(rawStyle) ? rawStyle : 'elastic_waist';
      const suffix = t === '$item_wear' || t === '道具穿上' ? 'wear' : 'strip';
      return `style_${style}_${suffix}`;
    }
    for (const cat of gameData.targets?.categories || []) {
      for (const item of cat.items || []) {
        const zhLabel = typeof item.label === 'string' ? item.label : item.label?.['zh-TW'];
        if (item.id === t || this.resolve(item.label) === t || zhLabel === t) {
          return item.id;
        }
      }
    }
    return t;
  }

  getPersonalityZones(personality) {
    const x = Number(personality?.[0] ?? 0);
    const y = Number(personality?.[1] ?? 0);
    const defs = gameData.getPersonalityZoneDefs();
    return defs
      .filter((z) => x >= z.xMin && x <= z.xMax && y >= z.yMin && y <= z.yMax)
      .map((z) => z.id);
  }

  getPersonalityZoneX(personality) {
    const x = Number(personality?.[0] ?? 0);
    const { xBands } = gameData.getPersonalityAxisDefs();
    return xBands.filter((b) => x >= b.min && x <= b.max).map((b) => b.id);
  }

  getPersonalityZoneY(personality) {
    const y = Number(personality?.[1] ?? 0);
    const { yBands } = gameData.getPersonalityAxisDefs();
    return yBands.filter((b) => y >= b.min && y <= b.max).map((b) => b.id);
  }

  getBodyShapeZone(heightCm, weightKg) {
    const h = Math.max(80, Math.min(200, Number(heightCm ?? 160)));
    const w = Math.max(10, Math.min(90, Number(weightKg ?? 48)));
    const hM = h / 100;
    const bmi = w / (hM * hM);

    const hBand = h < 148 ? 'short' : h < 163 ? 'medium' : 'tall';
    const bBand = bmi < 18.0 ? 'slim' : bmi < 22.0 ? 'balanced' : 'plump';
    return `${hBand}_${bBand}`;
  }

  matchesVocabConditions(conditions, stats, context = {}) {
    if (!Array.isArray(conditions) || conditions.length === 0) return true;
    const stateMap = {
      ageStage: gameData.getAgeStage(stats?.age),
      skinTone: gameData.normalizeSkinTone(stats?.skinTone),
      breastSize: Number(stats?.breastSize ?? 1),
      nippleAppearance: Number(stats?.nippleAppearance ?? 1),
      labiaAppearance: Number(stats?.labiaAppearance ?? 0),
      vaginaState: Number(stats?.vaginaState ?? 0),
      hymenStage: gameData.getHymenStageInt(stats?.hymen ?? 0),
      personalityZone: this.getPersonalityZones(stats?.personality),
      personalityZoneX: this.getPersonalityZoneX(stats?.personality),
      personalityZoneY: this.getPersonalityZoneY(stats?.personality),
      bodyShapeZone: this.getBodyShapeZone(stats?.heightCm, stats?.weightKg),
      awareness: Math.round(Number(stats?.awareness ?? 0)),
      acceptance: Math.round(
        Number(
          stats?.acceptance ??
            (typeof gameData?.getDerivedAcceptanceAndRate === 'function'
              ? gameData.getDerivedAcceptanceAndRate(stats).acceptance
              : 0)
        )
      ),
      sourceForce: Math.round(Number(context?.sourceForce ?? stats?.sourceForce ?? 5)),
      phase: Math.max(1, Math.min(6, Math.round(Number(context?.phase ?? stats?.phase ?? 1)))),
      costumeState: Array.isArray(context?.costumeStateTags)
        ? context.costumeStateTags
        : (() => {
            const eq = stats?.equippedCostumes || {};
            return [
              eq.top ? 'costume_top_worn' : 'costume_top_none',
              eq.bottom ? 'costume_bottom_worn' : 'costume_bottom_none',
              eq.bra ? 'costume_bra_worn' : 'costume_bra_none',
              eq.panties ? 'costume_panties_worn' : 'costume_panties_none'
            ];
          })(),
      sceneCharCount: Math.max(1, Math.round(Number(context?.sceneCharCount ?? 1))),
      prevPhaseKeyword: Array.isArray(context?.prevPhaseKeywords) ? context.prevPhaseKeywords : [],
      prevPhaseActionId: Array.isArray(context?.prevPhaseActionIds) ? context.prevPhaseActionIds : [],
      personalityX: (stats?.personality?.[0] ?? 0) >= 0 ? 1 : 0,
      personalityY: (stats?.personality?.[1] ?? 0) >= 0 ? 1 : 0
    };

    return conditions.every((cond) => {
      if (!cond || !cond.field) return true;
      let actual = stateMap[cond.field];
      if (actual === undefined && typeof cond.field === 'string' && cond.field.startsWith('hotspotLv:')) {
        const ev = cond.field.slice('hotspotLv:'.length);
        const hs = context?.hotspot;
        const targets = Array.isArray(hs?.targetTypes) ? hs.targetTypes : [];
        if (targets.includes(ev)) {
          const raw = hs?.eventLevels?.[ev];
          actual = typeof raw === 'number' && Number.isFinite(raw) ? Math.max(0, Math.min(4, Math.round(raw))) : 1;
        } else {
          actual = 0;
        }
      }
      if (actual === undefined) return false;
      const expected = cond.value;
      if (Array.isArray(actual)) {
        if (cond.op === '=') return actual.map(String).includes(String(expected));
        if (cond.op === '!=') return !actual.map(String).includes(String(expected));
        return false;
      }
      if (cond.op === '=') return String(actual) === String(expected) || Number(actual) === Number(expected);
      if (cond.op === '<=') return Number(actual) <= Number(expected);
      if (cond.op === '>=') return Number(actual) >= Number(expected);
      return false;
    });
  }

  pickConditionalVocab(posType, targetRaw, stats, context = {}) {
    let targetId = this.resolveTargetId(targetRaw, context);
    if (targetId === '$hotspot') {
      const ctxHs = /** @type {any} */ (context)?.hotspot;
      const hotspots = Array.isArray(context.scene?.hotspots) ? context.scene.hotspots : [];
      const hs =
        ctxHs && (ctxHs.name || Array.isArray(ctxHs.targetTypes))
          ? ctxHs
          : hotspots.length > 0
            ? hotspots[Math.floor(this.rand() * hotspots.length)]
            : null;
      if (posType === 'noun') {
        return hs ? this.resolve(hs.name) : '';
      }
      const hsTargets = (Array.isArray(hs?.targetTypes) ? hs.targetTypes : []).filter((t) =>
        HOTSPOT_TARGET_ID_SET.has(t)
      );
      targetId =
        hsTargets.length > 0
          ? hsTargets[Math.floor(this.rand() * hsTargets.length)]
          : 'hotspot_upright';
    } else if (posType === 'noun' && HOTSPOT_TARGET_ID_SET.has(targetId)) {
      const ctxHs = /** @type {any} */ (context)?.hotspot;
      if (ctxHs && Array.isArray(ctxHs.targetTypes) && ctxHs.targetTypes.includes(targetId)) {
        return this.resolve(ctxHs.name);
      }
      const hotspots = Array.isArray(context.scene?.hotspots) ? context.scene.hotspots : [];
      const matchingHs = hotspots.filter(
        (hs) => Array.isArray(hs?.targetTypes) && hs.targetTypes.includes(targetId)
      );
      if (matchingHs.length > 0) {
        const pickedHs = matchingHs[Math.floor(this.rand() * matchingHs.length)];
        return this.resolve(pickedHs.name);
      }
      return '';
    }

    const list = gameData.vocab?.entries?.[posType] || [];
    const matchedEntries = list.filter((entry) => {
      if (!entry || typeof entry.text !== 'string' || !entry.text.trim()) return false;
      const targets = Array.isArray(entry.targets) ? entry.targets : [];
      if (!targets.includes(targetId)) return false;
      return this.matchesVocabConditions(entry.conditions, stats, context);
    });

    if (matchedEntries.length > 0) {
      // 條件數加權：條件越多倍率越高 (10^條件數)，搭配衰減池讓唯一高條件詞剛用過時仍可輪替次一層詞彙
      const pickedText = this.pickWeightedVocabWord(
        matchedEntries.map((e) => ({
          text: e.text.trim(),
          condCount: Array.isArray(e.conditions) ? e.conditions.length : 0
        }))
      );
      if (this._trace) {
        const hit = list.findIndex((e) => matchedEntries.includes(e) && e.text.trim() === pickedText);
        if (hit >= 0) this._lastPick = { pos: posType, idx: hit, targetId, stats, context };
      }
      return pickedText;
    }

    // Fallback 至系統基礎代碼詞庫
    if (posType === 'noun' && BODY_PART_ID_SET.has(targetId)) {
      return this.pickWeightedVocabWord(gameData.vocab?.bodyparts?.[targetId] || []);
    }
    if (posType === 'noun' && targetId === 'hymen') {
      return '處女膜';
    }
    if (posType === 'adjective' && targetId === 'hymen') {
      const stage = String(gameData.getHymenStageInt(stats?.hymen ?? 0));
      return this.pickWeightedVocabWord(gameData.vocab?.hymenStage?.[stage] || []);
    }
    if (posType === 'adverb' && targetId === 'personality_emotion') {
      return this.getPersonalityEmotionAdverb(stats?.personality, true);
    }
    return '';
  }

  getBodyPartAdjective(stats, partId, random = false) {
    const picked = this.pickConditionalVocab('adjective', partId, stats);
    return picked || '';
  }

  getHymenStageTerm(hymenVal, random = false) {
    const stageInt = gameData.getHymenStageInt(hymenVal);
    const adjList = gameData.vocab?.entries?.adjective || [];
    const matched = adjList
      .filter(
        (e) =>
          Array.isArray(e.targets) &&
          e.targets.includes('hymen') &&
          this.matchesVocabConditions(e.conditions, { hymen: hymenVal })
      )
      .map((e) => e.text);
    if (matched.length > 0) {
      return random ? this.pickWeightedVocabWord(matched) : matched[0];
    }
    const metaOpt = gameData.getConditionFieldMeta().find((m) => m.field === 'hymenStage')?.options?.find((o) => o.value === stageInt);
    return metaOpt ? metaOpt.label.replace(/^\d+\s*-\s*/, '') : String(stageInt);
  }

  getPersonalityEmotionAdverb(personality, random = false) {
    const [x, y] = personality || [0, 0];
    const advList = gameData.vocab?.entries?.adverb || [];
    const matched = advList
      .filter(
        (e) =>
          Array.isArray(e.targets) &&
          e.targets.includes('personality_emotion') &&
          this.matchesVocabConditions(e.conditions, { personality: [x, y] })
      )
      .map((e) => e.text);
    if (matched.length > 0) {
      return random ? this.pickWeightedVocabWord(matched) : matched[0];
    }
    return '';
  }

  renderObserveTemplate(partId, charDef, stats, context = {}) {
    const templateId = `observe_${partId}`;
    const text = this.renderCompositeTemplate({
      type: 'observe',
      keywords: [partId],
      charDef,
      stats,
      context: { ...context, targetBodyPart: partId }
    });
    if (text) {
      return { templateId, text };
    }

    const legacyTemplates =
      gameData.templates?.observeTemplates?.[templateId] ||
      gameData.vocab?.observeTemplates?.[templateId] ||
      [];
    const valid = legacyTemplates.filter((s) => typeof s === 'string' && s.trim().length > 0);
    if (valid.length === 0) {
      return { templateId, text: '' };
    }
    const raw = valid[Math.floor(this.rand() * valid.length)];
    const rendered = this.interpolateVocabTags(raw, charDef, stats, { ...context, targetBodyPart: partId });
    return { templateId, text: rendered.endsWith('。') ? rendered : `${rendered}。` };
  }

  /**
   * 依部位等級表選擇／抽取部位（支援數值或 [權重Lv, 敏感度Lv] 陣列）：
   * - mode === 'max'：必取最高等級（若有相同則隨機抽 1），不調低 weightPool 權重
   * - mode === 'weighted_decay'：依 weightPool 權重隨機抽取，抽中後將該部位權重設為 0.01
   * @param {Record<string, number | [number, number]> | null | undefined} levelMap
   * @param {'max' | 'weighted_decay'} [mode]
   * @param {Map<string, number> | null} [weightPool]
   * @returns {string}
   */
  pickActionBodyPartByLevels(levelMap, mode = 'max', weightPool = null) {
    /** @type {Array<[string, number]>} */
    const entries = Object.entries(levelMap || {})
      .map(([bp, raw]) => {
        const val = Array.isArray(raw) ? raw[0] : raw;
        return /** @type {[string, number]} */ ([bp, Math.max(0, Math.round(Number(val) || 0))]);
      })
      .filter(([, lv]) => lv > 0);
    if (entries.length === 0) return '';

    if (mode === 'max') {
      const maxLv = Math.max(...entries.map(([, lv]) => lv));
      const top = entries.filter(([, lv]) => lv === maxLv);
      return top[Math.floor(this.rand() * top.length)][0];
    }

    const pool = weightPool || new Map(entries);
    const candidates = entries.map(([bp, lv]) => ({
      bp,
      w: Math.max(0.01, Number(pool.get(bp) ?? lv))
    }));
    const total = candidates.reduce((s, c) => s + c.w, 0);
    let roll = this.rand() * total;
    let chosen = candidates[candidates.length - 1].bp;
    for (const c of candidates) {
      roll -= c.w;
      if (roll <= 0) {
        chosen = c.bp;
        break;
      }
    }
    pool.set(chosen, 0.01);
    return chosen;
  }

  /**
   * 從行動卡的「定型文清單 (templates: [[tplId, weight], ...])」抽出並組合定型文：
   * - 只要清單中存在行為 (behavior) 定型文，總是先排除觀察權重、優先挑選行為作為主句，再依機率組合 1~2 句觀察定型文
   * - 若清單中僅有觀察 (observe) 定型文，則執行觀察自有組合（最多 3 句倒序）
   * @param {any} actionCard
   * @param {any} charDef
   * @param {any} stats
   * @param {any} [context]
   * @returns {string}
   */
  renderActionTemplateList(actionCard, charDef, stats, context = {}) {
    this.advanceUsedVocabWeights();
    const pool = Array.isArray(gameData.templates?.templates) ? gameData.templates.templates : [];
    const tplMap = new Map(pool.map((t, idx) => [t?.id || `tpl_${idx + 1}`, t]));
    const ctxAny = /** @type {any} */ (context || {});

    const isSatisfiedByScene = (tpl, scene, ctx) => {
      const refs = [];
      for (const m of String(tpl?.text || '').matchAll(/\{(noun|adj|verb|adv):([^}]+)\}/g)) {
        const kind = m[1];
        const ref = String(m[2] || '').trim();
        if (HOTSPOT_TARGET_ID_SET.has(ref) || (kind === 'noun' && (ref === '$hotspot' || ref === '指定熱區'))) {
          refs.push(ref === '指定熱區' ? '$hotspot' : ref);
        }
      }
      if (refs.length === 0) return true;
      const ctxHs = ctx?.hotspot;
      const sceneHotspots = Array.isArray(scene?.hotspots) ? scene.hotspots : [];
      return refs.every((hTarget) => {
        if (hTarget === '$hotspot') {
          if (ctxHs && ctxHs.name) return true;
          return ctxHs === undefined && sceneHotspots.length > 0;
        }
        return sceneHotspots.some((hs) => Array.isArray(hs?.targetTypes) && hs.targetTypes.includes(hTarget));
      });
    };

    const rawEntries = Array.isArray(actionCard?.templates) ? actionCard.templates : [];
    const validEntries = rawEntries
      .map(([tid, w]) => ({
        tpl: tplMap.get(String(tid || '').trim()),
        weight: Math.max(0, Number(w ?? 0))
      }))
      .filter((e) => e.tpl && e.tpl.text && e.weight > 0 && isSatisfiedByScene(e.tpl, ctxAny?.scene, ctxAny));

    if (validEntries.length === 0) {
      return '';
    }

    const behaviorPool = validEntries.filter((e) => e.tpl.type === 'behavior');
    const observePool = validEntries.filter((e) => e.tpl.type !== 'behavior');

    const pickWeightedEntry = (list) => {
      if (!list || list.length === 0) return null;
      const total = list.reduce((s, e) => s + e.weight, 0);
      if (total <= 0) return list[0];
      let roll = this.rand() * total;
      for (const e of list) {
        roll -= e.weight;
        if (roll <= 0) return e;
      }
      return list[list.length - 1];
    };

    const partLevels = ctxAny.partLevels || actionCard?.bodyParts || null;
    const obsWeightPool = partLevels
      ? new Map(
          Object.entries(partLevels)
            .map(([bp, raw]) => {
              const val = Array.isArray(raw) ? raw[0] : raw;
              return /** @type {[string, number]} */ ([bp, Math.max(0, Math.round(Number(val) || 0))]);
            })
            .filter(([, lv]) => lv > 0)
        )
      : null;

    const behaviorPartId = partLevels
      ? this.pickActionBodyPartByLevels(partLevels, 'max', null)
      : ctxAny.targetBodyPart || '';

    const pickObserveSlotPart = () =>
      obsWeightPool && obsWeightPool.size > 0
        ? this.pickActionBodyPartByLevels(partLevels, 'weighted_decay', obsWeightPool)
        : ctxAny.targetBodyPart || '';

    /** @type {Array<{ item: { tpl: any }, partId: string }>} */
    let orderedSlots = [];

    if (behaviorPool.length > 0) {
      // 只要存在行為定型文，總是先排除觀察權重、優先挑選行為進行組合
      const mainBehavior = pickWeightedEntry(behaviorPool);
      const mainSlot = { item: mainBehavior, partId: behaviorPartId };
      orderedSlots = [mainSlot];

      if (observePool.length > 0 && this.rand() < 0.4) {
        const obs1 = pickWeightedEntry(observePool);
        const obs1Part = pickObserveSlotPart();
        const remObs = observePool.filter((e) => e !== obs1);
        if (remObs.length > 0 && this.rand() < 0.2) {
          const obs2 = pickWeightedEntry(remObs);
          const obs2Part = pickObserveSlotPart();
          const slot1 = { item: obs1, partId: obs1Part };
          const slot2 = { item: obs2, partId: obs2Part };
          orderedSlots = this.rand() < 0.5 ? [slot2, slot1, mainSlot] : [slot2, mainSlot, slot1];
        } else {
          orderedSlots = [{ item: obs1, partId: obs1Part }, mainSlot];
        }
      }
    } else if (observePool.length > 0) {
      // 只有觀察定型文時，執行觀察自有組合
      const tpl0 = pickWeightedEntry(observePool);
      const selected = [{ item: tpl0, partId: pickObserveSlotPart() }];
      const rem1 = observePool.filter((e) => e !== tpl0);
      if (rem1.length > 0 && this.rand() < 0.4) {
        const tpl1 = pickWeightedEntry(rem1);
        selected.push({ item: tpl1, partId: pickObserveSlotPart() });
        const rem2 = rem1.filter((e) => e !== tpl1);
        if (rem2.length > 0 && this.rand() < 0.2) {
          const tpl2 = pickWeightedEntry(rem2);
          selected.push({ item: tpl2, partId: pickObserveSlotPart() });
        }
      }
      orderedSlots = [...selected].reverse();
    }

    const parts = orderedSlots
      .map(({ item, partId }) =>
        this.interpolateVocabTags(
          item.tpl.text,
          charDef,
          stats,
          partId ? { ...context, targetBodyPart: partId } : context
        )
          .trim()
          .replace(/。+$/, '')
      )
      .filter((s) => s.length > 0);

    if (parts.length === 0) return '';
    return `${parts.join('，')}。`;
  }

  /**
   * 依類型（'observe' | 'behavior'）與關鍵字（「全部包含」原則 + 最多 +2 倒序組合）生成定型文
   */
  renderCompositeTemplate({ type = null, keywords = [], charDef, stats, context = {} }) {
    this.advanceUsedVocabWeights();
    const pool = Array.isArray(gameData.templates?.templates) ? gameData.templates.templates : [];
    const resolvedType =
      type === 'observe' || type === 'behavior'
        ? type
        : keywords.includes('行為')
          ? 'behavior'
          : 'observe';

    const ctxAny = /** @type {any} */ (context || {});
    const partLevels =
      ctxAny.partLevels ||
      ctxAny.actionCard?.bodyParts ||
      null;
    const obsWeightPool = partLevels
      ? new Map(
          Object.entries(partLevels)
            .map(([bp, raw]) => {
              const val = Array.isArray(raw) ? raw[0] : raw;
              return /** @type {[string, number]} */ ([bp, Math.max(0, Math.round(Number(val) || 0))]);
            })
            .filter(([, lv]) => lv > 0)
        )
      : null;

    const actionKeys = keywords.filter((k) => k && k !== '觀察' && k !== 'observe_action' && k !== '行為');
    const actionKeySet = new Set(actionKeys);

    const normalizeTplType = (tpl) => {
      if (tpl?.type === 'observe' || tpl?.type === 'behavior') return tpl.type;
      const kws = Array.isArray(tpl?.keywords) ? tpl.keywords : [];
      return kws.includes('行為') ? 'behavior' : 'observe';
    };

    const normalizeTplKeys = (tpl) =>
      (Array.isArray(tpl?.keywords) ? tpl.keywords : []).filter(
        (k) => k && k !== '觀察' && k !== 'observe_action' && k !== '行為'
      );

    const getTemplateHotspotTargets = (tplText) => {
      const refs = [];
      for (const m of String(tplText || '').matchAll(/\{(noun|adj|verb|adv):([^}]+)\}/g)) {
        const kind = m[1];
        const ref = String(m[2] || '').trim();
        if (HOTSPOT_TARGET_ID_SET.has(ref) || (kind === 'noun' && (ref === '$hotspot' || ref === '指定熱區'))) {
          refs.push(ref === '指定熱區' ? '$hotspot' : ref);
        }
      }
      for (const m of String(tplText || '').matchAll(/\{(名詞|形容詞|動詞|副詞)\(([^)]+)\)\}/g)) {
        const kind = m[1];
        const ref = String(m[2] || '').trim();
        if (HOTSPOT_TARGET_ID_SET.has(ref) || (kind === '名詞' && (ref === '$hotspot' || ref === '指定熱區'))) {
          refs.push(ref === '指定熱區' ? '$hotspot' : ref);
        }
      }
      return refs;
    };

    const isTemplateSatisfiedByScene = (tpl, scene, ctx) => {
      const requiredHotspots = getTemplateHotspotTargets(tpl?.text);
      if (requiredHotspots.length === 0) return true;
      const ctxHs = ctx?.hotspot;
      const sceneHotspots = Array.isArray(scene?.hotspots) ? scene.hotspots : [];
      return requiredHotspots.every((hTarget) => {
        if (hTarget === '$hotspot') {
          if (ctxHs && ctxHs.name) return true;
          return ctxHs === undefined && sceneHotspots.length > 0;
        }
        return sceneHotspots.some(
          (hs) => Array.isArray(hs?.targetTypes) && hs.targetTypes.includes(hTarget)
        );
      });
    };

    const buildPoolForType = (targetType) =>
      pool
        .filter(
          (tpl) =>
            normalizeTplType(tpl) === targetType &&
            typeof tpl?.text === 'string' &&
            tpl.text.trim().length > 0 &&
            isTemplateSatisfiedByScene(tpl, ctxAny?.scene, context)
        )
        .map((tpl) => {
          const kws = normalizeTplKeys(tpl);
          return { tpl, kws, kCount: kws.length };
        });

    const sameTypePool = buildPoolForType(resolvedType);
    const observePool = resolvedType === 'observe' ? sameTypePool : buildPoolForType('observe');

    const pickMatched = (targetPool) =>
      actionKeys.length > 0
        ? targetPool.filter((item) => item.kCount > 0 && item.kws.every((k) => actionKeySet.has(k)))
        : [];

    const mainCandidates = pickMatched(sameTypePool);
    let tpl0 = null;
    if (mainCandidates.length > 0) {
      const kMax = Math.max(...mainCandidates.map((c) => c.kCount));
      const topCands = mainCandidates.filter((c) => c.kCount === kMax);
      tpl0 = topCands[Math.floor(this.rand() * topCands.length)];
    } else {
      const generic = sameTypePool.filter((item) => item.kCount === 0);
      const fallbackPool = generic.length > 0 ? generic : sameTypePool;
      if (fallbackPool.length === 0) return '';
      tpl0 = fallbackPool[Math.floor(this.rand() * fallbackPool.length)];
    }

    const behaviorPartId =
      resolvedType === 'behavior' && partLevels
        ? this.pickActionBodyPartByLevels(partLevels, 'max', null)
        : ctxAny.targetBodyPart || '';

    const pickObserveSlotPart = () =>
      obsWeightPool && obsWeightPool.size > 0
        ? this.pickActionBodyPartByLevels(partLevels, 'weighted_decay', obsWeightPool)
        : ctxAny.targetBodyPart || '';

    const pickObserveCandidate = (cands, partId) => {
      if (cands.length === 0) return null;
      if (partId) {
        const partMatched = cands.filter((c) => c.kws.includes(partId));
        if (partMatched.length > 0) {
          return partMatched[Math.floor(this.rand() * partMatched.length)];
        }
      }
      return cands[Math.floor(this.rand() * cands.length)];
    };

    /** @type {Array<{ item: any, partId: string }>} */
    let orderedSlots = [{ item: tpl0, partId: resolvedType === 'behavior' ? behaviorPartId : pickObserveSlotPart() }];
    if (resolvedType === 'behavior') {
      // 行為類型：組合只會尋找觀察定型文
      const obsCandidates = pickMatched(observePool);
      // 第一次抽選不排除任何相同數量的標籤
      if (obsCandidates.length > 0 && this.rand() < 0.4) {
        const obs1Part = pickObserveSlotPart();
        const obs1 = pickObserveCandidate(obsCandidates, obs1Part);
        // 進入第二次抽選時才排除跟 obs1 相同標籤數的觀察定型文
        const obsRem2 = obsCandidates.filter((c) => c !== obs1 && c.kCount !== obs1.kCount);
        if (obsRem2.length > 0 && this.rand() < 0.2) {
          const obs2Part = pickObserveSlotPart();
          const obs2 = pickObserveCandidate(obsRem2, obs2Part);
          const slot1 = { item: obs1, partId: obs1Part };
          const slot2 = { item: obs2, partId: obs2Part };
          const mainSlot = { item: tpl0, partId: behaviorPartId };
          // 第 1 次抽到的觀察定型文有各半機率加在兩者之間或最後面
          orderedSlots = this.rand() < 0.5 ? [slot2, slot1, mainSlot] : [slot2, mainSlot, slot1];
        } else {
          orderedSlots = [{ item: obs1, partId: obs1Part }, { item: tpl0, partId: behaviorPartId }];
        }
      }
    } else if (mainCandidates.length > 0) {
      // 觀察類型：倒序組裝 [定型文_2, 定型文_1, 定型文_0]
      const selected = [orderedSlots[0]];
      const rem1 = mainCandidates.filter((c) => c.kCount !== tpl0.kCount);
      if (rem1.length > 0 && this.rand() < 0.4) {
        const tpl1 = rem1[Math.floor(this.rand() * rem1.length)];
        selected.push({ item: tpl1, partId: pickObserveSlotPart() });
        const rem2 = rem1.filter((c) => c !== tpl1 && c.kCount !== tpl0.kCount);
        const rem2DiffCount = rem2.filter((c) => c.kCount !== tpl1.kCount);
        const pool2 = rem2DiffCount.length > 0 ? rem2DiffCount : rem2;
        if (pool2.length > 0 && this.rand() < 0.2) {
          const tpl2 = pool2[Math.floor(this.rand() * pool2.length)];
          selected.push({ item: tpl2, partId: pickObserveSlotPart() });
        }
      }
      orderedSlots = [...selected].reverse();
    }

    const parts = orderedSlots
      .map(({ item, partId }) =>
        this.interpolateVocabTags(
          item.tpl.text,
          charDef,
          stats,
          partId ? { ...context, targetBodyPart: partId } : context
        )
          .trim()
          .replace(/。+$/, '')
      )
      .filter((s) => s.length > 0);

    if (parts.length === 0) return '';
    return `${parts.join('，')}。`;
  }

  interpolateVocabTags(template, charDef, stats, context = {}) {
    let resolvedCtx = context;
    const ctxAny = /** @type {any} */ (context);
    if (
      ctxAny &&
      ctxAny.hotspot === undefined &&
      Array.isArray(ctxAny.scene?.hotspots) &&
      ctxAny.scene.hotspots.length > 0 &&
      /(\$hotspot|指定熱區)/.test(String(template || ''))
    ) {
      const hsPool = ctxAny.scene.hotspots;
      resolvedCtx = { ...ctxAny, hotspot: hsPool[Math.floor(this.rand() * hsPool.length)] };
    }

    const resolveDataField = (key) => {
      if (key === 'charName' || key === '角色名稱') return this.resolve(charDef?.name);
      if (key === 'otherChar' || key === '在場其他角色') {
        const fallbackOther = this.t('narrative_fallbacks.other_char');
        const others = Array.isArray(resolvedCtx.otherChars) ? resolvedCtx.otherChars : [];
        if (others.length > 0) {
          const picked = others[Math.floor(this.rand() * others.length)];
          return typeof picked === 'string' ? picked : this.resolve(picked?.name) || fallbackOther;
        }
        return fallbackOther;
      }
      if (key === 'age' || key === '年齡') return StorageManager.formatDisplayAge(stats?.age);
      if (key === 'skinTone' || key === '膚色') return gameData.getSkinToneLabel(stats?.skinTone);
      if (key === 'topItem' || key === '道具-上衣') {
        if (resolvedCtx.topItemName) return resolvedCtx.topItemName;
        const topId = stats?.equippedCostumes?.top;
        const topCard = topId ? gameData.itemCards?.get(topId) : null;
        return (topCard ? this.resolve(topCard.name) : '') || this.t('narrative_fallbacks.top_item');
      }
      if (key === 'bottomItem' || key === '道具-下裝') {
        if (resolvedCtx.bottomItemName) return resolvedCtx.bottomItemName;
        const bottomId = stats?.equippedCostumes?.bottom;
        const bottomCard = bottomId ? gameData.itemCards?.get(bottomId) : null;
        return (bottomCard ? this.resolve(bottomCard.name) : '') || this.t('narrative_fallbacks.bottom_item');
      }
      if (key === 'braItem' || key === '道具-內衣') {
        if (resolvedCtx.braItemName) return resolvedCtx.braItemName;
        const braId = stats?.equippedCostumes?.bra;
        const braCard = braId ? gameData.itemCards?.get(braId) : null;
        return (braCard ? this.resolve(braCard.name) : '') || this.t('narrative_fallbacks.bra_item');
      }
      if (key === 'pantiesItem' || key === '道具-內褲') {
        if (resolvedCtx.pantiesItemName) return resolvedCtx.pantiesItemName;
        const pantiesId = stats?.equippedCostumes?.panties;
        const pantiesCard = pantiesId ? gameData.itemCards?.get(pantiesId) : null;
        return (pantiesCard ? this.resolve(pantiesCard.name) : '') || this.t('narrative_fallbacks.panties_item');
      }
      if (key === 'toyItem' || key === '道具-玩具' || key === '玩具名稱') {
        return (
          resolvedCtx.toyItemName ||
          this.pickConditionalVocab('noun', 'masturbation_insert', stats, resolvedCtx) ||
          this.t('narrative_fallbacks.toy_item')
        );
      }
      if (key === 'decorItem' || key === '道具-擺設') {
        return resolvedCtx.decorItemName || this.t('narrative_fallbacks.decor_item');
      }
      if (key === 'hotspotName' || key === '熱區名稱') {
        return (
          resolvedCtx.decorHotspotName ||
          (resolvedCtx.hotspot ? this.resolve(resolvedCtx.hotspot.name) : '') ||
          this.t('narrative_fallbacks.hotspot_name')
        );
      }
      if (key === 'stripMethod' || key === '道具脫下方式') {
        return resolvedCtx.stripMethod || this.pickConditionalVocab('verb', '$item_strip', stats, resolvedCtx) || this.t('narrative_fallbacks.strip_method');
      }
      if (key === 'useMethod' || key === '道具使用方式') return resolvedCtx.useMethod || this.t('narrative_fallbacks.use_method');
      return '';
    };

    const resolveTargetRef = (rawTarget) => {
      const t = String(rawTarget || '').trim();
      if (t === '$target' || t === '指定部位') return '指定部位';
      return t;
    };

    let out = String(template || '').replace(
      /\{(data|noun|adj|verb|adv):([^}]+)\}(的|地)?/g,
      (fullMatch, kind, rawKey, particle = '') => {
        const key = String(rawKey || '').trim();
        let val = '';
        this._lastPick = null;
        if (kind === 'data') val = resolveDataField(key);
        else {
          const targetRef = resolveTargetRef(key);
          if (kind === 'noun') val = this.pickConditionalVocab('noun', targetRef, stats, resolvedCtx);
          else if (kind === 'adj') val = this.pickConditionalVocab('adjective', targetRef, stats, resolvedCtx);
          else if (kind === 'verb') val = this.pickConditionalVocab('verb', targetRef, stats, resolvedCtx);
          else if (kind === 'adv') val = this.pickConditionalVocab('adverb', targetRef, stats, resolvedCtx);
          else return fullMatch;
        }
        if (!val) return '';
        if (this._trace) {
          const ti = this._trace.length;
          this._trace.push({ kind, key, val, src: kind === 'data' ? null : this._lastPick, stats, ctx: resolvedCtx });
          this._lastPick = null;
          return `\uE000${ti}\uE001${particle}`;
        }
        return `${val}${particle}`;
      }
    );

    out = out.replace(
      /\{(數據|名詞|形容詞|動詞|副詞)\(([^)]+)\)\}/g,
      (fullMatch, kind, target) => {
        if (kind === '數據') return resolveDataField(target.trim());
        if (kind === '名詞') return this.pickConditionalVocab('noun', target, stats, resolvedCtx);
        if (kind === '形容詞') return this.pickConditionalVocab('adjective', target, stats, resolvedCtx);
        if (kind === '動詞') return this.pickConditionalVocab('verb', target, stats, resolvedCtx);
        if (kind === '副詞') return this.pickConditionalVocab('adverb', target, stats, resolvedCtx);
        return fullMatch;
      }
    );

    out = out.replace(/\{([a-zA-Z0-9_.]+)\}/g, (fullMatch, token) => {
      if (token === 'char.name') return this.resolve(charDef?.name);
      if (token === 'char.skinTone') return gameData.getSkinToneLabel(stats?.skinTone);
      if (token === 'char.hymen') return this.getHymenStageTerm(stats?.hymen ?? 0, true);
      if (token === 'char.emotion') return this.getPersonalityEmotionAdverb(stats?.personality, true);

      const bpAdjMatch = token.match(/^char\.([a-z0-9_]+)_adj$/);
      if (bpAdjMatch && BODY_PART_ID_SET.has(bpAdjMatch[1])) {
        return this.getBodyPartAdjective(stats, bpAdjMatch[1], true);
      }

      if (BODY_PART_ID_SET.has(token)) {
        return this.pickWeightedVocabWord(gameData.vocab?.bodyparts?.[token] || []) || gameData.getVocabTerm('bodyparts', token, true);
      }
      if (EVENT_ID_SET.has(token)) {
        return gameData.getVocabTerm('events', token, true);
      }

      if (token.includes('.')) {
        const [cat, key] = token.split('.', 2);
        const validCats = ['events', 'bodyparts', 'hymenStage', 'personalityEmotion'];
        if (validCats.includes(cat)) {
          return this.pickWeightedVocabWord(gameData.vocab?.[cat]?.[key] || []) || gameData.getVocabTerm(cat, key, true);
        }
      }

      return fullMatch;
    });

    return out;
  }

  lookup(dict, parts) {
    let cursor = dict;
    for (const part of parts) {
      if (cursor && typeof cursor === 'object' && part in cursor) {
        cursor = cursor[part];
      } else {
        return undefined;
      }
    }
    return cursor;
  }
}

export const i18n = new I18nManager();
gameData._t = (key, params) => i18n.t(key, params);
