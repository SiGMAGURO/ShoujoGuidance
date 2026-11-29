---
name: vocab-template-authoring
description: SWH01 詞彙表（default_vocab_zh-TW.json）與定型文（default_templates_zh-TW.json）的撰寫規範、行動卡定型文關聯、交叉審計 SOP 與驗證流程。當需要新增、擴充、清理或定期重掃描詞庫、定型文與卡牌標籤關聯時使用此技能。
---

# SWH01 詞彙與定型文開發指南 (Vocab & Template Authoring)

本技能規範如何在不破壞現有引擎相容性的前提下，依遊戲內的角色設定、外觀數值、環境與卡牌行為，穩定生成高品質且語意自然的中文詞彙與定型文。

---

## 1. 產出前必讀的資料來源

在新增或修改任何詞彙／定型文前，先執行索引並讀取對應規格，避免憑空猜測 ID 或值域：

1. **取得專案資料 ID 摘要**：
   ```bash
   node tools/ai-index.mjs --data --json
   ```
2. **合法目標註冊表**：讀取 `data/vocab/targets.json`，確認所有合法 `target` ID（`bodyparts`、`actions`、`events`、`hotspots`、`garment_styles`）。
3. **屬性條件值域（Single Source of Truth）**：參考 `dist/dataLoader.js` 的 `getConditionFieldMeta()`，以及 `dist/i18n.js` 的 `matchesVocabConditions()`：
   - `ageStage`：`0` (<14), `1` (14~17), `2` (18~24), `3` (25+)
   - `skinTone`：`0` (白皙), `1` (粉潤), `2` (麥色), `3` (黝黑)
   - `breastSize`：`0` (平坦) ~ `4` (巨乳)
   - `nippleAppearance`：`-1` (陷沒乳頭) ~ `3` (深色肥大)
   - `labiaAppearance`：`0` (一線天) ~ `3` (飽滿深色)
   - `vaginaState`：`0` (乾燥) ~ `4` (噴濺)
   - `hymenStage`：`0` (已貫穿) ~ `4` (完整無損)
   - `personalityZoneX` / `personalityZoneY`：`3×3` 重疊緩衝性格雙軸分區（X：`weak` / `mid` / `strong`；Y：`hide` / `neutral` / `frank`），詳見 `dist/dataLoader.js` 的 `getPersonalityAxisDefs()`。此兩欄位為 `enum`，僅支援 `op: "="`。
   - `bodyShapeZone`：身高 (`80~200cm`) × 體態 (`BMI`: 輕盈/勻稱/豐腴) 九宮格，詳見 `dist/dataLoader.js` 的 `getBodyShapeZoneDefs()`。此欄位為 `enum`，僅支援 `op: "="`。
   - `awareness`：`0 ~ 100`（異常察覺度）
   - `acceptance`：`-100 ~ +100`（心理接受度）
   - `sourceForce`：`0 ~ 10`（來源力度）
   - `phase`：`1 ~ 6`（時間階段：1 清晨、2 上午、3 午後、4 黃昏、5 夜晚、6 深夜）
   - 合法運算子 `op`：**僅支援** `=`、`<=`、`>=`（`enum` 欄位僅限 `=`）。

---

## 2. 詞彙表撰寫規範 (`data/vocab/default_vocab_zh-TW.json`)

1. **詞性鍵名**：僅限 `noun`、`adjective`、`verb`、`adverb`（注意全拼，勿寫成 `adj` 或 `adv`）。
2. **去助詞化原則（極重要）**：
   - `adjective` 結尾**一律不帶「的」**（寫 `柔順`、`白皙`，不寫 `柔順的`）。
   - `adverb` 結尾**一律不帶「地」**（寫 `輕柔`、`緩慢`，不寫 `輕柔地`）。
   - 引擎 `dist/i18n.js` 會依定型文 `{adj:target}的` / `{adv:target}地` 自動補上助詞，且在無詞可抽時連同助詞一起省略。
3. **禁止死條件與矛盾區間**：
   - 嚴禁寫出超出 `getConditionFieldMeta()` 合法值域的數值（例如 `nippleAppearance = 4`）。
   - 嚴禁在同一詞條的 `conditions` 內寫出矛盾區間（如同時 `>= 3` 與 `<= 1`）。
4. **多樣性門檻**：
   - 遊戲內建 `usedVocabWeights` 詞頻衰減機制；為了避免玩家反覆看到重複用詞，每個常用 `(詞性, target, 狀態區間)` 建議維持 **3～5 個以上**風格一致的變體。
5. **詞性原子化與單複數原則（極重要）**：
   - **`noun` 只寫純名詞**：嚴禁混入形容前綴（如禁寫 `雪膚`、`嫩膚`，應只寫 `肌膚`、`皮膚`、`肌理`，色澤質感交由 `{adj:skin}` 處理）。
   - **單側可用部位禁寫複數詞**：如 `thigh`（大腿）不可寫 `雙腿`，否則「右邊的`{noun:thigh}`」會出現「右邊的雙腿」語病。
   - **`verb` 只寫純動詞**：嚴禁混入程度／方向副詞前綴（如禁寫 `輕輕顫動`、`微微收縮`、`產生晃動`、`上下起伏`，應只寫 `顫動`、`收縮`、`晃動`、`起伏`）。
   - **主體名詞不混具象器官**：如 `mystic_force` 只放 `神秘力量`、`無形的力量`、`未知的存在`、`無形的意識`，避免「看不見的觸手的陰莖」等衝突。
6. **及物性與視角一致性**：
   - 觀察狀態類動詞（不及物，如 `顫抖`、`泛紅`）與干涉行動類動詞（及物，如 `撫摸`、`輕揉`）應分屬不同的 `target`（如部位/反應 vs 行動標籤），切勿混放在同一個 `target` 下。

---

## 3. 定型文撰寫規範 (`data/vocab/default_templates_zh-TW.json`)

1. **資料結構與行動關聯**：
   - 每筆定型文僅包含 `id`、`type`（`"observe" | "behavior"`）與 `text`；**不再於定型文上設定 `keywords`**，改由行動（`data/actions/actions.json`）的 `templates: [[tplId, weight], ...]` 決定關聯與權重。
   - 行動執行渲染 `renderActionTemplateList()` 時，若 `templates` 清單同時包含 `behavior` 與 `observe`，會優先排除 `observe` 的權重挑選 `behavior` 作為主體（可前後搭配觀察）；若僅有 `observe` 則執行觀察自有組合。
2. **現有支援佔位符語法**：
   - `{data:欄位}`：支援 `charName` / `角色名稱`、`otherChar`、`age` / `年齡`、`skinTone` / `膚色`、`topItem` / `道具-上衣`、`pantiesItem` / `道具-內褲`、`toyItem` / `道具-玩具`、`useMethod` / `道具使用方式`。服飾的穿上/脫下動作使用 `{verb:$item_wear}` / `{verb:$item_strip}`（依 `item.garmentStyle` 解析為 `style_<樣式>_wear` / `style_<樣式>_strip`）。
   - `{noun:target}`、`{adj:target}`、`{verb:target}`、`{adv:target}`（視中文語感決定是否接 `的` 或 `地`，如 `{adj:hair}的{noun:hair}`；四字神態／狀態副詞可視語氣省略「地」，讀起來常更精煉自然）。
   - **熱區環境目標（動態場景物件）**：`{noun:hotspot_flat}`（平面熱區）、`{noun:hotspot_upright}`（直立熱區）、`{noun:hotspot_load}`（承重熱區），以及動態熱區 `{noun:$hotspot}` / `{verb:$hotspot}`。若該場景沒有對應熱區，會**自動遞選**其他不含該缺失熱區目標的定型文。
   - `$target` / `指定部位`：動態指涉當前行動或觀察目標部位（例如 `{noun:$target}`、`{adj:$target}`），依行動卡 `bodyParts: { [bpId]: [weightLv, sensLv] }` 抽選（行為取最高權重部位；觀察採加權抽選並遞減防重複）。
   - 勿誤寫全稱（如 `{adjective:...}`），否則引擎不會替換。
3. **現行複合句防呆（動態連接詞實作前）**：
   - **並列句（「……且……」／「既……又……」)**：前後插槽必須指向**不同感官或屬性維度**（例如色澤 vs 觸感、速度 vs 力道），避免抽出同義或矛盾詞。
   - **轉折句（「……但……」／「雖然……卻……」)**：前後插槽必須指向**衝突維度**（例如心理抗拒 vs 生理反應），並搭配對應角色狀態條件，避免同向假轉折。
4. **文筆風格與標籤化構句原則**：
   - **日系成人小說筆觸 × 自然口語中文**：新增定型文時，依遊戲箱庭背景與情境，**優先參考日本成人小說的文筆**（細膩的感官質感、呼吸與神態描寫、節奏與餘韻），再轉寫為**自然、口語化的繁體中文**（避免生硬的直譯腔）。
   - **最大化使用已有標籤，避免寫死實詞**：構句時盡量運用已有的 `{noun:...}`、`{adj:...}`、`{verb:...}`、`{adv:...}`、`{data:...}` 標籤組合句型，**盡量不要在定型文內直接寫死具體的名詞、形容詞、動詞或副詞**（僅保留句型骨架、助詞與連接詞），以維持動態變化與條件適配能力。
   - **缺漏標籤主動建議**：若現有 `targets.json` 與 `default_vocab_zh-TW.json` 中沒有妥善可用的標籤或詞條，不要強行寫死實詞，應**先向使用者提出新增對應標籤或詞彙的建議**，確認後再補齊並撰寫定型文。

> [!WARNING]
> **尚未實作機制標註（Planned / Not Yet Implemented）**
> 以下進階機制**目前尚未於程式碼（`dist/i18n.js`）實作**：
> - 動態連接詞標籤：`{conj}` / `{conj:且|但}`
> - 詞彙語義極性欄位：`polarity`（`-1 | 0 | 1`）
> - 單句同義詞群組去重：`semGroup`
>
> 在對應引擎實作完成並解除此警告前，**嚴禁在正式 `default_vocab_zh-TW.json` 與 `default_templates_zh-TW.json` 中使用 `{conj}`**。

---

## 4. 卡牌標籤異動與定期重掃描 SOP

每當新增、移除或修改 `data/actions/actions.json`（`actionType`、`keywords`、`parentActions`、`bodyParts`、`templates`）或 `data/items/items.json`（`garmentStyle`）時，**禁止直接盲讀全部 JSON 猜測缺口**，請依以下標準流程執行：

1. **執行程式審計**：
   ```bash
   node tools/validate-vocab.mjs --audit
   ```
2. **檢視並分類腳本回報的清單**：
   - **數值覆蓋缺口 (`[GAP]`)**：哪些 `getConditionFieldMeta()` 合法數值區間沒有可用詞彙。
   - **標籤懸空 / 孤兒 (`[TAG-AUDIT]`)**：
     - 行動卡 `keywords`、`bodyParts` 或 `templates` 指向不存在於 `targets.json` 或 `default_templates_zh-TW.json` 的無效 ID。
     - `default_templates_zh-TW.json` 中未被引用的孤兒定型文，或定型文內 `{noun/adj/verb/adv:...}` 指向未定義的目標／詞彙。
     - 服飾類道具缺少 `garmentStyle` 或其值不在 `GARMENT_STYLES` 內，或 `GARMENT_STYLES` 缺少對應的 `style_<id>_wear` / `style_<id>_strip` 動詞詞彙。
3. **與使用者確認處置方向**：針對「孤兒模板／標籤」與「缺口」，確認是要「補齊新詞彙／定型文」還是「清理舊殘留」，再批次更新。
4. **合成預覽與驗收**：
   ```bash
   node tools/validate-vocab.mjs --preview
   npm run check:all
   ```
   確認 0 錯誤且預覽語句通順、無 `的的`／`地地` 或殘留 `{...}`。

---

## 5. 階段定型文快取規範（需要快取 vs 不需要快取）

實作或擴充定型文渲染入口時，請區分以下兩種情況決定是否使用 `getOrCachePhaseText(cacheKey, builder)`（詳見 `docs/07_vocab_and_template_spec.md` 第 6 節）：

- **需要快取（傳入含 `getPhaseTextCacheVersion()` 的 `cacheKey`）**：純觀察／重複點擊型互動（如場景內點擊角色卡、角色頁面點擊身體部位），確保同階段、同狀態下重複點擊不會出現語句跳動，也不會多扣 `usedVocabWeights`。
- **不需要快取（直接呼叫 `i18n.render...`）**：主動執行干涉行動、隨機觸發事件、每次執行都應有新鮮變化的動態敘述。
