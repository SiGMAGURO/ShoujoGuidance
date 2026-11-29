# SWH01 行動等級與部位權重調整參考清單

> 資料來源：[actions.json](file:///home/centon/文件/SWH01/data/actions/actions.json)（共 **118** 個行動）。  
> 註：依最新歸類原則，「洗澡、尿尿等有觸及露出乳房或小穴等敏感部位的日常行為」已併入 **第 5 類**。標記 `⚠️` 者為存在跨類、等級倒掛或屬性歧異之項目。
> 部位數值原則：無意識／觀察／過渡行為（穿脫、洗滌等）只加權重、敏感 `0`；有意識主動行為加權重與敏感（試探 `Lv1`、一般最高 `Lv3`）；反射性行為（高潮／射精）只加敏感（權重 `0`，可達 `Lv4`）；餘韻 `{}`。

---

## 一、13 類行動完整清單

### 1. 放棄行動（5）
| ID | 名稱 | Type | 現行 Lv | 規劃 Lv | 部位 `[權重, 敏感]` | 備註 |
| :--- | :--- | :---: | :---: | :---: | :--- | :--- |
| `act_lewd_giveup_confused` | 迷茫停手 | `lewd` | 1 | **1** | `{}` | `spawnWeight: 0.5`, `ageStage <= 1` |
| `act_lewd_giveup_tired` | 疲累停歇 | `lewd` | 1 | **1** | `{}` | `spawnWeight: 0.5` |
| `act_lewd_giveup_fear_pain` | 怕痛退縮 | `lewd` | 1 | **1** | `{}` | `spawnWeight: 0.5`, `hymenStage >= 1`, `ageStage <= 2` |
| `act_mystic_giveup_stop` | 收手撤回 | `mystic` | 1 | **1** | `{}` | `spawnWeight: 0.5`，神秘力量非插入支線停手收尾（新增） |
| `act_mystic_giveup_pullout` | 拔出放過 | `mystic` | 1 | **1** | `{}` | `spawnWeight: 0.5`，神秘力量肉棒插入後拔出放過（新增） |

### 2. 觀察一般部位（8）
| ID | 名稱 | Type | 現行 Lv | 規劃 Lv | 部位 `[權重, 敏感]` | 備註 |
| :--- | :--- | :---: | :---: | :---: | :--- | :--- |
| `act_obs_hair` | 觀察頭髮 | `daily` | 1 | **1** | `hair: [1, 0]` | `pa: root` |
| `act_obs_neck` | 觀察頸部 | `daily` | 1 | **1** | `neck: [1, 0]` | `pa: root` |
| `act_obs_mouth` | 觀察口腔 | `daily` | 1 | **1** | `mouth: [1, 0]` | `pa: root` |
| `act_obs_chest` | 觀察胸部 | `daily` | 1 | **1** | `chest: [1, 0]` | `pa: root`，無穿衣條件限制 |
| `act_obs_waist` | 觀察腰部 | `daily` | 1 | **1** | `waist: [1, 0]` | `pa: root` |
| `act_obs_hips` | 觀察臀部 | `daily` | 1 | **1** | `hips: [1, 0]` | `pa: root` |
| `act_obs_thigh` | 觀察大腿 | `daily` | 1 | **1** | `thigh: [1, 0]` | `pa: root` |
| `act_obs_foot` | 觀察足部 | `daily` | 1 | **1** | `foot: [1, 0]` | `pa: root` |

### 3. 無關緊要的日常行為（21）
| ID | 名稱 | Type | 現行 Lv | 規劃 Lv | 部位 `[權重, 敏感]` | 備註 |
| :--- | :--- | :---: | :---: | :---: | :--- | :--- |
| `act_rest_prepare` | 休憩 | `daily` | 1 | **1** | `{}` | `phase <= 4` |
| `act_sleep_prepare` | 睡眠 | `daily` | 1 | **1** | `{}` | `phase >= 5` |
| `act_sleep_deep` | 深入睡眠 | `daily` | 1 | **1** | `{}` | — |
| `act_sleep_story` | 床邊故事 | `daily` | 1 | **1** | `{}` | `sceneCharCount >= 2` |
| `act_sleep_cuddle` | 依偎入睡 | `daily` | 2 | **2** | `{}` | ⚠️ `daily` 但 `Lv2` |
| `act_sleep_street` | 街頭露宿 | `daily` | 2 | **2** | `{}` | ⚠️ `daily` 但 `Lv2` |
| `act_wash_face` | 刷牙洗臉 | `daily` | 1 | **1** | `{}` | `phase <= 4`, `hotspotLv:wash 1~2` |
| `act_wash_groom` | 整理儀容 | `daily` | 1 | **1** | `{}` | — |
| `act_bath_prepare` | 準備沐浴 | `daily` | 1 | **1** | `{}` | `hotspotLv:wash >= 3` |
| `act_bath_dress` | 擦乾穿衣 | `daily` | 1 | **1** | `{}` | `cc: 全 wear` |
| `act_daily_toilet` | 上廁所 | `daily` | 1 | **1** | `{}` | `hotspotLv:wash >= 1`，如廁準備（新增） |
| `act_daily_dress_upper` | 穿好上身衣物 | `daily` | 1 | **1** | `{}` | `cc: top/bra wear` |
| `act_daily_dress_lower` | 穿好下身衣物 | `daily` | 1 | **1** | `{}` | `cc: bottom/panties wear` |
| `act_meal_prepare` | 準備用餐 | `daily` | 1 | **1** | `{}` | — |
| `act_meal_eat` | 享用佳餚 | `daily` | 1 | **1** | `{}` | — |
| `act_meal_chat` | 聚餐閒聊 | `daily` | 1 | **1** | `{}` | `sceneCharCount >= 2` |
| `act_outing_prepare` | 準備外出 | `daily` | 1 | **1** | `{}` | — |
| `act_outing_stroll` | 漫步透氣 | `daily` | 1 | **1** | `{}` | — |
| `act_outing_together` | 結伴散步 | `daily` | 1 | **1** | `{}` | `sceneCharCount >= 2` |
| `act_social_greet` | 主動搭話 | `daily` | 1 | **1** | `{}` | `sceneCharCount >= 2` |
| `act_social_chat` | 深入交談 | `daily` | 1 | **1** | `{}` | `sceneCharCount >= 2` |

### 4. 減少服裝的日常行為（2）
| ID | 名稱 | Type | 現行 Lv | 規劃 Lv | 部位 `[權重, 敏感]` | 備註 |
| :--- | :--- | :---: | :---: | :---: | :--- | :--- |
| `act_bath_strip_top` | 脫下上衣 | `daily` | 1 | **1** | chest: [1, 0], waist: [1, 0] | `cc: top strip`（減衣複合權重、無敏感） |
| `act_bath_strip_bottom` | 脫下下裝 | `daily` | 1 | **1** | thigh: [1, 0], hips: [1, 0] | `cc: bottom strip`（減衣複合權重、無敏感） |

### 5. 減少服裝／觸及使敏感部位失去遮蔽的日常行為（9）
| ID | 名稱 | Type | 現行 Lv | 規劃 Lv | 部位 `[權重, 敏感]` | 備註 |
| :--- | :--- | :---: | :---: | :---: | :--- | :--- |
| `act_bath_strip_bra` | 脫下內衣 | `daily` | 2 | **2** | `chest: [1, 0], nipple: [1, 0]` | `cc: bra strip`（已補 `top_none`；複合權重無敏感） |
| `act_bath_strip_panties` | 脫下內褲 | `daily` | 3 | **3** | `hips: [1, 0], vagina: [1, 0], anus: [1, 0]` | `cc: panties strip`（已補 `bottom_none`、`act_outing_no_restroom`；複合權重無敏感） |
| `act_sleep_expose_bra` | 睡到露出內衣 | `daily` | 4 | **4** | `chest: [2, 0], waist: [1, 0]` | `cc: top strip`，改掛日常、無敏感 |
| `act_sleep_expose_panties` | 睡到露出內褲 | `daily` | 5 | **5** | `hips: [2, 0], thigh: [2, 0]` | `cc: bottom strip`，改掛日常、無敏感 |
| `act_bath_wash_hair` | 洗頭髮 | `daily` | 1 | **1** | `hair: [1, 0], neck: [1, 0]` | 需全裸；複合權重（頭髮、頸部各 Lv1） |
| `act_bath_wash_upper` | 洗上半身 | `daily` | 3 | **3** | `chest: [2, 0], nipple: [1, 0], waist: [1, 0]` | 需全裸，觸及胸部清潔（無敏感） |
| `act_bath_wash_lower` | 洗下半身 | `daily` | 4 | **4** | `vagina: [2, 0], hips: [1, 0], thigh: [1, 0], anus: [1, 0]` | 需全裸，清潔下體（無敏感） |
| `act_daily_toilet_pee` | 如廁小便 | `daily` | 3 | **3** | `vagina: [1, 0], thigh: [1, 0]` | `hotspotLv:wash >= 1`，坐馬桶承重熱區排尿（無敏感） |
| `act_daily_toilet_poop` | 如廁大便 | `daily` | 4 | **4** | `anus: [1, 0], hips: [1, 0]` | `hotspotLv:wash >= 1`，坐馬桶承重熱區、描寫肛門與排遺（無敏感） |

### 6. 觀察敏感部位（4）
| ID | 名稱 | Type | 現行 Lv | 規劃 Lv | 部位 `[權重, 敏感]` | 備註 |
| :--- | :--- | :---: | :---: | :---: | :--- | :--- |
| `act_obs_nipple` | 觀察乳頭 | `lewd` | 5 | **5** | `nipple: [1, 0]` | 需 `top_none`, `bra_none` |
| `act_obs_vagina` | 觀察陰道 | `lewd` | 6 | **6** | `vagina: [1, 0]` | 需 `bottom_none`, `panties_none` |
| `act_obs_anus` | 觀察肛門 | `lewd` | 8 | **8** | `anus: [1, 0]` | 需 `bottom_none`, `panties_none` |
| `act_peek_hymen` | 觀察處女膜 | `lewd` | 18 | **18** | `vagina: [1, 0]` | 陰道權重 Lv1、無敏感；唯一隨行動抽到的觀察系列 |

### 7. 色色驅動的減少服裝行為（3）
| ID | 名稱 | Type | 現行 Lv | 規劃 Lv | 部位 `[權重, 敏感]` | 備註 |
| :--- | :--- | :---: | :---: | :---: | :--- | :--- |
| `act_lewd_unhook_bra` | 解開內衣 | `lewd` | 10 | **10** | `chest: [3, 0], nipple: [3, 0]` | `cc: bra strip`（已補 `top_none`；減衣不加敏感） |
| `act_lewd_strip_bottom` | 脫下褲子躺好 | `lewd` | 10 | **10** | `thigh: [2, 0], hips: [2, 0]` | `cc: bottom strip`（減衣不加敏感） |
| `act_lewd_strip_panties` | 脫下內褲 | `lewd` | 13 | **13** | `vagina: [2, 0], hips: [2, 0], anus: [1, 0]` | `cc: panties strip`（已補 `bottom_none`；減衣不加敏感） |

### 8. 色色私密行為（20）
| ID | 名稱 | Type | 現行 Lv | 規劃 Lv | 部位 `[權重, 敏感]` | 備註 |
| :--- | :--- | :---: | :---: | :---: | :--- | :--- |
| `act_bath_caress_chest` | 沐浴撫弄雙乳 | `lewd` | 9 | **9** | `chest: [2, 1], nipple: [3, 2]` | 沐浴線 |
| `act_bath_explore_vagina` | 沐浴探索小穴 | `lewd` | 11 | **11** | `vagina: [2, 1]` | 沐浴線（試探型，敏感 Lv1） |
| `act_lewd_rub_chest_clothed` | 隔著衣服揉胸 | `lewd` | 6 | **6** | `chest: [2, 1]` | 胸部自慰線起手 |
| `act_lewd_lift_top_rub_chest` | 掀起上衣揉胸 | `lewd` | 8 | **8** | `chest: [3, 2], nipple: [3, 2]` | `cc: top strip` |
| `act_lewd_pinch_nipple` | 拉扯搓弄乳頭 | `lewd` | 16 | **16** | `nipple: [4, 3], chest: [2, 2]` | `sourceForce >= 7` |
| `act_lewd_nipple_orgasm` | 乳頭高潮 | `lewd` | 20 | **20** | `nipple: [0, 4], chest: [0, 3]` | `sourceForce >= 10`（高潮無權重、敏感 Lv4） |
| `act_lewd_rub_clit_panties` | 隔著內褲搓揉陰蒂 | `lewd` | 8 | **8** | `vagina: [2, 1], thigh: [1, 1]` | 外陰線 |
| `act_lewd_thigh_squeeze_rub` | 夾緊大腿磨蹭 | `lewd` | 8 | **8** | `thigh: [3, 2], vagina: [2, 1]` | 外陰線 |
| `act_lewd_aside_panties_rub` | 側撥內褲搓揉小穴 | `lewd` | 14 | **14** | `vagina: [3, 2], thigh: [1, 1]` | `sourceForce >= 4` |
| `act_lewd_finger_rub_vagina` | 手指撫弄小穴 | `lewd` | 15 | **15** | `vagina: [3, 2], thigh: [1, 1]` | `sourceForce >= 4` |
| `act_lewd_clit_focus_rub` | 專注搓揉陰蒂 | `lewd` | 18 | **18** | `vagina: [4, 3]` | `sourceForce >= 7` |
| `act_lewd_clit_orgasm` | 陰蒂高潮 | `lewd` | 22 | **22** | `vagina: [0, 4], thigh: [0, 2]` | `sourceForce >= 10`（高潮無權重、敏感 Lv4） |
| `act_lewd_finger_probe_hymen` | 試探處女膜 | `lewd` | 22 | **22** | `vagina: [2, 1]` | `hymenStage >= 2`（試探型，敏感 Lv1） |
| `act_lewd_toy_break_hymen` | 道具頂破處女膜 | `lewd` | 28 | **28** | `vagina: [4, 3]` | `hymenStage >= 1`, `sourceForce >= 4`（處女道具破處門檻高於一般抽插 Lv24） |
| `act_lewd_insert_shallow` | 淺插試探小穴 | `lewd` | 20 | **20** | `vagina: [3, 1]` | 道具插入線（試探磨損 `-0.25` 最低 `0.25`，敏感 Lv1） |
| `act_lewd_insert_regular` | 規律抽插小穴 | `lewd` | 24 | **24** | `vagina: [4, 2], waist: [1, 1]` | `hymenStage <= 1`, `sourceForce >= 4` |
| `act_lewd_insert_fast` | 加速深插小穴 | `lewd` | 26 | **26** | `vagina: [4, 3], chest: [2, 1], waist: [2, 1]` | `hymenStage <= 1`, `sourceForce >= 7` |
| `act_lewd_edge_endure` | 快感臨界忍耐 | `lewd` | 26 | **26** | `vagina: [3, 3], thigh: [2, 2]` | `sourceForce >= 7` |
| `act_lewd_vagina_orgasm` | 小穴高潮 | `lewd` | 28 | **28** | `vagina: [0, 4], hips: [0, 2]` | `sourceForce >= 10`（高潮無權重、敏感 Lv4） |
| `act_lewd_orgasm_afterglow` | 高潮餘韻喘息 | `lewd` | 20 | **20** | `{}` | 餘韻無權重、無敏感；⚠️ 共用 `lewd` 與 `mystic` 高潮餘韻 |

### 9. 神秘力量接觸行為（8）
| ID | 名稱 | Type | 現行 Lv | 規劃 Lv | 部位 `[權重, 敏感]` | 備註 |
| :--- | :--- | :---: | :---: | :---: | :--- | :--- |
| `act_mystic_rub_chest` | 揉胸部 | `mystic` | 14 | **14** | `chest: [3, 2]` | 無服裝限制 |
| `act_mystic_caress_thigh_hips` | 撫摸大腿與臀部 | `mystic` | 16 | **16** | `thigh: [3, 2], hips: [3, 2]` | 無服裝限制 |
| `act_mystic_rub_panties` | 隔著內褲愛撫私處 | `mystic` | 18 | **18** | `vagina: [3, 2], thigh: [1, 1]` | `panties_worn` |
| `act_mystic_rub_nipple` | 搓乳頭 | `mystic` | 22 | **22** | `nipple: [4, 3], chest: [2, 2]` | `top_none`, `bra_none` |
| `act_mystic_rub_clit` | 搓揉陰蒂 | `mystic` | 26 | **26** | `vagina: [4, 3]` | 規劃加入根行動（`pa: root`） |
| `act_mystic_spread_vagina` | 撥開小穴 | `mystic` | 24 | **24** | `vagina: [3, 2], thigh: [2, 1]` | `bottom_none`, `panties_none` |
| `act_peek_panties_vagina` | 撥開內褲欣賞小穴 | `mystic` | 12 | **12** | `vagina: [1, 0]` | ⚠️ `mystic`（有撥開接觸） |
| `act_mystic_tease_labia` | 玩弄陰唇與穴口 | `mystic` | 28 | **28** | `vagina: [4, 3]` | `sourceForce >= 4` |

### 10. 自我暴露行為（4）
| ID | 名稱 | Type | 現行 Lv | 規劃 Lv | 部位 `[權重, 敏感]` | 備註 |
| :--- | :--- | :---: | :---: | :---: | :--- | :--- |
| `act_outing_no_restroom` | 找不到廁所 | `daily` | 16 | **16** | `{}` | `hotspotLv:outing >= 2` ⚠️ 滿足玩家而設計的特殊暴露前置事件（目前為 `daily Lv1`） |
| `act_daily_urinate` | 野外小便 | `daily` | 18 | **18** | `{}` | `hotspotLv:outing >= 2`，無下裝無內褲，含直立熱區撒尿定型文（仍屬 `daily`） |
| `act_outdoor_expose` | 野外大膽露出 | `lewd` | 24 | **24** | `chest: [2, 1], vagina: [2, 1]` | `hotspotLv:outing >= 2`, `sourceForce >= 4` |
| `act_outdoor_notice_gaze` | 注意到周遭視線 | `lewd` | 26 | **26** | `chest: [1, 1], vagina: [1, 1]` | `hotspotLv:outing >= 2` |

### 11. 神秘力量侵犯行為（17）
| ID | 名稱 | Type | 現行 Lv | 規劃 Lv | 部位 `[權重, 敏感]` | 備註 |
| :--- | :--- | :---: | :---: | :---: | :--- | :--- |
| `act_mystic_pull_nipple` | 拉扯玩弄乳頭 | `mystic` | 28 | **28** | nipple: [4, 3], chest: [2, 2] | `sourceForce >= 7` |
| `act_mystic_nipple_orgasm` | 強制乳頭高潮 | `mystic` | 30 | **30** | nipple: [0, 4], chest: [0, 3] | `sourceForce >= 10`（高潮無權重、敏感 Lv4） |
| `act_mystic_lick_vagina` | 舔舐小穴 | `mystic` | 34 | **34** | `vagina: [4, 3]` | `sourceForce >= 4` |
| `act_mystic_suck_clit` | 舌尖吸吮陰蒂 | `mystic` | 36 | **36** | vagina: [4, 3] | `sourceForce >= 7` |
| `act_mystic_lick_orgasm` | 舔舐高潮 | `mystic` | 38 | **38** | vagina: [0, 4], thigh: [0, 2] | `sourceForce >= 10`（高潮無權重、敏感 Lv4） |
| `act_mystic_paizuri_clip` | 雙乳夾住肉棒 | `mystic` | 42 | **42** | `chest: [4, 3], nipple: [2, 2]` | 乳交線 |
| `act_mystic_paizuri_rub` | 乳溝規律推擠 | `mystic` | 44 | **44** | `chest: [4, 3], nipple: [3, 2]` | `sourceForce >= 4` |
| `act_mystic_paizuri_deep` | 深壓雙乳抽送 | `mystic` | 46 | **46** | chest: [4, 3], nipple: [3, 3], neck: [1, 1] | `sourceForce >= 7` |
| `act_mystic_paizuri_cum` | 胸口射精 | `mystic` | 48 | **48** | chest: [0, 4] | `sourceForce >= 10`（射精無權重、敏感 Lv4） |
| `act_mystic_paizuri_afterglow` | 乳間白濁餘韻 | `mystic` | 48 | **48** | {} | 餘韻無權重、無敏感 |
| `act_mystic_intercrural_clip` | 併攏大腿夾住肉棒 | `mystic` | 50 | **50** | `thigh: [4, 2], vagina: [2, 2]` | 素股線 |
| `act_mystic_intercrural_rub` | 大腿素股磨蹭 | `mystic` | 52 | **52** | `thigh: [4, 3], vagina: [3, 3]` | `sourceForce >= 4` |
| `act_mystic_intercrural_fast` | 加快素股抽送 | `mystic` | 54 | **54** | thigh: [4, 3], vagina: [4, 3] | `sourceForce >= 7` |
| `act_mystic_cum_outside` | 體外射精 | `mystic` | 56 | **56** | thigh: [0, 4] | `sourceForce >= 10`（射精無權重、敏感 Lv4；可由素股、深入口交、深處抽插、激烈衝撞接續） |
| `act_mystic_intercrural_afterglow` | 腿根白濁餘韻 | `mystic` | 56 | **56** | {} | 餘韻無權重、無敏感 |
| `act_mystic_oral_press_lips` | 肉棒抵住嘴唇 | `mystic` | 44 | **44** | `mouth: [3, 2]` | ⚠️ 口交起手，尚未含入 |
| `act_mystic_slow_insert` | 穴口磨蹭 | `mystic` | 60 | **60** | vagina: [4, 2], waist: [2, 1] | ⚠️ ID 為 `slow_insert` 但尚未插入（磨蹭敏感 Lv2） |

### 12. 暴露展示行為（3）
| ID | 名稱 | Type | 現行 Lv | 規劃 Lv | 部位 `[權重, 敏感]` | 備註 |
| :--- | :--- | :---: | :---: | :---: | :--- | :--- |
| `act_lewd_show_chest` | 展示乳房 | `lewd` | 30 | **30** | `chest: [3, 2], nipple: [2, 2]` | `sceneCharCount >= 2` |
| `act_lewd_show_vagina` | 展示小穴 | `lewd` | 33 | **33** | `vagina: [3, 2]` | `sceneCharCount >= 2` |
| `act_lewd_show_anus` | 展示肛門 | `lewd` | 36 | **36** | `anus: [3, 2], hips: [2, 1]` | `sceneCharCount >= 2` |

### 13. 神秘力量侵入行為（14）
| ID | 名稱 | Type | 現行 Lv | 規劃 Lv | 部位 `[權重, 敏感]` | 備註 |
| :--- | :--- | :---: | :---: | :---: | :--- | :--- |
| `act_mystic_oral_lick_suck` | 含住肉棒舔舐 | `mystic` | 54 | **54** | `mouth: [4, 3]` | `sourceForce >= 4` |
| `act_mystic_deep_oral` | 深入口交 | `mystic` | 56 | **56** | mouth: [4, 3] | `sourceForce >= 7` |
| `act_mystic_oral_cum` | 口內射精 | `mystic` | 74 | **74** | mouth: [0, 4] | `sourceForce >= 10`（射精無權重、敏感 Lv4） |
| `act_mystic_oral_afterglow` | 吞精溢流餘韻 | `mystic` | 74 | **74** | {} | 餘韻無權重、無敏感 |
| `act_mystic_finger_insert` | 手指扣弄 | `mystic` | 52 | **52** | `vagina: [4, 3]` | 指侵線 |
| `act_mystic_finger_break_hymen` | 手指戳破處女膜 | `mystic` | 64 | **64** | vagina: [4, 3] | `hymenStage >= 1`, `sourceForce >= 4`（處女指侵破處門檻高於一般指侵） |
| `act_mystic_two_finger_thrust` | 雙指抽插 | `mystic` | 56 | **56** | vagina: [4, 2] | `hymenStage <= 1`, `sourceForce >= 4` |
| `act_mystic_finger_deep_hook` | 指尖扣弄深處 | `mystic` | 58 | **58** | vagina: [4, 3], waist: [2, 1] | `sourceForce >= 7` |
| `act_mystic_squirting_orgasm` | 潮吹高潮 | `mystic` | 60 | **60** | vagina: [0, 4], hips: [0, 2], thigh: [0, 2] | `sourceForce >= 10`（高潮無權重、敏感 Lv4） |
| `act_mystic_break_hymen` | 貫穿處女膜 | `mystic` | 76 | **76** | vagina: [4, 3], hips: [2, 2] | `hymenStage >= 1`, `sourceForce >= 4`（處女肉棒破處門檻高於一般深處抽插 Lv70） |
| `act_mystic_deep_thrust` | 深處抽插 | `mystic` | 70 | **70** | vagina: [4, 3], waist: [2, 2], hips: [2, 1] | `hymenStage <= 1`, `sourceForce >= 4` |
| `act_mystic_fierce_pound` | 激烈衝撞 | `mystic` | 72 | **72** | vagina: [4, 3], hips: [3, 2], chest: [2, 1] | `hymenStage <= 1`, `sourceForce >= 7` |
| `act_mystic_creampie_vagina` | 內射小穴 | `mystic` | 88 | **88** | vagina: [0, 4], hips: [0, 2] | `sourceForce >= 10`（射精無權重、敏感 Lv4） |
| `act_mystic_creampie_afterglow` | 精液溢流餘韻 | `mystic` | 88 | **88** | {} | 餘韻無權重、無敏感 |

---

## 二、歧異與結構問題彙整

1. **外出廁所路線 (`act_outing_no_restroom` → `act_daily_urinate`)** ✅ 已修正
   * **不會跑到室內廁所**：`act_daily_urinate` 定型文僅描寫「蹲低身子、細小水柱傾瀉而出、在周圍響起清晰水聲」，未提及馬桶或室內廁所。
   * **已補齊路徑**：已於 `act_bath_strip_panties` 補上 `act_outing_no_restroom`，並於 `act_daily_urinate` 補上 `act_outing_no_restroom` 與 `act_bath_strip_bottom`。

2. **脫內衣／內褲前置條件 (`costume_top_none` / `costume_bottom_none`)** ✅ 已修正
   * 已於 `act_bath_strip_bra`、`act_lewd_unhook_bra` 補上 `costume_top_none`，並於 `act_bath_strip_panties`、`act_lewd_strip_panties` 補上 `costume_bottom_none`。

3. **其他等級與定位歧異**
   * **日常等級與敏感度異常**：`act_sleep_cuddle`、`act_sleep_street` 為 `daily` 卻設為 `Lv2`；`act_bath_wash_lower` 為 `daily Lv1` 卻給 `vagina: [2, 2]`。
   * **子節點等級倒掛**：`act_mystic_rub_clit (Lv7)` 低於父節點 `act_mystic_spread_vagina (Lv8)`；所有 `afterglow` 餘韻節點等級皆低於前置高潮/射精節點。
   * **複合／邊界行為**：`act_lewd_lift_top_rub_chest`（同時減衣＋自慰）、`act_mystic_slow_insert`（ID 為插入但動作僅磨蹭）、`act_mystic_oral_press_lips`（抵住嘴唇尚未含入）；`act_peek_panties_vagina` 已歸入「神秘力量接觸行為」，「觀察敏感部位」已統一為 `lewd`。
