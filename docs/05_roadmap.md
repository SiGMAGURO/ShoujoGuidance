# 05. 開發進度規劃與追蹤表 (Development Roadmap & Tracker)

> **文件用途**：本檔案為專案的核心進度中樞，用於**規劃開發順序、檢視當前狀態、新增功能需求、以及標記已完成項目**。

## 狀態標記說明
* `[x]` **已完成 (Done)**：功能或文件已實作並確認無誤。
* `[/]` **進行中 (In Progress)**：當前正在開發或討論的項目。
* `[ ]` **待開發 (To Do)**：已排入計畫但尚未動工的項目。
* `[?]` **待確認 (Pending Decision)**：需由開發者補充設定或確認方向後才能動工。

---

## 當前開發焦點 (Current Focus)
* **目前階段**：`神秘力量道具／世界地圖／角色成長與行動樹系統已成型，持續打磨玩法與內容`
* **已完成的近期核心系統 (`[x]`)**：
  * [x] **純 JS + JSDoc 單一來源架構**：移除 `src/*.ts`，以 [dist/*.js](../dist/) 作為瀏覽器執行與 `tsc --noEmit` 檢查的單一來源，並以 `./tools/npmw.sh` 進行資料驗證與 31 項單元測試。
  * [x] **詞彙與定型文分離系統**：`targets.json`、`default_vocab_<lang>.json`、`default_templates_<lang>.json`、四詞性條件篩選、複合句組合與 Session 去重權重衰減池。
  * [x] **6 大事件與世界地圖系統**：以 `sleep`/`meal`/`wash`/`outing`/`social`/`lewd` 取代舊話題，實作力導向防重疊世界地圖（[dist/mapLayout.js](../dist/mapLayout.js)）、階段移動路徑與相機跟隨動畫、左上角角色定位抽屜與本階段未接觸角色點頭 `!` 提醒。
  * [x] **角色成長、心理防衛與事件過濾**：熟練度升級曲線、異常察覺觸發與未干涉衰減、`lewdness` 非線性縮放與自由繼承事件權重門檻（`passesInheritedEventWeightGate`）、著衣完整度外出倍率。
  * [x] **神秘之力（第一波骨架＋商店／擺設）**：收合／展開動畫（無按鈕禁用鎖定）、干涉等級與點數、確定性 7 格商店、熱區擺設與玩具道具（`rodSize`／`stimulationWeight`）。
  * [x] **生理節律與軟組織體感引擎**：[dist/vitalPulse.js](../dist/vitalPulse.js) + [dist/somaticEngine.js](../dist/somaticEngine.js) 段落式慣性體感引擎，以及獨立的 `softbody-svg-lab/` 軟組織向量物理與日系動漫渲染實驗室。

---

## 階段性開發進度表 (Milestones)

### Milestone 0：企劃、規範與資料結構設計 (Specs & Docs)
- [x] 建立 `docs/` 專屬文件庫與索引 ([README.md](./README.md))
- [x] 制定 AI 協作規範與資料保護守則 ([00_ai_guidelines.md](./00_ai_guidelines.md))
- [x] 撰寫核心遊戲企劃、世界觀與術語表 ([01_game_proposal.md](./01_game_proposal.md), [02_world_lore.md](./02_world_lore.md), [03_glossary.md](./03_glossary.md))
- [x] 制定行動、道具、場景、角色與存檔規範 ([04_card_and_i18n_spec.md](./04_card_and_i18n_spec.md))
- [x] 制定詞彙與定型文系統、成長與察覺、神秘之力規格書 ([07_vocab_and_template_spec.md](./07_vocab_and_template_spec.md), [08_progression_and_awareness_spec.md](./08_progression_and_awareness_spec.md), [09_mystic_power_spec.md](./09_mystic_power_spec.md))

### Milestone 1：專案基礎建設與核心底層 (Project Setup & Core Infrastructure)
- [x] **1.1 靜態網頁開發環境建置**：純 JS + JSDoc（`dist/`）、手機直式自適應框架與像素羊皮紙 CSS（[styles/main.css](../styles/main.css)）、資料驗證與單元測試（`tools/validate-data.mjs`, `tests/core.test.mjs`）。
- [x] **1.2 多語言系統 (`I18nManager`)**：動態切換、繁中 Fallback、`targets.json` 與語系分檔詞庫／定型文。
  - [ ] 實作非中文語系（`ja-JP`、`en-US`）詞庫與定型文之文法助詞省略及複合句連接詞規則（目前引擎僅針對中文實作）。
- [x] **1.3 資料載入與視覺化編輯器**：內建 `manifest.json` 載入、本地 JSON 匯入匯出、整合式「圖鑑與資料編輯器」（[dist/editor.js](../dist/editor.js)）。
- [x] **1.4 存檔與 7 天時光機系統 (`StorageManager`)**：全域存檔（Meta Save）、3 槽位單局存檔（Run Save）、精簡 Tuple 日誌（`MAX_RUN_LOGS = 50`）與類 Git Diff 7 天時光機回溯。

### Milestone 2：主選單與外圍系統 UI (Title Screen & Meta UI)
- [x] R-18 年齡確認遮罩、SVG 動態六時之輪主選單、三語快速切換。
- [x] 開啟新箱庭（擴充包勾選）、讀寫存檔管理、圖鑑與可視化編輯器、成就列表、系統設定（語言、字型、文字速度、Web Audio 音量）。

### Milestone 3：箱庭核心迴圈與世界地圖系統
- [x] **3.1 箱庭主畫面與三等分抽屜佈局**：場景視口、點擊角色展開三等分角色頁面（`#sandbox-char-panel`）、逐字打字機日誌區、底部控制面板。
- [x] **3.2 6 階段時間軸與跨日結算**：6 時段自動巡迴規劃、跨日結算、背景單步自動穿衣。
- [x] **3.3 世界地圖與角色定位**：力導向防重疊佈局（`mapLayout.js`）、路徑動畫與相機跟隨、左上角角色定位抽屜、未接觸角色點頭 `!` 提醒。

### Milestone 4：行動樹、干涉系統與生理體感
- [x] **4.1 行動繼承樹與道具白名單**：`parentActions` 繼承樹、Lv1~Lv99 分級、6 大事件權重過濾、處女膜磨損與破處門檻。
- [x] **4.2 干涉結算與異常察覺**：主動卡牌干涉、熟練度累積與升級、異常察覺檢定與干涉難度提升、未干涉衰減。
- [x] **4.3 生理呼吸燈與體感引擎**：呼吸／心跳／體感三模式 SVG、段落式強力慣性引擎（`somaticEngine.js`）、玩具尺寸與刺激權重連動。
- [/] **4.4 神秘之力頁面**：
  - [x] 介面開關動畫（無鎖定打斷）、干涉等級與點數、確定性商店、熱區擺設與玩具道具。
  - [ ] 天賦樹節點清單與效果加成實作。
  - [ ] 每日／每週任務觸發計數器與獎勵結算實作。

### Milestone 5：視覺動效、實驗室整合與部署優化
- [x] **5.1 輕量音效模組**：8-bit 點擊、確認、階段切換、成就與體感專用音效（[dist/audio.js](../dist/audio.js)）。
- [/] **5.2 視覺與實驗室整合**：
  - [/] `softbody-svg-lab/` 軟組織向量物理實驗室與主遊戲整合。
- [ ] **5.3 部署與測試**：GitHub Pages 自動部署流程（`.github/workflows/deploy.yml`）與實機直式觸控調校。

---

## 待補充／新增需求池 (Backlog)
* [x] **天賦與任務系統完整接入**：補齊神秘之力天賦效果與任務計數器（見 [09_mystic_power_spec.md](./09_mystic_power_spec.md)）。
* [ ] **重洗角色設定道具**：清除或重置特定角色的變動紀錄，使其還原至唯讀 `initialStats`。
* [ ] **服裝自主穿脫對一般玩家條件式開放**：目前開發者選項可直接穿脫，待特定遊戲環節完成後條件式開放一般玩家操作。
* [ ] **非中文語系（`ja-JP`、`en-US`）詞庫文法引擎**：補齊日文助詞與英文冠詞／連接詞組句規則。
* [x] **高察覺背德經驗加成**：當異常察覺度 `> 50%` 時，溢出 `50%` 的比率作為該次成功干涉的行動經驗加成（例如 `75%` 察覺度時獲得 `+25%` 經驗，即使該次干涉後觸發難度提升亦照常計算）。
* [x] **同場目擊連鎖反應**：當角色在場內進行色色行動或高潮時，同場其他角色依象限連續乘算連動察覺度、熟練度與下階段動量，強化多人箱庭互動。
* [x] **近期關注部位（10 筆滑動視窗）**：依最近 10 次觀察／互動部位判定（複數觀察時每階段首眼計 `2` 筆、其餘計 `1` 筆），單一部位達 `>= 4` 次且領先第 2 名 `>= 2` 次時設為焦點部位（低於 `2` 次或被新焦點取代時更新）；命中該部位的行動熟練度 `+25%`、干涉成功率 `+10%`。

---

## 進度更新日誌 (Progress Log)
* **2026-11-27 (介面微調、事件權重平衡與文件整併)**：
  * 新增本階段未接觸角色（未觀察／未行動／未干涉）於場景卡片、左上角定位按鈕、展開抽屜與地圖節點左上角之點頭 `!` 提醒（零額外存檔）。
  * 解除神秘力量與箱庭地圖切換動畫期間的按鈕禁用鎖定，支援動畫中即時切換；將日誌保留上限 `MAX_RUN_LOGS` 由 `15` 提升至 `50`。
  * 調整 `deriveEventWeightsFromQuadrants` 的 `lewdness` 為 `2.8` 次方縮放並微調深夜係數，使情慾中立角色深夜 `lewd` 固定為 `0.5`、純潔↔淫亂中立疊滿敏感與夜貓仍 `<= 0.7`。
  * 重整 `docs/08_progression_and_awareness_spec.md` 與 `docs/README.md`，並同步翻新本進度表。
* **2026-11-22 ~ 2026-11-26 (神秘之力商店／擺設、行動樹重構、成長與察覺、物理實驗室)**：
  * 實作神秘之力介面骨架、干涉等級／點數、確定性 7 格商店、熱區擺設、玩具道具（`rodSize`、`stimulationWeight`）與 `itemWhitelist`。
  * 重構行動繼承樹、熟練度經驗公式、異常察覺觸發與未干涉衰減、自由繼承事件權重過濾、處女膜漸進磨損與破處門檻、著衣完整度外出倍率。
  * 拆出獨立 `dist/vitalPulse.js` 與 `dist/somaticEngine.js`，並建立 `softbody-svg-lab/` 軟組織向量物理與渲染實驗室；補齊 `./tools/npmw.sh`、`validate-data.mjs` 與 31 項單元測試。
* **2026-11-21 (話題系統重構為 6 大事件與世界地圖動畫、三等分角色抽屜)**：
  * 以 `sleep`/`meal`/`wash`/`outing`/`social`/`lewd` 取代 `topic_0~7`，實作力導向地圖佈局（`mapLayout.js`）與移動路徑動畫；重構三等分角色抽屜與服裝彈窗。
* **2026-11-18 (詞彙與定型文分離、外觀階級重建、去重衰減池、全女性神秘力量架構、純 JS+JSDoc)**：
  * 確立全女性角色與「神秘力量」干涉架構，移除 `src/*.ts` 轉為純 `dist/*.js` + JSDoc；拆分 `targets.json`、`default_vocab.json`、`default_templates.json`，建立 `vitalPulse` 呼吸燈與生理節律體感初版。
* **2026-11-17 (初始建置與 M1~M4 初版骨架)**：
  * 建立 `docs/` 文件庫、三語字典、主選單、6 階段箱庭迴圈、7 天類 Git 時光機與基礎卡牌干涉原型。
