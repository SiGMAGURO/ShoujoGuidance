/**
 * 全域地圖力導向＋矩形碰撞推開排版模組 (Force-Directed + AABB Collision)
 */

/**
 * 將矩形節點限制在畫布安全邊界內，並執行多輪 AABB 碰撞推開
 * @param {Array<{ id: string, x: number, y: number, w: number, h: number }>} nodes
 * @param {number} width
 * @param {number} height
 * @param {number} [padding]
 * @param {number} [passes]
 */
export function resolveRectCollisions(nodes, width, height, padding = 10, passes = 60) {
  const clampNode = (n) => {
    const halfW = n.w / 2 + 8;
    const halfH = n.h / 2 + 8;
    const minX = Math.min(halfW, width / 2);
    const maxX = Math.max(minX, width - halfW);
    const minY = Math.min(halfH, height / 2);
    const maxY = Math.max(minY, height - halfH);
    n.x = Math.max(minX, Math.min(maxX, n.x));
    n.y = Math.max(minY, Math.min(maxY, n.y));
  };

  for (let pass = 0; pass < passes; pass++) {
    let moved = false;
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i];
        const b = nodes[j];
        const reqW = (a.w + b.w) / 2 + padding;
        const reqH = (a.h + b.h) / 2 + padding;
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        if (dx === 0 && dy === 0) {
          dx = (i + 1) * 0.5;
          dy = (j + 1) * 0.5;
        }
        const overlapX = reqW - Math.abs(dx);
        const overlapY = reqH - Math.abs(dy);
        if (overlapX > 0 && overlapY > 0) {
          moved = true;
          if (overlapX * 0.65 < overlapY) {
            const push = overlapX / 2 + 0.5;
            const sx = dx >= 0 ? 1 : -1;
            a.x -= sx * push;
            b.x += sx * push;
          } else {
            const push = overlapY / 2 + 0.5;
            const sy = dy >= 0 ? 1 : -1;
            a.y -= sy * push;
            b.y += sy * push;
          }
          clampNode(a);
          clampNode(b);
        }
      }
    }
    for (const n of nodes) clampNode(n);
    if (!moved) break;
  }
  return nodes;
}

/**
 * 使用確定性種子進行力導向＋矩形碰撞排版
 * @param {Object} params
 * @param {Array<{ id: string, w?: number, h?: number }>} params.nodes
 * @param {Array<[string, string]>} params.edges
 * @param {number} params.width
 * @param {number} params.height
 * @param {number} [params.padding]
 * @param {number} [params.iterations]
 */
export function computeForceMapLayout({
  nodes,
  edges,
  width,
  height,
  padding = 12,
  iterations = 110,
  angleOffset = 0
}) {
  const safeW = Math.max(360, width || 720);
  const safeH = Math.max(240, height || 360);
  const count = nodes.length;
  if (count === 0) return [];

  /** @type {Map<string, number>} */
  const degreeMap = new Map();
  for (const n of nodes) degreeMap.set(n.id, 0);
  for (const [u, v] of edges) {
    degreeMap.set(u, (degreeMap.get(u) || 0) + 1);
    degreeMap.set(v, (degreeMap.get(v) || 0) + 1);
  }

  // 依連線數由高到低排，確保中樞節點從中心出發，確定性黃金角展開
  const sortedIndices = nodes
    .map((n, idx) => ({ idx, deg: degreeMap.get(n.id) || 0 }))
    .sort((a, b) => b.deg - a.deg || a.idx - b.idx);

  const cx = safeW / 2;
  const cy = safeH / 2;
  const rx = Math.max(60, safeW * 0.24);
  const ry = Math.max(45, safeH * 0.24);

  const simNodes = nodes.map((n) => ({
    id: n.id,
    w: Number(n.w) || 120,
    h: Number(n.h) || 52,
    x: cx,
    y: cy
  }));

  sortedIndices.forEach(({ idx }, rank) => {
    if (rank === 0) {
      simNodes[idx].x = cx;
      simNodes[idx].y = cy;
    } else {
      const angle = angleOffset + rank * 2.399963229728653;
      const t = Math.sqrt(rank / Math.max(1, count - 1));
      simNodes[idx].x = cx + Math.cos(angle) * rx * t;
      simNodes[idx].y = cy + Math.sin(angle) * ry * t;
    }
  });

  /** @type {Map<string, typeof simNodes[0]>} */
  const byId = new Map(simNodes.map((n) => [n.id, n]));
  const area = safeW * safeH;
  const k = Math.sqrt(area / Math.max(1, count)) * 0.45;

  for (let step = 0; step < iterations; step++) {
    const temp = Math.max(2, (1 - step / iterations) * Math.min(safeW, safeH) * 0.14);
    /** @type {Map<string, { fx: number, fy: number }>} */
    const forces = new Map(simNodes.map((n) => [n.id, { fx: 0, fy: 0 }]));

    // 1. 庫侖斥力
    for (let i = 0; i < simNodes.length; i++) {
      for (let j = i + 1; j < simNodes.length; j++) {
        const a = simNodes[i];
        const b = simNodes[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let dist = Math.hypot(dx, dy);
        if (dist < 1) {
          dx = 1;
          dy = 0.5;
          dist = Math.hypot(dx, dy);
        }
        const rep = (k * k) / dist;
        const fx = (dx / dist) * rep;
        const fy = (dy / dist) * rep;
        const fa = forces.get(a.id);
        const fb = forces.get(b.id);
        if (fa && fb) {
          fa.fx -= fx;
          fa.fy -= fy;
          fb.fx += fx;
          fb.fy += fy;
        }
      }
    }

    // 2. 彈簧引力（只作用在相連場景）
    for (const [uId, vId] of edges) {
      const a = byId.get(uId);
      const b = byId.get(vId);
      if (!a || !b || a === b) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.max(1, Math.hypot(dx, dy));
      const attr = (dist * dist) / k;
      const fx = (dx / dist) * attr * 1.15;
      const fy = (dy / dist) * attr * 1.15;
      const fa = forces.get(a.id);
      const fb = forces.get(b.id);
      if (fa && fb) {
        fa.fx += fx;
        fa.fy += fy;
        fb.fx -= fx;
        fb.fy -= fy;
      }
    }

    // 3. 微弱中心引力＋限制步長位移
    for (const n of simNodes) {
      const f = forces.get(n.id);
      if (!f) continue;
      f.fx += (cx - n.x) * 0.65;
      f.fy += (cy - n.y) * 0.65;
      const mag = Math.hypot(f.fx, f.fy);
      if (mag > 0) {
        const stepLen = Math.min(mag, temp);
        n.x += (f.fx / mag) * stepLen;
        n.y += (f.fy / mag) * stepLen;
      }
    }

    // 4. 每步都執行 2 輪矩形碰撞推開與邊界約束
    resolveRectCollisions(simNodes, safeW, safeH, padding, 2);
  }

  // 最終確保矩形完全不重疊
  resolveRectCollisions(simNodes, safeW, safeH, padding, 80);
  return simNodes;
}

