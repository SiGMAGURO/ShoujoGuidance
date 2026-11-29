/**
 * SomaticLowerModule — 供主遊戲 (dist/main.js) 動態掛載的軟組織 WebGL 2D Mesh 模組
 * 單一來源：直接讀取 softbody-svg-lab/ 內的 shaders/cel_shader_defs.svg、assets/lower_body.svg、
 * engine/physics_rig.js 與 engine/webgl_renderer.js，確保實驗室修改與遊戲同步。
 * 所有遊戲下體行為（自慰 / 插入 / 玩家插入 / 高潮）統一以「道具插入中 (toy)」XY 軸純 delta 物理實作。
 */
import { SoftbodyPhysicsRig } from './engine/physics_rig.js';
import { WebGLLowerMeshRenderer } from './engine/webgl_renderer.js';

const SKIN_TONE_HEX = ['#FFF2EC', '#FFE8DF', '#F3D2BE', '#C58C68'];

let _cachedAssetsPromise = null;

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

async function loadLabAssets() {
  if (_cachedAssetsPromise) return _cachedAssetsPromise;
  const defsUrl = new URL('./shaders/cel_shader_defs.svg', import.meta.url).href;
  const lowerUrl = new URL('./assets/lower_body.svg', import.meta.url).href;

  _cachedAssetsPromise = Promise.all([
    fetch(defsUrl).then((r) => {
      if (!r.ok) throw new Error(`Failed to fetch ${defsUrl}: ${r.status}`);
      return r.text();
    }),
    fetch(lowerUrl).then((r) => {
      if (!r.ok) throw new Error(`Failed to fetch ${lowerUrl}: ${r.status}`);
      return r.text();
    })
  ]).then(([defsXml, lowerXml]) => ({ defsXml, lowerXml }));

  _cachedAssetsPromise.catch(() => {
    _cachedAssetsPromise = null;
  });
  return _cachedAssetsPromise;
}

function isInsertionMode(somaticMode) {
  return somaticMode === 'insert' || somaticMode === 'insert_player';
}

function mapTelemetryToRigParams(tel = {}) {
  const skinIdx = clamp(Math.round(Number(tel.skinTone ?? 1)), 0, SKIN_TONE_HEX.length - 1);
  const arousal = clamp(Number(tel.arousal ?? 0), 0, 10);
  const labiaAppearance = clamp(Number(tel.labiaAppearance ?? 1), 0, 3);
  const vaginaState = clamp(Number(tel.vaginaState ?? 0), 0, 4);
  const rodSize = clamp(Number(tel.rodSize ?? 2), 1, 5);
  const mode = String(tel.somaticMode || 'idle');
  const somaticHz = clamp(Number(tel.somaticHz || (tel.somaticSec ? 1 / Math.max(0.25, tel.somaticSec) : 1.15)), 0.4, 4.5);

  const excitementLevel = clamp(arousal / 10, 0, 1);
  const cavityProgress = isInsertionMode(mode)
    ? clamp(0.14 + (vaginaState / 4) * 0.25, 0.14, 0.45)
    : clamp((vaginaState / 4) * 0.12, 0, 0.16);
  const thighAbductionDeg = isInsertionMode(mode)
    ? clamp(18 + arousal * 1.6, 18, 36)
    : clamp(10 + arousal * 1.4, 10, 28);

  return {
    baseSkinColor: SKIN_TONE_HEX[skinIdx] || '#FFE8DF',
    excitementLevel,
    cavityProgress,
    labiaAppearance,
    vaginaState,
    rodSize,
    thighAbductionDeg,
    somaticMode: mode,
    somaticHz,
    paused: Boolean(tel.somaticPaused)
  };
}

export class SomaticLowerModule {
  constructor() {
    this.hostEl = null;
    this.stageEl = null;
    this.canvasEl = null;
    this.hiddenSvgWrap = null;
    this.lowerSvg = null;
    this.rig = null;
    this.renderer = null;
    this.destroyed = false;
    this._suppressNextClick = false;
    this._dragOrigin = null;
    this._userPointerActive = false;
    this._boundListeners = [];

    this._motionRaf = null;
    this._lastFrameTs = 0;
    this._currentParams = mapTelemetryToRigParams({});
    this._circlePhase = 0;
    this._circleDir = 1;
    this._nextDirSwitchAt = 0;
    this._insertPhase = 0;
    this._wobbleClock = 0;
    this._nextWobbleAt = 0;
    this._wobbleImpulse = 0;
  }

  static isSupported() {
    if (typeof document === 'undefined') return false;
    try {
      const testCanvas = document.createElement('canvas');
      return Boolean(
        testCanvas.getContext('webgl', { alpha: true }) ||
        testCanvas.getContext('experimental-webgl', { alpha: true })
      );
    } catch {
      return false;
    }
  }

  async mount(hostEl, telemetry = {}, options = {}) {
    if (!hostEl || this.destroyed) return false;
    if (!SomaticLowerModule.isSupported()) return false;

    const { defsXml, lowerXml } = await loadLabAssets();
    if (this.destroyed || !hostEl.isConnected) return false;

    this.hostEl = hostEl;

    const stageEl = document.createElement('div');
    stageEl.className = 'somatic-lab-stage';
    stageEl.style.cssText = 'position:relative;width:100%;height:100%;overflow:hidden;border-radius:inherit;touch-action:none;';

    // 隱藏式 SVG DOM 來源：供 SoftbodyPhysicsRig 讀取幾何、骨骼與調色盤，skipLowerSvgDomRender 避免多餘重繪
    const hiddenWrap = document.createElement('div');
    hiddenWrap.setAttribute('aria-hidden', 'true');
    hiddenWrap.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;opacity:0;pointer-events:none;';
    hiddenWrap.innerHTML = `${defsXml}${lowerXml}`;

    const lowerSvg = hiddenWrap.querySelector('#svg-lower') || hiddenWrap.querySelector('svg:last-of-type');
    if (!lowerSvg) {
      throw new Error('lower_body.svg root #svg-lower not found');
    }

    const canvas = document.createElement('canvas');
    canvas.className = 'somatic-lab-canvas';
    // 維持 440:240 (1.833:1) 原始比例並置中放大聚焦於中央外陰區，避免在正方形體感圓球內被壓扁
    canvas.style.cssText = 'position:absolute;left:50%;top:50%;width:240%;height:131%;transform:translate(-50%,-54%);display:block;pointer-events:auto;';

    canvas.width = 880;
    canvas.height = 480;

    stageEl.appendChild(hiddenWrap);
    stageEl.appendChild(canvas);
    hostEl.appendChild(stageEl);

    this.stageEl = stageEl;
    this.hiddenSvgWrap = hiddenWrap;
    this.lowerSvg = lowerSvg;
    this.canvasEl = canvas;

    const mapped = mapTelemetryToRigParams(telemetry);
    this._currentParams = mapped;
    this.rig = new SoftbodyPhysicsRig({
      lowerSvg,
      skipLowerSvgDomRender: true,
      baseSkinColor: mapped.baseSkinColor,
      excitementLevel: mapped.excitementLevel,
      cavityProgress: mapped.cavityProgress,
      labiaAppearance: mapped.labiaAppearance,
      vaginaState: mapped.vaginaState,
      rodSize: mapped.rodSize,
      onSomaticSound: options.onSomaticSound || null
    });

    this.renderer = new WebGLLowerMeshRenderer(canvas, this.rig);
    if (!this.renderer.isSupported()) {
      this.destroy();
      return false;
    }

    // 全部下體行為（自慰/插入/玩家插入/高潮）統一以道具插入中 (toy) 的 XY 純 delta 物理實作
    this.rig.lowerSvg = lowerSvg;
    this.rig.setInteractionMode('toy');
    this.rig.setRodSize(mapped.rodSize);
    this.rig.setThighAbduction(mapped.thighAbductionDeg);

    this._bindPointerDrag(canvas);
    this.rig.start();
    this.renderer.start();
    this._startAutoToyLoop();
    return true;
  }

  _bindPointerDrag(canvas) {
    // 玩家直接拖曳畫布時與實驗室「道具插入中」完全一致（純 Delta 控制），放開後交回遊戲自動驅動
    const toSvgPoint = (ev) => {
      const rect = canvas.getBoundingClientRect();
      const nx = (ev.clientX - rect.left) / Math.max(1, rect.width);
      const ny = (ev.clientY - rect.top) / Math.max(1, rect.height);
      return {
        x: clamp(nx * 440, 0, 440),
        y: clamp(ny * 240, 0, 240)
      };
    };

    const onPointerDown = (ev) => {
      if (!this.rig) return;
      this._suppressNextClick = false;
      this._dragOrigin = { x: ev.clientX, y: ev.clientY };
      this._userPointerActive = true;
      const pt = toSvgPoint(ev);
      this.rig.setInteractionMode('toy');
      this.rig.setToyPointer(pt.x, pt.y, true);
      try { canvas.setPointerCapture(ev.pointerId); } catch {}
    };

    const onPointerMove = (ev) => {
      if (!this._userPointerActive || !this.rig) return;
      if (this._dragOrigin) {
        const dist = Math.hypot(ev.clientX - this._dragOrigin.x, ev.clientY - this._dragOrigin.y);
        if (dist > 4) this._suppressNextClick = true;
      }
      const pt = toSvgPoint(ev);
      this.rig.setToyPointer(pt.x, pt.y, true);
    };

    const onPointerUp = (ev) => {
      this._userPointerActive = false;
      this._dragOrigin = null;
      if (this.rig) {
        this.rig.setToyPointer(225, 220, false);
      }
      try { canvas.releasePointerCapture(ev.pointerId); } catch {}
    };

    const onClickCapture = (ev) => {
      if (this._suppressNextClick) {
        this._suppressNextClick = false;
        ev.stopPropagation();
        ev.preventDefault();
      }
    };

    const listeners = [
      [canvas, 'pointerdown', onPointerDown, false],
      [canvas, 'pointermove', onPointerMove, false],
      [canvas, 'pointerup', onPointerUp, false],
      [canvas, 'pointercancel', onPointerUp, false],
      [canvas, 'click', onClickCapture, true]
    ];
    for (const [el, type, fn, cap] of listeners) {
      el.addEventListener(type, fn, cap);
      this._boundListeners.push([el, type, fn, cap]);
    }
  }

  _startAutoToyLoop() {
    if (this._motionRaf) return;
    this._lastFrameTs = performance.now();
    this._nextDirSwitchAt = this._lastFrameTs + 2200;
    this._nextWobbleAt = this._lastFrameTs + 900;

    const tick = (now) => {
      if (this.destroyed) return;
      const dt = clamp((now - this._lastFrameTs) / 1000, 0.004, 0.05);
      this._lastFrameTs = now;

      if (this.rig && !this._userPointerActive) {
        this._stepAutoToyMotion(now, dt);
      }
      this._motionRaf = window.requestAnimationFrame(tick);
    };
    this._motionRaf = window.requestAnimationFrame(tick);
  }

  _stepAutoToyMotion(now, dt) {
    const p = this._currentParams;
    const ts = this.rig.toyState;
    if (!ts) return;

    if (p.paused || p.somaticMode === 'idle') {
      ts.active = false;
      ts.targetDepth = 0;
      ts.pendingDx = 0;
      ts.pendingDy = 0;
      return;
    }

    this.rig.setInteractionMode('toy');
    ts.active = true;
    const exc = p.excitementLevel;

    if (p.somaticMode === 'masturbation') {
      // 自慰：XY 軸順時針 / 逆時針畫圓並偶爾切換方向；興奮度越高，減少旋轉角度並提高畫圓範圍與速度，營造快速摩擦
      ts.targetDepth = 0;
      if (now >= this._nextDirSwitchAt) {
        this._circleDir = -this._circleDir;
        const switchMs = (1 - exc * 0.45) * (1400 + Math.random() * 1400);
        this._nextDirSwitchAt = now + switchMs;
      }

      // 興奮度越高：角速度越快、畫圓半徑(範圍)越大，但單向累積旋轉角度縮減為高頻急促往返弧線
      const angularSpeed = 4.2 + exc * 8.5;
      const maxArcAngle = Math.PI * 2 * (1 - exc * 0.58); // 0 興奮度繞整圈，高興奮度縮減角度快速搓揉
      this._circlePhase += this._circleDir * angularSpeed * dt;
      if (Math.abs(this._circlePhase) > maxArcAngle * 0.5 && exc > 0.35) {
        this._circleDir = -this._circleDir;
        this._circlePhase = clamp(this._circlePhase, -maxArcAngle * 0.5, maxArcAngle * 0.5);
      }

      const radius = 3.2 + exc * 5.8;
      const dx = Math.cos(this._circlePhase) * radius * this._circleDir;
      const dy = Math.sin(this._circlePhase) * radius;
      ts.pendingDx = clamp(ts.pendingDx * 0.4 + dx, -36, 36);
      ts.pendingDy = clamp((ts.pendingDy || 0) * 0.4 + dy, -28, 28);
      return;
    }

    if (isInsertionMode(p.somaticMode)) {
      // 插入 / 玩家插入：Y 軸依體感節奏上下抽插，並加上偶爾小幅 X 偏移量模擬自然晃動感
      const hz = p.somaticHz;
      this._insertPhase = (this._insertPhase + hz * Math.PI * 2 * dt) % (Math.PI * 2);
      // 不對稱抽插波形：推進略快、頂端略停頓、拉回帶阻力
      const rawSin = Math.sin(this._insertPhase);
      const shaped = rawSin >= 0 ? Math.pow(rawSin, 0.78) : -Math.pow(-rawSin, 1.15);
      const minDepth = 0.08 + exc * 0.08;
      const maxDepth = clamp(0.68 + exc * 0.24, 0.68, 0.94);
      ts.targetDepth = minDepth + ((shaped + 1) * 0.5) * (maxDepth - minDepth);

      // 偶爾小幅 X 偏移模擬晃動感
      this._wobbleClock += dt;
      if (now >= this._nextWobbleAt) {
        this._wobbleImpulse = (Math.random() * 2 - 1) * (1.8 + exc * 2.2);
        this._nextWobbleAt = now + 450 + Math.random() * 900;
      }
      this._wobbleImpulse *= Math.pow(0.06, dt);
      const subtleDrift = Math.sin(this._wobbleClock * 2.1) * 0.55;
      ts.pendingDx = clamp(ts.pendingDx * 0.45 + subtleDrift + this._wobbleImpulse, -14, 14);
      ts.pendingDy = 0;
      return;
    }

    if (p.somaticMode === 'orgasm') {
      // 高潮：淺深微幅急促痙攣加上快速小幅搓顫
      this._insertPhase = (this._insertPhase + 3.4 * Math.PI * 2 * dt) % (Math.PI * 2);
      ts.targetDepth = clamp(0.32 + Math.sin(this._insertPhase) * 0.14, 0.1, 0.65);
      ts.pendingDx = Math.sin(this._insertPhase * 1.7) * 3.4;
      ts.pendingDy = Math.cos(this._insertPhase * 1.3) * 2.4;
    }
  }

  updateTelemetry(telemetry = {}) {
    if (this.destroyed || !this.rig) return;
    const mapped = mapTelemetryToRigParams(telemetry);
    this._currentParams = mapped;
    this.rig.setStyleParams({
      baseSkinColor: mapped.baseSkinColor,
      excitementLevel: mapped.excitementLevel,
      cavityProgress: mapped.cavityProgress,
      labiaAppearance: mapped.labiaAppearance,
      vaginaState: mapped.vaginaState
    });
    this.rig.setRodSize(mapped.rodSize);
    this.rig.setThighAbduction(mapped.thighAbductionDeg);
  }

  triggerImpact(strength = 0.25) {
    if (this.destroyed || !this.rig || !this.rig.lowerRig) return;
    const s = clamp(Number(strength || 0.25), 0.08, 1.2);
    const bones = this.rig.lowerRig.bones;
    const push = (name, vx, vy) => {
      const b = bones.get(name);
      if (!b) return;
      b.vx += vx;
      b.vy += vy;
    };
    const spread = 3.2 * s;
    const lift = -4.2 * s;
    push('top_node', 0, lift * 0.7);
    push('inner_lip_L', -spread, lift);
    push('inner_lip_R', spread, lift);
    push('outer_fold_L', -spread * 0.65, lift * 0.75);
    push('outer_fold_R', spread * 0.65, lift * 0.75);
    push('groin_L', -spread * 0.35, lift * 0.35);
    push('groin_R', spread * 0.35, lift * 0.35);
    this.rig.topNodePulse = clamp((this.rig.topNodePulse || 0) + s * 0.6, 0, 1);
    if (this.rig.toyState) {
      this.rig.toyState.impactBulge = clamp((this.rig.toyState.impactBulge || 0) + s * 0.45, 0, 1);
    }
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this._motionRaf) {
      window.cancelAnimationFrame(this._motionRaf);
      this._motionRaf = null;
    }
    for (const [el, type, fn, cap] of this._boundListeners) {
      el.removeEventListener(type, fn, cap);
    }
    this._boundListeners = [];
    if (this.renderer) {
      try { this.renderer.destroy(); } catch {}
      this.renderer = null;
    }
    if (this.rig) {
      try { this.rig.stop(); } catch {}
      this.rig = null;
    }
    if (this.stageEl && this.stageEl.parentNode) {
      this.stageEl.parentNode.removeChild(this.stageEl);
    }
    this.stageEl = null;
    this.canvasEl = null;
    this.hiddenSvgWrap = null;
    this.lowerSvg = null;
    this.hostEl = null;
  }
}
