/**
 * 半透明棒狀體道具 2D Mesh 生成與插入深度／剪裁判定模組
 * 支援 rodSize (1 ~ 5) 對應不同粗細與擴張倍率
 */

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

export function getToyRadius(rodSize = 3) {
  const s = clamp(Number(rodSize) || 3, 1, 5);
  // 1 -> 5.5px, 3 -> 13.1px, 5 -> 20.7px
  return 5.5 + (s - 1) * 3.8;
}

/**
 * 以棒頭頂端 (tipX, tipY) 為基準向下延伸生成平滑圓頂棒狀體 2D Mesh
 * u: 0 (左緣) -> 0.5 (中軸) -> 1 (右緣)
 * v: 0 (棒頭最頂端) -> 1 (棒身底端)
 */
export function buildToyRodMesh(tipX, tipY, rodSize = 3, length = 160, rows = 18, cols = 10) {
  const rMax = getToyRadius(rodSize);
  const vertCount = (rows + 1) * (cols + 1);
  const positions = new Float32Array(vertCount * 2);
  const uvs = new Float32Array(vertCount * 2);
  const indices = new Uint16Array(rows * cols * 6);

  let vPtr = 0;
  for (let iy = 0; iy <= rows; iy++) {
    const v = iy / rows;
    const py = tipY + v * length;

    // 頂端圓弧龜頭 -> 微收頸部 -> 柱身
    let widthScale = 1.0;
    if (v < 0.16) {
      const t = v / 0.16;
      widthScale = Math.sqrt(Math.max(0.02, 1 - Math.pow(1 - t, 2)));
    } else if (v < 0.24) {
      // 冠狀溝微收束
      const t = (v - 0.16) / 0.08;
      widthScale = 1.0 - Math.sin(t * Math.PI) * 0.09;
    }

    const halfW = rMax * widthScale;
    for (let ix = 0; ix <= cols; ix++) {
      const u = ix / cols;
      const px = tipX + (u - 0.5) * 2 * halfW;
      positions[vPtr * 2] = px;
      positions[vPtr * 2 + 1] = py;
      uvs[vPtr * 2] = u;
      uvs[vPtr * 2 + 1] = v;
      vPtr++;
    }
  }

  let iPtr = 0;
  for (let iy = 0; iy < rows; iy++) {
    for (let ix = 0; ix < cols; ix++) {
      const a = iy * (cols + 1) + ix;
      const b = a + 1;
      const d = (iy + 1) * (cols + 1) + ix;
      const e = d + 1;
      indices[iPtr++] = a;
      indices[iPtr++] = d;
      indices[iPtr++] = b;
      indices[iPtr++] = b;
      indices[iPtr++] = d;
      indices[iPtr++] = e;
    }
  }

  return { positions, uvs, indices };
}

/**
 * 計算棒狀體從下方往上頂入陰道口時的插入深度、目標擴張進度與剪裁位置
 */
export function computeToyInsertionState(tipX, tipY, entryX = 225, entryY = 178, rodSize = 3) {
  const dx = tipX - entryX;
  const radius = getToyRadius(rodSize);
  // 越接近陰道口中軸對齊率越高；偏離過遠時無法頂入
  const align = clamp(1 - Math.max(0, Math.abs(dx) - 10) / (26 + radius * 0.6), 0, 1);
  // 從入口下緣 (entryY = 178) 往上頂入至深處 (y = 112)
  const rawDepth = clamp((entryY - tipY) / 64, 0, 1);
  const depth = rawDepth * align;
  const sizeFactor = 0.36 + clamp((rodSize - 1) / 4, 0, 1) * 0.64; // rodSize 1->0.36, 5->1.0
  const targetProgress = clamp(depth * sizeFactor, 0, 1);

  return {
    align,
    depth,
    targetProgress,
    radius
  };
}
