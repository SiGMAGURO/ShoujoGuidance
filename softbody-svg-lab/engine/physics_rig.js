import {
  CAVITY_RUGAE_1_STATE_0_CMDS,
  CAVITY_RUGAE_1_STATE_1_CMDS,
  CAVITY_RUGAE_2_STATE_0_CMDS,
  CAVITY_RUGAE_2_STATE_1_CMDS,
  CAVITY_STATE_0_CMDS,
  CAVITY_STATE_1_CMDS,
  FRENULUM_L_STATE_0_CMDS,
  FRENULUM_L_STATE_1_CMDS,
  FRENULUM_R_STATE_0_CMDS,
  FRENULUM_R_STATE_1_CMDS,
  HOOD_FILL_STATE_0_CMDS,
  HOOD_FILL_STATE_1_CMDS,
  HOOD_LINE_STATE_0_CMDS,
  HOOD_LINE_STATE_1_CMDS,
  LABIA_FOLD_L1_CLOSED_FRAMES,
  LABIA_FOLD_L1_OPEN_FRAMES,
  LABIA_FOLD_R1_CLOSED_FRAMES,
  LABIA_FOLD_R1_OPEN_FRAMES,
  LABIA_L_CLOSED_FRAMES,
  LABIA_L_OPEN_FRAMES,
  LABIA_R_CLOSED_FRAMES,
  LABIA_R_OPEN_FRAMES,
  LOWER_BODY_BONES,
  LOWER_BODY_SPRINGS,
  LOWER_DEFORM_SELECTORS,
  SPECULAR_L_STATE_0_CMDS,
  SPECULAR_L_STATE_1_CMDS,
  SPECULAR_R_STATE_0_CMDS,
  SPECULAR_R_STATE_1_CMDS,
  VESTIBULE_CLIP_CLOSED_FRAMES,
  VESTIBULE_CLIP_OPEN_FRAMES,
  UPPER_BODY_BONES,
  UPPER_BODY_SPRINGS,
  UPPER_DEFORM_SELECTORS
} from '../assets/morph_states.js';
import { applyCelPaletteToSvg } from '../shaders/cel_palette.js';
import { clamp, lerpPathCommands, samplePiecewiseCommands } from './path_morpher.js';
import { buildTaperedStrokePath } from './freehand_stroke.js';
import { SvgSkinningRig } from './skinning_rig.js';
import { getToyRadius } from './toy_mesh.js';

/**
 * 整合 pose-animator 逐頂點權重蒙皮 (SvgSkinningRig) 與 svg-path-morph 等錨點插值之物理引擎
 */
export class SoftbodyPhysicsRig {
  constructor(options = {}) {
    this.upperSvg = options.upperSvg || null;
    this.lowerSvg = options.lowerSvg || null;
    this.skipLowerSvgDomRender = Boolean(options.skipLowerSvgDomRender);
    this.onTelemetry = options.onTelemetry || null;
    this.onSomaticSound = options.onSomaticSound || null;
    this._lastSlimeSoundAt = 0;
    this._lastImpactSoundAt = 0;
    this._slimeTravelAccum = 0;

    this.baseSkinColor = options.baseSkinColor || '#FFE8DF';
    this.excitementLevel = clamp(Number(options.excitementLevel ?? 0.25), 0, 1);
    this.baseCavityProgress = clamp(Number(options.cavityProgress ?? 0), 0, 1);
    this.cavityProgress = this.baseCavityProgress;
    this.labiaAppearance = clamp(Number(options.labiaAppearance ?? 1.0), 0, 3);
    this.vaginaState = clamp(Number(options.vaginaState ?? 1.0), 0, 4);
    this.thighAbductionDeg = 0;
    this.topNodePulse = 0;

    // 道具插入互動模式狀態（純游標 Delta 驅動：上推插入 / 停住維持 / 下拉拔出 / 左右擺動）
    this.interactionMode = 'finger'; // 'finger' | 'toy'
    this.rodSize = clamp(Number(options.rodSize ?? 3), 1, 5);
    this.toyState = {
      active: false,
      lastPointerX: 225,
      lastPointerY: 220,
      pendingDx: 0,
      pendingDy: 0,
      targetDepth: 0,
      depth: 0,
      vx: 0,
      vy: 0,
      impactBulge: 0,
      impactArmed: true,
      impactPeakDepth: 0
    };

    this._initTaperedLineart();

    this.upperRig = this.upperSvg
      ? new SvgSkinningRig(this.upperSvg, UPPER_BODY_BONES, UPPER_BODY_SPRINGS, UPPER_DEFORM_SELECTORS)
      : null;
    this.lowerRig = this.lowerSvg
      ? new SvgSkinningRig(this.lowerSvg, LOWER_BODY_BONES, LOWER_BODY_SPRINGS, LOWER_DEFORM_SELECTORS)
      : null;

    this._rafId = null;
    this._drag = null;
    this._bindInteractions();
  }

  _initTaperedLineart() {
    // 僅於初始化時以 perfect-freehand 筆壓演算法產生兩端收尖的日系手繪折線，再交由 SvgSkinningRig 蒙皮變形
    if (this.upperSvg) {
      const clavL = this.upperSvg.getElementById('clavicle-line-L');
      if (clavL) clavL.setAttribute('d', buildTaperedStrokePath([[186, 70, 0.6], [150, 70, 1.0], [116, 66, 0.85], [92, 72, 0.5]], { size: 1.7 }));
      const clavR = this.upperSvg.getElementById('clavicle-line-R');
      if (clavR) clavR.setAttribute('d', buildTaperedStrokePath([[214, 70, 0.6], [250, 70, 1.0], [284, 66, 0.85], [308, 72, 0.5]], { size: 1.7 }));
      const cleav = this.upperSvg.getElementById('cleavage-line');
      if (cleav) cleav.setAttribute('d', buildTaperedStrokePath([[199, 138, 0.4], [199.2, 185, 1.0], [199.6, 224, 0.9], [200, 258, 0.3]], { size: 1.35 }));
    }
  }

  setStyleParams({ baseSkinColor, excitementLevel, cavityProgress, labiaAppearance, vaginaState }) {
    if (baseSkinColor !== undefined) this.baseSkinColor = baseSkinColor;
    if (excitementLevel !== undefined) this.excitementLevel = clamp(Number(excitementLevel), 0, 1);
    if (labiaAppearance !== undefined) this.labiaAppearance = clamp(Number(labiaAppearance), 0, 3);
    if (vaginaState !== undefined) this.vaginaState = clamp(Number(vaginaState), 0, 4);
    if (cavityProgress !== undefined) {
      this.baseCavityProgress = clamp(Number(cavityProgress), 0, 1);
      if (!this.toyState.active) {
        this.cavityProgress = this.baseCavityProgress;
      }
    }
    this._updateCavityAndDrivenBones();
    this._updateWetnessVisuals();
    this._applyColors();
  }

  setInteractionMode(mode) {
    this.interactionMode = mode === 'toy' ? 'toy' : 'finger';
    if (this.interactionMode !== 'toy') {
      this.toyState.active = false;
      this.toyState.depth = 0;
    }
  }

  setRodSize(size) {
    this.rodSize = clamp(Number(size) || 3, 1, 5);
  }

  setToyPointer(x, y, active) {
    const ts = this.toyState;
    const wasActive = ts.active;
    ts.active = Boolean(active);
    if (!ts.active) {
      ts.pendingDx = 0;
      return;
    }
    if (!wasActive) {
      ts.lastPointerX = x;
      ts.lastPointerY = y;
      ts.pendingDx = 0;
      ts.targetDepth = ts.depth;
      ts.impactArmed = true;
      ts.impactPeakDepth = 0;
      return;
    }
    const dx = x - ts.lastPointerX;
    const dy = y - ts.lastPointerY;
    ts.lastPointerX = x;
    ts.lastPointerY = y;

    // 純 Delta 控制：往上推 (dy < 0) 加深插入、停住維持、往下拉 (dy > 0) 拔出、左右 (dx) 擺動
    ts.targetDepth = clamp(ts.targetDepth - dy / 72, 0, 1);
    ts.pendingDx = clamp(ts.pendingDx + dx, -40, 40);
  }

  setThighAbduction(deg) {
    this.thighAbductionDeg = clamp(Number(deg) || 0, 0, 42);
    this._updateCavityAndDrivenBones();
  }

  setDebugVisible(visible) {
    this.upperRig?.setDebugVisible(visible);
    this.lowerRig?.setDebugVisible(visible);
  }

  resetAll() {
    this.thighAbductionDeg = 0;
    this.baseCavityProgress = 0;
    this.cavityProgress = 0;
    this.topNodePulse = 0;
    this.toyState.active = false;
    this.toyState.depth = 0;
    [this.upperRig, this.lowerRig].forEach((rig) => {
      if (!rig) return;
      for (const b of rig.bones.values()) {
        b.x = b.restX;
        b.y = b.restY;
        b.vx = 0;
        b.vy = 0;
        b.drivenDx = 0;
        b.drivenDy = 0;
      }
    });
    this._updateCavityAndDrivenBones();
  }

  _updateCavityAndDrivenBones() {
    if (!this.lowerRig) return;
    // 1. 等錨點雙線性插值同步更新前庭剪裁視窗、開口、左右內唇與黏膜高光 (不使用 opacity 藏件)
    const vestClosed = samplePiecewiseCommands(VESTIBULE_CLIP_CLOSED_FRAMES, this.labiaAppearance);
    const vestOpen = samplePiecewiseCommands(VESTIBULE_CLIP_OPEN_FRAMES, this.labiaAppearance);
    const vestOpenFactor = clamp(this.cavityProgress + (this.thighAbductionDeg / 42) * 0.45, 0, 1);
    this.lowerRig.updateRestCommands('vestibule-clip-path', lerpPathCommands(vestClosed, vestOpen, vestOpenFactor));

    const morphedCavity = lerpPathCommands(CAVITY_STATE_0_CMDS, CAVITY_STATE_1_CMDS, this.cavityProgress);
    this.lowerRig.updateRestCommands('cavity-opening', morphedCavity);
    this.lowerRig.updateRestCommands('cavity-clip-path', morphedCavity);
    this.lowerRig.updateRestCommands('cavity-rugae-1', lerpPathCommands(CAVITY_RUGAE_1_STATE_0_CMDS, CAVITY_RUGAE_1_STATE_1_CMDS, this.cavityProgress));
    this.lowerRig.updateRestCommands('cavity-rugae-2', lerpPathCommands(CAVITY_RUGAE_2_STATE_0_CMDS, CAVITY_RUGAE_2_STATE_1_CMDS, this.cavityProgress));

    this.lowerRig.updateRestCommands('frenulum-L', lerpPathCommands(FRENULUM_L_STATE_0_CMDS, FRENULUM_L_STATE_1_CMDS, this.cavityProgress));
    this.lowerRig.updateRestCommands('frenulum-R', lerpPathCommands(FRENULUM_R_STATE_0_CMDS, FRENULUM_R_STATE_1_CMDS, this.cavityProgress));

    const labiaLClosed = samplePiecewiseCommands(LABIA_L_CLOSED_FRAMES, this.labiaAppearance);
    const labiaLOpen = samplePiecewiseCommands(LABIA_L_OPEN_FRAMES, this.labiaAppearance);
    const labiaRClosed = samplePiecewiseCommands(LABIA_R_CLOSED_FRAMES, this.labiaAppearance);
    const labiaROpen = samplePiecewiseCommands(LABIA_R_OPEN_FRAMES, this.labiaAppearance);

    this.lowerRig.updateRestCommands('inner-lip-L', lerpPathCommands(labiaLClosed, labiaLOpen, this.cavityProgress));
    this.lowerRig.updateRestCommands('inner-lip-R', lerpPathCommands(labiaRClosed, labiaROpen, this.cavityProgress));

    const foldLClosed = samplePiecewiseCommands(LABIA_FOLD_L1_CLOSED_FRAMES, this.labiaAppearance);
    const foldLOpen = samplePiecewiseCommands(LABIA_FOLD_L1_OPEN_FRAMES, this.labiaAppearance);
    const foldRClosed = samplePiecewiseCommands(LABIA_FOLD_R1_CLOSED_FRAMES, this.labiaAppearance);
    const foldROpen = samplePiecewiseCommands(LABIA_FOLD_R1_OPEN_FRAMES, this.labiaAppearance);
    this.lowerRig.updateRestCommands('labia-fold-L1', lerpPathCommands(foldLClosed, foldLOpen, this.cavityProgress));
    this.lowerRig.updateRestCommands('labia-fold-R1', lerpPathCommands(foldRClosed, foldROpen, this.cavityProgress));

    const specL = lerpPathCommands(SPECULAR_L_STATE_0_CMDS, SPECULAR_L_STATE_1_CMDS, this.cavityProgress);
    const specR = lerpPathCommands(SPECULAR_R_STATE_0_CMDS, SPECULAR_R_STATE_1_CMDS, this.cavityProgress);
    this.lowerRig.updateRestCommands('specular-cavity-L', specL);
    this.lowerRig.updateRestCommands('specular-cavity-R', specR);
    this.lowerRig.updateRestCommands('specular-cavity-bloom-L', specL);
    this.lowerRig.updateRestCommands('specular-cavity-bloom-R', specR);

    // 包皮以等錨點插值做局部上提掀開（左右腳始終貼合內唇頂端，交由蒙皮統一帶動不額外疊加 transform）
    const hoodT = clamp(this.cavityProgress * 0.85 + (this.thighAbductionDeg / 42) * 0.35 + Math.max(0, this.labiaAppearance - 0.5) * 0.25, 0, 1);
    this.lowerRig.updateRestCommands('clitoral-hood-fill', lerpPathCommands(HOOD_FILL_STATE_0_CMDS, HOOD_FILL_STATE_1_CMDS, hoodT));
    this.lowerRig.updateRestCommands('clitoral-hood-line', lerpPathCommands(HOOD_LINE_STATE_0_CMDS, HOOD_LINE_STATE_1_CMDS, hoodT));

    // 2. 計算大腿外展角度對隱藏骨骼節點的驅動偏移（內唇改由共用插值＋微幅肌肉牽連）
    const thighRatio = this.thighAbductionDeg / 42;
    const thighPullX = thighRatio * 48;
    const thighPullY = -thighRatio * 14;
    const expandD = this.cavityProgress * 20.5;

    this.lowerRig.setBoneDrivenOffset('thigh_L', -thighPullX, thighPullY);
    this.lowerRig.setBoneDrivenOffset('thigh_R', thighPullX, thighPullY);
    this.lowerRig.setBoneDrivenOffset('groin_L', -(thighPullX * 0.42), thighPullY * 0.35);
    this.lowerRig.setBoneDrivenOffset('groin_R', thighPullX * 0.42, thighPullY * 0.35);

    this.lowerRig.setBoneDrivenOffset('outer_fold_L', -(thighPullX * 0.36 + expandD * 0.35), 0);
    this.lowerRig.setBoneDrivenOffset('outer_fold_R', thighPullX * 0.36 + expandD * 0.35, 0);
    this.lowerRig.setBoneDrivenOffset('inner_lip_L', -(thighPullX * 0.10), 0);
    this.lowerRig.setBoneDrivenOffset('inner_lip_R', thighPullX * 0.10, 0);
  }

  _updateWetnessVisuals() {
    if (!this.lowerSvg) return;
    const wetT = clamp(this.vaginaState / 4, 0, 1);
    // 0: 乾燥霧面 -> 1~2: 前庭水膜與雙層細水光 -> 3~4: 積液反光弧面與氾濫水滴
    const lineOp = (0.04 + wetT * 0.42).toFixed(2);
    const lineW = (0.8 + wetT * 0.9).toFixed(2);
    const bloomOp = (wetT * 0.55).toFixed(2);
    ['specular-cavity-L', 'specular-cavity-R'].forEach((id) => {
      const el = this.lowerSvg.getElementById(id);
      if (el) {
        el.setAttribute('opacity', lineOp);
        el.setAttribute('stroke-width', lineW);
      }
    });
    ['specular-cavity-bloom-L', 'specular-cavity-bloom-R'].forEach((id) => {
      const el = this.lowerSvg.getElementById(id);
      if (el) el.setAttribute('opacity', bloomOp);
    });
    const sheenEl = this.lowerSvg.getElementById('wet-mucosa-sheen');
    if (sheenEl) {
      sheenEl.setAttribute('opacity', (wetT * 0.78).toFixed(2));
    }
    const poolEl = this.lowerSvg.getElementById('wet-pool-group');
    if (poolEl) {
      const poolOp = clamp((this.vaginaState - 0.8) / 2.4, 0, 0.95).toFixed(2);
      poolEl.setAttribute('opacity', poolOp);
    }
    const droplets = this.lowerSvg.getElementById('wet-droplets');
    if (droplets) {
      const dropOp = clamp((this.vaginaState - 1.6) / 2.2, 0, 0.92).toFixed(2);
      droplets.setAttribute('opacity', dropOp);
    }
    // 中心合縫在開口撐開或外翻時收斂，僅保留在完全閉合狀態
    const seamEl = this.lowerSvg.getElementById('cleft-seam');
    if (seamEl) {
      const seamWidth = Math.max(0, 1.05 - this.cavityProgress * 2.5 - Math.max(0, this.labiaAppearance - 0.5) * 0.8);
      seamEl.setAttribute('stroke-width', seamWidth.toFixed(2));
      seamEl.setAttribute('stroke', seamWidth <= 0.05 ? 'none' : 'var(--cel-lineart)');
      seamEl.setAttribute('visibility', seamWidth <= 0.05 ? 'hidden' : 'visible');
    }
    // 開口邊線與內腔在擴張=0時完全收斂，避免快速單邊撥弄時因蒙皮張力差在背後拉出細線
    const centralCavityEl = this.lowerSvg.getElementById('central-cavity');
    if (centralCavityEl) {
      centralCavityEl.setAttribute('visibility', this.cavityProgress <= 0.01 ? 'hidden' : 'visible');
    }
    const cavOpenEl = this.lowerSvg.getElementById('cavity-opening');
    if (cavOpenEl) {
      const cavLineOp = clamp(this.cavityProgress * 2.2, 0, 0.36);
      cavOpenEl.setAttribute('opacity', cavLineOp.toFixed(2));
    }

    // 包皮維持實色不透明（由 vestibule-clip 夾縫控制收斂，不使用透明度淡化）
    const hoodEl = this.lowerSvg.getElementById('clitoral-hood-group');
    if (hoodEl) {
      hoodEl.removeAttribute('transform');
      hoodEl.setAttribute('opacity', '1');
    }

    // 肥大波浪褶皺紋理：外觀 0.8 以下隱藏，1.0~3.0 漸進浮現，開口撐開拉平時動態淡出
    const foldsEl = this.lowerSvg.getElementById('labia-folds');
    if (foldsEl) {
      const baseFolds = clamp((this.labiaAppearance - 0.8) / 1.8, 0, 1);
      const tensionFade = 1 - this.cavityProgress * 0.55;
      foldsEl.setAttribute('opacity', (baseFolds * tensionFade).toFixed(2));
    }

    // 大陰唇外展張力微紋：隨大腿外展與撐開程度浮現
    const tensionOp = clamp((this.thighAbductionDeg / 42) * 0.65 + this.cavityProgress * 0.35 - 0.15, 0, 0.72).toFixed(2);
    this.lowerSvg.getElementById('outer-tension-creases-L')?.setAttribute('opacity', tensionOp);
    this.lowerSvg.getElementById('outer-tension-creases-R')?.setAttribute('opacity', tensionOp);
  }

  _applyColors() {
    const effectiveExc = clamp(this.excitementLevel + this.topNodePulse * 0.25, 0, 1);
    if (this.upperSvg) applyCelPaletteToSvg(this.upperSvg, this.baseSkinColor, effectiveExc, this.labiaAppearance);
    if (this.lowerSvg) applyCelPaletteToSvg(this.lowerSvg, this.baseSkinColor, effectiveExc, this.labiaAppearance);
  }

  _clientToSvgPoint(svg, clientX, clientY) {
    const rect = svg.getBoundingClientRect();
    const vb = svg.viewBox.baseVal;
    return {
      x: vb.x + ((clientX - rect.left) * vb.width) / Math.max(1, rect.width),
      y: vb.y + ((clientY - rect.top) * vb.height) / Math.max(1, rect.height)
    };
  }

  _bindInteractions() {
    const attach = (svg, rig) => {
      if (!svg || !rig) return;
      svg.addEventListener('pointerdown', (e) => {
        const pt = this._clientToSvgPoint(svg, e.clientX, e.clientY);
        const targetPart = e.target.closest?.('.interactive-part')?.dataset?.part || '';
        const bone = rig.findNearestMovableBone(pt.x, pt.y, 85);
        if (!bone) return;
        svg.setPointerCapture?.(e.pointerId);
        this._drag = {
          svg,
          rig,
          boneId: bone.id,
          isDirectPull: targetPart.startsWith('nipple') || bone.id.startsWith('nipple') || bone.id === 'top_node',
          lastPt: pt
        };
      });

      svg.addEventListener('pointermove', (e) => {
        if (!this._drag || this._drag.svg !== svg) return;
        const pt = this._clientToSvgPoint(svg, e.clientX, e.clientY);
        const dx = pt.x - this._drag.lastPt.x;
        const dy = pt.y - this._drag.lastPt.y;
        this._drag.lastPt = pt;

        if (this._drag.isDirectPull) {
          rig.pullBoneDirect(this._drag.boneId, pt.x, pt.y);
          // 經驗整合 (vitalPulse.js)：乳頭拉扯超過邊界門檻時，傳導部分力道給乳房本體以主動包覆，避免穿模
          if (this._drag.boneId === 'nipple_L' || this._drag.boneId === 'nipple_R') {
            const side = this._drag.boneId.endsWith('_L') ? 'L' : 'R';
            const nip = rig.bones.get(this._drag.boneId);
            const core = rig.bones.get(`breast_core_${side}`);
            if (nip && core) {
              const ndx = nip.x - nip.restX;
              const ndy = nip.y - nip.restY;
              const dist = Math.hypot(ndx, ndy);
              if (dist > 14) {
                const excess = (dist - 14) / dist;
                core.vx += ndx * excess * 0.14;
                core.vy += ndy * excess * 0.14;
              }
            }
          }
          if (this._drag.boneId === 'top_node') {
            this.topNodePulse = clamp(this.topNodePulse + 0.08, 0, 1);
          }
          if (rig === this.lowerRig && this.vaginaState >= 1.2 && Math.hypot(dx, dy) > 4.5) {
            this._emitSomaticSound('insert', clamp(0.24 + (this.vaginaState / 4) * 0.25, 0.2, 0.55), 160, 'slime');
          }
        } else {
          rig.applyImpulseToNearestBone(pt.x, pt.y, dx, dy, 95);
          if (rig === this.lowerRig && this.vaginaState >= 1.4 && pt.x > 185 && pt.x < 265 && pt.y > 110 && pt.y < 195 && Math.hypot(dx, dy) > 5.5) {
            this._emitSomaticSound('insert', clamp(0.22 + (this.vaginaState / 4) * 0.25, 0.2, 0.5), 170, 'slime');
          }
        }
      });

      const end = () => {
        this._drag = null;
      };
      svg.addEventListener('pointerup', end);
      svg.addEventListener('pointercancel', end);
    };

    attach(this.upperSvg, this.upperRig);
    if (!this.skipLowerSvgDomRender) {
      attach(this.lowerSvg, this.lowerRig);
    }
  }

  start() {
    if (this._rafId !== null) return;
    this._applyColors();
    this._updateCavityAndDrivenBones();
    this._updateWetnessVisuals();

    const tick = () => {
      if (!this._drag || this._drag.boneId !== 'top_node') {
        this.topNodePulse = Math.max(0, this.topNodePulse - 0.015);
      }

      const activeUpper = this._drag?.rig === this.upperRig && this._drag?.isDirectPull ? this._drag.boneId : null;
      const activeLower = this._drag?.rig === this.lowerRig && this._drag?.isDirectPull ? this._drag.boneId : null;

      this._stepToyPhysics();

      this.upperRig?.step(activeUpper);
      this.lowerRig?.step(activeLower, this.skipLowerSvgDomRender);
      this._updateDynamicLineartOpacity();
      this._applyColors();

      if (this.lowerRig && this.onTelemetry) {
        const tl = this.lowerRig.bones.get('thigh_L');
        const tr = this.lowerRig.bones.get('thigh_R');
        this.onTelemetry({
          thighDxL: tl ? tl.x - tl.restX : 0,
          thighDxR: tr ? tr.x - tr.restX : 0,
          cavityProgress: this.cavityProgress,
          topNodePulse: this.topNodePulse,
          toyDepth: this.toyState.depth
        });
      }
      this._rafId = window.requestAnimationFrame(tick);
    };
    this._rafId = window.requestAnimationFrame(tick);
  }

  emitFingerTouchSound(pt, dx, dy, isDirectPull = false) {
    if (this.vaginaState < 0.5) return;
    const speed = Math.hypot(dx, dy);
    if (speed <= 2.2) return;
    const inVulvaZone = isDirectPull || (pt.x > 180 && pt.x < 270 && pt.y > 105 && pt.y < 200);
    if (!inVulvaZone) return;
    const vol = clamp(0.24 + (this.vaginaState / 4) * 0.36 + speed * 0.015, 0.20, 0.72);
    this._emitSomaticSound(dy > 1.5 ? 'pull' : 'insert', vol, 145, 'slime');
  }

  _emitSomaticSound(type, intensity = 0.8, minIntervalMs = 130, channel = 'slime', options = null) {
    if (!this.onSomaticSound) return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (channel === 'impact') {
      if (now - this._lastImpactSoundAt < minIntervalMs) return;
      this._lastImpactSoundAt = now;
    } else {
      if (now - this._lastSlimeSoundAt < minIntervalMs) return;
      this._lastSlimeSoundAt = now;
    }
    this.onSomaticSound(type, clamp(intensity, 0.08, 1.35), options);
  }

  _stepToyPhysics() {
    if (!this.lowerRig) return;
    const ts = this.toyState;
    const lipL = this.lowerRig.bones.get('inner_lip_L');
    const lipR = this.lowerRig.bones.get('inner_lip_R');
    const foldL = this.lowerRig.bones.get('outer_fold_L');
    const foldR = this.lowerRig.bones.get('outer_fold_R');
    const groinL = this.lowerRig.bones.get('groin_L');
    const groinR = this.lowerRig.bones.get('groin_R');
    const hipL = this.lowerRig.bones.get('hip_L');
    const hipR = this.lowerRig.bones.get('hip_R');
    const thighL = this.lowerRig.bones.get('thigh_L');
    const thighR = this.lowerRig.bones.get('thigh_R');
    const topNode = this.lowerRig.bones.get('top_node');

    ts.impactBulge = Math.max(0, ts.impactBulge * 0.85 - 0.004);

    if (this.interactionMode === 'toy' && ts.active) {
      // 黏膜緊緻阻力：插入越深、尺寸越大，追隨速度越沉穩滯後
      const resist = clamp(0.45 - (this.rodSize - 1) * 0.055, 0.20, 0.45);
      const follow = 0.68 * (1 - ts.depth) + resist * ts.depth;
      const prevDepth = ts.depth;
      ts.depth += (ts.targetDepth - ts.depth) * follow;
      const dDepth = ts.depth - prevDepth;
      // 等效軸向速度：vy < 0 正在插入 / vy ≈ 0 停住 / vy > 0 正在拔出
      ts.vy = -dDepth * 72;
      ts.vx = ts.pendingDx * 0.55;
      ts.pendingDx *= 0.45;
      const extraY = (ts.pendingDy || 0) * 0.55;
      ts.pendingDy = (ts.pendingDy || 0) * 0.45;

      const sizeFactor = 0.36 + clamp((this.rodSize - 1) / 4, 0, 1) * 0.64;
      const targetProg = Math.max(this.baseCavityProgress, clamp(ts.depth * sizeFactor, 0, 1));
      const prevProg = this.cavityProgress;
      this.cavityProgress += (targetProg - this.cavityProgress) * 0.36;
      if (Math.abs(this.cavityProgress - prevProg) > 0.002) {
        this._updateCavityAndDrivenBones();
        this._updateWetnessVisuals();
      }

      // 根據 Delta 判定：未插入時可於入口外部左右擺弄/畫圓搓揉，插入後則依深度強化軸向抽插與攪動
      const sizeMult = 0.75 + (this.rodSize - 1) * 0.22;
      const lateralFactor = Math.max(0.48, ts.depth);
      const deltaX = clamp(ts.vx * lateralFactor * 0.58 * sizeMult, -14, 14);
      const deltaY = ts.depth > 0.02
        ? clamp(ts.vy * ts.depth * 0.72 * sizeMult + extraY * 0.45, -16, 16)
        : clamp(extraY * 0.52 * sizeMult, -10, 10);
      const spreadX = ts.depth > 0.02 ? ts.depth * (2.2 + getToyRadius(this.rodSize) * 0.12) : 0;

      if (Math.abs(deltaX) > 0.05 || Math.abs(deltaY) > 0.05) {
        if (topNode) { topNode.vx += deltaX * 0.85; topNode.vy += deltaY * 0.90; }
        if (lipL) { lipL.vx += deltaX * 0.90 - spreadX * 0.10; lipL.vy += deltaY * 1.05; }
        if (lipR) { lipR.vx += deltaX * 0.90 + spreadX * 0.10; lipR.vy += deltaY * 1.05; }
        if (foldL) { foldL.vx += deltaX * 0.65 - spreadX * 0.06; foldL.vy += deltaY * 0.75; }
        if (foldR) { foldR.vx += deltaX * 0.65 + spreadX * 0.06; foldR.vy += deltaY * 0.75; }
        if (groinL) { groinL.vx += deltaX * 0.35; groinL.vy += deltaY * 0.42; }
        if (groinR) { groinR.vx += deltaX * 0.35; groinR.vy += deltaY * 0.42; }
        if (hipL) { hipL.vx += deltaX * 0.24; hipL.vy += deltaY * 0.25; }
        if (hipR) { hipR.vx += deltaX * 0.24; hipR.vy += deltaY * 0.25; }
        if (thighL) { thighL.vx += deltaX * 0.16; thighL.vy += deltaY * 0.18; }
        if (thighR) { thighR.vx += deltaX * 0.16; thighR.vy += deltaY * 0.18; }
      }

      const motionSpeed = ts.depth > 0.02 ? Math.hypot(ts.vx * 0.6, ts.vy) : Math.abs(ts.vx) * 0.65;
      this.topNodePulse = clamp(this.topNodePulse + motionSpeed * lateralFactor * 0.014, 0, 1);

      // 黏液聲：未插入時（vaginaState >= 0.5）左右摩擦亦可輕聲觸發；插入後依深度與濕潤度觸發
      if (motionSpeed > 0.55 && (ts.depth > 0.02 || this.vaginaState >= 0.5)) {
        const wetFactor = clamp(0.25 + (this.vaginaState / 4) * 0.85, 0.2, 1.15);
        this._slimeTravelAccum += motionSpeed;
        if (this._slimeTravelAccum > 5.0) {
          this._slimeTravelAccum = 0;
          const vol = clamp((motionSpeed * 0.09 + 0.20) * wetFactor * (ts.depth > 0.02 ? 1.0 : 0.65), 0.15, 1.0);
          const muffle = ts.depth > 0.45 ? { muffleRange: [950, 1850] } : null;
          this._emitSomaticSound(ts.vy > 0.4 ? 'pull' : 'insert', vol, 140, 'slime', muffle);
        }
      }

      if (ts.depth > 0.02) {
        // 重新上膛判定：必須明顯往回抽離 (深度退回 >= 0.16 或退至 0.42 以下)，才允許下一次頂峰撞擊
        if (!ts.impactArmed && (ts.depth < ts.impactPeakDepth - 0.16 || ts.depth < 0.42)) {
          ts.impactArmed = true;
        }

        // 僅在已上膛且高速往上推進 (vy < -2.2) 至深處時，觸發單次頂峰撞擊與拍打聲
        if (ts.impactArmed && ts.depth > 0.55 && ts.vy < -2.2) {
          ts.impactArmed = false;
          ts.impactPeakDepth = ts.depth;
          const burst = clamp((-ts.vy - 2.2) * 0.14 * sizeMult, 0, 1.0);
          ts.impactBulge = Math.max(ts.impactBulge, burst);
          this._emitSomaticSound(burst >= 0.62 ? 'slap' : 'thud', clamp(0.45 + burst * 0.65, 0.45, 1.1), 115, 'impact');
        }
      }
    } else {
      // 放開游標：插入深度平滑收縮，開口同步合上彈回基準值
      ts.targetDepth = 0;
      ts.depth = Math.max(0, ts.depth - 0.09);
      ts.vx = 0;
      ts.vy = 0;
      ts.pendingDx = 0;
      ts.impactArmed = true;
      ts.impactPeakDepth = 0;
      this._slimeTravelAccum = 0;
      if (Math.abs(this.cavityProgress - this.baseCavityProgress) > 0.003) {
        this.cavityProgress += (this.baseCavityProgress - this.cavityProgress) * 0.22;
        this._updateCavityAndDrivenBones();
        this._updateWetnessVisuals();
      }
    }
  }

  _updateDynamicLineartOpacity() {
    // 經驗整合 (vitalPulse.js)：被拉扯展開處線條變淡，受壓折疊處線條變深
    if (this.upperSvg && this.upperRig) {
      ['L', 'R'].forEach((side) => {
        const core = this.upperRig.bones.get(`breast_core_${side}`);
        const outline = this.upperSvg.getElementById(`breast-outline-${side}`);
        if (core && outline) {
          const dy = core.y - core.restY;
          // 往上拉平 (dy < 0) 時輪廓線變淡至 0.45，往下壓墜 (dy > 0) 時加重至 0.98
          const op = clamp(0.84 + (dy / 30) * 0.36, 0.42, 0.98);
          outline.setAttribute('opacity', op.toFixed(2));
        }
      });
    }
    if (this.lowerSvg && !this.skipLowerSvgDomRender) {
      const stretchFactor = clamp((this.thighAbductionDeg / 42) * 0.55 + this.cavityProgress * 0.45, 0, 1);
      // 大腿外展與開口撐開時，外唇被拉平，線條透明度隨之降低 (0.86 -> 0.36)
      const outerOp = (0.86 - stretchFactor * 0.50).toFixed(2);
      this.lowerSvg.getElementById('outer-fold-path-L')?.setAttribute('opacity', outerOp);
      this.lowerSvg.getElementById('outer-fold-path-R')?.setAttribute('opacity', outerOp);
      const pubisOp = (0.48 - stretchFactor * 0.22).toFixed(2);
      this.lowerSvg.getElementById('pubis-crease')?.setAttribute('opacity', pubisOp);
    }
  }

  stop() {
    if (this._rafId !== null) {
      window.cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
  }
}
