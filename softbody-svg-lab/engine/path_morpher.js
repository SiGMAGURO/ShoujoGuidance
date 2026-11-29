/**
 * 貝茲曲線路徑解析、等錨點插值與重建模組 (參考 Minibrams/svg-path-morph)
 * 將 SVG path d="..." 拆解為統一的指令序列，支援逐頂點蒙皮位移與多狀態線性插值。
 */

export function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * 解析標準絕對座標 SVG Path (M, L, C, Z) 為可逐點變形的指令陣列
 * 每個點物件為 { x, y }，可直接綁定骨骼蒙皮權重
 */
export function parseSvgPathCommands(d) {
  const tokens = String(d || '').match(/[MLCZmlcz]|-?\d*\.?\d+(?:e[-+]?\d+)?/g) || [];
  const cmds = [];
  let i = 0;
  let currentCmd = '';

  const nextNum = () => parseFloat(tokens[i++]);

  while (i < tokens.length) {
    const tok = tokens[i];
    if (/^[MLCZmlcz]$/.test(tok)) {
      currentCmd = tok.toUpperCase();
      i++;
      if (currentCmd === 'Z') {
        cmds.push({ type: 'Z', pts: [] });
        continue;
      }
    }
    if (currentCmd === 'M' || currentCmd === 'L') {
      const x = nextNum();
      const y = nextNum();
      if (Number.isFinite(x) && Number.isFinite(y)) {
        cmds.push({ type: currentCmd, pts: [{ x, y }] });
        if (currentCmd === 'M') currentCmd = 'L';
      }
    } else if (currentCmd === 'C') {
      const x1 = nextNum();
      const y1 = nextNum();
      const x2 = nextNum();
      const y2 = nextNum();
      const x = nextNum();
      const y = nextNum();
      if ([x1, y1, x2, y2, x, y].every(Number.isFinite)) {
        cmds.push({
          type: 'C',
          pts: [
            { x: x1, y: y1 },
            { x: x2, y: y2 },
            { x, y }
          ]
        });
      }
    } else {
      i++;
    }
  }
  return cmds;
}

/**
 * 將指令陣列重新序列化為 SVG d 字串
 */
export function serializeSvgPathCommands(cmds) {
  return cmds
    .map((cmd) => {
      if (cmd.type === 'Z') return 'Z';
      const coords = cmd.pts.map((p) => `${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join(', ');
      return `${cmd.type} ${coords}`;
    })
    .join(' ');
}

/**
 * 等錨點指令陣列線性插值 (Minibrams/svg-path-morph 核心概念)
 */
export function lerpPathCommands(cmds0, cmds1, t) {
  const k = clamp(Number(t) || 0, 0, 1);
  return cmds0.map((c0, idx) => {
    const c1 = cmds1[idx] || c0;
    return {
      type: c0.type,
      pts: c0.pts.map((p0, pi) => {
        const p1 = c1.pts[pi] || p0;
        return {
          x: lerp(p0.x, p1.x, k),
          y: lerp(p0.y, p1.y, k)
        };
      })
    };
  });
}

/**
 * 多階段分段等錨點平滑插值 (例如 labiaAppearance 0.0 ~ 3.0 連續滑桿)
 */
export function samplePiecewiseCommands(frames, continuousVal) {
  if (!Array.isArray(frames) || frames.length === 0) return [];
  if (frames.length === 1) return frames[0];
  const maxIdx = frames.length - 1;
  const v = clamp(Number(continuousVal) || 0, 0, maxIdx);
  const idx0 = Math.min(maxIdx - 1, Math.floor(v));
  const frac = v - idx0;
  return lerpPathCommands(frames[idx0], frames[idx0 + 1], frac);
}

/**
 * 等錨點座標陣列線性插值 (State_0 -> State_1)
 */
export function lerpPoints(state0, state1, t) {
  const k = clamp(Number(t) || 0, 0, 1);
  return state0.map((p0, i) => {
    const p1 = state1[i] || p0;
    return {
      x: lerp(p0.x, p1.x, k),
      y: lerp(p0.y, p1.y, k)
    };
  });
}

/**
 * 將固定數量錨點轉為平滑閉合 Cubic Bézier 路徑 (Catmull-Rom 轉換)
 */
export function pointsToSmoothClosedPath(points, tension = 0.5) {
  const n = points.length;
  if (n < 3) return '';
  const k = tension / 3;
  let d = `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;

  for (let i = 0; i < n; i++) {
    const p0 = points[(i - 1 + n) % n];
    const p1 = points[i];
    const p2 = points[(i + 1) % n];
    const p3 = points[(i + 2) % n];

    const cp1x = p1.x + (p2.x - p0.x) * k;
    const cp1y = p1.y + (p2.y - p0.y) * k;
    const cp2x = p2.x - (p3.x - p1.x) * k;
    const cp2y = p2.y - (p3.y - p1.y) * k;

    d += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }
  return `${d} Z`;
}
