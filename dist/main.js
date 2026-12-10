import { soundFX } from './audio.js';
import {
  gameData,
  EVENT_IDS,
  BODY_PART_IDS,
  normalizeActionCategory,
  normalizeUsedActionTuple,
  summarizeUsedActionCounts,
  rollAwarenessTrigger,
  computeAwarenessDecay,
  getActionLevelMaxExp,
  computeActionExpGain,
  computeImmoralAwarenessExpBonus,
  computeIntervenePersonalityModifier,
  computeInterveneLibidoSleepScale,
  applyActionExpProgress,
  computeOutingWearMultiplier,
  computeDressRecoveryWeightMultiplier,
  computeExhibitionSpawnMultiplier,
  computeWitnessReactionOutcome,
  updateRecentPartFocusWindow,
  doesActionCardMatchFocusPart,
  getActionMinEventWeight,
  passesInheritedEventWeightGate,
  deriveEventWeightsFromQuadrants
} from './dataLoader.js';
import { CodexVisualEditor } from './editor.js';
import { i18n } from './i18n.js';
import { computeForceMapLayout, resolveRectCollisions } from './mapLayout.js';
import { modalManager } from './modal.js';
import { StorageManager, MAX_RUN_LOGS } from './storage.js';
import {
  advanceReaderSessionStep,
  createReaderSession,
  formatImpactStoryHtml,
  getStoryGoalPresets
} from './storyGenerator.js';
import { TutorialController, TUTORIAL_FIXED } from './tutorial.js';
import {
  buildVitalOrbHtml as renderVitalOrbHtml,
  clamp,
  computeVitalTelemetry as calcVitalTelemetry,
  MYSTIC_FORCE_ROD_HALF_WIDTH
} from './vitalPulse.js';
import { SomaticCycleEngine } from './somaticEngine.js';

function generatePhaseSeed() {
  return (Date.now() ^ Math.floor(Math.random() * 0x100000000)) >>> 0;
}

function getPhaseSeed(run, dayOverride = null, phaseOverride = null) {
  const base = Number(run?.runSeed ?? run?.phaseSeed ?? 1) >>> 0;
  const d = Number(dayOverride ?? run?.day ?? 1) >>> 0;
  const p = Number(phaseOverride ?? run?.phase ?? 1) >>> 0;
  const phaseKey = Math.imul(d, 2654435761) ^ Math.imul(p, 2246822519);
  return (base ^ phaseKey) >>> 0;
}

function hashSeed(...parts) {
  let h = 2166136261 >>> 0;
  for (const part of parts) {
    const str = String(part ?? '');
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    h ^= 0x9e3779b9;
    h = Math.imul(h, 0x85ebca6b) >>> 0;
  }
  return h >>> 0;
}

function createSeededRng(seed) {
  let a = (Number(seed) >>> 0) || 1;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class DioramaApp {
  meta = StorageManager.loadMeta();
  activeRun = StorageManager.loadActiveRun();

  selectedHotspotId = null;
  selectedStageCharId = null;
  viewingMap = true;
  viewingMystic = false;
  viewingReader = false;
  /** @type {any} */
  readerSession = null;
  /** @type {any} */
  readerConfig = null;
  isMysticTransitioning = false;
  /** @type {number | null} */
  mysticTransitionTimerId = null;
  /** @type {'tasks' | 'talents' | 'items'} */
  mysticPrimaryTab = 'tasks';
  mysticSubTabs = { tasks: 'daily', talents: 'all', items: 'shop' };
  /** @type {Set<string>} */
  mysticUnlockedTalentIds = new Set();
  mapCharDrawerExpanded = false;
  devOptionsEnabled = false;
  /** @type {Array<{ k: string, t: number }>} */
  _devToggleCycles = [];
  isPhaseTransitioning = false;
  phaseTransitionToken = 0;
  /** @type {number | null} */
  phaseTransitionRafId = null;
  /** @type {number | null} */
  phaseTransitionTimerId = null;
  /** @type {any} */
  _mapViewRuntime = null;
  lastSandboxViewMode = '';
  /** @type {Map<string, string>} 同階段、同狀態可重複點擊的定型文快取 */
  phaseTextCache = new Map();
  /** @type {WeakMap<object, { lang: string, text: string }>} 已生成日誌條目的定型文快取，避免重繪時因去重權重或狀態變動而更換詞彙 */
  resolvedLogTextCache = new WeakMap();
  charVitalMode = 'breath';
  charVitalOrgan = 'oral';
  /** @type {{ charId: string, mode: string, expiresAt: number } | null} */
  activeSomatosensory = null;
  somaticExpiryTimer = null;
  somaticEngine = new SomaticCycleEngine();
  vitalAmbientTimers = [];
  _forceFillTargetPct = 0;
  _forceFillDisplayPct = 0;
  /** @type {number | null} */
  _forceFillAnimRaf = null;
  _forceFillLastTs = 0;
  /* === [TEMP_TEST_MENU_START] 生理節律預覽測試選單狀態（測試完成後可整段刪除） === */
  vitalTestOverride = { somaticMode: null, arousalLevel: null, charForce: null, playerForce: null, rodSize: null };
  /* === [TEMP_TEST_MENU_END] === */
  typingTimer = null;
  typingTargetIndex = -1;
  typingCharCount = 0;
  typingFullChars = [];
  visualEditor = new CodexVisualEditor(
    () => this.renderAll(),
    (msg) => this.showToast(msg),
    () => this.devOptionsEnabled
  );
  tutorial = new TutorialController(this);

  getSceneById(sid) {
    return gameData.scenes.get(sid) || null;
  }

  getCharById(cid) {
    return gameData.characters.get(cid) || null;
  }

  async init() {
    const sfxVol = this.meta.sfxEnabled === false ? 0 : (this.meta.sfxVolume ?? 0.5);
    const somaticVol = this.meta.somaticSfxEnabled === false ? 0 : (this.meta.somaticSfxVolume ?? 0.85);
    soundFX.volume = sfxVol;
    soundFX.enabled = sfxVol > 0;
    soundFX.somaticVolume = somaticVol;
    soundFX.somaticEnabled = somaticVol > 0;
    this.applyFontFamily();

    try {
      await i18n.loadLanguage(this.meta.language);
      await gameData.initialize();

      this.bindGlobalEvents();
      this.renderAll();
    } finally {
      document.getElementById('app-loading-overlay')?.classList.add('hidden');
    }
  }

  applyFontFamily() {
    const font = this.meta.fontFamily || 'PixelFont';
    let fontStack = '"PixelFont", "Courier New", "MS Gothic", "Noto Sans TC", monospace';
    if (font === 'FixedFont') {
      fontStack = '"FixedFont", "Courier New", "MS Gothic", "Noto Sans TC", monospace';
    } else if (font === 'System') {
      fontStack = '"Courier New", "MS Gothic", "Noto Sans TC", monospace';
    }
    document.documentElement.style.setProperty('--app-font-family', fontStack);
  }

  bindGlobalEvents() {
    soundFX.installGlobalClickDelegate();
    document.getElementById('app-shell')?.addEventListener('contextmenu', (e) => {
      if (e.target instanceof Element && e.target.closest('input, textarea, [contenteditable="true"]')) {
        return;
      }
      e.preventDefault();
    });
    document.getElementById('sandbox-log-console')?.addEventListener('click', () => {
      if (this.typingTimer !== null) {
        this.finishActiveTyping();
      }
    });

    document.getElementById('btn-age-confirm')?.addEventListener('click', () => {
      soundFX.playConfirm();
      this.meta.ageVerified = true;
      StorageManager.saveMeta(this.meta);
      this.renderAgeGate();
    });

    document.getElementById('btn-age-leave')?.addEventListener('click', () => {
      soundFX.playCancel();
      window.location.href = 'about:blank';
    });

    document.getElementById('btn-menu-continue')?.addEventListener('click', () => {
      const slots = StorageManager.loadSlots();
      const hasAnySave = Boolean(this.activeRun) || Object.values(slots).some(Boolean);
      if (!hasAnySave) return;
      soundFX.playClick();
      this.openSaveModal();
    });

    document.getElementById('btn-menu-new')?.addEventListener('click', () => {
      soundFX.playClick();
      this.openNewGameModal();
    });

    document.getElementById('btn-menu-collection')?.addEventListener('click', () => {
      soundFX.playClick();
      if (!this.isFeatureUnlockedByAchievement('ach_tutorial_complete')) {
        this.showAchievementLockedDialog('ach_tutorial_complete', i18n.t('menu.collection'));
        return;
      }
      this.openCollectionModal();
    });

    document.getElementById('btn-menu-reader')?.addEventListener('click', () => {
      soundFX.playClick();
      if (!this.isFeatureUnlockedByAchievement('ach_unlock_all_talents')) {
        this.showAchievementLockedDialog('ach_unlock_all_talents', i18n.t('menu.reader'));
        return;
      }
      this.openReaderMode();
    });

    document.getElementById('btn-reader-back')?.addEventListener('click', () => {
      soundFX.playClick();
      this.exitReaderMode();
    });

    document.getElementById('btn-reader-toggle-setup')?.addEventListener('click', () => {
      soundFX.playClick();
      const setupEl = document.getElementById('reader-setup-panel');
      const stageEl = document.getElementById('reader-stage-wrap');
      if (!setupEl || !stageEl) return;
      const showSetup = setupEl.classList.contains('hidden');
      setupEl.classList.toggle('hidden', !showSetup);
      stageEl.classList.toggle('hidden', showSetup || !this.readerSession);
    });

    document.getElementById('btn-reader-reroll')?.addEventListener('click', () => {
      if (!this.readerConfig) return;
      soundFX.playClick();
      this.startReaderStory({ ...this.readerConfig, seed: Date.now() >>> 0 });
    });

    document.getElementById('btn-reader-copy')?.addEventListener('click', () => {
      soundFX.playClick();
      this.copyReaderStory();
    });

    document.getElementById('btn-reader-continue')?.addEventListener('click', () => {
      soundFX.playClick();
      this.advanceReaderStep();
    });

    document.getElementById('btn-menu-achievements')?.addEventListener('click', () => {
      soundFX.playClick();
      this.openAchievementsModal();
    });

    document.getElementById('btn-menu-settings')?.addEventListener('click', () => {
      soundFX.playClick();
      this.openSettingsModal();
    });

    /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('.lang-pill')).forEach((btn) => {
      btn.addEventListener('click', async () => {
        const lang = btn.dataset.lang;
        if (!lang || lang === this.meta.language) return;
        soundFX.playClick();
        this.meta.language = lang;
        StorageManager.saveMeta(this.meta);
        await i18n.loadLanguage(lang);
        this.renderAll();
      });
    });

    modalManager.ensureBaseListeners();

    const modInput = /** @type {HTMLInputElement | null} */ (document.getElementById('file-input-mod'));
    modInput?.addEventListener('change', (e) => {
      const file = /** @type {HTMLInputElement | null} */ (e.target)?.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result));
          const label = gameData.importLocalJsonObject(parsed, file.name);
          soundFX.playUnlock();
          this.showToast(i18n.t('common.toast_mod_added', { name: label }));
          this.renderAll();
          const modalBody = document.getElementById('modal-body');
          if (modalBody?.dataset.activeModal === 'collection') {
            this.visualEditor.render();
          }
        } catch {
          soundFX.playCancel();
          this.showToast(i18n.t('common.toast_mod_error'));
        }
        modInput.value = '';
      };
      reader.readAsText(file);
    });

    document.getElementById('btn-sandbox-timemachine')?.addEventListener('click', () => {
      soundFX.playClick();
      this.openTimeMachineModal();
    });

    document.getElementById('btn-sandbox-title')?.addEventListener('click', () => {
      soundFX.playCancel();
      this.exitSandboxView();
    });

    document.getElementById('btn-act-map')?.addEventListener('click', () => {
      soundFX.playClick();
      if (this.viewingMystic) {
        this.toggleMysticPower(false);
        return;
      }
      if (this.viewingMap) {
        this.toggleMysticPower(true);
        return;
      }
      this.viewingMap = true;
      this.selectedHotspotId = null;
      this.selectedStageCharId = null;
      this.renderSandboxView();
      this.tutorial.notify('map_opened');
    });

    document.getElementById('btn-mystic-dev-unlock-all')?.addEventListener('click', () => {
      if (!this.devOptionsEnabled) return;
      this.unlockAllMysticTalentsDev();
    });

    document.getElementById('mystic-primary-tabs')?.addEventListener('click', (e) => {
      const btn = /** @type {HTMLElement | null} */ (e.target)?.closest?.('[data-mystic-tab]');
      const tab = btn?.getAttribute('data-mystic-tab');
      if (tab !== 'tasks' && tab !== 'talents' && tab !== 'items') return;
      if (this.mysticPrimaryTab === tab) return;
      soundFX.playClick();
      this.mysticPrimaryTab = tab;
      if (this.tutorial.isActive() && tab === 'items') {
        this.mysticSubTabs.items = 'shop';
      }
      this.renderMysticPowerPanel();
      this.tutorial.notify('mystic_tab_changed', { tab });
    });

    document.getElementById('mystic-sub-tabs')?.addEventListener('click', (e) => {
      const btn = /** @type {HTMLElement | null} */ (e.target)?.closest?.('[data-mystic-subtab]');
      const sub = btn?.getAttribute('data-mystic-subtab');
      if (!sub) return;
      if (this.mysticSubTabs[this.mysticPrimaryTab] === sub) return;
      soundFX.playClick();
      this.mysticSubTabs[this.mysticPrimaryTab] = sub;
      this.renderMysticPowerPanel();
      this.tutorial.notify('mystic_subtab_changed', { subTab: sub });
    });

    let waitBtnPressedWhileTransitioning = false;
    const btnWaitEl = document.getElementById('btn-act-wait');
    btnWaitEl?.addEventListener('pointerdown', () => {
      waitBtnPressedWhileTransitioning = this.isPhaseTransitioning;
      if (this.isPhaseTransitioning && !this.isRewindingPhase) {
        this.isCancelBtnHeld = true;
      }
    });
    const releaseCancelHold = () => {
      this.isCancelBtnHeld = false;
    };
    window.addEventListener('pointerup', releaseCancelHold);
    window.addEventListener('pointercancel', releaseCancelHold);
    window.addEventListener('blur', releaseCancelHold);
    btnWaitEl?.addEventListener('click', (e) => {
      const pressedDuringAnim = waitBtnPressedWhileTransitioning;
      waitBtnPressedWhileTransitioning = false;
      if (this.isPhaseTransitioning) {
        if (!this.isRewindingPhase) {
          soundFX.playCancel();
          this.isCancelBtnHeld = false;
          this.isRewindingPhase = true;
          const btnWait = /** @type {HTMLButtonElement | null} */ (document.getElementById('btn-act-wait'));
          if (btnWait) btnWait.disabled = true;
        }
        return;
      }
      if (pressedDuringAnim) {
        e.stopPropagation();
        return;
      }
      if (this.tutorial.isActive()) {
        soundFX.playClick();
        this.tutorial.handleContinue();
        return;
      }
      if (this.tutorial.isSandboxFreeMode()) {
        soundFX.playConfirm();
        this.startFormalDay1FromTutorial();
        return;
      }
      soundFX.playPhaseAdvance();
      if (this.viewingMystic) {
        this.toggleMysticPower(false, () => {
          this.startAnimatedPhaseAdvance(i18n.t('sandbox.phase_wait_summary'));
        });
        return;
      }
      this.startAnimatedPhaseAdvance(i18n.t('sandbox.phase_wait_summary'));
    });

    document.getElementById('btn-act-observe-next')?.addEventListener('click', () => {
      if (this.isPhaseTransitioning || this.isInterveneHandOpen()) return;
      soundFX.playClick();
      this.advanceSelectedCharacterAction();
      this.tutorial.notify('observe_action_done');
    });

    document.getElementById('btn-act-intervene')?.addEventListener('click', () => {
      if (this.isPhaseTransitioning) return;
      soundFX.playClick();
      this.openActionPoolInterveneModal();
      this.tutorial.notify('intervene_hand_opened');
    });

    document.getElementById('btn-map-char-toggle')?.addEventListener('click', () => {
      if (this.isPhaseTransitioning) return;
      soundFX.playClick();
      this.mapCharDrawerExpanded = !this.mapCharDrawerExpanded;
      if (this.activeRun) {
        this.renderMapCharLocator(this.activeRun);
      } else {
        const locator = document.getElementById('map-char-locator');
        const toggleBtn = document.getElementById('btn-map-char-toggle');
        if (locator) locator.classList.toggle('is-expanded', this.mapCharDrawerExpanded);
        if (toggleBtn) toggleBtn.textContent = this.mapCharDrawerExpanded ? '▲' : '▼';
      }
      this.tutorial.notify('char_drawer_toggled', { expanded: this.mapCharDrawerExpanded });
    });
  }

  renderAll() {
    this.renderAgeGate();
    this.renderMainMenu();
    if (!document.getElementById('sandbox-view')?.classList.contains('hidden')) {
      this.renderSandboxView();
    }
  }

  renderAgeGate() {
    const gate = document.getElementById('age-gate-overlay');
    if (!gate) return;

    if (this.meta.ageVerified) {
      gate.classList.add('hidden');
      return;
    }

    gate.classList.remove('hidden');
    this.setText('age-gate-badge', i18n.t('age_gate.badge'));
    this.setText('age-gate-title', i18n.t('age_gate.title'));
    this.setText('age-gate-desc', i18n.t('age_gate.desc'));
    this.setText('btn-age-confirm', i18n.t('age_gate.confirm'));
    this.setText('btn-age-leave', i18n.t('age_gate.leave'));
  }

  resetRuntimeSomatosensoryState() {
    this.activeSomatosensory = null;
    this.charVitalMode = 'breath';
    this.charVitalOrgan = 'vagina';
    this.stopSomaticCycleLoop();
  }

  openReaderMode() {
    this.viewingReader = true;
    this.resetRuntimeSomatosensoryState();
    this.destroyVaginaLabModule();
    this.switchMainScreen('title-view', 'reader-view', () => {
      this.setText('reader-title-badge', i18n.t('reader.title'));
      this.setText('btn-reader-back', i18n.t('reader.btn_back'));
      this.setText('btn-reader-toggle-setup', i18n.t('reader.btn_setup'));
      this.setText('btn-reader-reroll', i18n.t('reader.btn_reroll'));
      this.setText('btn-reader-copy', i18n.t('reader.btn_copy'));
      document.getElementById('reader-setup-panel')?.classList.remove('hidden');
      document.getElementById('reader-stage-wrap')?.classList.add('hidden');
      document.getElementById('btn-reader-reroll')?.classList.add('hidden');
      document.getElementById('btn-reader-copy')?.classList.add('hidden');
      this.renderReaderSetupPanel();
    });
  }

  exitReaderMode() {
    this.viewingReader = false;
    this.readerSession = null;
    this._vitalLiveTarget = null;
    this.resetRuntimeSomatosensoryState();
    this.destroyVaginaLabModule();
    this.switchMainScreen('reader-view', 'title-view', () => {
      this.renderMainMenu();
    });
  }

  renderReaderSetupPanel() {
    const panel = document.getElementById('reader-setup-panel');
    if (!panel) return;
    const chars = Array.from(gameData.characters.values());
    const scenes = Array.from(gameData.scenes.values());
    const toys = Array.from(gameData.itemCards.values()).filter((it) => it && it.itemType === 'toy');
    const goals = getStoryGoalPresets();

    const cfg = this.readerConfig || {
      charId: chars[0]?.id || '',
      sceneId: scenes[0]?.id || '',
      hotspotId: scenes[0]?.hotspots?.[0]?.id || '',
      phase: 3,
      sceneCharCount: 1,
      costumePreset: 'clothed',
      virginMode: 'auto',
      tone: 'auto',
      toyId: '',
      goalActionId: goals[0]?.id || '',
      lengthPreset: 'standard'
    };
    this.readerConfig = cfg;

    const curScene = gameData.scenes.get(cfg.sceneId) || scenes[0];
    const hotspots = Array.isArray(curScene?.hotspots) ? curScene.hotspots : [];
    if (!hotspots.some((h) => h.id === cfg.hotspotId)) {
      cfg.hotspotId = hotspots[0]?.id || '';
    }

    const opt = (val, label, cur) =>
      `<option value="${val}" ${val === cur ? 'selected' : ''}>${label}</option>`;

    panel.innerHTML = `
      <div class="reader-setup-grid">
        <div class="reader-field">
          <label>${i18n.t('reader.field_char')}</label>
          <select id="rd-char" class="pixel-input">${chars.map((c) => opt(c.id, i18n.resolve(c.name), cfg.charId)).join('')}</select>
        </div>
        <div class="reader-field">
          <label>${i18n.t('reader.field_phase')}</label>
          <select id="rd-phase" class="pixel-input">${[1, 2, 3, 4, 5, 6].map((p) => opt(String(p), i18n.t(`phases.${p}`), String(cfg.phase))).join('')}</select>
        </div>
        <div class="reader-field">
          <label>${i18n.t('reader.field_scene')}</label>
          <select id="rd-scene" class="pixel-input">${scenes.map((s) => opt(s.id, i18n.resolve(s.name), cfg.sceneId)).join('')}</select>
        </div>
        <div class="reader-field">
          <label>${i18n.t('reader.field_hotspot')}</label>
          <select id="rd-hotspot" class="pixel-input">${hotspots.map((h) => opt(h.id, i18n.resolve(h.name), cfg.hotspotId)).join('')}</select>
        </div>
        <div class="reader-field">
          <label>${i18n.t('reader.field_crowd')}</label>
          <select id="rd-crowd" class="pixel-input">
            ${opt('1', i18n.t('reader.crowd_alone'), String(cfg.sceneCharCount))}
            ${opt('2', i18n.t('reader.crowd_public'), String(cfg.sceneCharCount))}
          </select>
        </div>
        <div class="reader-field">
          <label>${i18n.t('reader.field_costume')}</label>
          <select id="rd-costume" class="pixel-input">
            ${opt('clothed', i18n.t('reader.costume_clothed'), cfg.costumePreset)}
            ${opt('underwear', i18n.t('reader.costume_underwear'), cfg.costumePreset)}
            ${opt('topless', i18n.t('reader.costume_topless'), cfg.costumePreset)}
            ${opt('nude', i18n.t('reader.costume_nude'), cfg.costumePreset)}
          </select>
        </div>
        <div class="reader-field">
          <label>${i18n.t('reader.field_virgin')}</label>
          <select id="rd-virgin" class="pixel-input">
            ${opt('auto', i18n.t('reader.virgin_auto'), cfg.virginMode)}
            ${opt('virgin', i18n.t('reader.virgin_yes'), cfg.virginMode)}
            ${opt('experienced', i18n.t('reader.virgin_no'), cfg.virginMode)}
          </select>
        </div>
        <div class="reader-field">
          <label>${i18n.t('reader.field_tone')}</label>
          <select id="rd-tone" class="pixel-input">
            ${opt('auto', i18n.t('reader.tone_auto'), cfg.tone)}
            ${opt('willing', i18n.t('reader.tone_willing'), cfg.tone)}
            ${opt('hesitant', i18n.t('reader.tone_hesitant'), cfg.tone)}
            ${opt('reluctant', i18n.t('reader.tone_reluctant'), cfg.tone)}
          </select>
        </div>
        <div class="reader-field is-wide">
          <label>${i18n.t('reader.field_toy')}</label>
          <select id="rd-toy" class="pixel-input">
            ${opt('', i18n.t('reader.toy_none'), cfg.toyId)}
            ${toys.map((t) => opt(t.id, i18n.t('reader.toy_option', { name: i18n.resolve(t.name), rod: t.rodSize ?? 1, stim: t.stimulationWeight ?? 0 }), cfg.toyId)).join('')}
          </select>
        </div>
        <div class="reader-field is-wide">
          <label>${i18n.t('reader.field_goal')}</label>
          <select id="rd-goal" class="pixel-input">${goals.map((g) => opt(g.id, `${i18n.resolve(g.name)} [Lv.${g.level ?? 1}]`, cfg.goalActionId)).join('')}</select>
        </div>
      </div>
      <button type="button" id="btn-reader-start" class="pixel-btn primary full-width">${i18n.t('reader.btn_start')}</button>
    `;

    const syncFromDom = () => {
      cfg.charId = /** @type {HTMLSelectElement} */ (panel.querySelector('#rd-char')).value;
      cfg.phase = Number(/** @type {HTMLSelectElement} */(panel.querySelector('#rd-phase')).value) || 3;
      cfg.sceneId = /** @type {HTMLSelectElement} */ (panel.querySelector('#rd-scene')).value;
      cfg.hotspotId = /** @type {HTMLSelectElement} */ (panel.querySelector('#rd-hotspot')).value;
      cfg.sceneCharCount = Number(/** @type {HTMLSelectElement} */(panel.querySelector('#rd-crowd')).value) || 1;
      cfg.costumePreset = /** @type {HTMLSelectElement} */ (panel.querySelector('#rd-costume')).value;
      cfg.virginMode = /** @type {HTMLSelectElement} */ (panel.querySelector('#rd-virgin')).value;
      cfg.tone = /** @type {HTMLSelectElement} */ (panel.querySelector('#rd-tone')).value;
      cfg.toyId = /** @type {HTMLSelectElement} */ (panel.querySelector('#rd-toy')).value;
      cfg.goalActionId = /** @type {HTMLSelectElement} */ (panel.querySelector('#rd-goal')).value;
    };

    panel.querySelector('#rd-scene')?.addEventListener('change', () => {
      syncFromDom();
      const sc = gameData.scenes.get(cfg.sceneId);
      cfg.hotspotId = sc?.hotspots?.[0]?.id || '';
      this.renderReaderSetupPanel();
    });

    panel.querySelector('#btn-reader-start')?.addEventListener('click', () => {
      soundFX.playConfirm();
      syncFromDom();
      this.startReaderStory({ ...cfg, seed: Date.now() >>> 0 });
    });
  }

  startReaderStory(cfg) {
    this.readerConfig = cfg;
    const session = createReaderSession(cfg);
    this.readerSession = {
      session,
      lastStep: null
    };
    document.getElementById('reader-setup-panel')?.classList.add('hidden');
    document.getElementById('reader-stage-wrap')?.classList.remove('hidden');
    document.getElementById('btn-reader-reroll')?.classList.remove('hidden');
    document.getElementById('btn-reader-copy')?.classList.remove('hidden');

    const logStage = document.getElementById('reader-log-stage');
    if (logStage) logStage.innerHTML = '';

    this.advanceReaderStep();
  }

  advanceReaderStep() {
    if (!this.readerSession?.session) return;
    const { session } = this.readerSession;
    if (session.finished) {
      this.startReaderStory({ ...this.readerConfig, seed: Date.now() >>> 0 });
      return;
    }

    const step = advanceReaderSessionStep(session, (card, opts) =>
      this.calculateActionSpawnWeight(card, { ...opts, ignoreMysticTalents: true })
    );
    if (!step) {
      this.updateReaderContinueButtonState();
      return;
    }
    this.readerSession.lastStep = step;

    const logStage = document.getElementById('reader-log-stage');
    if (logStage) {
      const cardEl = document.createElement('div');
      cardEl.className = `reader-beat-card ${step.isClimax ? 'is-climax' : step.kind === 'afterglow' ? 'is-afterglow' : ''}`;
      const toyName = session.toyItem ? i18n.resolve(session.toyItem.name) : '';
      const labelHtml = step.title
        ? `<div class="reader-beat-label">▶ ${step.title}</div>`
        : '';
      cardEl.innerHTML = `${labelHtml}<div class="reader-beat-body">${formatImpactStoryHtml(step.text, toyName)}</div>`;
      logStage.appendChild(cardEl);
      logStage.scrollTop = logStage.scrollHeight;
    }

    if (step.isClimax) {
      soundFX.playSomaticOrgasmSplash();
    }

    const reqForce = Number(step.reqForce || 0);
    if (step.somaticMode && step.somaticMode !== 'idle') {
      this.charVitalMode = 'impact';
      this.charVitalOrgan = this.getSomaticOrganByMode(step.somaticMode);
      this.activeSomatosensory = {
        charId: session.charDef.id,
        mode: step.somaticMode,
        rodSize: step.rodSize || 3,
        stimulationWeight: step.stimulationWeight || 0,
        arousalBonus: step.arousalBonus || 0,
        currentForce: Math.min(reqForce > 0 ? Math.max(0.5, reqForce - 2.2) : 2.5, 8.0),
        stageBaseForce: 0.5,
        targetForce: reqForce,
        forceCapped: reqForce <= 0,
        expiresAt: Date.now() + 60000
      };
      this.activeSomatosensory.charForce = this.activeSomatosensory.currentForce;
      this.activeSomatosensory.playerForce = this.activeSomatosensory.currentForce;
    } else {
      this.charVitalMode = 'breath';
      this.charVitalOrgan = 'vagina';
      this.activeSomatosensory = null;
    }

    this.renderReaderVitalStage(step);
    this.updateReaderContinueButtonState();
  }

  renderReaderVitalStage(step) {
    const stageEl = document.getElementById('reader-vital-stage');
    if (!stageEl || !this.readerSession?.session) return;
    const { session } = this.readerSession;
    const virtualSt = {
      ...step.stSnapshot,
      vaginaState: step.vaginaState,
      hymen: step.hymen,
      equipped: step.equipped
    };
    const tel = this.computeVitalTelemetry(session.charDef, virtualSt);
    this._vitalLiveTarget = { hotspotLayer: stageEl, charDef: session.charDef, virtualSt };

    const curForce = Number(this.activeSomatosensory?.currentForce || 0).toFixed(1);
    const pillsHtml = this.buildReaderTelemetryPillsHtml(tel, curForce, step.hymen);
    stageEl.innerHTML = `
      ${renderVitalOrbHtml(this.charVitalMode, tel)}
      <div class="reader-vital-meta">
        <div class="reader-vital-title">${session.title}</div>
        <div class="reader-vital-sub">${session.subtitle}</div>
        <div class="reader-telemetry-pills">${pillsHtml}</div>
      </div>
    `;

    stageEl.querySelector('#btn-char-vital-orb')?.addEventListener('click', () => {
      soundFX.playClick();
      const order = this.getAvailableVitalOrbEntries(virtualSt);
      const curIdx = order.findIndex(
        (e) => e.mode === this.charVitalMode && (this.charVitalMode !== 'impact' || e.organ === this.charVitalOrgan)
      );
      const nextIdx = curIdx >= 0 ? (curIdx + 1) % order.length : 0;
      const nextEntry = order[nextIdx];
      this.charVitalMode = nextEntry.mode;
      if (nextEntry.organ) this.charVitalOrgan = nextEntry.organ;
      this.renderReaderVitalStage(step);
    });

    this.syncVaginaLabModule(stageEl, tel);
    if (this.charVitalMode === 'impact' && tel.somaticMode !== 'idle') {
      this.startSomaticCycleLoop(stageEl, tel);
    } else {
      this.stopSomaticCycleLoop();
      this.startVitalAmbientAudioLoop(stageEl, tel);
    }
  }

  buildReaderTelemetryPillsHtml(tel, curForce, hymen) {
    const forceStr = typeof curForce === 'number' ? curForce.toFixed(1) : String(curForce);
    const hymenLabel = Number(hymen ?? 1) >= 0.75 ? i18n.t('reader.tel_virgin') : i18n.t('reader.tel_non_virgin');
    return `
      <span class="reader-tel-pill">♥ ${tel.bpm} BPM</span>
      <span class="reader-tel-pill">${i18n.t('reader.tel_arousal', { val: (tel.arousal || 0).toFixed(1) })}</span>
      <span class="reader-tel-pill">${i18n.t('reader.tel_force', { val: forceStr })}</span>
      <span class="reader-tel-pill">${hymenLabel}</span>
    `;
  }

  updateReaderContinueButtonState() {
    const btn = /** @type {HTMLButtonElement | null} */ (document.getElementById('btn-reader-continue'));
    if (!btn || !this.readerSession?.session) return;
    const { session, lastStep } = this.readerSession;
    if (session.finished) {
      btn.disabled = false;
      btn.classList.remove('is-force-charging');
      btn.style.removeProperty('--force-fill-pct');
      btn.textContent = i18n.t('reader.btn_done');
      return;
    }

    const reqForce = Number(lastStep?.reqForce || 0);
    const curForce = Number(this.activeSomatosensory?.currentForce || 0);
    const isCharging = reqForce > 0 && Boolean(this.activeSomatosensory) && curForce < reqForce;
    if (isCharging) {
      const baseForce = Number(this.activeSomatosensory?.stageBaseForce ?? 0.5);
      const span = Math.max(0.1, reqForce - baseForce);
      const pct = clamp(((curForce - baseForce) / span) * 100, 0, 100);
      btn.disabled = true;
      btn.classList.add('is-force-charging');
      btn.style.setProperty('--force-fill-pct', `${pct.toFixed(1)}%`);
      btn.textContent = i18n.t('reader.btn_charging', { cur: curForce.toFixed(1), req: reqForce.toFixed(1) });
    } else {
      btn.disabled = false;
      btn.classList.remove('is-force-charging');
      btn.style.removeProperty('--force-fill-pct');
      btn.textContent = i18n.t('reader.btn_continue');
    }

    const stageEl = document.getElementById('reader-vital-stage');
    const pills = stageEl?.querySelector('.reader-telemetry-pills');
    const target = this._vitalLiveTarget;
    if (pills && target?.virtualSt && target?.charDef) {
      const tel = this.computeVitalTelemetry(target.charDef, target.virtualSt);
      pills.innerHTML = this.buildReaderTelemetryPillsHtml(tel, curForce, target.virtualSt.hymen);
    }
  }

  copyReaderStory() {
    if (!this.readerSession?.session) return;
    const { session } = this.readerSession;
    const text = [
      session.title,
      session.subtitle,
      '',
      ...session.steps.map((s) => `${s.title ? `[${s.title}]\n` : ''}${s.text}`)
    ].join('\n\n');
    navigator.clipboard?.writeText(text).then(() => {
      this.showToast(i18n.t('reader.copied_toast'));
    }).catch(() => { });
  }

  renderMainMenu() {
    if (!StorageManager.tutorialWriteLocked) {
      this.activeRun = StorageManager.loadActiveRun();
    }
    this.resetRuntimeSomatosensoryState();

    /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('.lang-pill')).forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.lang === this.meta.language);
    });

    this.setText('app-title', i18n.t('app.title'));
    document.title = i18n.t('app.title');
    this.setText('app-subtitle', i18n.t('app.subtitle'));
    this.setText('app-version', i18n.t('app.version'));

    const btnContinue = document.getElementById('btn-menu-continue');
    const slots = StorageManager.loadSlots();
    const hasSlotSave = Object.values(slots).some(Boolean);
    const hasAnySave = Boolean(this.activeRun) || hasSlotSave;
    this.setText('menu-continue-label', i18n.t('menu.continue'));
    if (this.activeRun) {
      btnContinue?.removeAttribute('disabled');
      const phaseName = i18n.t(`phases.${this.activeRun.phase}`);
      this.setText(
        'menu-continue-sub',
        i18n.t('menu.continue_sub', { day: this.activeRun.day, phase: phaseName })
      );
    } else if (hasAnySave) {
      btnContinue?.removeAttribute('disabled');
      this.setText('menu-continue-sub', i18n.t('menu.continue_has_save'));
    } else {
      btnContinue?.setAttribute('disabled', 'true');
      this.setText('menu-continue-sub', i18n.t('menu.continue_empty'));
    }

    this.setText('menu-new-label', i18n.t('menu.new_game'));
    this.setText('menu-mods-label', i18n.t('menu.mod_manager'));
    this.setText('menu-collection-label', i18n.t('menu.collection'));
    this.setText('menu-reader-label', i18n.t('menu.reader'));
    this.setText('menu-achievements-label', i18n.t('menu.achievements'));
    this.setText('menu-settings-label', i18n.t('menu.settings'));

    const unlockedCards =
      this.meta.unlockedActionCards.length + this.meta.unlockedItemCards.length;
    const totalCards = gameData.actionCards.size + gameData.itemCards.size;
    const unlockedAch = this.meta.unlockedAchievements.length;
    const totalAch = gameData.achievements.size;

    this.setText(
      'title-meta-summary',
      `Cards: ${unlockedCards}/${totalCards} · Achievements: ${unlockedAch}/${totalAch} · Packs: ${gameData.scenes.size}S/${gameData.characters.size}C`
    );
  }

  /**
   * @param {string} title
   * @param {string} modalType
   * @param {string} htmlContent
   * @param {import('./modal.js').ModalTag[]} [tags]
   */
  showModal(title, modalType, htmlContent, tags = ['compact']) {
    if (modalType !== 'collection') {
      this.visualEditor.hideStickyToolbar();
    }

    const { body } = modalManager.open({
      title,
      type: modalType,
      tags,
      html: htmlContent,
      onClose: () => {
        this.visualEditor.hideStickyToolbar();
      }
    });
    body.dataset.activeModal = modalType;
    return body;
  }

  closeModal() {
    this.visualEditor.hideStickyToolbar();
    modalManager.closeAll();
  }

  /**
   * 開啟通用確認視窗（預設以 stacked 標籤疊加於現有視窗上方）
   */
  openConfirmModal({
    title,
    message,
    confirmLabel = undefined,
    cancelLabel = undefined,
    tags = ['compact', 'locked', 'stacked', 'danger'],
    onConfirm,
    onCancel = undefined
  }) {
    modalManager.openConfirm({
      title,
      message,
      confirmLabel,
      cancelLabel,
      tags: /** @type {import('./modal.js').ModalTag[]} */ (tags),
      onConfirm,
      onCancel: onCancel ?? null
    });
  }

  openNewGameModal() {
    const sceneRows = Array.from(gameData.scenes.values())
      .map(
        (s) => `
      <label class="pack-check-item">
        <input type="checkbox" class="new-game-scene-chk" value="${s.id}" checked />
        <div class="pack-check-info">
          <div class="pack-check-title">
            <span>${i18n.resolve(s.name)}</span>
            <span class="source-tag ${s._source}">${i18n.t(`mod_modal.source_${s._source || 'builtin'}`)}</span>
          </div>
          <div class="pack-check-desc">${i18n.resolve(s.description)}</div>
        </div>
      </label>`
      )
      .join('');

    const charRows = Array.from(gameData.characters.values())
      .map(
        (c) => `
      <label class="pack-check-item">
        <input type="checkbox" class="new-game-char-chk" value="${c.id}" checked />
        <div class="pack-check-info">
          <div class="pack-check-title">
            <span>${i18n.resolve(c.name)} — ${i18n.resolve(c.title)}</span>
            <span class="source-tag ${c._source}">${i18n.t(`mod_modal.source_${c._source || 'builtin'}`)}</span>
          </div>
          <div class="pack-check-desc">${i18n.resolve(c.bio)}</div>
        </div>
      </label>`
      )
      .join('');

    const totalScenes = gameData.scenes.size;
    const totalChars = gameData.characters.size;
    const html = `
      <p class="modal-hint">${i18n.t('new_game_modal.desc')}</p>
      <details class="vocab-accordion">
        <summary class="vocab-accordion-summary">
          <span>${i18n.t('new_game_modal.scenes_header')} (<span id="newgame-scene-count">${totalScenes}</span>/${totalScenes})</span>
          <span>▾</span>
        </summary>
        <div class="vocab-accordion-body">
          <div class="pack-check-list">${sceneRows}</div>
        </div>
      </details>
      <details class="vocab-accordion">
        <summary class="vocab-accordion-summary">
          <span>${i18n.t('new_game_modal.chars_header')} (<span id="newgame-char-count">${totalChars}</span>/${totalChars})</span>
          <span>▾</span>
        </summary>
        <div class="vocab-accordion-body">
          <div class="pack-check-list">${charRows}</div>
        </div>
      </details>
      <div class="modal-action-row">
        ${this.hasTutorialBuiltinAssets() ? `<button id="btn-newgame-tutorial" class="pixel-btn secondary">${i18n.t('tutorial.btn_start_modal')}</button>` : ''}
        <button id="btn-newgame-confirm" class="pixel-btn primary">${i18n.t('new_game_modal.start_btn')}</button>
      </div>
    `;

    const body = this.showModal(i18n.t('new_game_modal.title'), 'new_game', html);

    body.querySelector('#btn-newgame-tutorial')?.addEventListener('click', () => {
      soundFX.playConfirm();
      this.closeModal();
      this.startTutorialNewRun();
    });

    const updateCounts = () => {
      const sCount = body.querySelectorAll('.new-game-scene-chk:checked').length;
      const cCount = body.querySelectorAll('.new-game-char-chk:checked').length;
      const sEl = body.querySelector('#newgame-scene-count');
      const cEl = body.querySelector('#newgame-char-count');
      if (sEl) sEl.textContent = String(sCount);
      if (cEl) cEl.textContent = String(cCount);
    };
    body.querySelectorAll('.new-game-scene-chk, .new-game-char-chk').forEach((chk) => {
      chk.addEventListener('change', updateCounts);
    });

    body.querySelector('#btn-newgame-confirm')?.addEventListener('click', () => {
      const checkedScenes = Array.from(
        /** @type {NodeListOf<HTMLInputElement>} */(body.querySelectorAll('.new-game-scene-chk:checked'))
      ).map((el) => el.value);
      const checkedChars = Array.from(
        /** @type {NodeListOf<HTMLInputElement>} */(body.querySelectorAll('.new-game-char-chk:checked'))
      ).map((el) => el.value);

      if (checkedScenes.length === 0) return;

      soundFX.playConfirm();
      this.startNewRun(checkedScenes, checkedChars);
      this.closeModal();
      this.enterSandboxView();
    });
  }

  hasTutorialBuiltinAssets() {
    return (
      gameData.characters.has(TUTORIAL_FIXED.char1Id) &&
      gameData.characters.has(TUTORIAL_FIXED.char2Id) &&
      gameData.scenes.has(TUTORIAL_FIXED.hotspotSceneId) &&
      gameData.itemCards.has(TUTORIAL_FIXED.shopItemId)
    );
  }

  startTutorialNewRun() {
    const builtInScenes = Array.from(gameData.scenes.values())
      .filter((s) => !s._source || s._source === 'builtin')
      .map((s) => s.id);
    const builtInChars = Array.from(gameData.characters.values())
      .filter((c) => !c._source || c._source === 'builtin')
      .map((c) => c.id);
    if (builtInScenes.length === 0 || builtInChars.length === 0 || !this.hasTutorialBuiltinAssets()) {
      this.openNewGameModal();
      return;
    }

    StorageManager.setTutorialWriteLocked(true);
    this.startNewRun(builtInScenes, builtInChars);
    const run = this.activeRun;
    if (!run) return;

    const targetScene = gameData.scenes.get(TUTORIAL_FIXED.hotspotSceneId);
    const fallbackHs = targetScene?.hotspots?.find((h) => h.id !== TUTORIAL_FIXED.hotspotId);
    for (const cid of builtInChars) {
      const ch = gameData.characters.get(cid);
      if (!ch) continue;
      const st = StorageManager.getEffectiveStats(ch, run);
      if (st.currentSceneId === TUTORIAL_FIXED.hotspotSceneId && st.currentHotspotId === TUTORIAL_FIXED.hotspotId) {
        if (fallbackHs) {
          StorageManager.recordCharacterStatMutation(run, ch, 'currentHotspotId', fallbackHs.id);
        } else {
          const altScene = builtInScenes.find((sid) => sid !== TUTORIAL_FIXED.hotspotSceneId);
          if (altScene) {
            StorageManager.recordCharacterStatMutation(run, ch, 'currentSceneId', altScene);
            StorageManager.recordCharacterStatMutation(run, ch, 'currentHotspotId', '');
          }
        }
      }
    }

    const char1 = gameData.characters.get(TUTORIAL_FIXED.char1Id);
    if (char1) {
      StorageManager.recordCharacterStatMutation(run, char1, 'currentEventId', TUTORIAL_FIXED.char1Event);
      StorageManager.recordCharacterStatMutation(run, char1, 'currentEventCombo', [TUTORIAL_FIXED.char1Event]);
      StorageManager.recordCharacterStatMutation(run, char1, 'currentActionId', 'root');
      if (gameData.actionCards.has('act_wash_groom')) {
        StorageManager.recordCharacterStatMutation(run, char1, 'nextActionId', 'act_wash_groom');
      }
      const st1 = StorageManager.getEffectiveStats(char1, run);
      if (!st1.equippedCostumes?.[TUTORIAL_FIXED.char1CostumeSlot]) {
        const ownedTop = (st1.ownedItems || []).find((it) => {
          const itemId = Array.isArray(it) ? it[0] : it;
          const card = gameData.itemCards.get(itemId);
          return card && card.itemType === 'costume' && card.costumeSlot === TUTORIAL_FIXED.char1CostumeSlot;
        });
        if (ownedTop) {
          const topId = Array.isArray(ownedTop) ? ownedTop[0] : ownedTop;
          StorageManager.recordCharacterStatMutation(run, char1, 'equippedCostumes', {
            ...(st1.equippedCostumes || {}),
            [TUTORIAL_FIXED.char1CostumeSlot]: topId
          });
        }
      }
    }

    const hsName = targetScene?.hotspots?.find((h) => h.id === TUTORIAL_FIXED.hotspotId)?.name;
    const hsLabel = hsName ? i18n.resolve(hsName) : TUTORIAL_FIXED.hotspotId;
    run.mysticTasks = {
      dailyCycle: 0,
      weeklyCycle: 0,
      gatheringSeenKeys: [],
      outdoorSeenKeys: [],
      daily: [
        {
          id: 'tut_daily_1',
          type: 'daily_inspect_hotspot',
          tier: 1,
          reward: 1,
          goal: 1,
          progress: 0,
          completed: false,
          params: { hotspotId: TUTORIAL_FIXED.hotspotId }
        },
        {
          id: 'tut_daily_2',
          type: 'daily_observe_part',
          tier: 1,
          reward: 1,
          goal: 1,
          progress: 0,
          completed: false,
          params: { partId: TUTORIAL_FIXED.char1Part }
        },
        {
          id: 'tut_daily_3',
          type: 'daily_costume_inspect',
          tier: 1,
          reward: 1,
          goal: 1,
          progress: 0,
          completed: false,
          params: { charId: TUTORIAL_FIXED.char1Id, slot: TUTORIAL_FIXED.char1CostumeSlot }
        },
        {
          id: 'tut_daily_4',
          type: 'daily_vital_peek',
          tier: 1,
          reward: 1,
          goal: 1,
          progress: 0,
          completed: false,
          params: { charId: TUTORIAL_FIXED.char1Id }
        },
        {
          id: 'tut_daily_5',
          type: 'daily_observe_event',
          tier: 1,
          reward: 1,
          goal: 1,
          progress: 0,
          completed: false,
          params: { charId: TUTORIAL_FIXED.char1Id, eventId: TUTORIAL_FIXED.char1Event }
        }
      ],
      weekly: [
        {
          id: 'tut_weekly_1',
          type: 'weekly_shop_collector',
          tier: 1,
          reward: 10,
          goal: 1,
          progress: 0,
          completed: false,
          params: { rarity: 0 }
        },
        {
          id: 'tut_weekly_2',
          type: 'weekly_place_item_hotspot',
          tier: 1,
          reward: 10,
          goal: 1,
          progress: 0,
          completed: false,
          params: { hotspotId: TUTORIAL_FIXED.hotspotId }
        }
      ]
    };

    run.logs = [
      ['t', 'tutorial.log_intro', { day: 1, phase: 1 }]
    ];

    this.tutorial.start();
    this.enterSandboxView();
  }

  completeTutorialFlow() {
    if (!this.tutorial.isActive()) return;
    this.appendLog(['t', 'tutorial.log_finish']);
    this.tutorial.enterFreeMode();
    this.unlockAchievement('ach_tutorial_complete');
    this.renderSandboxView();
  }

  startFormalDay1FromTutorial() {
    this.tutorial.finish();
    StorageManager.setTutorialWriteLocked(false);
    if (this.meta) {
      this.meta.tutorialCompleted = true;
      StorageManager.saveMeta(this.meta);
    }
    this.unlockAchievement('ach_tutorial_complete');
    const builtInScenes = Array.from(gameData.scenes.values())
      .filter((s) => !s._source || s._source === 'builtin')
      .map((s) => s.id);
    const builtInChars = Array.from(gameData.characters.values())
      .filter((c) => !c._source || c._source === 'builtin')
      .map((c) => c.id);
    this.startNewRun(
      builtInScenes.length > 0 ? builtInScenes : Array.from(gameData.scenes.keys()),
      builtInChars.length > 0 ? builtInChars : Array.from(gameData.characters.keys())
    );
    this.enterSandboxView();
  }

  startNewRun(enabledSceneIds, enabledCharIds) {
    const phaseName = i18n.t('phases.1');
    const enabledSet = new Set(enabledSceneIds);
    /** @type {Map<string, Set<string>>} */
    const connMap = new Map();
    for (const sid of enabledSceneIds) connMap.set(sid, new Set());
    for (const sid of enabledSceneIds) {
      const sc = gameData.scenes.get(sid);
      for (const tid of sc?.connectedScenes || []) {
        if (enabledSet.has(tid) && tid !== sid) {
          connMap.get(sid)?.add(tid);
          connMap.get(tid)?.add(sid);
        }
      }
    }
    let defaultSceneId = enabledSceneIds[0];
    let maxDeg = -1;
    for (const sid of enabledSceneIds) {
      const deg = connMap.get(sid)?.size ?? 0;
      if (deg > maxDeg) {
        maxDeg = deg;
        defaultSceneId = sid;
      }
    }

    const newRun = {
      slotId: 1,
      savedAt: Date.now(),
      day: 1,
      phase: 1,
      runSeed: generatePhaseSeed(),
      currentSceneId: defaultSceneId,
      enabledSceneIds,
      enabledCharIds,
      charDeltas: {},
      sceneWhitelistDeltas: {},
      stagedDiffs: [],
      commits: [],
      itemDailyUses: {},
      mysticLevel: 1,
      mysticPoints: this.getAchievementBonusMysticStartPoints(),
      mysticUnlockedTalentIds: [],
      seenUnlockableTalentIds: [],
      mysticTasks: { daily: [], weekly: [] },
      mysticItems: { bag: [], shopPurchased: [], favorites: [] },
      logs: [['w', 1, 1]]
    };

    this.assignCharactersForPhase(newRun, { isInitial: true });
    this.ensureNextPhasePlan(newRun);

    this.activeRun = newRun;
    this.resetRuntimeSomatosensoryState();
    this.selectedStageCharId = null;
    this.selectedHotspotId = null;
    this.viewingMap = true;
    this.phaseTextCache.clear();
    StorageManager.commitPhaseNode(newRun);
    StorageManager.saveActiveRun(newRun);
    this.renderMainMenu();
  }

  formatSavedAt(val) {
    if (typeof val === 'number' && Number.isFinite(val)) {
      return new Date(val).toLocaleString();
    }
    return String(val || '');
  }

  openSaveModal() {
    const slots = StorageManager.loadSlots();
    const autoData = this.activeRun;
    const autoSummary = autoData
      ? `${i18n.t('menu.continue_sub', {
        day: autoData.day,
        phase: i18n.t(`phases.${autoData.phase}`)
      })} · ${this.formatSavedAt(autoData.savedAt)}`
      : i18n.t('save_modal.empty_slot');

    const autoCard = `
      <div class="save-slot-card">
        <div class="save-slot-header">
          <strong>${i18n.t('save_modal.slot_title', { slot: 'Auto' })}</strong>
          <span class="save-slot-time">${autoSummary}</span>
        </div>
        <div class="save-slot-actions">
          <button class="pixel-btn small primary btn-slot-load" data-slot="auto" ${!autoData ? 'disabled' : ''}>${i18n.t('save_modal.btn_load')}</button>
          <button class="pixel-btn small secondary btn-slot-save" data-slot="auto" ${!this.activeRun ? 'disabled' : ''}>${i18n.t('save_modal.btn_save')}</button>
          <button class="pixel-btn small danger btn-slot-del" data-slot="auto" ${!autoData ? 'disabled' : ''}>${i18n.t('save_modal.btn_delete')}</button>
        </div>
      </div>
    `;

    const manualCards = [1, 2, 3]
      .map((slotNum) => {
        const data = slots[slotNum];
        const summary = data
          ? `${i18n.t('menu.continue_sub', {
            day: data.day,
            phase: i18n.t(`phases.${data.phase}`)
          })} · ${this.formatSavedAt(data.savedAt)}`
          : i18n.t('save_modal.empty_slot');

        return `
        <div class="save-slot-card">
          <div class="save-slot-header">
            <strong>${i18n.t('save_modal.slot_title', { slot: slotNum })}</strong>
            <span class="save-slot-time">${summary}</span>
          </div>
          <div class="save-slot-actions">
            <button class="pixel-btn small primary btn-slot-load" data-slot="${slotNum}" ${!data ? 'disabled' : ''}>${i18n.t('save_modal.btn_load')}</button>
            <button class="pixel-btn small secondary btn-slot-save" data-slot="${slotNum}" ${!this.activeRun ? 'disabled' : ''}>${i18n.t('save_modal.btn_save')}</button>
            <button class="pixel-btn small danger btn-slot-del" data-slot="${slotNum}" ${!data ? 'disabled' : ''}>${i18n.t('save_modal.btn_delete')}</button>
          </div>
        </div>
      `;
      })
      .join('');

    const slotCards = `${autoCard}${manualCards}`;

    const html = `
      <div class="save-slot-list">${slotCards}</div>
      <hr class="pixel-divider" />
      <div class="modal-action-grid">
        <button id="btn-export-run" class="pixel-btn secondary small" ${!this.activeRun ? 'disabled' : ''}>${i18n.t('save_modal.export_run')}</button>
        <button id="btn-import-run" class="pixel-btn secondary small">${i18n.t('save_modal.import_run')}</button>
        <button id="btn-export-meta" class="pixel-btn secondary small">${i18n.t('save_modal.export_meta')}</button>
        <button id="btn-import-meta" class="pixel-btn secondary small">${i18n.t('save_modal.import_meta')}</button>
      </div>
    `;

    const body = this.showModal(i18n.t('save_modal.title'), 'save', html);

    /** @type {NodeListOf<HTMLElement>} */ (body.querySelectorAll('.btn-slot-load')).forEach((btn) => {
      btn.addEventListener('click', () => {
        const slotAttr = btn.dataset.slot;
        if (slotAttr === 'auto') {
          if (!this.activeRun) return;
          soundFX.playConfirm();
          this.resetRuntimeSomatosensoryState();
          this.showToast(i18n.t('common.toast_loaded'));
          this.closeModal();
          this.enterSandboxView();
          return;
        }
        const slot = Number(slotAttr);
        const loaded = StorageManager.loadSlots()[slot];
        if (!loaded) return;
        soundFX.playConfirm();
        this.activeRun = loaded;
        this.resetRuntimeSomatosensoryState();
        StorageManager.saveActiveRun(loaded);
        this.showToast(i18n.t('common.toast_loaded'));
        this.closeModal();
        this.enterSandboxView();
      });
    });

    /** @type {NodeListOf<HTMLElement>} */ (body.querySelectorAll('.btn-slot-save')).forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.activeRun) return;
        const slotAttr = btn.dataset.slot;
        const slotLabel = slotAttr === 'auto' ? '#Auto' : `#${slotAttr}`;
        soundFX.playClick();
        this.openConfirmModal({
          title: i18n.t('save_modal.confirm_overwrite_title'),
          message: i18n.t('save_modal.confirm_overwrite_msg', { slot: slotLabel }),
          confirmLabel: i18n.t('save_modal.btn_save'),
          onConfirm: () => {
            if (!this.activeRun) return;
            soundFX.playConfirm();
            if (slotAttr === 'auto') {
              StorageManager.saveActiveRun(this.activeRun);
            } else {
              StorageManager.saveToSlot(Number(slotAttr), this.activeRun);
            }
            this.showToast(i18n.t('common.toast_saved'));
            this.renderMainMenu();
            this.openSaveModal();
          }
        });
      });
    });

    /** @type {NodeListOf<HTMLElement>} */ (body.querySelectorAll('.btn-slot-del')).forEach((btn) => {
      btn.addEventListener('click', () => {
        const slotAttr = btn.dataset.slot;
        const slotLabel = slotAttr === 'auto' ? '#Auto' : `#${slotAttr}`;
        soundFX.playClick();
        this.openConfirmModal({
          title: i18n.t('save_modal.confirm_delete_title'),
          message: i18n.t('save_modal.confirm_delete_msg', { slot: slotLabel }),
          confirmLabel: i18n.t('save_modal.btn_delete'),
          onConfirm: () => {
            soundFX.playCancel();
            if (slotAttr === 'auto') {
              this.activeRun = null;
              this.resetRuntimeSomatosensoryState();
              StorageManager.clearActiveRun();
            } else {
              StorageManager.deleteSlot(Number(slotAttr));
            }
            this.renderMainMenu();
            this.openSaveModal();
          }
        });
      });
    });

    body.querySelector('#btn-export-run')?.addEventListener('click', () => {
      if (!this.activeRun) return;
      soundFX.playClick();
      StorageManager.downloadJson(
        `swh01_save_day${this.activeRun.day}_p${this.activeRun.phase}.json`,
        StorageManager.stripTransientRunFields(this.activeRun)
      );
    });

    body.querySelector('#btn-export-meta')?.addEventListener('click', () => {
      soundFX.playClick();
      StorageManager.downloadJson('swh01_meta_backup.json', this.meta);
    });

    body.querySelector('#btn-import-run')?.addEventListener('click', () => {
      this.promptJsonImport((parsed) => {
        if (parsed && typeof parsed === 'object' && 'day' in parsed && 'phase' in parsed) {
          this.activeRun = StorageManager.normalizeRunSave(parsed);
          this.resetRuntimeSomatosensoryState();
          StorageManager.saveActiveRun(this.activeRun);
          soundFX.playConfirm();
          this.showToast(i18n.t('common.toast_loaded'));
          this.renderMainMenu();
          this.openSaveModal();
        }
      });
    });

    body.querySelector('#btn-import-meta')?.addEventListener('click', () => {
      this.promptJsonImport((parsed) => {
        if (parsed && typeof parsed === 'object' && 'unlockedActionCards' in parsed) {
          this.meta = { ...StorageManager.getDefaultMeta(), ...parsed };
          StorageManager.saveMeta(this.meta);
          soundFX.playUnlock();
          this.showToast(i18n.t('common.toast_loaded'));
          this.renderAll();
          this.openSaveModal();
        }
      });
    });
  }

  openCollectionModal() {
    this.showModal(i18n.t('collection_modal.title'), 'collection', '', ['full', 'top']);
    this.visualEditor.render();
  }

  getTimeMachineUnlockState() {
    if (this.devOptionsEnabled) {
      return { currentPhase: true, sameDay: true, history: true };
    }
    return {
      currentPhase: this.isMysticTalentUnlocked('talent_timemachine_1'),
      sameDay: this.isMysticTalentUnlocked('talent_timemachine_2'),
      history: this.isMysticTalentUnlocked('talent_timemachine_3')
    };
  }

  openTimeMachineModal() {
    if (!this.activeRun) return;
    const run = this.activeRun;
    StorageManager.ensureTimelineReady(run);
    StorageManager.saveActiveRun(run);
    const commits = run.commits || [];
    const unlockState = this.getTimeMachineUnlockState();

    const renderCommitCard = ({ commit, idx }) => {
      const phaseName = i18n.t(`phases.${commit.phase}`);
      const sceneDef = gameData.scenes.get(commit.sceneId);
      const sceneName = sceneDef ? i18n.resolve(sceneDef.name) : commit.sceneId;

      let detailsHtml = '';
      if (this.devOptionsEnabled) {
        let diffHtml = '';
        if (!commit.diffs || commit.diffs.length === 0) {
          diffHtml = `<div class="git-diff-line neutral">${i18n.t('timemachine_modal.no_diff')}</div>`;
        } else {
          diffHtml = commit.diffs
            .map((d) => {
              const { minusLine, plusLine } = StorageManager.formatGitDiffLines(d);
              return `
                <div class="git-diff-line minus">${minusLine}</div>
                <div class="git-diff-line plus">${plusLine}</div>
              `;
            })
            .join('');
        }
        const summaryText = i18n.t('sandbox.phase_commit_summary', {
          day: commit.day,
          phase: phaseName,
          summary: ''
        });
        detailsHtml = `
          <details class="vocab-accordion" style="margin-top:6px;">
            <summary class="vocab-accordion-summary">
              <span>${i18n.t('timemachine_modal.detail_summary', { count: commit.diffs?.length || 0 })}</span>
              <span>▾</span>
            </summary>
            <div class="vocab-accordion-body">
              <div class="git-commit-summary">${summaryText}</div>
              <div class="git-diff-box">${diffHtml}</div>
            </div>
          </details>`;
      }

      return `
        <div class="git-commit-card">
          <div class="git-commit-header">
            <div>
              <strong>${i18n.t('timemachine_modal.commit_title', { day: commit.day, phase: phaseName })}</strong>
              <small>(${sceneName})</small>
            </div>
            <button class="pixel-btn small primary btn-rewind-commit" data-idx="${idx}">${i18n.t('timemachine_modal.btn_rewind')}</button>
          </div>
          ${detailsHtml}
        </div>`;
    };

    const indexed = [...commits].map((commit, idx) => ({ commit, idx })).reverse();
    const currentPhaseItems = indexed.filter(({ commit }) => commit.day === run.day && commit.phase === run.phase);
    const sameDayItems = indexed.filter(({ commit }) => commit.day === run.day && commit.phase !== run.phase);
    const historyItems = indexed.filter(({ commit }) => commit.day < run.day);

    const sections = [
      { title: i18n.t('timemachine_modal.section_current_phase'), enabled: unlockState.currentPhase, items: currentPhaseItems },
      { title: i18n.t('timemachine_modal.section_same_day'), enabled: unlockState.sameDay, items: sameDayItems },
      { title: i18n.t('timemachine_modal.section_history'), enabled: unlockState.history, items: historyItems }
    ];

    const sectionsHtml = sections
      .filter((sec) => sec.enabled)
      .map((sec) => {
        const listHtml =
          sec.items.length === 0
            ? `<p class="modal-hint">${i18n.t('timemachine_modal.empty_hint')}</p>`
            : `<div class="codex-list">${sec.items.map(renderCommitCard).join('')}</div>`;
        return `
          <section class="timemachine-section">
            <h4 class="timemachine-section-title">${sec.title}</h4>
            ${listHtml}
          </section>
        `;
      })
      .join('');

    const html = `
      <p class="modal-hint">${i18n.t('timemachine_modal.desc')}</p>
      ${sectionsHtml}
    `;

    const body = this.showModal(i18n.t('timemachine_modal.title'), 'timemachine', html, ['full', 'top']);

    /** @type {NodeListOf<HTMLElement>} */ (body.querySelectorAll('.btn-rewind-commit')).forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.activeRun) return;
        const idx = Number(btn.dataset.idx);
        if (StorageManager.rewindToCommit(this.activeRun, idx)) {
          soundFX.playUnlock();
          this.resetRuntimeSomatosensoryState();
          this.selectedStageCharId = null;
          this.selectedHotspotId = null;
          this.viewingMap = true;
          this.phaseTextCache.clear();
          StorageManager.saveActiveRun(this.activeRun);
          const phaseName = i18n.t(`phases.${this.activeRun.phase}`);
          this.showToast(
            i18n.t('timemachine_modal.toast_rewound', {
              day: this.activeRun.day,
              phase: phaseName
            })
          );
          this.closeModal();
          this.renderAll();
        }
      });
    });
  }

  openAchievementsModal() {
    const unlockedCount = this.meta.unlockedAchievements.length;
    const totalCount = gameData.achievements.size;

    const listHtml = Array.from(gameData.achievements.values())
      .map((ach) => {
        const isDone = this.meta.unlockedAchievements.includes(ach.id);
        const isRewardDisabled = Boolean(this.meta.disabledAchievementRewards?.includes(ach.id));
        return `
        <div class="codex-card ach-card ${isDone ? 'unlocked' : 'locked'}">
          <div class="ach-card-main">
            <div class="codex-card-header">
              <strong>${i18n.resolve(ach.name)}</strong>
            </div>
            <p class="codex-card-desc">${i18n.resolve(ach.description)}</p>
            ${ach.rewardText
            ? `<div class="codex-card-meta"><span>${i18n.t('achievements_modal.reward_prefix')}${i18n.resolve(ach.rewardText)}</span></div>`
            : ''
          }
          </div>
          <div class="codex-card-status-col">
            <span class="codex-badge ${isDone ? 'done' : ''}">
              ${isDone ? i18n.t('achievements_modal.unlocked_badge') : i18n.t('achievements_modal.locked_badge')}
            </span>
            ${isDone ? `
              <div class="ach-card-actions">
                <button type="button" class="pixel-btn small ach-toggle-reward-btn ${isRewardDisabled ? 'is-disabled-reward' : ''}" data-achid="${ach.id}">
                  ${isRewardDisabled ? i18n.t('achievements_modal.enable_reward_btn') : i18n.t('achievements_modal.disable_reward_btn')}
                </button>
                <button type="button" class="pixel-btn danger small ach-reset-single-btn" data-achid="${ach.id}">
                  ${i18n.t('achievements_modal.reset_single_btn')}
                </button>
              </div>
            ` : ''}
          </div>
        </div>
      `;
      })
      .join('');

    const body = this.showModal(
      i18n.t('achievements_modal.title', { unlocked: unlockedCount, total: totalCount }),
      'achievements',
      `
        <div class="codex-list">${listHtml}</div>
        <hr class="pixel-divider" />
        <div class="modal-action-grid">
          <button id="btn-reset-achievements" class="pixel-btn danger small" ${unlockedCount === 0 ? 'disabled' : ''}>
            ${i18n.t('achievements_modal.reset_btn')}
          </button>
        </div>
      `,
      ['full']
    );

    body.querySelectorAll('.ach-toggle-reward-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const achId = /** @type {HTMLElement} */ (btn).dataset.achid;
        if (!achId) return;
        soundFX.playClick();
        this.toggleAchievementReward(achId);
        this.openAchievementsModal();
      });
    });

    body.querySelectorAll('.ach-reset-single-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const achId = /** @type {HTMLElement} */ (btn).dataset.achid;
        const ach = achId ? gameData.achievements.get(achId) : null;
        if (!achId) return;
        soundFX.playClick();
        this.openConfirmModal({
          title: i18n.t('achievements_modal.confirm_reset_single_title'),
          message: i18n.t('achievements_modal.confirm_reset_single_msg', {
            name: ach ? i18n.resolve(ach.name) : achId
          }),
          onCancel: () => this.openAchievementsModal(),
          onConfirm: () => {
            soundFX.playCancel();
            this.resetSingleAchievement(achId);
            this.openAchievementsModal();
          }
        });
      });
    });

    body.querySelector('#btn-reset-achievements')?.addEventListener('click', () => {
      soundFX.playClick();
      this.openConfirmModal({
        title: i18n.t('achievements_modal.confirm_reset_title'),
        message: i18n.t('achievements_modal.confirm_reset_msg'),
        onCancel: () => this.openAchievementsModal(),
        onConfirm: () => {
          soundFX.playCancel();
          this.meta = StorageManager.resetAchievements(this.meta);
          this.renderAll();
          this.openAchievementsModal();
        }
      });
    });
  }

  getEffectiveTextSpeed() {
    const raw = this.meta.textSpeed;
    if (typeof raw === 'number' && !Number.isNaN(raw)) {
      return clamp(Number(raw.toFixed(2)), 0, 0.2);
    }
    if (raw === 'instant') return 0.0;
    if (raw === 'fast') return 0.01;
    return 0.02;
  }

  getEffectivePleasureRate() {
    const raw = this.meta.pleasureRate;
    if (typeof raw === 'number' && !Number.isNaN(raw)) {
      return clamp(Number(raw.toFixed(1)), 0.1, 5.0);
    }
    return 1.0;
  }

  openSettingsModal() {
    const curFont = this.meta.fontFamily || 'PixelFont';
    const curSpeed = this.getEffectiveTextSpeed();
    const curPleasureRate = this.getEffectivePleasureRate();
    const curSfxVol = this.meta.sfxEnabled === false ? 0 : (this.meta.sfxVolume ?? 0.5);
    const curSomaticVol = this.meta.somaticSfxEnabled === false ? 0 : (this.meta.somaticSfxVolume ?? 0.85);
    const speedText =
      curSpeed <= 0
        ? i18n.t('settings_modal.speed_instant')
        : i18n.t('settings_modal.speed_sec_per_char', { speed: curSpeed.toFixed(2) });
    const html = `
      <div class="settings-group">
        <label>${i18n.t('settings_modal.font_family')}</label>
        <select id="setting-font-select" class="pixel-select">
          <option value="PixelFont" ${curFont === 'PixelFont' ? 'selected' : ''}>${i18n.t('settings_modal.font_pixel')}</option>
          <option value="FixedFont" ${curFont === 'FixedFont' ? 'selected' : ''}>${i18n.t('settings_modal.font_fixed')}</option>
          <option value="System" ${curFont === 'System' ? 'selected' : ''}>${i18n.t('settings_modal.font_system')}</option>
        </select>
      </div>
      <div class="settings-group">
        <label>
          <input type="checkbox" id="setting-detailed-age-chk" ${this.meta.showDetailedAge ? 'checked' : ''} />
          ${i18n.t('settings_modal.show_detailed_age')}
        </label>
      </div>
      <div class="settings-group">
        <label>${i18n.t('settings_modal.text_speed')}：<span id="lbl-text-speed">${speedText}</span></label>
        <input type="range" id="setting-text-speed" min="0" max="0.2" step="0.01" value="${curSpeed}" />
      </div>
      <div class="settings-group">
        <label>${i18n.t('settings_modal.pleasure_rate')}：<span id="lbl-pleasure-rate">${curPleasureRate.toFixed(1)}</span></label>
        <input type="range" id="setting-pleasure-rate" min="0.1" max="5.0" step="0.1" value="${curPleasureRate}" />
      </div>
      <div class="settings-group">
        <label>${i18n.t('settings_modal.sfx_volume')} (<span id="lbl-sfx-vol">${Math.round(curSfxVol * 100)}%</span>)</label>
        <input type="range" id="setting-sfx-vol" min="0" max="1" step="0.05" value="${curSfxVol}" />
      </div>
      <div class="settings-group">
        <label>${i18n.t('settings_modal.somatic_sfx_volume')} (<span id="lbl-somatic-sfx-vol">${Math.round(curSomaticVol * 100)}%</span>)</label>
        <input type="range" id="setting-somatic-sfx-vol" min="0" max="1" step="0.05" value="${curSomaticVol}" />
      </div>
      <hr class="pixel-divider" />
      <div class="modal-action-grid">
        <button id="btn-reset-age" class="pixel-btn secondary small">${i18n.t('settings_modal.reset_age_gate')}</button>
        <button id="btn-reset-meta" class="pixel-btn danger small">${i18n.t('settings_modal.reset_meta')}</button>
      </div>
    `;

    const body = this.showModal(i18n.t('settings_modal.title'), 'settings', html);

    body.querySelector('#setting-font-select')?.addEventListener('change', (e) => {
      const font = /** @type {HTMLSelectElement} */ (e.target).value;
      this.meta.fontFamily = font;
      StorageManager.saveMeta(this.meta);
      this.applyFontFamily();
      soundFX.playClick();
    });

    body.querySelector('#setting-detailed-age-chk')?.addEventListener('change', (e) => {
      const checked = /** @type {HTMLInputElement} */ (e.target).checked;
      this.meta.showDetailedAge = checked;
      StorageManager.saveMeta(this.meta);
      soundFX.playClick();
      this.renderAll();
    });

    body.querySelector('#setting-text-speed')?.addEventListener('input', (e) => {
      const val = clamp(Number(/** @type {HTMLInputElement} */(e.target).value), 0, 0.2);
      this.meta.textSpeed = val;
      StorageManager.saveMeta(this.meta);
      const lbl = body.querySelector('#lbl-text-speed');
      if (lbl) {
        lbl.textContent =
          val <= 0
            ? i18n.t('settings_modal.speed_instant')
            : i18n.t('settings_modal.speed_sec_per_char', { speed: val.toFixed(2) });
      }
    });

    body.querySelector('#setting-pleasure-rate')?.addEventListener('input', (e) => {
      const val = clamp(Number(Number(/** @type {HTMLInputElement} */(e.target).value).toFixed(1)), 0.1, 5.0);
      this.meta.pleasureRate = val;
      StorageManager.saveMeta(this.meta);
      const lbl = body.querySelector('#lbl-pleasure-rate');
      if (lbl) lbl.textContent = val.toFixed(1);
    });

    body.querySelector('#setting-sfx-vol')?.addEventListener('input', (e) => {
      const val = clamp(Number(/** @type {HTMLInputElement} */(e.target).value), 0, 1);
      this.meta.sfxVolume = val;
      this.meta.sfxEnabled = val > 0;
      soundFX.volume = val;
      soundFX.enabled = val > 0;
      StorageManager.saveMeta(this.meta);
      const lbl = body.querySelector('#lbl-sfx-vol');
      if (lbl) lbl.textContent = `${Math.round(val * 100)}%`;
      if (val > 0) soundFX.playClick();
    });

    body.querySelector('#setting-somatic-sfx-vol')?.addEventListener('input', (e) => {
      const val = clamp(Number(/** @type {HTMLInputElement} */(e.target).value), 0, 1);
      this.meta.somaticSfxVolume = val;
      this.meta.somaticSfxEnabled = val > 0;
      soundFX.somaticVolume = val;
      soundFX.somaticEnabled = val > 0;
      StorageManager.saveMeta(this.meta);
      const lbl = body.querySelector('#lbl-somatic-sfx-vol');
      if (lbl) lbl.textContent = `${Math.round(val * 100)}%`;
      if (val > 0) soundFX.playRandomCharacterSfx();
    });

    body.querySelector('#btn-reset-age')?.addEventListener('click', () => {
      soundFX.playClick();
      this.openConfirmModal({
        title: i18n.t('settings_modal.confirm_reset_age_title'),
        message: i18n.t('settings_modal.confirm_reset_age_msg'),
        onCancel: () => this.recordDevUnlockStep('age'),
        onConfirm: () => {
          this._devToggleCycles = [];
          soundFX.playCancel();
          this.meta.ageVerified = false;
          StorageManager.saveMeta(this.meta);
          this.closeModal();
          this.renderAgeGate();
        }
      });
    });

    body.querySelector('#btn-reset-meta')?.addEventListener('click', () => {
      soundFX.playClick();
      this.openConfirmModal({
        title: i18n.t('settings_modal.confirm_reset_settings_title'),
        message: i18n.t('settings_modal.confirm_reset_settings_msg'),
        onCancel: () => this.recordDevUnlockStep('sys'),
        onConfirm: async () => {
          this._devToggleCycles = [];
          soundFX.playCancel();
          this.meta = StorageManager.resetSystemSettings(this.meta);
          await i18n.loadLanguage(this.meta.language);
          this.applyFontFamily();
          soundFX.enabled = this.meta.sfxEnabled;
          soundFX.volume = this.meta.sfxVolume;
          soundFX.somaticEnabled = this.meta.somaticSfxEnabled;
          soundFX.somaticVolume = this.meta.somaticSfxVolume;
          this.renderAll();
          this.openSettingsModal();
        }
      });
    });
  }

  formatCharPrefixedLog(charDef, text) {
    const str = String(text || '');
    if (!str || str.startsWith('【')) return str;
    const cname = i18n.resolve(charDef?.name);
    return cname ? `【${cname}】${str}` : str;
  }

  /** @type {Set<string>} */
  recentlyMovedCharIds = new Set();

  triggerViewportFeedback(kind, floatText = '') {
    const viewport = document.getElementById('sandbox-viewport');
    if (!viewport) return;
    viewport.classList.remove('fx-flash-success', 'fx-shake-fail');
    void viewport.offsetWidth;
    viewport.classList.add(kind === 'fail' ? 'fx-shake-fail' : 'fx-flash-success');
    if (floatText) {
      viewport.querySelector('.stat-float-badge')?.remove();
      const badge = document.createElement('div');
      badge.className = `stat-float-badge ${kind === 'fail' ? 'is-fail' : 'is-success'}`;
      badge.textContent = floatText;
      viewport.appendChild(badge);
      setTimeout(() => badge.remove(), 1180);
    }
  }

  /** @type {ReturnType<typeof setTimeout> | null} */
  screenSwitchTimer = null;

  switchMainScreen(fromId, toId, onBeforeShow = null) {
    const fromEl = document.getElementById(fromId);
    const toEl = document.getElementById(toId);
    if (this.screenSwitchTimer) {
      clearTimeout(this.screenSwitchTimer);
      this.screenSwitchTimer = null;
    }
    const performSwitch = () => {
      fromEl?.classList.remove('screen-fade-out', 'screen-fade-in');
      fromEl?.classList.add('hidden');
      if (toEl) {
        toEl.classList.remove('hidden', 'screen-fade-out', 'screen-fade-in');
        void toEl.offsetWidth;
        toEl.classList.add('screen-fade-in');
      }
      onBeforeShow?.();
    };
    if (fromEl && !fromEl.classList.contains('hidden')) {
      fromEl.classList.remove('screen-fade-in', 'screen-fade-out');
      void fromEl.offsetWidth;
      fromEl.classList.add('screen-fade-out');
      this.screenSwitchTimer = setTimeout(() => {
        this.screenSwitchTimer = null;
        performSwitch();
      }, 180);
    } else {
      performSwitch();
    }
  }

  enterSandboxView() {
    if (!this.activeRun) return;
    if (!this.activeRun.nextPhasePlan) {
      this.ensureNextPhasePlan(this.activeRun);
      StorageManager.saveActiveRun(this.activeRun);
    }
    this.selectedStageCharId = null;
    this.selectedHotspotId = null;
    this.viewingMap = true;
    this.mapCharDrawerExpanded = false;
    this._intervenePickingLocked = false;
    document.getElementById('intervene-hand-overlay')?.remove();
    this.resetMysticPowerState();
    this.switchMainScreen('title-view', 'sandbox-view', () => {
      this.renderSandboxView();
    });
  }

  cancelPhaseTransition() {
    this.isPhaseTransitioning = false;
    this.isCancelBtnHeld = false;
    this.isRewindingPhase = false;
    this.phaseTransitionToken += 1;
    if (this.phaseTransitionRafId !== null) {
      window.cancelAnimationFrame(this.phaseTransitionRafId);
      this.phaseTransitionRafId = null;
    }
    if (this.phaseTransitionTimerId !== null) {
      window.clearTimeout(this.phaseTransitionTimerId);
      this.phaseTransitionTimerId = null;
    }
    this._mapViewRuntime = null;
    const btnMap = /** @type {HTMLButtonElement | null} */ (document.getElementById('btn-act-map'));
    const btnWait = /** @type {HTMLButtonElement | null} */ (document.getElementById('btn-act-wait'));
    if (btnMap) btnMap.disabled = false;
    if (btnWait) btnWait.disabled = false;
  }

  recordDevUnlockStep(stepKey) {
    if (this.devOptionsEnabled) return;
    const now = performance.now();
    const expected = ['age', 'sys', 'sys', 'age'];
    if (this._devToggleCycles.length > 0 && now - this._devToggleCycles[0].t > 10000) {
      this._devToggleCycles = [];
    }
    const nextIdx = this._devToggleCycles.length;
    if (stepKey === expected[nextIdx]) {
      this._devToggleCycles.push({ k: stepKey, t: now });
      if (this._devToggleCycles.length === 4) {
        this.devOptionsEnabled = true;
        this._devToggleCycles = [];
        soundFX.playUnlock();
        this.showToast(i18n.t('dev_tools.toast_enabled'));
      }
    } else {
      this._devToggleCycles = stepKey === expected[0] ? [{ k: stepKey, t: now }] : [];
    }
  }

  exitSandboxView() {
    this.cancelPhaseTransition();
    this.stopSomaticCycleLoop();
    if (this.tutorial.isActive() || this.tutorial.isSandboxFreeMode()) {
      this.tutorial.finish();
      StorageManager.setTutorialWriteLocked(false);
    }
    this.resetMysticPowerState();
    this.selectedStageCharId = null;
    this.selectedHotspotId = null;
    this.viewingMap = false;
    this.mapCharDrawerExpanded = false;
    this._devToggleCycles = [];
    this.vitalTestOverride = { somaticMode: null, arousalLevel: null, charForce: null, playerForce: null, rodSize: null };
    this.switchMainScreen('sandbox-view', 'title-view', () => {
      this.renderMainMenu();
    });
  }

  resetMysticPowerState() {
    if (this.mysticTransitionTimerId !== null) {
      window.clearTimeout(this.mysticTransitionTimerId);
      this.mysticTransitionTimerId = null;
    }
    this.mysticUnlockedTalentIds.clear();
    this.viewingMystic = false;
    this.isMysticTransitioning = false;
    document.getElementById('sandbox-main-stack')?.classList.remove('is-mystic-mode');
    const panel = document.getElementById('mystic-power-panel');
    if (panel) {
      panel.classList.remove('is-visible');
      panel.classList.add('hidden');
      panel.setAttribute('aria-hidden', 'true');
    }
    this.updateMysticFloatingLog(null);
  }

  /**
   * 切換神秘力量頁面開關動畫（收合/展開日誌區、淡入/淡出力量頁面）
   * @param {boolean} open
   * @param {(() => void)} [onComplete]
   */
  toggleMysticPower(open, onComplete) {
    if (this.isPhaseTransitioning || this.viewingMystic === open) return;
    const stack = document.getElementById('sandbox-main-stack');
    const panel = document.getElementById('mystic-power-panel');
    if (!stack || !panel) return;

    this.isMysticTransitioning = true;
    this.viewingMystic = open;
    this.syncSandboxActionDeckButtons();

    if (open) {
      this.updateMysticFloatingLog(null);
      this.renderMysticPowerPanel();
      panel.classList.remove('hidden');
      panel.setAttribute('aria-hidden', 'false');
      void panel.offsetWidth;
      stack.classList.add('is-mystic-mode');
      panel.classList.add('is-visible');
    } else {
      this.updateMysticFloatingLog(null);
      stack.classList.remove('is-mystic-mode');
      panel.classList.remove('is-visible');
      panel.setAttribute('aria-hidden', 'true');
    }

    if (this.mysticTransitionTimerId !== null) {
      window.clearTimeout(this.mysticTransitionTimerId);
    }
    this.mysticTransitionTimerId = window.setTimeout(() => {
      this.mysticTransitionTimerId = null;
      if (!this.viewingMystic) {
        panel.classList.add('hidden');
      }
      this.isMysticTransitioning = false;
      this.renderSandboxView();
      this.tutorial.notify(this.viewingMystic ? 'mystic_opened' : 'map_opened');
      if (typeof onComplete === 'function') {
        onComplete();
      }
    }, 350);
  }

  renderMysticPowerPanel() {
    const mysticLevel = this.getMysticLevel();
    const mysticPoints = this.getMysticPoints();

    const tierConfigs = this.getMysticTaskTierConfigs('daily');
    const currentTierCfg = [...tierConfigs].reverse().find((cfg) => mysticLevel >= cfg.minLevel) || tierConfigs[0];
    const nextTierCfg = tierConfigs.find((cfg) => cfg.minLevel > mysticLevel);
    const levelBadgeText = nextTierCfg
      ? i18n.t('mystic.level_badge_next', {
        level: mysticLevel,
        tier: currentTierCfg.tier,
        nextLv: nextTierCfg.minLevel,
        nextTier: nextTierCfg.tier
      })
      : i18n.t('mystic.level_badge_max', {
        level: mysticLevel,
        tier: currentTierCfg.tier
      });
    this.setText('mystic-level-badge', levelBadgeText);
    this.setText('mystic-points-val', String(mysticPoints));
    document.getElementById('btn-mystic-dev-unlock-all')?.classList.toggle('hidden', !this.devOptionsEnabled);

    const iconEl = document.querySelector('#mystic-power-panel .icon-intervene-pt');
    if (iconEl) iconEl.setAttribute('aria-label', i18n.t('mystic.points_aria'));

    const hasUnseenTalent = this.getUnseenUnlockableTalents(this.activeRun, mysticLevel, mysticPoints).length > 0;
    const hasShopTask = this.hasMysticShopTaskTarget(this.activeRun);

    const primaryLabels = {
      tasks: i18n.t('mystic.tab_tasks'),
      talents: i18n.t('mystic.tab_talents'),
      items: i18n.t('mystic.tab_items'),
    };
    document.querySelectorAll('#mystic-primary-tabs [data-mystic-tab]').forEach((el) => {
      const key = el.getAttribute('data-mystic-tab');
      if (!key) return;
      el.textContent = primaryLabels[key] || key;
      const isActive = key === this.mysticPrimaryTab;
      el.classList.toggle('active', isActive);
      el.classList.toggle('is-unobserved', key === 'talents' && hasUnseenTalent);
      el.classList.toggle('is-task-target', key === 'items' && hasShopTask);
      el.setAttribute('aria-selected', isActive ? 'true' : 'false');
    });

    const subTabSpecs = {
      tasks: [
        { id: 'daily', label: i18n.t('mystic.sub_tasks_daily') },
        { id: 'weekly', label: i18n.t('mystic.sub_tasks_weekly') },
      ],
      talents: [
        { id: 'all', label: i18n.t('mystic.sub_talents_all') },
        { id: 'unlockable', label: i18n.t('mystic.sub_talents_unlockable') },
        { id: 'locked', label: i18n.t('mystic.sub_talents_locked') },
        { id: 'unlocked', label: i18n.t('mystic.sub_talents_unlocked') },
      ],
      items: [
        { id: 'shop', label: i18n.t('mystic.sub_items_shop') },
        { id: 'bag', label: i18n.t('mystic.sub_items_bag') },
      ],
    };

    const subTabsEl = document.getElementById('mystic-sub-tabs');
    const activeSub = this.mysticSubTabs[this.mysticPrimaryTab];
    if (subTabsEl) {
      const specs = subTabSpecs[this.mysticPrimaryTab] || [];
      subTabsEl.replaceChildren(
        ...specs.map((s) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `mystic-subtab-btn ${s.id === activeSub ? 'active' : ''}`;
          if (this.mysticPrimaryTab === 'talents' && s.id === 'unlockable' && hasUnseenTalent) {
            btn.classList.add('is-unobserved');
          }
          if (this.mysticPrimaryTab === 'items' && s.id === 'shop' && hasShopTask) {
            btn.classList.add('is-task-target');
          }
          btn.setAttribute('data-mystic-subtab', s.id);
          btn.setAttribute('role', 'tab');
          btn.setAttribute('aria-selected', s.id === activeSub ? 'true' : 'false');
          btn.textContent = s.label;
          return btn;
        })
      );
    }

    const bodyEl = document.getElementById('mystic-tab-body');
    if (bodyEl) {
      if (this.mysticPrimaryTab === 'tasks') {
        this.renderMysticTasksTab(bodyEl, activeSub);
      } else if (this.mysticPrimaryTab === 'talents') {
        this.renderMysticTalentsTab(bodyEl, mysticLevel, mysticPoints, activeSub);
      } else if (this.mysticPrimaryTab === 'items' && activeSub === 'bag') {
        this.renderMysticBagTab(bodyEl);
      } else if (this.mysticPrimaryTab === 'items' && activeSub === 'shop') {
        this.renderMysticShopTab(bodyEl, mysticPoints);
      } else {
        const wipKey = this.mysticPrimaryTab === 'tasks' ? 'mystic.wip_tasks' : 'mystic.wip_items';
        const box = document.createElement('div');
        box.className = 'mystic-placeholder-box';
        box.textContent = i18n.t(wipKey);
        bodyEl.replaceChildren(box);
      }
    }
    this.tutorial.scheduleRefresh();
  }

  getMysticTaskTierConfigs(scope) {
    const mult = scope === 'weekly' ? 10 : 1;
    const minLevels = [1, 10, 25, 45, 70];
    return minLevels.map((minLevel, idx) => ({
      tier: idx + 1,
      minLevel,
      reward: (idx + 1) * mult,
    }));
  }

  buildMysticTaskCandidatesForScope(run, scope, mysticLevel, rng) {
    const enabledChars = (run?.enabledCharIds || [])
      .map((cid) => gameData.characters.get(cid))
      .filter(Boolean);
    const charCount = Math.max(1, enabledChars.length);
    const enabledHotspots = [];
    for (const sid of run?.enabledSceneIds || []) {
      const sc = gameData.scenes.get(sid);
      if (!sc || !Array.isArray(sc.hotspots)) continue;
      for (const hs of sc.hotspots) {
        enabledHotspots.push({ sceneId: sid, hotspotId: hs.id, name: i18n.resolve(hs.name) });
      }
    }
    const unblockedPartIds = ['hair', 'neck', 'mouth', 'waist', 'thigh', 'foot'];
    const allPartIds = ['hair', 'neck', 'mouth', 'chest', 'nipple', 'waist', 'hips', 'vagina', 'anus', 'thigh', 'foot'];
    const slotIds = ['top', 'bottom', 'bra', 'panties'];
    const hasIntervene = this.isMysticTalentUnlocked('talent_intervene_action');
    const eligibleInterveneActions = Array.from(gameData.actionCards.values())
      .filter((card) => {
        if (Number(card.spawnWeight ?? 1) < 1) return false;
        if (Number(card.level ?? 1) > mysticLevel) return false;
        if (!this.isMysticActionTalentUnlocked(card)) return false;
        return true;
      })
      .sort((a, b) => Number(a.level ?? 1) - Number(b.level ?? 1));
    const hasAnyPlaceable =
      this.devOptionsEnabled ||
      (Array.isArray(run?.mysticItems?.bag) && run.mysticItems.bag.some((b) => Number(b?.[1] ?? 0) > 0)) ||
      this.getMysticShopSlots(run).length > 0;

    const pickOne = (arr) => (arr.length > 0 ? arr[Math.floor(rng() * arr.length) % arr.length] : null);
    const tiers = this.getMysticTaskTierConfigs(scope).filter((t) => mysticLevel >= t.minLevel);
    const candidates = [];

    for (const tCfg of tiers) {
      const decayWeight = (baseW) => baseW / (1 + Math.max(0, mysticLevel - tCfg.minLevel) * 0.12);
      const t = tCfg.tier;

      if (scope === 'daily') {
        const obsAnyMults = { 1: 3, 2: 5, 3: 7, 4: 9, 5: 12 };
        candidates.push({
          type: 'daily_observe_any',
          tier: t,
          reward: tCfg.reward,
          weight: decayWeight(10),
          build: () => ({
            goal: Math.max(1, Math.round(charCount * (obsAnyMults[t] || 3))),
            params: {},
            targetKey: 'any'
          })
        });

        const partMults = { 1: 0.5, 2: 0.8, 3: 1.0, 4: 1.3, 5: 1.6 };
        const partPool = t <= 2 ? unblockedPartIds : allPartIds;
        candidates.push({
          type: 'daily_observe_part',
          tier: t,
          reward: tCfg.reward,
          weight: decayWeight(9),
          build: () => {
            const pid = pickOne(partPool);
            if (!pid) return null;
            return {
              goal: Math.max(1, Math.round(charCount * (partMults[t] || 0.5))),
              params: { partId: pid },
              targetKey: pid
            };
          }
        });

        if (enabledChars.length > 0) {
          candidates.push({
            type: 'daily_observe_event',
            tier: t,
            reward: tCfg.reward,
            weight: decayWeight(8),
            build: () => {
              const ch = pickOne(enabledChars);
              if (!ch) return null;
              const st = StorageManager.getEffectiveStats(ch, run);
              const ew = deriveEventWeightsFromQuadrants(st);
              const validEvents = EVENT_IDS.filter((eid) => (ew[eid] || []).some((w) => w > 0));
              const ev = pickOne(validEvents);
              if (!ev) return null;
              return {
                goal: t >= 5 ? 2 : 1,
                params: { charId: ch.id, eventId: ev },
                targetKey: `${ch.id}:${ev}`
              };
            }
          });

          candidates.push({
            type: 'daily_vital_peek',
            tier: t,
            reward: tCfg.reward,
            weight: decayWeight(7),
            build: () => {
              const ch = pickOne(enabledChars);
              if (!ch) return null;
              return {
                goal: 1,
                params: { charId: ch.id },
                targetKey: ch.id
              };
            }
          });

          candidates.push({
            type: 'daily_costume_inspect',
            tier: t,
            reward: tCfg.reward,
            weight: decayWeight(7),
            build: () => {
              const ch = pickOne(enabledChars);
              const slot = pickOne(slotIds);
              if (!ch || !slot) return null;
              return {
                goal: 1,
                params: { charId: ch.id, slot },
                targetKey: `${ch.id}:${slot}`
              };
            }
          });
        }

        if (enabledHotspots.length > 0) {
          candidates.push({
            type: 'daily_inspect_hotspot',
            tier: t,
            reward: tCfg.reward,
            weight: decayWeight(8),
            build: () => {
              const hs = pickOne(enabledHotspots);
              if (!hs) return null;
              return {
                goal: 1,
                params: { hotspotId: hs.hotspotId },
                targetKey: hs.hotspotId
              };
            }
          });
        }

        if (hasIntervene && mysticLevel >= 3 && enabledChars.length > 0) {
          candidates.push({
            type: 'daily_intervene_char',
            tier: t,
            reward: tCfg.reward,
            weight: decayWeight(9),
            build: () => {
              const ch = pickOne(enabledChars);
              if (!ch) return null;
              return {
                goal: t >= 4 ? 3 : t >= 3 ? 2 : 1,
                params: { charId: ch.id },
                targetKey: ch.id
              };
            }
          });

          const tierQuantiles = { 1: [0, 0.3], 2: [0, 0.5], 3: [0.2, 0.75], 4: [0.45, 0.95], 5: [0.6, 1.0] };
          const [qStart, qEnd] = tierQuantiles[t] || [0, 1];
          const totalActs = eligibleInterveneActions.length;
          const startIdx = Math.floor(totalActs * qStart);
          const endIdx = Math.max(startIdx + 1, Math.ceil(totalActs * qEnd));
          const slicedPool = totalActs > 0 ? eligibleInterveneActions.slice(startIdx, endIdx) : [];
          const actPool = slicedPool.length > 0 ? slicedPool : eligibleInterveneActions;
          if (actPool.length > 0) {
            candidates.push({
              type: 'daily_intervene_action',
              tier: t,
              reward: tCfg.reward,
              weight: decayWeight(10),
              build: () => {
                const act = pickOne(actPool);
                if (!act) return null;
                return {
                  goal: 1,
                  params: { actionId: act.id },
                  targetKey: act.id
                };
              }
            });
          }
        }
      } else {
        if (enabledChars.length >= 2) {
          candidates.push({
            type: 'weekly_witness_gathering',
            tier: t,
            reward: tCfg.reward,
            weight: decayWeight(9),
            build: () => ({
              goal: t * 2,
              params: {},
              targetKey: 'gathering'
            })
          });
        }

        if (enabledHotspots.length > 0 && hasAnyPlaceable) {
          candidates.push({
            type: 'weekly_place_item_hotspot',
            tier: t,
            reward: tCfg.reward,
            weight: decayWeight(9),
            build: () => {
              const hs = pickOne(enabledHotspots);
              if (!hs) return null;
              return {
                goal: 1,
                params: { hotspotId: hs.hotspotId },
                targetKey: hs.hotspotId
              };
            }
          });

          candidates.push({
            type: 'weekly_decor_architect',
            tier: t,
            reward: tCfg.reward,
            weight: decayWeight(8),
            build: () => ({
              goal: t * 2,
              params: {},
              targetKey: 'decor'
            })
          });
        }

        candidates.push({
          type: 'weekly_toy_voyeur',
          tier: t,
          reward: tCfg.reward,
          weight: decayWeight(8),
          build: () => ({
            goal: t,
            params: {},
            targetKey: 'toy'
          })
        });

        candidates.push({
          type: 'weekly_unintervened_lewd',
          tier: t,
          reward: tCfg.reward,
          weight: decayWeight(8),
          build: () => ({
            goal: t,
            params: {},
            targetKey: 'unintervened_lewd'
          })
        });

        if (t >= 2 && enabledChars.length >= 2) {
          candidates.push({
            type: 'weekly_public_lewd',
            tier: t,
            reward: tCfg.reward,
            weight: decayWeight(9),
            build: () => ({
              goal: Math.max(1, t - 1),
              params: {},
              targetKey: 'public_lewd'
            })
          });
        }

        if (t >= 2) {
          candidates.push({
            type: 'weekly_strip_show',
            tier: t,
            reward: tCfg.reward,
            weight: decayWeight(8),
            build: () => {
              const limit = t >= 5 ? 0 : 1;
              return {
                goal: 1,
                params: { limit },
                targetKey: String(limit)
              };
            }
          });

          if (hasIntervene && mysticLevel >= 3) {
            candidates.push({
              type: 'weekly_climax_conductor',
              tier: t,
              reward: tCfg.reward,
              weight: decayWeight(9),
              build: () => ({
                goal: t >= 5 ? 8 : t >= 4 ? 5 : t,
                params: {},
                targetKey: 'climax'
              })
            });
          }
        }

        if (t >= 4) {
          candidates.push({
            type: 'weekly_outdoor_exposure',
            tier: t,
            reward: tCfg.reward,
            weight: decayWeight(9),
            build: () => ({
              goal: t >= 5 ? 4 : 2,
              params: {},
              targetKey: 'outdoor'
            })
          });
        }

        const maxShopRarity = this.getMysticUnlockedMaxShopRarity();
        if (maxShopRarity >= 0) {
          const minR = t >= 3 && maxShopRarity >= 1 ? 1 : 0;
          const rarityPool = [];
          for (let r = minR; r <= maxShopRarity; r++) rarityPool.push(r);
          if (rarityPool.length > 0) {
            candidates.push({
              type: 'weekly_shop_collector',
              tier: t,
              reward: tCfg.reward,
              weight: decayWeight(8),
              build: () => {
                const r = pickOne(rarityPool);
                if (r === null) return null;
                return {
                  goal: t >= 4 ? 3 : t >= 2 ? 2 : 1,
                  params: { rarity: r },
                  targetKey: String(r)
                };
              }
            });
          }
        }
      }
    }
    return candidates;
  }

  ensureMysticTasksUpToDate(run = this.activeRun) {
    if (!run) return;
    if (!run.mysticTasks || typeof run.mysticTasks !== 'object') {
      run.mysticTasks = { daily: [], weekly: [], dailyCycle: -1, weeklyCycle: -1, gatheringSeenKeys: [], outdoorSeenKeys: [] };
    }
    const day = Math.max(1, Number(run.day ?? 1));
    const phase = Math.min(6, Math.max(1, Number(run.phase ?? 1)));
    const totalPhases = (day - 1) * 6 + (phase - 1);
    const dailyCycle = Math.floor(totalPhases / 6);
    const weeklyCycle = Math.floor(totalPhases / 42);
    const runSeed = Number(run.runSeed ?? 1) >>> 0;
    const mysticLevel = this.getMysticLevel();

    const rollFiveTasks = (scope, cycleId) => {
      const rng = createSeededRng(hashSeed(runSeed, `mystic_tasks_${scope}`, cycleId));
      const candidates = this.buildMysticTaskCandidatesForScope(run, scope, mysticLevel, rng);
      const picked = [];
      const seenKeys = new Set();
      const remaining = [...candidates];
      let safety = 0;
      while (picked.length < 5 && remaining.length > 0 && safety < 80) {
        safety += 1;
        const totalW = remaining.reduce((s, c) => s + Math.max(0.01, c.weight), 0);
        let roll = rng() * totalW;
        let idx = remaining.length - 1;
        for (let i = 0; i < remaining.length; i++) {
          roll -= Math.max(0.01, remaining[i].weight);
          if (roll <= 0) {
            idx = i;
            break;
          }
        }
        const cand = remaining[idx];
        const built = cand.build();
        if (!built) {
          remaining.splice(idx, 1);
          continue;
        }
        const dedupeKey = `${cand.type}::${built.targetKey}`;
        if (seenKeys.has(dedupeKey)) {
          remaining.splice(idx, 1);
          continue;
        }
        seenKeys.add(dedupeKey);
        picked.push({
          id: `${scope}_${cycleId}_${picked.length}_${cand.type}`,
          type: cand.type,
          tier: cand.tier,
          reward: cand.reward,
          goal: built.goal,
          progress: 0,
          completed: false,
          params: built.params
        });
      }
      return picked;
    };

    let changed = false;
    if (run.mysticTasks.dailyCycle !== dailyCycle || !Array.isArray(run.mysticTasks.daily) || run.mysticTasks.daily.length === 0) {
      run.mysticTasks.dailyCycle = dailyCycle;
      run.mysticTasks.daily = rollFiveTasks('daily', dailyCycle);
      changed = true;
    }
    if (run.mysticTasks.weeklyCycle !== weeklyCycle || !Array.isArray(run.mysticTasks.weekly) || run.mysticTasks.weekly.length === 0) {
      run.mysticTasks.weeklyCycle = weeklyCycle;
      run.mysticTasks.weekly = rollFiveTasks('weekly', weeklyCycle);
      run.mysticTasks.gatheringSeenKeys = [];
      run.mysticTasks.outdoorSeenKeys = [];
      changed = true;
    }
    if (changed) {
      StorageManager.saveActiveRun(run);
    }
  }

  formatMysticTaskText(task) {
    const p = task.params || {};
    const charDef = p.charId ? gameData.characters.get(p.charId) : null;
    const charName = charDef ? i18n.resolve(charDef.name) : p.charId || '';
    const partName = p.partId ? i18n.getBodyPartName(p.partId, false) : '';
    const eventName = p.eventId ? i18n.t(`editable_terms.events.${p.eventId}`) : '';
    const slotNames = {
      top: i18n.t('char_panel.slot_top'),
      bottom: i18n.t('char_panel.slot_bottom'),
      bra: i18n.t('char_panel.slot_bra'),
      panties: i18n.t('char_panel.slot_panties')
    };
    const slotName = p.slot ? slotNames[p.slot] || p.slot : '';
    const actionDef = p.actionId ? gameData.actionCards.get(p.actionId) : null;
    const actionName = actionDef ? i18n.resolve(actionDef.name) : p.actionId || '';
    let hotspotName = '';
    if (p.hotspotId) {
      for (const sc of gameData.scenes.values()) {
        const hs = (sc.hotspots || []).find((h) => h.id === p.hotspotId);
        if (hs) {
          hotspotName = i18n.resolve(hs.name);
          break;
        }
      }
    }

    const vars = {
      goal: task.goal,
      char: charName,
      part: partName,
      event: eventName,
      hotspot: hotspotName || p.hotspotName || p.hotspotId || '',
      slot: slotName,
      action: actionName,
      limit: p.limit ?? 1,
      rarity: p.rarity !== undefined ? i18n.t(`mystic.rarity_${p.rarity}`) : ''
    };
    return {
      title: i18n.t(`mystic.task_${task.type}_title`),
      desc: i18n.t(`mystic.task_${task.type}_desc`, vars)
    };
  }

  advanceMysticTasks(matcher, run = this.activeRun) {
    if (!run) return;
    this.ensureMysticTasksUpToDate(run);
    const lists = [...(run.mysticTasks?.daily || []), ...(run.mysticTasks?.weekly || [])];
    let anyChanged = false;
    for (const task of lists) {
      if (!task || task.completed) continue;
      const deltaRaw = matcher(task);
      const inc = typeof deltaRaw === 'number' ? deltaRaw : deltaRaw ? 1 : 0;
      if (inc <= 0) continue;
      const nextProg = Math.min(task.goal, Number(task.progress ?? 0) + inc);
      if (nextProg !== task.progress) {
        task.progress = nextProg;
        anyChanged = true;
      }
      if (task.progress >= task.goal && !task.completed) {
        task.completed = true;
        anyChanged = true;
        const reward = this.getMysticTaskEffectiveReward(task);
        run.mysticPoints = this.getMysticPoints() + reward;
        const { title } = this.formatMysticTaskText(task);
        soundFX.playUnlock();
        this.showToast(i18n.t('mystic.task_completed_toast', { title, reward }));
      }
    }
    if (anyChanged) {
      const dailyList = Array.isArray(run.mysticTasks?.daily) ? run.mysticTasks.daily : [];
      if (dailyList.length > 0 && dailyList.every((t) => t?.completed)) {
        this.unlockAchievement('ach_daily_tasks_all');
      }
      const weeklyList = Array.isArray(run.mysticTasks?.weekly) ? run.mysticTasks.weekly : [];
      if (weeklyList.length > 0 && weeklyList.every((t) => t?.completed)) {
        this.unlockAchievement('ach_weekly_tasks_all');
      }
      StorageManager.saveActiveRun(run);
      this.refreshTaskTargetMarkers(run);
      if (this.viewingMystic && this.mysticPrimaryTab === 'tasks') {
        this.renderMysticPowerPanel();
      }
    }
  }

  /**
   * 依優先度（任務 > 未接觸 > 新部位）即時同步畫面上的任務目標與未接觸標記，不打斷日誌與動畫
   * @param {any} [run]
   */
  refreshTaskTargetMarkers(run = this.activeRun) {
    if (!run) return;
    this.renderMapCharLocator(run);
    this.syncSandboxActionDeckButtons();

    const hotspotLayer = document.getElementById('sandbox-hotspot-layer');
    if (!hotspotLayer) return;

    if (this.selectedStageCharId && !this.viewingMap) {
      const charDef = gameData.characters.get(this.selectedStageCharId);
      if (charDef) {
        const flags = this.getCharTaskTargetFlags(run, charDef);
        hotspotLayer.querySelectorAll('.char-part-btn[data-partid]').forEach((el) => {
          const pid = /** @type {HTMLElement} */ (el).dataset.partid || '';
          el.classList.toggle('is-task-target', flags.partIds.has(pid));
        });
        hotspotLayer.querySelectorAll('.costume-slot-btn[data-slot]').forEach((el) => {
          const slot = /** @type {HTMLElement} */ (el).dataset.slot || '';
          const hasItem = Boolean(/** @type {HTMLElement} */(el).dataset.itemid);
          el.classList.toggle('is-task-target', hasItem && flags.costumeSlots.has(slot));
        });
        hotspotLayer.querySelector('#btn-char-vital-orb')?.classList.toggle('is-task-target', flags.hasVitalTask);
      }
    } else if (!this.viewingMap) {
      hotspotLayer.querySelectorAll('.char-stage-card[data-charid]').forEach((el) => {
        const cid = /** @type {HTMLElement} */ (el).dataset.charid;
        const c = cid ? gameData.characters.get(cid) : null;
        if (!c) return;
        const hasTask = this.getCharTaskTargetFlags(run, c).hasAnyCharHighlight;
        const uncontacted = this.isCharUncontactedInPhase(run, c.id);
        el.classList.toggle('is-uncontacted', !hasTask && uncontacted);
        el.querySelector('.char-stage-bang')?.remove();
        if (hasTask) {
          const badge = document.createElement('span');
          badge.className = 'task-target-badge char-stage-bang';
          badge.setAttribute('aria-hidden', 'true');
          el.prepend(badge);
        } else if (uncontacted) {
          const bang = document.createElement('span');
          bang.className = 'uncontacted-bang char-stage-bang';
          bang.setAttribute('aria-hidden', 'true');
          bang.textContent = '!';
          el.prepend(bang);
        }
      });
    }
  }

  renderMysticTasksTab(bodyEl, activeSub) {
    const run = this.activeRun;
    if (!run) return;
    this.ensureMysticTasksUpToDate(run);
    const scope = activeSub === 'weekly' ? 'weekly' : 'daily';
    const tasks = Array.isArray(run.mysticTasks?.[scope]) ? run.mysticTasks[scope] : [];
    const day = Math.max(1, Number(run.day ?? 1));
    const phase = Math.min(6, Math.max(1, Number(run.phase ?? 1)));
    const totalPhases = (day - 1) * 6 + (phase - 1);
    const cycleLen = scope === 'weekly' ? 42 : 6;
    const remPhases = cycleLen - (totalPhases % cycleLen);
    const doneCount = tasks.filter((t) => t.completed).length;
    const totalCount = Math.max(1, tasks.length);
    const totalPct = Math.min(100, Math.round((doneCount / totalCount) * 100));
    const allDone = tasks.length > 0 && doneCount >= tasks.length;

    const hintEl = document.createElement('div');
    hintEl.className = `mystic-task-summary ${allDone ? 'is-all-done' : ''}`;

    const summaryFill = document.createElement('div');
    summaryFill.className = 'mystic-task-summary-fill';
    summaryFill.style.width = `${totalPct}%`;

    const summaryText = document.createElement('div');
    summaryText.className = 'mystic-task-summary-text';
    summaryText.textContent = i18n.t('mystic.task_refresh_hint', {
      phases: remPhases,
      done: doneCount,
      total: tasks.length
    });

    hintEl.append(summaryFill, summaryText);

    const listEl = document.createElement('div');
    listEl.className = 'mystic-talent-list';

    for (let tIdx = 0; tIdx < tasks.length; tIdx += 1) {
      const task = tasks[tIdx];
      const { title, desc } = this.formatMysticTaskText(task);
      const pct = Math.min(100, Math.round((Math.min(task.goal, task.progress || 0) / Math.max(1, task.goal)) * 100));

      const card = document.createElement('div');
      card.className = `mystic-talent-card ${task.completed ? 'is-unlocked' : ''}`;
      card.dataset.tutorialTask = `${activeSub === 'weekly' ? 'weekly' : 'daily'}_${tIdx + 1}`;

      const left = document.createElement('div');
      left.className = 'mystic-talent-left';

      const nameEl = document.createElement('div');
      nameEl.className = 'mystic-talent-name';
      nameEl.textContent = `${title} [T${task.tier}]`;

      const descEl = document.createElement('div');
      descEl.className = 'mystic-talent-desc';
      descEl.textContent = desc;

      const progRow = document.createElement('div');
      progRow.className = 'mystic-task-progress-row';

      const bar = document.createElement('div');
      bar.className = 'mystic-task-bar';
      const fill = document.createElement('div');
      fill.className = 'mystic-task-bar-fill';
      fill.style.width = `${pct}%`;
      bar.appendChild(fill);

      const progText = document.createElement('span');
      progText.className = 'mystic-task-progress-text';
      progText.textContent = `${Math.min(task.goal, task.progress || 0)} / ${task.goal}`;

      progRow.append(bar, progText);
      left.append(nameEl, descEl, progRow);

      const right = document.createElement('div');
      right.className = 'mystic-talent-right mystic-task-right';

      const rewardEl = document.createElement('div');
      rewardEl.className = 'mystic-task-reward';
      rewardEl.append(this.createIntervenePointSvg(14));
      const rSpan = document.createElement('span');
      rSpan.textContent = `+${this.getMysticTaskEffectiveReward(task)}`;
      rewardEl.appendChild(rSpan);

      const statusEl = document.createElement('div');
      statusEl.className = `mystic-task-status ${task.completed ? 'is-done' : ''}`;
      statusEl.textContent = task.completed ? i18n.t('mystic.task_completed') : i18n.t('mystic.task_in_progress');

      right.append(rewardEl, statusEl);
      card.append(left, right);
      listEl.appendChild(card);
    }

    bodyEl.replaceChildren(hintEl, listEl);
  }

  getActiveMysticTasks(run = this.activeRun) {
    if (!run) return [];
    this.ensureMysticTasksUpToDate(run);
    return [...(run.mysticTasks?.daily || []), ...(run.mysticTasks?.weekly || [])].filter((t) => t && !t.completed);
  }

  getCharTaskTargetFlags(run, charDef) {
    const flags = {
      hasVitalTask: false,
      partIds: new Set(),
      costumeSlots: new Set(),
      hasInterveneButtonTask: false,
      hasAnyCharHighlight: false
    };
    if (!run || !charDef) return flags;
    const tasks = this.getActiveMysticTasks(run);
    if (tasks.length === 0) return flags;

    const cid = charDef.id;
    const st = StorageManager.getEffectiveStats(charDef, run);
    const equipped = this.getEffectiveEquippedCostumes(st);
    const nextCard = st.nextActionId ? gameData.actionCards.get(st.nextActionId) : null;
    const hasObserveActionTask = Boolean(
      nextCard && this.isActionTaskTarget(run, charDef, nextCard, { isIntervene: false })
    );
    const charActionLv = Math.max(1, Number(st.actionLevel ?? 1));
    const handIds = Array.isArray(run.mysticInterveneHandByChar?.[cid]?.ids)
      ? run.mysticInterveneHandByChar[cid].ids
      : null;

    for (const t of tasks) {
      if (t.type === 'daily_vital_peek' && t.params?.charId === cid) {
        flags.hasVitalTask = true;
      } else if (t.type === 'daily_observe_part' && t.params?.partId) {
        flags.partIds.add(t.params.partId);
      } else if (t.type === 'daily_costume_inspect' && t.params?.charId === cid && t.params?.slot && equipped[t.params.slot]) {
        flags.costumeSlots.add(t.params.slot);
      } else if (t.type === 'daily_intervene_char' && t.params?.charId === cid) {
        flags.hasInterveneButtonTask = true;
      } else if (t.type === 'daily_intervene_action' && t.params?.actionId) {
        const actCard = gameData.actionCards.get(t.params.actionId);
        const lvOk = this.devOptionsEnabled || this.getMysticLevel() >= Number(actCard?.level ?? 1);
        if (actCard && lvOk && (!handIds || handIds.some((hid) => this.isActionOrAncestorOf(hid, actCard.id)))) {
          flags.hasInterveneButtonTask = true;
        }
      }
    }
    flags.hasAnyCharHighlight =
      flags.hasVitalTask || flags.hasInterveneButtonTask || flags.costumeSlots.size > 0 || hasObserveActionTask;
    return flags;
  }

  isActionOrAncestorOf(candidateId, targetId) {
    if (!candidateId || !targetId) return false;
    if (candidateId === targetId) return true;
    const queue = [targetId];
    const visited = new Set([targetId]);
    while (queue.length > 0) {
      const curId = queue.shift();
      const card = gameData.actionCards.get(curId);
      const parents = Array.isArray(card?.parentActions) ? card.parentActions : [];
      for (const pid of parents) {
        if (!pid || pid === 'root') continue;
        if (pid === candidateId) return true;
        if (!visited.has(pid)) {
          visited.add(pid);
          queue.push(pid);
        }
      }
    }
    return false;
  }

  isMysticInterveneActionTaskCard(run, cardId) {
    if (!run || !cardId) return false;
    const tasks = this.getActiveMysticTasks(run);
    for (const t of tasks) {
      if (t.type === 'daily_intervene_action' && t.params?.actionId && this.isActionOrAncestorOf(cardId, t.params.actionId)) {
        return true;
      }
    }
    return false;
  }

  isActionTaskTarget(run, charDef, card, { isIntervene = false } = {}) {
    if (!run || !charDef || !card) return false;
    const tasks = this.getActiveMysticTasks(run);
    if (tasks.length === 0) return false;
    const actType = normalizeActionCategory(card.actionType || card.category);
    const kws = Array.isArray(card.keywords) ? card.keywords : [];
    const isIntervenedInPhase =
      Array.isArray(run.intervenedCharsInPhase) && run.intervenedCharsInPhase.includes(charDef.id);
    const isLewdAct = actType === 'lewd' || kws.includes('lewd');
    const isLewdOrMystic = isLewdAct || actType === 'mystic';
    const isToyAct = kws.includes('toy') || kws.includes('masturbation_insert');
    const isClimaxAct = kws.includes('climax_state');

    let sceneCharCnt = 1;
    const st = StorageManager.getEffectiveStats(charDef, run);
    const curSid = this.getCharacterCurrentSceneId(charDef, st, run);
    if (curSid) {
      sceneCharCnt = (run.enabledCharIds || []).filter((id) => {
        const ch = gameData.characters.get(id);
        return ch && this.getCharacterCurrentSceneId(ch, StorageManager.getEffectiveStats(ch, run), run) === curSid;
      }).length;
    }

    for (const t of tasks) {
      if (isIntervene) {
        if (t.type === 'daily_intervene_char' && t.params?.charId === charDef.id) return true;
        if (t.type === 'daily_intervene_action' && t.params?.actionId && this.isActionOrAncestorOf(card.id, t.params.actionId)) return true;
        if (t.type === 'weekly_toy_voyeur' && isToyAct) return true;
        if (t.type === 'weekly_public_lewd' && sceneCharCnt >= 2 && isLewdOrMystic) return true;
        if (t.type === 'weekly_climax_conductor' && isClimaxAct) return true;
      } else {
        if (isIntervenedInPhase && t.type === 'daily_intervene_action' && t.params?.actionId && this.isActionOrAncestorOf(card.id, t.params.actionId)) {
          return true;
        }
        if (!isIntervenedInPhase) {
          if (
            t.type === 'daily_observe_event' &&
            t.params?.charId === charDef.id &&
            (actType === t.params?.eventId || kws.includes(t.params?.eventId))
          ) {
            return true;
          }
          if (t.type === 'weekly_unintervened_lewd' && isLewdAct) return true;
        }
        if (t.type === 'weekly_toy_voyeur' && isToyAct) return true;
        if (t.type === 'weekly_public_lewd' && sceneCharCnt >= 2 && isLewdAct) return true;
      }
    }
    return false;
  }

  /**
   * 取得背包內可用之擺設／玩具清單（開發者模式顯示全部且數量皆為 1）
   * @returns {Array<{ item: any, count: number }>}
   */
  getMysticBagItems() {
    if (this.devOptionsEnabled) {
      return Array.from(gameData.itemCards.values())
        .filter((it) => it && (it.itemType === 'decor' || it.itemType === 'toy'))
        .map((item) => ({ item, count: 1 }));
    }
    const bag = /** @type {any} */ (this.activeRun)?.mysticItems?.bag;
    if (!Array.isArray(bag)) return [];
    /** @type {Array<{ item: any, count: number }>} */
    const out = [];
    for (const entry of bag) {
      const id = Array.isArray(entry) ? String(entry[0] || '') : String(entry?.id || '');
      const count = Array.isArray(entry) ? Number(entry[1] ?? 0) : Number(entry?.count ?? 0);
      if (!id || count <= 0) continue;
      const item = gameData.itemCards.get(id);
      if (item && (item.itemType === 'decor' || item.itemType === 'toy')) {
        out.push({ item, count: Math.round(count) });
      }
    }
    return out;
  }

  /**
   * 渲染神秘力量 > 道具 > 背包
   * @param {HTMLElement} bodyEl
   */
  renderMysticBagTab(bodyEl) {
    const entries = this.getMysticBagItems();
    const nodes = [];
    if (this.devOptionsEnabled) {
      const hint = document.createElement('div');
      hint.className = 'mystic-bag-hint';
      hint.textContent = i18n.t('mystic.bag_dev_hint');
      nodes.push(hint);
    }
    if (entries.length === 0) {
      const box = document.createElement('div');
      box.className = 'mystic-placeholder-box';
      box.textContent = i18n.t('mystic.bag_empty');
      nodes.push(box);
      bodyEl.replaceChildren(...nodes);
      return;
    }

    const listEl = document.createElement('div');
    listEl.className = 'mystic-talent-list';
    for (const { item, count } of entries) {
      const card = document.createElement('div');
      card.className = 'mystic-talent-card';

      const left = document.createElement('div');
      left.className = 'mystic-talent-left';

      const rarityLv = Math.min(3, Math.max(0, Math.round(Number(item.rarity ?? 0))));
      const rarityLabel = i18n.t(`mystic.rarity_${rarityLv}`);
      const typeLabel =
        item.itemType === 'decor'
          ? `${i18n.t('mystic.item_type_decor')} · ${i18n.t(item.scope === 'scene' ? 'mystic.scope_scene' : 'mystic.scope_hotspot')}`
          : i18n.t('mystic.item_type_toy');

      const nameRow = document.createElement('div');
      nameRow.className = 'mystic-shop-name-row';

      const favBtn = document.createElement('button');
      favBtn.type = 'button';
      const isFav = this.isMysticShopFavorite(item.id);
      favBtn.className = `mystic-fav-btn ${isFav ? 'is-fav' : ''}`;
      favBtn.dataset.favItemid = item.id;
      favBtn.textContent = isFav ? '★' : '☆';
      favBtn.setAttribute('aria-label', i18n.t('mystic.shop_fav_aria'));
      favBtn.setAttribute('aria-pressed', isFav ? 'true' : 'false');
      favBtn.addEventListener('click', () => {
        soundFX.playClick();
        const nextFav = this.toggleMysticShopFavorite(item.id);
        listEl.querySelectorAll('.mystic-fav-btn').forEach((el) => {
          const btnEl = /** @type {HTMLButtonElement} */ (el);
          if (btnEl.dataset.favItemid !== item.id) return;
          btnEl.classList.toggle('is-fav', nextFav);
          btnEl.textContent = nextFav ? '★' : '☆';
          btnEl.setAttribute('aria-pressed', nextFav ? 'true' : 'false');
        });
      });

      const nameEl = document.createElement('div');
      nameEl.className = 'mystic-talent-name';
      nameEl.textContent = `${i18n.resolve(item.name)} [${rarityLabel} · ${typeLabel}]`;

      nameRow.append(favBtn, nameEl);

      const descEl = document.createElement('div');
      descEl.className = 'mystic-talent-desc';
      descEl.textContent = i18n.resolve(item.description);

      left.append(nameRow, descEl);

      const right = document.createElement('div');
      right.className = 'mystic-talent-right mystic-task-right';
      const qtyEl = document.createElement('div');
      qtyEl.className = 'mystic-bag-qty';
      qtyEl.textContent = i18n.t('mystic.bag_qty', { count });
      right.append(qtyEl);

      card.append(left, right);
      listEl.appendChild(card);
    }
    nodes.push(listEl);
    bodyEl.replaceChildren(...nodes);
  }

  /**
   * 確定性推導當前階段商店 7 個格位商品與剩餘階段數（不重複上架、依 runSeed 與總階段數計算）
   * @param {any} run
   */
  getMysticShopSlots(run) {
    const shopItem = this.tutorial.isActive() ? gameData.itemCards.get(TUTORIAL_FIXED.shopItemId) : null;
    const placeables = Array.from(gameData.itemCards.values()).filter(
      (it) => it && (it.itemType === 'decor' || it.itemType === 'toy')
    );
    if (placeables.length === 0) return [];

    const runSeed = Number(run?.runSeed ?? 1) >>> 0;
    const day = Math.max(1, Number(run?.day ?? 1));
    const phase = Math.min(6, Math.max(1, Number(run?.phase ?? 1)));
    const totalPhases = (day - 1) * 6 + (phase - 1);
    const maxRarity = this.getMysticUnlockedMaxShopRarity();
    const eligiblePlaceables = placeables.filter(
      (it) => Math.min(3, Math.max(0, Math.round(Number(it.rarity ?? 0)))) <= maxRarity
    );
    if (eligiblePlaceables.length === 0) return [];
    const unlockPhases = run?.mysticItems?.rarityUnlockPhases && typeof run.mysticItems.rarityUnlockPhases === 'object'
      ? run.mysticItems.rarityUnlockPhases
      : {};
    const getRarityUnlockAt = (r) => {
      if (r <= 0 || this.devOptionsEnabled) return 0;
      const raw = unlockPhases[String(r)];
      return raw !== undefined && Number.isFinite(Number(raw)) ? Math.max(0, Number(raw)) : 0;
    };

    const rarityWeights = { 0: 45, 1: 35, 2: 15, 3: 5 };
    const rarityDurations = { 0: 12, 1: 6, 2: 4, 3: 2 };
    const slotCount = 5;
    const slots = Array.from({ length: slotCount }, (_, i) => ({
      slotIndex: i,
      cycleId: 0,
      item: /** @type {any} */ (null),
      duration: 12,
      expiresAt: 0
    }));

    let t = 0;
    while (true) {
      for (let s = 0; s < slotCount; s++) {
        if (slots[s].expiresAt > t) continue;
        const countById = new Map();
        for (let idx = 0; idx < slotCount; idx++) {
          if (idx === s) continue;
          const other = slots[idx];
          if (other.item && other.expiresAt > t) {
            countById.set(other.item.id, (countById.get(other.item.id) || 0) + 1);
          }
        }
        const tEligible = eligiblePlaceables.filter((it) => {
          const r = Math.min(3, Math.max(0, Math.round(Number(it.rarity ?? 0))));
          return t >= getRarityUnlockAt(r);
        });
        const activePool = tEligible.length > 0 ? tEligible : eligiblePlaceables;
        const byRarityCount = { 0: 0, 1: 0, 2: 0, 3: 0 };
        for (const it of activePool) {
          const r = Math.min(3, Math.max(0, Math.round(Number(it.rarity ?? 0))));
          byRarityCount[r] += 1;
        }
        const candidates = activePool.map((it) => {
          const r = Math.min(3, Math.max(0, Math.round(Number(it.rarity ?? 0))));
          const dupCount = countById.get(it.id) || 0;
          const w = (rarityWeights[r] / Math.max(1, byRarityCount[r])) * Math.pow(0.5, dupCount);
          return { item: it, r, w };
        });
        const totalW = candidates.reduce((acc, c) => acc + c.w, 0);
        if (totalW <= 0) continue;

        const seed = (runSeed ^ Math.imul(t + 1, 2246822519) ^ Math.imul(s + 1, 3266489917)) >>> 0;
        const rng = createSeededRng(seed);
        let roll = rng() * totalW;
        let chosen = candidates[candidates.length - 1];
        for (const c of candidates) {
          roll -= c.w;
          if (roll <= 0) {
            chosen = c;
            break;
          }
        }
        const picked = chosen.item;
        const dur = rarityDurations[chosen.r] || 6;
        slots[s] = {
          slotIndex: s,
          cycleId: t,
          item: picked,
          duration: dur,
          expiresAt: t + dur
        };
      }
      const nextT = Math.min(...slots.map((sl) => sl.expiresAt));
      if (nextT > totalPhases) break;
      t = nextT;
    }

    const purchasedSet = new Set(Array.isArray(run?.mysticItems?.shopPurchased) ? run.mysticItems.shopPurchased : []);
    if (this.tutorial.isActive() && shopItem && slots.length > 0) {
      slots[0] = {
        slotIndex: 0,
        cycleId: 0,
        item: shopItem,
        duration: 12,
        expiresAt: 12
      };
    }
    return slots
      .filter((sl) => sl.item)
      .map((sl) => {
        const purchaseKey = `${sl.slotIndex}::${sl.cycleId}`;
        return {
          ...sl,
          purchaseKey,
          remainingPhases: Math.max(1, sl.expiresAt - totalPhases),
          purchased: purchasedSet.has(purchaseKey)
        };
      });
  }

  isMysticShopFavorite(itemId) {
    const favs = /** @type {any} */ (this.activeRun)?.mysticItems?.favorites;
    return Array.isArray(favs) && favs.includes(itemId);
  }

  toggleMysticShopFavorite(itemId) {
    const run = /** @type {any} */ (this.activeRun);
    if (!run || !itemId) return false;
    if (!run.mysticItems || typeof run.mysticItems !== 'object') {
      run.mysticItems = { bag: [], shopPurchased: [], favorites: [] };
    }
    if (!Array.isArray(run.mysticItems.favorites)) {
      run.mysticItems.favorites = [];
    }
    const idx = run.mysticItems.favorites.indexOf(itemId);
    let nextState = false;
    if (idx >= 0) {
      run.mysticItems.favorites.splice(idx, 1);
    } else {
      run.mysticItems.favorites.push(itemId);
      nextState = true;
    }
    StorageManager.saveActiveRun(run);
    return nextState;
  }

  /**
   * 進入新階段時檢查收藏商品上架／即將下架通知
   * - 同階段若原本架上已有同款收藏品，不再次提醒上架
   * - 若即將下架的收藏品於同階段有新上架同款，則上架與下架皆不提醒
   * @param {any} run
   */
  notifyMysticShopFavoritesForPhase(run) {
    const favs = Array.isArray(run?.mysticItems?.favorites) ? run.mysticItems.favorites : [];
    if (favs.length === 0) return;

    const day = Math.max(1, Number(run?.day ?? 1));
    const phase = Math.min(6, Math.max(1, Number(run?.phase ?? 1)));
    const totalPhases = (day - 1) * 6 + (phase - 1);
    const slots = this.getMysticShopSlots(run);

    const byItemId = new Map();
    for (const sl of slots) {
      const id = sl?.item?.id;
      if (!id) continue;
      if (!byItemId.has(id)) byItemId.set(id, []);
      byItemId.get(id).push(sl);
    }

    for (const favId of favs) {
      const itemSlots = byItemId.get(favId);
      if (!itemSlots || itemSlots.length === 0) continue;

      const hasNewThisPhase = itemSlots.some((sl) => sl.cycleId === totalPhases);
      const hasExistingEarlier = itemSlots.some((sl) => sl.cycleId < totalPhases);
      const hasExpiringUnpurchased = itemSlots.some((sl) => sl.remainingPhases === 1 && !sl.purchased);
      const itemName = i18n.resolve(itemSlots[0].item.name);

      if (hasNewThisPhase && !hasExistingEarlier) {
        this.showToast(i18n.t('mystic.shop_fav_restocked_toast', { item: itemName }));
      } else if (hasExpiringUnpurchased && !hasNewThisPhase) {
        this.showToast(i18n.t('mystic.shop_fav_expiring_toast', { item: itemName }));
      }
    }
  }

  getMysticShopRebateConfig(rarityLv) {
    const table = {
      0: { pct: 10, phases: 24 },
      1: { pct: 20, phases: 18 },
      2: { pct: 30, phases: 12 },
      3: { pct: 40, phases: 6 }
    };
    const key = Math.min(3, Math.max(0, Math.round(Number(rarityLv ?? 0))));
    return table[key] || table[0];
  }

  getMysticShopRebateState(run = this.activeRun) {
    if (!run) return { spent: 0, discountPct: 0, remainingPhases: 0, totalPhases: 0 };
    if (!run.mysticItems || typeof run.mysticItems !== 'object') {
      run.mysticItems = { bag: [], shopPurchased: [], favorites: [] };
    }
    if (!run.mysticItems.rebate || typeof run.mysticItems.rebate !== 'object') {
      run.mysticItems.rebate = { spent: 0, discountPct: 0, remainingPhases: 0, totalPhases: 0 };
    }
    return run.mysticItems.rebate;
  }

  getMysticShopEffectiveDiscountPct(rebate = this.getMysticShopRebateState(this.activeRun)) {
    if (!rebate || Number(rebate.remainingPhases ?? 0) <= 0 || Number(rebate.discountPct ?? 0) <= 0) {
      return 0;
    }
    return Math.min(90, Math.round(Number(rebate.discountPct)) + this.getAchievementLimitedDiscountBonusPct());
  }

  getMysticShopEffectivePrice(basePrice, run = this.activeRun) {
    const raw = Math.max(1, Math.round(Number(basePrice ?? 1)));
    const rebate = this.getMysticShopRebateState(run);
    const effectivePct = this.getMysticShopEffectiveDiscountPct(rebate);
    if (effectivePct <= 0) {
      return raw;
    }
    return Math.max(1, Math.floor(raw * (1 - effectivePct / 100)));
  }

  recordMysticShopSpending(run, paidPrice) {
    if (!run || this.devOptionsEnabled || paidPrice <= 0) return;
    const rebate = this.getMysticShopRebateState(run);
    if (Number(rebate.remainingPhases ?? 0) > 0) return;
    rebate.spent = Math.max(0, Math.round(Number(rebate.spent ?? 0))) + paidPrice;
    if (rebate.spent >= 50) {
      const cfg = this.getMysticShopRebateConfig(this.getMysticUnlockedMaxShopRarity());
      rebate.spent = 0;
      rebate.discountPct = cfg.pct;
      rebate.remainingPhases = cfg.phases;
      rebate.totalPhases = cfg.phases;
      this.showToast(i18n.t('mystic.shop_rebate_unlocked_toast', {
        pct: Math.min(90, cfg.pct + this.getAchievementLimitedDiscountBonusPct()),
        phases: cfg.phases
      }));
    }
  }

  tickMysticShopRebatePhase(run) {
    if (!run) return;
    const rebate = this.getMysticShopRebateState(run);
    if (Number(rebate.remainingPhases ?? 0) <= 0) return;
    rebate.remainingPhases = Math.max(0, Math.round(Number(rebate.remainingPhases)) - 1);
    if (rebate.remainingPhases === 0) {
      rebate.discountPct = 0;
      rebate.totalPhases = 0;
    }
  }

  /**
   * 購買商店格位商品（標記寫入 mysticItems.shopPurchased，不隨時光機回溯）
   * @param {any} slotInfo
   */
  buyMysticShopSlot(slotInfo) {
    const run = /** @type {any} */ (this.activeRun);
    if (!run || !slotInfo?.item || slotInfo.purchased) return;
    const price = this.getMysticShopEffectivePrice(slotInfo.item.price, run);
    const curPoints = this.getMysticPoints();
    if (!this.devOptionsEnabled && curPoints < price) return;

    if (!this.devOptionsEnabled) {
      run.mysticPoints = Math.max(0, curPoints - price);
      this.recordMysticShopSpending(run, price);
    }
    if (!run.mysticItems || typeof run.mysticItems !== 'object') {
      run.mysticItems = { bag: [], shopPurchased: [] };
    }
    if (!Array.isArray(run.mysticItems.bag)) run.mysticItems.bag = [];
    if (!Array.isArray(run.mysticItems.shopPurchased)) run.mysticItems.shopPurchased = [];

    if (!run.mysticItems.shopPurchased.includes(slotInfo.purchaseKey)) {
      run.mysticItems.shopPurchased.push(slotInfo.purchaseKey);
    }
    const bagEntry = run.mysticItems.bag.find((b) => Array.isArray(b) && b[0] === slotInfo.item.id);
    if (bagEntry) {
      bagEntry[1] = Math.max(1, Math.round(Number(bagEntry[1] ?? 0)) + 1);
    } else {
      run.mysticItems.bag.push([slotInfo.item.id, 1]);
    }

    StorageManager.saveActiveRun(run);
    soundFX.playUnlock();
    this.showToast(i18n.t('mystic.shop_bought_toast', { item: i18n.resolve(slotInfo.item.name) }));
    const boughtRarity = Math.min(3, Math.max(0, Math.round(Number(slotInfo.item.rarity ?? 0))));
    if (boughtRarity === 3) {
      this.unlockAchievement('ach_buy_out_of_print');
    }
    this.advanceMysticTasks(
      (t) => (t.type === 'weekly_shop_collector' && Number(t.params?.rarity ?? -1) === boughtRarity ? 1 : 0),
      run
    );
    this.renderMysticPowerPanel();
    this.tutorial.notify('shop_bought', { itemId: slotInfo.item.id });
  }

  /**
   * 渲染神秘力量 > 道具 > 商店
   * @param {HTMLElement} bodyEl
   * @param {number} mysticPoints
   */
  renderMysticShopTab(bodyEl, mysticPoints) {
    const slots = this.getMysticShopSlots(this.activeRun);
    const rebate = this.getMysticShopRebateState(this.activeRun);
    const nodes = [];

    const isRebateActive = Number(rebate.remainingPhases ?? 0) > 0 && Number(rebate.discountPct ?? 0) > 0;
    const rebateBar = document.createElement('div');
    rebateBar.className = `mystic-task-summary ${isRebateActive ? 'is-all-done' : ''}`;
    const rebateFill = document.createElement('div');
    rebateFill.className = 'mystic-task-summary-fill';
    const rebatePct = isRebateActive
      ? Math.min(100, Math.round((rebate.remainingPhases / Math.max(1, rebate.totalPhases || rebate.remainingPhases)) * 100))
      : Math.min(100, Math.round((Math.min(50, Math.max(0, Number(rebate.spent ?? 0))) / 50) * 100));
    rebateFill.style.width = `${rebatePct}%`;
    const rebateText = document.createElement('div');
    rebateText.className = 'mystic-task-summary-text';
    if (isRebateActive) {
      rebateText.textContent = i18n.t('mystic.shop_rebate_active', {
        pct: this.getMysticShopEffectiveDiscountPct(rebate),
        phases: rebate.remainingPhases
      });
    } else {
      rebateText.style.display = 'inline-flex';
      rebateText.style.alignItems = 'center';
      rebateText.style.justifyContent = 'center';
      rebateText.style.gap = '3px';
      rebateText.style.width = '100%';
      const spentVal = Math.min(50, Math.max(0, Number(rebate.spent ?? 0)));
      const prefix = document.createElement('span');
      prefix.textContent = i18n.t('mystic.shop_rebate_progress', { spent: spentVal, goal: 50 });
      const icon = this.createIntervenePointSvg(13);
      const suffix = document.createElement('span');
      suffix.textContent = i18n.t('mystic.shop_rebate_progress_suffix');
      rebateText.append(prefix, icon, suffix);
    }
    rebateBar.append(rebateFill, rebateText);
    nodes.push(rebateBar);

    if (this.devOptionsEnabled) {
      const hint = document.createElement('div');
      hint.className = 'mystic-bag-hint';
      hint.textContent = i18n.t('mystic.shop_dev_hint');
      nodes.push(hint);
    }
    if (slots.length === 0) {
      const box = document.createElement('div');
      box.className = 'mystic-placeholder-box';
      box.textContent = i18n.t('mystic.shop_empty');
      nodes.push(box);
      bodyEl.replaceChildren(...nodes);
      return;
    }

    const listEl = document.createElement('div');
    listEl.className = 'mystic-talent-list';
    for (const sl of slots) {
      const item = sl.item;
      const basePrice = Math.max(1, Math.round(Number(item.price ?? 1)));
      const price = this.getMysticShopEffectivePrice(basePrice, this.activeRun);
      const canBuy = !sl.purchased && (this.devOptionsEnabled || mysticPoints >= price);

      const card = document.createElement('div');
      const isShopTask = this.isShopItemTaskTarget(this.activeRun, sl);
      card.className = `mystic-talent-card ${sl.purchased ? 'is-unlocked' : canBuy ? 'is-unlockable' : 'is-locked'}${isShopTask ? ' is-task-target' : ''}`;
      card.dataset.tutorialShopSlot = String(sl.slotIndex);

      const left = document.createElement('div');
      left.className = 'mystic-talent-left';

      const rarityLv = Math.min(3, Math.max(0, Math.round(Number(item.rarity ?? 0))));
      const rarityLabel = i18n.t(`mystic.rarity_${rarityLv}`);
      const typeLabel =
        item.itemType === 'decor'
          ? `${i18n.t('mystic.item_type_decor')} · ${i18n.t(item.scope === 'scene' ? 'mystic.scope_scene' : 'mystic.scope_hotspot')}`
          : i18n.t('mystic.item_type_toy');

      const nameRow = document.createElement('div');
      nameRow.className = 'mystic-shop-name-row';

      const favBtn = document.createElement('button');
      favBtn.type = 'button';
      const isFav = this.isMysticShopFavorite(item.id);
      favBtn.className = `mystic-fav-btn ${isFav ? 'is-fav' : ''}`;
      favBtn.dataset.favItemid = item.id;
      favBtn.textContent = isFav ? '★' : '☆';
      favBtn.setAttribute('aria-label', i18n.t('mystic.shop_fav_aria'));
      favBtn.setAttribute('aria-pressed', isFav ? 'true' : 'false');
      favBtn.addEventListener('click', () => {
        soundFX.playClick();
        const nextFav = this.toggleMysticShopFavorite(item.id);
        listEl.querySelectorAll('.mystic-fav-btn').forEach((el) => {
          const btnEl = /** @type {HTMLButtonElement} */ (el);
          if (btnEl.dataset.favItemid !== item.id) return;
          btnEl.classList.toggle('is-fav', nextFav);
          btnEl.textContent = nextFav ? '★' : '☆';
          btnEl.setAttribute('aria-pressed', nextFav ? 'true' : 'false');
        });
      });

      const nameEl = document.createElement('div');
      nameEl.className = 'mystic-talent-name';
      nameEl.textContent = `${i18n.resolve(item.name)} [${rarityLabel} · ${typeLabel}]`;

      nameRow.append(favBtn, nameEl);

      const descEl = document.createElement('div');
      descEl.className = 'mystic-talent-desc';
      descEl.textContent = i18n.resolve(item.description);

      left.append(nameRow, descEl);

      const right = document.createElement('div');
      right.className = 'mystic-talent-right mystic-task-right';

      const remEl = document.createElement('div');
      remEl.className = 'mystic-shop-rem';
      remEl.textContent = i18n.t('mystic.shop_remaining', { phases: sl.remainingPhases });

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `mystic-unlock-btn ${sl.purchased ? 'is-unlocked' : ''}`;
      btn.disabled = !canBuy;

      if (sl.purchased) {
        btn.textContent = i18n.t('mystic.shop_sold_out');
      } else {
        const icon = this.createIntervenePointSvg(14);
        const label = document.createElement('span');
        label.textContent = price < basePrice
          ? `${price} (${i18n.t('mystic.shop_orig_price', { price: basePrice })}) ${i18n.t('mystic.shop_buy')}`
          : `${price} ${i18n.t('mystic.shop_buy')}`;
        btn.append(icon, label);
        if (canBuy) {
          btn.addEventListener('click', () => {
            this.buyMysticShopSlot(sl);
          });
        }
      }

      right.append(remEl, btn);
      card.append(left, right);
      listEl.appendChild(card);
    }

    nodes.push(listEl);
    bodyEl.replaceChildren(...nodes);
  }

  getHotspotSlotKey(sceneId, hsId) {
    return `${sceneId}::${hsId}`;
  }

  getPlacementBadgeState(placement) {
    if (!placement) return 'pending';
    if (placement.itemType === 'toy') {
      return placement.pickedUpByCharId ? 'applied' : 'pending';
    }
    return Array.isArray(placement.appliedCharIds) && placement.appliedCharIds.length > 0 ? 'applied' : 'pending';
  }

  buildMysticSparkBadgeHtml(state, cls = 'hotspot-item-spark') {
    const fill = state === 'applied' ? '#3d6345' : '#f3b659';
    return `<span class="${cls} is-${state}" aria-hidden="true"><svg viewBox="0 0 24 24" width="13" height="13"><polygon points="12,1.5 14.8,9.2 22.5,12 14.8,14.8 12,22.5 9.2,14.8 1.5,12 9.2,9.2" fill="${fill}" stroke="#382010" stroke-width="2" stroke-linejoin="round"/></svg></span>`;
  }

  /**
   * 取得指定場景內所有熱區放置狀態
   * @param {any} run
   * @param {string} sceneId
   */
  getSceneHotspotPlacements(run, sceneId) {
    const map = run?.hotspotPlacements || {};
    /** @type {Array<{ slotKey: string, hsId: string, placement: any }>} */
    const out = [];
    const prefix = `${sceneId}::`;
    for (const [k, v] of Object.entries(map)) {
      if (k.startsWith(prefix) && v && v.itemId) {
        out.push({ slotKey: k, hsId: k.slice(prefix.length), placement: v });
      }
    }
    return out;
  }

  /**
   * 渲染場景熱區展開面板（上欄：已放置道具／下欄：可放置道具列表）
   * @param {HTMLElement} panelEl
   * @param {any} scene
   * @param {any} hs
   * @param {any} run
   */
  renderHotspotItemPanel(panelEl, scene, hs, run) {
    const wrap = document.createElement('div');
    wrap.className = 'hotspot-panel-wrap';

    const slotKey = this.getHotspotSlotKey(scene.id, hs.id);
    const placement = run?.hotspotPlacements?.[slotKey] || null;
    const scenePlacements = this.getSceneHotspotPlacements(run, scene.id);
    const otherSceneDecor = scenePlacements.find(
      (p) => p.hsId !== hs.id && p.placement.itemType === 'decor' && p.placement.scope === 'scene'
    );
    const otherHotspotDecor = scenePlacements.find(
      (p) => p.hsId !== hs.id && p.placement.itemType === 'decor' && p.placement.scope !== 'scene'
    );

    const charsAtHotspot = (run.enabledCharIds || [])
      .map((cid) => gameData.characters.get(cid))
      .filter((c) => {
        if (!c) return false;
        const st = StorageManager.getEffectiveStats(c, run);
        return this.getCharacterCurrentSceneId(c, st, run) === scene.id && st.currentHotspotId === hs.id;
      });
    const hasCharHere = charsAtHotspot.length > 0;

    const placedHeaderRow = document.createElement('div');
    placedHeaderRow.className = 'hotspot-title-row';

    const placedTitle = document.createElement('div');
    placedTitle.className = 'hotspot-panel-section-title';
    placedTitle.textContent = i18n.t('hotspot_panel.title_placed');
    placedHeaderRow.appendChild(placedTitle);

    const physTypeKeys = ['hotspot_load', 'hotspot_flat', 'hotspot_upright'];
    const hsPhysTypes = physTypeKeys.filter((k) => Array.isArray(hs.targetTypes) && hs.targetTypes.includes(k));
    if (hsPhysTypes.length > 0) {
      const pillsWrap = document.createElement('div');
      pillsWrap.className = 'hotspot-type-pills';
      for (const tk of hsPhysTypes) {
        const pill = document.createElement('span');
        pill.className = 'hotspot-type-pill';
        pill.textContent = i18n.t(`hotspot_panel.type_${tk}`);
        pillsWrap.appendChild(pill);
      }
      placedHeaderRow.appendChild(pillsWrap);
    }

    const placedBox = document.createElement('div');
    placedBox.className = 'hotspot-placed-box';

    const buildPlacedDecorMeta = (itemDef, pl) => {
      if (!itemDef || itemDef.itemType !== 'decor' || !pl) return '';
      const maxTrig = Math.max(0, Math.round(Number(itemDef.triggerCount ?? 1)));
      const maxDur = Math.max(0, Math.round(Number(itemDef.durationPhases ?? 1)));
      const trigStr =
        maxTrig === 0
          ? i18n.t('hotspot_panel.detail_unlimited')
          : `${pl.remainingTriggers ?? maxTrig}/${maxTrig}`;
      const durStr =
        maxDur === 0
          ? i18n.t('hotspot_panel.detail_unlimited')
          : `${pl.remainingPhases ?? maxDur}/${maxDur}`;
      return i18n.t('hotspot_panel.placed_meta_decor', { trig: trigStr, dur: durStr });
    };

    const setPlacedBoxContent = (text, metaText = '') => {
      const textEl = document.createElement('span');
      textEl.className = 'hotspot-placed-text';
      textEl.textContent = text;
      if (metaText) {
        const metaEl = document.createElement('span');
        metaEl.className = 'hotspot-placed-meta';
        metaEl.textContent = metaText;
        placedBox.replaceChildren(textEl, metaEl);
      } else {
        placedBox.replaceChildren(textEl);
      }
    };

    if (placement) {
      const itemDef = gameData.itemCards.get(placement.itemId);
      const itemName = itemDef ? i18n.resolve(itemDef.name) : placement.itemId;
      if (placement.itemType === 'toy') {
        if (placement.pickedUpByCharId) {
          const pc = gameData.characters.get(placement.pickedUpByCharId);
          const cname = pc ? i18n.resolve(pc.name) : placement.pickedUpByCharId;
          setPlacedBoxContent(i18n.t('hotspot_panel.status_toy_picked', { item: itemName, char: cname }));
        } else {
          setPlacedBoxContent(itemName);
        }
      } else {
        const applied = Array.isArray(placement.appliedCharIds) ? placement.appliedCharIds : [];
        const metaStr = buildPlacedDecorMeta(itemDef, placement);
        if (applied.length > 0) {
          const names = applied
            .map((cid) => {
              const ch = gameData.characters.get(cid);
              return ch ? i18n.resolve(ch.name) : cid;
            })
            .join('、');
          setPlacedBoxContent(i18n.t('hotspot_panel.status_decor_applied', { item: itemName, chars: names }), metaStr);
        } else {
          setPlacedBoxContent(itemName, metaStr);
        }
      }
      if (itemDef) {
        placedBox.classList.add('is-clickable');
        placedBox.addEventListener('click', () => {
          soundFX.playClick();
          this.openHotspotItemDetailModal(itemDef, placement);
        });
      }
    } else if (hasCharHere) {
      setPlacedBoxContent(i18n.t('hotspot_panel.status_char_blocking'));
    } else {
      placedBox.classList.add('is-empty');
      setPlacedBoxContent(i18n.t('hotspot_panel.status_empty'));
    }

    /** @type {HTMLElement | null} */
    let sceneAuraBar = null;
    if (otherSceneDecor) {
      const otherHs = (scene.hotspots || []).find((h) => h.id === otherSceneDecor.hsId);
      const otherHsName = otherHs ? i18n.resolve(otherHs.name) : otherSceneDecor.hsId;
      const auraItemDef = gameData.itemCards.get(otherSceneDecor.placement.itemId);
      const auraItemName = auraItemDef ? i18n.resolve(auraItemDef.name) : otherSceneDecor.placement.itemId;
      sceneAuraBar = document.createElement('div');
      sceneAuraBar.className = 'hotspot-scene-aura-bar';
      const auraTextEl = document.createElement('span');
      auraTextEl.className = 'hotspot-placed-text';
      auraTextEl.textContent = i18n.t('hotspot_panel.scene_aura_label', {
        hotspot: otherHsName,
        item: auraItemName
      });
      const auraMetaStr = buildPlacedDecorMeta(auraItemDef, otherSceneDecor.placement);
      if (auraMetaStr) {
        const auraMetaEl = document.createElement('span');
        auraMetaEl.className = 'hotspot-placed-meta';
        auraMetaEl.textContent = auraMetaStr;
        sceneAuraBar.replaceChildren(auraTextEl, auraMetaEl);
      } else {
        sceneAuraBar.replaceChildren(auraTextEl);
      }
      if (auraItemDef) {
        sceneAuraBar.addEventListener('click', () => {
          soundFX.playClick();
          this.openHotspotItemDetailModal(auraItemDef, otherSceneDecor.placement);
        });
      }
    }

    const divider = document.createElement('hr');
    divider.className = 'hotspot-divider';

    const listTitle = document.createElement('div');
    listTitle.className = 'hotspot-panel-section-title';
    listTitle.textContent = i18n.t('hotspot_panel.title_placeable');

    const hsTypes = new Set(Array.isArray(hs.targetTypes) ? hs.targetTypes : []);
    const bagItems = this.getMysticBagItems().filter(({ item }) => {
      const allowed = Array.isArray(item.allowedHotspotTypes) ? item.allowedHotspotTypes : [];
      if (!allowed.some((t) => hsTypes.has(t))) return false;
      if (otherSceneDecor && item.itemType === 'decor') return false;
      if (otherHotspotDecor && item.itemType === 'decor' && item.scope === 'scene') return false;
      return true;
    });

    const listEl = document.createElement('div');
    listEl.className = 'hotspot-placeable-list';

    if (bagItems.length === 0) {
      const emptyBox = document.createElement('div');
      emptyBox.className = 'mystic-placeholder-box';
      emptyBox.style.gridColumn = '1 / -1';
      emptyBox.textContent = i18n.t('hotspot_panel.empty_placeable');
      listEl.appendChild(emptyBox);
    } else {
      const blockedReason = Boolean(placement) || hasCharHere;
      for (const { item } of bagItems) {
        const row = document.createElement('div');
        row.className = 'hotspot-place-row';

        const info = document.createElement('div');
        info.className = 'hotspot-place-info';
        const nameEl = document.createElement('div');
        nameEl.className = 'hotspot-place-name';
        nameEl.textContent = i18n.resolve(item.name);
        info.append(nameEl);
        info.addEventListener('click', () => {
          soundFX.playClick();
          this.openHotspotItemDetailModal(item, null);
        });

        const placeBtn = document.createElement('button');
        placeBtn.type = 'button';
        placeBtn.className = 'pixel-btn small primary';
        placeBtn.dataset.tutorialPlaceItem = item.id;
        placeBtn.style.minHeight = '28px';
        placeBtn.style.padding = '2px 7px';
        placeBtn.style.fontSize = '0.72rem';
        placeBtn.textContent = i18n.t('hotspot_panel.btn_place');
        placeBtn.disabled = blockedReason;
        placeBtn.addEventListener('click', () => {
          soundFX.playClick();
          this.confirmPlaceItemInHotspot(scene, hs, item);
        });

        row.append(info, placeBtn);
        listEl.appendChild(row);
      }
    }

    if (sceneAuraBar) {
      wrap.append(placedHeaderRow, placedBox, sceneAuraBar, divider, listTitle, listEl);
    } else {
      wrap.append(placedHeaderRow, placedBox, divider, listTitle, listEl);
    }
    panelEl.replaceChildren(wrap);
  }

  /**
   * 於日誌區輸出熱區道具詳細說明（含稀有度、類型/範圍、觸發次數、持續階段）
   * @param {any} item
   * @param {any} [placement]
   */
  openHotspotItemDetailModal(item, placement = null) {
    if (!item) return;
    if (placement && item.itemType === 'decor') {
      const maxTrig = Math.max(0, Math.round(Number(item.triggerCount ?? 1)));
      const maxDur = Math.max(0, Math.round(Number(item.durationPhases ?? 1)));
      this.appendLog([
        'd',
        item.id,
        placement.remainingTriggers ?? maxTrig,
        placement.remainingPhases ?? maxDur
      ]);
      return;
    }
    this.appendLog(['d', item.id]);
  }

  formatHotspotItemDetailLog(itemId, remTrig = null, remPhases = null) {
    const item = itemId ? gameData.itemCards.get(itemId) : null;
    if (!item) return '';
    const rarityLv = Math.min(3, Math.max(0, Math.round(Number(item.rarity ?? 0))));
    const rarityLabel = i18n.t(`mystic.rarity_${rarityLv}`);
    const typeLabel =
      item.itemType === 'decor'
        ? `${i18n.t('mystic.item_type_decor')}／${i18n.t(item.scope === 'scene' ? 'mystic.scope_scene' : 'mystic.scope_hotspot')}`
        : i18n.t('mystic.item_type_toy');

    const metaParts = [];
    if (item.itemType === 'decor') {
      const scopeLabel = i18n.t(item.scope === 'scene' ? 'mystic.scope_scene' : 'mystic.scope_hotspot');
      metaParts.push(i18n.t('hotspot_panel.detail_scope', { scope: scopeLabel }));
      const maxTrig = Math.max(0, Math.round(Number(item.triggerCount ?? 1)));
      const maxDur = Math.max(0, Math.round(Number(item.durationPhases ?? 1)));
      const hasPlacement = remTrig !== null && remTrig !== undefined && remPhases !== null && remPhases !== undefined;
      if (hasPlacement) {
        metaParts.push(
          maxTrig === 0
            ? i18n.t('hotspot_panel.detail_triggers', { val: i18n.t('hotspot_panel.detail_unlimited') })
            : i18n.t('hotspot_panel.detail_triggers_rem', { cur: remTrig, max: maxTrig })
        );
        metaParts.push(
          maxDur === 0
            ? i18n.t('hotspot_panel.detail_duration', { val: i18n.t('hotspot_panel.detail_unlimited') })
            : i18n.t('hotspot_panel.detail_duration_rem', { cur: remPhases, max: maxDur })
        );
      } else {
        metaParts.push(
          i18n.t('hotspot_panel.detail_triggers', {
            val: maxTrig === 0 ? i18n.t('hotspot_panel.detail_unlimited') : `${maxTrig}`
          })
        );
        metaParts.push(
          i18n.t('hotspot_panel.detail_duration', {
            val: maxDur === 0 ? i18n.t('hotspot_panel.detail_unlimited') : `${maxDur}`
          })
        );
      }
    } else if (item.itemType === 'toy') {
      metaParts.push(
        i18n.t('hotspot_panel.detail_toy_stats', {
          rod: Number(item.rodSize ?? 1).toFixed(1),
          stim: Number(item.stimulationWeight ?? 0).toFixed(1)
        })
      );
    }

    const header = i18n.t('hotspot_panel.item_log_header', {
      name: i18n.resolve(item.name),
      rarity: rarityLabel,
      type: typeLabel
    });
    const desc = i18n.resolve(item.description);
    const lines = [header, desc];
    if (metaParts.length > 0) {
      lines.push(`▶ ${metaParts.join('｜')}`);
    }
    return lines.filter(Boolean).join('\n');
  }

  /**
   * 將道具直接放入熱區（寫入 stagedDiffs 供時光機退還）
   * @param {any} scene
   * @param {any} hs
   * @param {any} item
   */
  confirmPlaceItemInHotspot(scene, hs, item) {
    const run = this.activeRun;
    if (!run || !scene || !hs || !item) return;
    const itemName = i18n.resolve(item.name);
    const hsName = i18n.resolve(hs.name);
    const slotKey = this.getHotspotSlotKey(scene.id, hs.id);
    if (run.hotspotPlacements?.[slotKey]) return;

    if (!this.devOptionsEnabled) {
      if (!run.mysticItems || typeof run.mysticItems !== 'object') run.mysticItems = { bag: [] };
      if (!Array.isArray(run.mysticItems.bag)) run.mysticItems.bag = [];
      const bagEntry = run.mysticItems.bag.find((b) => Array.isArray(b) && b[0] === item.id);
      if (!bagEntry || Number(bagEntry[1] ?? 0) <= 0) return;
      bagEntry[1] = Math.max(0, Math.round(Number(bagEntry[1])) - 1);
    }

    const placement = {
      itemId: item.id,
      itemType: item.itemType,
      scope: item.itemType === 'decor' && item.scope === 'scene' ? 'scene' : 'hotspot',
      remainingTriggers: item.itemType === 'decor' ? Math.max(0, Math.round(Number(item.triggerCount ?? 1))) : 0,
      remainingPhases: item.itemType === 'decor' ? Math.max(0, Math.round(Number(item.durationPhases ?? 1))) : 0,
      appliedCharIds: [],
      pickedUpByCharId: '',
      decorActionByCharId: {},
      ...(this.devOptionsEnabled ? {} : { refundItemId: item.id })
    };

    soundFX.playConfirm();
    StorageManager.recordHotspotPlacementMutation(run, slotKey, null, placement);
    StorageManager.saveActiveRun(run);
    this.advanceMysticTasks((t) => (t.type === 'weekly_place_item_hotspot' && t.params?.hotspotId === hs.id ? 1 : 0), run);
    this.showToast(i18n.t('hotspot_panel.placed_toast', { item: itemName, hotspot: hsName }));
    this.renderSandboxView();
    this.tutorial.notify('item_placed', { hotspotId: hs.id, itemId: item.id });
  }

  /**
   * 角色於符合的熱區首次點擊時判定是否撿起玩具（先撿先得）
   * @param {any} run
   * @param {any} charDef
   */
  handleStageCharToyPickup(run, charDef) {
    if (!run || !charDef) return;
    if (!Array.isArray(run.toyCheckedCharsInPhase)) run.toyCheckedCharsInPhase = [];
    if (run.toyCheckedCharsInPhase.includes(charDef.id)) return;
    run.toyCheckedCharsInPhase.push(charDef.id);

    const st = StorageManager.getEffectiveStats(charDef, run);
    const sid = this.getCharacterCurrentSceneId(charDef, st, run);
    const hsid = st.currentHotspotId;
    if (!sid || !hsid) return;
    const slotKey = this.getHotspotSlotKey(sid, hsid);
    const placement = run.hotspotPlacements?.[slotKey];
    if (!placement || placement.itemType !== 'toy' || placement.pickedUpByCharId) return;

    const libidoX = Array.isArray(st.libido) ? Number(st.libido[0] ?? 0) : 0;
    const persY = Array.isArray(st.personality) ? Number(st.personality[1] ?? 0) : 0;
    const chance = clamp(0.4 + libidoX * 0.2 + persY * 0.15, 0.15, 0.85);
    if (Math.random() >= chance) return;

    const prevOwned = Array.isArray(st.ownedItems) ? JSON.parse(JSON.stringify(st.ownedItems)) : [];
    const nextOwned = JSON.parse(JSON.stringify(prevOwned));
    const idx = nextOwned.findIndex((t) => Array.isArray(t) && t[0] === placement.itemId);
    if (idx >= 0) {
      const curW = Number(nextOwned[idx][1] ?? 1.0);
      nextOwned[idx][1] = Number(Math.min(10, curW + 0.5).toFixed(1));
    } else {
      nextOwned.push([placement.itemId, 1.0]);
    }
    StorageManager.recordCharacterStatMutation(run, charDef, 'ownedItems', nextOwned);

    const prevPlacement = JSON.parse(JSON.stringify(placement));
    const nextPlacement = { ...prevPlacement, pickedUpByCharId: charDef.id };
    StorageManager.recordHotspotPlacementMutation(run, slotKey, prevPlacement, nextPlacement);

    const itemDef = gameData.itemCards.get(placement.itemId);
    const itemName = itemDef ? i18n.resolve(itemDef.name) : placement.itemId;
    this.showToast(i18n.t('hotspot_panel.toy_pickup_toast', { char: i18n.resolve(charDef.name), item: itemName }));
  }

  /**
   * 取得角色受擺設影響而覆蓋的行動（同階段快取，須符合 actionLevel 與 conditions）
   * @param {any} run
   * @param {any} charDef
   * @param {any} st
   */
  getEffectiveDecorOverrideForCharacter(run, charDef, st) {
    if (!run || !charDef || !st) return null;
    if (Array.isArray(run.decorTriggeredCharsInPhase) && run.decorTriggeredCharsInPhase.includes(charDef.id)) {
      return null;
    }
    const sid = this.getCharacterCurrentSceneId(charDef, st, run);
    if (!sid) return null;
    const placements = this.getSceneHotspotPlacements(run, sid);
    const match =
      placements.find((p) => p.placement.itemType === 'decor' && p.placement.scope === 'hotspot' && p.hsId === st.currentHotspotId) ||
      placements.find((p) => p.placement.itemType === 'decor' && p.placement.scope === 'scene');
    if (!match) return null;

    const { slotKey, placement } = match;
    const decorItem = gameData.itemCards.get(placement.itemId);
    if (!decorItem || !Array.isArray(decorItem.actionList) || decorItem.actionList.length === 0) return null;

    const charLv = Math.max(1, Number(st.actionLevel ?? 1));
    const sceneDef = gameData.scenes.get(sid);
    const curHs = sceneDef?.hotspots?.find((h) => h.id === st.currentHotspotId) || null;
    const sceneCharCount = (run.enabledCharIds || []).filter((cid) => {
      const ch = gameData.characters.get(cid);
      if (!ch) return false;
      const cst = StorageManager.getEffectiveStats(ch, run);
      return this.getCharacterCurrentSceneId(ch, cst, run) === sid;
    }).length || 1;
    const costumeTags = this.getCharacterCostumeStateTags(st);
    const condCtx = {
      phase: run.phase ?? 1,
      hotspot: curHs,
      costumeStateTags: costumeTags,
      sceneCharCount
    };

    const cachedId = placement.decorActionByCharId?.[charDef.id];
    const isCardEligible = (card) => {
      if (!card) return false;
      if (Number(card.level ?? 1) > charLv) return false;
      if (Array.isArray(card.conditions) && card.conditions.length > 0 && !i18n.matchesVocabConditions(card.conditions, st, condCtx)) {
        return false;
      }
      return true;
    };

    if (cachedId) {
      const cachedCard = gameData.actionCards.get(cachedId);
      if (isCardEligible(cachedCard)) {
        return { slotKey, placement, decorItem, actionId: cachedId };
      }
    }

    const candidates = decorItem.actionList
      .map(([aid, w]) => ({ aid, w: Math.max(0, Number(w ?? 1)), card: gameData.actionCards.get(aid) }))
      .filter((x) => x.w > 0 && isCardEligible(x.card));
    if (candidates.length === 0) return null;

    const totalW = candidates.reduce((acc, c) => acc + c.w, 0);
    let r = Math.random() * totalW;
    let pickedId = candidates[0].aid;
    for (const c of candidates) {
      r -= c.w;
      if (r <= 0) {
        pickedId = c.aid;
        break;
      }
    }
    if (!placement.decorActionByCharId || typeof placement.decorActionByCharId !== 'object') {
      placement.decorActionByCharId = {};
    }
    placement.decorActionByCharId[charDef.id] = pickedId;
    return { slotKey, placement, decorItem, actionId: pickedId };
  }

  /**
   * 角色點擊執行擺設覆蓋行動後，套用永久特質／熟練度／察覺度變化並扣除觸發次數
   * @param {any} run
   * @param {any} charDef
   * @param {{ slotKey: string, placement: any, decorItem: any }} override
   */
  applyDecorTriggerEffect(run, charDef, override) {
    const { slotKey, placement, decorItem } = override;
    if (!Array.isArray(run.decorTriggeredCharsInPhase)) run.decorTriggeredCharsInPhase = [];
    if (!run.decorTriggeredCharsInPhase.includes(charDef.id)) {
      run.decorTriggeredCharsInPhase.push(charDef.id);
    }
    this.advanceMysticTasks((t) => (t.type === 'weekly_decor_architect' ? 1 : 0), run);
    const st = StorageManager.getEffectiveStats(charDef, run);

    const td = decorItem.traitDelta || {};
    for (const key of ['personality', 'lifestyle', 'libido']) {
      const delta = Array.isArray(td[key]) ? td[key] : [0, 0];
      const dx = Number(delta[0] ?? 0);
      const dy = Number(delta[1] ?? 0);
      if (dx === 0 && dy === 0) continue;
      const cur = Array.isArray(st[key]) ? st[key] : [0, 0];
      const nextVec = [
        Number(clamp(Number(cur[0] ?? 0) + dx, -1, 1).toFixed(2)),
        Number(clamp(Number(cur[1] ?? 0) + dy, -1, 1).toFixed(2))
      ];
      StorageManager.recordCharacterStatMutation(run, charDef, key, nextVec);
    }

    const expFlat = Number(decorItem.expDeltaFlat ?? 0);
    const expPct = Number(decorItem.expDeltaPct ?? 0);
    if (expFlat !== 0 || expPct !== 0) {
      const curLv = Math.max(1, Number(st.actionLevel ?? 1));
      const curExp = Math.max(0, Number(st.actionExp ?? 0));
      const maxExp = getActionLevelMaxExp(curLv);
      const delta = expFlat + Math.round(maxExp * (expPct / 100));
      if (delta > 0) {
        const res = applyActionExpProgress(curLv, curExp, delta);
        StorageManager.recordCharacterStatMutation(run, charDef, 'actionExp', res.actionExp);
        if (res.actionLevel !== curLv) {
          StorageManager.recordCharacterStatMutation(run, charDef, 'actionLevel', res.actionLevel);
        }
      } else if (delta < 0) {
        StorageManager.recordCharacterStatMutation(run, charDef, 'actionExp', Math.max(0, curExp + delta));
      }
    }

    const awFlat = Number(decorItem.awarenessDeltaFlat ?? 0);
    const awPct = Number(decorItem.awarenessDeltaPct ?? 0);
    if (awFlat !== 0 || awPct !== 0) {
      const curAw = Math.max(0, Number(st.awareness ?? 0));
      const nextAw = Math.round(clamp((curAw + awFlat) * (1 + awPct / 100), 0, 100));
      StorageManager.recordCharacterStatMutation(run, charDef, 'awareness', nextAw);
    }

    const prevPlacement = JSON.parse(JSON.stringify(placement));
    const applied = Array.isArray(prevPlacement.appliedCharIds) ? [...prevPlacement.appliedCharIds] : [];
    if (!applied.includes(charDef.id)) applied.push(charDef.id);

    if (prevPlacement.remainingTriggers > 0) {
      const nextTriggers = prevPlacement.remainingTriggers - 1;
      if (nextTriggers <= 0) {
        StorageManager.recordHotspotPlacementMutation(run, slotKey, prevPlacement, null);
        this.showToast(i18n.t('hotspot_panel.decor_exhausted_toast', { item: i18n.resolve(decorItem.name) }));
        return;
      }
      StorageManager.recordHotspotPlacementMutation(run, slotKey, prevPlacement, {
        ...prevPlacement,
        appliedCharIds: applied,
        remainingTriggers: nextTriggers
      });
    } else {
      StorageManager.recordHotspotPlacementMutation(run, slotKey, prevPlacement, {
        ...prevPlacement,
        appliedCharIds: applied
      });
    }
  }

  /**
   * 階段推進時清空已撿起玩具、重置點擊檢查、並結算擺設持續階段
   * @param {any} run
   */
  advanceHotspotPlacementsForPhase(run) {
    if (!run) return;
    run.toyCheckedCharsInPhase = [];
    run.decorTriggeredCharsInPhase = [];
    const entries = Object.entries(run.hotspotPlacements || {});
    for (const [slotKey, placement] of entries) {
      if (!placement) continue;
      if (placement.itemType === 'toy') {
        if (placement.pickedUpByCharId) {
          StorageManager.recordHotspotPlacementMutation(run, slotKey, placement, null);
        }
        continue;
      }
      if (placement.itemType === 'decor') {
        const prev = JSON.parse(JSON.stringify(placement));
        if (prev.remainingPhases > 0) {
          const nextPhases = prev.remainingPhases - 1;
          if (nextPhases <= 0) {
            StorageManager.recordHotspotPlacementMutation(run, slotKey, prev, null);
            const itemDef = gameData.itemCards.get(prev.itemId);
            const itemName = itemDef ? i18n.resolve(itemDef.name) : prev.itemId;
            this.showToast(i18n.t('hotspot_panel.decor_expired_toast', { item: itemName }));
            continue;
          }
          StorageManager.recordHotspotPlacementMutation(run, slotKey, prev, {
            ...prev,
            remainingPhases: nextPhases,
            decorActionByCharId: {}
          });
        } else {
          StorageManager.recordHotspotPlacementMutation(run, slotKey, prev, {
            ...prev,
            decorActionByCharId: {}
          });
        }
      }
    }
  }

  /**
   * 建置「干涉點數」SVG Icon DOM 元素
   * @param {number} [size=14]
   * @returns {SVGSVGElement}
   */
  createIntervenePointSvg(size = 14) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('class', 'icon-intervene-pt');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('aria-hidden', 'true');

    const outer = document.createElementNS(ns, 'polygon');
    outer.setAttribute('points', '12,1.5 14.8,9.2 22.5,12 14.8,14.8 12,22.5 9.2,14.8 1.5,12 9.2,9.2');
    outer.setAttribute('fill', '#f3b659');
    outer.setAttribute('stroke', '#382010');
    outer.setAttribute('stroke-width', '1.6');
    outer.setAttribute('stroke-linejoin', 'round');

    const inner = document.createElementNS(ns, 'polygon');
    inner.setAttribute('points', '12,7 16,12 12,17 8,12');
    inner.setAttribute('fill', '#9e3b24');
    inner.setAttribute('stroke', '#382010');
    inner.setAttribute('stroke-width', '1.2');
    inner.setAttribute('stroke-linejoin', 'round');

    const core = document.createElementNS(ns, 'circle');
    core.setAttribute('cx', '12');
    core.setAttribute('cy', '12');
    core.setAttribute('r', '1.6');
    core.setAttribute('fill', '#fdf6e9');

    svg.append(outer, inner, core);
    return svg;
  }

  getMysticLevel() {
    return Math.min(99, Math.max(1, Number(/** @type {any} */(this.activeRun)?.mysticLevel ?? this.meta?.mysticLevel ?? 1)));
  }

  getMysticPoints() {
    return Math.max(0, Number(/** @type {any} */(this.activeRun)?.mysticPoints ?? this.meta?.mysticPoints ?? 0));
  }

  /**
   * 檢查指定天賦是否已解鎖
   * @param {string} talentId
   * @returns {boolean}
   */
  isMysticTalentUnlocked(talentId) {
    const runList = /** @type {any} */ (this.activeRun)?.mysticUnlockedTalentIds;
    if (Array.isArray(runList) && runList.includes(talentId)) return true;
    return this.mysticUnlockedTalentIds.has(talentId);
  }

  getMysticLevelUpCost(level) {
    const lv = Math.max(1, Math.round(Number(level ?? 1)));
    if (lv >= 99) return null;
    return Math.round(3 + 0.5 * Math.pow(lv - 1, 0.85));
  }

  getMysticUnlockedMaxShopRarity() {
    if (this.devOptionsEnabled) return 3;
    if (this.isMysticTalentUnlocked('talent_shop_rarity_3')) return 3;
    if (this.isMysticTalentUnlocked('talent_shop_rarity_2')) return 2;
    if (this.isMysticTalentUnlocked('talent_shop_rarity_1')) return 1;
    return 0;
  }

  getMysticExtraObserveCount() {
    let extra = 0;
    if (this.isMysticTalentUnlocked('talent_observe_extra_1')) extra += 1;
    if (this.isMysticTalentUnlocked('talent_observe_extra_2')) extra += 1;
    if (this.isMysticTalentUnlocked('talent_observe_extra_3')) extra += 1;
    return extra;
  }

  getMysticInterveneRerollMax() {
    let count = 0;
    if (this.isMysticTalentUnlocked('talent_intervene_reroll_1')) count += 1;
    if (this.isMysticTalentUnlocked('talent_intervene_reroll_2')) count += 1;
    if (this.isMysticTalentUnlocked('talent_intervene_reroll_3')) count += 1;
    return count;
  }

  /**
   * 從 actions.json 動態產生所有陰莖／干涉主體相關天賦（排除 spawnWeight < 1 的放棄/收尾行動）
   */
  getMysticPenisTalentDefs() {
    const poolCards = Array.from(gameData.actionCards.values()).filter((card) => {
      const kws = Array.isArray(card.keywords) ? card.keywords : [];
      return kws.includes('penis') && Number(card.spawnWeight ?? 1) >= 1;
    });
    const poolById = new Map(poolCards.map((c) => [c.id, c]));

    const findRootAncestors = (card) => {
      const parents = Array.isArray(card.parentActions) ? card.parentActions : [];
      if (parents.includes('root')) return [];
      const roots = new Set();
      const visited = new Set([card.id]);
      const queue = [...parents];
      while (queue.length > 0) {
        const pid = queue.shift();
        if (!pid || visited.has(pid)) continue;
        visited.add(pid);
        const pCard = poolById.get(pid);
        if (!pCard) continue;
        const pParents = Array.isArray(pCard.parentActions) ? pCard.parentActions : [];
        if (pParents.includes('root')) {
          roots.add(`talent_act_${pCard.id}`);
        } else {
          for (const gp of pParents) {
            if (!visited.has(gp)) queue.push(gp);
          }
        }
      }
      return Array.from(roots);
    };

    return poolCards.map((card) => {
      const bpEntries = Object.values(card.bodyParts || {});
      let sumW = 0;
      let sumS = 0;
      for (const pair of bpEntries) {
        if (Array.isArray(pair)) {
          sumW += Number(pair[0] ?? 0);
          sumS += Number(pair[1] ?? 0);
        }
      }
      const name = i18n.resolve(card.name);
      const desc = i18n.t('mystic.talent_penis_act_desc', {
        name,
        desc: i18n.resolve(card.description)
      });
      const tid = `talent_act_${card.id}`;
      return {
        id: tid,
        actionId: card.id,
        name,
        desc,
        reqLevel: Math.max(1, Math.round(Number(card.level ?? 1))),
        reqTalents: [],
        reqAnyTalents: findRootAncestors(card),
        cost: Math.max(1, Math.round(3 * (1 + sumW * 0.25 + sumS * 0.35))),
        unlocked: this.isMysticTalentUnlocked(tid)
      };
    });
  }

  /**
   * 檢查該行動是否通過陰莖／干涉主體天賦門檻
   * @param {any} card
   */
  isMysticActionTalentUnlocked(card) {
    if (!card) return true;
    const kws = Array.isArray(card.keywords) ? card.keywords : [];
    if (!kws.includes('penis')) return true;
    if (Number(card.spawnWeight ?? 1) < 1) return true;
    return this.isMysticTalentUnlocked(`talent_act_${card.id}`);
  }

  /**
   * 取得天賦項目清單並依規則排序：可解鎖 > 未解鎖 > 已解鎖 > 等級需求(小到大) > 解鎖點數(少到多)
   * @param {number} mysticLevel
   * @param {number} mysticPoints
   */
  getMysticTalentEntries(mysticLevel, mysticPoints) {
    const isMaxLevel = mysticLevel >= 99;
    const penisTalents = this.getMysticPenisTalentDefs();
    const entries = [
      {
        id: 'mystic_level_up',
        name: i18n.t('mystic.talent_level_up_name', { nextLevel: isMaxLevel ? 99 : mysticLevel + 1 }),
        desc: i18n.t('mystic.talent_level_up_desc'),
        reqLevel: isMaxLevel ? 99 : mysticLevel,
        reqTalents: /** @type {string[]} */ ([]),
        reqAnyTalents: /** @type {string[]} */ ([]),
        cost: isMaxLevel ? null : this.getMysticLevelUpCost(mysticLevel),
        unlocked: isMaxLevel,
      },
      {
        id: 'talent_observe_extra_1',
        name: i18n.t('mystic.talent_observe_extra_1_name'),
        desc: i18n.t('mystic.talent_observe_extra_1_desc'),
        reqLevel: 4,
        reqTalents: [],
        reqAnyTalents: [],
        cost: 4,
        unlocked: this.isMysticTalentUnlocked('talent_observe_extra_1'),
      },
      {
        id: 'talent_observe_extra_2',
        name: i18n.t('mystic.talent_observe_extra_2_name'),
        desc: i18n.t('mystic.talent_observe_extra_2_desc'),
        reqLevel: 12,
        reqTalents: ['talent_observe_extra_1'],
        reqAnyTalents: [],
        cost: 12,
        unlocked: this.isMysticTalentUnlocked('talent_observe_extra_2'),
      },
      {
        id: 'talent_observe_extra_3',
        name: i18n.t('mystic.talent_observe_extra_3_name'),
        desc: i18n.t('mystic.talent_observe_extra_3_desc'),
        reqLevel: 24,
        reqTalents: ['talent_observe_extra_2'],
        reqAnyTalents: [],
        cost: 24,
        unlocked: this.isMysticTalentUnlocked('talent_observe_extra_3'),
      },
      {
        id: 'talent_intervene_action',
        name: i18n.t('mystic.talent_intervene_name'),
        desc: i18n.t('mystic.talent_intervene_desc'),
        reqLevel: 2,
        reqTalents: [],
        reqAnyTalents: [],
        cost: 5,
        unlocked: this.isMysticTalentUnlocked('talent_intervene_action'),
      },
      {
        id: 'talent_intervene_reroll_1',
        name: i18n.t('mystic.talent_intervene_reroll_1_name'),
        desc: i18n.t('mystic.talent_intervene_reroll_1_desc'),
        reqLevel: 12,
        reqTalents: ['talent_intervene_action'],
        reqAnyTalents: [],
        cost: 14,
        unlocked: this.isMysticTalentUnlocked('talent_intervene_reroll_1'),
      },
      {
        id: 'talent_intervene_reroll_2',
        name: i18n.t('mystic.talent_intervene_reroll_2_name'),
        desc: i18n.t('mystic.talent_intervene_reroll_2_desc'),
        reqLevel: 25,
        reqTalents: ['talent_intervene_reroll_1'],
        reqAnyTalents: [],
        cost: 28,
        unlocked: this.isMysticTalentUnlocked('talent_intervene_reroll_2'),
      },
      {
        id: 'talent_intervene_reroll_3',
        name: i18n.t('mystic.talent_intervene_reroll_3_name'),
        desc: i18n.t('mystic.talent_intervene_reroll_3_desc'),
        reqLevel: 45,
        reqTalents: ['talent_intervene_reroll_2'],
        reqAnyTalents: [],
        cost: 50,
        unlocked: this.isMysticTalentUnlocked('talent_intervene_reroll_3'),
      },
      {
        id: 'talent_shop_rarity_1',
        name: i18n.t('mystic.talent_shop_rarity_1_name'),
        desc: i18n.t('mystic.talent_shop_rarity_1_desc'),
        reqLevel: 5,
        reqTalents: [],
        reqAnyTalents: [],
        cost: 6,
        unlocked: this.isMysticTalentUnlocked('talent_shop_rarity_1'),
      },
      {
        id: 'talent_shop_rarity_2',
        name: i18n.t('mystic.talent_shop_rarity_2_name'),
        desc: i18n.t('mystic.talent_shop_rarity_2_desc'),
        reqLevel: 15,
        reqTalents: ['talent_shop_rarity_1'],
        reqAnyTalents: [],
        cost: 18,
        unlocked: this.isMysticTalentUnlocked('talent_shop_rarity_2'),
      },
      {
        id: 'talent_shop_rarity_3',
        name: i18n.t('mystic.talent_shop_rarity_3_name'),
        desc: i18n.t('mystic.talent_shop_rarity_3_desc'),
        reqLevel: 30,
        reqTalents: ['talent_shop_rarity_2'],
        reqAnyTalents: [],
        cost: 36,
        unlocked: this.isMysticTalentUnlocked('talent_shop_rarity_3'),
      },
      {
        id: 'talent_timemachine_1',
        name: i18n.t('mystic.talent_timemachine_1_name'),
        desc: i18n.t('mystic.talent_timemachine_1_desc'),
        reqLevel: 10,
        reqTalents: [],
        reqAnyTalents: [],
        cost: 12,
        unlocked: this.isMysticTalentUnlocked('talent_timemachine_1'),
      },
      {
        id: 'talent_timemachine_2',
        name: i18n.t('mystic.talent_timemachine_2_name'),
        desc: i18n.t('mystic.talent_timemachine_2_desc'),
        reqLevel: 30,
        reqTalents: ['talent_timemachine_1'],
        reqAnyTalents: [],
        cost: 35,
        unlocked: this.isMysticTalentUnlocked('talent_timemachine_2'),
      },
      {
        id: 'talent_timemachine_3',
        name: i18n.t('mystic.talent_timemachine_3_name'),
        desc: i18n.t('mystic.talent_timemachine_3_desc'),
        reqLevel: 60,
        reqTalents: ['talent_timemachine_2'],
        reqAnyTalents: [],
        cost: 70,
        unlocked: this.isMysticTalentUnlocked('talent_timemachine_3'),
      },
      ...penisTalents,
    ];

    const nameById = new Map(entries.map((e) => [e.id, e.name]));
    const statusRank = { unlockable: 0, locked: 1, unlocked: 2 };
    return entries
      .map((item) => {
        const levelMet = mysticLevel >= item.reqLevel;
        const reqTalents = Array.isArray(item.reqTalents) ? item.reqTalents : [];
        const reqAnyTalents = Array.isArray(item.reqAnyTalents) ? item.reqAnyTalents : [];
        const reqParts = [
          {
            label: i18n.t('mystic.req_level_item', { level: item.reqLevel }),
            met: levelMet
          },
          ...reqTalents.map((tid) => ({
            label: nameById.get(tid) || tid,
            met: this.isMysticTalentUnlocked(tid)
          })),
          ...(reqAnyTalents.length > 0
            ? [{
              label: reqAnyTalents.map((tid) => nameById.get(tid) || tid).join(' / '),
              met: reqAnyTalents.some((tid) => this.isMysticTalentUnlocked(tid))
            }]
            : [])
        ];
        const allReqsMet = reqParts.every((p) => p.met);
        const costMet = this.devOptionsEnabled || (item.cost !== null && mysticPoints >= item.cost);
        const status = item.unlocked ? 'unlocked' : allReqsMet && costMet ? 'unlockable' : 'locked';
        return { ...item, levelMet, allReqsMet, reqParts, costMet, status };
      })
      .sort((a, b) => {
        if (statusRank[a.status] !== statusRank[b.status]) {
          return statusRank[a.status] - statusRank[b.status];
        }
        if (a.reqLevel !== b.reqLevel) {
          return a.reqLevel - b.reqLevel;
        }
        const costA = a.cost === null ? Number.MAX_SAFE_INTEGER : a.cost;
        const costB = b.cost === null ? Number.MAX_SAFE_INTEGER : b.cost;
        return costA - costB;
      });
  }

  /**
   * 嘗試解鎖指定天賦（開發者模式無視點數成本，但仍須符合等級需求）
   * @param {string} talentId
   */
  unlockMysticTalent(talentId) {
    const mysticLevel = this.getMysticLevel();
    const mysticPoints = this.getMysticPoints();
    const entry = this.getMysticTalentEntries(mysticLevel, mysticPoints).find((it) => it.id === talentId);
    if (!entry || entry.status !== 'unlockable') return;

    const run = /** @type {any} */ (this.activeRun);
    if (!this.devOptionsEnabled && entry.cost !== null) {
      const nextPoints = Math.max(0, mysticPoints - entry.cost);
      if (run) run.mysticPoints = nextPoints;
      else if (this.meta) /** @type {any} */ (this.meta).mysticPoints = nextPoints;
    }

    if (talentId === 'mystic_level_up') {
      if (mysticLevel >= 99) return;
      const nextLevel = Math.min(99, mysticLevel + 1);
      if (run) run.mysticLevel = nextLevel;
      else if (this.meta) /** @type {any} */ (this.meta).mysticLevel = nextLevel;
    } else {
      this.mysticUnlockedTalentIds.add(talentId);
      if (run) {
        if (!Array.isArray(run.mysticUnlockedTalentIds)) run.mysticUnlockedTalentIds = [];
        if (!run.mysticUnlockedTalentIds.includes(talentId)) {
          run.mysticUnlockedTalentIds.push(talentId);
        }
        const rarityMatch = /^talent_shop_rarity_([123])$/.exec(talentId);
        if (rarityMatch) {
          if (!run.mysticItems || typeof run.mysticItems !== 'object') {
            run.mysticItems = { bag: [], shopPurchased: [], favorites: [] };
          }
          if (!run.mysticItems.rarityUnlockPhases || typeof run.mysticItems.rarityUnlockPhases !== 'object') {
            run.mysticItems.rarityUnlockPhases = {};
          }
          const rLv = rarityMatch[1];
          if (run.mysticItems.rarityUnlockPhases[rLv] === undefined) {
            const d = Math.max(1, Number(run.day ?? 1));
            const p = Math.min(6, Math.max(1, Number(run.phase ?? 1)));
            run.mysticItems.rarityUnlockPhases[rLv] = (d - 1) * 6 + (p - 1);
          }
        }
      }
    }

    if (run) {
      StorageManager.saveActiveRun(run);
    } else if (this.meta) {
      StorageManager.saveMeta(this.meta);
    }

    soundFX.playUnlock();
    this.renderMysticPowerPanel();
    this.syncSandboxActionDeckButtons();
    this.tutorial.notify('talent_unlocked', { talentId });
    const allTalents = this.getMysticTalentEntries(this.getMysticLevel(), this.getMysticPoints())
      .filter((it) => it && it.id !== 'mystic_level_up');
    if (allTalents.length > 0 && allTalents.every((it) => it.status === 'unlocked')) {
      this.unlockAchievement('ach_unlock_all_talents');
    }
  }

  unlockAllMysticTalentsDev() {
    if (!this.devOptionsEnabled) return;
    const run = /** @type {any} */ (this.activeRun);
    if (run) {
      run.mysticLevel = 99;
      if (!Array.isArray(run.mysticUnlockedTalentIds)) run.mysticUnlockedTalentIds = [];
    } else if (this.meta) {
      /** @type {any} */ (this.meta).mysticLevel = 99;
    }

    const entries = this.getMysticTalentEntries(99, this.getMysticPoints());
    for (const item of entries) {
      if (item.id === 'mystic_level_up') continue;
      this.mysticUnlockedTalentIds.add(item.id);
      if (run && !run.mysticUnlockedTalentIds.includes(item.id)) {
        run.mysticUnlockedTalentIds.push(item.id);
      }
    }

    if (run) {
      StorageManager.saveActiveRun(run);
    } else if (this.meta) {
      StorageManager.saveMeta(this.meta);
    }

    const btnTimeMachine = /** @type {HTMLButtonElement | null} */ (document.getElementById('btn-sandbox-timemachine'));
    if (btnTimeMachine) {
      btnTimeMachine.disabled = !this.getTimeMachineUnlockState().currentPhase;
    }

    soundFX.playUnlock();
    this.showToast(i18n.t('dev_tools.toast_talents_maxed'));
    this.renderMysticPowerPanel();
    this.syncSandboxActionDeckButtons();
  }

  getTalentSeenKey(item, mysticLevel) {
    if (!item) return '';
    return item.id === 'mystic_level_up' ? `mystic_level_up::${Math.min(99, mysticLevel + 1)}` : item.id;
  }

  getUnseenUnlockableTalents(run, mysticLevel, mysticPoints) {
    if (!run) return [];
    const seen = new Set(Array.isArray(run.seenUnlockableTalentIds) ? run.seenUnlockableTalentIds : []);
    return this.getMysticTalentEntries(mysticLevel, mysticPoints).filter((it) => {
      if (it.status !== 'unlockable') return false;
      const key = this.getTalentSeenKey(it, mysticLevel);
      return key && !seen.has(key);
    });
  }

  markUnlockableTalentsSeen(run, mysticLevel, mysticPoints) {
    if (!run) return false;
    if (!Array.isArray(run.seenUnlockableTalentIds)) run.seenUnlockableTalentIds = [];
    const seenSet = new Set(run.seenUnlockableTalentIds);
    let added = false;
    for (const it of this.getMysticTalentEntries(mysticLevel, mysticPoints)) {
      if (it.status !== 'unlockable') continue;
      const key = this.getTalentSeenKey(it, mysticLevel);
      if (key && !seenSet.has(key)) {
        seenSet.add(key);
        run.seenUnlockableTalentIds.push(key);
        added = true;
      }
    }
    if (added) {
      StorageManager.saveActiveRun(run);
    }
    return added;
  }

  isShopItemTaskTarget(run, sl) {
    if (!run || !sl?.item || sl.purchased) return false;
    const tasks = this.getActiveMysticTasks(run);
    const rarity = Math.min(3, Math.max(0, Math.round(Number(sl.item.rarity ?? 0))));
    for (const t of tasks) {
      if (t.type === 'weekly_shop_collector' && Number(t.params?.rarity ?? -1) === rarity) {
        return true;
      }
    }
    return false;
  }

  hasMysticShopTaskTarget(run) {
    if (!run) return false;
    const slots = this.getMysticShopSlots(run);
    return slots.some((sl) => this.isShopItemTaskTarget(run, sl));
  }

  /**
   * 渲染天賦頁面列表
   * @param {HTMLElement} bodyEl
   * @param {number} mysticLevel
   * @param {number} mysticPoints
   * @param {string} filterTab
   */
  renderMysticTalentsTab(bodyEl, mysticLevel, mysticPoints, filterTab) {
    const unseenKeys = new Set(
      this.getUnseenUnlockableTalents(this.activeRun, mysticLevel, mysticPoints).map((it) =>
        this.getTalentSeenKey(it, mysticLevel)
      )
    );
    const allItems = this.getMysticTalentEntries(mysticLevel, mysticPoints);
    const items = filterTab === 'all' ? allItems : allItems.filter((it) => it.status === filterTab);

    if (items.length === 0) {
      const box = document.createElement('div');
      box.className = 'mystic-placeholder-box';
      box.textContent = i18n.t('mystic.empty_talents');
      bodyEl.replaceChildren(box);
      this.markUnlockableTalentsSeen(this.activeRun, mysticLevel, mysticPoints);
      this.syncSandboxActionDeckButtons();
      return;
    }

    const listEl = document.createElement('div');
    listEl.className = 'mystic-talent-list';

    items.forEach((item) => {
      const card = document.createElement('div');
      const isNewUnlockable = item.status === 'unlockable' && unseenKeys.has(this.getTalentSeenKey(item, mysticLevel));
      card.className = `mystic-talent-card is-${item.status}${isNewUnlockable ? ' is-unobserved' : ''}`;
      card.dataset.tutorialTalent = item.id;

      const left = document.createElement('div');
      left.className = 'mystic-talent-left';

      const nameEl = document.createElement('div');
      nameEl.className = 'mystic-talent-name';
      nameEl.textContent = item.name;

      const descEl = document.createElement('div');
      descEl.className = 'mystic-talent-desc';
      descEl.textContent = item.desc;

      left.append(nameEl, descEl);

      const right = document.createElement('div');
      right.className = 'mystic-talent-right mystic-task-right';

      const reqEl = document.createElement('div');
      reqEl.className = 'mystic-talent-req';
      const prefixSpan = document.createElement('span');
      prefixSpan.textContent = i18n.t('mystic.req_prefix');
      reqEl.appendChild(prefixSpan);
      (item.reqParts || []).forEach((rp, idx) => {
        if (idx > 0) {
          const sep = document.createElement('span');
          sep.className = 'mystic-req-sep';
          sep.textContent = ' · ';
          reqEl.appendChild(sep);
        }
        const span = document.createElement('span');
        span.className = `mystic-req-item ${rp.met ? 'is-met' : 'is-unmet'}`;
        span.textContent = rp.label;
        reqEl.appendChild(span);
      });

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `mystic-unlock-btn ${item.status === 'unlocked' ? 'is-unlocked' : ''}`;
      btn.disabled = item.status !== 'unlockable';

      if (item.status === 'unlocked') {
        btn.textContent = i18n.t('mystic.btn_unlocked');
      } else {
        const icon = this.createIntervenePointSvg(14);
        const costText = item.cost === null ? '?' : String(item.cost);
        const label = document.createElement('span');
        label.textContent = `${costText} ${i18n.t('mystic.btn_unlock')}`;
        btn.append(icon, label);
        if (item.status === 'unlockable') {
          btn.addEventListener('click', () => {
            this.unlockMysticTalent(item.id);
          });
        }
      }

      right.append(reqEl, btn);
      card.append(left, right);
      listEl.appendChild(card);
    });

    bodyEl.replaceChildren(listEl);
    this.markUnlockableTalentsSeen(this.activeRun, mysticLevel, mysticPoints);
    this.syncSandboxActionDeckButtons();
  }

  /**
   * 檢查角色在本階段是否尚未進行過任何接觸（觀察部位、行動或干涉）。
   * @param {any} run
   * @param {string} charId
   */
  isCharUncontactedInPhase(run, charId) {
    if (!run || !charId) return false;
    const observed = Array.isArray(run.observedCharsInPhase) && run.observedCharsInPhase.includes(charId);
    const acted = Array.isArray(run.phaseActionsByChar?.[charId]) && run.phaseActionsByChar[charId].length > 0;
    const intervened = Array.isArray(run.intervenedCharsInPhase) && run.intervenedCharsInPhase.includes(charId);
    return !(observed || acted || intervened);
  }

  buildCharacterSwatchIconSvg(st) {
    const hair = st.hairColor || '#e6d2b5';
    const eye = st.eyeColor || '#4a709c';
    const lip = st.lipColor || '#e08588';
    const skin = gameData.getSkinTonePalette(st?.skinTone).base;

    return `
      <svg viewBox="0 0 36 36" class="char-color-icon" xmlns="http://www.w3.org/2000/svg">
        <!-- 後髮色塊 -->
        <rect x="7" y="4" width="22" height="20" fill="${hair}" stroke="#382010" stroke-width="1.5" />
        <!-- 臉部膚色 -->
        <rect x="10" y="9" width="16" height="14" fill="${skin}" stroke="#382010" stroke-width="1.2" />
        <!-- 劉海 -->
        <polygon points="9,8 27,8 25,13 19,10 15,14 11,11" fill="${hair}" stroke="#382010" stroke-width="1" />
        <!-- 雙眼瞳色 -->
        <rect x="12" y="14" width="4" height="4" fill="${eye}" />
        <rect x="20" y="14" width="4" height="4" fill="${eye}" />
        <!-- 雙頰、唇色與領結 -->
        <rect x="11" y="19" width="3" height="2" fill="#f2a6b8" opacity="0.75" />
        <rect x="22" y="19" width="3" height="2" fill="#f2a6b8" opacity="0.75" />
        <rect x="16" y="20" width="4" height="1.5" fill="${lip}" />
        <polygon points="18,24 14,28 22,28" fill="#9e3b24" stroke="#382010" stroke-width="1" />
        <!-- 底部三色色票條 (髮色 / 瞳色 / 唇色) -->
        <rect x="2" y="30" width="11" height="4" fill="${hair}" />
        <rect x="13" y="30" width="10" height="4" fill="${eye}" />
        <rect x="23" y="30" width="11" height="4" fill="${lip}" />
      </svg>
    `;
  }

  getEffectiveEquippedCostumes(st) {
    if (st.equippedCostumes && typeof st.equippedCostumes === 'object') {
      return {
        top: st.equippedCostumes.top ?? null,
        bottom: st.equippedCostumes.bottom ?? null,
        bra: st.equippedCostumes.bra ?? null,
        panties: st.equippedCostumes.panties ?? null
      };
    }

    const best = {
      top: null,
      bottom: null,
      bra: null,
      panties: null
    };
    for (const tuple of st.ownedItems || []) {
      if (!Array.isArray(tuple) || !tuple[0]) continue;
      const itemId = tuple[0];
      const weight = tuple.length >= 3 ? tuple[2] : tuple[1];
      if (tuple.length >= 3 && (tuple[1] ?? 0) <= 0) continue;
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

  getCharacterOwnedToyWeights(st) {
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

  logCharacterOwnedItems(charDef) {
    if (!this.activeRun || !charDef) return;
    this.appendLog(['i', charDef.id]);
  }

  formatCharacterOwnedItemsLog(charId) {
    const charDef = charId ? gameData.characters.get(charId) : null;
    if (!this.activeRun || !charDef) return '';
    const st = StorageManager.getEffectiveStats(charDef, this.activeRun);
    const cname = i18n.resolve(charDef.name);
    const entries = this.getCharacterOwnedToyWeights(st);
    if (entries.length === 0) {
      return i18n.t('char_panel.owned_items_empty', { name: cname });
    }
    const totalW = 1 + entries.reduce((sum, e) => sum + e.weight, 0);
    const lines = [
      i18n.t('char_panel.owned_items_log_header', { name: cname }),
      ...entries.map(({ item, weight }) =>
        i18n.t('char_panel.owned_items_log_entry', {
          item: i18n.resolve(item.name),
          prob: Math.round((weight / totalW) * 100)
        })
      )
    ];
    return lines.join('\n');
  }

  getCharacterCostumeStateTags(st) {
    const eq = this.getEffectiveEquippedCostumes(st);
    return [
      eq.top ? 'costume_top_worn' : 'costume_top_none',
      eq.bottom ? 'costume_bottom_worn' : 'costume_bottom_none',
      eq.bra ? 'costume_bra_worn' : 'costume_bra_none',
      eq.panties ? 'costume_panties_worn' : 'costume_panties_none'
    ];
  }

  isBodyPartBlockedByCostume(partId, equipped) {
    const hasTop = Boolean(equipped.top);
    const hasBottom = Boolean(equipped.bottom);
    const hasBra = Boolean(equipped.bra);
    const hasPanties = Boolean(equipped.panties);

    if (partId === 'nipple') return hasTop || hasBra;
    if (partId === 'chest') return hasTop;
    if (partId === 'hips') return hasBottom;
    if (partId === 'vagina' || partId === 'penis' || partId === 'anus') {
      return hasBottom || hasPanties;
    }
    return false;
  }

  getOwnedCostumesForSlot(st, slot) {
    /** @type {Map<string, any>} */
    const found = new Map();
    for (const tuple of st.ownedItems || []) {
      if (!Array.isArray(tuple) || !tuple[0]) continue;
      if (tuple.length >= 3 && (tuple[1] ?? 0) <= 0) continue;
      const itemId = String(tuple[0]);
      if (found.has(itemId)) continue;
      const item = gameData.itemCards.get(itemId);
      if (!item || item.itemType !== 'costume' || item.equipSlot !== slot) continue;
      found.set(itemId, item);
    }
    return Array.from(found.values()).sort((a, b) => a.id.localeCompare(b.id));
  }

  pickCostumeItemToWear(st, slot, phase = 1, rng = Math.random) {
    const pIdx = Math.max(0, Math.min(5, (Number(phase) || 1) - 1));
    const outfits = Array.isArray(st?.outfits) ? st.outfits : [];
    /** @type {Array<{ itemId: string, weight: number }>} */
    const candidates = [];
    for (const outfit of outfits) {
      const w = Math.max(0, Number(outfit?.phaseWeights?.[pIdx] ?? 0));
      for (const iid of outfit?.items || []) {
        const def = gameData.itemCards.get(iid);
        if (def && def.itemType === 'costume' && def.equipSlot === slot) {
          candidates.push({ itemId: iid, weight: w });
          break;
        }
      }
    }
    const positive = candidates.filter((c) => c.weight > 0);
    if (positive.length > 0) {
      const total = positive.reduce((s, c) => s + c.weight, 0);
      let roll = rng() * total;
      for (const c of positive) {
        roll -= c.weight;
        if (roll <= 0) return c.itemId;
      }
      return positive[positive.length - 1].itemId;
    }
    if (candidates.length > 0) {
      return candidates[Math.floor(rng() * candidates.length)].itemId;
    }
    const owned = this.getOwnedCostumesForSlot(st, slot);
    return owned.length > 0 ? owned[Math.floor(rng() * owned.length)].id : null;
  }

  applyActionCostumeChanges(run, charDef, actionCard, phase = run?.phase ?? 1) {
    const changes = actionCard?.costumeChanges;
    if (!run || !charDef || !changes || typeof changes !== 'object') return false;
    const latestSt = StorageManager.getEffectiveStats(charDef, run);
    const prevEquipped = this.getEffectiveEquippedCostumes(latestSt);
    const nextEquipped = { ...prevEquipped };
    let changed = false;

    for (const slot of ['top', 'bottom', 'bra', 'panties']) {
      const mode = changes[slot];
      if (mode === 'strip') {
        if (nextEquipped[slot] !== null) {
          nextEquipped[slot] = null;
          changed = true;
        }
      } else if (mode === 'wear') {
        if (!nextEquipped[slot]) {
          const costumeRng = createSeededRng(
            hashSeed(getPhaseSeed(run), 'costume', charDef.id, slot, actionCard?.id || '')
          );
          const itemToWear = this.pickCostumeItemToWear(latestSt, slot, phase, costumeRng);
          if (itemToWear) {
            nextEquipped[slot] = itemToWear;
            changed = true;
          }
        }
      }
    }

    if (changed) {
      StorageManager.recordCharacterStatMutation(run, charDef, 'equippedCostumes', nextEquipped);
    }
    return changed;
  }

  openCostumeItemModal(charDef, slot) {
    const run = this.activeRun;
    if (!run || !charDef) return;
    const st = StorageManager.getEffectiveStats(charDef, run);
    const equipped = this.getEffectiveEquippedCostumes(st);
    const equippedId = equipped[slot] || null;
    const equippedItem = equippedId ? gameData.itemCards.get(equippedId) : undefined;
    const cname = i18n.resolve(charDef.name);

    const slotNames = {
      top: i18n.t('char_panel.slot_top'),
      bottom: i18n.t('char_panel.slot_bottom'),
      bra: i18n.t('char_panel.slot_bra'),
      panties: i18n.t('char_panel.slot_panties')
    };
    const slotLabel = slotNames[slot] || slot;

    if (!this.devOptionsEnabled && equippedItem) {
      this.advanceMysticTasks(
        (t) => (t.type === 'daily_costume_inspect' && t.params?.charId === charDef.id && t.params?.slot === slot ? 1 : 0),
        run
      );
      this.tutorial.notify('costume_inspected', { charId: charDef.id, slot });
    }

    if (this.devOptionsEnabled) {
      const ownedForSlot = this.getOwnedCostumesForSlot(st, slot);
      const cycle = [...ownedForSlot.map((it) => it.id), null];
      const curIdx = cycle.indexOf(equippedId);
      const nextId = cycle[(curIdx >= 0 ? curIdx + 1 : 0) % cycle.length] ?? null;
      const nextEquipped = { ...equipped, [slot]: nextId };

      if (nextId) {
        const coveredOrgan = slot === 'top' || slot === 'bra' ? 'breast' : 'vagina';
        if (this.charVitalMode === 'impact' && this.charVitalOrgan === coveredOrgan) {
          this.charVitalMode = 'breath';
          this.charVitalOrgan = 'oral';
        }
        if (
          this.activeSomatosensory?.charId === charDef.id &&
          this.getSomaticOrganByMode(this.activeSomatosensory.mode) === coveredOrgan
        ) {
          this.activeSomatosensory = null;
        }
      }

      StorageManager.recordCharacterStatMutation(run, charDef, 'equippedCostumes', nextEquipped);
      StorageManager.saveActiveRun(run);
      const targetItem = nextId ? gameData.itemCards.get(nextId) : equippedItem;
      const itemLabel = targetItem ? i18n.resolve(targetItem.name) : '';
      this.appendLog([
        'l',
        charDef.id,
        i18n.t(nextId ? 'char_panel.costume_log_dev_equip' : 'char_panel.costume_log_dev_unequip', {
          slot: slotLabel,
          name: cname,
          item: itemLabel
        })
      ]);
      this.renderSandboxView();
      return;
    }

    if (equippedItem) {
      this.appendLog([
        'l',
        charDef.id,
        i18n.t('char_panel.costume_log_equipped', {
          slot: slotLabel,
          item: i18n.resolve(equippedItem.name),
          name: cname,
          desc: i18n.resolve(equippedItem.description)
        })
      ]);
    } else {
      this.appendLog([
        'l',
        charDef.id,
        i18n.t('char_panel.costume_log_empty', {
          slot: slotLabel,
          name: cname
        })
      ]);
    }
  }

  openDevRuntimeDetailModal(charDef) {
    const run = this.activeRun;
    if (!run || !charDef) return;
    const st = StorageManager.getEffectiveStats(charDef, run);
    const cname = i18n.resolve(charDef.name);
    const ctitle = i18n.resolve(charDef.title);
    const fieldMetaMap = new Map(gameData.getConditionFieldMeta().map((m) => [m.field, m]));
    const vaginaOpts = (fieldMetaMap.get('vaginaState')?.options || [])
      .map(
        (o) =>
          `<option value="${o.value}" ${Number(o.value) === Number(st.vaginaState ?? 0) ? 'selected' : ''}>${o.label}</option>`
      )
      .join('');

    const draftEquipped = { ...this.getEffectiveEquippedCostumes(st) };
    const resolveSlotDefaultRt = (slot) => {
      const outfit0 = Array.isArray(st.outfits?.[0]?.items) ? st.outfits[0].items : [];
      for (const iid of outfit0) {
        const it = gameData.itemCards.get(iid);
        if (it?.itemType === 'costume' && it.equipSlot === slot) return iid;
      }
      for (const tuple of st.ownedItems || []) {
        const iid = Array.isArray(tuple) ? tuple[0] : '';
        const it = iid ? gameData.itemCards.get(iid) : null;
        if (it?.itemType === 'costume' && it.equipSlot === slot) return iid;
      }
      for (const it of gameData.itemCards.values()) {
        if (it?.itemType === 'costume' && it.equipSlot === slot) return it.id;
      }
      return null;
    };
    const rtCostumeMeta = [
      { slot: 'top', label: i18n.t('dev_tools.slot_top') },
      { slot: 'bra', label: i18n.t('dev_tools.slot_bra') },
      { slot: 'bottom', label: i18n.t('dev_tools.slot_bottom') },
      { slot: 'panties', label: i18n.t('dev_tools.slot_panties') }
    ];
    const rtCostumeBtnsHtml = rtCostumeMeta
      .map(({ slot, label }) => {
        const worn = Boolean(draftEquipped[slot]);
        const stateStr = worn ? i18n.t('dev_tools.costume_worn') : i18n.t('dev_tools.costume_unworn');
        return `<button type="button" class="pixel-btn small ${worn ? 'primary' : 'secondary'} btn-dev-rt-costume" data-slot="${slot}">${i18n.t('dev_tools.costume_status', { slot: label, state: stateStr })}</button>`;
      })
      .join('');

    const rtOutingMult = computeOutingWearMultiplier(draftEquipped, st.personality, st.libido);
    const rawEw = gameData.getDerivedEventWeights(st);
    const ewRows = EVENT_IDS.map((eid) => {
      const arr = Array.isArray(rawEw[eid]) && rawEw[eid].length === 6 ? rawEw[eid] : [1, 1, 1, 1, 1, 1];
      const mult = eid === 'outing' ? rtOutingMult : 1;
      const cells = [0, 1, 2, 3, 4, 5]
        .map(
          (pIdx) => {
            const val = Number(Math.min(10, (arr[pIdx] ?? 1) * mult).toFixed(2));
            return `<td><input type="number" step="0.1" min="0" max="10" class="pixel-input dev-ew" data-event="${eid}" data-p="${pIdx}" value="${val}" style="width:52px;" disabled /></td>`;
          }
        )
        .join('');
      return `<tr><td><strong>${i18n.getEventName(eid)}</strong></td>${cells}</tr>`;
    }).join('');

    const clonedParts = gameData.getDerivedBodyParts(st);
    const bpRows = clonedParts
      .map(
        ([bpId, w, s], idx) => `
      <tr>
        <td><strong>${i18n.getBodyPartName(bpId)}</strong></td>
        <td><input type="number" step="0.1" min="0" max="10" class="pixel-input dev-bp-w" data-idx="${idx}" value="${w}" style="width:72px;" disabled /></td>
        <td><input type="number" step="0.1" min="0" max="10" class="pixel-input dev-bp-s" data-idx="${idx}" value="${s}" style="width:72px;" disabled /></td>
      </tr>`
      )
      .join('');
    const { awarenessRate: derivedRate, acceptance: derivedAcc } = gameData.getDerivedAcceptanceAndRate(st);

    const clampVec = (vec) => [
      clamp(Number(vec?.[0] ?? 0), -1, 1),
      clamp(Number(vec?.[1] ?? 0), -1, 1)
    ];
    const draftTraits = {
      personality: clampVec(st.personality),
      lifestyle: clampVec(st.lifestyle),
      libido: clampVec(st.libido)
    };
    const toPadPos = ([x, y]) => ({
      left: ((x + 1) / 2) * 100,
      top: ((1 - y) / 2) * 100
    });
    const quadrantDefs = [
      { key: 'personality', padId: 'dev-rt-personality-pad', reticleId: 'dev-rt-personality-reticle', top: i18n.t('dev_tools.trait_personality_top'), left: i18n.t('dev_tools.trait_personality_left'), right: i18n.t('dev_tools.trait_personality_right'), bottom: i18n.t('dev_tools.trait_personality_bottom'), readoutId: 'dev-rt-personality-readout', readout: i18n.t('dev_tools.trait_personality_readout', { val: i18n.getPersonalityEmotionAdverb(draftTraits.personality) }) },
      { key: 'lifestyle', padId: 'dev-rt-lifestyle-pad', reticleId: 'dev-rt-lifestyle-reticle', top: i18n.t('dev_tools.trait_lifestyle_top'), left: i18n.t('dev_tools.trait_lifestyle_left'), right: i18n.t('dev_tools.trait_lifestyle_right'), bottom: i18n.t('dev_tools.trait_lifestyle_bottom'), readout: i18n.t('dev_tools.trait_lifestyle_readout') },
      { key: 'libido', padId: 'dev-rt-libido-pad', reticleId: 'dev-rt-libido-reticle', top: i18n.t('dev_tools.trait_libido_top'), left: i18n.t('dev_tools.trait_libido_left'), right: i18n.t('dev_tools.trait_libido_right'), bottom: i18n.t('dev_tools.trait_libido_bottom'), readout: i18n.t('dev_tools.trait_libido_readout') }
    ];
    const quadrantCardsHtml = quadrantDefs
      .map((q) => {
        const pos = toPadPos(draftTraits[q.key]);
        const readoutAttr = q.readoutId ? `id="${q.readoutId}"` : '';
        return `
          <div class="quadrant-card">
            <div class="quadrant-pad-stage">
              <span class="quadrant-axis-ext top">${q.top}</span>
              <span class="quadrant-axis-ext left">${q.left}</span>
              <div id="${q.padId}" class="xy-pad-box compact-pad">
                <div class="xy-axis-h"></div>
                <div class="xy-axis-v"></div>
                <div id="${q.reticleId}" class="xy-reticle" style="left:${pos.left}%; top:${pos.top}%;"></div>
              </div>
              <span class="quadrant-axis-ext right">${q.right}</span>
              <span class="quadrant-axis-ext bottom">${q.bottom}</span>
            </div>
            <div ${readoutAttr} class="quadrant-sub-readout">${q.readout}</div>
          </div>`;
      })
      .join('');

    const html = `
      <div class="editor-form">
        <p class="modal-hint">${ctitle ? `${cname} — ${ctitle}` : cname}（當前箱庭即時數值，等級與次數修改將寫入本局存檔）</p>
        <div class="editor-section-title">等級與次數</div>
        <div class="editor-grid-2">
          <div class="editor-field">
            <label>干涉難度 (1~99)</label>
            <input type="number" min="1" max="99" id="dev-rt-domlv" class="pixel-input" value="${st.dominanceLevel ?? 1}" />
          </div>
          <div class="editor-field">
            <label>行動等級 (1~99)</label>
            <input type="number" min="1" max="99" id="dev-rt-actlv" class="pixel-input" value="${st.actionLevel ?? 1}" />
          </div>
          <div class="editor-field">
            <label>行動熟練度 (0~<span id="dev-rt-actexp-max">${Math.max(0, getActionLevelMaxExp(st.actionLevel ?? 1) - 1)}</span>)</label>
            <input type="number" min="0" max="${Math.max(0, getActionLevelMaxExp(st.actionLevel ?? 1) - 1)}" id="dev-rt-actexp" class="pixel-input" value="${Math.max(0, Math.round(Number(st.actionExp ?? 0)))}" />
          </div>
          <div class="editor-field">
            <label>處女膜 (1.0~0.0)</label>
            <input type="number" step="0.05" min="0" max="1" id="dev-rt-hymen" class="pixel-input" value="${st.hymen ?? 1.0}" />
          </div>
          <div class="editor-field">
            <label>陰道狀態</label>
            <select id="dev-rt-vaginastate" class="pixel-select">${vaginaOpts}</select>
          </div>
          <div class="editor-field">
            <label>異常察覺度 (0~100)</label>
            <input type="number" min="0" max="100" id="dev-rt-awareness" class="pixel-input" value="${st.awareness ?? 0}" />
          </div>
        </div>

        <div class="editor-section-title">特質象限（即時編輯）</div>
        <div class="quadrant-trio-grid">${quadrantCardsHtml}</div>

        <div class="editor-section-title">接受度與倍率（唯讀，由象限與體質決定）</div>
        <div class="editor-grid-2">
          <div class="editor-field">
            <label>察覺倍率 (0.1~3.0)</label>
            <input type="number" step="0.05" min="0.1" max="3.0" id="dev-rt-awarenessrate" class="pixel-input" value="${derivedRate}" disabled />
          </div>
          <div class="editor-field">
            <label>心理接受度 (-100~100)</label>
            <input type="number" min="-100" max="100" id="dev-rt-acceptance" class="pixel-input" value="${derivedAcc}" disabled />
          </div>
        </div>

        <div class="editor-section-title">當前著衣狀態（點擊切換）</div>
        <div class="editor-grid-2">${rtCostumeBtnsHtml}</div>

        <div class="editor-section-title">事件活動權重（唯讀動態推導）</div>
        <div style="overflow-x:auto;">
          <table class="bodypart-table">
            <thead>
              <tr>
                <th>事件</th>
                ${[1, 2, 3, 4, 5, 6].map((p) => `<th>P${p}</th>`).join('')}
              </tr>
            </thead>
            <tbody>${ewRows}</tbody>
          </table>
        </div>

        <div class="editor-section-title">部位權重與敏感度（唯讀動態推導）</div>
        <table class="bodypart-table">
          <thead>
            <tr><th>部位</th><th>權重</th><th>敏感度</th></tr>
          </thead>
          <tbody>${bpRows}</tbody>
        </table>

        <div style="display:flex; justify-content:flex-end; gap:8px; margin-top:8px;">
          <button type="button" id="btn-dev-rt-save" class="pixel-btn small primary">套用並儲存</button>
        </div>
      </div>
    `;

    const body = this.showModal(i18n.t('dev_tools.rt_detail_title', { name: cname }), 'dev_char_detail', html, ['full']);

    const refreshDerivedPreview = () => {
      const previewSt = { ...st, ...draftTraits };
      const { awarenessRate, acceptance } = gameData.getDerivedAcceptanceAndRate(previewSt);
      const rateEl = /** @type {HTMLInputElement | null} */ (body.querySelector('#dev-rt-awarenessrate'));
      const accEl = /** @type {HTMLInputElement | null} */ (body.querySelector('#dev-rt-acceptance'));
      if (rateEl) rateEl.value = String(awarenessRate);
      if (accEl) accEl.value = String(acceptance);

      const nextEw = gameData.getDerivedEventWeights(previewSt);
      const nextRtOutingMult = computeOutingWearMultiplier(draftEquipped, draftTraits.personality, draftTraits.libido);
      body.querySelectorAll('.dev-ew').forEach((inp) => {
        const el = /** @type {HTMLInputElement} */ (inp);
        const eid = el.dataset.event;
        const pIdx = Number(el.dataset.p ?? 0);
        if (eid && nextEw[eid]) {
          const mult = eid === 'outing' ? nextRtOutingMult : 1;
          el.value = String(Number(Math.min(10, (nextEw[eid][pIdx] ?? 1) * mult).toFixed(2)));
        }
      });

      const nextParts = gameData.getDerivedBodyParts(previewSt);
      body.querySelectorAll('.dev-bp-w').forEach((inp) => {
        const el = /** @type {HTMLInputElement} */ (inp);
        const idx = Number(el.dataset.idx ?? -1);
        if (nextParts[idx]) el.value = String(nextParts[idx][1]);
      });
      body.querySelectorAll('.dev-bp-s').forEach((inp) => {
        const el = /** @type {HTMLInputElement} */ (inp);
        const idx = Number(el.dataset.idx ?? -1);
        if (nextParts[idx]) el.value = String(nextParts[idx][2]);
      });

      const readoutEl = body.querySelector('#dev-rt-personality-readout');
      if (readoutEl) {
        readoutEl.textContent = i18n.t('dev_tools.trait_personality_readout', { val: i18n.getPersonalityEmotionAdverb(draftTraits.personality) });
      }
    };

    quadrantDefs.forEach((q) => {
      const padEl = body.querySelector(`#${q.padId}`);
      const reticleEl = /** @type {HTMLElement | null} */ (body.querySelector(`#${q.reticleId}`));
      if (!padEl) return;
      let dragging = false;
      const updateFromPointer = (clientX, clientY) => {
        const rect = padEl.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        const normX = clamp((clientX - rect.left) / rect.width, 0, 1);
        const normY = clamp((clientY - rect.top) / rect.height, 0, 1);
        const nx = Number(clamp(normX * 2 - 1, -1, 1).toFixed(2));
        const ny = Number(clamp(1 - normY * 2, -1, 1).toFixed(2));
        draftTraits[q.key] = [nx, ny];
        if (reticleEl) {
          const pos = toPadPos([nx, ny]);
          reticleEl.style.left = `${pos.left}%`;
          reticleEl.style.top = `${pos.top}%`;
        }
        refreshDerivedPreview();
      };
      padEl.addEventListener('pointerdown', (e) => {
        dragging = true;
        padEl.setPointerCapture(e.pointerId);
        updateFromPointer(e.clientX, e.clientY);
      });
      padEl.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        updateFromPointer(e.clientX, e.clientY);
      });
      padEl.addEventListener('pointerup', (e) => {
        if (!dragging) return;
        dragging = false;
        padEl.releasePointerCapture(e.pointerId);
      });
      padEl.addEventListener('pointercancel', () => {
        dragging = false;
      });
    });

    const actLvInput = /** @type {HTMLInputElement | null} */ (body.querySelector('#dev-rt-actlv'));
    const actExpInput = /** @type {HTMLInputElement | null} */ (body.querySelector('#dev-rt-actexp'));
    const actExpMaxSpan = body.querySelector('#dev-rt-actexp-max');
    actLvInput?.addEventListener('input', () => {
      const nextLv = Math.max(1, Math.min(99, parseInt(actLvInput.value || '1', 10) || 1));
      const maxNeed = getActionLevelMaxExp(nextLv);
      const maxVal = Math.max(0, maxNeed - 1);
      if (actExpMaxSpan) {
        actExpMaxSpan.textContent = String(maxVal);
      }
      if (actExpInput) {
        actExpInput.max = String(maxVal);
        if (Number(actExpInput.value || 0) > maxVal) actExpInput.value = String(maxVal);
      }
    });

    body.querySelectorAll('.btn-dev-rt-costume').forEach((btn) => {
      btn.addEventListener('click', () => {
        soundFX.playClick();
        const slot = /** @type {HTMLElement} */ (btn).dataset.slot;
        if (!slot) return;
        draftEquipped[slot] = draftEquipped[slot] ? null : resolveSlotDefaultRt(slot);
        const worn = Boolean(draftEquipped[slot]);
        const slotLabel = rtCostumeMeta.find((m) => m.slot === slot)?.label || slot;
        const stateStr = worn ? i18n.t('dev_tools.costume_worn') : i18n.t('dev_tools.costume_unworn');
        btn.textContent = i18n.t('dev_tools.costume_status', { slot: slotLabel, state: stateStr });
        btn.classList.toggle('primary', worn);
        btn.classList.toggle('secondary', !worn);
        refreshDerivedPreview();
      });
    });

    body.querySelector('#btn-dev-rt-save')?.addEventListener('click', () => {
      const clampNum = (v, min, max) => Math.max(min, Math.min(max, v));
      const readInt = (sel, min, max, def) => {
        const el = /** @type {HTMLInputElement | null} */ (body.querySelector(sel));
        const n = parseInt(el?.value ?? '', 10);
        return clampNum(Number.isNaN(n) ? def : n, min, max);
      };
      const readFloat = (sel, min, max, def, fixed = 2) => {
        const el = /** @type {HTMLInputElement | null} */ (body.querySelector(sel));
        const n = parseFloat(el?.value ?? '');
        return Number(clampNum(Number.isNaN(n) ? def : n, min, max).toFixed(fixed));
      };

      const mutate = (key, val) => StorageManager.recordCharacterStatMutation(run, charDef, key, val);
      const nextActLv = readInt('#dev-rt-actlv', 1, 99, st.actionLevel ?? 1);
      const maxActExp = Math.max(0, getActionLevelMaxExp(nextActLv) - 1);
      mutate('dominanceLevel', readInt('#dev-rt-domlv', 1, 99, st.dominanceLevel ?? 1));
      mutate('equippedCostumes', { ...draftEquipped });
      mutate('actionLevel', nextActLv);
      mutate('actionExp', readInt('#dev-rt-actexp', 0, maxActExp, st.actionExp ?? 0));
      mutate('hymen', readFloat('#dev-rt-hymen', 0, 1, st.hymen ?? 1.0));
      mutate('vaginaState', readInt('#dev-rt-vaginastate', 0, 4, st.vaginaState ?? 0));
      mutate('awareness', readInt('#dev-rt-awareness', 0, 100, st.awareness ?? 0));
      mutate('personality', draftTraits.personality);
      mutate('lifestyle', draftTraits.lifestyle);
      mutate('libido', draftTraits.libido);
      this.ensureNextPhasePlan(run, { forceRecompute: true });

      StorageManager.saveActiveRun(run);
      soundFX.playConfirm();
      this.showToast(i18n.t('dev_tools.toast_rt_saved'));
      this.closeModal();
      this.renderSandboxView();
    });
  }

  getPersonalityAxisLabel(personality) {
    const [x, y] = personality || [0, 0];
    const xText = x >= 0 ? i18n.t('dev_tools.trait_personality_right') : i18n.t('dev_tools.trait_personality_left');
    const yText = y >= 0 ? i18n.t('dev_tools.trait_personality_top') : i18n.t('dev_tools.trait_personality_bottom');
    return `${xText} × ${yText}`;
  }

  getAvailableVitalOrbEntries(st) {
    const eq = this.getEffectiveEquippedCostumes(st);
    const curCard = st?.currentActionId ? gameData.actionCards.get(st.currentActionId) : null;
    const hasLabiaKw = Array.isArray(curCard?.keywords) && curCard.keywords.includes('labia_appearance');
    /** @type {Array<{ mode: 'breath' | 'heart' | 'impact', organ: '' | 'oral' | 'breast' | 'vagina' }>} */
    const entries = [
      { mode: 'breath', organ: '' },
      { mode: 'heart', organ: '' }
    ];
    if (!this.viewingReader && !this.isFeatureUnlockedByAchievement('ach_lewd_actions_5')) {
      return entries;
    }
    entries.push({ mode: 'impact', organ: 'oral' });
    if (!eq.top && !eq.bra) {
      entries.push({ mode: 'impact', organ: 'breast' });
    }
    if (!eq.bottom && (!eq.panties || hasLabiaKw)) {
      entries.push({ mode: 'impact', organ: 'vagina' });
    }
    return entries;
  }

  /**
   * 確保目前選取的體感部位未被服裝遮蔽；若已被遮蔽則自動切回呼吸模式
   */
  ensureValidVitalOrbMode(st) {
    if (this.charVitalMode !== 'impact' || this.vitalTestOverride?.somaticMode) return false;
    const entries = st ? this.getAvailableVitalOrbEntries(st) : [];
    const stillValid = entries.some((e) => e.mode === 'impact' && e.organ === this.charVitalOrgan);
    if (!stillValid) {
      this.charVitalMode = 'breath';
      this.charVitalOrgan = 'oral';
      return true;
    }
    return false;
  }

  getSomaticOrganByMode(somaticMode) {
    if (somaticMode === 'oral') return 'oral';
    if (somaticMode === 'nipple_pull' || somaticMode === 'breast_knead') return 'breast';
    if (somaticMode && somaticMode !== 'idle') return 'vagina';
    return '';
  }

  /**
   * 依角色現有數值演算「呼吸週期」「心跳週期」「體感波形」（委派至 vitalPulse.js）
   */
  computeVitalTelemetry(charDef, st) {
    const tel = calcVitalTelemetry({
      charId: charDef.id,
      st,
      equippedCostumes: this.getEffectiveEquippedCostumes(st),
      activeSomatosensory: this.activeSomatosensory,
      vitalTestOverride: this.vitalTestOverride
    });
    let somaticMode = tel.somaticMode;
    let somaticPaused = tel.somaticPaused;
    if (this.charVitalMode === 'impact' && !this.vitalTestOverride?.somaticMode) {
      const entries = this.getAvailableVitalOrbEntries(st);
      const validOrgan = entries.some((e) => e.mode === 'impact' && e.organ === this.charVitalOrgan);
      const targetOrgan = validOrgan ? this.charVitalOrgan : 'oral';
      const activeOrgan = this.getSomaticOrganByMode(tel.somaticMode);
      if (activeOrgan !== targetOrgan) {
        somaticMode = targetOrgan === 'oral' ? 'oral' : targetOrgan === 'breast' ? 'breast_knead' : 'masturbation';
        somaticPaused = true;
      }
    }
    return {
      ...tel,
      somaticMode,
      somaticPaused,
      skinTone: gameData.normalizeSkinTone(st?.skinTone),
      labiaAppearance: Math.max(0, Math.min(3, Math.round(Number(st?.labiaAppearance ?? 0)))),
      lipColor: st?.lipColor || '#e08588',
      skinPalette: gameData.getSkinTonePalette(st?.skinTone),
      labiaPalette: gameData.getLabiaPalette(st?.labiaAppearance)
    };
  }

  buildVitalOrbHtml(mode, telemetry = null) {
    return renderVitalOrbHtml(mode, telemetry);
  }

  renderCharacterInspectorPage(hotspotLayer, charDef, st) {
    const equipped = this.getEffectiveEquippedCostumes(st);

    const visiblePartIds = [
      'hair',
      'neck',
      'mouth',
      'chest',
      'nipple',
      'waist',
      'hips',
      'vagina',
      'anus',
      'thigh',
      'foot'
    ];

    let bpWeightMap;
    if (this.activeRun) {
      if (!this.activeRun.phasePartWeightSnapshot || typeof this.activeRun.phasePartWeightSnapshot !== 'object') {
        this.activeRun.phasePartWeightSnapshot = {};
      }
      if (!this.activeRun.phasePartWeightSnapshot[charDef.id]) {
        this.activeRun.phasePartWeightSnapshot[charDef.id] = Object.fromEntries(
          gameData.getDerivedBodyParts(st).map((bp) => [bp[0], Number(bp[1] ?? 1)])
        );
      }
      bpWeightMap = new Map(Object.entries(this.activeRun.phasePartWeightSnapshot[charDef.id]));
    } else {
      bpWeightMap = new Map(
        gameData.getDerivedBodyParts(st).map((bp) => [bp[0], Number(bp[1] ?? 1)])
      );
    }
    const sortByWeightDesc = (a, b) =>
      (bpWeightMap.get(b) ?? 0) - (bpWeightMap.get(a) ?? 0);

    const observedPartsList = Array.isArray(this.activeRun?.observedPartsByCharInPhase?.[charDef.id])
      ? this.activeRun.observedPartsByCharInPhase[charDef.id]
      : [];
    const maxObservePerChar = 1 + this.getMysticExtraObserveCount();
    const observeQuotaExhausted = !this.devOptionsEnabled && observedPartsList.length >= maxObservePerChar;

    const phaseOrder = this.getDeterministicPhasePartOrder(this.activeRun, charDef, st);
    const orderIndex = new Map(phaseOrder.map((pid, idx) => [pid, idx]));
    const sortByPhaseOrder = (a, b) => (orderIndex.get(a) ?? 999) - (orderIndex.get(b) ?? 999);

    const unblockedParts = visiblePartIds
      .filter((pid) => !this.isBodyPartBlockedByCostume(pid, equipped))
      .sort(sortByPhaseOrder);
    const maskedParts = this.devOptionsEnabled
      ? visiblePartIds
        .filter((pid) => this.isBodyPartBlockedByCostume(pid, equipped))
        .sort(sortByPhaseOrder)
      : [];
    const maskedSet = new Set(maskedParts);
    const allDisplayableParts = [...unblockedParts, ...maskedParts];
    const hasAdvancedBtn = this.devOptionsEnabled;
    const displayedParts = hasAdvancedBtn
      ? allDisplayableParts.slice(0, 5)
      : unblockedParts.slice(0, 6);

    const taskFlags = this.getCharTaskTargetFlags(this.activeRun, charDef);
    const partsGridHtml =
      displayedParts
        .map((pid) => {
          const label = i18n.getBodyPartName(pid, false);
          const isMasked = maskedSet.has(pid);
          const isUnobserved = !isMasked && this.isBodyPartUnobserved(charDef, st, pid);
          const isTaskPart = !isMasked && taskFlags.partIds.has(pid);
          const alreadyObservedThisPhase = !this.devOptionsEnabled && observedPartsList.includes(pid);
          const partObserveDisabled = observeQuotaExhausted || alreadyObservedThisPhase;
          return `
        <button type="button" class="char-part-btn ${isMasked ? 'is-dev-masked' : ''} ${isUnobserved ? 'is-unobserved' : ''} ${isTaskPart ? 'is-task-target' : ''}" data-partid="${pid}" ${partObserveDisabled ? 'disabled' : ''}>
          <span>${label}</span>
        </button>`;
        })
        .join('') +
      (hasAdvancedBtn
        ? `<button type="button" id="btn-char-advanced" class="char-part-btn char-parts-toggle-btn">${i18n.t('char_panel.btn_advanced')}</button>`
        : '');

    const costumeSlots = [
      { slot: 'top', label: i18n.t('char_panel.slot_top') },
      { slot: 'bra', label: i18n.t('char_panel.slot_bra') },
      { slot: 'bottom', label: i18n.t('char_panel.slot_bottom') },
      { slot: 'panties', label: i18n.t('char_panel.slot_panties') }
    ];

    const ownedToys = this.getCharacterOwnedToyWeights(st);
    const costumeDockHtml =
      costumeSlots
        .map(({ slot, label }) => {
          const itemId = equipped[slot];
          const item = itemId ? gameData.itemCards.get(itemId) : undefined;
          const ownedList = this.getOwnedCostumesForSlot(st, slot);
          const isTaskCostume = Boolean(item && taskFlags.costumeSlots.has(slot));
          if (!item && ownedList.length === 0) {
            return `
          <button type="button" class="costume-slot-btn is-empty" data-slot="${slot}" disabled>
            <span class="costume-slot-tag">${label}</span>
          </button>`;
          }
          return `
        <button type="button" class="costume-slot-btn${item ? '' : ' is-empty'}${isTaskCostume ? ' is-task-target' : ''}" data-slot="${slot}" data-itemid="${item ? itemId : ''}">
          <span class="costume-slot-tag">${label}</span>
        </button>`;
        })
        .join('') +
      (this.isFeatureUnlockedByAchievement('ach_observe_parts_10')
        ? `
        <button type="button" id="btn-char-owned-items" class="costume-slot-btn char-owned-items-btn${ownedToys.length === 0 ? ' is-empty' : ''}">
          <span class="costume-slot-tag">${i18n.t('char_panel.btn_owned_items')}</span>
        </button>`
        : '');

    this.ensureValidVitalOrbMode(st);
    const telemetry = this.computeVitalTelemetry(charDef, st);
    // vitalKey 僅保留結構與色票欄位，純數值變動（力度/尺寸/興奮度）由動畫每拍熱更新而不重建 SVG
    const vitalKind =
      telemetry.somaticMode === 'nipple_pull' || telemetry.somaticMode === 'breast_knead'
        ? 'breast'
        : telemetry.somaticMode === 'oral'
          ? 'oral'
          : telemetry.somaticMode === 'idle'
            ? 'idle'
            : 'vagina';
    const vitalKey = `${charDef.id}|${this.charVitalMode}|${vitalKind}|${telemetry.skinTone}|${telemetry.labiaAppearance}|${telemetry.lipColor}|${telemetry.breastSize ?? 1}|${telemetry.nippleAppearance ?? 1}`;
    this._vitalLiveTarget = { hotspotLayer, charDef };
    const existingWrap = hotspotLayer.querySelector('.char-page-wrap');
    const existingOrb = hotspotLayer.querySelector('#char-vital-orb-wrap');

    const actLv = Math.max(1, Number(st.actionLevel ?? 1));
    const actMaxExp = getActionLevelMaxExp(actLv);
    const actExpPct =
      actLv >= 99 ? 100 : Math.max(0, Math.min(100, (Number(st.actionExp ?? 0) / Math.max(1, actMaxExp)) * 100));
    const awVal = Math.max(0, Math.min(100, Number(st.awareness ?? 0)));
    const awClass =
      awVal >= 90 ? 'aw-crit' : awVal >= 75 ? 'aw-high' : awVal > 50 ? 'aw-mid' : 'aw-low';

    const profileInfoHtml = `
      <div class="char-profile-badges">
        <div class="char-badge-row">
          <span>${i18n.t('char_panel.action_lv', { lv: st.actionLevel })}</span>
          <div class="char-mini-bar"><div class="char-mini-bar-fill exp" style="width:${actExpPct.toFixed(1)}%"></div><span class="char-mini-bar-text">${Math.round(actExpPct)}%</span></div>
        </div>
        <div class="char-badge-row">
          <span>${i18n.t('char_panel.dom_lv', { lv: st.dominanceLevel })}</span>
          <div class="char-mini-bar"><div class="char-mini-bar-fill ${awClass}" style="width:${awVal.toFixed(1)}%"></div><span class="char-mini-bar-text ${awClass}">${Math.round(awVal)}%</span></div>
        </div>
      </div>
      <div class="char-profile-stats-line">
        ${i18n.t('char_panel.stats_line', {
      age: StorageManager.formatDisplayAge(st.age, this.meta.showDetailedAge),
      height: st.heightCm ?? '?',
      weight: st.weightKg ?? '?'
    })}
      </div>
    `;

    const observeBodyPart = (partId) => {
      if (!this.devOptionsEnabled && this.activeRun) {
        const curObsParts = Array.isArray(this.activeRun.observedPartsByCharInPhase?.[charDef.id])
          ? this.activeRun.observedPartsByCharInPhase[charDef.id]
          : [];
        const maxObs = 1 + this.getMysticExtraObserveCount();
        if (curObsParts.length >= maxObs || curObsParts.includes(partId)) {
          return;
        }
      }
      const partLabel = i18n.getBodyPartName(partId, false);
      const curScene = gameData.scenes.get(this.getCharacterCurrentSceneId(charDef, st, this.activeRun));
      const curHs =
        typeof st.currentHotspotId === 'string' && st.currentHotspotId && curScene
          ? (curScene.hotspots || []).find((h) => h.id === st.currentHotspotId) || null
          : null;
      const hsTargets = Array.isArray(curHs?.targetTypes) ? curHs.targetTypes : [];
      const curEvents = Array.isArray(st.currentEventCombo) ? st.currentEventCombo : [];
      const costumeTags = this.getCharacterCostumeStateTags(st);
      const targetContextSet = new Set([...hsTargets, ...curEvents, ...costumeTags, partId]);

      const tplList = Array.isArray(gameData.templates?.templates) ? gameData.templates.templates : [];
      const tplTypeMap = new Map(tplList.map((t) => [t.id, t.type || 'behavior']));
      const isPureObserveCard = (card) => {
        if (!card) return false;
        if (normalizeActionCategory(card.actionType || card.category) === 'mystic') return false;
        const tpls = Array.isArray(card.templates) ? card.templates : [];
        if (tpls.length === 0) return false;
        return tpls.every((pair) => tplTypeMap.get(Array.isArray(pair) ? pair[0] : pair) === 'observe');
      };

      const rootObsCandidates = Array.from(gameData.actionCards.values())
        .filter((card) => {
          if (!isPureObserveCard(card)) return false;
          const parents = Array.isArray(card.parentActions) ? card.parentActions : ['root'];
          if (!parents.includes('root')) return false;
          const kws = Array.isArray(card.keywords) ? card.keywords : [];
          return kws.includes(partId);
        })
        .map((card) => {
          const kws = Array.isArray(card.keywords) ? card.keywords : [];
          const hitCount = kws.filter((k) => targetContextSet.has(k)).length;
          const baseW = this.calculateActionSpawnWeight(card, {
            charDef,
            st,
            targetEvents: curEvents,
            hotspotTargets: hsTargets
          });
          return { card, weight: baseW * (1 + hitCount * 1.5) };
        })
        .filter((e) => e.weight > 0);

      let pickedObsCard = null;
      if (rootObsCandidates.length > 0) {
        const obsRng = this.activeRun
          ? createSeededRng(hashSeed(getPhaseSeed(this.activeRun), 'obs_pick', charDef.id, partId))
          : Math.random;
        const totalW = rootObsCandidates.reduce((s, e) => s + e.weight, 0);
        let roll = obsRng() * totalW;
        pickedObsCard = rootObsCandidates[rootObsCandidates.length - 1].card;
        for (const e of rootObsCandidates) {
          roll -= e.weight;
          if (roll <= 0) {
            pickedObsCard = e.card;
            break;
          }
        }
      }

      if (this.activeRun) {
        if (!Array.isArray(this.activeRun.observedCharsInPhase)) {
          this.activeRun.observedCharsInPhase = [];
        }
        if (!this.activeRun.observedCharsInPhase.includes(charDef.id)) {
          this.activeRun.observedCharsInPhase.push(charDef.id);
          this.renderMapCharLocator(this.activeRun);
        }
        if (!this.activeRun.observedPartsByCharInPhase || typeof this.activeRun.observedPartsByCharInPhase !== 'object') {
          this.activeRun.observedPartsByCharInPhase = {};
        }
        if (!Array.isArray(this.activeRun.observedPartsByCharInPhase[charDef.id])) {
          this.activeRun.observedPartsByCharInPhase[charDef.id] = [];
        }
        const isFirstObserveInPhase = this.activeRun.observedPartsByCharInPhase[charDef.id].length === 0;
        if (!this.activeRun.observedPartsByCharInPhase[charDef.id].includes(partId)) {
          this.activeRun.observedPartsByCharInPhase[charDef.id].push(partId);
        }
        if (pickedObsCard) {
          const clonedUsed = (st.usedActions || []).map((u) => normalizeUsedActionTuple(u, gameData.actionCards));
          const existingUsed = clonedUsed.find((u) => u[0] === pickedObsCard.id);
          const isFirstTime = !existingUsed;
          if (existingUsed) existingUsed[1] += 1;
          else clonedUsed.push([pickedObsCard.id, 1, 0, 0, 0]);
          StorageManager.recordCharacterStatMutation(this.activeRun, charDef, 'usedActions', clonedUsed);
          this.applyActionCostumeChanges(this.activeRun, charDef, pickedObsCard, this.activeRun.phase);
          this.grantCharacterActionExp(this.activeRun, charDef, pickedObsCard, { isFirstTime });
        }
        const canMultiObserve = 1 + this.getMysticExtraObserveCount() > 1;
        const focusRepeat = canMultiObserve && isFirstObserveInPhase ? 2 : 1;
        this.recordCharacterRecentPartFocus(this.activeRun, charDef, partId, focusRepeat);
      }

      const stepIdx = this.activeRun ? this.activeRun.logs.length : 0;
      const stepSeed = this.activeRun
        ? (getPhaseSeed(this.activeRun) ^ Math.imul(stepIdx + 1, 2654435761)) >>> 0
        : (Date.now() >>> 0);
      const cacheKey = this.activeRun
        ? `observe_part|${this.getPhaseTextCacheVersion(this.activeRun, charDef.id)}|${curScene?.id || ''}|${partId}|${pickedObsCard?.id || ''}`
        : '';
      const obsLine = this.getOrCachePhaseText(cacheKey, () =>
        i18n.withRng(createSeededRng(stepSeed), () => {
          if (pickedObsCard) {
            const rendered = i18n.renderActionTemplateList(pickedObsCard, charDef, st, {
              scene: curScene,
              hotspot: curHs,
              targetBodyPart: partId,
              sourceForce: telemetry.activeForce,
              phase: this.activeRun?.phase ?? 1
            });
            if (rendered) return rendered;
          }
          const { text } = i18n.renderObserveTemplate(partId, charDef, st, {
            scene: curScene,
            hotspot: curHs,
            sourceForce: telemetry.activeForce,
            phase: this.activeRun?.phase ?? 1
          });
          return text || i18n.t('char_panel.part_normal', { part: partLabel });
        })
      );
      this.appendLog([
        'o',
        charDef.id,
        partId,
        pickedObsCard?.id || '',
        curScene?.id || '',
        curHs?.id || '',
        stepIdx
      ], obsLine);
      this.recordAchievementProgress('observeParts', 1);
      if (this.activeRun) {
        this.advanceMysticTasks((t) => {
          if (t.type === 'daily_observe_any') return 1;
          if (t.type === 'daily_observe_part' && t.params?.partId === partId) return 1;
          return 0;
        }, this.activeRun);
        this.tutorial.notify('part_observed', { charId: charDef.id, partId });
      }
      if (!this.devOptionsEnabled && this.activeRun) {
        const obsList = Array.isArray(this.activeRun.observedPartsByCharInPhase?.[charDef.id])
          ? this.activeRun.observedPartsByCharInPhase[charDef.id]
          : [];
        const maxObs = 1 + this.getMysticExtraObserveCount();
        const exhausted = obsList.length >= maxObs;
        hotspotLayer.querySelectorAll('.char-part-btn[data-partid]').forEach((el) => {
          const pid = /** @type {HTMLElement} */ (el).dataset.partid || '';
          /** @type {HTMLButtonElement} */ (el).disabled = exhausted || obsList.includes(pid);
        });
      }
      if (this.activeRun) {
        const nextFlags = this.getCharTaskTargetFlags(this.activeRun, charDef);
        hotspotLayer.querySelectorAll('.char-part-btn[data-partid]').forEach((el) => {
          const pid = /** @type {HTMLElement} */ (el).dataset.partid || '';
          el.classList.toggle('is-task-target', nextFlags.partIds.has(pid));
        });
      }
    };

    const bindPartButtons = () => {
      hotspotLayer.querySelector('#btn-char-advanced')?.addEventListener('click', () => {
        soundFX.playClick();
        this.openCharacterAdvancedModal(hotspotLayer, charDef, st, allDisplayableParts, maskedSet, observeBodyPart);
      });

      hotspotLayer.querySelectorAll('.char-part-btn[data-partid]').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (btn.classList.contains('is-blocked')) return;
          const partId = /** @type {HTMLElement} */ (btn).dataset.partid;
          if (!partId) return;
          soundFX.playClick();
          observeBodyPart(partId);
        });
      });
    };

    const bindCostumeButtons = () => {
      hotspotLayer
        .querySelectorAll('.costume-slot-btn[data-slot]:not(:disabled)')
        .forEach((btn) => {
          btn.addEventListener('click', () => {
            const slot = /** @type {HTMLElement} */ (btn).dataset.slot;
            if (!slot) return;
            soundFX.playClick();
            this.openCostumeItemModal(charDef, slot);
          });
        });
      hotspotLayer.querySelector('#btn-char-owned-items')?.addEventListener('click', () => {
        soundFX.playClick();
        this.logCharacterOwnedItems(charDef);
      });
    };

    if (
      existingWrap &&
      existingOrb &&
      existingWrap.getAttribute('data-charid') === charDef.id &&
      existingWrap.getAttribute('data-vital-key') === vitalKey
    ) {
      const infoEl = existingWrap.querySelector('.char-profile-info');
      const dockEl = existingWrap.querySelector('.char-costume-dock');
      const gridEl = existingWrap.querySelector('.char-parts-grid');
      if (infoEl && infoEl.innerHTML !== profileInfoHtml) infoEl.innerHTML = profileInfoHtml;
      if (dockEl && dockEl.innerHTML !== costumeDockHtml) {
        dockEl.innerHTML = costumeDockHtml;
        bindCostumeButtons();
      }
      if (gridEl && gridEl.innerHTML !== partsGridHtml) {
        gridEl.innerHTML = partsGridHtml;
        bindPartButtons();
      }
      this.refreshVitalOrbLive(hotspotLayer, charDef, st);
      return;
    }

    hotspotLayer.innerHTML = `
      <div class="char-page-wrap" data-charid="${charDef.id}" data-vital-key="${vitalKey}">
        <div class="char-profile-card">
          <div class="char-profile-avatar">
            <button type="button" id="btn-char-avatar-bio" class="char-profile-avatar-btn" ${this.devOptionsEnabled ? '' : 'disabled style="cursor:default;"'}>
              ${this.buildCharacterSwatchIconSvg(st)}
            </button>
          </div>
          <div class="char-profile-info">${profileInfoHtml}</div>
          ${this.buildVitalOrbHtml(this.charVitalMode, telemetry)}
        </div>

        <div class="char-split-panel">
          <div class="char-costume-dock">${costumeDockHtml}</div>
          <div class="char-split-divider" aria-hidden="true"></div>
          <div class="char-parts-grid">${partsGridHtml}</div>
        </div>
      </div>
    `;

    hotspotLayer.querySelector('#btn-char-avatar-bio')?.addEventListener('click', () => {
      if (!this.devOptionsEnabled) return;
      soundFX.playClick();
      this.openDevRuntimeDetailModal(charDef);
    });

    bindCostumeButtons();
    bindPartButtons();

    this.bindVitalOrbEvents(hotspotLayer, charDef, st);
  }

  stopSomaticCycleLoop() {
    this.somaticEngine.stop();
    this.vitalAmbientTimers.forEach((id) => window.clearTimeout(id));
    this.vitalAmbientTimers = [];
  }

  /**
   * 依相鄰關鍵幀變化量與方向排程 5 種 8-bit 體感音效
   */
  scheduleSomaticKeyframeAudio(coreTrack, dur, somaticMode) {
    if (!Array.isArray(coreTrack) || coreTrack.length < 2) return;
    const queueSound = (delayMs, fn) => {
      if (delayMs <= 4) {
        if (this.charVitalMode === 'impact') fn();
        return;
      }
      const tid = window.setTimeout(() => {
        if (this.charVitalMode === 'impact') fn();
      }, delayMs);
      this.somaticEngine.somaticAudioTimers.push(tid);
    };

    const mapRange = (val, inMin, inMax, outMin, outMax) => {
      const t = Math.max(0, Math.min(1, (val - inMin) / Math.max(0.0001, inMax - inMin)));
      return outMin + (outMax - outMin) * t;
    };

    const sfxOptions = somaticMode === 'oral' ? { muffleRange: [1200, 1650] } : null;

    for (let i = 0; i < coreTrack.length - 1; i++) {
      const curr = coreTrack[i];
      const next = coreTrack[i + 1];
      const delta = next.scale - curr.scale;
      const diff = Math.abs(delta);
      const startMs = Math.round(dur * curr.offset);
      const endMs = Math.max(startMs, Math.round(dur * next.offset) - 8);

      // 5. 高潮噴濺：高潮狀態下，下個關鍵幀為擴張時，在 tween 開始播放
      if (somaticMode === 'orgasm' && delta > 0.005) {
        queueSound(startMs, () => soundFX.playSomaticOrgasmSplash());
      }

      // 1. 黏液拉出／拔出／牽絲 (somatic_0)：收縮且差值 > 0.1 時，於 tween 開始播放並依 (0.1,0.25)->(0.25,1.0) 縮放音量
      if (delta < -0.005 && diff > 0.1) {
        const volScale = mapRange(diff, 0.1, 0.25, 0.25, 1.0);
        queueSound(startMs, () => soundFX.playSomaticSlimePull(volScale, sfxOptions));
      }

      // 2~4. 下個關鍵幀為擴張時的結尾音效：
      //   2. (0.0~0.15) -> playSomaticSlimeInsert (somatic_1)
      //   3. (0.15~0.2) -> playSomaticThudHeavy (somatic_2)
      //   4. (>0.2)     -> playSomaticSlapCrisp (somatic_3)
      if (delta > 0.005) {
        if (diff <= 0.15) {
          const volScale = mapRange(diff, 0.0, 0.15, 0.25, 1.0);
          queueSound(endMs, () => soundFX.playSomaticSlimeInsert(volScale, sfxOptions));
        } else if (diff <= 0.2) {
          const volScale = mapRange(diff, 0.15, 0.2, 0.5, 1.0);
          queueSound(endMs, () => soundFX.playSomaticThudHeavy(volScale, sfxOptions));
        } else {
          const volScale = mapRange(diff, 0.2, 0.25, 0.5, 1.0);
          queueSound(endMs, () => soundFX.playSomaticSlapCrisp(volScale, sfxOptions));
        }
        queueSound(endMs, () => this.onSomaticPeakImpact(diff));
      }
    }
  }

  /**
   * 體感頂峰撞擊時累積興奮度與力度；達標後停用繼續增加並解鎖下一行動按鈕（動畫持續播放）
   */
  onSomaticPeakImpact(diff = 0.15) {
    const som = this.activeSomatosensory;
    if (!som || som.expiresAt <= Date.now()) return;
    if (som.forceCapped) return;
    const targetForce = Number(som.targetForce || 0);
    const curForce = Number(som.currentForce || 0);
    if (targetForce <= 0 || curForce >= targetForce) {
      som.forceCapped = true;
      if (this.viewingReader) this.updateReaderContinueButtonState();
      else this.updateObserveNextButtonState();
      return;
    }

    const charDef = this.viewingReader
      ? this.readerSession?.session?.charDef || null
      : this.activeRun && som.charId
        ? gameData.characters.get(som.charId)
        : null;
    const st = this.viewingReader
      ? this._vitalLiveTarget?.virtualSt || null
      : charDef && this.activeRun
        ? StorageManager.getEffectiveStats(charDef, this.activeRun)
        : null;
    let currentHz = 1.15;
    if (charDef && st) {
      const curTel = calcVitalTelemetry({
        charId: charDef.id,
        st,
        equippedCostumes: this.getEffectiveEquippedCostumes(st),
        activeSomatosensory: som,
        vitalTestOverride: this.vitalTestOverride
      });
      if (Number(curTel.somaticHz || 0) > 0) {
        currentHz = Number(curTel.somaticHz);
      }
    }

    const stimFactor = 1 + Math.max(0, Number(som.stimulationWeight || 0)) * 0.08;
    const rateScale = this.getEffectivePleasureRate() / 4.0;
    // 以當前頻率正規化為每秒累積量，並於高力度段加入阻尼衰減（越接近高潮越慢）
    const freqNorm = 1 / Math.max(1.0, currentHz);
    const forceDamping = Math.max(0.4, 1 - (curForce / 10) * 0.55);
    const arousalStep = (0.28 + Math.min(0.25, diff * 0.8)) * stimFactor * freqNorm * rateScale;
    const forceStep = (1.15 + Math.min(0.35, diff)) * stimFactor * freqNorm * forceDamping * rateScale;

    som.arousalBonus = Math.min(6.0, Number(((som.arousalBonus || 0) + arousalStep).toFixed(2)));
    som.currentForce = Math.min(targetForce, Number((curForce + forceStep).toFixed(2)));
    som.charForce = som.currentForce;
    som.playerForce = som.currentForce;

    if (this.activeRun && charDef && st) {
      const latestSt = StorageManager.getEffectiveStats(charDef, this.activeRun);
      if (!latestSt.nextActionId) {
        const threshold = Number(som.nextThresholdForce || 0);
        if (threshold <= 0 || som.currentForce >= threshold) {
          const unlockedId = this.rollNextPendingActionForCharacter(this.activeRun, charDef, latestSt, som.currentForce, {
            preferNonFallbackNonCharging: true
          });
          const unlockedCard = unlockedId ? gameData.actionCards.get(unlockedId) : null;
          const unlockedReq = unlockedCard ? this.getActionRequiredSourceForce(unlockedCard) : 0;
          if (unlockedId) {
            som.targetForce = Math.max(som.currentForce, unlockedReq);
            if (som.currentForce >= unlockedReq) {
              som.forceCapped = true;
            }
          }
        }
      }
      this.syncVaginaStateFromTelemetry(this.activeRun, charDef, latestSt);
    }
    if (this._vaginaLabModule) {
      this._vaginaLabModule.triggerImpact(Math.min(1, 0.25 + diff * 1.8));
    }
    if (som.currentForce >= targetForce) {
      som.forceCapped = true;
    }
    if (this.viewingReader) this.updateReaderContinueButtonState();
    else this.updateObserveNextButtonState();
  }

  destroyVaginaLabModule() {
    this._vaginaLabSyncSeq = (this._vaginaLabSyncSeq || 0) + 1;
    this._vaginaLabMountingOrb = null;
    this._pendingVaginaLabTel = null;
    if (this._vaginaLabModule) {
      this._vaginaLabModule.destroy();
      this._vaginaLabModule = null;
    }
    const hosts = document.querySelectorAll('.somatic-lab-canvas-host');
    hosts.forEach((host) => {
      const orb = host.closest('#btn-char-vital-orb');
      if (orb) {
        orb.querySelectorAll('[data-somatic-fallback-hidden="1"]').forEach((el) => {
          el.style.opacity = '';
          el.removeAttribute('data-somatic-fallback-hidden');
        });
      }
      host.remove();
    });
  }

  async syncVaginaLabModule(hotspotLayer, tel) {
    const isVaginaImpact = Boolean(
      this.charVitalMode === 'impact' &&
      tel &&
      tel.somaticMode !== 'nipple_pull' &&
      tel.somaticMode !== 'breast_knead' &&
      tel.somaticMode !== 'oral' &&
      tel.somaticMode !== 'idle'
    );
    if (!isVaginaImpact || this._vaginaLabLoadFailed) {
      this.destroyVaginaLabModule();
      return;
    }
    const orb = hotspotLayer?.querySelector('#btn-char-vital-orb');
    if (!orb) return;

    if (this._vaginaLabModule && this._vaginaLabModule.hostEl && orb.contains(this._vaginaLabModule.hostEl)) {
      this._vaginaLabModule.updateTelemetry(tel);
      return;
    }

    // 避免 refreshVitalOrbLive 在非同步載入/掛載期間重複呼叫把進行中的掛載取消
    if (this._vaginaLabMountingOrb === orb) {
      this._pendingVaginaLabTel = tel;
      return;
    }

    this._vaginaLabMountingOrb = orb;
    this._pendingVaginaLabTel = tel;
    const seq = (this._vaginaLabSyncSeq = (this._vaginaLabSyncSeq || 0) + 1);
    try {
      const mod = await import('../softbody-svg-lab/somatic_lower_module.js');
      if (seq !== this._vaginaLabSyncSeq || !orb.isConnected) return;
      const SomaticLowerModule = mod?.SomaticLowerModule;
      if (!SomaticLowerModule || !SomaticLowerModule.isSupported()) {
        this._vaginaLabLoadFailed = true;
        return;
      }

      this.destroyVaginaLabModule();
      this._vaginaLabSyncSeq = seq;
      this._vaginaLabMountingOrb = orb;

      const host = document.createElement('div');
      host.className = 'somatic-lab-canvas-host';
      host.style.cssText = 'position:absolute;inset:0;border-radius:50%;overflow:hidden;z-index:2;';
      Array.from(orb.children).forEach((child) => {
        child.setAttribute('data-somatic-fallback-hidden', '1');
        child.style.opacity = '0';
      });
      orb.style.position = orb.style.position || 'relative';
      orb.appendChild(host);

      const instance = new SomaticLowerModule();
      const ok = await instance.mount(host, this._pendingVaginaLabTel || tel);
      if (!ok || seq !== this._vaginaLabSyncSeq || !orb.isConnected) {
        instance.destroy();
        if (host.parentNode) host.parentNode.removeChild(host);
        Array.from(orb.children).forEach((child) => {
          if (child.getAttribute('data-somatic-fallback-hidden') === '1') {
            child.style.opacity = '';
            child.removeAttribute('data-somatic-fallback-hidden');
          }
        });
        return;
      }
      this._vaginaLabModule = instance;
      if (this._pendingVaginaLabTel) {
        instance.updateTelemetry(this._pendingVaginaLabTel);
      }
    } catch (err) {
      console.warn('[SomaticLowerModule] fallback to built-in SVG:', err);
      this._vaginaLabLoadFailed = true;
      this.destroyVaginaLabModule();
    } finally {
      if (this._vaginaLabMountingOrb === orb) {
        this._vaginaLabMountingOrb = null;
      }
    }
  }

  /**
   * 段落式強力慣性體感引擎 (Web Animations API)
   */
  startSomaticCycleLoop(hotspotLayer, tel) {
    this.stopSomaticCycleLoop();
    if (this.charVitalMode !== 'impact' || !tel || tel.somaticMode === 'idle') return;
    soundFX.preloadSomaticSounds();

    const orb = hotspotLayer.querySelector('#btn-char-vital-orb');
    if (!orb) return;

    this.somaticEngine.hooks = {
      resolveLiveTel: () => {
        const target = this._vitalLiveTarget;
        if (target?.virtualSt && target?.charDef) {
          return this.computeVitalTelemetry(target.charDef, target.virtualSt);
        }
        if (target?.charDef && this.activeRun) {
          const latestSt = StorageManager.getEffectiveStats(target.charDef, this.activeRun);
          return this.computeVitalTelemetry(target.charDef, latestSt);
        }
        return tel;
      },
      isAlive: (core) => {
        const sandboxHidden = document.getElementById('sandbox-view')?.classList.contains('hidden');
        const readerHidden = document.getElementById('reader-view')?.classList.contains('hidden');
        return Boolean(
          document.body.contains(core) &&
          this.charVitalMode === 'impact' &&
          ((!sandboxHidden && this.selectedStageCharId && !this.viewingMap) ||
            (!readerHidden && this.viewingReader))
        );
      },
      onScheduleAudio: (coreTrack, dur, somaticMode) => {
        this.scheduleSomaticKeyframeAudio(coreTrack, dur, somaticMode);
      },
      onPlayBreastSound: (soundType) => {
        if (soundType === 'slime_insert') soundFX.playSomaticSlimeInsert(0.45);
        else soundFX.playSomaticThudHeavy(0.45);
      },
      onPeakImpact: (impact) => {
        this.onSomaticPeakImpact(impact);
      }
    };
    this.somaticEngine.start(orb, tel);
  }

  /**
   * 呼吸與心跳模式的 8-bit 生理音效同步迴圈（依對應關鍵幀相位與 delta 百分比調整音量）
   */
  startVitalAmbientAudioLoop(hotspotLayer, tel) {
    if (!tel || (this.charVitalMode !== 'breath' && this.charVitalMode !== 'heart')) return;
    const orb = hotspotLayer.querySelector('#btn-char-vital-orb');
    if (!orb) return;

    const activeMode = this.charVitalMode;
    const cycleMs = Math.max(350, Math.round((activeMode === 'breath' ? tel.breathSec : tel.heartSec) * 1000));
    const arousal = tel.arousal || 0;

    const scheduleCycle = () => {
      const sandboxHidden = document.getElementById('sandbox-view')?.classList.contains('hidden');
      const readerHidden = document.getElementById('reader-view')?.classList.contains('hidden');
      const activeInSandbox = !sandboxHidden && this.selectedStageCharId && !this.viewingMap;
      const activeInReader = !readerHidden && this.viewingReader;
      if (!document.body.contains(orb) || (!activeInSandbox && !activeInReader) || this.charVitalMode !== activeMode) {
        return;
      }

      if (activeMode === 'breath') {
        // 呼吸關鍵幀 delta 與時長：吸入 (0%~38%, 0.86->1.08)，吐氣 (48%~100%, 1.06->0.86)
        const inhaleScale = Math.min(1.0, (0.22 / 0.25) * (0.65 + (arousal / 10) * 0.35));
        const exhaleScale = Math.min(1.0, (0.20 / 0.25) * (0.65 + (arousal / 10) * 0.35));
        const inhaleDurSec = Math.max(0.28, (cycleMs * 0.38) / 1000);
        const exhaleDurSec = Math.max(0.35, (cycleMs * 0.50) / 1000);
        soundFX.playBreathInhale(inhaleScale, inhaleDurSec);
        const exId = window.setTimeout(() => {
          if (this.charVitalMode === 'breath' && document.body.contains(orb)) {
            soundFX.playBreathExhale(exhaleScale, exhaleDurSec);
          }
        }, Math.round(cycleMs * 0.48));
        this.vitalAmbientTimers.push(exId);
      } else if (activeMode === 'heart') {
        // 心跳關鍵幀 delta 與時長：Lub (0%~11%, 0.96->1.07)，Dub (21%~31%, 0.98->1.03)
        const lubScale = Math.min(1.0, 0.45 + (0.11 / 0.15) * 0.55);
        const dubScale = Math.min(1.0, 0.30 + (0.05 / 0.15) * 0.55);
        const lubDurSec = clamp((cycleMs * 0.11) / 1000, 0.055, 0.13);
        const dubDurSec = clamp((cycleMs * 0.09) / 1000, 0.045, 0.10);
        soundFX.playHeartbeatPulse(lubScale, false, lubDurSec);
        const dubId = window.setTimeout(() => {
          if (this.charVitalMode === 'heart' && document.body.contains(orb)) {
            soundFX.playHeartbeatPulse(dubScale, true, dubDurSec);
          }
        }, Math.round(cycleMs * 0.21));
        this.vitalAmbientTimers.push(dubId);
      }

      const nextId = window.setTimeout(() => {
        scheduleCycle();
      }, cycleMs);
      this.vitalAmbientTimers.push(nextId);
    };

    scheduleCycle();
  }

  bindVitalOrbEvents(hotspotLayer, charDef = null, st = null) {
    const entries = st ? this.getAvailableVitalOrbEntries(st) : [
      { mode: 'breath', organ: '' },
      { mode: 'heart', organ: '' },
      { mode: 'impact', organ: 'oral' }
    ];
    if (this.charVitalMode === 'impact') {
      const stillValid = entries.some((e) => e.mode === 'impact' && e.organ === this.charVitalOrgan);
      if (!stillValid) {
        this.charVitalMode = 'breath';
        this.charVitalOrgan = 'oral';
      }
    }
    const tel = charDef && st ? this.computeVitalTelemetry(charDef, st) : null;
    this.startSomaticCycleLoop(hotspotLayer, tel);
    this.startVitalAmbientAudioLoop(hotspotLayer, tel);
    this.syncVaginaLabModule(hotspotLayer, tel);

    const orbEl = hotspotLayer.querySelector('#btn-char-vital-orb');
    if (orbEl) {
      const vitalTask = Boolean(charDef && this.activeRun && this.getCharTaskTargetFlags(this.activeRun, charDef).hasVitalTask);
      orbEl.classList.toggle('is-task-target', vitalTask);
    }

    orbEl?.addEventListener('click', () => {
      soundFX.playClick();
      const latestSt = charDef && this.activeRun ? StorageManager.getEffectiveStats(charDef, this.activeRun) : st;
      const order = latestSt ? this.getAvailableVitalOrbEntries(latestSt) : entries;
      const curIdx = order.findIndex(
        (e) => e.mode === this.charVitalMode && (this.charVitalMode !== 'impact' || e.organ === this.charVitalOrgan)
      );
      const nextIdx = curIdx >= 0 ? (curIdx + 1) % order.length : 0;
      const nextEntry = order[nextIdx];
      this.charVitalMode = nextEntry.mode;
      if (nextEntry.organ) this.charVitalOrgan = nextEntry.organ;
      if (charDef && this.activeRun) {
        this.advanceMysticTasks((t) => (t.type === 'daily_vital_peek' && t.params?.charId === charDef.id ? 1 : 0), this.activeRun);
      }
      const nextTel = charDef && latestSt ? this.computeVitalTelemetry(charDef, latestSt) : null;
      this.somaticEngine.somaticWasActive = false;
      this.somaticEngine.somaticLastScale = 0.92;
      this.stopSomaticCycleLoop();
      const wrap = hotspotLayer.querySelector('#char-vital-orb-wrap');
      if (wrap) {
        wrap.outerHTML = this.buildVitalOrbHtml(this.charVitalMode, nextTel);
        this.bindVitalOrbEvents(hotspotLayer, charDef, latestSt);
      }
      this.tutorial.notify('vital_toggled');
    });
  }

  refreshVitalOrbLive(hotspotLayer, charDef, st) {
    this.ensureValidVitalOrbMode(st);
    const nextTel = this.computeVitalTelemetry(charDef, st);
    const nextKind =
      nextTel.somaticMode === 'nipple_pull' || nextTel.somaticMode === 'breast_knead'
        ? 'breast'
        : nextTel.somaticMode === 'oral'
          ? 'oral'
          : nextTel.somaticMode === 'idle'
            ? 'idle'
            : 'vagina';
    const nextKey = `${charDef.id}|${this.charVitalMode}|${nextKind}|${nextTel.skinTone}|${nextTel.labiaAppearance}|${nextTel.lipColor}|${nextTel.breastSize ?? 1}|${nextTel.nippleAppearance ?? 1}`;
    const pageWrap = hotspotLayer.querySelector('.char-page-wrap');
    const wrap = hotspotLayer.querySelector('#char-vital-orb-wrap');
    if (!pageWrap || !wrap) return;

    const prevKey = pageWrap.getAttribute('data-vital-key');
    if (prevKey !== nextKey) {
      pageWrap.setAttribute('data-vital-key', nextKey);
      this.somaticEngine.somaticWasActive = false;
      this.somaticEngine.somaticLastScale = 0.92;
      this.stopSomaticCycleLoop();
      wrap.outerHTML = this.buildVitalOrbHtml(this.charVitalMode, nextTel);
      this.bindVitalOrbEvents(hotspotLayer, charDef, st);
      return;
    }

    const orb = wrap.querySelector('#btn-char-vital-orb');
    if (orb) {
      orb.style.setProperty('--vital-breath-dur', `${nextTel.breathSec}s`);
      orb.style.setProperty('--vital-heart-dur', `${nextTel.heartSec}s`);
      orb.style.setProperty('--vital-somatic-dur', `${nextTel.somaticSec}s`);
    }
    this.syncVaginaLabModule(hotspotLayer, nextTel);
    if (this.charVitalMode === 'impact') {
      const wasActive = this.somaticEngine.somaticWasActive;
      if (Boolean(nextTel.somaticPaused) === wasActive) {
        this.startSomaticCycleLoop(hotspotLayer, nextTel);
      }
    }
  }

  isBodyPartUnobserved(charDef, st, partId) {
    if (!charDef || !st || !partId) return false;
    const usedIds = new Set((st.usedActions || []).map((u) => String(u?.[0] ?? '')));
    let hasCandidate = false;
    for (const card of gameData.actionCards.values()) {
      const parents = Array.isArray(card.parentActions) ? card.parentActions : ['root'];
      if (!parents.includes('root')) continue;
      const kws = Array.isArray(card.keywords) ? card.keywords : [];
      if (!kws.includes(partId)) continue;
      if (this.calculateActionSpawnWeight(card, { charDef, st }) <= 0) continue;
      hasCandidate = true;
      if (usedIds.has(card.id)) return false;
    }
    return hasCandidate;
  }

  openCharacterAdvancedModal(hotspotLayer, charDef, st, allDisplayableParts, maskedSet, observeBodyPart) {
    const cname = i18n.resolve(charDef.name);
    const hasObservedThisPhase = Boolean(
      this.activeRun &&
      Array.isArray(this.activeRun.observedCharsInPhase) &&
      this.activeRun.observedCharsInPhase.includes(charDef.id)
    );
    const partObserveDisabled = !this.devOptionsEnabled && hasObservedThisPhase;
    const partsHtml = allDisplayableParts
      .map((pid) => {
        const label = i18n.getBodyPartName(pid, false);
        const isMasked = maskedSet.has(pid);
        const isUnobserved = !isMasked && this.isBodyPartUnobserved(charDef, st, pid);
        return `
          <button type="button" class="char-part-btn ${isMasked ? 'is-dev-masked' : ''} ${isUnobserved ? 'is-unobserved' : ''}" data-adv-partid="${pid}" ${partObserveDisabled ? 'disabled' : ''}>
            <span>${label}</span>
          </button>`;
      })
      .join('');

    const buildBodyHtml = () => {
      const latestSt = this.activeRun ? StorageManager.getEffectiveStats(charDef, this.activeRun) : st;
      const tel = this.computeVitalTelemetry(charDef, latestSt);
      return `
        <div class="char-adv-modal-stack">
          <div class="char-adv-section-title">${i18n.t('char_panel.adv_all_parts')}</div>
          <div class="char-parts-grid char-adv-parts-grid">${partsHtml}</div>
          ${this.devOptionsEnabled ? this.buildVitalTestPreviewMenuHtml(tel) : ''}
        </div>
      `;
    };

    const body = this.showModal(i18n.t('char_panel.adv_modal_title', { name: cname }), 'char_advanced', buildBodyHtml(), ['compact']);
    if (!body) return;

    const bindModalEvents = () => {
      body.querySelectorAll('[data-adv-partid]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const pid = /** @type {HTMLElement} */ (btn).dataset.advPartid;
          if (!pid) return;
          soundFX.playClick();
          this.closeModal();
          observeBodyPart(pid);
        });
      });

      if (this.devOptionsEnabled) {
        const latestSt = this.activeRun ? StorageManager.getEffectiveStats(charDef, this.activeRun) : st;
        this.bindVitalTestPreviewEvents(body, charDef, latestSt, {
          onLiveUpdate: () => {
            const curSt = this.activeRun ? StorageManager.getEffectiveStats(charDef, this.activeRun) : st;
            this.refreshVitalOrbLive(hotspotLayer, charDef, curSt);
            const titleSpan = body.querySelector('.vital-test-title span');
            if (titleSpan) {
              const t = this.computeVitalTelemetry(charDef, curSt);
              titleSpan.textContent = i18n.t('dev_tools.vital_title', {
                breath: t.breathSec,
                bpm: t.bpm,
                mode: t.somaticStyle || t.somaticMode,
                hz: t.somaticHz,
                sec: t.somaticSec
              });
            }
          },
          onStructureChange: () => {
            const curSt = this.activeRun ? StorageManager.getEffectiveStats(charDef, this.activeRun) : st;
            this.refreshVitalOrbLive(hotspotLayer, charDef, curSt);
            body.innerHTML = buildBodyHtml();
            bindModalEvents();
          }
        });
      }
    };

    bindModalEvents();
  }

  /* === [TEMP_TEST_MENU_START] 生理節律預覽測試選單（測試完成後可整段刪除） === */
  buildVitalTestPreviewMenuHtml(tel) {
    if (!this.devOptionsEnabled) return '';
    const somaticOpts = [
      { id: null, label: i18n.t('dev_tools.vital_mode_auto') },
      { id: 'idle', label: i18n.t('dev_tools.vital_mode_idle') },
      { id: 'masturbation', label: i18n.t('dev_tools.vital_mode_masturbation') },
      { id: 'oral', label: i18n.t('dev_tools.vital_mode_oral') },
      { id: 'nipple_pull', label: i18n.t('dev_tools.vital_mode_nipple_pull') },
      { id: 'breast_knead', label: i18n.t('dev_tools.vital_mode_breast_knead') },
      { id: 'insert', label: i18n.t('dev_tools.vital_mode_insert') },
      { id: 'insert_player', label: i18n.t('dev_tools.vital_mode_insert_player') },
      { id: 'orgasm', label: i18n.t('dev_tools.vital_mode_orgasm') }
    ];
    const somBtns = somaticOpts
      .map(
        (o) =>
          `<button type="button" class="vital-test-btn btn-test-somatic ${this.vitalTestOverride.somaticMode === o.id ? 'active' : ''}" data-somatic="${o.id ?? ''}">${o.label}</button>`
      )
      .join('');

    const curArousal = (this.vitalTestOverride.arousalLevel ?? tel.arousal ?? 0).toFixed(1);
    const arousalAutoActive = this.vitalTestOverride.arousalLevel === null;

    const mode = tel.somaticMode;
    const forceKind =
      mode === 'masturbation' || mode === 'insert' || mode === 'nipple_pull' || mode === 'breast_knead'
        ? 'char'
        : mode === 'oral' || mode === 'insert_player'
          ? 'player'
          : null;
    const forceRowHtml = forceKind
      ? (() => {
        const isChar = forceKind === 'char';
        const label = isChar ? i18n.t('dev_tools.force_char_label') : i18n.t('dev_tools.force_player_label');
        const autoLabel = isChar ? i18n.t('dev_tools.force_char_auto') : i18n.t('dev_tools.force_player_auto');
        const overrideVal = isChar ? this.vitalTestOverride.charForce : this.vitalTestOverride.playerForce;
        const curForce = Number(overrideVal ?? (isChar ? tel.charForce : tel.playerForce) ?? 5.0).toFixed(1);
        return `
            <div class="vital-test-row">
              ${label}：
              <button type="button" class="vital-test-btn btn-test-force-auto ${overrideVal === null ? 'active' : ''}" data-force-kind="${forceKind}">${autoLabel}</button>
              <input type="range" id="range-test-force" data-force-kind="${forceKind}" min="0" max="10" step="0.5" value="${curForce}" style="width:110px; vertical-align:middle;" />
              <span id="lbl-test-force">${curForce}</span>
            </div>
          `;
      })()
      : '';

    const curRodSize = this.vitalTestOverride.rodSize ?? MYSTIC_FORCE_ROD_HALF_WIDTH;

    return `
      <div class="vital-test-menu" id="vital-test-menu">
        <div class="vital-test-title">
          <span>[開發者選項] 呼吸:${tel.breathSec}s · 心跳:${tel.bpm}BPM · 體感:${tel.somaticStyle || tel.somaticMode}(${tel.somaticHz}Hz/${tel.somaticSec}s)</span>
        </div>
        <div class="vital-test-row">${somBtns}</div>
        <div class="vital-test-row">
          興奮程度：
          <button type="button" class="vital-test-btn btn-test-arousal-auto ${arousalAutoActive ? 'active' : ''}">依角色數值</button>
          <input type="range" id="range-test-arousal" min="0" max="10" step="0.5" value="${curArousal}" style="width:110px; vertical-align:middle;" />
          <span id="lbl-test-arousal">${curArousal}</span>
        </div>
        ${forceRowHtml}
        <div class="vital-test-row">
          棒狀尺寸：
          <input type="range" id="range-test-rodsize" min="1" max="5" step="0.5" value="${curRodSize}" style="width:110px; vertical-align:middle;" />
          <span id="lbl-test-rodsize">${curRodSize}</span>
        </div>
      </div>
    `;
  }

  bindVitalTestPreviewEvents(container, charDef, st, hooks = {}) {
    const onLive = hooks.onLiveUpdate || (() => this.refreshVitalOrbLive(container, charDef, st));
    const onRebuild = hooks.onStructureChange || (() => this.renderCharacterInspectorPage(container, charDef, st));

    container.querySelectorAll('.btn-test-somatic').forEach((btn) => {
      btn.addEventListener('click', () => {
        soundFX.playClick();
        const val = btn.dataset.somatic || null;
        this.vitalTestOverride.somaticMode = val;
        if (val && val !== 'idle') {
          this.charVitalMode = 'impact';
        } else {
          this.charVitalMode = 'breath';
        }
        onRebuild();
      });
    });

    container.querySelector('.btn-test-arousal-auto')?.addEventListener('click', () => {
      soundFX.playClick();
      this.vitalTestOverride.arousalLevel = null;
      onRebuild();
    });

    const arousalInput = /** @type {HTMLInputElement | null} */ (
      container.querySelector('#range-test-arousal')
    );
    const arousalLabel = container.querySelector('#lbl-test-arousal');
    const arousalAutoBtn = container.querySelector('.btn-test-arousal-auto');
    arousalInput?.addEventListener('input', () => {
      const nextVal = Number(arousalInput.value);
      this.vitalTestOverride.arousalLevel = nextVal;
      if (arousalLabel) arousalLabel.textContent = nextVal.toFixed(1);
      arousalAutoBtn?.classList.remove('active');
      onLive();
    });
    arousalInput?.addEventListener('change', () => {
      this.vitalTestOverride.arousalLevel = Number(arousalInput.value);
      onLive();
    });

    container.querySelector('.btn-test-force-auto')?.addEventListener('click', (e) => {
      soundFX.playClick();
      const kind = /** @type {HTMLElement} */ (e.currentTarget).dataset.forceKind;
      if (kind === 'char') this.vitalTestOverride.charForce = null;
      else if (kind === 'player') this.vitalTestOverride.playerForce = null;
      onRebuild();
    });

    const forceInput = /** @type {HTMLInputElement | null} */ (
      container.querySelector('#range-test-force')
    );
    const forceLabel = container.querySelector('#lbl-test-force');
    const forceAutoBtn = container.querySelector('.btn-test-force-auto');
    forceInput?.addEventListener('input', () => {
      const kind = forceInput.dataset.forceKind;
      const nextVal = Number(forceInput.value);
      if (kind === 'char') this.vitalTestOverride.charForce = nextVal;
      else if (kind === 'player') this.vitalTestOverride.playerForce = nextVal;
      if (forceLabel) forceLabel.textContent = nextVal.toFixed(1);
      forceAutoBtn?.classList.remove('active');
      onLive();
    });
    forceInput?.addEventListener('change', () => {
      const kind = forceInput.dataset.forceKind;
      const nextVal = Number(forceInput.value);
      if (kind === 'char') this.vitalTestOverride.charForce = nextVal;
      else if (kind === 'player') this.vitalTestOverride.playerForce = nextVal;
      onLive();
    });

    const rodInput = /** @type {HTMLInputElement | null} */ (
      container.querySelector('#range-test-rodsize')
    );
    const rodLabel = container.querySelector('#lbl-test-rodsize');
    rodInput?.addEventListener('input', () => {
      const nextSize = Number(rodInput.value) || MYSTIC_FORCE_ROD_HALF_WIDTH;
      this.vitalTestOverride.rodSize = nextSize;
      if (rodLabel) rodLabel.textContent = String(nextSize);
      onLive();
    });
    rodInput?.addEventListener('change', () => {
      const nextSize = Number(rodInput.value) || MYSTIC_FORCE_ROD_HALF_WIDTH;
      this.vitalTestOverride.rodSize = nextSize;
      onLive();
    });
  }
  /* === [TEMP_TEST_MENU_END] === */

  getCharacterCurrentSceneId(_charDef, st, run) {
    const cur = typeof st.currentSceneId === 'string' ? st.currentSceneId : '';
    if (cur && run.enabledSceneIds.includes(cur)) return cur;
    return run.enabledSceneIds[0] || run.currentSceneId;
  }

  renderSandboxView() {
    if (!this.activeRun) return;
    const run = this.activeRun;
    const scene = gameData.scenes.get(run.currentSceneId);

    this.setText('sandbox-day-badge', i18n.t('sandbox.day_badge', { day: run.day }));
    this.setText('sandbox-phase-name', i18n.t(`phases.${run.phase}`));
    this.setText('btn-sandbox-timemachine', i18n.t('sandbox.btn_timemachine'));
    const btnTimeMachine = /** @type {HTMLButtonElement | null} */ (document.getElementById('btn-sandbox-timemachine'));
    if (btnTimeMachine) {
      btnTimeMachine.disabled = !this.getTimeMachineUnlockState().currentPhase;
    }
    this.setText('btn-sandbox-title', i18n.t('sandbox.return_title'));

    const pipsEl = document.getElementById('sandbox-phase-pips');
    if (pipsEl) {
      pipsEl.innerHTML = [1, 2, 3, 4, 5, 6]
        .map(
          (p) =>
            `<span class="phase-pip ${p === run.phase ? 'current' : p < run.phase ? 'passed' : ''}">${p}</span>`
        )
        .join('');
    }

    const viewportEl = document.getElementById('sandbox-viewport');
    const bgSvg = document.getElementById('viewport-bg-svg');
    const hotspotLayer = document.getElementById('sandbox-hotspot-layer');
    const charPanel = document.getElementById('sandbox-char-panel');

    const btnMap = document.getElementById('btn-act-map');
    const btnObserveNext = document.getElementById('btn-act-observe-next');
    const btnIntervene = document.getElementById('btn-act-intervene');
    const btnWait = document.getElementById('btn-act-wait');

    const rawSelectedChar =
      !this.viewingMap && this.selectedStageCharId
        ? gameData.characters.get(this.selectedStageCharId)
        : undefined;
    const selectedChar =
      rawSelectedChar &&
        this.getCharacterCurrentSceneId(
          rawSelectedChar,
          StorageManager.getEffectiveStats(rawSelectedChar, run),
          run
        ) === run.currentSceneId
        ? rawSelectedChar
        : undefined;

    if (!selectedChar && this.selectedStageCharId) {
      this.selectedStageCharId = null;
    }

    if (viewportEl) {
      viewportEl.dataset.phase = String(run.phase || 1);
    }

    const nextViewMode = this.viewingMap ? 'map' : `scene:${run.currentSceneId}`;
    if (hotspotLayer && this.lastSandboxViewMode !== nextViewMode) {
      hotspotLayer.classList.remove('view-fade');
      void hotspotLayer.offsetWidth;
      hotspotLayer.classList.add('view-fade');
      this.lastSandboxViewMode = nextViewMode;
    }

    if (this.viewingMap && hotspotLayer) {
      this.stopSomaticCycleLoop();
      charPanel?.classList.add('is-collapsed');
      charPanel?.classList.remove('is-scrollable');
      charPanel?.setAttribute('aria-hidden', 'true');
      viewportEl?.classList.add('map-mode');
      viewportEl?.classList.remove('has-scene-decor');
      bgSvg?.classList.add('hidden');
      this.setText('sandbox-scene-title', i18n.t('sandbox.map_title'));

      this.renderWorldMapView(hotspotLayer, run);
      this.renderMapCharLocator(run);

      btnMap?.classList.remove('hidden');
      btnObserveNext?.classList.add('hidden');
      btnIntervene?.classList.add('hidden');
      btnWait?.classList.remove('hidden');
      if (btnMap) /** @type {HTMLButtonElement} */ (btnMap).disabled = this.isPhaseTransitioning;
      if (btnWait) /** @type {HTMLButtonElement} */ (btnWait).disabled = Boolean(this.isRewindingPhase);
      this.setText('btn-act-map', this.viewingMystic ? i18n.t('sandbox.btn_map') : i18n.t('sandbox.btn_back_scene'));
      if (this.viewingMystic) {
        this.renderMysticPowerPanel();
      }
      this.setText(
        'btn-act-wait',
        this.isPhaseTransitioning ? i18n.t('sandbox.btn_cancel_phase') : i18n.t('sandbox.btn_next_phase')
      );
    } else {
      this.renderMapCharLocator(run);
      viewportEl?.classList.remove('map-mode', 'has-scene-decor');
      bgSvg?.classList.remove('hidden');
      this.setText('sandbox-scene-title', scene ? i18n.resolve(scene.name) : run.currentSceneId);

      if (hotspotLayer && scene) {
        const scenePlacements = this.getSceneHotspotPlacements(run, scene.id);
        const placementByHs = new Map(scenePlacements.map((p) => [p.hsId, p.placement]));
        const hasSceneDecor = scenePlacements.some(
          (p) => p.placement.itemType === 'decor' && p.placement.scope === 'scene'
        );
        viewportEl?.classList.toggle('has-scene-decor', hasSceneDecor);

        const charsHere = run.enabledCharIds
          .map((cid) => gameData.characters.get(cid))
          .filter((c) => {
            if (!c) return false;
            const st = StorageManager.getEffectiveStats(c, run);
            return this.getCharacterCurrentSceneId(c, st, run) === run.currentSceneId;
          });

        this.ensureMysticTasksUpToDate(run);
        const phaseKey = `${run.day}-${run.phase}`;
        if (charsHere.length >= 2) {
          if (!Array.isArray(run.mysticTasks.gatheringSeenKeys)) run.mysticTasks.gatheringSeenKeys = [];
          const gKey = `${phaseKey}::${scene.id}`;
          if (!run.mysticTasks.gatheringSeenKeys.includes(gKey)) {
            run.mysticTasks.gatheringSeenKeys.push(gKey);
            this.advanceMysticTasks((t) => (t.type === 'weekly_witness_gathering' ? 1 : 0), run);
          }
        }
        const isOutdoorScene =
          ['scene_garden', 'scene_market', 'scene_park'].includes(scene.id) ||
          (scene.hotspots || []).some((h) => Array.isArray(h.targetTypes) && h.targetTypes.includes('outing'));
        if (isOutdoorScene) {
          if (!Array.isArray(run.mysticTasks.outdoorSeenKeys)) run.mysticTasks.outdoorSeenKeys = [];
          for (const c of charsHere) {
            const st = StorageManager.getEffectiveStats(c, run);
            const eq = this.getEffectiveEquippedCostumes(st);
            const worn = ['top', 'bottom', 'bra', 'panties'].filter((s) => Boolean(eq[s])).length;
            if (worn < 4) {
              const oKey = `${phaseKey}::${c.id}`;
              if (!run.mysticTasks.outdoorSeenKeys.includes(oKey)) {
                run.mysticTasks.outdoorSeenKeys.push(oKey);
                this.advanceMysticTasks((t) => (t.type === 'weekly_outdoor_exposure' ? 1 : 0), run);
              }
            }
          }
        }

        const hotspotPins = scene.hotspots
          .map((hs) => {
            const pl = placementByHs.get(hs.id);
            const state = pl ? this.getPlacementBadgeState(pl) : '';
            const cls = [
              'hotspot-pin',
              this.selectedHotspotId === hs.id ? 'selected' : '',
              pl ? `has-item is-${state}` : hasSceneDecor ? 'in-scene-decor' : ''
            ]
              .filter(Boolean)
              .join(' ');
            const spark = pl ? this.buildMysticSparkBadgeHtml(state, 'hotspot-item-spark') : '';
            return `
            <button class="${cls}" style="left:${hs.x}%; top:${hs.y}%;" data-hsid="${hs.id}">
              ◆ ${i18n.resolve(hs.name)}${spark}
            </button>`;
          })
          .join('');

        const renderCharCard = (c, st) => {
          const uncontacted = this.isCharUncontactedInPhase(run, c.id);
          const hasTaskTarget = this.getCharTaskTargetFlags(run, c).hasAnyCharHighlight;
          const badgeHtml = hasTaskTarget
            ? '<span class="task-target-badge char-stage-bang" aria-hidden="true"></span>'
            : uncontacted
              ? '<span class="uncontacted-bang char-stage-bang" aria-hidden="true">!</span>'
              : '';
          return `
          <button class="char-stage-card ${this.selectedStageCharId === c.id ? 'selected' : ''} ${!hasTaskTarget && uncontacted ? 'is-uncontacted' : ''}" data-charid="${c.id}">
            ${badgeHtml}
            ${this.buildCharacterSwatchIconSvg(st)}
            <div class="char-stage-info">
              <strong>${i18n.resolve(c.name)}</strong>
            </div>
          </button>`;
        };

        const hotspotGroups = new Map();
        const unanchoredCards = [];
        for (const c of charsHere) {
          const st = StorageManager.getEffectiveStats(c, run);
          const hsId = typeof st.currentHotspotId === 'string' ? st.currentHotspotId : '';
          const hs = hsId ? scene.hotspots.find((h) => h.id === hsId) : null;
          if (hs) {
            if (!hotspotGroups.has(hs.id)) hotspotGroups.set(hs.id, { hs, cards: [] });
            hotspotGroups.get(hs.id).cards.push(renderCharCard(c, st));
          } else {
            unanchoredCards.push(renderCharCard(c, st));
          }
        }

        const anchoredHtml = Array.from(hotspotGroups.values())
          .map(
            ({ hs, cards }) => `
            <div class="char-stage-group" data-anchor-hsid="${hs.id}" style="left:${hs.x}%; top:${hs.y}%;">
              ${cards.join('')}
            </div>`
          )
          .join('');
        const dockHtml =
          unanchoredCards.length > 0 ? `<div class="char-stage-dock">${unanchoredCards.join('')}</div>` : '';

        hotspotLayer.innerHTML = `${hotspotPins}${anchoredHtml}${dockHtml}`;

        // 角色圖層自動避讓（上 → 下 → 左 → 右），避免遮擋其他熱區或超出畫面邊界
        const layerW = hotspotLayer.clientWidth;
        const layerH = hotspotLayer.clientHeight;
        const groupEls = /** @type {NodeListOf<HTMLElement>} */ (
          hotspotLayer.querySelectorAll('.char-stage-group[data-anchor-hsid]')
        );
        if (layerW > 0 && layerH > 0 && groupEls.length > 0) {
          const pinRects = new Map();
          hotspotLayer.querySelectorAll('.hotspot-pin[data-hsid]').forEach((el) => {
            const pin = /** @type {HTMLElement} */ (el);
            const w = pin.offsetWidth || 64;
            const h = pin.offsetHeight || 26;
            const cx = (parseFloat(pin.style.left) / 100) * layerW;
            const cy = (parseFloat(pin.style.top) / 100) * layerH;
            pinRects.set(pin.dataset.hsid || '', {
              l: cx - w / 2,
              t: cy - h / 2,
              r: cx + w / 2,
              b: cy + h / 2,
              cx,
              cy,
              w,
              h
            });
          });
          const occupiedRects = [];
          const rectOverlap = (a, b) =>
            Math.max(0, Math.min(a.r, b.r) - Math.max(a.l, b.l)) *
            Math.max(0, Math.min(a.b, b.b) - Math.max(a.t, b.t));

          groupEls.forEach((grp) => {
            const anchorId = grp.dataset.anchorHsid || '';
            const anchor = pinRects.get(anchorId);
            const gW = grp.offsetWidth || 80;
            const gH = grp.offsetHeight || 48;
            if (!anchor) return;
            const gap = 8;
            const pad = 6;
            const candidates = [
              { l: anchor.cx - gW / 2, t: anchor.t - gap - gH },
              { l: anchor.cx - gW / 2, t: anchor.b + gap },
              { l: anchor.l - gap - gW, t: anchor.cy - gH / 2 },
              { l: anchor.r + gap, t: anchor.cy - gH / 2 }
            ];
            let best = candidates[0];
            let bestScore = Infinity;
            for (let i = 0; i < candidates.length; i++) {
              const cand = candidates[i];
              const cl = Math.max(pad, Math.min(layerW - gW - pad, cand.l));
              const ct = Math.max(pad, Math.min(layerH - gH - pad, cand.t));
              const box = { l: cl, t: ct, r: cl + gW, b: ct + gH };
              const outPenalty =
                (Math.max(0, pad - cand.l) +
                  Math.max(0, cand.l + gW - (layerW - pad)) +
                  Math.max(0, pad - cand.t) +
                  Math.max(0, cand.t + gH - (layerH - pad))) *
                40;
              let overlapPenalty = 0;
              pinRects.forEach((pr) => {
                overlapPenalty += rectOverlap(box, pr);
              });
              for (const occ of occupiedRects) {
                overlapPenalty += rectOverlap(box, occ);
              }
              const score = overlapPenalty + outPenalty + i * 0.1;
              if (score < bestScore) {
                bestScore = score;
                best = { l: cl, t: ct };
              }
            }
            const targetCx = best.l + gW / 2;
            const targetCy = best.t + gH / 2;
            const dx = Math.round(targetCx - anchor.cx);
            const dy = Math.round(targetCy - anchor.cy);
            grp.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
            occupiedRects.push({ l: best.l, t: best.t, r: best.l + gW, b: best.t + gH });
          });
        }

        /** @type {NodeListOf<HTMLElement>} */ (hotspotLayer.querySelectorAll('.hotspot-pin')).forEach((btn) => {
          btn.addEventListener('click', () => {
            const hsid = btn.dataset.hsid;
            const hs = scene.hotspots.find((h) => h.id === hsid);
            if (!hs) return;
            soundFX.playClick();
            this.selectedHotspotId = hsid || null;
            this.selectedStageCharId = null;
            this.stopSomaticCycleLoop();
            this.appendLog(['h', scene.id, hs.id]);
            this.advanceMysticTasks((t) => (t.type === 'daily_inspect_hotspot' && t.params?.hotspotId === hs.id ? 1 : 0), run);
            this.renderSandboxView();
            this.tutorial.notify('hotspot_inspected', { sceneId: scene.id, hotspotId: hs.id });
          });
        });

        /** @type {NodeListOf<HTMLElement>} */ (hotspotLayer.querySelectorAll('.char-stage-card')).forEach((btn) => {
          btn.addEventListener('click', () => {
            const cid = btn.dataset.charid;
            const c = cid ? gameData.characters.get(cid) : undefined;
            if (!c) return;
            soundFX.playClick();
            this.selectedStageCharId = cid || null;
            this.selectedHotspotId = null;
            this.handleStageCharToyPickup(run, c);
            this.appendLog(['b', c.id]);
            this.renderSandboxView();
          });
        });

        hotspotLayer.onclick = (e) => {
          const targetEl = /** @type {HTMLElement | null} */ (e.target);
          if (targetEl?.closest('.hotspot-pin, .char-stage-card')) return;
          if (!this.selectedHotspotId && !this.selectedStageCharId) return;
          this.selectedHotspotId = null;
          this.selectedStageCharId = null;
          this.stopSomaticCycleLoop();
          charPanel?.classList.add('is-collapsed');
          charPanel?.classList.remove('is-scrollable');
          charPanel?.setAttribute('aria-hidden', 'true');
          hotspotLayer.querySelectorAll('.hotspot-pin, .char-stage-card').forEach((el) => {
            el.classList.remove('selected');
          });
          this.syncSandboxActionDeckButtons();
        };
      }

      const selectedHotspot =
        !selectedChar && this.selectedHotspotId && scene
          ? (scene.hotspots || []).find((h) => h.id === this.selectedHotspotId) || null
          : null;

      if ((selectedChar || selectedHotspot) && charPanel) {
        const wasCollapsed = charPanel.classList.contains('is-collapsed');
        if (selectedChar) {
          const st = StorageManager.getEffectiveStats(selectedChar, run);
          this.renderCharacterInspectorPage(charPanel, selectedChar, st);
        } else if (selectedHotspot && scene) {
          this.stopSomaticCycleLoop();
          this.renderHotspotItemPanel(charPanel, scene, selectedHotspot, run);
        }
        charPanel.classList.remove('is-collapsed');
        charPanel.setAttribute('aria-hidden', 'false');
        if (this._charPanelScrollTimer) {
          window.clearTimeout(this._charPanelScrollTimer);
          this._charPanelScrollTimer = null;
        }
        const enableScrollIfNeeded = () => {
          if (charPanel.classList.contains('is-collapsed')) return;
          const wrap = charPanel.querySelector('.char-page-wrap, .hotspot-panel-wrap');
          const needsScroll = Boolean(wrap && wrap.scrollHeight > wrap.clientHeight + 1);
          charPanel.classList.toggle('is-scrollable', needsScroll);
        };
        if (wasCollapsed) {
          charPanel.classList.remove('is-scrollable');
          const onExpandEnd = (ev) => {
            if (ev.target !== charPanel || (ev.propertyName !== 'flex-basis' && ev.propertyName !== 'height')) return;
            charPanel.removeEventListener('transitionend', onExpandEnd);
            if (this._charPanelScrollTimer) {
              window.clearTimeout(this._charPanelScrollTimer);
              this._charPanelScrollTimer = null;
            }
            enableScrollIfNeeded();
          };
          charPanel.addEventListener('transitionend', onExpandEnd);
          this._charPanelScrollTimer = window.setTimeout(() => {
            charPanel.removeEventListener('transitionend', onExpandEnd);
            this._charPanelScrollTimer = null;
            enableScrollIfNeeded();
          }, 260);
        } else {
          enableScrollIfNeeded();
        }
        this.syncSandboxActionDeckButtons();
      } else {
        this.stopSomaticCycleLoop();
        charPanel?.classList.add('is-collapsed');
        charPanel?.classList.remove('is-scrollable');
        charPanel?.setAttribute('aria-hidden', 'true');
        this.syncSandboxActionDeckButtons();
      }
    }

    const consoleEl = document.getElementById('sandbox-log-console');
    if (consoleEl) {
      const startIdx = Math.max(0, run.logs.length - MAX_RUN_LOGS);
      consoleEl.innerHTML = run.logs
        .slice(startIdx)
        .map((entry, offset) => {
          const line = this.resolveLogText(entry);
          const absIdx = startIdx + offset;
          const isTyping = absIdx === this.typingTargetIndex;
          const displayLine = isTyping
            ? this.typingFullChars.slice(0, this.typingCharCount).join('')
            : line;
          const { html, charColor, entryCls } = this.formatLogEntry(displayLine, line, isTyping);
          const styleAttr = charColor ? ` style="--log-char-color:${charColor};"` : '';
          return `<div class="${entryCls}"${styleAttr}>${html}</div>`;
        })
        .reverse()
        .join('');
      consoleEl.scrollTop = 0;
    }
    if (this.tutorial.isActive() || this.tutorial.isSandboxFreeMode()) {
      this.tutorial.syncWaitButton();
    }
    this.tutorial.scheduleRefresh();
  }

  renderMapCharLocator(run) {
    const locator = document.getElementById('map-char-locator');
    const toggleBtn = document.getElementById('btn-map-char-toggle');
    const drawer = document.getElementById('map-char-drawer');
    if (!locator || !drawer) return;

    locator.classList.remove('hidden');
    locator.classList.toggle('is-expanded', this.mapCharDrawerExpanded);

    let uncontactedCount = 0;
    const itemsHtml = (run.enabledCharIds || [])
      .map((cid) => {
        const c = gameData.characters.get(cid);
        if (!c) return '';
        const st = StorageManager.getEffectiveStats(c, run);
        const cname = i18n.resolve(c.name);
        const uncontacted = this.isCharUncontactedInPhase(run, c.id);
        const hasTaskTarget = this.getCharTaskTargetFlags(run, c).hasAnyCharHighlight;
        if (uncontacted) uncontactedCount += 1;
        const badgeHtml = hasTaskTarget
          ? '<span class="task-target-badge locator-item-bang" aria-hidden="true"></span>'
          : uncontacted
            ? '<span class="uncontacted-bang locator-item-bang" aria-hidden="true">!</span>'
            : '';
        return `
          <button type="button" class="map-char-locator-item ${!hasTaskTarget && uncontacted ? 'is-uncontacted' : ''}" data-locator-charid="${c.id}">
            ${this.buildCharacterSwatchIconSvg(st)}
            <span>${cname}</span>
            ${badgeHtml}
          </button>`;
      })
      .join('');
    if (toggleBtn) {
      const arrow = this.mapCharDrawerExpanded ? '▲' : '▼';
      toggleBtn.classList.toggle('has-uncontacted', uncontactedCount > 0);
      toggleBtn.innerHTML =
        uncontactedCount > 0
          ? `${arrow} <span class="uncontacted-bang-inline" aria-hidden="true">!</span><span class="uncontacted-count">${uncontactedCount}</span>`
          : arrow;
    }
    drawer.innerHTML = itemsHtml;

    drawer.querySelectorAll('.map-char-locator-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this.isPhaseTransitioning || !this.activeRun) return;
        const cid = /** @type {HTMLElement} */ (btn).dataset.locatorCharid;
        const c = cid ? gameData.characters.get(cid) : null;
        if (!c) return;
        const st = StorageManager.getEffectiveStats(c, this.activeRun);
        const targetSid = this.getCharacterCurrentSceneId(c, st, this.activeRun);
        soundFX.playConfirm();
        this.viewingMap = false;
        this.activeRun.currentSceneId = targetSid;
        this.selectedHotspotId = null;
        this.selectedStageCharId = c.id;
        this.handleStageCharToyPickup(this.activeRun, c);
        this.appendLog(['b', c.id]);
        this.renderSandboxView();
        this.tutorial.notify('char_selected', { charId: c.id });
      });
    });
  }

  renderWorldMapView(hotspotLayer, run) {
    if (this._mapResizeObserver) {
      this._mapResizeObserver.disconnect();
      this._mapResizeObserver = null;
    }
    const viewW = Math.max(480, hotspotLayer.clientWidth || 720);
    const viewH = Math.max(260, hotspotLayer.clientHeight || 360);

    const enabledSet = new Set(run.enabledSceneIds);
    const charsByScene = new Map();
    for (const cid of run.enabledCharIds) {
      const c = gameData.characters.get(cid);
      if (!c) continue;
      const st = StorageManager.getEffectiveStats(c, run);
      const cSid = this.getCharacterCurrentSceneId(c, st, run);
      if (!charsByScene.has(cSid)) charsByScene.set(cSid, []);
      charsByScene.get(cSid).push({ c, st });
    }

    const layoutNodes = [];
    for (const sid of run.enabledSceneIds) {
      if (!gameData.scenes.has(sid)) continue;
      layoutNodes.push({
        id: sid,
        w: 122,
        h: 58
      });
    }

    const savedLayout = run.mapLayout;
    const hasSavedLayout = Boolean(
      savedLayout &&
      typeof savedLayout.width === 'number' &&
      typeof savedLayout.height === 'number' &&
      savedLayout.positions &&
      layoutNodes.every((n) => {
        const p = savedLayout.positions[n.id];
        return p && typeof p.x === 'number' && typeof p.y === 'number';
      })
    );

    // 畫布大小略大於可視範圍，維持緊湊同時保留拖曳空間（建立後即固定）
    const mapW = hasSavedLayout && savedLayout
      ? savedLayout.width
      : Math.round(Math.max(viewW * 1.05, 640, layoutNodes.length * 60));
    const mapH = hasSavedLayout && savedLayout
      ? savedLayout.height
      : Math.round(Math.max(viewH * 1.12, 320, layoutNodes.length * 32));

    const drawnEdges = new Set();
    /** @type {Array<[string, string]>} */
    const edges = [];
    for (const sid of run.enabledSceneIds) {
      const s = gameData.scenes.get(sid);
      if (!s) continue;
      for (const targetId of s.connectedScenes || []) {
        if (!enabledSet.has(targetId) || targetId === sid) continue;
        const edgeKey = [sid, targetId].sort().join('--');
        if (drawnEdges.has(edgeKey)) continue;
        drawnEdges.add(edgeKey);
        edges.push([sid, targetId]);
      }
    }

    const placed =
      hasSavedLayout && savedLayout
        ? layoutNodes.map((n) => ({
          id: n.id,
          x: savedLayout.positions[n.id].x,
          y: savedLayout.positions[n.id].y,
          w: n.w,
          h: n.h
        }))
        : computeForceMapLayout({
          nodes: layoutNodes,
          edges,
          width: mapW,
          height: mapH,
          padding: 10,
          iterations: 120,
          angleOffset: ((Number(run.runSeed ?? run.phaseSeed ?? 0) >>> 0) / 0x100000000) * Math.PI * 2
        });
    const posById = new Map(placed.map((n) => [n.id, n]));

    const buildEdgeLinesHtml = () =>
      edges
        .map(([u, v], idx) => {
          const p1 = posById.get(u);
          const p2 = posById.get(v);
          if (!p1 || !p2) return '';
          return `<line class="world-map-edge" data-edge-idx="${idx}" data-u="${u}" data-v="${v}" x1="${p1.x.toFixed(1)}" y1="${p1.y.toFixed(1)}" x2="${p2.x.toFixed(1)}" y2="${p2.y.toFixed(1)}" />`;
        })
        .join('');

    const nodesHtml = layoutNodes
      .map(({ id: sid }) => {
        const s = gameData.scenes.get(sid);
        const pos = posById.get(sid);
        if (!s || !pos) return '';
        const isCurrent = sid === run.currentSceneId;
        const sceneChars = charsByScene.get(sid) || [];
        const hasTaskInScene = sceneChars.some(({ c }) => this.getCharTaskTargetFlags(run, c).hasAnyCharHighlight);
        const hasUncontacted = sceneChars.some(({ c }) => this.isCharUncontactedInPhase(run, c.id));
        const avatarsHtml = sceneChars
          .map(({ c, st }) => {
            const movedCls = this.recentlyMovedCharIds.has(c.id) ? ' class="just-moved"' : '';
            return `<span data-map-charid="${c.id}"${movedCls}>${this.buildCharacterSwatchIconSvg(st)}</span>`;
          })
          .join('');
        const leftPx = Math.round(pos.x - pos.w / 2);
        const topPx = Math.round(pos.y - pos.h / 2);
        const scPlacements = this.getSceneHotspotPlacements(run, sid);
        let mapSparkHtml = '';
        if (scPlacements.length > 0) {
          const hasPending = scPlacements.some((p) => this.getPlacementBadgeState(p.placement) === 'pending');
          mapSparkHtml = this.buildMysticSparkBadgeHtml(hasPending ? 'pending' : 'applied', 'map-node-spark');
        }
        const mapBangHtml = hasTaskInScene
          ? '<span class="task-target-badge map-node-bang" aria-hidden="true"></span>'
          : hasUncontacted
            ? '<span class="uncontacted-bang map-node-bang" aria-hidden="true">!</span>'
            : '';
        return `
        <button type="button" class="map-node-card ${isCurrent ? 'current' : ''} ${hasTaskInScene || hasUncontacted ? 'has-uncontacted' : ''}" style="left:${leftPx}px; top:${topPx}px;" data-sid="${sid}">
          ${mapBangHtml}
          ${mapSparkHtml}
          <span>${i18n.resolve(s.name)}</span>
          ${avatarsHtml ? `<div class="map-node-avatars">${avatarsHtml}</div>` : ''}
        </button>`;
      })
      .join('');
    this.recentlyMovedCharIds.clear();

    hotspotLayer.onclick = null;
    hotspotLayer.innerHTML = `
      <div class="world-map-viewport" id="world-map-viewport">
        <div class="world-map-stage" id="world-map-stage" style="width:${mapW}px; height:${mapH}px;">
          <svg class="world-map-edges" viewBox="0 0 ${mapW} ${mapH}" aria-hidden="true">
            ${buildEdgeLinesHtml()}
          </svg>
          ${nodesHtml}
        </div>
      </div>
    `;

    // 依瀏覽器實際渲染出的卡片寬高對齊中心點；僅在首次建立佈局時執行碰撞消解並鎖定座標
    const cardEls = /** @type {HTMLElement[]} */ (
      Array.from(hotspotLayer.querySelectorAll('.map-node-card'))
    );
    const measuredNodes = cardEls
      .map((el) => {
        const sid = el.dataset.sid || '';
        const p = posById.get(sid);
        if (!p) return null;
        return {
          id: sid,
          x: p.x,
          y: p.y,
          w: el.offsetWidth || p.w,
          h: hasSavedLayout ? el.offsetHeight || p.h : Math.max(el.offsetHeight || p.h, p.h),
          actualH: el.offsetHeight || p.h,
          el
        };
      })
      .filter((x) => Boolean(x));

    if (measuredNodes.length > 0 && measuredNodes.some((n) => n && n.el.offsetWidth > 0)) {
      if (!hasSavedLayout) {
        resolveRectCollisions(/** @type {any} */(measuredNodes), mapW, mapH, 8, 24);
        /** @type {Record<string, { x: number, y: number }>} */
        const lockedPositions = {};
        for (const n of measuredNodes) {
          if (!n) continue;
          lockedPositions[n.id] = {
            x: Math.round(n.x * 10) / 10,
            y: Math.round(n.y * 10) / 10
          };
          const p = posById.get(n.id);
          if (p) {
            p.x = lockedPositions[n.id].x;
            p.y = lockedPositions[n.id].y;
          }
        }
        run.mapLayout = {
          width: mapW,
          height: mapH,
          positions: lockedPositions
        };
        StorageManager.saveActiveRun(run);
      }

      for (const n of measuredNodes) {
        if (!n) continue;
        const leftPx = Math.round(n.x - n.w / 2);
        const topPx = Math.round(n.y - n.actualH / 2);
        n.el.style.left = `${leftPx}px`;
        n.el.style.top = `${topPx}px`;
      }
      hotspotLayer.querySelectorAll('.world-map-edge').forEach((lineEl) => {
        const u = lineEl.getAttribute('data-u') || '';
        const v = lineEl.getAttribute('data-v') || '';
        const p1 = posById.get(u);
        const p2 = posById.get(v);
        if (p1 && p2) {
          lineEl.setAttribute('x1', String(Math.round(p1.x)));
          lineEl.setAttribute('y1', String(Math.round(p1.y)));
          lineEl.setAttribute('x2', String(Math.round(p2.x)));
          lineEl.setAttribute('y2', String(Math.round(p2.y)));
        }
      });
    } else if (!hasSavedLayout && placed.length > 0) {
      /** @type {Record<string, { x: number, y: number }>} */
      const fallbackPositions = {};
      for (const p of placed) {
        fallbackPositions[p.id] = {
          x: Math.round(p.x * 10) / 10,
          y: Math.round(p.y * 10) / 10
        };
      }
      run.mapLayout = {
        width: mapW,
        height: mapH,
        positions: fallbackPositions
      };
      StorageManager.saveActiveRun(run);
    }

    // 依完整地圖節點實際包圍盒計算邊緣出血與回彈範圍
    const mapViewport = /** @type {HTMLElement | null} */ (
      hotspotLayer.querySelector('#world-map-viewport')
    );
    const mapStage = /** @type {HTMLElement | null} */ (
      hotspotLayer.querySelector('#world-map-stage')
    );
    let contentMinX = 0;
    let contentMaxX = mapW;
    let contentMinY = 0;
    let contentMaxY = mapH;
    const validMeasured = measuredNodes.filter((n) => Boolean(n));
    if (validMeasured.length > 0) {
      contentMinX = Math.min(...validMeasured.map((n) => /** @type {any} */(n).x - /** @type {any} */ (n).w / 2));
      contentMaxX = Math.max(...validMeasured.map((n) => /** @type {any} */(n).x + /** @type {any} */ (n).w / 2));
      contentMinY = Math.min(...validMeasured.map((n) => /** @type {any} */(n).y - /** @type {any} */ (n).actualH / 2));
      contentMaxY = Math.max(...validMeasured.map((n) => /** @type {any} */(n).y + /** @type {any} */ (n).actualH / 2));
    }
    const bleed = 28;
    const computeAxisPanBounds = (cMin, cMax, viewSize) => {
      if (cMax - cMin + bleed * 2 <= viewSize) {
        const centered = Math.round((viewSize - (cMin + cMax)) / 2);
        return { min: centered, max: centered };
      }
      return {
        min: Math.round(viewSize - bleed - cMax),
        max: Math.round(bleed - cMin)
      };
    };
    let realViewW = mapViewport?.clientWidth || hotspotLayer.clientWidth || viewW;
    let realViewH = mapViewport?.clientHeight || hotspotLayer.clientHeight || viewH;
    let panXBounds = computeAxisPanBounds(contentMinX, contentMaxX, realViewW);
    let panYBounds = computeAxisPanBounds(contentMinY, contentMaxY, realViewH);
    let minPanX = panXBounds.min;
    let maxPanX = panXBounds.max;
    let minPanY = panYBounds.min;
    let maxPanY = panYBounds.max;
    const clampPan = (x, y) => ({
      x: Math.round(Math.max(minPanX, Math.min(maxPanX, x))),
      y: Math.round(Math.max(minPanY, Math.min(maxPanY, y)))
    });

    // 預設聚焦在目前所在場景
    const curPos = posById.get(run.currentSceneId) || { x: mapW / 2, y: mapH / 2 };
    let pan = clampPan(realViewW / 2 - curPos.x, realViewH / 2 - curPos.y);
    const applyPan = (x, y, animate = false) => {
      if (!mapStage) return;
      mapStage.style.transition = animate
        ? 'transform 0.28s cubic-bezier(0.22, 1.28, 0.36, 1)'
        : 'none';
      mapStage.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    };
    applyPan(pan.x, pan.y, false);

    let isDragging = false;
    let didDrag = false;

    if (mapViewport && typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => {
        if (!mapViewport.isConnected) {
          ro.disconnect();
          return;
        }
        const nw = mapViewport.clientWidth;
        const nh = mapViewport.clientHeight;
        if (!nw || !nh || (nw === realViewW && nh === realViewH)) return;
        realViewW = nw;
        realViewH = nh;
        panXBounds = computeAxisPanBounds(contentMinX, contentMaxX, realViewW);
        panYBounds = computeAxisPanBounds(contentMinY, contentMaxY, realViewH);
        minPanX = panXBounds.min;
        maxPanX = panXBounds.max;
        minPanY = panYBounds.min;
        maxPanY = panYBounds.max;
        if (this._mapViewRuntime) {
          this._mapViewRuntime.viewW = realViewW;
          this._mapViewRuntime.viewH = realViewH;
        }
        if (!isDragging && !this.isPhaseTransitioning) {
          pan = clampPan(realViewW / 2 - curPos.x, realViewH / 2 - curPos.y);
          if (this._mapViewRuntime) this._mapViewRuntime.pan = pan;
          applyPan(pan.x, pan.y, false);
        }
      });
      ro.observe(mapViewport);
      this._mapResizeObserver = ro;
    }
    let activePointerId = /** @type {number | null} */ (null);
    let startClientX = 0;
    let startClientY = 0;
    let startPanX = pan.x;
    let startPanY = pan.y;

    const rubberBand = (val, min, max) => {
      if (val < min) return min - Math.min(72, (min - val) * 0.32);
      if (val > max) return max + Math.min(72, (val - max) * 0.32);
      return val;
    };

    if (mapViewport && !this.isPhaseTransitioning) {
      mapViewport.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        isDragging = true;
        didDrag = false;
        activePointerId = e.pointerId;
        startClientX = e.clientX;
        startClientY = e.clientY;
        startPanX = pan.x;
        startPanY = pan.y;
        mapViewport.classList.add('dragging');
      });

      const onPointerMove = (e) => {
        if (!isDragging || e.pointerId !== activePointerId) return;
        const dx = e.clientX - startClientX;
        const dy = e.clientY - startClientY;
        if (!didDrag && Math.hypot(dx, dy) > 6) {
          didDrag = true;
        }
        const nextX = rubberBand(startPanX + dx, minPanX, maxPanX);
        const nextY = rubberBand(startPanY + dy, minPanY, maxPanY);
        pan = { x: nextX, y: nextY };
        applyPan(pan.x, pan.y, false);
      };

      const onPointerEnd = (e) => {
        if (!isDragging || e.pointerId !== activePointerId) return;
        isDragging = false;
        activePointerId = null;
        mapViewport.classList.remove('dragging');
        const clamped = clampPan(pan.x, pan.y);
        const needBounce = clamped.x !== pan.x || clamped.y !== pan.y;
        pan = clamped;
        applyPan(pan.x, pan.y, needBounce);
        if (didDrag) {
          window.setTimeout(() => {
            didDrag = false;
          }, 40);
        }
      };

      mapViewport.addEventListener('pointermove', onPointerMove);
      mapViewport.addEventListener('pointerup', onPointerEnd);
      mapViewport.addEventListener('pointercancel', onPointerEnd);
      mapViewport.addEventListener('pointerleave', onPointerEnd);
    }

    const edgeEls = Array.from(hotspotLayer.querySelectorAll('.world-map-edge'));
    const adjMap = new Map();
    for (const [u, v] of edges) {
      if (!adjMap.has(u)) adjMap.set(u, new Set());
      if (!adjMap.has(v)) adjMap.set(v, new Set());
      adjMap.get(u).add(v);
      adjMap.get(v).add(u);
    }

    this._mapViewRuntime = {
      mapStage,
      posById,
      clampPan,
      viewW: realViewW,
      viewH: realViewH,
      adjMap,
      pan,
      focusScene: (sid) => {
        const targetPos = posById.get(sid);
        if (!targetPos) return;
        if (this.activeRun && sid) {
          this.activeRun.currentSceneId = sid;
        }
        cardEls.forEach((el) => {
          el.classList.toggle('current', el.dataset.sid === sid);
        });
        pan = clampPan(realViewW / 2 - targetPos.x, realViewH / 2 - targetPos.y);
        if (this._mapViewRuntime) this._mapViewRuntime.pan = pan;
        applyPan(pan.x, pan.y, true);
        const targetCard = cardEls.find((el) => el.dataset.sid === sid);
        if (targetCard) {
          targetCard.classList.remove('is-focus-ping');
          void targetCard.offsetWidth;
          targetCard.classList.add('is-focus-ping');
        }
      }
    };

    if (this.isPhaseTransitioning) {
      return;
    }

    const highlightLinkedNodes = (focusSid) => {
      if (!focusSid) {
        cardEls.forEach((el) => el.classList.remove('is-linked', 'is-dimmed'));
        edgeEls.forEach((el) => el.classList.remove('is-linked', 'is-dimmed'));
        return;
      }
      const neighbors = adjMap.get(focusSid) || new Set();
      cardEls.forEach((el) => {
        const sid = el.dataset.sid || '';
        const linked = sid === focusSid || neighbors.has(sid);
        el.classList.toggle('is-linked', sid !== focusSid && linked);
        el.classList.toggle('is-dimmed', !linked);
      });
      edgeEls.forEach((el) => {
        const u = el.getAttribute('data-u') || '';
        const v = el.getAttribute('data-v') || '';
        const linked = u === focusSid || v === focusSid;
        el.classList.toggle('is-linked', linked);
        el.classList.toggle('is-dimmed', !linked);
      });
    };

    cardEls.forEach((btn) => {
      const clearPreview = () => highlightLinkedNodes('');
      btn.addEventListener('pointerdown', () => {
        if (!isDragging && !this.isPhaseTransitioning) {
          highlightLinkedNodes(btn.dataset.sid || '');
        }
      });
      btn.addEventListener('pointerup', clearPreview);
      btn.addEventListener('pointercancel', clearPreview);
      btn.addEventListener('pointerleave', clearPreview);
      btn.addEventListener('click', () => {
        if (didDrag) return;
        if (!this.activeRun) return;
        const sid = btn.dataset.sid;
        if (!sid) return;
        soundFX.playConfirm();
        const prevSid = this.activeRun.currentSceneId;
        this.activeRun.currentSceneId = sid;
        this.viewingMap = false;
        this.selectedHotspotId = null;
        this.selectedStageCharId = null;
        if (sid !== prevSid) {
          this.appendLog(['m', sid]);
        }
        this.renderSandboxView();
        this.tutorial.notify('scene_entered', { sceneId: sid });
      });
    });
  }

  /**
   * 移除 phaseWeights，僅依角色自身權重與行動關鍵字（事件／熱區目標）契合度計算行動權重
   */
  calculateActionSpawnWeight(card, opts = {}) {
    if (!this.activeRun && !opts.st) return 1.0;
    const charDef =
      opts.charDef ||
      (() => {
        const targetCharId = this.selectedStageCharId || this.activeRun?.enabledCharIds?.[0];
        return targetCharId ? gameData.characters.get(targetCharId) : undefined;
      })();
    if (!charDef && !opts.st) return 1.0;

    const st = opts.st || StorageManager.getEffectiveStats(charDef, this.activeRun);
    const actType = normalizeActionCategory(card.actionType || card.category);
    if (!opts.allowMystic && actType === 'mystic') {
      return 0;
    }
    if (opts.allowMystic && !this.devOptionsEnabled && !opts.ignoreMysticTalents && !this.isMysticActionTalentUnlocked(card)) {
      return 0;
    }

    const charActionLv = Math.max(1, Number(st.actionLevel ?? 1));
    const cardLv = Math.max(1, Number(card.level ?? 1));
    if (!opts.ignoreActionLevel && cardLv > charActionLv) {
      return 0;
    }

    const costumeTags = this.getCharacterCostumeStateTags(st);
    const prevMem = this.getPrevPhaseActionMemory(this.activeRun, charDef?.id);
    const condCtx = {
      phase: opts.phase ?? this.activeRun?.phase ?? 1,
      costumeStateTags: costumeTags,
      sceneCharCount: opts.sceneCharCount ?? 1,
      sourceForce: opts.sourceForce,
      prevPhaseKeywords: prevMem.keywords,
      prevPhaseActionIds: prevMem.actionIds
    };
    if (!opts.ignoreSourceForce && Array.isArray(card.conditions) && card.conditions.length > 0 && !i18n.matchesVocabConditions(card.conditions, st, condCtx)) {
      return 0;
    }
    if (opts.ignoreSourceForce && Array.isArray(card.conditions) && card.conditions.length > 0) {
      const nonForce = card.conditions.filter((c) => c?.field !== 'sourceForce');
      if (nonForce.length > 0 && !i18n.matchesVocabConditions(nonForce, st, condCtx)) {
        return 0;
      }
    }

    const mLevel = 1 + Math.min(1.2, (cardLv - 1) * 0.15);

    const usedEntry = (st.usedActions || []).find((u) => u[0] === card.id);
    const usedCount = usedEntry ? Math.max(0, Number(usedEntry[1])) : 0;
    const mUsed = 1 + Math.min(1.5, usedCount * 0.08);

    let mBody = 1.0;
    const derivedParts = gameData.getDerivedBodyParts(st);
    const primaryPartId = i18n.pickActionBodyPartByLevels(card.bodyParts, 'max', null);
    if (primaryPartId) {
      const bpEntry = derivedParts.find((b) => b[0] === primaryPartId);
      if (bpEntry) {
        const bpWeight = clamp(Number(bpEntry[1] ?? 1.0), 0, 10);
        const bpSens = clamp(Number(bpEntry[2] ?? 0.0), 0, 10);
        mBody = 1 + bpWeight * 0.15 + (bpSens / 10) * 0.5;
      }
    }

    const { orgasmCount } = summarizeUsedActionCounts(st);
    const mOrgasm =
      actType === 'lewd' || actType === 'mystic' ? 1 + Math.min(2.0, orgasmCount * 0.25) : 1.0;

    const targetEvents = Array.isArray(opts.targetEvents) ? opts.targetEvents : [];
    const hotspotTargets = Array.isArray(opts.hotspotTargets) ? opts.hotspotTargets : [];
    const cardKws = Array.isArray(card.keywords) ? card.keywords : [];
    let mTarget = 1.0;
    if (cardKws.length > 0 && (targetEvents.length > 0 || hotspotTargets.length > 0)) {
      const ctxSet = new Set([...targetEvents, ...hotspotTargets]);
      const hits = cardKws.filter((k) => ctxSet.has(k)).length;
      if (hits > 0) {
        mTarget = 1 + hits * 1.5;
      }
    }

    const minEventW = getActionMinEventWeight(card, st, opts.phase ?? this.activeRun?.phase ?? 1);
    const mEventPref =
      minEventW === null
        ? 1.0
        : minEventW >= 1
          ? Math.min(2.5, 1 + (minEventW - 1) * 0.25)
          : Math.max(0.1, minEventW);

    const mDress = !opts.allowMystic
      ? computeDressRecoveryWeightMultiplier(card, this.getEffectiveEquippedCostumes(st), st.personality, st.libido)
      : 1.0;
    const mExhibit = !opts.allowMystic
      ? computeExhibitionSpawnMultiplier(card, st.personality, st.lifestyle, st.libido)
      : 1.0;

    const cardBaseWeight = Number(card.spawnWeight ?? 1.0) > 0 ? Number(card.spawnWeight ?? 1.0) : 1.0;
    return Number((cardBaseWeight * mLevel * mUsed * mBody * mOrgasm * mTarget * mEventPref * mDress * mExhibit).toFixed(2));
  }

  recordPhaseActionForCharacter(run, charId, actionId) {
    if (!run || !charId || !actionId || actionId === 'root') return;
    if (!run.phaseActionsByChar || typeof run.phaseActionsByChar !== 'object') {
      run.phaseActionsByChar = {};
    }
    if (!Array.isArray(run.phaseActionsByChar[charId])) {
      run.phaseActionsByChar[charId] = [];
    }
    if (!run.phaseActionsByChar[charId].includes(actionId)) {
      run.phaseActionsByChar[charId].push(actionId);
    }
  }

  getPrevPhaseActionMemory(run, charId) {
    const empty = { actionIds: [], keywords: [], eventBias: {} };
    if (!run || !charId) return empty;
    const rawIds = run.prevPhaseActionsByChar?.[charId];
    const actionIds = Array.isArray(rawIds) ? rawIds.filter((id) => typeof id === 'string' && id) : [];
    const extraKws = Array.isArray(run.prevPhaseExtraKeywordsByChar?.[charId])
      ? run.prevPhaseExtraKeywordsByChar[charId]
      : [];
    const extraBias = run.prevPhaseExtraBiasByChar?.[charId];
    const hasExtraBias = Boolean(extraBias && typeof extraBias === 'object' && Object.keys(extraBias).length > 0);
    if (actionIds.length === 0 && extraKws.length === 0 && !hasExtraBias) return empty;
    const kwSet = new Set(extraKws.filter((k) => typeof k === 'string' && k));
    /** @type {Record<string, number>} */
    const eventBias = {};
    if (hasExtraBias) {
      for (const [ev, delta] of Object.entries(extraBias)) {
        const num = Number(delta);
        if (Number.isFinite(num) && num !== 0) eventBias[ev] = num;
      }
    }
    for (const aid of actionIds) {
      const card = gameData.actionCards.get(aid);
      if (!card) continue;
      for (const kw of card.keywords || []) kwSet.add(kw);
      if (card.nextPhaseEventBias && typeof card.nextPhaseEventBias === 'object') {
        for (const [ev, delta] of Object.entries(card.nextPhaseEventBias)) {
          const num = Number(delta);
          if (Number.isFinite(num) && num !== 0) {
            eventBias[ev] = (eventBias[ev] || 0) + num;
          }
        }
      }
    }
    return { actionIds, keywords: Array.from(kwSet), eventBias };
  }

  getPhasePerformedActionSet(run, charId) {
    if (this.devOptionsEnabled || !run || !charId) return new Set();
    const list = run.phaseActionsByChar?.[charId];
    return Array.isArray(list) ? new Set(list) : new Set();
  }

  /**
   * 依當前事件組合、熱區目標、前置條件與角色 actionLevel，從指定行動池（根行動或繼承行動）中加權抽出 1 個行動卡 ID
   */
  pickActionForCharacterContext({
    charDef,
    st,
    eventCombo = [],
    hotspot = null,
    parentActionId = 'root',
    phase = this.activeRun?.phase ?? 1,
    sceneCharCount = 1,
    allowMystic = false,
    allowEmptyFallback = false,
    ignoreSourceForce = false,
    ignoreEventMatch = false,
    sourceForce = undefined,
    chargingOnly = false,
    preferNonFallbackNonCharging = false
  }) {
    const hsTargets = Array.isArray(hotspot?.targetTypes) ? hotspot.targetTypes : [];
    const costumeTags = this.getCharacterCostumeStateTags(st);
    const prevMem = this.getPrevPhaseActionMemory(this.activeRun, charDef?.id);
    const prevIdSet = new Set(prevMem.actionIds);
    const charActionLv = Math.max(1, Number(st?.actionLevel ?? 1));
    const condCtx = {
      phase,
      costumeStateTags: costumeTags,
      sceneCharCount,
      hotspot,
      sourceForce,
      prevPhaseKeywords: prevMem.keywords,
      prevPhaseActionIds: prevMem.actionIds
    };
    const performedSet = this.getPhasePerformedActionSet(this.activeRun, charDef?.id);
    const rawPool = Array.from(gameData.actionCards.values()).filter((card) => {
      if (performedSet.has(card.id)) return false;
      const actType = normalizeActionCategory(card.actionType || card.category);
      if (!allowMystic && actType === 'mystic') return false;
      const parents = Array.isArray(card.parentActions) ? card.parentActions : ['root'];
      const canContinuePrev =
        parentActionId === 'root' &&
        card.allowContinueFromPrevPhase === true &&
        (prevIdSet.has(card.id) || parents.some((pid) => prevIdSet.has(pid)));
      if (!parents.includes(parentActionId) && !canContinuePrev) return false;
      const effectiveConds = ignoreSourceForce && Array.isArray(card.conditions)
        ? card.conditions.filter((c) => c?.field !== 'sourceForce')
        : card.conditions;
      if (Array.isArray(effectiveConds) && effectiveConds.length > 0 && !i18n.matchesVocabConditions(effectiveConds, st, condCtx)) {
        return false;
      }
      return true;
    });
    if (rawPool.length === 0) return '';
    const pool = rawPool.filter((card) => Math.max(1, Number(card.level ?? 1)) <= charActionLv);
    if (pool.length === 0) return '';

    const eventSet = new Set(eventCombo);
    const hsSet = new Set(hsTargets);
    const scored = pool.map((card) => {
      const kws = Array.isArray(card.keywords) ? card.keywords : [];
      const eventHits = kws.filter((k) => eventSet.has(k)).length;
      const hsHits = kws.filter((k) => hsSet.has(k)).length;
      // 若行動有關鍵字且屬於事件類行動，優先匹配「所有關鍵字皆涵蓋在當前事件+熱區中」的行動
      const allMatched = kws.length > 0 && kws.every((k) => eventSet.has(k) || hsSet.has(k));
      const baseW = this.calculateActionSpawnWeight(card, {
        charDef,
        st,
        targetEvents: eventCombo,
        hotspotTargets: hsTargets,
        phase,
        sceneCharCount,
        allowMystic,
        ignoreActionLevel: false,
        ignoreSourceForce,
        sourceForce
      });
      let matchScore = 0;
      if (baseW <= 0) {
        matchScore = 0;
      } else if (allMatched && eventHits > 0) {
        matchScore = baseW * (2 + eventHits * 3 + hsHits);
      } else if (eventHits > 0) {
        matchScore = baseW * (1 + eventHits * 1.2 + hsHits * 0.5);
      } else if (kws.length === 0 || ignoreEventMatch) {
        // 僅在明確允許延續（如玩家手動干涉切入的色色／神秘力量支線）時，才允許未命中事件關鍵字的子行動保留基礎權重
        matchScore = baseW * 0.25;
      }
      return { card, weight: matchScore };
    });

    const stepSeq = (st?.usedActions || []).reduce((sum, u) => sum + Number(u?.[1] ?? 0), 0);
    const rng = this.activeRun
      ? createSeededRng(hashSeed(getPhaseSeed(this.activeRun), charDef?.id || '', parentActionId, stepSeq))
      : Math.random;
    const isRoot = parentActionId === 'root';
    const isPlayerIntervened = Boolean(
      charDef?.id &&
      Array.isArray(this.activeRun?.intervenedCharsInPhase) &&
      this.activeRun.intervenedCharsInPhase.includes(charDef.id)
    );
    const isExempt = Boolean(ignoreEventMatch || isPlayerIntervened);

    const matched = scored.filter((s) => s.weight > 0);
    let candidates = matched.filter((c) =>
      passesInheritedEventWeightGate(c.card, st, phase, { isRoot, isExempt, rng })
    );
    if (chargingOnly) {
      candidates = candidates.filter((c) => this.hasSourceForceCondition(c.card));
    } else if (preferNonFallbackNonCharging && candidates.length > 0) {
      // 達標時若有正常權重 (>=1) 的非充能行動，優先抽選；權重 < 1 的放棄行動則與充能行動一同依權重抽選
      const normalNonCharging = candidates.filter(
        (c) => !this.hasSourceForceCondition(c.card) && Number(c.card?.spawnWeight ?? 1) >= 1
      );
      if (normalNonCharging.length > 0) {
        candidates = normalNonCharging;
      }
    }
    if (candidates.length === 0) return '';
    if (isPlayerIntervened && this.activeRun) {
      candidates = candidates.map((c) => ({
        ...c,
        weight: this.isMysticInterveneActionTaskCard(this.activeRun, c.card.id) ? c.weight * 2 : c.weight
      }));
    }
    const total = candidates.reduce((acc, c) => acc + c.weight, 0) || 1;
    let roll = rng() * total;
    for (const c of candidates) {
      roll -= c.weight;
      if (roll <= 0) return c.card.id;
    }
    return candidates[candidates.length - 1]?.card?.id || '';
  }

  isInterveneHandOpen() {
    return Boolean(document.getElementById('intervene-hand-overlay'));
  }

  syncSandboxActionDeckButtons() {
    const btnMap = document.getElementById('btn-act-map');
    const btnObserveNext = document.getElementById('btn-act-observe-next');
    const btnIntervene = document.getElementById('btn-act-intervene');
    const btnWait = document.getElementById('btn-act-wait');
    const btnLocatorToggle = /** @type {HTMLButtonElement | null} */ (document.getElementById('btn-map-char-toggle'));
    const handOpen = this.isInterveneHandOpen();
    if (btnLocatorToggle) {
      btnLocatorToggle.disabled = handOpen || this.isPhaseTransitioning;
    }
    const hasCharFocus = Boolean(!this.viewingMap && this.selectedStageCharId && this.activeRun);
    if (hasCharFocus) {
      btnObserveNext?.classList.remove('hidden');
      this.updateObserveNextButtonState();
      if (btnObserveNext && handOpen) {
        /** @type {HTMLButtonElement} */ (btnObserveNext).disabled = true;
      }
      const charDef = this.selectedStageCharId ? gameData.characters.get(this.selectedStageCharId) : null;
      const alreadyIntervened = Boolean(
        !this.devOptionsEnabled &&
        charDef &&
        Array.isArray(this.activeRun?.intervenedCharsInPhase) &&
        this.activeRun.intervenedCharsInPhase.includes(charDef.id)
      );
      const interveneLocked = Boolean(
        !this.devOptionsEnabled &&
        charDef &&
        (alreadyIntervened ||
          (Array.isArray(this.activeRun?.interveneLockedCharsInPhase) &&
            this.activeRun.interveneLockedCharsInPhase.includes(charDef.id)))
      );
      const canIntervene = this.isMysticTalentUnlocked('talent_intervene_action') && (handOpen || !interveneLocked);
      if (canIntervene) {
        btnIntervene?.classList.remove('hidden');
        btnWait?.classList.add('hidden');
        if (btnIntervene) {
          /** @type {HTMLButtonElement} */ (btnIntervene).disabled = handOpen
            ? Boolean(this._intervenePickingLocked)
            : interveneLocked;
          this.setText(
            'btn-act-intervene',
            handOpen ? i18n.t('sandbox.btn_cancel_intervene') : i18n.t('sandbox.btn_intervene')
          );
          const hasIntTask = Boolean(
            !interveneLocked &&
            charDef &&
            this.getCharTaskTargetFlags(this.activeRun, charDef).hasInterveneButtonTask
          );
          btnIntervene.classList.toggle('is-task-target', hasIntTask);
        }
      } else {
        btnIntervene?.classList.add('hidden');
        btnWait?.classList.remove('hidden');
        if (btnWait) /** @type {HTMLButtonElement} */ (btnWait).disabled = Boolean(this.isRewindingPhase);
        this.setText(
          'btn-act-wait',
          this.isPhaseTransitioning ? i18n.t('sandbox.btn_cancel_phase') : i18n.t('sandbox.btn_next_phase')
        );
      }
    } else {
      btnMap?.classList.remove('hidden');
      btnObserveNext?.classList.add('hidden');
      btnIntervene?.classList.add('hidden');
      btnWait?.classList.remove('hidden');
      if (btnMap) {
        /** @type {HTMLButtonElement} */ (btnMap).disabled = handOpen || (this.viewingMap ? this.isPhaseTransitioning : false);
        const showMysticBtn = Boolean(this.viewingMap && !this.viewingMystic && this.activeRun);
        const mysticLv = this.getMysticLevel();
        const mysticPts = this.getMysticPoints();
        const hasShopTask = showMysticBtn && this.hasMysticShopTaskTarget(this.activeRun);
        const hasUnseenTalent = showMysticBtn && this.getUnseenUnlockableTalents(this.activeRun, mysticLv, mysticPts).length > 0;
        btnMap.classList.toggle('is-task-target', hasShopTask);
        btnMap.classList.toggle('is-unobserved', !hasShopTask && hasUnseenTalent);
      }
      if (btnWait) /** @type {HTMLButtonElement} */ (btnWait).disabled = Boolean(this.isRewindingPhase);
      this.setText(
        'btn-act-map',
        this.viewingMap && !this.viewingMystic ? i18n.t('sandbox.btn_back_scene') : i18n.t('sandbox.btn_map')
      );
      this.setText(
        'btn-act-wait',
        this.isPhaseTransitioning ? i18n.t('sandbox.btn_cancel_phase') : i18n.t('sandbox.btn_next_phase')
      );
    }
    if (this.tutorial.isActive() || this.tutorial.isSandboxFreeMode()) {
      this.tutorial.syncWaitButton();
    }
  }

  getSelectedCharacterRuntimeContext() {
    if (!this.activeRun || !this.selectedStageCharId) return null;
    const run = this.activeRun;
    const charDef = gameData.characters.get(this.selectedStageCharId);
    if (!charDef) return null;
    const st = StorageManager.getEffectiveStats(charDef, run);
    const curSid = this.getCharacterCurrentSceneId(charDef, st, run);
    const curScene = gameData.scenes.get(curSid) || null;
    const curHs =
      typeof st.currentHotspotId === 'string' && st.currentHotspotId && curScene
        ? (curScene.hotspots || []).find((h) => h.id === st.currentHotspotId) || null
        : null;
    const charsHere = (run.enabledCharIds || [])
      .map((cid) => gameData.characters.get(cid))
      .filter((c) => c && this.getCharacterCurrentSceneId(c, StorageManager.getEffectiveStats(c, run), run) === curSid);
    const otherChars = charsHere.filter((c) => c.id !== charDef.id);
    const curEvents = Array.isArray(st.currentEventCombo) && st.currentEventCombo.length > 0
      ? st.currentEventCombo
      : [st.currentEventId || EVENT_IDS[0]];
    return { run, charDef, st, curScene, curHs, charsHere, otherChars, curEvents };
  }

  executeActionForCharacter(ctx, actionCard, { isIntervene = false, isInterveneChain = false, toyItem = null, decorItemName = '', decorHotspotName = '', decorItemId = '', decorHotspotId = '' } = {}) {
    if (!ctx || !actionCard) return;
    const { run, charDef, st, curScene, curHs, otherChars, curEvents } = ctx;
    const kws = Array.isArray(actionCard.keywords) ? actionCard.keywords : [];
    let usedToy = toyItem;
    const actCat = normalizeActionCategory(actionCard.actionType || actionCard.category);
    const needsToyPick =
      kws.includes('masturbation_insert') ||
      (actCat === 'lewd' && kws.includes('hymen') && !kws.includes('observe_action'));
    if (!usedToy && needsToyPick) {
      const wl = Array.isArray(actionCard.itemWhitelist) && actionCard.itemWhitelist.length > 0
        ? new Set(actionCard.itemWhitelist)
        : null;
      const availableToys = this.getCharacterOwnedToyWeights(st).filter(
        (entry) => !wl || wl.has(entry.item.id)
      );
      if (availableToys.length > 0) {
        const toyRng = createSeededRng(
          hashSeed(getPhaseSeed(run), 'toy', charDef.id, actionCard.id, run.logs.length)
        );
        const totalToyW = 1 + availableToys.reduce((sum, e) => sum + e.weight, 0);
        let roll = toyRng() * totalToyW;
        if (roll >= 1) {
          roll -= 1;
          usedToy = availableToys[availableToys.length - 1].item;
          for (const entry of availableToys) {
            roll -= entry.weight;
            if (roll <= 0) {
              usedToy = entry.item;
              break;
            }
          }
        }
      }
    }
    if (usedToy && usedToy.itemType === 'toy') {
      const isInsert = kws.includes('insert_action') || kws.includes('masturbation_insert') || actionCard.id.includes('insert');
      this.activeSomatosensory = {
        charId: charDef.id,
        mode: isInsert ? (isIntervene ? 'insert_player' : 'insert') : 'masturbation',
        rodSize: Math.min(5, Math.max(1, Number(usedToy.rodSize ?? 1))),
        stimulationWeight: Math.min(10, Math.max(0, Number(usedToy.stimulationWeight ?? 0))),
        expiresAt: Date.now() + 20000
      };
    }

    StorageManager.recordCharacterStatMutation(run, charDef, 'currentActionId', actionCard.id);
    this.recordPhaseActionForCharacter(run, charDef.id, actionCard.id);
    delete run.nextPhasePlan;
    const clonedUsed = (st.usedActions || []).map((u) => normalizeUsedActionTuple(u, gameData.actionCards));
    const existingUsed = clonedUsed.find((u) => u[0] === actionCard.id);
    const isFirstTime = !existingUsed;
    if (existingUsed) {
      existingUsed[1] += 1;
      if (isIntervene) existingUsed[2] += 1;
    } else {
      clonedUsed.push([actionCard.id, 1, isIntervene ? 1 : 0, 0, 0]);
    }
    const preEquipped = this.getEffectiveEquippedCostumes(st);
    // 保留行動執行前的狀態快照供敘事文本渲染使用，避免服裝脫除、處女膜突破或陰道狀態結算後才渲染導致文本錯判為「已完成後狀態」
    const preActionSnapshot = {
      hymen: st.hymen,
      vaginaState: st.vaginaState,
      equippedCostumes: { ...preEquipped }
    };
    StorageManager.recordCharacterStatMutation(run, charDef, 'usedActions', clonedUsed);
    this.applyActionCostumeChanges(run, charDef, actionCard, run.phase);
    this.grantCharacterActionExp(run, charDef, actionCard, { isFirstTime, isIntervene });

    // 處女膜狀態變化結算（純依關鍵字判定：有插入關鍵字直接歸 0；其餘非觀察且含 hymen 關鍵字則漸進磨損 -0.25）
    const hasInsertKw = kws.includes('insert_action') || kws.includes('masturbation_insert');
    const hasHymenWearKw = kws.includes('hymen') && !kws.includes('observe_action');
    if (hasInsertKw) {
      if (Number(st.hymen ?? 0) > 0) {
        StorageManager.recordCharacterStatMutation(run, charDef, 'hymen', 0);
      }
    } else if (hasHymenWearKw) {
      const curHymen = Number(st.hymen ?? 1.0);
      if (curHymen > 0) {
        const nextHymen = Math.max(0.25, Number((curHymen - 0.25).toFixed(2)));
        StorageManager.recordCharacterStatMutation(run, charDef, 'hymen', nextHymen);
      }
    }

    if (isIntervene) {
      if (!Array.isArray(run.intervenedCharsInPhase)) run.intervenedCharsInPhase = [];
      if (!run.intervenedCharsInPhase.includes(charDef.id)) {
        run.intervenedCharsInPhase.push(charDef.id);
      }
      if (!Array.isArray(run.interveneLockedCharsInPhase)) run.interveneLockedCharsInPhase = [];
      if (!run.interveneLockedCharsInPhase.includes(charDef.id)) {
        run.interveneLockedCharsInPhase.push(charDef.id);
      }
      const awGain = this.computeInterveneAwarenessGain(charDef, st, actionCard, run.phase ?? 1);
      if (awGain > 0) {
        const curAw = Math.max(0, Number(st.awareness ?? 0));
        const nextAw = Math.min(100, curAw + awGain);
        if (nextAw !== curAw) {
          StorageManager.recordCharacterStatMutation(run, charDef, 'awareness', nextAw);
        }
      }
      this.checkAndApplyAwarenessTrigger(run, charDef);
    }

    // 依執行後角色著裝狀態判斷體感模式與後續繼承掃描
    const updatedStBeforeRoll = StorageManager.getEffectiveStats(charDef, run);
    const postEquipped = this.getEffectiveEquippedCostumes(updatedStBeforeRoll);
    const pantiesWorn = Boolean(postEquipped.panties);

    const actType = normalizeActionCategory(actionCard.actionType || actionCard.category);
    const isDailyOrObserve = actType === 'daily' || kws.includes('observe_action');

    // 純依關鍵字與角色著裝狀態判斷體感模式（無寫死 ID）：
    // 1. 口腔：關鍵字包含 mouth
    // 2. 小穴：(下裝無 && 內褲無 && 包含 vagina) || 包含 labia_appearance
    // 3. 乳房：上衣無 && 內衣無 && (包含 chest || nipple)
    let visualSomaticMode = 'idle';
    if (!isDailyOrObserve) {
      if (kws.includes('mouth')) {
        visualSomaticMode = 'oral';
      } else if (!postEquipped.bottom && ((!pantiesWorn && kws.includes('vagina')) || kws.includes('labia_appearance'))) {
        if (kws.includes('climax_state')) {
          visualSomaticMode = 'orgasm';
        } else if (kws.includes('insert_action')) {
          visualSomaticMode = 'insert_player';
        } else if (kws.includes('masturbation_insert')) {
          visualSomaticMode = 'insert';
        } else {
          // 素股 (intercrural_action) 與外部愛撫皆歸為自慰 (masturbation)
          visualSomaticMode = 'masturbation';
        }
      } else if (!postEquipped.top && !postEquipped.bra && (kws.includes('chest') || kws.includes('nipple'))) {
        if (kws.includes('nipple') && !kws.includes('paizuri_action')) {
          visualSomaticMode = 'nipple_pull';
        } else {
          visualSomaticMode = 'breast_knead';
        }
      }
    }

    const isClimax = kws.includes('climax_state') || visualSomaticMode === 'orgasm';
    if (isClimax && run) {
      if (!Array.isArray(run.phaseClimaxChars)) run.phaseClimaxChars = [];
      if (!run.phaseClimaxChars.includes(charDef.id)) run.phaseClimaxChars.push(charDef.id);
    }
    const primaryHitPart =
      i18n.pickActionBodyPartByLevels(actionCard.bodyParts, 'max', null) ||
      kws.find((k) => BODY_PART_IDS.includes(k) && k !== 'penis') ||
      '';
    if (primaryHitPart && primaryHitPart !== 'penis') {
      this.recordCharacterRecentPartFocus(run, charDef, primaryHitPart);
    }
    this.triggerWitnessChainReaction(run, charDef, actionCard, curScene, { isClimax });

    // 依行動關鍵字與可見著裝決定是否自動切換球體圖示（含觀察行動）
    let autoOrbOrgan = '';
    if (kws.includes('mouth')) {
      autoOrbOrgan = 'oral';
    } else if (!postEquipped.bottom && ((!pantiesWorn && kws.includes('vagina')) || kws.includes('labia_appearance'))) {
      autoOrbOrgan = 'vagina';
    } else if (!postEquipped.top && !postEquipped.bra && (kws.includes('chest') || kws.includes('nipple'))) {
      autoOrbOrgan = 'breast';
    }

    const prevSom = this.activeSomatosensory?.charId === charDef.id ? this.activeSomatosensory : null;
    const cardStartForce = isClimax ? 10 : Math.max(0.5, this.getActionRequiredSourceForce(actionCard));
    const startForce = isClimax ? 10 : prevSom ? Math.max(cardStartForce, Number(prevSom.currentForce || 0)) : cardStartForce;
    const canChargeSomatic = !isDailyOrObserve && (visualSomaticMode !== 'idle' || isClimax);

    // 若本身具備體感充能且後續存在更高力度門檻的充能目標，起手先僅檢查已達標的充能行動，未達標則延續進度條待達標再抽
    const forceBounds = canChargeSomatic
      ? this.getPendingNextActionForceBounds(run, charDef, updatedStBeforeRoll)
      : { hasPotential: false, minForce: 0, maxForce: 0 };
    const hasForceProgression = Boolean(forceBounds.hasPotential && forceBounds.minForce > startForce);
    const nextActionId = this.rollNextPendingActionForCharacter(
      run,
      charDef,
      updatedStBeforeRoll,
      canChargeSomatic ? startForce : 0,
      { chargingOnly: hasForceProgression }
    );
    const nextCard = nextActionId ? gameData.actionCards.get(nextActionId) : null;

    if (!canChargeSomatic && !isClimax) {
      if (this.activeSomatosensory?.charId === charDef.id) {
        this.activeSomatosensory = null;
      }
      if (this.selectedStageCharId === charDef.id) {
        if (autoOrbOrgan) {
          this.charVitalMode = 'impact';
          this.charVitalOrgan = autoOrbOrgan;
        } else if (this.charVitalMode === 'impact') {
          this.charVitalMode = 'breath';
        }
      }
    } else {
      const targetForce = nextCard
        ? Math.max(startForce, this.getActionRequiredSourceForce(nextCard))
        : hasForceProgression
          ? Math.max(startForce, forceBounds.maxForce || 10)
          : 0;
      const forceCapped = isClimax || Boolean(nextCard) || !hasForceProgression || targetForce <= 0 || startForce >= targetForce;
      this.activeSomatosensory = {
        charId: charDef.id,
        mode: visualSomaticMode,
        rodSize: usedToy ? Math.min(5, Math.max(1, Number(usedToy.rodSize ?? 1))) : (prevSom?.rodSize ?? MYSTIC_FORCE_ROD_HALF_WIDTH),
        stimulationWeight: usedToy ? Math.min(10, Math.max(0, Number(usedToy.stimulationWeight ?? 0))) : (prevSom?.stimulationWeight ?? 0),
        charForce: startForce,
        playerForce: startForce,
        currentForce: startForce,
        stageBaseForce: startForce,
        targetForce: isClimax ? 0 : targetForce,
        nextThresholdForce: hasForceProgression ? forceBounds.minForce : 0,
        arousalBonus: prevSom?.arousalBonus ?? 0,
        forceCapped,
        expiresAt: Date.now() + 3600000
      };
      if (this.selectedStageCharId === charDef.id) {
        if (autoOrbOrgan) {
          this.charVitalMode = 'impact';
          this.charVitalOrgan = autoOrbOrgan;
        } else if (visualSomaticMode === 'idle') {
          this.charVitalMode = 'breath';
        }
      }
    }

    const latestSt = StorageManager.getEffectiveStats(charDef, run);
    this.syncVaginaStateFromTelemetry(run, charDef, latestSt, {
      isClimax,
      isBathClean: actionCard.id === 'act_bath_prepare' || actionCard.id === 'act_bath_dress'
    });
    const finalSt = StorageManager.getEffectiveStats(charDef, run);
    const finalEq = this.getEffectiveEquippedCostumes(finalSt);
    const renderEquipped = { ...preActionSnapshot.equippedCostumes };
    ['top', 'bottom', 'bra', 'panties'].forEach((slot) => {
      if (actionCard.costumeChanges?.[slot] === 'wear' && finalEq[slot]) {
        renderEquipped[slot] = finalEq[slot];
      }
    });
    const renderSt = {
      ...finalSt,
      hymen: preActionSnapshot.hymen,
      vaginaState: preActionSnapshot.vaginaState,
      equippedCostumes: renderEquipped
    };
    const resolveSlotItem = (slot) => {
      const itemId = finalEq[slot] || preActionSnapshot.equippedCostumes[slot];
      return itemId ? gameData.itemCards.get(itemId) || null : null;
    };
    const topCard = resolveSlotItem('top');
    const bottomCard = resolveSlotItem('bottom');
    const braCard = resolveSlotItem('bra');
    const pantiesCard = resolveSlotItem('panties');
    const strippedSlot = ['top', 'bottom', 'bra', 'panties'].find(
      (s) => actionCard.costumeChanges?.[s] === 'strip' && preActionSnapshot.equippedCostumes[s]
    );
    const wornSlot = ['top', 'bottom', 'bra', 'panties'].find(
      (s) => actionCard.costumeChanges?.[s] === 'wear' && finalEq[s]
    );
    const contextItem = strippedSlot
      ? resolveSlotItem(strippedSlot)
      : wornSlot
        ? resolveSlotItem(wornSlot)
        : pantiesCard || topCard || bottomCard || braCard;
    const stageTel = this.computeVitalTelemetry(charDef, finalSt);
    const stageForce = curEvents.includes('lewd') || isIntervene ? stageTel.activeForce : stageTel.charForce;
    const stepIdx = run.logs.length;
    const stepSeed = (getPhaseSeed(run) ^ Math.imul(stepIdx + 1, 2654435761)) >>> 0;
    const line =
      i18n.withRng(createSeededRng(stepSeed), () =>
        i18n.renderActionTemplateList(actionCard, charDef, renderSt, {
          scene: curScene,
          hotspot: curHs,
          otherChars,
          sourceForce: stageForce,
          phase: run.phase ?? 1,
          item: contextItem || undefined,
          topItemName: topCard ? i18n.resolve(topCard.name) : undefined,
          bottomItemName: bottomCard ? i18n.resolve(bottomCard.name) : undefined,
          braItemName: braCard ? i18n.resolve(braCard.name) : undefined,
          pantiesItemName: pantiesCard ? i18n.resolve(pantiesCard.name) : undefined,
          toyItemName: usedToy ? i18n.resolve(usedToy.name) : i18n.t('intervene.default_toy_finger'),
          decorItemName: decorItemName || undefined,
          decorHotspotName: decorHotspotName || undefined
        })
      ) || i18n.resolve(actionCard.description) || i18n.resolve(actionCard.name);
    const otherIds = (otherChars || []).map((oc) => oc.id).join(',');
    const cacheKey = `stage_char|${this.getPhaseTextCacheVersion(run, charDef.id)}|${curScene?.id || ''}|${actionCard.id}|${curEvents.join('+')}|${curHs?.id || ''}|${otherIds}`;
    if (line) {
      this.phaseTextCache.set(cacheKey, line);
    }
    this.appendLog([
      'a',
      charDef.id,
      actionCard.id,
      curScene?.id || '',
      curHs?.id || '',
      usedToy?.id || '',
      stepIdx,
      decorItemId || '',
      decorHotspotId || ''
    ], line);

    const wornCountAfter = ['top', 'bottom', 'bra', 'panties'].filter((s) => Boolean(finalEq[s])).length;
    const isCharIntervenedInPhase = Array.isArray(run.intervenedCharsInPhase) && run.intervenedCharsInPhase.includes(charDef.id);
    const isLewdAct = actType === 'lewd' || kws.includes('lewd');
    const isLewdOrMystic = isLewdAct || actType === 'mystic';
    if (isLewdOrMystic) {
      this.recordAchievementProgress('lewdActions', 1);
    }
    const isClimaxAct = kws.includes('climax_state');
    const isToyAct = Boolean(usedToy) || kws.includes('toy') || kws.includes('masturbation_insert');
    const sceneCharCnt = (run.enabledCharIds || []).filter((cid) => {
      const ch = gameData.characters.get(cid);
      if (!ch) return false;
      return this.getCharacterCurrentSceneId(ch, StorageManager.getEffectiveStats(ch, run), run) === curScene?.id;
    }).length;

    this.advanceMysticTasks((t) => {
      if (t.type === 'daily_intervene_char' && isIntervene && t.params?.charId === charDef.id) return 1;
      if (t.type === 'daily_intervene_action' && (isIntervene || isInterveneChain) && t.params?.actionId === actionCard.id) return 1;
      if (
        t.type === 'daily_observe_event' &&
        !isIntervene &&
        !isCharIntervenedInPhase &&
        t.params?.charId === charDef.id &&
        (actType === t.params?.eventId || kws.includes(t.params?.eventId))
      ) {
        return 1;
      }
      if (t.type === 'weekly_toy_voyeur' && isToyAct) return 1;
      if (t.type === 'weekly_unintervened_lewd' && !isIntervene && !isCharIntervenedInPhase && isLewdAct) return 1;
      if (t.type === 'weekly_public_lewd' && sceneCharCnt >= 2 && isLewdOrMystic) return 1;
      if (t.type === 'weekly_strip_show' && wornCountAfter <= Number(t.params?.limit ?? 1)) return 1;
      if (t.type === 'weekly_climax_conductor' && isClimaxAct) return 1;
      return 0;
    }, run);
  }

  syncVaginaStateFromTelemetry(run, charDef, st, { isClimax = false, isBathClean = false } = {}) {
    if (!run || !charDef || !st) return;
    if (isBathClean) {
      if (Number(st.vaginaState ?? 0) !== 0) {
        StorageManager.recordCharacterStatMutation(run, charDef, 'vaginaState', 0);
      }
      return;
    }
    const tel = this.computeVitalTelemetry(charDef, st);
    const arousal = Number(tel?.arousal ?? 0);
    let targetState = Number(st.vaginaState ?? 0);
    if (isClimax) targetState = Math.max(targetState, 4);
    else if (arousal >= 7.5) targetState = Math.max(targetState, 3);
    else if (arousal >= 5.0) targetState = Math.max(targetState, 2);
    else if (arousal >= 2.5) targetState = Math.max(targetState, 1);
    targetState = Math.max(0, Math.min(4, targetState));
    if (targetState !== Number(st.vaginaState ?? 0)) {
      StorageManager.recordCharacterStatMutation(run, charDef, 'vaginaState', targetState);
    }
  }

  hasSourceForceCondition(card) {
    return Boolean(Array.isArray(card?.conditions) && card.conditions.some((c) => c && c.field === 'sourceForce'));
  }

  getActionRequiredSourceForce(card) {
    if (!card || !Array.isArray(card.conditions)) return 0;
    const cond = card.conditions.find((c) => c && c.field === 'sourceForce');
    return cond ? Math.max(0, Number(cond.value ?? 0)) : 0;
  }

  getPendingNextActionForceBounds(run, charDef, st) {
    if (!run || !charDef || !st) return { hasPotential: false, minForce: 0, maxForce: 0 };
    const curActionId = st.currentActionId || 'root';
    const curCard = curActionId !== 'root' ? gameData.actionCards.get(curActionId) : null;
    const curSid = this.getCharacterCurrentSceneId(charDef, st, run);
    const curScene = gameData.scenes.get(curSid) || null;
    const curHs =
      typeof st.currentHotspotId === 'string' && st.currentHotspotId && curScene
        ? (curScene.hotspots || []).find((h) => h.id === st.currentHotspotId) || null
        : null;
    const charsHere = (run.enabledCharIds || [])
      .map((cid) => gameData.characters.get(cid))
      .filter((c) => c && this.getCharacterCurrentSceneId(c, StorageManager.getEffectiveStats(c, run), run) === curSid);
    const curEvents = Array.isArray(st.currentEventCombo) && st.currentEventCombo.length > 0
      ? st.currentEventCombo
      : [st.currentEventId || EVENT_IDS[0]];
    const curCat = curCard ? normalizeActionCategory(curCard.actionType || curCard.category) : '';
    const allowMystic = curCat === 'mystic';
    const costumeTags = this.getCharacterCostumeStateTags(st);
    const condCtx = { phase: run.phase ?? 1, costumeStateTags: costumeTags, sceneCharCount: charsHere.length, hotspot: curHs };
    const eventSet = new Set(curEvents);
    const hsTargets = Array.isArray(curHs?.targetTypes) ? curHs.targetTypes : [];
    const hsSet = new Set(hsTargets);
    const ignoreEventMatch =
      curCat === 'mystic' ||
      (curCat === 'lewd' && Array.isArray(run.intervenedCharsInPhase) && run.intervenedCharsInPhase.includes(charDef.id));

    const charActionLv = Math.max(1, Number(st?.actionLevel ?? 1));
    const performedSet = this.getPhasePerformedActionSet(run, charDef?.id);
    const potentialCards = [];
    for (const card of gameData.actionCards.values()) {
      if (performedSet.has(card.id)) continue;
      const actType = normalizeActionCategory(card.actionType || card.category);
      if (!allowMystic && actType === 'mystic') continue;
      const parents = Array.isArray(card.parentActions) ? card.parentActions : ['root'];
      if (!parents.includes(curActionId)) continue;
      const nonForceConds = Array.isArray(card.conditions)
        ? card.conditions.filter((c) => c?.field !== 'sourceForce')
        : [];
      if (nonForceConds.length > 0 && !i18n.matchesVocabConditions(nonForceConds, st, condCtx)) continue;
      const kws = Array.isArray(card.keywords) ? card.keywords : [];
      const hasEventOrNoKw = kws.length === 0 || ignoreEventMatch || kws.some((k) => eventSet.has(k) || hsSet.has(k));
      if (!hasEventOrNoKw) continue;
      potentialCards.push(card);
    }
    const lvPotential = potentialCards.filter((c) => Math.max(1, Number(c.level ?? 1)) <= charActionLv);
    const activePotential = lvPotential.length > 0 ? lvPotential : potentialCards;
    const forces = activePotential
      .map((card) => this.getActionRequiredSourceForce(card))
      .filter((reqF) => reqF > 0);
    if (forces.length === 0) return { hasPotential: false, minForce: 0, maxForce: 0 };
    return {
      hasPotential: true,
      minForce: Math.min(...forces),
      maxForce: Math.max(...forces)
    };
  }

  rollNextPendingActionForCharacter(
    run,
    charDef,
    st,
    sourceForceOverride = null,
    { chargingOnly = false, preferNonFallbackNonCharging = false } = {}
  ) {
    if (!run || !charDef || !st) return '';
    const curActionId = st.currentActionId || 'root';
    const curCard = curActionId !== 'root' ? gameData.actionCards.get(curActionId) : null;
    const curSid = this.getCharacterCurrentSceneId(charDef, st, run);
    const curScene = gameData.scenes.get(curSid) || null;
    const curHs =
      typeof st.currentHotspotId === 'string' && st.currentHotspotId && curScene
        ? (curScene.hotspots || []).find((h) => h.id === st.currentHotspotId) || null
        : null;
    const charsHere = (run.enabledCharIds || [])
      .map((cid) => gameData.characters.get(cid))
      .filter((c) => c && this.getCharacterCurrentSceneId(c, StorageManager.getEffectiveStats(c, run), run) === curSid);
    const curEvents = Array.isArray(st.currentEventCombo) && st.currentEventCombo.length > 0
      ? st.currentEventCombo
      : [st.currentEventId || EVENT_IDS[0]];
    const curCat = curCard ? normalizeActionCategory(curCard.actionType || curCard.category) : '';
    const allowMystic = curCat === 'mystic';
    const ignoreEventMatch =
      curCat === 'mystic' ||
      (curCat === 'lewd' && Array.isArray(run.intervenedCharsInPhase) && run.intervenedCharsInPhase.includes(charDef.id));
    const liveForce =
      sourceForceOverride !== null
        ? Number(sourceForceOverride)
        : this.activeSomatosensory?.charId === charDef.id && this.activeSomatosensory.expiresAt > Date.now()
          ? Number(this.activeSomatosensory.currentForce || 0)
          : 0;
    // i18n.matchesVocabConditions 內部會對 sourceForce 做 Math.round()，傳入 Math.floor 確保需實際達到 >= 門檻才會解鎖
    const checkForce = Math.floor(Math.max(0, liveForce));
    const nextActionId = this.pickActionForCharacterContext({
      charDef,
      st,
      eventCombo: curEvents,
      hotspot: curHs,
      parentActionId: curActionId,
      phase: run.phase ?? 1,
      sceneCharCount: charsHere.length,
      allowMystic,
      allowEmptyFallback: true,
      ignoreSourceForce: false,
      ignoreEventMatch,
      sourceForce: checkForce,
      chargingOnly,
      preferNonFallbackNonCharging
    });
    StorageManager.recordCharacterStatMutation(run, charDef, 'nextActionId', nextActionId || '');
    return nextActionId || '';
  }

  stopForceFillLerp() {
    if (this._forceFillAnimRaf !== null) {
      window.cancelAnimationFrame(this._forceFillAnimRaf);
      this._forceFillAnimRaf = null;
    }
    this._forceFillLastTs = 0;
  }

  startForceFillLerp(btn) {
    if (!btn || this._forceFillAnimRaf !== null) return;
    this._forceFillLastTs = performance.now();
    const step = (now) => {
      if (!document.body.contains(btn) || !btn.classList.contains('is-force-charging')) {
        this._forceFillAnimRaf = null;
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (now - this._forceFillLastTs) / 1000));
      this._forceFillLastTs = now;
      const diff = this._forceFillTargetPct - this._forceFillDisplayPct;
      if (Math.abs(diff) <= 0.05) {
        this._forceFillDisplayPct = this._forceFillTargetPct;
        btn.style.setProperty('--force-fill-pct', `${this._forceFillDisplayPct.toFixed(2)}%`);
        this._forceFillAnimRaf = null;
        return;
      }
      // 指數衰減趨 0 lerp：推升瞬間反應迅速，接近目標值時速度曲線平滑趨近於 0
      this._forceFillDisplayPct += diff * (1 - Math.exp(-7.5 * dt));
      btn.style.setProperty('--force-fill-pct', `${this._forceFillDisplayPct.toFixed(2)}%`);
      this._forceFillAnimRaf = window.requestAnimationFrame(step);
    };
    this._forceFillAnimRaf = window.requestAnimationFrame(step);
  }

  updateObserveNextButtonState() {
    const btnObserveNext = /** @type {HTMLButtonElement | null} */ (document.getElementById('btn-act-observe-next'));
    if (!btnObserveNext || btnObserveNext.classList.contains('hidden')) {
      this.stopForceFillLerp();
      return;
    }
    if (!this.activeRun || !this.selectedStageCharId) return;
    const charDef = gameData.characters.get(this.selectedStageCharId);
    if (!charDef) return;
    const st = StorageManager.getEffectiveStats(charDef, this.activeRun);
    const decorOverride = this.getEffectiveDecorOverrideForCharacter(this.activeRun, charDef, st);
    let nextId = decorOverride
      ? decorOverride.actionId
      : typeof st.nextActionId === 'string'
        ? st.nextActionId
        : undefined;
    if (nextId === undefined) {
      nextId = this.rollNextPendingActionForCharacter(this.activeRun, charDef, st);
    }
    const nextCard = nextId ? gameData.actionCards.get(nextId) : null;
    const btnMap = /** @type {HTMLButtonElement | null} */ (document.getElementById('btn-act-map'));
    const som =
      this.activeSomatosensory?.charId === charDef.id && this.activeSomatosensory.expiresAt > Date.now()
        ? this.activeSomatosensory
        : null;
    const curForce = som ? Number(som.currentForce || 0) : 0;
    const pendingMinForce = !nextCard && som && !som.forceCapped ? Number(som.nextThresholdForce || 0) : 0;
    const isChargingPending = pendingMinForce > 0 && curForce < pendingMinForce;

    if (!nextCard && !isChargingPending) {
      this.stopForceFillLerp();
      this._forceFillTargetPct = 0;
      this._forceFillDisplayPct = 0;
      btnObserveNext.classList.add('hidden');
      btnObserveNext.classList.remove('is-force-charging', 'is-unobserved');
      btnObserveNext.style.removeProperty('--force-fill-pct');
      if (btnMap) {
        btnMap.classList.remove('hidden');
        btnMap.disabled = this.isInterveneHandOpen();
        this.setText('btn-act-map', i18n.t('sandbox.btn_map'));
      }
      return;
    }
    btnMap?.classList.add('hidden');
    const reqForce = nextCard ? this.getActionRequiredSourceForce(nextCard) : pendingMinForce;
    const isTyping = this.typingTimer !== null || this.typingTargetIndex !== -1;
    const forceNotReady = isChargingPending || (reqForce > 0 && curForce < reqForce);
    const curCard = st.currentActionId && st.currentActionId !== 'root' ? gameData.actionCards.get(st.currentActionId) : null;
    const actName = nextCard
      ? i18n.resolve(nextCard.name) || i18n.t('sandbox.btn_observe_next')
      : (curCard ? i18n.resolve(curCard.name) : '') || i18n.t('sandbox.btn_observe_next');
    btnObserveNext.textContent = actName;
    const usedIds = new Set((st.usedActions || []).map((u) => String(u?.[0] ?? '')));
    const isFirstExpAction = Boolean(
      nextCard && computeActionExpGain(nextCard) > 0 && !usedIds.has(nextCard.id)
    );
    btnObserveNext.classList.toggle('is-unobserved', isFirstExpAction);
    const isObserveTaskTarget = Boolean(
      nextCard && this.isActionTaskTarget(this.activeRun, charDef, nextCard, { isIntervene: false })
    );
    btnObserveNext.classList.toggle('is-task-target', isObserveTaskTarget);
    if (forceNotReady) {
      const stageBase = Number(this.activeSomatosensory?.stageBaseForce ?? 0.5);
      const baseForce = stageBase < reqForce ? stageBase : 0.5;
      const span = Math.max(0.1, reqForce - baseForce);
      const targetPct = clamp(((curForce - baseForce) / span) * 100, 0, 100);
      const wasCharging = btnObserveNext.classList.contains('is-force-charging');
      btnObserveNext.classList.add('is-force-charging');
      this._forceFillTargetPct = targetPct;
      if (!wasCharging || targetPct < this._forceFillDisplayPct - 1) {
        this._forceFillDisplayPct = targetPct;
        btnObserveNext.style.setProperty('--force-fill-pct', `${targetPct.toFixed(2)}%`);
        this.stopForceFillLerp();
      } else {
        this.startForceFillLerp(btnObserveNext);
      }
    } else {
      this.stopForceFillLerp();
      this._forceFillTargetPct = 0;
      this._forceFillDisplayPct = 0;
      btnObserveNext.classList.remove('is-force-charging');
      btnObserveNext.style.removeProperty('--force-fill-pct');
    }
    btnObserveNext.disabled = Boolean(this.isInterveneHandOpen() || isTyping || forceNotReady);
  }

  advanceSelectedCharacterAction() {
    if (this.isInterveneHandOpen()) return;
    if (this.typingTimer !== null || this.typingTargetIndex !== -1) return;
    const ctx = this.getSelectedCharacterRuntimeContext();
    if (!ctx) return;
    const decorOverride = this.getEffectiveDecorOverrideForCharacter(ctx.run, ctx.charDef, ctx.st);
    let nextId = decorOverride
      ? decorOverride.actionId
      : typeof ctx.st.nextActionId === 'string'
        ? ctx.st.nextActionId
        : undefined;
    if (nextId === undefined) {
      nextId = this.rollNextPendingActionForCharacter(ctx.run, ctx.charDef, ctx.st);
    }
    const nextCard = nextId ? gameData.actionCards.get(nextId) : null;
    if (!nextCard) {
      this.showToast(i18n.t('intervene.no_next_action'));
      return;
    }
    const reqForce = this.getActionRequiredSourceForce(nextCard);
    const curForce =
      this.activeSomatosensory?.charId === ctx.charDef.id && this.activeSomatosensory.expiresAt > Date.now()
        ? Number(this.activeSomatosensory.currentForce || 0)
        : 0;
    if (reqForce > 0 && curForce < reqForce) {
      this.showToast(i18n.t('intervene.force_not_ready', { req: reqForce, cur: curForce.toFixed(1) }));
      return;
    }
    const isMystic = normalizeActionCategory(nextCard.actionType || nextCard.category) === 'mystic';
    const decorItemId = decorOverride?.decorItem?.id || '';
    const decorItemName = decorOverride?.decorItem ? i18n.resolve(decorOverride.decorItem.name) : '';
    let decorHotspotId = '';
    let decorHotspotName = '';
    if (decorOverride?.slotKey) {
      const [dsid, dhsId] = String(decorOverride.slotKey).split('::');
      decorHotspotId = dhsId || '';
      const dhs = gameData.scenes.get(dsid)?.hotspots?.find((h) => h.id === dhsId);
      if (dhs) decorHotspotName = i18n.resolve(dhs.name);
    }
    const isAlreadyIntervened = Boolean(
      Array.isArray(ctx.run.intervenedCharsInPhase) &&
      ctx.run.intervenedCharsInPhase.includes(ctx.charDef.id)
    );
    if (!isMystic && !isAlreadyIntervened && !this.devOptionsEnabled) {
      if (!Array.isArray(ctx.run.interveneLockedCharsInPhase)) ctx.run.interveneLockedCharsInPhase = [];
      if (!ctx.run.interveneLockedCharsInPhase.includes(ctx.charDef.id)) {
        ctx.run.interveneLockedCharsInPhase.push(ctx.charDef.id);
      }
    }
    this.executeActionForCharacter(ctx, nextCard, {
      isIntervene: isMystic,
      isInterveneChain: isAlreadyIntervened,
      decorItemName,
      decorHotspotName,
      decorItemId,
      decorHotspotId
    });
    if (decorOverride) {
      this.applyDecorTriggerEffect(ctx.run, ctx.charDef, decorOverride);
    }
  }

  drawInterveneHandCards(run, charId, eligibleEntries) {
    if (!run.mysticInterveneWeights || typeof run.mysticInterveneWeights !== 'object') {
      run.mysticInterveneWeights = {};
    }
    const weights = run.mysticInterveneWeights;

    if (eligibleEntries.length <= 4) {
      return eligibleEntries.map((e) => e.card);
    }

    const nonZero = eligibleEntries.filter((e) => (weights[e.card.id] ?? 1) > 0);
    if (nonZero.length < 4) {
      for (const e of eligibleEntries) {
        weights[e.card.id] = 1;
      }
    }

    const pool = eligibleEntries.filter((e) => (weights[e.card.id] ?? 1) > 0);
    const picked = [];
    const remaining = [...pool];
    while (picked.length < 4 && remaining.length > 0) {
      const totalW = remaining.reduce((sum, e) => sum + e.weight * (weights[e.card.id] ?? 1), 0);
      let roll = Math.random() * (totalW || remaining.length);
      let chosenIdx = remaining.length - 1;
      for (let i = 0; i < remaining.length; i++) {
        roll -= totalW > 0 ? remaining[i].weight * (weights[remaining[i].card.id] ?? 1) : 1;
        if (roll <= 0) {
          chosenIdx = i;
          break;
        }
      }
      const [chosen] = remaining.splice(chosenIdx, 1);
      if (chosen) {
        weights[chosen.card.id] = 0;
        picked.push(chosen.card);
      }
    }
    return picked;
  }

  openActionPoolInterveneModal() {
    const ctx = this.getSelectedCharacterRuntimeContext();
    if (!ctx) return;
    const { run, charDef, st, curHs, charsHere, curEvents } = ctx;
    const viewportEl = document.getElementById('sandbox-viewport');
    if (!viewportEl) return;

    const existingOverlay = document.getElementById('intervene-hand-overlay');
    if (existingOverlay) {
      if (this._intervenePickingLocked) return;
      existingOverlay.remove();
      this.syncSandboxActionDeckButtons();
      return;
    }

    if (
      !this.devOptionsEnabled &&
      Array.isArray(run.intervenedCharsInPhase) &&
      run.intervenedCharsInPhase.includes(charDef.id)
    ) {
      return;
    }

    const curActionId = st.currentActionId || '';
    const hsTargets = Array.isArray(curHs?.targetTypes) ? curHs.targetTypes : [];
    const performedSet = this.getPhasePerformedActionSet(run, charDef.id);
    const mysticLevel = this.getMysticLevel();
    const candidates = Array.from(gameData.actionCards.values())
      .filter((card) => {
        if (performedSet.has(card.id)) return false;
        if (!this.devOptionsEnabled && Math.max(1, Number(card.level ?? 1)) > mysticLevel) return false;
        const parents = Array.isArray(card.parentActions) ? card.parentActions : ['root'];
        return parents.includes('root') || (curActionId && parents.includes(curActionId));
      })
      .map((card) => {
        const baseW = this.calculateActionSpawnWeight(card, {
          charDef,
          st,
          targetEvents: curEvents,
          hotspotTargets: hsTargets,
          phase: run.phase ?? 1,
          sceneCharCount: charsHere.length,
          allowMystic: true,
          ignoreActionLevel: true
        });
        const taskMult = baseW > 0 && this.isMysticInterveneActionTaskCard(run, card.id) ? 2 : 1;
        return { card, weight: baseW * taskMult };
      })
      .filter((e) => e.weight > 0)
      .sort((a, b) => b.weight - a.weight);

    if (candidates.length === 0) {
      this.showToast(i18n.t('intervene.empty_pool'));
      return;
    }

    if (!run.mysticInterveneHandByChar || typeof run.mysticInterveneHandByChar !== 'object') {
      run.mysticInterveneHandByChar = {};
    }
    const candidateMap = new Map(candidates.map((c) => [c.card.id, c.card]));
    let handState = run.mysticInterveneHandByChar[charDef.id];
    const validExistingIds = Array.isArray(handState?.ids)
      ? handState.ids.filter((id) => candidateMap.has(id))
      : [];

    if (!handState || validExistingIds.length === 0) {
      const drawn = this.drawInterveneHandCards(run, charDef.id, candidates);
      handState = {
        ids: drawn.map((c) => c.id),
        rerollsUsed: Number(handState?.rerollsUsed ?? 0)
      };
      run.mysticInterveneHandByChar[charDef.id] = handState;
    } else {
      handState.ids = validExistingIds;
    }

    const cname = i18n.resolve(charDef.name);
    const typeLabelMap = {
      daily: i18n.t('intervene.cat_daily'),
      lewd: i18n.t('intervene.cat_lewd'),
      mystic: i18n.t('intervene.cat_mystic')
    };

    const overlay = document.createElement('div');
    overlay.id = 'intervene-hand-overlay';
    overlay.className = 'intervene-hand-overlay';

    const renderHandCards = () => {
      const maxRerolls = this.getMysticInterveneRerollMax();
      const rerollsLeft = Math.max(0, maxRerolls - (handState.rerollsUsed || 0));
      const canReroll = candidates.length > 4 && rerollsLeft > 0;
      const cards = handState.ids.map((id) => candidateMap.get(id)).filter(Boolean);

      const cardsHtml = cards
        .map((card, idx) => {
          const tLabel = typeLabelMap[normalizeActionCategory(card.actionType || card.category)] || i18n.t('intervene.cat_daily');
          const isTaskCard = this.isActionTaskTarget(run, charDef, card, { isIntervene: true });
          const ratePct = Math.round(this.computeInterveneSuccessRate(charDef, st, card, run.phase ?? 1) * 100);
          return `
            <button type="button" class="intervene-hand-card ${isTaskCard ? 'is-task-target' : ''}" data-actid="${card.id}" style="--enter-delay:${idx * 75}ms; --float-delay:${idx * 0.45}s;">
              <div class="intervene-hand-card-head">
                <span class="intervene-hand-card-title">${i18n.resolve(card.name)}</span>
                <span class="intervene-hand-card-meta">${tLabel} · Lv.${card.level ?? 1} · ${i18n.t('intervene.hand_success_rate', { rate: ratePct })}</span>
              </div>
              <div class="intervene-hand-card-desc">${i18n.resolve(card.description)}</div>
            </button>`;
        })
        .join('');

      overlay.innerHTML = `
        <div class="intervene-hand-header">${i18n.t('intervene.hand_title', { name: cname })}</div>
        <div class="intervene-hand-grid">${cardsHtml}</div>
        <div class="intervene-hand-footer">
          <button type="button" id="btn-intervene-reroll" class="pixel-btn small primary" ${canReroll ? '' : 'disabled'}>
            ${i18n.t('intervene.hand_reroll', { left: rerollsLeft })}
          </button>
        </div>
      `;

      this._intervenePickingLocked = false;
      overlay.querySelectorAll('.intervene-hand-card').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (this._intervenePickingLocked) return;
          const actId = /** @type {HTMLElement} */ (btn).dataset.actid;
          const card = actId ? candidateMap.get(actId) : null;
          if (!card) return;
          this._intervenePickingLocked = true;
          this.syncSandboxActionDeckButtons();
          soundFX.playConfirm();

          const rerollBtn = /** @type {HTMLButtonElement | null} */ (overlay.querySelector('#btn-intervene-reroll'));
          if (rerollBtn) rerollBtn.disabled = true;

          overlay.querySelectorAll('.intervene-hand-card').forEach((other) => {
            if (other === btn) {
              other.classList.add('is-chosen');
            } else {
              other.classList.add('is-dismissed');
            }
          });

          delete run.mysticInterveneHandByChar[charDef.id];
          const successRate = this.computeInterveneSuccessRate(charDef, st, card, run.phase ?? 1);
          const succeeded = this.devOptionsEnabled || Math.random() < successRate;
          if (!succeeded) {
            if (!Array.isArray(run.interveneLockedCharsInPhase)) run.interveneLockedCharsInPhase = [];
            if (!run.interveneLockedCharsInPhase.includes(charDef.id)) {
              run.interveneLockedCharsInPhase.push(charDef.id);
            }
            this.appendLog(['f', charDef.id, card.id, Math.round(successRate * 100)]);
            StorageManager.saveActiveRun(run);
            this.showToast(i18n.t('intervene.fail_toast', { char: cname, action: i18n.resolve(card.name) }));
          } else {
            this.executeActionForCharacter(ctx, card, { isIntervene: true });
          }

          window.setTimeout(() => {
            overlay.classList.add('is-dissipating');
            window.setTimeout(() => {
              this._intervenePickingLocked = false;
              overlay.remove();
              this.syncSandboxActionDeckButtons();
              this.tutorial.notify('intervene_executed', { charId: charDef.id });
            }, 300);
          }, 460);
        });
      });

      overlay.querySelector('#btn-intervene-reroll')?.addEventListener('click', () => {
        if (this._intervenePickingLocked || !canReroll) return;
        soundFX.playClick();
        handState.rerollsUsed = (handState.rerollsUsed || 0) + 1;
        const drawn = this.drawInterveneHandCards(run, charDef.id, candidates);
        handState.ids = drawn.map((c) => c.id);
        renderHandCards();
      });
    };

    renderHandCards();
    viewportEl.appendChild(overlay);
    this.syncSandboxActionDeckButtons();
  }

  planCharactersForPhase(run, targetPhase, { isInitial = false } = {}) {
    const phaseIdx = Math.max(0, Math.min(5, (targetPhase || 1) - 1));
    const targetDay =
      !isInitial && targetPhase < (run.phase || 1) ? (run.day || 1) + 1 : (run.day || 1);
    const rng = createSeededRng(getPhaseSeed(run, targetDay, targetPhase));

    const pickWeighted = (entries) => {
      const valid = entries.filter((e) => e.weight > 0);
      if (valid.length === 0) return entries[0]?.item ?? null;
      const total = valid.reduce((sum, e) => sum + e.weight, 0);
      let roll = rng() * total;
      for (const e of valid) {
        roll -= e.weight;
        if (roll <= 0) return e.item;
      }
      return valid[valid.length - 1].item;
    };

    const enabledScenes = run.enabledSceneIds
      .map((sid) => gameData.scenes.get(sid))
      .filter((sc) => Boolean(sc));

    /** @type {Map<string, Set<string>>} */
    const sceneAdj = new Map();
    for (const sc of enabledScenes) sceneAdj.set(sc.id, new Set());
    for (const sc of enabledScenes) {
      for (const tid of sc.connectedScenes || []) {
        if (sceneAdj.has(tid)) {
          sceneAdj.get(sc.id)?.add(tid);
          sceneAdj.get(tid)?.add(sc.id);
        }
      }
    }
    const computeSceneDistances = (fromSid) => {
      /** @type {Map<string, number>} */
      const distMap = new Map();
      if (!fromSid || !sceneAdj.has(fromSid)) return distMap;
      distMap.set(fromSid, 0);
      const queue = [fromSid];
      for (let head = 0; head < queue.length; head++) {
        const cur = queue[head];
        const curDist = distMap.get(cur) ?? 0;
        for (const nxt of sceneAdj.get(cur) || []) {
          if (!distMap.has(nxt)) {
            distMap.set(nxt, curDist + 1);
            queue.push(nxt);
          }
        }
      }
      return distMap;
    };

    const sceneCounts = new Map();
    const hasRoomInScene = (sc) => {
      if (!sc) return false;
      const cap = Number(sc.maxCharacters);
      if (!cap || cap <= 0) return true;
      return (sceneCounts.get(sc.id) || 0) < cap;
    };

    const shuffledCharIds = [...run.enabledCharIds];
    for (let i = shuffledCharIds.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [shuffledCharIds[i], shuffledCharIds[j]] = [shuffledCharIds[j], shuffledCharIds[i]];
    }

    /** @type {Array<{ charDef: any, st: any, prevSid: string, finalScene: any, chosenHotspot: any, chosenEvent: string, chosenEventCombo: string[], chosenActionId?: string }>} */
    const plan = [];

    for (const cid of shuffledCharIds) {
      const charDef = gameData.characters.get(cid);
      if (!charDef) continue;
      const st = StorageManager.getEffectiveStats(charDef, run);
      const prevSid = typeof st.currentSceneId === 'string' ? st.currentSceneId : '';
      const ew = gameData.getDerivedEventWeights(st);
      const eq = this.getEffectiveEquippedCostumes(st);
      const outingMult = computeOutingWearMultiplier(eq, st.personality, st.libido);
      const prevMem = !isInitial ? this.getPrevPhaseActionMemory(run, cid) : { eventBias: {} };

      // 不再阻止重複抽選：依當前階段事件權重（疊加上階段行動動量）進行加權抽選，並支援前 2~3 高事件組合
      const positiveEvents = EVENT_IDS.map((eid) => {
        const rawW = Math.max(0, Number(ew?.[eid]?.[phaseIdx] ?? 1));
        const bias = Number(prevMem.eventBias?.[eid] ?? 0);
        const effW = Math.max(0, rawW + bias);
        return {
          item: eid,
          weight: eid === 'outing' ? effW * outingMult : effW
        };
      })
        .filter((e) => e.weight > 0)
        .sort((a, b) => b.weight - a.weight);

      /** @type {string[]} */
      const selectedEvents = [];
      if (positiveEvents.length === 0) {
        selectedEvents.push(EVENT_IDS[0]);
      } else {
        const primary = pickWeighted(positiveEvents) || positiveEvents[0].item;
        selectedEvents.push(primary);

        const topPool = positiveEvents.slice(0, 3);
        const topMax = topPool[0].weight;
        if (topPool.length >= 2 && topPool[1].weight >= topMax * 0.45) {
          const combo2Chance = Math.min(0.75, 0.45 + 0.3 * (topPool[1].weight / topMax));
          if (rng() < combo2Chance) {
            for (const cand of topPool) {
              if (!selectedEvents.includes(cand.item)) {
                selectedEvents.push(cand.item);
                break;
              }
            }
          }
        }
        if (
          selectedEvents.length >= 2 &&
          topPool.length >= 3 &&
          topPool[2].weight >= topMax * 0.45
        ) {
          const combo3Chance = Math.min(0.55, 0.25 + 0.3 * (topPool[2].weight / topMax));
          if (rng() < combo3Chance) {
            for (const cand of topPool) {
              if (!selectedEvents.includes(cand.item)) {
                selectedEvents.push(cand.item);
                break;
              }
            }
          }
        }
      }

      const allowedScenes = enabledScenes.filter((sc) =>
        StorageManager.isCharacterAllowedInScene(cid, sc, run, targetPhase)
      );
      const openAllowed = allowedScenes.filter((sc) => hasRoomInScene(sc));
      const candidatePool = openAllowed.length > 0 ? openAllowed : allowedScenes;

      const wantsSocial = selectedEvents.includes('social');
      const primaryEvent = selectedEvents[0];
      const eventWeightMap = new Map(positiveEvents.map((e) => [e.item, e.weight]));
      const EVENT_LEVEL_MULTIPLIER = [0, 1, 2, 3, 4];
      const distMap = !isInitial ? computeSceneDistances(prevSid) : new Map();
      const rawLy = Number(st?.lifestyle?.[1] ?? 0);
      const extroScore = Math.max(-1, Math.min(1, Number.isFinite(rawLy) ? rawLy : 0));
      const introScore = (1 - extroScore) / 2;
      const dropCoeff = 0.015 + 0.035 * introScore;
      const getDistanceMultiplier = (sid) => {
        if (isInitial || !prevSid || !distMap.has(prevSid)) return 1;
        const dist = distMap.has(sid) ? /** @type {number} */ (distMap.get(sid)) : 4;
        if (dist <= 0) return 1;
        return Math.max(0.3, 1 - dropCoeff * dist * dist);
      };
      const getHotspotEventLevel = (hs, ev) => {
        const targets = Array.isArray(hs?.targetTypes) ? hs.targetTypes : [];
        if (!targets.includes(ev)) return 0;
        const raw = hs?.eventLevels?.[ev];
        if (typeof raw === 'number' && Number.isFinite(raw)) {
          return Math.max(0, Math.min(4, Math.round(raw)));
        }
        return 1;
      };

      const scoredScenes = candidatePool.map((sc) => {
        const sceneEventMaxLevel = new Map();
        for (const hs of sc.hotspots || []) {
          for (const t of hs?.targetTypes || []) {
            const lv = getHotspotEventLevel(hs, t);
            if (lv > (sceneEventMaxLevel.get(t) || 0)) {
              sceneEventMaxLevel.set(t, lv);
            }
          }
        }
        let matchedCount = 0;
        let matchScore = 0;
        for (const ev of selectedEvents) {
          const lv = sceneEventMaxLevel.get(ev) || 0;
          if (lv > 0) {
            matchedCount += 1;
            matchScore += (eventWeightMap.get(ev) ?? 1) * EVENT_LEVEL_MULTIPLIER[lv];
          }
        }
        const primaryLv = sceneEventMaxLevel.get(primaryEvent) || 0;
        const hasPrimary = primaryLv > 0;
        if (hasPrimary) {
          matchScore +=
            (eventWeightMap.get(primaryEvent) ?? 1) * EVENT_LEVEL_MULTIPLIER[primaryLv] * 0.5;
        }
        const hasOtherChar = (sceneCounts.get(sc.id) || 0) > 0;
        if (wantsSocial && hasOtherChar && matchedCount > 0) {
          matchScore *= 1.35;
        }
        if (matchedCount > 0) {
          matchScore *= getDistanceMultiplier(sc.id);
        }
        return { sc, matchedCount, matchScore, hasPrimary, hasOtherChar };
      });

      const matchedScenes = scoredScenes.filter((s) => s.matchScore > 0);
      let finalScene = null;

      if (matchedScenes.length > 0) {
        finalScene = pickWeighted(
          matchedScenes.map((s) => ({
            item: s.sc,
            weight: s.matchScore
          }))
        );
      } else {
        finalScene =
          openAllowed.find((sc) => !isInitial && sc.id === prevSid) ||
          openAllowed[0] ||
          allowedScenes.find((sc) => !isInitial && sc.id === prevSid) ||
          allowedScenes[0] ||
          gameData.scenes.get(prevSid) ||
          enabledScenes[0] ||
          null;
      }

      let chosenHotspot = null;
      if (finalScene && Array.isArray(finalScene.hotspots) && finalScene.hotspots.length > 0) {
        const scoredHotspots = finalScene.hotspots.map((hs) => {
          let hitScore = 0;
          for (const ev of selectedEvents) {
            const lv = getHotspotEventLevel(hs, ev);
            if (lv > 0) hitScore += EVENT_LEVEL_MULTIPLIER[lv];
          }
          const primaryLevel = getHotspotEventLevel(hs, primaryEvent);
          return { hs, hitScore, primaryLevel };
        });
        const maxHsScore = scoredHotspots.reduce((m, h) => Math.max(m, h.hitScore), 0);
        if (maxHsScore > 0) {
          let bestHs = scoredHotspots.filter((h) => h.hitScore === maxHsScore);
          const maxPrimaryLv = bestHs.reduce((m, h) => Math.max(m, h.primaryLevel), 0);
          if (maxPrimaryLv > 0) {
            bestHs = bestHs.filter((h) => h.primaryLevel === maxPrimaryLv);
          }
          chosenHotspot = bestHs[Math.floor(rng() * bestHs.length)]?.hs || null;
        } else {
          chosenHotspot =
            finalScene.hotspots[Math.floor(rng() * finalScene.hotspots.length)] || null;
        }
      }

      if (finalScene) {
        sceneCounts.set(finalScene.id, (sceneCounts.get(finalScene.id) || 0) + 1);
      }

      plan.push({
        charDef,
        st,
        prevSid,
        finalScene,
        chosenHotspot,
        chosenEvent: primaryEvent,
        chosenEventCombo: selectedEvents
      });
    }

    // 過濾最終場景／熱區不支援的事件（避免在沒有外出等熱區的場景仍殘留該事件），並於單人場景移除 social
    for (const item of plan) {
      const sid = item.finalScene?.id;
      const isSolo = !sid || (sceneCounts.get(sid) || 0) <= 1;
      const hsEvents = Array.isArray(item.chosenHotspot?.targetTypes)
        ? item.chosenHotspot.targetTypes.filter((t) => EVENT_IDS.includes(t))
        : [];
      const sceneEvents = Array.isArray(item.finalScene?.hotspots)
        ? Array.from(
          new Set(
            item.finalScene.hotspots.flatMap((h) =>
              (Array.isArray(h?.targetTypes) ? h.targetTypes : []).filter((t) => EVENT_IDS.includes(t))
            )
          )
        )
        : [];
      const supported = new Set(hsEvents.length > 0 ? hsEvents : sceneEvents);

      let filtered = item.chosenEventCombo.filter((ev) => {
        if (isSolo && ev === 'social') return false;
        if (supported.size > 0 && !supported.has(ev)) return false;
        return true;
      });

      if (filtered.length === 0) {
        const pool = (hsEvents.length > 0 ? hsEvents : sceneEvents).filter((ev) => !(isSolo && ev === 'social'));
        const fallbackEv = pool[0] || EVENT_IDS.find((eid) => eid !== 'social' && eid !== 'outing') || 'sleep';
        filtered = [fallbackEv];
      }

      item.chosenEventCombo = filtered;
      item.chosenEvent = filtered[0];
      item.chosenActionId = this.pickActionForCharacterContext({
        charDef: item.charDef,
        st: item.st,
        eventCombo: filtered,
        hotspot: item.chosenHotspot,
        parentActionId: 'root',
        phase: targetPhase,
        sceneCharCount: sid ? sceneCounts.get(sid) || 1 : 1,
        allowMystic: false
      });
    }

    return plan;
  }

  getDeterministicPhasePartOrder(run, charDef, st) {
    const derivedParts = gameData.getDerivedBodyParts(st).filter(([pid]) => pid !== 'penis');
    const remaining = derivedParts.map(([pid, w]) => ({
      pid,
      weight: Math.max(0.05, Number(w ?? 0.5))
    }));
    const rng = createSeededRng(hashSeed(run?.phaseSeed ?? 1, charDef?.id || '', 'parts'));
    const partOrder = [];
    while (remaining.length > 0) {
      const totalW = remaining.reduce((sum, entry) => sum + entry.weight, 0);
      let roll = rng() * totalW;
      let pickedIdx = remaining.length - 1;
      for (let i = 0; i < remaining.length; i++) {
        roll -= remaining[i].weight;
        if (roll <= 0) {
          pickedIdx = i;
          break;
        }
      }
      partOrder.push(remaining[pickedIdx].pid);
      remaining.splice(pickedIdx, 1);
    }
    return partOrder;
  }

  assignCharactersForPhase(run, { isInitial = false, precomputedPlan = null } = {}) {
    const plan = precomputedPlan || this.planCharactersForPhase(run, run.phase, { isInitial });
    const moveLogs = [];
    const movePairs = [];

    for (const item of plan) {
      const { charDef, prevSid, finalScene, chosenHotspot, chosenEvent, chosenEventCombo, chosenActionId } = item;
      if (finalScene) {
        StorageManager.recordCharacterStatMutation(run, charDef, 'currentSceneId', finalScene.id);
        if (!isInitial && prevSid && finalScene.id !== prevSid) {
          movePairs.push([charDef.id, finalScene.id]);
          moveLogs.push(
            i18n.t('sandbox.move_log', {
              name: i18n.resolve(charDef.name),
              scene: i18n.resolve(finalScene.name)
            })
          );
        }
      }

      StorageManager.recordCharacterStatMutation(
        run,
        charDef,
        'currentHotspotId',
        chosenHotspot ? chosenHotspot.id : ''
      );
      StorageManager.recordCharacterStatMutation(
        run,
        charDef,
        'currentEventId',
        chosenEvent || ''
      );
      StorageManager.recordCharacterStatMutation(
        run,
        charDef,
        'currentEventCombo',
        Array.isArray(chosenEventCombo) ? chosenEventCombo : []
      );
      StorageManager.recordCharacterStatMutation(run, charDef, 'currentActionId', 'root');
      StorageManager.recordCharacterStatMutation(run, charDef, 'nextActionId', chosenActionId || '');
    }

    return { moveLogs, movePairs };
  }

  triggerWitnessChainReaction(run, actorDef, actionCard, sceneDef, { isClimax = false } = {}) {
    if (!run || !actorDef || !actionCard || !sceneDef) return;
    const actType = normalizeActionCategory(actionCard.actionType || actionCard.category);
    const kws = Array.isArray(actionCard.keywords) ? actionCard.keywords : [];
    if (actType !== 'lewd' && actType !== 'mystic' && !kws.includes('lewd') && !isClimax) return;

    if (!Array.isArray(run.witnessReactionsInPhase)) run.witnessReactionsInPhase = [];
    if (!run.phaseExtraBiasByChar || typeof run.phaseExtraBiasByChar !== 'object') {
      run.phaseExtraBiasByChar = {};
    }
    const addExtraBias = (charId, ev, delta) => {
      if (!charId || !ev || !delta) return;
      if (!run.phaseExtraBiasByChar[charId]) run.phaseExtraBiasByChar[charId] = {};
      run.phaseExtraBiasByChar[charId][ev] = Number(((run.phaseExtraBiasByChar[charId][ev] || 0) + delta).toFixed(2));
    };

    const actorSt = StorageManager.getEffectiveStats(actorDef, run);
    const isOutdoorScene = (sceneDef.hotspots || []).some((hs) => Number(hs?.eventLevels?.outing ?? 0) >= 2);
    const suffix = isClimax ? 'climax' : 'normal';
    const outcomes = [];

    for (const cid of run.enabledCharIds || []) {
      if (cid === actorDef.id) continue;
      const wDef = gameData.characters.get(cid);
      if (!wDef) continue;
      const wSt = StorageManager.getEffectiveStats(wDef, run);
      if (this.getCharacterCurrentSceneId(wDef, wSt, run) !== sceneDef.id) continue;

      const pairKey = `${actorDef.id}->${cid}::${suffix}`;
      if (run.witnessReactionsInPhase.includes(pairKey)) continue;
      run.witnessReactionsInPhase.push(pairKey);

      const res = computeWitnessReactionOutcome({
        actorStats: actorSt,
        witnessStats: wSt,
        card: actionCard,
        isClimax,
        isOutdoorScene
      });

      if (res.witnessAwarenessDelta > 0) {
        const prevAw = Math.max(0, Number(wSt.awareness ?? 0));
        const nextAw = Math.min(100, prevAw + res.witnessAwarenessDelta);
        if (nextAw > prevAw) {
          StorageManager.recordCharacterStatMutation(run, wDef, 'awareness', nextAw);
        }
      }
      if (res.witnessExpDelta > 0) {
        const prevLv = Math.max(1, Number(wSt.actionLevel ?? 1));
        const prog = applyActionExpProgress(prevLv, wSt.actionExp, res.witnessExpDelta);
        StorageManager.recordCharacterStatMutation(run, wDef, 'actionExp', prog.actionExp);
        if (prog.actionLevel !== prevLv) {
          StorageManager.recordCharacterStatMutation(run, wDef, 'actionLevel', prog.actionLevel);
        }
      }
      if (res.witnessLewdBias > 0) {
        addExtraBias(cid, 'lewd', res.witnessLewdBias);
      }

      outcomes.push({
        wDef,
        res,
        score: res.witnessAwarenessDelta + res.witnessExpDelta + res.actorAwarenessDelta
      });
    }

    if (outcomes.length === 0) return;
    outcomes.sort((a, b) => b.score - a.score);
    const top = outcomes[0];

    if (top.res.actorAwarenessDelta > 0) {
      const prevAw = Math.max(0, Number(actorSt.awareness ?? 0));
      const nextAw = Math.min(100, prevAw + top.res.actorAwarenessDelta);
      if (nextAw > prevAw) {
        StorageManager.recordCharacterStatMutation(run, actorDef, 'awareness', nextAw);
      }
    }
    if (top.res.actorLewdBias > 0) addExtraBias(actorDef.id, 'lewd', top.res.actorLewdBias);
    if (top.res.actorSocialBias > 0) addExtraBias(actorDef.id, 'social', top.res.actorSocialBias);
    if (top.res.actorOutingBias > 0) addExtraBias(actorDef.id, 'outing', top.res.actorOutingBias);

    const actorName = i18n.resolve(actorDef.name);
    const witnessName = i18n.resolve(top.wDef.name);
    const parts = [];
    if (top.res.actorAwarenessDelta > 0) {
      parts.push(i18n.t('witness.part_awareness', { name: actorName, val: top.res.actorAwarenessDelta }));
    }
    if (top.res.witnessAwarenessDelta > 0) {
      parts.push(i18n.t('witness.part_awareness', { name: witnessName, val: top.res.witnessAwarenessDelta }));
    }
    if (top.res.witnessExpDelta > 0) {
      parts.push(i18n.t('witness.part_exp', { name: witnessName, val: top.res.witnessExpDelta }));
    }
    if (parts.length > 0) {
      this.showToast(
        i18n.t('witness.toast_body', {
          witness: witnessName,
          parts: parts.join(' · ')
        })
      );
    }
  }

  recordCharacterRecentPartFocus(run, charDef, partId, repeatCount = 1) {
    if (!run || !charDef || !partId) return;
    if (!run.recentPartsByChar || typeof run.recentPartsByChar !== 'object') {
      run.recentPartsByChar = {};
    }
    if (!run.activeFocusPartByChar || typeof run.activeFocusPartByChar !== 'object') {
      run.activeFocusPartByChar = {};
    }
    const curFocus = run.activeFocusPartByChar[charDef.id] || '';
    const res = updateRecentPartFocusWindow(run.recentPartsByChar[charDef.id], partId, curFocus, repeatCount);
    run.recentPartsByChar[charDef.id] = res.recentParts;
    run.activeFocusPartByChar[charDef.id] = res.focusPart;
    if (res.newlyFocusedPart) {
      const partLabel = i18n.t(`editable_terms.bodyparts.${res.newlyFocusedPart}`);
      this.showToast(
        i18n.t('part_focus.toast', {
          name: i18n.resolve(charDef.name),
          part: partLabel
        })
      );
    }
  }

  grantCharacterActionExp(run, charDef, card, { isFirstTime = false, isIntervene = false } = {}) {
    if (!run || !charDef || !card) return { gained: 0, leveledUp: false };
    const baseGain = computeActionExpGain(card, { isFirstTime });
    if (baseGain <= 0) return { gained: 0, leveledUp: false };
    const st = StorageManager.getEffectiveStats(charDef, run);
    const immoral = isIntervene
      ? computeImmoralAwarenessExpBonus(st.awareness ?? 0, baseGain)
      : { totalGain: baseGain, bonusPct: 0 };
    const focusPart = run.activeFocusPartByChar?.[charDef.id] || '';
    const focusMatched = doesActionCardMatchFocusPart(card, focusPart);
    const gained = focusMatched ? Math.max(immoral.totalGain, Math.round(immoral.totalGain * 1.25)) : immoral.totalGain;
    const bonusPct = immoral.bonusPct;
    const prevLv = Math.max(1, Number(st.actionLevel ?? 1));
    const res = applyActionExpProgress(prevLv, st.actionExp, gained);
    StorageManager.recordCharacterStatMutation(run, charDef, 'actionExp', res.actionExp);
    const leveledUp = res.actionLevel !== prevLv;
    if (leveledUp) {
      StorageManager.recordCharacterStatMutation(run, charDef, 'actionLevel', res.actionLevel);
    }
    const actionName = i18n.resolve(card.name);
    const baseMsg = isFirstTime
      ? i18n.t('intervene.exp_first_toast', { action: actionName, gain: gained })
      : i18n.t('intervene.exp_toast', { action: actionName, gain: gained });
    const suffix = bonusPct > 0 ? i18n.t('intervene.exp_immoral_suffix', { pct: bonusPct }) : '';
    this.showToast(`${baseMsg}${suffix}`);
    if (leveledUp) {
      this.showToast(i18n.t('intervene.action_lv_up_toast', { name: i18n.resolve(charDef.name), prev: prevLv, next: res.actionLevel }));
    }
    return { gained, ...res };
  }

  checkAndApplyAwarenessTrigger(run, charDef) {
    if (!run || !charDef) return { triggered: false, dominanceLevelDelta: 0 };
    const st = StorageManager.getEffectiveStats(charDef, run);
    const curAw = Math.max(0, Number(st.awareness ?? 0));
    const { acceptance } = gameData.getDerivedAcceptanceAndRate(st);
    const roll = rollAwarenessTrigger(curAw, acceptance);
    if (!roll.triggered || roll.dominanceLevelDelta <= 0) return roll;
    const prevDom = Math.max(1, Number(st.dominanceLevel ?? 1));
    const nextDom = Math.min(99, prevDom + roll.dominanceLevelDelta);
    if (nextDom > prevDom) {
      StorageManager.recordCharacterStatMutation(run, charDef, 'dominanceLevel', nextDom);
      if (curAw > 50) {
        StorageManager.recordCharacterStatMutation(run, charDef, 'awareness', 50);
      }
      this.showToast(i18n.t('intervene.dom_lv_up_toast', { name: i18n.resolve(charDef.name), prev: prevDom, next: nextDom }));
    }
    return roll;
  }

  computeInterveneKeywordBias(charDef, st, card, phase = 1) {
    if (!st || !card) return 0;
    const kws = Array.isArray(card.keywords) ? card.keywords : [];
    if (kws.length === 0) return 0;

    const ratios = [];
    const phaseIdx = Math.max(0, Math.min(5, Number(phase || 1) - 1));
    const eventWeightsMap = deriveEventWeightsFromQuadrants(st);
    const eq = this.getEffectiveEquippedCostumes(st);
    const outingMult = computeOutingWearMultiplier(eq, st.personality, st.libido);
    const getAdjustedEventW = (eid) => {
      const raw = Math.max(0, Number(eventWeightsMap?.[eid]?.[phaseIdx] ?? 0));
      return eid === 'outing' ? raw * outingMult : raw;
    };
    const eventPhaseWeights = EVENT_IDS.map((eid) => getAdjustedEventW(eid));
    const avgEventWeight = eventPhaseWeights.reduce((sum, w) => sum + w, 0) / Math.max(1, EVENT_IDS.length);

    for (const eid of EVENT_IDS) {
      if (!kws.includes(eid)) continue;
      if (avgEventWeight <= 0) {
        ratios.push(1);
      } else {
        ratios.push(getAdjustedEventW(eid) / avgEventWeight);
      }
    }

    const femaleParts = gameData.getDerivedBodyParts(st).filter(([pid]) => pid !== 'penis');
    const avgPartWeight =
      femaleParts.reduce((sum, [, w]) => sum + Math.max(0, Number(w ?? 0)), 0) / Math.max(1, femaleParts.length);
    const partWeightMap = new Map(femaleParts.map(([pid, w]) => [pid, Math.max(0, Number(w ?? 0))]));

    for (const pid of BODY_PART_IDS) {
      if (pid === 'penis' || !kws.includes(pid)) continue;
      if (avgPartWeight <= 0) {
        ratios.push(1);
      } else {
        ratios.push((partWeightMap.get(pid) ?? 0) / avgPartWeight);
      }
    }

    if (ratios.length === 0) return 0;
    const avgRatio = ratios.reduce((sum, r) => sum + r, 0) / ratios.length;
    return Math.max(-1, Math.min(1, avgRatio - 1));
  }

  isCharacterSleepingInPhase(run, charDef, st) {
    if (!charDef) return false;
    const done = Array.isArray(run?.phaseActionsByChar?.[charDef.id]) ? run.phaseActionsByChar[charDef.id] : [];
    if (done.length > 0) {
      const lastCard = gameData.actionCards.get(done[done.length - 1]);
      return Boolean(Array.isArray(lastCard?.keywords) && lastCard.keywords.includes('sleep'));
    }
    const plannedId = st?.nextActionId;
    if (plannedId) {
      const plannedCard = gameData.actionCards.get(plannedId);
      if (Array.isArray(plannedCard?.keywords) && plannedCard.keywords.includes('sleep')) return true;
    }
    const combo = Array.isArray(st?.currentEventCombo) ? st.currentEventCombo : [];
    return combo[0] === 'sleep';
  }

  computeInterveneSuccessRate(charDef, st, card, phase = 1) {
    if (this.devOptionsEnabled) return 1;
    const mysticLv = this.getMysticLevel();
    const domLv = Math.max(1, Number(st?.dominanceLevel ?? 1));
    const diff = mysticLv - domLv;
    const baseRate = Math.max(0, Math.min(1, 0.5 + (diff >= 0 ? diff * 0.1 : diff * 0.15)));
    const bias = this.computeInterveneKeywordBias(charDef, st, card, phase);
    const modifier = bias * 0.25;
    const actType = normalizeActionCategory(card?.actionType || card?.category);
    const persMod = computeIntervenePersonalityModifier(st?.personality, actType);
    const rawRate = Math.max(0, Math.min(1, baseRate + modifier + persMod));
    const isSleeping = this.isCharacterSleepingInPhase(this.activeRun, charDef, st);
    const libidoScale = computeInterveneLibidoSleepScale(st?.libido, actType, isSleeping);
    const focusPart = this.activeRun?.activeFocusPartByChar?.[charDef?.id] || '';
    const focusBonus = doesActionCardMatchFocusPart(card, focusPart) ? 0.1 : 0;
    return Math.max(0.05, Math.min(1, rawRate * libidoScale + focusBonus));
  }

  computeInterveneAwarenessGain(charDef, st, card, phase = 1) {
    if (!st || !card) return 0;
    const charLv = Math.max(1, Number(st.actionLevel ?? 1));
    const cardLv = Math.max(1, Number(card.level ?? 1));
    const lvPart =
      charLv >= cardLv
        ? 12 * Math.max(0, 1 - (charLv - cardLv) * 0.15)
        : 12 + (cardLv - charLv) * 4.5;
    const bias = this.computeInterveneKeywordBias(charDef, st, card, phase);
    let adjusted = lvPart;
    if (bias < 0) {
      adjusted += -bias * 14;
    } else if (bias > 0) {
      adjusted *= 1 - bias * 0.5;
    }
    const actType = normalizeActionCategory(card?.actionType || card?.category);
    const isSleeping = this.isCharacterSleepingInPhase(this.activeRun, charDef, st);
    if (isSleeping && (actType === 'mystic' || actType === 'lewd')) {
      adjusted *= 0.65;
    }
    const { awarenessRate } = gameData.getDerivedAcceptanceAndRate(st);
    return Math.max(0, Math.round(adjusted * Math.max(0, Number(awarenessRate ?? 1))));
  }

  getPhaseTextCacheVersion(run, charId = '') {
    if (!run) return '';
    return `${run.day}-${run.phase}|${run.commits?.length || 0}|${run.stagedDiffs?.length || 0}|${charId}`;
  }

  getOrCachePhaseText(cacheKey, builder) {
    if (!cacheKey) return builder();
    if (this.phaseTextCache.has(cacheKey)) {
      return this.phaseTextCache.get(cacheKey) || '';
    }
    const text = builder();
    if (text) {
      this.phaseTextCache.set(cacheKey, text);
    }
    return text;
  }

  findScenePath(adjMap, fromSid, toSid) {
    if (!fromSid || !toSid || fromSid === toSid) return fromSid ? [fromSid] : [];
    const queue = [[fromSid]];
    const visited = new Set([fromSid]);
    while (queue.length > 0) {
      const path = queue.shift();
      if (!path) continue;
      const cur = path[path.length - 1];
      const neighbors = adjMap?.get(cur);
      if (!neighbors) continue;
      for (const next of neighbors) {
        if (visited.has(next)) continue;
        const nextPath = [...path, next];
        if (next === toSid) return nextPath;
        visited.add(next);
        queue.push(nextPath);
      }
    }
    return [fromSid, toSid];
  }

  serializeNextPhasePlan(targetPhase, plan) {
    return {
      targetPhase,
      entries: (plan || []).map((item) => ({
        charId: item.charDef?.id || '',
        prevSid: item.prevSid || '',
        finalSceneId: item.finalScene?.id || '',
        chosenHotspotId: item.chosenHotspot?.id || '',
        chosenEvent: item.chosenEvent || '',
        chosenEventCombo: Array.isArray(item.chosenEventCombo) ? [...item.chosenEventCombo] : [],
        chosenActionId: item.chosenActionId || ''
      }))
    };
  }

  deserializeNextPhasePlan(run, expectedPhase) {
    const saved = run?.nextPhasePlan;
    if (!saved || saved.targetPhase !== expectedPhase || !Array.isArray(saved.entries)) {
      return null;
    }
    const plan = [];
    for (const entry of saved.entries) {
      const charDef = gameData.characters.get(entry.charId);
      if (!charDef) continue;
      const st = StorageManager.getEffectiveStats(charDef, run);
      const finalScene = gameData.scenes.get(entry.finalSceneId) || null;
      const chosenHotspot =
        finalScene && Array.isArray(finalScene.hotspots)
          ? finalScene.hotspots.find((h) => h.id === entry.chosenHotspotId) || null
          : null;
      const chosenEventCombo = Array.isArray(entry.chosenEventCombo) ? [...entry.chosenEventCombo] : [];
      const chosenActionId =
        entry.chosenActionId ||
        this.pickActionForCharacterContext({
          charDef,
          st,
          eventCombo: chosenEventCombo,
          hotspot: chosenHotspot,
          parentActionId: 'root'
        });
      plan.push({
        charDef,
        st,
        prevSid: entry.prevSid || (typeof st.currentSceneId === 'string' ? st.currentSceneId : ''),
        finalScene,
        chosenHotspot,
        chosenEvent: entry.chosenEvent || '',
        chosenEventCombo,
        chosenActionId
      });
    }
    return plan.length > 0 ? plan : null;
  }

  buildUpcomingPhaseMemory(run) {
    const nextPrevActions = {};
    const nextPrevExtraKws = {};
    const climaxSet = new Set(Array.isArray(run?.phaseClimaxChars) ? run.phaseClimaxChars : []);
    for (const cid of run?.enabledCharIds || []) {
      const done = Array.isArray(run.phaseActionsByChar?.[cid]) ? run.phaseActionsByChar[cid] : [];
      if (done.length > 0) {
        nextPrevActions[cid] = [...done];
      } else {
        const charDef = gameData.characters.get(cid);
        const st = charDef ? StorageManager.getEffectiveStats(charDef, run) : null;
        const planned = st?.nextActionId || (st?.currentActionId && st.currentActionId !== 'root' ? st.currentActionId : '');
        if (typeof planned === 'string' && planned) {
          nextPrevActions[cid] = [planned];
        }
      }
      if (climaxSet.has(cid)) {
        nextPrevExtraKws[cid] = ['climax_state'];
      }
    }
    const nextPrevExtraBias =
      run?.phaseExtraBiasByChar && typeof run.phaseExtraBiasByChar === 'object'
        ? { ...run.phaseExtraBiasByChar }
        : {};
    return { nextPrevActions, nextPrevExtraKws, nextPrevExtraBias };
  }

  ensureNextPhasePlan(run, { forceRecompute = false } = {}) {
    if (!run) return [];
    const targetPhase = run.phase < 6 ? run.phase + 1 : 1;
    if (!forceRecompute) {
      const existing = this.deserializeNextPhasePlan(run, targetPhase);
      if (existing) return existing;
    }
    // 預先規劃下階段時，暫時以本階段已執行／規劃的行動記憶作為 prevPhase 來源，避免快取吃到再上一階段的舊記憶
    const savedActions = run.prevPhaseActionsByChar;
    const savedExtraKws = run.prevPhaseExtraKeywordsByChar;
    const savedExtraBias = run.prevPhaseExtraBiasByChar;
    const snap = this.buildUpcomingPhaseMemory(run);
    run.prevPhaseActionsByChar = snap.nextPrevActions;
    run.prevPhaseExtraKeywordsByChar = snap.nextPrevExtraKws;
    run.prevPhaseExtraBiasByChar = snap.nextPrevExtraBias;
    let plan;
    try {
      plan = this.planCharactersForPhase(run, targetPhase, { isInitial: false });
    } finally {
      run.prevPhaseActionsByChar = savedActions;
      run.prevPhaseExtraKeywordsByChar = savedExtraKws;
      run.prevPhaseExtraBiasByChar = savedExtraBias;
    }
    run.nextPhasePlan = this.serializeNextPhasePlan(targetPhase, plan);
    return plan;
  }

  startAnimatedPhaseAdvance(prevSummary = i18n.t('sandbox.phase_wait_summary')) {
    if (!this.activeRun || this.isPhaseTransitioning) return;
    const run = this.activeRun;
    const plan = this.ensureNextPhasePlan(run);

    this.cancelPhaseTransition();
    this.isPhaseTransitioning = true;
    this.isRewindingPhase = false;
    const myToken = this.phaseTransitionToken;

    this.selectedHotspotId = null;
    this.selectedStageCharId = null;
    this.viewingMap = true;
    this.renderSandboxView();

    const movingItems = plan.filter(
      (item) => item.prevSid && item.finalScene && item.finalScene.id !== item.prevSid
    );

    const finalize = () => {
      if (myToken !== this.phaseTransitionToken || !this.activeRun) return;
      this.isPhaseTransitioning = false;
      this.isRewindingPhase = false;
      this.isCancelBtnHeld = false;
      this.phaseTransitionRafId = null;
      this.phaseTransitionTimerId = null;
      this.advancePhase(prevSummary, plan);
    };

    const rt = this._mapViewRuntime;
    if (!rt || !rt.mapStage || movingItems.length === 0) {
      this.phaseTransitionTimerId = window.setTimeout(finalize, 320);
      return;
    }

    const { mapStage, posById, clampPan, viewW, viewH, adjMap } = rt;
    let simPan = { ...rt.pan };

    const setStagePan = (x, y) => {
      const clamped = clampPan(x, y);
      mapStage.style.transition = 'none';
      mapStage.style.transform = `translate(${Math.round(clamped.x)}px, ${Math.round(clamped.y)}px)`;
    };

    // 展開線性時間軸片段以支援正播、0.25x 慢放與 2x 倒帶
    /** @type {Array<any>} */
    const segments = [];
    let totalDuration = 0;
    const pushSeg = (seg) => {
      const dur = Math.max(1, seg.duration);
      segments.push({ ...seg, duration: dur, startT: totalDuration, endT: totalDuration + dur });
      totalDuration += dur;
    };

    for (const item of movingItems) {
      const fromPos = posById.get(item.prevSid);
      const toPos = posById.get(item.finalScene.id);
      if (!fromPos || !toPos) continue;

      const path = this.findScenePath(adjMap, item.prevSid, item.finalScene.id);
      const charId = item.charDef.id;
      const iconHtml = this.buildCharacterSwatchIconSvg(item.st);

      const targetStartPan = clampPan(viewW / 2 - fromPos.x, viewH / 2 - fromPos.y);
      const panDist = Math.hypot(targetStartPan.x - simPan.x, targetStartPan.y - simPan.y);
      if (panDist > 4) {
        pushSeg({
          kind: 'pan',
          duration: Math.min(360, Math.max(160, panDist * 1.1)),
          fromPan: { ...simPan },
          toPan: { ...targetStartPan },
          charId,
          iconHtml,
          x: fromPos.x,
          y: fromPos.y
        });
        simPan = { ...targetStartPan };
      }

      for (let idx = 0; idx < path.length - 1; idx++) {
        const segStart = posById.get(path[idx]);
        const segEnd = posById.get(path[idx + 1]);
        if (!segStart || !segEnd) continue;
        const segDist = Math.hypot(segEnd.x - segStart.x, segEnd.y - segStart.y);
        pushSeg({
          kind: 'move',
          duration: Math.min(820, Math.max(360, segDist * 2.4)),
          fromX: segStart.x,
          fromY: segStart.y,
          toX: segEnd.x,
          toY: segEnd.y,
          charId,
          iconHtml
        });
        simPan = clampPan(viewW / 2 - segEnd.x, viewH / 2 - segEnd.y);
      }

      pushSeg({
        kind: 'pause',
        duration: 120,
        pan: { ...simPan },
        charId
      });
    }

    if (segments.length === 0) {
      this.phaseTransitionTimerId = window.setTimeout(finalize, 320);
      return;
    }

    const tokenEl = document.createElement('div');
    tokenEl.className = 'map-travel-token';
    tokenEl.style.display = 'none';
    mapStage.appendChild(tokenEl);
    let lastTokenCharId = '';

    const originAvatars = new Map();
    for (const item of movingItems) {
      const av = /** @type {HTMLElement | null} */ (
        mapStage.querySelector(`[data-map-charid="${item.charDef.id}"]`)
      );
      if (av) originAvatars.set(item.charDef.id, av);
    }

    const renderAt = (tMs) => {
      const clampedT = Math.max(0, Math.min(totalDuration, tMs));
      const seg =
        segments.find((s) => clampedT >= s.startT && clampedT <= s.endT) ||
        segments[segments.length - 1];
      const u = Math.max(0, Math.min(1, (clampedT - seg.startT) / seg.duration));
      const eased = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;

      const startedChars = new Set(
        segments.filter((s) => s.startT <= clampedT).map((s) => s.charId)
      );
      originAvatars.forEach((av, cid) => {
        av.style.opacity = startedChars.has(cid) ? '0.2' : '1';
      });

      if (seg.kind === 'pan') {
        if (lastTokenCharId !== seg.charId) {
          tokenEl.innerHTML = seg.iconHtml;
          lastTokenCharId = seg.charId;
        }
        tokenEl.style.display = 'inline-flex';
        tokenEl.style.transform = `translate(${Math.round(seg.x)}px, ${Math.round(seg.y)}px) translate(-50%, -50%)`;
        setStagePan(
          seg.fromPan.x + (seg.toPan.x - seg.fromPan.x) * eased,
          seg.fromPan.y + (seg.toPan.y - seg.fromPan.y) * eased
        );
      } else if (seg.kind === 'move') {
        if (lastTokenCharId !== seg.charId) {
          tokenEl.innerHTML = seg.iconHtml;
          lastTokenCharId = seg.charId;
        }
        tokenEl.style.display = 'inline-flex';
        const curX = seg.fromX + (seg.toX - seg.fromX) * eased;
        const curY = seg.fromY + (seg.toY - seg.fromY) * eased;
        tokenEl.style.transform = `translate(${curX.toFixed(1)}px, ${curY.toFixed(1)}px) translate(-50%, -50%)`;
        setStagePan(viewW / 2 - curX, viewH / 2 - curY);
      } else {
        tokenEl.style.display = 'none';
        setStagePan(seg.pan.x, seg.pan.y);
      }
    };

    let playhead = 0;
    let lastNow = performance.now();
    renderAt(0);

    const tick = (now) => {
      if (myToken !== this.phaseTransitionToken) {
        tokenEl.remove();
        originAvatars.forEach((av) => {
          av.style.opacity = '';
        });
        return;
      }
      const dt = Math.min(64, Math.max(0, now - lastNow));
      lastNow = now;

      if (this.isRewindingPhase) {
        playhead -= dt * 2.0;
        if (playhead <= 0) {
          tokenEl.remove();
          originAvatars.forEach((av) => {
            av.style.opacity = '';
          });
          this.phaseTransitionRafId = null;
          this.isPhaseTransitioning = false;
          this.isRewindingPhase = false;
          this.isCancelBtnHeld = false;
          this.renderSandboxView();
          return;
        }
        renderAt(playhead);
        this.phaseTransitionRafId = window.requestAnimationFrame(tick);
        return;
      }

      const speedScale = this.isCancelBtnHeld ? 0.25 : 1.0;
      playhead += dt * speedScale;
      if (playhead >= totalDuration) {
        renderAt(totalDuration);
        tokenEl.remove();
        originAvatars.forEach((av) => {
          av.style.opacity = '';
        });
        this.phaseTransitionRafId = null;
        finalize();
        return;
      }
      renderAt(playhead);
      this.phaseTransitionRafId = window.requestAnimationFrame(tick);
    };
    this.phaseTransitionRafId = window.requestAnimationFrame(tick);
  }

  advancePhase(prevSummary = i18n.t('sandbox.phase_advance_default'), precomputedPlan = null) {
    if (!this.activeRun) return;
    const run = this.activeRun;
    this.selectedHotspotId = null;
    this.selectedStageCharId = null;
    this.phaseTextCache.clear();
    if (run.phaseTextCache && typeof run.phaseTextCache === 'object') {
      run.phaseTextCache = {};
    }
    const snap = this.buildUpcomingPhaseMemory(run);
    run.prevPhaseActionsByChar = snap.nextPrevActions;
    run.prevPhaseExtraKeywordsByChar = snap.nextPrevExtraKws;
    run.prevPhaseExtraBiasByChar = snap.nextPrevExtraBias;
    run.phaseExtraBiasByChar = {};
    run.witnessReactionsInPhase = [];
    run.phaseClimaxChars = [];

    run.observedCharsInPhase = [];
    run.observedPartsByCharInPhase = {};
    run.mysticInterveneHandByChar = {};
    run.phaseActionsByChar = {};
    document.getElementById('intervene-hand-overlay')?.remove();
    run.phasePartWeightSnapshot = {};

    StorageManager.ensureTimelineReady(run);
    const intervenedSet = new Set(Array.isArray(run.intervenedCharsInPhase) ? run.intervenedCharsInPhase : []);
    if (!run.charUnintervenedStreak) run.charUnintervenedStreak = {};
    for (const cid of run.enabledCharIds || []) {
      if (intervenedSet.has(cid)) {
        run.charUnintervenedStreak[cid] = 0;
        continue;
      }
      const nextStreak = (run.charUnintervenedStreak[cid] || 0) + 1;
      run.charUnintervenedStreak[cid] = nextStreak;
      const charDef = gameData.characters.get(cid);
      if (!charDef) continue;
      const st = StorageManager.getEffectiveStats(charDef, run);
      const curAw = Math.max(0, Number(st.awareness ?? 0));
      if (curAw > 0) {
        const { acceptance } = gameData.getDerivedAcceptanceAndRate(st);
        const decayedAw = computeAwarenessDecay(curAw, acceptance, nextStreak);
        if (decayedAw !== curAw) {
          StorageManager.recordCharacterStatMutation(run, charDef, 'awareness', decayedAw);
        }
      }
    }
    run.intervenedCharsInPhase = [];
    run.interveneLockedCharsInPhase = [];
    this.tickMysticShopRebatePhase(run);

    let anyAutoDressed = false;
    for (const cid of run.enabledCharIds || []) {
      const charDef = gameData.characters.get(cid);
      if (!charDef) continue;
      const st = StorageManager.getEffectiveStats(charDef, run);
      const nid = st.nextActionId;
      if (nid !== 'act_daily_dress_upper' && nid !== 'act_daily_dress_lower') continue;
      const dressCard = gameData.actionCards.get(nid);
      if (!dressCard) continue;
      if (this.applyActionCostumeChanges(run, charDef, dressCard)) {
        anyAutoDressed = true;
      }
    }
    if (anyAutoDressed) {
      delete run.nextPhasePlan;
    }

    const nextPhase = run.phase < 6 ? run.phase + 1 : 1;
    const effectivePrePlan = anyAutoDressed ? null : precomputedPlan;
    const resolvedPlan =
      effectivePrePlan ||
      this.deserializeNextPhasePlan(run, nextPhase) ||
      this.planCharactersForPhase(run, nextPhase, { isInitial: false });

    if (run.phase < 6) {
      run.phase = run.phase + 1;
    } else {
      run.day += 1;
      run.phase = 1;
      run.itemDailyUses = {};
      this.unlockAchievement('ach_survive_day1');
      if (run.day >= 8) {
        this.unlockAchievement('ach_survive_week1');
      }
    }

    this.advanceHotspotPlacementsForPhase(run);
    StorageManager.commitPhaseNode(run);

    const { movePairs } = this.assignCharactersForPhase(run, {
      isInitial: false,
      precomputedPlan: resolvedPlan
    });
    if (Array.isArray(resolvedPlan)) {
      for (const item of resolvedPlan) {
        if (item.prevSid && item.finalScene && item.finalScene.id !== item.prevSid) {
          this.recentlyMovedCharIds.add(item.charDef.id);
        }
      }
    }

    this.appendLog(['p', run.day, run.phase, movePairs]);
    this.ensureMysticTasksUpToDate(run);
    this.notifyMysticShopFavoritesForPhase(run);
    this.ensureNextPhasePlan(run, { forceRecompute: true });
    StorageManager.saveActiveRun(run);
  }

  hasAchievementUnlocked(achId) {
    return Boolean(this.meta?.unlockedAchievements?.includes(achId));
  }

  isAchievementRewardActive(achId) {
    return this.hasAchievementUnlocked(achId) && !this.meta?.disabledAchievementRewards?.includes(achId);
  }

  isFeatureUnlockedByAchievement(achId) {
    return Boolean(this.devOptionsEnabled || this.isAchievementRewardActive(achId));
  }

  toggleAchievementReward(achId) {
    if (!this.meta || !this.hasAchievementUnlocked(achId)) return;
    if (!Array.isArray(this.meta.disabledAchievementRewards)) {
      this.meta.disabledAchievementRewards = [];
    }
    const idx = this.meta.disabledAchievementRewards.indexOf(achId);
    if (idx >= 0) {
      this.meta.disabledAchievementRewards.splice(idx, 1);
    } else {
      this.meta.disabledAchievementRewards.push(achId);
    }
    StorageManager.saveMeta(this.meta);
    this.renderAll();
  }

  resetSingleAchievement(achId) {
    if (!this.meta || !achId) return;
    this.meta.unlockedAchievements = (this.meta.unlockedAchievements || []).filter((id) => id !== achId);
    if (Array.isArray(this.meta.disabledAchievementRewards)) {
      this.meta.disabledAchievementRewards = this.meta.disabledAchievementRewards.filter((id) => id !== achId);
    }
    if (this.meta.achievementProgress && typeof this.meta.achievementProgress === 'object') {
      if (achId === 'ach_observe_parts_10') this.meta.achievementProgress.observeParts = 0;
      if (achId === 'ach_lewd_actions_5') this.meta.achievementProgress.lewdActions = 0;
    }
    StorageManager.saveMeta(this.meta);
    this.renderAll();
  }

  showAchievementLockedDialog(achId, featureLabel) {
    const ach = gameData.achievements.get(achId);
    const achName = ach ? i18n.resolve(ach.name) : achId;
    const achDesc = ach ? i18n.resolve(ach.description) : '';
    this.openConfirmModal({
      title: i18n.t('achievements_modal.feature_locked_title'),
      message: i18n.t('achievements_modal.feature_locked_msg', {
        name: achName,
        desc: achDesc,
        feature: featureLabel
      }),
      tags: ['compact', 'locked', 'stacked'],
      onConfirm: () => { }
    });
  }

  getAchievementBonusMysticStartPoints() {
    return (
      (this.isAchievementRewardActive('ach_survive_day1') ? 10 : 0) +
      (this.isAchievementRewardActive('ach_survive_week1') ? 10 : 0)
    );
  }

  getAchievementTaskRewardBonus(scope) {
    if (scope === 'daily') return this.isAchievementRewardActive('ach_daily_tasks_all') ? 1 : 0;
    if (scope === 'weekly') return this.isAchievementRewardActive('ach_weekly_tasks_all') ? 10 : 0;
    return 0;
  }

  getMysticTaskEffectiveReward(task) {
    const base = Math.max(1, Math.round(Number(task?.reward ?? 1)));
    const isWeekly = String(task?.id || '').startsWith('weekly_') || String(task?.type || '').startsWith('weekly_');
    return base + this.getAchievementTaskRewardBonus(isWeekly ? 'weekly' : 'daily');
  }

  getAchievementLimitedDiscountBonusPct() {
    return this.isAchievementRewardActive('ach_buy_out_of_print') ? 10 : 0;
  }

  recordAchievementProgress(key, delta = 1) {
    if (!this.meta || this.tutorial?.isActive?.()) return;
    if (!this.meta.achievementProgress || typeof this.meta.achievementProgress !== 'object') {
      this.meta.achievementProgress = { observeParts: 0, lewdActions: 0 };
    }
    const nextVal = Math.max(0, Number(this.meta.achievementProgress[key] ?? 0) + delta);
    this.meta.achievementProgress[key] = nextVal;
    StorageManager.saveMeta(this.meta);
    if (key === 'observeParts' && nextVal >= 10) {
      this.unlockAchievement('ach_observe_parts_10');
    } else if (key === 'lewdActions' && nextVal >= 5) {
      this.unlockAchievement('ach_lewd_actions_5');
    }
  }

  unlockAchievement(achId) {
    if (this.tutorial?.isActive?.() && achId !== 'ach_tutorial_complete') return;
    if (this.meta.unlockedAchievements.includes(achId)) return;
    const ach = gameData.achievements.get(achId);
    if (!ach) return;

    this.meta.unlockedAchievements.push(achId);
    if ((achId === 'ach_survive_day1' || achId === 'ach_survive_week1') && this.activeRun) {
      const run = /** @type {any} */ (this.activeRun);
      run.mysticPoints = Math.max(0, Number(run.mysticPoints ?? 0)) + 10;
      StorageManager.saveActiveRun(run);
      this.setText('mystic-points-val', String(this.getMysticPoints()));
    }
    if (ach.unlockCards) {
      for (const cid of ach.unlockCards) {
        if (gameData.actionCards.has(cid) && !this.meta.unlockedActionCards.includes(cid)) {
          this.meta.unlockedActionCards.push(cid);
        }
        if (gameData.itemCards.has(cid) && !this.meta.unlockedItemCards.includes(cid)) {
          this.meta.unlockedItemCards.push(cid);
        }
      }
    }

    StorageManager.saveMeta(this.meta);
    soundFX.playUnlock();
    const achName = i18n.resolve(ach.name);
    const achReward = ach.rewardText ? i18n.resolve(ach.rewardText) : '';
    this.showToast(
      achReward
        ? i18n.t('achievements_modal.unlock_toast', { name: achName, reward: achReward })
        : i18n.t('achievements_modal.unlock_toast_no_reward', { name: achName })
    );
  }

  formatLogEntry(displayLine, fullLine, isTyping = false) {
    const escapeHtml = (str) =>
      String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

    const line = String(fullLine || displayLine || '');
    let entryCls = 'log-entry';
    if (line.startsWith('—— ')) entryCls += ' log-phase';
    else if (line.startsWith('▶') || line.startsWith('✨') || line.startsWith('⏪')) entryCls += ' log-action';
    else if (line.startsWith('→ ')) entryCls += ' log-move';
    else if (line.startsWith('【')) entryCls += ' log-observe';

    let charColor = '';
    const fullPrefixMatch = line.match(/^【([^】]+)】/);
    const fullPrefixText = fullPrefixMatch ? fullPrefixMatch[1] : '';
    const lookPrefix = i18n.t('sandbox.look_prefix');
    const isCharPrefix =
      !fullPrefixMatch ||
      fullPrefixText.startsWith(lookPrefix) ||
      Array.from(gameData.characters.values()).some((c) => {
        const cname = i18n.resolve(c.name);
        return cname && fullPrefixText.startsWith(cname);
      });

    if (!line.startsWith('—— ') && !line.startsWith('→ ') && isCharPrefix) {
      const matchedChars = [];
      for (const c of gameData.characters.values()) {
        const cname = i18n.resolve(c.name);
        if (cname && line.includes(cname)) {
          matchedChars.push(c);
        }
      }
      if (matchedChars.length === 1) {
        charColor = matchedChars[0].initialStats?.hairColor || '#9c6334';
        entryCls += ' has-char-accent';
      } else if (fullPrefixText.startsWith(lookPrefix) && this.selectedStageCharId) {
        const vc = gameData.characters.get(this.selectedStageCharId);
        if (vc) {
          charColor = vc.initialStats?.hairColor || '#9c6334';
          entryCls += ' has-char-accent';
        }
      }
    }

    let prefixHtml = '';
    let bodyRaw = String(displayLine || '');
    const prefixMatch = bodyRaw.match(/^【([^】]+)】\s*([\s\S]*)$/);
    if (prefixMatch) {
      prefixHtml = `<span class="log-tag-pill">${escapeHtml(prefixMatch[1])}</span>`;
      bodyRaw = prefixMatch[2] || '';
    }

    return { html: `${prefixHtml}${escapeHtml(bodyRaw).replace(/\n/g, '<br>')}`, charColor, entryCls };
  }

  finishActiveTyping() {
    if (this.typingTimer !== null) {
      window.clearInterval(this.typingTimer);
      this.typingTimer = null;
    }
    if (this.typingTargetIndex !== -1) {
      const fullLine = this.typingFullChars.join('');
      const consoleEl = document.getElementById('sandbox-log-console');
      const latestEntry = consoleEl?.firstElementChild;
      if (latestEntry && fullLine) {
        const { html, charColor, entryCls } = this.formatLogEntry(fullLine, fullLine, false);
        latestEntry.className = entryCls;
        if (charColor) {
          /** @type {HTMLElement} */ (latestEntry).style.setProperty('--log-char-color', charColor);
        }
        latestEntry.innerHTML = html;
        const floatEl = document.getElementById('mystic-floating-log');
        if (floatEl && !floatEl.classList.contains('hidden')) {
          this.syncMysticFloatingLogText(fullLine, fullLine, false);
        }
      }
      this.typingTargetIndex = -1;
      this.typingCharCount = 0;
      this.typingFullChars = [];
    }
    this.updateObserveNextButtonState();
  }

  resolveLogText(entry) {
    if (typeof entry === 'string') return entry;
    if (!Array.isArray(entry)) return '';
    const cached = this.resolvedLogTextCache.get(entry);
    if (cached && cached.lang === i18n.currentLang) {
      return cached.text;
    }
    const text = this.computeLogText(entry);
    if (text) {
      this.resolvedLogTextCache.set(entry, { lang: i18n.currentLang, text });
    }
    return text;
  }

  computeLogText(entry) {
    const [kind] = entry;
    if (kind === 'w') {
      const [, day, phase] = entry;
      return i18n.t('sandbox.welcome_log', { day, phase: i18n.t(`phases.${phase}`) });
    }
    if (kind === 'r') {
      const [, day, phase] = entry;
      return i18n.t('sandbox.rewind_log', { day, phase: i18n.t(`phases.${phase}`) });
    }
    if (kind === 'p') {
      const [, day, phase, movePairs] = entry;
      const headerLine = i18n.t('sandbox.phase_log_header', { day, phase: i18n.t(`phases.${phase}`) });
      if (!Array.isArray(movePairs) || movePairs.length === 0) return headerLine;
      const moveLogs = movePairs.map(([cid, sid]) => {
        const c = gameData.characters.get(cid);
        const s = gameData.scenes.get(sid);
        return i18n.t('sandbox.move_log', {
          name: c ? i18n.resolve(c.name) : cid,
          scene: s ? i18n.resolve(s.name) : sid
        });
      });
      return `${headerLine}\n${moveLogs.join('、')}`;
    }
    if (kind === 'm') {
      const [, sid] = entry;
      const s = gameData.scenes.get(sid);
      return `→ ${s ? i18n.resolve(s.name) : sid}`;
    }
    if (kind === 'b') {
      const [, cid] = entry;
      const c = gameData.characters.get(cid);
      if (!c) return '';
      const cname = i18n.resolve(c.name);
      const ctitle = i18n.resolve(c.title);
      const cbio = i18n.resolve(c.bio);
      const header = ctitle ? `${cname} — ${ctitle}` : cname;
      return `【${header}】${cbio}`;
    }
    if (kind === 'h') {
      const [, sid, hsid] = entry;
      const s = gameData.scenes.get(sid);
      const hs = s?.hotspots?.find((h) => h.id === hsid);
      if (!hs) return '';
      return `【${i18n.resolve(hs.name)}】${i18n.resolve(hs.observeText)}`;
    }
    if (kind === 'o') {
      const [, cid, partId, cardId, sid, hsid, stepIdx] = entry;
      const c = gameData.characters.get(cid);
      if (!c || !this.activeRun) return '';
      const st = StorageManager.getEffectiveStats(c, this.activeRun);
      const scene = sid ? gameData.scenes.get(sid) || null : null;
      const hs = scene && hsid ? (scene.hotspots || []).find((h) => h.id === hsid) || null : null;
      const card = cardId ? gameData.actionCards.get(cardId) : null;
      const stepSeed = (getPhaseSeed(this.activeRun) ^ Math.imul((Number(stepIdx) || 0) + 1, 2654435761)) >>> 0;
      const text = i18n.withRng(createSeededRng(stepSeed), () => {
        if (card) {
          const rendered = i18n.renderActionTemplateList(card, c, st, {
            scene,
            hotspot: hs,
            targetBodyPart: partId,
            phase: this.activeRun?.phase ?? 1
          });
          if (rendered) return rendered;
        }
        return i18n.renderObserveTemplate(partId, c, st, {
          scene,
          hotspot: hs,
          phase: this.activeRun?.phase ?? 1
        }).text;
      });
      return this.formatCharPrefixedLog(c, text || i18n.t('char_panel.part_normal', { part: partId }));
    }
    if (kind === 'e') {
      const [, cid, actId, sid, hsid, stepIdx] = entry;
      const c = gameData.characters.get(cid);
      if (!c || !this.activeRun) return '';
      const st = StorageManager.getEffectiveStats(c, this.activeRun);
      const scene = sid ? gameData.scenes.get(sid) || null : null;
      const hs = scene && hsid ? (scene.hotspots || []).find((h) => h.id === hsid) || null : null;
      const card = actId ? gameData.actionCards.get(actId) : null;
      const stepSeed = (getPhaseSeed(this.activeRun) ^ Math.imul((Number(stepIdx) || 0) + 1, 2654435761)) >>> 0;
      const text = i18n.withRng(createSeededRng(stepSeed), () => {
        if (card) {
          const rendered = i18n.renderActionTemplateList(card, c, st, {
            scene,
            hotspot: hs,
            phase: this.activeRun?.phase ?? 1
          });
          if (rendered) return rendered;
        }
        return i18n.renderCompositeTemplate({
          type: 'behavior',
          keywords: Array.isArray(st.currentEventCombo) && st.currentEventCombo.length > 0 ? st.currentEventCombo : [st.currentEventId || EVENT_IDS[0]],
          charDef: c,
          stats: st,
          context: { scene, hotspot: hs, phase: this.activeRun?.phase ?? 1 }
        });
      });
      return text ? this.formatCharPrefixedLog(c, text) : '';
    }
    if (kind === 'a') {
      const [, cid, actId, sid, hsid, toyId, stepIdx, decorItemId, decorHotspotId] = entry;
      const c = gameData.characters.get(cid);
      const card = gameData.actionCards.get(actId);
      if (!c || !card || !this.activeRun) return '';
      const st = StorageManager.getEffectiveStats(c, this.activeRun);
      const scene = sid ? gameData.scenes.get(sid) || null : null;
      const hs = scene && hsid ? (scene.hotspots || []).find((h) => h.id === hsid) || null : null;
      const toy = toyId ? gameData.itemCards.get(toyId) || null : null;
      const decorItem = decorItemId ? gameData.itemCards.get(decorItemId) || null : null;
      const decorHs = scene && decorHotspotId ? (scene.hotspots || []).find((h) => h.id === decorHotspotId) || null : null;
      const stepSeed = (getPhaseSeed(this.activeRun) ^ Math.imul((Number(stepIdx) || 0) + 1, 2654435761)) >>> 0;
      const text =
        i18n.withRng(createSeededRng(stepSeed), () =>
          i18n.renderActionTemplateList(card, c, st, {
            scene,
            hotspot: hs,
            phase: this.activeRun?.phase ?? 1,
            toyItemName: toy ? i18n.resolve(toy.name) : undefined,
            decorItemName: decorItem ? i18n.resolve(decorItem.name) : undefined,
            decorHotspotName: decorHs ? i18n.resolve(decorHs.name) : undefined
          })
        ) || i18n.resolve(card.description) || i18n.resolve(card.name);
      return this.formatCharPrefixedLog(c, text);
    }
    if (kind === 'd') {
      const [, itemId, remTrig, remPhases] = entry;
      return this.formatHotspotItemDetailLog(itemId, remTrig, remPhases);
    }
    if (kind === 'i') {
      const [, charId] = entry;
      return this.formatCharacterOwnedItemsLog(charId);
    }
    if (kind === 'f') {
      const [, cid, actId, ratePct] = entry;
      const c = cid ? gameData.characters.get(cid) : null;
      const card = actId ? gameData.actionCards.get(actId) : null;
      const summary = i18n.t('intervene.fail_summary', {
        char: c ? i18n.resolve(c.name) : String(cid || ''),
        action: card ? i18n.resolve(card.name) : String(actId || '')
      });
      return i18n.t('intervene.fail_rate_log', {
        summary,
        rate: Number(ratePct ?? 0)
      });
    }
    if (kind === 't') {
      const [, key, params] = entry;
      if (!key) return '';
      const resolvedParams = params && typeof params === 'object' ? { ...params } : {};
      if (key === 'tutorial.log_intro' && typeof resolvedParams.phase === 'number') {
        resolvedParams.phase = i18n.t(`phases.${resolvedParams.phase}`);
      }
      return i18n.t(String(key), resolvedParams);
    }
    if (kind === 'l') {
      const [, cid, line] = entry;
      const c = cid ? gameData.characters.get(cid) : null;
      return c ? this.formatCharPrefixedLog(c, line) : String(line || '');
    }
    return '';
  }

  updateMysticFloatingLog(htmlOrNull, entryCls = 'log-entry is-latest', charColor = '') {
    const floatEl = document.getElementById('mystic-floating-log');
    if (!floatEl) return;
    if (!htmlOrNull || !this.viewingMystic) {
      if (!floatEl.classList.contains('hidden')) {
        floatEl.classList.add('hidden');
        floatEl.replaceChildren();
      }
      return;
    }
    const shell = document.getElementById('app-shell');
    const panel = document.getElementById('mystic-power-panel');
    if (shell && panel) {
      const sRect = shell.getBoundingClientRect();
      const pRect = panel.getBoundingClientRect();
      const bottomPx = Math.max(12, Math.round(sRect.bottom - pRect.bottom + 12));
      floatEl.style.bottom = `${bottomPx}px`;
    }
    const item = document.createElement('div');
    item.className = entryCls || 'log-entry is-latest';
    if (charColor) item.style.setProperty('--log-char-color', charColor);
    item.innerHTML = htmlOrNull;
    floatEl.replaceChildren(item);
    floatEl.classList.remove('hidden');
  }

  syncMysticFloatingLogText(partialText, fullText, isTyping = true) {
    if (!this.viewingMystic) return;
    const { html, entryCls, charColor } = this.formatLogEntry(partialText, fullText, isTyping);
    this.updateMysticFloatingLog(html, entryCls, charColor);
  }

  appendLog(entry, preResolvedRawText = null) {
    if (!this.activeRun) return;
    this.finishActiveTyping();

    let text = '';
    if (
      typeof preResolvedRawText === 'string' &&
      preResolvedRawText &&
      Array.isArray(entry) &&
      (entry[0] === 'o' || entry[0] === 'a')
    ) {
      const c = gameData.characters.get(entry[1]);
      if (c) {
        text = this.formatCharPrefixedLog(c, preResolvedRawText);
        this.resolvedLogTextCache.set(entry, { lang: i18n.currentLang, text });
      }
    }
    if (!text) {
      text = this.resolveLogText(entry);
    }
    this.activeRun.logs.push(entry);
    if (this.activeRun.logs.length > MAX_RUN_LOGS) {
      this.activeRun.logs = this.activeRun.logs.slice(-MAX_RUN_LOGS);
    }
    StorageManager.saveActiveRun(this.activeRun);

    const speedSec = this.getEffectiveTextSpeed();
    const chars = Array.from(text);
    if (speedSec <= 0 || chars.length <= 1) {
      this.renderSandboxView();
      this.syncMysticFloatingLogText(text, text, true);
      return;
    }

    const prefixMatch = text.match(/^【[^】]+】\s*/);
    const initialCount = prefixMatch ? Math.min(chars.length, Array.from(prefixMatch[0]).length + 1) : 1;

    this.typingTargetIndex = this.activeRun.logs.length - 1;
    this.typingFullChars = chars;
    this.typingCharCount = initialCount;
    this.renderSandboxView();
    this.syncMysticFloatingLogText(chars.slice(0, initialCount).join(''), text, true);
    soundFX.playTypeBlip(chars[initialCount - 1] || chars[0]);

    const intervalMs = Math.max(10, Math.round(speedSec * 1000));
    this.typingTimer = window.setInterval(() => {
      const nextChar = this.typingFullChars[this.typingCharCount] || '';
      this.typingCharCount += 1;
      const consoleEl = document.getElementById('sandbox-log-console');
      const latestEntry = consoleEl?.firstElementChild;
      const partial = this.typingFullChars.slice(0, this.typingCharCount).join('');
      if (latestEntry) {
        latestEntry.innerHTML = this.formatLogEntry(partial, text, true).html;
      }
      this.syncMysticFloatingLogText(partial, text, true);
      if (consoleEl) {
        consoleEl.scrollTop = 0;
      }
      soundFX.playTypeBlip(nextChar);
      if (this.typingCharCount >= this.typingFullChars.length) {
        this.finishActiveTyping();
      }
    }, intervalMs);
  }

  promptJsonImport(onParsed) {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          onParsed(JSON.parse(String(reader.result)));
        } catch {
          soundFX.playCancel();
          this.showToast(i18n.t('common.toast_mod_error'));
        }
      };
      reader.readAsText(file);
    };
    input.click();
  }

  toastQueue = [];
  activeToasts = [];
  toastDispatchTimer = null;
  lastToastShownAt = 0;

  showToast(msg) {
    if (!msg) return;
    const text = String(msg);
    const lastActive = this.activeToasts[this.activeToasts.length - 1];
    if (lastActive && lastActive.text === text && this.toastQueue.length === 0) return;
    if (this.toastQueue[this.toastQueue.length - 1] === text) return;
    this.toastQueue.push(text);
    this.scheduleToastDispatch();
  }

  scheduleToastDispatch() {
    if (this.toastDispatchTimer !== null) return;
    if (this.toastQueue.length === 0 || this.activeToasts.length >= 3) return;
    const elapsed = Date.now() - this.lastToastShownAt;
    const waitMs = this.activeToasts.length === 0 || elapsed >= 1000 ? 0 : 1000 - elapsed;
    if (waitMs === 0) {
      const nextMsg = this.toastQueue.shift();
      if (nextMsg) this.mountToastItem(nextMsg);
      if (this.toastQueue.length > 0 && this.activeToasts.length < 3) {
        this.toastDispatchTimer = window.setTimeout(() => {
          this.toastDispatchTimer = null;
          this.scheduleToastDispatch();
        }, 1000);
      }
      return;
    }
    this.toastDispatchTimer = window.setTimeout(() => {
      this.toastDispatchTimer = null;
      this.scheduleToastDispatch();
    }, waitMs);
  }

  mountToastItem(msg) {
    const container = document.getElementById('pixel-toast');
    if (!container) return;
    this.lastToastShownAt = Date.now();
    container.classList.remove('hidden');

    const itemEl = document.createElement('div');
    itemEl.className = 'pixel-toast-item toast-entering';
    itemEl.textContent = msg;
    container.appendChild(itemEl);

    const record = { el: itemEl, text: msg };
    this.activeToasts.push(record);

    window.setTimeout(() => {
      itemEl.classList.remove('toast-entering');
    }, 220);

    window.setTimeout(() => {
      itemEl.classList.add('toast-leaving');
      window.setTimeout(() => {
        const remaining = this.activeToasts.filter((t) => t !== record);
        const prevTops = remaining.map((t) => t.el.getBoundingClientRect().top);
        itemEl.remove();
        this.activeToasts = remaining;
        remaining.forEach((t, idx) => {
          const dy = prevTops[idx] - t.el.getBoundingClientRect().top;
          if (Math.abs(dy) >= 0.5) {
            t.el.style.transition = 'none';
            t.el.style.transform = `translateY(${dy}px)`;
            void t.el.offsetHeight;
            t.el.style.transition = 'opacity 0.24s ease, transform 0.24s cubic-bezier(0.22, 1, 0.36, 1)';
            t.el.style.transform = 'translateY(0)';
          }
        });
        if (this.activeToasts.length === 0 && this.toastQueue.length === 0) {
          container.classList.add('hidden');
        }
        this.scheduleToastDispatch();
      }, 240);
    }, 4000);
  }

  setText(id, text) {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  }
}

window.addEventListener('DOMContentLoaded', () => {
  const app = new DioramaApp();
  app.init().catch((err) => console.error(err));
});

