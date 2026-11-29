/**
 * 日系手繪筆壓變寬線條生成器 (參考 steveruizok/perfect-freehand 核心演算法)
 * 僅於初始化階段將骨架點轉為「兩端收尖、中段飽滿」的閉合填充路徑，
 * 再交由 SvgSkinningRig 進行 60fps 逐頂點蒙皮變形，兼顧日系筆觸與流暢效能。
 */

/**
 * 對輸入控制點 [x, y, pressure?] 進行細分並產生兩端收尖的閉合多邊形 SVG path
 */
export function buildTaperedStrokePath(points, options = {}) {
  if (!Array.isArray(points) || points.length < 2) return '';
  const size = options.size ?? 2.4;
  const taperStart = options.taperStart ?? 0.35;
  const taperEnd = options.taperEnd ?? 0.35;
  const samples = options.samples ?? 16;

  // 1. 線性/Catmull-Rom 細分插值，確保彎曲平滑
  const dense = [];
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    const steps = i === points.length - 2 ? samples : samples - 1;

    for (let s = 0; s <= steps; s++) {
      if (i > 0 && s === 0) continue;
      const t = s / samples;
      const t2 = t * t;
      const t3 = t2 * t;
      const x =
        0.5 *
        (2 * p1[0] +
          (-p0[0] + p2[0]) * t +
          (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 +
          (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
      const y =
        0.5 *
        (2 * p1[1] +
          (-p0[1] + p2[1]) * t +
          (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
          (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
      const pBase = (p1[2] ?? 0.85) * (1 - t) + (p2[2] ?? 0.85) * t;
      dense.push([x, y, pBase]);
    }
  }

  const n = dense.length;
  if (n < 2) return '';

  // 2. 計算法線與左右邊緣點 (兩端收尖 taper)
  const leftPts = [];
  const rightPts = [];

  for (let i = 0; i < n; i++) {
    const prev = dense[Math.max(0, i - 1)];
    const curr = dense[i];
    const next = dense[Math.min(n - 1, i + 1)];
    const tx = next[0] - prev[0];
    const ty = next[1] - prev[1];
    const len = Math.hypot(tx, ty) || 1;
    const nx = -ty / len;
    const ny = tx / len;

    const u = i / (n - 1);
    let taper = 1;
    if (u < taperStart && taperStart > 0) {
      taper = Math.sin((u / taperStart) * (Math.PI / 2));
    } else if (u > 1 - taperEnd && taperEnd > 0) {
      taper = Math.sin(((1 - u) / taperEnd) * (Math.PI / 2));
    }
    const r = Math.max(0.08, (size * 0.5) * (curr[2] ?? 1) * taper);
    leftPts.push({ x: curr[0] + nx * r, y: curr[1] + ny * r });
    rightPts.push({ x: curr[0] - nx * r, y: curr[1] - ny * r });
  }

  // 3. 組合為標準 M ... L ... Z 閉合路徑（可直接被 parseSvgPathCommands 解析並蒙皮）
  const all = [...leftPts, ...rightPts.reverse()];
  const head = `M ${all[0].x.toFixed(2)} ${all[0].y.toFixed(2)}`;
  const body = all
    .slice(1)
    .map((p) => `L ${p.x.toFixed(2)} ${p.y.toFixed(2)}`)
    .join(' ');
  return `${head} ${body} Z`;
}
