/**
 * 生命脈動（Vital Pulse）遙測演算、ORB SVG 生成與體感關鍵幀純函式模組
 */

import { gameData, summarizeUsedActionCounts } from './dataLoader.js';

export function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

export const MYSTIC_FORCE_ROD_HALF_WIDTH = 3;

export const LABIA_GEOMETRY = [
  {
    path: 'M24 14.8 C22.1 17.6 22.0 21.4 22.4 24 C22.0 26.6 22.1 30.4 24 33.2 C25.9 30.4 26.0 26.6 25.6 24 C26.0 21.4 25.9 17.6 24 14.8 Z',
    organHalfW: 2.0,
    cleftRx: 0.75,
    cleftRy: 5.5,
    coreRx: 0.35,
    coreRy: 4.0,
    clitR: 0.9,
    folds: ''
  },
  {
    path: 'M24 14.4 C20.8 17.2 20.2 21.4 20.9 24 C20.2 26.6 20.8 30.8 24 33.6 C27.2 30.8 27.8 26.6 27.1 24 C27.8 21.4 27.2 17.2 24 14.4 Z',
    organHalfW: 3.8,
    cleftRx: 1.25,
    cleftRy: 5.4,
    coreRx: 0.58,
    coreRy: 3.8,
    clitR: 1.1,
    folds: ''
  },
  {
    path: 'M24 14.0 C19.4 16.8 18.6 20.8 19.6 24 C18.5 27.2 19.4 31.2 24 34.0 C28.6 31.2 29.5 27.2 28.4 24 C29.4 20.8 28.6 16.8 24 14.0 Z',
    organHalfW: 5.5,
    cleftRx: 1.85,
    cleftRy: 5.6,
    coreRx: 0.88,
    coreRy: 4.1,
    clitR: 1.28,
    folds: ''
  },
  {
    path: 'M24 13.6 C18.2 16.4 17.2 20.6 18.4 24 C17.1 27.5 18.2 31.6 24 34.4 C29.8 31.6 30.9 27.5 29.6 24 C30.8 20.6 29.8 16.4 24 13.6 Z',
    organHalfW: 6.9,
    cleftRx: 2.35,
    cleftRy: 5.8,
    coreRx: 1.15,
    coreRy: 4.3,
    clitR: 1.42,
    folds: ''
  }
];

/**
 * 依角色現有數值演算「呼吸週期」「心跳週期」「體感波形」
 */
export function computeVitalTelemetry({
  charId,
  st,
  equippedCostumes,
  activeSomatosensory = null,
  vitalTestOverride = { somaticMode: null, arousalLevel: null, charForce: null, playerForce: null, rodSize: null }
}) {
  const [px, py] = st.personality || [0, 0];
  const equipped = equippedCostumes || {};
  const exposedCount = ['top', 'bottom', 'bra', 'panties'].filter((s) => !equipped[s]).length;

  const effectiveBodyParts = Array.isArray(st.bodyParts) && st.bodyParts.length > 0
    ? st.bodyParts
    : gameData.getDerivedBodyParts(st);
  const sensList = effectiveBodyParts.map(
    (bp) => Math.max(0, Math.min(10, Number(bp[2] ?? 0)))
  );
  const avgSens = sensList.length > 0 ? sensList.reduce((a, b) => a + b, 0) / sensList.length : 0;
  const maxSens = sensList.length > 0 ? Math.max(...sensList) : 0;
  const totalOrgasmCount =
    typeof st.orgasmCount === 'number'
      ? st.orgasmCount
      : summarizeUsedActionCounts(st).orgasmCount;
  const orgasmBoost = Math.min(1.8, Math.max(0, Number(totalOrgasmCount || 0)) * 0.25);

  let somaticMode = 'idle';
  let rodSize = MYSTIC_FORCE_ROD_HALF_WIDTH;
  let stimulationWeight = 0;
  let somArousalBonus = 0;
  if (
    activeSomatosensory &&
    activeSomatosensory.charId === charId &&
    activeSomatosensory.expiresAt > Date.now()
  ) {
    somaticMode = activeSomatosensory.mode;
    if (typeof activeSomatosensory.rodSize === 'number' && activeSomatosensory.rodSize > 0) {
      rodSize = clamp(activeSomatosensory.rodSize, 1, 5);
    }
    if (typeof activeSomatosensory.stimulationWeight === 'number' && activeSomatosensory.stimulationWeight > 0) {
      stimulationWeight = clamp(activeSomatosensory.stimulationWeight, 0, 10);
    }
    if (typeof activeSomatosensory.arousalBonus === 'number' && activeSomatosensory.arousalBonus > 0) {
      somArousalBonus = activeSomatosensory.arousalBonus;
    }
  }

  let arousal =
    avgSens * 0.45 +
    maxSens * 0.25 +
    exposedCount * 0.55 +
    orgasmBoost +
    (px < 0 ? Math.abs(px) * 1.2 : -px * 0.4);

  if (somaticMode === 'masturbation' || somaticMode === 'oral' || somaticMode === 'nipple_pull' || somaticMode === 'breast_knead') arousal += 2.2;
  if (somaticMode === 'insert' || somaticMode === 'insert_player') arousal += 3.5;
  if (stimulationWeight > 0) arousal += stimulationWeight * 0.4;
  if (somArousalBonus > 0) arousal += somArousalBonus;
  if (somaticMode === 'orgasm') arousal = Math.max(arousal, 9.5);

  if (vitalTestOverride?.somaticMode) {
    somaticMode = vitalTestOverride.somaticMode;
  }
  if (vitalTestOverride?.arousalLevel !== null && vitalTestOverride?.arousalLevel !== undefined) {
    arousal = Number(vitalTestOverride.arousalLevel);
  }
  if (typeof vitalTestOverride?.rodSize === 'number' && vitalTestOverride.rodSize > 0) {
    rodSize = vitalTestOverride.rodSize;
  }

  arousal = clamp(arousal, 0, 10);

  // 角色力度 (0.0~10.0)：受興奮程度影響；玩家力度 (0.0~10.0)：由玩家操作控制
  let charForce = clamp(2.0 + (arousal / 10) * 6.5, 0, 10);
  if (typeof activeSomatosensory?.charForce === 'number') {
    charForce = clamp(activeSomatosensory.charForce, 0, 10);
  }
  if (vitalTestOverride?.charForce !== null && vitalTestOverride?.charForce !== undefined) {
    charForce = clamp(Number(vitalTestOverride.charForce), 0, 10);
  }

  let playerForce =
    typeof activeSomatosensory?.playerForce === 'number'
      ? clamp(activeSomatosensory.playerForce, 0, 10)
      : 5.0;
  if (vitalTestOverride?.playerForce !== null && vitalTestOverride?.playerForce !== undefined) {
    playerForce = clamp(Number(vitalTestOverride.playerForce), 0, 10);
  }

  const hideHeartBonus = py < 0 ? Math.abs(py) * 6 : 0;
  const arousalCurve = Math.pow(arousal / 10, 1.35);
  const rawBpm = 50 + arousalCurve * 108 + hideHeartBonus;
  const bpm = Math.round(clamp(rawBpm, 52, 172));
  const heartSec = Number((60 / bpm).toFixed(2));

  const breathSuppression = py < 0 ? 1 - Math.abs(py) * 0.3 : 1;
  const breathReduction = (arousal / 10) * 2.5 * breathSuppression;
  const breathSec = Number(clamp(4.0 - breathReduction, 1.25, 4.4).toFixed(2));

  let somaticHz = 0.33;
  let somaticStyle = somaticMode;
  let activeForce = arousal;
  let somaticPaused = false;
  if (somaticMode === 'masturbation') {
    activeForce = charForce;
    if (activeForce <= 0) {
      somaticPaused = true;
      somaticStyle = 'paused';
      somaticHz = 0;
    } else {
      const forceCurve = Math.pow(clamp(charForce, 0, 10) / 10, 1.65);
      somaticHz = 1.05 + forceCurve * 1.85;
    }
  } else if (somaticMode === 'nipple_pull') {
    activeForce = charForce;
    if (activeForce <= 0) {
      somaticPaused = true;
      somaticStyle = 'paused';
      somaticHz = 0;
    } else {
      // 搓／拉乳頭的頻率到力度 3 左右即達上限，更高力度轉為強化拉扯距離與回彈
      const cappedForce = Math.min(3.2, charForce);
      const forceCurve = Math.pow(clamp(cappedForce, 0, 10) / 10, 1.25);
      somaticHz = 1.05 + forceCurve * 1.25;
    }
  } else if (somaticMode === 'breast_knead') {
    activeForce = charForce;
    if (activeForce <= 0) {
      somaticPaused = true;
      somaticStyle = 'paused';
      somaticHz = 0;
    } else if (activeForce >= 8.5) {
      const fierceNorm = clamp((activeForce - 8.5) / 1.5, 0, 1);
      somaticHz = 2.9 + Math.pow(fierceNorm, 1.35) * 1.4;
    } else {
      // 乳交／揉胸頻率接近抽插節奏
      const kneadCurve = Math.pow(clamp(activeForce, 0, 8.5) / 8.5, 1.65);
      somaticHz = 1.15 + kneadCurve * 1.75;
    }
  } else if (somaticMode === 'oral') {
    activeForce = playerForce;
    if (activeForce <= 0) {
      somaticPaused = true;
      somaticStyle = 'paused';
      somaticHz = 0;
    } else if (activeForce >= 8.5) {
      const fierceNorm = clamp((activeForce - 8.5) / 1.5, 0, 1);
      somaticHz = 2.9 + Math.pow(fierceNorm, 1.35) * 1.4;
    } else {
      const oralCurve = Math.pow(clamp(activeForce, 0, 8.5) / 8.5, 1.65);
      somaticHz = 1.15 + oralCurve * 1.75;
    }
  } else if (somaticMode === 'insert' || somaticMode === 'insert_player') {
    activeForce = somaticMode === 'insert_player' ? playerForce : charForce;
    if (activeForce <= 0) {
      somaticPaused = true;
      somaticStyle = 'paused';
      somaticHz = 0;
    } else if (activeForce >= 8.5) {
      somaticStyle = 'insert-fierce';
      const fierceNorm = clamp((activeForce - 8.5) / 1.5, 0, 1);
      somaticHz = 2.9 + Math.pow(fierceNorm, 1.35) * 1.4;
    } else {
      somaticStyle = 'insert';
      const insertCurve = Math.pow(clamp(activeForce, 0, 8.5) / 8.5, 1.65);
      somaticHz = 1.15 + insertCurve * 1.75;
    }
  } else if (somaticMode === 'orgasm') {
    if (arousal <= 0) {
      somaticPaused = true;
      somaticStyle = 'paused';
      somaticHz = 0;
    } else {
      const orgasmCurve = Math.pow(clamp(arousal, 0, 10) / 10, 1.65);
      somaticHz = 1.6 + orgasmCurve * 3.8;
    }
  }
  const somaticSec = somaticHz > 0 ? Number((1 / somaticHz).toFixed(2)) : 0;
  somaticHz = Number(somaticHz.toFixed(2));

  return {
    breathSec,
    heartSec,
    bpm,
    somaticMode,
    somaticStyle,
    somaticSec,
    somaticHz,
    somaticPaused,
    arousal: Number(arousal.toFixed(1)),
    charForce: Number(charForce.toFixed(1)),
    playerForce: Number(playerForce.toFixed(1)),
    activeForce: Number(activeForce.toFixed(1)),
    rodSize,
    stimulationWeight,
    breastSize: Math.max(0, Math.min(4, Math.round(Number(st.breastSize ?? 1)))),
    nippleAppearance: Math.max(-1, Math.min(3, Math.round(Number(st.nippleAppearance ?? 1))))
  };
}

export function getBreastCenterX(sideSign, bSize) {
  const clampedSize = clamp(Number(bSize ?? 1), 0, 4);
  // 最小尺寸維持先前距離 (6.5)，最大尺寸僅微幅外擴至 6.98（先前外擴幅度的 25%）
  return 24 + sideSign * (6.5 + clampedSize * 0.12);
}

export function getBreastOutwardAngle(sideSign, bSize) {
  const clampedSize = clamp(Number(bSize ?? 1), 0, 4);
  // 乳房越大外旋角度越明顯（左乳正角度順時針、右乳負角度逆時針，使底部往外展開）
  return -sideSign * (3.5 + clampedSize * 1.8);
}

export function getBreastTopY(bSize) {
  return 20.4 - clamp(Number(bSize ?? 1), 0, 4) * 0.6;
}

export function getBreastEdgeOpacityScale(bSize) {
  // 乳房越小整體輪廓線越淡：最小尺寸 (0) 為 50%，最大尺寸 (4) 為 100%
  return 0.5 + (clamp(Number(bSize ?? 1), 0, 4) / 4) * 0.5;
}

export function getBreastNippleRestPos(cx, bSize, sideSign = 0) {
  const clampedSize = clamp(Number(bSize ?? 1), 0, 4);
  // 最小乳房亦略往外側偏移，並隨乳房尺寸越大更靠下且更往外側；乳頭位置比乳暈再往外側與下方偏離
  const areolaX0 = cx + sideSign * (0.45 + clampedSize * 0.22);
  const areolaY0 = 23.6 + clampedSize * 1.72;
  const nipExtraOffset = 0.05 + clampedSize * 0.05;
  return {
    areolaX0,
    areolaY0,
    nipX0: areolaX0 + sideSign * nipExtraOffset,
    nipY0: areolaY0 + nipExtraOffset
  };
}

export function buildBreastShapePaths(cx, bSize, dirX = 0, dirY = 0, nipDx = 0, nipDy = 0, sideSign = 0) {
  const clampedSize = clamp(Number(bSize ?? 1), 0, 4);
  const baseW = 4.1 + clampedSize * 0.86;
  const topY0 = getBreastTopY(clampedSize);
  const sagH = 6.2 + clampedSize * 2.15;
  const midY0 = topY0 + sagH * 0.52;
  const { nipX0, nipY0 } = getBreastNippleRestPos(cx, clampedSize, sideSign);

  // 自然重力下垂偏置：越大越呈自然水滴（下方圓潤、上方收窄）；乳頭移動方向會主導該側圓潤度與鼓起
  const restDroop = 0.20 + clampedSize * 0.14;
  const vx = clamp(dirX, -1.85, 1.85);
  const vy = clamp(restDroop + dirY, -1.85, 1.85);

  // 計算乳頭相對於基礎中心的實際位置；若乳頭接近或超出乳房邊界，乳房須往該方向拉伸包覆並微幅收窄側翼
  const nipX = nipX0 + nipDx;
  const nipY = nipY0 + nipDy;
  const pad = 1.55 + clampedSize * 0.12;

  const tyBase = topY0 - Math.max(-0.4, -vy) * (1.35 + clampedSize * 0.30);
  const byBase = topY0 + sagH + Math.max(-0.45, vy) * (1.05 + clampedSize * 0.25);
  const lxBase = cx - baseW * (0.92 + (-vx) * 0.25);
  const rxBase = cx + baseW * (0.92 + vx * 0.25);

  const stretchTop = Math.max(0, tyBase - (nipY - pad));
  const stretchBot = Math.max(0, (nipY + pad) - byBase);
  const stretchLeft = Math.max(0, lxBase - (nipX - pad));
  const stretchRight = Math.max(0, (nipX + pad) - rxBase);

  const ty = tyBase - stretchTop;
  const by = byBase + stretchBot;
  // 垂直拉伸時橫向略為收束，水平拉伸時縱向略為收束（軟組織張力感）
  const vStretchShrink = Math.min(0.22, (stretchTop + stretchBot) * 0.025);
  const hStretchShrink = Math.min(0.20, (stretchLeft + stretchRight) * 0.025);
  const lx = lxBase - stretchLeft + vStretchShrink * baseW * 0.45;
  const rx = rxBase + stretchRight - vStretchShrink * baseW * 0.45;
  const finalTy = ty + hStretchShrink * sagH * 0.2;
  const finalBy = by - hStretchShrink * sagH * 0.2;

  // 極值點隨乳頭牽引偏移，讓拉伸呈順滑弧線而非方塊
  const pullBiasX = clamp(nipDx * 0.42, -baseW * 0.68, baseW * 0.68);
  const tx = clamp(cx + vx * baseW * 0.28 + pullBiasX, lx + 1.2, rx - 1.2);
  const bx = clamp(cx + vx * baseW * 0.28 + pullBiasX, lx + 1.2, rx - 1.2);
  const sideY = clamp(
    midY0 + vy * sagH * 0.16 + nipDy * 0.32,
    finalTy + 1.4,
    finalBy - 1.4
  );

  const topRound = clamp(0.45 + (-vy) * 0.55 + Math.min(0.25, stretchTop * 0.08), 0.12, 1.0);
  const botRound = clamp(0.45 + vy * 0.55 + Math.min(0.25, stretchBot * 0.08), 0.12, 1.0);
  const leftRound = clamp(0.45 + (-vx) * 0.55 + Math.min(0.25, stretchLeft * 0.08), 0.12, 1.0);
  const rightRound = clamp(0.45 + vx * 0.55 + Math.min(0.25, stretchRight * 0.08), 0.12, 1.0);

  const halfSpanL = Math.max(2.0, tx - lx);
  const halfSpanR = Math.max(2.0, rx - tx);
  const topHandleL = halfSpanL * (0.38 + topRound * 0.34);
  const topHandleR = halfSpanR * (0.38 + topRound * 0.34);
  const botHandleL = Math.max(2.0, bx - lx) * (0.40 + botRound * 0.36);
  const botHandleR = Math.max(2.0, rx - bx) * (0.40 + botRound * 0.36);
  const spanTop = Math.max(1.2, sideY - finalTy);
  const spanBot = Math.max(1.2, finalBy - sideY);
  const leftHandleTopY = spanTop * (0.40 + leftRound * 0.26);
  const leftHandleBotY = spanBot * (0.40 + leftRound * 0.26);
  const rightHandleTopY = spanTop * (0.40 + rightRound * 0.26);
  const rightHandleBotY = spanBot * (0.40 + rightRound * 0.26);

  const f = (n) => n.toFixed(2);
  const segTR = `${f(tx + topHandleR)} ${f(finalTy)}, ${f(rx)} ${f(sideY - rightHandleTopY)}, ${f(rx)} ${f(sideY)}`;
  const segRB = `${f(rx)} ${f(sideY + rightHandleBotY)}, ${f(bx + botHandleR)} ${f(finalBy)}, ${f(bx)} ${f(finalBy)}`;
  const segBL = `${f(bx - botHandleL)} ${f(finalBy)}, ${f(lx)} ${f(sideY + leftHandleBotY)}, ${f(lx)} ${f(sideY)}`;
  const segLT = `${f(lx)} ${f(sideY - leftHandleTopY)}, ${f(tx - topHandleL)} ${f(finalTy)}, ${f(tx)} ${f(finalTy)}`;

  return {
    breastPath: `M ${f(tx)} ${f(finalTy)} C ${segTR} C ${segRB} C ${segBL} C ${segLT} Z`,
    upperEdgePath: `M ${f(lx)} ${f(sideY)} C ${segLT} C ${segTR}`,
    rightEdgePath: `M ${f(tx)} ${f(finalTy)} C ${segTR} C ${segRB}`,
    lowerEdgePath: `M ${f(rx)} ${f(sideY)} C ${segRB} C ${segBL}`,
    leftEdgePath: `M ${f(bx)} ${f(finalBy)} C ${segBL} C ${segLT}`
  };
}

export function buildVitalOrbHtml(mode, telemetry = null) {
  const t = telemetry || { breathSec: 3.8, heartSec: 1.15, somaticMode: 'idle', somaticSec: 3.0 };
  const effectiveMode = mode === 'impact' && t.somaticMode === 'idle' ? 'breath' : mode;
  const styleAttr = `style="--vital-breath-dur:${t.breathSec}s; --vital-heart-dur:${t.heartSec}s; --vital-somatic-dur:${t.somaticSec}s;"`;

  if (effectiveMode === 'heart') {
    return `
      <div class="char-vital-orb-wrap" id="char-vital-orb-wrap">
        <button type="button" class="char-vital-orb mode-heart" id="btn-char-vital-orb" ${styleAttr}>
          <svg viewBox="0 0 48 48" xmlns="http://www.w3.org/2000/svg">
            <circle cx="24" cy="24" r="20" class="vital-halo" fill="rgba(212, 68, 72, 0.28)" />
            <circle cx="24" cy="24" r="15" class="vital-core" fill="#e55358" stroke="#382010" stroke-width="1.6" />
            <path d="M24 32 C24 32 15.5 26 15.5 20.5 C15.5 17.8 17.6 16 19.9 16 C21.6 16 23.1 17 24 18.4 C24.9 17 26.4 16 28.1 16 C30.4 16 32.5 17.8 32.5 20.5 C32.5 26 24 32 24 32 Z" fill="#fff6eb" stroke="#382010" stroke-width="1.2" />
          </svg>
        </button>
      </div>
    `;
  }

  if (effectiveMode === 'impact') {
    const styleKey = t.somaticStyle || t.somaticMode;
    const somaticCls = styleKey && styleKey !== 'idle' ? `somatic-${styleKey}` : '';
    const isOral = t.somaticMode === 'oral';
    const isBreast = t.somaticMode === 'nipple_pull' || t.somaticMode === 'breast_knead';
    const skinPal = t.skinPalette || {
      highlight: '#fde4d4',
      base: '#f1bea5',
      mid: '#dd937c',
      shadow: '#c47061',
      stroke: '#4a261d'
    };
    const mixHex = (hexA, hexB, ratio) => {
      const parse = (h) => {
        const clean = String(h || '').replace('#', '');
        const full = clean.length === 3 ? clean.replace(/(.)/g, '$1$1') : clean;
        const n = parseInt(full, 16);
        return Number.isFinite(n) ? [(n >> 16) & 255, (n >> 8) & 255, n & 255] : [224, 133, 136];
      };
      const [r1, g1, b1] = parse(hexA);
      const [r2, g2, b2] = parse(hexB);
      const ch = (a, b) => Math.round(a + (b - a) * ratio).toString(16).padStart(2, '0');
      return `#${ch(r1, r2)}${ch(g1, g2)}${ch(b1, b2)}`;
    };
    const oralBaseLip = t.lipColor || '#e08588';
    const lipPal = isOral
      ? {
        light: mixHex(oralBaseLip, '#ffffff', 0.28),
        base: oralBaseLip,
        dark: mixHex(oralBaseLip, '#4a141b', 0.26),
        stroke: mixHex(oralBaseLip, '#2a0c10', 0.58),
        cleft: '#7d252f'
      }
      : t.labiaPalette || {
        light: '#f09c90',
        base: '#d86868',
        dark: '#b84b50',
        stroke: '#612826',
        cleft: '#7d252f'
      };
    const labiaLv = Math.max(0, Math.min(3, Math.round(Number(t.labiaAppearance ?? 0))));
    const baseShape = LABIA_GEOMETRY[labiaLv];
    const labiaShape = {
      ...baseShape,
      folds:
        labiaLv === 3
          ? `<path d="M18.0 18.6 Q16.6 24 18.0 29.4 M30.0 18.6 Q31.4 24 30.0 29.4" fill="none" stroke="${lipPal.stroke}" stroke-width="0.65" vector-effect="non-scaling-stroke" opacity="0.55" />`
          : ''
    };

    const buildBreastSvg = () => {
      const bSize = Math.max(0, Math.min(4, Math.round(Number(t.breastSize ?? 1))));
      const nApp = Math.max(-1, Math.min(3, Math.round(Number(t.nippleAppearance ?? 1))));
      const areolaSizeBonus = bSize * 0.24;
      const areolaR = (nApp === -1 ? 1.85 : 1.65 + nApp * 0.3) + areolaSizeBonus;
      const nippleR = nApp === -1 ? 0 : 0.72 + nApp * 0.28;
      const nipColor = nApp >= 3 ? '#7c3438' : nApp >= 2 ? '#b64a50' : '#d87678';
      const areolaColor = nApp >= 3 ? mixHex(skinPal.shadow, '#6b2a2d', 0.45) : mixHex(skinPal.shadow, '#c96868', 0.35);

      const renderHalf = (side) => {
        const sideSign = side === 'left' ? -1 : 1;
        const cx = getBreastCenterX(sideSign, bSize);
        const pivotY = getBreastTopY(bSize);
        const outwardAngle = getBreastOutwardAngle(sideSign, bSize);
        const { areolaX0, areolaY0, nipX0, nipY0 } = getBreastNippleRestPos(cx, bSize, sideSign);
        const { breastPath, upperEdgePath, lowerEdgePath, leftEdgePath, rightEdgePath } = buildBreastShapePaths(cx, bSize, 0, 0, 0, 0, sideSign);
        const nipStrokeOp = (0.25 + (Math.max(0, nApp) / 3) * 0.75).toFixed(2);
        const edgeOpacityScale = getBreastEdgeOpacityScale(bSize);
        const botEdgeOp = (0.72 * edgeOpacityScale).toFixed(2);
        const sideEdgeOp = (0.16 * edgeOpacityScale).toFixed(2);
        const nippleSvg =
          nApp === -1
            ? `<circle cx="${nipX0.toFixed(2)}" cy="${nipY0.toFixed(2)}" r="0.95" fill="${mixHex(areolaColor, '#2e1012', 0.45)}" stroke="${skinPal.stroke}" stroke-width="0.4" opacity="0.85" />`
            : `<circle cx="${nipX0.toFixed(2)}" cy="${nipY0.toFixed(2)}" r="${nippleR.toFixed(2)}" fill="${nipColor}" stroke="${skinPal.stroke}" stroke-width="0.45" stroke-opacity="${nipStrokeOp}" />`;
        return `
          <g transform="rotate(${outwardAngle.toFixed(1)} ${cx.toFixed(2)} ${pivotY.toFixed(2)})">
            <g class="vital-breast-${side}">
              <path class="vital-breast-fill-${side}" d="${breastPath}" fill="url(#vitalBreastGrad)" stroke="none" />
              <path class="vital-breast-edge-top-${side}" d="${upperEdgePath}" fill="none" stroke="${skinPal.stroke}" stroke-width="0.85" stroke-linecap="round" vector-effect="non-scaling-stroke" opacity="0" />
              <path class="vital-breast-edge-bottom-${side}" d="${lowerEdgePath}" fill="none" stroke="${skinPal.stroke}" stroke-width="0.85" stroke-linecap="round" vector-effect="non-scaling-stroke" opacity="${botEdgeOp}" />
              <path class="vital-breast-edge-left-${side}" d="${leftEdgePath}" fill="none" stroke="${skinPal.stroke}" stroke-width="0.82" stroke-linecap="round" vector-effect="non-scaling-stroke" opacity="${sideEdgeOp}" />
              <path class="vital-breast-edge-right-${side}" d="${rightEdgePath}" fill="none" stroke="${skinPal.stroke}" stroke-width="0.82" stroke-linecap="round" vector-effect="non-scaling-stroke" opacity="${sideEdgeOp}" />
              <g class="vital-areola-${side}">
                <circle cx="${areolaX0.toFixed(2)}" cy="${areolaY0.toFixed(2)}" r="${areolaR.toFixed(2)}" fill="url(#vitalAreolaGrad)" />
              </g>
              <g class="vital-nipple-${side}">
                ${nippleSvg}
              </g>
            </g>
          </g>`;
      };

      return `
        <defs>
          <linearGradient id="vitalBreastGrad" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stop-color="${skinPal.base}" stop-opacity="1" />
            <stop offset="32%" stop-color="${skinPal.highlight}" stop-opacity="1" />
            <stop offset="72%" stop-color="${skinPal.mid}" stop-opacity="1" />
            <stop offset="100%" stop-color="${skinPal.shadow}" stop-opacity="1" />
          </linearGradient>
          <radialGradient id="vitalAreolaGrad" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stop-color="${areolaColor}" stop-opacity="0.78" />
            <stop offset="75%" stop-color="${areolaColor}" stop-opacity="0.72" />
            <stop offset="100%" stop-color="${areolaColor}" stop-opacity="0" />
          </radialGradient>
        </defs>
        <g class="vital-inner-organ vital-breasts">
          <g transform="translate(24, 24) scale(1.35) translate(-24, -24)">
            ${renderHalf('left')}
            ${renderHalf('right')}
          </g>
        </g>
      `;
    };

    const innerOrganSvg = isBreast
      ? buildBreastSvg()
      : isOral
        ? `
        <g class="vital-inner-organ">
          <path d="M12.4 24 C15.8 17.2 20.2 16.4 24 18.2 C27.8 16.4 32.2 17.2 35.6 24 C32.2 30.8 27.8 31.8 24 30.4 C20.2 31.8 15.8 30.8 12.4 24 Z" fill="url(#vitalInnerLipGrad)" stroke="${lipPal.stroke}" stroke-width="0.9" vector-effect="non-scaling-stroke" opacity="0.95" />
          <g class="vital-cleft">
            <ellipse cx="24" cy="24.2" rx="9.4" ry="2.6" fill="${lipPal.cleft}" opacity="0.88" />
            <ellipse cx="24" cy="24.2" rx="7.2" ry="1.2" fill="#4f131a" opacity="0.76" />
          </g>
          <g class="vital-tongue">
            <path d="M16.2 24.2 C16.6 26.8 19.4 28.4 24 28.4 C28.6 28.4 31.4 26.8 31.8 24.2 C29.0 22.1 19.0 22.1 16.2 24.2 Z" fill="${skinPal.base}" stroke="${lipPal.stroke}" stroke-width="0.65" vector-effect="non-scaling-stroke" opacity="0.62" />
            <path d="M24 23.3 L24 27.3" fill="none" stroke="${lipPal.stroke}" stroke-width="0.5" vector-effect="non-scaling-stroke" opacity="0.38" stroke-linecap="round" />
          </g>
        </g>
      `
        : `
        <g class="vital-inner-organ">
          <path d="${labiaShape.path}" fill="url(#vitalInnerLipGrad)" stroke="${lipPal.stroke}" stroke-width="0.9" vector-effect="non-scaling-stroke" opacity="0.95" />
          ${labiaShape.folds}
          <g class="vital-cleft">
            <ellipse cx="24" cy="24.4" rx="${labiaShape.cleftRx}" ry="${labiaShape.cleftRy}" fill="${lipPal.cleft}" opacity="0.86" />
            <ellipse cx="24" cy="24.4" rx="${labiaShape.coreRx}" ry="${labiaShape.coreRy}" fill="#4f131a" opacity="0.72" />
          </g>
        </g>
        <g class="vital-clit">
          <circle cx="24" cy="17.8" r="${labiaShape.clitR}" fill="${lipPal.light}" stroke="${lipPal.stroke}" stroke-width="0.55" vector-effect="non-scaling-stroke" />
        </g>
      `;
    return `
      <div class="char-vital-orb-wrap" id="char-vital-orb-wrap">
        <button type="button" class="char-vital-orb mode-impact is-female ${somaticCls}" id="btn-char-vital-orb" ${styleAttr}>
          <svg viewBox="0 0 48 48" xmlns="http://www.w3.org/2000/svg">
            <defs>
              <radialGradient id="vitalFleshGrad" cx="50%" cy="50%" r="50%" fx="42%" fy="38%">
                <stop offset="0%" stop-color="${skinPal.highlight}" stop-opacity="1" />
                <stop offset="50%" stop-color="${skinPal.base}" stop-opacity="1" />
                <stop offset="75%" stop-color="${skinPal.base}" stop-opacity="1" />
                <stop offset="100%" stop-color="${skinPal.base}" stop-opacity="0" />
              </radialGradient>
              <radialGradient id="vitalFlushGrad" cx="50%" cy="50%" r="52%">
                <stop offset="0%" stop-color="#d64552" stop-opacity="0.72" />
                <stop offset="60%" stop-color="#da5c62" stop-opacity="0.30" />
                <stop offset="100%" stop-color="#da5c62" stop-opacity="0" />
              </radialGradient>
              <linearGradient id="vitalInnerLipGrad" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stop-color="${lipPal.light}" />
                <stop offset="50%" stop-color="${lipPal.base}" />
                <stop offset="100%" stop-color="${lipPal.dark}" />
              </linearGradient>
            </defs>
            <g class="vital-core">
              <circle cx="24" cy="24" r="24" fill="url(#vitalFleshGrad)" stroke="none" />
              <circle cx="24" cy="24" r="18" class="vital-flush" fill="url(#vitalFlushGrad)" opacity="0.28" />
              ${innerOrganSvg}
            </g>
          </svg>
        </button>
      </div>
    `;
  }

  return `
    <div class="char-vital-orb-wrap" id="char-vital-orb-wrap">
      <button type="button" class="char-vital-orb mode-breath" id="btn-char-vital-orb" ${styleAttr}>
        <svg viewBox="0 0 48 48" xmlns="http://www.w3.org/2000/svg">
          <circle cx="24" cy="24" r="20" class="vital-halo" fill="rgba(72, 168, 160, 0.28)" />
          <circle cx="24" cy="24" r="15" class="vital-core" fill="#4fa8a0" stroke="#382010" stroke-width="1.6" />
          <path d="M15 21.5 Q19.5 17.5 24 21.5 T33 21.5" fill="none" stroke="#fff6eb" stroke-width="1.8" stroke-linecap="round" />
          <path d="M15 27.5 Q19.5 23.5 24 27.5 T33 27.5" fill="none" stroke="#fff6eb" stroke-width="1.8" stroke-linecap="round" />
        </svg>
      </button>
    </div>
  `;
}

export function getSomaticLayerProfile(
  mode,
  arousal = 0,
  { labiaAppearance = 1, rodSize = MYSTIC_FORCE_ROD_HALF_WIDTH, activeForce = 5.0 } = {}
) {
  const boost = Math.min(0.14, (arousal / 10) * 0.14);
  const labiaLv = Math.max(0, Math.min(3, Math.round(Number(labiaAppearance ?? 1))));
  const geom = LABIA_GEOMETRY[labiaLv] || LABIA_GEOMETRY[1];
  const rawRod = Math.max(0.5, Number(rodSize) || MYSTIC_FORCE_ROD_HALF_WIDTH);
  const rodNorm = Math.max(0, Math.min(1, (rawRod - 1) / 4));
  // 新尺寸 1~5 線性對應至原本 viewBox 半寬 4~10（神秘力量新尺寸 3 對應半寬 7.0）
  const effectiveRod = Math.max(1.5, 4 + (rawRod - 1) * 1.5);
  const insertTargetRx = effectiveRod * (1 + boost * 0.35);
  // 陰唇僅貼近撐開邊緣微幅拉開（遠小於內部倍率），營造內部撐開拉扯外唇的張力感
  const insertOrganPeakX = Math.max(1.04, (insertTargetRx * 1.08) / Math.max(1.0, geom.organHalfW));
  const insertCleftPeakX = Math.max(
    1.08,
    insertTargetRx / (Math.max(0.4, geom.cleftRx) * insertOrganPeakX)
  );
  // 陰唇垂直形變指數曲線（幅度較內部小很多）：尺寸越大才出現微幅縱向拉扯
  const insertOrganPeakY = 0.97 + Math.pow(rodNorm, 2.2) * 0.14;
  const insertCleftPeakY = Math.max(
    1.08,
    (1.18 + rodNorm * 0.28) / Math.max(1.0, insertOrganPeakY)
  );
  // 分離阻尼：大幅增加內部陰道口縮回阻尼，小幅增加陰唇縮回阻尼
  const insertOrganDamping = 0.16 + rodNorm * 0.44;
  const insertCleftDamping = 0.28 + rodNorm * 0.56;
  const insertOrganRestX = 0.96 + (insertOrganPeakX - 0.96) * insertOrganDamping;
  const insertOrganRestY = 1.01 + Math.max(0, insertOrganPeakY - 1.01) * insertOrganDamping;
  const insertCleftRestX = 0.88 + (insertCleftPeakX - 0.88) * insertCleftDamping;
  const insertCleftRestY = 0.98 + (insertCleftPeakY - 0.98) * insertCleftDamping;
  // 陰蒂水平縮放遠小於陰唇，且陰蒂越小（如一線天）受棒狀尺寸牽動的水平縮放比例越低；垂直維持 1 不變形
  const clitSizeFactor = Math.max(0.15, Math.min(1, (geom.clitR - 0.75) / 0.75));
  const insertClitPeakX = 1.0 + (0.08 + rodNorm * 0.18) * clitSizeFactor;
  const insertClitRestX = 1.0 + (insertClitPeakX - 1.0) * insertOrganDamping;

  // 口交依棒狀尺寸張開，阻尼感略小於小穴（約 65%）
  const oralDamping = Math.max(0, Math.min(0.42, insertOrganDamping * 0.65));
  const oralOrganPeakY = 0.96 + rodNorm * 0.62;
  const oralOrganPeakX = Math.max(0.72, 0.98 - rodNorm * 0.26);
  const oralTargetRy = (2.6 + rodNorm * 7.2) * (1 + boost * 0.25);
  const oralCleftPeakY = Math.max(1.08, oralTargetRy / (2.6 * oralOrganPeakY));
  const oralCleftHorizPeak = 1.02 + rodNorm * 0.14;
  const oralOrganRestY = 0.84 + (oralOrganPeakY - 0.84) * oralDamping;
  const oralOrganRestX = 1.03 + (oralOrganPeakX - 1.03) * (oralDamping * 0.7);
  const oralCleftRestY = 0.35 + (oralCleftPeakY - 0.35) * oralDamping;
  const oralCleftRestX = 1.0 + (oralCleftHorizPeak - 1.0) * (oralDamping * 0.7);
  const oralTonguePeakY = 1.02 + rodNorm * 0.14;
  const oralTongueRestY = 0.08 + (oralTonguePeakY - 0.08) * (oralDamping * 0.6);

  const profiles = {
    insert: {
      organX: [insertOrganRestX, insertOrganPeakX],
      organY: [insertOrganRestY, insertOrganPeakY],
      cleftX: [insertCleftRestX, insertCleftPeakX],
      cleftY: [insertCleftRestY, insertCleftPeakY],
      clitX: [insertClitRestX, insertClitPeakX],
      hasTongue: false,
      coreSwapXY: false,
      damping: insertCleftDamping,
      organDamping: insertOrganDamping,
      cleftDamping: insertCleftDamping,
      coreSquashY: 0.95,
      flushBoost: 0.4,
      flushExpandX: 1.18,
      flushExpandY: 1.06
    },
    oral: {
      organX: [oralOrganRestX, oralOrganPeakX],
      organY: [oralOrganRestY, oralOrganPeakY],
      cleftX: [oralCleftRestX, oralCleftHorizPeak],
      cleftY: [oralCleftRestY, oralCleftPeakY],
      tongueX: [oralCleftRestX, oralCleftHorizPeak],
      tongueY: [oralTongueRestY, oralTonguePeakY],
      hasTongue: true,
      coreSwapXY: true,
      damping: oralDamping,
      coreSquashY: 0.95,
      flushBoost: 0.34,
      flushExpandX: 1.06,
      flushExpandY: 1.18
    },
    masturbation: {
      organX: [0.97, 1.05],
      organY: [1.01, 0.96],
      cleftX: [0.92, 1.28],
      cleftY: [0.98, 1.05],
      clitX: [0.99, 1.04],
      hasTongue: false,
      coreSwapXY: false,
      coreSquashY: 0.97,
      flushBoost: 0.28,
      flushExpandX: 1.08,
      flushExpandY: 1.03
    },
    orgasm: (() => {
      const oi = arousal <= 0 ? 0 : Math.pow(clamp(arousal, 0, 10) / 10, 1.5);
      const l = (a, b) => a + (b - a) * oi;
      return {
        organX: [l(0.96, 1.03), l(0.98, 1.12)],
        organY: [1.01, l(1.0, 0.9)],
        cleftX: [l(0.88, 1.48), l(0.96, 2.24)],
        cleftY: [0.98, l(1.0, 1.14)],
        clitX: [l(1.0, 1.03), l(1.0, 1.09)],
        hasTongue: false,
        coreSwapXY: false,
        coreSquashY: l(0.98, 0.94),
        flushBoost: 0.12 + oi * 0.42,
        flushExpandX: l(1.02, 1.18),
        flushExpandY: l(1.01, 1.07)
      };
    })()
  };
  const selected = mode === 'insert_player' ? profiles.insert : profiles[mode] || profiles.masturbation;
  return { ...selected, activeForce };
}

export function buildSomaticStepKeyframes(step, startS, endS, arousal, prof, hasCleft) {
  const lerp = (a, b, t) => a + (b - a) * t;
  const isOrgasm = step.style === 'orgasm';
  const holdRatio = step.hold ? Math.max(0.5, (step.hold - endS) / Math.max(0.05, step.peak - endS)) : 0.85;

  const forceNorm = clamp(Number(prof.activeForce ?? 5), 0, 10) / 10;
  // 玩家力度越高，插入階段壓縮得比頂底停頓／拔出更快（到 10 時約 3% + 66% + 31%）
  const inFast = Math.pow(forceNorm, 0.85);
  const tInSlow = Number(lerp(0.13, 0.03, inFast).toFixed(3));
  const tHoldSlow = Number((tInSlow + lerp(0.52, 0.66, forceNorm)).toFixed(3));
  const tInHold = Number(lerp(0.12, 0.03, inFast).toFixed(3));
  const tHoldEnd = Number((tInHold + lerp(0.56, 0.68, forceNorm)).toFixed(3));
  const tInFierce = Number(lerp(0.11, 0.03, inFast).toFixed(3));
  const tHoldFierce = Number((tInFierce + lerp(0.54, 0.66, forceNorm)).toFixed(3));

  const curveMap = {
    deep: [[0, 0, 0], [0.24, 1, 1], [0.58, holdRatio, 0.9], [1, 0, 0]],
    deep_oral: [[0, 0, 0], [0.24, 1, 1], [0.58, holdRatio, 0.9], [1, 0, 0]],
    player_slow: [
      [0, 0, 0],
      [tInSlow, 1, 1],
      [tHoldSlow, holdRatio, 0.98],
      [Number(lerp(tHoldSlow, 1, 0.48).toFixed(3)), 0.56, 0.72],
      [Number(lerp(tHoldSlow, 1, 0.78).toFixed(3)), 0.22, 0.36],
      [1, 0, 0]
    ],
    player_hold: [
      [0, 0, 0],
      [tInHold, 1, 1],
      [tHoldEnd, holdRatio, 0.98],
      [Number(lerp(tHoldEnd, 1, 0.52).toFixed(3)), 0.48, 0.64],
      [1, 0, 0]
    ],
    player_fierce_hold: [
      [0, 0, 0],
      [tInFierce, 1, 1],
      [tHoldFierce, holdRatio, 0.98],
      [Number(lerp(tHoldFierce, 1, 0.5).toFixed(3)), 0.55, 0.72],
      [1, 0, 0]
    ],
    tremble: [[0, 0, 0], [0.22, 1, 1], [0.38, 0.72, 0.65], [0.54, 1.02, 0.96], [1, 0, 0]],
    multi_rub: [[0, 0, 0], [0.2, 0.85, 0.88], [0.38, 0.35, 0.3], [0.56, 1, 1], [0.74, 0.38, 0.32], [1, 0, 0]],
    orgasm: [[0, 0.45, 0.55], [0.28, 1, 1], [0.52, 0.32, 0.42], [0.76, 0.86, 0.9], [1, 0.45, 0.55]],
    default:
      (prof.damping ?? 0) > 0.05
        ? [[0, 0, 0], [0.28, 1, 1], [0.62, 0.42, 0.68], [0.84, 0.14, 0.34], [1, 0, 0]]
        : [[0, 0, 0], [0.34, 1, 1], [1, 0, 0]]
  };
  const nodes = curveMap[step.style] || curveMap.default;
  const organDampingPow = Math.max(0.52, 1 - (prof.organDamping ?? prof.damping ?? 0) * 0.75);
  const cleftDampingPow = Math.max(0.26, 1 - (prof.cleftDamping ?? prof.damping ?? 0) * 0.92);

  const orgasmIntensity = arousal <= 0 ? 0 : Math.pow(clamp(arousal, 0, 10) / 10, 1.5);
  const coreBase = isOrgasm ? Math.max(0.95, lerp(0.96, endS - 0.02, orgasmIntensity)) : endS;
  const baseFlush = isOrgasm
    ? 0.22 + orgasmIntensity * 0.52
    : Math.min(0.65, 0.24 + (arousal / 10) * 0.36);

  const core = [];
  const coreTrack = [];
  const coreSamples = [];
  const inner = [];
  const cleft = [];
  const clit = [];
  const tongue = [];
  const flush = [];

  // 外層 (vital-core) 擴張時機維持同步、收縮時機提早 25%（高潮抽搐維持同步）
  let peakIdx = 0;
  let maxKc = -1;
  nodes.forEach(([, kc], idx) => {
    if (kc > maxKc) {
      maxKc = kc;
      peakIdx = idx;
    }
  });

  let prevCoreOffset = -0.01;
  nodes.forEach(([offset, kc], idx) => {
    const isFirst = idx === 0;
    const isLast = idx === nodes.length - 1;
    const rawMajor = isFirst && !isOrgasm ? startS : isLast ? endS : lerp(coreBase, step.peak, kc);
    const rawMinor = isFirst && !isOrgasm ? startS : isLast ? endS : lerp(coreBase, step.peak * prof.coreSquashY, kc);
    const sx = prof.coreSwapXY ? rawMinor : rawMajor;
    const sy = prof.coreSwapXY ? rawMajor : rawMinor;

    let coreOffset = offset;
    if (!isOrgasm && nodes.length > 2) {
      if (isFirst) {
        coreOffset = 0;
      } else if (isLast) {
        coreOffset = 1;
      } else if (idx <= peakIdx) {
        coreOffset = Math.max(prevCoreOffset + 0.005, Math.min(0.95, offset));
      } else {
        coreOffset = Math.max(prevCoreOffset + 0.01, Math.min(0.98, offset * 0.75));
      }
      coreOffset = Number(Math.min(1, coreOffset).toFixed(3));
    }
    prevCoreOffset = coreOffset;

    core.push({ transform: `scale(${sx.toFixed(2)}, ${sy.toFixed(2)})`, opacity: 1, offset: coreOffset });
    coreTrack.push({ offset: coreOffset, scale: rawMajor });
    coreSamples.push({ offset: coreOffset, sx, sy });
  });

  const sampleCoreAt = (targetOffset) => {
    if (coreSamples.length === 0) return { sx: 1, sy: 1 };
    if (targetOffset <= coreSamples[0].offset) return coreSamples[0];
    for (let i = 1; i < coreSamples.length; i++) {
      const a = coreSamples[i - 1];
      const b = coreSamples[i];
      if (targetOffset <= b.offset) {
        const span = Math.max(0.0001, b.offset - a.offset);
        const t = (targetOffset - a.offset) / span;
        return { sx: lerp(a.sx, b.sx, t), sy: lerp(a.sy, b.sy, t) };
      }
    }
    return coreSamples[coreSamples.length - 1];
  };

  nodes.forEach(([offset, , ki]) => {
    if (hasCleft) {
      const kiOrgan = ki > 0 && ki < 1 ? Math.pow(ki, organDampingPow) : ki;
      const kiCleft = ki > 0 && ki < 1 ? Math.pow(ki, cleftDampingPow) : ki;
      // 有阻尼時抵消父物件 vital-core 在該時間點的縮放，避免外層急縮把陰唇／陰道口一起帶快
      const compensateParent = (prof.damping ?? 0) > 0.05;
      const sampledCore = compensateParent ? sampleCoreAt(offset) : { sx: 1, sy: 1 };
      const invCoreX = compensateParent ? 1 / Math.max(0.5, sampledCore.sx) : 1;
      const invCoreY = compensateParent ? 1 / Math.max(0.5, sampledCore.sy) : 1;
      const innerX = lerp(prof.organX[0], prof.organX[1], kiOrgan) * invCoreX;
      const innerY = lerp(prof.organY[0], prof.organY[1], kiOrgan) * invCoreY;
      inner.push({
        transform: `scale(${innerX.toFixed(2)}, ${innerY.toFixed(2)})`,
        offset
      });
      cleft.push({
        transform: `scale(${lerp(prof.cleftX[0], prof.cleftX[1], kiCleft).toFixed(2)}, ${lerp(prof.cleftY[0], prof.cleftY[1], kiCleft).toFixed(2)})`,
        offset
      });
      if (prof.hasTongue && prof.tongueY) {
        tongue.push({
          transform: `translateY(${lerp(0, 0.35, kiOrgan).toFixed(2)}px) scale(${lerp(prof.tongueX[0], prof.tongueX[1], kiCleft).toFixed(2)}, ${lerp(prof.tongueY[0], prof.tongueY[1], kiOrgan).toFixed(2)})`,
          opacity: Number(lerp(0.08, 0.62, Math.min(1, kiOrgan * 1.35)).toFixed(2)),
          offset
        });
      }
      if (prof.clitX) {
        const clitX = lerp(prof.clitX[0], prof.clitX[1], kiOrgan) * invCoreX;
        const clitY = 1 * invCoreY;
        clit.push({
          transform: `scale(${clitX.toFixed(2)}, ${clitY.toFixed(2)})`,
          offset
        });
      }
    }

    flush.push({
      transform: `scale(${lerp(1, prof.flushExpandX, ki).toFixed(2)}, ${lerp(1, prof.flushExpandY, ki).toFixed(2)})`,
      opacity: Number(Math.min(0.98, baseFlush + prof.flushBoost * ki).toFixed(2)),
      offset
    });
  });

  return { core, coreTrack, inner, cleft, clit, tongue, flush };
}

