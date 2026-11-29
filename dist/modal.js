import { soundFX } from './audio.js';
import { i18n } from './i18n.js';

/**
 * @typedef {'compact' | 'full' | 'stacked' | 'locked' | 'danger' | 'bulk-actions' | 'top'} ModalTag
 */

/**
 * 統一標籤化彈出視窗管理器 (ModalManager)
 * 透過 tags 區分尺寸 (compact / full)、堆疊 (stacked)、防誤觸鎖定 (locked)、警示 (danger) 與標頭批量按鈕 (bulk-actions)。
 */
export class ModalManager {
  /** @type {Array<{ backdrop: HTMLElement, dialog: HTMLElement, body: HTMLElement, tags: string[], onClose: (() => void) | null }>} */
  stack = [];

  /** @type {{ backdrop: HTMLElement, dialog: HTMLElement, body: HTMLElement, tags: string[], onClose: (() => void) | null } | null} */
  baseEntry = null;

  /** @type {boolean} */
  baseListenersBound = false;

  /** @type {ReturnType<typeof setTimeout> | null} */
  baseCloseTimer = null;

  escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  ensureBaseListeners() {
    if (this.baseListenersBound) return;
    const backdrop = document.getElementById('modal-backdrop');
    const closeBtn = document.getElementById('modal-close-btn');
    if (!backdrop) return;

    closeBtn?.addEventListener('click', () => {
      if (!this.baseEntry || this.baseEntry.tags.includes('locked')) return;
      soundFX.playCancel();
      this.closeBase();
    });

    backdrop.addEventListener('click', (e) => {
      if (e.target !== backdrop) return;
      if (!this.baseEntry || this.baseEntry.tags.includes('locked')) return;
      soundFX.playCancel();
      this.closeBase();
    });

    this.baseListenersBound = true;
  }

  applyHeaderActions(headerEl, closeBtnEl, tags, { onSelectAll = null, onClearAll = null } = {}) {
    if (!headerEl) return;
    headerEl.querySelector('.modal-header-actions')?.remove();

    const isLocked = tags.includes('locked');
    const hasBulk = tags.includes('bulk-actions');

    if (closeBtnEl) {
      closeBtnEl.classList.toggle('hidden', isLocked);
    }

    if (!hasBulk && !closeBtnEl) return;
    if (hasBulk) {
      const actions = document.createElement('div');
      actions.className = 'modal-header-actions';
      actions.innerHTML = `
        <button type="button" class="pixel-btn small secondary modal-bulk-select-all">${this.escapeHtml(i18n.t('common.select_all'))}</button>
        <button type="button" class="pixel-btn small secondary modal-bulk-clear-all">${this.escapeHtml(i18n.t('common.clear_all'))}</button>
      `;
      if (closeBtnEl && closeBtnEl.parentElement === headerEl) {
        headerEl.insertBefore(actions, closeBtnEl);
      } else {
        headerEl.appendChild(actions);
      }
      actions.querySelector('.modal-bulk-select-all')?.addEventListener('click', () => {
        soundFX.playClick();
        onSelectAll?.();
      });
      actions.querySelector('.modal-bulk-clear-all')?.addEventListener('click', () => {
        soundFX.playClick();
        onClearAll?.();
      });
    }
  }

  applyAttributes(backdrop, dialog, type, tags, maxWidth = '') {
    const tagStr = tags.join(' ');
    backdrop.dataset.modalType = type;
    backdrop.dataset.modalTags = tagStr;
    dialog.dataset.modalType = type;
    dialog.dataset.modalTags = tagStr;
    dialog.style.maxWidth = maxWidth || '';
  }

  /**
   * 開啟彈出視窗
   * @param {{
   *   title: string,
   *   type?: string,
   *   tags?: ModalTag[],
   *   html?: string,
   *   maxWidth?: string,
   *   onClose?: (() => void) | null,
   *   onSelectAll?: (() => void) | null,
   *   onClearAll?: (() => void) | null
   * }} opts
   */
  open({
    title,
    type = 'default',
    tags = ['compact'],
    html = '',
    maxWidth = '',
    onClose = null,
    onSelectAll = null,
    onClearAll = null
  }) {
    this.ensureBaseListeners();
    const normTags = Array.from(new Set(tags));
    const isStacked = normTags.includes('stacked');

    if (!isStacked) {
      this.closeStackedAll();
      const backdrop = document.getElementById('modal-backdrop');
      const dialog = /** @type {HTMLElement | null} */ (backdrop?.querySelector('.modal-dialog'));
      const headerEl = /** @type {HTMLElement | null} */ (backdrop?.querySelector('.modal-header'));
      const titleEl = document.getElementById('modal-title');
      const closeBtnEl = document.getElementById('modal-close-btn');
      const bodyEl = document.getElementById('modal-body');

      if (!backdrop || !dialog || !bodyEl) {
        throw new Error('Modal backdrop structure not found in DOM.');
      }

      if (titleEl) titleEl.textContent = title;
      if (closeBtnEl) closeBtnEl.textContent = i18n.t('common.close');
      bodyEl.innerHTML = html;

      if (this.baseCloseTimer) {
        clearTimeout(this.baseCloseTimer);
        this.baseCloseTimer = null;
      }
      backdrop.classList.remove('is-closing');
      this.applyAttributes(backdrop, dialog, type, normTags, maxWidth);
      this.applyHeaderActions(headerEl, closeBtnEl, normTags, { onSelectAll, onClearAll });
      backdrop.classList.add('hidden');
      void backdrop.offsetWidth;
      backdrop.classList.remove('hidden');

      this.baseEntry = { backdrop, dialog, body: bodyEl, tags: normTags, onClose };
      return {
        backdrop,
        dialog,
        body: bodyEl,
        close: () => this.closeBase()
      };
    }

    const host = document.getElementById('modal-backdrop')?.parentElement || document.body;
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop modal-stacked';
    backdrop.style.zIndex = String(95 + this.stack.length * 2);

    const closeText = i18n.t('common.close');
    backdrop.innerHTML = `
      <div class="modal-dialog pixel-panel">
        <header class="modal-header">
          <h3 class="modal-title">${this.escapeHtml(title)}</h3>
          <button type="button" class="pixel-btn small danger modal-stacked-close">${this.escapeHtml(closeText)}</button>
        </header>
        <div class="modal-body">${html}</div>
      </div>
    `;

    const dialog = /** @type {HTMLElement} */ (backdrop.querySelector('.modal-dialog'));
    const headerEl = /** @type {HTMLElement | null} */ (backdrop.querySelector('.modal-header'));
    const closeBtnEl = /** @type {HTMLElement | null} */ (backdrop.querySelector('.modal-stacked-close'));
    const bodyEl = /** @type {HTMLElement} */ (backdrop.querySelector('.modal-body'));

    this.applyAttributes(backdrop, dialog, type, normTags, maxWidth);
    this.applyHeaderActions(headerEl, closeBtnEl, normTags, { onSelectAll, onClearAll });

    const entry = { backdrop, dialog, body: bodyEl, tags: normTags, onClose };
    this.stack.push(entry);
    host.appendChild(backdrop);

    const closeThis = () => this.closeEntry(entry);

    closeBtnEl?.addEventListener('click', () => {
      if (normTags.includes('locked')) return;
      soundFX.playCancel();
      closeThis();
    });

    backdrop.addEventListener('click', (e) => {
      if (e.target !== backdrop) return;
      if (normTags.includes('locked')) return;
      soundFX.playCancel();
      closeThis();
    });

    return {
      backdrop,
      dialog,
      body: bodyEl,
      close: closeThis
    };
  }

  /**
   * 統一二次確認彈窗（預設以 stacked 疊加於原視窗上方，不破壞下層捲動狀態）
   * @param {{
   *   title: string,
   *   message: string,
   *   confirmLabel?: string,
   *   cancelLabel?: string,
   *   tags?: ModalTag[],
   *   onConfirm: () => void | Promise<void>,
   *   onCancel?: (() => void) | null
   * }} opts
   */
  openConfirm({
    title,
    message,
    confirmLabel = undefined,
    cancelLabel = undefined,
    tags = ['compact', 'locked', 'stacked', 'danger'],
    onConfirm,
    onCancel = null
  }) {
    const html = `
      <div class="settings-form">
        <p id="confirm-modal-message" class="setting-desc"></p>
        <div class="modal-action-grid">
          <button type="button" id="btn-confirm-cancel" class="pixel-btn secondary small"></button>
          <button type="button" id="btn-confirm-ok" class="pixel-btn danger small"></button>
        </div>
      </div>
    `;
    const modal = this.open({ title, type: 'confirm', tags, html });
    const msgEl = modal.body.querySelector('#confirm-modal-message');
    const cancelBtn = modal.body.querySelector('#btn-confirm-cancel');
    const okBtn = modal.body.querySelector('#btn-confirm-ok');

    if (msgEl) msgEl.textContent = message;
    if (cancelBtn) cancelBtn.textContent = cancelLabel || i18n.t('common.cancel');
    if (okBtn) okBtn.textContent = confirmLabel || i18n.t('common.confirm');

    cancelBtn?.addEventListener('click', () => {
      soundFX.playCancel();
      modal.close();
      onCancel?.();
    });

    okBtn?.addEventListener('click', async () => {
      modal.close();
      await onConfirm();
    });

    return modal;
  }

  closeEntry(entry) {
    const idx = this.stack.indexOf(entry);
    if (idx === -1) return;
    this.stack.splice(idx, 1);
    entry.onClose?.();
    entry.backdrop.classList.add('is-closing');
    setTimeout(() => {
      entry.backdrop.remove();
    }, 150);
  }

  closeStackedAll() {
    while (this.stack.length > 0) {
      const top = this.stack.pop();
      if (top) {
        top.backdrop.remove();
      }
    }
  }

  closeBase() {
    this.closeStackedAll();
    if (this.baseCloseTimer) {
      clearTimeout(this.baseCloseTimer);
      this.baseCloseTimer = null;
    }
    const backdrop = document.getElementById('modal-backdrop');
    const bodyEl = document.getElementById('modal-body');
    const dialog = /** @type {HTMLElement | null} */ (backdrop?.querySelector('.modal-dialog'));
    const cb = this.baseEntry?.onClose;
    this.baseEntry = null;
    cb?.();

    const finishClose = () => {
      if (this.baseEntry) return;
      if (backdrop) {
        backdrop.classList.add('hidden');
        backdrop.classList.remove('is-closing');
        delete backdrop.dataset.modalType;
        delete backdrop.dataset.modalTags;
      }
      if (dialog) {
        delete dialog.dataset.modalType;
        delete dialog.dataset.modalTags;
        dialog.style.maxWidth = '';
      }
      if (bodyEl) bodyEl.innerHTML = '';
    };

    if (backdrop && !backdrop.classList.contains('hidden')) {
      backdrop.classList.add('is-closing');
      this.baseCloseTimer = setTimeout(() => {
        this.baseCloseTimer = null;
        finishClose();
      }, 150);
    } else {
      finishClose();
    }
  }

  closeTop() {
    if (this.stack.length > 0) {
      const top = this.stack[this.stack.length - 1];
      this.closeEntry(top);
      return;
    }
    this.closeBase();
  }

  closeAll() {
    this.closeBase();
  }
}

export const modalManager = new ModalManager();

