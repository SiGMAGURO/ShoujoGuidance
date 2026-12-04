# 專案文件庫 (Documentation & AI Context)

本資料夾存放遊戲專案的**企劃書、世界觀設定、專有名詞表、資料結構規範、系統規格書與 AI 開發守則**。所有文件皆採用結構化 Markdown 格式撰寫，以便於開發者閱讀及 AI 輔助開發時快速檢索上下文。

## 目錄結構

| 檔案名稱 | 用途說明 | 狀態 |
| :--- | :--- | :--- |
| [00_ai_guidelines.md](./00_ai_guidelines.md) | **AI 開發指令集與協作規範**：定義 AI 的角色邊界、技術棧限制與資料保護守則 | 現行有效 |
| [01_game_proposal.md](./01_game_proposal.md) | **核心遊戲企劃書**：遊戲總綱、核心迴圈、手機直式 UI/UX 與資料驅動架構 | 已對齊純 JS 架構 |
| [02_world_lore.md](./02_world_lore.md) | **世界觀與背景設定**：箱庭世界背景、場景設定集、角色設定列表 | 待擴充 (模板) |
| [03_glossary.md](./03_glossary.md) | **名詞解釋與固定代碼表**：系統術語、6 大事件、12 部位與基礎代碼對照 | 現行有效 |
| [04_card_and_i18n_spec.md](./04_card_and_i18n_spec.md) | **資料結構與存檔規範**：角色／行動／道具／場景／RunSaveData（時光機與日誌）Schema | 現行有效 |
| [05_roadmap.md](./05_roadmap.md) | **開發進度規劃與追蹤表**：專案里程碑、待辦清單與進度日誌 | 持續更新中 |
| [06_vital_pulse_proposal.md](./06_vital_pulse_proposal.md) | **角色生理節律與體感引擎規格**：呼吸／心跳／體感 SVG 曲線與軟組織物理整合 | 已實作（附 lab 索引） |
| [07_vocab_and_template_spec.md](./07_vocab_and_template_spec.md) | **詞彙、外觀階級與定型文系統規格**：`targets.json`、`default_vocab_*.json`、`default_templates_*.json` 與去重衰減池 | 現行有效 |
| [08_progression_and_awareness_spec.md](./08_progression_and_awareness_spec.md) | **角色成長、心理防衛與事件權重規格**：象限推導、熟練度、異常察覺、處女膜、外出與 `lewd` 權重 | 現行有效 |
| [09_mystic_power_spec.md](./09_mystic_power_spec.md) | **神秘之力（神秘力量）核心系統規格**：介面動畫、干涉等級、商店／擺設／玩具道具、天賦與任務規劃 | 持續實作中 |
| [10_tutorial_spec.md](./10_tutorial_spec.md) | **新手教學系統與固定引導流程規格**：首次強制引導、不計存檔隔離、D1P1 固定配置與全步驟 Log 文案 | 規劃定稿中 |
| [action_level_audit.md](./action_level_audit.md) | **行動等級與部位權重審計清單**：13 類行動等級分級與繼承結構審計附錄 | 審計參考 |
