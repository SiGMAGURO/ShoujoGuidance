import { i18n } from './i18n.js';

export const TUTORIAL_FIXED = {
  char1Id: 'char_elena',
  char2Id: 'char_rigetsu',
  char1Event: 'wash',
  char1Part: 'hair',
  char1CostumeSlot: 'top',
  hotspotSceneId: 'scene_dining',
  hotspotId: 'hs_dining_table',
  shopItemId: 'item_decor_tea_set'
};

/**
 * @typedef {Object} TutorialStepDef
 * @property {string} id
 * @property {() => HTMLElement[]} targets
 * @property {() => HTMLElement[]} [passiveTargets]
 * @property {string} hintKey
 * @property {() => Record<string, string>} [hintParams]
 * @property {boolean} continueEnabled
 */

export class TutorialController {
  /**
   * @param {any} app
   */
  constructor(app) {
    this.app = app;
    this.active = false;
    this.sandboxFreeMode = false;
    this.stepIndex = 0;
    this._rafPending = false;
    this._resizeObserver = null;
    this._onWindowResize = () => this.scheduleRefresh();
    this._boundListeners = false;
  }

  isActive() {
    return this.active;
  }

  isSandboxFreeMode() {
    return this.sandboxFreeMode;
  }

  start() {
    this.active = true;
    this.sandboxFreeMode = false;
    this.stepIndex = 0;
    this._bindGlobalObservers();
    this.syncWaitButton();
    this.scheduleRefresh();
  }

  enterFreeMode() {
    this.active = false;
    this.sandboxFreeMode = true;
    this.stepIndex = 0;
    this._hideOverlayElements();
    this.syncWaitButton();
  }

  _hideOverlayElements() {
    const overlay = document.getElementById('tutorial-overlay');
    if (overlay) overlay.classList.add('hidden');
    const pathEl = document.getElementById('tutorial-mask-path');
    if (pathEl) pathEl.setAttribute('d', '');
    const ringLayer = document.getElementById('tutorial-ring-layer');
    if (ringLayer) ringLayer.replaceChildren();
    const hintEl = document.getElementById('tutorial-hint-pill');
    if (hintEl) hintEl.classList.add('hidden');
  }

  finish() {
    this.active = false;
    this.sandboxFreeMode = false;
    this.stepIndex = 0;
    this._hideOverlayElements();

    const btnWait = /** @type {HTMLButtonElement | null} */ (document.getElementById('btn-act-wait'));
    if (btnWait) {
      btnWait.classList.remove('is-tutorial-continue');
      btnWait.disabled = false;
    }
    document.getElementById('sandbox-main-stack')?.classList.remove('is-tutorial-block-locator');
  }

  _bindGlobalObservers() {
    if (this._boundListeners) return;
    this._boundListeners = true;
    window.addEventListener('resize', this._onWindowResize);
    if (typeof ResizeObserver !== 'undefined') {
      this._resizeObserver = new ResizeObserver(() => this.scheduleRefresh());
      const shell = document.getElementById('app-shell');
      const charPanel = document.getElementById('sandbox-char-panel');
      const mysticBody = document.getElementById('mystic-tab-body');
      const floatLog = document.getElementById('mystic-floating-log');
      if (shell) this._resizeObserver.observe(shell);
      if (charPanel) this._resizeObserver.observe(charPanel);
      if (mysticBody) this._resizeObserver.observe(mysticBody);
      if (floatLog) this._resizeObserver.observe(floatLog);
    }
    const mysticBody = document.getElementById('mystic-tab-body');
    mysticBody?.addEventListener('scroll', () => this.scheduleRefresh(), { passive: true });
    const logConsole = document.getElementById('sandbox-log-console');
    logConsole?.addEventListener('scroll', () => this.scheduleRefresh(), { passive: true });
  }

  /** @returns {TutorialStepDef[]} */
  getSteps() {
    const q = (sel) => /** @type {HTMLElement | null} */ (document.querySelector(sel));
    const qAll = (sel) => /** @type {HTMLElement[]} */ (Array.from(document.querySelectorAll(sel)));
    const elArr = (...els) => els.filter(Boolean);
    const consoleFrame = () => q('.sandbox-console-frame');
    const waitBtn = () => q('#btn-act-wait');
    const mapBtn = () => q('#btn-act-map');
    const sceneName = () => {
      const sc = this.app.getSceneById?.(TUTORIAL_FIXED.hotspotSceneId);
      return sc ? i18n.resolve(sc.name) : TUTORIAL_FIXED.hotspotSceneId;
    };
    const hotspotName = () => {
      const sc = this.app.getSceneById?.(TUTORIAL_FIXED.hotspotSceneId);
      const hs = sc?.hotspots?.find((h) => h.id === TUTORIAL_FIXED.hotspotId);
      return hs ? i18n.resolve(hs.name) : TUTORIAL_FIXED.hotspotId;
    };
    const charName = (cid) => {
      const ch = this.app.getCharById?.(cid);
      return ch ? i18n.resolve(ch.name) : cid;
    };

    return [
      // 01: 開局點「神秘力量」
      {
        id: '01_open_mystic',
        targets: () => elArr(mapBtn()),
        passiveTargets: () => elArr(consoleFrame()),
        hintKey: 'tutorial.hint_open_mystic',
        continueEnabled: false
      },
      // 02: 查看每日任務 1 + 繼續
      {
        id: '02_read_daily_1',
        targets: () => elArr(waitBtn()),
        passiveTargets: () => elArr(q('[data-tutorial-task="daily_1"]'), consoleFrame()),
        hintKey: 'tutorial.hint_click_continue',
        continueEnabled: true
      },
      // 03: 回箱庭地圖
      {
        id: '03_back_to_map_for_hs',
        targets: () => elArr(mapBtn()),
        passiveTargets: () => elArr(consoleFrame()),
        hintKey: 'tutorial.hint_open_map',
        continueEnabled: false
      },
      // 04: 點擊任務 1 指定場景
      {
        id: '04_enter_hs_scene',
        targets: () => elArr(q(`.map-node-card[data-sid="${TUTORIAL_FIXED.hotspotSceneId}"]`)),
        passiveTargets: () => elArr(consoleFrame()),
        hintKey: 'tutorial.hint_enter_scene',
        hintParams: () => ({ scene: sceneName() }),
        continueEnabled: false
      },
      // 05: 點擊任務 1 指定熱區
      {
        id: '05_click_hotspot',
        targets: () => elArr(q(`.hotspot-pin[data-hsid="${TUTORIAL_FIXED.hotspotId}"]`)),
        passiveTargets: () => elArr(consoleFrame()),
        hintKey: 'tutorial.hint_inspect_hotspot',
        hintParams: () => ({ hotspot: hotspotName() }),
        continueEnabled: false
      },
      // 06: 熱區說明 + 繼續
      {
        id: '06_hotspot_continue',
        targets: () => elArr(waitBtn()),
        passiveTargets: () => elArr(consoleFrame()),
        hintKey: 'tutorial.hint_click_continue',
        continueEnabled: true
      },
      // 07: 回箱庭地圖
      {
        id: '07_back_to_map_for_daily25',
        targets: () => elArr(mapBtn()),
        passiveTargets: () => elArr(consoleFrame()),
        hintKey: 'tutorial.hint_open_map',
        continueEnabled: false
      },
      // 08: 點神秘力量
      {
        id: '08_open_mystic_daily25',
        targets: () => elArr(mapBtn()),
        passiveTargets: () => elArr(consoleFrame()),
        hintKey: 'tutorial.hint_open_mystic',
        continueEnabled: false
      },
      // 09: 框出每日任務 2~5 + 繼續
      {
        id: '09_read_daily_2_to_5',
        targets: () => elArr(waitBtn()),
        passiveTargets: () =>
          elArr(
            q('[data-tutorial-task="daily_2"]'),
            q('[data-tutorial-task="daily_3"]'),
            q('[data-tutorial-task="daily_4"]'),
            q('[data-tutorial-task="daily_5"]'),
            consoleFrame()
          ),
        hintKey: 'tutorial.hint_click_continue',
        continueEnabled: true
      },
      // 10: 回箱庭地圖找角色 1
      {
        id: '10_back_to_map_for_char1',
        targets: () => elArr(mapBtn()),
        passiveTargets: () => elArr(consoleFrame()),
        hintKey: 'tutorial.hint_open_map',
        continueEnabled: false
      },
      // 11: 展開角色列表
      {
        id: '11_open_char_drawer',
        targets: () => elArr(q('#btn-map-char-toggle')),
        passiveTargets: () => elArr(consoleFrame()),
        hintKey: 'tutorial.hint_open_char_drawer',
        continueEnabled: false
      },
      // 12: 點擊角色 1
      {
        id: '12_select_char1',
        targets: () => elArr(q(`#map-char-drawer [data-locator-charid="${TUTORIAL_FIXED.char1Id}"]`)),
        passiveTargets: () => elArr(consoleFrame()),
        hintKey: 'tutorial.hint_select_char',
        hintParams: () => ({ name: charName(TUTORIAL_FIXED.char1Id) }),
        continueEnabled: false
      },
      // 13: 選中角色 1 後閱讀初見 + 繼續
      {
        id: '13_char1_intro_continue',
        targets: () => elArr(waitBtn()),
        passiveTargets: () => elArr(consoleFrame()),
        hintKey: 'tutorial.hint_click_continue',
        continueEnabled: true
      },
      // 14: 觀察指定部位
      {
        id: '14_observe_part',
        targets: () => elArr(q(`.char-part-btn[data-partid="${TUTORIAL_FIXED.char1Part}"]`)),
        passiveTargets: () => elArr(consoleFrame()),
        hintKey: 'tutorial.hint_observe_part',
        hintParams: () => ({ part: i18n.getBodyPartName(TUTORIAL_FIXED.char1Part, false) }),
        continueEnabled: false
      },
      // 15: 部位觀察後 + 繼續
      {
        id: '15_part_done_continue',
        targets: () => elArr(waitBtn()),
        passiveTargets: () => elArr(consoleFrame()),
        hintKey: 'tutorial.hint_click_continue',
        continueEnabled: true
      },
      // 16: 聚焦行動 Lv 條 + 繼續
      {
        id: '16_lv_bar_continue',
        targets: () => elArr(waitBtn()),
        passiveTargets: () => elArr(q('.char-profile-badges .char-badge-row:nth-child(1)'), consoleFrame()),
        hintKey: 'tutorial.hint_click_continue',
        continueEnabled: true
      },
      // 17: 點擊服裝槽位
      {
        id: '17_inspect_costume',
        targets: () => elArr(q(`.costume-slot-btn[data-slot="${TUTORIAL_FIXED.char1CostumeSlot}"]`)),
        passiveTargets: () => elArr(consoleFrame()),
        hintKey: 'tutorial.hint_inspect_costume',
        hintParams: () => ({ slot: i18n.t(`char_panel.slot_${TUTORIAL_FIXED.char1CostumeSlot}`) }),
        continueEnabled: false
      },
      // 18: 服裝檢視後 + 繼續
      {
        id: '18_costume_done_continue',
        targets: () => elArr(waitBtn()),
        passiveTargets: () => elArr(consoleFrame()),
        hintKey: 'tutorial.hint_click_continue',
        continueEnabled: true
      },
      // 19: 點擊生理呼吸燈
      {
        id: '19_toggle_vital',
        targets: () => elArr(q('#btn-char-vital-orb')),
        passiveTargets: () => elArr(consoleFrame()),
        hintKey: 'tutorial.hint_toggle_vital',
        continueEnabled: false
      },
      // 20: 呼吸燈說明 + 繼續
      {
        id: '20_vital_done_continue',
        targets: () => elArr(waitBtn()),
        passiveTargets: () => elArr(consoleFrame()),
        hintKey: 'tutorial.hint_click_continue',
        continueEnabled: true
      },
      // 21: 點擊觀察行動
      {
        id: '21_observe_action',
        targets: () => elArr(q('#btn-act-observe-next')),
        passiveTargets: () => elArr(consoleFrame()),
        hintKey: 'tutorial.hint_observe_next',
        continueEnabled: false
      },
      // 22: 觀察行動後 + 繼續
      {
        id: '22_observe_done_continue',
        targets: () => elArr(waitBtn()),
        passiveTargets: () => elArr(consoleFrame()),
        hintKey: 'tutorial.hint_click_continue',
        continueEnabled: true
      },
      // 23: 回箱庭地圖
      {
        id: '23_back_to_map_for_weekly',
        targets: () => elArr(mapBtn()),
        passiveTargets: () => elArr(consoleFrame()),
        hintKey: 'tutorial.hint_open_map',
        continueEnabled: false
      },
      // 24: 進神秘力量
      {
        id: '24_open_mystic_for_weekly',
        targets: () => elArr(mapBtn()),
        passiveTargets: () => elArr(consoleFrame()),
        hintKey: 'tutorial.hint_open_mystic',
        continueEnabled: false
      },
      // 25: 切換到「每週」分頁
      {
        id: '25_click_weekly_subtab',
        targets: () => elArr(q('#mystic-sub-tabs [data-mystic-subtab="weekly"]')),
        passiveTargets: () => elArr(consoleFrame()),
        hintKey: 'tutorial.hint_tab_weekly',
        continueEnabled: false
      },
      // 26: 閱讀每週 1 後點擊「道具」分頁
      {
        id: '26_click_items_tab',
        targets: () => elArr(q('#mystic-primary-tabs [data-mystic-tab="items"]')),
        passiveTargets: () => elArr(q('[data-tutorial-task="weekly_1"]'), consoleFrame()),
        hintKey: 'tutorial.hint_tab_items',
        continueEnabled: false
      },
      // 27: 購買商店第 1 格商品
      {
        id: '27_buy_shop_item',
        targets: () => elArr(q(`[data-tutorial-shop-slot="0"] .mystic-unlock-btn`)),
        passiveTargets: () => elArr(consoleFrame()),
        hintKey: 'tutorial.hint_buy_item',
        continueEnabled: false
      },
      // 28: 點擊「任務」分頁
      {
        id: '28_back_to_tasks_tab',
        targets: () => elArr(q('#mystic-primary-tabs [data-mystic-tab="tasks"]')),
        passiveTargets: () => elArr(consoleFrame()),
        hintKey: 'tutorial.hint_tab_tasks',
        continueEnabled: false
      },
      // 29: 閱讀每週 2 後點「箱庭地圖」
      {
        id: '29_read_weekly_2_go_map',
        targets: () => elArr(mapBtn()),
        passiveTargets: () => elArr(q('[data-tutorial-task="weekly_2"]'), consoleFrame()),
        hintKey: 'tutorial.hint_open_map',
        continueEnabled: false
      },
      // 30: 點進任務 2 指定場景
      {
        id: '30_enter_place_scene',
        targets: () => elArr(q(`.map-node-card[data-sid="${TUTORIAL_FIXED.hotspotSceneId}"]`)),
        passiveTargets: () => elArr(consoleFrame()),
        hintKey: 'tutorial.hint_enter_scene',
        hintParams: () => ({ scene: sceneName() }),
        continueEnabled: false
      },
      // 31: 點擊指定熱區
      {
        id: '31_click_place_hotspot',
        targets: () => elArr(q(`.hotspot-pin[data-hsid="${TUTORIAL_FIXED.hotspotId}"]`)),
        passiveTargets: () => elArr(consoleFrame()),
        hintKey: 'tutorial.hint_inspect_hotspot',
        hintParams: () => ({ hotspot: hotspotName() }),
        continueEnabled: false
      },
      // 32: 點擊放入剛買的道具
      {
        id: '32_place_item_in_hotspot',
        targets: () => elArr(q(`[data-tutorial-place-item="${TUTORIAL_FIXED.shopItemId}"]`)),
        passiveTargets: () => elArr(consoleFrame()),
        hintKey: 'tutorial.hint_place_item',
        continueEnabled: false
      },
      // 33: 回箱庭地圖
      {
        id: '33_back_to_map_for_talent',
        targets: () => elArr(mapBtn()),
        passiveTargets: () => elArr(consoleFrame()),
        hintKey: 'tutorial.hint_open_map',
        continueEnabled: false
      },
      // 34: 進神秘力量
      {
        id: '34_open_mystic_for_talent',
        targets: () => elArr(mapBtn()),
        passiveTargets: () => elArr(consoleFrame()),
        hintKey: 'tutorial.hint_open_mystic',
        continueEnabled: false
      },
      // 35: 點擊「天賦」分頁
      {
        id: '35_click_talents_tab',
        targets: () => elArr(q('#mystic-primary-tabs [data-mystic-tab="talents"]')),
        passiveTargets: () => elArr(consoleFrame()),
        hintKey: 'tutorial.hint_tab_talents',
        continueEnabled: false
      },
      // 36: 解鎖干涉等級 Lv.2
      {
        id: '36_unlock_lv2',
        targets: () => elArr(q('[data-tutorial-talent="mystic_level_up"] .mystic-unlock-btn')),
        passiveTargets: () => elArr(consoleFrame()),
        hintKey: 'tutorial.hint_unlock_lv2',
        continueEnabled: false
      },
      // 37: 解鎖干涉行動天賦
      {
        id: '37_unlock_intervene',
        targets: () => elArr(q('[data-tutorial-talent="talent_intervene_action"] .mystic-unlock-btn')),
        passiveTargets: () => elArr(consoleFrame()),
        hintKey: 'tutorial.hint_unlock_intervene',
        continueEnabled: false
      },
      // 38: 回箱庭地圖
      {
        id: '38_back_to_map_for_char2',
        targets: () => elArr(mapBtn()),
        passiveTargets: () => elArr(consoleFrame()),
        hintKey: 'tutorial.hint_open_map',
        continueEnabled: false
      },
      // 39: 選中角色 2（若抽屜收合則先點開）
      {
        id: '39_select_char2',
        targets: () => {
          const item = q(`#map-char-drawer [data-locator-charid="${TUTORIAL_FIXED.char2Id}"]`);
          const drawerOpen = Boolean(q('#map-char-locator.is-expanded'));
          if (drawerOpen && item) return [item];
          return elArr(q('#btn-map-char-toggle'));
        },
        passiveTargets: () => elArr(consoleFrame()),
        hintKey: 'tutorial.hint_select_char',
        hintParams: () => ({ name: charName(TUTORIAL_FIXED.char2Id) }),
        continueEnabled: false
      },
      // 40: 點擊「干涉行動」按鈕
      {
        id: '40_click_intervene_btn',
        targets: () => elArr(q('#btn-act-intervene')),
        passiveTargets: () => elArr(consoleFrame()),
        hintKey: 'tutorial.hint_click_intervene',
        continueEnabled: false
      },
      // 41: 任選一張干涉行動卡
      {
        id: '41_pick_intervene_card',
        targets: () => elArr(q('.intervene-hand-grid')),
        passiveTargets: () => elArr(consoleFrame()),
        hintKey: 'tutorial.hint_pick_intervene_card',
        continueEnabled: false
      },
      // 42: 干涉結算後 + 繼續
      {
        id: '42_intervene_done_continue',
        targets: () => elArr(waitBtn()),
        passiveTargets: () => elArr(consoleFrame()),
        hintKey: 'tutorial.hint_click_continue',
        continueEnabled: true
      },
      // 43: 聚焦干涉難度／察覺度條 + 繼續（最後一步）
      {
        id: '43_awareness_explain_finish',
        targets: () => elArr(waitBtn()),
        passiveTargets: () => elArr(q('.char-profile-badges .char-badge-row:nth-child(2)'), consoleFrame()),
        hintKey: 'tutorial.hint_click_continue',
        continueEnabled: true
      }
    ];
  }

  getCurrentStep() {
    const steps = this.getSteps();
    return steps[this.stepIndex] || null;
  }

  advanceStep(logKey = null, logParams = null) {
    if (!this.active) return;
    if (logKey) {
      const hasParams = logParams && typeof logParams === 'object' && Object.keys(logParams).length > 0;
      this.app.appendLog(hasParams ? ['t', logKey, logParams] : ['t', logKey]);
    }
    const steps = this.getSteps();
    if (this.stepIndex + 1 >= steps.length) {
      this.app.completeTutorialFlow();
      return;
    }
    this.stepIndex += 1;
    this.syncWaitButton();
    this.scheduleRefresh();
  }

  handleContinue() {
    if (!this.active) return;
    const step = this.getCurrentStep();
    if (!step || !step.continueEnabled) return;

    switch (step.id) {
      case '02_read_daily_1':
        this.advanceStep('tutorial.log_go_scene_for_hotspot');
        break;
      case '06_hotspot_continue':
        this.advanceStep('tutorial.log_hotspot_done');
        break;
      case '09_read_daily_2_to_5':
        this.advanceStep('tutorial.log_go_find_char1');
        break;
      case '13_char1_intro_continue':
        this.advanceStep('tutorial.log_part_intro');
        break;
      case '15_part_done_continue':
        this.advanceStep('tutorial.log_lv_bar');
        break;
      case '16_lv_bar_continue':
        this.advanceStep('tutorial.log_costume_intro');
        break;
      case '18_costume_done_continue':
        this.advanceStep('tutorial.log_vital_intro');
        break;
      case '20_vital_done_continue':
        this.advanceStep('tutorial.log_observe_action_intro');
        break;
      case '22_observe_done_continue':
        this.advanceStep('tutorial.log_go_weekly');
        break;
      case '42_intervene_done_continue':
        this.advanceStep('tutorial.log_awareness_explain');
        break;
      case '43_awareness_explain_finish':
        this.app.completeTutorialFlow();
        break;
      default:
        this.advanceStep();
        break;
    }
  }

  /**
   * 接收遊戲操作事件並推進對應步驟
   * @param {string} eventName
   * @param {any} [payload]
   */
  notify(eventName, payload = {}) {
    if (!this.active) return;
    const step = this.getCurrentStep();
    if (!step) return;

    switch (step.id) {
      case '01_open_mystic':
        if (eventName === 'mystic_opened') this.advanceStep('tutorial.log_daily_intro');
        break;
      case '03_back_to_map_for_hs':
        if (eventName === 'map_opened') this.advanceStep();
        break;
      case '04_enter_hs_scene':
        if (eventName === 'scene_entered' && payload.sceneId === TUTORIAL_FIXED.hotspotSceneId) this.advanceStep();
        break;
      case '05_click_hotspot':
        if (eventName === 'hotspot_inspected' && payload.hotspotId === TUTORIAL_FIXED.hotspotId) this.advanceStep();
        break;
      case '07_back_to_map_for_daily25':
        if (eventName === 'map_opened') this.advanceStep();
        break;
      case '08_open_mystic_daily25':
        if (eventName === 'mystic_opened') this.advanceStep('tutorial.log_daily_2_to_5');
        break;
      case '10_back_to_map_for_char1':
        if (eventName === 'map_opened') this.advanceStep();
        break;
      case '11_open_char_drawer':
        if (eventName === 'char_drawer_toggled' && payload.expanded) this.advanceStep();
        break;
      case '12_select_char1':
        if (eventName === 'char_selected' && payload.charId === TUTORIAL_FIXED.char1Id) this.advanceStep();
        break;
      case '14_observe_part':
        if (eventName === 'part_observed' && payload.partId === TUTORIAL_FIXED.char1Part) this.advanceStep();
        break;
      case '17_inspect_costume':
        if (eventName === 'costume_inspected' && payload.slot === TUTORIAL_FIXED.char1CostumeSlot) this.advanceStep();
        break;
      case '19_toggle_vital':
        if (eventName === 'vital_toggled') this.advanceStep();
        break;
      case '21_observe_action':
        if (eventName === 'observe_action_done') this.advanceStep();
        break;
      case '23_back_to_map_for_weekly':
        if (eventName === 'map_opened') this.advanceStep();
        break;
      case '24_open_mystic_for_weekly':
        if (eventName === 'mystic_opened') this.advanceStep();
        break;
      case '25_click_weekly_subtab':
        if (eventName === 'mystic_subtab_changed' && payload.subTab === 'weekly') {
          this.advanceStep('tutorial.log_weekly_shop');
        }
        break;
      case '26_click_items_tab':
        if (eventName === 'mystic_tab_changed' && payload.tab === 'items') {
          this.advanceStep('tutorial.log_shop_intro');
        }
        break;
      case '27_buy_shop_item':
        if (eventName === 'shop_bought') this.advanceStep();
        break;
      case '28_back_to_tasks_tab':
        if (eventName === 'mystic_tab_changed' && payload.tab === 'tasks') {
          this.advanceStep('tutorial.log_weekly_place');
        }
        break;
      case '29_read_weekly_2_go_map':
        if (eventName === 'map_opened') this.advanceStep();
        break;
      case '30_enter_place_scene':
        if (eventName === 'scene_entered' && payload.sceneId === TUTORIAL_FIXED.hotspotSceneId) this.advanceStep();
        break;
      case '31_click_place_hotspot':
        if (eventName === 'hotspot_inspected' && payload.hotspotId === TUTORIAL_FIXED.hotspotId) this.advanceStep();
        break;
      case '32_place_item_in_hotspot':
        if (eventName === 'item_placed') this.advanceStep('tutorial.log_place_done');
        break;
      case '33_back_to_map_for_talent':
        if (eventName === 'map_opened') this.advanceStep();
        break;
      case '34_open_mystic_for_talent':
        if (eventName === 'mystic_opened') this.advanceStep();
        break;
      case '35_click_talents_tab':
        if (eventName === 'mystic_tab_changed' && payload.tab === 'talents') {
          this.advanceStep('tutorial.log_talent_intro');
        }
        break;
      case '36_unlock_lv2':
        if (eventName === 'talent_unlocked' && payload.talentId === 'mystic_level_up') {
          this.advanceStep('tutorial.log_talent_intervene');
        }
        break;
      case '37_unlock_intervene':
        if (eventName === 'talent_unlocked' && payload.talentId === 'talent_intervene_action') {
          this.advanceStep('tutorial.log_intervene_unlocked');
        }
        break;
      case '38_back_to_map_for_char2':
        if (eventName === 'map_opened') this.advanceStep();
        break;
      case '39_select_char2':
        if (eventName === 'char_selected' && payload.charId === TUTORIAL_FIXED.char2Id) this.advanceStep();
        else if (eventName === 'char_drawer_toggled') this.scheduleRefresh();
        break;
      case '40_click_intervene_btn':
        if (eventName === 'intervene_hand_opened') this.advanceStep('tutorial.log_intervene_pick');
        break;
      case '41_pick_intervene_card':
        if (eventName === 'intervene_executed') this.advanceStep();
        break;
    }
  }

  syncWaitButton() {
    const btnWait = /** @type {HTMLButtonElement | null} */ (document.getElementById('btn-act-wait'));
    const btnIntervene = /** @type {HTMLButtonElement | null} */ (document.getElementById('btn-act-intervene'));
    if (!btnWait) return;
    const stack = document.getElementById('sandbox-main-stack');
    if (this.sandboxFreeMode) {
      stack?.classList.remove('is-tutorial-block-locator');
      btnWait.textContent = i18n.t('tutorial.btn_start_day1');
      btnWait.classList.add('is-tutorial-continue');
      btnWait.disabled = false;
      return;
    }
    if (!this.active) {
      stack?.classList.remove('is-tutorial-block-locator');
      btnWait.classList.remove('is-tutorial-continue');
      return;
    }
    const step = this.getCurrentStep();
    const canContinue = Boolean(step && step.continueEnabled);
    btnWait.textContent = i18n.t('tutorial.btn_continue');
    btnWait.classList.add('is-tutorial-continue');
    btnWait.disabled = !canContinue;

    if (canContinue) {
      btnIntervene?.classList.add('hidden');
      btnWait.classList.remove('hidden');
    } else if (btnIntervene && !btnIntervene.classList.contains('hidden')) {
      btnWait.classList.add('hidden');
    } else {
      btnWait.classList.remove('hidden');
    }
  }

  scheduleRefresh() {
    if (!this.active) return;
    if (this._rafPending) return;
    this._rafPending = true;
    requestAnimationFrame(() => {
      this._rafPending = false;
      this.refreshMask();
    });
  }

  refreshMask() {
    if (!this.active) return;
    this.syncWaitButton();
    const overlay = document.getElementById('tutorial-overlay');
    const shell = document.getElementById('app-shell');
    const svg = document.getElementById('tutorial-mask-svg');
    const pathEl = document.getElementById('tutorial-mask-path');
    const ringLayer = document.getElementById('tutorial-ring-layer');
    const hintEl = document.getElementById('tutorial-hint-pill');
    if (!overlay || !shell || !svg || !pathEl || !ringLayer || !hintEl) return;

    const step = this.getCurrentStep();
    if (!step) return;

    overlay.classList.remove('hidden');
    const shellRect = shell.getBoundingClientRect();
    const originX = shellRect.left + shell.clientLeft;
    const originY = shellRect.top + shell.clientTop;
    const w = shell.clientWidth;
    const h = shell.clientHeight;
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);

    const activeEls = step.targets().filter((el) => el && el.offsetParent !== null);
    const stack = document.getElementById('sandbox-main-stack');
    const targetInLocator = activeEls.some((el) => el.closest('#map-char-locator'));
    stack?.classList.toggle('is-tutorial-block-locator', !targetInLocator);
    if (activeEls.length > 0 && activeEls[0].closest('#mystic-tab-body')) {
      activeEls[0].scrollIntoView({ block: 'nearest', behavior: 'instant' });
    }
    const passiveEls = (step.passiveTargets ? step.passiveTargets() : []).filter(
      (el) => el && el.offsetParent !== null && !activeEls.some((a) => el === a || el.contains(a) || a.contains(el))
    );

    // 構建 evenodd SVG 路徑（外框順時針，每個開孔逆時針）
    let d = `M0,0 H${w} V${h} H0 Z`;
    const appendHole = (rect, pad = 4) => {
      const x1 = Math.max(0, rect.left - originX - pad);
      const y1 = Math.max(0, rect.top - originY - pad);
      const x2 = Math.min(w, rect.right - originX + pad);
      const y2 = Math.min(h, rect.bottom - originY + pad);
      if (x2 <= x1 || y2 <= y1) return null;
      d += ` M${x1},${y1} V${y2} H${x2} V${y1} Z`;
      return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
    };

    ringLayer.replaceChildren();
    let primaryHole = null;

    for (const el of activeEls) {
      const hole = appendHole(el.getBoundingClientRect(), 4);
      if (hole) {
        if (!primaryHole) primaryHole = hole;
        const ring = document.createElement('div');
        ring.className = 'tutorial-ring';
        ring.style.left = `${hole.x}px`;
        ring.style.top = `${hole.y}px`;
        ring.style.width = `${hole.width}px`;
        ring.style.height = `${hole.height}px`;
        ringLayer.appendChild(ring);
      }
    }

    for (const el of passiveEls) {
      const hole = appendHole(el.getBoundingClientRect(), 2);
      if (hole) {
        const ring = document.createElement('div');
        ring.className = 'tutorial-ring is-passive';
        ring.style.left = `${hole.x}px`;
        ring.style.top = `${hole.y}px`;
        ring.style.width = `${hole.width}px`;
        ring.style.height = `${hole.height}px`;
        ringLayer.appendChild(ring);
      }
    }

    pathEl.setAttribute('d', d);

    // 提示膠囊位置：盡量放在主焦點上方，空間不夠就放下方，並避開浮動日誌氣泡
    const hintText = i18n.t(step.hintKey, step.hintParams ? step.hintParams() : {});
    if (hintText && hintText !== step.hintKey) {
      hintEl.textContent = hintText;
      hintEl.classList.remove('hidden');
      let hintTop = 52;
      if (primaryHole) {
        const placeAbove = primaryHole.y > 60;
        hintTop = placeAbove ? Math.max(8, primaryHole.y - 34) : Math.min(h - 38, primaryHole.y + primaryHole.height + 8);
      }
      const floatEl = document.getElementById('mystic-floating-log');
      if (floatEl && !floatEl.classList.contains('hidden')) {
        const fRect = floatEl.getBoundingClientRect();
        const fTop = fRect.top - originY;
        const fBottom = fRect.bottom - originY;
        if (hintTop + 34 > fTop && hintTop < fBottom + 4) {
          hintTop = Math.max(8, fTop - 36);
        }
      }
      hintEl.style.top = `${hintTop}px`;
    } else {
      hintEl.classList.add('hidden');
    }
  }
}
