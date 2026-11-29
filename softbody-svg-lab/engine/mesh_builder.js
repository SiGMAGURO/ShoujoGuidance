/**
 * 2D 三角網格剖分與 UV 映射器 (SVG Bezier -> WebGL 2D Mesh)
 *
 * 將 morph_states.js 的等錨點 Cubic Bézier 指令取樣成封閉多邊形，
 * 支援：
 * 1. Ear-Clipping 多邊形三角剖分（可處理任意凹多邊形，如月牙、波浪唇瓣）
 * 2. 多環內插剖分（在中心與外緣間插入內環，提供極致滑順的邊緣漸層與法線凹凸）
 */

function cubicAt(p0, p1, p2, p3, t) {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  return {
    x: mt2 * mt * p0.x + 3 * mt2 * t * p1.x + 3 * mt * t2 * p2.x + t2 * t * p3.x,
    y: mt2 * mt * p0.y + 3 * mt2 * t * p1.y + 3 * mt * t2 * p2.y + t2 * t * p3.y
  };
}

/**
 * 將 SVG指令陣列 (M, L, C, Z) 離散取樣為不重複尾點的 2D 多邊形頂點
 */
export function samplePathCommandsToPolygon(cmds, curveSteps = 8) {
  const pts = [];
  let cur = { x: 0, y: 0 };
  let start = { x: 0, y: 0 };

  for (const cmd of cmds || []) {
    if (cmd.type === 'M' && cmd.pts[0]) {
      cur = { x: cmd.pts[0].x, y: cmd.pts[0].y };
      start = { ...cur };
      pts.push({ ...cur });
    } else if (cmd.type === 'L' && cmd.pts[0]) {
      cur = { x: cmd.pts[0].x, y: cmd.pts[0].y };
      pts.push({ ...cur });
    } else if (cmd.type === 'C' && cmd.pts.length >= 3) {
      const [c1, c2, end] = cmd.pts;
      for (let s = 1; s <= curveSteps; s++) {
        pts.push(cubicAt(cur, c1, c2, end, s / curveSteps));
      }
      cur = { x: end.x, y: end.y };
    } else if (cmd.type === 'Z') {
      cur = { ...start };
    }
  }

  // 去除相鄰過近或頭尾重複點，避免零面積退化三角形
  const cleaned = [];
  for (const p of pts) {
    const prev = cleaned[cleaned.length - 1];
    if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > 1e-3) {
      cleaned.push(p);
    }
  }
  if (cleaned.length > 2) {
    const first = cleaned[0];
    const last = cleaned[cleaned.length - 1];
    if (Math.hypot(first.x - last.x, first.y - last.y) <= 1e-3) {
      cleaned.pop();
    }
  }
  return cleaned;
}

function signedArea(pts) {
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    area += a.x * b.y - b.x * a.y;
  }
  return area * 0.5;
}

function cross(a, b, c) {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function pointInTriangle(p, a, b, c) {
  const c1 = cross(a, b, p);
  const c2 = cross(b, c, p);
  const c3 = cross(c, a, p);
  return c1 >= -1e-6 && c2 >= -1e-6 && c3 >= -1e-6;
}

/**
 * Ear-Clipping 2D 凹/凸多邊形三角剖分，回傳三角形索引陣列 (Uint16Array)
 */
export function triangulatePolygonEarClip(rawPoints) {
  if (!rawPoints || rawPoints.length < 3) return new Uint16Array(0);
  const n = rawPoints.length;
  const ccw = signedArea(rawPoints) >= 0;
  const poly = ccw ? rawPoints.slice() : rawPoints.slice().reverse();
  const origIndices = poly.map((_, i) => (ccw ? i : n - 1 - i));

  const indices = [];
  let guard = 0;
  while (poly.length > 3 && guard < n * n) {
    guard++;
    let clipped = false;
    const len = poly.length;
    for (let i = 0; i < len; i++) {
      const iPrev = (i - 1 + len) % len;
      const iNext = (i + 1) % len;
      const a = poly[iPrev];
      const b = poly[i];
      const c = poly[iNext];
      if (cross(a, b, c) <= 1e-6) continue;

      let containsOther = false;
      for (let j = 0; j < len; j++) {
        if (j === iPrev || j === i || j === iNext) continue;
        if (pointInTriangle(poly[j], a, b, c)) {
          containsOther = true;
          break;
        }
      }
      if (!containsOther) {
        indices.push(origIndices[iPrev], origIndices[i], origIndices[iNext]);
        poly.splice(i, 1);
        origIndices.splice(i, 1);
        clipped = true;
        break;
      }
    }
    if (!clipped) break;
  }

  if (poly.length === 3) {
    indices.push(origIndices[0], origIndices[1], origIndices[2]);
  }
  return new Uint16Array(indices);
}

export function computeBounds(points) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: Math.max(1e-4, maxX - minX),
    height: Math.max(1e-4, maxY - minY),
    cx: (minX + maxX) * 0.5,
    cy: (minY + maxY) * 0.5
  };
}

/**
 * 由 SVG 指令陣列建立可直接送入 WebGL 的 2D Mesh
 * - mode: 'earclip' (適用任意凹邊界) 或 'radial' (於中心與邊界間生成多環，適合放射漸層與軟邊羽化)
 */
export function buildPolygonMesh(cmds, options = {}) {
  const curveSteps = options.curveSteps ?? 8;
  const mode = options.mode || 'earclip';
  const rings = Math.max(1, options.rings ?? 2);
  const boundary = samplePathCommandsToPolygon(cmds, curveSteps);

  if (boundary.length < 3) {
    return {
      positions: new Float32Array(0),
      uvs: new Float32Array(0),
      edgeFactors: new Float32Array(0),
      indices: new Uint16Array(0),
      bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 1, height: 1, cx: 0, cy: 0 }
    };
  }

  const bounds = computeBounds(boundary);
  const toUv = (x, y) => [
    (x - bounds.minX) / bounds.width,
    (y - bounds.minY) / bounds.height
  ];

  if (mode === 'radial') {
    const n = boundary.length;
    const center = options.center || { x: bounds.cx, y: bounds.cy };
    const totalVerts = 1 + n * rings;
    const positions = new Float32Array(totalVerts * 2);
    const uvs = new Float32Array(totalVerts * 2);
    const edgeFactors = new Float32Array(totalVerts);

    positions[0] = center.x;
    positions[1] = center.y;
    const [cu, cv] = toUv(center.x, center.y);
    uvs[0] = cu;
    uvs[1] = cv;
    edgeFactors[0] = 0;

    let vPtr = 1;
    for (let r = 1; r <= rings; r++) {
      const t = r / rings;
      for (let i = 0; i < n; i++) {
        const px = center.x + (boundary[i].x - center.x) * t;
        const py = center.y + (boundary[i].y - center.y) * t;
        positions[vPtr * 2] = px;
        positions[vPtr * 2 + 1] = py;
        const [u, v] = toUv(px, py);
        uvs[vPtr * 2] = u;
        uvs[vPtr * 2 + 1] = v;
        edgeFactors[vPtr] = t;
        vPtr++;
      }
    }

    const triIndices = [];
    // 中心扇形
    for (let i = 0; i < n; i++) {
      triIndices.push(0, 1 + i, 1 + ((i + 1) % n));
    }
    // 外圍同心環
    for (let r = 1; r < rings; r++) {
      const baseA = 1 + (r - 1) * n;
      const baseB = 1 + r * n;
      for (let i = 0; i < n; i++) {
        const next = (i + 1) % n;
        triIndices.push(baseA + i, baseB + i, baseB + next);
        triIndices.push(baseA + i, baseB + next, baseA + next);
      }
    }

    return {
      positions,
      uvs,
      edgeFactors,
      indices: new Uint16Array(triIndices),
      bounds
    };
  }

  // Ear-Clipping 模式：保留邊界頂點，edgeFactors 皆為 1.0
  const n = boundary.length;
  const positions = new Float32Array(n * 2);
  const uvs = new Float32Array(n * 2);
  const edgeFactors = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    positions[i * 2] = boundary[i].x;
    positions[i * 2 + 1] = boundary[i].y;
    const [u, v] = toUv(boundary[i].x, boundary[i].y);
    uvs[i * 2] = u;
    uvs[i * 2 + 1] = v;
    edgeFactors[i] = 1.0;
  }

  return {
    positions,
    uvs,
    edgeFactors,
    indices: triangulatePolygonEarClip(boundary),
    bounds
  };
}

/**
 * 依據 SvgSkinningRig 的骨骼當前偏移量即時變形 2D Mesh 頂點
 * 支援 allowedBoneIds 過濾，讓分層 Mesh（骨盆鼠蹊 / 左腿 / 右腿 / 陰部）各自獨立滑動不互相拉糊
 */
export function deformMeshWithRig(mesh, rig, allowedBoneIds = null) {
  const rest = mesh.positions;
  const out = new Float32Array(rest.length);
  if (!rig || !rig.bones || rig.bones.size === 0) {
    out.set(rest);
    return out;
  }

  const bones = allowedBoneIds
    ? Array.from(rig.bones.values()).filter((b) => allowedBoneIds.has(b.id))
    : Array.from(rig.bones.values());
  const vertCount = rest.length / 2;

  for (let i = 0; i < vertCount; i++) {
    const px = rest[i * 2];
    const py = rest[i * 2 + 1];

    let sumW = 0;
    let dx = 0;
    let dy = 0;
    const contribs = [];

    for (const bone of bones) {
      const dist = Math.hypot(px - bone.restX, py - bone.restY);
      if (dist <= bone.radius) {
        const norm = dist / bone.radius;
        const w = Math.pow(1 - norm * norm, 2);
        if (w > 0.005) {
          sumW += w;
          contribs.push({ bone, w });
        }
      }
    }

    if (contribs.length > 0) {
      const divisor = sumW > 1 ? sumW : 1;
      for (const { bone, w } of contribs) {
        const nw = w / divisor;
        dx += (bone.x - bone.restX) * nw;
        dy += (bone.y - bone.restY) * nw;
      }
    }

    out[i * 2] = px + dx;
    out[i * 2 + 1] = py + dy;
  }
  return out;
}

/**
 * 建立覆蓋整個畫布 (width x height) 的均勻 2D Grid Mesh，
 * 用於將整張高解析 SVG 烘焙貼圖進行 60fps 無接縫軟組織蒙皮扭曲
 */
export function buildGridMesh(width = 450, height = 280, cols = 36, rows = 24) {
  const c = Math.max(2, cols);
  const r = Math.max(2, rows);
  const vertCount = (c + 1) * (r + 1);
  const positions = new Float32Array(vertCount * 2);
  const uvs = new Float32Array(vertCount * 2);
  const edgeFactors = new Float32Array(vertCount);

  let ptr = 0;
  for (let iy = 0; iy <= r; iy++) {
    const v = iy / r;
    const py = v * height;
    for (let ix = 0; ix <= c; ix++) {
      const u = ix / c;
      const px = u * width;
      positions[ptr * 2] = px;
      positions[ptr * 2 + 1] = py;
      uvs[ptr * 2] = u;
      uvs[ptr * 2 + 1] = v;
      edgeFactors[ptr] = 0;
      ptr++;
    }
  }

  const indices = new Uint16Array(c * r * 6);
  let iPtr = 0;
  for (let iy = 0; iy < r; iy++) {
    for (let ix = 0; ix < c; ix++) {
      const a = iy * (c + 1) + ix;
      const b = a + 1;
      const d = (iy + 1) * (c + 1) + ix;
      const e = d + 1;
      indices[iPtr++] = a;
      indices[iPtr++] = d;
      indices[iPtr++] = b;
      indices[iPtr++] = b;
      indices[iPtr++] = d;
      indices[iPtr++] = e;
    }
  }

  return {
    positions,
    uvs,
    edgeFactors,
    indices,
    bounds: { minX: 0, minY: 0, maxX: width, maxY: height, width, height, cx: width * 0.5, cy: height * 0.5 }
  };
}
