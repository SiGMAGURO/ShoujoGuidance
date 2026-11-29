import { clamp, parseSvgPathCommands, serializeSvgPathCommands } from './path_morpher.js';

/**
 * 隱藏骨骼錨點與逐頂點權重蒙皮引擎 (參考 yemount/pose-animator)
 *
 * 初始化時自動解析 SVG 所有可變形 <path> 與 <ellipse> 的每一個控制點與手柄，
 * 計算各頂點對隱藏肌肉/骨骼節點的距離權重 (Gaussian Skinning Weights)。
 * 當任一骨骼節點因互動或物理彈簧移動時，所有相關圖層（皮膚、陰影、內唇、水光）
 * 會依權重場同步、連續、無縫地變形。
 */
export class SvgSkinningRig {
  /**
   * @param {SVGSVGElement} svgRoot
   * @param {Array<Object>} boneDefs [{ id, x, y, radius, pinned, group, springK, damping, maxOffset }]
   * @param {Array<Object>} springs [{ a, b, stiffness }] 骨骼間的肌肉張力連結
   * @param {Array<string>} deformSelectors 要納入逐頂點蒙皮的 SVG 元素選擇器
   */
  constructor(svgRoot, boneDefs = [], springs = [], deformSelectors = []) {
    this.svg = svgRoot;
    this.bones = new Map();
    this.springs = springs;
    this.bindings = [];
    this.ellipseBindings = [];
    this.debugGroup = null;

    boneDefs.forEach((def) => {
      this.bones.set(def.id, {
        id: def.id,
        label: def.label || def.id,
        restX: def.x,
        restY: def.y,
        z: def.z ?? 0.5,
        x: def.x,
        y: def.y,
        targetX: def.x,
        targetY: def.y,
        vx: 0,
        vy: 0,
        radius: def.radius || 90,
        pinned: Boolean(def.pinned),
        springK: def.springK ?? 0.18,
        damping: def.damping ?? 0.82,
        maxOffset: def.maxOffset ?? 48,
        // 允許外部覆寫目標偏移量（例如滑桿控制外展或擴張）
        drivenDx: 0,
        drivenDy: 0
      });
    });

    if (this.svg) {
      this._bindSvgElements(deformSelectors);
    }
  }

  _computeWeightsForPoint(px, py) {
    const raw = [];
    let sum = 0;

    for (const bone of this.bones.values()) {
      const dist = Math.hypot(px - bone.restX, py - bone.restY);
      if (dist <= bone.radius) {
        // 平滑高斯衰減權重：距離骨骼越近牽連越強，邊緣平滑降至 0
        const norm = dist / bone.radius;
        const w = Math.pow(1 - norm * norm, 2);
        if (w > 0.005) {
          raw.push({ boneId: bone.id, w });
          sum += w;
        }
      }
    }

    if (raw.length === 0) return [];
    // 若總權重 < 1，代表該點處於骨骼影響邊緣，保留 (1 - sum) 給靜態底層固定點，避免過度拉扯
    const divisor = sum > 1 ? sum : 1;
    return raw.map((item) => ({ boneId: item.boneId, w: item.w / divisor }));
  }

  _bindSvgElements(selectors) {
    const seen = new Set();
    selectors.forEach((sel) => {
      this.svg.querySelectorAll(sel).forEach((el) => {
        if (seen.has(el)) return;
        seen.add(el);

        if (el.tagName.toLowerCase() === 'path') {
          const restCmds = parseSvgPathCommands(el.getAttribute('d'));
          const weights = restCmds.map((cmd) =>
            cmd.pts.map((pt) => this._computeWeightsForPoint(pt.x, pt.y))
          );
          this.bindings.push({ el, restCmds, weights });
        } else if (el.tagName.toLowerCase() === 'ellipse') {
          const cx = parseFloat(el.getAttribute('cx') || '0');
          const cy = parseFloat(el.getAttribute('cy') || '0');
          const weights = this._computeWeightsForPoint(cx, cy);
          this.ellipseBindings.push({ el, restCx: cx, restCy: cy, weights });
        }
      });
    });
  }

  /**
   * 覆寫或更新單一頂點基準 (用於與 State_0 -> State_1 路徑插值疊加蒙皮)
   */
  updateRestCommands(elementId, newRestCmds) {
    const binding = this.bindings.find((b) => b.el.id === elementId);
    if (!binding) return;
    binding.restCmds = newRestCmds;
    binding.weights = newRestCmds.map((cmd) =>
      cmd.pts.map((pt) => this._computeWeightsForPoint(pt.x, pt.y))
    );
  }

  setBoneDrivenOffset(boneId, dx, dy) {
    const b = this.bones.get(boneId);
    if (!b) return;
    b.drivenDx = dx;
    b.drivenDy = dy;
  }

  applyImpulseToNearestBone(svgX, svgY, dx, dy, maxRadius = 85) {
    let best = null;
    let bestDist = Infinity;
    for (const b of this.bones.values()) {
      if (b.pinned) continue;
      const d = Math.hypot(svgX - b.x, svgY - b.y);
      if (d < maxRadius && d < bestDist) {
        bestDist = d;
        best = b;
      }
    }
    if (!best) return null;

    // 同時將部分力道依距離傳導至鄰近非固定骨骼，模擬軟組織推擠
    for (const b of this.bones.values()) {
      if (b.pinned) continue;
      const d = Math.hypot(svgX - b.x, svgY - b.y);
      if (d < maxRadius) {
        const falloff = 1 - d / maxRadius;
        b.vx += dx * 0.65 * falloff;
        b.vy += dy * 0.65 * falloff;
      }
    }
    return best.id;
  }

  pullBoneDirect(boneId, targetX, targetY) {
    const b = this.bones.get(boneId);
    if (!b || b.pinned) return;
    const dx = targetX - (b.restX + b.drivenDx);
    const dy = targetY - (b.restY + b.drivenDy);
    const dist = Math.hypot(dx, dy);
    const scale = dist > b.maxOffset ? b.maxOffset / dist : 1;
    b.x = b.restX + b.drivenDx + dx * scale;
    b.y = b.restY + b.drivenDy + dy * scale;
    b.vx = 0;
    b.vy = 0;
  }

  findNearestMovableBone(svgX, svgY, maxRadius = 60) {
    let best = null;
    let bestDist = maxRadius;
    for (const b of this.bones.values()) {
      if (b.pinned) continue;
      const d = Math.hypot(svgX - b.x, svgY - b.y);
      if (d < bestDist) {
        bestDist = d;
        best = b;
      }
    }
    return best;
  }

  /**
   * 步進骨骼彈簧物理與肌肉連結張力，並將變形套用到所有已綁定的 SVG 路徑
   */
  step(activeDragBoneId = null, skipDomSync = false) {
    // 1. 骨骼間的肌肉張力彈簧 (Structural Springs)
    this.springs.forEach(({ a, b, stiffness = 0.14 }) => {
      const ba = this.bones.get(a);
      const bb = this.bones.get(b);
      if (!ba || !bb) return;
      const restDx = bb.restX - ba.restX;
      const restDy = bb.restY - ba.restY;
      const currDx = bb.x - ba.x;
      const currDy = bb.y - ba.y;
      const errX = (currDx - restDx) * stiffness;
      const errY = (currDy - restDy) * stiffness;
      if (!ba.pinned && ba.id !== activeDragBoneId) {
        ba.vx += errX;
        ba.vy += errY;
      }
      if (!bb.pinned && bb.id !== activeDragBoneId) {
        bb.vx -= errX;
        bb.vy -= errY;
      }
    });

    // 2. 各自歸位彈簧 + 阻尼積分
    for (const b of this.bones.values()) {
      if (b.pinned) {
        b.x = b.restX;
        b.y = b.restY;
        continue;
      }
      if (b.id === activeDragBoneId) continue;

      const targetX = b.restX + b.drivenDx;
      const targetY = b.restY + b.drivenDy;
      const fx = (targetX - b.x) * b.springK;
      const fy = (targetY - b.y) * b.springK;
      b.vx = (b.vx + fx) * b.damping;
      b.vy = (b.vy + fy) * b.damping;
      b.x += b.vx;
      b.y += b.vy;

      // 安全位移限制
      const offX = b.x - b.restX;
      const offY = b.y - b.restY;
      const dist = Math.hypot(offX, offY);
      const limit = b.maxOffset + Math.hypot(b.drivenDx, b.drivenDy);
      if (dist > limit && dist > 0.001) {
        b.x = b.restX + (offX / dist) * limit;
        b.y = b.restY + (offY / dist) * limit;
      }
    }

    if (skipDomSync) return;

    // 3. 逐頂點蒙皮重繪所有綁定路徑 (納入 2.5D Z 深度視差係數：越靠近相機的結構相對偏移越大)
    this.bindings.forEach(({ el, restCmds, weights }) => {
      const isSpecular = el.id?.startsWith('specular');
      const isShadow = el.id?.includes('shadow');
      // 法線高光層視差略小於幾何表面 (0.78x) 以表現曲面法線滑動；陰影層視差為 0.72x
      const layerParallax = isSpecular ? 0.78 : isShadow ? 0.72 : 1.0;

      const deformed = restCmds.map((cmd, ci) => {
        if (cmd.type === 'Z') return cmd;
        return {
          type: cmd.type,
          pts: cmd.pts.map((pt, pi) => {
            const wList = weights[ci][pi];
            if (!wList || wList.length === 0) return pt;
            let dx = 0;
            let dy = 0;
            for (const { boneId, w } of wList) {
              const bone = this.bones.get(boneId);
              if (bone) {
                const zParallax = 1 + (bone.z - 0.6) * 0.32;
                const scale = w * zParallax * layerParallax;
                dx += (bone.x - bone.restX) * scale;
                dy += (bone.y - bone.restY) * scale;
              }
            }
            return { x: pt.x + dx, y: pt.y + dy };
          })
        };
      });
      el.setAttribute('d', serializeSvgPathCommands(deformed));
    });

    // 4. 重繪綁定的橢圓中心 (如乳暈、高光點)
    this.ellipseBindings.forEach(({ el, restCx, restCy, weights }) => {
      if (!weights || weights.length === 0) return;
      let dx = 0;
      let dy = 0;
      for (const { boneId, w } of weights) {
        const bone = this.bones.get(boneId);
        if (bone) {
          dx += (bone.x - bone.restX) * w;
          dy += (bone.y - bone.restY) * w;
        }
      }
      el.setAttribute('cx', (restCx + dx).toFixed(2));
      el.setAttribute('cy', (restCy + dy).toFixed(2));
    });

    this._renderDebug();
  }

  setDebugVisible(visible) {
    if (!this.svg) return;
    if (!visible) {
      if (this.debugGroup) {
        this.debugGroup.remove();
        this.debugGroup = null;
      }
      return;
    }
    if (!this.debugGroup) {
      const ns = 'http://www.w3.org/2000/svg';
      this.debugGroup = document.createElementNS(ns, 'g');
      this.debugGroup.setAttribute('id', 'rig-debug-overlay');
      this.debugGroup.style.pointerEvents = 'none';
      this.svg.appendChild(this.debugGroup);
    }
    this._renderDebug();
  }

  _renderDebug() {
    if (!this.debugGroup) return;
    const ns = 'http://www.w3.org/2000/svg';
    this.debugGroup.innerHTML = '';

    // 繪製肌肉張力連線
    this.springs.forEach(({ a, b }) => {
      const ba = this.bones.get(a);
      const bb = this.bones.get(b);
      if (!ba || !bb) return;
      const line = document.createElementNS(ns, 'line');
      line.setAttribute('x1', ba.x.toFixed(1));
      line.setAttribute('y1', ba.y.toFixed(1));
      line.setAttribute('x2', bb.x.toFixed(1));
      line.setAttribute('y2', bb.y.toFixed(1));
      line.setAttribute('stroke', '#58f2c8');
      line.setAttribute('stroke-width', '1.2');
      line.setAttribute('stroke-dasharray', '3 2');
      line.setAttribute('opacity', '0.75');
      this.debugGroup.appendChild(line);
    });

    // 繪製骨骼節點與影響範圍提示
    for (const b of this.bones.values()) {
      const dot = document.createElementNS(ns, 'circle');
      dot.setAttribute('cx', b.x.toFixed(1));
      dot.setAttribute('cy', b.y.toFixed(1));
      dot.setAttribute('r', b.pinned ? '3.5' : '5');
      dot.setAttribute('fill', b.pinned ? '#ffd166' : '#06d6a0');
      dot.setAttribute('stroke', '#111');
      dot.setAttribute('stroke-width', '1.2');
      this.debugGroup.appendChild(dot);
    }
  }
}
