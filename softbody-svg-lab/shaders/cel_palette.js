/**
 * 轉譯自 lilxyzw/lilToon 的動態日系賽璐珞色彩系統
 * 禁止寫死單一色碼，所有線稿、三階光影與 SSS 紅暈皆由 baseSkinColor 與 excitementLevel 即時計算。
 */

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

export function hexToRgb(hex) {
  const clean = String(hex || '#FFE8DF').replace('#', '').trim();
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const num = parseInt(full, 16);
  if (!Number.isFinite(num)) return { r: 255, g: 232, b: 223 };
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255
  };
}

export function rgbToHsl({ r, g, b }) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      default:
        h = (rn - gn) / d + 4;
        break;
    }
    h *= 60;
  }
  return { h, s: s * 100, l: l * 100 };
}

export function hslToCss({ h, s, l }, alpha = 1) {
  const hn = ((h % 360) + 360) % 360;
  const sn = clamp(s, 0, 100);
  const ln = clamp(l, 0, 100);
  if (alpha >= 0.999) {
    return `hsl(${hn.toFixed(1)}, ${sn.toFixed(1)}%, ${ln.toFixed(1)}%)`;
  }
  return `hsla(${hn.toFixed(1)}, ${sn.toFixed(1)}%, ${ln.toFixed(1)}%, ${clamp(alpha, 0, 1).toFixed(3)})`;
}

export function shiftHsl(baseHsl, dh, ds, dl) {
  return {
    h: ((baseHsl.h + dh) % 360 + 360) % 360,
    s: clamp(baseHsl.s + ds, 0, 100),
    l: clamp(baseHsl.l + dl, 0, 100)
  };
}

/**
 * 依據 lilToon 公式計算完整日系賽璐珞色票
 * @param {string} baseSkinColor 預設 #FFE8DF
 * @param {number} excitementLevel 0.0 ~ 1.0
 * @param {number} labiaAppearance 0.0 ~ 3.0 (陰唇外觀深淺與色素暈染)
 */
export function computeCelPalette(baseSkinColor = '#FFE8DF', excitementLevel = 0.25, labiaAppearance = 1.0) {
  const exc = clamp(Number(excitementLevel) || 0, 0, 1);
  const labiaT = clamp(Number(labiaAppearance ?? 1) / 3, 0, 1);
  const base = rgbToHsl(hexToRgb(baseSkinColor));

  // 1. 厚塗軟筆觸線稿：融入暗部不過度銳利 (H -8°, L 36%~50%)
  const rawLineart = shiftHsl(base, -8, 16, -34);
  const lineartHsl = {
    h: rawLineart.h,
    s: clamp(rawLineart.s, 26, 56),
    l: clamp(rawLineart.l, 36, 50)
  };
  // 2. 一階體積陰影：柔和過渡
  const rawShade1 = shiftHsl(base, -6, 15, -14);
  const shade1Hsl = {
    h: rawShade1.h,
    s: clamp(rawShade1.s, 26, 74),
    l: rawShade1.l
  };
  // 2.5 明暗交界飽和度偏移 (Terminator SSS Band)：厚塗高飽和暖桃橘血色帶
  const rawTerm = shiftHsl(base, -9, 26, -7);
  const terminatorHsl = {
    h: rawTerm.h,
    s: clamp(rawTerm.s, 54, 90),
    l: clamp(rawTerm.l, 72, 88)
  };
  // 3. 二階深陰影：色相往冷紫紅偏移 (H -20°)，強化厚塗冷暖立體對比
  const rawShade2 = shiftHsl(base, -20, 18, -28);
  const shade2Hsl = {
    h: rawShade2.h,
    s: clamp(rawShade2.s, 30, 64),
    l: clamp(rawShade2.l, 46, 66)
  };
  // 高光保留微暖膚色避免死白、環境反射光 (Bounce Light) 與邊緣光 (Rim Light)
  const highlightHsl = shiftHsl(base, 2, -3, 4.5);
  const bounceLightHsl = shiftHsl(base, 6, -10, 2);
  const rimLightHsl = shiftHsl(base, 4, -14, 8);

  // 4. 動態充血紅暈 (SSS Glow)：H=350°, S=85%, opacity 0.2 -> 0.85
  const sssOpacity = 0.2 + exc * 0.65;
  const sssColor = hslToCss({ h: 350, s: 85, l: 64 - exc * 6 });
  const sssMidColor = hslToCss({ h: 350, s: 85, l: 74 - exc * 5 });

  // 乳暈與黏膜隨興奮度充血轉紅，並隨 labiaAppearance (0~3) 從粉嫩轉為飽滿深玫瑰褐粉
  const areolaInner = hslToCss({ h: 350, s: 68 + exc * 18, l: 74 - exc * 10 });
  const areolaMid = hslToCss({ h: 352, s: 60 + exc * 16, l: 82 - exc * 8 });
  // 前庭內壁永遠保持粉嫩水潤，僅微幅隨興奮度充血；外緣則隨 labiaAppearance (0~3) 轉深玫瑰褐
  const vestibuleLight = hslToCss({ h: 352, s: 78 + exc * 10, l: 86 - exc * 6 });
  const vestibuleMid = hslToCss({ h: 350, s: 74 + exc * 12, l: 75 - exc * 8 });
  const vestibuleDeep = hslToCss({ h: 348, s: 68 + exc * 14, l: 62 - exc * 8 });

  const mucosaLight = hslToCss({ h: 350 - labiaT * 6, s: 76 - labiaT * 12 + exc * 12, l: 82 - labiaT * 12 - exc * 6 });
  const mucosaMid = hslToCss({ h: 348 - labiaT * 10, s: 72 - labiaT * 16 + exc * 14, l: 68 - labiaT * 16 - exc * 8 });
  const mucosaDeep = hslToCss({ h: 344 - labiaT * 16, s: 60 - labiaT * 16 + exc * 12, l: 52 - labiaT * 20 - exc * 6 });

  // 外唇周邊色素暈染 (外觀0 幾乎無色素 -> 外觀3 明顯暖褐玫瑰暈染)
  const pigmentOpacity = labiaT * 0.52;
  const pigmentCore = hslToCss({ h: 346 - labiaT * 18, s: 36 + labiaT * 14, l: 64 - labiaT * 16 });
  const pigmentMid = hslToCss({ h: 350 - labiaT * 14, s: 32 + labiaT * 10, l: 74 - labiaT * 12 });

  return {
    baseSkin: hslToCss(base),
    highlight: hslToCss(highlightHsl),
    bounceLight: hslToCss(bounceLightHsl),
    rimLight: hslToCss(rimLightHsl),
    terminator: hslToCss(terminatorHsl),
    lineart: hslToCss(lineartHsl),
    shade1: hslToCss(shade1Hsl),
    shade1Deep: hslToCss(shiftHsl(shade1Hsl, -2, 4, -4)),
    shade2: hslToCss(shade2Hsl),
    sssColor,
    sssMidColor,
    sssOpacity,
    areolaInner,
    areolaMid,
    vestibuleLight,
    vestibuleMid,
    vestibuleDeep,
    mucosaLight,
    mucosaMid,
    mucosaDeep,
    pigmentCore,
    pigmentMid,
    pigmentOpacity,
    specularOpacity: 0.45 + exc * 0.45
  };
}

/**
 * 將計算結果即時套用到 inline SVG 的 <defs> 與動態樣式變數
 */
export function applyCelPaletteToSvg(svgRoot, baseSkinColor, excitementLevel, labiaAppearance = 1.0) {
  if (!svgRoot) return null;
  const pal = computeCelPalette(baseSkinColor, excitementLevel, labiaAppearance);

  const setStop = (role, color, op = null) => {
    svgRoot.querySelectorAll(`[data-role="${role}"]`).forEach((el) => {
      el.setAttribute('stop-color', color);
      if (op !== null) el.setAttribute('stop-opacity', String(Number(op.toFixed(3))));
    });
  };

  setStop('skin-highlight', pal.highlight);
  setStop('skin-base', pal.baseSkin);
  setStop('skin-terminator', pal.terminator);
  setStop('bounce-light', pal.bounceLight);
  setStop('rim-light', pal.rimLight);
  setStop('lineart-top', pal.lineart, 0.02);
  setStop('lineart-mid', pal.lineart, 0.24);
  setStop('lineart-bot', pal.lineart, 0.68);
  setStop('skin-shade-1', pal.shade1);
  setStop('skin-shade-1-deep', pal.shade1Deep);
  setStop('skin-shade-2', pal.shade2);
  setStop('sss-core', pal.sssColor, pal.sssOpacity);
  setStop('sss-mid', pal.sssMidColor, pal.sssOpacity * 0.55);
  setStop('sss-edge', pal.sssMidColor, 0);
  setStop('areola-inner', pal.areolaInner, 0.95);
  setStop('areola-mid', pal.areolaMid, 0.72);
  setStop('areola-outer', pal.baseSkin, 0);
  setStop('vestibule-light', pal.vestibuleLight);
  setStop('vestibule-mid', pal.vestibuleMid);
  setStop('vestibule-deep', pal.vestibuleDeep);
  setStop('mucosa-light', pal.mucosaLight);
  setStop('mucosa-mid', pal.mucosaMid);
  setStop('mucosa-deep', pal.mucosaDeep);
  setStop('pigment-core', pal.pigmentCore, pal.pigmentOpacity);
  setStop('pigment-mid', pal.pigmentMid, pal.pigmentOpacity * 0.42);
  setStop('pigment-edge', pal.baseSkin, 0);

  svgRoot.style.setProperty('--cel-lineart', pal.lineart);
  svgRoot.style.setProperty('--cel-shade-1', pal.shade1);
  svgRoot.style.setProperty('--cel-shade-2', pal.shade2);
  svgRoot.style.setProperty('--cel-sss-opacity', pal.sssOpacity.toFixed(3));
  svgRoot.style.setProperty('--cel-specular-opacity', pal.specularOpacity.toFixed(3));

  return pal;
}
