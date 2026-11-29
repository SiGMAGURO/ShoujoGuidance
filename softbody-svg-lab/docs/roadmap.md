# Softbody SVG Lab 開發進度規劃 (Roadmap)

本目錄專注於 `softbody-svg-lab/` 的日系寫實動漫軟組織物理研發，採 **「SVG 幾何與骨骼原型 → WebGL 2D Mesh ＋ 法線貼圖 Shader」** 混合架構演進，與主遊戲 `SWH01` 隔離迭代。
* 遊戲部位數值與參考圖命名對照：[character_presets_spec.md](file:///home/centon/文件/SWH01/softbody-svg-lab/docs/character_presets_spec.md)

---

## 里程碑總覽

### M1：獨立實驗室骨架與核心引擎（已完成）
- [x] 建立 `softbody-svg-lab/` 獨立目錄結構與 `index.html` 測試面板
- [x] 實作 `shaders/cel_shader_defs.svg` 與 `shaders/cel_palette.js`（`lilToon` HSL 線稿、三階光影、SSS 紅暈）
- [x] 建立 `assets/upper_body.svg`、`assets/lower_body.svg` 與 `assets/morph_states.js` 標準拓撲骨架
- [x] 實作 `engine/path_morpher.js` 與 `engine/physics_rig.js`（60fps 彈簧質點、牽引上限、大腿外展牽連、開口插值傳導）
- [x] 更新 `.agent/skills/somatic-art-authoring/SKILL.md`

### M2：視覺回饋初檢與靜態幾何打磨（已完成）
- [x] 啟動本地渲染與截圖檢視初版畫面（`upper_rest`、`lower_rest`、`lower_active`）
- [x] 修正 `cel_palette.js` 線稿飽和度與明度上限，消除螢光橘紅感，轉為日系溫暖棕紅線稿
- [x] 修正 `upper_body.svg`：加入雙峰上緣融線遮罩（`<mask>`）與水滴微垂曲線
- [x] 修正 `lower_body.svg`：移除大腿頂端硬接縫、補齊外唇陰影 `<clipPath>` 裁切，並修正 `physics_rig.js` 開口水光高光外推對齊（`1.05x`）
- [x] 驗證不同 `excitementLevel`（`0.25` vs `0.85`）與大腿外展／開口擴張層級牽連效果

### M3：動態物理手感與極限狀態測試
- [ ] 驗證雙峰揉捏的體積守恆外鼓與阻尼回彈自然度（$k=0.18, damping=0.82$）
- [ ] 驗證乳頭 `35px` 最大拉伸時基底錨點與貝茲曲率是否平滑不斷裂
- [ ] 驗證大腿外展 $42^\circ$ 與 `progress = 1.0` 同時疊加時，外唇（45%+30%）與內唇（20%+60%）有無穿幫或破圖
- [ ] 於 `index.html` 補上角色預設 Preset 快速切換按鈕，並加入**連續平滑外觀滑桿**（`breastSize: 0.0~4.0`、`nippleAppearance: -1.0~3.0`、`labiaAppearance: 0.0~3.0`、`vaginaState: 0.0~4.0`，透過多關鍵狀態分段插值實現平滑過渡；待參考圖整理完成後實作）

### M4：SVG 解剖結構打磨與參考基準對齊（已完成）
- [x] 導入 `perfect-freehand` 核心演算法（`engine/freehand_stroke.js`）與漸層融線、`lilToon` Rim Light 邊緣光
- [x] 整合主遊戲 `dist/vitalPulse.js` 經驗：乳頭超界主動包覆、受壓／拉扯動態線條顯隱
- [x] 對齊 `references/vagina/` 參考圖重構下半身解剖：粉紅前庭內壁、陰道口下移至下 1/3、外深內粉漸層、水滴半露陰蒂與純蒙皮包皮連動
- [x] 強化細部幾何：陰道口緣肉瓣與前壁隆起、細化尿道口、小陰唇微皺褶、外展張力紋與斷續碎亮點濕潤渲染

### M5：WebGL 2D Mesh + 法線貼圖 Shader 混合渲染升級（原型已完成，待瀏覽器視覺微調）
- [x] **Step 1：程序化法線／高度／粗糙度貼圖生成器**（`shaders/normal_maps.js`，零外部 PNG 依賴：產生皮膚細紋、花瓣微褶與黏膜凹凸圖）
- [x] **Step 2：2D 三角網格剖分與 UV 映射器**（`engine/mesh_builder.js`，將 `morph_states.js` 等錨點路徑與 `SvgSkinningRig` 變形頂點轉為帶 UV 的 2D Mesh）
- [x] **Step 3：WebGL 渲染器與 GLSL Shader**（`engine/webgl_renderer.js`，移植 `cel_palette.js` 動態膚色/SSS/外深內粉 + 法線打光 + `vaginaState` 粗糙度與菲涅耳濕潤高光）
- [x] **Step 4：雙模式整合**（於 `index.html` 支援 WebGL 2D Mesh 與 SVG Fallback 即時切換；可於瀏覽器開啟 `softbody-svg-lab/index.html` 實測 60fps 法線水光效果）

### M6：與 SWH01 主遊戲對接
- [ ] 確認視覺與物理達標後，將統一對外介面（`mount` / `setStyleParams` / `destroy`）封裝對接至 `dist/vitalPulse.js` 與 `dist/somaticEngine.js`（保留 SVG 為 Fallback）
