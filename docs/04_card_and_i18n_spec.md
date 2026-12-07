# 04. 資料結構與存檔規範 (`Data Schema & Save Format`)

> 本文件定義遊戲中 **角色 (`CharacterDef`)、單局存檔 (`RunSaveData`)、行動 (`ActionCardDef`)、道具 (`ItemCardDef`)、場景 (`SceneDef`) 與多語言 (`i18n`)** 的現行資料結構，完整型別以 [dist/types.js](../dist/types.js) 為準。

> [!IMPORTANT]
> **多語言文本規範（繁中優先）**：新增文本時優先填寫 `zh-TW`（或直接填字串），其他語言（`ja-JP`、`en-US`）預設留空字串 `""`；當非繁中欄位為空時，[dist/i18n.js](../dist/i18n.js) 會自動 Fallback 顯示 `zh-TW` 內容。

---

## 1. 角色檔 (`CharacterDef`) 與唯讀基礎架構

角色系統採用 **「唯讀基礎設定 (`initialStats`) ＋ 運行期差異 (`charDeltas`)」** 雙層架構：
* `data/characters/*.json` 載入時自動執行深層 `Object.freeze()`，嚴禁直接修改。
* 角色部位權重與敏感度改為依 `libido` 象限與 `usedActions` 熟練度即時推導（見 [08_progression_and_awareness_spec.md](./08_progression_and_awareness_spec.md)），不再於角色檔存放 `bodyParts` 或 `likedTopics`/`dislikedTopics`。

### 1.1 `CharacterInitialStats` 主要欄位

| 分類 | JSON Key | 型別 | 說明 |
| :--- | :--- | :--- | :--- |
| **外觀數據** | `age` / `heightCm` / `weightKg` | `number` | 年齡（換算 `ageStage: 0~3`）、身高、體重（換算 `bodyShapeZone` 9 宮格） |
| **外觀數據** | `skinTone` | `number` (`0~3`) | 膚色階段（`0` 白皙 ～ `3` 黝黑） |
| **外觀數據** | `hairColor` / `eyeColor` / `lipColor?` | `string` (Hex) | 角色色票與頭像 SVG 配色 |
| **外觀數據** | `hymen` | `number` (`0.0~1.0`) | 處女膜完整度（對應 `hymenStage: 4~0`） |
| **外觀數據** | `breastSize?` / `nippleAppearance?` / `labiaAppearance?` / `vaginaState?` | `number` | 外觀階段整數（詳見 [07_vocab_and_template_spec.md](./07_vocab_and_template_spec.md)） |
| **特質象限** | `personality` / `lifestyle?` / `libido?` | `[number, number]` | 各軸範圍 `-1.0 ~ +1.0`；搭配 `traitSeed` 推導事件權重與性格表現 |
| **行動與道具** | `usedActions` | `UsedActionTuple[]` | `[actionId, count, exp?, lastDay?, lastPhase?]` 五元組，記錄次數與熟練度狀態 |
| **行動與道具** | `ownedItems` | `[itemId, count][]` | 角色擁有的服飾／道具數量 |
| **行動與道具** | `equippedCostumes?` / `outfits?` | `EquippedCostumes` / `OutfitPreset[]` | 當前穿著（`top`/`bottom`/`bra`/`panties`）與時段預設套裝 |
| **等級與防衛** | `actionLevel` / `actionExp?` | `number` | 行動等級（`1~99`）與當前熟練度 |
| **等級與防衛** | `dominanceLevel` / `awareness?` | `number` | 干涉難度（`1~99`）與異常察覺度（`0~100`） |

---

## 2. 單局存檔 (`RunSaveData`)、精簡日誌與 7 天時光機

* **類 Git 差異紀錄與階段起點存檔**：
  * 階段內的數值變動先暫存於 `stagedDiffs`，僅在推進新階段並決定好機率計畫（`nextPhasePlan`）後才打包為 `GitPhaseCommit` 寫入 `commits` 並執行存檔。
  * 系統自動保留最近 **7 天內**（`MAX_REWIND_DAYS = 7`）的 Commit 節點，支援透過「⏳ 時光機」還原至任一歷史階段起點（連同 `charDeltas`、`sceneWhitelistDeltas` 與 `logsSnapshot`）。
* **精簡 Tuple 日誌（`logs`, `MAX_RUN_LOGS = 50`）**：
  * 為了節省 `localStorage` 空間並支援跨語系即時渲染，日誌僅存結構化 Tuple（`['p', day, phase, movePairs]`、`['m', sid]`、`['b', charId]`、`['h', sid, hsId]`、`['o', charId, partId, actionId, sceneId, hsId, stepIdx]`、`['e', ...]`、`['a', ...]`、`['d', itemId, remTrig?, remPhases?]`、`['i', charId]`、`['f', charId, actionId, ratePct]`、`['t', i18nKey, params?]`），上限保留最新 **50** 條。
  * **嚴禁將已解析之純文字字串直接寫入 `run.logs`**（禁止新增 `['l', '', text]`；`'l'` 僅保留供舊存檔相容讀取）。所有新增日誌一律只存 ID 或 i18n 鍵值，於 `resolveLogText()` 渲染時動態組裝。
* **神秘之力狀態（不受時光機回溯）**：
  * `mysticLevel`、`mysticPoints`、`mysticUnlockedTalentIds`、`mysticTasks`、`mysticItems` 直接寫入 `RunSaveData` 並即時保存，不納入 `stagedDiffs` / `commits`。

---

## 3. 行動定義 (`ActionCardDef`, [actions.json](../data/actions/actions.json))

行動採 **`parentActions` 繼承樹**組織（型別名稱保留 `ActionCardDef` 相容，介面與企劃統一稱為「行動」）：

| 欄位 | 型別 | 說明 |
| :--- | :--- | :--- |
| `id` | `string` | 行動唯一 ID（如 `act_daily_sleep`、`act_lewd_clit_rub`、`act_mystic_slow_insert`） |
| `name` / `description` | `LocalizedString` | 顯示名稱與說明 |
| `actionType` | `'daily' \| 'lewd' \| 'mystic'` | 行動大類（日常／色色／神秘力量） |
| `level` | `number` | 需求行動等級（須 `action.level <= 角色.actionLevel` 才可抽選與執行） |
| `spawnWeight?` | `number` | 基礎抽選權重（預設 `1.0`；設 `0` 可隔離為專屬覆蓋行動） |
| `parentActions?` | `string[]` | 父行動 ID 陣列（`['root']` 表示可由階段起點直接抽取） |
| `keywords?` | `string[]` | 行為與事件關鍵字（如 `sleep`、`lewd`、`observe_action`、`insert_action`、`hymen`） |
| `conditions?` | `VocabCondition[]` | 觸發條件列表（如 `hymenStage >= 1`、`costumeState`、`sourceForce`） |
| `itemWhitelist?` | `string[]` | 允許搭配或觸發的道具／玩具 ID 白名單 |
| `bodyParts?` | `Record<string, [number, number]>` | 各部位 `[weightLv, sensLv]`，用於部位抽選與經驗計算 |
| `costumeChanges?` | `Partial<Record<CostumeSlot, 'wear' \| 'strip'>>` | 執行後自動穿／脫指定槽位衣物 |
| `templates?` | `[string, number][]` | 關聯定型文 ID 與權重 |
| `unlockCondition` | `UnlockCondition` | 解鎖條件（`default` / `achievement` / `event` / `day`） |

---

## 4. 道具定義 (`ItemCardDef`, [items.json](../data/items/items.json))

支援三類道具（`itemType: 'costume' | 'decor' | 'toy'`，介面與企劃統一稱為「道具」）：

* **服飾類 (`costume`)**：
  * `equipSlot`: `'top' | 'bottom' | 'bra' | 'panties'`
  * `garmentStyle`: `'button_front' | 'ribbon_tie' | 'pullover' | 'elastic_waist' | 'zipper' | 'back_clasp' | 'front_clasp'`（交由詞庫動態組合穿脫動詞 `$item_wear` / `$item_strip`）
* **玩具類 (`toy`)**：
  * `rodSize?` (`1~5`): 棒狀尺寸等級，影響體感 SVG 撐開幅度與處女膜受損比例；預設 `3`
  * `stimulationWeight?`: 刺激強度加成，影響體感快感累積速率
* **擺設／商店道具 (`decor` / `mysticItems`)**：
  * `price?` / `rarity?`: 商店售價與稀有度（`0~3`）
  * `scope?`: `'hotspot' | 'scene'`（作用於單一熱區或整個場景）
  * `allowedHotspotTypes?`: 允許放置的熱區類型
  * `triggerCount?` / `durationPhases?`: 觸發次數或持續階段數
  * `traitDelta?` / `expDeltaFlat?` / `expDeltaPct?` / `awarenessDeltaFlat?` / `awarenessDeltaPct?`: 施加於角色的特質／經驗／察覺修正
  * `actionList?`: `[actionId, weight][]`（擺設專屬覆蓋行動）

---

## 5. 場景檔 (`SceneDef`) 與多語言 (`i18n`)

* **場景 (`SceneDef`)**：包含 `connectedScenes`（連通場景 ID）、`characterWhitelist`（支援指定角色與 `phases: [1..6]` 分時段白名單）、`hotspots`（`[0~100%, 0~100%]` 座標、`targetTypes` 熱區類型與 `eventLevels` 各事件等級）。
* **多語言字典 (`data/i18n/<lang>.json`)**：支援 `zh-TW`、`ja-JP`、`en-US` 動態切換與 `{param}` 參數插值；詞彙與定型文則獨立存放於 `data/vocab/default_vocab_<lang>.json` 與 `default_templates_<lang>.json`。
