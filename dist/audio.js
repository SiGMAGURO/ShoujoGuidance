export class RetroAudio {
  ctx = null;
  enabled = true;
  volume = 0.5;
  somaticEnabled = true;
  somaticVolume = 0.85;
  lastBlipAt = 0;
  lastUiSfxAt = 0;
  lastUnlockAt = 0;
  _globalDelegateInstalled = false;
  somaticBuffers = new Map();
  somaticLoading = new Map();
  somaticBaseUrl = './assets/sound';

  setSomaticBaseUrl(baseUrl) {
    this.somaticBaseUrl = String(baseUrl || './assets/sound').replace(/\/+$/, '');
  }

  ensureContext() {
    if ((!this.enabled || this.volume <= 0) && (!this.somaticEnabled || this.somaticVolume <= 0)) return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || /** @type {typeof AudioContext | undefined} */ (/** @type {any} */ (window).webkitAudioContext);
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => { });
    }
    return this.ctx;
  }

  installGlobalClickDelegate() {
    if (typeof document === 'undefined' || this._globalDelegateInstalled) return;
    this._globalDelegateInstalled = true;
    document.addEventListener('click', (e) => {
      if (performance.now() - this.lastUiSfxAt < 60) return;
      const target = /** @type {HTMLElement | null} */ (e.target);
      const clickable = target?.closest(
        'button:not(:disabled), [role="button"], summary, .codex-card.selectable'
      );
      if (!clickable || clickable.hasAttribute('data-no-sfx')) return;
      const label = (clickable.textContent || '').trim();
      const isCancel =
        clickable.classList.contains('danger') ||
        clickable.id === 'btn-modal-close' ||
        clickable.id === 'btn-submodal-close' ||
        /^(關閉|取消|刪除|×)$/.test(label);
      if (isCancel) {
        this.playCancel();
      } else {
        this.playClick();
      }
    });
  }

  playClick() {
    this.playTone(580, 0.045, 'square', 420);
  }

  playTypeBlip(ch) {
    try {
      if (!this.enabled || this.volume <= 0) return;
      if (ch && /^[\s，。、！？：；「」【】（）….,!?:;\-—]$/.test(ch)) return;
      const nowMs = performance.now();
      if (nowMs - this.lastBlipAt < 45) return;
      this.lastBlipAt = nowMs;

      const ctx = this.ensureContext();
      if (!ctx) return;

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      const now = ctx.currentTime;
      const freq = 640 + Math.random() * 90;
      const dur = 0.022;
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.85, now + dur);

      const peakGain = Math.max(0.005, Math.min(0.25, this.volume * 0.08));
      gain.gain.setValueAtTime(peakGain, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + dur);
    } catch {
      // ignore audio error
    }
  }

  playConfirm() {
    this.playSequence([
      { freq: 523.25, duration: 0.055, type: 'square' },
      { freq: 659.25, duration: 0.08, type: 'square' }
    ]);
  }

  playCancel() {
    this.playTone(320, 0.07, 'triangle', 210);
  }

  playPhaseAdvance() {
    this.playSequence([
      { freq: 440, duration: 0.06, type: 'triangle' },
      { freq: 554.37, duration: 0.06, type: 'triangle' },
      { freq: 659.25, duration: 0.11, type: 'triangle' }
    ]);
  }

  playUnlock() {
    const nowMs = performance.now();
    if (nowMs - this.lastUnlockAt < 350) return;
    this.lastUnlockAt = nowMs;
    this.playSequence([
      { freq: 523.25, duration: 0.06, type: 'square' },
      { freq: 659.25, duration: 0.06, type: 'square' },
      { freq: 783.99, duration: 0.06, type: 'square' },
      { freq: 1046.5, duration: 0.14, type: 'square' }
    ]);
  }

  playTone(freq, duration, type = 'square', endFreq) {
    this.lastUiSfxAt = performance.now();
    if (!this.enabled || this.volume <= 0) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    const now = ctx.currentTime;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq) {
      osc.frequency.exponentialRampToValueAtTime(endFreq, now + duration);
    }

    const peakGain = Math.max(0.01, Math.min(1, this.volume * 0.34));
    gain.gain.setValueAtTime(peakGain, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration);
  }

  playSequence(notes) {
    this.lastUiSfxAt = performance.now();
    if (!this.enabled || this.volume <= 0) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    let offset = 0;
    const now = ctx.currentTime;
    const peakGain = Math.max(0.01, Math.min(1, this.volume * 0.30));

    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = note.type;
      osc.frequency.setValueAtTime(note.freq, now + offset);

      gain.gain.setValueAtTime(peakGain, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.001, now + offset + note.duration);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + note.duration);
      offset += note.duration + 0.015;
    }
  }

  /**
   * 預載體感 .ogg 音效至 Web Audio API AudioBuffer（支援無延遲重疊播放與音高微調）
   */
  preloadSomaticSounds() {
    try {
      const ctx = this.ensureContext();
      if (!ctx) return;
      for (let i = 0; i <= 4; i++) {
        this.loadSomaticBuffer(i, ctx);
      }
    } catch {
      // ignore
    }
  }

  loadSomaticBuffer(index, ctx) {
    if (this.somaticBuffers.has(index) || this.somaticLoading.has(index)) {
      return this.somaticLoading.get(index) || Promise.resolve(this.somaticBuffers.get(index));
    }
    const url = `${this.somaticBaseUrl}/somatic_${index}.ogg`;
    const task = fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.arrayBuffer();
      })
      .then((buf) => ctx.decodeAudioData(buf))
      .then((decoded) => {
        this.somaticBuffers.set(index, decoded);
        this.somaticLoading.delete(index);
        return decoded;
      })
      .catch(() => {
        this.somaticLoading.delete(index);
        return null;
      });
    this.somaticLoading.set(index, task);
    return task;
  }

  /**
   * 播放體感 .ogg 音效：允許重疊播放不被中斷、音高 0.90 ~ 1.05 變化，並依類型做 +-dB 音量隨機化、差值百分比縮放與可選悶聲濾波
   */
  playSomaticOgg(index, intensityScale = 1.0, options = null) {
    try {
      if (!this.somaticEnabled || this.somaticVolume <= 0) return;
      const ctx = this.ensureContext();
      if (!ctx) return;

      // 對應 1.~5. 的隨機 dB 範圍
      const dbRanges = [
        [-20.0, 0.0],
        [-6.0, 0.0],
        [-4.0, 2.0],
        [-4.0, 4.0],
        [-8.0, 0.0]
      ];
      const [minDb, maxDb] = dbRanges[index] || [-6.0, 0.0];
      const randomDb = minDb + Math.random() * (maxDb - minDb);
      const dbGain = Math.pow(10, randomDb / 20);

      const pitch = 0.90 + Math.random() * 0.15;
      const clampedScale = Math.max(0.05, Math.min(1.5, Number(intensityScale) || 1.0));
      const vol = Math.max(0.01, this.somaticVolume * dbGain * clampedScale);
      const buffer = this.somaticBuffers.get(index);

      if (buffer) {
        const src = ctx.createBufferSource();
        const gain = ctx.createGain();
        src.buffer = buffer;
        src.playbackRate.value = pitch;
        gain.gain.value = vol;

        if (options && Array.isArray(options.muffleRange)) {
          const [minHz, maxHz] = options.muffleRange;
          const cutoff = minHz + Math.random() * Math.max(50, maxHz - minHz);
          const lowpass = ctx.createBiquadFilter();
          lowpass.type = 'lowpass';
          lowpass.frequency.value = cutoff;
          lowpass.Q.value = 0.95 + Math.random() * 0.30;

          const bodyShelf = ctx.createBiquadFilter();
          bodyShelf.type = 'lowshelf';
          bodyShelf.frequency.value = 180;
          bodyShelf.gain.value = 5.0;

          // 補償低通濾波切掉高頻後的響度損失
          gain.gain.value = Math.min(2.4, vol * 1.95);

          src.connect(lowpass);
          lowpass.connect(bodyShelf);
          bodyShelf.connect(gain);
        } else {
          src.connect(gain);
        }

        gain.connect(ctx.destination);
        src.start(0);
        return;
      }

      // 若尚未預載完成，立即觸發背景載入並以獨立 Audio 實例備援播放（同樣不中斷且變調）
      this.loadSomaticBuffer(index, ctx);
      const fallback = new Audio(`${this.somaticBaseUrl}/somatic_${index}.ogg`);
      fallback.volume = Math.min(1.0, vol);
      fallback.preservesPitch = false;
      fallback.playbackRate = pitch;
      fallback.play().catch(() => { });
    } catch {
      // ignore audio error
    }
  }

  /** 1. 黏液聲（拉出、拔出、牽絲的感覺） */
  playSomaticSlimePull(intensity = 1.0, options = null) {
    this.playSomaticOgg(0, intensity, options);
  }

  /** 2. 黏液聲（插入、擠壓的感覺） */
  playSomaticSlimeInsert(intensity = 1.0, options = null) {
    this.playSomaticOgg(1, intensity, options);
  }

  /** 3. 清脆的拍打聲 */
  playSomaticThudHeavy(intensity = 1.0, options = null) {
    this.playSomaticOgg(2, intensity, options);
  }

  /** 4. 渾厚的拍打聲 */
  playSomaticSlapCrisp(intensity = 1.0, options = null) {
    this.playSomaticOgg(3, intensity, options);
  }

  /** 5. 高潮噴濺的聲音 */
  playSomaticOrgasmSplash() {
    this.playSomaticOgg(4);
  }

  /**
   * 共用 8-bit 生理噪聲緩衝區（用於柔和呼吸／吐氣氣流，含峰值正規化確保音量充足）
   */
  createBreathNoiseBuffer(ctx, duration) {
    const length = Math.max(1, Math.floor(ctx.sampleRate * duration));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    let maxAbs = 0.0001;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.14 * white) / 1.14;
      const sample = i % 2 === 0 ? last : (data[i - 1] ?? last);
      data[i] = sample;
      const abs = Math.abs(sample);
      if (abs > maxAbs) maxAbs = abs;
    }
    const norm = 0.85 / maxAbs;
    for (let i = 0; i < length; i++) {
      data[i] *= norm;
    }
    return buffer;
  }

  /**
   * 8-bit 角色呼吸：吸氣音效（時長跟隨 tween 變化，音高 0.90~1.05 + 平穩 dB 隨機化 * delta 百分比）
   */
  playBreathInhale(intensity = 1.0, durationSec = 1.1) {
    try {
      if (!this.somaticEnabled || this.somaticVolume <= 0) return;
      const ctx = this.ensureContext();
      if (!ctx) return;

      const pitch = 0.92 + Math.random() * 0.14;
      const randomDb = -8.0 + Math.random() * 3.5; // -8 ~ -4.5 dB
      const dbGain = Math.pow(10, randomDb / 20);
      const scale = Math.max(0.25, Math.min(1.5, Number(intensity) || 1.0));
      const peakGain = Math.max(0.01, Math.min(0.42, this.somaticVolume * dbGain * scale * 0.36));

      const dur = Math.max(0.25, Math.min(2.6, Number(durationSec) || 1.1));
      const now = ctx.currentTime;
      const src = ctx.createBufferSource();
      src.buffer = this.createBreathNoiseBuffer(ctx, dur + 0.06);

      // 高通切除低頻風聲感，再用窄頻帶通塑造細膩鼻息共鳴
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(850, now);

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.value = 3.8;
      filter.frequency.setValueAtTime(1500 * pitch, now);
      filter.frequency.exponentialRampToValueAtTime(2400 * pitch, now + dur * 0.85);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0005, now);
      gain.gain.linearRampToValueAtTime(peakGain, now + dur * 0.38);
      gain.gain.linearRampToValueAtTime(peakGain * 0.78, now + dur * 0.70);
      gain.gain.linearRampToValueAtTime(0.0005, now + dur);

      src.connect(hp);
      hp.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      src.start(now);
      src.stop(now + dur + 0.04);
    } catch {
      // ignore audio error
    }
  }

  /**
   * 8-bit 角色呼吸：吐氣音效（時長跟隨 tween 變化，音高 0.90~1.05 + 平穩 dB 隨機化 * delta 百分比）
   */
  playBreathExhale(intensity = 1.0, durationSec = 1.5) {
    try {
      if (!this.somaticEnabled || this.somaticVolume <= 0) return;
      const ctx = this.ensureContext();
      if (!ctx) return;

      const pitch = 0.92 + Math.random() * 0.14;
      const randomDb = -8.0 + Math.random() * 3.5; // -8 ~ -4.5 dB
      const dbGain = Math.pow(10, randomDb / 20);
      const scale = Math.max(0.25, Math.min(1.5, Number(intensity) || 1.0));
      const peakGain = Math.max(0.01, Math.min(0.44, this.somaticVolume * dbGain * scale * 0.38));

      const dur = Math.max(0.30, Math.min(3.2, Number(durationSec) || 1.5));
      const now = ctx.currentTime;
      const src = ctx.createBufferSource();
      src.buffer = this.createBreathNoiseBuffer(ctx, dur + 0.06);

      // 高通切除低頻風聲感，再用較高 Q 值帶通模擬鼻腔呼氣
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(700, now);

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.value = 3.2;
      filter.frequency.setValueAtTime(1850 * pitch, now);
      filter.frequency.exponentialRampToValueAtTime(1050 * pitch, now + dur * 0.92);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0005, now);
      gain.gain.linearRampToValueAtTime(peakGain, now + dur * 0.18);
      gain.gain.linearRampToValueAtTime(peakGain * 0.68, now + dur * 0.55);
      gain.gain.linearRampToValueAtTime(0.0005, now + dur);

      src.connect(hp);
      hp.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      src.start(now);
      src.stop(now + dur + 0.04);
    } catch {
      // ignore audio error
    }
  }

  /**
   * 8-bit 角色心跳音效（Lub/Dub 低頻三角脈衝，時長跟隨 tween 變化，音高 0.90~1.05 + dB 隨機化 * delta 百分比）
   */
  playHeartbeatPulse(intensity = 1.0, isSecondary = false, durationSec = null) {
    try {
      if (!this.somaticEnabled || this.somaticVolume <= 0) return;
      const ctx = this.ensureContext();
      if (!ctx) return;

      const pitch = 0.90 + Math.random() * 0.15;
      const randomDb = -8.0 + Math.random() * 8.0; // -8 ~ 0 dB
      const dbGain = Math.pow(10, randomDb / 20);
      const scale = Math.max(0.1, Math.min(1.5, Number(intensity) || 1.0));
      const peakGain = Math.max(0.01, this.somaticVolume * dbGain * scale * (isSecondary ? 0.36 : 0.52));

      const defaultDur = isSecondary ? 0.055 : 0.075;
      const dur = durationSec
        ? Math.max(0.04, Math.min(0.15, Number(durationSec)))
        : defaultDur;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      const baseFreq = (isSecondary ? 64 : 78) * pitch;
      osc.frequency.setValueAtTime(baseFreq, now);
      osc.frequency.exponentialRampToValueAtTime(Math.max(28, baseFreq * 0.45), now + dur);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(peakGain, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + dur + 0.01);
    } catch {
      // ignore audio error
    }
  }

  /**
   * 選單音效隨機測試播放
   */
  playRandomMenuSfx() {
    const pool = [
      () => this.playClick(),
      () => this.playConfirm(),
      () => this.playCancel(),
      () => this.playPhaseAdvance(),
      () => this.playUnlock()
    ];
    const fn = pool[Math.floor(Math.random() * pool.length)];
    fn();
  }

  /**
   * 角色音效隨機測試播放（含體感 1~5、吸氣、吐氣、心跳）
   */
  playRandomCharacterSfx() {
    const pool = [
      () => this.playSomaticSlimePull(0.85),
      () => this.playSomaticSlimeInsert(0.85),
      () => this.playSomaticThudHeavy(0.85),
      () => this.playSomaticSlapCrisp(0.85),
      () => this.playSomaticOrgasmSplash(),
      () => this.playBreathInhale(0.85),
      () => this.playBreathExhale(0.85),
      () => this.playHeartbeatPulse(0.85, false)
    ];
    const fn = pool[Math.floor(Math.random() * pool.length)];
    fn();
  }
}

export const soundFX = new RetroAudio();

