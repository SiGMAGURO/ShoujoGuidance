import {
  buildBreastShapePaths,
  buildSomaticStepKeyframes as buildVitalStepKeyframes,
  clamp,
  getBreastCenterX,
  getBreastEdgeOpacityScale,
  getSomaticLayerProfile as resolveSomaticLayerProfile
} from './vitalPulse.js';

/**
 * 體感循環動畫引擎 (Web Animations API)
 * 從 main.js 抽離為獨立可替換模組，供正式遊戲與 tools/somatic-lab 共用。
 */
export class SomaticCycleEngine {
  constructor(hooks = {}) {
    this.hooks = hooks;
    this.somaticCycleAnim = null;
    this.somaticAnims = [];
    this.somaticAudioTimers = [];
    this.somaticPhraseQueue = [];
    this.somaticLastVariant = '';
    this.somaticLastScale = 0.92;
    this.somaticWasActive = false;
    this.playbackRate = 1;
    this.paused = false;
  }

  stop() {
    if (this.somaticCycleAnim) {
      this.somaticCycleAnim.onfinish = null;
      this.somaticCycleAnim.cancel();
      this.somaticCycleAnim = null;
    }
    this.somaticAnims.forEach((anim) => anim.cancel());
    this.somaticAnims = [];
    this.somaticAudioTimers.forEach((id) => window.clearTimeout(id));
    this.somaticAudioTimers = [];
    this.somaticPhraseQueue = [];
    this.somaticLastVariant = '';
  }

  setPlaybackRate(rate) {
    const r = clamp(Number(rate) || 1, 0.05, 4);
    this.playbackRate = r;
    const all = [this.somaticCycleAnim, ...this.somaticAnims].filter(Boolean);
    all.forEach((anim) => {
      try {
        anim.playbackRate = r;
      } catch {}
    });
  }

  pause() {
    this.paused = true;
    [this.somaticCycleAnim, ...this.somaticAnims].filter(Boolean).forEach((anim) => {
      try {
        anim.pause();
      } catch {}
    });
  }

  resume() {
    this.paused = false;
    [this.somaticCycleAnim, ...this.somaticAnims].filter(Boolean).forEach((anim) => {
      try {
        anim.playbackRate = this.playbackRate;
        anim.play();
      } catch {}
    });
  }

  /**
   * 將當前節拍的所有動畫定格在指定進度 (0..1)，便於視覺回饋截圖檢查
   */
  scrubToProgress(ratio) {
    const t = clamp(Number(ratio) || 0, 0, 1);
    this.paused = true;
    [this.somaticCycleAnim, ...this.somaticAnims].filter(Boolean).forEach((anim) => {
      try {
        anim.pause();
        const timing = anim.effect?.getTiming?.();
        const dur = Number(timing?.duration);
        if (Number.isFinite(dur) && dur > 0) {
          anim.currentTime = dur * t;
        }
      } catch {}
    });
  }

  _registerAnim(anim) {
    if (!anim) return null;
    try {
      anim.playbackRate = this.playbackRate;
      if (this.paused) anim.pause();
    } catch {}
    return anim;
  }

  /**
   * 生成一段具強力慣性的體感動作段落 (Phrase)，且避免連續重複同一套動作循環
   */
  enqueueSomaticPhrase(mode, arousal, baseDurMs, force = arousal) {
    const effectiveDrive = Number.isFinite(Number(force)) ? Number(force) : arousal;
    const isFierce = effectiveDrive >= 8.5;
    const pickExcluding = (pool) => {
      const filtered = pool.filter((p) => p.name !== this.somaticLastVariant);
      const list = filtered.length > 0 ? filtered : pool;
      const total = list.reduce((acc, p) => acc + p.weight, 0);
      let roll = Math.random() * total;
      for (const item of list) {
        roll -= item.weight;
        if (roll <= 0) return item;
      }
      return list[0];
    };

    const depthToEnd = (peak, minRatio, maxRatio) => {
      const ratio = minRatio + Math.random() * (maxRatio - minRatio);
      return Number((0.88 + (peak - 0.88) * ratio).toFixed(2));
    };

    if (mode === 'insert_player' || mode === 'oral') {
      const isLowForce = effectiveDrive <= 4.5;
      const isHighForce = effectiveDrive >= 7.0;
      const chosen = pickExcluding([
        { name: 'slow_pull_deep', weight: isLowForce ? 45 : isHighForce ? 14 : 40 },
        { name: 'long_hold_thrust', weight: isLowForce ? 35 : isHighForce ? 34 : 42 },
        { name: 'cling_deep_thrust', weight: isLowForce ? 20 : isHighForce ? 52 : 18 }
      ]);
      this.somaticLastVariant = chosen.name;

      if (chosen.name === 'slow_pull_deep') {
        const count = isLowForce ? 2 : 2 + Math.floor(Math.random() * 2);
        const lowMult = isLowForce ? 1.48 + (4.5 - effectiveDrive) * 0.22 : isHighForce ? 1.18 : 1.12;
        for (let i = 0; i < count; i++) {
          const peak = isHighForce ? 1.25 : 1.22;
          this.somaticPhraseQueue.push({
            peak,
            hold: peak - 0.02,
            end: depthToEnd(peak, isLowForce ? 0.14 : 0.24, isLowForce ? 0.26 : 0.36),
            dur: Math.round(baseDurMs * lowMult * (0.94 + Math.random() * 0.16)),
            style: 'player_slow'
          });
        }
      } else if (chosen.name === 'long_hold_thrust') {
        const count = 2 + Math.floor(Math.random() * 2);
        const holdMult = isLowForce ? 1.38 + (4.5 - effectiveDrive) * 0.18 : isHighForce ? 1.16 : 1.1;
        for (let i = 0; i < count; i++) {
          const peak = isHighForce ? 1.27 : 1.24;
          this.somaticPhraseQueue.push({
            peak,
            hold: peak - 0.015,
            end: depthToEnd(peak, isHighForce ? 0.38 : 0.22, isHighForce ? 0.52 : 0.34),
            dur: Math.round(baseDurMs * holdMult * (0.95 + Math.random() * 0.15)),
            style: 'player_hold'
          });
        }
      } else {
        const count = 2 + Math.floor(Math.random() * 3);
        for (let i = 0; i < count; i++) {
          const isLast = i === count - 1;
          const peak = isFierce ? 1.27 : 1.25;
          const end = isLast
            ? depthToEnd(peak, 0.36, 0.48)
            : depthToEnd(peak, 0.56, 0.76);
          const clingBaseMult = isLowForce ? 1.35 + (4.5 - effectiveDrive) * 0.16 : isHighForce ? 1.11 : 1.04;
          this.somaticPhraseQueue.push({
            peak,
            hold: peak - 0.01,
            end,
            dur: Math.round(baseDurMs * (isLast ? clingBaseMult * 1.12 : clingBaseMult + Math.random() * 0.14)),
            style: 'player_fierce_hold'
          });
        }
      }
      return;
    }

    if (mode === 'insert') {
      const chosen = pickExcluding([
        { name: 'rapid_half_burst', weight: isFierce ? 48 : 32 },
        { name: 'deep_heavy_thrust', weight: isFierce ? 32 : 34 },
        { name: 'tease_shallow', weight: isFierce ? 4 : 19 },
        { name: 'peak_tremble_pause', weight: effectiveDrive >= 5.0 ? 25 : 15 }
      ]);
      this.somaticLastVariant = chosen.name;

      if (chosen.name === 'rapid_half_burst') {
        const count = 2 + Math.floor(Math.random() * 3);
        for (let i = 0; i < count; i++) {
          const isLast = i === count - 1;
          const peak = isFierce ? 1.25 : 1.21;
          const end = isLast
            ? isFierce && Math.random() >= 0.15
              ? depthToEnd(peak, 0.40, 0.48)
              : depthToEnd(peak, 0.26, 0.36)
            : depthToEnd(peak, isFierce ? 0.48 : 0.42, isFierce ? 0.62 : 0.56);
          this.somaticPhraseQueue.push({
            peak,
            end,
            dur: Math.round(baseDurMs * (isLast ? 0.92 : 0.64 + Math.random() * 0.12)),
            style: 'half'
          });
        }
      } else if (chosen.name === 'deep_heavy_thrust') {
        const count = 2 + Math.floor(Math.random() * 2);
        for (let i = 0; i < count; i++) {
          const peak = isFierce ? 1.26 : 1.23;
          const deepDip = !isFierce || Math.random() < 0.15;
          this.somaticPhraseQueue.push({
            peak,
            hold: isFierce ? 1.23 : 1.19,
            end: deepDip ? depthToEnd(peak, 0.26, 0.36) : depthToEnd(peak, 0.40, 0.48),
            dur: Math.round(baseDurMs * (0.9 + Math.random() * 0.18)),
            style: 'deep'
          });
        }
      } else if (chosen.name === 'tease_shallow') {
        const count = 2;
        for (let i = 0; i < count; i++) {
          const peak = 1.11 + Math.random() * 0.04;
          this.somaticPhraseQueue.push({
            peak,
            end: depthToEnd(peak, 0.26, 0.38),
            dur: Math.round(baseDurMs * (0.68 + Math.random() * 0.14)),
            style: 'shallow'
          });
        }
      } else {
        const peak = isFierce ? 1.27 : 1.24;
        this.somaticPhraseQueue.push({
          peak,
          end: isFierce ? depthToEnd(peak, 0.40, 0.48) : depthToEnd(peak, 0.27, 0.36),
          dur: Math.round(baseDurMs * (1.15 + Math.random() * 0.2)),
          style: 'tremble'
        });
      }
      return;
    }

    if (mode === 'masturbation') {
      const chosen = pickExcluding([
        { name: 'steady_rub', weight: 45 },
        { name: 'mini_orgasm_rub', weight: effectiveDrive >= 5.5 ? 35 : 22 },
        { name: 'breath_pause', weight: 20 }
      ]);
      this.somaticLastVariant = chosen.name;

      if (chosen.name === 'steady_rub') {
        const count = 2 + Math.floor(Math.random() * 3);
        for (let i = 0; i < count; i++) {
          this.somaticPhraseQueue.push({
            peak: 1.05 + Math.random() * 0.03,
            end: 0.95 + Math.random() * 0.02,
            dur: Math.round(baseDurMs * (0.85 + Math.random() * 0.22)),
            style: 'rub'
          });
        }
      } else if (chosen.name === 'mini_orgasm_rub') {
        const count = 2 + Math.floor(Math.random() * 2);
        for (let i = 0; i < count; i++) {
          this.somaticPhraseQueue.push({
            peak: 1.08,
            end: 0.95,
            dur: Math.round(baseDurMs * (1.28 + Math.random() * 0.2)),
            style: 'multi_rub'
          });
        }
      } else {
        this.somaticPhraseQueue.push({
          peak: 1.02,
          end: 0.95,
          dur: Math.round(baseDurMs * (0.95 + Math.random() * 0.2)),
          style: 'pause'
        });
      }
      return;
    }

    const orgasmIntensity = arousal <= 0 ? 0 : Math.pow(Math.max(0, Math.min(10, arousal)) / 10, 1.5);
    const spasmCount = 3 + Math.floor(Math.random() * 2);
    for (let i = 0; i < spasmCount; i++) {
      const isAftershock = i === spasmCount - 1 && Math.random() < 0.35;
      const peakMin = 1.04 + orgasmIntensity * (isAftershock ? 0.12 : 0.15);
      const peakSpan = orgasmIntensity * (isAftershock ? 0.05 : 0.08);
      const endMin = 0.96 + orgasmIntensity * (isAftershock ? 0.11 : 0.15);
      const endSpan = orgasmIntensity * (isAftershock ? 0.04 : 0.05);
      this.somaticPhraseQueue.push({
        peak: peakMin + Math.random() * peakSpan,
        end: endMin + Math.random() * endSpan,
        dur: Math.round(
          baseDurMs * (isAftershock ? 1.25 + Math.random() * 0.25 : 0.78 + Math.random() * 0.35)
        ),
        style: 'orgasm'
      });
    }
  }

  start(orb, tel) {
    this.stop();
    if (!orb || !tel || tel.somaticMode === 'idle') return;

    const core = orb.querySelector('.vital-core');
    const halo = orb.querySelector('.vital-halo');
    const innerOrgan = orb.querySelector('.vital-inner-organ');
    const cleft = orb.querySelector('.vital-cleft');
    const clit = orb.querySelector('.vital-clit');
    const tongue = orb.querySelector('.vital-tongue');
    const flush = orb.querySelector('.vital-flush');
    if (!core || typeof core.animate !== 'function') return;

    [core, halo, innerOrgan, cleft, clit, flush].forEach((el) => {
      if (!el) return;
      el.style.animation = 'none';
      el.style.transform = '';
      el.style.opacity = '';
      el.style.transformBox = 'fill-box';
      el.style.transformOrigin = 'center';
    });
    if (tongue) {
      tongue.style.animation = 'none';
      tongue.style.transform = '';
      tongue.style.opacity = '';
      tongue.style.transformBox = 'fill-box';
      tongue.style.transformOrigin = '50% 0%';
    }

    const resolveLiveTel = () => (typeof this.hooks.resolveLiveTel === 'function' ? this.hooks.resolveLiveTel() : tel);
    const isAlive = () => (typeof this.hooks.isAlive === 'function' ? this.hooks.isAlive(core) : document.body.contains(core));

    const initialArousal = tel.arousal || 0;
    const layerProf = resolveSomaticLayerProfile(tel.somaticMode, initialArousal, {
      labiaAppearance: tel.labiaAppearance,
      rodSize: tel.rodSize,
      activeForce: tel.activeForce ?? initialArousal
    });
    const hasCleft = Boolean(cleft);

    if (tel.somaticPaused) {
      const wasActive = this.somaticWasActive;
      const prevScale = this.somaticLastScale;
      this.somaticWasActive = false;
      this.somaticLastScale = 0.95;

      const baseFlush = Math.min(0.45, 0.2 + (initialArousal / 10) * 0.22);
      const organClosed = layerProf.hasTongue ? 'scale(1.04, 0.72)' : 'scale(0.93, 1.01)';
      const cleftClosed = layerProf.hasTongue ? 'scale(1.02, 0.12)' : 'scale(0.38, 0.96)';

      const scheduleBreathIdleCycle = () => {
        if (!isAlive()) {
          this.stop();
          return;
        }
        const liveTel = resolveLiveTel();
        if (!liveTel || liveTel.somaticMode === 'idle') {
          this.stop();
          return;
        }
        if (!liveTel.somaticPaused) {
          this.start(orb, liveTel);
          return;
        }

        const breathMs = Math.max(900, Math.round((liveTel.breathSec || 3.8) * 1000));
        const liveArousal = liveTel.arousal || 0;
        const liveBaseFlush = Math.min(0.45, 0.2 + (liveArousal / 10) * 0.22);
        const flushBaseOp = Number(liveBaseFlush.toFixed(2));
        const flushPeakOp = Number(Math.min(0.55, liveBaseFlush + 0.04).toFixed(2));
        const breathOpts = { duration: breathMs, easing: 'ease-in-out', fill: 'none' };
        this.somaticAnims = [];

        this.somaticCycleAnim = this._registerAnim(
          core.animate(
            [
              { offset: 0, transform: 'scale(0.95)', opacity: 1 },
              { offset: 0.38, transform: 'scale(0.974)', opacity: 1 },
              { offset: 0.48, transform: 'scale(0.971)', opacity: 1 },
              { offset: 1, transform: 'scale(0.95)', opacity: 1 }
            ],
            breathOpts
          )
        );

        const isBreastIdle = liveTel.somaticMode === 'nipple_pull' || liveTel.somaticMode === 'breast_knead';
        const isOralIdle = liveTel.somaticMode === 'oral' || layerProf.hasTongue;

        if (isBreastIdle) {
          const bSize = clamp(Number(liveTel.breastSize ?? 1), 0, 4);
          const edgeOpacityScale = getBreastEdgeOpacityScale(bSize);
          const baseBotOp = Number((0.72 * edgeOpacityScale).toFixed(2));
          const peakBotOp = Number(Math.min(0.92, (0.72 + 0.08) * edgeOpacityScale).toFixed(2));
          const holdBotOp = Number(Math.min(0.92, (0.72 + 0.06) * edgeOpacityScale).toFixed(2));

          /** @type {Array<['left' | 'right', number]>} */
          const idleSides = [
            ['left', -1],
            ['right', 1]
          ];
          idleSides.forEach(([side, sideSign]) => {
            const cx = getBreastCenterX(sideSign, bSize);
            const breastEl = orb.querySelector(`.vital-breast-${side}`);
            const fillEl = orb.querySelector(`.vital-breast-fill-${side}`);
            const edgeBotEl = orb.querySelector(`.vital-breast-edge-bottom-${side}`);
            const areolaEl = orb.querySelector(`.vital-areola-${side}`);
            const nippleEl = orb.querySelector(`.vital-nipple-${side}`);

            if (breastEl && typeof breastEl.animate === 'function') {
              breastEl.style.transformBox = 'fill-box';
              breastEl.style.transformOrigin = '50% 8%';
              this.somaticAnims.push(
                this._registerAnim(
                  breastEl.animate(
                    [
                      { offset: 0, transform: 'translateY(0px) scale(1, 1)' },
                      { offset: 0.38, transform: 'translateY(-0.16px) scale(1.018, 0.992)' },
                      { offset: 0.48, transform: 'translateY(-0.12px) scale(1.014, 0.994)' },
                      { offset: 1, transform: 'translateY(0px) scale(1, 1)' }
                    ],
                    breathOpts
                  )
                )
              );
            }

            if (fillEl || edgeBotEl) {
              const restShapes = buildBreastShapePaths(cx, bSize, 0, 0, 0, 0, sideSign);
              const peakShapes = buildBreastShapePaths(cx, bSize, sideSign * 0.08, -0.22, sideSign * 0.14, -0.52, sideSign);
              const holdShapes = buildBreastShapePaths(cx, bSize, sideSign * 0.06, -0.18, sideSign * 0.11, -0.42, sideSign);
              if (fillEl && typeof fillEl.animate === 'function') {
                this.somaticAnims.push(
                  this._registerAnim(
                    fillEl.animate(
                      [
                        { offset: 0, d: `path("${restShapes.breastPath}")` },
                        { offset: 0.38, d: `path("${peakShapes.breastPath}")` },
                        { offset: 0.48, d: `path("${holdShapes.breastPath}")` },
                        { offset: 1, d: `path("${restShapes.breastPath}")` }
                      ],
                      breathOpts
                    )
                  )
                );
              }
              if (edgeBotEl && typeof edgeBotEl.animate === 'function') {
                this.somaticAnims.push(
                  this._registerAnim(
                    edgeBotEl.animate(
                      [
                        { offset: 0, d: `path("${restShapes.lowerEdgePath}")`, opacity: baseBotOp },
                        { offset: 0.38, d: `path("${peakShapes.lowerEdgePath}")`, opacity: peakBotOp },
                        { offset: 0.48, d: `path("${holdShapes.lowerEdgePath}")`, opacity: holdBotOp },
                        { offset: 1, d: `path("${restShapes.lowerEdgePath}")`, opacity: baseBotOp }
                      ],
                      breathOpts
                    )
                  )
                );
              }
            }

            if (areolaEl && typeof areolaEl.animate === 'function') {
              areolaEl.style.transformBox = 'fill-box';
              areolaEl.style.transformOrigin = 'center';
              this.somaticAnims.push(
                this._registerAnim(
                  areolaEl.animate(
                    [
                      { offset: 0, transform: 'translate(0px, 0px) scale(1)' },
                      { offset: 0.38, transform: `translate(${(sideSign * 0.12).toFixed(2)}px, -0.52px) scale(1.035)` },
                      { offset: 0.48, transform: `translate(${(sideSign * 0.09).toFixed(2)}px, -0.42px) scale(1.028)` },
                      { offset: 1, transform: 'translate(0px, 0px) scale(1)' }
                    ],
                    breathOpts
                  )
                )
              );
            }

            if (nippleEl && typeof nippleEl.animate === 'function') {
              nippleEl.style.transformBox = 'fill-box';
              nippleEl.style.transformOrigin = 'center';
              this.somaticAnims.push(
                this._registerAnim(
                  nippleEl.animate(
                    [
                      { offset: 0, transform: 'translate(0px, 0px) scale(1)' },
                      { offset: 0.38, transform: `translate(${(sideSign * 0.16).toFixed(2)}px, -0.68px) scale(1.055)` },
                      { offset: 0.48, transform: `translate(${(sideSign * 0.12).toFixed(2)}px, -0.54px) scale(1.042)` },
                      { offset: 1, transform: 'translate(0px, 0px) scale(1)' }
                    ],
                    breathOpts
                  )
                )
              );
            }
          });
        } else if (isOralIdle) {
          if (innerOrgan && typeof innerOrgan.animate === 'function') {
            this.somaticAnims.push(
              this._registerAnim(
                innerOrgan.animate(
                  [
                    { offset: 0, transform: 'scale(1.04, 0.72)' },
                    { offset: 0.38, transform: 'scale(1.01, 0.80)' },
                    { offset: 0.48, transform: 'scale(1.02, 0.78)' },
                    { offset: 1, transform: 'scale(1.04, 0.72)' }
                  ],
                  breathOpts
                )
              )
            );
          }
          if (cleft && typeof cleft.animate === 'function') {
            this.somaticAnims.push(
              this._registerAnim(
                cleft.animate(
                  [
                    { offset: 0, transform: 'scale(1.02, 0.12)' },
                    { offset: 0.38, transform: 'scale(0.99, 0.30)' },
                    { offset: 0.48, transform: 'scale(1.00, 0.25)' },
                    { offset: 1, transform: 'scale(1.02, 0.12)' }
                  ],
                  breathOpts
                )
              )
            );
          }
          if (tongue) {
            tongue.style.transform = 'translateY(0px) scale(0.96, 0)';
            tongue.style.opacity = '0';
          }
        } else {
          if (innerOrgan && typeof innerOrgan.animate === 'function') {
            this.somaticAnims.push(
              this._registerAnim(
                innerOrgan.animate(
                  [
                    { offset: 0, transform: 'scale(0.93, 1.01)' },
                    { offset: 0.38, transform: 'scale(0.985, 0.995)' },
                    { offset: 0.48, transform: 'scale(0.975, 0.998)' },
                    { offset: 1, transform: 'scale(0.93, 1.01)' }
                  ],
                  breathOpts
                )
              )
            );
          }
          if (cleft && typeof cleft.animate === 'function') {
            this.somaticAnims.push(
              this._registerAnim(
                cleft.animate(
                  [
                    { offset: 0, transform: 'scale(0.38, 0.96)' },
                    { offset: 0.38, transform: 'scale(0.18, 0.98)' },
                    { offset: 0.48, transform: 'scale(0.22, 0.975)' },
                    { offset: 1, transform: 'scale(0.38, 0.96)' }
                  ],
                  breathOpts
                )
              )
            );
          }
          if (clit && layerProf.clitX && typeof clit.animate === 'function') {
            this.somaticAnims.push(
              this._registerAnim(
                clit.animate(
                  [
                    { offset: 0, transform: 'scale(1, 1)' },
                    { offset: 0.38, transform: 'scale(0.975, 1.01)' },
                    { offset: 0.48, transform: 'scale(0.98, 1.008)' },
                    { offset: 1, transform: 'scale(1, 1)' }
                  ],
                  breathOpts
                )
              )
            );
          }
        }

        if (flush && typeof flush.animate === 'function') {
          this.somaticAnims.push(
            this._registerAnim(
              flush.animate(
                [
                  { offset: 0, transform: 'scale(1)', opacity: flushBaseOp },
                  { offset: 0.38, transform: 'scale(1.02)', opacity: flushPeakOp },
                  { offset: 0.48, transform: 'scale(1.015)', opacity: flushPeakOp },
                  { offset: 1, transform: 'scale(1)', opacity: flushBaseOp }
                ],
                breathOpts
              )
            )
          );
        }
        if (halo && typeof halo.animate === 'function') {
          this.somaticAnims.push(
            this._registerAnim(
              halo.animate(
                [
                  { offset: 0, transform: 'scale(0.95)', opacity: 0.22 },
                  { offset: 0.4, transform: 'scale(1.01)', opacity: 0.30 },
                  { offset: 1, transform: 'scale(0.95)', opacity: 0.22 }
                ],
                breathOpts
              )
            )
          );
        }

        if (this.somaticCycleAnim) {
          this.somaticCycleAnim.onfinish = () => {
            scheduleBreathIdleCycle();
          };
        }
      };

      if (!wasActive) {
        core.style.transform = 'scale(0.95)';
        core.style.opacity = '1';
        if (innerOrgan) innerOrgan.style.transform = organClosed;
        if (cleft) cleft.style.transform = cleftClosed;
        if (clit && layerProf.clitX) clit.style.transform = 'scale(1, 1)';
        if (tongue && layerProf.hasTongue) {
          tongue.style.transform = 'translateY(0px) scale(0.96, 0)';
          tongue.style.opacity = '0';
        }
        if (flush) {
          flush.style.transform = 'scale(1)';
          flush.style.opacity = String(Number(baseFlush.toFixed(2)));
        }
        if (halo) {
          halo.style.transform = 'scale(0.95)';
          halo.style.opacity = '0.24';
        }
        scheduleBreathIdleCycle();
        return;
      }

      const damping = Math.max(0, Number(layerProf.damping ?? 0));
      const settleDur = Math.round(520 + damping * 1650);
      const settleOpts = {
        duration: settleDur,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        fill: 'forwards'
      };
      this.somaticAnims = [];
      this.somaticCycleAnim = this._registerAnim(
        core.animate(
          [
            { transform: `scale(${prevScale.toFixed(2)})`, opacity: 1 },
            { transform: 'scale(0.95)', opacity: 1 }
          ],
          settleOpts
        )
      );

      const organFrom = `scale(${Number(layerProf.organX[0]).toFixed(2)}, ${Number(layerProf.organY[0]).toFixed(2)})`;
      const cleftFrom = `scale(${Number(layerProf.cleftX[0]).toFixed(2)}, ${Number(layerProf.cleftY[0]).toFixed(2)})`;

      const settleLayers = [
        [innerOrgan, [{ transform: organFrom }, { transform: organClosed }]],
        [hasCleft ? cleft : null, [{ transform: cleftFrom }, { transform: cleftClosed }]],
        [
          clit && layerProf.clitX ? clit : null,
          [{ transform: `scale(${Number(layerProf.clitX[0]).toFixed(2)}, 1)` }, { transform: 'scale(1, 1)' }]
        ],
        [
          tongue && layerProf.hasTongue ? tongue : null,
          [
            {
              transform: `translateY(0px) scale(0.96, ${Number(layerProf.tongueY?.[0] ?? 0.08).toFixed(2)})`,
              opacity: 0.25
            },
            { transform: 'translateY(0px) scale(0.96, 0)', opacity: 0 }
          ]
        ],
        [
          flush,
          [
            { transform: 'scale(1.04)', opacity: Number(Math.min(0.85, baseFlush + 0.14).toFixed(2)) },
            { transform: 'scale(1)', opacity: Number(baseFlush.toFixed(2)) }
          ]
        ],
        [
          halo,
          [
            { transform: 'scale(1.04)', opacity: 0.34 },
            { transform: 'scale(0.95)', opacity: 0.24 }
          ]
        ]
      ];
      settleLayers.forEach(([el, frames]) => {
        if (el && typeof el.animate === 'function') {
          this.somaticAnims.push(this._registerAnim(el.animate(frames, settleOpts)));
        }
      });
      if (this.somaticCycleAnim) {
        this.somaticCycleAnim.onfinish = () => {
          scheduleBreathIdleCycle();
        };
      }
      return;
    }

    this.somaticWasActive = true;
    let lastLiveMode = tel.somaticMode;

    const scheduleNextBeat = () => {
      if (!isAlive()) {
        this.stop();
        return;
      }

      const liveTel = resolveLiveTel();
      if (!liveTel || liveTel.somaticMode === 'idle') {
        this.stop();
        return;
      }
      if (liveTel.somaticPaused) {
        this.start(orb, liveTel);
        return;
      }
      if (liveTel.somaticMode !== lastLiveMode) {
        this.somaticPhraseQueue = [];
        lastLiveMode = liveTel.somaticMode;
      }

      const liveArousal = liveTel.arousal || 0;
      const liveBaseDurMs = Math.max(160, Math.round(1000 / Math.max(0.3, liveTel.somaticHz || 0.33)));

      if (liveTel.somaticMode === 'nipple_pull' || liveTel.somaticMode === 'breast_knead') {
        const isPull = liveTel.somaticMode === 'nipple_pull';
        const liveForce = Math.max(1, Number(liveTel.activeForce ?? 4));
        const dur = isPull ? Math.max(420, Math.round(liveBaseDurMs * 1.35)) : Math.max(160, liveBaseDurMs);
        this.somaticAnims = [];
        const flushBase = Number(Math.min(0.45, 0.2 + (liveArousal / 10) * 0.22).toFixed(2));
        const flushPeak = Number(Math.min(0.85, flushBase + 0.25).toFixed(2));
        const bSize = clamp(Number(liveTel.breastSize ?? 1), 0, 4);

        /** @type {Array<['left' | 'right', number]>} */
        const breastSidePairs = [
          ['left', -1],
          ['right', 1]
        ];
        const breastSides = breastSidePairs.map(([side, sideSign]) => {
          const nodes = {
            sideSign,
            cx: getBreastCenterX(sideSign, bSize),
            breast: orb.querySelector(`.vital-breast-${side}`),
            fill: orb.querySelector(`.vital-breast-fill-${side}`),
            areola: orb.querySelector(`.vital-areola-${side}`),
            nipple: orb.querySelector(`.vital-nipple-${side}`),
            edgeTop: orb.querySelector(`.vital-breast-edge-top-${side}`),
            edgeBot: orb.querySelector(`.vital-breast-edge-bottom-${side}`),
            edgeLeft: orb.querySelector(`.vital-breast-edge-left-${side}`),
            edgeRight: orb.querySelector(`.vital-breast-edge-right-${side}`)
          };
          [nodes.breast, nodes.areola, nodes.nipple].forEach((el) => {
            if (!el) return;
            el.style.animation = 'none';
            el.style.transformBox = 'fill-box';
            el.style.transformOrigin = 'center';
          });
          return nodes;
        });

        const moveScale = 0.55 + bSize * 0.14;
        const forceAmp = 0.72 + (liveForce / 10) * 1.15;
        const speedNorm = clamp((liveForce - 1) / 9, 0, 1);
        const nipInertia = 1 + Math.pow(speedNorm, 1.35) * 0.95;
        const pullForceAmp = 1.52 + (liveForce / 10) * 0.85;
        const pullBreastAmp = 0.92 + (liveForce / 10) * 0.90;
        const pullAmp = moveScale * pullForceAmp * (1 + Math.pow(speedNorm, 1.35) * 0.65);
        const deformBoost = (1 + (4 - bSize) * 0.08) * (0.82 + (liveForce / 10) * 0.155);
        const edgeOpacityScale = getBreastEdgeOpacityScale(bSize);

        const animateBreastMorph = (nodes, steps) => {
          const fillFrames = [];
          const topFrames = [];
          const botFrames = [];
          const leftFrames = [];
          const rightFrames = [];
          steps.forEach(({ offset, dirX = 0, dirY = 0, nipDx = 0, nipDy = 0, easing }) => {
            const shapes = buildBreastShapePaths(nodes.cx, bSize, dirX, dirY, nipDx, nipDy, nodes.sideSign);
            const fillFrame = { offset, d: `path("${shapes.breastPath}")` };
            if (easing) fillFrame.easing = easing;
            fillFrames.push(fillFrame);

            const topOp = clamp(Math.max(0, -dirY) * 0.92, 0, 0.9) * edgeOpacityScale;
            const botOp = clamp(0.72 + dirY * 0.45, 0.08, 0.92) * edgeOpacityScale;
            const leftOp = clamp(0.16 + (-dirX) * 0.74 - Math.max(0, dirX) * 0.08, 0.06, 0.88) * edgeOpacityScale;
            const rightOp = clamp(0.16 + dirX * 0.74 - Math.max(0, -dirX) * 0.08, 0.06, 0.88) * edgeOpacityScale;

            topFrames.push({ offset, d: `path("${shapes.upperEdgePath}")`, opacity: Number(topOp.toFixed(2)) });
            botFrames.push({ offset, d: `path("${shapes.lowerEdgePath}")`, opacity: Number(botOp.toFixed(2)) });
            leftFrames.push({ offset, d: `path("${shapes.leftEdgePath}")`, opacity: Number(leftOp.toFixed(2)) });
            rightFrames.push({ offset, d: `path("${shapes.rightEdgePath}")`, opacity: Number(rightOp.toFixed(2)) });
          });
          [
            [nodes.fill, fillFrames],
            [nodes.edgeTop, topFrames],
            [nodes.edgeBot, botFrames],
            [nodes.edgeLeft, leftFrames],
            [nodes.edgeRight, rightFrames]
          ].forEach(([el, frames]) => {
            if (el) this.somaticAnims.push(this._registerAnim(el.animate(frames, { duration: dur, fill: 'none' })));
          });
        };

        const toNippleKeyframes = (steps, offsetScale = 1) =>
          steps.map(({ offset, nipDx, nipDy, stretch = 1, squash = 1, easing }) => {
            const dx = nipDx * offsetScale;
            const dy = nipDy * offsetScale;
            const mag = Math.hypot(dx, dy);
            const hasDir = mag > 0.15 && (Math.abs(stretch - 1) > 0.01 || Math.abs(squash - 1) > 0.01);
            let a = 1;
            let b = 0;
            let d = 1;
            if (hasDir) {
              const ux = dx / mag;
              const uy = dy / mag;
              const along = 1 + (stretch - 1) * deformBoost * offsetScale;
              const perp = 1 + (squash - 1) * deformBoost * offsetScale;
              a = along * ux * ux + perp * uy * uy;
              b = (along - perp) * ux * uy;
              d = along * uy * uy + perp * ux * ux;
            }
            const frame = {
              offset,
              transform: `translate(${dx.toFixed(2)}px, ${dy.toFixed(2)}px) matrix(${a.toFixed(3)}, ${b.toFixed(3)}, ${b.toFixed(3)}, ${d.toFixed(3)}, 0, 0)`
            };
            if (easing) frame.easing = easing;
            return frame;
          });

        const modeSpec = (() => {
          const smallFactor = (4 - bSize) / 4;
          if (isPull) {
            const pullShapeAmp = clamp(0.46 + (liveForce / 10) * 0.66, 0.46, 1.12) * (1 + smallFactor * 0.48);
            return {
              coreFrames: [
                { offset: 0, transform: 'scale(1)' },
                { offset: 0.60, transform: 'scale(1.03)' },
                { offset: 0.74, transform: 'scale(0.98)' },
                { offset: 1, transform: 'scale(1)' }
              ],
              buildBreastFrames: (dir) => [
                { offset: 0, transform: 'translate(0px, 0px)' },
                { offset: 0.60, transform: `translate(${(dir * 0.35 * moveScale * pullBreastAmp).toFixed(2)}px, ${(-1.55 * moveScale * pullBreastAmp).toFixed(2)}px)` },
                { offset: 0.74, transform: `translate(${(-dir * 0.14 * moveScale * pullBreastAmp).toFixed(2)}px, ${(0.58 * moveScale * pullBreastAmp).toFixed(2)}px)` },
                { offset: 0.86, transform: `translate(${(dir * 0.06 * moveScale * pullBreastAmp).toFixed(2)}px, ${(-0.22 * moveScale * pullBreastAmp).toFixed(2)}px)` },
                { offset: 1, transform: 'translate(0px, 0px)' }
              ],
              buildSteps: (dir) => [
                { offset: 0, nipDx: 0, nipDy: 0, stretch: 1, squash: 1, dirX: 0, dirY: 0, easing: 'ease-out' },
                { offset: 0.60, nipDx: dir * 1.15 * pullAmp, nipDy: -2.75 * pullAmp, stretch: 1.30, squash: 0.80, dirX: dir * 0.45 * pullShapeAmp, dirY: -1.20 * pullShapeAmp, easing: 'cubic-bezier(0.16, 0.92, 0.3, 1)' },
                { offset: 0.73, nipDx: -dir * 0.48 * pullAmp, nipDy: 1.15 * pullAmp, stretch: 1.16, squash: 0.87, dirX: -dir * 0.18 * pullShapeAmp, dirY: 0.48 * pullShapeAmp, easing: 'ease-out' },
                { offset: 0.84, nipDx: dir * 0.26 * pullAmp, nipDy: -0.60 * pullAmp, stretch: 1.09, squash: 0.93, dirX: dir * 0.08 * pullShapeAmp, dirY: -0.22 * pullShapeAmp, easing: 'ease-in-out' },
                { offset: 0.93, nipDx: -dir * 0.10 * pullAmp, nipDy: 0.24 * pullAmp, stretch: 1.04, squash: 0.97, dirX: 0, dirY: 0.08 * pullShapeAmp, easing: 'ease-in-out' },
                { offset: 1, nipDx: 0, nipDy: 0, stretch: 1, squash: 1, dirX: 0, dirY: 0 }
              ],
              peakRatio: 0.60,
              soundType: 'slime_insert',
              peakImpact: 0.16
            };
          }

          const isRapidCombo = liveForce >= 6.0;
          const kneadMoveScale = 0.84 + bSize * 0.068;
          const kneadNipAmp = kneadMoveScale * forceAmp * nipInertia;
          const restY = isRapidCombo ? -0.58 * kneadMoveScale * forceAmp : 0;
          const kneadShapeAmp = clamp(0.55 + (liveForce / 10) * 0.58, 0.5, 1.15) * (1 + smallFactor * 0.85);
          const nipRestY = isRapidCombo ? -0.68 * kneadNipAmp : 0;
          const restDirY = isRapidCombo ? -0.32 * kneadShapeAmp : 0;
          return {
            coreFrames: [
              { offset: 0, transform: 'scale(0.98)' },
              { offset: 0.68, transform: 'scale(1.06)' },
              { offset: 1, transform: 'scale(0.98)' }
            ],
            buildBreastFrames: (dir) => [
              { offset: 0, transform: `translate(0px, ${restY.toFixed(2)}px)` },
              { offset: 0.16, transform: `translate(${(dir * 0.95 * kneadMoveScale * forceAmp).toFixed(2)}px, ${(0.45 * kneadMoveScale * forceAmp).toFixed(2)}px)` },
              { offset: 0.34, transform: `translate(0px, ${(1.05 * kneadMoveScale * forceAmp).toFixed(2)}px)` },
              { offset: 0.52, transform: `translate(${(-dir * 1.10 * kneadMoveScale * forceAmp).toFixed(2)}px, ${(0.25 * kneadMoveScale * forceAmp).toFixed(2)}px)`, easing: 'cubic-bezier(0.2, 0.95, 0.35, 1)' },
              { offset: 0.68, transform: `translate(${(-dir * 0.35 * kneadMoveScale * forceAmp).toFixed(2)}px, ${(-1.95 * kneadMoveScale * forceAmp).toFixed(2)}px)`, easing: 'cubic-bezier(0.25, 0.85, 0.4, 1)' },
              { offset: 0.84, transform: `translate(${(-dir * 0.10 * kneadMoveScale * forceAmp).toFixed(2)}px, ${(0.52 * kneadMoveScale * forceAmp).toFixed(2)}px)` },
              { offset: 1, transform: `translate(0px, ${restY.toFixed(2)}px)` }
            ],
            buildSteps: (dir) => [
              { offset: 0, nipDx: -dir * 0.22 * kneadNipAmp, nipDy: 1.12 * kneadNipAmp + nipRestY * 0.35, stretch: 1.18, squash: 0.88, dirX: -dir * 0.15 * kneadShapeAmp, dirY: 0.45 * kneadShapeAmp + restDirY * 0.4 },
              { offset: 0.13, nipDx: dir * 0.18 * kneadNipAmp, nipDy: -0.52 * kneadNipAmp + nipRestY * 0.4, stretch: 1.10, squash: 0.92, dirX: dir * 0.15 * kneadShapeAmp, dirY: -0.22 * kneadShapeAmp },
              { offset: 0.25, nipDx: 0, nipDy: nipRestY, stretch: 1, squash: 1, dirX: 0, dirY: restDirY },
              { offset: 0.42, nipDx: dir * 1.85 * kneadNipAmp, nipDy: 0.72 * kneadNipAmp, stretch: 1.16, squash: 0.87, dirX: dir * 0.88 * kneadShapeAmp, dirY: 0.35 * kneadShapeAmp },
              { offset: 0.59, nipDx: 0, nipDy: 1.95 * kneadNipAmp, stretch: 1.22, squash: 0.84, dirX: 0, dirY: 0.88 * kneadShapeAmp },
              { offset: 0.76, nipDx: -dir * 1.98 * kneadNipAmp, nipDy: 0.55 * kneadNipAmp, stretch: 1.16, squash: 0.88, dirX: -dir * 0.92 * kneadShapeAmp, dirY: 0.22 * kneadShapeAmp, easing: 'cubic-bezier(0.18, 0.92, 0.32, 1)' },
              { offset: 0.90, nipDx: -dir * 0.65 * kneadNipAmp, nipDy: -3.05 * kneadNipAmp, stretch: 1.28, squash: 0.78, dirX: -dir * 0.35 * kneadShapeAmp, dirY: -1.10 * kneadShapeAmp, easing: 'cubic-bezier(0.22, 0.85, 0.38, 1)' },
              { offset: 1, nipDx: -dir * 0.22 * kneadNipAmp, nipDy: 1.12 * kneadNipAmp + nipRestY * 0.35, stretch: 1.18, squash: 0.88, dirX: -dir * 0.15 * kneadShapeAmp, dirY: 0.45 * kneadShapeAmp + restDirY * 0.4 }
            ],
            peakRatio: 0.68,
            soundType: 'thud_heavy',
            peakImpact: 0.18
          };
        })();

        this.somaticCycleAnim = this._registerAnim(core.animate(modeSpec.coreFrames, { duration: dur, fill: 'forwards' }));
        breastSides.forEach((nodes) => {
          const steps = modeSpec.buildSteps(nodes.sideSign);
          if (nodes.breast) {
            this.somaticAnims.push(
              this._registerAnim(nodes.breast.animate(modeSpec.buildBreastFrames(nodes.sideSign), { duration: dur, fill: 'none' }))
            );
          }
          if (nodes.areola) {
            this.somaticAnims.push(this._registerAnim(nodes.areola.animate(toNippleKeyframes(steps, 0.88), { duration: dur, fill: 'none' })));
          }
          if (nodes.nipple) {
            this.somaticAnims.push(this._registerAnim(nodes.nipple.animate(toNippleKeyframes(steps, 1), { duration: dur, fill: 'none' })));
          }
          animateBreastMorph(nodes, steps);
        });
        const peakTid = window.setTimeout(() => {
          if (isAlive()) {
            this.hooks.onPlayBreastSound?.(modeSpec.soundType);
            this.hooks.onPeakImpact?.(modeSpec.peakImpact);
          }
        }, Math.round((dur * modeSpec.peakRatio) / this.playbackRate));
        this.somaticAudioTimers.push(peakTid);
        if (flush && typeof flush.animate === 'function') {
          this.somaticAnims.push(
            this._registerAnim(
              flush.animate([{ opacity: flushBase }, { opacity: flushPeak }, { opacity: flushBase }], { duration: dur, fill: 'none' })
            )
          );
        }
        if (halo && typeof halo.animate === 'function') {
          this.somaticAnims.push(
            this._registerAnim(
              halo.animate(
                [
                  { transform: 'scale(0.95)', opacity: 0.24 },
                  { transform: 'scale(1.22)', opacity: 0.58 },
                  { transform: 'scale(0.95)', opacity: 0.24 }
                ],
                { duration: dur, fill: 'none' }
              )
            )
          );
        }
        if (this.somaticCycleAnim) {
          this.somaticCycleAnim.onfinish = () => {
            scheduleNextBeat();
          };
        }
        return;
      }

      const liveProf = resolveSomaticLayerProfile(liveTel.somaticMode, liveArousal, {
        labiaAppearance: liveTel.labiaAppearance,
        rodSize: liveTel.rodSize,
        activeForce: liveTel.activeForce ?? liveArousal
      });

      if (this.somaticPhraseQueue.length === 0) {
        this.enqueueSomaticPhrase(liveTel.somaticMode, liveArousal, liveBaseDurMs, liveTel.activeForce ?? liveArousal);
      }
      const step = this.somaticPhraseQueue.shift();
      const startS = this.somaticLastScale;
      const endS = Number((step.end ?? 0.92).toFixed(2));
      const dur = Math.max(120, step.dur || liveBaseDurMs);

      const kf = buildVitalStepKeyframes(step, startS, endS, liveArousal, liveProf, hasCleft);
      this.somaticLastScale = endS;
      this.somaticAnims = [];
      this.hooks.onScheduleAudio?.(kf.coreTrack, Math.round(dur / this.playbackRate), liveTel.somaticMode);

      this.somaticCycleAnim = this._registerAnim(
        core.animate(kf.core, {
          duration: dur,
          easing: 'ease-in-out',
          fill: 'forwards'
        })
      );

      const subLayers = [
        [innerOrgan, kf.inner],
        [hasCleft ? cleft : null, kf.cleft],
        [clit && kf.clit?.length ? clit : null, kf.clit],
        [tongue && kf.tongue?.length ? tongue : null, kf.tongue],
        [flush, kf.flush],
        [
          halo,
          [
            { transform: 'scale(0.95)', opacity: 0.24 },
            { transform: `scale(${tel.somaticMode === 'orgasm' ? 1.34 : 1.24})`, opacity: 0.62 },
            { transform: 'scale(0.95)', opacity: 0.24 }
          ]
        ]
      ];
      subLayers.forEach(([el, frames]) => {
        if (el && typeof el.animate === 'function') {
          this.somaticAnims.push(this._registerAnim(el.animate(frames, { duration: dur, easing: 'ease-in-out', fill: 'none' })));
        }
      });

      if (this.somaticCycleAnim) {
        this.somaticCycleAnim.onfinish = () => {
          scheduleNextBeat();
        };
      }
    };

    scheduleNextBeat();
  }
}
