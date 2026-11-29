---
name: somatic-art-authoring
description: SWH01 獨立軟組織向量物理與日系寫實動漫渲染實驗室（softbody-svg-lab/）的開發規範、動態著色公式、拓撲結構與物理牽連規則，以及整合回主遊戲（dist/vitalPulse.js + dist/somaticEngine.js）的契約。
---

# SWH01 日系寫實動漫軟組織物理與體感美術指南 (Somatic Art Authoring)

## 1. Role & Engineering Constraints (核心執行規範)
- **目標：** `softbody-svg-lab/` 為獨立的 2D 軟組織物理與日系寫實動漫渲染（Semi-Realistic Anime / Painterly CG）實驗模組，採 **「SVG 向量幾何／骨骼資料層 ＋ WebGL 2D Mesh ＋ 法線貼圖 Shader」** 混合架構研發，未來將無縫整合至主遊戲引擎。
- **零外部生圖與路徑依賴：** 嚴禁呼叫任何外部點陣生圖 API。幾何形狀與骨骼權重由 SVG 貝茲曲線與 JS 引擎生成；微觀皮膚／黏膜法線貼圖（Normal Map）與高度／粗糙度遮罩須透過離屏 Canvas 程序化生成或內嵌小尺寸 DataURI，確保單模組可攜且不依賴外部 HTTP 貼圖路徑。
- **低 Token 輸出原則：** 嚴禁在對話視窗中直接傾印超過 50 行的原始 `<path d="...">` 座標或長段 GLSL 字串；所有資產與著色器修改一律直接讀寫 `softbody-svg-lab/assets/`、`softbody-svg-lab/shaders/` 與 `softbody-svg-lab/engine/`。
- **圖層遮擋與剪裁優先原則（Anti-Opacity-Hack）：** 禁止用調整 `opacity` 的方式將立體器官（如內唇、空腔、突起）變透明隱形；必須透過**繪製順序／深度緩衝（Z-Order）、動態剪裁視窗（`<clipPath>` 或 WebGL Stencil/Alpha Clip）與幾何擠壓位移**來完成自然遮蓋與顯露。僅「濕潤水光光澤」與「受拉平淡出的折線」可使用透明度或材質參數控制。
- **三階段標準製作順序（嚴格遵守）：**
  1. **優先對齊部位參考基準**：製作或重構任何部位時，**必須優先讀取** `softbody-svg-lab/references/vagina/` 或 `softbody-svg-lab/references/breast/` 的分類參考圖作為外觀與階段基準（依檔名情境自動過濾手部、道具等干擾物）。
  2. **圖形調整、肌肉／剪裁拆分與 2D 網格化**：配合 `references/anatomy_base.svg`、`pose-animator` 骨骼蒙皮與 `svg-path-morph` 等錨點插值進行拓撲拆分、剪裁遮罩與 2.5D 視差綁定，並將變形後的向量輪廓離散剖分為帶 UV 座標的 2D 三角網格（保留 SVG DOM 作為 Fallback 與無頭驗證）。
  3. **最後再執行 WebGL 法線與寫實動漫渲染**：幾何與網格拓撲定案後，才套用第 2 節的日系寫實動漫著色與法線貼圖打光（軟邊體積漸層、弱化 AO 線、SSS 冷暖對比、Normal Map 微皺褶凹凸、以及隨 `vaginaState` 變化的粗糙度與菲涅耳濕潤水光）並截圖驗收。
- **參考技術棧：**
  - 著色邏輯參考 `lilxyzw/lilToon` 的多段體積光影、明暗交界飽和度偏移（SSS 模擬）、環境反射光與高光混合公式。
  - 蒙皮牽連參考 `yemount/pose-animator` 的隱藏骨骼錨點與頂點權重分配（Vertex Weight Skinning）。
  - 路徑擴張參考 `Minibrams/svg-path-morph` 的等錨點連續線性插值。
  - 混合渲染：SVG 輪廓三角剖分生成 2D Mesh + WebGL Fragment Shader 讀取法線／高度／粗糙度貼圖即時計算光影與水光。

### 目錄分工 (`softbody-svg-lab/`)
| 檔案 | 職責 |
| :--- | :--- |
| `softbody-svg-lab/index.html` | 實驗測試主畫面與互動控制面板（支援 WebGL 2D Mesh 與 SVG Fallback 切換） |
| `softbody-svg-lab/shaders/cel_shader_defs.svg` | SVG 備援與資料參考用的日系寫實動漫漸層與濾鏡定義庫 |
| `softbody-svg-lab/shaders/cel_palette.js` | `lilToon` HSL 動態配色與 `excitementLevel` / `labiaAppearance` 運算（同時供 SVG 與 WebGL Uniform 使用） |
| `softbody-svg-lab/shaders/normal_maps.js` | *(規劃中)* 程序化離屏 Canvas 法線／高度／粗糙度貼圖生成器（皮膚毛孔、花瓣微褶、黏膜凹凸） |
| `softbody-svg-lab/assets/upper_body.svg` | 上半身軟組織與雙峰／突起分層結構（幾何基準與 SVG Fallback） |
| `softbody-svg-lab/assets/lower_body.svg` | 下半身大腿與中心開口多層遮罩結構（幾何基準與 SVG Fallback） |
| `softbody-svg-lab/assets/morph_states.js` | 各部位固定錨點骨架與 `State_0` / `State_1` 基準定義 |
| `softbody-svg-lab/engine/physics_rig.js` | 彈簧質點系統與層級權重牽連（Cascading Skinning）引擎 |
| `softbody-svg-lab/engine/path_morpher.js` | 貝茲曲線控制點即時運算與等錨點插值模組 |
| `softbody-svg-lab/engine/mesh_builder.js` | *(規劃中)* 將變形後貝茲輪廓離散取樣並三角剖分為帶 UV 的 2D Mesh |
| `softbody-svg-lab/engine/webgl_renderer.js` | *(規劃中)* WebGL 2D Mesh 渲染器與法線／SSS／濕潤高光 GLSL Shader |
| `softbody-svg-lab/references/anatomy_base.svg` | 下半身空間比例與拓撲參考底稿 |
| `softbody-svg-lab/references/{breast,vagina}/` | 依「`情境動作_數值代號`」命名的畫風參考圖（參考目標部位變形與質感，**自動過濾情境中的手部、陰莖或道具**） |
| `softbody-svg-lab/docs/character_presets_spec.md` | 主遊戲部位數值定義與參考圖命名對照規範 |
| `softbody-svg-lab/docs/roadmap.md` | 實驗室進度規劃與里程碑追蹤文檔 |

---

## 2. Visual & Semi-Realistic Anime Rendering Standards (動態公式化日系寫實動漫渲染規範)
所有 SVG 圖層必須引用 `shaders/cel_shader_defs.svg` 中的定義，並透過 `shaders/cel_palette.js` 依據 `baseSkinColor`（預設 `#FFE8DF`）、`excitementLevel`（`0.0 ~ 1.0`）與 `labiaAppearance`（`0.0 ~ 3.0`）動態計算套用：

1. **幾何簡化與體積導向（Anti-Realism Rules）：**
   - 刪除所有醫學解剖式的細碎毛孔、放射狀短線與平行雙重折線，保持日系動漫的乾淨通透感。
   - 外輪廓與肢體交界必須使用控制柄拉長的平滑 `Cubic Bézier` 曲線，靠**軟邊體積漸層**而非大量線條來表現圓潤肉感（Plumpness）。
2. **弱化融線與凹陷閉塞線（Soft AO Lineart & Painterly Edge）：**
   - **禁止使用純黑（`#000000`）與均勻硬外框。** 採日系厚塗 CG（Painterly Impasto）原則：**消融外部輪廓線**，大面積肢體與外唇靠明暗交界與邊緣反光塑形；線稿顏色由 `baseSkinColor` 進行 HSL 轉換（色相 `-8°`、飽和度 `28%~62%`、明度 `36%~52%`）並降低外部不透明度（`0.15~0.30`）。
   - **僅保留凹陷閉塞線（AO Line）：** 只在最深折疊交界（乳溝、大腿根部夾縫、中心開口縫隙）使用 `engine/freehand_stroke.js` 與 `url(#lineart-fade-grad)` 呈現低對比、兩端收尖的軟筆觸。
   - **動態拉扯淡出（萃取自 `dist/vitalPulse.js` 實戰經驗）：** 沒有受壓或折疊處不應出現硬線；當乳房被往上拉平、或外唇隨大腿外展與開口擴張被拉平時，線條不透明度需隨張力動態淡出（例如外唇從 `0.86` 降至 `0.36`）；乳頭拉伸超過乳房邊界時，需將部分牽引力傳導給乳房本體主動包覆。
3. **厚塗體積漸層、次表面散射與冷暖對比（Painterly Volume, SSS & Brush Grain）：**
   - **厚塗筆觸堆疊高光（取代單一平塗漸層）：** 使用多段柔邊漸層搭配高羽化（`stdDeviation: 4 ~ 8.5`）在恥骨丘、大腿正面與軟組織枕墊疊加局部受光團塊，表現油畫般的圓潤肉感（Plumpness）。
   - **交界血色峰值（Terminator SSS）：** 在受光面與陰影交界處疊加較寬、高飽和度的暖桃紅／珊瑚橘過渡帶（`S: 54%~90%`），模擬皮下微血管透光與活體血肉溫度。
   - **暗部冷調與環境反射光（Cool Deep Shade & Bounce Light）：** 二階深陰影色相向冷紫紅／玫瑰灰偏移（`H -20°`），並在雙峰下緣、大腿內側暗部邊緣補上暖膚色環境反射光，防止暗部死板。
   - **微畫布筆觸肌理（Painterly Grain）：** 在 WebGL Fragment Shader 中疊加極微弱（`±1.8%`）的寬筆觸肌理與局部濕潤高光，消融向量平塗感。
4. **雙層濕潤高光與法線微褶（Dual-Layer Wet Specular & Normal Lighting）：**
   - 在 SVG 模式中於 `#specular-layer` 以 `mix-blend-mode: screen` 疊加**底層柔光暈（Soft Bloom）＋ 頂層斷續碎亮點（Crisp Specular）**。
   - 在 WebGL 2D Mesh 模式中，透過 Fragment Shader 讀取法線／粗糙度貼圖，依 `vaginaState`（`0 ~ 4`）動態降低表面粗糙度（Roughness）並提高菲涅耳反射，使高光自動順應法線微皺褶的凸面破碎閃爍，取代生硬手畫白線。
5. **進階參考權限：** 若需實作更複雜的 Rim Light 或 MatCap 環境反射效果，可查閱 `https://github.com/lilxyzw/lilToon` 官方文件公式進行轉譯。

---

## 3. Anatomical Topology & Layer Hierarchy (部位拓撲與圖層結構)
所有部位必須嚴格按照由底至頂的渲染順序建立 `<g>` 語意群組，且變形路徑必須維持對稱且錨點數量固定：

### A. 上半身軟組織模組 (`assets/upper_body.svg`)
- `<g id="torso-base">`：胸廓與鎖骨基礎底層（固定錨點基準）。
- `<g id="breast-L">` / `<g id="breast-R">`：
  - 外輪廓 `<path id="breast-outline-L">`：由 10 個平滑控制點組成的閉合貝茲路徑。
  - 連動陰影 `<path id="breast-shadow-L">`：綁定 `<clipPath id="clip-breast-L">`，權重為外輪廓位移的 `65%`。
- `<g id="areola-L">` / `<g id="areola-R">`：淡桃粉色柔邊漸層圓盤，位置隨乳房中心質點偏移。
- `<g id="nipple-L">` / `<g id="nipple-R">`：由「基底 2 個固定於乳暈的錨點 + 頂端 3 個可牽引錨點」組成。

### B. 下半身與開口模組 (`assets/lower_body.svg`)
- **空間比例與拓撲底稿引用：** 參考 `softbody-svg-lab/references/anatomy_base.svg` 的大腿內側、恥骨丘、外層輪廓、中層內唇、頂端突起與中心開口的相對空間位置（嚴格剔除所有寫實細碎紋理與指示線），重構為圓潤平滑的日系寫實動漫貝茲曲線。
- `<g id="pelvis-base">`：下腹部與恥骨丘圓潤底層（含動態紅暈漸層層）。
- `<g id="thigh-L">` / `<g id="thigh-R">`：獨立可外展旋轉的左右大腿群組，旋轉支點設於髖關節外側上方。
- `<g id="outer-fold-L">` / `<g id="outer-fold-R">`：包裹中心區域的圓潤軟組織外唇路徑。
- `<g id="inner-structure">`：包含 `<g id="top-node">`（頂端突起節點）與 `<path id="inner-lip-L">` / `<path id="inner-lip-R">`（內側雙唇路徑）。
- `<g id="central-cavity">`（三明治遮罩開口結構）：
  - 底層：深紫紅色（`#6E2430`）內部深度與褶皺漸層層。
  - 中層遮罩：`<clipPath id="cavity-clip">`，由 `<path id="cavity-opening">` 動態驅動。
  - 頂層高光：沿著開口邊緣分布的動態水光高光帶。

---

## 4. Physics & Cascading Rigging Rules (2.5D 立體視差、分層阻尼與肌肉牽連規範)
在 `engine/physics_rig.js` 與 `engine/skinning_rig.js` 中以 60fps `requestAnimationFrame` 實作：

0. **2.5D 立體視差與分層阻尼原則（Camera-Perspective Depth & Layered Damping）：**
   - 雖然畫面為 2D SVG，變形時必須將器官視為具備 $Z$ 軸突出高度的立體結構：
     - **深度視差（Z-Parallax）**：每個骨骼與高光層依其離相機距離賦予深度值 `z`（底層骨架 `0.0~0.3`、軟組織主體 `0.6~0.85`、突出尖端與水光 `1.0~1.25`）。同樣的施力下，越靠近相機的部位相對偏移越大，呈現立體透視與法線滑動感。
     - **分層慣性阻尼**：深層肌肉剛性高、回彈快；中層脂肪質量大、阻尼高且具餘震；尖端突起具滯後跟隨（Secondary Motion）與高頻 Q 彈回震。

1. **軟組織推擠與重力回彈（揉捏胸部）：** 拖曳 `#breast-*` 時對半徑 $R$ 內控制點施加排斥與切線摩擦力，鄰近控制點體積守恆外鼓；放開透過阻尼彈簧公式（$k=0.18, damping=0.82$）回彈。
2. **局部頂點牽引（拉扯突起與局部揉動）：** 拖曳 `#nipple-*` 時基底錨點不動、頂端錨點隨游標拉伸（上限 `maxStretch = 35px`），放開產生高頻 Q 彈震盪；拖曳/按壓 `#top-node` 產生局部揉動並提升紅暈與水光亮度。
3. **肢體外展與層級權重傳導（撥開大腿）：** 拖曳 `#thigh-L` / `#thigh-R` 向外旋轉（$0^\circ \sim 42^\circ$）時，外層輪廓 `#outer-fold-*` 自動向外移動大腿位移量的 `45%`，中層內唇 `#inner-lip-*` 向外微張 `20%`。
4. **多狀態路徑插值與由內而外擴張：** 依據 `progress (0.0 ~ 1.0)` 插值 `State_0`（閉合細縫）與 `State_1`（最大擴張）更新 `#cavity-opening` 與 `<clipPath id="cavity-clip">`，並將 `60%` 外推位移傳導給中層內唇、`30%` 傳導給外層輪廓，同步推移水光高光。

---

## 5. 視覺回饋與主遊戲整合契約
- **視覺回饋測試**：執行 `npm run serve` 並開啟 `http://localhost:8080/softbody-svg-lab/index.html` 進行渲染截圖與互動檢查。
- **未來對接主遊戲契約**：當實驗室美術與物理表現達標後，將 `softbody-svg-lab/` 的渲染器與主遊戲 `dist/vitalPulse.js` / `dist/somaticEngine.js` 對接，映射參數如下：
  - `baseSkinColor` ← `telemetry.skinTone`
  - `excitementLevel` ← `telemetry.arousal / 10`
  - `cavityProgress` ← 依 `telemetry.somaticMode` 與 `rodSize` / `activeForce` 驅動插值進度
