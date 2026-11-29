import { computeCelPalette } from '../shaders/cel_palette.js';
import { createProceduralNormalPack } from '../shaders/normal_maps.js';
import { buildGridMesh, deformMeshWithRig } from './mesh_builder.js';
import { clamp, serializeSvgPathCommands } from './path_morpher.js';

const VERT_SRC = `
  attribute vec2 aPos;
  attribute vec2 aUv;
  uniform vec2 uViewport;
  uniform mediump float uImpactBulge;
  varying vec2 vUv;
  varying vec2 vWorldPos;
  void main() {
    vUv = aUv;
    vec2 pos = aPos;
    // 頂峰撞擊時，恥骨下腹區域 (x≈225, y≈98) 依距離產生微凸頂起
    if (uImpactBulge > 0.005) {
      vec2 d = pos - vec2(225.0, 98.0);
      float dist = length(d);
      float w = exp(-(dist * dist) / (2.0 * 44.0 * 44.0));
      pos += normalize(d + vec2(0.0, -12.0)) * (uImpactBulge * 6.5 * w);
      pos.y -= uImpactBulge * 4.5 * w;
    }
    vWorldPos = pos;
    vec2 clip = vec2((pos.x / uViewport.x) * 2.0 - 1.0, 1.0 - (pos.y / uViewport.y) * 2.0);
    gl_Position = vec4(clip, 0.0, 1.0);
  }
`;

const FRAG_SRC = `
  precision mediump float;
  varying vec2 vUv;

  uniform sampler2D uBaseMap;
  uniform sampler2D uNormalMap;
  uniform float uWetness;
  uniform float uEnableWetness;
  uniform float uImpactBulge;

  void main() {
    vec4 base = texture2D(uBaseMap, vUv);
    if (base.a < 0.01) discard;

    vec3 col = base.rgb;

    // 厚塗微筆觸／畫布肌理（極輕微 ±1.8% 明暗調變，消融數位向量平滑感）
    vec4 grainSample = texture2D(uNormalMap, vUv * 2.8);
    float painterlyGrain = (grainSample.a - 0.5) * 0.036 * base.a;
    col += vec3(painterlyGrain, painterlyGrain * 0.92, painterlyGrain * 0.88);

    // 頂峰撞擊瞬間於下腹微凸處泛出柔和膨脹高光與 SSS 紅暈閃動
    if (uImpactBulge > 0.01) {
      vec2 bd = (vUv - vec2(0.50, 0.35)) * vec2(1.0, 0.85);
      float bMask = 1.0 - smoothstep(0.02, 0.18, length(bd));
      col += vec3(0.28, 0.10, 0.14) * bMask * uImpactBulge * base.a;
    }

    // 僅在中心陰部層 (uEnableWetness > 0.5) 依 vaginaState 疊加法線動態水光折射
    if (uEnableWetness > 0.5 && uWetness > 0.05) {
      vec2 d = (vUv - vec2(0.50, 0.55)) * vec2(1.0, 0.82);
      float zoneMask = 1.0 - smoothstep(0.06, 0.20, length(d));
      if (zoneMask > 0.01) {
        vec4 nSample = texture2D(uNormalMap, vUv * 4.5);
        vec3 n = normalize(vec3((nSample.rg * 2.0 - 1.0) * 0.85, max(0.2, nSample.b)));
        float heightVal = nSample.a;
        vec3 lightDir = normalize(vec3(-0.28, -0.52, 0.80));
        vec3 halfDir = normalize(lightDir + vec3(0.0, 0.0, 1.0));
        float spec = pow(max(dot(n, halfDir), 0.0), mix(24.0, 84.0, uWetness));
        float ridge = smoothstep(0.55, 0.86, heightVal);
        float wetGlow = spec * ridge * zoneMask * uWetness * 0.42;
        col += vec3(1.0, 0.96, 0.98) * wetGlow * base.a;
      }
    }

    gl_FragColor = vec4(clamp(col, 0.0, base.a), base.a);
  }
`;

const LAYER_CONFIGS = [
  {
    key: 'pelvis',
    selectors: ['#pelvis-base'],
    bones: new Set(['pubis_top', 'hip_L', 'hip_R', 'groin_L', 'groin_R']),
    wet: false
  },
  {
    key: 'thighL',
    selectors: ['#thigh-L'],
    bones: new Set(['hip_L', 'thigh_L', 'groin_L']),
    wet: false
  },
  {
    key: 'thighR',
    selectors: ['#thigh-R'],
    bones: new Set(['hip_R', 'thigh_R', 'groin_R']),
    wet: false
  },
  {
    key: 'vulva',
    selectors: ['#outer-fold-L', '#outer-fold-R', '#cleft-seam', '#perineum-detail', '#inner-structure', '#specular-layer'],
    bones: new Set(['groin_L', 'groin_R', 'outer_fold_L', 'outer_fold_R', 'inner_lip_L', 'inner_lip_R', 'top_node']),
    wet: true
  }
];

const ALL_LAYER_SELECTORS = LAYER_CONFIGS.flatMap((l) => l.selectors);

/**
 * 分層 SVG 烘焙貼圖 × WebGL 2D Grid Mesh 軟組織變形渲染器
 *
 * 將下半身拆為「骨盆鼠蹊 / 左大腿 / 右大腿 / 中心陰部」4 個獨立透明貼圖與獨立 2D Mesh：
 * - 大腿外展與撥弄時獨立滑動，徹底避免拉糊鼠蹊部與腹股溝夾縫。
 * - 平常 60fps 互動只更新 GPU Mesh 頂點，完全不重烤 SVG 或操作 SVG DOM 動畫。
 */
export class WebGLLowerMeshRenderer {
  constructor(canvas, physicsRig) {
    this.canvas = canvas;
    this.rig = physicsRig;
    this.gl = null;
    this.program = null;
    this.layerTextures = {};
    this.normalTexture = null;
    this.buffers = null;
    this.enabled = true;
    this.readyCount = 0;
    this._rafId = null;
    this._drag = null;
    this._lastStateKey = '';
    this._baking = false;
    this._lastBakeAt = 0;

    this.gridMesh = buildGridMesh(450, 280, 36, 24);
    this._initWebGL();
    this._bindInteractions();
  }

  isSupported() {
    return Boolean(this.gl && this.program);
  }

  _initWebGL() {
    if (!this.canvas) return;
    const gl = this.canvas.getContext('webgl', { alpha: true, antialias: true, premultipliedAlpha: true });
    if (!gl) return;
    this.gl = gl;

    const compile = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        console.error(gl.getShaderInfoLog(sh));
        return null;
      }
      return sh;
    };

    const vs = compile(gl.VERTEX_SHADER, VERT_SRC);
    const fs = compile(gl.FRAGMENT_SHADER, FRAG_SRC);
    if (!vs || !fs) return;

    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.error(gl.getProgramInfoLog(prog));
      return;
    }
    this.program = prog;
    gl.useProgram(prog);

    this.locs = {
      aPos: gl.getAttribLocation(prog, 'aPos'),
      aUv: gl.getAttribLocation(prog, 'aUv'),
      uViewport: gl.getUniformLocation(prog, 'uViewport'),
      uBaseMap: gl.getUniformLocation(prog, 'uBaseMap'),
      uNormalMap: gl.getUniformLocation(prog, 'uNormalMap'),
      uWetness: gl.getUniformLocation(prog, 'uWetness'),
      uEnableWetness: gl.getUniformLocation(prog, 'uEnableWetness'),
      uImpactBulge: gl.getUniformLocation(prog, 'uImpactBulge')
    };

    this.buffers = {
      pos: gl.createBuffer(),
      uv: gl.createBuffer(),
      idx: gl.createBuffer()
    };

    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers.uv);
    gl.bufferData(gl.ARRAY_BUFFER, this.gridMesh.uvs, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.buffers.idx);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this.gridMesh.indices, gl.STATIC_DRAW);

    // 建立 4 張分層透明佔位貼圖
    for (const layer of LAYER_CONFIGS) {
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));
      this.layerTextures[layer.key] = tex;
    }

    // 程序化黏膜法線圖
    const pack = createProceduralNormalPack(128);
    this.normalTexture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.normalTexture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, pack.mucosa.width, pack.mucosa.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pack.mucosa.data);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  _createCleanRestClone() {
    const lowerSvg = this.rig?.lowerSvg;
    const lowerRig = this.rig?.lowerRig;
    if (!lowerSvg) return null;

    const clone = lowerSvg.cloneNode(true);
    clone.style.visibility = 'visible';
    clone.removeAttribute('width');
    clone.removeAttribute('height');
    clone.setAttribute('width', '900');
    clone.setAttribute('height', '560');
    clone.querySelector('.rig-debug-group')?.remove();

    if (lowerRig) {
      for (const b of lowerRig.bindings) {
        if (!b.el?.id) continue;
        const target = clone.getElementById(b.el.id);
        if (target) target.setAttribute('d', serializeSvgPathCommands(b.restCmds));
      }
      for (const eb of lowerRig.ellipseBindings) {
        if (!eb.el?.id) continue;
        const target = clone.getElementById(eb.el.id);
        if (target) {
          target.setAttribute('cx', String(eb.restCx));
          target.setAttribute('cy', String(eb.restCy));
        }
      }
    }

    const globalDefs = document.getElementById('cel-shader-defs');
    if (globalDefs) {
      const localDefs = clone.querySelector('#lower-local-defs');
      const clonedDefs = globalDefs.cloneNode(true);
      if (localDefs) {
        localDefs.parentNode.insertBefore(clonedDefs, localDefs);
      } else {
        clone.insertBefore(clonedDefs, clone.firstChild);
      }
    }
    return clone;
  }

  _serializeLayerMarkup(baseClone, visibleSelectors, pal) {
    const layerClone = baseClone.cloneNode(true);
    for (const sel of ALL_LAYER_SELECTORS) {
      const el = layerClone.querySelector(sel);
      if (el) el.setAttribute('display', visibleSelectors.includes(sel) ? 'inline' : 'none');
    }
    let markup = new XMLSerializer().serializeToString(layerClone);
    return markup
      .replace(/var\(--cel-lineart\)/g, pal.lineart)
      .replace(/var\(--cel-shade-1\)/g, pal.shade1)
      .replace(/var\(--cel-shade-2\)/g, pal.shade2)
      .replace(/var\(--cel-sss-opacity\)/g, pal.sssOpacity.toFixed(3))
      .replace(/var\(--cel-specular-opacity\)/g, pal.specularOpacity.toFixed(3));
  }

  _bakeAllLayersToTextures() {
    if (this._baking || !this.gl || !this.rig?.lowerSvg) return;
    const baseClone = this._createCleanRestClone();
    if (!baseClone) return;

    this._baking = true;
    this._lastBakeAt = performance.now();

    const exc = clamp(this.rig.excitementLevel + this.rig.topNodePulse * 0.25, 0, 1);
    const pal = computeCelPalette(this.rig.baseSkinColor, exc, this.rig.labiaAppearance);

    const tasks = LAYER_CONFIGS.map((layer) => new Promise((resolve) => {
      const markup = this._serializeLayerMarkup(baseClone, layer.selectors, pal);
      const blob = new Blob([markup], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        try {
          const off = document.createElement('canvas');
          off.width = 900;
          off.height = 560;
          const ctx = off.getContext('2d');
          ctx.clearRect(0, 0, 900, 560);
          ctx.drawImage(img, 0, 0, 900, 560);

          const gl = this.gl;
          gl.bindTexture(gl.TEXTURE_2D, this.layerTextures[layer.key]);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, off);
        } finally {
          URL.revokeObjectURL(url);
          resolve();
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        resolve();
      };
      img.src = url;
    }));

    Promise.all(tasks).finally(() => {
      this.readyCount = LAYER_CONFIGS.length;
      this._baking = false;
    });
  }

  _getCurrentStateKey() {
    if (!this.rig) return '';
    return [
      this.rig.baseSkinColor,
      this.rig.excitementLevel.toFixed(2),
      this.rig.cavityProgress.toFixed(2),
      this.rig.labiaAppearance.toFixed(2),
      this.rig.vaginaState.toFixed(2)
    ].join('|');
  }

  _canvasToViewBox(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) * 450) / Math.max(1, rect.width),
      y: ((clientY - rect.top) * 280) / Math.max(1, rect.height)
    };
  }

  _bindInteractions() {
    if (!this.canvas || !this.rig?.lowerRig) return;
    const lowerRig = this.rig.lowerRig;

    this.canvas.addEventListener('pointerdown', (e) => {
      if (!this.enabled) return;
      const pt = this._canvasToViewBox(e.clientX, e.clientY);
      if (this.rig.interactionMode === 'toy') {
        this.canvas.setPointerCapture?.(e.pointerId);
        this.rig.setToyPointer(pt.x, pt.y, true);
        return;
      }
      const bone = lowerRig.findNearestMovableBone(pt.x, pt.y, 85);
      if (!bone) return;
      this.canvas.setPointerCapture?.(e.pointerId);
      this._drag = { boneId: bone.id, isDirectPull: bone.id === 'top_node', lastPt: pt };
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.enabled) return;
      const pt = this._canvasToViewBox(e.clientX, e.clientY);
      if (this.rig.interactionMode === 'toy') {
        if (this.rig.toyState.active) {
          this.rig.setToyPointer(pt.x, pt.y, true);
        }
        return;
      }
      if (!this._drag) return;
      const dx = pt.x - this._drag.lastPt.x;
      const dy = pt.y - this._drag.lastPt.y;
      this._drag.lastPt = pt;
      if (this._drag.isDirectPull) {
        lowerRig.pullBoneDirect(this._drag.boneId, pt.x, pt.y);
        this.rig.topNodePulse = clamp(this.rig.topNodePulse + 0.08, 0, 1);
      } else {
        lowerRig.applyImpulseToNearestBone(pt.x, pt.y, dx, dy, 95);
      }
      this.rig.emitFingerTouchSound?.(pt, dx, dy, this._drag.isDirectPull);
    });

    const end = () => {
      this._drag = null;
      if (this.rig.interactionMode === 'toy') {
        this.rig.setToyPointer(this.rig.toyState.pointerX, this.rig.toyState.pointerY, false);
      }
    };
    this.canvas.addEventListener('pointerup', end);
    this.canvas.addEventListener('pointercancel', end);
  }

  start() {
    if (!this.isSupported() || this._rafId !== null) return;
    this.enabled = true;
    this._lastStateKey = '';
    const loop = () => {
      if (!this.enabled) return;
      this.renderFrame();
      this._rafId = window.requestAnimationFrame(loop);
    };
    this._rafId = window.requestAnimationFrame(loop);
  }

  renderFrame() {
    if (!this.enabled || !this.gl || !this.rig) return;
    const gl = this.gl;

    const key = this._getCurrentStateKey();
    if (key !== this._lastStateKey && !this._baking && (performance.now() - this._lastBakeAt > 45 || this.readyCount === 0)) {
      this._lastStateKey = key;
      this._bakeAllLayersToTextures();
    }
    if (this.readyCount === 0) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(this.canvas.clientWidth * dpr));
    const h = Math.max(1, Math.round(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }

    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.program);
    gl.uniform2f(this.locs.uViewport, 450, 280);
    gl.uniform1f(this.locs.uWetness, clamp(this.rig.vaginaState / 4, 0, 1));
    gl.uniform1f(this.locs.uImpactBulge, this.rig.toyState?.impactBulge || 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.normalTexture);
    gl.uniform1i(this.locs.uNormalMap, 1);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers.uv);
    gl.enableVertexAttribArray(this.locs.aUv);
    gl.vertexAttribPointer(this.locs.aUv, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.buffers.idx);

    for (const layer of LAYER_CONFIGS) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.layerTextures[layer.key]);
      gl.uniform1i(this.locs.uBaseMap, 0);
      gl.uniform1f(this.locs.uEnableWetness, layer.wet ? 1.0 : 0.0);

      const deformedPos = deformMeshWithRig(this.gridMesh, this.rig.lowerRig, layer.bones);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers.pos);
      gl.bufferData(gl.ARRAY_BUFFER, deformedPos, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(this.locs.aPos);
      gl.vertexAttribPointer(this.locs.aPos, 2, gl.FLOAT, false, 0, 0);

      gl.drawElements(gl.TRIANGLES, this.gridMesh.indices.length, gl.UNSIGNED_SHORT, 0);
    }
  }

  destroy() {
    this.enabled = false;
    if (this._rafId !== null) {
      window.cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
  }
}
