/**
 * SWH01 核心資料型別定義 (JSDoc typedef)
 * 供 VS Code / TypeScript checkJs 與開發者參考使用，無執行期負擔。
 */

/** @typedef {'zh-TW' | 'ja-JP' | 'en-US'} SupportedLang */
/** @typedef {'PixelFont' | 'FixedFont' | 'System'} SupportedFont */
/** @typedef {string | Record<string, string>} LocalizedString */
/** @typedef {1 | 2 | 3 | 4 | 5 | 6} PhaseNumber */

/** @typedef {'sleep' | 'meal' | 'wash' | 'outing' | 'social' | 'lewd'} EventId */
/** @typedef {'hair' | 'neck' | 'mouth' | 'chest' | 'nipple' | 'waist' | 'hips' | 'vagina' | 'penis' | 'anus' | 'thigh' | 'foot'} BodyPartId */

/** @typedef {[string, number, number, string[]]} BodyPartTuple */
/** @typedef {[string, number, number?, number?, number?]} UsedActionTuple */
/** @typedef {[string, number]} OwnedItemTuple */

/**
 * @typedef {Object} OutfitPreset
 * @property {string[]} items
 * @property {[number, number, number, number, number, number]} phaseWeights
 */
/** @typedef {[number, number]} Vector2 */
/** @typedef {'top' | 'bottom' | 'bra' | 'panties'} CostumeSlot */

/**
 * @typedef {Object} EquippedCostumes
 * @property {string | null} [top]
 * @property {string | null} [bottom]
 * @property {string | null} [bra]
 * @property {string | null} [panties]
 */

/** @typedef {[number, number, number, number, number, number]} PhaseWeights */

/**
 * @typedef {Object} UnlockCondition
 * @property {'default' | 'achievement' | 'event' | 'day'} type
 * @property {string} [targetId]
 * @property {number} [day]
 */

/**
 * @typedef {Object} ActionCardDef
 * @property {string} id
 * @property {LocalizedString} name
 * @property {LocalizedString} description
 * @property {string} [icon]
 * @property {'daily' | 'lewd' | 'mystic'} actionType
 * @property {number} level
 * @property {number} [spawnWeight]
 * @property {string[]} [keywords]
 * @property {VocabCondition[]} [conditions]
 * @property {string[]} [itemWhitelist]
 * @property {string[]} [parentActions]
 * @property {[string, number][]} [templates]
 * @property {Record<string, [number, number]>} [bodyParts]
 * @property {Partial<Record<CostumeSlot, 'wear' | 'strip'>>} [costumeChanges]
 * @property {Record<string, number>} [requirements]
 * @property {Record<string, number>} [baseModifiers]
 * @property {UnlockCondition} unlockCondition
 * @property {'builtin' | 'local'} [_source]
 */

/** @typedef {'top' | 'bottom' | 'bra' | 'panties'} EquipSlot */

/** @typedef {'button_front' | 'ribbon_tie' | 'pullover' | 'elastic_waist' | 'zipper' | 'back_clasp' | 'front_clasp'} GarmentStyle */

/**
 * @typedef {Object} ItemCardDef
 * @property {string} id
 * @property {LocalizedString} name
 * @property {LocalizedString} description
 * @property {string} [icon]
 * @property {'costume' | 'decor' | 'toy'} itemType
 * @property {EquipSlot} [equipSlot]
 * @property {GarmentStyle} [garmentStyle]
 * @property {number} [rodSize]
 * @property {number} [stimulationWeight]
 * @property {number} [rarity]
 * @property {number} [price]
 * @property {string[]} [allowedHotspotTypes]
 * @property {'hotspot' | 'scene'} [scope]
 * @property {number} [triggerCount]
 * @property {number} [durationPhases]
 * @property {{ personality?: Vector2, lifestyle?: Vector2, libido?: Vector2 }} [traitDelta]
 * @property {number} [expDeltaFlat]
 * @property {number} [expDeltaPct]
 * @property {number} [awarenessDeltaFlat]
 * @property {number} [awarenessDeltaPct]
 * @property {[string, number][]} [actionList]
 * @property {Record<string, number>} [statMultipliers]
 * @property {string} [applyStatus]
 * @property {UnlockCondition} unlockCondition
 * @property {'builtin' | 'local'} [_source]
 */

/**
 * @typedef {Object} SceneHotspot
 * @property {string} id
 * @property {LocalizedString} name
 * @property {number} x
 * @property {number} y
 * @property {LocalizedString} observeText
 * @property {string[]} [targetTypes]
 * @property {Record<string, number>} [eventLevels]
 */

/**
 * @typedef {Object} SceneWhitelistEntry
 * @property {string} charId
 * @property {number[]} phases
 */

/**
 * @typedef {Object} SceneDef
 * @property {string} id
 * @property {LocalizedString} name
 * @property {LocalizedString} description
 * @property {string} [ambientColor]
 * @property {number} [maxCharacters]
 * @property {string[]} connectedScenes
 * @property {(string | SceneWhitelistEntry)[]} [characterWhitelist]
 * @property {SceneHotspot[]} hotspots
 * @property {'builtin' | 'local'} [_source]
 */

/**
 * @typedef {Object} CharacterInitialStats
 * @property {string} [currentEventId]
 * @property {EventId[]} [currentEventCombo]
 * @property {string} [currentHotspotId]
 * @property {number} age
 * @property {number} heightCm
 * @property {number} weightKg
 * @property {number} skinTone
 * @property {string} hairColor
 * @property {string} eyeColor
 * @property {string} [lipColor]
 * @property {number} hymen
 * @property {number} [breastSize]
 * @property {number} [nippleAppearance]
 * @property {number} [labiaAppearance]
 * @property {number} [vaginaState]
 * @property {Vector2} personality
 * @property {Vector2} [lifestyle]
 * @property {Vector2} [libido]
 * @property {number} [traitSeed]
 * @property {UsedActionTuple[]} usedActions
 * @property {OwnedItemTuple[]} ownedItems
 * @property {OutfitPreset[]} [outfits]
 * @property {EquippedCostumes} [equippedCostumes]
 * @property {number} dominanceLevel
 * @property {number} actionLevel
 * @property {number} [actionExp]
 * @property {number} [awareness]
 * @property {number} [awarenessRate]
 * @property {number} [acceptance]
 */

/** @typedef {CharacterInitialStats} CharacterStats */

/**
 * @typedef {Object} CharacterDef
 * @property {string} id
 * @property {LocalizedString} name
 * @property {LocalizedString} title
 * @property {LocalizedString} bio
 * @property {CharacterInitialStats} initialStats
 * @property {'builtin' | 'local'} [_source]
 */

/** @typedef {'events' | 'bodyparts' | 'hymenStage' | 'personalityEmotion' | 'entries'} VocabCategory */

/**
 * @typedef {Object} VocabCondition
 * @property {'ageStage' | 'skinTone' | 'breastSize' | 'nippleAppearance' | 'labiaAppearance' | 'vaginaState' | 'hymenStage' | 'personalityZone' | 'personalityZoneX' | 'personalityZoneY' | 'bodyShapeZone' | 'awareness' | 'acceptance' | 'sourceForce' | 'phase' | 'costumeState' | 'sceneCharCount'} field
 * @property {'=' | '<=' | '>='} op
 * @property {number | string} value
 */

/**
 * @typedef {Object} VocabEntry
 * @property {string} text
 * @property {VocabCondition[]} conditions
 * @property {string[]} targets
 */

/**
 * @typedef {Object} VocabEntriesByPos
 * @property {VocabEntry[]} noun
 * @property {VocabEntry[]} adjective
 * @property {VocabEntry[]} verb
 * @property {VocabEntry[]} adverb
 */

/**
 * @typedef {Object} VocabSet
 * @property {string} id
 * @property {Record<string, string[]>} [events]
 * @property {Record<string, string[]>} bodyparts
 * @property {Record<string, string[]>} hymenStage
 * @property {Record<string, string[]>} personalityEmotion
 * @property {VocabEntriesByPos} [entries]
 * @property {'builtin' | 'local'} [_source]
 */

/**
 * @typedef {Object} TemplateItem
 * @property {string} id
 * @property {'observe' | 'behavior'} type
 * @property {string} text
 * @property {string[]} [keywords]
 * @property {number} [hymenWeight]
 * @property {string} [hymenAppend]
 */

/**
 * @typedef {Object} TemplateSet
 * @property {string} id
 * @property {Record<string, string[]>} observeTemplates
 * @property {TemplateItem[]} templates
 * @property {'builtin' | 'local'} [_source]
 */

/**
 * @typedef {Object} GitStateDiff
 * @property {string} target
 * @property {string} key
 * @property {*} minus
 * @property {*} plus
 */

/**
 * @typedef {Object} GitPhaseCommit
 * @property {string} commitId
 * @property {number} day
 * @property {PhaseNumber} phase
 * @property {string} sceneId
 * @property {string} summary
 * @property {GitStateDiff[]} diffs
 * @property {Record<string, Record<string, *>>} [deltaSnapshot]
 * @property {Record<string, SceneWhitelistEntry[]>} [sceneWhitelistSnapshot]
 * @property {string[]} [logsSnapshot]
 */

/**
 * @typedef {Object} AchievementDef
 * @property {string} id
 * @property {LocalizedString} name
 * @property {LocalizedString} description
 * @property {LocalizedString} [rewardText]
 * @property {string[]} [unlockCards]
 */

/**
 * @typedef {Object} MetaSaveData
 * @property {string} version
 * @property {boolean} ageVerified
 * @property {boolean} [tutorialCompleted]
 * @property {SupportedLang} language
 * @property {SupportedFont} fontFamily
 * @property {boolean} [showDetailedAge]
 * @property {boolean} sfxEnabled
 * @property {number} sfxVolume
 * @property {boolean} [somaticSfxEnabled]
 * @property {number} [somaticSfxVolume]
 * @property {number | 'fast' | 'normal' | 'instant'} textSpeed
 * @property {string[]} unlockedActionCards
 * @property {string[]} unlockedItemCards
 * @property {string[]} unlockedAchievements
 * @property {string[]} [disabledAchievementRewards]
 * @property {{ observeParts?: number, lewdActions?: number }} [achievementProgress]
 * @property {string[]} seenEvents
 */

/**
 * @typedef {Object} RunSaveData
 * @property {number} slotId
 * @property {string} savedAt
 * @property {number} day
 * @property {PhaseNumber} phase
 * @property {string} currentSceneId
 * @property {string[]} enabledSceneIds
 * @property {string[]} enabledCharIds
 * @property {Record<string, Record<string, *>>} charDeltas
 * @property {Record<string, SceneWhitelistEntry[]>} [sceneWhitelistDeltas]
 * @property {GitStateDiff[]} stagedDiffs
 * @property {GitPhaseCommit[]} commits
 * @property {Record<string, number>} itemDailyUses
 * @property {{ width: number, height: number, positions: Record<string, { x: number, y: number }> }} [mapLayout]
 * @property {{ targetPhase: number, entries: Array<{ charId: string, prevSid: string, finalSceneId: string, chosenHotspotId: string, chosenEvent: string, chosenEventCombo: string[] }> }} [nextPhasePlan]
 * @property {string[]} logs
 */

/**
 * @typedef {Object} LocalModCache
 * @property {SceneDef[]} scenes
 * @property {CharacterDef[]} characters
 * @property {ActionCardDef[]} actionCards
 * @property {ItemCardDef[]} itemCards
 * @property {VocabSet} [vocab]
 */

export {};

