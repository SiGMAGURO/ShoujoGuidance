# 詞彙、外觀狀態與定型文組合系統規格 (`07_vocab_and_template_spec.md`)

> 本文件定義遊戲新版**外觀狀態階級 (`int`)**、**目標專有名詞 (`targets.json`)**、**條件式詞彙庫 (`default_vocab.json`)**、**獨立定型文庫 (`default_templates.json`)**、**編輯器操作流程**以及**不重複詞彙權重衰減紀錄機制**。

---

## 1. 角色外觀數據與年齡區段（取代原部位形容詞陣列）

1. **移除 `bodyParts[x][3]` 部位形容詞陣列**：
   * 角色 `bodyParts` 恢復為 3 元組：`[部位ID, 權重, 敏感度]`。
   * 部位外觀與狀態的文字描述全面改由「詞彙庫的條件篩選」與「外觀整數階段」動態組合。
2. **新增外觀數據（皆為 `int` 階段／類型）**：
   * **乳房尺寸 (`breastSize`, `0~4`)**：`0: 平坦`、`1: 偏小`、`2: 適中`、`3: 豐滿`、`4: 巨乳`
   * **乳頭外觀 (`nippleAppearance`, `-1~3`)**：`-1: 陷沒乳頭`、`0: 粉嫩小巧`、`1: 飽滿紅潤`、`2: 挺立敏銳`、`3: 深色肥大`
   * **陰唇外觀 (`labiaAppearance`, `0~3`)**：`0: 一線天`、`1: 緊緻微露`、`2: 柔嫩外翻`、`3: 飽滿深色`
   * **小穴狀態 (`vaginaState`, `0~4`)**：`0: 乾燥`、`1: 溼潤`、`2: 流水`、`3: 氾濫`、`4: 噴濺`
3. **年齡區段 (`ageStage`, `0~3`)**：
   * 依角色 `age` 換算為 4 個整數區段：`0: 年幼 (<14歲)`、`1: 青澀 (14~17歲)`、`2: 妙齡 (18~24歲)`、`3: 成熟 (25歲以上)`。
4. **編輯器呈現**：上述外觀數據與年齡區段於角色編輯器皆比照處女膜欄位，以**階段標籤下拉選單＋當前階段說明**呈現。

---

## 2. 目標專有名詞檔案 (`data/vocab/targets.json`)

所有詞彙的「目標列表」統一來自 `targets.json`，於編輯器中以**可折疊選單**分類為**部位 (`bodyparts`)** 與 **行為／狀態 (`actions`)**（支援多選）：

* **部位 (`bodyparts`)**：
  * 既有 12 部位：`bodypart_0`（頭髮）、`bodypart_1`（頸部）、`bodypart_2`（口腔）、`bodypart_3`（胸部）、`bodypart_4`（乳頭）、`bodypart_5`（腰部）、`bodypart_6`（臀部）、`bodypart_7`（小穴／陰道）、`bodypart_8`（陰莖）、`bodypart_9`（肛門）、`bodypart_10`（大腿）、`bodypart_11`（足部）
  * 擴充部位與生理外觀目標：`abdomen`（腹部）、`skin`（肌膚）、`breast_size`（乳房尺寸）、`nipple_appearance`（乳頭外觀）、`labia_appearance`（陰唇外觀）、`vagina_state`（小穴狀態）、`hymen`（處女膜）
* **行為與表現 (`actions`)**：
  * `personality_emotion`（角色性格）、`observe_action`（觀察）、`masturbation_insert`（自慰-侵入式）、`masturbation_rub`（自慰-撫摸式）、`oral_action`（口交）、`insert_action`（插入）

---

## 3. 詞彙檔案結構 (`data/vocab/default_vocab.json`)

詞彙與定型文正式分離，詞彙結構包含 4 個可折疊子類型（無須建立內部 id）：
* `noun`（名詞）
* `adjective`（形容詞）
* `verb`（動詞）
* `adverb`（副詞）

每筆詞彙條目格式如下：
```json
{
  "text": "纖細",
  "conditions": [
    { "field": "ageStage", "op": "<=", "value": 1 },
    { "field": "breastSize", "op": "<=", "value": 2 }
  ],
  "targets": ["abdomen", "bodypart_5", "bodypart_10", "bodypart_11", "bodypart_1"]
}
```

### 條件列表規則
* **可用條件欄位**：僅開放狀態與階段型欄位（`ageStage`、`breastSize`、`nippleAppearance`、`labiaAppearance`、`vaginaState`、`hymenStage`、`gender`），**不開放**年齡數字、身高體重等自由輸入數值或字串。
* **比較運算符**：支援 `=`、`<=`、`>=`。
* **多條件邏輯**：同一詞彙擁有多筆條件時，採用 **AND（「和」）** 判斷，必須全部成立才可被抽中。

---

## 4. 定型文檔案結構 (`data/vocab/default_templates.json`)

獨立儲存觀察與行為定型文（統一存放於 `templates` 陣列中），所有詞彙插值標籤皆綁定 `targets.json` 的**穩定 ID**（即使日後修改目標的中文顯示名稱也不會影響定型文解析）：

1. **數據插值 (`{data:...}`)**：
   * `{data:charName}`（角色名稱）、`{data:age}`（年齡）、`{data:skinTone}`（膚色）
   * `{data:topItem}`（道具-上衣）、`{data:pantiesItem}`（道具-內褲）、`{data:toyItem}`（道具-玩具）
   * `{data:stripMethod}`（道具脫下方式）、`{data:useMethod}`（道具使用方式）
2. **詞彙插值 (`{pos:targetId}`)**：
   * `{noun:<targetId>}`（名詞）、`{adj:<targetId>}`（形容詞）、`{verb:<targetId>}`（動詞）、`{adv:<targetId>}`（副詞）
   * 動態指定部位：`{noun:$target}`、`{adj:$target}`（會自動帶入當前行動鎖定的部位 `targetBodyPart`）
   * （解析器仍保留 `{名詞(...)}`、`{數據(...)}` 與 `{char.*}` 的向後相容 fallback）
3. **類型與關鍵字（「全部包含」＋最多 +2 倒序組合規則）**：
   * **類型 (`type`)**：每條定型文必須屬於 `observe`（觀察）或 `behavior`（行為）；「觀察」與「行為」不再放入 `keywords`。
   * **關鍵字 (`keywords`)**：存放 `targets.json` 中的穩定目標 ID（如 `bodypart_7`、`skin`、`breast_size`、`masturbation_insert`）。定型文句尾不加「。」；最終輸出組裝完畢後才於整段末端補上「。」。
   * **篩選與組合演算法 (`renderCompositeTemplate`)**：
     1. 僅篩選同 `type` 且其 `keywords` **全部被包含**於本次行動關鍵字集合的定型文。
     2. 從包含最多標籤數（$k_{\max}$）的候選中**必定擇 1**（`定型文_0`）。
     3. 若行動類型為 **`observe`**：
        * 有 `0.4` 機率從剩餘候選中抽中組合 +1（`定型文_1`，排除與 `定型文_0` 相同標籤數者）。
        * 若已觸發 +1，再以 `0.2` 機率抽中組合 +1（`定型文_2`，排除 `定型文_1` 與跟 `定型文_0` 同標籤數者）。
        * 最終倒序組裝為 `定型文_2，定型文_1，定型文_0` 並於末端加上 `。`。
     4. 若行動類型為 **`behavior`**：
        * 組合只會尋找 **`observe`** 類型的觀察定型文（不會同時出現兩種行為）。
        * 第一次觀察抽選（`0.4` 機率）**不排除**任何相同標籤數的觀察定型文，直接從符合的觀察候選中擇 1（`觀察_1`）。
        * 若成功進入第二次觀察抽選（`0.2` 機率），此時才排除 `觀察_1` 與跟 `觀察_1` 相同標籤數的觀察定型文，擇 1（`觀察_2`）。
        * 若僅抽中 `觀察_1`，組裝為 `觀察_1，行為`；若抽中 `觀察_2`，`觀察_1` 有各半機率 (`0.5`) 置於兩者之間（`觀察_2，觀察_1，行為`）或置於最後面（`觀察_2，行為，觀察_1`），末端加上 `。`。

### 參考與範例對照（句尾不加 `。`）
1. **觀察 (`observe`, `["skin"]`)**：`{data:charName}的{data:topItem}被神秘力量{data:stripMethod}後，露出了{data:skinTone}的肌膚`
2. **行為 (`behavior`, `[]`)**：`神秘力量的手指沿著{data:charName}{adj:$target}的{noun:$target}邊緣畫圈`
3. **觀察 (`observe`, `["bodypart_7", "labia_appearance", "vagina_state"]`)**：`{data:charName}的{data:pantiesItem}被{data:stripMethod}，{data:age}歲、{noun:labia_appearance}的{noun:bodypart_7}看起來{adj:bodypart_7}且{adj:vagina_state}`
4. **行為 (`behavior`, `["masturbation_insert"]`)**：`{data:charName}{adv:personality_emotion}地將{data:toyItem}放入{adj:bodypart_7}的{noun:bodypart_7}，{adv:masturbation_insert}地{data:useMethod}`
5. **行為 (`behavior`, `["insert_action"]`)**：`神秘力量的{noun:bodypart_8}已經迫不及待地抵在{data:charName}{adj:bodypart_7}且{adj:vagina_state}的{noun:bodypart_7}入口，準備貫通她這{adj:hymen}的{noun:hymen}`

---

## 5. 不重複詞彙紀錄檔（Session 權重衰減池）

* 系統在遊戲執行期間於記憶體維護一份臨時紀錄表（**不保存於存檔，退出即刪除**），結構為 `Map<string, number>`（詞彙字串 → 當前抽樣權重）。
* **更新與衰減流程**：
  1. **每次生成新文本時**：先遍歷紀錄表，將每個字串的權重 **`+ 0.2`**；若新權重 **`>= 1`**，即從紀錄表移除（恢復為預設權重 `1.0`）。
  2. **抽樣詞彙時**：從所有符合條件與目標的候選詞彙中，查詢該字串是否在紀錄表內；有則使用紀錄表中的浮點權重，無則權重為 `1.0`，再依加權隨機抽選。
  3. **文本輸出時**：將本次實際選中輸出的詞彙字串寫入紀錄表並給予權重 **`0.01`**（若已存在於紀錄表則重設為 **`0.01`**），藉此大幅降低連續重複用詞的機械感。

---

## 6. 階段定型文快取原則（重複點擊穩定性）

為了避免玩家在同一個階段與同一個角色狀態下，連續點擊同一物件或按鈕時出現「看小說 → 看書本」等語句跳動與無意義消耗權重，系統採用 **Opt-in（選擇性啟用）的階段狀態快取**：

* **介面**：透過 [main.js](file:///home/centon/文件/SWH01/dist/main.js) 的 `getOrCachePhaseText(cacheKey, builder)` 與 `getPhaseTextCacheVersion(run, charId)` 控制；**有傳入 `cacheKey` 才快取，不傳則每次重新抽選**。
* **需要快取的情境**（同一階段、角色狀態未變前應保持一致）：
  1. 點擊場景內的角色卡輸出當前話題行為（`stage_char`）。
  2. 點擊角色觀察頁面中的身體部位按鈕（`observe_part`）。
  3. 未來新增的「純讀取／重複觀察」型互動（如重複檢視同一場景道具細節）。
* **不需要快取的情境**（每次觸發都應即時重新抽選並套用權重衰減）：
  1. 玩家主動執行干涉行動（`executeCardIntervention`）的行動敘述。
  2. 階段推進或隨機事件觸發的新動態敘述。
* **快取失效時機**：推進至下一階段（`day`／`phase` 變更）、時光機回溯、重開箱庭，或該階段發生新的狀態變更（`stagedDiffs.length` 變化）時，快取鍵值自動更新或清空。


