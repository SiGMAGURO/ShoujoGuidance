/**
 * 程序化法線／高度貼圖生成器 (Zero External PNG Dependency)
 *
 * 透過可重現 2D 噪點與皺褶波場產生切線空間法線貼圖：
 * - R/G/B: 切線空間法線 (nx, ny, nz) 映射至 [0, 255]
 * - A:     正規化高度場 [0, 255]，供 WebGL Shader 同時計算凹陷 AO 與凸面濕潤高光
 */

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function hash2d(ix, iy, seed = 1337) {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function smoothNoise2d(x, y, period, seed) {
  const ix0 = ((Math.floor(x) % period) + period) % period;
  const iy0 = ((Math.floor(y) % period) + period) % period;
  const ix1 = (ix0 + 1) % period;
  const iy1 = (iy0 + 1) % period;

  const fx = x - Math.floor(x);
  const fy = y - Math.floor(y);
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);

  const a = hash2d(ix0, iy0, seed);
  const b = hash2d(ix1, iy0, seed);
  const c = hash2d(ix0, iy1, seed);
  const d = hash2d(ix1, iy1, seed);

  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function tileableFbm(u, v, baseFreq, octaves = 3, seed = 101) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let freq = baseFreq;
  for (let i = 0; i < octaves; i++) {
    sum += smoothNoise2d(u * freq, v * freq, freq, seed + i * 31) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / Math.max(1e-5, norm);
}

/**
 * 將 [0, 1] 灰階高度場轉為 RGBA 切線空間法線圖 (A 通道保留高度)
 */
export function heightToNormalRgba(heightField, width, height, strength = 2.0) {
  const rgba = new Uint8Array(width * height * 4);
  const at = (x, y) => {
    const wx = ((x % width) + width) % width;
    const wy = ((y % height) + height) % height;
    return heightField[wy * width + wx];
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // 3x3 Sobel 濾波計算平滑梯度
      const tl = at(x - 1, y - 1);
      const t = at(x, y - 1);
      const tr = at(x + 1, y - 1);
      const l = at(x - 1, y);
      const r = at(x + 1, y);
      const bl = at(x - 1, y + 1);
      const b = at(x, y + 1);
      const br = at(x + 1, y + 1);

      const dx = (tr + 2 * r + br) - (tl + 2 * l + bl);
      const dy = (bl + 2 * b + br) - (tl + 2 * t + tr);

      let nx = -dx * strength;
      let ny = -dy * strength;
      let nz = 1.0;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;

      const idx = (y * width + x) * 4;
      rgba[idx] = Math.round(clamp(nx * 0.5 + 0.5, 0, 1) * 255);
      rgba[idx + 1] = Math.round(clamp(ny * 0.5 + 0.5, 0, 1) * 255);
      rgba[idx + 2] = Math.round(clamp(nz * 0.5 + 0.5, 0, 1) * 255);
      rgba[idx + 3] = Math.round(clamp(at(x, y), 0, 1) * 255);
    }
  }
  return rgba;
}

/**
 * 1. 皮膚絲滑微紋法線貼圖（極低強度、無大塊噪點斑紋，維持日系動漫白皙通透感）
 */
export function generateSkinNormalMap(size = 128) {
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const micro = tileableFbm(u, v, 8, 2, 73);
      h[y * size + x] = clamp(0.45 + micro * 0.10, 0, 1);
    }
  }
  return { width: size, height: size, data: heightToNormalRgba(h, size, size, 0.18) };
}

/**
 * 2. 小陰唇柔和花瓣垂褶法線貼圖（寬頻柔和曲面起伏，避免生硬斑馬條紋）
 */
export function generateLabiaFoldNormalMap(size = 128) {
  const h = new Float32Array(size * size);
  const twoPi = Math.PI * 2;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const warp = tileableFbm(u, v, 2, 2, 211) * 0.28;
      // 2~3 道寬大柔和的自然垂褶波浪（u 與 v 係數皆為整數，確保 100% 無接縫 Tileable）
      const wave1 = Math.sin((v * 2.0 + u * 1.0 + warp) * twoPi) * 0.5 + 0.5;
      const wave2 = Math.sin((v * 4.0 - u * 1.0 + warp * 1.2) * twoPi) * 0.5 + 0.5;
      const soft = tileableFbm(u, v, 4, 2, 307);
      h[y * size + x] = clamp(wave1 * 0.55 + wave2 * 0.20 + soft * 0.25, 0, 1);
    }
  }
  return { width: size, height: size, data: heightToNormalRgba(h, size, size, 0.65) };
}

/**
 * 3. 前庭黏膜與陰道內壁柔和凹凸法線貼圖（低對比柔波，供水潤光澤平滑折射）
 */
export function generateMucosaNormalMap(size = 128) {
  const h = new Float32Array(size * size);
  const twoPi = Math.PI * 2;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const organic = tileableFbm(u, v, 3, 2, 509);
      const rugae = Math.sin((v * 3.0 + organic * 0.45) * twoPi) * 0.5 + 0.5;
      h[y * size + x] = clamp(rugae * 0.42 + organic * 0.58, 0, 1);
    }
  }
  return { width: size, height: size, data: heightToNormalRgba(h, size, size, 0.52) };
}

export function createProceduralNormalPack(size = 128) {
  return {
    skin: generateSkinNormalMap(size),
    labia: generateLabiaFoldNormalMap(size),
    mucosa: generateMucosaNormalMap(size)
  };
}
