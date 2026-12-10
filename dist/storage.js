const META_STORAGE_KEY = 'swh01_meta_save_v1';
const RUN_SLOTS_KEY = 'swh01_run_slots_v1';
const ACTIVE_RUN_KEY = 'swh01_active_run_v1';
const LOCAL_MODS_KEY = 'swh01_local_mods_v1';

export const MAX_REWIND_DAYS = 7;
export const MAX_RUN_LOGS = 50;

export class StorageManager {
  static tutorialWriteLocked = false;

  static setTutorialWriteLocked(locked) {
    this.tutorialWriteLocked = Boolean(locked);
  }

  static getDefaultMeta() {
    return {
      version: '0.1.0',
      ageVerified: false,
      tutorialCompleted: false,
      language: 'zh-TW',
      fontFamily: 'PixelFont',
      showDetailedAge: false,
      sfxEnabled: true,
      sfxVolume: 0.5,
      somaticSfxEnabled: true,
      somaticSfxVolume: 0.85,
      textSpeed: 0.02,
      pleasureRate: 1.0,
      unlockedActionCards: [
        'act_obs_hair',
        'act_obs_neck',
        'act_obs_mouth',
        'act_obs_chest',
        'act_obs_nipple',
        'act_obs_waist',
        'act_obs_hips',
        'act_obs_vagina',
        'act_obs_anus',
        'act_obs_thigh',
        'act_obs_foot',
        'act_rest_prepare',
        'act_sleep_prepare',
        'act_sleep_deep',
        'act_sleep_story',
        'act_sleep_cuddle',
        'act_sleep_street',
        'act_wash_face',
        'act_wash_groom',
        'act_bath_prepare',
        'act_bath_soak',
        'act_bath_dress',
        'act_meal_prepare',
        'act_meal_eat',
        'act_meal_chat',
        'act_outing_prepare',
        'act_outing_stroll',
        'act_outing_together',
        'act_social_greet',
        'act_social_chat',
        'act_sleep_expose_bra',
        'act_sleep_expose_panties',
        'act_peek_panties_vagina',
        'act_peek_hymen',
        'act_lewd_rub_chest_clothed',
        'act_lewd_lift_top_rub_chest',
        'act_bath_caress_chest',
        'act_lewd_pinch_nipple',
        'act_lewd_nipple_orgasm',
        'act_lewd_strip_bottom',
        'act_lewd_rub_clit_panties',
        'act_lewd_thigh_squeeze_rub',
        'act_lewd_aside_panties_rub',
        'act_lewd_strip_panties',
        'act_lewd_finger_rub_vagina',
        'act_lewd_clit_focus_rub',
        'act_lewd_clit_orgasm',
        'act_lewd_finger_probe_hymen',
        'act_lewd_toy_break_hymen',
        'act_lewd_insert_shallow',
        'act_lewd_insert_regular',
        'act_lewd_insert_fast',
        'act_lewd_edge_endure',
        'act_lewd_vagina_orgasm',
        'act_lewd_orgasm_afterglow',
        'act_mystic_rub_chest',
        'act_mystic_rub_nipple',
        'act_mystic_pull_nipple',
        'act_mystic_nipple_orgasm',
        'act_mystic_paizuri_clip',
        'act_mystic_paizuri_rub',
        'act_mystic_paizuri_deep',
        'act_mystic_paizuri_cum',
        'act_mystic_paizuri_afterglow',
        'act_mystic_caress_thigh_hips',
        'act_mystic_rub_panties',
        'act_mystic_spread_vagina',
        'act_mystic_rub_clit',
        'act_mystic_tease_labia',
        'act_mystic_lick_vagina',
        'act_mystic_suck_clit',
        'act_mystic_lick_orgasm',
        'act_mystic_oral_press_lips',
        'act_mystic_oral_lick_suck',
        'act_mystic_deep_oral',
        'act_mystic_oral_cum',
        'act_mystic_oral_afterglow',
        'act_mystic_intercrural_clip',
        'act_mystic_intercrural_rub',
        'act_mystic_intercrural_fast',
        'act_mystic_cum_outside',
        'act_mystic_intercrural_afterglow',
        'act_mystic_finger_insert',
        'act_mystic_finger_break_hymen',
        'act_mystic_two_finger_thrust',
        'act_mystic_finger_deep_hook',
        'act_mystic_squirting_orgasm',
        'act_mystic_slow_insert',
        'act_mystic_break_hymen',
        'act_mystic_deep_thrust',
        'act_mystic_fierce_pound',
        'act_mystic_creampie_vagina',
        'act_mystic_creampie_afterglow',
        'act_lewd_giveup_confused',
        'act_lewd_giveup_tired',
        'act_lewd_giveup_fear_pain'
      ],
      unlockedItemCards: [
        'item_cloth_rigetsu_blouse',
        'item_cloth_rigetsu_skirt',
        'item_cloth_rigetsu_camisole',
        'item_cloth_rigetsu_panties',
        'item_cloth_rigetsu_pj_top',
        'item_cloth_rigetsu_pj_bottom',
        'item_cloth_rika_dress_top',
        'item_cloth_rika_pencil_skirt',
        'item_cloth_rika_silk_bra',
        'item_cloth_rika_lace_panties',
        'item_cloth_rika_night_bra',
        'item_cloth_rika_night_panties',
        'item_cloth_elena_maid_top',
        'item_cloth_elena_maid_skirt',
        'item_cloth_elena_bra',
        'item_cloth_elena_panties',
        'item_cloth_elena_pj_top',
        'item_cloth_elena_pj_bottom'
      ],
      unlockedAchievements: [],
      disabledAchievementRewards: [],
      achievementProgress: {
        observeParts: 0,
        lewdActions: 0
      },
      seenEvents: []
    };
  }

  static getEffectiveStats(charDef, run) {
    const base = JSON.parse(JSON.stringify(charDef.initialStats || {}));
    const delta = run?.charDeltas?.[charDef.id] || {};
    return {
      ...base,
      ...JSON.parse(JSON.stringify(delta))
    };
  }

  static buildCompactDiff(prevVal, nextVal) {
    if (Array.isArray(prevVal) && Array.isArray(nextVal)) {
      const mItems = {};
      const pItems = {};
      const maxLen = Math.max(prevVal.length, nextVal.length);
      for (let i = 0; i < maxLen; i++) {
        if (JSON.stringify(prevVal[i]) !== JSON.stringify(nextVal[i])) {
          if (i < prevVal.length) mItems[i] = prevVal[i];
          if (i < nextVal.length) pItems[i] = nextVal[i];
        }
      }
      return {
        minus: { _arr: true, len: prevVal.length, items: mItems },
        plus: { _arr: true, len: nextVal.length, items: pItems }
      };
    }
    if (
      prevVal &&
      nextVal &&
      typeof prevVal === 'object' &&
      typeof nextVal === 'object' &&
      !Array.isArray(prevVal) &&
      !Array.isArray(nextVal)
    ) {
      const mKeys = {};
      const mMissing = [];
      const pKeys = {};
      const pMissing = [];
      const allKeys = new Set([...Object.keys(prevVal), ...Object.keys(nextVal)]);
      for (const k of allKeys) {
        const hasPrev = k in prevVal;
        const hasNext = k in nextVal;
        if (!hasPrev && hasNext) {
          mMissing.push(k);
          pKeys[k] = nextVal[k];
        } else if (hasPrev && !hasNext) {
          mKeys[k] = prevVal[k];
          pMissing.push(k);
        } else if (JSON.stringify(prevVal[k]) !== JSON.stringify(nextVal[k])) {
          mKeys[k] = prevVal[k];
          pKeys[k] = nextVal[k];
        }
      }
      return {
        minus: { _obj: true, keys: mKeys, ...(mMissing.length > 0 ? { missing: mMissing } : {}) },
        plus: { _obj: true, keys: pKeys, ...(pMissing.length > 0 ? { missing: pMissing } : {}) }
      };
    }
    return { minus: prevVal, plus: nextVal };
  }

  static revertDiffValue(currentVal, compactMinus) {
    if (compactMinus && typeof compactMinus === 'object' && compactMinus._arr) {
      const next = Array.isArray(currentVal) ? JSON.parse(JSON.stringify(currentVal)) : [];
      next.length = Number(compactMinus.len ?? 0);
      for (const [idxStr, val] of Object.entries(compactMinus.items || {})) {
        next[Number(idxStr)] = JSON.parse(JSON.stringify(val));
      }
      return next;
    }
    if (compactMinus && typeof compactMinus === 'object' && compactMinus._obj) {
      const next =
        currentVal && typeof currentVal === 'object' && !Array.isArray(currentVal)
          ? JSON.parse(JSON.stringify(currentVal))
          : {};
      for (const k of compactMinus.missing || []) {
        delete next[k];
      }
      for (const [k, val] of Object.entries(compactMinus.keys || {})) {
        next[k] = JSON.parse(JSON.stringify(val));
      }
      return next;
    }
    return compactMinus === undefined ? null : JSON.parse(JSON.stringify(compactMinus));
  }

  static stageDiffEntry(run, target, key, prevVal, clonedNext) {
    const existingIdx = run.stagedDiffs.findIndex(
      (d) => d[0] === target && d[1] === key
    );
    let stageStartVal = prevVal;
    if (existingIdx !== -1) {
      const existing = run.stagedDiffs[existingIdx];
      stageStartVal = this.revertDiffValue(prevVal, existing[2]);
      if (JSON.stringify(stageStartVal) === JSON.stringify(clonedNext)) {
        run.stagedDiffs.splice(existingIdx, 1);
        return;
      }
      const compact = this.buildCompactDiff(stageStartVal, clonedNext);
      existing[2] = compact.minus;
      existing[3] = compact.plus;
    } else {
      const compact = this.buildCompactDiff(stageStartVal, clonedNext);
      run.stagedDiffs.push([target, key, compact.minus, compact.plus]);
    }
  }

  static recordCharacterStatMutation(run, charDef, key, nextVal) {
    this.ensureTimelineReady(run);

    if (!run.charDeltas[charDef.id]) run.charDeltas[charDef.id] = {};

    const charDelta = run.charDeltas[charDef.id];
    const rawPrev = key in charDelta ? charDelta[key] : charDef?.initialStats?.[key];
    const prevVal = rawPrev === undefined ? null : JSON.parse(JSON.stringify(rawPrev));

    const clonedNext = nextVal === undefined ? null : JSON.parse(JSON.stringify(nextVal));
    if (JSON.stringify(prevVal) === JSON.stringify(clonedNext)) return;

    charDelta[key] = clonedNext;
    this.stageDiffEntry(run, charDef.id, key, prevVal, clonedNext);
  }

  static normalizeWhitelistEntry(entry) {
    const allPhases = [1, 2, 3, 4, 5, 6];
    if (typeof entry === 'string') {
      return { charId: entry, phases: [...allPhases] };
    }
    if (entry && typeof entry === 'object' && entry.charId) {
      const phases = Array.isArray(entry.phases)
        ? Array.from(
          new Set(entry.phases.map(Number).filter((p) => p >= 1 && p <= 6))
        ).sort((a, b) => a - b)
        : [...allPhases];
      return { charId: String(entry.charId), phases };
    }
    return null;
  }

  static normalizeSceneWhitelist(list) {
    if (!Array.isArray(list)) return null;
    const map = new Map();
    for (const raw of list) {
      const norm = this.normalizeWhitelistEntry(raw);
      if (norm) map.set(norm.charId, norm);
    }
    return Array.from(map.values());
  }

  static getEffectiveSceneWhitelist(scene, run) {
    const delta = run?.sceneWhitelistDeltas?.[scene.id];
    if (Array.isArray(delta)) return this.normalizeSceneWhitelist(delta);
    if (Array.isArray(scene.characterWhitelist)) {
      return this.normalizeSceneWhitelist(scene.characterWhitelist);
    }
    return null;
  }

  static isCharacterAllowedInScene(charId, scene, run, phase = run?.phase ?? 1) {
    const wl = this.getEffectiveSceneWhitelist(scene, run);
    if (wl === null) return true;
    const entry = wl.find((e) => e.charId === charId);
    if (!entry) return false;
    const p = Number(phase);
    if (p >= 1 && p <= 6) {
      return entry.phases.includes(p);
    }
    return entry.phases.length > 0;
  }

  static recordSceneWhitelistMutation(run, sceneDef, nextWhitelist) {
    this.ensureTimelineReady(run);
    if (!run.sceneWhitelistDeltas) run.sceneWhitelistDeltas = {};

    const prevVal = this.getEffectiveSceneWhitelist(sceneDef, run);
    const clonedNext = this.normalizeSceneWhitelist(nextWhitelist) || [];
    if (JSON.stringify(prevVal) === JSON.stringify(clonedNext)) return;

    run.sceneWhitelistDeltas[sceneDef.id] = clonedNext;
    this.stageDiffEntry(run, sceneDef.id, 'characterWhitelist', prevVal, clonedNext);
  }

  static recordHotspotPlacementMutation(run, slotKey, prevVal, nextVal) {
    if (!run || !slotKey) return;
    this.ensureTimelineReady(run);
    if (!run.hotspotPlacements) run.hotspotPlacements = {};
    const prevClone = prevVal ? JSON.parse(JSON.stringify(prevVal)) : null;
    const nextClone = nextVal ? JSON.parse(JSON.stringify(nextVal)) : null;
    if (nextClone === null) {
      delete run.hotspotPlacements[slotKey];
    } else {
      run.hotspotPlacements[slotKey] = nextClone;
    }
    this.stageDiffEntry(run, slotKey, 'hotspotPlacement', prevClone, nextClone);
  }

  static ensureTimelineReady(run) {
    if (!run.sceneWhitelistDeltas) run.sceneWhitelistDeltas = {};
    if (!run.hotspotPlacements || typeof run.hotspotPlacements !== 'object') run.hotspotPlacements = {};
    if (!run.charDeltas) {
      const legacyLog = run.stateLog;
      run.charDeltas = {};
      if (legacyLog?.characters) {
        for (const [cid, rec] of Object.entries(legacyLog.characters)) {
          if (rec?.current) {
            run.charDeltas[cid] = JSON.parse(JSON.stringify(rec.current));
          }
        }
      }
    }
    if (!run.stagedDiffs) run.stagedDiffs = [];
    if (!Array.isArray(run.commits)) run.commits = [];
  }

  static commitPhaseNode(run) {
    if (!run.commits) run.commits = [];
    if (!run.charDeltas) run.charDeltas = {};
    if (!run.sceneWhitelistDeltas) run.sceneWhitelistDeltas = {};
    if (!run.stagedDiffs) run.stagedDiffs = [];

    const commit = {
      day: run.day,
      phase: run.phase,
      sceneId: run.currentSceneId,
      diffs: JSON.parse(JSON.stringify(run.stagedDiffs)),
      logCount: Array.isArray(run.logs) ? run.logs.length : 0
    };

    run.commits.push(commit);
    run.stagedDiffs = [];

    const minAllowedDay = Math.max(1, run.day - MAX_REWIND_DAYS);
    run.commits = run.commits.filter((c) => c.day >= minAllowedDay);
  }

  static applyRevertDiffList(run, diffs) {
    if (!Array.isArray(diffs)) return;
    for (let i = diffs.length - 1; i >= 0; i--) {
      const d = diffs[i];
      if (!Array.isArray(d)) continue;
      const [target, key, minus, plus] = d;
      if (key === 'hotspotPlacement') {
        if (!run.hotspotPlacements) run.hotspotPlacements = {};
        const cur = run.hotspotPlacements[target] ?? null;
        const restored = this.revertDiffValue(cur, minus);
        if (restored === null) {
          delete run.hotspotPlacements[target];
        } else {
          run.hotspotPlacements[target] = restored;
        }
        if (minus === null && plus && typeof plus === 'object' && plus.refundItemId) {
          if (!run.mysticItems || typeof run.mysticItems !== 'object') run.mysticItems = { bag: [] };
          if (!Array.isArray(run.mysticItems.bag)) run.mysticItems.bag = [];
          const bagId = String(plus.refundItemId);
          const existing = run.mysticItems.bag.find((b) => Array.isArray(b) && b[0] === bagId);
          if (existing) {
            existing[1] = Math.max(1, Math.round(Number(existing[1] ?? 0)) + 1);
          } else {
            run.mysticItems.bag.push([bagId, 1]);
          }
        }
      } else if (key === 'characterWhitelist') {
        const cur = run.sceneWhitelistDeltas?.[target];
        const restored = this.revertDiffValue(cur, minus);
        if (restored === null) {
          delete run.sceneWhitelistDeltas[target];
        } else {
          run.sceneWhitelistDeltas[target] = restored;
        }
      } else {
        if (!run.charDeltas[target]) run.charDeltas[target] = {};
        const cur = run.charDeltas[target][key];
        const restored = this.revertDiffValue(cur, minus);
        if (restored === null) {
          delete run.charDeltas[target][key];
        } else {
          run.charDeltas[target][key] = restored;
        }
      }
    }
  }

  static rewindToCommit(run, commitIndex) {
    this.ensureTimelineReady(run);
    if (!run.commits || commitIndex < 0 || commitIndex >= run.commits.length) {
      return false;
    }

    const targetCommit = run.commits[commitIndex];
    run.day = targetCommit.day;
    run.phase = targetCommit.phase;
    run.currentSceneId = targetCommit.sceneId;

    // 反向套用從目前到目標節點之後的所有差異（不重複儲存全量快照）
    this.applyRevertDiffList(run, run.stagedDiffs);
    for (let i = run.commits.length - 1; i > commitIndex; i--) {
      this.applyRevertDiffList(run, run.commits[i]?.diffs);
    }

    run.stagedDiffs = [];
    run.commits = run.commits.slice(0, commitIndex + 1);
    delete run.nextPhasePlan;
    run.observedCharsInPhase = [];
    run.observedPartsByCharInPhase = {};
    run.intervenedCharsInPhase = [];
    run.interveneLockedCharsInPhase = [];
    run.mysticInterveneHandByChar = {};
    run.toyCheckedCharsInPhase = [];
    run.decorTriggeredCharsInPhase = [];
    run.phaseActionsByChar = {};
    run.witnessReactionsInPhase = [];
    run.phaseExtraBiasByChar = {};

    if (typeof targetCommit.logCount === 'number') {
      run.logs = (run.logs || []).slice(0, targetCommit.logCount);
    }
    if (!Array.isArray(run.logs)) run.logs = [];
    run.logs.push(['r', targetCommit.day, targetCommit.phase]);
    if (run.logs.length > MAX_RUN_LOGS) {
      run.logs = run.logs.slice(-MAX_RUN_LOGS);
    }

    this.saveActiveRun(run);
    return true;
  }

  static formatGitDiffLines(diff) {
    const [target, key, minus, plus] = Array.isArray(diff)
      ? diff
      : [diff?.target, diff?.key, diff?.minus, diff?.plus];
    if (minus?._arr && plus?._arr) {
      return {
        minusLine: `- ${target}.${key}: ${JSON.stringify(minus.items || {})}`,
        plusLine: `+ ${target}.${key}: ${JSON.stringify(plus.items || {})}`
      };
    }
    if (minus?._obj && plus?._obj) {
      return {
        minusLine: `- ${target}.${key}: ${JSON.stringify(minus.keys || {})}`,
        plusLine: `+ ${target}.${key}: ${JSON.stringify(plus.keys || {})}`
      };
    }
    if (Array.isArray(minus) && Array.isArray(plus)) {
      const changedMinus = [];
      const changedPlus = [];
      const maxLen = Math.max(minus.length, plus.length);
      for (let i = 0; i < maxLen; i++) {
        if (JSON.stringify(minus[i]) !== JSON.stringify(plus[i])) {
          if (minus[i] !== undefined) changedMinus.push(minus[i]);
          if (plus[i] !== undefined) changedPlus.push(plus[i]);
        }
      }
      return {
        minusLine: `- ${target}.${key}: ${JSON.stringify(changedMinus)}`,
        plusLine: `+ ${target}.${key}: ${JSON.stringify(changedPlus)}`
      };
    }

    return {
      minusLine: `- ${target}.${key}: ${JSON.stringify(minus)}`,
      plusLine: `+ ${target}.${key}: ${JSON.stringify(plus)}`
    };
  }

  static loadMeta() {
    try {
      const raw = localStorage.getItem(META_STORAGE_KEY);
      if (!raw) return this.getDefaultMeta();
      const parsed = JSON.parse(raw);
      const def = this.getDefaultMeta();
      return {
        ...def,
        ...parsed,
        unlockedActionCards: Array.from(
          new Set([...def.unlockedActionCards, ...(parsed.unlockedActionCards || [])])
        ),
        unlockedItemCards: Array.from(
          new Set([...def.unlockedItemCards, ...(parsed.unlockedItemCards || [])])
        ),
        unlockedAchievements: Array.from(new Set([...(parsed.unlockedAchievements || [])])),
        disabledAchievementRewards: Array.from(new Set([...(parsed.disabledAchievementRewards || [])])),
        achievementProgress: {
          ...def.achievementProgress,
          ...(parsed.achievementProgress && typeof parsed.achievementProgress === 'object' ? parsed.achievementProgress : {})
        }
      };
    } catch {
      return this.getDefaultMeta();
    }
  }

  static saveMeta(meta) {
    if (this.tutorialWriteLocked) return;
    localStorage.setItem(META_STORAGE_KEY, JSON.stringify(meta));
  }

  /**
   * 依「顯示詳細年齡」設定格式化顯示年齡：
   * 未勾選時，若 < 10 顯示 "??"，若 < 18 個位數以 "?" 取代，否則顯示實際數字
   */
  static formatDisplayAge(age, showDetailedAge) {
    if (age === null || age === undefined || age === '') return '?';
    const num = Number(age);
    if (Number.isNaN(num)) return '?';
    const n = Math.trunc(num);
    const detailed = showDetailedAge !== undefined
      ? Boolean(showDetailedAge)
      : Boolean(this.loadMeta().showDetailedAge);
    if (detailed) return String(n);
    if (n < 10) return '??';
    if (n < 18) return '1?';
    return String(n);
  }

  static resetMeta() {
    const def = this.getDefaultMeta();
    def.ageVerified = true;
    this.saveMeta(def);
    return def;
  }

  /**
   * 僅重置系統偏好設定（語言、字型、文字速度、音效設定），保留成就、卡牌解鎖與事件紀錄
   */
  static resetSystemSettings(currentMeta) {
    const def = this.getDefaultMeta();
    const base = currentMeta ? { ...currentMeta } : this.loadMeta();
    const next = {
      ...base,
      language: def.language,
      fontFamily: def.fontFamily,
      showDetailedAge: def.showDetailedAge,
      sfxEnabled: def.sfxEnabled,
      sfxVolume: def.sfxVolume,
      somaticSfxEnabled: def.somaticSfxEnabled,
      somaticSfxVolume: def.somaticSfxVolume,
      textSpeed: def.textSpeed,
      pleasureRate: def.pleasureRate
    };
    this.saveMeta(next);
    return next;
  }

  /**
   * 僅清空已解鎖成就紀錄，保留系統設定、卡牌解鎖與事件紀錄
   */
  static resetAchievements(currentMeta) {
    const base = currentMeta ? { ...currentMeta } : this.loadMeta();
    const next = {
      ...base,
      unlockedAchievements: [],
      disabledAchievementRewards: [],
      achievementProgress: {
        observeParts: 0,
        lewdActions: 0
      }
    };
    this.saveMeta(next);
    return next;
  }

  static normalizeRunSave(parsed) {
    const run = parsed;
    this.ensureTimelineReady(run);
    run.mysticLevel = Math.min(99, Math.max(1, Number(run.mysticLevel ?? 1) || 1));
    run.mysticPoints = Math.max(0, Number(run.mysticPoints ?? 0) || 0);
    run.mysticUnlockedTalentIds = Array.isArray(run.mysticUnlockedTalentIds)
      ? Array.from(new Set(run.mysticUnlockedTalentIds.map(String)))
      : [];
    run.seenUnlockableTalentIds = Array.isArray(run.seenUnlockableTalentIds)
      ? Array.from(new Set(run.seenUnlockableTalentIds.map(String)))
      : [];
    if (!run.mysticTasks || typeof run.mysticTasks !== 'object') {
      run.mysticTasks = { daily: [], weekly: [] };
    }
    if (!run.mysticItems || typeof run.mysticItems !== 'object') {
      run.mysticItems = { bag: [], shopPurchased: [], favorites: [] };
    }
    if (!Array.isArray(run.mysticItems.bag)) run.mysticItems.bag = [];
    run.mysticItems.shopPurchased = Array.isArray(run.mysticItems.shopPurchased)
      ? Array.from(new Set(run.mysticItems.shopPurchased.map(String)))
      : [];
    run.mysticItems.favorites = Array.isArray(run.mysticItems.favorites)
      ? Array.from(new Set(run.mysticItems.favorites.map(String)))
      : [];
    return run;
  }

  static loadActiveRun() {
    try {
      const raw = localStorage.getItem(ACTIVE_RUN_KEY);
      if (!raw) return null;
      const run = this.normalizeRunSave(JSON.parse(raw));
      this.saveActiveRun(run);
      return run;
    } catch {
      return null;
    }
  }

  static stripTransientRunFields(run) {
    const { mapLayout, nextPhasePlan, phaseTextCache, ...persist } = run;
    return persist;
  }

  static saveActiveRun(run) {
    if (this.tutorialWriteLocked) return;
    if (Array.isArray(run.logs) && run.logs.length > MAX_RUN_LOGS) {
      run.logs = run.logs.slice(-MAX_RUN_LOGS);
    }
    run.savedAt = Date.now();
    localStorage.setItem(ACTIVE_RUN_KEY, JSON.stringify(this.stripTransientRunFields(run)));
  }

  static clearActiveRun() {
    localStorage.removeItem(ACTIVE_RUN_KEY);
  }

  static loadSlots() {
    try {
      const raw = localStorage.getItem(RUN_SLOTS_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      return {
        1: parsed[1] ? this.normalizeRunSave(parsed[1]) : null,
        2: parsed[2] ? this.normalizeRunSave(parsed[2]) : null,
        3: parsed[3] ? this.normalizeRunSave(parsed[3]) : null
      };
    } catch {
      return { 1: null, 2: null, 3: null };
    }
  }

  static saveToSlot(slotId, run) {
    const slots = this.loadSlots();
    const copy = JSON.parse(JSON.stringify(this.stripTransientRunFields(run)));
    copy.slotId = slotId;
    copy.savedAt = Date.now();
    slots[slotId] = copy;
    localStorage.setItem(RUN_SLOTS_KEY, JSON.stringify(slots));
    this.saveActiveRun(copy);
  }

  static deleteSlot(slotId) {
    const slots = this.loadSlots();
    slots[slotId] = null;
    localStorage.setItem(RUN_SLOTS_KEY, JSON.stringify(slots));
  }

  static loadLocalMods() {
    const emptyDeleted = { scenes: [], characters: [], actionCards: [], itemCards: [] };
    try {
      const raw = localStorage.getItem(LOCAL_MODS_KEY);
      if (!raw) return { scenes: [], characters: [], actionCards: [], itemCards: [], deleted: emptyDeleted };
      const parsed = JSON.parse(raw);
      return {
        scenes: parsed.scenes || [],
        characters: parsed.characters || [],
        actionCards: parsed.actionCards || [],
        itemCards: parsed.itemCards || [],
        vocab: parsed.vocab || undefined,
        templates: parsed.templates || undefined,
        deleted: {
          ...emptyDeleted,
          ...(parsed.deleted || {})
        }
      };
    } catch {
      return { scenes: [], characters: [], actionCards: [], itemCards: [], deleted: emptyDeleted };
    }
  }

  static saveLocalMods(cache) {
    localStorage.setItem(LOCAL_MODS_KEY, JSON.stringify(cache));
  }

  static clearLocalMods() {
    localStorage.removeItem(LOCAL_MODS_KEY);
  }

  static downloadJson(filename, data) {
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }
}
