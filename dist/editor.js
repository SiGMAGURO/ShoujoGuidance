import { soundFX } from './audio.js';
import {
  gameData,
  BODY_PART_IDS,
  BODY_PART_ID_SET,
  HOTSPOT_TARGET_ID_SET,
  GARMENT_STYLES,
  ACTION_CATEGORIES,
  normalizeActionCategory,
  normalizeActionCard,
  normalizeItemCard,
  normalizeUsedActionTuple,
  deriveEventWeightsFromQuadrants,
  deriveBodyPartsFromActions,
  deriveAcceptanceAndRateFromQuadrants,
  deriveCharacterStatsFromQuadrants,
  computeOutingWearMultiplier,
  getActionLevelMaxExp
} from './dataLoader.js';
import { i18n } from './i18n.js';
import { modalManager } from './modal.js';
import { StorageManager } from './storage.js';

const ALL_EVENTS = [
  'sleep',
  'meal',
  'wash',
  'outing',
  'social',
  'lewd'
];

const ALL_BODYPARTS = [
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

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function escapeAttr(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtml(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** 定型文標籤 {type:id} 依詞性著色（data/noun/verb/adj/adv） */
function highlightTemplateTags(text) {
  return escapeHtml(String(text ?? '')).replace(
    /\{(data|noun|verb|adj|adv)(:[^{}]*)?\}/g,
    (m, t) => `<mark class="tpl-tag tpl-tag-${t}">${m}</mark>`
  ) + '\n';
}
if (typeof document !== 'undefined' && !window.__tplHlInstalled) {
  window.__tplHlInstalled = true;
  const bd = (ta) => ta.parentElement?.querySelector('.tpl-hl-backdrop');
  document.addEventListener('input', (e) => {
    const ta = e.target;
    if (ta?.classList?.contains('template-textarea')) {
      const b = bd(ta);
      if (b) { b.innerHTML = highlightTemplateTags(ta.value); b.scrollTop = ta.scrollTop; }
    }
  }, true);
  document.addEventListener('scroll', (e) => {
    const ta = e.target;
    if (ta?.classList?.contains?.('template-textarea')) {
      const b = bd(ta);
      if (b) b.scrollTop = ta.scrollTop;
    }
  }, true);
}

export class CodexVisualEditor {
  activeTab = 'chars';
  editingId = null;
  expandedVocabSections = new Set();
  expandedCharSections = new Set();
  pickerCategory = 'char';
  vocabFilterTargets = /** @type {Set<string> | null} */ (null);
  vocabSearchQuery = '';
  templateFilterTags = /** @type {Set<string> | null} */ (null);
  templateSearchQuery = '';
  actionFilterTargets = /** @type {Set<string> | null} */ (null);
  _sharedWorkingTemplates = null;

  drafts = {
    scenes: new Map(),
    characters: new Map(),
    actionCards: new Map(),
    itemCards: new Map(),
    vocab: null,
    templates: null,
    deleted: {
      scenes: new Set(),
      characters: new Set(),
      actionCards: new Set(),
      itemCards: new Set()
    },
    order: {
      scenes: null,
      characters: null,
      actionCards: null,
      itemCards: null
    }
  };

  constructor(onStateChanged, showToast, isDevOptionsEnabled = () => false) {
    this.onStateChanged = onStateChanged;
    this.showToast = showToast;
    this.isDevOptionsEnabled = isDevOptionsEnabled;
  }

  isDevMode() {
    return Boolean(this.isDevOptionsEnabled?.());
  }

  deriveStatsFromQuadrants(st) {
    const actionsMap = this.getMergedMap(gameData.actionCards, this.drafts.actionCards);
    const derived = deriveCharacterStatsFromQuadrants(st, actionsMap);
    st.hymen = derived.hymen;
    st.vaginaState = derived.vaginaState;
    st.actionLevel = derived.actionLevel;
    st.dominanceLevel = derived.dominanceLevel;
    st.awareness = derived.awareness;
  }

  getPendingCount() {
    const delCount =
      this.drafts.deleted.scenes.size +
      this.drafts.deleted.characters.size +
      this.drafts.deleted.actionCards.size +
      this.drafts.deleted.itemCards.size;
    return (
      this.drafts.scenes.size +
      this.drafts.characters.size +
      this.drafts.actionCards.size +
      this.drafts.itemCards.size +
      delCount +
      (this.drafts.vocab ? 1 : 0) +
      (this.drafts.templates ? 1 : 0)
    );
  }

  sanitizeVocabSet(vocab) {
    const clean = { id: vocab.id || 'default_vocab', entries: { noun: [], adjective: [], verb: [], adverb: [] } };
    for (const pos of ['noun', 'adjective', 'verb', 'adverb']) {
      clean.entries[pos] = (vocab?.entries?.[pos] || [])
        .map((e) => ({
          text: String(e?.text || '').trim(),
          conditions: Array.isArray(e?.conditions) ? e.conditions : [],
          targets: Array.isArray(e?.targets) ? e.targets : []
        }))
        .filter((e) => e.text.length > 0);
    }
    return clean;
  }

  sanitizeTemplateSet(tplSet) {
    const clean = JSON.parse(JSON.stringify(tplSet));
    if (clean.observeTemplates && typeof clean.observeTemplates === 'object') {
      for (const key of Object.keys(clean.observeTemplates)) {
        clean.observeTemplates[key] = (clean.observeTemplates[key] || [])
          .map((s) => (typeof s === 'string' ? s.trim() : ''))
          .filter((s) => s.length > 0);
      }
      if (Object.keys(clean.observeTemplates).length === 0) {
        delete clean.observeTemplates;
      }
    }
    const usedIds = new Set();
    clean.templates = (clean.templates || [])
      .map((t, idx) => {
        const resolvedType =
          t?.type === 'observe' || t?.type === 'behavior'
            ? t.type
            : Array.isArray(t?.keywords) && t.keywords.includes('行為')
              ? 'behavior'
              : 'observe';
        let tid = String(t?.id || '').trim();
        if (!tid || usedIds.has(tid)) {
          tid = `tpl_${resolvedType === 'behavior' ? 'beh' : 'obs'}_${idx + 1}`;
          while (usedIds.has(tid)) tid += '_x';
        }
        usedIds.add(tid);
        return {
          id: tid,
          type: resolvedType,
          text: String(t?.text || '').trim()
        };
      })
      .filter((t) => t.text.length > 0);
    return clean;
  }

  syncDraftIfChanged(draftMap, origMap, id, obj) {
    const orig = origMap?.get(id);
    if (orig && JSON.stringify(obj) === JSON.stringify(orig)) {
      draftMap.delete(id);
    } else {
      draftMap.set(id, obj);
    }
  }

  renderStickyToolbar() {
    const toolbar = document.getElementById('modal-sticky-toolbar');
    if (!toolbar) return;

    toolbar.classList.remove('hidden');
    const pendingCount = this.getPendingCount();
    const devMode = this.isDevMode();

    toolbar.innerHTML = `
      <div class="toolbar-btn-group">
        <button id="btn-editor-save-all" class="pixel-btn small primary">
          ${i18n.t('collection_modal.btn_save_all', { count: pendingCount })}
        </button>
        <button id="btn-editor-discard-all" class="pixel-btn small danger" ${pendingCount === 0 ? 'disabled' : ''}>
          ${i18n.t('editor_ui.btn_discard_all')}
        </button>
        ${devMode ? `<button id="btn-editor-import-json" class="pixel-btn small secondary">${i18n.t('collection_modal.btn_import_json')}</button>` : ''}
      </div>
      ${this.renderTabBar()}
    `;

    this.bindTabBarEvents(toolbar);

    toolbar.querySelector('#btn-editor-save-all')?.addEventListener('click', () => {
      soundFX.playConfirm();
      if (this.drafts.vocab) {
        this.drafts.vocab = this.sanitizeVocabSet(this.drafts.vocab);
      }
      if (this.drafts.templates) {
        this.drafts.templates = this.sanitizeTemplateSet(this.drafts.templates);
      }
      gameData.commitEditorDrafts(this.drafts);
      this.drafts.scenes.clear();
      this.drafts.characters.clear();
      this.drafts.actionCards.clear();
      this.drafts.itemCards.clear();
      this.drafts.deleted.scenes.clear();
      this.drafts.deleted.characters.clear();
      this.drafts.deleted.actionCards.clear();
      this.drafts.deleted.itemCards.clear();
      this.drafts.vocab = null;
      this.drafts.templates = null;
      this._sharedWorkingTemplates = null;
      this.showToast(i18n.t('collection_modal.toast_saved_all'));
      this.onStateChanged();
      this.render();
    });

    toolbar.querySelector('#btn-editor-discard-all')?.addEventListener('click', () => {
      soundFX.playClick();
      this.openConfirmSubModal({
        title: i18n.t('editor_ui.confirm_discard_title'),
        message: i18n.t('editor_ui.confirm_discard_msg'),
        confirmLabel: i18n.t('editor_ui.confirm_discard_btn'),
        onConfirm: () => {
          soundFX.playCancel();
          this.drafts.scenes.clear();
          this.drafts.characters.clear();
          this.drafts.actionCards.clear();
          this.drafts.itemCards.clear();
          this.drafts.deleted.scenes.clear();
          this.drafts.deleted.characters.clear();
          this.drafts.deleted.actionCards.clear();
          this.drafts.deleted.itemCards.clear();
          this.drafts.order = { scenes: null, characters: null, actionCards: null, itemCards: null };
          this.drafts.vocab = null;
          this.drafts.templates = null;
          this._sharedWorkingTemplates = null;
          this.editingId = null;
          this.showToast(i18n.t('editor_ui.toast_discarded_all'));
          this.render();
        }
      });
    });

    toolbar.querySelector('#btn-editor-import-json')?.addEventListener('click', () => {
      soundFX.playClick();
      document.getElementById('file-input-mod')?.click();
    });
  }

  hideStickyToolbar() {
    document.getElementById('modal-sticky-toolbar')?.classList.add('hidden');
  }

  render() {
    const devMode = this.isDevMode();
    if (!devMode && (this.activeTab === 'actions' || this.activeTab === 'vocab' || this.activeTab === 'templates')) {
      this.activeTab = 'chars';
      this.editingId = null;
    }
    this.renderStickyToolbar();
    const body = document.getElementById('modal-body');
    if (!body) return;
    body.dataset.activeModal = 'collection';

    if (this.activeTab === 'vocab') {
      this.renderVocabTab(body);
    } else if (this.activeTab === 'templates') {
      this.renderTemplatesTab(body);
    } else if (this.editingId) {
      this.renderSingleItemEditor(body, this.editingId);
    } else {
      this.renderListView(body);
    }
  }

  promptResetTabBuiltin(categoryKey, label) {
    soundFX.playClick();
    this.openConfirmSubModal({
      title: i18n.t('editor_ui.confirm_reset_tab_title', { label }),
      message: i18n.t('editor_ui.confirm_reset_tab_msg', { label }),
      confirmLabel: i18n.t('editor_ui.confirm_reset_tab_btn'),
      onConfirm: async () => {
        soundFX.playCancel();
        if (categoryKey === 'vocab') this.drafts.vocab = null;
        else if (categoryKey === 'templates') {
          this.drafts.templates = null;
          this._sharedWorkingTemplates = null;
        }
        else {
          this.drafts[categoryKey]?.clear();
          this.drafts.deleted[categoryKey]?.clear();
          this.drafts.order[categoryKey] = null;
        }
        this.editingId = null;
        await gameData.resetCategoryToBuiltin(categoryKey);
        this.onStateChanged();
        this.render();
      }
    });
  }

  getMergedMap(baseMap, draftMap, deletedSet = null, orderArr = null) {
    const merged = new Map(baseMap);
    for (const [k, v] of draftMap.entries()) {
      merged.set(k, v);
    }
    if (deletedSet) {
      for (const delId of deletedSet) {
        merged.delete(delId);
      }
    }
    if (Array.isArray(orderArr) && orderArr.length > 0) {
      const ordered = new Map();
      for (const id of orderArr) {
        if (merged.has(id)) ordered.set(id, merged.get(id));
      }
      for (const [k, v] of merged.entries()) {
        if (!ordered.has(k)) ordered.set(k, v);
      }
      return ordered;
    }
    return merged;
  }

  renderTabBar() {
    const devMode = this.isDevMode();
    return `
      <div class="tab-bar">
        <button class="pixel-tab ${this.activeTab === 'chars' ? 'active' : ''}" data-tab="chars">${i18n.t('editor_ui.tab_chars')}</button>
        <button class="pixel-tab ${this.activeTab === 'scenes' ? 'active' : ''}" data-tab="scenes">${i18n.t('editor_ui.tab_scenes')}</button>
        ${devMode ? `<button class="pixel-tab ${this.activeTab === 'actions' ? 'active' : ''}" data-tab="actions">${i18n.t('editor_ui.tab_actions')}</button>` : ''}
        <button class="pixel-tab ${this.activeTab === 'items' ? 'active' : ''}" data-tab="items">${i18n.t('editor_ui.tab_items')}</button>
        ${devMode ? `<button class="pixel-tab ${this.activeTab === 'vocab' ? 'active' : ''}" data-tab="vocab">${i18n.t('editor_ui.tab_vocab')}</button>` : ''}
        ${devMode ? `<button class="pixel-tab ${this.activeTab === 'templates' ? 'active' : ''}" data-tab="templates">${i18n.t('editor_ui.tab_templates')}</button>` : ''}
      </div>
    `;
  }

  bindTabBarEvents(container) {
    container.querySelectorAll('.pixel-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        soundFX.playClick();
        this.activeTab = btn.dataset.tab;
        this.editingId = null;
        this.render();
      });
    });
  }

  renderListView(container) {
    const charsMap = this.getMergedMap(
      gameData.characters,
      this.drafts.characters,
      this.drafts.deleted.characters,
      this.drafts.order.characters
    );
    const scenesMap = this.getMergedMap(
      gameData.scenes,
      this.drafts.scenes,
      this.drafts.deleted.scenes,
      this.drafts.order.scenes
    );
    const actionsMap = this.getMergedMap(
      gameData.actionCards,
      this.drafts.actionCards,
      this.drafts.deleted.actionCards,
      this.drafts.order.actionCards
    );
    const itemsMap = this.getMergedMap(
      gameData.itemCards,
      this.drafts.itemCards,
      this.drafts.deleted.itemCards,
      this.drafts.order.itemCards
    );

    const tabMeta = {
      chars: { dataKey: 'characters', label: i18n.t('editor_ui.tab_chars'), map: charsMap },
      scenes: { dataKey: 'scenes', label: i18n.t('editor_ui.tab_scenes'), map: scenesMap },
      actions: { dataKey: 'actionCards', label: i18n.t('editor_ui.tab_actions'), map: actionsMap },
      items: { dataKey: 'itemCards', label: i18n.t('editor_ui.tab_items'), map: itemsMap }
    }[this.activeTab];

    const devMode = this.isDevMode();
    const renderEntryActions = (entry) => {
      if (!devMode && entry?._source !== 'local') return '';
      return `
        <div class="save-slot-actions">
          <button class="pixel-btn small secondary btn-edit-entry" data-id="${entry.id}">
            ${i18n.t('collection_modal.btn_edit_entry')}
          </button>
          <button class="pixel-btn small danger btn-delete-entry" data-id="${entry.id}">-</button>
        </div>`;
    };

    const wrapCard = (id, cardHtml) => `
      <div class="vocab-item-block" style="margin-bottom:3px;">
        ${cardHtml}
        <div style="display:flex; justify-content:center; margin-top:1px;">
          <button type="button" class="pixel-btn small secondary btn-insert-entry" data-after="${id}" style="padding:0 14px; min-height:14px; height:15px; font-size:0.68rem; line-height:13px; border-width:1px;">+</button>
        </div>
      </div>`;

    let listHtml = '';

    if (this.activeTab === 'chars') {
      listHtml = Array.from(charsMap.values())
        .map((c) => {
          const st = c.initialStats;
          const isDraft = this.drafts.characters.has(c.id);
          return wrapCard(
            c.id,
            `<div class="codex-card unlocked">
              <div class="codex-card-header">
                <strong>${i18n.resolve(c.name)} (<code>${c.id}</code>)</strong>
                <span class="source-tag ${c._source === 'local' || isDraft ? 'local' : 'builtin'}">
                  ${isDraft ? i18n.t('editor_ui.badge_draft') : i18n.t(`mod_modal.source_${c._source || 'builtin'}`)}
                </span>
              </div>
              <p class="codex-card-desc">${i18n.resolve(c.title)} — ${i18n.resolve(c.bio)}</p>
              <div class="codex-card-meta">
                <span>${i18n.t('editor_ui.char_stats_summary', { age: StorageManager.formatDisplayAge(st.age), height: st.heightCm, weight: st.weightKg })}</span>
              </div>
              ${renderEntryActions(c)}
            </div>`
          );
        })
        .join('');
    } else if (this.activeTab === 'scenes') {
      listHtml = Array.from(scenesMap.values())
        .map((s) => {
          const isDraft = this.drafts.scenes.has(s.id);
          return wrapCard(
            s.id,
            `<div class="codex-card unlocked">
              <div class="codex-card-header">
                <strong>${i18n.resolve(s.name)} (<code>${s.id}</code>)</strong>
                <span class="source-tag ${s._source === 'local' || isDraft ? 'local' : 'builtin'}">
                  ${isDraft ? i18n.t('editor_ui.badge_draft') : i18n.t(`mod_modal.source_${s._source || 'builtin'}`)}
                </span>
              </div>
              <p class="codex-card-desc">${i18n.resolve(s.description)}</p>
              <div class="codex-card-meta">
                <span>${i18n.t('editor_ui.scene_connected', { val: (s.connectedScenes || []).join(', ') || i18n.t('editor_ui.none') })}</span>
                <span>${i18n.t('editor_ui.scene_hotspots', { count: (s.hotspots || []).length })}</span>
              </div>
              ${renderEntryActions(s)}
            </div>`
          );
        })
        .join('');
    } else if (this.activeTab === 'actions') {
      const actionCatDefs = [
        { id: 'daily', label: i18n.t('editor_ui.act_cat_daily') },
        { id: 'lewd', label: i18n.t('editor_ui.act_cat_lewd') },
        { id: 'mystic', label: i18n.t('editor_ui.act_cat_mystic') }
      ];
      const allActions = Array.from(actionsMap.values()).filter((a) => {
        if (this.actionFilterTargets === null) return true;
        const kws = Array.isArray(a.keywords) ? a.keywords : [];
        return kws.some((k) => this.actionFilterTargets.has(k));
      });
      const formatBpLevels = (mapObj) => {
        const entries = Object.entries(mapObj || {}).filter(
          ([, pair]) => Array.isArray(pair) && (Number(pair[0]) > 0 || Number(pair[1]) > 0)
        );
        return entries.length > 0
          ? entries.map(([bp, pair]) => i18n.t('editor_ui.bp_weight_sens', { name: i18n.getBodyPartName(bp), w: pair[0] || 0, s: pair[1] || 0 })).join('、')
          : i18n.t('editor_ui.none');
      };
      listHtml = actionCatDefs
        .map((g) => {
          const groupActions = allActions.filter((a) => normalizeActionCategory(a.actionType || a.category) === g.id);
          const secId = `sec_act_${g.id}`;
          const isOpen = this.expandedVocabSections.has(secId);
          const groupCardsHtml = groupActions
            .map((a) => {
              const isDraft = this.drafts.actionCards.has(a.id);
              return `
                <div class="vocab-item-block" style="margin-bottom:2px;">
                  <div class="codex-card unlocked">
                    <div class="codex-card-header">
                      <strong>${a.icon || '✦'} ${i18n.resolve(a.name)} (<code>${a.id}</code>)</strong>
                      <span class="source-tag ${a._source === 'local' || isDraft ? 'local' : 'builtin'}">
                        ${isDraft ? i18n.t('editor_ui.badge_draft') : i18n.t(`mod_modal.source_${a._source || 'builtin'}`)}
                      </span>
                    </div>
                    <p class="codex-card-desc">${i18n.resolve(a.description)}</p>
                    <div class="codex-card-meta">
                      <span>${i18n.t('editor_ui.act_nature', { cat: g.label, lv: a.level })}</span>
                      <span>${i18n.t('editor_ui.act_target_parts', { parts: escapeHtml(formatBpLevels(a.bodyParts)) })}</span>
                    </div>
                    ${renderEntryActions(a)}
                  </div>
                  <div style="display:flex; justify-content:center; margin-top:2px;">
                    <button type="button" class="pixel-btn small secondary btn-insert-entry" data-after="${a.id}" data-actcat="${g.id}" style="padding:0 14px; min-height:14px; height:15px; font-size:0.68rem; line-height:13px; border-width:1px;">+</button>
                  </div>
                </div>`;
            })
            .join('');
          const groupEmptyHtml = `
            <div style="display:flex; align-items:center; gap:8px;">
              <span class="modal-hint">${i18n.t('editor_ui.group_empty', { label: g.label })}</span>
              <button type="button" class="pixel-btn small secondary btn-insert-entry" data-after="" data-actcat="${g.id}" style="padding:1px 8px; font-size:0.7rem;">+</button>
            </div>`;
          return `
            <details class="vocab-accordion" data-sec="${secId}" ${isOpen ? 'open' : ''}>
              <summary class="vocab-accordion-summary">
                <span>${i18n.t('editor_ui.group_count', { label: g.label, count: groupActions.length })}</span>
                <span>${isOpen ? '▾' : '▸'}</span>
              </summary>
              <div class="vocab-accordion-body">${groupCardsHtml || groupEmptyHtml}</div>
            </details>`;
        })
        .join('');
    } else {
      const itemTypeDefs = devMode
        ? [
            { id: 'costume', label: i18n.t('editor_ui.item_type_costume') },
            { id: 'decor', label: i18n.t('editor_ui.item_type_decor') },
            { id: 'toy', label: i18n.t('editor_ui.item_type_toy') }
          ]
        : [{ id: 'costume', label: i18n.t('editor_ui.item_type_costume') }];
      const allItems = Array.from(itemsMap.values());
      listHtml = itemTypeDefs
        .map((g) => {
          const groupItems = allItems.filter((it) => it.itemType === g.id);
          const secId = `sec_item_${g.id}`;
          const isOpen = this.expandedVocabSections.has(secId);
          const groupCardsHtml = groupItems
            .map((it) => {
              const isDraft = this.drafts.itemCards.has(it.id);
              return `
                <div class="vocab-item-block" style="margin-bottom:2px;">
                  <div class="codex-card unlocked">
                    <div class="codex-card-header">
                      <strong>${it.icon || '❖'} ${i18n.resolve(it.name)} (<code>${it.id}</code>)</strong>
                      <span class="source-tag ${it._source === 'local' || isDraft ? 'local' : 'builtin'}">
                        ${isDraft ? i18n.t('editor_ui.badge_draft') : i18n.t(`mod_modal.source_${it._source || 'builtin'}`)}
                      </span>
                    </div>
                    <p class="codex-card-desc">${i18n.resolve(it.description)}</p>
                    <div class="codex-card-meta">
                      <span>${i18n.t('editor_ui.item_type_meta', { type: g.label })}${it.itemType === 'costume' && it.equipSlot ? ` (${it.equipSlot})` : ''}</span>
                    </div>
                    ${renderEntryActions(it)}
                  </div>
                  <div style="display:flex; justify-content:center; margin-top:2px;">
                    <button type="button" class="pixel-btn small secondary btn-insert-entry" data-after="${it.id}" data-itemtype="${g.id}" style="padding:0 14px; min-height:14px; height:15px; font-size:0.68rem; line-height:13px; border-width:1px;">+</button>
                  </div>
                </div>`;
            })
            .join('');
          const groupEmptyHtml = `
            <div style="display:flex; align-items:center; gap:8px;">
              <span class="modal-hint">${i18n.t('editor_ui.group_empty', { label: g.label })}</span>
              <button type="button" class="pixel-btn small secondary btn-insert-entry" data-after="" data-itemtype="${g.id}" style="padding:1px 8px; font-size:0.7rem;">+</button>
            </div>`;
          return `
            <details class="vocab-accordion" data-sec="${secId}" ${isOpen ? 'open' : ''}>
              <summary class="vocab-accordion-summary">
                <span>${i18n.t('editor_ui.group_count', { label: g.label, count: groupItems.length })}</span>
                <span>${isOpen ? '▾' : '▸'}</span>
              </summary>
              <div class="vocab-accordion-body">${groupCardsHtml || groupEmptyHtml}</div>
            </details>`;
        })
        .join('');
    }

    const emptyHtml = `
      <div style="display:flex; align-items:center; gap:8px; padding:8px;">
        <span class="modal-hint">${i18n.t('editor_ui.list_empty', { label: tabMeta.label })}</span>
        <button type="button" class="pixel-btn small secondary btn-insert-entry" data-after="" style="padding:0 14px; min-height:14px; height:15px; font-size:0.68rem;">+</button>
      </div>`;

    const actFilterBtnHtml =
      this.activeTab === 'actions'
        ? `<button type="button" id="btn-act-filter-targets" class="pixel-btn small secondary">${this.actionFilterTargets === null
          ? i18n.t('editor_ui.filter_targets_all')
          : i18n.t('editor_ui.filter_targets_count', { cur: this.actionFilterTargets.size, total: this.getAllTargetIds(['garment_styles']).length })
        }</button>`
        : '';

    const exportListBtnHtml =
      devMode && (this.activeTab === 'actions' || this.activeTab === 'items')
        ? `<button type="button" id="btn-export-category-all" class="pixel-btn small primary">${i18n.t('collection_modal.btn_export_single')}</button>`
        : '';

    container.innerHTML = `
      <div class="editor-toolbar-row">
        <span>${i18n.t('editor_ui.list_title', { label: tabMeta.label })}</span>
        <span style="display:inline-flex; gap:6px; flex-wrap:wrap;">
          ${actFilterBtnHtml}
          <button type="button" class="pixel-btn small danger btn-reset-tab-builtin" data-cat="${tabMeta.dataKey}" data-label="${tabMeta.label}">${i18n.t('editor_ui.btn_reset_builtin')}</button>
          ${exportListBtnHtml}
        </span>
      </div>
      <div class="codex-list">${listHtml || emptyHtml}</div>
    `;

    container.querySelector('#btn-export-category-all')?.addEventListener('click', () => {
      soundFX.playConfirm();
      this.exportMergedCategoryJson(this.activeTab);
    });

    container.querySelector('#btn-act-filter-targets')?.addEventListener('click', () => {
      soundFX.playClick();
      this.openTargetFilterModal(i18n.t('editor_ui.modal_filter_actions_title'), this.actionFilterTargets, (nextSet) => {
        this.actionFilterTargets = nextSet;
        this.renderListView(container);
      }, ['garment_styles']);
    });


    container.querySelector('.btn-reset-tab-builtin')?.addEventListener('click', (btn) => {
      const el = btn.currentTarget;
      this.promptResetTabBuiltin(el.dataset.cat, el.dataset.label);
    });

    container.querySelectorAll('.btn-edit-entry').forEach((btn) => {
      btn.addEventListener('click', () => {
        soundFX.playClick();
        this.editingId = btn.dataset.id;
        this.render();
      });
    });

    container.querySelectorAll('.btn-delete-entry').forEach((btn) => {
      btn.addEventListener('click', () => {
        soundFX.playCancel();
        const id = btn.dataset.id;
        const dk = tabMeta.dataKey;
        this.drafts[dk].delete(id);
        this.drafts.deleted[dk].add(id);
        if (Array.isArray(this.drafts.order[dk])) {
          this.drafts.order[dk] = this.drafts.order[dk].filter((x) => x !== id);
        }
        this.renderStickyToolbar();
        this.render();
      });
    });

    container.querySelectorAll('.vocab-accordion').forEach((det) => {
      det.addEventListener('toggle', () => {
        const secId = /** @type {HTMLElement} */ (det).dataset.sec;
        if (/** @type {HTMLDetailsElement} */ (det).open) this.expandedVocabSections.add(secId);
        else this.expandedVocabSections.delete(secId);
      });
    });

    container.querySelectorAll('.btn-insert-entry').forEach((btn) => {
      btn.addEventListener('click', () => {
        soundFX.playClick();
        const b = /** @type {HTMLElement} */ (btn);
        this.createNewDraftEntry(b.dataset.after || null, b.dataset.itemtype || 'costume', b.dataset.actcat || 'daily');
      });
    });
  }
  getVocabPickerCatalog() {
    const targetCats = gameData.targets?.categories || [];
    const targetItems = targetCats.flatMap((c) => c.items || []);
    return [
      {
        catId: 'data',
        catLabel: i18n.t('editor_modals.cat_data'),
        tokens: [
          { tag: '{data:charName}', label: i18n.t('editor_modals.tok_char_name') },
          { tag: '{data:otherChar}', label: i18n.t('editor_modals.tok_other_char') },
          { tag: '{data:age}', label: i18n.t('editor_modals.tok_age') },
          { tag: '{adj:skin}', label: i18n.t('editor_modals.tok_skin') },
          { tag: '{data:topItem}', label: i18n.t('editor_modals.tok_top_item') },
          { tag: '{data:bottomItem}', label: i18n.t('editor_modals.tok_bottom_item') },
          { tag: '{data:braItem}', label: i18n.t('editor_modals.tok_bra_item') },
          { tag: '{data:pantiesItem}', label: i18n.t('editor_modals.tok_panties_item') },
          { tag: '{data:toyItem}', label: i18n.t('editor_modals.tok_toy_item') },
          { tag: '{data:decorItem}', label: i18n.t('editor_modals.tok_decor_item') },
          { tag: '{data:hotspotName}', label: i18n.t('editor_modals.tok_hotspot_name') },
          { tag: '{verb:$item_wear}', label: i18n.t('editor_modals.tok_item_wear') },
          { tag: '{verb:$item_strip}', label: i18n.t('editor_modals.tok_item_strip') },
          { tag: '{data:useMethod}', label: i18n.t('editor_modals.tok_use_method') },
          { tag: '{noun:hotspot_flat}', label: i18n.t('editor_modals.tok_hs_flat') },
          { tag: '{noun:hotspot_upright}', label: i18n.t('editor_modals.tok_hs_upright') },
          { tag: '{noun:hotspot_load}', label: i18n.t('editor_modals.tok_hs_load') }
        ]
      },
      {
        catId: 'noun',
        catLabel: i18n.t('editor_modals.cat_noun'),
        tokens: [
          { tag: '{noun:$target}', label: i18n.t('editor_modals.tok_noun_target') },
          { tag: '{noun:$hotspot}', label: i18n.t('editor_modals.tok_noun_hotspot') },
          ...targetItems.map((it) => ({
            tag: `{noun:${it.id}}`,
            label: `{noun:${it.id}}（${i18n.resolve(it.label)}）`
          }))
        ]
      },
      {
        catId: 'adj',
        catLabel: i18n.t('editor_modals.cat_adj'),
        tokens: [
          { tag: '{adj:$target}', label: i18n.t('editor_modals.tok_adj_target') },
          ...targetItems.map((it) => ({
            tag: `{adj:${it.id}}`,
            label: `{adj:${it.id}}（${i18n.resolve(it.label)}）`
          }))
        ]
      },
      {
        catId: 'adv',
        catLabel: i18n.t('editor_modals.cat_adv'),
        tokens: targetItems.map((it) => ({
          tag: `{adv:${it.id}}`,
          label: `{adv:${it.id}}（${i18n.resolve(it.label)}）`
        }))
      },
      {
        catId: 'verb',
        catLabel: i18n.t('editor_modals.cat_verb'),
        tokens: [
          { tag: '{verb:$target}', label: i18n.t('editor_modals.tok_verb_target') },
          { tag: '{verb:$hotspot}', label: i18n.t('editor_modals.tok_verb_hotspot') },
          ...targetItems.map((it) => ({
            tag: `{verb:${it.id}}`,
            label: `{verb:${it.id}}（${i18n.resolve(it.label)}）`
          }))
        ]
      }
    ];
  }

  openConfirmSubModal({ title, message, confirmLabel = i18n.t('editor_modals.confirm_default'), onConfirm }) {
    modalManager.openConfirm({
      title,
      message,
      confirmLabel,
      tags: ['compact', 'locked', 'stacked', 'danger'],
      onConfirm
    });
  }

  formatConditionSummary(conds) {
    if (!Array.isArray(conds) || conds.length === 0) return i18n.t('editor_vocab.cond_none');
    const fieldMetaMap = new Map(gameData.getConditionFieldMeta().map((m) => [m.field, m]));
    return conds
      .map((c) => {
        const meta = fieldMetaMap.get(c.field);
        const opt = meta?.options?.find((o) => String(o.value) === String(c.value));
        return `${meta?.label || c.field}${c.op}${opt ? opt.label.split(' ')[0] : c.value}`;
      })
      .join(i18n.t('editor_vocab.cond_and_join'));
  }

  /**
   * 共用條件列表彈窗（AND 判斷，供詞彙與行動共用）
   */
  openConditionModal({ title, targetObj, emptyHint = i18n.t('editor_modals.cond_empty_default'), onUpdated }) {
    const fieldMeta = gameData.getConditionFieldMeta();
    const fieldMap = new Map(fieldMeta.map((f) => [f.field, f]));
    const modal = modalManager.open({
      title,
      type: 'editor_vocab_cond',
      tags: ['compact', 'stacked', 'top'],
      html: '',
      onClose: () => {
        if (Array.isArray(targetObj.conditions) && targetObj.conditions.length === 0) {
          delete targetObj.conditions;
        }
        onUpdated();
      }
    });

    const renderSub = () => {
      const conds = Array.isArray(targetObj.conditions) ? targetObj.conditions : (targetObj.conditions = []);
      const rowsHtml =
        conds.length === 0
          ? `<p class="modal-hint">${escapeHtml(emptyHint)}</p>`
          : conds
            .map((c, idx) => {
              const meta = fieldMap.get(c.field) || fieldMeta[0];
              const allowedOps = meta.type === 'enum' ? (meta.allowNotEqual ? ['=', '!='] : ['=']) : ['=', '<=', '>='];
              if (!allowedOps.includes(c.op)) {
                c.op = allowedOps[0];
              }
              const fieldOpts = fieldMeta
                .map((m) => `<option value="${m.field}" ${m.field === meta.field ? 'selected' : ''}>${m.label}</option>`)
                .join('');
              const opOpts = allowedOps
                .map((op) => `<option value="${op}" ${c.op === op ? 'selected' : ''}>${op}</option>`)
                .join('');
              const hasOptions = Array.isArray(meta.options) && meta.options.length > 0;
              const valControlHtml = hasOptions
                ? `<select class="pixel-select cond-val" data-idx="${idx}">${meta.options
                  .map(
                    (o) =>
                      `<option value="${o.value}" ${String(o.value) === String(c.value) ? 'selected' : ''}>${o.label}</option>`
                  )
                  .join('')}</select>`
                : `<input type="text" inputmode="numeric" class="pixel-input cond-val-input" data-idx="${idx}" value="${c.value ?? meta.defaultValue ?? 0}" style="width:88px;" />`;
              return `
                  <div class="vocab-slot-row" style="align-items:center; gap:6px;">
                    ${idx > 0 ? `<span class="source-tag local">${i18n.t('editor_modals.cond_and_badge')}</span>` : ''}
                    <select class="pixel-select cond-field" data-idx="${idx}">${fieldOpts}</select>
                    <select class="pixel-select cond-op" data-idx="${idx}" style="width:68px;">${opOpts}</select>
                    ${valControlHtml}
                    <button type="button" class="pixel-btn small danger cond-del" data-idx="${idx}">-</button>
                  </div>`;
            })
            .join('');

      modal.body.innerHTML = `
        <div class="vocab-slot-list">${rowsHtml}</div>
        <div style="margin-top:8px; display:flex; gap:8px; justify-content:space-between;">
          <button type="button" id="btn-cond-add" class="pixel-btn small secondary">${i18n.t('editor_modals.cond_btn_add')}</button>
          <button type="button" id="btn-cond-done" class="pixel-btn small primary">${i18n.t('editor_modals.cond_btn_done')}</button>
        </div>`;

      modal.body.querySelector('#btn-cond-done')?.addEventListener('click', () => {
        soundFX.playConfirm();
        modal.close();
      });
      modal.body.querySelector('#btn-cond-add')?.addEventListener('click', () => {
        soundFX.playClick();
        const def = fieldMeta[0];
        conds.push({
          field: def.field,
          op: def.type === 'enum' ? '=' : '<=',
          value: def.options?.[0]?.value ?? def.defaultValue ?? 0
        });
        renderSub();
      });
      /** @type {NodeListOf<HTMLSelectElement>} */ (modal.body.querySelectorAll('.cond-field')).forEach((sel) => {
        sel.addEventListener('change', () => {
          const idx = Number(sel.dataset.idx);
          const meta = fieldMap.get(sel.value) || fieldMeta[0];
          const allowedOps = meta.type === 'enum' ? (meta.allowNotEqual ? ['=', '!='] : ['=']) : ['=', '<=', '>='];
          conds[idx].field = meta.field;
          conds[idx].value = meta.options?.[0]?.value ?? meta.defaultValue ?? 0;
          if (!allowedOps.includes(conds[idx].op)) conds[idx].op = allowedOps[0];
          renderSub();
        });
      });
      /** @type {NodeListOf<HTMLSelectElement>} */ (modal.body.querySelectorAll('.cond-op')).forEach((sel) => {
        sel.addEventListener('change', () => {
          const idx = Number(sel.dataset.idx);
          conds[idx].op = sel.value;
        });
      });
      /** @type {NodeListOf<HTMLSelectElement>} */ (modal.body.querySelectorAll('.cond-val')).forEach((sel) => {
        sel.addEventListener('change', () => {
          const idx = Number(sel.dataset.idx);
          const meta = fieldMap.get(conds[idx].field);
          conds[idx].value = meta?.type === 'int' ? Math.round(Number(sel.value)) : sel.value;
        });
      });
      /** @type {NodeListOf<HTMLInputElement>} */ (modal.body.querySelectorAll('.cond-val-input')).forEach((inp) => {
        const commitInt = (clampAndFormat) => {
          const idx = Number(inp.dataset.idx);
          const meta = fieldMap.get(conds[idx].field);
          const raw = inp.value.trim();
          if (!clampAndFormat && (raw === '' || raw === '-')) return;
          const parsed = Number(raw);
          let next = Number.isFinite(parsed) ? Math.round(parsed) : Number(meta?.defaultValue ?? 0);
          if (typeof meta?.min === 'number') next = Math.max(meta.min, next);
          if (typeof meta?.max === 'number') next = Math.min(meta.max, next);
          conds[idx].value = next;
          if (clampAndFormat) inp.value = String(next);
        };
        inp.addEventListener('input', () => commitInt(false));
        inp.addEventListener('change', () => commitInt(true));
        inp.addEventListener('blur', () => commitInt(true));
      });
      /** @type {NodeListOf<HTMLElement>} */ (modal.body.querySelectorAll('.cond-del')).forEach((btn) => {
        btn.addEventListener('click', () => {
          soundFX.playCancel();
          conds.splice(Number(btn.dataset.idx), 1);
          renderSub();
        });
      });
    };
    renderSub();
  }

  /**
   * 彈出視窗：編輯單筆詞彙的「條件列表」（AND 判斷，只允許狀態／類型欄位，提供 =, <=, >=）
   */
  openVocabConditionModal(entry, onUpdated) {
    this.openConditionModal({
      title: i18n.t('editor_modals.vocab_cond_title', { name: entry.text || i18n.t('editor_vocab.new_vocab_fallback') }),
      targetObj: entry,
      emptyHint: i18n.t('editor_modals.vocab_cond_empty'),
      onUpdated
    });
  }

  openPhaseChecklistModal({ title, selectedPhases = [1, 2, 3, 4, 5, 6], onChange }) {
    const selectedSet = new Set((selectedPhases || []).map(Number));
    const phaseItemsHtml = [1, 2, 3, 4, 5, 6]
      .map((p) => {
        const checked = selectedSet.has(p) ? 'checked' : '';
        return `
          <label style="display:inline-flex; align-items:center; gap:6px; min-width:130px; margin:6px 10px;">
            <input type="checkbox" class="wl-phase-chk" value="${p}" ${checked} />
            <span>P${p} ${escapeHtml(i18n.t(`phases.${p}`))}</span>
          </label>`;
      })
      .join('');

    const emitChange = (bodyEl) => {
      const next = Array.from(bodyEl.querySelectorAll('.wl-phase-chk'))
        .filter((el) => /** @type {HTMLInputElement} */(el).checked)
        .map((el) => Number(/** @type {HTMLInputElement} */(el).value))
        .sort((a, b) => a - b);
      onChange?.(next);
    };

    const modal = modalManager.open({
      title,
      type: 'editor_phase_check',
      tags: ['compact', 'stacked', 'bulk-actions', 'top'],
      maxWidth: '520px',
      html: `<div style="display:flex; flex-wrap:wrap; padding:2px 0;">${phaseItemsHtml}</div>`,
      onSelectAll: () => {
        modal.body.querySelectorAll('.wl-phase-chk').forEach((chk) => {
          /** @type {HTMLInputElement} */ (chk).checked = true;
        });
        emitChange(modal.body);
      },
      onClearAll: () => {
        modal.body.querySelectorAll('.wl-phase-chk').forEach((chk) => {
          /** @type {HTMLInputElement} */ (chk).checked = false;
        });
        emitChange(modal.body);
      }
    });

    modal.body.querySelectorAll('.wl-phase-chk').forEach((chk) => {
      chk.addEventListener('change', () => {
        soundFX.playClick();
        emitChange(modal.body);
      });
    });
  }

  openTemplateTagFilterModal(pickerCatalog, currentSet, onApply) {
    const allTags = pickerCatalog.flatMap((c) => c.tokens.map((t) => t.tag));
    const selectedSet = currentSet === null ? new Set(allTags) : new Set(currentSet);
    const sectionsHtml = pickerCatalog
      .map((cat) => {
        const itemsHtml = cat.tokens
          .map((tok) => {
            const checked = selectedSet.has(tok.tag) ? 'checked' : '';
            return `
              <label style="display:inline-flex; align-items:center; gap:4px; min-width:168px; margin:3px 6px;">
                <input type="checkbox" class="tpl-tag-filter-chk" value="${escapeAttr(tok.tag)}" ${checked} />
                <span>${escapeHtml(tok.label)}</span>
              </label>`;
          })
          .join('');
        return `
          <details class="vocab-accordion" open>
            <summary class="vocab-accordion-summary">
              <span>${escapeHtml(cat.catLabel)} (${cat.tokens.length})</span>
              <span>▾</span>
            </summary>
            <div class="vocab-accordion-body" style="display:flex; flex-wrap:wrap;">${itemsHtml}</div>
          </details>`;
      })
      .join('');

    const html = `
      ${sectionsHtml}
      <div style="margin-top:8px; display:flex; justify-content:flex-end;">
        <button type="button" id="btn-tpl-tag-filter-done" class="pixel-btn small primary">${i18n.t('editor_modals.tpl_tag_apply')}</button>
      </div>`;

    let applied = false;
    const collectAndApply = (bodyEl) => {
      if (applied) return;
      applied = true;
      const checked = Array.from(
        /** @type {NodeListOf<HTMLInputElement>} */(bodyEl.querySelectorAll('.tpl-tag-filter-chk:checked'))
      ).map((el) => el.value);
      onApply(checked.length >= allTags.length ? null : new Set(checked));
    };

    const modal = modalManager.open({
      title: i18n.t('editor_modals.tpl_tag_filter_title'),
      type: 'editor_tpl_tag_filter',
      tags: ['compact', 'stacked', 'bulk-actions', 'top'],
      html,
      onSelectAll: () => {
        modal.body.querySelectorAll('.tpl-tag-filter-chk').forEach((el) => {
          /** @type {HTMLInputElement} */ (el).checked = true;
        });
      },
      onClearAll: () => {
        modal.body.querySelectorAll('.tpl-tag-filter-chk').forEach((el) => {
          /** @type {HTMLInputElement} */ (el).checked = false;
        });
      },
      onClose: () => collectAndApply(modal.body)
    });

    modal.body.querySelector('#btn-tpl-tag-filter-done')?.addEventListener('click', () => {
      soundFX.playConfirm();
      collectAndApply(modal.body);
      modal.close();
    });
  }

  openActionParentModal(card, actionsMap, onConfirm) {
    const selectedSet = new Set(Array.isArray(card.parentActions) ? card.parentActions : ['root']);
    const groups = [
      { id: 'daily', label: i18n.t('editor_ui.act_cat_daily') },
      { id: 'lewd', label: i18n.t('editor_ui.act_cat_lewd') },
      { id: 'mystic', label: i18n.t('editor_ui.act_cat_mystic') }
    ];
    const allOthers = Array.from(actionsMap.values()).filter((a) => a.id !== card.id);
    const groupHtml = groups
      .map((g) => {
        const list = allOthers.filter((a) => normalizeActionCategory(a.actionType || a.category) === g.id);
        if (list.length === 0) return '';
        const itemsHtml = list
          .map((a) => {
            const checked = selectedSet.has(a.id) ? 'checked' : '';
            return `
              <label style="display:inline-flex; align-items:center; gap:4px; min-width:150px; margin:3px 6px;">
                <input type="checkbox" class="act-parent-chk" value="${escapeAttr(a.id)}" ${checked} />
                <span>${escapeHtml(i18n.resolve(a.name))} (<code>${escapeHtml(a.id)}</code>)</span>
              </label>`;
          })
          .join('');
        return `
          <details class="vocab-accordion" open>
            <summary class="vocab-accordion-summary">
              <span>${g.label} (${list.length})</span>
              <span>▾</span>
            </summary>
            <div class="vocab-accordion-body" style="display:flex; flex-wrap:wrap;">${itemsHtml}</div>
          </details>`;
      })
      .join('');

    const rootChecked = selectedSet.has('root') ? 'checked' : '';
    const html = `
      <div style="padding:6px 8px; border:1px solid rgba(56,32,16,0.25); background:rgba(255,250,240,0.65); margin-bottom:6px;">
        <label style="display:flex; align-items:center; gap:8px; font-weight:700; cursor:pointer;">
          <input type="checkbox" class="act-parent-chk" value="root" ${rootChecked} />
          <span>${i18n.t('editor_modals.parent_root_label')}</span>
        </label>
      </div>
      <div style="max-height:55vh; overflow-y:auto;">${groupHtml}</div>
      <div style="margin-top:8px; display:flex; justify-content:flex-end;">
        <button type="button" id="btn-act-parent-done" class="pixel-btn small primary">${i18n.t('editor_vocab.btn_confirm')}</button>
      </div>`;

    let applied = false;
    const collectAndApply = (bodyEl) => {
      if (applied) return;
      applied = true;
      card.parentActions = Array.from(
        /** @type {NodeListOf<HTMLInputElement>} */(bodyEl.querySelectorAll('.act-parent-chk:checked'))
      ).map((el) => el.value);
      onConfirm?.();
    };

    const modal = modalManager.open({
      title: i18n.t('editor_modals.parent_modal_title', { name: i18n.resolve(card.name) || card.id }),
      type: 'editor_act_parent',
      tags: ['compact', 'stacked', 'top'],
      html,
      onClose: () => collectAndApply(modal.body)
    });

    modal.body.querySelector('#btn-act-parent-done')?.addEventListener('click', () => {
      soundFX.playConfirm();
      collectAndApply(modal.body);
      modal.close();
    });
  }

  openActionChildModal(card, actionsMap, onConfirm) {
    const groups = [
      { id: 'daily', label: i18n.t('editor_ui.act_cat_daily') },
      { id: 'lewd', label: i18n.t('editor_ui.act_cat_lewd') },
      { id: 'mystic', label: i18n.t('editor_ui.act_cat_mystic') }
    ];
    const allOthers = Array.from(actionsMap.values()).filter((a) => a.id !== card.id);
    const groupHtml = groups
      .map((g) => {
        const list = allOthers.filter((a) => normalizeActionCategory(a.actionType || a.category) === g.id);
        if (list.length === 0) return '';
        const itemsHtml = list
          .map((a) => {
            const parents = Array.isArray(a.parentActions) ? a.parentActions : [];
            const checked = parents.includes(card.id) ? 'checked' : '';
            return `
              <label style="display:inline-flex; align-items:center; gap:4px; min-width:150px; margin:3px 6px;">
                <input type="checkbox" class="act-child-chk" value="${escapeAttr(a.id)}" ${checked} />
                <span>${escapeHtml(i18n.resolve(a.name))} (<code>${escapeHtml(a.id)}</code>)</span>
              </label>`;
          })
          .join('');
        return `
          <details class="vocab-accordion" open>
            <summary class="vocab-accordion-summary">
              <span>${g.label} (${list.length})</span>
              <span>▾</span>
            </summary>
            <div class="vocab-accordion-body" style="display:flex; flex-wrap:wrap;">${itemsHtml}</div>
          </details>`;
      })
      .join('');

    const html = `
      <div style="max-height:58vh; overflow-y:auto;">${groupHtml}</div>
      <div style="margin-top:8px; display:flex; justify-content:flex-end;">
        <button type="button" id="btn-act-child-done" class="pixel-btn small primary">${i18n.t('editor_vocab.btn_confirm')}</button>
      </div>`;

    let applied = false;
    const collectAndApply = (bodyEl) => {
      if (applied) return;
      applied = true;
      const checkedSet = new Set(
        Array.from(/** @type {NodeListOf<HTMLInputElement>} */ (bodyEl.querySelectorAll('.act-child-chk:checked'))).map(
          (el) => el.value
        )
      );
      for (const targetCard of allOthers) {
        const curParents = Array.isArray(targetCard.parentActions) ? [...targetCard.parentActions] : [];
        const hadParent = curParents.includes(card.id);
        const shouldHave = checkedSet.has(targetCard.id);
        if (hadParent === shouldHave) continue;
        if (shouldHave) {
          curParents.push(card.id);
        } else {
          const idx = curParents.indexOf(card.id);
          if (idx >= 0) curParents.splice(idx, 1);
        }
        targetCard.parentActions = curParents;
        normalizeActionCard(targetCard);
        this.syncDraftIfChanged(this.drafts.actionCards, gameData.actionCards, targetCard.id, targetCard);
      }
      this.renderStickyToolbar();
      onConfirm?.();
    };

    const modal = modalManager.open({
      title: i18n.t('editor_modals.child_modal_title', { name: i18n.resolve(card.name) || card.id }),
      type: 'editor_act_child',
      tags: ['compact', 'stacked', 'top'],
      html,
      onClose: () => collectAndApply(modal.body)
    });

    modal.body.querySelector('#btn-act-child-done')?.addEventListener('click', () => {
      soundFX.playConfirm();
      collectAndApply(modal.body);
      modal.close();
    });
  }

  openActionItemWhitelistModal(card, itemsMap, onConfirm) {
    const selectedSet = new Set(Array.isArray(card.itemWhitelist) ? card.itemWhitelist : []);
    const groups = [
      { id: 'toy', label: i18n.t('editor_ui.item_type_toy'), open: true },
      { id: 'decor', label: i18n.t('editor_ui.item_type_decor'), open: false },
      { id: 'costume', label: i18n.t('editor_ui.item_type_costume'), open: false }
    ];
    const allItems = Array.from(itemsMap.values());
    const groupHtml = groups
      .map((g) => {
        const list = allItems.filter((item) => item.itemType === g.id);
        if (list.length === 0) return '';
        const itemsHtml = list
          .map((item) => {
            const checked = selectedSet.has(item.id) ? 'checked' : '';
            const extra =
              item.itemType === 'toy'
                ? ` <span style="opacity:0.7; font-size:0.78rem;">${i18n.t('editor_modals.wl_toy_meta', { rod: Number(item.rodSize ?? 1), stim: Number(item.stimulationWeight ?? 0) })}</span>`
                : '';
            return `
              <label style="display:inline-flex; align-items:center; gap:4px; min-width:170px; margin:3px 6px;">
                <input type="checkbox" class="act-item-wl-chk" value="${escapeAttr(item.id)}" ${checked} />
                <span>${escapeHtml(i18n.resolve(item.name))} (<code>${escapeHtml(item.id)}</code>)${extra}</span>
              </label>`;
          })
          .join('');
        return `
          <details class="vocab-accordion" ${g.open ? 'open' : ''}>
            <summary class="vocab-accordion-summary">
              <span>${g.label} (${list.length})</span>
              <span>▾</span>
            </summary>
            <div class="vocab-accordion-body" style="display:flex; flex-wrap:wrap;">${itemsHtml}</div>
          </details>`;
      })
      .join('');

    const html = `
      <div style="font-size:0.82rem; opacity:0.82; margin-bottom:6px;">
        ${i18n.t('editor_modals.wl_hint')}
      </div>
      <div style="max-height:55vh; overflow-y:auto;">${groupHtml || `<div style="padding:8px; opacity:0.7;">${i18n.t('editor_modals.wl_no_items')}</div>`}</div>
      <div style="margin-top:8px; display:flex; justify-content:space-between; gap:8px;">
        <button type="button" id="btn-act-item-wl-clear" class="pixel-btn small secondary">${i18n.t('editor_modals.wl_btn_clear')}</button>
        <button type="button" id="btn-act-item-wl-done" class="pixel-btn small primary">${i18n.t('editor_vocab.btn_confirm')}</button>
      </div>`;

    let applied = false;
    const collectAndApply = (bodyEl) => {
      if (applied) return;
      applied = true;
      const checked = Array.from(
        /** @type {NodeListOf<HTMLInputElement>} */(bodyEl.querySelectorAll('.act-item-wl-chk:checked'))
      ).map((el) => el.value);
      if (checked.length > 0) card.itemWhitelist = checked;
      else delete card.itemWhitelist;
      onConfirm?.();
    };

    const modal = modalManager.open({
      title: i18n.t('editor_modals.wl_modal_title', { name: i18n.resolve(card.name) || card.id }),
      type: 'editor_act_item_whitelist',
      tags: ['compact', 'stacked', 'top'],
      html,
      onClose: () => collectAndApply(modal.body)
    });

    modal.body.querySelector('#btn-act-item-wl-clear')?.addEventListener('click', () => {
      soundFX.playClick();
      modal.body.querySelectorAll('.act-item-wl-chk').forEach((el) => {
        /** @type {HTMLInputElement} */ (el).checked = false;
      });
    });

    modal.body.querySelector('#btn-act-item-wl-done')?.addEventListener('click', () => {
      soundFX.playConfirm();
      collectAndApply(modal.body);
      modal.close();
    });
  }

  openActionBodyPartLevelsModal(card, onConfirm) {
    const LEVEL_LABELS = ['Lv0', 'Lv1', 'Lv2', 'Lv3', 'Lv4'];
    const curMap = card?.bodyParts || {};

    const buildGroupRows = (kindIdx, sliderCls, readoutCls) =>
      ALL_BODYPARTS.map((bpId) => {
        const pair = Array.isArray(curMap[bpId]) ? curMap[bpId] : [0, 0];
        const lv = Math.max(0, Math.min(4, Math.round(Number(pair[kindIdx]) || 0)));
        return `
          <div class="target-level-row" style="display:flex; align-items:center; gap:8px; width:100%; padding:4px 6px;">
            <span style="min-width:96px;">${escapeHtml(i18n.getBodyPartName(bpId))}</span>
            <input type="range" class="${sliderCls}" data-bp="${bpId}" min="0" max="4" step="1" value="${lv}" style="flex:1; min-width:110px;" />
            <span class="${readoutCls}" data-bp="${bpId}" style="min-width:42px; text-align:right; color:${lv === 0 ? 'var(--text-muted)' : 'var(--accent-crimson)'}; font-weight:${lv === 0 ? '400' : '700'};">${LEVEL_LABELS[lv]}</span>
          </div>`;
      }).join('');

    const html = `
      <details class="vocab-accordion" open>
        <summary class="vocab-accordion-summary">
          <span>${i18n.t('editor_modals.bp_group_weight', { count: ALL_BODYPARTS.length })}</span>
          <span>▾</span>
        </summary>
        <div class="vocab-accordion-body" style="display:flex; flex-direction:column; gap:2px;">
          ${buildGroupRows(0, 'act-bp-w-slider', 'act-bp-w-readout')}
        </div>
      </details>
      <details class="vocab-accordion" open>
        <summary class="vocab-accordion-summary">
          <span>${i18n.t('editor_modals.bp_group_sens', { count: ALL_BODYPARTS.length })}</span>
          <span>▾</span>
        </summary>
        <div class="vocab-accordion-body" style="display:flex; flex-direction:column; gap:2px;">
          ${buildGroupRows(1, 'act-bp-s-slider', 'act-bp-s-readout')}
        </div>
      </details>
      <div style="margin-top:8px; display:flex; justify-content:flex-end;">
        <button type="button" id="btn-act-bp-done" class="pixel-btn small primary">${i18n.t('editor_vocab.btn_confirm')}</button>
      </div>`;

    let applied = false;
    const collectAndApply = (bodyEl) => {
      if (applied) return;
      applied = true;
      /** @type {Record<string, [number, number]>} */
      const nextMap = {};
      for (const bpId of ALL_BODYPARTS) {
        const wEl = /** @type {HTMLInputElement | null} */ (bodyEl.querySelector(`.act-bp-w-slider[data-bp="${bpId}"]`));
        const sEl = /** @type {HTMLInputElement | null} */ (bodyEl.querySelector(`.act-bp-s-slider[data-bp="${bpId}"]`));
        const wLv = Math.max(0, Math.min(4, Math.round(Number(wEl?.value) || 0)));
        const sLv = Math.max(0, Math.min(4, Math.round(Number(sEl?.value) || 0)));
        if (wLv > 0 || sLv > 0) {
          nextMap[bpId] = [wLv, sLv];
        }
      }
      if (Object.keys(nextMap).length > 0) card.bodyParts = nextMap;
      else delete card.bodyParts;
      onConfirm?.();
    };

    const modal = modalManager.open({
      title: i18n.t('editor_modals.bp_modal_title', { name: i18n.resolve(card.name) || card.id }),
      type: 'editor_act_bp_levels',
      tags: ['compact', 'stacked', 'top'],
      html,
      onClose: () => collectAndApply(modal.body)
    });

    const bindReadout = (clsSlider, clsReadout) => {
      modal.body.querySelectorAll(`.${clsSlider}`).forEach((el) => {
        const inp = /** @type {HTMLInputElement} */ (el);
        const bpId = inp.dataset.bp || '';
        const readout = /** @type {HTMLElement | null} */ (
          modal.body.querySelector(`.${clsReadout}[data-bp="${bpId}"]`)
        );
        inp.addEventListener('input', () => {
          const lv = Math.max(0, Math.min(4, Math.round(Number(inp.value) || 0)));
          if (readout) {
            readout.textContent = LEVEL_LABELS[lv];
            readout.style.color = lv === 0 ? 'var(--text-muted)' : 'var(--accent-crimson)';
            readout.style.fontWeight = lv === 0 ? '400' : '700';
          }
        });
      });
    };
    bindReadout('act-bp-w-slider', 'act-bp-w-readout');
    bindReadout('act-bp-s-slider', 'act-bp-s-readout');

    modal.body.querySelector('#btn-act-bp-done')?.addEventListener('click', () => {
      soundFX.playConfirm();
      collectAndApply(modal.body);
      modal.close();
    });
  }

  /**
   * 彈出視窗：可折疊目標多選清單（供詞彙目標與定型文關鍵字共用）
   */
  openTargetChecklistModal({
    title,
    selectedIds = [],
    excludeIds = [],
    onlyCategoryIds = /** @type {string[] | null} */ (null),
    excludeCategoryIds = /** @type {string[]} */ ([]),
    levelCategoryIds = /** @type {string[]} */ ([]),
    eventLevels = /** @type {Record<string, number>} */ ({}),
    showBulkActions = false,
    hideConfirm = false,
    onConfirm
  }) {
    const excludeCatSet = new Set(excludeCategoryIds);
    const categories = (gameData.targets?.categories || []).filter(
      (cat) => (!Array.isArray(onlyCategoryIds) || onlyCategoryIds.includes(cat.id)) && !excludeCatSet.has(cat.id)
    );
    const excludeSet = new Set(excludeIds);
    const selectedSet = new Set(selectedIds);
    const levelCatSet = new Set(levelCategoryIds);
    const LEVEL_BADGE_LABELS = ['Lv0', 'Lv1', 'Lv2', 'Lv3', 'Lv4'];
    const resolveInitLevel = (id) => {
      if (!selectedSet.has(id)) return 0;
      const raw = eventLevels?.[id];
      if (typeof raw === 'number' && Number.isFinite(raw)) {
        return Math.max(0, Math.min(4, Math.round(raw)));
      }
      return 1;
    };

    const sectionsHtml = categories
      .map((cat) => {
        const visibleItems = (cat.items || []).filter((it) => !excludeSet.has(it.id));
        if (visibleItems.length === 0) return '';
        const isLevelCat = levelCatSet.has(cat.id);
        const itemsHtml = isLevelCat
          ? visibleItems
            .map((it) => {
              const lv = resolveInitLevel(it.id);
              return `
                  <div class="target-level-row" style="display:flex; align-items:center; gap:8px; width:100%; padding:4px 6px;">
                    <span style="min-width:96px;">${escapeHtml(i18n.resolve(it.label))}</span>
                    <input type="range" class="target-level-slider" data-id="${it.id}" min="0" max="4" step="1" value="${lv}" style="flex:1; min-width:110px;" />
                    <span class="target-level-readout" data-id="${it.id}" style="min-width:42px; text-align:right; color:${lv === 0 ? 'var(--text-muted)' : 'var(--accent-crimson)'}; font-weight:${lv === 0 ? '400' : '700'};">${LEVEL_BADGE_LABELS[lv]}</span>
                  </div>`;
            })
            .join('')
          : visibleItems
            .map((it) => {
              const checked = selectedSet.has(it.id) ? 'checked' : '';
              return `
                  <label style="display:inline-flex; align-items:center; gap:4px; min-width:118px; margin:3px 6px;">
                    <input type="checkbox" class="target-chk" value="${it.id}" ${checked} />
                    <span>${escapeHtml(i18n.resolve(it.label))}</span>
                  </label>`;
            })
            .join('');
        return `
          <details class="vocab-accordion" open>
            <summary class="vocab-accordion-summary">
              <span>${escapeHtml(i18n.resolve(cat.label))} (${visibleItems.length})</span>
              <span>▾</span>
            </summary>
            <div class="vocab-accordion-body" style="display:flex; ${isLevelCat ? 'flex-direction:column; gap:2px;' : 'flex-wrap:wrap;'}">${itemsHtml}</div>
          </details>`;
      })
      .join('');

    const html = `
      ${sectionsHtml}
      ${hideConfirm
        ? ''
        : `<div style="margin-top:8px; display:flex; justify-content:flex-end;"><button type="button" id="btn-target-done" class="pixel-btn small primary">${i18n.t('editor_vocab.btn_confirm')}</button></div>`
      }
    `;

    /** @type {import('./modal.js').ModalTag[]} */
    const tags = showBulkActions
      ? ['compact', 'stacked', 'bulk-actions', 'top']
      : ['compact', 'stacked', 'top'];
    let applied = false;
    const collectAndConfirm = (bodyEl) => {
      if (applied) return;
      applied = true;
      const checkedIds = Array.from(
        /** @type {NodeListOf<HTMLInputElement>} */(bodyEl.querySelectorAll('.target-chk:checked'))
      ).map((el) => el.value);
      /** @type {Record<string, number>} */
      const nextEventLevels = {};
      bodyEl.querySelectorAll('.target-level-slider').forEach((el) => {
        const input = /** @type {HTMLInputElement} */ (el);
        const id = input.dataset.id || '';
        const lv = Math.max(0, Math.min(4, Math.round(Number(input.value) || 0)));
        if (id && lv > 0) {
          checkedIds.push(id);
          nextEventLevels[id] = lv;
        }
      });
      onConfirm(checkedIds, nextEventLevels);
    };

    const modal = modalManager.open({
      title,
      type: 'editor_target_check',
      tags,
      html,
      onSelectAll: () => {
        modal.body.querySelectorAll('.target-chk').forEach((el) => {
          /** @type {HTMLInputElement} */ (el).checked = true;
        });
        modal.body.querySelectorAll('.target-level-slider').forEach((el) => {
          const input = /** @type {HTMLInputElement} */ (el);
          if (Number(input.value) === 0) {
            input.value = '1';
            input.dispatchEvent(new Event('input'));
          }
        });
      },
      onClearAll: () => {
        modal.body.querySelectorAll('.target-chk').forEach((el) => {
          /** @type {HTMLInputElement} */ (el).checked = false;
        });
        modal.body.querySelectorAll('.target-level-slider').forEach((el) => {
          const input = /** @type {HTMLInputElement} */ (el);
          input.value = '0';
          input.dispatchEvent(new Event('input'));
        });
      },
      onClose: () => collectAndConfirm(modal.body)
    });

    modal.body.querySelectorAll('.target-level-slider').forEach((el) => {
      const input = /** @type {HTMLInputElement} */ (el);
      const id = input.dataset.id || '';
      const readout = /** @type {HTMLElement | null} */ (
        modal.body.querySelector(`.target-level-readout[data-id="${id}"]`)
      );
      input.addEventListener('input', () => {
        const lv = Math.max(0, Math.min(4, Math.round(Number(input.value) || 0)));
        if (readout) {
          readout.textContent = LEVEL_BADGE_LABELS[lv];
          readout.style.color = lv === 0 ? 'var(--text-muted)' : 'var(--accent-crimson)';
          readout.style.fontWeight = lv === 0 ? '400' : '700';
        }
      });
    });

    modal.body.querySelector('#btn-target-done')?.addEventListener('click', () => {
      soundFX.playConfirm();
      collectAndConfirm(modal.body);
      modal.close();
    });
  }

  /**
   * 共用範例預覽彈窗：隨機選取場景與角色，支援單筆定型文或行動卡定型文清單組合預覽（支援再次刷新）
   */
  openTemplatePreviewModal(target) {
    const isActionCard = Array.isArray(target?.templates);
    const scenesList = Array.from(
      this.getMergedMap(
        gameData.scenes,
        this.drafts.scenes,
        this.drafts.deleted.scenes,
        this.drafts.order.scenes
      ).values()
    );
    const charsList = Array.from(
      this.getMergedMap(
        gameData.characters,
        this.drafts.characters,
        this.drafts.deleted.characters,
        this.drafts.order.characters
      ).values()
    );

    const modal = modalManager.open({
      title: isActionCard
        ? i18n.t('editor_vocab.pv_title_action', { name: i18n.resolve(target.name) || target.id })
        : i18n.t('editor_vocab.pv_title_tpl'),
      type: 'editor_tpl_preview',
      tags: ['compact', 'stacked', 'top'],
      html: ''
    });

    const pickRand = (arr) => (arr.length > 0 ? arr[Math.floor(Math.random() * arr.length)] : null);
    const fallbackChar = { id: 'char_sample', name: this.makeLocalized(i18n.t('editor_vocab.pv_sample_char')), initialStats: { age: 18 } };
    const sel = {
      scene: pickRand(scenesList),
      charDef: pickRand(charsList) || fallbackChar,
      phase: Math.floor(Math.random() * 6) + 1
    };
    /** @type {Array<{kind:string,key:string,val:string,orig:string,src:any}>} */
    let segs = [];
    /** 預覽暫存：已改動的來源詞條副本 / 尚未建立的虛擬新詞條（僅按「訂正」才寫入草稿） */
    let edits = new Map();
    let virt = new Map();
    let virtN = 0;
    let removed = new Set();
    const floatHost = document.createElement('div');
    floatHost.className = 'pv-float-host';
    document.body.appendChild(floatHost);
    const clearFloat = () => { floatHost.innerHTML = ''; };
    const closePreview = () => {
      floatHost.remove();
      modal.close();
    };
    const vocabNow = () => (this.drafts.vocab || gameData.vocab).entries || {};
    const origEntry = (key) => {
      const [pos, i] = key.split(':');
      return vocabNow()[pos]?.[Number(i)];
    };
    const getEntry = (key) => virt.get(key)?.entry || edits.get(key) || origEntry(key);
    const editable = (key) => {
      if (virt.has(key)) return virt.get(key).entry;
      if (!edits.has(key)) {
        const o = origEntry(key);
        if (!o) return null;
        edits.set(key, JSON.parse(JSON.stringify(o)));
      }
      return edits.get(key);
    };
    const same = (a, b) => JSON.stringify(a ?? []) === JSON.stringify(b ?? []);

    const segKey = (sg) => (sg.src ? `${sg.src.pos}:${sg.src.idx}` : '');

    const renderSample = () => {
      clearFloat();
      edits = new Map();
      virt = new Map();
      removed = new Set();
      const scene = sel.scene;
      const charDef = sel.charDef;
      const stats = charDef.initialStats || {};
      const samplePhase = sel.phase;

      const prevVocab = gameData.vocab;
      const prevTemplates = gameData.templates;
      let rendered = '';
      const missingHotspots = [];
      i18n._trace = [];

      try {
        if (this.drafts.vocab) gameData.vocab = this.drafts.vocab;
        if (this.drafts.templates) gameData.templates = this.drafts.templates;

        if (isActionCard) {
          rendered = i18n.renderActionTemplateList(target, charDef, stats, {
            scene,
            actionCard: target,
            phase: samplePhase
          });
        } else {
          const rawText = String(target?.text || '').trim();
          const sceneHotspots = Array.isArray(scene?.hotspots) ? scene.hotspots : [];
          for (const m of rawText.matchAll(/\{(?:noun|adj|verb|adv):([^}]+)\}/g)) {
            const ref = String(m[1] || '').trim();
            if (
              HOTSPOT_TARGET_ID_SET.has(ref) &&
              !sceneHotspots.some(
                (hs) => Array.isArray(hs?.targetTypes) && hs.targetTypes.includes(ref)
              )
            ) {
              missingHotspots.push(ref);
            }
          }
          const kws = Array.isArray(target?.keywords) ? target.keywords : [];
          const partFromKw = kws.find((k) => BODY_PART_ID_SET.has(k));
          const targetBodyPart =
            partFromKw || BODY_PART_IDS[Math.floor(Math.random() * BODY_PART_IDS.length)];

          i18n.advanceUsedVocabWeights();
          rendered = rawText
            ? i18n.interpolateVocabTags(rawText, charDef, stats, {
              scene,
              targetBodyPart,
              phase: samplePhase
            })
            : i18n.t('editor_vocab.pv_empty_tpl');
          if (rawText && rendered && !/[。！？!?]$/.test(rendered)) {
            rendered = `${rendered}。`;
          }
        }
      } finally {
        gameData.vocab = prevVocab;
        gameData.templates = prevTemplates;
      }
      const trace = i18n._trace || [];
      i18n._trace = null;
      segs = [];
      const bodyParts = String(rendered || '')
        .split(/\uE000(\d+)\uE001/)
        .map((piece, i) => {
          if (i % 2 === 0) return escapeHtml(piece);
          const t = trace[Number(piece)];
          if (!t) return '';
          const si = segs.length;
          segs.push({ ...t, orig: t.val, key: t.src ? `${t.src.pos}:${t.src.idx}` : '', targetId: t.src?.targetId || '' });
          const ro = t.src ? '' : ' readonly';
          return `<input type="text" class="pv-seg pv-seg-${t.kind}${t.src ? '' : ' pv-ro'}" data-seg="${si}" value="${escapeAttr(t.val)}"${ro} title="${escapeAttr(`{${t.kind}:${t.key}}${t.src ? '' : i18n.t('editor_vocab.pv_readonly_hint')}`)}" style="width:${Math.max(1, t.val.length) * 1.05 + 0.9}em;" />`;
        });
      const sentenceHtml = bodyParts.join('');
      const emptyMsg = isActionCard ? i18n.t('editor_vocab.pv_empty_act') : i18n.t('editor_vocab.pv_empty_tpl');

      const sceneLabel = scene ? i18n.resolve(scene.name) || scene.id : i18n.t('editor_vocab.pv_no_scene');
      const optHtml = (list, curId, labelFn) =>
        list
          .map((o) => `<option value="${escapeAttr(o.id)}" ${o.id === curId ? 'selected' : ''}>${escapeHtml(labelFn(o))}</option>`)
          .join('');
      const sceneOpts = scenesList.length
        ? optHtml(scenesList, scene?.id, (o) => i18n.resolve(o.name) || o.id)
        : `<option>${escapeHtml(sceneLabel)}</option>`;
      const charPool = charsList.length ? charsList : [fallbackChar];
      const charOpts = optHtml(charPool, sel.charDef.id, (o) => {
        const st = o.initialStats || {};
        return i18n.t('editor_vocab.pv_char_opt', {
          name: i18n.resolve(o.name) || o.id,
          age: StorageManager.formatDisplayAge(st.age),
          skin: gameData.getSkinToneLabel(st.skinTone),
          shape: i18n.getBodyShapeZone(st.heightCm, st.weightKg)
        });
      });
      const phaseOpts = [1, 2, 3, 4, 5, 6]
        .map((n) => `<option value="${n}" ${n === samplePhase ? 'selected' : ''}>P${n} ${escapeHtml(i18n.t(`phases.${n}`))}</option>`)
        .join('');

      const warnHtml =
        missingHotspots.length > 0
          ? `<p class="modal-hint" style="color:#b84a39; margin-top:6px;">${escapeHtml(i18n.t('editor_vocab.pv_missing_hs_warn', { scene: sceneLabel, hotspots: missingHotspots.join('、') }))}</p>`
          : '';

      modal.body.innerHTML = `
        <div class="codex-card-meta" style="margin-bottom:8px; display:flex; flex-wrap:wrap; gap:6px;">
          <label>${i18n.t('editor_vocab.pv_label_scene')}<select class="pixel-select" id="pv-sel-scene" ${scenesList.length ? '' : 'disabled'}>${sceneOpts}</select></label>
          <label>${i18n.t('editor_vocab.pv_label_phase')}<select class="pixel-select" id="pv-sel-phase">${phaseOpts}</select></label>
          <label>${i18n.t('editor_vocab.pv_label_char')}<select class="pixel-select" id="pv-sel-char">${charOpts}</select></label>
        </div>
        <div class="pv-sentence" style="padding:10px; padding-top:34px; position:relative; border:1px solid rgba(56,32,16,0.3); background:rgba(255,250,240,0.75); font-size:0.95rem; line-height:2;">
          ${sentenceHtml || escapeHtml(emptyMsg)}
        </div>
        ${warnHtml}
        <div style="margin-top:10px; display:flex; justify-content:flex-end; gap:8px;">
          <button type="button" id="btn-tpl-preview-correct" class="pixel-btn small secondary" title="${escapeAttr(i18n.t('editor_vocab.pv_correct_tip_ok'))}">${i18n.t('editor_vocab.pv_btn_correct')}</button>
          <button type="button" id="btn-tpl-preview-reroll" class="pixel-btn small secondary">💬</button>
          <button type="button" id="btn-tpl-preview-close" class="pixel-btn small primary">${i18n.t('editor_vocab.btn_close')}</button>
        </div>`;

      modal.body.querySelector('#pv-sel-scene')?.addEventListener('change', (e) => {
        sel.scene = scenesList.find((o) => o.id === e.target.value) || sel.scene;
        renderSample();
      });
      modal.body.querySelector('#pv-sel-phase')?.addEventListener('change', (e) => {
        sel.phase = Number(e.target.value) || 1;
        renderSample();
      });
      modal.body.querySelector('#pv-sel-char')?.addEventListener('change', (e) => {
        sel.charDef = charPool.find((o) => o.id === e.target.value) || sel.charDef;
        renderSample();
      });
      const inputs = Array.from(modal.body.querySelectorAll('.pv-seg'));
      const segOf = (inp) => segs[Number(inp.dataset.seg)];
      const fit = (inp) => {
        inp.style.width = `${Math.max(1, inp.value.length) * 1.05 + 0.9}em`;
      };
      const correctBtn = modal.body.querySelector('#btn-tpl-preview-correct');
      const host = floatHost;

      const refresh = () => {
        let ok = true;
        inputs.forEach((inp) => {
          const sg = segOf(inp);
          if (!sg?.key) return;
          if (removed.has(sg.key)) {
            inp.readOnly = true;
            inp.style.textDecoration = 'line-through';
            inp.style.opacity = '0.5';
            inp.style.borderBottomColor = '';
            inp.style.background = '';
            return;
          }
          inp.readOnly = false;
          inp.style.textDecoration = '';
          inp.style.opacity = '';
          const e = getEntry(sg.key);
          const text = String(e?.text || '').trim();
          const blankVirt = virt.has(sg.key) && !text;
          const good =
            blankVirt ||
            (!!e &&
              !!text &&
              (e.targets || []).includes(sg.targetId) &&
              i18n.matchesVocabConditions(e.conditions, sg.stats, sg.ctx));
          inp.style.borderBottomColor = good ? '' : '#d33';
          inp.style.background = good ? '' : 'rgba(255,200,200,0.7)';
          if (!good) ok = false;
        });
        if (correctBtn) {
          correctBtn.title = ok
            ? i18n.t('editor_vocab.pv_correct_tip_ok')
            : i18n.t('editor_vocab.pv_correct_tip_warn');
        }
      };

      const setKey = (oldKey, newKey) => {
        inputs.forEach((i2) => {
          const sg = segOf(i2);
          if (sg?.key === oldKey) {
            sg.key = newKey;
            i2.value = String(getEntry(newKey)?.text || '');
            fit(i2);
          }
        });
      };

      const showFloat = (inp) => {
        if (!host) return;
        const sg = segOf(inp);
        if (!sg?.key) {
          host.innerHTML = '';
          return;
        }
        const pos = virt.get(sg.key)?.pos || sg.key.split(':')[0];
        const e = getEntry(sg.key);
        if (removed.has(sg.key)) {
          host.innerHTML = `<div class="pv-float-bar" style="left:${Math.round(inp.getBoundingClientRect().left)}px; top:${Math.round(inp.getBoundingClientRect().top - 30)}px;"><button type="button" class="pixel-btn small secondary" data-act="undo">${i18n.t('editor_vocab.pv_btn_undo_rm')}</button></div>`;
          host.onmousedown = (ev) => ev.preventDefault();
          host.onclick = () => {
            removed.delete(sg.key);
            refresh();
            showFloat(inp);
          };
          return;
        }
        const cands = [];
        (vocabNow()[pos] || []).forEach((_, i) => {
          const k = `${pos}:${i}`;
          const ee = getEntry(k);
          if (
            ee &&
            String(ee.text || '').trim() &&
            (ee.targets || []).includes(sg.targetId)
          ) {
            const condOk = i18n.matchesVocabConditions(ee.conditions, sg.stats, sg.ctx);
            cands.push({ k, text: String(ee.text).trim(), condOk });
          }
        });
        cands.sort((a, b) => Number(b.condOk) - Number(a.condOk));
        const r = inp.getBoundingClientRect();
        const left = Math.round(r.left);
        host.innerHTML = `
          <div class="pv-float-bar" style="left:${left}px; top:${Math.round(r.top - 30)}px;">
            <button type="button" class="pixel-btn small secondary" data-act="cond">${i18n.t('editor_vocab.vocab_conds_btn', { count: (e?.conditions || []).length, val: '' })}</button>
            <button type="button" class="pixel-btn small secondary" data-act="tgt">${i18n.t('editor_vocab.vocab_targets_btn', { count: (e?.targets || []).length, val: '' })}</button>
            <button type="button" class="pixel-btn small danger" data-act="rm" title="${escapeAttr(i18n.t('editor_vocab.pv_btn_rm_tip'))}">-</button>
          </div>
          <div class="pv-float-list" style="left:${left}px; top:${Math.round(r.bottom + 2)}px;">
            ${cands
            .map((c) => `<div class="pv-float-item ${c.k === sg.key ? 'active' : ''} ${c.condOk ? '' : 'pv-cond-mismatch'}" data-k="${escapeAttr(c.k)}" title="${c.condOk ? '' : escapeAttr(i18n.t('editor_vocab.pv_cond_mismatch'))}">${escapeHtml(c.text)}</div>`)
            .join('')}
            <div class="pv-float-item pv-float-add" data-add="1">${i18n.t('editor_vocab.pv_btn_add_vocab')}</div>
          </div>`;
        host.onmousedown = (ev) => ev.preventDefault();
        host.onclick = (ev) => {
          const t = /** @type {HTMLElement} */ (ev.target);
          const act = t.closest('[data-act]')?.getAttribute('data-act');
          const item = t.closest('.pv-float-item');
          if (act === 'rm') {
            removed.add(sg.key);
            refresh();
            showFloat(inp);
          } else if (act) {
            const ent = editable(sg.key);
            if (!ent) return;
            const done = () => {
              refresh();
              showFloat(inp);
            };
            if (act === 'cond') this.openVocabConditionModal(ent, done);
            else this.openVocabTargetModal(ent, done);
          } else if (item?.getAttribute('data-add')) {
            const nk = `new:${++virtN}`;
            virt.set(nk, { pos, entry: { text: '', conditions: [], targets: [sg.targetId] } });
            setKey(sg.key, nk);
            refresh();
            inp.focus();
            showFloat(inp);
          } else if (item?.getAttribute('data-k')) {
            setKey(sg.key, item.getAttribute('data-k'));
            refresh();
            showFloat(inp);
          }
        };
      };

      inputs.forEach((inp) => {
        inp.addEventListener('input', () => {
          fit(inp);
          const sg = segOf(inp);
          if (sg?.key) {
            const ent = editable(sg.key);
            if (ent) ent.text = inp.value;
            inputs.forEach((i2) => {
              if (i2 !== inp && segOf(i2)?.key === sg.key) {
                i2.value = inp.value;
                fit(i2);
              }
            });
            refresh();
          }
        });
        inp.addEventListener('focus', () => showFloat(inp));
        inp.addEventListener('blur', () => {
          setTimeout(() => {
            if (host && !inputs.includes(document.activeElement)) host.innerHTML = '';
          }, 150);
        });
      });
      modal.body.querySelector('#btn-tpl-preview-close')?.addEventListener('click', () => {
        soundFX.playCancel();
        closePreview();
      });
      modal.body.querySelector('#btn-tpl-preview-reroll')?.addEventListener('click', () => {
        soundFX.playClick();
        renderSample();
      });
      correctBtn?.addEventListener('click', () => {
        if (correctBtn.disabled) return;
        const changedEdits = [];
        for (const [k, e] of edits) {
          if (removed.has(k)) continue;
          const o = origEntry(k);
          const t = String(e.text || '').trim();
          if (!o || !t) continue;
          if (String(o.text || '').trim() !== t || !same(o.conditions, e.conditions) || !same(o.targets, e.targets)) {
            changedEdits.push([k, e, t]);
          }
        }
        const newVirts = [...virt].filter(([k, v]) => !removed.has(k) && String(v.entry.text || '').trim());
        const delExisting = [...removed].filter((k) => !k.startsWith('new:'));
        if (changedEdits.length === 0 && newVirts.length === 0 && removed.size === 0) {
          soundFX.playCancel();
          return;
        }
        if (!this.drafts.vocab) {
          this.drafts.vocab = JSON.parse(JSON.stringify(gameData.vocab));
        }
        const entries = (this.drafts.vocab.entries ||= {});
        for (const [k, e, t] of changedEdits) {
          const o = origEntry(k);
          i18n.usedVocabWeights.delete(String(o.text || '').trim());
          o.text = t;
          o.conditions = JSON.parse(JSON.stringify(e.conditions || []));
          o.targets = JSON.parse(JSON.stringify(e.targets || []));
        }
        for (const [k, v] of newVirts) {
          const arr = (entries[v.pos] ||= []);
          arr.push({ ...JSON.parse(JSON.stringify(v.entry)), text: String(v.entry.text).trim() });
          const nk = `${v.pos}:${arr.length - 1}`;
          virt.delete(k);
          segs.forEach((sg) => {
            if (sg.key === k) sg.key = nk;
          });
        }
        const delByPos = new Map();
        delExisting.forEach((k) => {
          const [pos, i] = k.split(':');
          if (!delByPos.has(pos)) delByPos.set(pos, []);
          delByPos.get(pos).push(Number(i));
        });
        for (const [pos, idxs] of delByPos) {
          idxs.sort((x, y) => y - x).forEach((i) => entries[pos]?.splice(i, 1));
        }
        segs.forEach((sg) => {
          if (!sg.key) return;
          if (removed.has(sg.key)) {
            sg.key = '';
            return;
          }
          const [pos, i] = sg.key.split(':');
          const dels = delByPos.get(pos);
          if (dels && !sg.key.startsWith('new:')) {
            sg.key = `${pos}:${Number(i) - dels.filter((d) => d < Number(i)).length}`;
          }
        });
        inputs.forEach((inp) => {
          if (!segOf(inp)?.key && segOf(inp)?.src) {
            inp.classList.add('pv-ro');
            inp.readOnly = true;
            inp.style.textDecoration = 'line-through';
          }
        });
        removed = new Set();
        edits = new Map();
        inputs.forEach((inp) => {
          const sg = segOf(inp);
          if (!sg?.key) return;
          const txt = String(getEntry(sg.key)?.text || '');
          inp.value = txt;
          sg.orig = txt;
          sg.val = txt;
          fit(inp);
        });
        refresh();
        this.renderStickyToolbar();
        soundFX.playClick();
      });
      refresh();
    };

    renderSample();
  }

  /**
   * 彈出視窗：編輯單筆詞彙的「目標列表」（可折疊分類成部位與行為，可多選）
   */
  openVocabTargetModal(entry, onUpdated) {
    const targets = Array.isArray(entry.targets) ? entry.targets : (entry.targets = []);
    this.openTargetChecklistModal({
      title: i18n.t('editor_vocab.modal_vocab_target_title', { name: entry.text || i18n.t('editor_vocab.new_vocab_fallback') }),
      selectedIds: targets,
      excludeCategoryIds: ['costume_states'],
      onConfirm: (checkedIds) => {
        entry.targets = checkedIds;
        onUpdated();
      }
    });
  }

  /**
   * 彈出視窗：多選服飾類道具（勾選某服裝時自動禁用相同 equipSlot 層級的其他服裝）
   */
  openOutfitCostumeModal(title, selectedIds = [], itemsMap, onConfirm) {
    const selectedSet = new Set(selectedIds);
    const costumes = Array.from(itemsMap.values()).filter((it) => it?.itemType === 'costume');
    const slotLabels = {
      top: i18n.t('editor_item.slot_fmt', { id: 'top', label: i18n.t('dev_tools.slot_top') }),
      bottom: i18n.t('editor_item.slot_fmt', { id: 'bottom', label: i18n.t('dev_tools.slot_bottom') }),
      bra: i18n.t('editor_item.slot_fmt', { id: 'bra', label: i18n.t('dev_tools.slot_bra') }),
      panties: i18n.t('editor_item.slot_fmt', { id: 'panties', label: i18n.t('dev_tools.slot_panties') })
    };

    const rowsHtml =
      costumes.length === 0
        ? `<p class="modal-hint">${i18n.t('editor_vocab.outfit_no_costumes')}</p>`
        : costumes
          .map((it) => {
            const checked = selectedSet.has(it.id) ? 'checked' : '';
            const slotText = slotLabels[it.equipSlot] || it.equipSlot || i18n.t('editor_vocab.outfit_no_slot');
            return `
                <label class="outfit-opt-label" style="display:flex; align-items:center; gap:8px; padding:4px 6px; border:1px solid rgba(56,32,16,0.2); margin-bottom:4px; background:rgba(255,250,240,0.45);">
                  <input type="checkbox" class="outfit-chk" value="${escapeAttr(it.id)}" data-slot="${escapeAttr(it.equipSlot || '')}" ${checked} />
                  <span style="flex:1;">${escapeHtml(i18n.resolve(it.name))} (<code>${escapeHtml(it.id)}</code>)</span>
                  <span class="codex-badge">${escapeHtml(slotText)}</span>
                </label>`;
          })
          .join('');

    const html = `
      <p class="modal-hint" style="margin-bottom:8px;">${i18n.t('editor_vocab.outfit_slot_hint')}</p>
      <div class="vocab-slot-list">${rowsHtml}</div>
      <div style="margin-top:8px; display:flex; justify-content:flex-end;">
        <button type="button" id="btn-outfit-done" class="pixel-btn small primary">${i18n.t('editor_vocab.btn_confirm')}</button>
      </div>`;

    let applied = false;
    const collectAndConfirm = (bodyEl) => {
      if (applied) return;
      applied = true;
      const nextIds = Array.from(
        /** @type {NodeListOf<HTMLInputElement>} */(bodyEl.querySelectorAll('.outfit-chk:checked'))
      ).map((el) => el.value);
      onConfirm(nextIds);
    };

    const modal = modalManager.open({
      title,
      type: 'editor_outfit_costume',
      tags: ['compact', 'stacked', 'top'],
      html,
      onClose: () => collectAndConfirm(modal.body)
    });

    const refreshSlotLocks = () => {
      const chks = Array.from(
        /** @type {NodeListOf<HTMLInputElement>} */(modal.body.querySelectorAll('.outfit-chk'))
      );
      const occupiedSlots = new Set();
      for (const chk of chks) {
        if (chk.checked && chk.dataset.slot) {
          occupiedSlots.add(chk.dataset.slot);
        }
      }
      for (const chk of chks) {
        const slot = chk.dataset.slot;
        const locked = !chk.checked && Boolean(slot) && occupiedSlots.has(slot);
        chk.disabled = locked;
        const lbl = chk.closest('.outfit-opt-label');
        if (lbl) {
          /** @type {HTMLElement} */ (lbl).style.opacity = locked ? '0.45' : '1';
        }
      }
    };

    refreshSlotLocks();
    modal.body.querySelectorAll('.outfit-chk').forEach((chk) => {
      chk.addEventListener('change', () => {
        soundFX.playClick();
        refreshSlotLocks();
      });
    });

    modal.body.querySelector('#btn-outfit-done')?.addEventListener('click', () => {
      soundFX.playConfirm();
      collectAndConfirm(modal.body);
      modal.close();
    });
  }

  getAllTargetIds(excludeCategoryIds = []) {
    const excludeCatSet = new Set(excludeCategoryIds);
    const ids = [];
    for (const cat of gameData.targets?.categories || []) {
      if (excludeCatSet.has(cat.id)) continue;
      for (const it of cat.items || []) {
        if (it?.id) ids.push(it.id);
      }
    }
    return ids;
  }

  openTargetFilterModal(title, currentFilterSet, onApply, excludeCategoryIds = []) {
    const allIds = this.getAllTargetIds(excludeCategoryIds);
    const selectedIds = currentFilterSet === null ? allIds : Array.from(currentFilterSet);
    this.openTargetChecklistModal({
      title,
      selectedIds,
      excludeCategoryIds,
      showBulkActions: true,
      hideConfirm: true,
      onConfirm: (checkedIds) => {
        const nextSet = checkedIds.length >= allIds.length ? null : new Set(checkedIds);
        onApply(nextSet);
      }
    });
  }

  renderVocabTab(container) {
    const workingVocab = this.drafts.vocab
      ? this.drafts.vocab
      : JSON.parse(JSON.stringify(gameData.vocab));
    if (!workingVocab.entries) {
      workingVocab.entries = { noun: [], adjective: [], verb: [], adverb: [] };
    }

    const fieldMetaMap = new Map(gameData.getConditionFieldMeta().map((m) => [m.field, m]));
    const targetLabelMap = new Map();
    for (const cat of gameData.targets?.categories || []) {
      for (const it of cat.items || []) targetLabelMap.set(it.id, i18n.resolve(it.label));
    }

    const formatCondSummary = (conds) => {
      if (!Array.isArray(conds) || conds.length === 0) return i18n.t('editor_vocab.cond_none');
      return conds
        .map((c) => {
          const meta = fieldMetaMap.get(c.field);
          const opt = meta?.options?.find((o) => String(o.value) === String(c.value));
          return `${meta?.label || c.field}${c.op}${opt ? opt.label.split(' ')[0] : c.value}`;
        })
        .join(i18n.t('editor_vocab.cond_and_join'));
    };

    const formatTargetSummary = (tIds) => {
      if (!Array.isArray(tIds) || tIds.length === 0) return i18n.t('editor_vocab.target_select_hint');
      return tIds.map((id) => targetLabelMap.get(id) || id).join('、');
    };

    const posDefs = [
      { id: 'noun', label: i18n.t('editor_vocab.pos_noun') },
      { id: 'adjective', label: i18n.t('editor_vocab.pos_adj') },
      { id: 'verb', label: i18n.t('editor_vocab.pos_verb') },
      { id: 'adverb', label: i18n.t('editor_vocab.pos_adv') }
    ];

    const allTargetCount = this.getAllTargetIds(['costume_states']).length;
    const vocabFilterLabel =
      this.vocabFilterTargets === null
        ? i18n.t('editor_ui.filter_targets_all')
        : i18n.t('editor_ui.filter_targets_count', { cur: this.vocabFilterTargets.size, total: allTargetCount });

    container.innerHTML = `
      <div class="editor-toolbar-row">
        <span>${i18n.t('editor_vocab.vocab_header')}</span>
        <span style="display:inline-flex; gap:6px; flex-wrap:wrap;">
          <button type="button" class="pixel-btn small danger btn-reset-tab-builtin" data-cat="vocab" data-label="${escapeAttr(i18n.t('editor_ui.tab_vocab'))}">${i18n.t('editor_ui.btn_reset_builtin')}</button>
          ${this.isDevMode() ? `<button id="btn-export-vocab" class="pixel-btn small primary">${i18n.t('collection_modal.btn_export_single')}</button>` : ''}
          <button type="button" id="btn-vocab-filter-targets" class="pixel-btn small secondary">${vocabFilterLabel}</button>
        </span>
      </div>
      <div style="margin-bottom:8px;">
        <input type="search" id="ed-vocab-search" class="pixel-input" value="${escapeAttr(this.vocabSearchQuery)}" placeholder="${escapeAttr(i18n.t('editor_vocab.vocab_search_ph'))}" style="width:100%;" />
      </div>
      <div id="vocab-list-host" class="vocab-editor-wrap"></div>
    `;

    const listHost = container.querySelector('#vocab-list-host');

    const saveWorkingVocab = () => {
      this.drafts.vocab = workingVocab;
      this.renderStickyToolbar();
    };

    const renderVocabList = () => {
      if (!listHost) return;
      const q = this.vocabSearchQuery.trim().toLowerCase();
      const filterSet = this.vocabFilterTargets;

      const posSectionsHtml = posDefs
        .map((pos) => {
          const rawList = workingVocab.entries[pos.id] || [];
          const filteredList = rawList
            .map((entry, idx) => ({ entry, idx }))
            .filter(({ entry }) => {
              if (filterSet !== null) {
                const ts = Array.isArray(entry.targets) ? entry.targets : [];
                if (!ts.some((t) => filterSet.has(t))) return false;
              }
              if (q && !String(entry.text || '').toLowerCase().includes(q)) return false;
              return true;
            });

          const secId = `sec_pos_${pos.id}`;
          const isOpen = this.expandedVocabSections.has(secId);
          const rowsHtml = filteredList
            .map(
              ({ entry, idx }) => `
              <div class="vocab-item-block" style="margin-bottom:2px;">
                <div class="vocab-slot-row" style="flex-wrap:wrap; gap:5px; padding:5px 6px; background:rgba(255,250,240,0.45); border:1px solid rgba(56,32,16,0.2);">
                  <input type="text" class="pixel-input vocab-entry-text" data-pos="${pos.id}" data-idx="${idx}" value="${escapeAttr(entry.text || '')}" placeholder="${escapeAttr(i18n.t('editor_vocab.vocab_text_ph'))}" style="flex:1; min-width:120px;" />
                  <button type="button" class="pixel-btn small secondary btn-vocab-conds" data-pos="${pos.id}" data-idx="${idx}">
                    ${i18n.t('editor_vocab.vocab_conds_btn', { count: (entry.conditions || []).length, val: escapeHtml(formatCondSummary(entry.conditions)) })}
                  </button>
                  <button type="button" class="pixel-btn small secondary btn-vocab-targets" data-pos="${pos.id}" data-idx="${idx}">
                    ${i18n.t('editor_vocab.vocab_targets_btn', { count: (entry.targets || []).length, val: escapeHtml(formatTargetSummary(entry.targets)) })}
                  </button>
                  <button type="button" class="pixel-btn small danger btn-del-row btn-vocab-entry-del" data-pos="${pos.id}" data-idx="${idx}">-</button>
                </div>
                <div style="display:flex; justify-content:center; margin-top:1px;">
                  <button type="button" class="pixel-btn small secondary btn-vocab-entry-add" data-pos="${pos.id}" data-after="${idx}" style="padding:0 14px; min-height:14px; height:15px; font-size:0.68rem; line-height:13px; border-width:1px;">+</button>
                </div>
              </div>`
            )
            .join('');
          const emptyHtml = `
            <div style="display:flex; align-items:center; gap:8px;">
              <span class="modal-hint">${rawList.length === 0 ? i18n.t('editor_vocab.vocab_empty') : i18n.t('editor_vocab.vocab_no_match')}</span>
              <button type="button" class="pixel-btn small secondary btn-vocab-entry-add" data-pos="${pos.id}" data-after="-1" style="padding:1px 8px; font-size:0.7rem;">+</button>
            </div>`;
          const countLabel =
            filteredList.length === rawList.length
              ? i18n.t('editor_vocab.count_entries', { count: rawList.length })
              : i18n.t('editor_vocab.count_filtered', { cur: filteredList.length, total: rawList.length });
          return `
            <details class="vocab-accordion" data-sec="${secId}" ${isOpen ? 'open' : ''}>
              <summary class="vocab-accordion-summary">
                <span>${pos.label} · ${countLabel}</span>
                <span>${isOpen ? '▾' : '▸'}</span>
              </summary>
              <div class="vocab-accordion-body">${rowsHtml || emptyHtml}</div>
            </details>`;
        })
        .join('');

      listHost.innerHTML = posSectionsHtml;

      listHost.querySelectorAll('.vocab-accordion').forEach((det) => {
        det.addEventListener('toggle', () => {
          const secId = /** @type {HTMLElement} */ (det).dataset.sec;
          if (/** @type {HTMLDetailsElement} */ (det).open) this.expandedVocabSections.add(secId);
          else this.expandedVocabSections.delete(secId);
        });
      });

      listHost.querySelectorAll('.vocab-entry-text').forEach((el) => {
        el.addEventListener('input', () => {
          const inp = /** @type {HTMLInputElement} */ (el);
          const pos = inp.dataset.pos;
          const idx = Number(inp.dataset.idx);
          if (workingVocab.entries[pos]?.[idx]) {
            workingVocab.entries[pos][idx].text = inp.value;
            saveWorkingVocab();
          }
        });
      });

      listHost.querySelectorAll('.btn-vocab-entry-add').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          soundFX.playClick();
          const b = /** @type {HTMLElement} */ (btn);
          const pos = b.dataset.pos;
          const after = Number(b.dataset.after ?? -1);
          const insertIdx = after >= 0 ? after + 1 : 0;
          this.expandedVocabSections.add(`sec_pos_${pos}`);
          workingVocab.entries[pos].splice(insertIdx, 0, { text: '', conditions: [], targets: [] });
          saveWorkingVocab();
          renderVocabList();
          const targetInput = listHost.querySelector(`.vocab-entry-text[data-pos="${pos}"][data-idx="${insertIdx}"]`);
          /** @type {HTMLElement | null} */ (targetInput)?.focus();
        });
      });

      listHost.querySelectorAll('.btn-vocab-entry-del').forEach((btn) => {
        btn.addEventListener('click', () => {
          soundFX.playCancel();
          const b = /** @type {HTMLElement} */ (btn);
          const pos = b.dataset.pos;
          const idx = Number(b.dataset.idx);
          workingVocab.entries[pos]?.splice(idx, 1);
          saveWorkingVocab();
          renderVocabList();
        });
      });

      listHost.querySelectorAll('.btn-vocab-conds').forEach((btn) => {
        btn.addEventListener('click', () => {
          soundFX.playClick();
          const b = /** @type {HTMLElement} */ (btn);
          const pos = b.dataset.pos;
          const idx = Number(b.dataset.idx);
          const entry = workingVocab.entries[pos]?.[idx];
          if (!entry) return;
          this.openVocabConditionModal(entry, () => {
            saveWorkingVocab();
            renderVocabList();
          });
        });
      });

      listHost.querySelectorAll('.btn-vocab-targets').forEach((btn) => {
        btn.addEventListener('click', () => {
          soundFX.playClick();
          const b = /** @type {HTMLElement} */ (btn);
          const pos = b.dataset.pos;
          const idx = Number(b.dataset.idx);
          const entry = workingVocab.entries[pos]?.[idx];
          if (!entry) return;
          this.openVocabTargetModal(entry, () => {
            saveWorkingVocab();
            renderVocabList();
          });
        });
      });
    };

    renderVocabList();

    container.querySelector('#ed-vocab-search')?.addEventListener('input', (e) => {
      this.vocabSearchQuery = /** @type {HTMLInputElement} */ (e.target).value;
      renderVocabList();
    });

    container.querySelector('#btn-vocab-filter-targets')?.addEventListener('click', () => {
      soundFX.playClick();
      this.openTargetFilterModal(i18n.t('editor_vocab.modal_filter_vocab_title'), this.vocabFilterTargets, (nextSet) => {
        this.vocabFilterTargets = nextSet;
        this.renderVocabTab(container);
      }, ['costume_states']);
    });

    container.querySelector('.btn-reset-tab-builtin')?.addEventListener('click', (ev) => {
      this.promptResetTabBuiltin(ev.currentTarget.dataset.cat, ev.currentTarget.dataset.label);
    });

    container.querySelector('#btn-export-vocab')?.addEventListener('click', () => {
      soundFX.playConfirm();
      const clean = gameData.stripInternalFields(this.sanitizeVocabSet(workingVocab));
      StorageManager.downloadJson('default_vocab_zh-TW.json', clean);
    });
  }

  getWorkingTemplates() {
    if (this.drafts.templates) {
      this._sharedWorkingTemplates = this.drafts.templates;
      if (!Array.isArray(this._sharedWorkingTemplates.templates)) {
        this._sharedWorkingTemplates.templates = [];
      }
      return this._sharedWorkingTemplates;
    }
    if (!this._sharedWorkingTemplates) {
      this._sharedWorkingTemplates = JSON.parse(JSON.stringify(gameData.templates));
      if (!Array.isArray(this._sharedWorkingTemplates.templates)) {
        this._sharedWorkingTemplates.templates = [];
      }
    }
    return this._sharedWorkingTemplates;
  }

  commitWorkingTemplates(workingTemplates) {
    this._sharedWorkingTemplates = workingTemplates;
    this.drafts.templates = workingTemplates;
    this.renderStickyToolbar();
  }

  renderTemplateSlotEditorHtml({
    tplText = '',
    textareaClass = 'tpl-text',
    idx,
    headerHtml = '',
    disabled = false,
    placeholder = i18n.t('editor_action.placeholder_tpl')
  }) {
    return `
      <div class="vocab-template-slot" data-tplidx="${idx}" style="padding:7px; border:1px solid rgba(56,32,16,0.25); background:rgba(255,250,240,0.45);">
        ${headerHtml}
        <div class="vocab-slot-row">
          <div class="tpl-hl-wrap"><div class="tpl-hl-backdrop" aria-hidden="true">${highlightTemplateTags(tplText)}</div><textarea class="pixel-textarea template-textarea ${textareaClass}" data-idx="${idx}" placeholder="${escapeAttr(placeholder)}" ${disabled ? 'disabled' : ''}>${escapeHtml(tplText)}</textarea></div>
        </div>
        <div class="vocab-picker-host"></div>
      </div>`;
  }

  attachTemplateTagPicker(scopeEl, ta, pickerCatalog, onUpdateVal) {
    if (!scopeEl || !ta) return;
    ta.addEventListener('focus', () => {
      if (ta.disabled) return;
      scopeEl.querySelectorAll('.vocab-picker-host').forEach((h) => (h.innerHTML = ''));
      const slotWrapper = ta.closest('.vocab-template-slot');
      const host = slotWrapper?.querySelector('.vocab-picker-host');
      if (!host) return;
      const catOptions = pickerCatalog
        .map((c) => `<option value="${c.catId}" ${c.catId === this.pickerCategory ? 'selected' : ''}>${c.catLabel}</option>`)
        .join('');
      const buildTokenOptions = (catId) => {
        const cat = pickerCatalog.find((c) => c.catId === catId) || pickerCatalog[0];
        return cat.tokens.map((t) => `<option value="${escapeAttr(t.tag)}" ${t.tag === this.pickerToken ? 'selected' : ''}>${escapeHtml(t.label)}</option>`).join('');
      };
      host.innerHTML = `
        <div class="vocab-picker-bar">
          <div class="vocab-picker-title">${i18n.t('editor_vocab.picker_insert_label')}</div>
          <div class="vocab-picker-controls">
            <select class="pixel-select picker-cat-select">${catOptions}</select>
            <select class="pixel-select picker-token-select">${buildTokenOptions(this.pickerCategory)}</select>
            <button type="button" class="pixel-btn small primary btn-insert-vocab-tag">${i18n.t('editor_vocab.picker_insert_btn')}</button>
          </div>
        </div>`;
      const catSel = host.querySelector('.picker-cat-select');
      const tokSel = host.querySelector('.picker-token-select');
      catSel?.addEventListener('change', () => {
        this.pickerCategory = /** @type {HTMLSelectElement} */ (catSel).value;
        if (tokSel) {
          tokSel.innerHTML = buildTokenOptions(this.pickerCategory);
          this.pickerToken = /** @type {HTMLSelectElement} */ (tokSel).value;
        }
      });
      tokSel?.addEventListener('change', () => {
        this.pickerToken = /** @type {HTMLSelectElement} */ (tokSel).value;
      });
      host.querySelector('.btn-insert-vocab-tag')?.addEventListener('click', () => {
        const tag = /** @type {HTMLSelectElement | null} */ (tokSel)?.value;
        if (!tag) return;
        const start = ta.selectionStart ?? ta.value.length;
        const end = ta.selectionEnd ?? ta.value.length;
        ta.value = `${ta.value.slice(0, start)}${tag}${ta.value.slice(end)}`;
        ta.focus();
        ta.setSelectionRange(start + tag.length, start + tag.length);
        onUpdateVal(ta.value);
        soundFX.playClick();
      });
    });
  }

  renderTemplatesTab(container) {
    const workingTemplates = this.getWorkingTemplates();
    const pickerCatalog = this.getVocabPickerCatalog();

    const saveWorkingTemplates = () => {
      this.commitWorkingTemplates(workingTemplates);
    };

    const resolveTplType = (tpl) => {
      if (tpl?.type === 'observe' || tpl?.type === 'behavior') return tpl.type;
      const kws = Array.isArray(tpl?.keywords) ? tpl.keywords : [];
      return kws.includes('行為') ? 'behavior' : 'observe';
    };

    const allCatalogTags = pickerCatalog.flatMap((c) => c.tokens.map((t) => t.tag));
    const tplFilterLabel =
      this.templateFilterTags === null
        ? i18n.t('editor_vocab.tpl_filter_all')
        : i18n.t('editor_vocab.tpl_filter_count', { cur: this.templateFilterTags.size, total: allCatalogTags.length });

    container.innerHTML = `
      <div class="editor-toolbar-row">
        <span>${i18n.t('editor_vocab.tpl_header')}</span>
        <span style="display:inline-flex; gap:6px; flex-wrap:wrap;">
          <button type="button" class="pixel-btn small danger btn-reset-tab-builtin" data-cat="templates" data-label="${escapeAttr(i18n.t('editor_ui.tab_templates'))}">${i18n.t('editor_ui.btn_reset_builtin')}</button>
          ${this.isDevMode() ? `<button id="btn-export-templates" class="pixel-btn small primary">${i18n.t('collection_modal.btn_export_single')}</button>` : ''}
          <button type="button" id="btn-tpl-filter-tags" class="pixel-btn small secondary">${tplFilterLabel}</button>
        </span>
      </div>
      <div style="margin-bottom:8px;">
        <input type="search" id="ed-tpl-search" class="pixel-input" value="${escapeAttr(this.templateSearchQuery)}" placeholder="${escapeAttr(i18n.t('editor_vocab.tpl_search_ph'))}" style="width:100%;" />
      </div>
      <div id="tpl-list-host" class="vocab-editor-wrap"></div>
    `;

    const listHost = container.querySelector('#tpl-list-host');

    const renderTemplatesList = () => {
      if (!listHost) return;
      const q = this.templateSearchQuery.trim().toLowerCase();
      const filterSet = this.templateFilterTags;

      const buildGroupSection = (groupKey, secId, title, defaultType) => {
        const groupAll = workingTemplates.templates
          .map((tpl, idx) => ({ tpl, idx }))
          .filter(({ tpl }) => resolveTplType(tpl) === groupKey);

        const itemsWithIdx = groupAll.filter(({ tpl }) => {
          if (filterSet !== null) {
            const textStr = String(tpl.text || '');
            let matched = false;
            for (const tag of filterSet) {
              if (textStr.includes(tag)) {
                matched = true;
                break;
              }
            }
            if (!matched) return false;
          }
          if (q && !String(tpl.text || '').toLowerCase().includes(q)) return false;
          return true;
        });

        const isOpen = this.expandedVocabSections.has(secId) || itemsWithIdx.length > 0;
        const rowsHtml = itemsWithIdx
          .map(({ tpl, idx }) => {
            const tplId = tpl.id || `tpl_${idx + 1}`;
            const headerHtml = `
                <div style="display:flex; gap:6px; align-items:center; margin-bottom:5px; flex-wrap:wrap;">
                  <span class="codex-badge" style="margin-right:auto;"><code>${escapeHtml(tplId)}</code></span>
                  <button type="button" class="pixel-btn small secondary btn-tpl-preview" data-idx="${idx}">💬</button>
                  <button type="button" class="pixel-btn small danger btn-tpl-del" data-idx="${idx}">-</button>
                </div>`;
            return `
            <div class="vocab-item-block" style="margin-bottom:3px;">
              ${this.renderTemplateSlotEditorHtml({
              tplText: tpl.text || '',
              textareaClass: 'tpl-text',
              idx,
              headerHtml
            })}
              <div style="display:flex; justify-content:center; margin-top:1px;">
                <button type="button" class="pixel-btn small secondary btn-tpl-add-group" data-group="${defaultType}" data-sec="${secId}" data-after="${idx}" style="padding:0 14px; min-height:14px; height:15px; font-size:0.68rem; line-height:13px; border-width:1px;">+</button>
              </div>
            </div>`;
          })
          .join('');

        const emptyTplHtml = `
          <div style="display:flex; align-items:center; gap:8px;">
            <span class="modal-hint">${groupAll.length === 0 ? i18n.t('editor_vocab.tpl_empty') : i18n.t('editor_vocab.tpl_no_match')}</span>
            <button type="button" class="pixel-btn small secondary btn-tpl-add-group" data-group="${defaultType}" data-sec="${secId}" data-after="-1" style="padding:1px 8px; font-size:0.7rem;">+</button>
          </div>`;

        const countLabel =
          itemsWithIdx.length === groupAll.length
            ? `${groupAll.length}`
            : `${itemsWithIdx.length} / ${groupAll.length}`;

        return `
          <details class="vocab-accordion" data-sec="${secId}" ${isOpen ? 'open' : ''}>
            <summary class="vocab-accordion-summary">
              <span>${title} (${countLabel})</span>
              <span>${isOpen ? '▾' : '▸'}</span>
            </summary>
            <div class="vocab-accordion-body">${rowsHtml || emptyTplHtml}</div>
          </details>`;
      };

      const obsSecHtml = buildGroupSection('observe', 'sec_tpl_observe_group', i18n.t('editor_vocab.tpl_group_observe'), 'observe');
      const actSecHtml = buildGroupSection('behavior', 'sec_tpl_behavior_group', i18n.t('editor_vocab.tpl_group_behavior'), 'behavior');
      listHost.innerHTML = `${obsSecHtml}${actSecHtml}`;

      listHost.querySelectorAll('.vocab-accordion').forEach((det) => {
        det.addEventListener('toggle', () => {
          const secId = /** @type {HTMLElement} */ (det).dataset.sec;
          if (/** @type {HTMLDetailsElement} */ (det).open) this.expandedVocabSections.add(secId);
          else this.expandedVocabSections.delete(secId);
        });
      });

      listHost.querySelectorAll('.tpl-text').forEach((ta) => {
        const idx = Number(/** @type {HTMLElement} */(ta).dataset.idx);
        const upd = (v) => {
          workingTemplates.templates[idx].text = v;
          saveWorkingTemplates();
        };
        ta.addEventListener('input', () => upd(/** @type {HTMLTextAreaElement} */(ta).value));
        this.attachTemplateTagPicker(listHost, ta, pickerCatalog, upd);
      });

      listHost.querySelectorAll('.btn-tpl-add-group').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          soundFX.playClick();
          const b = /** @type {HTMLElement} */ (btn);
          this.expandedVocabSections.add(b.dataset.sec);
          const after = Number(b.dataset.after ?? -1);
          const insertIdx = after >= 0 ? after + 1 : workingTemplates.templates.length;
          const tType = b.dataset.group === 'behavior' ? 'behavior' : 'observe';
          const newId = `tpl_${tType === 'behavior' ? 'beh' : 'obs'}_${Date.now().toString(36)}_${Math.floor(Math.random() * 100)}`;
          workingTemplates.templates.splice(insertIdx, 0, {
            id: newId,
            type: tType,
            text: ''
          });
          saveWorkingTemplates();
          renderTemplatesList();
          const nextTa = listHost.querySelector(`.tpl-text[data-idx="${insertIdx}"]`);
          /** @type {HTMLElement | null} */ (nextTa)?.focus();
        });
      });

      listHost.querySelectorAll('.btn-tpl-preview').forEach((btn) => {
        btn.addEventListener('click', () => {
          soundFX.playClick();
          const tpl = workingTemplates.templates[Number(/** @type {HTMLElement} */(btn).dataset.idx)];
          if (!tpl) return;
          this.openTemplatePreviewModal(tpl);
        });
      });

      listHost.querySelectorAll('.btn-tpl-del').forEach((btn) => {
        btn.addEventListener('click', () => {
          soundFX.playCancel();
          workingTemplates.templates.splice(Number(/** @type {HTMLElement} */(btn).dataset.idx), 1);
          saveWorkingTemplates();
          renderTemplatesList();
        });
      });
    };

    renderTemplatesList();

    container.querySelector('#ed-tpl-search')?.addEventListener('input', (e) => {
      this.templateSearchQuery = /** @type {HTMLInputElement} */ (e.target).value;
      renderTemplatesList();
    });

    container.querySelector('#btn-tpl-filter-tags')?.addEventListener('click', () => {
      soundFX.playClick();
      this.openTemplateTagFilterModal(pickerCatalog, this.templateFilterTags, (nextSet) => {
        this.templateFilterTags = nextSet;
        this.renderTemplatesTab(container);
      });
    });

    container.querySelector('.btn-reset-tab-builtin')?.addEventListener('click', (ev) => {
      this.promptResetTabBuiltin(ev.currentTarget.dataset.cat, ev.currentTarget.dataset.label);
    });

    container.querySelector('#btn-export-templates')?.addEventListener('click', () => {
      soundFX.playConfirm();
      const clean = gameData.stripInternalFields(this.sanitizeTemplateSet(workingTemplates));
      StorageManager.downloadJson('default_templates_zh-TW.json', clean);
    });
  }

  insertOrderId(dataKey, baseMap, newId, insertAfterId) {
    const currentOrder = Array.isArray(this.drafts.order[dataKey])
      ? [...this.drafts.order[dataKey]]
      : Array.from(baseMap.keys());
    if (insertAfterId && currentOrder.includes(insertAfterId)) {
      const idx = currentOrder.indexOf(insertAfterId);
      currentOrder.splice(idx + 1, 0, newId);
    } else {
      currentOrder.push(newId);
    }
    this.drafts.order[dataKey] = currentOrder;
  }

  createNewDraftEntry(insertAfterId = null, presetItemType = 'costume', presetActionCat = 'daily') {
    const suffix = Math.floor(100 + Math.random() * 900);
    if (this.activeTab === 'chars') {
      const id = `char_custom_${suffix}`;
      const newChar = {
        id,
        name: this.makeLocalized(i18n.t('editor_vocab.new_char_name')),
        title: this.makeLocalized(i18n.t('editor_vocab.new_char_title')),
        bio: this.makeLocalized(i18n.t('editor_vocab.new_char_bio')),
        initialStats: {
          age: 18,
          heightCm: 160,
          weightKg: 48,
          skinTone: 1,
          hairColor: '#3b2e2a',
          eyeColor: '#5c4033',
          lipColor: '#e08588',
          hymen: 1.0,
          breastSize: 1,
          nippleAppearance: 1,
          labiaAppearance: 0,
          vaginaState: 0,
          personality: [0.0, 0.0],
          lifestyle: [0.0, 0.0],
          libido: [0.0, 0.0],
          traitSeed: Math.floor(Math.random() * 900000) + 10000,
          usedActions: [],
          ownedItems: [
            ['item_cloth_elena_maid_top', 1.0],
            ['item_cloth_elena_maid_skirt', 1.0],
            ['item_cloth_elena_bra', 1.0],
            ['item_cloth_elena_panties', 1.0]
          ],
          outfits: [
            {
              items: [
                'item_cloth_elena_maid_top',
                'item_cloth_elena_maid_skirt',
                'item_cloth_elena_bra',
                'item_cloth_elena_panties'
              ],
              phaseWeights: [1.0, 1.0, 1.0, 1.0, 1.0, 1.0]
            }
          ],
          dominanceLevel: 1,
          actionLevel: 1,
          awareness: 0
        },
        _source: 'local'
      };
      const baseChars = this.getMergedMap(gameData.characters, this.drafts.characters, this.drafts.deleted.characters, this.drafts.order.characters);
      this.insertOrderId('characters', baseChars, id, insertAfterId);
      this.drafts.characters.set(id, newChar);
      this.editingId = id;
    } else if (this.activeTab === 'scenes') {
      const id = `scene_custom_${suffix}`;
      const newScene = {
        id,
        name: this.makeLocalized(i18n.t('editor_vocab.new_scene_name')),
        description: this.makeLocalized(i18n.t('editor_vocab.new_scene_desc')),
        ambientColor: '#d9b98b',
        maxCharacters: 3,
        connectedScenes: ['scene_hall'],
        hotspots: [],
        _source: 'local'
      };
      const baseScenes = this.getMergedMap(gameData.scenes, this.drafts.scenes, this.drafts.deleted.scenes, this.drafts.order.scenes);
      this.insertOrderId('scenes', baseScenes, id, insertAfterId);
      this.drafts.scenes.set(id, newScene);
      this.editingId = id;
    } else if (this.activeTab === 'actions') {
      const id = `act_custom_${suffix}`;
      const actType = normalizeActionCategory(presetActionCat);
      const newAct = {
        id,
        name: this.makeLocalized(i18n.t('editor_vocab.new_act_name')),
        description: this.makeLocalized(i18n.t('editor_vocab.new_act_desc')),
        actionType: actType,
        level: 1,
        bodyParts: { vagina: [2, 1] },
        unlockCondition: { type: 'default' },
        _source: 'local'
      };
      this.expandedVocabSections.add(`sec_act_${actType}`);
      const baseActs = this.getMergedMap(gameData.actionCards, this.drafts.actionCards, this.drafts.deleted.actionCards, this.drafts.order.actionCards);
      this.insertOrderId('actionCards', baseActs, id, insertAfterId);
      this.drafts.actionCards.set(id, newAct);
      this.editingId = id;
    } else {
      const id = `item_custom_${suffix}`;
      const isCostume = presetItemType === 'costume';
      const newItem = isCostume
        ? {
          id,
          name: this.makeLocalized(i18n.t('editor_vocab.new_item_name')),
          description: this.makeLocalized(i18n.t('editor_vocab.new_costume_desc')),
          itemType: 'costume',
          equipSlot: 'top',
          garmentStyle: 'button_front',
          unlockCondition: { type: 'default' },
          _source: 'local'
        }
        : {
          id,
          name: this.makeLocalized(i18n.t('editor_vocab.new_item_name')),
          description: this.makeLocalized(i18n.t('editor_vocab.new_item_desc')),
          itemType: presetItemType === 'toy' ? 'toy' : 'decor',
          unlockCondition: { type: 'default' },
          _source: 'local'
        };
      this.expandedVocabSections.add(`sec_item_${newItem.itemType}`);
      const baseItems = this.getMergedMap(gameData.itemCards, this.drafts.itemCards, this.drafts.deleted.itemCards, this.drafts.order.itemCards);
      this.insertOrderId('itemCards', baseItems, id, insertAfterId);
      this.drafts.itemCards.set(id, newItem);
      this.editingId = id;
    }
    this.render();
  }

  renderSingleItemEditor(container, id) {
    if (this.activeTab === 'chars') {
      this.renderCharEditor(container, id);
    } else if (this.activeTab === 'scenes') {
      this.renderSceneEditor(container, id);
    } else if (this.activeTab === 'actions') {
      this.renderActionEditor(container, id);
    } else {
      this.renderItemEditor(container, id);
    }
  }

  exportMergedCategoryJson(tabKey) {
    const isActions = tabKey === 'actions';
    const merged = isActions
      ? this.getMergedMap(
        gameData.actionCards,
        this.drafts.actionCards,
        this.drafts.deleted.actionCards,
        this.drafts.order.actionCards
      )
      : this.getMergedMap(
        gameData.itemCards,
        this.drafts.itemCards,
        this.drafts.deleted.itemCards,
        this.drafts.order.itemCards
      );
    const arr = Array.from(merged.values()).map((entry) => {
      const clean = gameData.stripInternalFields(entry);
      return isActions ? normalizeActionCard(clean) : clean;
    });
    StorageManager.downloadJson(isActions ? 'actions.json' : 'items.json', arr);
  }

  makeLocalized(text, existing) {
    const lang = i18n.currentLang || 'zh-TW';
    if (existing && typeof existing === 'object') {
      return { ...existing, [lang]: text };
    }
    return { 'zh-TW': '', 'ja-JP': '', 'en-US': '', [lang]: text };
  }

  getEditableClone(id, baseMap, draftMap) {
    if (draftMap.has(id)) {
      return draftMap.get(id);
    }
    const orig = baseMap.get(id);
    if (!orig) return null;
    return JSON.parse(JSON.stringify(orig));
  }

  renderCharEditor(container, id) {
    const char = this.getEditableClone(id, gameData.characters, this.drafts.characters);
    if (!char) {
      this.editingId = null;
      this.render();
      return;
    }

    const st = char.initialStats;
    st.breastSize = Math.max(0, Math.min(4, Math.round(Number(st.breastSize ?? 1))));
    st.nippleAppearance = Math.max(-1, Math.min(3, Math.round(Number(st.nippleAppearance ?? 1))));
    st.labiaAppearance = Math.max(0, Math.min(3, Math.round(Number(st.labiaAppearance ?? 0))));
    st.vaginaState = Math.max(0, Math.min(4, Math.round(Number(st.vaginaState ?? 0))));

    const devUnlocked = Boolean(this.isDevOptionsEnabled?.());
    const roAttr = 'disabled';

    const clampVec = (vec) =>
      Array.isArray(vec) && vec.length >= 2
        ? [clamp(Number(vec[0] ?? 0), -1, 1), clamp(Number(vec[1] ?? 0), -1, 1)]
        : [0, 0];
    st.personality = clampVec(st.personality);
    st.lifestyle = clampVec(st.lifestyle);
    st.libido = clampVec(st.libido);
    if (typeof st.traitSeed !== 'number' || Number.isNaN(st.traitSeed)) {
      st.traitSeed = 1337;
    }

    const fieldMetaMap = new Map(gameData.getConditionFieldMeta().map((m) => [m.field, m]));
    const getStageSwatchColor = (field, val) => {
      if (field === 'skinTone') return gameData.getSkinTonePalette(val).base;
      if (field === 'labiaAppearance') return gameData.getLabiaPalette(val).base;
      return '';
    };
    const buildStageSlider = (field, labelText, domId, min, max, curVal) => {
      const meta = fieldMetaMap.get(field);
      const curLabel = meta?.options?.find((o) => Number(o.value) === Number(curVal))?.label || curVal;
      const swatchColor = getStageSwatchColor(field, curVal);
      const swatchHtml = swatchColor
        ? `<span id="swatch-${domId}" class="stage-color-swatch" style="background:${swatchColor};"></span>`
        : '';
      return `
        <div class="editor-field">
          <label>${labelText} - <span id="lbl-${domId}-preview">${curLabel}</span>${swatchHtml}</label>
          <input type="range" min="${min}" max="${max}" step="1" id="${domId}" class="pixel-range" value="${curVal}" />
        </div>`;
    };

    const actionsMap = this.getMergedMap(gameData.actionCards, this.drafts.actionCards);
    const itemsMap = this.getMergedMap(gameData.itemCards, this.drafts.itemCards);

    const buildActionDropdownOptions = (currentId) => {
      const hasCurrent = Boolean(currentId) && actionsMap.has(currentId);
      const fallbackOpt =
        currentId && !hasCurrent
          ? `<option value="${escapeAttr(currentId)}" selected>${i18n.t('editor_char.opt_undefined_action', { id: escapeHtml(currentId) })}</option>`
          : '';
      const opts = Array.from(actionsMap.values())
        .map(
          (a) =>
            `<option value="${a.id}" ${a.id === currentId ? 'selected' : ''}>${i18n.resolve(a.name)} (${a.id})</option>`
        )
        .join('');
      return `<option value="">${i18n.t('editor_char.opt_select_action')}</option>${fallbackOpt}${opts}`;
    };

    const buildItemDropdownOptions = (currentId) => {
      const hasCurrent = Boolean(currentId) && itemsMap.has(currentId) && itemsMap.get(currentId)?.itemType !== 'decor';
      const fallbackOpt =
        currentId && !hasCurrent
          ? `<option value="${escapeAttr(currentId)}" selected>${i18n.t('editor_char.opt_undefined_item', { id: escapeHtml(currentId) })}</option>`
          : '';
      const opts = Array.from(itemsMap.values())
        .filter((it) => it.itemType !== 'decor')
        .map(
          (it) =>
            `<option value="${it.id}" ${it.id === currentId ? 'selected' : ''}>${i18n.resolve(it.name)} (${it.id})</option>`
        )
        .join('');
      return `<option value="">${i18n.t('editor_char.opt_select_item')}</option>${fallbackOpt}${opts}`;
    };

    const resolveEditorSlotDefault = (slot) => {
      const outfit0 = Array.isArray(st.outfits?.[0]?.items) ? st.outfits[0].items : [];
      for (const iid of outfit0) {
        const it = itemsMap.get(iid);
        if (it?.itemType === 'costume' && it.equipSlot === slot) return iid;
      }
      for (const tuple of st.ownedItems || []) {
        const iid = Array.isArray(tuple) ? tuple[0] : '';
        const it = iid ? itemsMap.get(iid) : null;
        if (it?.itemType === 'costume' && it.equipSlot === slot) return iid;
      }
      for (const it of itemsMap.values()) {
        if (it?.itemType === 'costume' && it.equipSlot === slot) return it.id;
      }
      return null;
    };

    const getEditorEquipped = () => {
      if (st.equippedCostumes && typeof st.equippedCostumes === 'object') {
        return {
          top: st.equippedCostumes.top ?? null,
          bottom: st.equippedCostumes.bottom ?? null,
          bra: st.equippedCostumes.bra ?? null,
          panties: st.equippedCostumes.panties ?? null
        };
      }
      return {
        top: resolveEditorSlotDefault('top'),
        bottom: resolveEditorSlotDefault('bottom'),
        bra: resolveEditorSlotDefault('bra'),
        panties: resolveEditorSlotDefault('panties')
      };
    };

    const curEdEquipped = getEditorEquipped();
    const costumeSlotsMeta = [
      { slot: 'top', label: i18n.t('dev_tools.slot_top') },
      { slot: 'bra', label: i18n.t('dev_tools.slot_bra') },
      { slot: 'bottom', label: i18n.t('dev_tools.slot_bottom') },
      { slot: 'panties', label: i18n.t('dev_tools.slot_panties') }
    ];
    const editorCostumeBtnsHtml = costumeSlotsMeta
      .map(({ slot, label }) => {
        const worn = Boolean(curEdEquipped[slot]);
        const stateStr = worn ? i18n.t('dev_tools.costume_worn') : i18n.t('dev_tools.costume_unworn');
        return `<button type="button" class="pixel-btn small ${worn ? 'primary' : 'secondary'} btn-ed-char-costume" data-slot="${slot}">${i18n.t('dev_tools.costume_status', { slot: label, state: stateStr })}</button>`;
      })
      .join('');

    const outingMult = computeOutingWearMultiplier(curEdEquipped, st.personality, st.libido);
    const rawEw = deriveEventWeightsFromQuadrants(st);
    const eventWeightRows = ALL_EVENTS.map((eid) => {
      const arr = Array.isArray(rawEw[eid]) && rawEw[eid].length === 6 ? rawEw[eid] : [1, 1, 1, 1, 1, 1];
      const mult = eid === 'outing' ? outingMult : 1;
      const cells = [0, 1, 2, 3, 4, 5]
        .map(
          (pIdx) => {
            const val = Number(Math.min(10, (arr[pIdx] ?? 1) * mult).toFixed(2));
            return `<td><input type="number" step="0.1" min="0" max="10" class="pixel-input event-pw" data-event="${eid}" data-p="${pIdx}" value="${val}" style="width:56px;" ${roAttr} /></td>`;
          }
        )
        .join('');
      return `
      <tr>
        <td><strong>${i18n.getEventName(eid)}</strong> <small>(${eid})</small></td>
        ${cells}
      </tr>`;
    }).join('');

    st.usedActions = (st.usedActions || []).map((row) => normalizeUsedActionTuple(row, actionsMap)).filter((row) => Boolean(row[0]));
    this.deriveStatsFromQuadrants(st);
    const derivedBodyParts = deriveBodyPartsFromActions(st, actionsMap);
    const bodyPartRows = derivedBodyParts
      .map(([bpId, weight, sens], idx) => `
      <tr>
        <td><strong>${i18n.getBodyPartName(bpId)}</strong> <small>(${bpId})</small></td>
        <td><input type="number" step="0.1" min="0" max="10" class="bp-weight" data-idx="${idx}" value="${weight}" ${roAttr} /></td>
        <td><input type="number" step="0.1" min="0" max="10" class="bp-sens" data-idx="${idx}" value="${sens}" ${roAttr} /></td>
      </tr>`)
      .join('');
    const { awarenessRate: derivedAwarenessRate, acceptance: derivedAcceptance } = deriveAcceptanceAndRateFromQuadrants(st);
    const usedRows = (st.usedActions || [])
      .map(([actId, useCount, interveneCount, orgasmCount, cumCount], idx) => {
        const actDef = actionsMap.get(actId);
        const cat = normalizeActionCategory(actDef?.actionType || actDef?.category);
        const showOrgasm = cat === 'lewd' || cat === 'mystic';
        const showCum = cat === 'mystic';
        const secondRowHtml = showOrgasm
          ? `
        <div class="tuple-row" style="margin-top:4px; gap:6px; flex-wrap:wrap;">
          <span style="font-size:0.78rem; font-weight:700;">${i18n.t('editor_char.lbl_orgasm')}</span>
          <input type="number" step="1" min="0" class="pixel-input used-o" data-idx="${idx}" value="${orgasmCount}" style="width:68px;" />
          <span style="font-size:0.78rem; font-weight:700;">${i18n.t('editor_char.lbl_times')}</span>
          ${showCum
            ? `<span style="font-size:0.78rem; font-weight:700; margin-left:6px;">${i18n.t('editor_char.lbl_creampie')}</span>
                 <input type="number" step="1" min="0" class="pixel-input used-cum" data-idx="${idx}" value="${cumCount}" style="width:68px;" />
                 <span style="font-size:0.78rem; font-weight:700;">${i18n.t('editor_char.lbl_times')}</span>`
            : ''
          }
        </div>`
          : '';
        return `
      <div class="tuple-card-row">
        <div class="tuple-row" style="gap:6px; flex-wrap:wrap;">
          <select class="pixel-select used-select" data-idx="${idx}" style="flex:1; min-width:140px;">
            ${buildActionDropdownOptions(actId)}
          </select>
          <span style="font-size:0.78rem; font-weight:700;">${i18n.t('editor_char.lbl_use')}</span>
          <input type="number" step="1" min="0" class="pixel-input used-c" data-idx="${idx}" value="${useCount}" style="width:64px;" />
          <span style="font-size:0.78rem; font-weight:700;">${i18n.t('editor_char.lbl_times')}</span>
          <span style="font-size:0.78rem; font-weight:700;">${i18n.t('editor_char.lbl_intervene')}</span>
          <input type="number" step="1" min="0" class="pixel-input used-i" data-idx="${idx}" value="${interveneCount}" style="width:64px;" />
          <span style="font-size:0.78rem; font-weight:700;">${i18n.t('editor_char.lbl_times')}</span>
          <button type="button" class="pixel-btn small danger btn-del-row btn-del-used" data-idx="${idx}">×</button>
        </div>
        ${secondRowHtml}
      </div>`;
      })
      .join('');

    const ownedRows = (st.ownedItems || [])
      .map((tuple, idx) => {
        const itemId = tuple[0];
        const weight = tuple.length >= 3 ? tuple[2] : tuple[1];
        const itemDef = itemsMap.get(itemId);
        const isCostume = itemDef?.itemType === 'costume';
        const weightCtrlHtml = isCostume
          ? `<div class="modal-hint" style="margin-top:4px; font-size:0.75rem;">${i18n.t('editor_char.outfit_weight_hint')}</div>`
          : `<div class="editor-field" style="margin-top:4px;">
              <label>${i18n.t('editor_char.label_weight_val', { val: `<span class="owned-w-val" data-idx="${idx}">${Number(weight ?? 1).toFixed(1)}</span>` })}</label>
              <input type="range" step="0.1" min="0" max="10" class="pixel-range owned-w" data-idx="${idx}" value="${weight ?? 1.0}" />
            </div>`;
        return `
      <div class="tuple-card-row">
        <div class="tuple-row">
          <select class="pixel-select owned-select" data-idx="${idx}" style="flex:1;">
            ${buildItemDropdownOptions(itemId)}
          </select>
          <button type="button" class="pixel-btn small danger btn-del-row btn-del-owned" data-idx="${idx}">×</button>
        </div>
        ${weightCtrlHtml}
      </div>`;
      })
      .join('');

    if (!Array.isArray(st.outfits) || st.outfits.length === 0) {
      st.outfits = [{ items: [], phaseWeights: [1.0, 1.0, 1.0, 1.0, 1.0, 1.0] }];
    } else if (st.outfits.length > 4) {
      st.outfits = st.outfits.slice(0, 4);
    }

    const outfitRows = st.outfits
      .map((outfit, idx) => {
        const outfitItemNames = (outfit.items || [])
          .map((iid) => {
            const def = itemsMap.get(iid);
            return def ? i18n.resolve(def.name) : iid;
          })
          .join('、');
        const removeSpan =
          idx > 0
            ? `<span class="btn-del-outfit" data-idx="${idx}" style="margin-left:8px; padding:0 4px; font-weight:bold; color:#b84a39; cursor:pointer;">×</span>`
            : '';
        const opw =
          Array.isArray(outfit.phaseWeights) && outfit.phaseWeights.length === 6
            ? outfit.phaseWeights
            : [1.0, 1.0, 1.0, 1.0, 1.0, 1.0];
        const outfitPwInputs = [1, 2, 3, 4, 5, 6]
          .map(
            (p, pIdx) => `
          <div class="phase-weight-cell">
            <span>P${p} ${i18n.t(`phases.${p}`)} - <em class="outfit-pw-val" data-outfit="${idx}" data-p="${pIdx}" style="font-style:normal;">${Number(opw[pIdx] ?? 1).toFixed(1)}</em></span>
            <input type="range" step="0.1" min="0" max="10" class="pixel-range outfit-pw" data-outfit="${idx}" data-p="${pIdx}" value="${opw[pIdx]}" />
          </div>`
          )
          .join('');
        return `
      <div class="tuple-card-row">
        <div class="tuple-row" style="align-items:center;">
          <button type="button" class="pixel-btn small secondary btn-edit-outfit" data-idx="${idx}" style="flex:1; display:inline-flex; justify-content:space-between; align-items:center;">
            <span>${i18n.t('editor_char.btn_edit_outfit', { num: idx + 1, count: (outfit.items || []).length })}</span>
            ${removeSpan}
          </button>
        </div>
        ${outfitItemNames
            ? `<div class="modal-hint" style="margin-top:3px; font-size:0.75rem;">${escapeHtml(outfitItemNames)}</div>`
            : `<div class="modal-hint" style="margin-top:3px; font-size:0.75rem;">${i18n.t('editor_char.outfit_empty_hint')}</div>`
          }
        <div class="phase-weight-grid cols-2" style="margin-top:6px;">${outfitPwInputs}</div>
      </div>`;
      })
      .join('');

    const [px, py] = st.personality;
    const [lx, ly] = st.lifestyle;
    const [bx, by] = st.libido;
    const toPct = (v) => ({ left: ((v[0] + 1) / 2) * 100, top: ((1 - v[1]) / 2) * 100 });
    const pPos = toPct([px, py]);
    const lPos = toPct([lx, ly]);
    const bPos = toPct([bx, by]);

    container.innerHTML = `
      <div class="editor-header-bar">
        <button id="btn-editor-back" class="pixel-btn small secondary">${i18n.t('collection_modal.btn_back_list')}</button>
        ${this.isDevMode() ? `<button id="btn-editor-export" class="pixel-btn small primary">${i18n.t('collection_modal.btn_export_single')}</button>` : ''}
      </div>

      <div class="editor-form">
        <div class="editor-section">
          <div class="editor-section-title">${i18n.t('editor_char.sec_profile')}</div>
          <div class="editor-field">
            <label>${i18n.t('editor_char.label_char_id')}</label>
            <input type="text" id="ed-char-id" class="pixel-input" value="${char.id}" />
          </div>
          <div class="editor-grid-2">
            <div class="editor-field">
              <label>${i18n.t('editor_char.label_char_name')}</label>
              <input type="text" id="ed-char-name" class="pixel-input" value="${i18n.resolve(char.name)}" />
            </div>
            <div class="editor-field">
              <label>${i18n.t('editor_char.label_char_age', { age: `<span id="lbl-ed-char-age-preview">${StorageManager.formatDisplayAge(st.age ?? 16)}</span>` })}</label>
              <input type="range" min="8" max="28" step="1" id="ed-char-age" class="pixel-range" value="${st.age ?? 16}" />
            </div>
          </div>
          <div class="editor-field">
            <label>${i18n.t('editor_char.label_char_title')}</label>
            <input type="text" id="ed-char-title" class="pixel-input" value="${i18n.resolve(char.title)}" />
          </div>
          <div class="editor-field">
            <label>${i18n.t('editor_char.label_char_bio')}</label>
            <textarea id="ed-char-bio" class="pixel-textarea">${i18n.resolve(char.bio)}</textarea>
          </div>
        </div>

        <div class="editor-section">
          <div class="editor-section-title">
            <span>${i18n.t('editor_char.sec_traits')}</span>
            <button type="button" id="btn-reroll-traits" class="pixel-btn small secondary">${i18n.t('editor_char.btn_random')}</button>
          </div>
          <div class="quadrant-trio-grid">
            <div class="quadrant-card">
              <div class="quadrant-pad-stage">
                <span class="quadrant-axis-ext top">${i18n.t('dev_tools.trait_personality_top')}</span>
                <span class="quadrant-axis-ext left">${i18n.t('dev_tools.trait_personality_left')}</span>
                <div id="char-personality-pad" class="xy-pad-box compact-pad">
                  <div class="xy-axis-h"></div>
                  <div class="xy-axis-v"></div>
                  <div id="char-personality-reticle" class="xy-reticle" style="left:${pPos.left}%; top:${pPos.top}%;"></div>
                </div>
                <span class="quadrant-axis-ext right">${i18n.t('dev_tools.trait_personality_right')}</span>
                <span class="quadrant-axis-ext bottom">${i18n.t('dev_tools.trait_personality_bottom')}</span>
              </div>
              <div id="char-personality-readout" class="quadrant-sub-readout">
                ${i18n.t('dev_tools.trait_personality_readout', { val: i18n.getPersonalityEmotionAdverb([px, py]) })}
              </div>
            </div>

            <div class="quadrant-card">
              <div class="quadrant-pad-stage">
                <span class="quadrant-axis-ext top">${i18n.t('dev_tools.trait_lifestyle_top')}</span>
                <span class="quadrant-axis-ext left">${i18n.t('dev_tools.trait_lifestyle_left')}</span>
                <div id="char-lifestyle-pad" class="xy-pad-box compact-pad">
                  <div class="xy-axis-h"></div>
                  <div class="xy-axis-v"></div>
                  <div id="char-lifestyle-reticle" class="xy-reticle" style="left:${lPos.left}%; top:${lPos.top}%;"></div>
                </div>
                <span class="quadrant-axis-ext right">${i18n.t('dev_tools.trait_lifestyle_right')}</span>
                <span class="quadrant-axis-ext bottom">${i18n.t('dev_tools.trait_lifestyle_bottom')}</span>
              </div>
              <div class="quadrant-sub-readout">${i18n.t('dev_tools.trait_lifestyle_readout')}</div>
            </div>

            <div class="quadrant-card">
              <div class="quadrant-pad-stage">
                <span class="quadrant-axis-ext top">${i18n.t('dev_tools.trait_libido_top')}</span>
                <span class="quadrant-axis-ext left">${i18n.t('dev_tools.trait_libido_left')}</span>
                <div id="char-libido-pad" class="xy-pad-box compact-pad">
                  <div class="xy-axis-h"></div>
                  <div class="xy-axis-v"></div>
                  <div id="char-libido-reticle" class="xy-reticle" style="left:${bPos.left}%; top:${bPos.top}%;"></div>
                </div>
                <span class="quadrant-axis-ext right">${i18n.t('dev_tools.trait_libido_right')}</span>
                <span class="quadrant-axis-ext bottom">${i18n.t('dev_tools.trait_libido_bottom')}</span>
              </div>
              <div class="quadrant-sub-readout">${i18n.t('dev_tools.trait_libido_readout')}</div>
            </div>
          </div>
        </div>

        <div class="editor-section">
          <div class="editor-section-title">
            <span>${i18n.t('editor_char.sec_appearance')}</span>
            <button type="button" id="btn-ed-rand-body" class="pixel-btn small secondary">${i18n.t('editor_char.btn_random')}</button>
          </div>
          <div class="editor-grid-2">
            <div class="editor-field">
              <label>${i18n.t('editor_char.label_height', { val: `<span id="lbl-ed-char-height-preview">${st.heightCm ?? 160}</span>` })}</label>
              <input type="range" min="80" max="200" step="1" id="ed-char-height" class="pixel-range" value="${st.heightCm ?? 160}" />
            </div>
            <div class="editor-field">
              <label>${i18n.t('editor_char.label_weight', { val: `<span id="lbl-ed-char-weight-preview">${st.weightKg ?? 48}</span>` })}</label>
              <input type="range" min="10" max="90" step="1" id="ed-char-weight" class="pixel-range" value="${st.weightKg ?? 48}" />
            </div>
          </div>
          <div class="editor-grid-2">
            ${buildStageSlider('skinTone', i18n.t('data_enum.cond_skin_tone'), 'ed-char-skin', 0, 3, gameData.normalizeSkinTone(st.skinTone))}
            ${buildStageSlider('breastSize', i18n.t('data_enum.cond_breast_size'), 'ed-char-breast', 0, 4, st.breastSize)}
            ${buildStageSlider('nippleAppearance', i18n.t('data_enum.cond_nipple_app'), 'ed-char-nipple', -1, 3, st.nippleAppearance)}
            ${buildStageSlider('labiaAppearance', i18n.t('data_enum.cond_labia_app'), 'ed-char-labia', 0, 3, st.labiaAppearance)}
            <div class="editor-field">
              <label>${i18n.t('editor_char.label_hair_color')}</label>
              <div class="color-input-wrap">
                <input type="color" id="ed-char-haircolor-picker" value="${st.hairColor || '#e6d2b5'}" />
                <input type="text" id="ed-char-haircolor" class="pixel-input" value="${st.hairColor || '#e6d2b5'}" />
              </div>
            </div>
            <div class="editor-field">
              <label>${i18n.t('editor_char.label_eye_color')}</label>
              <div class="color-input-wrap">
                <input type="color" id="ed-char-eyecolor-picker" value="${st.eyeColor || '#4a709c'}" />
                <input type="text" id="ed-char-eyecolor" class="pixel-input" value="${st.eyeColor || '#4a709c'}" />
              </div>
            </div>
            <div class="editor-field">
              <label>${i18n.t('editor_char.label_lip_color')}</label>
              <div class="color-input-wrap">
                <input type="color" id="ed-char-lipcolor-picker" value="${st.lipColor || '#e08588'}" />
                <input type="text" id="ed-char-lipcolor" class="pixel-input" value="${st.lipColor || '#e08588'}" />
              </div>
            </div>
          </div>
        </div>

        <details class="vocab-accordion char-accordion" data-sec="used" ${this.expandedCharSections.has('used') ? 'open' : ''}>
          <summary class="vocab-accordion-summary">
            <span>${i18n.t('editor_char.sec_used_actions')}</span>
            <span>(${(st.usedActions || []).length}) ▾</span>
          </summary>
          <div class="vocab-accordion-body" style="display:flex; flex-direction:column; gap:6px;">
            <div style="display:flex; justify-content:flex-end;">
              <button type="button" id="btn-add-used" class="pixel-btn small secondary">${i18n.t('editor_char.btn_add_row')}</button>
            </div>
            <div class="pack-check-list">${usedRows}</div>
          </div>
        </details>

        <details class="vocab-accordion char-accordion" data-sec="owned" ${this.expandedCharSections.has('owned') ? 'open' : ''}>
          <summary class="vocab-accordion-summary">
            <span>${i18n.t('editor_char.sec_owned_items')}</span>
            <span>(${(st.ownedItems || []).length}) ▾</span>
          </summary>
          <div class="vocab-accordion-body" style="display:flex; flex-direction:column; gap:6px;">
            <div style="display:flex; justify-content:flex-end;">
              <button type="button" id="btn-add-owned" class="pixel-btn small secondary">${i18n.t('editor_char.btn_add_row')}</button>
            </div>
            <div class="pack-check-list">${ownedRows}</div>
          </div>
        </details>

        <details class="vocab-accordion char-accordion" data-sec="outfits" ${this.expandedCharSections.has('outfits') ? 'open' : ''}>
          <summary class="vocab-accordion-summary">
            <span>${i18n.t('editor_char.sec_outfits')}</span>
            <span>(${(st.outfits || []).length}) ▾</span>
          </summary>
          <div class="vocab-accordion-body" style="display:flex; flex-direction:column; gap:6px;">
            <div style="display:flex; justify-content:flex-end;">
              <button type="button" id="btn-add-outfit" class="pixel-btn small secondary" ${st.outfits.length >= 4 ? 'disabled' : ''}>${i18n.t('editor_char.btn_add_row')}</button>
            </div>
            <div class="pack-check-list">${outfitRows}</div>
          </div>
        </details>

        ${devUnlocked
        ? `
        <details class="vocab-accordion char-accordion detail-stats-accordion" data-sec="details" data-locked="true" ${this.expandedCharSections.has('details') ? 'open' : ''}>
          <summary class="vocab-accordion-summary">
            <span>${i18n.t('editor_char.sec_details')}</span>
            <span>(${7 + ALL_EVENTS.length + derivedBodyParts.length}) ▾</span>
          </summary>
          <div class="vocab-accordion-body" style="display:flex; flex-direction:column; gap:10px;">
            <div class="editor-section-title">${i18n.t('editor_char.sec_levels_counts')}</div>
            <div class="editor-grid-2">
              <div class="editor-field">
                <label>${i18n.t('editor_char.label_dominance_lv')}</label>
                <input type="number" min="1" max="99" id="ed-char-domlv" class="pixel-input" value="${st.dominanceLevel ?? 1}" ${roAttr} />
              </div>
              <div class="editor-field">
                <label>${i18n.t('editor_char.label_action_lv')}</label>
                <input type="number" min="1" max="99" id="ed-char-actlv" class="pixel-input" value="${st.actionLevel ?? 1}" ${roAttr} />
              </div>
              <div class="editor-field">
                <label>${i18n.t('editor_char.label_action_exp', { max: `<span id="ed-char-actexp-max">${Math.max(0, getActionLevelMaxExp(st.actionLevel ?? 1) - 1)}</span>` })}</label>
                <input type="number" min="0" max="${Math.max(0, getActionLevelMaxExp(st.actionLevel ?? 1) - 1)}" id="ed-char-actexp" class="pixel-input" value="${Math.max(0, Math.round(Number(st.actionExp ?? 0)))}" ${roAttr} />
              </div>
              <div class="editor-field">
                <label>${i18n.t('editor_char.label_hymen', { val: `<span id="lbl-hymen-preview">${i18n.getHymenStageTerm(st.hymen ?? 0)}</span>` })}</label>
                <input type="number" step="0.05" min="0" max="1" id="ed-char-hymen" class="pixel-input" value="${st.hymen ?? 1.0}" ${roAttr} />
              </div>
              <div class="editor-field">
                <label>${i18n.t('editor_char.label_vagina_state')}</label>
                <input type="text" id="ed-char-vaginastate" class="pixel-input" value="${fieldMetaMap.get('vaginaState')?.options?.find((o) => Number(o.value) === Number(st.vaginaState ?? 0))?.label || i18n.t('data_enum.cond_vagina_0')}" ${roAttr} />
              </div>
              <div class="editor-field">
                <label>${i18n.t('editor_char.label_awareness')}</label>
                <input type="number" min="0" max="100" id="ed-char-awareness" class="pixel-input" value="${st.awareness ?? 0}" ${roAttr} />
              </div>
            </div>

            <div class="editor-section-title">${i18n.t('editor_char.sec_acceptance_rate')}</div>
            <div class="editor-grid-2">
              <div class="editor-field">
                <label>${i18n.t('editor_char.label_awareness_rate')}</label>
                <input type="number" step="0.05" min="0.1" max="3.0" id="ed-char-awarenessrate" class="pixel-input" value="${derivedAwarenessRate}" ${roAttr} />
              </div>
              <div class="editor-field">
                <label>${i18n.t('editor_char.label_acceptance')}</label>
                <input type="number" min="-100" max="100" id="ed-char-acceptance" class="pixel-input" value="${derivedAcceptance}" ${roAttr} />
              </div>
            </div>

            <div class="editor-section-title">${i18n.t('editor_char.sec_init_costume')}</div>
            <div class="editor-grid-2" id="ed-char-costume-toggles">
              ${editorCostumeBtnsHtml}
            </div>

            <div class="editor-section-title">${i18n.t('editor_char.sec_event_weights')}</div>
            <div style="overflow-x:auto;">
              <table class="bodypart-table">
                <thead>
                  <tr>
                    <th>${i18n.t('editor_char.th_event')}</th>
                    ${[1, 2, 3, 4, 5, 6].map((p) => `<th>P${p} ${i18n.t(`phases.${p}`)}</th>`).join('')}
                  </tr>
                </thead>
                <tbody>${eventWeightRows}</tbody>
              </table>
            </div>

            <div class="editor-section-title">${i18n.t('editor_char.sec_bodyparts')}</div>
            <table class="bodypart-table">
              <thead>
                <tr>
                  <th>${i18n.t('editor_char.th_bodypart')}</th>
                  <th>${i18n.t('editor_char.th_weight')}</th>
                  <th>${i18n.t('editor_char.th_sensitivity')}</th>
                </tr>
              </thead>
              <tbody>${bodyPartRows}</tbody>
            </table>
          </div>
        </details>`
        : ''
      }
      </div>
    `;

    const applyDerivedToDom = () => {
      const setVal = (sel, v) => {
        const el = /** @type {HTMLInputElement | null} */ (container.querySelector(sel));
        if (el) el.value = String(v);
      };
      const nextRateAcc = deriveAcceptanceAndRateFromQuadrants(st);
      const nextEw = deriveEventWeightsFromQuadrants(st);
      const nextBp = deriveBodyPartsFromActions(st, actionsMap);

      setVal('#ed-char-domlv', st.dominanceLevel);
      setVal('#ed-char-actlv', st.actionLevel);
      setVal('#ed-char-actexp', Math.max(0, Math.round(Number(st.actionExp ?? 0))));
      const actExpMaxEl = container.querySelector('#ed-char-actexp-max');
      const actExpMaxVal = Math.max(0, getActionLevelMaxExp(st.actionLevel ?? 1) - 1);
      if (actExpMaxEl) actExpMaxEl.textContent = String(actExpMaxVal);
      const actExpInputEl = /** @type {HTMLInputElement | null} */ (container.querySelector('#ed-char-actexp'));
      if (actExpInputEl) actExpInputEl.max = String(actExpMaxVal);
      setVal('#ed-char-hymen', st.hymen);
      setVal('#ed-char-awareness', st.awareness);
      setVal('#ed-char-awarenessrate', nextRateAcc.awarenessRate);
      setVal('#ed-char-acceptance', nextRateAcc.acceptance);

      container.querySelectorAll('.event-pw').forEach((el) => {
        const inputEl = /** @type {HTMLInputElement} */ (el);
        const eid = inputEl.dataset.event;
        const pIdx = Number(inputEl.dataset.p);
        if (eid && pIdx >= 0 && pIdx < 6 && nextEw?.[eid]) {
          const nextOutingMult = computeOutingWearMultiplier(getEditorEquipped(), st.personality, st.libido);
          const mult = eid === 'outing' ? nextOutingMult : 1;
          inputEl.value = String(Number(Math.min(10, (nextEw[eid][pIdx] ?? 1) * mult).toFixed(2)));
        }
      });

      container.querySelectorAll('.bp-weight').forEach((el) => {
        const idx = Number(/** @type {HTMLElement} */(el).dataset.idx);
        if (nextBp[idx]) {
          /** @type {HTMLInputElement} */ (el).value = String(nextBp[idx][1]);
        }
      });
      container.querySelectorAll('.bp-sens').forEach((el) => {
        const idx = Number(/** @type {HTMLElement} */(el).dataset.idx);
        if (nextBp[idx]) {
          /** @type {HTMLInputElement} */ (el).value = String(nextBp[idx][2]);
        }
      });

      const vsEl = /** @type {HTMLInputElement | null} */ (container.querySelector('#ed-char-vaginastate'));
      if (vsEl) {
        const vsLabel = fieldMetaMap.get('vaginaState')?.options?.find((o) => Number(o.value) === Number(st.vaginaState ?? 0))?.label || i18n.t('data_enum.cond_vagina_0');
        vsEl.value = vsLabel;
      }
      const hymenPreview = container.querySelector('#lbl-hymen-preview');
      if (hymenPreview) hymenPreview.textContent = i18n.getHymenStageTerm(st.hymen);
    };

    const syncFromForm = () => {
      const getEl = (sel) => container.querySelector(sel);
      const val = (sel) => getEl(sel)?.value ?? '';
      const clampedInt = (sel, min, max, def) => {
        const el = getEl(sel);
        const parsed = parseInt(el?.value ?? '', 10);
        const v = clamp(Number.isNaN(parsed) ? def : parsed, min, max);
        if (el && document.activeElement !== el) el.value = String(v);
        return v;
      };
      const clampedFloat = (sel, min, max, def) => {
        const el = getEl(sel);
        const parsed = parseFloat(el?.value ?? '');
        const v = Number(clamp(Number.isNaN(parsed) ? def : parsed, min, max).toFixed(2));
        if (el && document.activeElement !== el) el.value = String(v);
        return v;
      };

      const newId = val('#ed-char-id').trim() || char.id;
      if (newId !== id) {
        this.drafts.characters.delete(id);
        this.editingId = newId;
      }

      char.id = newId;
      char.name = this.makeLocalized(val('#ed-char-name'), char.name);
      char.title = this.makeLocalized(val('#ed-char-title'), char.title);
      char.bio = this.makeLocalized(val('#ed-char-bio'), char.bio);
      delete st.initialSceneId;

      st.age = clampedInt('#ed-char-age', 8, 28, 16);
      st.heightCm = clampedInt('#ed-char-height', 80, 200, 160);
      st.weightKg = clampedInt('#ed-char-weight', 10, 90, 48);
      st.skinTone = clampedInt('#ed-char-skin', 0, 3, 1);
      st.hairColor = val('#ed-char-haircolor');
      st.eyeColor = val('#ed-char-eyecolor');
      st.lipColor = val('#ed-char-lipcolor');
      st.breastSize = clampedInt('#ed-char-breast', 0, 4, 1);
      st.nippleAppearance = clampedInt('#ed-char-nipple', -1, 3, 1);
      st.labiaAppearance = clampedInt('#ed-char-labia', 0, 3, 0);
      st.vaginaState = 0;

      delete st.topicWeights;
      delete st.likedTopics;
      delete st.dislikedTopics;

      const readout = container.querySelector('#char-personality-readout');
      if (readout) {
        readout.textContent = i18n.t('dev_tools.trait_personality_readout', { val: i18n.getPersonalityEmotionAdverb(st.personality) });
      }

      const ageLbl = container.querySelector('#lbl-ed-char-age-preview');
      if (ageLbl) ageLbl.textContent = StorageManager.formatDisplayAge(st.age);
      const heightLbl = container.querySelector('#lbl-ed-char-height-preview');
      if (heightLbl) heightLbl.textContent = `${st.heightCm} cm`;
      const weightLbl = container.querySelector('#lbl-ed-char-weight-preview');
      if (weightLbl) weightLbl.textContent = `${st.weightKg} kg`;

      const usedSels = Array.from(container.querySelectorAll('.used-select'));
      st.usedActions = usedSels
        .map((el) => {
          const idxAttr = /** @type {HTMLElement} */ (el).dataset.idx;
          const actId = /** @type {HTMLSelectElement} */ (el).value.trim();
          const readInt = (cls) => {
            const inp = /** @type {HTMLInputElement | null} */ (container.querySelector(`.${cls}[data-idx="${idxAttr}"]`));
            const v = Math.max(0, Math.round(parseFloat(inp?.value ?? '0') || 0));
            if (inp && document.activeElement !== inp) inp.value = String(v);
            return v;
          };
          return normalizeUsedActionTuple(
            [actId, readInt('used-c'), readInt('used-i'), readInt('used-o'), readInt('used-cum')],
            actionsMap
          );
        })
        .filter((x) => String(x[0]).length > 0);
      this.deriveStatsFromQuadrants(st);
      applyDerivedToDom();

      const ownedSels = Array.from(container.querySelectorAll('.owned-select'));
      st.ownedItems = ownedSels
        .map((el, i) => {
          const itemId = /** @type {HTMLSelectElement} */ (el).value.trim();
          const itemDef = itemsMap.get(itemId);
          if (itemDef?.itemType === 'decor') return ['', 0];
          const prevTuple = st.ownedItems?.[i];
          const prevW = prevTuple ? (prevTuple.length >= 3 ? prevTuple[2] : prevTuple[1]) : 1.0;
          const wInput = /** @type {HTMLInputElement | null} */ (container.querySelector(`.owned-w[data-idx="${i}"]`));
          const rawW = wInput ? parseFloat(wInput.value) : NaN;
          const w =
            itemDef?.itemType === 'costume'
              ? clamp(Number(prevW ?? 1.0), 0, 10)
              : clamp(Number.isNaN(rawW) ? 1.0 : rawW, 0, 10);
          if (itemDef?.itemType !== 'costume' && wInput) {
            if (document.activeElement !== wInput) {
              wInput.value = String(w);
            }
            const valLbl = container.querySelector(`.owned-w-val[data-idx="${i}"]`);
            if (valLbl) valLbl.textContent = w.toFixed(1);
          }
          return /** @type {[string, number]} */ ([itemId, w]);
        })
        .filter((x) => String(x[0]).length > 0);

      st.outfits = (st.outfits || []).slice(0, 4).map((o, i) => {
        const pw = [0, 1, 2, 3, 4, 5].map((pIdx) => {
          const el = /** @type {HTMLInputElement | null} */ (
            container.querySelector(`.outfit-pw[data-outfit="${i}"][data-p="${pIdx}"]`)
          );
          const rawV = parseFloat(el?.value ?? '');
          const v = clamp(Number.isNaN(rawV) ? 1.0 : rawV, 0, 10);
          if (el && document.activeElement !== el) el.value = String(v);
          const valLbl = container.querySelector(`.outfit-pw-val[data-outfit="${i}"][data-p="${pIdx}"]`);
          if (valLbl) valLbl.textContent = v.toFixed(1);
          return v;
        });
        return {
          items: Array.isArray(o?.items) ? [...o.items] : [],
          phaseWeights: pw
        };
      });

      const vsEl = /** @type {HTMLInputElement | null} */ (container.querySelector('#ed-char-vaginastate'));
      if (vsEl) {
        const vsLabel = fieldMetaMap.get('vaginaState')?.options?.find((o) => Number(o.value) === Number(st.vaginaState ?? 0))?.label || i18n.t('data_enum.cond_vagina_0');
        vsEl.value = vsLabel;
      }
      const hymenPreview = container.querySelector('#lbl-hymen-preview');
      if (hymenPreview) hymenPreview.textContent = i18n.getHymenStageTerm(st.hymen);
      [
        ['skinTone', 'ed-char-skin', st.skinTone],
        ['breastSize', 'ed-char-breast', st.breastSize],
        ['nippleAppearance', 'ed-char-nipple', st.nippleAppearance],
        ['labiaAppearance', 'ed-char-labia', st.labiaAppearance]
      ].forEach(([field, domId, cur]) => {
        const lbl = container.querySelector(`#lbl-${domId}-preview`);
        const opt = fieldMetaMap.get(field)?.options?.find((o) => Number(o.value) === Number(cur));
        if (lbl && opt) lbl.textContent = opt.label;
        const swatchEl = /** @type {HTMLElement | null} */ (container.querySelector(`#swatch-${domId}`));
        if (swatchEl) {
          swatchEl.style.backgroundColor = getStageSwatchColor(field, cur);
        }
      });

      this.syncDraftIfChanged(this.drafts.characters, gameData.characters, char.id, char);
      this.renderStickyToolbar();
      return char;
    };

    const bindQuadrantPad = (padSel, reticleSel, stateKey) => {
      const padEl = container.querySelector(padSel);
      if (!padEl) return;
      this.bindInteractiveXYPad(padEl, (normX, normY) => {
        const nx = Number(clamp(normX * 2 - 1, -1, 1).toFixed(2));
        const ny = Number(clamp(1 - normY * 2, -1, 1).toFixed(2));
        st[stateKey] = [nx, ny];
        const reticle = /** @type {HTMLElement | null} */ (container.querySelector(reticleSel));
        if (reticle) {
          reticle.style.left = `${((nx + 1) / 2) * 100}%`;
          reticle.style.top = `${((1 - ny) / 2) * 100}%`;
        }
        this.deriveStatsFromQuadrants(st);
        applyDerivedToDom();
        syncFromForm();
      });
    };

    bindQuadrantPad('#char-personality-pad', '#char-personality-reticle', 'personality');
    bindQuadrantPad('#char-lifestyle-pad', '#char-lifestyle-reticle', 'lifestyle');
    bindQuadrantPad('#char-libido-pad', '#char-libido-reticle', 'libido');

    container.querySelectorAll('.btn-ed-char-costume').forEach((btn) => {
      btn.addEventListener('click', () => {
        soundFX.playClick();
        const slot = /** @type {HTMLElement} */ (btn).dataset.slot;
        if (!slot) return;
        const curEq = getEditorEquipped();
        const nextVal = curEq[slot] ? null : resolveEditorSlotDefault(slot);
        st.equippedCostumes = { ...curEq, [slot]: nextVal };
        const worn = Boolean(nextVal);
        const slotLabel = costumeSlotsMeta.find((m) => m.slot === slot)?.label || slot;
        const stateStr = worn ? i18n.t('dev_tools.costume_worn') : i18n.t('dev_tools.costume_unworn');
        btn.textContent = i18n.t('dev_tools.costume_status', { slot: slotLabel, state: stateStr });
        btn.classList.toggle('primary', worn);
        btn.classList.toggle('secondary', !worn);
        applyDerivedToDom();
        syncFromForm();
      });
    });

    container.querySelector('#btn-reroll-traits')?.addEventListener('click', () => {
      soundFX.playClick();
      const randAxis = () => Number((Math.random() * 2 - 1).toFixed(2));
      st.personality = [randAxis(), randAxis()];
      st.lifestyle = [randAxis(), randAxis()];
      st.libido = [randAxis(), randAxis()];
      st.traitSeed = Math.floor(Math.random() * 900000) + 10000;

      const updatePadReticle = (reticleSel, pair) => {
        const ret = /** @type {HTMLElement | null} */ (container.querySelector(reticleSel));
        if (!ret) return;
        const pos = toPct(pair);
        ret.style.left = `${pos.left}%`;
        ret.style.top = `${pos.top}%`;
      };
      updatePadReticle('#char-personality-reticle', st.personality);
      updatePadReticle('#char-lifestyle-reticle', st.lifestyle);
      updatePadReticle('#char-libido-reticle', st.libido);

      this.deriveStatsFromQuadrants(st);
      applyDerivedToDom();
      syncFromForm();
    });

    ['#ed-char-age', '#ed-char-breast'].forEach((sel) => {
      container.querySelector(sel)?.addEventListener('input', () => {
        syncFromForm();
        this.deriveStatsFromQuadrants(st);
        applyDerivedToDom();
      });
    });

    container.querySelectorAll('.char-accordion').forEach((det) => {
      det.addEventListener('toggle', () => {
        const sec = /** @type {HTMLElement} */ (det).dataset.sec;
        if (!sec) return;
        if (/** @type {HTMLDetailsElement} */ (det).open) {
          this.expandedCharSections.add(sec);
        } else {
          this.expandedCharSections.delete(sec);
        }
      });
    });

    container.querySelectorAll('.used-select').forEach((sel) => {
      sel.addEventListener('change', () => {
        syncFromForm();
        this.render();
      });
    });

    container.querySelectorAll('.owned-select').forEach((sel) => {
      sel.addEventListener('change', () => {
        syncFromForm();
        this.render();
      });
    });

    this.bindColorPair(container, '#ed-char-haircolor-picker', '#ed-char-haircolor', syncFromForm);
    this.bindColorPair(container, '#ed-char-eyecolor-picker', '#ed-char-eyecolor', syncFromForm);
    this.bindColorPair(container, '#ed-char-lipcolor-picker', '#ed-char-lipcolor', syncFromForm);

    container.querySelector('#btn-ed-rand-body')?.addEventListener('click', () => {
      soundFX.playClick();
      const ageEl = container.querySelector('#ed-char-age');
      const ageVal = ageEl ? Number(ageEl.value) : 16;
      const {
        heightCm,
        weightKg,
        skinTone,
        hairColor,
        eyeColor,
        lipColor,
        breastSize,
        nippleAppearance,
        labiaAppearance
      } = this.generateRandomBodyStatsByAge(ageVal);

      const setInputVal = (sel, nextVal) => {
        const el = /** @type {HTMLInputElement | null} */ (container.querySelector(sel));
        if (!el) return;
        el.value = String(nextVal);
        el.dispatchEvent(new Event('input'));
      };
      setInputVal('#ed-char-height', heightCm);
      setInputVal('#ed-char-weight', weightKg);
      setInputVal('#ed-char-skin', skinTone);
      setInputVal('#ed-char-breast', breastSize);
      setInputVal('#ed-char-nipple', nippleAppearance);
      setInputVal('#ed-char-labia', labiaAppearance);
      setInputVal('#ed-char-haircolor', hairColor);
      setInputVal('#ed-char-haircolor-picker', hairColor);
      setInputVal('#ed-char-eyecolor', eyeColor);
      setInputVal('#ed-char-eyecolor-picker', eyeColor);
      setInputVal('#ed-char-lipcolor', lipColor);
      setInputVal('#ed-char-lipcolor-picker', lipColor);

      syncFromForm();
      this.deriveStatsFromQuadrants(st);
      applyDerivedToDom();
    });

    container.querySelectorAll('input, textarea, select').forEach((el) => {
      el.addEventListener('input', () => syncFromForm());
      el.addEventListener('change', () => syncFromForm());
      el.addEventListener('blur', () => syncFromForm());
    });

    container.querySelector('#btn-add-used')?.addEventListener('click', () => {
      soundFX.playClick();
      syncFromForm();
      st.usedActions.push(['act_lewd_finger_rub_vagina', 1, 0, 0, 0]);
      this.drafts.characters.set(char.id, char);
      this.render();
    });

    container.querySelectorAll('.btn-del-used').forEach((btn) => {
      btn.addEventListener('click', () => {
        soundFX.playCancel();
        syncFromForm();
        const idx = Number(btn.dataset.idx);
        st.usedActions.splice(idx, 1);
        this.drafts.characters.set(char.id, char);
        this.render();
      });
    });

    container.querySelector('#btn-add-owned')?.addEventListener('click', () => {
      soundFX.playClick();
      syncFromForm();
      const firstItemId = Array.from(itemsMap.values()).find((it) => it.itemType !== 'decor')?.id || '';
      if (!firstItemId) return;
      st.ownedItems.push([firstItemId, 1.0]);
      this.drafts.characters.set(char.id, char);
      this.render();
    });

    container.querySelectorAll('.btn-del-owned').forEach((btn) => {
      btn.addEventListener('click', () => {
        soundFX.playCancel();
        syncFromForm();
        const idx = Number(btn.dataset.idx);
        st.ownedItems.splice(idx, 1);
        this.drafts.characters.set(char.id, char);
        this.render();
      });
    });

    container.querySelector('#btn-add-outfit')?.addEventListener('click', () => {
      soundFX.playClick();
      syncFromForm();
      if (st.outfits.length >= 4) return;
      st.outfits.push({ items: [], phaseWeights: [1.0, 1.0, 1.0, 1.0, 1.0, 1.0] });
      this.drafts.characters.set(char.id, char);
      this.render();
    });

    container.querySelectorAll('.btn-del-outfit').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        soundFX.playCancel();
        syncFromForm();
        const idx = Number(/** @type {HTMLElement} */(btn).dataset.idx);
        if (idx > 0 && idx < st.outfits.length) {
          st.outfits.splice(idx, 1);
          this.drafts.characters.set(char.id, char);
          this.render();
        }
      });
    });

    container.querySelectorAll('.btn-edit-outfit').forEach((btn) => {
      btn.addEventListener('click', () => {
        soundFX.playClick();
        syncFromForm();
        const idx = Number(/** @type {HTMLElement} */(btn).dataset.idx);
        const outfit = st.outfits[idx];
        if (!outfit) return;
        this.openOutfitCostumeModal(i18n.t('editor_char.modal_edit_outfit_title', { num: idx + 1 }), outfit.items || [], itemsMap, (nextItems) => {
          outfit.items = nextItems;
          this.drafts.characters.set(char.id, char);
          this.render();
        });
      });
    });

    container.querySelector('#btn-editor-back')?.addEventListener('click', () => {
      soundFX.playClick();
      syncFromForm();
      this.editingId = null;
      this.render();
    });

    container.querySelector('#btn-editor-export')?.addEventListener('click', () => {
      soundFX.playConfirm();
      const updated = syncFromForm();
      const clean = gameData.stripInternalFields(updated);
      StorageManager.downloadJson(`${clean.id}.json`, clean);
    });
  }

  renderSceneEditor(container, id) {
    const scene = this.getEditableClone(id, gameData.scenes, this.drafts.scenes);
    if (!scene) {
      this.editingId = null;
      this.render();
      return;
    }

    const charsMap = this.getMergedMap(gameData.characters, this.drafts.characters);
    const hasWhitelist = Array.isArray(scene.characterWhitelist);
    const wlList = hasWhitelist ? StorageManager.normalizeSceneWhitelist(scene.characterWhitelist) || [] : [];
    if (hasWhitelist) scene.characterWhitelist = wlList;
    const formatWlPhases = (phases) => {
      const list = Array.isArray(phases) ? phases : [];
      if (list.length === 6) return i18n.t('editor_scene.wl_all_phases');
      if (list.length === 0) return i18n.t('editor_scene.wl_no_phases');
      return list.map((p) => `P${p}`).join(',');
    };
    const charDropdownOptions = Array.from(charsMap.values())
      .map((c) => `<option value="${c.id}">${i18n.resolve(c.name)} (${c.id})</option>`)
      .join('');
    const wlRowsHtml = hasWhitelist
      ? wlList.length > 0
        ? wlList
          .map((entry, idx) => {
            const cid = entry.charId;
            const c = charsMap.get(cid);
            const cname = c ? i18n.resolve(c.name) : cid;
            return `
              <div class="vocab-slot-row">
                <input type="text" class="pixel-input" value="${escapeAttr(`${cname} (${cid})`)}" readonly />
                <button type="button" class="pixel-btn small secondary btn-edit-wl-phases" data-idx="${idx}">${i18n.t('editor_scene.btn_edit_wl_phases', { val: formatWlPhases(entry.phases) })}</button>
                <button type="button" class="pixel-btn small danger btn-del-row btn-del-wl-char" data-idx="${idx}">×</button>
              </div>`;
          })
          .join('')
        : `<p class="modal-hint">${i18n.t('editor_scene.wl_empty_hint')}</p>`
      : `<p class="modal-hint">${i18n.t('editor_scene.wl_unset_hint')}</p>`;

    const hsTargetLabelMap = new Map();
    const hsEventIdSet = new Set();
    for (const cat of gameData.targets?.categories || []) {
      if (cat.id === 'hotspots' || cat.id === 'events') {
        for (const it of cat.items || []) {
          hsTargetLabelMap.set(it.id, i18n.resolve(it.label));
          if (cat.id === 'events') hsEventIdSet.add(it.id);
        }
      }
    }
    const formatHsTargets = (arr, eventLevels) =>
      Array.isArray(arr) && arr.length > 0
        ? arr
          .map((id) => {
            const label = hsTargetLabelMap.get(id) || id;
            if (!hsEventIdSet.has(id)) return label;
            const raw = eventLevels?.[id];
            const lv =
              typeof raw === 'number' && Number.isFinite(raw)
                ? Math.max(0, Math.min(4, Math.round(raw)))
                : 1;
            return `${label}(Lv${lv})`;
          })
          .join('、')
        : i18n.t('editor_scene.hs_no_types');

    const hsRows = (scene.hotspots || [])
      .map((hs, idx) => {
        const hx = clamp(Number(hs.x ?? 50), 0, 100);
        const hy = clamp(Number(hs.y ?? 50), 0, 100);
        const hsTargetCount = Array.isArray(hs.targetTypes) ? hs.targetTypes.length : 0;
        return `
      <div class="editor-section">
        <div class="editor-section-title">
          <span>${i18n.t('editor_scene.hs_title', { num: idx + 1, id: hs.id })}</span>
          <button type="button" class="pixel-btn small danger btn-del-hs" data-idx="${idx}">${i18n.t('editor_scene.btn_del_hs')}</button>
        </div>
        <div class="xy-pad-wrapper">
          <div class="xy-pad-box scene-ratio hs-xy-pad" data-idx="${idx}">
            <div class="xy-axis-h"></div>
            <div class="xy-axis-v"></div>
            <span class="xy-axis-label top">${i18n.t('editor_scene.axis_top')}</span>
            <span class="xy-axis-label bottom">${i18n.t('editor_scene.axis_bottom')}</span>
            <span class="xy-axis-label left">X: 0%</span>
            <span class="xy-axis-label right">X: 100%</span>
            <div class="xy-reticle hs-reticle" data-idx="${idx}" style="left:${hx}%; top:${hy}%;"></div>
          </div>
          <div class="xy-readout">${i18n.t('editor_scene.xy_hint')}</div>
        </div>
        <div class="editor-grid-2">
          <div class="editor-field">
            <label>${i18n.t('editor_scene.label_hs_id')}</label>
            <input type="text" class="pixel-input hs-id" data-idx="${idx}" value="${hs.id}" />
          </div>
          <div class="editor-field">
            <label>${i18n.t('editor_scene.label_hs_name')}</label>
            <input type="text" class="pixel-input hs-name" data-idx="${idx}" value="${i18n.resolve(hs.name)}" />
          </div>
          <div class="editor-field">
            <label>${i18n.t('editor_scene.label_hs_x')}</label>
            <input type="number" min="0" max="100" class="pixel-input hs-x" data-idx="${idx}" value="${hx}" />
          </div>
          <div class="editor-field">
            <label>${i18n.t('editor_scene.label_hs_y')}</label>
            <input type="number" min="0" max="100" class="pixel-input hs-y" data-idx="${idx}" value="${hy}" />
          </div>
        </div>
        <div class="editor-field">
          <label>${i18n.t('editor_scene.label_hs_obs')}</label>
          <input type="text" class="pixel-input hs-obs" data-idx="${idx}" value="${i18n.resolve(hs.observeText)}" />
        </div>
        <div class="editor-field">
          <label>${i18n.t('editor_scene.label_hs_targets')}</label>
          <button type="button" class="pixel-btn small secondary btn-hs-targets" data-idx="${idx}">
            ${i18n.t('editor_scene.btn_hs_targets', { count: hsTargetCount, val: escapeHtml(formatHsTargets(hs.targetTypes, hs.eventLevels)) })}
          </button>
        </div>
      </div>
      <div style="display:flex; justify-content:center; margin-top:1px;">
        <button type="button" class="pixel-btn small secondary btn-add-hs" data-after="${idx}" style="padding:0 14px; min-height:14px; height:15px; font-size:0.68rem; line-height:13px; border-width:1px;">+</button>
      </div>`;
      })
      .join('');
    const hsEmptyHtml = `
      <div style="display:flex; align-items:center; gap:8px;">
        <span class="modal-hint">${i18n.t('editor_scene.hs_empty')}</span>
        <button type="button" class="pixel-btn small secondary btn-add-hs" data-after="-1" style="padding:1px 8px; font-size:0.7rem;">+</button>
      </div>`;

    container.innerHTML = `
      <div class="editor-header-bar">
        <button id="btn-editor-back" class="pixel-btn small secondary">${i18n.t('collection_modal.btn_back_list')}</button>
        ${this.isDevMode() ? `<button id="btn-editor-export" class="pixel-btn small primary">${i18n.t('collection_modal.btn_export_single')}</button>` : ''}
      </div>
      <div class="editor-form">
        <div class="editor-section">
          <div class="editor-section-title">${i18n.t('editor_scene.sec_basic')}</div>
          <div class="editor-grid-2">
            <div class="editor-field">
              <label>${i18n.t('editor_scene.label_scene_id')}</label>
              <input type="text" id="ed-scene-id" class="pixel-input" value="${scene.id}" />
            </div>
            <div class="editor-field">
              <label>${i18n.t('editor_scene.label_scene_name')}</label>
              <input type="text" id="ed-scene-name" class="pixel-input" value="${i18n.resolve(scene.name)}" />
            </div>
          </div>
          <div class="editor-field">
            <label>${i18n.t('editor_scene.label_scene_desc')}</label>
            <textarea id="ed-scene-desc" class="pixel-textarea">${i18n.resolve(scene.description)}</textarea>
          </div>
          <div class="editor-grid-2">
            <div class="editor-field">
              <label>${i18n.t('editor_scene.label_ambient_color')}</label>
              <div class="color-input-wrap">
                <input type="color" id="ed-scene-color-picker" value="${scene.ambientColor || '#d9b98b'}" />
                <input type="text" id="ed-scene-color" class="pixel-input" value="${scene.ambientColor || '#d9b98b'}" />
              </div>
            </div>
            <div class="editor-field">
              <label>${i18n.t('editor_scene.label_connected')}</label>
              <input type="text" id="ed-scene-conn" class="pixel-input" value="${(scene.connectedScenes || []).join(', ')}" />
            </div>
            <div class="editor-field">
              <label>${i18n.t('editor_scene.label_max_chars')}</label>
              <input type="number" min="1" max="99" id="ed-scene-maxchars" class="pixel-input" value="${scene.maxCharacters ?? 3}" />
            </div>
          </div>
        </div>

        <div class="editor-section">
          <div class="editor-section-title">
            <span>${i18n.t('editor_scene.sec_whitelist')}</span>
            ${hasWhitelist ? `<button type="button" id="btn-clear-wl" class="pixel-btn small secondary">${i18n.t('editor_scene.btn_clear_wl')}</button>` : ''}
          </div>
          <div class="vocab-slot-list">${wlRowsHtml}</div>
          <div class="vocab-picker-controls" style="margin-top:6px;">
            <select id="ed-scene-wl-select" class="pixel-select">
              <option value="">${i18n.t('editor_scene.opt_select_wl_char')}</option>
              ${charDropdownOptions}
            </select>
            <button type="button" id="btn-add-wl-char" class="pixel-btn small primary">${i18n.t('editor_scene.btn_add_wl_char')}</button>
          </div>
        </div>

        <div class="editor-section">
          <div class="editor-section-title">
            <span>${i18n.t('editor_scene.sec_hotspots')}</span>
          </div>
          <div class="pack-check-list">${hsRows || hsEmptyHtml}</div>
        </div>
      </div>
    `;

    const syncFromForm = () => {
      const val = (sel) => container.querySelector(sel)?.value ?? '';
      const newId = val('#ed-scene-id').trim() || scene.id;
      if (newId !== id) {
        this.drafts.scenes.delete(id);
        this.editingId = newId;
      }
      scene.id = newId;
      scene.name = this.makeLocalized(val('#ed-scene-name'), scene.name);
      scene.description = this.makeLocalized(val('#ed-scene-desc'), scene.description);
      scene.ambientColor = val('#ed-scene-color');
      scene.connectedScenes = val('#ed-scene-conn')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const parsedMaxChars = parseInt(val('#ed-scene-maxchars'), 10);
      scene.maxCharacters = Number.isNaN(parsedMaxChars) || parsedMaxChars < 1 ? 1 : parsedMaxChars;

      const hsIds = Array.from(container.querySelectorAll('.hs-id'));
      const hsNames = Array.from(container.querySelectorAll('.hs-name'));
      const hsXs = Array.from(container.querySelectorAll('.hs-x'));
      const hsYs = Array.from(container.querySelectorAll('.hs-y'));
      const hsObs = Array.from(container.querySelectorAll('.hs-obs'));

      scene.hotspots = hsIds.map((el, i) => {
        const cx = clamp(Math.round(Number(hsXs[i]?.value) || 50), 0, 100);
        const cy = clamp(Math.round(Number(hsYs[i]?.value) || 50), 0, 100);
        if (hsXs[i] && document.activeElement !== hsXs[i]) hsXs[i].value = String(cx);
        if (hsYs[i] && document.activeElement !== hsYs[i]) hsYs[i].value = String(cy);

        const reticle = container.querySelector(`.hs-reticle[data-idx="${i}"]`);
        if (reticle) {
          reticle.style.left = `${cx}%`;
          reticle.style.top = `${cy}%`;
        }

        return {
          id: el.value.trim() || `hs_${i}`,
          name: this.makeLocalized(hsNames[i]?.value || '', scene.hotspots[i]?.name),
          x: cx,
          y: cy,
          observeText: this.makeLocalized(hsObs[i]?.value || '', scene.hotspots[i]?.observeText),
          targetTypes: Array.isArray(scene.hotspots[i]?.targetTypes)
            ? [...scene.hotspots[i].targetTypes]
            : [],
          ...(scene.hotspots[i]?.eventLevels &&
            Object.keys(scene.hotspots[i].eventLevels).length > 0
            ? { eventLevels: { ...scene.hotspots[i].eventLevels } }
            : {})
        };
      });

      this.syncDraftIfChanged(this.drafts.scenes, gameData.scenes, scene.id, scene);
      this.renderStickyToolbar();
      return scene;
    };

    container.querySelectorAll('.hs-xy-pad').forEach((pad) => {
      const idx = pad.dataset.idx;
      this.bindInteractiveXYPad(pad, (normX, normY) => {
        const xPct = Math.round(clamp(normX * 100, 0, 100));
        const yPct = Math.round(clamp(normY * 100, 0, 100));
        const xInput = container.querySelector(`.hs-x[data-idx="${idx}"]`);
        const yInput = container.querySelector(`.hs-y[data-idx="${idx}"]`);
        if (xInput) xInput.value = String(xPct);
        if (yInput) yInput.value = String(yPct);
        syncFromForm();
      });
    });

    this.bindColorPair(container, '#ed-scene-color-picker', '#ed-scene-color', syncFromForm);

    container.querySelectorAll('input, textarea').forEach((el) => {
      el.addEventListener('input', () => syncFromForm());
      el.addEventListener('blur', () => syncFromForm());
    });

    container.querySelector('#btn-add-wl-char')?.addEventListener('click', () => {
      const sel = container.querySelector('#ed-scene-wl-select');
      const cid = sel?.value?.trim();
      if (!cid) return;
      soundFX.playClick();
      syncFromForm();
      if (!Array.isArray(scene.characterWhitelist)) {
        scene.characterWhitelist = [];
      }
      const normWl = StorageManager.normalizeSceneWhitelist(scene.characterWhitelist) || [];
      if (!normWl.some((e) => e.charId === cid)) {
        normWl.push({ charId: cid, phases: [1, 2, 3, 4, 5, 6] });
      }
      scene.characterWhitelist = normWl;
      this.drafts.scenes.set(scene.id, scene);
      this.render();
    });

    container.querySelector('#btn-clear-wl')?.addEventListener('click', () => {
      soundFX.playCancel();
      syncFromForm();
      delete scene.characterWhitelist;
      this.drafts.scenes.set(scene.id, scene);
      this.render();
    });

    container.querySelectorAll('.btn-edit-wl-phases').forEach((btn) => {
      btn.addEventListener('click', () => {
        soundFX.playClick();
        syncFromForm();
        const idx = Number(/** @type {HTMLElement} */(btn).dataset.idx);
        const normWl = StorageManager.normalizeSceneWhitelist(scene.characterWhitelist) || [];
        const entry = normWl[idx];
        if (!entry) return;
        const c = charsMap.get(entry.charId);
        const cname = c ? i18n.resolve(c.name) : entry.charId;
        this.openPhaseChecklistModal({
          title: i18n.t('editor_scene.modal_wl_phases_title', { name: cname }),
          selectedPhases: entry.phases,
          onChange: (nextPhases) => {
            entry.phases = nextPhases;
            scene.characterWhitelist = normWl;
            this.drafts.scenes.set(scene.id, scene);
            /** @type {HTMLElement} */ (btn).textContent = i18n.t('editor_scene.btn_edit_wl_phases', { val: formatWlPhases(nextPhases) });
          }
        });
      });
    });

    container.querySelectorAll('.btn-del-wl-char').forEach((btn) => {
      btn.addEventListener('click', () => {
        soundFX.playCancel();
        syncFromForm();
        const idx = Number(btn.dataset.idx);
        if (Array.isArray(scene.characterWhitelist)) {
          scene.characterWhitelist.splice(idx, 1);
        }
        this.drafts.scenes.set(scene.id, scene);
        this.render();
      });
    });

    container.querySelectorAll('.btn-add-hs').forEach((btn) => {
      btn.addEventListener('click', () => {
        soundFX.playClick();
        syncFromForm();
        const afterIdx = Number(/** @type {HTMLElement} */(btn).dataset.after ?? -1);
        const newHs = {
          id: `hs_new_${scene.hotspots.length + 1}`,
          name: this.makeLocalized(i18n.t('editor_scene.new_hs_name')),
          x: 50,
          y: 50,
          observeText: this.makeLocalized(i18n.t('editor_scene.new_hs_obs')),
          targetTypes: []
        };
        if (afterIdx >= 0 && afterIdx < scene.hotspots.length) {
          scene.hotspots.splice(afterIdx + 1, 0, newHs);
        } else {
          scene.hotspots.push(newHs);
        }
        this.drafts.scenes.set(scene.id, scene);
        this.render();
      });
    });

    container.querySelectorAll('.btn-hs-targets').forEach((btn) => {
      btn.addEventListener('click', () => {
        soundFX.playClick();
        syncFromForm();
        const idx = Number(/** @type {HTMLElement} */(btn).dataset.idx);
        const hs = scene.hotspots[idx];
        if (!hs) return;
        this.openTargetChecklistModal({
          title: i18n.t('editor_scene.modal_hs_targets_title', { name: i18n.resolve(hs.name) || hs.id }),
          selectedIds: hs.targetTypes || [],
          onlyCategoryIds: ['hotspots', 'events'],
          levelCategoryIds: ['events'],
          eventLevels: hs.eventLevels || {},
          onConfirm: (nextIds, nextEventLevels) => {
            hs.targetTypes = nextIds;
            if (nextEventLevels && Object.keys(nextEventLevels).length > 0) {
              hs.eventLevels = nextEventLevels;
            } else {
              delete hs.eventLevels;
            }
            this.drafts.scenes.set(scene.id, scene);
            this.render();
          }
        });
      });
    });

    container.querySelectorAll('.btn-del-hs').forEach((btn) => {
      btn.addEventListener('click', () => {
        soundFX.playCancel();
        syncFromForm();
        const idx = Number(btn.dataset.idx);
        scene.hotspots.splice(idx, 1);
        this.drafts.scenes.set(scene.id, scene);
        this.render();
      });
    });

    container.querySelector('#btn-editor-back')?.addEventListener('click', () => {
      soundFX.playClick();
      syncFromForm();
      this.editingId = null;
      this.render();
    });

    container.querySelector('#btn-editor-export')?.addEventListener('click', () => {
      soundFX.playConfirm();
      const updated = syncFromForm();
      const clean = gameData.stripInternalFields(updated);
      StorageManager.downloadJson(`${clean.id}.json`, clean);
    });
  }

  renderActionEditor(container, id) {
    const card = this.getEditableClone(id, gameData.actionCards, this.drafts.actionCards);
    if (!card) {
      this.editingId = null;
      this.render();
      return;
    }
    normalizeActionCard(card);

    const actionsMap = this.getMergedMap(gameData.actionCards, this.drafts.actionCards);
    const workingTemplates = this.getWorkingTemplates();
    const tplList = workingTemplates.templates;
    const tplMap = new Map(tplList.map((t, idx) => [t.id || `tpl_${idx + 1}`, t]));
    const pickerCatalog = this.getVocabPickerCatalog();

    const targetLabelMap = new Map(
      (gameData.targets?.categories || [])
        .flatMap((c) => c.items || [])
        .map((it) => [it.id, i18n.resolve(it.label)])
    );

    const formatPartLevels = (mapObj) => {
      const entries = Object.entries(mapObj || {}).filter(
        ([, pair]) => Array.isArray(pair) && (Number(pair[0]) > 0 || Number(pair[1]) > 0)
      );
      return entries.length > 0
        ? entries
          .map(([bp, pair]) => i18n.t('editor_ui.bp_weight_sens', { name: i18n.getBodyPartName(bp), w: pair[0] || 0, s: pair[1] || 0 }))
          .join('、')
        : i18n.t('editor_action.part_lv0');
    };

    const formatParentActions = () => {
      const list = Array.isArray(card.parentActions) ? card.parentActions : [];
      if (list.length === 0) return i18n.t('editor_action.parents_none');
      return list
        .map((pid) => {
          if (pid === 'root') return i18n.t('editor_action.parents_root');
          const pDef = actionsMap.get(pid);
          return pDef ? i18n.resolve(pDef.name) : pid;
        })
        .join('、');
    };

    const formatChildActions = () => {
      const children = Array.from(actionsMap.values()).filter(
        (a) => a.id !== card.id && Array.isArray(a.parentActions) && a.parentActions.includes(card.id)
      );
      if (children.length === 0) return i18n.t('editor_action.children_none');
      return children.map((c) => i18n.resolve(c.name) || c.id).join('、');
    };

    const kwChipsHtml = (card.keywords || [])
      .map((kId) => {
        const label = targetLabelMap.get(kId) || kId;
        return `
          <span class="pixel-btn small secondary" style="display:inline-flex; align-items:center; gap:5px; padding:2px 6px; cursor:default;">
            <span>${escapeHtml(label)}</span>
            <button type="button" class="btn-act-kw-remove" data-kw="${escapeAttr(kId)}" style="border:none; background:transparent; color:inherit; font-weight:bold; cursor:pointer; padding:0 2px; line-height:1;">×</button>
          </span>`;
      })
      .join('');

    const formatTplOptionLabel = (t, tid) => {
      const textStr = String(t.text || '');
      const preview = textStr.slice(0, 24) + (textStr.length > 24 ? '...' : '');
      const typeTag = t.type === 'behavior' ? i18n.t('editor_action.tpl_type_behavior') : i18n.t('editor_action.tpl_type_observe');
      return `[${typeTag}] ${preview} (${tid})`;
    };

    const buildTplDropdownOptions = (currentTplId) => {
      const hasCur = Boolean(currentTplId) && tplMap.has(currentTplId);
      const fallback =
        currentTplId && !hasCur
          ? `<option value="${escapeAttr(currentTplId)}" selected>${i18n.t('editor_action.opt_undefined_tpl', { id: escapeHtml(currentTplId) })}</option>`
          : '';
      const opts = tplList
        .map((t, idx) => {
          const tid = t.id || `tpl_${idx + 1}`;
          return `<option value="${escapeAttr(tid)}" ${tid === currentTplId ? 'selected' : ''}>${escapeHtml(formatTplOptionLabel(t, tid))}</option>`;
        })
        .join('');
      return `<option value="">${i18n.t('editor_action.opt_select_tpl')}</option>${fallback}${opts}`;
    };

    const tplRowsHtml = (card.templates || [])
      .map(([tplId, weight], idx) => {
        const tplObj = tplMap.get(tplId);
        return `
      <div class="tuple-card-row">
        <div class="tuple-row">
          <select class="pixel-select act-tpl-select" data-idx="${idx}" style="flex:1;">
            ${buildTplDropdownOptions(tplId)}
          </select>
          <button type="button" class="pixel-btn small secondary btn-act-tpl-preview" data-idx="${idx}" title="${escapeAttr(i18n.t('editor_action.title_preview_tpl'))}">💬</button>
          <button type="button" class="pixel-btn small danger btn-del-row btn-del-act-tpl" data-idx="${idx}">×</button>
        </div>
        <div style="margin-top:6px;">
          ${this.renderTemplateSlotEditorHtml({
          tplText: tplObj?.text || '',
          textareaClass: 'act-tpl-text',
          idx,
          disabled: !tplObj,
          placeholder: tplObj
            ? i18n.t('editor_action.placeholder_tpl')
            : i18n.t('editor_action.placeholder_tpl_missing')
        })}
        </div>
        <div class="editor-field" style="margin-top:4px;">
          <label>${i18n.t('editor_char.label_weight_val', { val: `<span class="act-tpl-w-val" data-idx="${idx}">${Number(weight ?? 1).toFixed(1)}</span>` })}</label>
          <input type="range" step="0.1" min="0" max="10" class="pixel-range act-tpl-w" data-idx="${idx}" value="${weight ?? 1}" />
        </div>
      </div>`;
      })
      .join('');

    const costumeSlotsMeta = [
      { slot: 'top', label: i18n.t('dev_tools.slot_top') },
      { slot: 'bottom', label: i18n.t('dev_tools.slot_bottom') },
      { slot: 'bra', label: i18n.t('dev_tools.slot_bra') },
      { slot: 'panties', label: i18n.t('dev_tools.slot_panties') }
    ];
    const costumeModeText = (mode) => (
      mode === 'wear' ? i18n.t('editor_action.costume_wear')
        : mode === 'strip' ? i18n.t('editor_action.costume_strip')
          : i18n.t('editor_action.costume_keep')
    );
    const costumeModeBtnCls = (mode) => (mode === 'wear' ? 'primary' : mode === 'strip' ? 'danger' : 'secondary');
    const costumeChangesHtml = costumeSlotsMeta
      .map(({ slot, label }) => {
        const mode = card.costumeChanges?.[slot] || '';
        return `
          <div class="editor-field" style="gap:3px;">
            <label style="font-size:0.78rem;">${label}</label>
            <button type="button" class="pixel-btn small ${costumeModeBtnCls(mode)} btn-act-costume-toggle" data-slot="${slot}">
              ${costumeModeText(mode)}
            </button>
          </div>`;
      })
      .join('');

    container.innerHTML = `
      <div class="editor-header-bar">
        <button id="btn-editor-back" class="pixel-btn small secondary">${i18n.t('collection_modal.btn_back_list')}</button>
        ${this.isDevMode() ? `<button id="btn-editor-export" class="pixel-btn small primary">${i18n.t('collection_modal.btn_export_single')}</button>` : ''}
      </div>
      <div class="editor-form">
        <div class="editor-section">
          <div class="editor-section-title">${i18n.t('editor_action.sec_static')}</div>
          <div class="editor-grid-2">
            <div class="editor-field">
              <label>${i18n.t('editor_action.label_id')}</label>
              <input type="text" id="ed-act-id" class="pixel-input" value="${card.id}" />
            </div>
            <div class="editor-field">
              <label>${i18n.t('editor_action.label_name')}</label>
              <input type="text" id="ed-act-name" class="pixel-input" value="${i18n.resolve(card.name)}" />
            </div>
          </div>
          <div class="editor-field">
            <label>${i18n.t('editor_action.label_desc')}</label>
            <textarea id="ed-act-desc" class="pixel-textarea">${i18n.resolve(card.description)}</textarea>
          </div>
          <div class="editor-grid-2">
            <div class="editor-field">
              <label>${i18n.t('editor_action.label_type')}</label>
              <select id="ed-act-type" class="pixel-select">
                <option value="daily" ${card.actionType === 'daily' ? 'selected' : ''}>${i18n.t('editor_ui.act_cat_daily')}</option>
                <option value="lewd" ${card.actionType === 'lewd' ? 'selected' : ''}>${i18n.t('editor_ui.act_cat_lewd')}</option>
                <option value="mystic" ${card.actionType === 'mystic' ? 'selected' : ''}>${i18n.t('editor_ui.act_cat_mystic')}</option>
              </select>
            </div>
            <div class="editor-field">
              <label>${i18n.t('editor_action.label_level')}</label>
              <input type="number" min="1" max="99" id="ed-act-level" class="pixel-input" value="${card.level ?? 1}" />
            </div>
          </div>
          <div class="editor-field">
            <label>${i18n.t('editor_action.label_spawn_weight', { val: `<span id="ed-act-spawn-weight-val">${Number(card.spawnWeight ?? 1).toFixed(2)}</span>` })}</label>
            <input type="range" step="0.05" min="0.05" max="10" id="ed-act-spawn-weight" class="pixel-range" value="${Number(card.spawnWeight ?? 1)}" />
          </div>
          <div class="editor-field">
            <label>${i18n.t('editor_action.label_keywords')}</label>
            <div style="display:flex; flex-wrap:wrap; gap:4px; align-items:center; padding:4px 0;">
              ${kwChipsHtml}
              <button type="button" id="btn-act-kw-add" class="pixel-btn small secondary">+</button>
            </div>
          </div>
          <div class="editor-grid-2">
            <div class="editor-field">
              <label>${i18n.t('editor_action.label_parents')}</label>
              <button type="button" id="btn-act-parents" class="pixel-btn small secondary">
                ${i18n.t('editor_action.btn_parents', { val: escapeHtml(formatParentActions()) })}
              </button>
            </div>
            <div class="editor-field">
              <label>${i18n.t('editor_action.label_children')}</label>
              <button type="button" id="btn-act-children" class="pixel-btn small secondary">
                ${i18n.t('editor_action.btn_children', { val: escapeHtml(formatChildActions()) })}
              </button>
            </div>
          </div>
          <div class="editor-field">
            <label>${i18n.t('editor_action.label_part_levels')}</label>
            <button type="button" id="btn-act-bp-levels" class="pixel-btn small secondary">
              ${i18n.t('editor_action.btn_part_levels', { val: escapeHtml(formatPartLevels(card.bodyParts)) })}
            </button>
          </div>
          <div class="editor-grid-2">
            <div class="editor-field">
              <label>${i18n.t('editor_action.label_conds')}</label>
              <button type="button" id="btn-act-conds" class="pixel-btn small secondary">
                ${i18n.t('editor_action.btn_conds', { count: (card.conditions || []).length, val: escapeHtml(this.formatConditionSummary(card.conditions)) })}
              </button>
            </div>
            <div class="editor-field">
              <label>${i18n.t('editor_action.label_whitelist')}</label>
              <button type="button" id="btn-act-item-whitelist" class="pixel-btn small secondary">
                ${Array.isArray(card.itemWhitelist) && card.itemWhitelist.length > 0
        ? i18n.t('editor_action.whitelist_limited', {
          count: card.itemWhitelist.length,
          val: escapeHtml(
            card.itemWhitelist
              .map((iid) => {
                const it = this.drafts.itemCards.get(iid);
                return it ? i18n.resolve(it.name) : iid;
              })
              .join('、')
          )
        })
        : i18n.t('editor_action.whitelist_all')
      }
              </button>
            </div>
          </div>
          <div class="editor-field">
            <label>${i18n.t('editor_action.label_costume_changes')}</label>
            <div style="display:grid; grid-template-columns:repeat(4, minmax(0, 1fr)); gap:6px;">
              ${costumeChangesHtml}
            </div>
          </div>
          <div class="editor-field">
            <label>${i18n.t('editor_action.label_continue_prev')}</label>
            <label class="editor-check-row" style="display:inline-flex; align-items:center; gap:6px; font-weight:normal; cursor:pointer;">
              <input type="checkbox" id="ed-act-continue-prev" ${card.allowContinueFromPrevPhase ? 'checked' : ''} />
              <span>${i18n.t('editor_action.chk_continue_prev')}</span>
            </label>
          </div>
          <div class="editor-field">
            <label>${i18n.t('editor_action.label_next_event_bias')}</label>
            <div style="display:grid; grid-template-columns:repeat(3, minmax(0, 1fr)); gap:6px;">
              ${EVENT_IDS.map((ev) => {
                const evLabel = gameData.getVocabTerm('events', ev) || ev;
                const bVal = Number(card.nextPhaseEventBias?.[ev] ?? 0);
                return `<label style="display:flex; align-items:center; justify-content:space-between; gap:4px; font-size:0.74rem; font-weight:normal;">
                  <span>${escapeHtml(evLabel)}</span>
                  <input type="number" step="0.5" min="-10" max="10" class="pixel-input act-next-bias-input" data-ev="${ev}" value="${bVal || ''}" placeholder="0" style="width:62px;" />
                </label>`;
              }).join('')}
            </div>
          </div>
        </div>

        <details class="vocab-accordion char-accordion" data-sec="act_templates" ${this.expandedCharSections.has('act_templates') ? 'open' : ''}>
          <summary class="vocab-accordion-summary">
            <span>${i18n.t('editor_action.sec_templates')}</span>
            <span>(${(card.templates || []).length}) ▾</span>
          </summary>
          <div class="vocab-accordion-body" style="display:flex; flex-direction:column; gap:6px;">
            <div style="display:flex; justify-content:flex-end; gap:6px;">
              <button type="button" id="btn-preview-act-tpl-combo" class="pixel-btn small secondary" title="${escapeAttr(i18n.t('editor_action.title_preview_combo'))}">💬</button>
              <button type="button" id="btn-add-act-tpl" class="pixel-btn small secondary">${i18n.t('editor_char.btn_add_row')}</button>
            </div>
            <div class="pack-check-list" id="act-tpl-list-host">${tplRowsHtml}</div>
          </div>
        </details>
      </div>
    `;

    const syncFromForm = () => {
      const getEl = (sel) => container.querySelector(sel);
      const val = (sel) => getEl(sel)?.value ?? '';
      const clampedInt = (sel, min, max, def) => {
        const el = getEl(sel);
        const parsed = parseInt(el?.value ?? '', 10);
        const v = clamp(Number.isNaN(parsed) ? def : parsed, min, max);
        if (el && document.activeElement !== el) el.value = String(v);
        return v;
      };

      const newId = val('#ed-act-id').trim() || card.id;
      if (newId !== id) {
        this.drafts.actionCards.delete(id);
        this.editingId = newId;
      }
      card.id = newId;
      card.name = this.makeLocalized(val('#ed-act-name'), card.name);
      card.description = this.makeLocalized(val('#ed-act-desc'), card.description);
      card.actionType = normalizeActionCategory(val('#ed-act-type'));
      card.level = clampedInt('#ed-act-level', 1, 99, 1);
      const swEl = /** @type {HTMLInputElement | null} */ (getEl('#ed-act-spawn-weight'));
      const rawSw = parseFloat(swEl?.value ?? '');
      const sw = clamp(Number.isNaN(rawSw) ? 1 : rawSw, 0.05, 10);
      if (swEl && document.activeElement !== swEl) swEl.value = String(Number(sw.toFixed(2)));
      const swValLbl = getEl('#ed-act-spawn-weight-val');
      if (swValLbl) swValLbl.textContent = sw.toFixed(2);
      if (Math.abs(sw - 1) < 0.001) delete card.spawnWeight;
      else card.spawnWeight = Number(sw.toFixed(2));

      const contPrev = Boolean(/** @type {HTMLInputElement | null} */ (getEl('#ed-act-continue-prev'))?.checked);
      if (contPrev) card.allowContinueFromPrevPhase = true;
      else delete card.allowContinueFromPrevPhase;

      /** @type {Record<string, number>} */
      const nextBias = {};
      container.querySelectorAll('.act-next-bias-input').forEach((inp) => {
        const el = /** @type {HTMLInputElement} */ (inp);
        const ev = el.dataset.ev;
        const raw = parseFloat(el.value);
        if (ev && Number.isFinite(raw) && Math.abs(raw) >= 0.01) {
          nextBias[ev] = Number(clamp(raw, -10, 10).toFixed(2));
        }
      });
      if (Object.keys(nextBias).length > 0) card.nextPhaseEventBias = nextBias;
      else delete card.nextPhaseEventBias;

      const tplSels = Array.from(container.querySelectorAll('.act-tpl-select'));
      const tplWs = Array.from(container.querySelectorAll('.act-tpl-w'));
      card.templates = tplSels
        .map((el, i) => {
          const rawW = parseFloat(/** @type {HTMLInputElement} */(tplWs[i])?.value);
          const w = clamp(Number.isNaN(rawW) ? 1.0 : rawW, 0, 10);
          if (tplWs[i] && document.activeElement !== tplWs[i]) {
            /** @type {HTMLInputElement} */ (tplWs[i]).value = String(w);
          }
          const valLbl = container.querySelector(`.act-tpl-w-val[data-idx="${i}"]`);
          if (valLbl) valLbl.textContent = w.toFixed(1);
          return /** @type {[string, number]} */ ([/** @type {HTMLSelectElement} */ (el).value.trim(), Number(w.toFixed(1))]);
        })
        .filter((x) => String(x[0]).length > 0);

      normalizeActionCard(card);

      this.syncDraftIfChanged(this.drafts.actionCards, gameData.actionCards, card.id, card);
      this.renderStickyToolbar();
      return card;
    };

    container.querySelectorAll('.char-accordion').forEach((det) => {
      det.addEventListener('toggle', () => {
        const sec = /** @type {HTMLElement} */ (det).dataset.sec;
        if (!sec) return;
        if (/** @type {HTMLDetailsElement} */ (det).open) this.expandedCharSections.add(sec);
        else this.expandedCharSections.delete(sec);
      });
    });

    container.querySelectorAll('.btn-act-kw-remove').forEach((btn) => {
      btn.addEventListener('click', () => {
        soundFX.playCancel();
        syncFromForm();
        const kw = /** @type {HTMLElement} */ (btn).dataset.kw;
        card.keywords = (card.keywords || []).filter((k) => k !== kw);
        this.drafts.actionCards.set(card.id, card);
        this.render();
      });
    });

    container.querySelector('#btn-act-kw-add')?.addEventListener('click', () => {
      soundFX.playClick();
      syncFromForm();
      this.openTargetChecklistModal({
        title: i18n.t('editor_action.modal_kw_title', { name: i18n.resolve(card.name) || card.id }),
        selectedIds: card.keywords || [],
        excludeIds: ['observe_action'],
        excludeCategoryIds: ['garment_styles'],
        onConfirm: (checkedIds) => {
          card.keywords = checkedIds;
          this.drafts.actionCards.set(card.id, card);
          this.render();
        }
      });
    });

    container.querySelector('#btn-act-parents')?.addEventListener('click', () => {
      soundFX.playClick();
      syncFromForm();
      this.openActionParentModal(card, actionsMap, () => {
        this.drafts.actionCards.set(card.id, card);
        this.render();
      });
    });

    container.querySelector('#btn-act-children')?.addEventListener('click', () => {
      soundFX.playClick();
      syncFromForm();
      this.openActionChildModal(card, actionsMap, () => {
        this.render();
      });
    });

    container.querySelector('#btn-act-conds')?.addEventListener('click', () => {
      soundFX.playClick();
      syncFromForm();
      this.openConditionModal({
        title: i18n.t('editor_action.modal_cond_title', { name: i18n.resolve(card.name) || card.id }),
        targetObj: card,
        emptyHint: i18n.t('editor_action.modal_cond_empty'),
        onUpdated: () => {
          this.drafts.actionCards.set(card.id, card);
          this.render();
        }
      });
    });

    container.querySelector('#btn-act-item-whitelist')?.addEventListener('click', () => {
      soundFX.playClick();
      syncFromForm();
      this.openActionItemWhitelistModal(card, this.drafts.itemCards, () => {
        this.drafts.actionCards.set(card.id, card);
        this.render();
      });
    });

    container.querySelector('#btn-preview-act-tpl-combo')?.addEventListener('click', () => {
      soundFX.playClick();
      syncFromForm();
      this.openTemplatePreviewModal(card);
    });

    container.querySelectorAll('.btn-act-tpl-preview').forEach((btn) => {
      btn.addEventListener('click', () => {
        soundFX.playClick();
        syncFromForm();
        const idx = Number(/** @type {HTMLElement} */(btn).dataset.idx);
        const tplId = card.templates?.[idx]?.[0];
        const tpl = tplId ? tplMap.get(tplId) : null;
        if (tpl) {
          this.openTemplatePreviewModal(tpl);
        }
      });
    });

    container.querySelector('#btn-add-act-tpl')?.addEventListener('click', () => {
      soundFX.playClick();
      syncFromForm();
      const firstTplId = tplList[0]?.id || '';
      if (!Array.isArray(card.templates)) card.templates = [];
      card.templates.push([firstTplId, 1.0]);
      this.expandedCharSections.add('act_templates');
      this.drafts.actionCards.set(card.id, card);
      this.render();
    });

    container.querySelectorAll('.btn-del-act-tpl').forEach((btn) => {
      btn.addEventListener('click', () => {
        soundFX.playCancel();
        syncFromForm();
        const idx = Number(/** @type {HTMLElement} */(btn).dataset.idx);
        card.templates.splice(idx, 1);
        this.drafts.actionCards.set(card.id, card);
        this.render();
      });
    });

    container.querySelector('#btn-act-bp-levels')?.addEventListener('click', () => {
      soundFX.playClick();
      syncFromForm();
      this.openActionBodyPartLevelsModal(card, () => {
        this.drafts.actionCards.set(card.id, card);
        this.render();
      });
    });

    container.querySelectorAll('.btn-act-costume-toggle').forEach((btn) => {
      btn.addEventListener('click', () => {
        soundFX.playClick();
        syncFromForm();
        const slot = /** @type {HTMLElement} */ (btn).dataset.slot;
        if (!slot) return;
        const curMode = card.costumeChanges?.[slot] || '';
        const nextMode = curMode === '' ? 'wear' : curMode === 'wear' ? 'strip' : '';
        if (!card.costumeChanges || typeof card.costumeChanges !== 'object') {
          card.costumeChanges = {};
        }
        if (nextMode) card.costumeChanges[slot] = nextMode;
        else delete card.costumeChanges[slot];
        if (Object.keys(card.costumeChanges).length === 0) delete card.costumeChanges;
        this.drafts.actionCards.set(card.id, card);
        btn.textContent = costumeModeText(nextMode);
        btn.classList.remove('primary', 'danger', 'secondary');
        btn.classList.add(costumeModeBtnCls(nextMode));
        this.renderStickyToolbar();
      });
    });

    const actTplListHost = container.querySelector('#act-tpl-list-host');
    container.querySelectorAll('.act-tpl-select').forEach((sel) => {
      sel.addEventListener('change', () => {
        syncFromForm();
        this.drafts.actionCards.set(card.id, card);
        this.render();
      });
    });

    container.querySelectorAll('.act-tpl-text').forEach((el) => {
      const ta = /** @type {HTMLTextAreaElement} */ (el);
      const idx = Number(ta.dataset.idx);
      const tplId = card.templates?.[idx]?.[0];
      const tplObj = tplId ? tplMap.get(tplId) : null;
      if (!tplObj) return;
      const upd = (nextVal) => {
        tplObj.text = nextVal;
        this.commitWorkingTemplates(workingTemplates);
        const nextOptText = formatTplOptionLabel(tplObj, tplId);
        container.querySelectorAll('.act-tpl-select').forEach((sel) => {
          const opt = Array.from(/** @type {HTMLSelectElement} */(sel).options).find((o) => o.value === tplId);
          if (opt) opt.textContent = nextOptText;
        });
        container.querySelectorAll('.act-tpl-text').forEach((otherEl) => {
          const otherTa = /** @type {HTMLTextAreaElement} */ (otherEl);
          const otherIdx = Number(otherTa.dataset.idx);
          if (otherTa !== ta && card.templates?.[otherIdx]?.[0] === tplId) {
            otherTa.value = nextVal;
          }
        });
      };
      ta.addEventListener('input', () => upd(ta.value));
      this.attachTemplateTagPicker(actTplListHost, ta, pickerCatalog, upd);
    });

    container.querySelectorAll('input, textarea, select').forEach((el) => {
      if (el.classList.contains('picker-cat-select') || el.classList.contains('picker-token-select') || el.classList.contains('act-tpl-text') || el.classList.contains('act-tpl-select')) {
        return;
      }
      el.addEventListener('input', () => syncFromForm());
      el.addEventListener('change', () => syncFromForm());
      el.addEventListener('blur', () => syncFromForm());
    });

    container.querySelector('#btn-editor-back')?.addEventListener('click', () => {
      soundFX.playClick();
      syncFromForm();
      this.editingId = null;
      this.render();
    });

    container.querySelector('#btn-editor-export')?.addEventListener('click', () => {
      soundFX.playConfirm();
      syncFromForm();
      this.exportMergedCategoryJson('actions');
    });
  }

  renderItemEditor(container, id) {
    const item = this.getEditableClone(id, gameData.itemCards, this.drafts.itemCards);
    if (!item) {
      this.editingId = null;
      this.render();
      return;
    }
    normalizeItemCard(item);

    const actionsMap = this.getMergedMap(
      gameData.actionCards,
      this.drafts.actionCards,
      this.drafts.deleted.actionCards,
      this.drafts.order.actionCards
    );
    const buildActionSelectOpts = (curActId) => {
      const hasCur = Boolean(curActId) && actionsMap.has(curActId);
      const fallback = curActId && !hasCur ? `<option value="${escapeAttr(curActId)}" selected>${escapeHtml(curActId)}</option>` : '';
      const opts = Array.from(actionsMap.values())
        .filter((a) => a.id !== 'root')
        .map((a) => `<option value="${escapeAttr(a.id)}" ${a.id === curActId ? 'selected' : ''}>${escapeHtml(i18n.resolve(a.name))} (${escapeHtml(a.id)})</option>`)
        .join('');
      return `<option value="">${i18n.t('editor_item.opt_select_action')}</option>${fallback}${opts}`;
    };

    const hsTypeLabelMap = {
      hotspot_load: i18n.t('editor_item.hs_load'),
      hotspot_flat: i18n.t('editor_item.hs_flat'),
      hotspot_upright: i18n.t('editor_item.hs_upright')
    };
    const allowedHsArr = Array.isArray(item.allowedHotspotTypes) ? item.allowedHotspotTypes : [];
    const allowedHsSummary =
      allowedHsArr.length > 0
        ? allowedHsArr.map((t) => hsTypeLabelMap[t] || t).join('、')
        : i18n.t('editor_item.hs_none');
    const td = item.traitDelta || {};
    const pDelta = Array.isArray(td.personality) ? td.personality : [0, 0];
    const lDelta = Array.isArray(td.lifestyle) ? td.lifestyle : [0, 0];
    const dDelta = Array.isArray(td.libido) ? td.libido : [0, 0];
    const toPct = (pair) => ({
      left: clamp(((Number(pair[0] ?? 0) + 1) / 2) * 100, 0, 100),
      top: clamp(((1 - Number(pair[1] ?? 0)) / 2) * 100, 0, 100)
    });
    const pPos = toPct(pDelta);
    const lPos = toPct(lDelta);
    const dPos = toPct(dDelta);
    const actionRowsHtml = (Array.isArray(item.actionList) ? item.actionList : [])
      .map(
        ([actId, w], idx) => `
          <div class="tuple-card-row" style="margin-bottom:6px;">
            <div class="tuple-row">
              <select class="pixel-select decor-act-id" data-idx="${idx}" style="flex:1;">
                ${buildActionSelectOpts(actId)}
              </select>
              <button type="button" class="pixel-btn small danger btn-del-decor-act" data-idx="${idx}">×</button>
            </div>
            <div class="editor-field" style="margin-top:4px;">
              <label>${i18n.t('editor_char.label_weight_val', { val: `<span class="decor-act-w-val" data-idx="${idx}">${Number(w ?? 1).toFixed(1)}</span>` })}</label>
              <input type="range" step="0.1" min="0.1" max="10" class="pixel-range decor-act-w" data-idx="${idx}" value="${Number(w ?? 1)}" />
            </div>
          </div>`
      )
      .join('');

    const isPlaceable = item.itemType === 'decor' || item.itemType === 'toy';
    const isDecor = item.itemType === 'decor';

    container.innerHTML = `
      <div class="editor-header-bar">
        <button id="btn-editor-back" class="pixel-btn small secondary">${i18n.t('collection_modal.btn_back_list')}</button>
        ${this.isDevMode() ? `<button id="btn-editor-export" class="pixel-btn small primary">${i18n.t('collection_modal.btn_export_single')}</button>` : ''}
      </div>
      <div class="editor-form">
        <div class="editor-section">
          <div class="editor-section-title">${i18n.t('editor_item.sec_static')}</div>
          <div class="editor-grid-2">
            <div class="editor-field">
              <label>${i18n.t('editor_item.label_id')}</label>
              <input type="text" id="ed-item-id" class="pixel-input" value="${item.id}" />
            </div>
            <div class="editor-field">
              <label>${i18n.t('editor_action.label_name')}</label>
              <input type="text" id="ed-item-name" class="pixel-input" value="${i18n.resolve(item.name)}" />
            </div>
          </div>
          <div class="editor-field">
            <label>${i18n.t('editor_item.label_desc')}</label>
            <textarea id="ed-item-desc" class="pixel-textarea">${i18n.resolve(item.description)}</textarea>
          </div>
          <div class="editor-field">
            <label>${i18n.t('editor_item.label_type')}</label>
            <select id="ed-item-type" class="pixel-select" ${this.isDevMode() ? '' : 'disabled'}>
              <option value="costume" ${item.itemType === 'costume' ? 'selected' : ''}>${i18n.t('editor_ui.item_type_costume')}</option>
              <option value="decor" ${item.itemType === 'decor' ? 'selected' : ''}>${i18n.t('editor_ui.item_type_decor')}</option>
              <option value="toy" ${item.itemType === 'toy' ? 'selected' : ''}>${i18n.t('editor_ui.item_type_toy')}</option>
            </select>
          </div>
          <div id="ed-item-costume-fields" class="editor-grid-2" style="${item.itemType === 'costume' ? '' : 'display:none;'}">
            <div class="editor-field">
              <label>${i18n.t('editor_item.label_slot')}</label>
              <select id="ed-item-slot" class="pixel-select">
                <option value="" ${!item.equipSlot ? 'selected' : ''}>${i18n.t('editor_item.slot_none')}</option>
                <option value="top" ${item.equipSlot === 'top' ? 'selected' : ''}>${i18n.t('editor_item.slot_fmt', { id: 'top', label: i18n.t('dev_tools.slot_top') })}</option>
                <option value="bottom" ${item.equipSlot === 'bottom' ? 'selected' : ''}>${i18n.t('editor_item.slot_fmt', { id: 'bottom', label: i18n.t('dev_tools.slot_bottom') })}</option>
                <option value="bra" ${item.equipSlot === 'bra' ? 'selected' : ''}>${i18n.t('editor_item.slot_fmt', { id: 'bra', label: i18n.t('dev_tools.slot_bra') })}</option>
                <option value="panties" ${item.equipSlot === 'panties' ? 'selected' : ''}>${i18n.t('editor_item.slot_fmt', { id: 'panties', label: i18n.t('dev_tools.slot_panties') })}</option>
              </select>
            </div>
            <div class="editor-field">
              <label>${i18n.t('editor_item.label_garment_style')}</label>
              <select id="ed-item-style" class="pixel-select">
                ${gameData.getGarmentStyles().map(
      (s) =>
        `<option value="${s.id}" ${(item.garmentStyle || 'elastic_waist') === s.id ? 'selected' : ''}>${s.label}</option>`
    ).join('')}
              </select>
            </div>
          </div>
          <div id="ed-item-toy-fields" class="editor-grid-2" style="${item.itemType === 'toy' ? '' : 'display:none;'}">
            <div class="editor-field">
              <label>${i18n.t('editor_item.label_rod_size')}</label>
              <input id="ed-item-rod-size" class="pixel-input" type="number" min="1.0" max="5.0" step="0.1" value="${Math.min(5, Math.max(1, Number(item.rodSize ?? 1))).toFixed(1)}" />
            </div>
            <div class="editor-field">
              <label>${i18n.t('editor_item.label_stim_weight')}</label>
              <input id="ed-item-stim-weight" class="pixel-input" type="number" min="0.0" max="10.0" step="0.1" value="${Math.min(10, Math.max(0, Number(item.stimulationWeight ?? 0))).toFixed(1)}" />
            </div>
          </div>
          <div id="ed-item-placeable-fields" style="${isPlaceable ? 'display:flex; flex-direction:column; gap:7px;' : 'display:none;'}">
            <div class="editor-grid-2">
              <div class="editor-field">
                <label>${i18n.t('editor_item.label_rarity')}</label>
                <select id="ed-item-rarity" class="pixel-select">
                  <option value="0" ${Number(item.rarity ?? 0) === 0 ? 'selected' : ''}>${i18n.t('editor_item.rarity_0')}</option>
                  <option value="1" ${Number(item.rarity ?? 0) === 1 ? 'selected' : ''}>${i18n.t('editor_item.rarity_1')}</option>
                  <option value="2" ${Number(item.rarity ?? 0) === 2 ? 'selected' : ''}>${i18n.t('editor_item.rarity_2')}</option>
                  <option value="3" ${Number(item.rarity ?? 0) === 3 ? 'selected' : ''}>${i18n.t('editor_item.rarity_3')}</option>
                </select>
              </div>
              <div class="editor-field">
                <label>${i18n.t('editor_item.label_price')}</label>
                <input id="ed-item-price" class="pixel-input" type="number" min="1" step="1" value="${Math.max(1, Math.round(Number(item.price ?? 1)))}" />
              </div>
            </div>
            <div class="editor-field">
              <label>${i18n.t('editor_item.label_hs_types')}</label>
              <button type="button" id="btn-item-hstypes" class="pixel-btn small secondary">
                ${i18n.t('editor_item.btn_hs_types', { count: allowedHsArr.length, val: escapeHtml(allowedHsSummary) })}
              </button>
            </div>
          </div>
          <div id="ed-item-decor-fields" style="${isDecor ? 'display:flex; flex-direction:column; gap:7px;' : 'display:none;'}">
            <div class="editor-field">
              <label>${i18n.t('editor_item.label_scope')}</label>
              <button type="button" id="btn-decor-scope" class="pixel-btn small ${item.scope === 'scene' ? 'primary' : 'secondary'}">${i18n.t('editor_item.btn_scope', { val: item.scope === 'scene' ? i18n.t('editor_item.scope_scene') : i18n.t('editor_item.scope_hotspot') })}</button>
            </div>
            <div class="editor-grid-2">
              <div class="editor-field">
                <label>${i18n.t('editor_item.label_triggers')}</label>
                <input id="ed-decor-triggers" class="pixel-input" type="number" min="0" step="1" value="${Math.max(0, Math.round(Number(item.triggerCount ?? 1)))}" />
              </div>
              <div class="editor-field">
                <label>${i18n.t('editor_item.label_duration')}</label>
                <input id="ed-decor-duration" class="pixel-input" type="number" min="0" step="1" value="${Math.max(0, Math.round(Number(item.durationPhases ?? 1)))}" />
              </div>
            </div>
            <div class="editor-section-title">
              <span>${i18n.t('editor_item.sec_trait_delta')}</span>
              <button type="button" id="btn-reset-decor-traits" class="pixel-btn small secondary">${i18n.t('editor_item.btn_zero')}</button>
            </div>
            <div class="quadrant-trio-grid">
              <div class="quadrant-card">
                <div class="quadrant-pad-stage">
                  <span class="quadrant-axis-ext top">${i18n.t('dev_tools.trait_personality_top')}</span>
                  <span class="quadrant-axis-ext left">${i18n.t('dev_tools.trait_personality_left')}</span>
                  <div id="decor-personality-pad" class="xy-pad-box compact-pad">
                    <div class="xy-axis-h"></div>
                    <div class="xy-axis-v"></div>
                    <div id="decor-personality-reticle" class="xy-reticle" style="left:${pPos.left}%; top:${pPos.top}%;"></div>
                  </div>
                  <span class="quadrant-axis-ext right">${i18n.t('dev_tools.trait_personality_right')}</span>
                  <span class="quadrant-axis-ext bottom">${i18n.t('dev_tools.trait_personality_bottom')}</span>
                </div>
                <div id="decor-personality-readout" class="quadrant-sub-readout">
                  ${i18n.t('editor_item.axis_personality')} (${Number(pDelta[0]).toFixed(2)}, ${Number(pDelta[1]).toFixed(2)})
                </div>
              </div>
              <div class="quadrant-card">
                <div class="quadrant-pad-stage">
                  <span class="quadrant-axis-ext top">${i18n.t('dev_tools.trait_lifestyle_top')}</span>
                  <span class="quadrant-axis-ext left">${i18n.t('dev_tools.trait_lifestyle_left')}</span>
                  <div id="decor-lifestyle-pad" class="xy-pad-box compact-pad">
                    <div class="xy-axis-h"></div>
                    <div class="xy-axis-v"></div>
                    <div id="decor-lifestyle-reticle" class="xy-reticle" style="left:${lPos.left}%; top:${lPos.top}%;"></div>
                  </div>
                  <span class="quadrant-axis-ext right">${i18n.t('dev_tools.trait_lifestyle_right')}</span>
                  <span class="quadrant-axis-ext bottom">${i18n.t('dev_tools.trait_lifestyle_bottom')}</span>
                </div>
                <div id="decor-lifestyle-readout" class="quadrant-sub-readout">
                  ${i18n.t('editor_item.axis_lifestyle')} (${Number(lDelta[0]).toFixed(2)}, ${Number(lDelta[1]).toFixed(2)})
                </div>
              </div>
              <div class="quadrant-card">
                <div class="quadrant-pad-stage">
                  <span class="quadrant-axis-ext top">${i18n.t('dev_tools.trait_libido_top')}</span>
                  <span class="quadrant-axis-ext left">${i18n.t('dev_tools.trait_libido_left')}</span>
                  <div id="decor-libido-pad" class="xy-pad-box compact-pad">
                    <div class="xy-axis-h"></div>
                    <div class="xy-axis-v"></div>
                    <div id="decor-libido-reticle" class="xy-reticle" style="left:${dPos.left}%; top:${dPos.top}%;"></div>
                  </div>
                  <span class="quadrant-axis-ext right">${i18n.t('dev_tools.trait_libido_right')}</span>
                  <span class="quadrant-axis-ext bottom">${i18n.t('dev_tools.trait_libido_bottom')}</span>
                </div>
                <div id="decor-libido-readout" class="quadrant-sub-readout">
                  ${i18n.t('editor_item.axis_libido')} (${Number(dDelta[0]).toFixed(2)}, ${Number(dDelta[1]).toFixed(2)})
                </div>
              </div>
            </div>
            <div class="editor-grid-2">
              <div class="editor-field"><label>${i18n.t('editor_item.label_exp_flat')}</label><input id="ed-decor-exp-flat" class="pixel-input" type="number" step="1" value="${Math.round(Number(item.expDeltaFlat ?? 0))}" /></div>
              <div class="editor-field"><label>${i18n.t('editor_item.label_exp_pct')}</label><input id="ed-decor-exp-pct" class="pixel-input" type="number" step="1" value="${Math.round(Number(item.expDeltaPct ?? 0))}" /></div>
              <div class="editor-field"><label>${i18n.t('editor_item.label_aw_flat')}</label><input id="ed-decor-aw-flat" class="pixel-input" type="number" step="1" value="${Math.round(Number(item.awarenessDeltaFlat ?? 0))}" /></div>
              <div class="editor-field"><label>${i18n.t('editor_item.label_aw_pct')}</label><input id="ed-decor-aw-pct" class="pixel-input" type="number" step="1" value="${Math.round(Number(item.awarenessDeltaPct ?? 0))}" /></div>
            </div>
            <details class="vocab-accordion char-accordion" data-sec="decor_actions" ${this.expandedCharSections.has('decor_actions') ? 'open' : ''}>
              <summary class="vocab-accordion-summary">
                <span>${i18n.t('editor_item.sec_actions')}</span>
                <span>(${(item.actionList || []).length}) ▾</span>
              </summary>
              <div class="vocab-accordion-body">
                ${actionRowsHtml}
                <button type="button" id="btn-add-decor-act" class="pixel-btn small secondary full-width">${i18n.t('editor_item.btn_add_action')}</button>
              </div>
            </details>
          </div>
        </div>
      </div>
    `;

    const syncFromForm = () => {
      const val = (sel) => container.querySelector(sel)?.value ?? '';
      const newId = val('#ed-item-id').trim() || item.id;
      if (newId !== id) {
        this.drafts.itemCards.delete(id);
        this.editingId = newId;
      }
      item.id = newId;
      item.name = this.makeLocalized(val('#ed-item-name'), item.name);
      item.description = this.makeLocalized(val('#ed-item-desc'), item.description);
      item.itemType = val('#ed-item-type');
      delete item.usageMode;

      const isCostume = item.itemType === 'costume';
      const isToy = item.itemType === 'toy';
      const isDecorNow = item.itemType === 'decor';
      const isPlaceableNow = isToy || isDecorNow;
      const costumeFieldsEl = container.querySelector('#ed-item-costume-fields');
      if (costumeFieldsEl) {
        /** @type {HTMLElement} */ (costumeFieldsEl).style.display = isCostume ? '' : 'none';
      }
      const toyFieldsEl = container.querySelector('#ed-item-toy-fields');
      if (toyFieldsEl) {
        /** @type {HTMLElement} */ (toyFieldsEl).style.display = isToy ? '' : 'none';
      }
      const placeableFieldsEl = container.querySelector('#ed-item-placeable-fields');
      if (placeableFieldsEl) {
        /** @type {HTMLElement} */ (placeableFieldsEl).style.display = isPlaceableNow ? 'flex' : 'none';
      }
      const decorFieldsEl = container.querySelector('#ed-item-decor-fields');
      if (decorFieldsEl) {
        /** @type {HTMLElement} */ (decorFieldsEl).style.display = isDecorNow ? 'flex' : 'none';
      }

      if (isCostume) {
        const slotVal = val('#ed-item-slot');
        item.equipSlot = slotVal || undefined;
        item.garmentStyle = /** @type {any} */ (val('#ed-item-style') || 'elastic_waist');
      } else {
        item.equipSlot = undefined;
        item.garmentStyle = undefined;
      }
      if (isToy) {
        const rawRod = Number(val('#ed-item-rod-size'));
        const rawStim = Number(val('#ed-item-stim-weight'));
        item.rodSize = Number((Number.isFinite(rawRod) ? Math.min(5, Math.max(1, rawRod)) : 1).toFixed(1));
        item.stimulationWeight = Number((Number.isFinite(rawStim) ? Math.min(10, Math.max(0, rawStim)) : 0).toFixed(1));
      } else {
        item.rodSize = undefined;
        item.stimulationWeight = undefined;
      }
      if (isPlaceableNow) {
        item.rarity = clamp(Math.round(Number(val('#ed-item-rarity')) || 0), 0, 3);
        item.price = Math.max(1, Math.round(Number(val('#ed-item-price')) || 1));
      }
      if (isDecorNow) {
        item.triggerCount = Math.max(0, Math.round(Number(val('#ed-decor-triggers')) || 0));
        item.durationPhases = Math.max(0, Math.round(Number(val('#ed-decor-duration')) || 0));
        item.expDeltaFlat = Math.round(Number(val('#ed-decor-exp-flat')) || 0);
        item.expDeltaPct = Math.round(Number(val('#ed-decor-exp-pct')) || 0);
        item.awarenessDeltaFlat = Math.round(Number(val('#ed-decor-aw-flat')) || 0);
        item.awarenessDeltaPct = Math.round(Number(val('#ed-decor-aw-pct')) || 0);
        const actSels = Array.from(container.querySelectorAll('.decor-act-id'));
        item.actionList = actSels
          .map((el, i) => {
            const actId = /** @type {HTMLSelectElement} */ (el).value.trim();
            const wEl = /** @type {HTMLInputElement | null} */ (container.querySelector(`.decor-act-w[data-idx="${i}"]`));
            const w = Number(clamp(parseFloat(wEl?.value ?? '1') || 1, 0.1, 10).toFixed(1));
            const lbl = container.querySelector(`.decor-act-w-val[data-idx="${i}"]`);
            if (lbl) lbl.textContent = w.toFixed(1);
            return /** @type {[string, number]} */ ([actId, w]);
          })
          .filter((e) => e[0].length > 0);
      }
      normalizeItemCard(item);
      delete item.stripMethod;
      delete item.tags;

      this.syncDraftIfChanged(this.drafts.itemCards, gameData.itemCards, item.id, item);
      this.renderStickyToolbar();
      return item;
    };

    container.querySelectorAll('input, textarea, select').forEach((el) => {
      el.addEventListener('input', () => syncFromForm());
      el.addEventListener('change', () => syncFromForm());
    });

    container.querySelector('#btn-item-hstypes')?.addEventListener('click', () => {
      soundFX.playClick();
      syncFromForm();
      this.openTargetChecklistModal({
        title: i18n.t('editor_item.modal_hs_types_title', { name: i18n.resolve(item.name) || item.id }),
        selectedIds: item.allowedHotspotTypes || [],
        onlyCategoryIds: ['hotspots'],
        onConfirm: (nextIds) => {
          item.allowedHotspotTypes = nextIds;
          this.drafts.itemCards.set(item.id, item);
          this.render();
        }
      });
    });

    const bindDecorQuadrantPad = (padSel, reticleSel, readoutSel, labelPrefix, stateKey) => {
      const padEl = container.querySelector(padSel);
      if (!padEl) return;
      this.bindInteractiveXYPad(padEl, (normX, normY) => {
        const nx = Number(clamp(normX * 2 - 1, -1, 1).toFixed(2));
        const ny = Number(clamp(1 - normY * 2, -1, 1).toFixed(2));
        if (!item.traitDelta || typeof item.traitDelta !== 'object') {
          item.traitDelta = { personality: [0, 0], lifestyle: [0, 0], libido: [0, 0] };
        }
        item.traitDelta[stateKey] = [nx, ny];
        const reticle = /** @type {HTMLElement | null} */ (container.querySelector(reticleSel));
        if (reticle) {
          reticle.style.left = `${((nx + 1) / 2) * 100}%`;
          reticle.style.top = `${((1 - ny) / 2) * 100}%`;
        }
        const readout = container.querySelector(readoutSel);
        if (readout) {
          readout.textContent = `${labelPrefix} (${nx.toFixed(2)}, ${ny.toFixed(2)})`;
        }
        syncFromForm();
      });
    };

    bindDecorQuadrantPad('#decor-personality-pad', '#decor-personality-reticle', '#decor-personality-readout', i18n.t('editor_item.axis_personality'), 'personality');
    bindDecorQuadrantPad('#decor-lifestyle-pad', '#decor-lifestyle-reticle', '#decor-lifestyle-readout', i18n.t('editor_item.axis_lifestyle'), 'lifestyle');
    bindDecorQuadrantPad('#decor-libido-pad', '#decor-libido-reticle', '#decor-libido-readout', i18n.t('editor_item.axis_libido'), 'libido');

    container.querySelector('#btn-reset-decor-traits')?.addEventListener('click', () => {
      soundFX.playClick();
      item.traitDelta = { personality: [0, 0], lifestyle: [0, 0], libido: [0, 0] };
      this.drafts.itemCards.set(item.id, item);
      this.render();
    });

    container.querySelectorAll('.char-accordion').forEach((det) => {
      det.addEventListener('toggle', () => {
        const sec = /** @type {HTMLElement} */ (det).dataset.sec;
        if (!sec) return;
        if (/** @type {HTMLDetailsElement} */ (det).open) {
          this.expandedCharSections.add(sec);
        } else {
          this.expandedCharSections.delete(sec);
        }
      });
    });

    container.querySelector('#btn-decor-scope')?.addEventListener('click', () => {
      soundFX.playClick();
      syncFromForm();
      item.scope = item.scope === 'scene' ? 'hotspot' : 'scene';
      this.drafts.itemCards.set(item.id, item);
      this.render();
    });

    container.querySelector('#btn-add-decor-act')?.addEventListener('click', () => {
      soundFX.playClick();
      syncFromForm();
      const firstAct = Array.from(actionsMap.keys()).find((k) => k !== 'root') || '';
      if (!firstAct) return;
      if (!Array.isArray(item.actionList)) item.actionList = [];
      item.actionList.push([firstAct, 1.0]);
      this.drafts.itemCards.set(item.id, item);
      this.render();
    });

    container.querySelectorAll('.btn-del-decor-act').forEach((btn) => {
      btn.addEventListener('click', () => {
        soundFX.playCancel();
        syncFromForm();
        const idx = Number(/** @type {HTMLElement} */ (btn).dataset.idx);
        if (Array.isArray(item.actionList)) item.actionList.splice(idx, 1);
        this.drafts.itemCards.set(item.id, item);
        this.render();
      });
    });

    container.querySelector('#btn-editor-back')?.addEventListener('click', () => {
      soundFX.playClick();
      syncFromForm();
      this.editingId = null;
      this.render();
    });

    container.querySelector('#btn-editor-export')?.addEventListener('click', () => {
      soundFX.playConfirm();
      syncFromForm();
      this.exportMergedCategoryJson('items');
    });
  }

  bindInteractiveXYPad(box, onMove) {
    let dragging = false;

    const updateFromPointer = (clientX, clientY) => {
      const rect = box.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const normX = clamp((clientX - rect.left) / rect.width, 0, 1);
      const normY = clamp((clientY - rect.top) / rect.height, 0, 1);
      onMove(normX, normY);
    };

    box.addEventListener('pointerdown', (e) => {
      dragging = true;
      box.setPointerCapture(e.pointerId);
      updateFromPointer(e.clientX, e.clientY);
    });

    box.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      updateFromPointer(e.clientX, e.clientY);
    });

    box.addEventListener('pointerup', (e) => {
      if (!dragging) return;
      dragging = false;
      box.releasePointerCapture(e.pointerId);
    });

    box.addEventListener('pointercancel', () => {
      dragging = false;
    });
  }

  bindColorPair(container, pickerSel, textSel, onSync) {
    const picker = container.querySelector(pickerSel);
    const text = container.querySelector(textSel);
    if (!picker || !text) return;

    picker.addEventListener('input', () => {
      text.value = picker.value;
      onSync();
    });
    text.addEventListener('input', () => {
      if (/^#[0-9a-fA-F]{6}$/.test(text.value.trim())) {
        picker.value = text.value.trim();
      }
      onSync();
    });
  }

  /**
   * 依年齡生成常見範圍內的女性身高與體重（Box-Muller 常態分佈 + 年齡別成長曲線與 BMI 關聯）
   * @param {number} rawAge
   * @returns {{ heightCm: number, weightKg: number, skinTone: number, hairColor: string, eyeColor: string, breastSize: number, nippleAppearance: number, labiaAppearance: number }}
   */
  generateRandomBodyStatsByAge(rawAge) {
    const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
    const age = clamp(Number.isFinite(rawAge) ? rawAge : 16, 8, 28);

    // [年齡, 平均身高(cm), 身高標準差, 平均BMI, BMI標準差]
    const curve = [
      [8, 128.0, 5.2, 16.0, 1.3],
      [10, 140.0, 5.8, 17.0, 1.5],
      [12, 151.0, 5.8, 18.2, 1.6],
      [14, 156.5, 5.2, 19.2, 1.6],
      [16, 158.5, 5.0, 19.8, 1.7],
      [18, 159.5, 5.0, 20.2, 1.8],
      [28, 159.5, 5.0, 20.4, 1.9]
    ];

    let lower = curve[0];
    let upper = curve[curve.length - 1];
    for (let i = 0; i < curve.length - 1; i++) {
      if (age >= curve[i][0] && age <= curve[i + 1][0]) {
        lower = curve[i];
        upper = curve[i + 1];
        break;
      }
    }
    const span = upper[0] - lower[0];
    const t = span > 0 ? (age - lower[0]) / span : 0;
    const lerp = (a, b) => a + (b - a) * t;

    const meanH = lerp(lower[1], upper[1]);
    const stdH = lerp(lower[2], upper[2]);
    const meanBmi = lerp(lower[3], upper[3]);
    const stdBmi = lerp(lower[4], upper[4]);

    const sampleGaussian = (limit = 2.0) => {
      const u1 = Math.max(1e-7, Math.random());
      const u2 = Math.random();
      const z = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
      return clamp(z, -limit, limit);
    };

    const heightCm = Math.round(clamp(meanH + sampleGaussian(2.1) * stdH, 80, 200));
    const bmiZ = sampleGaussian(1.9);
    const bmi = clamp(meanBmi + bmiZ * stdBmi, 14.5, 25.5);
    const heightM = heightCm / 100;
    const weightKg = Math.round(clamp(bmi * heightM * heightM, 10, 90));

    const pickWeightedIdx = (weights) => {
      const total = weights.reduce((s, w) => s + w, 0);
      let roll = Math.random() * total;
      for (let i = 0; i < weights.length; i++) {
        roll -= weights[i];
        if (roll <= 0) return i;
      }
      return weights.length - 1;
    };

    const sampleDiscreteStage = (minVal, maxVal, meanVal, stdVal) => {
      const weights = [];
      for (let v = minVal; v <= maxVal; v++) {
        const z = (v - meanVal) / Math.max(0.25, stdVal);
        weights.push(Math.exp(-0.5 * z * z));
      }
      return minVal + pickWeightedIdx(weights);
    };

    const skinTone = pickWeightedIdx([4, 4, 2, 1]);
    const hairPalette = [
      '#241c1a', '#3d2b24', '#5a3b2c', '#7c5338', '#a37249',
      '#d8b582', '#e6d2b5', '#c85a48', '#8b3e52', '#4c5778', '#d9d4dc'
    ];
    const eyePalette = [
      '#2f2421', '#5a3a29', '#8a5d36', '#4a709c', '#5b8a72',
      '#7b5b8c', '#b54a4a', '#c9933b'
    ];
    const lipPalette = ['#eea0a5', '#e48b8d', '#d86868', '#cf5360', '#e8969e', '#c9626b'];
    const hairColor = hairPalette[Math.floor(Math.random() * hairPalette.length)];
    const eyeColor = eyePalette[Math.floor(Math.random() * eyePalette.length)];
    const lipColor = lipPalette[Math.floor(Math.random() * lipPalette.length)];

    // 整合相關演算法：年齡成熟度 mat × BMI 體態偏差 bmiZ × 乳房尺寸連鎖
    const mat = clamp((age - 8) / 14, 0, 1);
    const breastSize = sampleDiscreteStage(0, 4, mat * 2.35 + bmiZ * 0.55, 0.85);
    const nippleAppearance = sampleDiscreteStage(
      -1,
      3,
      -0.3 + mat * 1.65 + (breastSize - 1.5) * 0.28,
      0.8
    );
    const labiaAppearance = sampleDiscreteStage(0, 3, mat * 1.65 + bmiZ * 0.25, 0.75);

    return {
      heightCm,
      weightKg,
      skinTone,
      hairColor,
      eyeColor,
      lipColor,
      breastSize,
      nippleAppearance,
      labiaAppearance
    };
  }
}
