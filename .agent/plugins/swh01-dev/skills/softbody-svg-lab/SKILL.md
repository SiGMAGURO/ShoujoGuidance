---
name: softbody-svg-lab
description: >-
  Standard workflow for developing and debugging softbody-svg-lab: shader & palette tuning,
  SvgSkinningRig bone/spring parameters, WebGL 2D mesh & SVG fallback verification, and
  local preview with Chrome DevTools.
---

# Softbody SVG Lab 開發與除錯流程

本技能規範 `softbody-svg-lab/` 的開發、參數調校與瀏覽器視覺驗證標準流程。

## 核心檔案架構

- **測試面板入口**：`softbody-svg-lab/index.html`（支援 WebGL 2D Mesh 與 SVG Fallback 雙模式切換）
- **蒙皮與物理引擎**：
  - `softbody-svg-lab/engine/skinning_rig.js`（`SvgSkinningRig`：高斯距離權重場、`boneDefs`、`springs`、`deformSelectors`）
  - `softbody-svg-lab/engine/physics_rig.js`（60fps 彈簧質點、牽引上限、外展與開口插值）
  - `softbody-svg-lab/engine/mesh_builder.js`（2D 三角網格剖分與 UV 映射）
  - `softbody-svg-lab/engine/webgl_renderer.js`（GLSL Shader、法線打光、濕潤高光）
  - `softbody-svg-lab/engine/path_morpher.js`、`softbody-svg-lab/engine/freehand_stroke.js`
- **著色與貼圖**：
  - `softbody-svg-lab/shaders/cel_palette.js`（HSL 線稿、三階光影、SSS 紅暈）
  - `softbody-svg-lab/shaders/cel_shader_defs.svg`
  - `softbody-svg-lab/shaders/normal_maps.js`（程序化法線／高度／粗糙度貼圖）
- **規格與進度**：
  - `softbody-svg-lab/docs/character_presets_spec.md`
  - `softbody-svg-lab/docs/roadmap.md`

## 1. Shader 與色彩調校規範

1. 修改 `shaders/cel_palette.js` 或 `shaders/cel_shader_defs.svg` 時，保持日系溫暖棕紅線稿（避免高飽和螢光橘紅）。
2. 修改 `shaders/normal_maps.js` 或 `engine/webgl_renderer.js` GLSL 時，確認：
   - Vertex / Fragment shader 編譯無 WebGL Console error。
   - `vaginaState` 與 `excitementLevel` 驅動的粗糙度與菲涅耳（Fresnel）濕潤高光在 WebGL 與 SVG Fallback 下表現一致。

## 2. Skinning Rig 與物理參數調校

調整 `engine/skinning_rig.js` 與 `engine/physics_rig.js` 時：
- 預設關鍵參數基準：`springK = 0.18`、`damping = 0.82`、`maxOffset = 48`（依部位覆寫，例如乳頭最大拉伸 `35px`）。
- 修改骨骼 `radius` 或 `deformSelectors` 後，檢查邊緣權重（`sum < 1` 保留底層固定點）是否造成撕裂或破圖。
- 測試極限疊加狀態（例如大腿外展 `42°` 與 `progress = 1.0` 同時開啟），確認外唇、內唇與陰道口緣無穿幫。

## 3. 本地預覽與 Chrome DevTools 驗證流程

1. **啟動靜態伺服器**：於專案根目錄執行 `./tools/npmw.sh run serve`（背景執行，埠號 `8080`）。
2. **開啟目標頁面**：透過 `browser` subagent 或 Chrome DevTools MCP 開啟 `http://localhost:8080/softbody-svg-lab/`。
3. **驗證清單**：
   - 檢查 Console 無 `Error`、`Uncaught` 或 WebGL shader compile failure。
   - 切換 **WebGL 2D Mesh** 與 **SVG Fallback** 模式，確認兩者渲染正常且無破圖。
   - 測試不同 `excitementLevel`、Preset 與極限滑桿狀態，並截圖確認視覺品質。
4. **執行靜態檢查**：修改完成後確認 `./tools/npmw.sh run check:all` 通過。
