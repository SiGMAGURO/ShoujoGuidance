# 08 · 角色成長、心理防衛與事件權重規格書

> 本文件彙整遊戲中與角色數值推導、熟練度成長、異常察覺防衛、事件權重過濾、處女膜結算及 UI 呈現相關的定義與公式。  
> 主要實作位置：[dist/dataLoader.js](../dist/dataLoader.js)、[dist/main.js](../dist/main.js)、[dist/types.js](../dist/types.js)、[dist/editor.js](../dist/editor.js)、[styles/main.css](../styles/main.css)。

## 目錄
1. [核心數值與特質象限推導](#1-核心數值與特質象限推導)
2. [行動成長與異常察覺系統](#2-行動成長與異常察覺系統)
3. [行動抽取、事件權重與條件隔離](#3-行動抽取事件權重與條件隔離)
4. [處女膜磨損與破處門檻](#4-處女膜磨損與破處門檻)
5. [UI 呈現與通知規範](#5-ui-呈現與通知規範)

---

## 1. 核心數值與特質象限推導

### 1.1 核心數值總覽

| 數值名稱 | 欄位 Key | 範圍 | 性質 | 核心作用 |
| :--- | :--- | :---: | :---: | :--- |
| **行動等級** | `actionLevel` | `1 ~ 99` | 存檔可變動 | 決定角色可抽取與執行的行動卡等級上限（`card.level <= actionLevel`）。 |
| **行動熟練度** | `actionExp` | `0 ~ 上限-1` | 存檔可變動 | 執行具部位權重的行動累積；滿額自動升 1 級並結轉溢出值。 |
| **干涉難度** | `dominanceLevel` | `1 ~ 99` | 存檔可變動 | 角色的心理防衛／抗拒強度。 |
| **異常察覺度** | `awareness` | `0 ~ 100` | 存檔可變動 | 角色對神秘力量介入的察覺程度；達 `50` 以上時有機率觸發干涉難度提升。 |
| **心理接受度** | `acceptance` | `-100 ~ 100` | 即時衍生（唯讀） | 影響異常察覺觸發時干涉難度提升幅度，以及未干涉時的察覺衰減速度。 |
| **察覺倍率** | `awarenessRate` | `0.25 ~ 2.5` | 即時衍生（唯讀） | 依角色特質與體質推導之察覺敏感倍率（供察覺累積系統乘算）。 |

### 1.2 共通象限變數定義

角色建立或正規化時，由 `deriveAcceptanceAndRateFromQuadrants` 與 `deriveCharacterStatsFromQuadrants`（[dist/dataLoader.js](../dist/dataLoader.js)）依以下變數進行推導：

* **性格象限**：`[px, py] = personality`（`px`: 弱氣 `-1` ~ 強氣 `+1`；`py`: 掩飾 `-1` ~ 坦率 `+1`）
* **作息象限**：`sleepy = clamp(-lifestyle[0], 0, 1)`、`nightOwl = clamp(lifestyle[0], 0, 1)`
* **情慾象限**：`lewdness = (libido[0] + 1) / 2`、`sensitivity = (libido[1] + 1) / 2`
* **年齡與處女膜**：`age = clamp(st.age, 8, 28)`、`ageBonus = age >= 18 ? 1 : 0`、`expBonus = hymen < 0.8 ? 1 : 0`

### 1.3 心理接受度與察覺倍率

* **心理接受度（`acceptance`）**：
  $$\text{acceptance} = \text{clamp}\bigl(\text{round}(-40 + \text{lewdness} \times 115 + py \times 16 - \max(0, px) \times (1 - \text{lewdness}) \times 14),\ -100,\ 100\bigr)$$
* **察覺倍率（`awarenessRate`）**：
  $$\text{awarenessRate} = \text{clamp}\bigl(1.0 + px \times 0.25 - py \times 0.25 + (\text{sensitivity} - 0.5) \times 0.5 + (\text{age} \ge 18 ? 0.15 : -0.1) - \text{lewdness} \times 0.15 - \text{sleepy} \times 0.45,\ 0.25,\ 2.5\bigr)$$

### 1.4 初始等級與預設值

* **初始行動等級（`1 ~ 5`）**：
  $$\text{actionLevel} = \text{clamp}\bigl(\text{round}(1 + \text{lewdness} \times 2.5 + \text{ageBonus} \times 0.6 + \text{expBonus} \times 0.8),\ 1,\ 5\bigr)$$
* **初始干涉難度（`1 ~ 99`）**：
  $$\text{ageBaseDom} = 1.2 + 10.8 \times e^{-0.26(\text{age} - 8)}$$
  $$\text{dominanceLevel} = \text{clamp}\bigl(\text{round}(\text{ageBaseDom} + px \times 1.5 - py \times 1.0 + (0.5 - \text{lewdness}) \times 1.2),\ 1,\ 99\bigr)$$
* **初始 `actionExp` / `awareness`**：皆為 `0`。

---

## 2. 行動成長與異常察覺系統

### 2.1 行動熟練度與行動等級成長

#### 升級所需熟練度上限（`getActionLevelMaxExp`）
$$\text{NeedEXP}(L) = \text{round}\bigl(10 + 14 \times (L - 1)^{0.65}\bigr)$$

| 當前等級 | 升級所需熟練度 | 備註 |
| :---: | :---: | :--- |
| **Lv1 → Lv2** | **10** | 確保首日（6 階段）透過觀察與基礎行動即可穩定升 1 級 |
| **Lv2 → Lv3** | **24** | — |
| **Lv3 → Lv4** | **32** | — |
| **Lv10 → Lv11** | **68** | — |
| **Lv20 → Lv21** | **105** | — |
| **Lv60 → Lv61** | **208** | 對應 `act_mystic_slow_insert`（穴口磨蹭）解鎖門檻 |

#### 單次行動經驗計算（`computeActionExpGain`）
1. **僅計算部位權重（不計敏感度）**：加總行動 `bodyParts` 中各部位二元組 `[weightLv, sensLv]` 的第 1 欄 `weightLv`（$\sum w_p$）。
   * 無部位（`{}`）或純敏感反射性行動（如高潮／射精，`weightLv = 0`）獲得經驗固定為 `0`。
2. **行動等級倍率**：
   $$\text{baseExp} = \text{round}\left(\left(\sum_{p \in \text{bodyParts}} w_p\right) \times \bigl(1 + 0.08 \times (\text{card.level} - 1)\bigr)\right)$$
3. **首次執行加倍（× 10）**：若角色 `usedActions` 尚未紀錄過該行動卡（`isFirstTime === true`），本次獲得經驗為 `baseExp * 10`。

### 2.2 異常察覺度、干涉成功率與互斥規則

#### 四者等級關聯與抽取門檻
* **角色自主行動**：僅能抽取並執行 `card.level <= actionLevel` 的行動卡。
* **玩家主動干涉**：抽取手牌與每日干涉任務皆忽略角色 `actionLevel`，改以玩家神秘力量等級限制 **`card.level <= mysticLevel`**（開發者模式除外），允許強迫角色執行高於自身 `actionLevel` 的行動。

#### 相對關鍵字偏向 `bias`（`computeInterveneKeywordBias`）
依行動卡 `keywords` 命中的**事件關鍵字**（`EVENT_IDS` 六項當前階段權重，對比該角色六項平均）與**部位關鍵字**（`BODY_PART_IDS` 排除 `penis` 後 11 項權重，對比該角色 11 項平均），取各命中比值 $w / \bar{w}$ 的平均：
$$\text{bias} = \text{clamp}\bigl(\text{avgRatio} - 1,\ -1,\ +1\bigr)$$
* 未命中任何事件或部位關鍵字時 `bias = 0`。

#### 干涉成功率與失敗結算（`computeInterveneSuccessRate`）
手牌每張卡顯示預估成功率：
$$\text{diff} = \text{mysticLevel} - \text{dominanceLevel}$$
$$\text{baseRate} = \text{clamp}\bigl(0.50 + (\text{diff} \ge 0 ? \text{diff} \times 0.10 : \text{diff} \times 0.15),\ 0,\ 1\bigr)$$
$$\text{modifier} = \text{bias} \times 0.25$$
$$\text{finalRate} = \text{clamp}\bigl(\text{baseRate} + \text{modifier},\ 0.05,\ 1.0\bigr)$$
* **檢定失敗（非開發者模式）**：不執行行動、不影響 `awareness`、不觸發察覺檢定、鎖定本階段干涉（右側改為時間推進），但保留未觀察之 `nextActionId` 供左側按鈕繼續觀察。

#### 干涉成功察覺度增幅（`computeInterveneAwarenessGain`）
僅在干涉成功時套用，並於 `checkAndApplyAwarenessTrigger` 檢定前結算：
$$\text{lvPart} = \begin{cases} 12 \times \max\bigl(0,\ 1 - (\text{charLv} - \text{cardLv}) \times 0.15\bigr) & \text{if } \text{charLv} \ge \text{cardLv} \\ 12 + (\text{cardLv} - \text{charLv}) \times 4.5 & \text{if } \text{charLv} < \text{cardLv} \end{cases}$$
$$\text{adjusted} = \begin{cases} \text{lvPart} + (-\text{bias}) \times 14 & \text{if } \text{bias} < 0 \\ \text{lvPart} \times (1 - \text{bias} \times 0.5) & \text{if } \text{bias} > 0 \end{cases}$$
$$\text{awGain} = \max\bigl(0,\ \text{round}(\text{adjusted} \times \text{awarenessRate})\bigr)$$

#### 觀察自主與玩家干涉互斥規則（非開發者模式）
* **先觀察自主行動**：消耗本階段對該角色的干涉機會，右側「干涉行動」按鈕轉為「下一階段」。
* **先進行玩家干涉**：
  * **成功**：覆寫本階段自主行動（`st.nextActionId` 改為干涉繼承鏈，跑完後左側轉為「箱庭地圖」），右側按鈕轉為「下一階段」。
  * **失敗**：僅消耗本階段干涉機會（右側轉為「下一階段」），未觀察的自主行動仍可於左側繼續觀察。

#### 觸發檢定（`rollAwarenessTrigger`）
玩家執行干涉行動（`isIntervene === true`）後，透過 `checkAndApplyAwarenessTrigger` 進行檢定：
* **前置門檻**：`awareness < 50` 時不會觸發；`awareness >= 50` 時（觸發難度升級後 `awareness` 降至 `50`），令 $t = \frac{\text{awareness} - 50}{50}$：
  $$\text{triggerChance} = \text{awareness} \ge 100 \ ? \ 100\% : 0.05 + 0.95 \times t^{1.8} \quad (5\% \sim 100\%)$$
* **行動等級變動**：異常察覺**不再**提升行動等級（`actionLevelDelta` 固定為 `0`）。
* **干涉難度提升（`dominanceLevelDelta`: `1 ~ +10`）**：任何心理接受度（`-100 ~ 100`）觸發時至少提升 `+1`，心理接受度越低、高幅度提升權重越高：
  $$v = \text{clamp}\left(\frac{100 - \text{acceptance}}{200},\ 0,\ 1\right), \quad \lambda = 3.5 \times (1 - 0.82v)$$
  對增幅 $d = 1 + i\ (i \in [0, 9])$ 以 $e^{-\lambda i}$ 加權抽樣並累加至 `dominanceLevel`（上限 `99`）。

#### 未干涉衰減（`computeAwarenessDecay`）
階段推進時，若該階段未對該角色進行干涉：
* 基礎衰減量：$\text{baseDecay} = 1 + 9 \times \frac{\text{acceptance} + 100}{200}$（`1 ~ 10`）。
* 依連續未干涉階段數 `unintervenedStreak` 指數加權衰減：
  $$\text{delta} = \max\bigl(1,\ \text{round}(\text{baseDecay} \times 1.3^{\text{streak} - 1})\bigr)$$

---

## 3. 行動抽取、事件權重與條件隔離

### 3.1 階段行動抽取與結算時機
* **階段轉換僅抽取、不立即執行**：進入新階段時，`assignCharactersForPhase` 只抽取該階段待執行行動存入 `nextActionId`，並將 `currentActionId` 設為 `'root'`。
* **玩家點擊觸發結算**：
  * 角色頁面點擊部位觀察（`observeBodyPart`）。
  * 場景中選取角色後，點擊底部「觀察行動」按鈕（`advanceSelectedCharacterAction`）或主動進行卡牌干涉（`executeActionForCharacter`）。
* **嚴格行動篩選（`pickActionForCharacterContext`）**：只從 `card.level <= actionLevel` 且權重 `> 0` 的候選行動中抽選，不使用越級或零權重保底；若無可用行動則停止抽取（回傳空字串）。

### 3.2 色色（`lewd`）事件權重與自由繼承機率過濾

由 `deriveEventWeightsFromQuadrants`、`passesInheritedEventWeightGate`（[dist/dataLoader.js](../dist/dataLoader.js)）與 `pickNextInheritedAction`（[dist/main.js](../dist/main.js)）實作：

1. **非線性 `lewdness` 縮放**：
   $$\text{lewdness}_{\text{event}} = \left(\text{clamp}\left(\frac{\text{libido}[0] + 1}{2},\ 0,\ 1\right)\right)^{2.8}$$
   * **設計目標**：
     * 情慾體質完全中立（`libido = [0, 0]`）且無作息加減時，深夜（第 6 時段）色色權重為 **`0.5`**。
     * 純潔 ↔ 淫亂中立（`libido[0] = 0`）即使疊滿敏感（`libido[1] = +1`）與夜貓（`lifestyle[0] = +1`），深夜權重仍壓在 **`0.7` 以內**。
     * 極度淫亂（`libido[0] = +1`）維持 `1.0` 不受壓抑，深夜上限為 `4.9`。
2. **深夜（第 6 時段）色色權重公式**：
   $$\text{lewd}[5] = \text{round}_1\bigl(\text{lewdness}_{\text{event}} \times (2.6 + \text{sensitivity} \times 1.7 + \text{nightOwl} \times 0.6 - \text{sleepy} \times 0.3)\bigr)$$
3. **自由繼承事件權重門檻（`passesInheritedEventWeightGate`）**：
   * 取得行動卡所關聯事件在當前時段的最低事件權重 $w_{\min}$。
   * **豁免條件**：`root` 根行動、忽略事件匹配，或角色本階段已被玩家干涉過，**直接通過**。
   * **過濾規則**：$w_{\min} \ge 1.0$ 必過；$w_{\min} \le 0$ 必濾除；$0 < w_{\min} < 1.0$ 則以 $w_{\min}$ 作為通過機率。

### 3.3 著衣完整度與外出（`outing`）事件權重聯動

為避免角色在夜間脫衣後於隔天清晨直接衣衫不整外出，[dist/main.js](../dist/main.js) 與 [data/actions/actions.json](../data/actions/actions.json) 設有雙層約束：

1. **穿衣優先權重**：`act_daily_dress_upper` 與 `act_daily_dress_lower` 之 `spawnWeight` 設為 **`2.0`**（一般日常為 `1.0`），在未穿衣時優先抽中穿衣。
2. **階段推進單步自動穿回**：推進時間階段時，若角色上一階段待執行行動（`nextActionId`）為上述穿衣行動之一，系統於背景默默執行單步穿衣（寫入 `stagedDiffs` 支援時光機回溯，不觸發熟練度 Toast）並重算該階段移動計畫。
3. **著衣完整度 × 坦率度 × 淫亂度綜合外出倍率**（`computeOutingWearMultiplier`）：
   * 依當前穿著件數 `wornCount`（`0 ~ 4` 件；`4` 件時倍率固定為 `1.0`）設定基礎 `outing` 壓抑倍率：`0` 件 `0.02`、`1` 件 `0.06`、`2` 件 `0.18`、`3` 件 `0.45`。
   * 依 `coverRatio = wornCount / 3` 動態混合**坦率度** $\text{frankness} = \frac{py + 1}{2}$ 與**淫亂度** $\text{lewdness} = \frac{\text{libido}[0] + 1}{2}$：
     * $w_{\text{frank}} = 0.15 + 0.60 \times \text{coverRatio}$（低著衣由淫亂主導，高著衣由坦率主導）、$w_{\text{lewd}} = 1 - w_{\text{frank}}$。
     * $\text{drive} = w_{\text{frank}} \cdot \text{frankness} + w_{\text{lewd}} \cdot \text{lewdness}$，$\text{pullback} = \max\left(0,\ \frac{\text{drive} - 0.35}{0.65}\right)^{1.6}$。
     * $\text{normalMult} = \text{baseMult} + \text{pullback} \times (1 - \text{baseMult})$。
   * **超規格露出加成（`> 1.0`）**：僅當 $\text{lewdness} > 0.75$（`libido[0] > +0.5`）且 `wornCount < 4` 時疊加：
     $$\text{exhibitBonus} = \max\left(0,\ \frac{\text{lewdness} - 0.75}{0.25}\right) \times \frac{4 - \text{wornCount}}{4} \times 1.2$$
     最終 `outing` 事件權重乘以 $\text{outingMult} = \text{normalMult} + \text{exhibitBonus}$（極淫亂角色全裸時最高可達 `2.2` 倍）。

### 3.4 擺設專屬覆蓋行動隔離規範
由擺設道具觸發的專屬行動（如 `act_decor_inspect_secret`、`act_decor_inhale_scent`、`act_decor_focus_ornament`）統一設定 `parentActions: []` 與 `spawnWeight: 0`（[data/actions/actions.json](../data/actions/actions.json)），確保不會被一般日常行動抽選池抽到。

---

## 4. 處女膜磨損與破處門檻

1. **處女膜結算規則**（[dist/main.js](../dist/main.js)）：
   * **直接破處**：行動關鍵字包含 `insert_action` 或 `masturbation_insert` 時，處女膜直接歸 `0`（沒有的）。
   * **漸進磨損**：不含上述插入關鍵字、但含 `hymen` 且非 `observe_action` 的過渡行動（如 `act_lewd_insert_shallow` 淺插試探小穴、`act_lewd_finger_probe_hymen` 試探處女膜、`act_mystic_slow_insert` 穴口磨蹭），每次使 `hymen` 減少 `0.25`，最低降至 `0.25`（對應 `hymenStage = 1`「撕裂的」）。
2. **處女攻略門檻（`hymenStage` 條件）**：
   * 破處類行動（`act_lewd_toy_break_hymen` `Lv.28`、`act_mystic_finger_break_hymen` `Lv.64`、`act_mystic_break_hymen` `Lv.76`）刻意設於高於對應常規抽插的等級，並限制 `hymenStage >= 1`。
   * 常規／進階抽插行動（`act_lewd_insert_regular`、`act_lewd_insert_fast`、`act_mystic_two_finger_thrust`、`act_mystic_deep_thrust`、`act_mystic_fierce_pound`）皆須滿足 `hymenStage <= 1`（撕裂或沒有），避免未經破處或磨損即進入抽插。

---

## 5. UI 呈現與通知規範

1. **角色頁面雙進度條**（[dist/main.js](../dist/main.js)、[styles/main.css](../styles/main.css)）：
   * 採 2 欄 CSS Grid 對齊：第一行顯示 `行動Lv.x` ＋ 熟練度進度條；第二行顯示 `干涉難度:y` ＋ 異常察覺度進度條（內部置右顯示整數百分比 `xx%`）。
   * **察覺度警示**：超過 `50%` 後依區間變色並漸強震動（`51~74%` `.aw-mid` 琥珀輕震、`75~89%` `.aw-high` 橘紅中震、`90~100%` `.aw-crit` 深紅劇震）。
2. **場景土司通知佇列（`#pixel-toast`）**：
   * 顯示於場景上半部（外框下方），採佇列依序播放不覆蓋：
     * 首次執行具熟練度行動：`首次「{行動名稱}」！+{獲取量}`
     * 重複執行具熟練度行動：`「{行動名稱}」+{獲取量}`
     * 行動等級提升：`{角色名稱} 行動Lv.x -> y`
     * 察覺度觸發難度提升：`{角色名稱} 干涉難度:x -> y`
3. **詳細數據編輯面板**：
   * 開發者即時數據彈窗與圖鑑編輯器「等級與次數」區塊同步提供 `dominanceLevel`、`actionLevel`、`actionExp`、`awareness` 檢視與編輯。

---

## 6. 近期關注部位、背德加成、成功率修正與同場目擊連鎖

1. **近期關注部位（10 筆滑動視窗）**（[dist/dataLoader.js](../dist/dataLoader.js)、[dist/main.js](../dist/main.js)）：
   * **資料結構**：於 `run` 內依角色維護最近 10 筆部位紀錄 `recentPartsByChar[cid]` 與當前焦點 `activeFocusPartByChar[cid]`（初始為空 `''`，排除 `penis`）。
   * **觸發與轉移**：每次觀察部位或執行含部位權重／關鍵字之行動時寫入視窗（保留最新 10 筆；當角色擁有複數部位觀察權限時，每階段首次部位觀察計為 `2` 筆、其餘計 `1` 筆）。當最高頻部位達 **`>= 4` 次** 且領先第 2 名 **`>= 2` 次** 時，切換為該角色的當前關注部位並彈出兩行 Toast 通知：
     * `{name} 更在意自己的{part}了`
     * `行動熟練度 +25% · 干涉成功率 +10%`
   * **保持與歸零**：平手時不移除既有焦點；若無新部位達標且原焦點在近 10 筆內跌破 `2` 次（`<= 1` 次）時歸零。
   * **系統加成**：命中當前關注部位（`keywords` 或 `bodyParts` 包含該部位）時，`grantCharacterActionExp()` 熟練度 **`× 1.25`**，`computeInterveneSuccessRate()` 成功率 **`+10%`**。

2. **高察覺背德經驗加成**：
   * 主動干涉成功時，依干涉前 `awareness` 計算溢出 `50%` 之比率：當 `awareness > 50` 時，該次行動熟練度獲得 `+(awareness - 50)%`（如 `75%` 察覺度對應 `+25%` 經驗），即使該次干涉後觸發難度提升亦照常計算。

3. **干涉成功率擴充修正（性格、睡眠與著衣外出）**：
   * **強弱性格指數曲線**（`computeIntervenePersonalityModifier`）：套用於 `mystic`（`±18%`）與 `lewd`（`±10%`）干涉，依 `(exp(1.8 * |px|) - 1) / (exp(1.8) - 1)` 使弱氣獲正加成、強氣獲負抗性。
   * **睡眠 × 純潔／淫亂縮放**（`computeInterveneLibidoSleepScale`）：套用於 `mystic` 與 `lewd` 干涉。清醒時純潔側採 `1 - 0.65 * |bx|^1.4` 縮放（極端純潔 `0.35x`）、淫亂側 `1 + 0.35 * bx^1.3`（`1.35x`）；睡眠中移除純潔抗性並改為 `1.25x ~ 1.40x` 偷襲加成，且察覺度增長套用 `0.65x`。
   * **外出著衣連動**：`computeInterveneKeywordBias()` 計算 `outing` 權重時同步乘上 `computeOutingWearMultiplier()`。

4. **跨階段記憶、缺衣回復與正交露出倍率**：
   * **跨階段記憶**：推進階段時保留 `prevPhaseActionsByChar`（無觀察紀錄則取 `st.nextActionId`）與高潮注入的 `climax_state` 標籤，支援條件欄位 `prevPhaseKeyword` / `prevPhaseActionId`（含 `!=`）、行動卡 `allowContinueFromPrevPhase` 與 `nextPhaseEventBias`。
   * **缺衣回復**：自主行動抽選含 `wear` 且對應槽位未穿時，依缺衣件數與角色端莊度動態放大權重（`computeDressRecoveryWeightMultiplier`）。
   * **正交露出倍率**（`computeExhibitionSpawnMultiplier`）：依條件自動識別，在別人面前色色（`sceneCharCount >= 2`）僅與外向＋坦率 × 淫亂正相關；野外露出（`hotspotLv:outing >= 2` 或 `outing`）僅與坦率 × 淫亂正相關，互不干擾。

5. **同場目擊連鎖反應**（`triggerWitnessChainReaction`）：
   * 執行色色／神秘力量／高潮行動且同場景存在其他角色時，依雙方象限連續乘算與行動震撼縮放（`computeActionWitnessShockScale` `1.0x ~ 1.8x`）同步結算旁觀者察覺度、微量觀摩熟練度、雙方下階段 `lewd`／`social`／`outing` 動量與主角察覺度；每階段同對 `(actor -> witness)` 一般與高潮各限觸發 1 次，並以兩行客觀 Toast 顯示代表旁觀者變動結果。
