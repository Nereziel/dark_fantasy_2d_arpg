import type { ActorSnapshot, CharacterProgress, GameCommand, GameEvent, GameSnapshot, Point, ProjectileSnapshot, ZoneId, WorldSessionProgress } from './types';
import { spawnPlayer, updateHealthLimit, advanceResource, regenerateHealth } from '../entities/player';
import { awardProgression, rewardForActivity, xpRequiredForLevel, MAX_LEVEL } from '../progression/progressionRules';
import {
  planEquip, planUnequip, planUnequipAt, planSwap, planDrop, sortInventory, favoriteOrLockItem,
  type ItemFlags, type InventoryState, type EquipmentRules, type InventoryError
} from '../inventory/equipmentRules';
import { ITEM_BASES, WEAPON_TYPES } from '../items/itemCatalog';
import { rollLootTable, bossGuaranteedLoot, type LootContext, type LootRoll } from '../loot/lootTables';
import { rollEliteModifiers, applyEliteStats, eliteOnHitPlan, eliteOnPeriodicPlan,
  eliteOnDeathPlan, validateEliteSet, type ElitePlannedAction } from '../enemies/eliteModifiers';
import { moveToward, nextMoveSpeed } from '../entities/playerMovement';
import { applyOrRefreshEffect } from '../status/effectStack';
import { WARRIOR_ABILITIES, getWarriorAbility, type WarriorAbilityId } from '../skills/warriorKit';
import { PALADIN_EXTRA_SKILLS, getPaladinAbility, planPaladinCast,
  validPaladinCooldowns, advancePaladinCooldowns,
  type PaladinAbilityId, type PaladinCooldowns } from '../skills/paladinKit';
import { getMageSpell, planMageCast, advanceMageCooldowns, validMageCooldowns,
  type MageExtraSpellId, type MageCooldowns } from '../skills/mageKit';
import { getRogueAbility, planRogueCast, validRogueCooldowns,
  advanceRogueCooldowns, type RogueExtraAbilityId, type RogueCooldowns } from '../skills/rogueKit';
import { planRogueMultishot, planRogueBackstab, planRogueStep,
  createRogueTrap, tickRogueTraps, validRogueTraps,
  type RogueTrap } from '../skills/rogueCombatPlans';
import { getNecroSpell, planNecroCast, advanceNecroCooldowns, validNecroCooldowns,
  type NecroExtraSpellId, type NecroCooldowns } from '../skills/necromancerKit';
import { getWarlockSpell, planWarlockCast, advanceWarlockCooldowns,
  validWarlockCooldowns, type WarlockExtraSpellId, type WarlockCooldowns } from '../skills/warlockKit';
import { createOwnedSummon, stepOwnedSummons, addCorpseToken, stepCorpseTokens,
  chooseCorpseToken, consumeCorpseToken, validOwnedSummons, validCorpseTokens,
  SUMMON_OWNER_ENGAGE_RADIUS, type OwnedSummon, type CorpseToken } from '../summons/summonOwnership';
import { planMageChain, planMageTeleport, planMageBarrier, createMageZone,
  stepMageZone, validMageZone, type MageTimedZone } from '../skills/mageCombatPlans';
import { projectEquippedSkill, type SkillProjection } from '../skills/skillModifiers';
import { canActivateWarriorSkill, spendAndStartCooldown, advanceWarriorCooldowns, applyWarriorRageDelta, type WarriorActivationRequest } from '../skills/warriorEconomy';
import { startCombatTimeline, advanceCombatTimeline, cancelCombatTimeline, type CombatTimelineState } from '../animation/combatTimeline';
import { classSkillTimeline, BASIC_ATTACK_TIMELINE } from '../animation/classCombatTiming';
import { STATUS_DEFINITIONS, type StatusId } from '../status/statusDefinitions';
import { applyStatus, advanceStatuses, dispelStatuses, getStatusModifiers, type StatusInstance } from '../status/statusRuntime';
import { isLegacyStatus, mergedLegacyEffects, monsterStatusImmunities, statusRule } from '../status/statusIntegration';
import { CLASSES, isClassId, type ClassId } from '../data/classes';
import { createStarterEquipment, isCharacterId } from '../creation/characterCreation';
import { resolveTypedDamage, resolveHealing, type DamageType, type DamageResult } from '../combat/typedDamage';
import type { SkillAim } from '../input/skillAiming';
import { getWorldObject, isWorldObjectId, worldObjectsFor, type WorldObjectId } from '../world/interactables';
import {
  SKILLS, emptyCooldowns, emptyEffects, isSkillSlot, isActiveEffect,
  type ActiveEffect, type ActiveEffects, type Cooldowns, type SkillSlot
} from '../skills/skills';
import {
  ENEMY_DEFINITIONS, PACK_SIZE, createPack, createBlightedPack, createCryptPack, validEnemyType, validIntentInBounds,
  packTypesForWave, enemyArchetype,
  type EnemyIntent, type EnemySnapshot, type EnemyUnit
} from '../enemies/enemies';
import { planEnemyBehaviorWithQueries } from '../enemies/behaviorPlanner';
import {regionalDetectionRange} from '../enemies/regionalAggro';
import { resolveEnemyHome } from '../enemies/enemyHome';
import { encounterSlots } from '../enemies/encounterSlots';
import { ActIWildernessSession } from '../world/actIWildernessSession';
import { validatedPopulationUnits } from '../world/populationSnapshot';
import {createOptionalDungeonPack,optionalDungeonRoster,optionalDungeonRewardSlot,isOptionalDungeonBoss,optionalDungeonBossAction,canResolveOptionalDungeonBossAction} from '../enemies/optionalDungeonEncounters';
import {
  MINI_BOSS_IDS, getMiniBossDefinition, createMiniBossState, validateMiniBossState,
  stepMiniBoss, planMiniBossDefeat, type MiniBossId, type MiniBossState,
  type MiniBossActionPlan
} from '../enemies/miniBossRules';
import { monsterActions, monsterAction, type MonsterAction } from '../enemies/monsterRuntime';
import { getEnemyArchetype } from '../enemies/archetypeCatalog';
import { defaultHotbarLayout, validateHotbarLayout } from '../input/hotbarRegistry';
import { copyBuildPresets, emptyBuildPresets, isBuildPresetIndex, validateBuildPresets,
  type BuildPresetSlots } from '../progression/buildPresets';
import { ACTOR_RADIUS, WORLD_WIDTH, WORLD_HEIGHT, type Obstacle } from '../world/navigation';
import {
  CAMP, CAMP_RADIUS, CRYPT_EXIT, CRYPT_BOSS_POSITIONS,
  type WorldLayout
} from '../world/generator';
import { buildWilderness, type WildernessCampResident, type WildernessRuntimeWorld } from '../world/wildernessRuntime';
import { routeCoverageEliteLineage } from '../world/actIRegionManifest';
import { chooseCampArrival } from '../world/campArrival';
import { villageSanctuaries, inVillageSanctuary, type VillageSanctuary } from '../world/villageSanctuary';
import { buildCryptWorld, CRYPT_RUNTIME_BOSS_POSITIONS } from '../world/dungeonRuntime';
import { planOptionalDungeonEntry, planOptionalDungeonExit, type OptionalDungeonVisit } from '../world/optionalDungeonVisit';
import { ActIDungeonPopulation } from '../world/dungeonPopulation';
import {canEngagePopulationTarget} from '../world/populationCombat';
import type { PopulationViewport } from '../world/populationLifecycle';
import type { DungeonCombatArchive } from './types';
import { ACT_I_DUNGEON_IDS, type ActIDungeonId, planActIDungeonEntrances, type ActIDungeonEntrance } from '../world/actIDungeonEntrances';
import { projectDiscoveredDungeonEntrances } from '../world/dungeonPortalPresentation';
import { questTravelLeg, knownQuestRoute, projectDungeonMap, publicDungeonMinimapWalls, type QuestArea } from '../world/questNavigation';
import {optionalDungeonRewardId,validOptionalDungeonRewardIds,type OptionalDungeonRewardId} from '../world/optionalDungeonRewards';
import {planOptionalDungeonFeatures,optionalDungeonChestProjection,rollOptionalDungeonTreasure} from '../world/optionalDungeonFeatures';
import {
  applyTalentStats, planSpendTalent, planRespecTalents, projectTalentBonuses,
  validateTalentBuild, type TalentRanks, type TalentId
} from '../progression/talentTree';
import { buildHollowKingRuntime } from '../bosses/hollowKingRuntime';
import {
  stepHollowKing, validateHollowKingState,
  type HollowKingState, type HollowKingActionPlan, type HollowKingGeometry
} from '../bosses/hollowKingPhases';
import type { CryptThemePlan, CryptInteractable } from '../world/cryptTheme';
import {
  chooseRespawnDestination, validCheckpointIds, RESPAWN_PROTECTION_SECONDS,
  type RespawnCheckpointId, type RespawnDestination
} from './deathRespawn';
import { createRegionSpatialContext, createInteriorSpatialContext } from '../world/areaSpatialContext';
import {
  type ChunkIndex, type WorldFactLedger, type WorldFactKind
} from '../world/chunkStreaming';
import {
  projectVisibleTerrain,
  type MapDiscoveryState, type MapWorldInput,
  type MapProjection, type MapQuestHint, type MapProjectionOptions, type MapViewport
} from '../world/mapDiscovery';
import {
  isNpcId,
  MERCHANT_ID, BLACKSMITH_ID, type NpcId
} from '../world/npcs';
import { getOffer, createShopItem, temperItem } from '../trade/commerce';
import {
  planCraft, validateMaterials, type Materials, type CraftRequest
} from '../crafting/craftingRules';
import {
  planGemAction, isValidGemWallet, type GemWallet, type GemAction,
  grantCombatGem, rollCombatGem
} from '../gems/gemRules';
import {
  POTIONS, freshPotions, isPotionState, planPotionUse, planPotionRefill,
  selectPotion, advancePotions, type PotionState
} from '../consumables/potionRules';
import { quotePurchase, quoteSale, quoteTempering, planPurchase, planSale, planService,
  selectVendorStock, type EconomyFailure } from '../trade/economyRules';
import { getTownManifest, type TownEntry } from '../world/townManifest';
import { villageTownEntries } from '../world/villageDialogue';
import { activatedWaypoints, planWaypointTravel, waypointDefinition } from '../world/waypointTravel';
import { planWorldEvents, projectWorldEventViews, worldEventReward,
  type WorldEventPlan, type WorldEventId } from '../world/worldEvents';
import { planEnvironmentObjects, visibleEnvironmentObjects, planEnvironmentInteraction,
  validEnvironmentUsedIds, validShrineBlessings, SHRINE_DURATION_SECONDS,
  type EnvironmentObject, type EnvironmentObjectId, type ShrineBlessing,
  type ShrineBonus } from '../world/environmentInteractions';
import { STASH_SIZE, emptyStashTabs, planStashDeposit, planStashWithdraw,
  planStashMove, planStashSort, validateStashContents, validStashTab,
  type StashTabs } from '../inventory/stashRules';
import {
  freshQuest, validQuest, FIRST_QUEST_ID, WARDEN_ID, type QuestProgress
} from '../quests/firstQuest';
import { acceptQuest, advanceObjective, turnInQuest, type QuestLedger, type QuestTransition } from '../quests/questDialogue';
import { firstQuestFromLedger } from '../quests/starterQuestRegistry';
import { ACT_I_MILESTONES, type ActIStoryQuestId } from '../quests/actIQuestChain';
import { CAMPAIGN_QUEST_CATALOG, createCampaignQuestLedger } from '../quests/campaignQuestLedger';
import { VILLAGE_QUESTS, advanceVillageVisit } from '../quests/villageQuests';
import type { WildernessFeature } from '../world/wildernessFeatures';
import {
  SeededRng, createEquipment, deriveStats, isEquipmentSlot, isItem, rollItem, rollItemForBase,
  type Equipment, type EquipmentSlot, type GroundItem, type Item
} from '../data/items';

const FIXED_STEP = 1 / 60;
const MAX_FRAME_SECONDS = 0.1;
const PLAYER_SPEED = 190;
const INVENTORY_SIZE = 24;
const ENEMY_SEPARATION = 44;

const PICKUP_RANGE = 36;
const WILDERNESS_REVEAL_RADIUS=180;
const DUNGEON_REVEAL_RADIUS=145;

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
function cloneItem(item: Item | null): Item | null {
  return item ? { ...item, affixes: item.affixes.map(a => ({ ...a })),
    ...(item.sockets ? { sockets: [...item.sockets] } : {}),
    ...(item.legendaryPower ? { legendaryPower: { ...item.legendaryPower } } : {}) } : null;
}
function cloneEquipment(equipment: Equipment): Equipment {
  return Object.fromEntries(Object.entries(equipment).map(([key, item]) => [key, cloneItem(item)])) as Equipment;
}
function cloneUnit(unit: EnemyUnit): EnemyUnit {
  return {
    actor: { ...unit.actor },
    intent: unit.intent ? { ...unit.intent } : null,
    cooldown: unit.cooldown,
    effects: unit.effects.map(effect => ({ ...effect })),
    ...(unit.abilityCooldowns ? { abilityCooldowns: { ...unit.abilityCooldowns } } : {}),
    ...(unit.summoned ? { summoned: true } : {}),
    ...(unit.elite ? { elite: { ...unit.elite, modifiers: [...unit.elite.modifiers],
      visualTags: [...unit.elite.visualTags] } } : {})
  };
}
function validTransientAim(value: unknown, bounds: {width:number;height:number}): value is SkillAim {
  if (!value || typeof value !== 'object') return false;
  const aim = value as Partial<SkillAim>;
  if (aim.mode === 'SELF') return true;
  if (aim.mode === 'TARGET_ENTITY') {
    return typeof aim.targetId === 'string' && aim.targetId.length > 0 && aim.targetId.length <= 128;
  }
  if (aim.mode === 'AREA' || aim.mode === 'GROUND_POSITION') {
    const point = (aim as { position?: Point }).position;
    return !!point && Number.isFinite(point.x) && Number.isFinite(point.y)
      && point.x >= 0 && point.y >= 0 && point.x <= bounds.width && point.y <= bounds.height;
  }
  if (aim.mode === 'DIRECTION') {
    const point = (aim as { direction?: Point }).direction;
    return !!point && Number.isFinite(point.x) && Number.isFinite(point.y)
      && Math.hypot(point.x,point.y) >= 0.5 && Math.hypot(point.x,point.y) <= 1.1;
  }
  return false;
}

function validActor(actor: ActorSnapshot, id: string, obstacles: readonly Obstacle[],
  navigation: ReturnType<typeof createInteriorSpatialContext>['navigation']): boolean {
  return !!actor && actor.id === id
    && [actor.x, actor.y, actor.health, actor.maxHealth].every(Number.isFinite)
    && actor.maxHealth > 0 && actor.health >= 0 && actor.health <= actor.maxHealth
    && navigation.canOccupy(actor, ACTOR_RADIUS, obstacles)
    && actor.alive === (actor.health > 0);
}

/**
 * Renderer-independent multi-enemy simulation. All damage and attack windows
 * are resolved on fixed ticks; the Phaser scene only visualizes snapshots.
 */

function validWaveBState(s: GameSnapshot, bounds: {width:number;height:number}): boolean {
  if (s.warriorCooldowns !== undefined && (!s.warriorCooldowns ||
    Object.entries(s.warriorCooldowns).some(([id, n]) =>
      !getWarriorAbility(id) || !Number.isFinite(n) || n! < 0 || n! > 360))) return false;
  if (s.warriorAction) {
    const action = s.warriorAction;
    const state = action.timeline;
    if (!getWarriorAbility(action.id) || !state
      || !Number.isSafeInteger(action.hitCount) || action.hitCount < 0 || action.hitCount > 100
      || !Number.isSafeInteger(state.elapsedTicks) || state.elapsedTicks < 0
      || !Number.isSafeInteger(state.windupTicks) || state.windupTicks < 0
      || !Number.isSafeInteger(state.recoveryTicks) || state.recoveryTicks < 0
      || !Number.isSafeInteger(state.sustainTicks) || state.sustainTicks < 0
      || (state.totalTicks !== null && (!Number.isSafeInteger(state.totalTicks) || state.totalTicks < state.elapsedTicks))
      || typeof state.movementLocked !== 'boolean'
      || typeof state.impactEmitted !== 'boolean') return false;
  }
  if (s.classAction) {
    const action = s.classAction;
    const timeline = action.timeline;
    if (!timeline || s.classId === 'WARRIOR' || !['basic', 'skill'].includes(action.kind)
      || (action.paladinAbilityId !== undefined
        && (s.classId !== 'PALADIN' || action.kind !== 'skill'
          || action.slot !== null || !getPaladinAbility(action.paladinAbilityId)))
      || (action.mageAbilityId !== undefined
        && (s.classId !== 'MAGE' || action.kind !== 'skill'
          || action.slot !== null || !getMageSpell(action.mageAbilityId)))
      || (action.necroAbilityId !== undefined
        && (s.classId !== 'NECROMANCER' || action.kind !== 'skill'
          || action.slot !== null || !getNecroSpell(action.necroAbilityId)))
      || (action.rogueAbilityId !== undefined
        && (s.classId !== 'ROGUE' || action.kind !== 'skill'
          || action.slot !== null || !getRogueAbility(action.rogueAbilityId)))
      || (action.warlockAbilityId !== undefined
        && (s.classId !== 'WARLOCK' || action.kind !== 'skill'
          || action.slot !== null || !getWarlockSpell(action.warlockAbilityId)))
      || [action.paladinAbilityId,action.mageAbilityId,action.necroAbilityId,action.rogueAbilityId,action.warlockAbilityId]
        .filter(id=>id!==undefined).length>1
      || (action.kind === 'basic'
        ? action.slot !== null || action.paladinAbilityId !== undefined
          || action.mageAbilityId !== undefined || action.necroAbilityId !== undefined
          || action.rogueAbilityId !== undefined || action.warlockAbilityId !== undefined
        : action.paladinAbilityId !== undefined || action.mageAbilityId !== undefined
          || action.necroAbilityId !== undefined || action.rogueAbilityId !== undefined
          || action.warlockAbilityId !== undefined
          ? action.slot !== null : !isSkillSlot(action.slot))
      || typeof action.targetId !== 'string' && action.targetId !== null
      || (typeof action.targetId === 'string' && action.targetId.length > 128)
      || (action.aim !== undefined && !validTransientAim(action.aim, bounds))
      || timeline.actionId !== (action.kind === 'basic' ? 'basicAttack'
        : action.paladinAbilityId !== undefined
          ? getPaladinAbility(action.paladinAbilityId)?.id
          : action.mageAbilityId !== undefined
            ? getMageSpell(action.mageAbilityId)?.id
            : action.necroAbilityId !== undefined
              ? getNecroSpell(action.necroAbilityId)?.id
              : action.rogueAbilityId !== undefined
                ? getRogueAbility(action.rogueAbilityId)?.id
                : action.warlockAbilityId !== undefined
                  ? getWarlockSpell(action.warlockAbilityId)?.id
                  : SKILLS[s.classId][action.slot as SkillSlot].id)
      || !Number.isSafeInteger(timeline.elapsedTicks) || timeline.elapsedTicks < 0
      || !Number.isSafeInteger(timeline.windupTicks) || timeline.windupTicks < 1
      || !Number.isSafeInteger(timeline.recoveryTicks) || timeline.recoveryTicks < 0
      || timeline.totalTicks === null || !Number.isSafeInteger(timeline.totalTicks)
      || timeline.totalTicks < timeline.elapsedTicks || timeline.totalTicks > 300
      || typeof timeline.impactEmitted !== 'boolean'
      || typeof timeline.movementLocked !== 'boolean') return false;
  }
  if (s.statusEffects === undefined) return true;
  const valid = (values: unknown) => Array.isArray(values) && values.length <= 16
    && values.every(e => e && typeof e.id === 'string' && Object.hasOwn(STATUS_DEFINITIONS, e.id)
      && advanceStatuses([e as StatusInstance], 0).statuses.length === 1);
  return !!s.statusEffects && valid(s.statusEffects.player)
    && !!s.statusEffects.enemies && typeof s.statusEffects.enemies === 'object'
    && !Array.isArray(s.statusEffects.enemies)
    && Object.entries(s.statusEffects.enemies).every(([id, values]) =>
      Array.isArray(s.enemies) && s.enemies.some(unit => unit?.actor?.id === id)
      && valid(values));
}

export class GameSimulation {
  private classId: ClassId = 'WARRIOR';
  private characterId = 'hero';
  private equipment: Equipment = createEquipment();
  private inventory: Array<Item | null> = Array(INVENTORY_SIZE).fill(null);
  private stash: Array<Item | null> = Array(STASH_SIZE).fill(null);
  private stashTabs: StashTabs = emptyStashTabs();
  private itemFlags: Record<string, ItemFlags> = {};
  private rng = new SeededRng();
  private cooldowns: Cooldowns = emptyCooldowns();
  private warriorCooldowns: Partial<Record<WarriorAbilityId, number>> = {};
  private paladinCooldowns: PaladinCooldowns = {};
  private mageCooldowns: MageCooldowns = {};
  private mageZones: MageTimedZone[] = [];
  private necroCooldowns: NecroCooldowns = {};
  private warlockCooldowns: WarlockCooldowns = {};
  private rogueCooldowns: RogueCooldowns = {};
  private rogueStealthSeconds = 0;
  private rogueTraps: RogueTrap[] = [];
  private rogueNextTrapSequence = 1;
  private summons: OwnedSummon[] = [];
  private corpses: CorpseToken[] = [];
  private nextSummonSequence = 1;
  private warriorPending: { id: WarriorAbilityId; targetId: string | null } | null = null;
  private warriorAction: { id: WarriorAbilityId; targetId: string | null; aim?: SkillAim; timeline: CombatTimelineState; hitCount: number } | null = null;
  private classAction: {
    kind: 'basic' | 'skill'; slot: SkillSlot | null; targetId: string | null;
    paladinAbilityId?: PaladinAbilityId;
    mageAbilityId?: MageExtraSpellId;
    necroAbilityId?: NecroExtraSpellId;
    rogueAbilityId?: RogueExtraAbilityId;
    warlockAbilityId?: WarlockExtraSpellId;
    aim?: SkillAim; timeline: CombatTimelineState;
  } | null = null;
  private statusEffects: { player: StatusInstance[]; enemies: Record<string, StatusInstance[]> } = { player: [], enemies: {} };
  private eliteQueue: Array<{ remaining: number; sourceId: string;
    kind: 'pulse' | 'teleport'; position: Point; radius: number;
    multiplier: number; damageType: 'fire' | 'poison' }> = [];
  private effects: ActiveEffects = emptyEffects();
  private world!: WorldLayout;
  private wilderness!: WildernessRuntimeWorld;
  private exterior!: Readonly<Pick<WildernessRuntimeWorld, 'layout' | 'terrain' | 'structures' | 'villages'> & {
    dungeonEntrances: readonly ActIDungeonEntrance[];
    campResidents: readonly WildernessCampResident[];
  }>;
  private zone: ZoneId = 'wilderness';
  private dungeonStage: 0 | 1 = 0;
  private dungeonCleared = false;
  private pendingPortal = false;
  private pendingDungeonEntrance: ActIDungeonEntrance | null = null;
  private dungeonEntrances: ActIDungeonEntrance[] = [];
  private optionalVisit: OptionalDungeonVisit | null = null;
  private optionalDungeonRewards = new Set<OptionalDungeonRewardId>();
  private units: EnemyUnit[] = createPack(0, 1);
  private finiteWilderness: ActIWildernessSession | null = null;
  private wildernessCombat: GameSnapshot['wildernessCombat'];
  private finiteDungeons:ActIDungeonPopulation|null=null;
  private populationCamera:{visible:PopulationViewport;halfX:number;halfY:number}|null=null;
  get finitePopulationEnabled():boolean{return this.finiteWilderness!==null;}
  /** Presentation supplies world-space camera bounds, never actor state. */
  setPopulationCamera(context:{visible:PopulationViewport;halfX:number;halfY:number}|null):void{
    if(context===null){this.populationCamera=null;return;}
    const {visible:b,halfX,halfY}=context;
    if(!b||![b.minX,b.minY,b.maxX,b.maxY,halfX,halfY].every(Number.isFinite)
      ||b.minX>b.maxX||b.minY>b.maxY||halfX<=0||halfY<=0)return;
    this.populationCamera={visible:{...b},halfX,halfY};
  }
  private dungeonCombat=new Map<ActIDungeonId,Omit<DungeonCombatArchive,'enemies'>>();
  private selectedTargetId: string | null = null;
  private quest: QuestProgress = freshQuest();
  private actILedger: QuestLedger = createCampaignQuestLedger(freshQuest())!;
  private storyFeatures: readonly WildernessFeature[] = [];
  private environmentPlan: EnvironmentObject[] = [];
  private environmentUsed = new Set<EnvironmentObjectId>();
  private shrineBlessings: ShrineBlessing[] = [];
  private pendingEnvironmentId: EnvironmentObjectId | null = null;
  private worldEventPlans: WorldEventPlan[] = [];
  private activeWorldEventId: WorldEventId | null = null;
  private cryptTheme: CryptThemePlan | null = null;
  private readonly cryptUsedPropIds = new Set<string>();
  private readonly cryptTriggeredTrapIds = new Set<string>();
  private readonly cryptArmedTraps = new Map<string, number>();
  private readonly miniBossStates = new Map<string, MiniBossState>();
  private readonly defeatedMiniBossIds = new Set<MiniBossId>();
  private readonly activatedCheckpointIds = new Set<RespawnCheckpointId>();
  private respawnAt: RespawnDestination | null = null;
  private respawnProtectionSeconds = 0;
  private hollowKing: HollowKingState | null = null;
  private readonly hollowKingAddActors = new Map<string, string>();
  private readonly hollowKingHazardDelays = new Map<string, number>();
  private pendingCryptPropId: string | null = null;
  private regionSpatial = createRegionSpatialContext({width:WORLD_WIDTH,height:WORLD_HEIGHT},CAMP);
  private interiorSpatial = createInteriorSpatialContext({width:WORLD_WIDTH,height:WORLD_HEIGHT});
  private get areaNavigation() {
    return (this.zone === 'wilderness' ? this.regionSpatial : this.interiorSpatial).navigation;
  }
  private worldIndex: ChunkIndex | null = null;
  private worldFacts: WorldFactLedger | null = null;
  private mapWorld: MapWorldInput | null = null;
  private mapDiscovery: MapDiscoveryState | null = null;
  private dungeonMap: {layout:WorldLayout;input:MapWorldInput;state:MapDiscoveryState}|null=null;
  private dungeonLocalWalls:readonly MapViewport[]|undefined;
  private dungeonSecretBounds:readonly MapViewport[]=[];
  private dungeonExit: Readonly<Point> = CRYPT_EXIT;
  private dungeonInterior?: Parameters<typeof publicDungeonMinimapWalls>[0];
  private interiorPresentation: Readonly<{
    interior: Parameters<typeof publicDungeonMinimapWalls>[0];
    layout: WorldLayout;
    theme: CryptThemePlan | null;
  }> | null = null;
  private dungeonSecretSeen=false;
  private prepareDungeonMinimap(dungeon:Parameters<typeof publicDungeonMinimapWalls>[0]|undefined):void{
    this.dungeonInterior=dungeon;
    this.interiorPresentation=dungeon?{interior:dungeon,layout:this.world,theme:this.cryptTheme}:null;
    this.interiorSpatial=createInteriorSpatialContext(dungeon??{width:WORLD_WIDTH,height:WORLD_HEIGHT});
    this.dungeonLocalWalls=dungeon?publicDungeonMinimapWalls(dungeon):undefined;
    this.dungeonExit=dungeon?.exitPosition??CRYPT_EXIT;
    this.dungeonSecretBounds=dungeon?.rooms.filter(r=>r.type==='secret').map(r=>r.bounds)??[];
    this.dungeonSecretSeen=false;
  }
  private inSecretRoom():boolean{
    return this.dungeonSecretBounds.some(b=>this.player.x>=b.x&&this.player.x<b.x+b.width&&this.player.y>=b.y&&this.player.y<b.y+b.height);
  }
  private questRouteCache: {layout:WorldLayout;from:Point;to:Point;path:Point[]}|null=null;
  /** Renderer-only seed geometry; never included in either persistence contract. */
  private mapTerrain: WildernessRuntimeWorld['terrain'] | null = null;
  private pendingNpc: NpcId | null = null;
  private pendingTown: string | null = null;
  private regionalTownEntries: TownEntry[] = [];
  private villageSafeZones: VillageSanctuary[] = [];
  private inVillageSafety(): boolean { return inVillageSanctuary(this.zone,this.player,this.villageSafeZones); }
  private inSettlementSafety(): boolean {
    return (this.zone === 'wilderness' && distance(this.player,this.world.camp) <= CAMP_RADIUS) || this.inVillageSafety();
  }
  townDialogueEntry(id: string): WildernessCampResident | null {
    return this.exterior.campResidents.find(entry => entry.id === id)
      ?? this.regionalTownEntries.find(entry => entry.id === id) ?? null;
  }
  private dialogueSight(entry: WildernessCampResident): boolean {
    return (!entry.approach && this.exterior.campResidents.includes(entry))
      || this.areaNavigation.hasLineOfSight(this.player, entry.position, this.world.obstacles);
  }
  private canReachDialogue(entry: WildernessCampResident | null): boolean {
    return !!entry && distance(this.player, entry.position) <= entry.interactionRange && this.dialogueSight(entry);
  }
  private followDialogue(entry: WildernessCampResident, speed: number, dt: number): void {
    const clear = this.dialogueSight(entry);
    const target = clear ? entry.position : entry.approach ?? entry.position;
    this.follow(this.player, target, speed, dt, clear ? Math.max(1, entry.interactionRange - 10) : 1, true);
  }
  private pendingSkill: SkillSlot | null = null;
  private pendingAim: SkillAim | null = null;
  private player = spawnPlayer('WARRIOR', this.equipment, { x: 390, y: 470 });
  private groundLoot: GroundItem[] = [];
  private movePath: Point[] = [];
  /** Transient route for all simulation-owned auto-approaches (portal, NPC,
   * loot, enemies and interaction objects). No additional save state. */
  private autoFollowPlan: {
    world: WorldLayout; goal: Point; stop: number; points: Point[];
    stalledTicks: number;
  } | null = null;
  private attackTarget: string | null = null;
  private attackApproachPlan: {
    world: WorldLayout; targetId: string; goal: Point; range: number;
    points: Point[]; stalledTicks: number; retryTicks: number;
  } | null = null;
  private pickupTarget: { id: string; path: Point[] } | null = null;
  private pendingObject: WorldObjectId | null = null;
  private usedObjects = new Set<WorldObjectId>();
  private shield = 0;
  private projectiles: ProjectileSnapshot[] = [];
  private nextProjectileId = 0;
  private movementSpeed = 0;
  private healthRegenCarry = 0;
  private paused = false;
  private kills = 0;
  private wave = 0;
  private level = 1;
  private xp = 0;
  private skillPoints = 0;
  private talentPoints = 0;
  private talentRanks: TalentRanks = {};
  private hotbarLayout: string[] | undefined;
  private buildPresets: BuildPresetSlots = emptyBuildPresets();
  private gold = 75;
  private materials: Materials = {};
  private gems: GemWallet = {};
  private potions: PotionState = freshPotions();
  private resource = CLASSES.WARRIOR.resourceInitial;
  private attackTimer = 0;
  private holdPosition = false;
  private evadeCooldown = 0;
  private respawnTimer = 0;
  private accumulator = 0;
  private readonly events: GameEvent[] = [];

  constructor(seed = 0, private readonly worldFactory = buildWilderness) { this.reset('WARRIOR', seed); }

  private worldForSeed(seed: number): WildernessRuntimeWorld {
    return this.wilderness?.layout.seed === seed && this.wilderness.regionManifest
      ? this.wilderness : this.worldFactory(seed);
  }

  /** Initialize the finite population once after fresh character setup.
   * The live bridge uses this by default; standalone legacy fixtures may
   * still exercise the historical simulation for compatibility. */
  startFinitePopulation(sessionId:string):boolean {
    if(this.finiteWilderness||this.zone!=='wilderness'||this.wave!==0
      ||!this.player.alive||distance(this.player,this.world.camp)>1
      ||this.units.length<PACK_SIZE||this.units.slice(PACK_SIZE).some(u=>u.actor.id!=='morrow_gravebound')
      ||this.units.some(u=>!u.actor.alive||u.actor.health!==u.actor.maxHealth)
      ||this.selectedTargetId!==null||this.attackTarget!==null)return false;
    let session:ActIWildernessSession;
    let dungeons:ActIDungeonPopulation;
    try{
      session=new ActIWildernessSession(this.wilderness,this.level,sessionId);
      dungeons=new ActIDungeonPopulation(this.world.seed,this.level,this.wilderness.dungeonInteriors);
    }catch{return false;}
    this.finiteDungeons=dungeons;
    this.dungeonCombat.clear();
    for(const [i,id] of ACT_I_DUNGEON_IDS.entries()){
      const rng=new SeededRng(((this.world.seed^0x44554e47^Math.imul(i+1,0x9e3779b9))>>>0)||1);
      this.decorateElite(dungeons.units(id)[3]!,2,rng);
    }
    this.finiteWilderness=session;
    const storyBoss=this.units.find(u=>u.actor.id==='morrow_gravebound');
    this.units=session.population.allUnits();
    if(storyBoss)this.units.push(storyBoss);
    this.seedFiniteElites(session);
    this.respawnTimer=0;
    this.reconcileFiniteStarter();
    this.reconcileFiniteHunt();
    // Fresh installed WG8 sessions alone receive a small collision-safe
    // arrival offset. Keep the world camp, sanctuary, NPCs and map facts at
    // their original manifest positions; do not move restored live actors,
    // respawns or waypoint/dungeon arrivals.
    if(this.wilderness.regionManifest){
      const arrival=chooseCampArrival(this.world.camp,this.exterior.campResidents,
        this.areaNavigation,this.world.obstacles);
      this.player.x=arrival.x;this.player.y=arrival.y;
    }
    return true;
  }

  private get finiteZone():boolean {
    return this.zone==='wilderness'&&this.finiteWilderness!==null;
  }

  private get finiteDungeon():boolean{return this.zone==='crypt'&&this.finiteDungeons!==null;}
  private get currentDungeonId():ActIDungeonId{return this.optionalVisit?.identity.dungeonId??'crypt';}
  private get dungeonCanonicalCount():number{return this.finiteDungeon?6:PACK_SIZE;}

  private dungeonState(id:ActIDungeonId):Omit<DungeonCombatArchive,'enemies'>{
    if(this.finiteDungeon&&id===this.currentDungeonId){
      const ids=new Set(this.finiteDungeons!.units(id).map(u=>u.actor.id));
      return {cleared:this.dungeonCleared,hollowKing:this.hollowKing,
        statuses:Object.fromEntries(Object.entries(this.statusEffects.enemies).filter(([id])=>ids.has(id)))};
    }
    return this.dungeonCombat.get(id)??{cleared:false,hollowKing:null,statuses:{}};
  }
  private archiveDungeonCombat():void{
    if(this.finiteDungeon)this.dungeonCombat.set(this.currentDungeonId,structuredClone(this.dungeonState(this.currentDungeonId)));
  }
  private resumeDungeonCombat():void{
    if(!this.finiteDungeon)return;
    const id=this.currentDungeonId;
    this.units=this.finiteDungeons!.units(id);
    this.dungeonStage=1;this.wave=1; // compatibility projection; never a spawn trigger
    const saved=this.dungeonCombat.get(id);
    this.dungeonCleared=saved?.cleared??false;
    this.statusEffects.enemies=structuredClone(saved?.statuses??{});
    if(id==='crypt'){
      const king=this.units.find(u=>u.actor.id==='crypt_lord-4')!;
      // A new arena is initialized only once. Temporary summoned adds are
      // explicitly retired when leaving the area, not recreated as guardians.
      this.hollowKing=saved?.hollowKing??buildHollowKingRuntime(this.world.seed,king.actor.maxHealth,this.dungeonInterior).initial;
      for(const req of this.hollowKing.addRequests)this.hollowKingAddActors.set(req.id,'');
    }
  }
  private snapshotDungeonPopulation():Record<ActIDungeonId,DungeonCombatArchive>{
    const entry=(id:ActIDungeonId):DungeonCombatArchive=>({
      enemies:this.finiteDungeons!.units(id).map(cloneUnit),
      ...structuredClone(this.dungeonState(id))
    });
    return {crypt:entry('crypt'),mine:entry('mine'),cave:entry('cave')};
  }

  private wildernessUnits():EnemyUnit[]{
    return this.finiteWilderness
      ? [...this.finiteWilderness.population.allUnits(),...(this.wildernessCombat?.bosses??[])]
      : createPack(0,this.level,this.world.encounterPositions);
  }

  /** Only persistent wilderness actors cross an area boundary. Event guards
   * and temporary summons retain their explicit encounter reset policy. */
  private archiveWildernessCombat():void{
    if(!this.finiteZone)return;
    const bosses=this.units.filter(u=>!u.summoned&&MINI_BOSS_IDS.includes(u.actor.id as MiniBossId));
    const ids=new Set([...this.finiteWilderness!.population.allUnits(),...bosses].map(u=>u.actor.id));
    this.wildernessCombat={bosses,
      miniBossStates:Object.fromEntries([...this.miniBossStates].filter(([id])=>ids.has(id))),
      statuses:Object.fromEntries(Object.entries(this.statusEffects.enemies).filter(([id])=>ids.has(id)))};
  }

  private resumeWildernessCombat():void{
    if(!this.finiteZone||!this.wildernessCombat)return;
    this.miniBossStates.clear();
    for(const [id,state] of Object.entries(this.wildernessCombat.miniBossStates))this.miniBossStates.set(id,state);
    this.statusEffects.enemies=this.wildernessCombat.statuses;
    this.wildernessCombat=undefined;
  }

  /** Conservative world-space activation; renderer viewport integration is a
   * follow-up. Retain references to all canonical actors in this.units. */
  private activeCombatUnits():EnemyUnit[]{
    if(!this.finiteZone)return this.units;
    const population=this.finiteWilderness!.population;
    const {x,y}=this.player;
    const pins=[this.selectedTargetId,this.attackTarget,...Object.keys(this.statusEffects.enemies),
      ...this.projectiles.map(p=>p.sourceId),...this.summons.map(s=>s.targetId)]
      .filter((id):id is string=>id!==null);
    const camera=this.populationCamera;
    const hx=camera?.halfX??600,hy=camera?.halfY??450;
    const b=camera?.visible;
    // Union the previous camera view with the current hero-centred destination
    // even after movement/waypoint travel inside a fixed simulation step.
    population.refresh({player:this.player,visible:{minX:Math.min(b?.minX??x-hx,x-hx),
      maxX:Math.max(b?.maxX??x+hx,x+hx),minY:Math.min(b?.minY??y-hy,y-hy),
      maxY:Math.max(b?.maxY??y+hy,y+hy)},pinnedMemberIds:pins});
    const canonical=this.finiteWilderness!.homeIndex;
    return [...population.activeUnits(),...this.units.filter(u=>!canonical.has(u.actor.id))];
  }


  /** Rebuild a deterministic world-scoped index without putting world data in character saves. */
  private mapInput(world: WildernessRuntimeWorld): MapWorldInput {
    const waypoint = (world.campResidents ?? getTownManifest()).find(entry => entry.id === 'waypoint_camp');
    return {
      seed: world.layout.seed, worldInstanceId: 'world-' + world.layout.seed + '-hero',
      features: world.features,
      ...(waypoint ? { waypoints: [{
        id: 'town.waypoint', position: { ...waypoint.position },
        presentationKey: waypoint.nameKey
      }] } : {})
    };
  }

  private initWorldSystems(world: WildernessRuntimeWorld): void {
    this.wilderness = world;
    this.dungeonEntrances = planActIDungeonEntrances(world);
    this.exterior = Object.freeze({
      layout: world.layout, terrain: world.terrain, structures: world.structures, villages: world.villages,
      dungeonEntrances: this.dungeonEntrances, campResidents: world.campResidents ?? getTownManifest()
    });
    this.regionalTownEntries = villageTownEntries(world.villages);
    this.villageSafeZones = villageSanctuaries(world);
    const spatial = createRegionSpatialContext(world.terrain, world.layout.camp,
      world.regionManifest?.sites.version, world.layout.obstacles);
    const index = spatial.chunks.createChunkIndex(world);
    const input = this.mapInput(world);
    const initial = spatial.map.createMapDiscovery(input, world.layout.camp, WILDERNESS_REVEAL_RADIUS);
    if (!initial.ok) throw new Error('Cannot initialize wilderness exploration');
    this.regionSpatial = spatial;
    this.worldIndex = index;
    this.worldFacts = spatial.chunks.createWorldFactLedger(index, 'hero');
    this.mapWorld = input;
    this.mapDiscovery = initial.value;
    this.mapTerrain = world.terrain;
    this.worldEventPlans = this.worldEventsFor(world);
    this.environmentPlan = this.environmentFor(world);
    this.pendingEnvironmentId = null;
    this.activeWorldEventId = null;
  }

  private worldEventsFor(world: WildernessRuntimeWorld): WorldEventPlan[] {
    return world.regionManifest?.events.events.map(item=>item.event)
      ?? planWorldEvents(world.layout.seed,world.layout,world.features);
  }

  private environmentFor(world: WildernessRuntimeWorld): EnvironmentObject[] {
    return world.environmentObjects ? [...world.environmentObjects] : planEnvironmentObjects(world.layout.seed,world.layout,world.features);
  }

  private canReachEnvironment(object:EnvironmentObject): boolean {
    return distance(this.player,object.position)<=object.reach
      &&(!this.wilderness.regionManifest||this.areaNavigation.hasLineOfSight(this.player,object.position,this.world.obstacles));
  }

  private installedObjects(world=this.wilderness) {
    return world.regionManifest?.field.objects.map(field=>field.object);
  }

  private installedCheckpoints(world=this.wilderness) {
    const region=world.regionManifest;
    return region?{bounds:region.sites.bounds,town:region.story.campWaypoint.position,shrine:region.field.fieldWaypoint.position}:undefined;
  }

  private regionalActor(id: unknown) {
    const regional=this.finiteZone?this.finiteWilderness?.regional:null;
    return typeof id==='string'&&regional?.policyFor(id)?regional:null;
  }

  /** Stable for the installed world, including while its hero is underground. */
  wildernessPresentation() {
    return this.exterior;
  }

  dungeonExitPosition(): Readonly<Point> { return this.dungeonExit; }

  dungeonPresentation() {
    return this.interiorPresentation;
  }

  /** World facts are idempotent historical observations, not a second reward executor. */
  private recordWorldFact(kind: WorldFactKind, entityId: string): void {
    if (!this.worldIndex || !this.worldFacts) return;
    const fact = this.regionSpatial.chunks.makeWorldFact(this.worldIndex, this.worldFacts.worldInstanceId, kind, entityId);
    this.worldFacts = this.regionSpatial.chunks.applyWorldFact(this.worldIndex, this.worldFacts, fact).state;
  }

  private get questArea():QuestArea {
    return this.zone==='wilderness'?'wilderness':this.optionalVisit?.identity.dungeonId??'crypt';
  }
  private dungeonMapState():{layout:WorldLayout;input:MapWorldInput;state:MapDiscoveryState}|null{
    if(this.dungeonMap?.layout===this.world)return this.dungeonMap;
    const input:MapWorldInput={seed:this.world.seed,worldInstanceId:'dungeon-'+this.questArea,features:[]};
    const initial=this.interiorSpatial.map.createMapDiscovery(input,this.player,DUNGEON_REVEAL_RADIUS);
    return initial.ok?{layout:this.world,input,state:initial.value}:null;
  }
  private observedQuestRoute(target:Readonly<Point>,state:MapDiscoveryState):Point[]{
    const from={x:this.player.x,y:this.player.y},to={...target};
    const navigation=(this.zone==='wilderness'?this.regionSpatial:this.interiorSpatial).navigation;
    let cache=this.questRouteCache;
    if(!cache||cache.layout!==this.world||distance(cache.from,from)>12||distance(cache.to,to)>12){
      cache={layout:this.world,from,to,path:navigation.findPath(from,to,ACTOR_RADIUS,this.world.obstacles)};
      this.questRouteCache=cache;
    }
    // Revalidate every displayed segment from the live position; never reuse a
    // stale path across a corner, layout switch, or newly occupied target.
    const path=cache.path.length?[...cache.path.slice(0,-1),to]:[];
    return knownQuestRoute(from,to,this.world.obstacles,state.revealedCells,path,navigation);
  }
  private questDestinationArea(id:string):QuestArea{
    return ACT_I_MILESTONES.find(beat=>beat.questId===id)?.regionHint==='crypt'?'crypt':'wilderness';
  }
  private dungeonQuestProjection(mode:'world'|'minimap',
    options:Pick<MapProjectionOptions,'zoom'|'center'|'trackedQuestId'>):MapProjection|null{
    const observed=this.dungeonMapState();
    if(!observed)return null;
    const area=this.questArea;
    if(area==='wilderness')return null;
    const id=options.trackedQuestId;
    const status=id?this.questStatus(id):null;
    const open=id&&(status==='active'||status==='ready'||(id===FIRST_QUEST_ID&&status==='available'));
    const leg=open?questTravelLeg(area,this.questDestinationArea(id)):null;
    let target:Readonly<Point>|null=null;
    if(leg==='exit')target=this.portalPosition;
    else if(leg==='objective'&&id==='crypt_lord_fallen'){
      // Stage zero requires the actual surviving guardians before the boss
      // spawns; stage one follows the live story boss, never optional bosses.
      const live=this.aliveEnemies.map(unit=>unit.actor);
      target=this.dungeonStage===0
        ? [...live].sort((a,b)=>distance(a,this.player)-distance(b,this.player))[0]??null
        : live.find(actor=>actor.id==='crypt_lord-4')??null;
    }else if(leg==='objective'&&id==='crypt_descent')target=this.portalPosition;
    const hint=id&&target?{id,status:'active' as const,position:target,
      presentationKey:leg==='exit'?'worldLabels.portalExit':'map.quest'}:null;
    const route=target?this.observedQuestRoute(target,observed.state):[];
    const projection=projectDungeonMap(observed.state,observed.input,this.player,this.world.obstacles,hint,mode,
      mode==='world'?options:{},area,route,
      this.dungeonSecretSeen||this.inSecretRoom()?this.world.obstacles:this.dungeonLocalWalls,this.interiorSpatial.map.projectMap);
    return projection?{...projection,...(leg?{navigationStage:leg}:{})}:null;
  }
  private observeExploration(): void {
    if(!this.player.alive)return;
    if(this.zone==='crypt'){
      const observed=this.dungeonMapState();
      if(!observed)return;
      this.dungeonMap=observed;
      if(this.inSecretRoom())this.dungeonSecretSeen=true;
      const last=observed.state.lastObservedPosition;
      if(last&&distance(last,this.player)<18)return;
      // Only actual position observations, not the route, reveal dungeon cells.
      const next=this.interiorSpatial.map.revealAtPosition(observed.state,this.player,DUNGEON_REVEAL_RADIUS,observed.input);
      if(next.ok)this.dungeonMap={...observed,state:next.value};
      return;
    }
    this.dungeonMap=null;
    if (!this.mapWorld || !this.mapDiscovery) return;
    const previous = this.mapDiscovery;
    const last = previous.lastObservedPosition;
    if (last && distance(last, this.player) < 18) return;
    const next = last && distance(last, this.player) <= 160
      ? this.regionSpatial.map.revealTravelSegment(previous, last, this.player, WILDERNESS_REVEAL_RADIUS, this.mapWorld)
      : this.regionSpatial.map.revealAtPosition(previous, this.player, WILDERNESS_REVEAL_RADIUS, this.mapWorld);
    if (!next.ok) return;
    this.mapDiscovery = next.value;
    for (const id of next.value.discoveredLandmarkIds) {
      if (!previous.discoveredLandmarkIds.includes(id)) {
        this.recordWorldFact('landmarkDiscovered', id);
      }
    }
  }

  /** World map is discovered-only; minimap paints local terrain without awarding discovery. */
  mapProjection(mode: 'world' | 'minimap' = 'world',
    options: Pick<MapProjectionOptions, 'zoom' | 'center' | 'trackedQuestId'> = {}): MapProjection | null {
    if(this.zone==='crypt')return this.dungeonQuestProjection(mode,options);
    if (!this.mapWorld || !this.mapDiscovery) return null;
    const featureIdByQuest: Record<string, string> = {
      trail_of_black_ash: 'act1.corruption_site',
      blighted_pack: 'act1.tainted_beasts',
      forgotten_graves: 'act1.abandoned_graveyard',
      morrow_gravebound: 'act1.grave_warden',
      seal_of_rot: 'act1.evidence_lead',
      crypt_descent: 'act1.crypt_entrance',
      crypt_lord_fallen: 'act1.crypt_entrance'
    };
    const warden = this.townDialogueEntry(WARDEN_ID);
    const hints: MapQuestHint[] = ACT_I_MILESTONES.flatMap(beat => {
      const state = this.actILedger.quests.find(entry => entry.questId === beat.questId);
      if (!state || (state.status !== 'active' && state.status !== 'ready')) return [];
      const featureId = featureIdByQuest[beat.questId];
      return [{
        id: beat.questId, status: 'active' as const,
        ...(featureId ? { featureId } : {}),
        ...(beat.questId === 'vesnas_report' && warden ? { position: warden.position } : {}),
        presentationKey: 'quest.actI.'+beat.questId+'.title'
      }];
    });
    if(this.quest.status==='active'){
      const known=new Set(this.mapDiscovery.revealedCells);
      const enemy=this.aliveEnemies.filter(u=>!u.summoned&&!u.actor.id.startsWith('world-event.')
        &&known.has('fog/'+Math.floor(u.actor.x/80)+'/'+Math.floor(u.actor.y/80)))
        .sort((a,b)=>distance(a.actor,this.player)-distance(b.actor,this.player))[0];
      if(enemy)hints.push({id:FIRST_QUEST_ID,status:'active',position:{x:enemy.actor.x,y:enemy.actor.y},presentationKey:'quest.ashes.title'});
    }
    if (warden && (this.quest.status === 'available' || this.quest.status === 'ready')) hints.push({
      id:FIRST_QUEST_ID,status:'active',position:{...warden.position},presentationKey:'quest.ashes.title'
    });
    for (const quest of VILLAGE_QUESTS) {
      const state = this.questStatus(quest.id);
      if (state !== 'active' && state !== 'ready') continue;
      const target = this.regionalTownEntries.find(entry => entry.id === (state === 'ready' ? quest.giverId : quest.targetId));
      if (target) hints.push({id:quest.id,status:'active',position:{...target.position},
        presentationKey:'quest.village.' + quest.id + '.title'});
    }
    const result = this.regionSpatial.map.projectMap(this.mapDiscovery, this.mapWorld, this.player, hints, { mode,
      ...(mode === 'world' ? options : {trackedQuestId:options.trackedQuestId})
    });
    if (!result.ok) return null;
    const terrainProjection = this.mapTerrain
      ? projectVisibleTerrain(result.value, this.mapTerrain) : result.value;
    const baseProjection = projectDiscoveredDungeonEntrances(terrainProjection,this.dungeonEntrances);
    const selected=baseProjection.navigationTarget;
    const id=options.trackedQuestId;
    const projection:MapProjection={...baseProjection,area:'wilderness',
      ...(id?{navigationStage:questTravelLeg('wilderness',this.questDestinationArea(id))}:{}),
      ...(selected?{navigationRoute:this.observedQuestRoute(selected.position,this.mapDiscovery)}:{})};
    // A historic respawn shrine is also a travel waypoint when actually activated.
    // Derive this marker from the existing seed-scoped checkpoint fact; do not
    // expand mapWorld.waypoints (that would invalidate legacy map fingerprints).
    const shrine = this.activatedCheckpointIds.has('shrine.soul-shrine')
      ? this.wilderness.regionManifest?.field.fieldWaypoint ?? waypointDefinition('shrine.soul-shrine') : null;
    const box = projection.viewport;
    if (!shrine || shrine.position.x < box.x || shrine.position.y < box.y
      || shrine.position.x > box.x + box.width
      || shrine.position.y > box.y + box.height) return projection;
    return { ...projection, markers: [...projection.markers, {
      id: shrine.id, kind: 'waypoint' as const, activated: true,
      position: { ...shrine.position }, presentationKey: shrine.nameKey
    }].sort((a,b) => a.id.localeCompare(b.id)) };
  }

  /** Town activation requires a real physical visit, never a map click. */
  private activateTownWaypoint(): void {
    if (!this.mapDiscovery || !this.mapWorld
      || !this.canReachDialogue(this.townDialogueEntry('waypoint_camp'))) return;
    this.observeExploration();
    const already = this.mapDiscovery.activatedWaypointIds.includes('town.waypoint');
    const result = this.regionSpatial.map.activateMapWaypoint(this.mapDiscovery, 'town.waypoint', this.mapWorld);
    if (!result.ok) return;
    this.mapDiscovery = result.value;
    if (!already) {
      this.recordWorldFact('waypointActivated', 'waypoint_camp');
      this.events.push({ type: 'waypointActivated', id: 'town.waypoint' });
    }
  }

  /** Only previously discovered event anchors may enter the UI projection. */
  private eventViews(): ReturnType<typeof projectWorldEventViews> {
    if (this.zone !== 'wilderness') return [];
    const completed=(this.worldFacts?.entries??[])
      .filter(fact=>fact.kind==='eventCompleted').map(fact=>fact.entityId);
    return projectWorldEventViews(this.worldEventPlans,
      this.mapDiscovery?.discoveredLandmarkIds??[],completed,this.activeWorldEventId,
      this.units.map(unit=>({id:unit.actor.id,alive:unit.actor.alive})));
  }

  /** Simulation-only spawn at an optional seed-validated event marker. */
  private activateNearbyWorldEvent():void {
    if(this.zone!=='wilderness'||!this.player.alive||this.paused||this.inVillageSafety()
      ||this.activeWorldEventId||this.wildernessExtraSlots!==0)return;
    for(const plan of this.worldEventPlans) {
      if(this.worldFacts?.entries.some(fact=>
        fact.kind==='eventCompleted'&&fact.entityId===plan.id)
        ||!this.mapDiscovery?.discoveredLandmarkIds.includes(plan.id)
        ||distance(this.player,plan.position)>plan.triggerRadius
        ||!plan.enemySpawns.every(spawn=>
          this.areaNavigation.canOccupy(spawn.position,ACTOR_RADIUS,this.world.obstacles))
        ||this.groundLoot.length>92)continue;
      this.activeWorldEventId=plan.id;
      for(const [index,spawn] of plan.enemySpawns.entries()) {
        const definition=ENEMY_DEFINITIONS[spawn.type];
        const health=definition.health+Math.max(0,this.level-1)*12;
        this.units.push({
          actor:{id:spawn.id,type:spawn.type,level:this.level,x:spawn.position.x,y:spawn.position.y,
            health,maxHealth:health,alive:true},
          intent:null,cooldown:0.65+index*0.25,effects:[],abilityCooldowns:{}
        });
      }
      this.events.push({type:'worldEventStarted',id:plan.id,kind:plan.kind,
        x:plan.position.x,y:plan.position.y});
      return;
    }
  }

  /**
   * A complete event is a world fact before it is an award. Dead partial
   * event guards never grant per-enemy gold, XP or drops, preventing reload
   * farming. A generated event can never overwrite quest/portal geometry.
   */
  private finishWorldEventIfReady(actorId:string):void {
    const plan=this.worldEventPlans.find(event=>event.id===this.activeWorldEventId);
    if(!plan||!plan.enemySpawns.some(spawn=>spawn.id===actorId)
      ||plan.enemySpawns.some(spawn=>this.units.some(unit=>
        unit.actor.id===spawn.id && unit.actor.alive)))return;
    const enemyIds=new Set(plan.enemySpawns.map(spawn=>spawn.id));
    this.activeWorldEventId=null;
    this.units=this.units.filter(unit=>!enemyIds.has(unit.actor.id));
    for(const id of enemyIds)delete this.statusEffects.enemies[id];
    if(!this.worldIndex||!this.worldFacts)return;
    const fact=this.regionSpatial.chunks.makeWorldFact(this.worldIndex,this.worldFacts.worldInstanceId,
      'eventCompleted',plan.id);
    const applied=this.regionSpatial.chunks.applyWorldFact(this.worldIndex,this.worldFacts,fact);
    if(!applied.changed)return;
    this.worldFacts=applied.state;
    this.kills+=plan.enemySpawns.length; // commit fight kills only with the one-shot fact
    const reward=worldEventReward(plan.kind,this.level);
    if(!reward)return;
    this.gold=Math.min(Number.MAX_SAFE_INTEGER,this.gold+reward.gold);
    for(const [id,quantity] of Object.entries(reward.materials)) {
      const key=id as keyof Materials;
      this.materials[key]=Math.min(1_000_000,(this.materials[key]??0)+quantity);
    }
    this.awardExperience(reward.xp);
    const itemId='world-event-'+this.world.seed+'-'+plan.id.replaceAll('.','_')+'-reward';
    const item=rollItemForBase(reward.itemBaseId,itemId,this.level,'UNCOMMON',
      new SeededRng((this.world.seed ^ (plan.id==='wild.event.1' ? 0x9c13ab : 0x715de4))>>>0),this.classId);
    let grantedId:string|null=null;
    const ownedIds=new Set([...this.inventory,...this.stash,...this.stashTabs.flat(),
      ...Object.values(this.equipment),...this.groundLoot.map(loot=>loot.item)]
      .filter((value):value is Item=>value!==null).map(value=>value.id));
    if(item&&!ownedIds.has(itemId)) {
      const free=this.inventory.findIndex(slot=>slot===null);
      if(free>=0){this.inventory[free]=item;grantedId=item.id;}
      else if(this.groundLoot.length<100
        && this.areaNavigation.canOccupy(plan.position,0,this.world.obstacles)){
        this.groundLoot.push({id:itemId,x:plan.position.x,y:plan.position.y,item});
        this.events.push({type:'loot',id:itemId});
        grantedId=item.id;
      }
    }
    this.events.push({type:'worldEventCompleted',id:plan.id,kind:plan.kind,
      gold:reward.gold,xp:reward.xp,x:plan.position.x,y:plan.position.y,itemId:grantedId});
  }

  /** A stable contract shared by the central click resolver and simulation. */
  private environmentView(): EnvironmentObject[] {
    return this.zone==='wilderness'
      ? visibleEnvironmentObjects(this.environmentPlan,[...this.environmentUsed]) : [];
  }
  private hasShrineBlessing(kind:ShrineBonus):boolean {
    return this.shrineBlessings.some(b=>b.kind===kind&&b.remaining>0);
  }
  /** Commit one-shot world state before loot, buffs, hazards or XP. */
  private tryInteractEnvironment():void {
    const id=this.pendingEnvironmentId;
    if(!id||this.zone!=='wilderness'||!this.player.alive){
      this.pendingEnvironmentId=null;return;
    }
    const object=planEnvironmentInteraction(id,this.environmentPlan,[...this.environmentUsed]);
    if(!object){this.pendingEnvironmentId=null;return;}
    if(!this.canReachEnvironment(object))return;
    const lootId='env-loot-'+object.id;
    if(object.kind==='chest'&&this.groundLoot.length>=100
      &&this.inventory.every(slot=>slot!==null)){
      this.pendingEnvironmentId=null;return;
    }
    this.pendingEnvironmentId=null;
    this.movePath=[];
    this.environmentUsed.add(object.id);
    let gold=0;
    let itemId:string|null=null;
    if(object.kind==='shrine'&&object.shrineBonus) {
      const kind=object.shrineBonus;
      this.shrineBlessings=this.shrineBlessings.filter(b=>b.kind!==kind);
      this.shrineBlessings.push({kind,remaining:SHRINE_DURATION_SECONDS});
    } else if(object.kind==='chest') {
      const id='env_'+this.world.seed+'_'+object.id.replaceAll('.','_');
      const item=rollItemForBase('belt',id,this.level,'COMMON',
        new SeededRng((this.world.seed^0x38e7cd0)>>>0));
      if(item) {
        const free=this.inventory.findIndex(slot=>slot===null);
        if(free>=0){this.inventory[free]=item;itemId=item.id;}
        else if(this.groundLoot.length<100) {
          this.groundLoot.push({id:lootId,x:object.position.x,
            y:object.position.y,item});
          this.events.push({type:'loot',id:lootId});
          itemId=item.id;
        }
      }
      gold=18;
    } else if(object.kind==='barrel')gold=7;
    else if(object.kind==='crate')gold=11;
    else if(object.kind==='hiddenWall')gold=22;
    else if(object.kind==='trap'){
      this.dealPlayerDamage(29+Math.min(70,this.level*2),'physical',object.id);
    }
    if(gold>0)this.gold=Math.min(Number.MAX_SAFE_INTEGER,this.gold+gold);
    if(object.kind==='lore'||object.kind==='hiddenWall'||object.kind==='shrine')
      this.awardExperience(rewardForActivity('exploration',this.level,this.level));
    this.events.push({type:'environmentInteracted',id:object.id,
      kind:object.kind,x:object.position.x,y:object.position.y,gold,itemId});
  }

  /** Separate world-instance persistence; no seed or world facts in CharacterProgress v11. */
  worldProgress(): WorldSessionProgress | null {
    if (!this.mapDiscovery || !this.worldFacts) return null;
    return structuredClone({
      version: 1 as const, seed: this.worldFacts.worldSeed,
      mapDiscovery: this.mapDiscovery, worldFacts: this.worldFacts,
      cryptUsedPropIds: [...this.cryptUsedPropIds],
      cryptTriggeredTrapIds: [...this.cryptTriggeredTrapIds],
      ...(this.optionalDungeonRewards.size ? {optionalDungeonRewardIds:[...this.optionalDungeonRewards]} : {}),
      miniBossDefeatedIds: [...this.defeatedMiniBossIds],
      activatedCheckpointIds: [...this.activatedCheckpointIds],
      ...(this.environmentUsed.size ? {environmentUsedIds:[...this.environmentUsed]} : {})
    });
  }

  restoreWorldProgress(progress: WorldSessionProgress): boolean {
    if (!progress || progress.version !== 1 || !this.mapWorld || !this.worldIndex
      || progress.seed !== this.mapWorld.seed
      || !this.regionSpatial.map.validateMapDiscovery(progress.mapDiscovery, this.mapWorld)
      || !this.regionSpatial.chunks.validateWorldFactLedger(this.worldIndex, progress.worldFacts)) return false;
    if (!validOptionalDungeonRewardIds(progress.optionalDungeonRewardIds ?? [])) return false;
    const theme = buildCryptWorld(progress.seed,this.wilderness.dungeonInteriors?.crypt).theme;
    const allowedProps = new Set(theme.interactables.map(prop => prop.id));
    const allowedTraps = new Set(theme.traps.map(trap => trap.id));
    const used = progress.cryptUsedPropIds ?? [];
    const triggered = progress.cryptTriggeredTrapIds ?? [];
    if (!Array.isArray(used) || used.length > 128
      || new Set(used).size !== used.length || used.some(id => !allowedProps.has(id))
      || !Array.isArray(triggered) || triggered.length > 128
      || new Set(triggered).size !== triggered.length
      || triggered.some(id => !allowedTraps.has(id))) return false;
    const checkpoints = progress.activatedCheckpointIds ?? [];
    if (!validCheckpointIds(checkpoints)
      || !validEnvironmentUsedIds(progress.environmentUsedIds ?? []))return false;
    const defeated = progress.miniBossDefeatedIds ?? [];
    if (!Array.isArray(defeated) || defeated.length > MINI_BOSS_IDS.length
      || new Set(defeated).size !== defeated.length
      || defeated.some(id => !MINI_BOSS_IDS.includes(id))) return false;
    this.defeatedMiniBossIds.clear();
    for (const id of defeated) this.defeatedMiniBossIds.add(id);
    this.units = this.units.filter(unit => !this.defeatedMiniBossIds.has(unit.actor.id as MiniBossId));
    for (const id of defeated) this.miniBossStates.delete(id);
    this.mapDiscovery = structuredClone(progress.mapDiscovery);
    this.worldFacts = structuredClone(progress.worldFacts);
    this.environmentUsed = new Set(progress.environmentUsedIds ?? []);
    this.optionalDungeonRewards = new Set(progress.optionalDungeonRewardIds ?? []);
    this.shrineBlessings = [];
    this.pendingEnvironmentId = null;
    this.activeWorldEventId = null;
    this.units = this.units.filter(unit => !unit.actor.id.startsWith('world-event.'));
    this.activatedCheckpointIds.clear();
    for (const id of checkpoints) this.activatedCheckpointIds.add(id);
    if (this.activatedCheckpointIds.has('shrine.soul-shrine')) {
      this.usedObjects.add('soul-shrine');
    }
    this.cryptUsedPropIds.clear();
    this.cryptTriggeredTrapIds.clear();
    for (const id of used) this.cryptUsedPropIds.add(id);
    for (const id of triggered) this.cryptTriggeredTrapIds.add(id);
    // Already-consumed seeded chest rewards cannot reappear after a reload.
    for (const fact of this.worldFacts.entries) {
      if (fact.kind === 'chestOpened' && getWorldObject(fact.entityId as WorldObjectId, 'wilderness',this.installedObjects())) {
        this.usedObjects.add(fact.entityId as WorldObjectId);
      }
    }
    return true;
  }


  /** Actionable dungeon facts only; decorative theme props never grant loot. */
  cryptInteractables(): CryptInteractable[] {
    if (this.zone !== 'crypt') return [];
    if (this.optionalVisit) return optionalDungeonChestProjection(planOptionalDungeonFeatures(this.optionalVisit.interior,this.optionalVisit.identity.dungeonId),this.optionalVisit.identity.dungeonId,[...this.optionalDungeonRewards]);
    if (!this.cryptTheme) return [];
    return this.cryptTheme.interactables.filter(prop => prop.initiallyVisible
      && !this.cryptUsedPropIds.has(prop.id))
      .map(prop => structuredClone(prop));
  }

  private tryInteractCrypt(): void {
    if (this.zone !== 'crypt' || !this.pendingCryptPropId || !this.player.alive) return;
    const prop = this.cryptInteractables().find(candidate => candidate.id === this.pendingCryptPropId);
    if (!prop) { this.pendingCryptPropId = null; return; }
    if (distance(this.player, prop.position) > prop.reach
      || (this.optionalVisit && !this.areaNavigation.hasLineOfSight(this.player,prop.position,this.world.obstacles))) return;
    this.pendingCryptPropId = null;
    if (this.optionalVisit) {
      const plan=planOptionalDungeonFeatures(this.optionalVisit.interior,this.optionalVisit.identity.dungeonId);
      if (prop.id!==plan.chest.id) return;
      const item=rollOptionalDungeonTreasure(this.world.seed,this.optionalVisit.identity.dungeonId,this.level,this.classId);
      if (!item) return;
      const owned=[...this.inventory,...this.stash,...this.stashTabs.flat(),...Object.values(this.equipment),
        ...this.groundLoot.map(loot=>loot.item)].some(value=>value?.id===item.id);
      const free=this.inventory.findIndex(slot=>slot===null);
      // Do not consume an unclaimed chest when neither inventory nor ground can hold the item.
      if (!owned && free<0 && this.groundLoot.length>=100) return;
      if (!this.claimDungeonReward('treasure')) return;
      this.gold=Math.min(Number.MAX_SAFE_INTEGER,this.gold+plan.gold);
      if (!owned) {
        if (free>=0) this.inventory[free]=item;
        else {
          this.groundLoot.push({id:item.id,x:prop.position.x,y:prop.position.y,item});
          this.events.push({type:'loot',id:item.id});
        }
      }
      this.events.push({type:'cryptInteract',id:prop.id,capability:prop.capability,goldAwarded:plan.gold});
      return;
    }
    // Commit idempotency BEFORE emitting the event/reward. Rendering is a projection only.
    if (this.cryptUsedPropIds.has(prop.id)) return;
    this.cryptUsedPropIds.add(prop.id);
    const goldAwarded = prop.capability === 'lootContainer' ? 35 + 3 * this.level
      : prop.capability === 'breakable' ? 7 : 0;
    this.gold += goldAwarded;
    this.events.push({ type: 'cryptInteract', id: prop.id, capability: prop.capability,
      goldAwarded });
  }

  /** One-shot world hazards give a visible warning and can be dodged before impact. */
  private tickCryptTraps(dt: number): void {
    if (this.zone !== 'crypt' || !this.player.alive) return;
    const optionalId=this.optionalVisit?.identity.dungeonId;
    const traps=this.optionalVisit && optionalId
      ? [planOptionalDungeonFeatures(this.optionalVisit.interior,optionalId).trap] : this.cryptTheme?.traps??[];
    for (const trap of traps) {
      if (optionalId ? this.optionalDungeonRewards.has(optionalDungeonRewardId(optionalId,'trap')!) : this.cryptTriggeredTrapIds.has(trap.id)) continue;
      const remaining = this.cryptArmedTraps.get(trap.id);
      if (remaining === undefined) {
        if (distance(this.player, trap.trigger.center) > trap.trigger.radius) continue;
        this.cryptArmedTraps.set(trap.id, trap.telegraphSeconds);
        this.events.push({ type: 'cryptTrapWindup', id: trap.id,
          x: trap.trigger.center.x, y: trap.trigger.center.y, radius: trap.trigger.radius });
        continue;
      }
      if (remaining > dt) { this.cryptArmedTraps.set(trap.id, remaining - dt); continue; }
      this.cryptArmedTraps.delete(trap.id);
      if (optionalId) {if (!this.claimDungeonReward('trap')) continue;}
      else this.cryptTriggeredTrapIds.add(trap.id);
      if (distance(this.player, trap.trigger.center) > trap.trigger.radius) continue;
      const damage = trap.damage.maxBaseDamage;
      const hit=this.dealPlayerDamage(damage, trap.damage.type, trap.id);
      if (optionalId && hit && this.player.alive && trap.damage.statusId) {
        this.applyCanonicalStatus('player',trap.damage.statusId,trap.id,3,trap.damage.maxDurationSeconds);
      }
      this.events.push({ type: 'cryptTrap', id: trap.id, damage,
        x: trap.trigger.center.x, y: trap.trigger.center.y });
    }
  }

  private get immobilized(): boolean {
    return this.effects.player.some(e => e.id === 'stunned' || e.id === 'rooted')
      || this.statusEffects.player.some(e => e.id === 'stunned' || e.id === 'frozen' || e.id === 'rooted');
  }

  private follow(actor: Point, target: Point, speed: number, dt: number,
    stop = 0, autoRoute = false): void {
    if (actor !== this.player) {
      const id='id' in actor&&typeof actor.id==='string'?actor.id:undefined;
      const regional=this.regionalActor(id);
      if(regional&&id!==undefined){
        const amount=Math.min(speed*dt, distance(actor,target)-stop);
        if(amount>0)regional.tryStep(id,target,amount);
        return;
      }
      moveToward(actor, target, speed, dt, stop, this.world.obstacles, false, this.areaNavigation);
      return;
    }
    if (this.immobilized) { this.movementSpeed = 0; return; }
    // Existing click-to-move and combat AI already pass A* waypoints to
    // follow(). Do not run a SECOND pathfinder on those turning points:
    // snapping a changing enemy/waypoint to stale cached grid centers can
    // strand a melee character just outside attack range.
    if (!autoRoute) {
      this.autoFollowPlan = null;
      const left = Math.max(0, distance(actor, target) - stop);
      this.movementSpeed = nextMoveSpeed(this.movementSpeed, speed, left, dt);
      moveToward(actor, target, this.movementSpeed, dt, stop, this.world.obstacles, false, this.areaNavigation);
      if (left <= 0.01) this.movementSpeed = 0;
      return;
    }
    if (distance(actor, target) <= stop) { this.movementSpeed = 0; return; }

    // Direct movement with collision sliding alone can pin the hero against
    // a convex corner indefinitely. Reuse a deterministic, clearance-aware
    // route until its target or the active world changes; never A* each tick.
    const navigation = this.areaNavigation;
    const obstacles = this.world.obstacles;
    const clearTo = (point: Point) => navigation.movementSegmentClear(actor, point, obstacles);
    const cached = this.autoFollowPlan;
    // Auto-attacks and mobile enemies continuously move their aim point.
    // A cached final waypoint must never leave the hero just outside attack
    // reach while the target drifts inside the path-cache tolerance.
    const staleFinal = cached && cached.points.length === 1
      && distance(actor, cached.points[0]!) <= Math.max(8, cached.stop + 2)
      && distance(actor, target) > stop + 1
      && distance(cached.goal, target) > 0.5;
    if (!cached || cached.world !== this.world || cached.stop !== stop
      || distance(cached.goal, target) > (stop > 0 ? 6 : 12)
      || staleFinal) {
      this.autoFollowPlan = {
        world: this.world, goal: { ...target }, stop,
        points: navigation.findMovementPath(actor, target, ACTOR_RADIUS, obstacles),
        stalledTicks: 0
      };
    }
    const plan = this.autoFollowPlan!;
    // Only retire a nearby turning point when the next swept segment is
    // clear from the real actor position. Otherwise reach the corner exactly.
    while (plan.points.length > 1 && distance(actor, plan.points[0]!) <= 8
      && clearTo(plan.points[1]!)) {
      plan.points.shift();
    }
    const waypoint = plan.points[0];
    if (!waypoint) { this.movementSpeed = 0; return; }
    const reach = plan.points.length === 1 ? stop : 0;
    const left = Math.max(0, distance(actor, waypoint) - reach);
    this.movementSpeed = nextMoveSpeed(this.movementSpeed, speed, left, dt);
    const previous = { ...actor };
    const amount = Math.min(this.movementSpeed * dt, left);
    if (amount > 0 && clearTo(waypoint)) {
      if (reach === 0 && amount >= left) {
        // Avoid stopping infinitesimally short of a tangent corner. This is
        // exact arrival inside the normal per-tick budget, not a teleport.
        actor.x = waypoint.x;
        actor.y = waypoint.y;
      } else {
        navigation.moveActor(actor, waypoint, amount, ACTOR_RADIUS, obstacles);
      }
    }
    if (plan.points.length > 1 && distance(actor, waypoint) <= 8
      && clearTo(plan.points[1]!)) {
      plan.points.shift();
    }
    // Replan even near a blocked turning point, using the actual position
    // and the same swept-path contract instead of repeating a coarse route.
    if ((left > 0 || plan.points.length > 1) && distance(actor, previous) < 0.05) {
      if (++plan.stalledTicks >= 12) {
        plan.points = navigation.findMovementPath(actor, target, ACTOR_RADIUS, obstacles);
        plan.goal = { ...target };
        plan.stalledTicks = 0;
      }
    } else plan.stalledTicks = 0;
    if (plan.points.length === 1 && distance(actor, target) <= stop + 0.01) {
      this.movementSpeed = 0;
    }
  }

  /** Moving targets are not static waypoints: don't brake to a crawl just
   * outside attack reach. Preserve acceleration and collision, never sprint
   * faster than the character's normal move speed. */
  private pursueDirect(target:Point,stop:number,speed:number,dt:number):void {
    const left=distance(this.player,target)-stop;
    if(left<=0){this.movementSpeed=0;return;}
    this.autoFollowPlan=null;
    this.movementSpeed=Math.min(speed,this.movementSpeed+850*dt);
    moveToward(this.player,target,this.movementSpeed,dt,stop,this.world.obstacles,false,this.areaNavigation);
  }

  /** Auto melee attacks can take a short normal-speed step during windup.
   * Manual attacks, ranged casts, recovery, hold-position and CC stay locked. */
  private pursueBasicWindup(dt:number):boolean{
    if(this.holdPosition||this.immobilized||!this.attackTarget)return false;
    const melee=this.classId==='WARRIOR'||this.classId==='PALADIN'
      ||(this.classId==='ROGUE'&&!this.rogueRangedWeapon());
    if(!melee)return false;
    const action=this.warriorAction?.id==='basicAttack'?this.warriorAction
      :this.classAction?.kind==='basic'?this.classAction:null;
    if(!action||action.targetId!==this.attackTarget||action.timeline.phase!=='windup')return false;
    const target=this.units.find(u=>u.actor.alive&&u.actor.id===action.targetId)?.actor;
    // Never chase through a wall during a committed swing.
    if(!target||!this.areaNavigation.canApproachAttackDirectly(this.player,target,40,this.world.obstacles))return false;
    const haste=getStatusModifiers(this.statusEffects.player).moveSpeed??0;
    const speed=PLAYER_SPEED*(this.currentStats().moveSpeed/100)*Math.max(.25,Math.min(1.6,1+haste));
    this.pursueDirect(target,36,speed,dt);
    return true;
  }

  /** Cache only obstructed basic-attack approaches. */
  private followAttackApproach(target: EnemySnapshot, range: number, speed: number, dt: number): void {
    if (this.immobilized) { this.movementSpeed = 0; return; }
    if (this.areaNavigation.canApproachAttackDirectly(this.player, target, range, this.world.obstacles)) {
      this.attackApproachPlan = null;
      this.pursueDirect(target, Math.max(0,range-4), speed,dt);
      return;
    }
    const cached = this.attackApproachPlan;
    if (!cached || cached.world !== this.world || cached.targetId !== target.id
      || cached.range !== range || distance(cached.goal, target) > 12
      || cached.stalledTicks >= 15 || (!cached.points.length && cached.retryTicks >= 30)) {
      this.attackApproachPlan = {
        world: this.world, targetId: target.id, goal: { x: target.x, y: target.y }, range,
        points: this.areaNavigation.findAttackApproachPath(this.player, target, range, this.world.obstacles),
        stalledTicks: 0, retryTicks: 0
      };
    }
    const plan = this.attackApproachPlan!;
    const point = plan.points[0];
    if (!point) { plan.retryTicks++; this.movementSpeed = 0; return; }
    const before = { ...this.player };
    this.follow(this.player, point, speed, dt);
    if (distance(this.player, point) <= 0.1) {
      plan.points.shift();
      plan.stalledTicks = 0;
      plan.retryTicks = 30;
    } else if (distance(this.player, before) < 0.05) plan.stalledTicks++;
    else plan.stalledTicks = 0;
  }

  private get focusedUnit(): EnemyUnit {
    const nearest=(this.finiteZone||this.finiteDungeon)?this.units.filter(u=>u.actor.alive).reduce<EnemyUnit|undefined>((best,u)=>
      !best||distance(this.player,u.actor)<distance(this.player,best.actor)?u:best,undefined):undefined;
    return this.units.find(unit => unit.actor.id === this.selectedTargetId && unit.actor.alive)
      ?? nearest ?? this.units.find(unit => unit.actor.alive)
      ?? this.units[0]!;
  }
  private get enemy(): EnemySnapshot {
    return this.focusedUnit.actor;
  }
  private get aliveEnemies(): EnemyUnit[] {
    return this.units.filter(unit => unit.actor.alive);
  }

  /** One quest ledger owns both the historic quest and Act I objectives. */
  private questStatus(id: string) {
    return this.actILedger.quests.find(entry => entry.questId === id)?.status;
  }

  private commitQuestTransition(transition: QuestTransition | null, questId: string): boolean {
    if (!transition?.changed) return false;
    const reward = transition.rewardPlan;
    if (reward && this.gold > Number.MAX_SAFE_INTEGER - reward.gold) return false;
    const previous = this.quest;
    const previousHunt=this.questStatus('blighted_pack');
    const previousKing=this.questStatus('crypt_lord_fallen');
    this.actILedger = transition.ledger;
    const first = this.actILedger.quests[0];
    const legacy = first && firstQuestFromLedger({ quests: [first] });
    if (legacy) this.quest = legacy;
    if (this.quest.status !== previous.status || this.quest.defeated !== previous.defeated) {
      this.events.push({ type: 'questUpdated', status: this.quest.status, defeated: this.quest.defeated });
    }
    const current = this.actILedger.quests.find(entry => entry.questId === questId);
    if (current) this.events.push({ type: 'actIQuestUpdated', questId, status: current.status });
    if (reward) {
      this.gold += reward.gold;
      this.awardExperience(reward.questId === FIRST_QUEST_ID
        ? Math.max(reward.xp, rewardForActivity('quest', this.level, this.level))
        : reward.xp);
      const next = ACT_I_MILESTONES.find(beat => beat.prerequisiteQuestId === reward.questId);
      if (next) this.commitQuestTransition(
        acceptQuest(CAMPAIGN_QUEST_CATALOG, this.actILedger, next.questId), next.questId
      );
      if (reward.questId === 'forgotten_graves') this.spawnMorrow();
    }
    if(previous.status!=='active'&&this.quest.status==='active')this.reconcileFiniteStarter();
    if(previousHunt!=='active'&&this.questStatus('blighted_pack')==='active')this.reconcileFiniteHunt();
    if(previousKing!=='active'&&this.questStatus('crypt_lord_fallen')==='active'
      &&this.finiteDungeons?.units('crypt').some(u=>u.actor.id==='crypt_lord-4'&&!u.actor.alive&&u.actor.health===0))
      this.storyEvent('crypt_lord_fallen','crypt_lord_slain','crypt_lord_defeat');
    return true;
  }

  /** Reconcile only canonical finite deaths, including kills before acceptance.
   * The ledger deduplicates by session and member; no kill rewards are replayed. */
  private reconcileFiniteStarter():void {
    if(!this.finiteZone||this.quest.status!=='active')return;
    const session=this.finiteWilderness!;
    for(const u of session.population.allUnits()){
      if(this.quest.status!=='active')break;
      if(u.actor.alive||u.actor.health!==0)continue;
      const occurrence='first-'+session.sessionId+'-'+u.actor.id;
      this.commitQuestTransition(advanceObjective(CAMPAIGN_QUEST_CATALOG,this.actILedger,
        FIRST_QUEST_ID,'enemy_defeated',occurrence),FIRST_QUEST_ID);
    }
  }

  private reconcileFiniteHunt():void {
    if(!this.finiteZone)return;
    for(const id of this.finiteWilderness!.huntCredits(this.actILedger))
      this.storyEvent('blighted_pack','infected_beast_slain',id);
  }

  private storyEvent(questId: ActIStoryQuestId, eventId: string, occurrenceId: string): void {
    if (this.questStatus(questId) !== 'active') return;
    this.commitQuestTransition(
      advanceObjective(CAMPAIGN_QUEST_CATALOG, this.actILedger, questId, eventId, occurrenceId), questId
    );
    // Authoritative discovery/kill/zone events can complete world objectives.
    // Vesna's final report requires a deliberate return and a dialogue turn-in.
    if (questId !== 'vesnas_report' && this.questStatus(questId) === 'ready') {
      this.commitQuestTransition(turnInQuest(CAMPAIGN_QUEST_CATALOG, this.actILedger, questId), questId);
    }
  }

  private recordVillageVisit(entry: TownEntry): void {
    if (this.zone !== 'wilderness' || !this.player.alive || !this.canReachDialogue(entry)) return;
    const quest = VILLAGE_QUESTS.find(q => q.targetId === entry.id);
    if (!quest) return;
    this.commitQuestTransition(advanceVillageVisit(CAMPAIGN_QUEST_CATALOG, this.actILedger,
      entry.id, `village_visit_${quest.id}`), quest.id);
  }

  private recordVesnaReport(): void {
    this.storyEvent('vesnas_report', 'act_i_report_delivered', 'vesna_report');
  }

  /** The seal's evidence must be inspected, not completed merely by walking past. */
  private activeStoryEvidence(): {position:Point;hitRadius:number}|undefined {
    if(this.zone!=='wilderness'||this.questStatus('seal_of_rot')!=='active')return undefined;
    const marker=this.storyFeatures.find(f=>f.id==='act1.evidence_lead');
    return marker?{position:{...marker.position},hitRadius:marker.radius}:undefined;
  }

  private canInspectStoryEvidence(): boolean {
    if (this.zone !== 'wilderness' || !this.player.alive || this.paused
      || this.questStatus('seal_of_rot') !== 'active') return false;
    const marker = this.storyFeatures.find(feature => feature.id === 'act1.evidence_lead');
    return !!marker && distance(this.player, marker.position) <= marker.radius + 18
      && this.areaNavigation.hasLineOfSight(this.player,marker.position,this.world.obstacles);
  }

  private discoverStoryLocations(): void {
    if (this.zone !== 'wilderness' || !this.player.alive) return;
    const sites = [
      ['trail_of_black_ash', 'act1.corruption_site', 'corruption_traced'],
      ['forgotten_graves', 'act1.abandoned_graveyard', 'graveyard_found']
    ] as const;
    for (const [questId, featureId, eventId] of sites) {
      if (this.questStatus(questId) !== 'active') continue;
      const marker = this.storyFeatures.find(feature => feature.id === featureId);
      if (marker && distance(this.player, marker.position) <= marker.radius + 18) {
        this.storyEvent(questId, eventId, 'feature_' + marker.id.replaceAll('.', '_'));
      }
    }
  }


  /** Legacy extra budget is separate from the canonical roster; the future
   * session roster can be supplied here without changing event/boss callers. */
  private get wildernessExtraSlots():number {
    const slots=encounterSlots(this.units,this.wave,this.finiteWilderness?.manifest);
    return this.finiteZone?slots.extra-this.units.filter(u=>!u.summoned&&MINI_BOSS_IDS.includes(u.actor.id as MiniBossId)).length:slots.extra;
  }
  /** Finite summons use free stable slots, not the current array index. */
  private nextEnemySummonId():string {
    if(!this.finiteZone)return 'summon-'+this.wave+'-'+this.units.length;
    for(let slot=0;slot<2;slot++){
      const id='summon-0-'+slot;
      if(!this.units.some(u=>u.actor.id===id))return id;
    }
    throw new Error('Finite summon capacity exhausted');
  }
  /** Distinct optional encounters use existing, seeded reachable wilderness features. */
  private spawnOptionalMiniBosses(): void {
    if (this.zone !== 'wilderness' || !this.player.alive) return;
    const placements: readonly { id: MiniBossId; featureId: string }[] = [
      { id: 'bandit_captain', featureId: 'wild.encounter.1' },
      { id: 'brood_mother', featureId: 'wild.encounter.2' },
      { id: 'corrupted_knight', featureId: 'wild.poi.1' }
    ];
    for (const placement of placements) {
      const marker = this.storyFeatures.find(feature => feature.id === placement.featureId);
      if (!marker || this.defeatedMiniBossIds.has(placement.id)) continue;
      const unit = this.units.find(value => value.actor.id === placement.id);
      if (unit) {
        if (!this.finiteZone && distance(this.player, unit.actor) > 650) {
          // Evict unengaged offscreen unique AI without converting it into a kill.
          this.units = this.units.filter(value => value !== unit);
          this.miniBossStates.delete(placement.id);
        }
        continue;
      }
      if (distance(this.player, marker.position) > 320 || (!this.finiteZone && this.wildernessExtraSlots >= 2)
        || !this.areaNavigation.canOccupy(marker.position, ACTOR_RADIUS, this.world.obstacles)) continue;
      const def = getMiniBossDefinition(placement.id);
      const state = createMiniBossState(placement.id, placement.id);
      if (!def || !state) continue;
      const maxHealth = Math.round(def.baseHealth + Math.max(0, this.level - 1) * 24);
      this.units.push({
        actor: { id: placement.id, type: def.enemyType, level:this.level, ...marker.position,
          health: maxHealth, maxHealth, alive: true },
        cooldown: 0.9, intent: null, effects: [], abilityCooldowns: {}
      });
      this.miniBossStates.set(placement.id, state);
    }
  }


  /** An enemy attack is resolved only after Agent33 has finished its visual warning. */
  private hollowKingHit(geometry: HollowKingGeometry): boolean {
    if (!this.player.alive || this.zone !== 'crypt') return false;
    const dx = this.player.x - geometry.position.x;
    const dy = this.player.y - geometry.position.y;
    if (Math.hypot(dx, dy) > geometry.radius + ACTOR_RADIUS * 0.3) return false;
    if (geometry.shape === 'circle') return true;
    const angle = Math.atan2(dy, dx);
    const difference = Math.atan2(Math.sin(angle - geometry.angleRadians),
      Math.cos(angle - geometry.angleRadians));
    return Math.abs(difference) <= geometry.arcDegrees * Math.PI / 360;
  }

  private hollowKingAction(action: HollowKingActionPlan, phase: number): void {
    const boss = this.units.find(unit => unit.actor.id === 'crypt_lord-4');
    if (!boss) return;
    if (action.type === 'hitWindow') {
      if (this.hollowKingHit(action.geometry)) {
        this.dealPlayerDamage(action.maxDamage, 'shadow', boss.actor.id);
      }
    } else if (action.type === 'spawnAdd') {
      const add = action.add;
      // The planner reserves the ID until the authoritative actor is retired.
      if (this.units.length >= this.dungeonCanonicalCount + 2
        || !this.areaNavigation.canOccupy(add.position, ACTOR_RADIUS, this.world.obstacles)) {
        this.hollowKingAddActors.set(add.id, '');
      } else {
        const base = ENEMY_DEFINITIONS.skeleton;
        const index = this.units.length;
        const actorId = 'summon-' + this.wave + '-' + index;
        this.units.push({
          actor: { id: actorId, type: 'skeleton', level:1, x: add.position.x, y: add.position.y,
            health: base.health, maxHealth: base.health, alive: true },
          summoned: true, intent: null, cooldown: 0.8, effects: [], abilityCooldowns: {}
        });
        this.hollowKingAddActors.set(add.id, actorId);
      }
    }
    if (action.type === 'intro' || action.type === 'phaseChanged'
      || action.type === 'telegraph' || action.type === 'hitWindow'
      || action.type === 'hazardStart' || action.type === 'hazardExpire'
      || action.type === 'spawnAdd') {
      const point = action.type === 'telegraph' ? action.warning.geometry.position
        : action.type === 'hitWindow' ? action.geometry.position
        : action.type === 'hazardStart' ? action.hazard.position
        : action.type === 'spawnAdd' ? action.add.position : boss.actor;
      const radius = action.type === 'telegraph' ? action.warning.geometry.radius
        : action.type === 'hitWindow' ? action.geometry.radius
        : action.type === 'hazardStart' ? action.hazard.radius : 72;
      this.events.push({ type: 'hollowKingCue', kind: action.type,
        x: point.x, y: point.y, radius, phase,
        ...(action.type === 'telegraph' ? { ability: action.warning.ability }
          : action.type === 'hitWindow' ? { ability: action.ability } : {}) });
    }
  }

  /** Reusable pure phase machine; simulation alone owns actual damage and adds. */
  private updateHollowKing(unit: EnemyUnit, dt: number): void {
    if (!unit.actor.alive || !this.player.alive || this.zone !== 'crypt'
      || this.dungeonStage !== 1) return;
    if (!this.hollowKing) {
      this.hollowKing = buildHollowKingRuntime(this.world.seed, unit.actor.maxHealth,this.dungeonInterior).initial;
    }
    const state = this.hollowKing;
    const arena = state.arena;
    // Outside the arena the king is dormant; the return portal is never locked.
    if (this.player.x < arena.bounds.x + ACTOR_RADIUS
      || this.player.y < arena.bounds.y + ACTOR_RADIUS
      || this.player.x > arena.bounds.x + arena.bounds.width - ACTOR_RADIUS
      || this.player.y > arena.bounds.y + arena.bounds.height - ACTOR_RADIUS) return;
    const acknowledged: string[] = [];
    for (const [id, actorId] of this.hollowKingAddActors) {
      if (!state.addRequests.some(req => req.id === id)) {
        this.hollowKingAddActors.delete(id);
      } else if (!actorId || !this.units.some(other =>
        other.actor.id === actorId && other.actor.alive)) {
        acknowledged.push(id);
      }
    }
    // Dead summoned bodies are not persistent entities and free add actor budget.
    while (this.units.length > this.dungeonCanonicalCount && this.units[this.units.length - 1]?.summoned
      && !this.units[this.units.length - 1]!.actor.alive) this.units.pop();
    const result = stepHollowKing(state, {
      expectedRevision: state.revision, deltaSeconds: dt,
      currentHealth: unit.actor.health, target: { x: this.player.x, y: this.player.y },
      actorId: 'crypt_lord-4', resolvedAddIds: acknowledged
    });
    if (!result.ok) return;
    this.hollowKing = result.state;
    for (const id of acknowledged) this.hollowKingAddActors.delete(id);
    for (const action of result.actions) this.hollowKingAction(action, result.state.phase);
    for (const hazard of result.state.hazards) {
      const remaining = Math.max(0, (this.hollowKingHazardDelays.get(hazard.id) ?? 0) - dt);
      if (distance(this.player, hazard.position) <= hazard.radius && remaining === 0) {
        this.dealPlayerDamage(7 + result.state.phase * 2, 'shadow', unit.actor.id);
        this.hollowKingHazardDelays.set(hazard.id, 0.8);
      } else this.hollowKingHazardDelays.set(hazard.id, remaining);
    }
    const active = new Set(result.state.hazards.map(h => h.id));
    for (const id of this.hollowKingHazardDelays.keys()) {
      if (!active.has(id)) this.hollowKingHazardDelays.delete(id);
    }
  }

  private miniBossArena(id: MiniBossId, position: Point): { center: Point; radius: number } {
    const featureId = id === 'morrow_gravebound' ? 'act1.grave_warden'
      : id === 'bandit_captain' ? 'wild.encounter.1'
        : id === 'brood_mother' ? 'wild.encounter.2' : 'wild.poi.1';
    return { center: { ...(this.storyFeatures.find(feature => feature.id === featureId)?.position
      ?? position) }, radius: 320 };
  }

  private miniBossHit(unit: EnemyUnit, action: Extract<MiniBossActionPlan, { kind: 'telegraph' | 'impact' }>): boolean {
    const player = this.player, boss = unit.actor;
    if (!player.alive) return false;
    const dist = distance(player, action.point);
    if (action.shape === 'circle') return dist <= action.radius;
    if (distance(player, boss) > action.range) return false;
    const dx = action.point.x - boss.x, dy = action.point.y - boss.y;
    const length = Math.hypot(dx, dy);
    if (length < 1) return false;
    const px = player.x - boss.x, py = player.y - boss.y;
    const along = (px * dx + py * dy) / length;
    const side = Math.abs(px * dy - py * dx) / length;
    return along >= 0 && along <= action.range
      && side <= (action.shape === 'line' ? action.radius : Math.max(18, along * 0.58));
  }

  /** Only gameplay simulation executes Agent32 action plans, never the renderer. */
  private updateMiniBoss(unit: EnemyUnit, dt: number): void {
    const actor = unit.actor;
    const state = this.miniBossStates.get(actor.id);
    if (!state || !actor.alive || distance(this.player, actor) > 490
      || (this.inSettlementSafety())) return;
    if (this.statusEffects.enemies[actor.id]?.some(effect =>
      effect.id === 'stunned' || effect.id === 'frozen')) return;
    const result = stepMiniBoss(state, {
      deltaSeconds: dt, health: actor.health, maxHealth: actor.maxHealth,
      alive: true, position: { x: actor.x, y: actor.y },
      target: this.player.alive ? { x: this.player.x, y: this.player.y,
        id: 'hero', alive: true } : null,
      arena: this.miniBossArena(state.bossId, actor)
    });
    if (!result) return;
    this.miniBossStates.set(actor.id, result.state);
    for (const action of result.actions) {
      const point = 'point' in action ? action.point : actor;
      const radius = 'radius' in action ? action.radius : 72;
      this.events.push({ type: 'miniBossCue', enemyId: actor.id, bossId: state.bossId,
        kind: action.kind, ...('abilityId' in action ? { abilityId: action.abilityId } : {}),
        x: point.x, y: point.y, radius, phase: result.state.phase,
        ...((action.kind === 'telegraph' || action.kind === 'impact') ? {
          shape: action.shape, range: action.range,
          origin: { x: actor.x, y: actor.y }, durationSeconds: action.durationSeconds
        } : {}) });
      if (action.kind === 'impact') {
        if (this.miniBossHit(unit, action)
          && (action.effect === 'damage' || action.effect === 'control'
            || action.effect === 'hazard' || action.effect === 'charge')) {
          const type: DamageType = state.bossId === 'morrow_gravebound' ? 'shadow'
            : state.bossId === 'brood_mother' ? 'poison' : 'physical';
          this.dealPlayerDamage(12 + this.level * 2 + (result.state.phase === 2 ? 5 : 0),
            type, actor.id);
        }
      } else if (action.kind === 'support') {
        const hp = resolveHealing(actor.health, actor.maxHealth, 24);
        actor.health = hp.health;
      } else if (action.kind === 'summon') {
        if ((this.zone === 'wilderness' ? this.wildernessExtraSlots >= 2 : this.units.length >= this.dungeonCanonicalCount + 2)
          || !this.areaNavigation.canOccupy(action.point, ACTOR_RADIUS, this.world.obstacles)) continue;
        const def = ENEMY_DEFINITIONS[action.enemyType];
        this.units.push({
          actor: { id: this.nextEnemySummonId(), type: action.enemyType, level:1,
            x: action.point.x, y: action.point.y,
            health: def.health, maxHealth: def.health, alive: true },
          summoned: true, intent: null, cooldown: 0.7, effects: [], abilityCooldowns: {}
        });
      } else if (action.kind === 'move') {
        const path = this.areaNavigation.findPath(actor, action.point, ACTOR_RADIUS, this.world.obstacles);
        if (path.length) this.follow(actor, path[0]!, ENEMY_DEFINITIONS[actor.type].speed, dt, 65);
      }
    }
  }

  /** A unique, combat-ready named foe uses existing wraith tactics and art. */
  private spawnMorrow(): void {
    if (this.defeatedMiniBossIds.has('morrow_gravebound')
      || this.zone !== 'wilderness' || this.questStatus('morrow_gravebound') !== 'active'
      || this.units.some(unit => unit.actor.id === 'morrow_gravebound')) return;
    // Optional bosses can occupy both extra actor slots before the graveyard
    // objective unlocks. A required story encounter must never be blocked by
    // an unrelated optional fight: retire a dead optional first, otherwise an
    // unselected living optional. This is world streaming, NOT a kill: do not
    // record a defeat or grant loot/XP. World-event guards and summons
    // keep their slots and identities when Morrow uses the story reserve.
    if (!this.finiteZone && this.wildernessExtraSlots >= 2 && !this.units.some(unit => unit.summoned)) {
      const optional = (unit: EnemyUnit) =>
        !unit.summoned && unit.actor.id !== 'morrow_gravebound'
        && MINI_BOSS_IDS.includes(unit.actor.id as MiniBossId);
      const dead = this.units.findIndex(unit =>
        optional(unit) && !unit.actor.alive);
      const unselected = this.units.findIndex(unit =>
        optional(unit) && unit.actor.id !== this.selectedTargetId);
      const anyOptional = this.units.findIndex(optional);
      const retireIndex = dead >= 0 ? dead
        : unselected >= 0 ? unselected : anyOptional;
      if (retireIndex >= 0) {
        const [retired] = this.units.splice(retireIndex, 1);
        if (retired) {
          this.miniBossStates.delete(retired.actor.id);
          delete this.statusEffects.enemies[retired.actor.id];
          if (this.selectedTargetId === retired.actor.id) this.selectedTargetId = null;
          if (this.attackTarget === retired.actor.id) this.attackTarget = null;
        }
      }
    }
    if (!this.finiteZone && this.wildernessExtraSlots > 2) return;
    const spawn = this.wilderness.regionManifest?.population.morrow.spawn
      ?? this.storyFeatures.find(feature => feature.id === 'act1.grave_warden')?.position;
    if (!spawn) return;
    const health = 270 + Math.max(0, this.level - 1) * 24;
    this.units.push({
      actor: { id: 'morrow_gravebound', type: 'wraith', level:this.level,
        x: spawn.x, y: spawn.y,
        health, maxHealth: health, alive: true },
      intent: null, cooldown: 0.85, effects: [], abilityCooldowns: {}
    });
    const miniState = createMiniBossState('morrow_gravebound', 'morrow_gravebound');
    if (miniState) this.miniBossStates.set('morrow_gravebound', miniState);
  }


  /** The only recovery path from death: keep character/world facts, reset combat. */
  private respawnPlayer(): void {
    if (this.player.alive) return;
    const fromZone = this.zone;
    this.archiveDungeonCombat();
    this.archiveWildernessCombat();
    const seed = this.world.seed;
    const wilderness = this.wilderness;
    const checkpoint = this.respawnAt ?? chooseRespawnDestination(
      this.zone, this.player, [...this.activatedCheckpointIds], wilderness.layout,this.installedCheckpoints()
    );
    this.zone = 'wilderness';
    this.optionalVisit = null;
    this.shrineBlessings=[];
    this.pendingEnvironmentId=null;
    this.activeWorldEventId = null;
    this.world = wilderness.layout;
    this.storyFeatures = wilderness.features;
    this.cryptTheme = null;
    this.prepareDungeonMinimap(undefined);
    this.player = spawnPlayer(this.classId, this.equipment, checkpoint.position);
    this.refreshHealthLimit();
    this.player.health = this.player.maxHealth;
    this.resource = this.currentStats().maxResource;
    this.dungeonStage = 0;
    this.dungeonCleared = false;
    this.wave = 0;
    this.respawnTimer = 0;
    this.units = this.wildernessUnits();
    this.selectedTargetId = null;
    this.paused = false;
    this.pendingPortal = false; this.pendingDungeonEntrance = null;
    this.pendingObject = null;
    this.pendingCryptPropId = null;
    this.pendingNpc = null;
    this.pendingTown = null;
    this.pendingSkill = null;
    this.pendingAim = null;
    this.movePath = [];
    this.attackTarget = null;
    this.pickupTarget = null;
    this.holdPosition = false;
    this.movementSpeed = 0;
    this.healthRegenCarry = 0;
    this.attackTimer = 0;
    this.accumulator = 0;
    this.evadeCooldown = 0;
    this.cooldowns = emptyCooldowns();
    this.warriorCooldowns = {};
    this.paladinCooldowns = {};
    this.mageCooldowns = {};
    this.mageZones = [];
    this.necroCooldowns = {};
    this.warlockCooldowns = {};
    this.rogueCooldowns = {};
    this.rogueStealthSeconds = 0;
    this.rogueTraps = [];
    this.rogueNextTrapSequence = 1;
    this.summons = [];
    this.corpses = [];
    this.nextSummonSequence = 1;
    this.warriorPending = null;
    this.warriorAction = null;
    this.classAction = null;
    this.effects = emptyEffects();
    this.statusEffects = { player: [], enemies: {} };
    this.potions = { ...this.potions, buffs: { resistance: 0, fury: 0 } };
    this.shield = 0;
    this.projectiles = [];
    this.nextProjectileId = 0;
    this.eliteQueue = [];
    this.cryptArmedTraps.clear();
    this.hollowKing = null;
    this.hollowKingAddActors.clear();
    this.hollowKingHazardDelays.clear();
    this.miniBossStates.clear();
    // Preserve permanent loot and world facts, not temporary enemy/ground loot.
    this.groundLoot = [];
    this.usedObjects.clear();
    if (this.activatedCheckpointIds.has('shrine.soul-shrine')) {
      this.usedObjects.add('soul-shrine');
    }
    for (const fact of this.worldFacts?.entries ?? []) {
      if (fact.kind === 'chestOpened'
        && getWorldObject(fact.entityId as WorldObjectId, 'wilderness',this.installedObjects())) {
        this.usedObjects.add(fact.entityId as WorldObjectId);
      }
    }
    this.respawnAt = null;
    this.respawnProtectionSeconds = RESPAWN_PROTECTION_SECONDS;
    this.resumeWildernessCombat();
    this.spawnMorrow();
    this.observeExploration();
    if (fromZone !== 'wilderness') {
      this.events.push({ type: 'zoneChanged', zone: 'wilderness' });
    }
    this.events.push({ type: 'playerRespawn', checkpointId: checkpoint.id,
      fromZone, x: checkpoint.position.x, y: checkpoint.position.y });
  }

  command(command: GameCommand): void {
    // Presets are character-owned plans, not a second economy or equip path.
    if (command.type === 'captureBuildPreset' || command.type === 'applyBuildPreset'
      || command.type === 'clearBuildPreset') {
      // Layout and preset configuration is safe while the dedicated editor pauses combat.
      if (!this.player.alive || !isBuildPresetIndex(command.index)) return;
      if (command.type === 'captureBuildPreset') {
        this.buildPresets[command.index] = {
          layout: [...(this.hotbarLayout ?? defaultHotbarLayout(this.classId))],
          talentRanks: { ...this.talentRanks }
        };
      } else if (command.type === 'clearBuildPreset') {
        this.buildPresets[command.index] = null;
      } else {
        const preset = this.buildPresets[command.index];
        if (preset) this.command({ type: 'setHotbarLayout', layout: preset.layout });
      }
      return;
    }
    // Presentation-only placement never cancels a cast, consumes resources
    // or resets a cooldown. Validate before touching ANY runtime state.
    if (command.type === 'setHotbarLayout') {
      if (!this.player.alive || !validateHotbarLayout(this.classId, command.layout)) return;
      const defaults = defaultHotbarLayout(this.classId);
      this.hotbarLayout = command.layout.every((id, index) => id === defaults[index])
        ? undefined : [...command.layout];
      return;
    }
    // A new click/action cancels any pending auto-approach.
    if(command.type!=='interactEnvironment')this.pendingEnvironmentId=null;
    if (command.type === 'createCharacter') {
      if (!isClassId(command.classId) || !isCharacterId(command.characterId)
        || command.characterId === 'hero'
        || (command.seed !== undefined && (!Number.isSafeInteger(command.seed)
          || command.seed < 0 || command.seed > 0xffffffff))) return;
      this.reset(command.classId, command.seed ?? this.world.seed);
      this.characterId = command.characterId;
      this.equipment = createStarterEquipment(command.classId);
      this.refreshHealthLimit();
      this.player.health = this.player.maxHealth;
      return;
    }
    if (command.type === 'reset') {
      this.reset(isClassId(command.classId) ? command.classId : 'WARRIOR', command.seed ?? this.world.seed);
      return;
    }
    if (command.type === 'respawn') {
      if (!this.player.alive) this.respawnPlayer();
      return;
    }
    if (command.type === 'spendTalent') {
      this.spendTalent(command.id);
      return;
    }
    if (command.type === 'respecTalents') {
      this.respecTalents();
      return;
    }
    // No inventory, trade, teleport, ability or world interaction on a corpse.
    if (!this.player.alive) return;
    if (command.type === 'pause') {
      this.paused = command.value;
      return;
    }
    if (command.type === 'travelWaypoint') {
      // A map/service modal pauses combat, not access to an actual waypoint.
      // Both source proximity and destination clearance are simulation-owned.
      const activated = activatedWaypoints(this.mapDiscovery?.activatedWaypointIds ?? [],
        [...this.activatedCheckpointIds]);
      const waypoint = this.townDialogueEntry('waypoint_camp');
      const plan = planWaypointTravel({
        world: this.world, zone: this.zone, player: this.player, activated,
        campWaypoint: waypoint,bounds:this.wilderness.regionManifest?.sites.bounds,
        fieldWaypoint:this.wilderness.regionManifest?.field.fieldWaypoint
      }, command.destinationId);
      if (!plan) return;
      this.player.x = plan.position.x;
      this.player.y = plan.position.y;
      this.movePath = [];
      this.attackTarget = null;
      this.selectedTargetId = null;
      this.pickupTarget = null;
      this.pendingNpc = null;
      this.pendingTown = null;
      this.pendingPortal = false; this.pendingDungeonEntrance = null;
      this.pendingObject = null;
      this.pendingCryptPropId = null;
      this.pendingSkill = null;
      this.pendingAim = null;
      this.warriorPending = null;
      this.warriorAction = null;
      this.classAction = null;
      this.holdPosition = false;
      this.projectiles = [];
      // Ally scene changes do not reset spell cooldowns or stable ID clock.
      this.summons = [];
      this.corpses = [];
      this.rogueTraps = [];
      this.rogueStealthSeconds = 0;
      this.eliteQueue = [];
      this.movementSpeed = 0;
      this.accumulator = 0;
      this.observeExploration(); // destination radius only; no fog reveal along teleport path
      this.events.push({ type: 'waypointTravel', from: plan.from,
        to: plan.to, x: plan.position.x, y: plan.position.y });
      return;
    }
    if (command.type === 'holdPosition') {
      if (!this.player.alive || (this.paused && command.value)) return;
      this.holdPosition = command.value;
      if (command.value) {
        this.movePath = [];
        this.pickupTarget = null;
        this.pendingNpc = null;
        this.pendingTown = null;
        this.pendingPortal = false; this.pendingDungeonEntrance = null;
      }
      return;
    }
    if (command.type === 'selectPotion') {
      const selected = selectPotion(this.potions, command.potionId);
      if (selected && !this.paused) this.potions = selected;
      return;
    }
    if (command.type === 'usePotion') {
      const plan = planPotionUse(this.potions, this.potions.selected, {
        health: this.player.health, maxHealth: this.player.maxHealth,
        resource: this.resource, maxResource: this.currentStats().maxResource,
        alive: this.player.alive, paused: this.paused
      });
      if (!plan) return;
      const healthRestored = plan.health - this.player.health;
      const resourceRestored = plan.resource - this.resource;
      this.potions = plan.state;
      this.player.health = plan.health;
      this.resource = plan.resource;
      this.events.push({ type: 'potionUsed', potionId: plan.potionId,
        healthRestored, resourceRestored, x: this.player.x, y: this.player.y });
      return;
    }
    if (command.type === 'evade') {
      if (!this.player.alive || this.paused || this.evadeCooldown > 0 || this.immobilized) return;
      const nearest = this.aliveEnemies
        .map(unit => unit.actor)
        .sort((a, b) => distance(this.player, a) - distance(this.player, b))[0];
      const delta = nearest && distance(this.player, nearest) < 310
        ? { x: this.player.x - nearest.x, y: this.player.y - nearest.y }
        : { x: 1, y: 0 };
      const len = Math.hypot(delta.x, delta.y);
      const unit = len > 0.001 ? { x: delta.x / len, y: delta.y / len } : { x: 1, y: 0 };
      const goal = { x: this.player.x + unit.x * 115, y: this.player.y + unit.y * 115 };
      const before = { ...this.player };
      this.areaNavigation.moveActor(this.player, goal, 115, ACTOR_RADIUS, this.world.obstacles);
      if (distance(before, this.player) < 1) return;
      this.evadeCooldown = 2.5;
      this.warriorPending = null;
      this.warriorAction = null;
      this.classAction = null;
      this.movePath = [];
      this.attackTarget = null;
      this.pendingSkill = null;
      this.pendingAim = null;
      this.pickupTarget = null;
      this.pendingNpc = null;
      this.pendingTown = null;
      this.pendingPortal = false; this.pendingDungeonEntrance = null;
      return;
    }
    if (command.type === 'equip') { this.equip(command.index, command.slot); return; }
    if (command.type === 'unequip') { this.unequip(command.slot); return; }
    if (command.type === 'unequipTo') { this.unequipTo(command.slot, command.index); return; }
    // Inventory management remains available while its modal pauses combat.
    // Use the same validated immutable plans, never bypass item/slot checks.
    if (command.type === 'swapInventory') { this.updateInventory(planSwap(this.inventoryState(), command.fromIndex, command.toIndex, this.inventoryRules())); return; }
    if (command.type === 'sortInventory') { this.updateInventory(sortInventory(this.inventoryState(), this.inventoryRules())); return; }
    if (command.type === 'setItemFlag') { this.updateInventory(favoriteOrLockItem(this.inventoryState(), command.itemId, command.flag, command.value, this.inventoryRules())); return; }
    if (command.type === 'dropInventory') { this.dropInventory(command.index); return; }
    // Shop actions must be checked inside the authoritative simulation.
    // A shop panel pauses combat, but doesn't disable transactions.
    if (command.type === 'buyItem') {
      this.buyItem(command.offerId);
      return;
    }
    if (command.type === 'sellItem') {
      this.sellItem(command.index);
      return;
    }
    if (command.type === 'temperItem') {
      this.temperEquipment(command.slot);
      return;
    }
    if (command.type === 'craft') {
      this.craftInventory(command);
      return;
    }
    if (command.type === 'forgeGem' || command.type === 'upgradeGem'
      || command.type === 'socketGem' || command.type === 'unsocketGem') {
      this.performGemAction(command);
      return;
    }
    // Dialogue actions are gated by physical proximity and the ledger.
    if (command.type === 'inspectStoryEvidence') {
      if (this.canInspectStoryEvidence()) {
        this.storyEvent('seal_of_rot', 'crypt_evidence_secured',
          'feature_act1_evidence_lead');
      }
      return;
    }
    if (command.type === 'questAccept' || command.type === 'questTurnIn') {
      if (this.zone !== 'wilderness' || !this.player.alive) return;
      const id = command.questId ?? FIRST_QUEST_ID;
      const local = VILLAGE_QUESTS.find(q => q.id === id);
      if (local) {
        const giver = this.regionalTownEntries.find(entry => entry.id === local.giverId);
        if (!giver || !this.canReachDialogue(giver)) return;
      } else if (!this.canReachDialogue(this.townDialogueEntry(WARDEN_ID))) return;
      const result = command.type === 'questAccept'
        ? acceptQuest(CAMPAIGN_QUEST_CATALOG, this.actILedger, id)
        : turnInQuest(CAMPAIGN_QUEST_CATALOG, this.actILedger, id);
      this.commitQuestTransition(result, id);
      return;
    }
    if (command.type === 'refillPotion') {
      const entry = this.townDialogueEntry(command.entryId);
      if (!entry || entry.id !== 'potion_vendor_lena' || entry.role !== 'potionVendor'
        || this.zone !== 'wilderness'
        || !this.canReachDialogue(entry)) return;
      const plan = planPotionRefill(this.potions, command.potionId, this.gold);
      if (!plan) return;
      this.potions = plan.state;
      this.gold = plan.gold;
      this.events.push({ type: 'potionRefilled',
        potionId: plan.potionId, goldSpent: plan.goldSpent });
      return;
    }
    if (command.type === 'useTownService') {
      // Town services must work while the modal pauses the combat simulation.
      const entry = this.townDialogueEntry(command.entryId);
      if (!entry || !this.player.alive || this.zone !== 'wilderness'
        || !this.canReachDialogue(entry)) return;
      const healer = entry.role === 'healer';
      const restorer = entry.role === 'potionVendor';
      if (!healer && !restorer) return;
      const price = healer ? 15 : 12;
      if (this.gold < price) return;
      if (healer && this.player.health >= this.player.maxHealth) return;
      if (restorer && this.resource >= this.currentStats().maxResource) return;
      this.gold -= price;
      if (healer) this.player.health = this.player.maxHealth;
      if (restorer) this.resource = this.currentStats().maxResource;
      this.events.push({ type: 'townServiceUsed', entryId: entry.id, goldSpent: price });
      return;
    }
    if (command.type === 'stashDeposit' || command.type === 'stashWithdraw'
      || command.type === 'stashMove' || command.type === 'stashSort') {
      // Authoritative proximity; a paused stash dialog can still transact.
      if (this.zone !== 'wilderness' || !this.player.alive
        || !this.canReachDialogue(this.townDialogueEntry('stash_camp'))) return;
      const state = {
        inventory: this.inventory, equipment: this.equipment, stash: this.stash,
        stashTabs: this.stashTabs, flags: this.itemFlags
      };
      const plan = command.type === 'stashDeposit'
        ? planStashDeposit(state, command.index, command.tab ?? 0)
        : command.type === 'stashWithdraw'
          ? planStashWithdraw(state, command.index, command.tab ?? 0)
          : command.type === 'stashMove'
            ? planStashMove(state, command.fromTab, command.index, command.toTab)
            : planStashSort(state, command.tab);
      if (!plan.ok) {
        if(command.type==='stashWithdraw' && plan.reason==='INVENTORY_FULL')this.events.push({type:'inventoryFull',source:'stash'});
        return;
      }
      const sourceTab = command.type === 'stashMove' ? command.fromTab
        : command.type === 'stashWithdraw' ? (command.tab ?? 0) : 0;
      const slots = validStashTab(sourceTab)
        ? sourceTab === 0 ? this.stash : this.stashTabs[sourceTab - 1]
        : [];
      const before = command.type === 'stashDeposit' ? this.inventory[command.index]
        : command.type === 'stashSort' ? null : slots[command.index];
      this.inventory = plan.state.inventory.map(cloneItem);
      this.stash = plan.state.stash.map(cloneItem);
      const extra = plan.state.stashTabs ?? emptyStashTabs();
      this.stashTabs = [extra[0]!.map(cloneItem), extra[1]!.map(cloneItem)];
      this.itemFlags = Object.fromEntries(Object.entries(plan.state.flags ?? {})
        .map(([id, flags]) => [id, { ...flags }]));
      this.events.push({
        type: 'stashUpdated',
        direction: command.type === 'stashDeposit' ? 'deposit'
          : command.type === 'stashWithdraw' ? 'withdraw'
            : command.type === 'stashMove' ? 'move' : 'sort',
        itemId: before?.id ?? 'stash-tab-' + (command.type === 'stashSort' ? command.tab : sourceTab)
      });
      return;
    }
    if (!this.player.alive || this.paused) return;
    if (command.type === 'interactCrypt') {
      if (this.zone !== 'crypt' || !this.player.alive || typeof command.id !== 'string'
        || command.id.length > 160
        || !this.cryptInteractables().some(prop => prop.id === command.id)) return;
      this.movePath = [];
      this.attackTarget = null;
      this.pickupTarget = null;
      this.pendingPortal = false; this.pendingDungeonEntrance = null;
      this.pendingNpc = null;
      this.pendingTown = null;
      this.pendingObject = null;
      this.pendingCryptPropId = command.id;
      this.tryInteractCrypt();
      return;
    }
    if(command.type==='interactEnvironment') {
      const object=this.zone==='wilderness'&&!this.paused
        ? planEnvironmentInteraction(command.id,this.environmentPlan,[...this.environmentUsed])
        : null;
      if(!object)return;
      this.warriorAction=null;
      this.classAction=null;
      this.warriorPending=null;
      const reachable=this.canReachEnvironment(object);
      const route=!reachable
        ? this.areaNavigation.findPath(this.player,object.position,ACTOR_RADIUS,this.world.obstacles):[];
      if(!reachable&&!route.length)return;
      this.movePath=route;
      this.attackTarget=null;
      this.pickupTarget=null;
      this.pendingNpc=null;
      this.pendingTown=null;
      this.pendingSkill=null;
      this.pendingAim=null;
      this.pendingPortal=false; this.pendingDungeonEntrance=null;
      this.pendingObject=null;
      this.pendingCryptPropId=null;
      this.pendingEnvironmentId=object.id;
      this.tryInteractEnvironment();
      return;
    }
    if (command.type === 'interactObject') {
      this.warriorAction = null;
      this.classAction = null;
      this.warriorPending = null;
      const object = getWorldObject(command.id, this.zone,this.installedObjects());
      if (!object || this.usedObjects.has(object.id)) return;
      this.movePath = [];
      this.attackTarget = null;
      this.pickupTarget = null;
      this.pendingNpc = null;
      this.pendingTown = null;
      this.pendingSkill = null;
      this.pendingAim = null;
      this.pendingPortal = false; this.pendingDungeonEntrance = null;
      this.pendingObject = object.id;
      this.tryInteractObject();
      return;
    }
    if (command.type === 'usePortal') {
      if (command.dungeonId !== undefined && command.dungeonId !== 'mine' && command.dungeonId !== 'cave') return;
      const entrance = command.dungeonId === undefined ? null
        : this.dungeonEntrances.find(e=>e.id===command.dungeonId) ?? null;
      if (command.dungeonId !== undefined && (!entrance || this.zone !== 'wilderness' || this.paused)) return;
      this.warriorAction = null;
      this.classAction = null;
      this.warriorPending = null;
      this.movePath = [];
      this.attackTarget = null;
      this.pickupTarget = null;
      this.pendingSkill = null;
      this.pendingAim = null;
      this.pendingNpc = null;
      this.pendingTown = null;
      this.pendingObject = null;
      this.pendingDungeonEntrance = entrance;
      this.pendingPortal = true;
      this.tryPendingPortal();
      return;
    }
    if (command.type === 'interactTown') {
      const entry = this.townDialogueEntry(command.entryId);
      if (!entry || entry.capability === 'existing' || this.zone !== 'wilderness' || !this.player.alive || this.paused) return;
      this.warriorAction = null;
      this.classAction = null;
      this.warriorPending = null;
      this.movePath = [];
      this.attackTarget = null;
      this.pickupTarget = null;
      this.pendingSkill = null;
      this.pendingAim = null;
      this.pendingObject = null;
      this.pendingPortal = false; this.pendingDungeonEntrance = null;
      this.pendingNpc = null;
      this.pendingTown = null;
      if (this.canReachDialogue(entry)) {
        if (entry.role === 'waypoint') this.activateTownWaypoint();
        this.recordVillageVisit(entry);
        this.events.push({ type: 'townInteraction', entryId: entry.id, role: entry.role });
        this.pendingTown = null;
      } else {
        this.pendingTown = entry.id;
      }
      return;
    }
    if (command.type === 'interactNpc') {
      this.pendingTown = null;
      this.warriorAction = null;
      this.classAction = null;
      this.warriorPending = null;
      if (this.zone !== 'wilderness' || !isNpcId(command.npcId)) return;
      const entry = this.townDialogueEntry(command.npcId);
      if (!entry || entry.capability !== 'existing') return;
      this.movePath = [];
      this.attackTarget = null;
      this.pickupTarget = null;
      this.pendingSkill = null;
      this.pendingAim = null;
      this.pendingObject = null;
      this.pendingPortal = false; this.pendingDungeonEntrance = null;
      if (this.canReachDialogue(entry)) {
        this.pendingNpc = null;
        if (command.npcId === WARDEN_ID) this.recordVesnaReport();
        this.events.push({ type: 'npcDialogue', npcId: command.npcId });
      } else {
        this.pendingNpc = command.npcId;
      }
      return;
    }
    if(command.type==='paladinAbility') {
      if(this.classId!=='PALADIN')return;
      this.prioritizeSkill(() => this.requestPaladinAbility(command.id,command.targetId??null));
      return;
    }
    if (command.type === 'rogueAbility') {
      if (this.classId !== 'ROGUE') return;
      this.prioritizeSkill(() => this.requestRogueAbility(command.id,command.targetId??null,command.position));
      return;
    }
    if (command.type === 'necroAbility') {
      if (this.classId !== 'NECROMANCER') return;
      this.prioritizeSkill(() => this.requestNecroAbility(command.id,command.targetId??null,command.position));
      return;
    }
    if (command.type === 'warlockAbility') {
      if (this.classId !== 'WARLOCK') return;
      this.prioritizeSkill(() => this.requestWarlockAbility(command.id,command.targetId??null));
      return;
    }
    if (command.type === 'mageAbility') {
      if (this.classId !== 'MAGE') return;
      this.prioritizeSkill(() => this.requestMageAbility(command.id, command.targetId ?? null, command.position));
      return;
    }
    if (command.type === 'warriorAbility') {
      if (this.classId !== 'WARRIOR' || !getWarriorAbility(command.id)) return;
      const unit = command.targetId === undefined ? this.focusedUnit
        : this.units.find(u => u.actor.alive && u.actor.id === command.targetId);
      this.prioritizeSkill(() => this.requestWarriorAbility(command.id, unit?.actor.id ?? null));
      return;
    }
    if (command.type === 'cast') {
      if (!isSkillSlot(command.slot)) return;
      if (command.targetId !== undefined) {
        const target = this.units.find(unit =>
          unit.actor.alive && unit.actor.id === command.targetId
        );
        if (!target) return;
        this.selectedTargetId = target.actor.id;
      }
      this.prioritizeSkill(() => this.requestCast(command.slot, command.aim));
      return;
    }
    if (command.type === 'move') {
      if (!Number.isFinite(command.destination.x) || !Number.isFinite(command.destination.y)) return;
      if (this.holdPosition) return;
      const target = this.areaNavigation.resolveReachableDestination(
        this.player, command.destination, ACTOR_RADIUS, this.world.obstacles
      );
      if (!target) return;
      this.warriorPending = null;
      this.warriorAction = null;
      this.classAction = null;
      const route = this.areaNavigation.findMovementPath(this.player, target, ACTOR_RADIUS, this.world.obstacles);
      if (!route.length) return;
      this.movePath = route;
      this.attackTarget = null;
      this.pickupTarget = null;
      this.pendingSkill = null;
      this.pendingAim = null;
      this.pendingNpc = null;
      this.pendingTown = null;
      this.pendingObject = null;
      this.pendingPortal = false; this.pendingDungeonEntrance = null;
    } else if (command.type === 'attack') {
      const selected = this.units.find(unit => unit.actor.id === command.targetId && unit.actor.alive);
      if (!selected) return;
      this.selectedTargetId = selected.actor.id;
      // Re-clicking the same auto target must not restart its hit frame.
      if(this.attackTarget===selected.actor.id && (this.warriorAction?.id==='basicAttack'||this.classAction?.kind==='basic'))return;
      this.warriorPending = null;
      this.warriorAction = null;
      this.classAction = null;
      if (this.attackTarget !== selected.actor.id) this.attackApproachPlan = null;
      this.attackTarget = selected.actor.id;
      this.movePath = [];
      this.pickupTarget = null;
      this.pendingSkill = null;
      this.pendingAim = null;
      this.pendingNpc = null;
      this.pendingTown = null;
      this.pendingObject = null;
      this.pendingPortal = false; this.pendingDungeonEntrance = null;
    } else if (command.type === 'pickup') {
      const loot = this.groundLoot.find(item => item.id === command.id);
      if (!loot) return;
      if (!this.inventory.some(item=>item===null)) {
        this.pickupTarget=null;
        this.events.push({type:'inventoryFull',source:'pickup'});
        return;
      }
      this.pickupTarget = { id: loot.id,
        path: this.areaNavigation.findPickupPath(this.player, loot, PICKUP_RANGE, this.world.obstacles) };
      this.movePath = [];
      this.attackTarget = null;
      this.pendingSkill = null;
      this.pendingAim = null;
      this.pendingNpc = null;
      this.pendingTown = null;
      this.pendingObject = null;
      this.pendingPortal = false; this.pendingDungeonEntrance = null;
    }
  }

  /** Resolve world interactions in the authoritative fixed-step model. */
  private tryInteractObject(): void {
    const object = getWorldObject(this.pendingObject, this.zone,this.installedObjects());
    if (!object || this.usedObjects.has(object.id)) {
      this.pendingObject = null;
      return;
    }
    if (distance(this.player, object.position) > object.reach) return;
    if (object.kind === 'chest' && this.groundLoot.length >= 100) {
      this.pendingObject = null;
      return;
    }
    this.pendingObject = null;
    this.usedObjects.add(object.id);
    if (this.zone === 'wilderness' && object.kind === 'chest') {
      this.recordWorldFact('chestOpened', object.id);
    }
    if (object.kind === 'shrine') {
      if (object.id === 'soul-shrine'
        && !this.activatedCheckpointIds.has('shrine.soul-shrine')) {
        this.activatedCheckpointIds.add('shrine.soul-shrine');
        this.events.push({ type: 'checkpointActivated', id: 'shrine.soul-shrine' });
        this.events.push({ type: 'waypointActivated', id: 'shrine.soul-shrine' });
      }
      this.shield = Math.max(this.shield, Math.round(this.player.maxHealth * 0.3));
    } else {
      const item = rollItem(this.kills + 101, this.level, this.rng);
      this.groundLoot.push({
        id: 'cache-' + object.id, x: object.position.x, y: object.position.y,
        item: { ...item, id: 'cache-' + object.id + '-item' }
      });
      // Chests preserve item ownership; never evict another ground item due to overflow.
    }
    this.awardExperience(rewardForActivity(object.kind === 'shrine' ? 'event' : 'exploration',
      this.level, this.level));
    this.events.push({ type: 'worldInteract', id: object.id, kind: object.kind });
  }

  private shopAllowed(npcId: NpcId): boolean {
    if (this.zone !== 'wilderness' || !this.player.alive) return false;
    if (this.canReachDialogue(this.townDialogueEntry(npcId))) return true;
    return npcId===BLACKSMITH_ID && this.regionalTownEntries.some(entry=>
      entry.role==='blacksmith' && this.canReachDialogue(entry));
  }

  private rejectTrade(reason: EconomyFailure): void {
    this.events.push({ type: 'tradeRejected', reason: reason === 'INSUFFICIENT_GOLD'
      ? 'funds' : reason === 'INVENTORY_FULL' ? 'inventory'
        : reason === 'LOCKED_ITEM' || reason === 'FAVORITE_ITEM' ? 'protected' : 'invalid' });
  }

  /** All money and item mutations commit only after a canonical domain plan. */
  private buyItem(offerId: string): void {
    if (!this.shopAllowed(MERCHANT_ID)) return;
    const stock = selectVendorStock({
      vendorId: MERCHANT_ID, playerLevel: this.level, gold: this.gold,
      seed: this.world.seed, epoch: 0
    });
    const offer = getOffer(offerId);
    if (!stock.ok || !offer || !stock.offers.some(current => current.id === offer.id)) {
      this.rejectTrade('OUT_OF_STOCK');
      return;
    }
    const index = this.inventory.findIndex(item => item === null);
    const quote = quotePurchase(offer);
    const plan = planPurchase(quote, this.gold,
      this.inventory.filter(item => item === null).length, { playerLevel: this.level });
    if (!plan.ok) { this.rejectTrade(plan.reason); return; }
    if (index < 0) { this.rejectTrade('INVENTORY_FULL'); return; }
    const existing = new Set(
      [...this.inventory, ...this.stash, ...Object.values(this.equipment)]
        .filter((item): item is Item => item !== null)
        .map(item => item.id)
    );
    let suffix = 1;
    while (existing.has(`trade-${offer.id}-${suffix}`)) suffix++;
    const newItem = createShopItem(offer, `trade-${offer.id}-${suffix}`);
    this.inventory[index] = newItem;
    this.gold = plan.goldAfter;
  }

  private sellItem(index: number): void {
    if (!this.shopAllowed(MERCHANT_ID)
      || !Number.isSafeInteger(index) || index < 0 || index >= this.inventory.length) return;
    const item = this.inventory[index];
    if (!item) return;
    const quote = quoteSale(item);
    const plan = planSale(quote, this.gold, {
      owned: true, locked: this.itemFlags[item.id]?.locked ?? false,
      favorite: this.itemFlags[item.id]?.favorite ?? false
    });
    if (!plan.ok) { this.rejectTrade(plan.reason); return; }
    this.gold = plan.goldAfter;
    delete this.itemFlags[item.id];
    this.inventory[index] = null;
  }


  /** Blacksmith is authoritative; open trade panels may pause the tick. */

  /** All wallet, item and gold mutations commit together at Blacksmith Odan. */
  private performGemAction(action: GemAction): void {
    if (!this.shopAllowed(BLACKSMITH_ID)) return;
    const plan=planGemAction({
      inventory:this.inventory,equipment:this.equipment,
      gems:this.gems,materials:this.materials,gold:this.gold,flags:this.itemFlags
    },action);
    if(!plan.ok)return;
    this.inventory=plan.state.inventory.map(cloneItem);
    this.equipment=cloneEquipment(plan.state.equipment as Equipment);
    this.gems={...plan.state.gems};
    this.materials={...plan.state.materials};
    this.gold=plan.state.gold;
    this.refreshHealthLimit();
    this.resource=Math.min(this.resource,this.currentStats().maxResource);
    this.events.push({
      type:'gemTransacted',action:action.type,gemId:plan.gemId,
      ...(plan.itemId?{itemId:plan.itemId}:{}),goldSpent:plan.goldSpent
    });
  }

  private craftInventory(request: CraftRequest): void {
    if (!this.shopAllowed(BLACKSMITH_ID)) return;
    const planned = planCraft({
      inventory: this.inventory, materials: this.materials,
      gold: this.gold, flags: this.itemFlags
    }, request);
    if (!planned.ok) return;
    // No external calls between plan and commit. The item identity of modified
    // equipment never changes; only one owned bag slot and the wallet change.
    this.inventory = planned.inventory.map(cloneItem);
    this.materials = { ...planned.materials };
    this.gold = planned.gold;
    if (planned.kind === 'salvage') delete this.itemFlags[planned.itemId];
    this.events.push({
      type:'craftCompleted',kind:planned.kind,
      itemId:planned.itemId,goldSpent:planned.goldSpent
    });
  }

  private temperEquipment(slot: EquipmentSlot): void {
    if (!this.shopAllowed(BLACKSMITH_ID) || !isEquipmentSlot(slot)) return;
    const item = this.equipment[slot];
    if (!item) return;
    const quote = quoteTempering(item);
    const plan = planService(quote, this.gold, { playerLevel: this.level });
    if (!plan.ok) { this.rejectTrade(plan.reason); return; }
    const forged = temperItem(item);
    if (!forged) { this.rejectTrade('SERVICE_UNAVAILABLE'); return; }
    this.equipment[slot] = forged;
    this.gold = plan.goldAfter;
    this.refreshHealthLimit();
  }

  private inventoryState(): InventoryState {
    return { inventory: this.inventory, equipment: this.equipment, flags: this.itemFlags };
  }

  private inventoryRules(): EquipmentRules {
    const items = [...this.inventory, ...Object.values(this.equipment)].filter(
      (item): item is Item => item !== null
    );
    return {
      playerLevel: this.level,
      requiredLevelsById: Object.fromEntries(items.map(item => [
        item.id, item.requiredLevel
          ?? ITEM_BASES[item.templateId as keyof typeof ITEM_BASES]?.requiredLevel ?? 1
      ])),
      twoHandedItemIds: items.filter(item => item.twoHanded || (
        !!ITEM_BASES[item.templateId as keyof typeof ITEM_BASES]?.weaponType
        && WEAPON_TYPES[ITEM_BASES[item.templateId as keyof typeof ITEM_BASES].weaponType!].twoHanded
      )).map(item => item.id)
    };
  }

  private updateInventory(result: ReturnType<typeof planEquip>): void {
    if (!result.ok) return;
    this.inventory = result.state.inventory.map(cloneItem);
    this.equipment = cloneEquipment(result.state.equipment as Equipment);
    this.itemFlags = Object.fromEntries(Object.entries(result.state.flags ?? {})
      .map(([id, flags]) => [id, { ...flags }]));
    this.refreshHealthLimit();
    const cap = this.currentStats().maxResource;
    this.resource = Math.min(cap, this.resource);
  }

  /** Select the same default socket for command, preview and error feedback.
   * If the first ring is occupied and the second is empty, auto-equip uses
   * RING_2 instead of replacing the existing ring. Explicit choices win. */
  private resolveEquipmentSlot(index: number, targetSlot?: EquipmentSlot): EquipmentSlot | undefined {
    if (targetSlot !== undefined) return targetSlot;
    return this.inventory[index]?.slot === 'RING_1' && this.equipment.RING_1 && !this.equipment.RING_2
      ? 'RING_2' : undefined;
  }

  /** The canonical slot used by equip/preview, exposed read-only so the UI's
   * side-by-side comparison shows the item actually being replaced. */
  equipmentTargetSlot(index: number): EquipmentSlot | null {
    if (!Number.isSafeInteger(index) || index < 0 || index >= this.inventory.length) return null;
    const item = this.inventory[index];
    if (!item) return null;
    return this.resolveEquipmentSlot(index) ?? item.slot;
  }

  private equip(index: number, targetSlot?: EquipmentSlot): void {
    if (!this.inventory[index]) return;
    const selected = this.resolveEquipmentSlot(index, targetSlot);
    this.updateInventory(planEquip(this.inventoryState(), index, selected, this.inventoryRules()));
  }

  /** Exact failure from the same authoritative equip planner used by
   * command('equip') and the stat-preview path. Never mutates the inventory. */
  equipmentPlacementError(index: number, targetSlot?: EquipmentSlot): InventoryError | null {
    const selected = this.resolveEquipmentSlot(index, targetSlot);
    const candidate = planEquip(this.inventoryState(), index, selected, this.inventoryRules());
    return candidate.ok ? null : candidate.reason;
  }

  /** Pure, authoritative candidate projection for the equipment comparison panel. */
  previewEquipment(index: number, targetSlot?: EquipmentSlot): { armor: number; damageMin: number;
    damageMax: number; maxHealth: number; critChance: number; attackSpeed: number;
    blockChance: number; fireResist: number } | null {
    if (!Number.isSafeInteger(index) || index < 0 || index >= this.inventory.length) return null;
    const selected = this.resolveEquipmentSlot(index, targetSlot);
    const candidate = planEquip(this.inventoryState(), index, selected, this.inventoryRules());
    if (!candidate.ok) return null;
    const before = this.currentStats();
    const after = this.currentStats(candidate.state.equipment as Equipment);
    return {
      armor: after.armor - before.armor,
      damageMin: after.damageMin - before.damageMin,
      damageMax: after.damageMax - before.damageMax,
      maxHealth: after.maxHealth - before.maxHealth,
      critChance: Number((after.critChance - before.critChance).toFixed(2)),
      attackSpeed: Number((after.attackSpeed - before.attackSpeed).toFixed(2)),
      blockChance: Number((after.blockChance - before.blockChance).toFixed(2)),
      fireResist: Number((after.fireResist - before.fireResist).toFixed(2))
    };
  }

  /** Read-only error from the exact same unequip planner as the command.
   * The optional index is used for a targeted drag into a specific bag cell. */
  equipmentRemovalError(slot: EquipmentSlot, destinationIndex?: number): InventoryError | null {
    const state = this.inventoryState();
    const rules = this.inventoryRules();
    const plan = destinationIndex === undefined
      ? planUnequip(state, slot, rules)
      : planUnequipAt(state, slot, destinationIndex, rules);
    return plan.ok ? null : plan.reason;
  }

  private unequip(slot: EquipmentSlot): void {
    this.updateInventory(planUnequip(this.inventoryState(), slot, this.inventoryRules()));
  }
  private unequipTo(slot: EquipmentSlot, index: number): void {
    this.updateInventory(planUnequipAt(this.inventoryState(), slot, index, this.inventoryRules()));
  }

  private dropInventory(index: number): void {
    const result = planDrop(this.inventoryState(), index, this.inventoryRules());
    if (!result.ok || this.groundLoot.length >= 100) return;
    const prefix = 'discard-' + this.kills + '-' + this.rng.state + '-' + index;
    let id = prefix;
    let attempt = 1;
    while (this.groundLoot.some(loot => loot.id === id)) id = prefix + '-' + attempt++;
    this.updateInventory(result);
    this.groundLoot.push({ id, item: result.dropped, x: this.player.x, y: this.player.y });
    this.events.push({ type: 'loot', id });
  }


  /** Single derived stat projection; talent effects never mutate equipment or DTOs. */
  private currentStats(equipment: Equipment = this.equipment, level = this.level) {
    const base = deriveStats(this.classId, equipment, level);
    // Existing class talent ranks and new Necro/Rogue/Warlock stat projections
    // all share this authoritative derived-stat path (no saved cache).
    const stats=applyTalentStats(base,this.talentRanks);
    if(!this.shrineBlessings.length)return stats;
    return {...stats,
      armor:stats.armor+(this.hasShrineBlessing('armor')?30+level*2:0),
      moveSpeed:stats.moveSpeed+(this.hasShrineBlessing('speed')?20:0),
      healthRegen:stats.healthRegen+(this.hasShrineBlessing('regeneration')?6:0),
      resourceRegen:stats.resourceRegen+(this.hasShrineBlessing('resource')?8:0),
      magicFind:stats.magicFind+(this.hasShrineBlessing('loot')?25:0)
    };
  }

  /** Modal UI sends a request; only simulation checks/commits spent ranks. */
  private spendTalent(id: TalentId): void {
    if (!this.player.alive) return;
    const plan = planSpendTalent(this.classId, this.level, this.talentPoints,
      this.talentRanks, id);
    if (!plan.ok) return;
    this.talentRanks = plan.ranks;
    this.talentPoints = plan.unspent;
    this.refreshHealthLimit();
    this.resource = Math.min(this.resource, this.currentStats().maxResource);
    this.events.push({ type:'talentSpent', id, rank:this.talentRanks[id]! });
  }

  private respecTalents(): void {
    if (!this.player.alive) return;
    const plan = planRespecTalents(this.classId, this.level,
      this.talentPoints, this.talentRanks, this.gold);
    if (!plan.ok) return;
    this.talentRanks = plan.ranks;
    this.talentPoints = plan.unspent;
    this.gold = plan.gold;
    this.refreshHealthLimit();
    this.resource = Math.min(this.resource, this.currentStats().maxResource);
    this.events.push({ type:'talentsRespecced', goldSpent:plan.spentGold });
  }

  private refreshHealthLimit(): void {
    const max = this.currentStats().maxHealth;
    updateHealthLimit(this.player, max);
  }


  /** Decide if a Warrior ability should cast now or approach its target first. */
  private warriorActivation(id: WarriorAbilityId, targetId: string | null, aim?: SkillAim): WarriorActivationRequest {
    const ability = WARRIOR_ABILITIES[id];
    const actor = targetId ? this.units.find(u => u.actor.alive && u.actor.id === targetId)?.actor : null;
    const directionalTarget = id === 'charge' && aim?.mode === 'DIRECTION' ? {
      x: this.player.x + aim.direction.x * Math.min(170, ability.range),
      y: this.player.y + aim.direction.y * Math.min(170, ability.range),
      alive: true
    } : null;
    return {
      skill: {
        id, cost: ability.rageCost, cooldown: ability.cooldown,
        range: ability.range, target: ability.target,
        autoApproach: ability.autoApproach,
        silenceRestricted: ability.tags.includes('BUFF') || ability.tags.includes('CHANNELING'),
        movementSkill: ability.tags.includes('MOVEMENT')
      },
      state: {
        rage: this.resource, maxRage: this.currentStats().maxResource,
        cooldowns: { ...this.warriorCooldowns,
          cleave: Math.max(this.warriorCooldowns.cleave ?? 0, this.cooldowns.rmb),
          charge: Math.max(this.warriorCooldowns.charge ?? 0, this.cooldowns.slot1) }
      },
      actor: this.player, target: directionalTarget ?? actor ?? null,
      stunned: this.effects.player.some(e => e.id === 'stunned')
        || this.statusEffects.player.some(e => e.id === 'stunned' || e.id === 'frozen'),
      silenced: this.statusEffects.player.some(e => e.id === 'silenced'),
      holdPosition: this.holdPosition, canMove: !this.immobilized
    };
  }

  /**
   * A repeating basic attack is not a skill lock. A valid manual skill takes
   * precedence over the unfinished basic hit frame; failed casts restore it.
   * Keep the auto-attack target so it resumes after the skill timeline ends.
   */
  private prioritizeSkill(request: () => void): void {
    const basicWarrior = this.warriorAction?.id === 'basicAttack' ? this.warriorAction : null;
    const basicClass = this.classAction?.kind === 'basic' ? this.classAction : null;
    if (!basicWarrior && !basicClass) {
      request();
      return;
    }
    const autoTarget = this.attackTarget;
    if (basicWarrior) this.warriorAction = null;
    if (basicClass) this.classAction = null;
    request();
    if (!this.warriorAction && !this.classAction && !this.warriorPending && !this.pendingSkill) {
      // Rejected casts must not consume or cancel the ongoing basic swing.
      if (basicWarrior) this.warriorAction = basicWarrior;
      if (basicClass) this.classAction = basicClass;
    }
    this.attackTarget = autoTarget;
  }

  private requestWarriorAbility(id: WarriorAbilityId, targetId: string | null, aim?: SkillAim): void {
    if (!this.player.alive || this.paused || this.classId !== 'WARRIOR' || this.warriorAction) return;
    const ability = WARRIOR_ABILITIES[id];
    const request = this.warriorActivation(id, targetId, aim);
    const decision = canActivateWarriorSkill(request);
    if (decision.status === 'approach') {
      this.warriorPending = { id, targetId };
      this.movePath = [];
      this.attackTarget = null;
      this.pendingSkill = null;
      this.pendingAim = null;
      this.pickupTarget = null;
      return;
    }
    if (decision.status !== 'ready') {
      this.warriorPending = null;
      return;
    }
    if (targetId && this.units.some(u => u.actor.id === targetId && u.actor.alive)) {
      this.selectedTargetId = targetId;
    }
    const spent = spendAndStartCooldown(request);
    if (spent.decision.status !== 'ready') return;
    this.resource = spent.state.rage;
    this.warriorCooldowns = { ...spent.state.cooldowns } as Partial<Record<WarriorAbilityId, number>>;
    if (id === 'cleave') this.cooldowns.rmb = ability.cooldown;
    if (id === 'charge') this.cooldowns.slot1 = ability.cooldown;
    this.warriorPending = null;
    this.movePath = [];
    this.attackTarget = null;
    this.pendingSkill = null;
    this.pendingAim = null;
    const speedFactor = ['basicAttack','cleave','execute'].includes(id)
      ? 1 + projectTalentBonuses(this.talentRanks).attackSpeed : 1;
    const timeline = startCombatTimeline({
      actionId: id,
      animation: ability.channel ? 'channel' : ability.tags.includes('BUFF') ? 'cast' : 'attack',
      windupTicks: Math.max(1, Math.round(ability.hit / (FIXED_STEP * speedFactor))),
      sustainTicks: ability.channel ? Math.round(ability.channel.duration / FIXED_STEP) : 0,
      recoveryTicks: Math.max(1, Math.round(ability.recovery / (FIXED_STEP * speedFactor))),
      movementLocked: true
    }).state;
    this.warriorAction = { id, targetId, ...(aim ? { aim } : {}), timeline, hitCount: 0 };
    const target = targetId ? this.units.find(u => u.actor.id === targetId)?.actor : null;
    this.events.push({ type: 'cast', skillId: id, x: target?.x ?? this.player.x, y: target?.y ?? this.player.y });
  }

  /** Single authoritative status store; legacy effect DTOs are projections only. */
  private applyCanonicalStatus(
    recipient: 'player' | 'enemy', id: StatusId, sourceId: string,
    magnitude?: number, duration?: number, unit?: EnemyUnit
  ): void {
    const rule = statusRule(id, magnitude, duration);
    if (recipient === 'player') {
      if (sourceId !== this.player.id && this.inVillageSafety()) return;
      this.statusEffects.player = applyStatus(this.statusEffects.player, rule, sourceId);
      if (id === 'shielded') this.shield = Math.max(this.shield, Math.round(rule.magnitude));
    } else if (unit?.actor.alive) {
      this.statusEffects.enemies[unit.actor.id] = applyStatus(
        this.statusEffects.enemies[unit.actor.id] ?? [], rule, sourceId,
        monsterStatusImmunities(unit.actor.type));
    }
    this.syncLegacyStatuses();
  }

  private syncLegacyStatuses(): void {
    this.effects.player = mergedLegacyEffects(this.effects.player, this.statusEffects.player);
    for (const unit of this.units) {
      unit.effects = mergedLegacyEffects(unit.effects,
        this.statusEffects.enemies[unit.actor.id] ?? []);
    }
  }

  /** Old transient combat snapshots remain readable, without parallel status timers. */
  private importLegacyStatuses(): void {
    for (const effect of this.effects.player) {
      if (!isLegacyStatus(effect.id) || this.statusEffects.player.some(s => s.id === effect.id)) continue;
      this.statusEffects.player = applyStatus(this.statusEffects.player,
        statusRule(effect.id, effect.magnitude > 0 ? effect.magnitude : undefined, effect.remaining),
        'legacy-hero');
    }
    for (const unit of this.units) {
      for (const effect of unit.effects) {
        if (!isLegacyStatus(effect.id)
          || this.statusEffects.enemies[unit.actor.id]?.some(s => s.id === effect.id)) continue;
        this.statusEffects.enemies[unit.actor.id] = applyStatus(
          this.statusEffects.enemies[unit.actor.id] ?? [],
          statusRule(effect.id, effect.magnitude > 0 ? effect.magnitude : undefined, effect.remaining),
          'legacy-' + unit.actor.id, monsterStatusImmunities(unit.actor.type));
      }
    }
    this.syncLegacyStatuses();
  }

  private tickCanonicalStatuses(dt: number): void {
    const player = advanceStatuses(this.statusEffects.player, dt);
    this.statusEffects.player = player.statuses;
    for (const tick of player.ticks) {
      if (!this.player.alive) break;
      if (tick.statusId === 'regeneration') {
        this.player.health = resolveHealing(this.player.health, this.player.maxHealth, tick.magnitude).health;
      } else if (tick.statusId === 'burning' || tick.statusId === 'poisoned' || tick.statusId === 'bleeding') {
        this.dealPlayerDamage(tick.magnitude,
          tick.statusId === 'burning' ? 'fire' : tick.statusId === 'poisoned' ? 'poison' : 'physical', tick.sourceId, 'status-tick');
      }
    }
    for (const unit of this.units) {
      const result = advanceStatuses(this.statusEffects.enemies[unit.actor.id] ?? [], dt);
      if (!unit.actor.alive || result.statuses.length === 0) delete this.statusEffects.enemies[unit.actor.id];
      else this.statusEffects.enemies[unit.actor.id] = result.statuses;
      for (const tick of result.ticks) {
        if (!unit.actor.alive) break;
        if (tick.statusId === 'regeneration') {
          unit.actor.health = resolveHealing(unit.actor.health, unit.actor.maxHealth, tick.magnitude).health;
        } else if (tick.statusId === 'burning' || tick.statusId === 'poisoned' || tick.statusId === 'bleeding') {
          this.resolveEnemyDamage(tick.magnitude, unit,
            tick.statusId === 'burning' ? 'fire' : tick.statusId === 'poisoned' ? 'poison' : 'physical', tick.sourceId);
        }
      }
    }
  }


  /** Composable on-hit operations; each status uses canonical stack/immunity rules. */
  private executeWarriorModifierHit(unit: EnemyUnit, damage: number, plan: SkillProjection): void {
    if (damage <= 0 || !unit.actor.alive) return;
    if (plan.pullDistance > 0) {
      const gap = distance(unit.actor, this.player);
      const travel = Math.min(plan.pullDistance, Math.max(0, gap - ACTOR_RADIUS * 2 - 4));
      if (travel > 0) {
        this.areaNavigation.moveActor(unit.actor, this.player, travel, ACTOR_RADIUS, this.world.obstacles);
      }
    }
    for (const status of plan.statuses) {
      this.applyCanonicalStatus('enemy', status.id, 'hero',
        status.magnitude, status.duration, unit);
    }
  }

  private warriorImpact(id: WarriorAbilityId, targetId: string | null, aim?: SkillAim): void {
    const ability = WARRIOR_ABILITIES[id];
    const target = targetId ? this.units.find(u => u.actor.alive && u.actor.id === targetId) : null;
    const talents = projectTalentBonuses(this.talentRanks);
    const modifiers = projectEquippedSkill(id, ability.radius ?? 0, this.talentRanks, this.equipment);
    if (id === 'warCry') {
      this.applyCanonicalStatus('player', 'haste', 'hero',
        0.2 + talents.warCryStrength, 8 + talents.warCryDuration);
      this.applyCanonicalStatus('player', 'fortified', 'hero',
        0.2 + talents.warCryStrength, 8 + talents.warCryDuration);
      if (talents.shieldOnWarCryPercent > 0) {
        this.shield = Math.max(this.shield,
          Math.round(this.player.maxHealth * talents.shieldOnWarCryPercent));
      }
      this.resource = applyWarriorRageDelta({
        rage: this.resource, maxRage: this.currentStats().maxResource,
        cooldowns: this.warriorCooldowns
      }, ability.rageGain + talents.rageGain + talents.warCryRage).rage;
    } else {
      if (id === 'charge') {
        if (aim?.mode === 'DIRECTION') {
          // Do not dash *through* a nearby selected target; stop within melee reach.
          const alongTarget = target
            ? (target.actor.x - this.player.x) * aim.direction.x
              + (target.actor.y - this.player.y) * aim.direction.y : null;
          const travel = alongTarget !== null && alongTarget > 0 && alongTarget <= 170
            ? Math.max(0, alongTarget - 52) : Math.min(170, ability.range);
          const goal = {
            x: this.player.x + aim.direction.x * travel,
            y: this.player.y + aim.direction.y * travel
          };
          this.areaNavigation.moveActor(this.player, goal, travel, ACTOR_RADIUS, this.world.obstacles);
        } else if (target) {
          this.areaNavigation.moveActor(this.player, target.actor,
            Math.min(170, Math.max(0, distance(this.player, target.actor) - 52)),
            ACTOR_RADIUS, this.world.obstacles);
        }
      }
      const hitTarget = id === 'charge' && aim?.mode === 'DIRECTION'
        ? [...this.aliveEnemies].filter(u => distance(this.player, u.actor) <= 82)
            .sort((u, v) => distance(this.player, u.actor) - distance(this.player, v.actor))[0] ?? null
        : target;
      const victims = ability.radius !== undefined
        ? [...this.aliveEnemies].filter(u => distance(this.player, u.actor) <= modifiers.radius + 0.5)
        : hitTarget && distance(this.player, hitTarget.actor) <= (id === 'charge' ? 82 : ability.range) + 0.5
          ? [hitTarget] : [];
      // Basic swings still need line of sight at the actual impact tick.
      if(id==='basicAttack' && target && !this.areaNavigation.hasLineOfSight(this.player,target.actor,this.world.obstacles))victims.length=0;
      for (const unit of victims) {
        const power = ability.condition
          && unit.actor.health / unit.actor.maxHealth <= ability.condition.threshold
          ? ability.condition.bonusPower : ability.power;
        const dealt = this.applyDamage(power, unit, 'physical');
        this.executeWarriorModifierHit(unit, dealt, modifiers);
        if (dealt > 0 && ability.rageGain + talents.rageGain > 0) {
          this.resource = applyWarriorRageDelta({
            rage: this.resource, maxRage: this.currentStats().maxResource,
            cooldowns: this.warriorCooldowns
          }, ability.rageGain + talents.rageGain).rage;
        }
        const stun = ability.effects.find(e => e.id === 'stunned');
        if (stun && unit.actor.alive) {
          this.applyEffect('enemy',
            { id: 'stunned', remaining: stun.duration + talents.stunDuration,
              magnitude: 0, tick: 0 }, unit);
        }
      }
    }
    this.events.push({
      type: 'warriorImpact', id, x: this.player.x, y: this.player.y,
      ...(modifiers.modifierIds.length
        ? { radius: modifiers.radius, modifierIds: [...modifiers.modifierIds] } : {})
    });
  }

  private tickWarriorTimeline(): void {
    const action = this.warriorAction;
    if (!action) return;
    // Stun/freeze interrupts the windup and the remaining channel ticks.
    // The cancelled timeline never emits an impact cue or applies damage.
    if (this.effects.player.some(e => e.id === 'stunned')
      || this.statusEffects.player.some(e => e.id === 'stunned' || e.id === 'frozen')) {
      cancelCombatTimeline(action.timeline);
      this.warriorAction = null;
      this.classAction = null;
      return;
    }
    const result = advanceCombatTimeline(action.timeline, 1);
    action.timeline = result.state;
    for (const event of result.events) {
      if (event.type === 'impact' && this.player.alive) {
        this.warriorImpact(action.id, action.targetId, action.aim);
        action.hitCount++;
      }
    }
    const ability = WARRIOR_ABILITIES[action.id];
    if (ability.channel && action.timeline.phase === 'sustain' && this.player.alive) {
      const elapsed = action.timeline.elapsedTicks - action.timeline.windupTicks;
      const interval = Math.max(1, Math.round(ability.channel.tickInterval / FIXED_STEP));
      if (elapsed > 0 && elapsed % interval === 0) {
        this.warriorImpact(action.id, action.targetId, action.aim);
        action.hitCount++;
      }
    }
    if (action.timeline.phase === 'complete' || action.timeline.phase === 'cancelled') this.warriorAction = null;
  }

  /** Paladin actions reuse classCombatTiming and the canonical hit-frame resolver. */
  private requestPaladinAbility(id:PaladinAbilityId,targetId:string|null):void {
    if(!this.player.alive||this.paused||this.classId!=='PALADIN'
      ||this.classAction||this.warriorAction
      ||this.statusEffects.player.some(effect=>
        ['stunned','frozen','silenced'].includes(effect.id))
      ||this.effects.player.some(effect=>effect.id==='stunned'))return;
    const ability=getPaladinAbility(id);
    if(!ability)return;
    const target=targetId
      ? this.units.find(unit=>unit.actor.id===targetId && unit.actor.alive)
      : ability.target==='enemy' ? this.focusedUnit : undefined;
    const decision=planPaladinCast(id,this.resource,this.paladinCooldowns,
      target?distance(this.player,target.actor):Infinity,!!target?.actor.alive);
    if(!decision.ok)return;
    this.resource=Math.max(0,this.resource-ability.cost);
    this.paladinCooldowns={...this.paladinCooldowns,[id]:ability.cooldown};
    this.pendingSkill=null;
    this.pendingAim=null;
    this.attackTarget=null;
    this.pickupTarget=null;
    this.movePath=[];
    this.classAction={kind:'skill',slot:null,paladinAbilityId:id,
      targetId:ability.target==='enemy'?target!.actor.id:null,
      timeline:startCombatTimeline(classSkillTimeline(ability)).state};
    const point=ability.target==='enemy'?target!.actor:this.player;
    this.events.push({type:'cast',skillId:id,x:point.x,y:point.y});
  }

  /** All Holy damage, healing and shielding are resolved at the shared hit frame. */
  private resolvePaladinImpact(id:PaladinAbilityId,targetId:string|null):void {
    if(this.classId!=='PALADIN'||!this.player.alive)return;
    const ability=getPaladinAbility(id);
    if(!ability)return;
    const bonuses=projectTalentBonuses(this.talentRanks);
    const stats=this.currentStats();
    if(id==='holyStrike'||id==='smite') {
      const target=this.units.find(unit=>unit.actor.id===targetId && unit.actor.alive);
      if(!target||distance(this.player,target.actor)>ability.range+16)return;
      const applied=this.applyDamage(ability.power,target,'holy');
      if(applied>0) {
        if(id==='holyStrike')this.resource=Math.min(stats.maxResource,this.resource+10);
        if(id==='smite'&&target.actor.alive)
          this.applyCanonicalStatus('enemy','vulnerable','hero',0.18,4,target);
      }
    } else if(id==='divineShield') {
      const amount=Math.round((58+this.level*9+stats.willpower*2)
        *(1+bonuses.shieldStrength));
      this.shield=Math.min(100000,this.shield+amount);
      this.applyCanonicalStatus('player','fortified','hero',0.24,6);
    } else if(id==='healingLight') {
      const amount=Math.round((56+this.level*6+stats.willpower*2)
        *(1+bonuses.healBonus));
      this.player.health=resolveHealing(this.player.health,this.player.maxHealth,amount).health;
    } else if(id==='holyAura') {
      const duration=(ability.duration??12)+bonuses.auraDuration;
      this.applyCanonicalStatus('player','regeneration','hero',
        6*(1+bonuses.auraStrength),duration);
      this.applyCanonicalStatus('player','fortified','hero',0.10,duration);
      for(const unit of [...this.aliveEnemies]) {
        if(distance(this.player,unit.actor)>ability.range)continue;
        this.applyDamage(ability.power*(1+bonuses.auraStrength),unit,'holy');
      }
    }
  }

  /** Commit Mana and independent Mage cooldowns before the fixed hit frame. */
  /** Allocate stable ally IDs. This remains session-owned, never character save. */
  private spawnNecroAlly(kind: 'skeleton' | 'golem'): boolean {
    if (this.classId !== 'NECROMANCER' || !this.player.alive
      || this.summons.length >= 5
      || this.summons.filter(s => s.kind === kind).length >= (kind === 'golem' ? 1 : 4))
      return false;
    const talents = projectTalentBonuses(this.talentRanks);
    const next = createOwnedSummon({
      ownerId: this.player.id, kind, zone: this.zone,
      sequence: this.nextSummonSequence,
      origin: this.player, level: this.level,
      spellPower: (1 + this.currentStats().intelligence / 90)
        * (1 + (kind === 'golem' ? talents.necroGolemPower : talents.necroSkeletonPower)),
      obstacles: this.world.obstacles
    },this.areaNavigation);
    if (!next) return false;
    const endurance = 1 + talents.necroSummonHealth;
    this.summons.push({ ...next,
      maxHealth: Math.round(next.maxHealth * endurance),
      health: Math.round(next.health * endurance) });
    this.nextSummonSequence++;
    return true;
  }

  /** Validate and commit class Essence once before the timeline hit frame. */
  /** Weapon stance is authoritative: bows/crossbows unlock true ranged basic attacks. */
  private rogueRangedWeapon(): boolean {
    const main=this.equipment.MAIN_HAND;
    return this.classId === 'ROGUE' && !!main
      && (main.weaponType === 'BOW' || main.weaponType === 'CROSSBOW'
        || main.templateId==='bow' || main.templateId==='crossbow');
  }
  private rogueAttackRange(): number {
    return this.rogueRangedWeapon() ? 305 : CLASSES[this.classId].attackRange;
  }

  private requestRogueAbility(id:RogueExtraAbilityId,targetId:string|null,
    cursor?:Point):void{
    if(this.classId!=='ROGUE'||!this.player.alive||this.paused
      ||this.classAction||this.warriorAction
      ||this.statusEffects.player.some(x=>x.id==='stunned'||x.id==='frozen'
        ||x.id==='silenced'))return;
    const spell=getRogueAbility(id);
    if(!spell || (spell.kind==='mobility'&&this.immobilized))return;
    const target=targetId
      ?this.units.find(u=>u.actor.alive&&u.actor.id===targetId)
      :this.focusedUnit.actor.alive?this.focusedUnit:undefined;
    const aimCursor=cursor??(id==='multishot'?target?.actor:
      id==='trap'?{x:this.player.x+54,y:this.player.y}:undefined);
    if(id==='trap' && (this.rogueTraps.length>=3
      ||!aimCursor||!createRogueTrap('hero',this.rogueNextTrapSequence,
        this.zone,aimCursor,this.world.obstacles,this.areaNavigation)))return;
    if(id==='shadowStep' && (!target
      ||!planRogueStep(this.player,target.actor,spell.range,this.world.obstacles,this.areaNavigation)))return;
    const plan=planRogueCast(id,{
      energy:this.resource,cooldowns:this.rogueCooldowns,origin:this.player,
      targetId:target?.actor.id??null,targetPosition:target?.actor??null,
      targetAlive:!!target?.actor.alive,
      targetVisible:!!target&&this.areaNavigation.hasLineOfSight(this.player,target.actor,this.world.obstacles),
      cursor:aimCursor??null
    },this.areaNavigation.bounds);
    if(!plan.ok)return;
    this.resource=plan.energyAfter;
    this.rogueCooldowns=plan.cooldowns;
    this.pendingSkill=null;
    this.pendingAim=null;
    this.movePath=[];
    this.pickupTarget=null;
    this.attackTarget=null;
    const kind=spell.kind==='mobility'?'dash':spell.kind==='nova'?'nova'
      :spell.kind==='trap'?'summon':spell.kind==='volley'?'dot':'strike';
    const timeline=classSkillTimeline({
      id:spell.id,icon:spell.icon,kind,
      target:spell.aimMode==='SELF'?'self':'enemy',
      cost:spell.cost,cooldown:spell.cooldown,range:spell.range,
      power:spell.power,color:spell.color,duration:spell.duration
    });
    this.classAction={
      kind:'skill',slot:null,rogueAbilityId:id,
      targetId:spell.aimMode==='TARGET_ENTITY'?target?.actor.id??null:null,
      aim:plan.aim,timeline:startCombatTimeline(timeline).state
    };
    const position=plan.aim.mode==='GROUND_POSITION'?plan.aim.position:
      target?.actor??this.player;
    this.events.push({type:'cast',skillId:id,x:position.x,y:position.y});
  }

  private resolveRogueImpact(id:RogueExtraAbilityId,targetId:string|null,
    aim?:SkillAim):void{
    if(this.classId!=='ROGUE'||!this.player.alive)return;
    const skill=getRogueAbility(id);
    if(!skill)return;
    const talents=projectTalentBonuses(this.talentRanks);
    if(id==='backstab'&&targetId){
      const enemy=this.units.find(u=>u.actor.alive&&u.actor.id===targetId);
      if(!enemy || distance(this.player,enemy.actor)>skill.range
        || !this.areaNavigation.hasLineOfSight(this.player,enemy.actor,this.world.obstacles))return;
      const face=enemy.intent
        ?{x:enemy.intent.x-enemy.actor.x,y:enemy.intent.y-enemy.actor.y}
        :{x:this.player.x-enemy.actor.x,y:this.player.y-enemy.actor.y};
      const bonus=planRogueBackstab(this.player,enemy.actor,face,
        this.rogueStealthSeconds>0,this.areaNavigation.bounds);
      this.applyDamage(skill.power*bonus*(1+talents.rogueBackstabPower)
        *(this.rogueStealthSeconds>0?1+talents.rogueStealthStrike:1)
        *(this.equipment.MAIN_HAND?.weaponType==='DAGGER'
        ?1.22:1),enemy,'physical');
      this.rogueStealthSeconds=0;
    }else if(id==='multishot'&&aim?.mode==='GROUND_POSITION'){
      const hits=planRogueMultishot(this.player,aim.position,
        this.units.map(u=>({
          id:u.actor.id,x:u.actor.x,y:u.actor.y,alive:u.actor.alive
        })),skill.range,Math.PI/2,this.world.obstacles,5,this.areaNavigation);
      for(const hit of hits){
        const enemy=this.units.find(u=>u.actor.alive&&u.actor.id===hit);
        if(enemy)this.applyDamage(skill.power
          *(this.rogueRangedWeapon()?1.25:0.85),enemy,'physical');
      }
      this.rogueStealthSeconds=0;
    }else if(id==='shadowStep'&&targetId){
      const enemy=this.units.find(u=>u.actor.alive&&u.actor.id===targetId);
      if(!enemy)return;
      const destination=planRogueStep(this.player,enemy.actor,skill.range,
        this.world.obstacles,this.areaNavigation);
      if(!destination)return;
      this.player.x=destination.x;this.player.y=destination.y;
      this.movePath=[];this.attackTarget=null;
      this.rogueStealthSeconds=skill.duration+talents.rogueStealthDuration;
      if(talents.rogueStepHaste>0)
        this.applyCanonicalStatus('player','haste','hero',
          talents.rogueStepHaste,2.5);
      this.observeExploration();
    }else if(id==='trap'&&aim?.mode==='GROUND_POSITION'){
      if(this.rogueTraps.length>=3)return;
      const next=createRogueTrap(this.player.id,this.rogueNextTrapSequence,
        this.zone,aim.position,this.world.obstacles,this.areaNavigation);
      if(!next || distance(this.player,next)>skill.range)return;
      this.rogueTraps.push(next);
      this.rogueNextTrapSequence++;
    }else if(id==='fanOfKnives'){
      for(const enemy of [...this.aliveEnemies]){
        if(distance(this.player,enemy.actor)>skill.radius
          ||!this.areaNavigation.hasLineOfSight(this.player,enemy.actor,this.world.obstacles))continue;
        const damage=this.applyDamage(skill.power,enemy,'physical');
        if(damage>0&&enemy.actor.alive)
          this.applyCanonicalStatus('enemy','bleeding','hero',4,
            4*(1+talents.rogueKnivesBleedDuration),enemy);
      }
      this.rogueStealthSeconds=0;
    }
  }

  private tickRogueTraps(dt:number):void{
    if(!this.rogueTraps.length)return;
    const result=tickRogueTraps(this.rogueTraps,dt,this.zone,
      this.inSettlementSafety()
        ?[]:this.units.map(u=>({
          id:u.actor.id,x:u.actor.x,y:u.actor.y,alive:u.actor.alive
        })),this.world.obstacles,this.areaNavigation);
    if(!result){this.rogueTraps=[];return;}
    this.rogueTraps=[...result.traps];
    const talents=projectTalentBonuses(this.talentRanks);
    for(const hit of result.hits){
      const enemy=this.units.find(u=>u.actor.alive&&u.actor.id===hit.id);
      if(!enemy)continue;
      const dealt=this.applyDamage(hit.power*(1+talents.rogueTrapDamage),enemy,'poison');
      if(dealt>0&&enemy.actor.alive){
        this.applyCanonicalStatus('enemy','rooted','hero',1,
          1.2*(1+talents.rogueTrapRootDuration),enemy);
        this.applyCanonicalStatus('enemy','poisoned','hero',3,
          4*(1+talents.rogueTrapPoisonDuration),enemy);
      }
    }
  }

  private requestNecroAbility(id: NecroExtraSpellId, targetId: string | null,
    position?: Point): void {
    if (this.classId !== 'NECROMANCER' || this.paused || !this.player.alive
      || this.classAction || this.warriorAction
      || this.statusEffects.player.some(e =>
        e.id === 'stunned' || e.id === 'frozen' || e.id === 'silenced')) return;
    const spell = getNecroSpell(id);
    if (!spell) return;
    if (id === 'summonGolem' && (this.summons.length >= 5
      || this.summons.some(s => s.kind === 'golem')
      || !createOwnedSummon({
        ownerId:this.player.id,kind:'golem',zone:this.zone,
        sequence:this.nextSummonSequence,origin:this.player,
        level:this.level,spellPower:1+this.currentStats().intelligence/90,
        obstacles:this.world.obstacles
      },this.areaNavigation))) return;
    const target = targetId
      ? this.units.find(u => u.actor.id === targetId && u.actor.alive)
      : this.focusedUnit.actor.alive ? this.focusedUnit : undefined;
    const cursor = position ?? (id === 'corpseExplosion'
      ? chooseCorpseToken(this.corpses,this.zone,this.player,300,this.areaNavigation.bounds) ?? null : null);
    const corpse = id === 'corpseExplosion' && cursor
      ? chooseCorpseToken(this.corpses,this.zone,cursor,90,this.areaNavigation.bounds) : null;
    const plan = planNecroCast(id, {
      essence:this.resource,cooldowns:this.necroCooldowns,
      origin:this.player,targetId:target?.actor.id??null,
      targetPosition:target?.actor??null,targetAlive:!!target?.actor.alive,
      targetVisible:!!(target && this.areaNavigation.hasLineOfSight(this.player,target.actor,this.world.obstacles)),
      corpseAvailable:!!corpse && distance(this.player,corpse) <= spell.range
        && this.areaNavigation.hasLineOfSight(this.player,corpse,this.world.obstacles),
      cursor:cursor ? {x:cursor.x,y:cursor.y} : null
    },this.areaNavigation.bounds);
    if (!plan.ok) return;
    this.resource=plan.essenceAfter;
    this.necroCooldowns=plan.cooldowns;
    this.pendingSkill=null;
    this.pendingAim=null;
    this.attackTarget=null;
    this.pickupTarget=null;
    this.movePath=[];
    const kind = spell.kind === 'summon' ? 'summon'
      : spell.kind === 'nova' || spell.kind === 'corpse' ? 'nova'
      : spell.kind === 'drain' ? 'drain' : 'dot';
    const timeline=classSkillTimeline({
      id:spell.id,icon:spell.icon,kind,
      target: spell.aimMode === 'SELF' ? 'self' : 'enemy',
      cost:spell.cost,cooldown:spell.cooldown,range:spell.range,
      power:spell.power,color:spell.color,duration:spell.duration
    });
    this.classAction={
      kind:'skill',slot:null,necroAbilityId:id,
      targetId:spell.aimMode==='TARGET_ENTITY'?target?.actor.id??null:null,
      aim:plan.aim,timeline:startCombatTimeline(timeline).state
    };
    const p=plan.aim.mode==='GROUND_POSITION'?plan.aim.position:
      target?.actor??this.player;
    this.events.push({type:'cast',skillId:id,x:p.x,y:p.y});
  }

  /** One-shot hit-frame skill effects, never corpse-triggered bonus XP or loot. */
  private resolveNecroImpact(id: NecroExtraSpellId, targetId: string | null,
    aim?: SkillAim): void {
    const spell=getNecroSpell(id);
    if (!spell || this.classId !== 'NECROMANCER' || !this.player.alive)return;
    const talents=projectTalentBonuses(this.talentRanks);
    if (id==='summonGolem'){
      this.spawnNecroAlly('golem');
    } else if (id==='corpseExplosion' && aim?.mode==='GROUND_POSITION'){
      const corpse=chooseCorpseToken(this.corpses,this.zone,aim.position,90,this.areaNavigation.bounds);
      if(!corpse || distance(this.player,corpse)>spell.range
        || !this.areaNavigation.hasLineOfSight(this.player,corpse,this.world.obstacles)) return;
      const remaining=consumeCorpseToken(this.corpses,corpse.enemyId,this.areaNavigation.bounds);
      if(!remaining)return;
      this.corpses=[...remaining];
      for(const enemy of [...this.aliveEnemies]){
        if(distance(enemy.actor,corpse)>spell.radius*(1+talents.necroCorpseRadius)
          || !this.areaNavigation.hasLineOfSight(corpse,enemy.actor,this.world.obstacles))continue;
        const damage=this.applyDamage(spell.power,enemy,'shadow');
        if(damage>0&&enemy.actor.alive)
          this.applyCanonicalStatus('enemy','poisoned','hero',
            3*(1+talents.necroCorpsePoison),3,enemy);
      }
    } else if (id==='bloodDrain' && targetId){
      const target=this.units.find(u=>u.actor.id===targetId&&u.actor.alive);
      if(!target || distance(this.player,target.actor)>spell.range
        || !this.areaNavigation.hasLineOfSight(this.player,target.actor,this.world.obstacles))return;
      const damage=this.applyDamage(spell.power,target,'shadow');
      if(damage>0 && this.player.alive)
        this.player.health=resolveHealing(this.player.health,this.player.maxHealth,
          Math.round(damage*(0.65+talents.necroDrainHeal))).health;
    } else if(id==='curse' && targetId){
      const target=this.units.find(u=>u.actor.id===targetId&&u.actor.alive);
      if(!target || distance(this.player,target.actor)>spell.range
        || !this.areaNavigation.hasLineOfSight(this.player,target.actor,this.world.obstacles))return;
      this.applyCanonicalStatus('enemy','cursed','hero',0.25,
        spell.duration*(1+talents.necroCurseDuration),target);
      this.applyCanonicalStatus('enemy','vulnerable','hero',0.12,
        spell.duration*(1+talents.necroCurseDuration),target);
    } else if(id==='deathNova'){
      for(const enemy of [...this.aliveEnemies]){
        if(distance(this.player,enemy.actor)>spell.radius*(1+talents.necroNovaRadius)
          || !this.areaNavigation.hasLineOfSight(this.player,enemy.actor,this.world.obstacles))continue;
        const damage=this.applyDamage(spell.power,enemy,'poison');
        if(damage>0&&enemy.actor.alive)
          this.applyCanonicalStatus('enemy','poisoned','hero',4,spell.duration,enemy);
      }
    }
  }

  /** Warlock Soul Power, curses, controls and demons are simulation-owned. */
  private requestWarlockAbility(id:WarlockExtraSpellId,targetId:string|null):void {
    if(this.classId!=='WARLOCK'||this.paused||!this.player.alive
      ||this.classAction||this.warriorAction
      ||this.statusEffects.player.some(e=>
        e.id==='stunned'||e.id==='frozen'||e.id==='silenced'))return;
    const spell=getWarlockSpell(id);
    if(!spell)return;
    if(id==='demonSummoning' && (this.summons.length>=3
      || !createOwnedSummon({
        ownerId:this.player.id,kind:'demon',zone:this.zone,
        sequence:this.nextSummonSequence,origin:this.player,
        level:this.level,spellPower:1+this.currentStats().intelligence/90,
        obstacles:this.world.obstacles
      },this.areaNavigation)))return;
    const target=targetId
      ? this.units.find(u=>u.actor.id===targetId&&u.actor.alive)
      : this.focusedUnit.actor.alive?this.focusedUnit:undefined;
    const plan=planWarlockCast(id,{
      soul:this.resource,cooldowns:this.warlockCooldowns,origin:this.player,
      targetId:target?.actor.id??null,targetPosition:target?.actor??null,
      targetAlive:!!target?.actor.alive,
      targetVisible:!!(target&&this.areaNavigation.hasLineOfSight(this.player,target.actor,this.world.obstacles))
    },this.areaNavigation.bounds);
    if(!plan.ok)return;
    this.resource=plan.soulAfter;
    this.warlockCooldowns=plan.cooldowns;
    this.pendingSkill=null;
    this.pendingAim=null;
    this.attackTarget=null;
    this.pickupTarget=null;
    this.movePath=[];
    const kind=spell.kind==='summon'?'summon':spell.kind==='nova'?'nova':
      spell.kind==='bolt'?'strike':'dot';
    const timeline=classSkillTimeline({
      id:spell.id,icon:spell.icon,kind,
      target:spell.aimMode==='SELF'?'self':'enemy',
      cost:spell.cost,cooldown:spell.cooldown,range:spell.range,
      power:spell.power,color:spell.color,duration:spell.duration
    });
    this.classAction={
      kind:'skill',slot:null,warlockAbilityId:id,
      targetId:spell.aimMode==='TARGET_ENTITY'?target?.actor.id??null:null,
      aim:plan.aim,timeline:startCombatTimeline(timeline).state
    };
    const point=spell.aimMode==='TARGET_ENTITY'&&target?target.actor:this.player;
    this.events.push({type:'cast',skillId:id,x:point.x,y:point.y});
  }

  private resolveWarlockImpact(id:WarlockExtraSpellId,targetId:string|null):void {
    const spell=getWarlockSpell(id);
    if(!spell||this.classId!=='WARLOCK'||!this.player.alive)return;
    const talents=projectTalentBonuses(this.talentRanks);
    if(id==='demonSummoning'){
      if(this.summons.length>=3)return;
      const demon=createOwnedSummon({
        ownerId:this.player.id,kind:'demon',zone:this.zone,
        sequence:this.nextSummonSequence,origin:this.player,
        level:this.level,spellPower:(1+this.currentStats().intelligence/90)
          *(1+talents.warlockDemonPower),
        obstacles:this.world.obstacles
      },this.areaNavigation);
      if(demon){
        const endurance=1+talents.warlockDemonHealth;
        this.summons.push({...demon,
          maxHealth:Math.round(demon.maxHealth*endurance),
          health:Math.round(demon.health*endurance)});
        this.nextSummonSequence++;
      }
      return;
    }
    if(id==='hellfire'){
      for(const enemy of [...this.aliveEnemies]){
        if(distance(this.player,enemy.actor)>spell.radius*(1+talents.warlockHellfireRadius)
          ||!this.areaNavigation.hasLineOfSight(this.player,enemy.actor,this.world.obstacles))continue;
        const dealt=this.applyDamage(spell.power,enemy,'fire');
        if(dealt>0&&enemy.actor.alive)
          this.applyCanonicalStatus('enemy','burning','hero',
            Math.max(3,Math.round(3+this.currentStats().intelligence*0.19)),
            spell.duration,enemy);
      }
      return;
    }
    const target=targetId?this.units.find(u=>
      u.actor.id===targetId&&u.actor.alive):undefined;
    // Impact recheck prevents hits through walls, out of range, or on dead targets.
    if(!target||distance(this.player,target.actor)>spell.range
      ||!this.areaNavigation.hasLineOfSight(this.player,target.actor,this.world.obstacles))return;
    if(id==='shadowBolt'){
      const dealt=this.applyDamage(spell.power*(1+talents.warlockBoltDamage),target,'shadow');
      if(dealt>0&&this.player.alive && talents.warlockBoltLeech>0)
        this.player.health=resolveHealing(this.player.health,this.player.maxHealth,
          Math.round(dealt*talents.warlockBoltLeech)).health;
    }else if(id==='corruption'){
      const duration=spell.duration*(1+talents.warlockCurseDuration);
      this.applyCanonicalStatus('enemy','cursed','hero',
        0.22+talents.warlockCurseWeakness,duration,target);
      this.applyCanonicalStatus('enemy','poisoned','hero',
        Math.max(3,Math.round(2+this.currentStats().intelligence*0.19))
          *(1+talents.warlockPoisonDamage),
        duration,target);
    }else if(id==='fear'){
      // Shared hard-control/cast-lock immunities apply equally to bosses and elites.
      this.applyCanonicalStatus('enemy','stunned','hero',1,spell.duration,target);
      this.applyCanonicalStatus('enemy','silenced','hero',1,spell.duration,target);
    }
  }

  /** Generic owned-allies tick: movement/selection pure, damage simulation-authoritative. */
  private tickOwnedSummons(dt:number):void{
    if(!this.summons.length)return;
    const result=stepOwnedSummons(this.summons,{
      dt,ownerId:this.player.id,ownerPosition:this.player,
      ownerAlive:this.player.alive,zone:this.zone,
      // WG8 owns the whole finite roster, not just the current encounter.
      // The summon planner has a bounded local input contract. Only living
      // enemies already inside its existing owner range can ever be targets.
      enemies: this.inSettlementSafety() ? []
        : this.units.filter(u=>u.actor.alive&&
          distance(u.actor,this.player)<SUMMON_OWNER_ENGAGE_RADIUS).map(u=>({
          id:u.actor.id,x:u.actor.x,y:u.actor.y,alive:u.actor.alive
        })),obstacles:this.world.obstacles
    },this.areaNavigation);
    if(!result){this.summons=[];return;}
    this.summons=[...result.summons];
    for(const hit of result.hits){
      const target=this.units.find(u=>u.actor.id===hit.targetId&&u.actor.alive);
      if(target){
        const dealt=this.resolveEnemyDamage(hit.power,target,hit.type,hit.sourceId);
        if(dealt>0 && hit.type==='shadow' && this.classId==='WARLOCK'){
          const leech=projectTalentBonuses(this.talentRanks).warlockDemonLeech;
          if(leech>0) this.player.health=resolveHealing(
            this.player.health,this.player.maxHealth,Math.round(dealt*leech)).health;
        }
      }
    }
  }

  private requestMageAbility(id: MageExtraSpellId, targetId: string | null,
    position?: Point): void {
    if (!this.player.alive || this.paused || this.classId !== 'MAGE'
      || this.classAction || this.warriorAction
      || this.statusEffects.player.some(e => ['stunned', 'frozen', 'silenced'].includes(e.id))
      || this.effects.player.some(e => e.id === 'stunned')) return;
    const spell = getMageSpell(id);
    if (!spell || (spell.kind === 'mobility' && this.immobilized)
      || ((id === 'meteor' || id === 'blizzard') && this.mageZones.length >= 3)) return;
    const target = targetId
      ? this.units.find(u => u.actor.id === targetId && u.actor.alive)
      : this.focusedUnit.actor.alive ? this.focusedUnit : undefined;
    const bonuses = projectTalentBonuses(this.talentRanks);
    const plan = planMageCast(id, {
      mana: this.resource, manaDiscount: bonuses.manaEfficiency,
      cooldowns: this.mageCooldowns, origin: this.player,
      cursor: position ?? null, targetId: target?.actor.id ?? null,
      targetPosition: target?.actor ?? null, targetAlive: !!target?.actor.alive,
      destinationWalkable: !!(position && spell.kind === 'mobility'
        && planMageTeleport(this.player, position, spell.range, this.world.obstacles, ACTOR_RADIUS, this.areaNavigation)),
      bounds: this.areaNavigation.bounds
    });
    if (!plan.ok) return;
    this.resource = plan.manaAfter;
    this.mageCooldowns = id === 'teleport'
      ? { ...plan.cooldowns, teleport: Math.max(1,
        spell.cooldown * (1 - bonuses.teleportCooldown)) }
      : plan.cooldowns;
    this.pendingSkill = null;
    this.pendingAim = null;
    this.attackTarget = null;
    this.pickupTarget = null;
    this.movePath = [];
    const kind = spell.kind === 'mobility' ? 'dash'
      : spell.kind === 'barrier' ? 'aura'
      : spell.kind === 'area' ? 'nova' : 'strike';
    const timeline = classSkillTimeline({
      id: spell.id, icon: spell.icon, kind,
      target: spell.aimMode === 'SELF' ? 'self' : 'enemy',
      cost: spell.cost, cooldown: spell.cooldown,
      range: spell.range, power: spell.power, color: spell.color,
      duration: spell.duration
    });
    this.classAction = {
      kind: 'skill', slot: null, mageAbilityId: id,
      targetId: spell.aimMode === 'TARGET_ENTITY' ? target?.actor.id ?? null : null,
      aim: plan.aim, timeline: startCombatTimeline(timeline).state
    };
    const p = plan.aim.mode === 'GROUND_POSITION' ? plan.aim.position
      : target?.actor ?? this.player;
    this.events.push({ type: 'cast', skillId: id, x: p.x, y: p.y });
  }

  /** Hit-frame Mage effects use the canonical typed-damage and status pipeline. */
  private resolveMageImpact(id: MageExtraSpellId, targetId: string | null,
    aim?: SkillAim): void {
    if (this.classId !== 'MAGE' || !this.player.alive) return;
    const spell = getMageSpell(id);
    if (!spell) return;
    const bonuses = projectTalentBonuses(this.talentRanks);
    const roster = this.units.map(u => ({
      id: u.actor.id, x: u.actor.x, y: u.actor.y, alive: u.actor.alive
    }));
    if (id === 'chainLightning' && targetId) {
      for (const hit of planMageChain(this.player, targetId, roster, {
        maxHits: Math.min(8, (spell.bounceCount ?? 3) + bonuses.chainCount),
        hopRange: spell.bounceRange ?? 160,
        maxRange: spell.range, obstacles: this.world.obstacles
      }, this.areaNavigation)) {
        const unit = this.units.find(u => u.actor.id === hit.id && u.actor.alive);
        if (!unit) continue;
        const dealt = this.applyDamage(spell.power * hit.multiplier
          * (1 + bonuses.spellPower + bonuses.chainDamage), unit, 'lightning');
        if (dealt > 0 && unit.actor.alive) {
          this.applyCanonicalStatus('enemy', 'stunned', 'hero', 1, 0.45, unit);
        }
      }
    } else if (id === 'meteor' && aim?.mode === 'GROUND_POSITION') {
      const next = [1, 2, 3, 4].find(n =>
        !this.mageZones.some(zone => zone.id === 'mage-zone-' + n));
      if (!next) return;
      const delay = spell.impactDelay ?? 0.85;
      const zone = createMageZone('mage-zone-' + next, 'hero', aim.position,
        spell.radius * (1 + bonuses.areaRadius), delay, delay, 'fire', this.areaNavigation.bounds);
      if (zone) this.mageZones.push(zone);
    } else if (id === 'teleport' && aim?.mode === 'GROUND_POSITION') {
      const destination = planMageTeleport(this.player, aim.position,
        spell.range, this.world.obstacles, ACTOR_RADIUS, this.areaNavigation);
      if (!destination) return;
      this.player.x = destination.x;
      this.player.y = destination.y;
      this.movePath = [];
      this.attackTarget = null;
      this.observeExploration();
    } else if (id === 'arcaneBarrier') {
      const barrier = planMageBarrier(this.player.maxHealth,
        this.currentStats().willpower,
        Math.min(1, (spell.shieldRatio ?? 0.25) + bonuses.barrierStrength));
      if (barrier !== null) this.shield = Math.min(100000, this.shield + barrier);
    } else if (id === 'blizzard' && aim?.mode === 'GROUND_POSITION') {
      if (this.mageZones.length >= 3) return;
      const next = [1, 2, 3, 4].find(n =>
        !this.mageZones.some(zone => zone.id === 'mage-zone-' + n));
      if (!next) return;
      const zone = createMageZone('mage-zone-' + next, 'hero', aim.position,
        spell.radius * (1 + bonuses.areaRadius), spell.duration,
        spell.tickInterval ?? 0.75, 'frost', this.areaNavigation.bounds);
      if (zone) this.mageZones.push(zone);
    }
  }

  /** Timed Blizzard pulses are deterministic, bounded and session-only. */
  private tickMageZones(dt: number): void {
    if (!this.mageZones.length) return;
    const roster = this.units.map(u => ({
      id: u.actor.id, x: u.actor.x, y: u.actor.y, alive: u.actor.alive
    }));
    const bonuses = projectTalentBonuses(this.talentRanks);
    const stillActive: MageTimedZone[] = [];
    for (const zone of this.mageZones) {
      const result = stepMageZone(zone, dt, roster, this.world.obstacles, this.areaNavigation);
      if (!result) continue;
      for (const ids of result.pulses) {
        for (const enemyId of ids) {
          const unit = this.units.find(u => u.actor.id === enemyId && u.actor.alive);
          if (!unit) continue;
          const fire = zone.element === 'fire';
          const dealt = this.applyDamage((fire ? 2.7 : 0.48)
            * (1 + bonuses.spellPower), unit, fire ? 'fire' : 'frost');
          if (dealt > 0 && unit.actor.alive) {
            if (fire) {
              this.applyCanonicalStatus('enemy', 'burning', 'hero',
                Math.max(3, 2 + this.currentStats().intelligence * 0.25),
                4 * (1 + bonuses.burnDuration), unit);
            } else {
              this.applyCanonicalStatus('enemy', 'chilled', 'hero',
                Math.min(0.8, 0.25 + bonuses.coldSlow),
                1.1 * (1 + bonuses.chillDuration), unit);
            }
          }
        }
      }
      if (result.zone) stillActive.push(result.zone);
    }
    this.mageZones = stillActive;
  }

  private requestCast(slot: SkillSlot, aim?: SkillAim): void {
    if (this.warriorAction || this.classAction) return;
    const skill = SKILLS[this.classId][slot];
    if (skill.id==='raiseSkeleton' && (this.summons.length>=5
      || this.summons.filter(s=>s.kind==='skeleton').length>=4
      || !createOwnedSummon({ownerId:this.player.id,kind:'skeleton',
        zone:this.zone,sequence:this.nextSummonSequence,origin:this.player,
        level:this.level,spellPower:1+this.currentStats().intelligence/90,
        obstacles:this.world.obstacles},this.areaNavigation)))return;
    if (this.classId === 'WARRIOR') {
      const targetId = aim?.mode === 'TARGET_ENTITY' ? aim.targetId
        : this.focusedUnit.actor.alive ? this.focusedUnit.actor.id : null;
      if (slot === 'slot1' && aim?.mode === 'DIRECTION') {
        const target = targetId
          ? this.units.find(u => u.actor.id === targetId && u.actor.alive)
          : null;
        this.requestWarriorAbility('charge',
          target && distance(this.player, target.actor) <= WARRIOR_ABILITIES.charge.range
            ? target.actor.id : null, aim);
      } else {
        this.requestWarriorAbility(skill.id as WarriorAbilityId, targetId, aim);
      }
      return;
    }
    if (skill.kind === 'dash' && (this.holdPosition || this.immobilized)) return;
    // Root restricts movement and dashes, not stationary spells.
    if (this.effects.player.some(e => e.id === 'stunned')
      || this.statusEffects.player.some(e =>
        e.id === 'stunned' || e.id === 'frozen' || e.id === 'silenced')
      || this.cooldowns[slot] > 0.0001 || this.resource + 0.0001 < skill.cost) return;

    // Aimed positions and directions are validated by the authoritative simulation.
    if (aim?.mode === 'GROUND_POSITION' || aim?.mode === 'AREA') {
      if (!Number.isFinite(aim.position.x) || !Number.isFinite(aim.position.y)) return;
      if ((aim.mode === 'AREA' && skill.kind !== 'nova')
        || (aim.mode === 'GROUND_POSITION' && skill.id !== 'fireball')) return;
      if (distance(this.player, aim.position) > skill.range + 0.5) {
        if (this.holdPosition) return;
        this.pendingSkill = slot;
        this.pendingAim = { ...aim, position: { ...aim.position } };
        this.movePath = [];
        this.attackTarget = null;
        this.pickupTarget = null;
        this.pendingNpc = null;
        this.pendingTown = null;
        this.pendingObject = null;
        this.pendingPortal = false; this.pendingDungeonEntrance = null;
        return;
      }
      this.performCast(slot, aim);
      return;
    }
    if (aim?.mode === 'DIRECTION') {
      if (skill.kind !== 'dash' || !Number.isFinite(aim.direction.x)
        || !Number.isFinite(aim.direction.y)
        || Math.hypot(aim.direction.x, aim.direction.y) < 0.5) return;
      this.performCast(slot, aim);
      return;
    }
    if (aim?.mode === 'TARGET_ENTITY') {
      const target = this.units.find(unit => unit.actor.alive && unit.actor.id === aim.targetId);
      if (!target) return;
      this.selectedTargetId = target.actor.id;
    }
    this.pendingAim = null;
    if (skill.target === 'self') {
      this.performCast(slot);
      return;
    }
    if (!this.aliveEnemies.length) return;
    this.movePath = [];
    this.attackTarget = null;
    this.pickupTarget = null;
    this.pendingNpc = null;
    this.pendingTown = null;
    this.pendingObject = null;
    this.pendingPortal = false; this.pendingDungeonEntrance = null;
    if (distance(this.player, this.enemy) > skill.range) {
      if (!this.holdPosition) this.pendingSkill = slot;
      return;
    }
    this.performCast(slot);
  }

  private applyEffect(target: 'enemy' | 'player', effect: ActiveEffect, unit = this.focusedUnit): void {
    if (isLegacyStatus(effect.id)) {
      this.applyCanonicalStatus(target, effect.id,
        target === 'player' ? 'status-enemy' : 'hero',
        effect.magnitude > 0 ? effect.magnitude : undefined, effect.remaining, unit);
      return;
    }
    // Consecration/Skeleton are persistent field and summon abilities,
    // not duplicative status damage timers.
    if (target === 'player') this.effects.player = applyOrRefreshEffect(this.effects.player, effect);
    else unit.effects = applyOrRefreshEffect(unit.effects, effect);
  }

  private enemyResistance(unit: EnemyUnit, type: DamageType): number {
    if (unit.actor.type === 'wraith' && type === 'shadow') return 35;
    if (unit.actor.type === 'wolf' && type === 'poison') return 30;
    if (unit.actor.type === 'crypt_lord' && type === 'shadow') return 20;
    return unit.elite ? 12 : 0;
  }

  private publishDamage(sourceId: string, targetId: string,
    damageType: DamageType, result: DamageResult): void {
    this.events.push({
      type: 'damageResolved', sourceId, targetId, damageType,
      damage: result.damage, absorbed: result.absorbed,
      critical: result.critical, dodged: result.dodged, blocked: result.blocked
    });
  }

  private resolveEnemyDamage(base: number, unit: EnemyUnit, type: DamageType,
    sourceId: string, multiplier = 1, critChance = 0): number {
    if (!unit.actor.alive) return 0;
    const defenderStatus = getStatusModifiers(this.statusEffects.enemies[unit.actor.id] ?? []);
    const attackerStatus = getStatusModifiers(this.statusEffects.player);
    const result = resolveTypedDamage({
      type, base, multiplier: multiplier
        * (sourceId === 'hero' && this.potions.buffs.fury > 0 ? POTIONS.fury.damageMultiplier : 1)
        * (sourceId === 'hero' && this.hasShrineBlessing('damage') ? 1.25 : 1)
        * Math.max(0.1, 1 + (attackerStatus.damageDealt ?? 0))
        * Math.max(0.1, 1 + (defenderStatus.damageTaken ?? 0)), critChance,
      defenderArmor: 10 + this.level * 3, defenderLevel: this.level,
      shield: unit.elite?.shield ?? 0,
      resistancePercent: Math.min(95, this.enemyResistance(unit, type) +
        100 * Math.min(0.8, getStatusModifiers(this.statusEffects.enemies[unit.actor.id] ?? []).damageReduction ?? 0))
    }, this.rng);
    if (unit.elite) unit.elite.shield = result.shieldRemaining;
    this.publishDamage(sourceId, unit.actor.id, type, result);
    return this.hitEnemy(result.damage, unit);
  }

  private applyDamage(power: number, unit = this.focusedUnit, type: DamageType = 'physical'): number {
    if (!unit.actor.alive) return 0;
    const stats = this.currentStats();
    const rolled = stats.damageMin + this.rng.next() * (stats.damageMax - stats.damageMin);
    const primary = ['MAGE', 'NECROMANCER', 'WARLOCK'].includes(this.classId)
      ? stats.intelligence : this.classId==='ROGUE'?stats.dexterity:stats.strength;
    return this.resolveEnemyDamage(
      rolled, unit, type, 'hero',
      (1 + primary * 0.035) * Math.max(0, power)
        * (this.classId === 'WARRIOR' && this.player.health <= this.player.maxHealth * 0.4
          ? 1 + projectTalentBonuses(this.talentRanks).lowHealthDamageMultiplier : 1)
        * (this.classId === 'PALADIN' && type === 'holy'
          ? 1 + projectTalentBonuses(this.talentRanks).holyDamage
            + stats.skillRank*0.04 : 1),
      stats.critChance
    );
  }

  private dealPlayerDamage(base: number, type: DamageType, sourceId: string,
    delivery: 'hit' | 'status-tick' = 'hit'): boolean {
    if (!this.player.alive || this.respawnProtectionSeconds > 0 || this.inVillageSafety()
      || (this.classId==='ROGUE' && this.rogueStealthSeconds>0)) return false;
    const stats = this.currentStats();
    const resistance = type === 'fire' ? stats.fireResist
      : type === 'frost' ? stats.frostResist
      : type === 'lightning' ? stats.lightningResist
      : type === 'poison' ? stats.poisonResist
      : type === 'shadow' ? stats.shadowResist
      : type === 'holy' ? stats.holyResist : 0;
    const attackerStatus = getStatusModifiers(this.statusEffects.enemies[sourceId] ?? []);
    const defenderStatus = getStatusModifiers(this.statusEffects.player);
    const result = resolveTypedDamage({
      type,
      base: base * Math.max(0.1, 1 + (attackerStatus.damageDealt ?? 0))
        * Math.max(0.1, 1 + (defenderStatus.damageTaken ?? 0)),
      defenderArmor: stats.armor, defenderLevel: this.level,
      resistancePercent: Math.min(95, resistance
        + (type !== 'physical' && this.potions.buffs.resistance > 0
          ? POTIONS.resistance.resistanceBonus : 0)
        + 100 * Math.min(0.8, getStatusModifiers(this.statusEffects.player).damageReduction ?? 0)),
      dodgeChance: stats.dodgeChance,
      blockChance: stats.blockChance, shield: this.shield
    }, this.rng);
    this.shield = result.shieldRemaining;
    this.publishDamage(sourceId, this.player.id, type, result);
    if (result.damage > 0) this.hitPlayer(result.damage);
    // Periodic status damage retains attribution and mitigation but is not a
    // new landed enemy strike. Re-running on-hit procs here would let an elite
    // poison tick stack/refresh its own status indefinitely, even after death.
    const elite = delivery === 'hit' ? this.units.find(unit => unit.actor.id === sourceId)?.elite : undefined;
    if (elite) {
      for (const action of eliteOnHitPlan(elite.modifiers, {
        sourceId, targetId: this.player.id, hit: result.damage > 0,
        critical: result.critical, damage: result.damage
      }) ?? []) {
        if (action.kind === 'status' && this.player.alive) this.applyCanonicalStatus(
          'player', action.statusId, sourceId, action.magnitude, action.durationSeconds);
      }
    }
    return result.damage > 0;
  }

  private fireBolt(source: EnemyUnit, target: Point, radius: number, base: number, action?: MonsterAction): void {
    const shot: ProjectileSnapshot = {
      id: 'projectile-' + (++this.nextProjectileId),
      sourceId: source.actor.id, x: source.actor.x, y: source.actor.y,
      target: { ...target }, type: action?.statusId === 'poisoned' ? 'poison'
        : action?.statusId === 'slowed' ? 'frost' : 'shadow',
      speed: 560, radius, remaining: 2.5, base,
      ...(action?.statusId ? { statusId: action.statusId } : {}),
      ...(action?.statusDuration ? { statusDuration: action.statusDuration } : {}),
      ...(action?.statusMagnitude ? { statusMagnitude: action.statusMagnitude } : {})
    };
    this.projectiles.push(shot);
    this.events.push({ type: 'projectileLaunch', id: shot.id, sourceId: shot.sourceId });
  }

  private tickProjectiles(dt: number): void {
    const remaining: ProjectileSnapshot[] = [];
    for (const shot of this.projectiles) {
      const length = distance(shot, shot.target);
      const travel = Math.min(length, shot.speed * dt);
      if (length > 0.001) {
        shot.x += (shot.target.x - shot.x) / length * travel;
        shot.y += (shot.target.y - shot.y) / length * travel;
      }
      shot.remaining -= dt;
      const blocked = !this.areaNavigation.canOccupy(shot, 3, this.world.obstacles);
      const landed = distance(shot, shot.target) < 3;
      if (!blocked && !landed && shot.remaining > 0) {
        remaining.push(shot);
        continue;
      }
      const sanctuary = this.inSettlementSafety();
      const impact = !blocked && landed && !sanctuary
        && distance(this.player, shot.target) <= shot.radius && this.player.alive;
      const hit = impact && (shot.base <= 0
        || this.dealPlayerDamage(shot.base, shot.type, shot.sourceId));
      if (hit && shot.statusId && this.player.alive) {
        this.applyCanonicalStatus('player', shot.statusId, shot.sourceId,
          shot.statusMagnitude, shot.statusDuration);
      }
      this.events.push({ type: 'projectileImpact', id: shot.id, hit: Boolean(hit) });
      this.events.push({ type: 'enemyAttack', enemyId: shot.sourceId, hit: Boolean(hit) });
    }
    this.projectiles = this.player.alive ? remaining : [];
  }

  private skillDamageType(slot: SkillSlot): DamageType {
    const id = SKILLS[this.classId][slot].id;
    if (id === 'fireball' || id === 'soulBurn') return 'fire';
    if (id === 'frostNova') return 'frost';
    if (id === 'poisonBlade') return 'poison';
    if (id === 'lifeDrain') return 'shadow';
    if (id === 'judgment' || id === 'consecration') return 'holy';
    return 'physical';
  }

  private hitEnemy(damage: number, unit: EnemyUnit): number {
    if (!unit.actor.alive || damage <= 0) return 0;
    const dealt = Math.min(unit.actor.health, Math.max(0, Math.round(damage)));
    if (dealt === 0) return 0;
    unit.actor.health -= dealt;
    this.events.push({ type: 'hit', targetId: unit.actor.id, damage: dealt });
    if (unit.actor.health === 0) this.defeatEnemy(unit);
    return dealt;
  }
  /** Authoritative cast commitment. Damage/periodic effects start at impact, not input. */
  private performCast(slot: SkillSlot, aim?: SkillAim): void {
    if (this.warriorAction || this.classAction) return;
    const skill = SKILLS[this.classId][slot];
    const unit = this.focusedUnit;
    if (this.cooldowns[slot] > 0.0001 || this.resource + 0.0001 < skill.cost) return;
    const aimed = aim?.mode === 'GROUND_POSITION' || aim?.mode === 'AREA' || aim?.mode === 'DIRECTION';
    if (skill.target === 'enemy' && !aimed
      && (!unit.actor.alive || distance(this.player, unit.actor) > skill.range + 0.5)) return;
    const targetId = skill.target === 'enemy' ? unit.actor.id : null;
    this.resource = Math.max(0, this.resource - skill.cost);
    this.cooldowns[slot] = skill.cooldown;
    this.pendingSkill = null;
    this.pendingAim = null;
    const point = (aim?.mode === 'GROUND_POSITION' || aim?.mode === 'AREA')
      ? aim.position : skill.target === 'enemy' ? unit.actor : this.player;
    this.classAction = {
      kind: 'skill', slot, targetId,
      ...(aim ? { aim: structuredClone(aim) } : {}),
      timeline: startCombatTimeline(classSkillTimeline(skill)).state
    };
    this.events.push({ type: 'cast', skillId: skill.id, x: point.x, y: point.y });
  }

  /** A single fixed-step resolver for every non-Warrior attack and ability. */
  private tickClassTimeline(): void {
    const action = this.classAction;
    if (!action) return;
    if (!this.player.alive || this.statusEffects.player.some(s =>
      s.id === 'stunned' || s.id === 'frozen')) {
      cancelCombatTimeline(action.timeline);
      this.classAction = null;
      return;
    }
    const result = advanceCombatTimeline(action.timeline, 1);
    action.timeline = result.state;
    for (const event of result.events) {
      if (event.type !== 'impact') continue;
      if (action.kind === 'basic') {
        const target = this.units.find(unit =>
          unit.actor.id === action.targetId && unit.actor.alive);
        if (target && distance(this.player, target.actor) <= this.rogueAttackRange() + 10
          && this.areaNavigation.hasLineOfSight(this.player,target.actor,this.world.obstacles)) {
          this.applyDamage(1, target);
          if (this.classId === 'PALADIN') {
            this.resource = Math.min(this.currentStats().maxResource,this.resource+5);
          }
          if (this.classId === 'NECROMANCER' || this.classId === 'WARLOCK') {
            this.resource = Math.min(CLASSES[this.classId].resourceMax, this.resource + 8);
          }
        }
      } else if (action.paladinAbilityId) {
        this.resolvePaladinImpact(action.paladinAbilityId,action.targetId);
      } else if (action.mageAbilityId) {
        this.resolveMageImpact(action.mageAbilityId, action.targetId, action.aim);
      } else if (action.necroAbilityId) {
        this.resolveNecroImpact(action.necroAbilityId,action.targetId,action.aim);
      } else if (action.rogueAbilityId) {
        this.resolveRogueImpact(action.rogueAbilityId,action.targetId,action.aim);
      } else if (action.warlockAbilityId) {
        this.resolveWarlockImpact(action.warlockAbilityId,action.targetId);
      } else if (action.slot) {
        this.resolveClassCast(action.slot, action.aim, action.targetId);
      }
    }
    if (action.timeline.phase === 'complete' || action.timeline.phase === 'cancelled') {
      this.classAction = null;
    }
  }

  /** Previously instantaneous skill effects, now executed exclusively at the hit frame. */
  private resolveClassCast(slot: SkillSlot, aim?: SkillAim, targetId?: string | null): void {
    const skill = SKILLS[this.classId][slot];
    const unit = (targetId
      ? this.units.find(unit => unit.actor.id === targetId) : null) ?? this.focusedUnit;
    if (skill.kind === 'dash' && aim?.mode === 'DIRECTION') {
      const length = Math.hypot(aim.direction.x, aim.direction.y);
      const dx = aim.direction.x / length, dy = aim.direction.y / length;
      this.areaNavigation.moveActor(this.player, {
        x: this.player.x + dx * Math.min(skill.range, 170),
        y: this.player.y + dy * Math.min(skill.range, 170)
      }, Math.min(skill.range, 170), ACTOR_RADIUS, this.world.obstacles);
    } else if (skill.kind === 'dash' && unit.actor.alive) {
      this.follow(this.player, unit.actor, skill.range, 1, 56);
    }
    const mageBonuses = this.classId === 'MAGE'
      ? projectTalentBonuses(this.talentRanks) : null;
    if (this.classId==='ROGUE' && skill.id==='shadowDash' && aim?.mode==='DIRECTION')
      this.rogueStealthSeconds=Math.max(this.rogueStealthSeconds,0.7);
    if (skill.id === 'raiseSkeleton' && this.classId === 'NECROMANCER') {
      this.spawnNecroAlly('skeleton');
    } else if (skill.id === 'fireball' && aim?.mode === 'GROUND_POSITION') {
      for (const target of [...this.aliveEnemies]) {
        if (distance(aim.position, target.actor) > (skill.impactRadius ?? 66)
          * (1 + (mageBonuses?.areaRadius ?? 0))) continue;
        this.applyDamage(skill.power * (1 + (mageBonuses?.spellPower ?? 0)), target, 'fire');
        if (target.actor.alive && skill.duration) {
          this.applyEffect('enemy', {
            id: 'burning',
            remaining: skill.duration * (1 + (mageBonuses?.burnDuration ?? 0)),
            magnitude: Math.max(3, Math.round(2 + this.currentStats().intelligence * 0.25)),
            tick: 0
          }, target);
        }
      }
    } else if (skill.kind === 'strike' || skill.kind === 'dash'
      || skill.kind === 'dot' || skill.kind === 'drain') {
      const damage = unit.actor.alive && (aim?.mode !== 'DIRECTION'
        || distance(this.player, unit.actor) <= 75)
        ? this.applyDamage(skill.power
          *(this.classId==='NECROMANCER' && skill.id==='boneSpear'
            ? 1+projectTalentBonuses(this.talentRanks).necroBoneDamage : 1),
          unit, this.skillDamageType(slot)) : 0;
      if (skill.kind === 'drain' && this.player.alive) {
        this.player.health = resolveHealing(this.player.health, this.player.maxHealth, Math.ceil(damage * 0.65)).health;
      }
      // Existing class spells now expose the full canonical status vocabulary.
      // These are one-shot impact hooks, never extra damage timers.
      if (damage > 0 && unit.actor.alive) {
        const extras: Readonly<Record<string, readonly StatusId[]>> = {
          judgment: ['vulnerable'], boneSpear: ['cursed'],
          poisonBlade: ['bleeding'], lifeDrain: ['cursed'], soulBurn: ['silenced']
        };
        for (const id of extras[skill.id] ?? []) {
          this.applyCanonicalStatus('enemy', id, 'hero', undefined, undefined, unit);
        }
      }
      if (skill.id === 'shadowDash' && damage > 0) {
        this.applyCanonicalStatus('player', 'haste', 'hero', 0.15, 2.5);
      }
      if (skill.effect && skill.duration && unit.actor.alive
        && ['stunned', 'poisoned', 'burning'].includes(skill.effect)) {
        const magnitude = skill.effect === 'stunned' ? 0
          : Math.max(3, Math.round(2 + this.currentStats().intelligence * 0.25));
        this.applyEffect('enemy',
          { id: skill.effect, remaining: skill.duration, magnitude, tick: 0 }, unit);
      }
    } else if (skill.kind === 'nova') {
      for (const target of [...this.aliveEnemies]) {
        const center = aim?.mode === 'AREA' ? aim.position : this.player;
        if (distance(center, target.actor) > (skill.impactRadius ?? skill.range)
          * (1 + (mageBonuses?.areaRadius ?? 0))) continue;
        this.applyDamage(skill.power * (1 + (mageBonuses?.spellPower ?? 0)),
          target, this.skillDamageType(slot));
        if (target.actor.alive && skill.effect && skill.duration) {
          this.applyEffect('enemy',
            { id: skill.effect,
              remaining: skill.duration * (skill.id === 'frostNova'
                ? (1 + (mageBonuses?.chillDuration ?? 0)) : 1),
              magnitude: skill.id === 'frostNova'
                ? 0.25 + (mageBonuses?.coldSlow ?? 0) : 0,
              tick: 0 }, target);
          if (skill.id === 'frostNova' && distance(center, target.actor) <= 70) {
            this.applyCanonicalStatus('enemy', 'frozen', 'hero', 1, 1.2, target);
          }
        }
      }
    } else if ((skill.kind === 'aura' || skill.kind === 'summon') && skill.effect && skill.duration) {
      if (skill.id === 'consecration') {
        const barrier = Math.round(this.player.maxHealth * 0.25);
        this.applyCanonicalStatus('player', 'shielded', 'hero', barrier, skill.duration);
        this.applyCanonicalStatus('player', 'regeneration', 'hero', 4, skill.duration);
        this.applyCanonicalStatus('player', 'fortified', 'hero', 0.1, skill.duration);
      }
      this.applyEffect('player',
        { id: skill.effect, remaining: skill.duration, magnitude: skill.power, tick: 0 });
    }
  }

  private hitPlayer(amount: number): void {
    if (!this.player.alive || amount <= 0) return;
    const applied = Math.max(1, Math.min(this.player.health, Math.round(amount)));
    this.player.health -= applied;
    this.events.push({ type: 'hit', targetId: this.player.id, damage: applied });
    if (this.player.health === 0) {
      this.player.alive = false;
      this.finiteWilderness?.regional?.aggroTracker.reset();
      this.respawnAt = chooseRespawnDestination(this.zone, this.player,
        [...this.activatedCheckpointIds], this.wilderness.layout,this.installedCheckpoints());
      this.respawnProtectionSeconds = 0;
      this.paused = false;
      this.warriorPending = null;
      this.warriorAction = null;
      this.classAction = null;
      this.pendingSkill = null;
      this.pendingAim = null;
      this.pendingNpc = null;
      this.pendingTown = null;
      this.pendingPortal = false; this.pendingDungeonEntrance = null;
      this.pendingObject = null;
      this.pendingCryptPropId = null;
      this.movePath = [];
      this.attackTarget = null;
      this.pickupTarget = null;
      this.selectedTargetId = null;
      this.holdPosition = false;
      this.movementSpeed = 0;
      this.healthRegenCarry = 0;
      this.attackTimer = 0;
      this.accumulator = 0;
      this.shield = 0;
      this.projectiles = [];
      this.rogueTraps = [];
      this.rogueStealthSeconds = 0;
      this.rogueCooldowns = {};
      this.rogueNextTrapSequence = 1;
      this.eliteQueue = [];
      this.cryptArmedTraps.clear();
      this.statusEffects = { player: [], enemies: (this.finiteZone||this.finiteDungeon)?this.statusEffects.enemies:{} };
      this.potions = { ...this.potions, buffs: { resistance: 0, fury: 0 } };
      this.shrineBlessings=[];
      this.pendingEnvironmentId=null;
      this.effects = emptyEffects();
      for (const unit of this.units) {
        // Cancel attack windups against the dead hero, not persistent effects.
        unit.intent = null;
        if(!this.finiteZone&&!this.finiteDungeon)unit.effects = [];
      }
      this.events.push({ type: 'playerDeath' });
    }
  }
  /** Only aura/summon ticks remain here; all 15 statuses tick in statusRuntime. */
  private tickEffects(dt: number): void {
    for (const unit of this.units) {
      for (const effect of unit.effects) {
        if (isLegacyStatus(effect.id)) continue;
        effect.remaining -= dt;
        effect.tick += dt;
      }
      unit.effects = unit.actor.alive
        ? unit.effects.filter(effect => !isLegacyStatus(effect.id) && effect.remaining > 0)
        : [];
    }
    for (const effect of this.effects.player) {
      if (isLegacyStatus(effect.id)) continue;
      effect.remaining -= dt;
      effect.tick += dt;
      while (effect.tick >= 1 && effect.remaining > -0.0001 && this.player.alive) {
        effect.tick -= 1;
        if (effect.id === 'consecration') {
          this.player.health = resolveHealing(
            this.player.health, this.player.maxHealth,
            Math.max(1, Math.round(this.player.maxHealth * 0.025))
          ).health;
          for (const unit of [...this.aliveEnemies]) {
            if (distance(this.player, unit.actor) <= 135) this.applyDamage(effect.magnitude, unit, 'holy');
          }
        } else if (effect.id === 'skeleton') {
          const target = this.aliveEnemies.find(unit => distance(this.player, unit.actor) <= 280);
          if (target) this.applyDamage(effect.magnitude, target);
        }
      }
    }
    this.effects.player = this.effects.player.filter(effect =>
      !isLegacyStatus(effect.id) && effect.remaining > 0);
  }

  private beginMonsterAttack(unit: EnemyUnit, choice?: MonsterAction): void {
    const actor = unit.actor;
    const def = ENEMY_DEFINITIONS[actor.type];
    const pattern = choice?.attack ?? def.attack;
    const center = pattern === 'sweep' ? actor : this.player;
    const windup = choice?.windup ?? def.windup;
    unit.intent = {
      pattern, x: center.x, y: center.y,
      radius: choice?.areaRadius ?? (choice && pattern === 'sweep'
        ? Math.max(65, choice.range) : def.dangerRadius),
      remaining: windup, total: windup,
      ...(choice ? { abilityId: choice.id } : {})
    };
    if (choice) {
      (unit.abilityCooldowns ??= {})[choice.id] = choice.cooldown;
    }
    this.events.push({ type: 'enemyWindup', enemyId: actor.id, pattern });
  }

  /** Deterministic tactical planner: obstacle-aware movement, role-specific actions. */
  private updateMonsterTactics(unit: EnemyUnit, dt: number, alertedRange?:number): void {
    const actor = unit.actor;
    const def = ENEMY_DEFINITIONS[actor.type];
    const profile = getEnemyArchetype(enemyArchetype(actor.type));
    if (!profile || !actor.alive || !this.player.alive) return;
    const home = resolveEnemyHome(unit, {
      wave: this.wave,
      positions: this.zone === 'crypt' && this.dungeonStage === 1
        ? this.dungeonBossPositions : this.world.encounterPositions,
      crypt: this.zone === 'crypt',
      events: this.zone === 'wilderness' ? this.worldEventPlans : [],
      population: this.finiteZone ? this.finiteWilderness!.manifest : undefined,
      populationHomeIndex: this.finiteZone ? this.finiteWilderness!.homeIndex : undefined
    });
    if (!home) return;
    const {origin} = home;
    const role = enemyArchetype(actor.type);
    const sanctuary = this.inSettlementSafety();
    const territory=this.finiteZone?this.finiteWilderness!.combatIndex.get(actor.id):undefined;
    const regional=this.regionalActor(actor.id);
    const outsideTerritory=regional?!regional.canEngage(actor.id,this.player):
      territory&&!canEngagePopulationTarget(territory,actor,this.player);
    const target = sanctuary||outsideTerritory?null:this.player;
    const aggro=regional
      ? (alertedRange??regionalDetectionRange(def.aggro,territory?.starter??false))
      : territory?Math.min(def.aggro,territory.leashRadius):def.aggro;
    const sameGroup=(other:EnemyUnit)=>!territory||this.finiteWilderness!.combatIndex.get(other.actor.id)===territory;
    const toPlayer = distance(actor, this.player);
    const lineOfSight = this.areaNavigation.hasLineOfSight(actor, this.player, this.world.obstacles);
    const abilityCooldowns = unit.abilityCooldowns ?? (unit.abilityCooldowns = {});
    const actions = monsterActions(actor.type);
    const ready = (action: MonsterAction): boolean =>
      (abilityCooldowns[action.id] ?? 0) <= 0;
    // Heal first when an ally is critically injured; defensive buffs are secondary.
    const healSkill = actions.find(action => action.kind === 'heal');
    const urgentHeal = !!healSkill && this.units.some(other =>
      other !== unit && other.actor.alive&&sameGroup(other)
      && other.actor.health / other.actor.maxHealth < 0.88
      && distance(actor, other.actor) <= healSkill.range);
    // Buffs are committed as simulation statuses, not cosmetic renderer effects.
    // Damaging frenzy uses the same canonical damageDealt modifier as Cursed.
    const buff = !urgentHeal && target && toPlayer <= aggro && unit.cooldown <= 0
      ? actions.find(action => action.kind === 'buff' && ready(action)
        && this.units.some(u => u !== unit && u.actor.alive&&sameGroup(u)
          && distance(actor, u.actor) <= action.range)) : undefined;
    if (buff && buff.statusId) {
      const base = statusRule(buff.statusId, buff.statusMagnitude, buff.statusDuration);
      const rule = buff.buffType === 'damageBonus'
        ? { ...base, modifiers: { moveSpeed: 1, damageDealt: 1 } } : base;
      for (const ally of this.units) {
        if (!ally.actor.alive || !sameGroup(ally) || distance(actor, ally.actor) > buff.range) continue;
        this.statusEffects.enemies[ally.actor.id] = applyStatus(
          this.statusEffects.enemies[ally.actor.id] ?? [], rule,
          actor.id, monsterStatusImmunities(ally.actor.type));
      }
      abilityCooldowns[buff.id] = buff.cooldown;
      unit.cooldown = Math.max(unit.cooldown, 0.65);
      this.syncLegacyStatuses();
      this.events.push({ type: 'enemyBuff', enemyId: actor.id, abilityId: buff.id });
      return;
    }

    // Charge, pounce and ranged control can start beyond ordinary attack range.
    // Defensive area skills may fire inside their radius before a caster flees.
    const specialist = target && unit.cooldown <= 0
      && distance(actor, origin) <= profile.leashRange
      && distance(origin, target) <= profile.leashRange
      ? actions.find(action => (action.kind === 'damage' || action.kind === 'debuff')
        && ready(action) && toPlayer <= action.range
        && (lineOfSight || (!regional && action.attack === 'sweep'))
        && (action.attack === 'leap' && toPlayer > def.attackRange
          || action.attack === 'bolt' && action.statusId !== undefined
            && toPlayer > def.attackRange
          || action.attack === 'sweep' && action.areaRadius !== undefined
            && toPlayer <= action.areaRadius && role === 'caster')) : undefined;
    if (specialist) {
      this.beginMonsterAttack(unit, specialist);
      return;
    }

    // Only ready healer/support decisions consume ally geometry. Buff and
    // specialist actions above use their original independent eligibility rules.
    const abilityCooldown=healSkill?Math.max(unit.cooldown,abilityCooldowns[healSkill.id]??0):unit.cooldown;
    const allies = target&&(role==='healer'||role==='support')&&abilityCooldown===0
      ? this.units.filter(u => u !== unit && u.actor.alive&&sameGroup(u)
        && (!this.finiteZone || distance(actor,u.actor)<=400)).map(u => ({
        ...u.actor,
        lineOfSight: this.areaNavigation.hasLineOfSight(actor, u.actor, this.world.obstacles),
        reachable: this.areaNavigation.findPath(actor, u.actor, ACTOR_RADIUS, this.world.obstacles).length > 0
      })) : [];

    // Resolve only the routes the tactical policy consumes. Reuse an exact
    // route inside this synchronous decision, never across simulation steps.
    let travel:Point[]|undefined,homeTravel:Point[]|undefined;
    const routeTo=(dest:Point)=>regional?regional.routeTo(actor.id,dest):
      this.areaNavigation.findPath(actor,dest,ACTOR_RADIUS,this.world.obstacles);
    // Until authored, clearance-validated guard posts exist, settle at the
    // reserved home. In particular a summon's self-origin must not drift.
    const decision = planEnemyBehaviorWithQueries({
      actor, origin, target, allies,
      config: {
        archetypeId: role, aggroRange: aggro,
        attackRange: def.attackRange,
        preferredDistance: Math.min(def.preferredRange, def.attackRange),
        leashRange: territory?territory.leashRadius+distance(origin,territory.anchor):Math.max(profile.leashRange, def.aggro + 100),
        specialRange: role === 'healer' ? (healSkill?.range ?? 220)
          : role === 'ambusher' ? (regional ? aggro : Math.min(def.aggro, 230))
            : Math.min(def.aggro, Math.max(def.attackRange, 230)),
        healHealthRatio: 0.88,
        fleeHealthRatio: profile.retreatThreshold
      },
      attackCooldown: unit.cooldown,
      abilityCooldown,
      lineOfSight,
      navigation: {
        targetReachable:()=>target===null||
          (travel??=routeTo(target)).length>0,
        originReachable:()=>
          (homeTravel??=routeTo(origin)).length>0,
        repositionReachable: true,
        retreatReachable: true,
        patrolReachable: false
      }
    });

    if (decision.action === 'heal') {
      const ally = this.units.find(u => u.actor.id === decision.targetId && u.actor.alive);
      if (ally && healSkill && ready(healSkill) && unit.cooldown <= 0
        && distance(actor, ally.actor) <= healSkill.range
        && this.areaNavigation.hasLineOfSight(actor, ally.actor, this.world.obstacles)) {
        const healed = resolveHealing(ally.actor.health, ally.actor.maxHealth, healSkill.damage);
        ally.actor.health = healed.health;
        this.statusEffects.enemies[ally.actor.id] = dispelStatuses(
          this.statusEffects.enemies[ally.actor.id] ?? [], { categories: ['curse'] });
        abilityCooldowns[healSkill.id] = healSkill.cooldown;
        unit.cooldown = Math.max(unit.cooldown, 0.65);
        this.syncLegacyStatuses();
        this.events.push({
          type: 'enemyHeal', enemyId: actor.id, targetId: ally.actor.id, amount: healed.healed
        });
      }
      return;
    }
    if (decision.action === 'attack' || decision.action === 'cast') {
      if (decision.targetId !== this.player.id || unit.cooldown > 0 || !target) return;
      const choice = actions.find(action =>
        (action.kind === 'damage' || action.kind === 'debuff') && ready(action)
        && toPlayer <= action.range
        && (lineOfSight || action.attack === 'sweep'));
      this.beginMonsterAttack(unit, choice);
      return;
    }
    if ('destination' in decision) {
      const dest = decision.destination;
      if (!this.areaNavigation.canOccupy(dest, ACTOR_RADIUS, this.world.obstacles)) return;
      const route=target&&travel!==undefined&&dest.x===target.x&&dest.y===target.y?travel:
        homeTravel!==undefined&&dest.x===origin.x&&dest.y===origin.y?homeTravel:
          routeTo(dest);
      if (!route.length) return;
      const point={x:route[0]!.x,y:route[0]!.y};
      const slowed = getStatusModifiers(this.statusEffects.enemies[actor.id] ?? []).moveSpeed ?? 0;
      const pace = def.speed * profile.speedMultiplier * (unit.elite?.speedMultiplier ?? 1) * Math.max(0.25, 1 + slowed);
      const stop = decision.action === 'chase' && route.length === 1
        && distance(dest, this.player) < 0.01
        ? Math.max(0, def.preferredRange - 4) : 0;
      this.follow(actor, point, pace, dt, stop);
    }
  }

  private updateEnemyAI(unit: EnemyUnit, dt: number, alertedRange?:number): void {
    if (!unit.actor.alive || !this.player.alive) { unit.intent = null; return; }
    // The starter camp is a sanctuary even if the player retreats mid-combat.
    if (this.inSettlementSafety()) {
      unit.intent = null;
      if (this.wave >= 2 || this.finiteZone) this.updateMonsterTactics(unit, dt);
      return;
    }
    unit.cooldown = Math.max(0, unit.cooldown - dt);
    if (unit.abilityCooldowns) {
      for (const id of Object.keys(unit.abilityCooldowns)) {
        unit.abilityCooldowns[id] = Math.max(0, unit.abilityCooldowns[id]! - dt);
      }
    }
    const actor = unit.actor;
    const def = ENEMY_DEFINITIONS[actor.type];
    if (unit.effects.some(effect => effect.id === 'stunned')
      || this.statusEffects.enemies[actor.id]?.some(effect =>
        effect.id === 'stunned' || effect.id === 'frozen')) {
      if (unit.intent) {
        unit.intent = null;
        unit.cooldown = Math.max(unit.cooldown, 0.55);
      }
      return;
    }
    const bossAction = optionalDungeonBossAction(this.optionalVisit?.identity.dungeonId,this.dungeonStage,actor.id);
    if (unit.intent) {
      const intent = unit.intent;
      intent.remaining -= dt;
      if (intent.remaining > 0) return;
      unit.intent = null;
      unit.cooldown = def.cooldown;
      const special = bossAction && intent.abilityId === bossAction.id ? bossAction : undefined;
      if (special && !canResolveOptionalDungeonBossAction(special,actor,intent,this.world.obstacles,
        this.areaNavigation.movementSegmentClear)) {
        this.events.push({ type: 'enemyAttack', enemyId: actor.id, hit: false });
        return;
      }
      if (intent.pattern === 'leap') {
        // The optional boss charge requires the entire swept segment to be clear.
        // Other monsters retain their existing landing behavior.
        const regional=this.regionalActor(actor.id);
        if(regional){
          const result=regional.tryStep(actor.id,intent,Math.max(1,distance(actor,intent)));
          if(result!=='moved'&&result!=='unchanged')return;
        }else if (this.areaNavigation.canOccupy(intent, ACTOR_RADIUS, this.world.obstacles)) {
          actor.x = intent.x;
          actor.y = intent.y;
        }
      }
      const action = special ?? (intent.abilityId ? monsterAction(actor.type, intent.abilityId) : undefined);
      const baseDamage = action ? action.damage : def.baseDamage + this.level * 2;
      if (intent.pattern === 'bolt') {
        this.fireBolt(unit, intent, intent.radius, baseDamage * (unit.elite?.damageMultiplier ?? 1), action);
        return;
      }
      const hit = distance(this.player, intent) <= intent.radius
        && (!special || this.areaNavigation.hasLineOfSight(actor,this.player,this.world.obstacles))
        && (baseDamage <= 0 || this.dealPlayerDamage(baseDamage * (unit.elite?.damageMultiplier ?? 1),
          intent.pattern === 'leap' && !action ? 'poison' : 'physical', actor.id));
      if (hit && action?.statusId && this.player.alive) {
        this.applyCanonicalStatus('player', action.statusId, actor.id,
          action.statusMagnitude, action.statusDuration);
      } else if (hit && !action && intent.pattern === 'leap' && this.player.alive) {
        this.applyCanonicalStatus('player', 'poisoned', actor.id, 3, 3);
      }
      this.events.push({ type: 'enemyAttack', enemyId: actor.id, hit: Boolean(hit) });
      return;
    }

    if (bossAction && unit.cooldown <= 0 && (unit.abilityCooldowns?.[bossAction.id] ?? 0) <= 0
      && distance(actor,this.player) <= bossAction.range
      && this.areaNavigation.hasLineOfSight(actor,this.player,this.world.obstacles)
      && canResolveOptionalDungeonBossAction(bossAction,actor,this.player,this.world.obstacles,
        this.areaNavigation.movementSegmentClear)) {
      this.beginMonsterAttack(unit,bossAction);
      return;
    }
    if (this.zone === 'wilderness' && (this.wave >= 2 || this.finiteZone)) {
      this.updateMonsterTactics(unit, dt, alertedRange);
      return;
    }
    const dist = distance(actor, this.player);
    if (dist > def.aggro) return;
    const slowed = unit.effects.some(effect => effect.id === 'chilled');
    const speed = def.speed * (unit.elite?.speedMultiplier ?? 1) * (slowed ? 0.35 : 1);
    if (dist > def.preferredRange + 10) {
      this.follow(actor, this.player, speed, dt, def.preferredRange);
    } else if (def.attack === 'bolt' && dist > 0 && dist < def.preferredRange - 23) {
      const retreat = {
        x: actor.x + (actor.x - this.player.x) / dist * speed * dt,
        y: actor.y + (actor.y - this.player.y) / dist * speed * dt
      };
      this.areaNavigation.moveActor(actor, retreat, speed * dt, ACTOR_RADIUS, this.world.obstacles);
    }
    // Formation spacing prevents all mobs from collapsing into one sprite.
    for (const other of this.units) {
      if (other === unit || !other.actor.alive) continue;
      const delta = distance(actor, other.actor);
      if (delta < ENEMY_SEPARATION && delta > 0.01) {
        const retreat = {
          x: actor.x + (actor.x - other.actor.x) / delta * 8,
          y: actor.y + (actor.y - other.actor.y) / delta * 8
        };
        this.areaNavigation.moveActor(actor, retreat, Math.min(8, speed * dt * 0.65), ACTOR_RADIUS, this.world.obstacles);
      }
    }
    if (unit.cooldown > 0 || distance(actor, this.player) > def.attackRange) return;
    const center = def.attack === 'sweep' ? actor : this.player;
    unit.intent = {
      pattern: def.attack, x: center.x, y: center.y,
      radius: def.dangerRadius, remaining: def.windup, total: def.windup
    };
    this.events.push({ type: 'enemyWindup', enemyId: actor.id, pattern: def.attack });
  }

  /** Commit before awarding. Optional summons and duplicate slots are never rewarded. */
  private claimDungeonReward(slot:string):boolean {
    if (!this.optionalVisit) return true;
    const id=optionalDungeonRewardId(this.optionalVisit.identity.dungeonId,slot);
    if (!id || this.optionalDungeonRewards.has(id)) return false;
    this.optionalDungeonRewards.add(id);
    return true;
  }

  private get dungeonBossPositions(): readonly Readonly<Point>[] {
    const interior = this.optionalVisit?.interior;
    return interior ? [interior.bossSpawn, ...interior.bossGuardSpawns] : CRYPT_RUNTIME_BOSS_POSITIONS;
  }

  private get cryptEntrance(): ActIDungeonEntrance {
    // Both the legacy planner and installed worlds require exactly one crypt.
    return this.dungeonEntrances.find(entry=>entry.id==='crypt')!;
  }

  private get portalPosition(): Readonly<Point> {
    return this.zone === 'wilderness' ? (this.pendingDungeonEntrance ?? this.cryptEntrance).position : this.dungeonExit;
  }

  private tryPendingPortal(): boolean {
    const optional = this.pendingDungeonEntrance;
    if (distance(this.player,this.portalPosition) > (optional || this.optionalVisit ? 72 : 78)) return false;
    if (this.portalNeedsSight && !this.areaNavigation.hasLineOfSight(this.player,this.portalPosition,this.world.obstacles)) return false;
    if (optional) {
      const visit = planOptionalDungeonEntry(this.wilderness,optional.id,this.player);
      if (!visit) { this.pendingPortal=false; this.pendingDungeonEntrance=null; return false; }
      this.changeZone(visit);
    } else {
      this.changeZone();
    }
    return true;
  }

  private get portalNeedsSight(): boolean {
    return !!(this.pendingDungeonEntrance || this.optionalVisit || this.wilderness.dungeonEntrances);
  }

  /** Switch areas without persisting any dungeon, enemy or world state. */
  private changeZone(visit: OptionalDungeonVisit | null = null): void {
    const destination: ZoneId = this.zone === 'wilderness' ? 'crypt' : 'wilderness';
    const seed = this.world.seed;
    const wilderness = destination === 'wilderness' ? this.wilderness : null;
    const returnPosition = wilderness && this.optionalVisit
      ? planOptionalDungeonExit(wilderness, this.optionalVisit.identity, this.player) : null;
    if (wilderness && this.optionalVisit && !returnPosition) { this.pendingPortal = false; this.pendingDungeonEntrance = null; return; }
    this.archiveDungeonCombat();
    this.archiveWildernessCombat();
    this.optionalVisit = destination === 'crypt' ? visit : null;
    this.zone = destination;
    this.finiteWilderness?.regional?.aggroTracker.reset();
    this.dungeonMap=null;this.questRouteCache=null;
    this.shrineBlessings=[];
    this.pendingEnvironmentId=null;
    this.activeWorldEventId = null;
    const crypt = destination === 'crypt' && !visit ? buildCryptWorld(seed,this.wilderness.dungeonInteriors?.crypt) : null;
    this.world = wilderness?.layout ?? visit?.layout ?? crypt!.layout;
    // Optional prop/trap rewards remain disabled until their separate persistence contract.
    this.cryptTheme = crypt?.theme ?? null;
    this.prepareDungeonMinimap(visit?.interior??crypt?.dungeon);
    this.storyFeatures = wilderness?.features ?? [];
    const spawn = destination === 'crypt' ? this.world.camp
      : (returnPosition ?? (wilderness!.dungeonEntrances ? this.cryptEntrance.returnPosition : wilderness!.layout.camp));
    this.player.x = spawn.x;
    this.player.y = spawn.y;
    this.dungeonStage = 0;
    this.dungeonCleared = false;
    this.shield = 0;
    this.projectiles = [];
    this.nextProjectileId = 0;
    this.movementSpeed = 0;
    this.healthRegenCarry = 0;
    this.usedObjects.clear();
    this.pendingObject = null;
    this.pendingCryptPropId = null;
    this.cryptArmedTraps.clear();
    this.miniBossStates.clear();
    this.hollowKing = null;
    this.hollowKingAddActors.clear();
    this.hollowKingHazardDelays.clear();
    this.wave = 0;
    this.units = destination === 'crypt'
      ? (this.finiteDungeons?this.finiteDungeons.units(this.currentDungeonId):this.optionalVisit
        ? createOptionalDungeonPack(this.optionalVisit.identity.dungeonId,0,this.level,this.world.encounterPositions)
        : createCryptPack(0, this.level, this.world.encounterPositions))
      : this.wildernessUnits();
    this.respawnTimer = 0;
    this.groundLoot = [];
    this.effects = emptyEffects();
    this.cooldowns = emptyCooldowns();
    this.warriorCooldowns = {};
    this.paladinCooldowns = {};
    this.mageCooldowns = {};
    this.mageZones = [];
    // Dispose transient corpses and allies; preserve cooldown economy and IDs.
    this.summons = [];
    this.corpses = [];
    this.rogueTraps = [];
    this.rogueStealthSeconds = 0;
    this.warriorPending = null;
    this.warriorAction = null;
    this.classAction = null;
    this.eliteQueue = [];
    this.statusEffects = { player: [], enemies: {} };
    this.attackTimer = 0;
    this.accumulator = 0;
    this.holdPosition = false;
    this.evadeCooldown = 0;
    this.movePath = [];
    this.attackTarget = null;
    this.pickupTarget = null;
    this.pendingSkill = null;
    this.pendingAim = null;
    this.pendingNpc = null;
    this.pendingTown = null;
    this.pendingPortal = false; this.pendingDungeonEntrance = null;
    this.selectedTargetId = null;
    if (destination === 'crypt') {
      this.resumeDungeonCombat();
      if (!this.optionalVisit) this.storyEvent('crypt_descent', 'crypt_gate_entered', 'crypt_entry');
    } else {
      this.resumeWildernessCombat();
      this.spawnMorrow();
    }
    this.observeExploration();
    this.events.push({ type: 'zoneChanged', zone: destination });
  }

  advance(deltaMilliseconds: number): void {
    if (this.paused || !this.player.alive || !Number.isFinite(deltaMilliseconds)) return;
    this.accumulator += Math.min(MAX_FRAME_SECONDS, Math.max(0, deltaMilliseconds / 1000));
    while (this.accumulator >= FIXED_STEP && this.player.alive) {
      this.accumulator -= FIXED_STEP;
      this.step(FIXED_STEP);
    }
    if (!this.player.alive) this.accumulator = 0;
  }
  private step(dt: number): void {
    this.respawnProtectionSeconds = Math.max(0, this.respawnProtectionSeconds - dt);
    this.shrineBlessings=this.shrineBlessings
      .map(b=>({...b,remaining:Math.max(0,b.remaining-dt)}))
      .filter(b=>b.remaining>0);
    const definition = CLASSES[this.classId];
    const currentStats = this.currentStats();
    this.resource = advanceResource(this.resource, currentStats.resourceRegen,
      currentStats.maxResource, dt);
    this.attackTimer = Math.max(0, this.attackTimer - dt);
    this.evadeCooldown = Math.max(0, this.evadeCooldown - dt);
    this.potions = advancePotions(this.potions, dt)!;
    for (const slot of ['rmb', 'slot1'] as const) {
      this.cooldowns[slot] = Math.max(0, this.cooldowns[slot] - dt);
    }
    this.warriorCooldowns = { ...advanceWarriorCooldowns({
      rage: this.resource, maxRage: this.currentStats().maxResource,
      cooldowns: this.warriorCooldowns
    }, dt).cooldowns } as Partial<Record<WarriorAbilityId, number>>;
    this.paladinCooldowns=advancePaladinCooldowns(this.paladinCooldowns,dt);
    this.mageCooldowns=advanceMageCooldowns(this.mageCooldowns,dt) ?? {};
    this.tickMageZones(dt);
    this.necroCooldowns=advanceNecroCooldowns(this.necroCooldowns,dt)??{};
    this.warlockCooldowns=advanceWarlockCooldowns(this.warlockCooldowns,dt)??{};
    this.rogueCooldowns=advanceRogueCooldowns(this.rogueCooldowns,dt)??{};
    this.rogueStealthSeconds=Math.max(0,this.rogueStealthSeconds-dt);
    this.tickRogueTraps(dt);
    this.corpses=[...(stepCorpseTokens(this.corpses,dt,this.areaNavigation.bounds)??[])];
    this.tickOwnedSummons(dt);
    this.warriorCooldowns.cleave = this.cooldowns.rmb;
    this.warriorCooldowns.charge = this.cooldowns.slot1;
    this.tickEffects(dt);
    this.tickCanonicalStatuses(dt);
    this.syncLegacyStatuses();
    const pursuingWindup=this.pursueBasicWindup(dt);
    this.tickWarriorTimeline();
    this.tickClassTimeline();
    if (this.player.alive) {
      const regen = regenerateHealth(
        this.player.health, this.player.maxHealth,
        this.currentStats().healthRegen, dt, this.healthRegenCarry
      );
      this.player.health = regen.health;
      this.healthRegenCarry = regen.carry;
    }
    this.tickProjectiles(dt);
    this.tickElites(dt);
    this.spawnOptionalMiniBosses();
    // Retry after reloading an in-progress quest or after optional encounters
    // release a slot. A successful spawn is idempotent on subsequent ticks.
    this.spawnMorrow();
    // An optional unique miniboss is not part of the mandatory pack. The
    // story must progress when all canonical enemies are dead, even when an
    // unrelated living encounter remains on the map.
    const huntingBoars = this.zone === 'wilderness'
      && this.questStatus('blighted_pack') === 'active';
    const canonicalsDead = this.units.length >= PACK_SIZE
      && this.units.slice(0, PACK_SIZE).every(unit => !unit.actor.alive);
    const optionalBlocksHunt = huntingBoars && canonicalsDead
      && this.aliveEnemies.length > 0;
    if (!this.finiteZone && (this.aliveEnemies.length === 0 || optionalBlocksHunt) && !this.dungeonCleared) {
      if (this.zone === 'wilderness') {
        // Normal cleared waves keep their respawn timer. An optional boss
        // must never keep a newly unlocked required quest waiting forever.
        this.respawnTimer = optionalBlocksHunt ? 0 : this.respawnTimer - dt;
        if (this.respawnTimer <= 0) {
          const retainedOptional = optionalBlocksHunt
            ? this.units.slice(PACK_SIZE).filter(unit =>
              unit.actor.alive && this.miniBossStates.has(unit.actor.id))
            : [];
          this.wave = huntingBoars
            ? (this.wave < 3 ? 3 : this.wave + (4 - ((this.wave - 3) % 4)))
            : this.wave + 1;
          const nextPack = huntingBoars
            ? createBlightedPack(this.wave, this.level, this.world.encounterPositions)
            : createPack(this.wave, this.level, this.world.encounterPositions);
          this.units = [...nextPack, ...retainedOptional];
          // World streaming is not a boss kill: preserve the living optional
          // actor and its actual phase/status. Remove all obsolete references
          // to the replaced canonical pack so restore() remains valid.
          for (const id of [...this.miniBossStates.keys()]) {
            if (!retainedOptional.some(unit => unit.actor.id === id)) this.miniBossStates.delete(id);
          }
          this.seedElitePack();
          this.statusEffects.enemies = Object.fromEntries(
            Object.entries(this.statusEffects.enemies).filter(([id]) =>
              retainedOptional.some(unit => unit.actor.id === id))
          );
          if (!retainedOptional.some(unit => unit.actor.id === this.selectedTargetId)) {
            this.selectedTargetId = null;
          }
          if (!retainedOptional.some(unit => unit.actor.id === this.attackTarget)) {
            this.attackTarget = null;
          }
          this.respawnTimer = 0;
        }
      } else if (this.dungeonStage === 0) {
        this.respawnTimer -= dt;
        if (this.respawnTimer <= 0) {
          this.dungeonStage = 1;
          this.wave = 1;
          this.units = this.optionalVisit
            ? createOptionalDungeonPack(this.optionalVisit.identity.dungeonId,1,this.level,this.dungeonBossPositions)
            : createCryptPack(1, this.level, this.dungeonBossPositions);
          this.seedElitePack();
          const king = this.units.find(unit => unit.actor.id === 'crypt_lord-4');
          if (king && !this.optionalVisit) {
            this.hollowKing = buildHollowKingRuntime(this.world.seed, king.actor.maxHealth,this.dungeonInterior).initial;
          }
          this.hollowKingAddActors.clear();
          this.hollowKingHazardDelays.clear();
          this.statusEffects.enemies = {};
          this.respawnTimer = 0;
          this.selectedTargetId = null;
        }
      } else {
        this.dungeonCleared = true;
        this.respawnTimer = 0;
        if (this.claimDungeonReward('clear')) {
          this.gold += 200;
          this.awardExperience(rewardForActivity('dungeon', this.level, this.level));
        }
        this.events.push({ type: 'dungeonCleared' });
      }
    }

    const haste = getStatusModifiers(this.statusEffects.player).moveSpeed ?? 0;
    const speed = PLAYER_SPEED * (this.currentStats().moveSpeed / 100)
      * Math.max(0.25, Math.min(1.6, 1 + haste));
    const focus = this.focusedUnit;
    if (this.pendingPortal) {
      if (this.tryPendingPortal()) return;
      if (this.pendingPortal) this.follow(this.player, this.portalPosition, speed, dt,
        this.portalNeedsSight ? 0 : 70, true);
    } else if (this.pendingTown) {
      const entry = this.townDialogueEntry(this.pendingTown);
      if (!entry || this.zone !== 'wilderness') this.pendingTown = null;
      else if (this.canReachDialogue(entry)) {
        this.pendingTown = null;
        if (entry.role === 'waypoint') this.activateTownWaypoint();
        this.recordVillageVisit(entry);
        this.events.push({ type: 'townInteraction', entryId: entry.id, role: entry.role });
      } else {
        this.followDialogue(entry, speed, dt);
      }
    } else if (this.pendingNpc) {
      const entry = this.townDialogueEntry(this.pendingNpc);
      if (!entry || this.zone !== 'wilderness') this.pendingNpc = null;
      else if (this.canReachDialogue(entry)) {
        const id = this.pendingNpc;
        this.pendingNpc = null;
        this.pendingTown = null;
        if (id === WARDEN_ID) this.recordVesnaReport();
        this.events.push({ type: 'npcDialogue', npcId: id });
      } else {
        this.followDialogue(entry, speed, dt);
      }
    } else if (this.pendingCryptPropId) {
      const prop = this.cryptInteractables().find(p => p.id === this.pendingCryptPropId);
      if (!prop) this.pendingCryptPropId = null;
      else if (distance(this.player, prop.position) <= prop.reach
        && (!this.optionalVisit || this.areaNavigation.hasLineOfSight(this.player,prop.position,this.world.obstacles))) this.tryInteractCrypt();
      else this.follow(this.player, prop.position, speed, dt, this.optionalVisit ? 0 : Math.max(6, prop.reach - 12), true);
    } else if(this.pendingEnvironmentId) {
      const object=planEnvironmentInteraction(this.pendingEnvironmentId,
        this.environmentPlan,[...this.environmentUsed]);
      if(!object||this.zone!=='wilderness')this.pendingEnvironmentId=null;
      else if(this.canReachEnvironment(object))this.tryInteractEnvironment();
      else {
        const waypoint=this.movePath[0]??object.position;
        if(distance(this.player,waypoint)<9)this.movePath.shift();
        else this.follow(this.player,waypoint,speed,dt,0);
      }
    } else if (this.pendingObject) {
      const object = getWorldObject(this.pendingObject, this.zone,this.installedObjects());
      if (!object) this.pendingObject = null;
      else if (distance(this.player, object.position) <= object.reach) this.tryInteractObject();
      else this.follow(this.player, object.position, speed, dt, object.reach - 10, true);
    } else if (this.warriorAction?.timeline.movementLocked
      || this.classAction?.timeline.movementLocked) {
      if(!pursuingWindup)this.movementSpeed = 0;
    } else if (this.warriorPending) {
      const pending = this.warriorPending;
      const target = pending.targetId ? this.units.find(u => u.actor.alive && u.actor.id === pending.targetId) : null;
      if (WARRIOR_ABILITIES[pending.id].target === 'enemy' && !target) this.warriorPending = null;
      else if (target && distance(this.player, target.actor) > WARRIOR_ABILITIES[pending.id].range) {
        if (this.holdPosition || this.immobilized) this.warriorPending = null;
        else {
          const route = this.areaNavigation.hasLineOfSight(this.player, target.actor, this.world.obstacles)
            ? [] : this.areaNavigation.findPath(this.player, target.actor, ACTOR_RADIUS, this.world.obstacles);
          if (route.length > 0) this.follow(this.player, route[0]!, speed, dt,
            route.length === 1 ? WARRIOR_ABILITIES[pending.id].range - 4 : 0);
          else this.follow(this.player, target.actor, speed, dt,
            WARRIOR_ABILITIES[pending.id].range - 4);
        }
      } else this.requestWarriorAbility(pending.id, pending.targetId);
    } else if (this.pendingSkill && (focus.actor.alive || this.pendingAim !== null)) {
      const skill = SKILLS[this.classId][this.pendingSkill];
      const aim = this.pendingAim;
      if (aim?.mode === 'GROUND_POSITION' || aim?.mode === 'AREA') {
        if (distance(this.player, aim.position) > skill.range) {
          if (!this.holdPosition) {
            this.follow(this.player, aim.position, speed, dt, Math.max(0, skill.range - 4), true);
          }
        } else this.performCast(this.pendingSkill, aim);
      } else if (distance(this.player, focus.actor) > skill.range) {
        if (!this.holdPosition) {
          this.follow(this.player, focus.actor, speed, dt, Math.max(0, skill.range - 4), true);
        }
      } else this.performCast(this.pendingSkill);
    } else if (this.attackTarget) {
      const target = this.units.find(unit => unit.actor.id === this.attackTarget && unit.actor.alive);
      if (!target) this.attackTarget = null;
      else if (distance(this.player, target.actor) >
        (this.classId === 'WARRIOR' ? Math.min(60, definition.attackRange) : this.rogueAttackRange())
        || !this.areaNavigation.hasLineOfSight(this.player, target.actor, this.world.obstacles)) {
        if (!this.holdPosition) {
          const range = this.classId === 'WARRIOR'
            ? Math.min(60, definition.attackRange) : this.rogueAttackRange();
          this.followAttackApproach(target.actor, range, speed, dt);
        }
      } else if (!this.immobilized && this.attackTimer <= 0) {
        this.attackApproachPlan = null;
        if (this.classId === 'WARRIOR') {
          // Repeated left-click attacks share the same hit-frame and Rage policy.
          this.requestWarriorAbility('basicAttack', target.actor.id);
          if (this.warriorAction?.id === 'basicAttack') {
            this.attackTarget = target.actor.id;
          }
        } else if (!this.classAction) {
          const stats = this.currentStats();
          this.attackTimer = 0.68 / stats.attackSpeed;
          this.classAction = {
            kind: 'basic', slot: null, targetId: target.actor.id,
            timeline: startCombatTimeline(BASIC_ATTACK_TIMELINE).state
          };
          this.events.push({ type: 'cast', skillId: 'basicAttack',
            x: target.actor.x, y: target.actor.y });
        }
      }
    } else if (this.pickupTarget) {
      const { id, path } = this.pickupTarget;
      const loot = this.groundLoot.find(item => item.id === id);
      if (!loot) this.pickupTarget = null;
      else if (distance(this.player, loot) <= PICKUP_RANGE) this.collectLoot(loot);
      else {
        const waypoint = path[0];
        if (!waypoint) this.pickupTarget = null;
        else {
          this.follow(this.player, waypoint, speed, dt);
          if (distance(this.player, waypoint) <= 1) path.shift();
        }
      }
    } else if (this.movePath.length) {
      const point = this.movePath[0]!;
      this.follow(this.player, point, speed, dt);
      // Never cut a corner simply because the previous waypoint is close.
      // Continue to its exact position until the next swept segment is clear.
      if (distance(this.player, point) <= (this.movePath.length === 1 ? 1 : 6) &&
        (this.movePath.length===1||this.areaNavigation.movementSegmentClear(this.player,this.movePath[1]!,this.world.obstacles)))this.movePath.shift();
    }

    this.discoverStoryLocations();
    this.observeExploration();
    this.activateNearbyWorldEvent();
    this.tickCryptTraps(dt);
    if (this.player.alive) {
      const active=this.activeCombatUnits();
      const session=this.finiteZone?this.finiteWilderness:null;
      const regional=session?.regional;
      // Resolve all direct detectors before moving any member. A member
      // alerted by an ally cannot recursively alert another group.
      const sanctuary=this.inSettlementSafety();
      if(sanctuary)regional?.aggroTracker.reset();
      const alerts=regional&&!sanctuary
        ? regional.aggroTracker.update(active.flatMap(unit=>{
          const actor=unit.actor,policy=session!.combatIndex.get(actor.id);
          return policy&&regional.policyFor(actor.id)?[{
            id:actor.id,groupId:policy.groupId,alive:actor.alive,
            distance:distance(actor,this.player),
            range:regionalDetectionRange(ENEMY_DEFINITIONS[actor.type].aggro,policy.starter)
          }]:[];
        }),id=>regional.canEngage(id,this.player),id=>regional.canEngage(id,this.player,false)):undefined;
      for (const unit of active) {
        if (unit.actor.id === 'crypt_lord-4' && this.zone === 'crypt' && this.dungeonStage === 1 && !this.optionalVisit) {
          this.updateHollowKing(unit, dt);
        } else if (this.miniBossStates.has(unit.actor.id)) this.updateMiniBoss(unit, dt);
        else this.updateEnemyAI(unit, dt, alerts?.get(unit.actor.id));
        if (!this.player.alive) break;
      }
    }
  }

  /** Seed once at world creation, using a separate RNG per group. The two
   * nearest ordinary groups and the mandatory hunt are protected starter mobs.
   * Every second remaining group gets one elite; distant elites may have two
   * modifiers. This is an initial balance policy, not a runtime spawn rule. */
  private seedFiniteElites(session:ActIWildernessSession):void{
    const region=this.wilderness.regionManifest;
    const lineage=region?routeCoverageEliteLineage(region):undefined;
    const groups=[...(lineage??session.ordinary.groups.map(group=>({source:group,target:group})))].sort((a,b)=>
      distance(a.source.anchor,this.world.camp)-distance(b.source.anchor,this.world.camp)||
      a.source.id.localeCompare(b.source.id));
    for(let i=2;i<groups.length;i+=2){
      const {source,target}=groups[i]!;
      let hash=(session.manifest.seed^0x454c4954)>>>0;
      for(const ch of source.id)hash=Math.imul(hash^ch.charCodeAt(0),16777619)>>>0;
      const rng=new SeededRng(hash||1);
      const index=rng.index(source.members.length),original=source.members[index]!;
      // A relocated group has the same species multiset but can have a
      // different member order. Keep the original elite species and RNG
      // state by matching the chosen occurrence of that species.
      const occurrence=source.members.slice(0,index).filter(m=>m.type===original.type).length;
      const member=source.id===target.id?target.members[index]:
        target.members.filter(m=>m.type===original.type)[occurrence];
      if(!member)throw new RangeError('Missing elite lineage member');
      const unit=this.units.find(u=>u.actor.id===member.id);
      if(unit)this.decorateElite(unit,i>=6?2:1,rng);
    }
  }

  /** Seeded elites decorate canonical enemies; normal tutorial waves stay unchanged. */
  private seedElitePack(): void {
    const boss = this.zone === 'crypt' && this.dungeonStage === 1;
    if (!boss && (this.zone !== 'wilderness' || this.wave < 2)) return;
    const index = boss ? 0 : this.rng.index(PACK_SIZE);
    const unit = this.units[index];
    if (!unit) return;
    this.decorateElite(unit,boss||this.wave>=6?2:1,this.rng);
  }

  private decorateElite(unit:EnemyUnit,count:number,rng:SeededRng):void {
    if(unit.elite)return;
    const ids=rollEliteModifiers({count},rng);
    if (!ids || !ids.length) return;
    const base = ENEMY_DEFINITIONS[unit.actor.type];
    const plan = applyEliteStats({ health: unit.actor.maxHealth,
      baseDamage: base.baseDamage, speed: base.speed }, ids);
    if (!plan) return;
    unit.actor.health = plan.maxHealth;
    unit.actor.maxHealth = plan.maxHealth;
    unit.elite = {
      modifiers: [...ids], visualTags: [...plan.visualTags], shield: plan.shield,
      damageMultiplier: base.baseDamage > 0 ? plan.baseDamage / base.baseDamage : 1,
      speedMultiplier: base.speed > 0 ? plan.speed / base.speed : 1,
      elapsedSeconds: 0, deathTriggered: false
    };
  }

  /** Execute elite effects using the same damage/status entry points as normal combat. */
  private tickElites(dt: number): void {
    const pending = this.eliteQueue;
    this.eliteQueue = [];
    for (const entry of pending) {
      entry.remaining -= dt;
      if (entry.remaining > 0) { this.eliteQueue.push(entry); continue; }
      const source = this.units.find(unit => unit.actor.id === entry.sourceId);
      if (!source) continue;
      if (entry.kind === 'teleport') {
        if (!source.actor.alive) continue;
        const angle = this.rng.next() * 2 * Math.PI;
        const target = { x: source.actor.x + Math.cos(angle) * entry.radius,
          y: source.actor.y + Math.sin(angle) * entry.radius };
        const regional=this.regionalActor(source.actor.id);
        if(regional)regional.tryStep(source.actor.id,target,entry.radius);
        else if (this.areaNavigation.canOccupy(target, ACTOR_RADIUS, this.world.obstacles)) {
          source.actor.x = target.x;
          source.actor.y = target.y;
        }
      } else if (this.player.alive
        && !(this.inSettlementSafety())
        && distance(this.player, entry.position) <= entry.radius) {
        const base = ENEMY_DEFINITIONS[source.actor.type].baseDamage + this.level * 2;
        this.dealPlayerDamage(base * entry.multiplier * (source.elite?.damageMultiplier ?? 1),
          entry.damageType, entry.sourceId);
      }
    }

    for (const unit of this.activeCombatUnits()) {
      if (!unit.actor.alive || !unit.elite) continue;
      const start = unit.elite.elapsedSeconds;
      const period = eliteOnPeriodicPlan(unit.elite.modifiers, {
        actorId: unit.actor.id, position: { x: unit.actor.x, y: unit.actor.y },
        elapsedSeconds: start, deltaSeconds: dt
      });
      unit.elite.elapsedSeconds = Math.min(86400, start + dt);
      for (const action of period?.actions ?? []) this.dispatchEliteAction(unit, action);
    }
  }

  private dispatchEliteAction(unit: EnemyUnit, action: ElitePlannedAction): void {
    if (action.kind === 'telegraph') {
      this.events.push({ type: 'eliteCue', enemyId: unit.actor.id,
        effect: action.telegraphId, x: action.position.x, y: action.position.y,
        radius: action.radius });
    } else if (action.kind === 'status') {
      if (action.targetId === unit.actor.id && action.statusId === 'regeneration') {
        const heal = resolveHealing(unit.actor.health, unit.actor.maxHealth,
          Math.max(1, Math.round(unit.actor.maxHealth * action.magnitude)));
        unit.actor.health = heal.health;
        if (heal.healed > 0) this.events.push({
          type: 'enemyHeal', enemyId: unit.actor.id,
          targetId: unit.actor.id, amount: heal.healed
        });
      } else if (action.targetId === this.player.id) {
        this.applyCanonicalStatus('player', action.statusId, unit.actor.id,
          action.magnitude, action.durationSeconds);
      }
    } else if (action.kind === 'damage') {
      this.eliteQueue.push({
        kind: 'pulse', remaining: action.delaySeconds, sourceId: unit.actor.id,
        position: { ...action.position }, radius: action.radius,
        multiplier: action.baseMultiplier, damageType: action.damageType
      });
    } else if (action.kind === 'hazard') {
      for (let tick = action.tickIntervalSeconds; tick <= action.durationSeconds;
        tick += action.tickIntervalSeconds) {
        this.eliteQueue.push({
          kind: 'pulse', remaining: tick, sourceId: unit.actor.id,
          position: { ...action.position }, radius: action.radius,
          multiplier: action.baseMultiplier, damageType: action.damageType
        });
      }
    } else if (action.kind === 'teleport') {
      this.eliteQueue.push({
        kind: 'teleport', remaining: action.castSeconds, sourceId: unit.actor.id,
        position: { x: unit.actor.x, y: unit.actor.y }, radius: action.maxDistance,
        multiplier: 0, damageType: 'fire'
      });
    } else if (action.kind === 'summon') {
      const active = this.units.filter(other => other.summoned && other.actor.alive).length;
      if (active >= action.maxActive || (this.zone === 'wilderness'
        ? this.wildernessExtraSlots >= 2 : this.units.length >= this.dungeonCanonicalCount + 2)) return;
      const offsets = [{ x: 55, y: 22 }, { x: -55, y: -22 }, { x: 34, y: -48 }];
      const offset = offsets[this.zone === 'wilderness'
        ? this.wildernessExtraSlots : this.units.length - this.dungeonCanonicalCount] ?? offsets[0]!;
      const position = { x: unit.actor.x + offset.x, y: unit.actor.y + offset.y };
      if (!this.areaNavigation.canOccupy(position, ACTOR_RADIUS, this.world.obstacles)) return;
      const base = ENEMY_DEFINITIONS.skeleton;
      const health = base.health + Math.max(0, this.level - 1) * 12;
      const id = this.nextEnemySummonId();
      this.units.push({
        actor: { id, type: 'skeleton', level:this.level, ...position,
          health, maxHealth: health, alive: true },
        summoned: true, intent: null, cooldown: 1, effects: []
      });
    }
  }

  private awardExperience(amount: number): void {
    const award = awardProgression({ level: this.level, xp: this.xp }, amount);
    if (!award) return;
    const prior = this.level;
    this.level = award.state.level;
    this.xp = award.state.xp;
    this.skillPoints += award.skillPointsGained;
    this.talentPoints += award.talentPointsGained;
    // Every level increases derived attributes, HP and class resource capacity.
    for (let level = prior + 1; level <= this.level; level++) {
      const stats = this.currentStats(this.equipment, level);
      updateHealthLimit(this.player, stats.maxHealth);
      this.resource = Math.min(stats.maxResource, this.resource + 2);
      this.player.health = resolveHealing(
        this.player.health, this.player.maxHealth,
        Math.round(this.player.maxHealth * 0.25)
      ).health;
      this.events.push({ type: 'levelUp', level });
    }
  }

  private defeatEnemy(unit: EnemyUnit): void {
    if(!unit.actor.alive)return;
    const eventEnemy=this.activeWorldEventId!==null
      && this.worldEventPlans.some(plan=>plan.id===this.activeWorldEventId
        && plan.enemySpawns.some(spawn=>spawn.id===unit.actor.id));
    unit.actor.alive = false;
    unit.actor.health = 0;
    if(this.classId==='NECROMANCER'
      && unit.actor.type!=='crypt_lord'
      && !isOptionalDungeonBoss(this.optionalVisit?.identity.dungeonId,this.dungeonStage,unit.actor.id)
      && this.areaNavigation.canOccupy(unit.actor,0,this.world.obstacles))
      this.corpses=[...addCorpseToken(this.corpses,unit.actor.id,
        this.zone,unit.actor,this.areaNavigation.bounds)];
    if (unit.actor.id === 'crypt_lord-4' && this.hollowKing
      && !this.hollowKing.deathEmitted) {
      const state = this.hollowKing;
      const result = stepHollowKing(state, {
        expectedRevision: state.revision, deltaSeconds: 0, currentHealth: 0,
        target: { ...state.arena.bossSpawn }, actorId: 'crypt_lord-4'
      });
      if (result.ok) {
        this.hollowKing = result.state;
        for (const action of result.actions) this.hollowKingAction(action, result.state.phase);
      }
      this.hollowKingAddActors.clear();
      this.hollowKingHazardDelays.clear();
      const retired=this.units.splice(this.dungeonCanonicalCount);
      for(const add of retired)delete this.statusEffects.enemies[add.actor.id];
    }
    const mini = this.miniBossStates.get(unit.actor.id);
    if (mini && !this.defeatedMiniBossIds.has(mini.bossId)) {
      const result = stepMiniBoss(mini, {
        deltaSeconds: 0, health: 0, maxHealth: unit.actor.maxHealth,
        alive: false, position: { x: unit.actor.x, y: unit.actor.y }, target: null,
        arena: this.miniBossArena(mini.bossId, unit.actor)
      });
      const proposal = result && planMiniBossDefeat(result.state, {
        processedOccurrenceIds: [...this.defeatedMiniBossIds]
      });
      if (proposal?.proposal) {
        this.miniBossStates.set(unit.actor.id, proposal.state);
        this.defeatedMiniBossIds.add(mini.bossId);
        this.gold += 45;
        this.awardExperience(rewardForActivity('boss', this.level, this.level));
        this.events.push({ type: 'miniBossCue', enemyId: unit.actor.id,
          bossId: mini.bossId, kind: 'death', x: unit.actor.x, y: unit.actor.y,
          radius: 76, phase: result!.state.phase });
      }
    }
    if (unit.elite && !unit.elite.deathTriggered) {
      const plan = eliteOnDeathPlan(unit.elite.modifiers, {
        actorId: unit.actor.id, position: { x: unit.actor.x, y: unit.actor.y },
        alive: false, alreadyTriggered: false
      });
      unit.elite.deathTriggered = true;
      for (const action of plan?.actions ?? []) this.dispatchEliteAction(unit, action);
    }
    unit.intent = null;
    unit.effects = [];
    delete this.statusEffects.enemies[unit.actor.id];
    if (this.attackTarget === unit.actor.id) this.attackTarget = null;
    if (this.selectedTargetId === unit.actor.id) {
      this.selectedTargetId = null;
      this.pendingSkill = null;
      this.pendingAim = null;
    }
    const optionalId=this.optionalVisit?.identity.dungeonId;
    const slot=optionalId?(optionalDungeonRewardSlot(optionalId,this.dungeonStage,unit.actor.id)
      ??(this.finiteDungeon?optionalDungeonRewardSlot(optionalId,0,unit.actor.id):null)):null;
    const rewarded = !eventEnemy && (!this.optionalVisit || (!unit.summoned && slot!==null && this.claimDungeonReward(slot)));
    if(rewarded)this.kills++;
    // Partial event kills and already claimed dungeon slots yield no gold, XP or loot.
    if(rewarded) {
      this.gold += 12 + this.level * 3;
      this.awardExperience(Math.round(rewardForActivity('enemy', this.level, this.level)
        * (unit.elite ? 1.75 : 1)));
    }
    if (this.zone === 'wilderness' && !eventEnemy) {
      if(this.finiteZone)this.reconcileFiniteStarter();
      else this.commitQuestTransition(
        advanceObjective(CAMPAIGN_QUEST_CATALOG, this.actILedger,
          FIRST_QUEST_ID, 'enemy_defeated', 'enemy_' + this.kills), FIRST_QUEST_ID
      );
      if (this.finiteZone) this.reconcileFiniteHunt();
      else if (unit.actor.type === 'corruptedBoar') {
        this.storyEvent('blighted_pack', 'infected_beast_slain', 'boar_' + this.kills);
      }
      if (unit.actor.id === 'morrow_gravebound') {
        this.recordWorldFact('uniqueEnemyDefeated', 'act1.grave_warden');
        this.storyEvent('morrow_gravebound', 'morrow_gravebound_slain', 'morrow_defeat');
      }
    }
    if (unit.actor.type === 'crypt_lord' || isOptionalDungeonBoss(optionalId,this.dungeonStage,unit.actor.id)) {
      if (this.zone === 'crypt' && !this.optionalVisit) this.storyEvent('crypt_lord_fallen', 'crypt_lord_slain', 'crypt_lord_defeat');
      if (!this.optionalVisit || rewarded) {
        this.gold += 100;
        this.awardExperience(rewardForActivity('boss', this.level, this.level));
      }
    }
    if(rewarded)this.dropEnemyLoot(unit);
    this.events.push({ type: 'defeat', targetId: unit.actor.id, kills: this.kills });
    if(eventEnemy)this.finishWorldEventIfReady(unit.actor.id);
    if (!this.finiteZone && this.aliveEnemies.length === 0) this.respawnTimer = this.zone === 'crypt' && this.dungeonStage === 1 ? 0 : 3.2;
  }
  /** The one runtime path for normal, elite and boss drops; rolls share catalog+affixes. */
  private dropEnemyLoot(unit: EnemyUnit): void {
    const boss = unit.actor.type === 'crypt_lord'
      || isOptionalDungeonBoss(this.optionalVisit?.identity.dungeonId,this.dungeonStage,unit.actor.id)
      || this.defeatedMiniBossIds.has(unit.actor.id as MiniBossId);
    if (boss || this.zone === 'crypt' || this.wave >= 2 || (this.finiteZone&&!unit.summoned&&
      this.finiteWilderness!.population.allUnits().includes(unit))) {
      const rank = boss ? 'boss' : unit.elite ? 'elite' : 'normal';
      const gem = rollCombatGem(this.world.seed, this.kills, rank);
      const nextWallet = gem && grantCombatGem(this.gems, gem);
      if (gem && nextWallet) {
        this.gems = nextWallet;
        this.events.push({ type: 'gemLoot', gemId: gem });
      }
    }
    const context: LootContext = {
      playerLevel: this.level, monsterLevel: this.level, enemyType: unit.actor.type,
      zone: this.zone, isBoss: boss, difficulty: 'normal',
      eliteModifiers: unit.elite?.modifiers ?? [],
      magicFind: this.currentStats().magicFind
    };
    const selected = rollLootTable(context, this.rng);
    const rolls: LootRoll[] = [
      ...bossGuaranteedLoot(context), ...(selected ? [selected] : [])
    ];
    for (const [index, roll] of rolls.entries()) {
      if (this.groundLoot.length >= 100) break;
      const id = 'drop-' + this.kills + '-' + index;
      const item = rollItemForBase(
        roll.itemBaseId, 'drop-' + this.kills + '-item-' + index,
        roll.itemLevel, roll.rarity, this.rng, this.classId
      );
      if (!item) continue;
      this.groundLoot.push({ id, x: unit.actor.x + index * 16, y: unit.actor.y, item });
      this.events.push({ type: 'loot', id });
    }
  }

  private collectLoot(loot: GroundItem): void {
    const index = this.inventory.findIndex(item => item === null);
    if (index < 0) {
      this.pickupTarget = null;
      this.events.push({type:'inventoryFull',source:'pickup'});
      return;
    }
    this.inventory[index] = loot.item;
    this.groundLoot = this.groundLoot.filter(item => item.id !== loot.id);
    this.pickupTarget = null;
    this.events.push({ type: 'pickup', id: loot.id });
  }

  /** Persistent character-only projection. No combat, position, wave, seed or drops. */
  character(): CharacterProgress {
    return {
      ...(this.characterId !== 'hero' ? { characterId: this.characterId } : {}),
      classId: this.classId,
      level: this.level,
      xp: this.xp,
      skillPoints: this.skillPoints,
      talentPoints: this.talentPoints,
      ...(this.hotbarLayout ? { hotbarLayout: [...this.hotbarLayout] } : {}),
      ...(this.buildPresets.some(p => p !== null) ? { buildPresets: copyBuildPresets(this.buildPresets) } : {}),
      ...(Object.keys(this.talentRanks).length
        ? { talentRanks: { ...this.talentRanks } } : {}),
      ...(Object.keys(this.materials).length
        ? { materials: { ...this.materials } } : {}),
      ...(Object.keys(this.gems).length
        ? { gems: { ...this.gems } } : {}),
      ...(this.potions.charges.healing !== POTIONS.healing.maxCharges
        || this.potions.charges.resource !== POTIONS.resource.maxCharges
        || this.potions.charges.resistance !== POTIONS.resistance.maxCharges
        || this.potions.charges.fury !== POTIONS.fury.maxCharges
          ? { potionCharges: { ...this.potions.charges } } : {}),
      ...(this.potions.selected !== 'healing'
        ? { potionSelected: this.potions.selected } : {}),
      ...(this.potions.cooldown > 0
        ? { potionCooldown: this.potions.cooldown } : {}),
      gold: this.gold,
      kills: this.kills,
      inventory: this.inventory.map(cloneItem),
      equipment: cloneEquipment(this.equipment),
      stash: this.stash.map(cloneItem),
      ...(this.stashTabs.some(tab => tab.some(item => item !== null))
        ? { stashTabs: this.stashTabs.map(tab => tab.map(cloneItem)) as StashTabs } : {}),
      ...(Object.keys(this.itemFlags).length ? { itemFlags: Object.fromEntries(
        Object.entries(this.itemFlags).map(([id, flags]) => [id, { ...flags }])) } : {}),
      quest: { ...this.quest },
      questLedger: structuredClone(this.actILedger)
    };
  }

  /**
   * Start a genuinely fresh game session from a persistent character.
   * Validate in an isolated simulation first so malformed data cannot mutate
   * the running game. All world/transient state is reset on every load.
   */
  restoreCharacter(progress: CharacterProgress, seed = this.world.seed): boolean {
    if (!progress || !isClassId(progress.classId)
      || (progress.characterId !== undefined && !isCharacterId(progress.characterId))) return false;

    const scratch = new GameSimulation();
    scratch.reset(progress.classId);
    const baseline = scratch.snapshot();
    const candidate: GameSnapshot = {
      ...baseline,
      ...(progress.characterId !== undefined ? { characterId: progress.characterId } : {}),
      level: progress.level,
      xp: progress.xp,
      skillPoints: progress.skillPoints ?? Math.max(0, Math.min(MAX_LEVEL - 1, progress.level - 1)),
      talentPoints: progress.talentPoints ?? Math.floor(Math.min(MAX_LEVEL, progress.level) / 5),
      talentRanks: progress.talentRanks ?? {},
      ...(progress.hotbarLayout !== undefined ? { hotbarLayout: progress.hotbarLayout } : {}),
      ...(progress.buildPresets !== undefined ? { buildPresets: progress.buildPresets } : {}),
      materials: progress.materials ?? {},
      gems: progress.gems ?? {},
      potions: {
        selected: progress.potionSelected ?? 'healing',
        charges: { ...(progress.potionCharges ?? freshPotions().charges) },
        cooldown: progress.potionCooldown ?? 0,
        buffs: { resistance: 0, fury: 0 }
      },
      gold: progress.gold,
      kills: progress.kills,
      inventory: progress.inventory,
      equipment: progress.equipment,
      stash: progress.stash === undefined ? Array(STASH_SIZE).fill(null) : progress.stash,
      ...(progress.stashTabs !== undefined ? { stashTabs: progress.stashTabs } : {}),
      itemFlags: progress.itemFlags,
      quest: progress.quest,
      questLedger: progress.questLedger ?? createCampaignQuestLedger(progress.quest)!
    };
    if (!scratch.restore(candidate)) return false;

    this.reset(progress.classId, seed);
    this.characterId = progress.characterId ?? 'hero';
    this.level = progress.level;
    this.xp = progress.xp;
    this.skillPoints = scratch.skillPoints;
    this.talentPoints = scratch.talentPoints;
    this.talentRanks = { ...scratch.talentRanks };
    this.hotbarLayout = scratch.hotbarLayout ? [...scratch.hotbarLayout] : undefined;
    this.buildPresets = copyBuildPresets(scratch.buildPresets);
    this.materials = { ...scratch.materials };
    this.gems = { ...scratch.gems };
    this.potions = { ...scratch.potions, charges: { ...scratch.potions.charges },
      buffs: { resistance: 0, fury: 0 } };
    this.gold = progress.gold;
    this.kills = progress.kills;
    this.inventory = progress.inventory.map(cloneItem);
    this.stash = (progress.stash === undefined ? Array(STASH_SIZE).fill(null) : progress.stash).map(cloneItem);
    this.stashTabs = [
      (progress.stashTabs?.[0] ?? Array(STASH_SIZE).fill(null)).map(cloneItem),
      (progress.stashTabs?.[1] ?? Array(STASH_SIZE).fill(null)).map(cloneItem)
    ];
    this.equipment = cloneEquipment(progress.equipment);
    this.itemFlags = { ...scratch.itemFlags };
    this.quest = { ...progress.quest };
    this.actILedger = createCampaignQuestLedger(progress.questLedger ?? progress.quest)!;
    this.refreshHealthLimit();
    this.player.health = this.player.maxHealth;
    this.units = createPack(0, this.level, this.world.encounterPositions);
    this.spawnMorrow();
    this.events.splice(0);
    return true;
  }

  snapshot(includeArchives=true): GameSnapshot {
    const focus = this.focusedUnit;
    const status = this.paused ? 'paused' : !this.player.alive ? 'dead'
      : this.attackTarget || this.pendingSkill || this.warriorAction || this.warriorPending
        || this.classAction ? 'combat'
      : this.movePath.length || this.pickupTarget || this.pendingEnvironmentId || this.pendingObject
        || this.pendingNpc || this.pendingTown || this.pendingPortal ? 'moving' : 'ready';
    return {
      version: 5,
      worldSeed: this.world.seed,
      zone: this.zone,
      ...(this.optionalVisit ? {dungeonId:this.optionalVisit.identity.dungeonId} : {}),
      dungeonStage: this.dungeonStage,
      dungeonCleared: this.dungeonCleared,
      classId: this.classId,
      ...(this.characterId !== 'hero' ? { characterId: this.characterId } : {}),
      player: { ...this.player },
      enemy: { ...focus.actor },
      enemyIntent: focus.intent ? { ...focus.intent } : null,
      enemyCooldown: focus.cooldown,
      enemies: this.units.map(cloneUnit),
      ...(includeArchives&&this.finiteWilderness?{wildernessPopulation:this.finiteWilderness.snapshot()}:{}),
      ...(includeArchives&&this.wildernessCombat?{wildernessCombat:structuredClone(this.wildernessCombat)}:{}),
      ...(includeArchives&&this.finiteDungeons?{dungeonPopulation:this.snapshotDungeonPopulation()}:{}),
      selectedTargetId: this.selectedTargetId,
      wave: this.wave,
      respawnTimer: this.respawnTimer,
      shield: this.shield,
      projectiles: this.projectiles.map(p => ({ ...p, target: { ...p.target } })),
      usedInteractables: [...this.usedObjects],
      interactables: worldObjectsFor(this.zone,this.installedObjects()).filter(o => !this.usedObjects.has(o.id)),
      environmentObjects:this.environmentView(),
      environmentUsedIds:[...this.environmentUsed],
      environmentBlessings:this.shrineBlessings.map(b=>({...b})),
      moveDestination: this.pendingEnvironmentId
        ? {...this.environmentPlan.find(o=>o.id===this.pendingEnvironmentId)!.position}
        : this.movePath.length ? { ...this.movePath[this.movePath.length - 1]! } : null,
      holdPosition: this.holdPosition,
      evadeCooldown: this.evadeCooldown,
      kills: this.kills,
      level: this.level,
      xp: this.xp,
      skillPoints: this.skillPoints,
      talentPoints: this.talentPoints,
      talentRanks: { ...this.talentRanks },
      ...(this.hotbarLayout ? { hotbarLayout: [...this.hotbarLayout] } : {}),
      ...(this.buildPresets.some(p => p !== null) ? { buildPresets: copyBuildPresets(this.buildPresets) } : {}),
      materials: { ...this.materials },
      gems: { ...this.gems },
      potions: { ...this.potions, charges: { ...this.potions.charges },
        buffs: { ...this.potions.buffs } },
      gold: this.gold,
      resource: this.resource,
      rngState: this.rng.state,
      cooldowns: { ...this.cooldowns },
      warriorCooldowns: { ...this.warriorCooldowns },
      paladinCooldowns: { ...this.paladinCooldowns },
      mageCooldowns: { ...this.mageCooldowns },
      mageZones: this.mageZones.map(z => ({ ...z, position: { ...z.position } })),
      necroCooldowns: { ...this.necroCooldowns },
      warlockCooldowns: { ...this.warlockCooldowns },
      rogueCooldowns: { ...this.rogueCooldowns },
      rogueStealthSeconds: this.rogueStealthSeconds,
      rogueTraps: this.rogueTraps.map(trap=>({...trap})),
      rogueNextTrapSequence: this.rogueNextTrapSequence,
      summons: this.summons.map(a => ({ ...a })),
      corpses: this.corpses.map(c => ({ ...c })),
      nextSummonSequence: this.nextSummonSequence,
      warriorAction: this.warriorAction ? {
        ...this.warriorAction, timeline: { ...this.warriorAction.timeline }
      } : null,
      classAction: this.classAction ? {
        ...this.classAction, timeline: { ...this.classAction.timeline },
        ...(this.classAction.aim ? { aim: structuredClone(this.classAction.aim) } : {})
      } : null,
      statusEffects: {
        player: this.statusEffects.player.map(s => ({ ...s, modifiers: { ...s.modifiers }, immunityTags: [...s.immunityTags] })),
        enemies: Object.fromEntries(Object.entries(this.statusEffects.enemies)
          .map(([id, values]) => [id, values.map(s => ({ ...s, modifiers: { ...s.modifiers }, immunityTags: [...s.immunityTags] }))]))
      },
      effects: {
        player: this.effects.player.map(effect => ({ ...effect })),
        enemy: focus.effects.map(effect => ({ ...effect }))
      },
      stats: this.currentStats(),
      inventory: this.inventory.map(cloneItem),
      equipment: cloneEquipment(this.equipment),
      stash: this.stash.map(cloneItem),
      stashTabs: this.stashTabs.map(tab => tab.map(cloneItem)) as StashTabs,
      ...(Object.keys(this.itemFlags).length ? { itemFlags: Object.fromEntries(
        Object.entries(this.itemFlags).map(([id, flags]) => [id, { ...flags }])) } : {}),
      groundLoot: this.groundLoot.map(loot => ({ ...loot, item: cloneItem(loot.item)! })),
      quest: { ...this.quest },
      questLedger: structuredClone(this.actILedger),
      canInspectStoryEvidence: this.canInspectStoryEvidence(),
      storyEvidence: this.activeStoryEvidence(),
      actIIUnlocked: this.questStatus('vesnas_report') === 'completed',
      ...(this.mapDiscovery ? { mapDiscovery: structuredClone(this.mapDiscovery) } : {}),
      ...(this.worldFacts ? { worldFacts: structuredClone(this.worldFacts) } : {}),
      cryptInteractables: this.cryptInteractables(),
      cryptUsedPropIds: [...this.cryptUsedPropIds],
      cryptTriggeredTrapIds: [...this.cryptTriggeredTrapIds],
      ...(this.optionalDungeonRewards.size ? {optionalDungeonRewardIds:[...this.optionalDungeonRewards]} : {}),
      miniBossStates: Object.fromEntries([...this.miniBossStates]
        .map(([id, state]) => [id, structuredClone(state)])),
      miniBossDefeatedIds: [...this.defeatedMiniBossIds],
      activatedCheckpointIds: [...this.activatedCheckpointIds],
      worldEvents: this.eventViews(),
      respawnAt: this.respawnAt ? structuredClone(this.respawnAt) : null,
      respawnProtectionSeconds: this.respawnProtectionSeconds,
      hollowKing: this.hollowKing ? structuredClone(this.hollowKing) : null,
      hollowKingAddActorIds: Object.fromEntries(this.hollowKingAddActors),
      paused: this.paused,
      status
    };
  }
  drainEvents(): GameEvent[] {
    return this.events.splice(0);
  }

  restore(s: GameSnapshot): boolean {
    if (!s || !Number.isSafeInteger(s.worldSeed) || s.worldSeed < 0 || s.worldSeed > 0xffffffff
      || (s.zone !== 'wilderness' && s.zone !== 'crypt')
      || (s.dungeonId !== undefined && (s.zone !== 'crypt' || (s.dungeonId !== 'mine' && s.dungeonId !== 'cave')))) return false;
    let restoredWilderness: WildernessRuntimeWorld;
    try { restoredWilderness = this.worldForSeed(s.worldSeed); }
    catch(error) { if(error instanceof RangeError)return false; throw error; }
    const restoredSpatial = createRegionSpatialContext(restoredWilderness.terrain, restoredWilderness.layout.camp,
      restoredWilderness.regionManifest?.sites.version, restoredWilderness.layout.obstacles);
    let restoredPopulation:ActIWildernessSession|null=null;
    if(s.wildernessPopulation!==undefined){
      if(!s.wildernessPopulation||typeof s.wildernessPopulation.sessionId!=='string'
        ||(this.finiteWilderness&&(this.finiteWilderness.sessionId!==s.wildernessPopulation.sessionId
          ||this.finiteWilderness.manifest.seed!==s.worldSeed)))return false;
      try{
        restoredPopulation=new ActIWildernessSession(restoredWilderness,s.level,s.wildernessPopulation.sessionId);
        if(!restoredPopulation.restore(s.wildernessPopulation))return false;
      }catch{return false;}
    }else if(this.finiteWilderness)return false;
    const finiteZone=restoredPopulation!==null&&s.zone==='wilderness';
    const finiteDungeon=restoredPopulation!==null&&s.zone==='crypt';
    const currentDungeonId:ActIDungeonId=s.dungeonId??'crypt';
    const canonicalCount=finiteZone?restoredPopulation!.population.allUnits().length:finiteDungeon?6:PACK_SIZE;
    let restoredDungeons:ActIDungeonPopulation|null=null;
    const restoredDungeonCombat=new Map<ActIDungeonId,Omit<DungeonCombatArchive,'enemies'>>();
    if(restoredPopulation){
      if(!s.dungeonPopulation||Object.keys(s.dungeonPopulation).length!==3)return false;
      try{
        restoredDungeons=new ActIDungeonPopulation(s.worldSeed,s.level,restoredWilderness.dungeonInteriors);
        for(const id of ACT_I_DUNGEON_IDS){
          const a=s.dungeonPopulation[id];
          if(!a||typeof a.cleared!=='boolean'||!restoredDungeons.restore(id,a.enemies)
            ||(a.cleared&&!restoredDungeons.cleared(id))
            ||!a.statuses||typeof a.statuses!=='object'||Array.isArray(a.statuses))return false;
          const units=restoredDungeons.units(id);
          if(a.hollowKing!==null&&(id!=='crypt'||!validateHollowKingState(a.hollowKing)
            ||a.hollowKing.seed!==s.worldSeed||a.hollowKing.maxHealth!==units.find(u=>u.actor.id==='crypt_lord-4')?.actor.maxHealth))return false;
          for(const [key,values] of Object.entries(a.statuses)){
            if(!units.some(u=>u.actor.id===key)||!Array.isArray(values)||values.length>16
              ||!values.every(e=>e&&typeof e.id==='string'&&Object.hasOwn(STATUS_DEFINITIONS,e.id)
                &&advanceStatuses([e],0).statuses.length===1))return false;
          }
          restoredDungeonCombat.set(id,structuredClone({cleared:a.cleared,statuses:a.statuses,hollowKing:a.hollowKing}));
        }
        if(finiteDungeon){
          if(s.dungeonStage!==1||s.wave!==1||s.respawnTimer!==0||!Array.isArray(s.enemies))return false;
          const active=s.dungeonPopulation[currentDungeonId];
          if(currentDungeonId==='crypt'&&!active.hollowKing)return false;
          const expected=JSON.stringify(restoredDungeons.units(currentDungeonId).map(cloneUnit));
          const ids=new Set(restoredDungeons.units(currentDungeonId).map(u=>u.actor.id));
          const activeStatuses=Object.fromEntries(Object.entries(s.statusEffects?.enemies??{}).filter(([key])=>ids.has(key)));
          if(JSON.stringify(active.statuses)!==JSON.stringify(activeStatuses))return false;
          if(!restoredDungeons.restore(currentDungeonId,s.enemies.slice(0,6))
            ||JSON.stringify(restoredDungeons.units(currentDungeonId).map(cloneUnit))!==expected
            ||active.cleared!==s.dungeonCleared||JSON.stringify(active.hollowKing)!==JSON.stringify(s.hollowKing??null))return false;
        }
      }catch{return false;}
    }else if(s.dungeonPopulation!==undefined)return false;
    let restoredCombat:GameSnapshot['wildernessCombat'];
    if(restoredPopulation&&s.zone==='crypt'&&s.wildernessCombat===undefined)return false;
    if(s.wildernessCombat!==undefined){
      const a=s.wildernessCombat;
      if(!restoredPopulation||s.zone!=='crypt'||!a||!Array.isArray(a.bosses)||a.bosses.length>MINI_BOSS_IDS.length
        ||!a.miniBossStates||typeof a.miniBossStates!=='object'||Array.isArray(a.miniBossStates)
        ||!a.statuses||typeof a.statuses!=='object'||Array.isArray(a.statuses))return false;
      const ids=new Set<string>();
      for(const u of a.bosses){
        if(!u?.actor||!MINI_BOSS_IDS.includes(u.actor.id as MiniBossId)||ids.has(u.actor.id)
          ||u.actor.type!==getMiniBossDefinition(u.actor.id)?.enemyType)return false;
        ids.add(u.actor.id);
      }
      const bosses=validatedPopulationUnits(a.bosses,a.bosses,restoredWilderness.layout.obstacles,undefined,restoredSpatial.navigation);
      if(!bosses||Object.keys(a.miniBossStates).length!==bosses.length)return false;
      for(const u of bosses){
        const state=a.miniBossStates[u.actor.id];
        if(!validateMiniBossState(state)||state.bossId!==u.actor.id||state.occurrenceId!==u.actor.id
          ||(state.stage==='dead')===u.actor.alive)return false;
      }
      for(const u of restoredPopulation.population.allUnits())ids.add(u.actor.id);
      for(const [id,values] of Object.entries(a.statuses)){
        if(!ids.has(id)||!Array.isArray(values)||values.length>16||!values.every(e=>e
          &&typeof e.id==='string'&&Object.hasOwn(STATUS_DEFINITIONS,e.id)
          &&advanceStatuses([e],0).statuses.length===1))return false;
      }
      restoredCombat=structuredClone({bosses,miniBossStates:a.miniBossStates,statuses:a.statuses});
    }
    if(finiteZone){
      if(s.wave!==0||s.respawnTimer!==0||!Array.isArray(s.enemies))return false;
      const canonical=restoredPopulation!.population.allUnits();
      const live=validatedPopulationUnits(s.enemies.slice(0,canonicalCount),canonical,restoredWilderness.layout.obstacles,undefined,restoredSpatial.navigation);
      const archive=validatedPopulationUnits(restoredPopulation!.population.snapshot(),canonical,restoredWilderness.layout.obstacles,undefined,restoredSpatial.navigation);
      if(!live||!archive||JSON.stringify(live)!==JSON.stringify(archive))return false;
    }
    const entry = s.dungeonId ? planActIDungeonEntrances(restoredWilderness).find(e => e.id === s.dungeonId) : null;
    const restoredVisit = entry ? planOptionalDungeonEntry(restoredWilderness, s.dungeonId, {...entry.position,alive:true}) : null;
    if (s.dungeonId && !restoredVisit) return false;
    if (!validOptionalDungeonRewardIds(s.optionalDungeonRewardIds ?? [])) return false;
    const installedCrypt=restoredWilderness.dungeonInteriors?.crypt;
    const restoredCrypt=s.zone==='crypt'&&!restoredVisit?buildCryptWorld(s.worldSeed,installedCrypt):null;
    const layout = s.zone === 'crypt' ? (restoredVisit?.layout ?? restoredCrypt!.layout) : restoredWilderness.layout;
    const incomingNavigation = s.zone === 'wilderness' ? restoredSpatial.navigation
      : createInteriorSpatialContext(restoredVisit?.interior ?? restoredCrypt!.dungeon).navigation;
    const restoredIndex = restoredSpatial.chunks.createChunkIndex(restoredWilderness);
    const restoredMapWorld = restoredWilderness ? this.mapInput(restoredWilderness) : null;
    const cryptManifest = layout && (s.zone === 'crypt'
      || !!s.cryptUsedPropIds?.length || !!s.cryptTriggeredTrapIds?.length)
      ? restoredCrypt?.theme ?? buildCryptWorld(s.worldSeed,installedCrypt).theme : null;
    const validHollowKing = (state: unknown): boolean => {
      if (state === undefined || state === null) return true;
      if (restoredVisit || !validateHollowKingState(state) || s.zone !== 'crypt'
        || s.dungeonStage !== 1 || state.seed !== s.worldSeed) return false;
      const unit = Array.isArray(s.enemies) ? s.enemies.find(enemy =>
        enemy?.actor?.id === 'crypt_lord-4') : null;
      return !!unit && unit.actor.type === 'crypt_lord'
        && state.maxHealth === unit.actor.maxHealth;
    };
    const validHollowAdds = (value: unknown): boolean => {
      if (value === undefined) return true;
      if (!value || typeof value !== 'object' || Array.isArray(value)
        || Object.keys(value).length > 3 || !validHollowKing(s.hollowKing)) return false;
      const entries = Object.entries(value);
      return entries.every(([requestId, actorId]) =>
        typeof actorId === 'string' && (actorId === '' || (
          Array.isArray(s.enemies) && s.enemies.some(enemy =>
            enemy?.actor?.id === actorId && enemy.summoned === true)))
        && s.hollowKing?.addRequests.some(add => add.id === requestId));
    };
    const checkpointIds = s?.activatedCheckpointIds ?? [];
    const canonicalRespawn = layout && s && s.player && s.player.alive === false
      && validCheckpointIds(checkpointIds)
      ? chooseRespawnDestination(s.zone, s.player, checkpointIds,
        restoredWilderness!.layout,this.installedCheckpoints(restoredWilderness)) : null;
    const validMiniStates = (states: unknown): boolean => {
      if (states === undefined) return true;
      if (!states || typeof states !== 'object' || Array.isArray(states)) return false;
      const entries = Object.entries(states);
      if (entries.length > MINI_BOSS_IDS.length) return false;
      return entries.every(([id, state]) => MINI_BOSS_IDS.includes(id as MiniBossId)
        && validateMiniBossState(state) && state.bossId === id
        && state.occurrenceId === id
        && Array.isArray(s.enemies) && s.enemies.some(unit => unit?.actor?.id === id
          && unit.actor.type === getMiniBossDefinition(id)?.enemyType));
    };
    const eventPlans = this.worldEventsFor(restoredWilderness);
    const environmentPlan = this.environmentFor(restoredWilderness);
    const environmentUsed=s?.environmentUsedIds??[];
    const projectedEnvironment=s?.zone==='wilderness'
      ? visibleEnvironmentObjects(environmentPlan,environmentUsed) : [];
    const activeViews=Array.isArray(s?.worldEvents)
      ? s.worldEvents.filter(view=>view?.status==='active') : [];
    const activeEventPlan=activeViews.length===1
      ? eventPlans.find(plan=>plan.id===activeViews[0]?.id) : undefined;
    const eventUnits=Array.isArray(s?.enemies)
      ? s.enemies.filter(unit=>unit?.actor?.id?.startsWith('world-event.')) : [];
    const validEventSnapshot=():boolean => {
      if(s.worldEvents===undefined)return eventUnits.length===0;
      if(!Array.isArray(s.worldEvents)||activeViews.length>1||!Array.isArray(s.enemies)
        ||(activeViews.length>0&&!activeEventPlan)
        ||((activeEventPlan===undefined)!==(eventUnits.length===0)))return false;
      if(activeEventPlan && (s.zone!=='wilderness'
        ||eventUnits.length!==activeEventPlan.enemySpawns.length
        ||!eventUnits.some(unit=>unit.actor.alive)
        ||eventUnits.some(unit=>!activeEventPlan.enemySpawns.some(spawn=>
          spawn.id===unit.actor.id&&spawn.type===unit.actor.type))
        ||s.worldFacts?.entries.some(fact=>
          fact.kind==='eventCompleted'&&fact.entityId===activeEventPlan.id)))return false;
      const completed=(s.worldFacts?.entries??[])
        .filter(fact=>fact.kind==='eventCompleted').map(fact=>fact.entityId);
      const expected=s.zone==='wilderness' ? projectWorldEventViews(
        eventPlans,s.mapDiscovery?.discoveredLandmarkIds??[],completed,
        activeEventPlan?.id??null,s.enemies.map(unit=>({
          id:unit.actor.id,alive:unit.actor.alive
        }))) : [];
      return JSON.stringify(s.worldEvents)===JSON.stringify(expected);
    };
    // A dedicated hunt wave may outlive the objective: the third boar kill
    // activates the next quest while the dead boar actors are still present.
    // Accept only the entire canonical three-boar pack with stable wave IDs,
    // never a forged mixture of normal wave mobs and story boars.
    const blightedProgress = Array.isArray(s?.questLedger?.quests)
      ? s.questLedger.quests.find(entry => entry?.questId === 'blighted_pack')
      : undefined;
    const storyBoarPack = s?.zone === 'wilderness' && s.wave >= 3
      && (s.wave - 3) % 4 === 0
      && (blightedProgress?.status === 'active'
        || blightedProgress?.status === 'ready'
        || blightedProgress?.status === 'completed')
      && Array.isArray(s.enemies) && s.enemies.length >= PACK_SIZE
      && s.enemies.slice(0, PACK_SIZE).every(unit =>
        unit?.actor?.type === 'corruptedBoar');

    const validDungeonIds = (ids: unknown, known: readonly string[]): boolean =>
      ids === undefined || (Array.isArray(ids) && ids.length <= 128
        && ids.every(id => typeof id === 'string' && known.includes(id))
        && new Set(ids).size === ids.length);
    if (!s || !layout || s.version !== 5 || !isClassId(s.classId)
      || (s.characterId !== undefined && !isCharacterId(s.characterId))
      || (s.mapDiscovery !== undefined && (!restoredMapWorld
        || !restoredSpatial.map.validateMapDiscovery(s.mapDiscovery, restoredMapWorld)))
      || (s.worldFacts !== undefined && (!restoredIndex
        || !restoredSpatial.chunks.validateWorldFactLedger(restoredIndex, s.worldFacts)))
      || !validCheckpointIds(checkpointIds)
      || (s.respawnAt !== undefined
        && JSON.stringify(s.respawnAt) !== JSON.stringify(canonicalRespawn))
      || (s.respawnProtectionSeconds !== undefined
        && (!Number.isFinite(s.respawnProtectionSeconds)
          || s.respawnProtectionSeconds < 0
          || s.respawnProtectionSeconds > RESPAWN_PROTECTION_SECONDS
          || (!s.player.alive && s.respawnProtectionSeconds !== 0)))
      || !validHollowKing(s.hollowKing)
      || !validHollowAdds(s.hollowKingAddActorIds)
      || !validMiniStates(s.miniBossStates)
      || !validEventSnapshot()
      || !validPaladinCooldowns(s.paladinCooldowns ?? {})
      || (s.classId!=='PALADIN' && Object.keys(s.paladinCooldowns ?? {}).length>0)
      || !validRogueCooldowns(s.rogueCooldowns ?? {})
      || (s.classId!=='ROGUE'
        && (Object.keys(s.rogueCooldowns ?? {}).length>0
          || (s.rogueTraps?.length??0)>0 || (s.rogueStealthSeconds??0)>0))
      || !Number.isFinite(s.rogueStealthSeconds ?? 0)
      || (s.rogueStealthSeconds??0)<0 || (s.rogueStealthSeconds??0)>3
      || (!s.player.alive && (s.rogueStealthSeconds??0)>0)
      || !validRogueTraps(s.rogueTraps ?? [],incomingNavigation.bounds)
      || (s.rogueTraps??[]).some(t=>t.ownerId!=='hero'
        || t.zone!==s.zone || !incomingNavigation.canOccupy(t,ACTOR_RADIUS,layout.obstacles))
      || (s.rogueNextTrapSequence!==undefined
        && (!Number.isSafeInteger(s.rogueNextTrapSequence)
          || s.rogueNextTrapSequence<1 || s.rogueNextTrapSequence>100000001
          || (s.rogueTraps??[]).some(t=>
            Number(t.id.slice(t.id.lastIndexOf('.')+1))>=s.rogueNextTrapSequence!)))
      || !validWarlockCooldowns(s.warlockCooldowns ?? {})
      || (s.classId!=='WARLOCK' && Object.keys(s.warlockCooldowns ?? {}).length>0)
      || !validNecroCooldowns(s.necroCooldowns ?? {})
      || (s.classId!=='NECROMANCER'
        && Object.keys(s.necroCooldowns ?? {}).length>0)
      || !validOwnedSummons(s.summons ?? [],incomingNavigation.bounds)
      || !validCorpseTokens(s.corpses ?? [],incomingNavigation.bounds)
      || (s.classId!=='NECROMANCER' && (s.corpses?.length??0)>0)
      || (s.classId!=='NECROMANCER' && s.classId!=='WARLOCK'
        && (s.summons?.length??0)>0)
      || (s.classId==='WARLOCK' && ((s.summons??[]).length>3
        || (s.summons??[]).some(a=>a.kind!=='demon')))
      || (s.classId==='NECROMANCER'
        && (s.summons??[]).some(a=>a.kind==='demon'))
      || (s.summons??[]).some(a=>a.ownerId!=='hero'||a.zone!==s.zone
        || !incomingNavigation.canOccupy(a,ACTOR_RADIUS,layout.obstacles)
        || !s.player.alive)
      || (s.summons??[]).filter(a=>a.kind==='golem').length>1
      || (s.summons??[]).filter(a=>a.kind==='skeleton').length>4
      || (s.summons??[]).length>5
      // Corpse source may already have been removed by a later wave respawn.
      || (s.corpses??[]).some(c=>c.zone!==s.zone
        || !incomingNavigation.canOccupy(c,0,layout.obstacles))
      || (s.nextSummonSequence!==undefined
        && (!Number.isSafeInteger(s.nextSummonSequence)
          || s.nextSummonSequence<1 || s.nextSummonSequence>100000001
          || (s.summons??[]).some(a=>
            Number(a.id.slice(a.id.lastIndexOf('.')+1))>=s.nextSummonSequence!)))
      || !validMageCooldowns(s.mageCooldowns ?? {})
      || (s.classId !== 'MAGE' && Object.keys(s.mageCooldowns ?? {}).length > 0)
      || (s.mageZones !== undefined && (!Array.isArray(s.mageZones)
        || s.mageZones.length > 3 || (s.classId !== 'MAGE' && s.mageZones.length > 0)
        || s.mageZones.some(z => !validMageZone(z, incomingNavigation.bounds))
        || new Set(s.mageZones.map(z => z.id)).size !== s.mageZones.length))
      || (s.classAction?.warlockAbilityId !== undefined
        && !((s.warlockCooldowns?.[s.classAction.warlockAbilityId] ?? 0)>0))
      || (s.classAction?.mageAbilityId !== undefined
        && !((s.mageCooldowns?.[s.classAction.mageAbilityId] ?? 0) > 0))
      || (s.classAction?.paladinAbilityId!==undefined
        && !((s.paladinCooldowns?.[s.classAction.paladinAbilityId] ?? 0)>0))
      || !validEnvironmentUsedIds(environmentUsed)
      || !validShrineBlessings(s.environmentBlessings ?? [])
      || (s.environmentObjects !== undefined &&
        JSON.stringify(s.environmentObjects)!==JSON.stringify(projectedEnvironment))
      || (s.miniBossDefeatedIds !== undefined && (!Array.isArray(s.miniBossDefeatedIds)
        || s.miniBossDefeatedIds.length > MINI_BOSS_IDS.length
        || new Set(s.miniBossDefeatedIds).size !== s.miniBossDefeatedIds.length
        || s.miniBossDefeatedIds.some(id => !MINI_BOSS_IDS.includes(id))))
      || !validDungeonIds(s.cryptUsedPropIds,
        cryptManifest?.interactables.map(prop => prop.id) ?? [])
      || !validDungeonIds(s.cryptTriggeredTrapIds,
        cryptManifest?.traps.map(trap => trap.id) ?? [])
      || (s.cryptInteractables !== undefined && (!Array.isArray(s.cryptInteractables)
        || JSON.stringify(s.cryptInteractables) !== JSON.stringify(
          s.zone === 'crypt' ? (restoredVisit
            ? optionalDungeonChestProjection(planOptionalDungeonFeatures(restoredVisit.interior,restoredVisit.identity.dungeonId),restoredVisit.identity.dungeonId,s.optionalDungeonRewardIds??[])
            : (cryptManifest?.interactables ?? []).filter(prop =>
              prop.initiallyVisible && !(s.cryptUsedPropIds ?? []).includes(prop.id))) : [])))
      || (s.dungeonStage !== 0 && s.dungeonStage !== 1)
      || typeof s.dungeonCleared !== 'boolean'
      || (s.zone === 'wilderness' && (s.dungeonStage !== 0 || s.dungeonCleared))
      || (s.zone === 'crypt' && s.wave !== s.dungeonStage)
      || (s.dungeonCleared && (s.zone !== 'crypt' || s.dungeonStage !== 1
        || !Array.isArray(s.enemies)
        || s.enemies.some(unit => unit?.actor?.alive)))
      || !validActor(s.player, 'hero', layout.obstacles, incomingNavigation)
      || !Number.isSafeInteger(s.kills) || s.kills < 0
      || !Number.isSafeInteger(s.wave) || s.wave < 0 || s.wave > 1000000
      || !Number.isSafeInteger(s.level) || s.level < 1 || s.level > MAX_LEVEL
      || !Number.isSafeInteger(s.xp) || s.xp < 0
      || (s.level === MAX_LEVEL ? s.xp !== 0 : s.xp >= xpRequiredForLevel(s.level))
      || (s.skillPoints !== undefined && (!Number.isSafeInteger(s.skillPoints)
        || s.skillPoints < 0 || s.skillPoints > s.level - 1))
      || (s.hotbarLayout !== undefined && !validateHotbarLayout(s.classId, s.hotbarLayout))
      || (s.buildPresets !== undefined && !validateBuildPresets(s.classId, s.level, s.buildPresets))
      || !validateTalentBuild(s.classId, s.level,
        s.talentPoints ?? Math.floor(s.level / 5), s.talentRanks ?? {})
      || !validateMaterials(s.materials ?? {})
      || !isValidGemWallet(s.gems ?? {})
      || (s.potions !== undefined && !isPotionState(s.potions))
      || !Number.isSafeInteger(s.gold) || s.gold < 0
      || !validQuest(s.quest)
      || !createCampaignQuestLedger(s.questLedger ?? s.quest)
      || (() => {
        const ledger = createCampaignQuestLedger(s.questLedger ?? s.quest);
        const original = ledger && firstQuestFromLedger({ quests: [ledger.quests[0]!] });
        return !original || original.id !== s.quest.id
          || original.status !== s.quest.status || original.defeated !== s.quest.defeated;
      })()
      || !Number.isInteger(s.rngState) || s.rngState < 0 || s.rngState > 0xffffffff
      || !Number.isFinite(s.resource) || s.resource < 0
      || !Number.isFinite(s.respawnTimer) || s.respawnTimer < 0 || s.respawnTimer > 5
      || !Number.isFinite(s.shield) || s.shield < 0 || s.shield > 100000
      || !Array.isArray(s.projectiles) || s.projectiles.length > 80
      || !s.projectiles.every(p => !!p && typeof p.id === 'string'
        && typeof p.sourceId === 'string' && !!p.target
        && [p.x, p.y, p.target.x, p.target.y, p.speed, p.radius, p.remaining, p.base].every(Number.isFinite)
        && p.speed > 0 && p.remaining > 0 && p.remaining <= 5
        && p.radius > 0 && p.radius <= 250 && p.base >= 0
        && (p.statusId === undefined || (typeof p.statusId === 'string'
          && Object.hasOwn(STATUS_DEFINITIONS, p.statusId)))
        && (p.statusDuration === undefined || (Number.isFinite(p.statusDuration)
          && p.statusDuration > 0 && p.statusDuration <= 120))
        && (p.statusMagnitude === undefined || (Number.isFinite(p.statusMagnitude)
          && p.statusMagnitude >= 0 && p.statusMagnitude <= 10000))
        && ['physical', 'fire', 'frost', 'lightning', 'poison', 'holy', 'shadow', 'arcane'].includes(p.type))
      || !Array.isArray(s.usedInteractables) || s.usedInteractables.length > 8
      || !s.usedInteractables.every(isWorldObjectId)
      || new Set(s.usedInteractables).size !== s.usedInteractables.length
      || !Array.isArray(s.interactables)
      || s.interactables.some(o => !o || !getWorldObject(o.id, s.zone,this.installedObjects(restoredWilderness)))
      || JSON.stringify(s.interactables) !== JSON.stringify(
        worldObjectsFor(s.zone,this.installedObjects(restoredWilderness)).filter(o => !s.usedInteractables.includes(o.id)))
      || (s.moveDestination !== null && (!s.moveDestination
        || !Number.isFinite(s.moveDestination.x) || !Number.isFinite(s.moveDestination.y)))
      || typeof s.holdPosition !== 'boolean'
      || !Number.isFinite(s.evadeCooldown) || s.evadeCooldown < 0 || s.evadeCooldown > 2.5
      || !s.cooldowns || !(['rmb', 'slot1'] as const).every(slot =>
        Number.isFinite(s.cooldowns[slot]) && s.cooldowns[slot] >= 0 && s.cooldowns[slot] <= 360)
      || !validWaveBState(s, incomingNavigation.bounds)
      || !s.effects || !Array.isArray(s.effects.player)
      || s.effects.player.length > 8 || !s.effects.player.every(isActiveEffect)
      || !Array.isArray(s.enemies) || s.enemies.length < canonicalCount
      || (finiteZone && (s.enemies.some(u=>!u?.actor)
        || s.enemies.length > canonicalCount + MINI_BOSS_IDS.length + 2
        || encounterSlots(s.enemies,s.wave,restoredPopulation!.manifest).extra
          -s.enemies.filter(u=>u?.actor&&!u.summoned&&MINI_BOSS_IDS.includes(u.actor.id as MiniBossId)).length>2))
      || (!finiteZone && s.enemies.length > canonicalCount + 2 && (
        s.zone !== 'wilderness' || s.enemies.length !== canonicalCount + 3
        || s.enemies.at(-1)?.actor?.id !== 'morrow_gravebound'
        || s.enemies.slice(0, -1).some(unit => unit?.actor?.id === 'morrow_gravebound')
      ))
      || new Set(s.enemies.map(unit=>unit?.actor?.id)).size!==s.enemies.length
      || !s.enemies.every((unit, index) =>
        ((finiteZone||finiteDungeon)&&index<canonicalCount) || (!!unit && !!unit.actor && validEnemyType(unit.actor.type)
        && (unit.actor.level===undefined || (Number.isSafeInteger(unit.actor.level) && unit.actor.level>=1 && unit.actor.level<=100))
        && (s.zone === 'crypt'
          ? (index >= canonicalCount ? unit.summoned === true && unit.actor.type === 'skeleton'
            : unit.actor.type === (restoredVisit
              ? optionalDungeonRoster(restoredVisit.identity.dungeonId,s.dungeonStage)[index]
              : s.dungeonStage === 0
                ? (['skeleton', 'wolf', 'wraith'] as const)[index]
                : (['crypt_lord', 'skeleton', 'wraith'] as const)[index]))
          : index >= canonicalCount ? (activeEventPlan?.enemySpawns.some(spawn=>
              spawn.id===unit.actor.id&&spawn.type===unit.actor.type)
              ? unit.summoned !== true
              : MINI_BOSS_IDS.includes(unit.actor.id as MiniBossId)
              ? unit.actor.type === getMiniBossDefinition(unit.actor.id)?.enemyType
                && unit.summoned !== true
              : unit.summoned === true
                && (unit.actor.type === 'skeleton' || unit.actor.type === 'spider'))
            : (unit.actor.type === packTypesForWave(s.wave)[index]
              || (storyBoarPack && unit.actor.type === 'corruptedBoar')))
        && validActor(unit.actor, index >= canonicalCount
          ? (activeEventPlan?.enemySpawns.some(spawn=>spawn.id===unit.actor.id)
             || (MINI_BOSS_IDS.includes(unit.actor.id as MiniBossId) && s.zone === 'wilderness')
              ? unit.actor.id : finiteZone
                ? (/^summon-0-[01]$/.test(unit.actor.id)?unit.actor.id:'')
                : 'summon-' + s.wave + '-' + index)
          : unit.actor.type + '-' + (s.wave * PACK_SIZE + index + 1), layout.obstacles, incomingNavigation)
        && (unit.elite === undefined || (
          validateEliteSet(unit.elite.modifiers) && unit.elite.modifiers.length > 0
          && Array.isArray(unit.elite.visualTags)
          && unit.elite.visualTags.length <= 15
          && Number.isFinite(unit.elite.shield) && unit.elite.shield >= 0 && unit.elite.shield <= 1000000
          && Number.isFinite(unit.elite.damageMultiplier) && unit.elite.damageMultiplier >= 1 && unit.elite.damageMultiplier <= 8
          && Number.isFinite(unit.elite.speedMultiplier) && unit.elite.speedMultiplier >= 1 && unit.elite.speedMultiplier <= 8
          && Number.isFinite(unit.elite.elapsedSeconds) && unit.elite.elapsedSeconds >= 0 && unit.elite.elapsedSeconds <= 86400
          && typeof unit.elite.deathTriggered === 'boolean'))
        && validIntentInBounds(unit.intent,incomingNavigation.bounds)
        && (unit.intent?.abilityId === undefined
          || monsterAction(unit.actor.type, unit.intent.abilityId) !== undefined
          || (() => {
            const action=optionalDungeonBossAction(restoredVisit?.identity.dungeonId,s.dungeonStage,unit.actor.id);
            return !!action && unit.intent?.abilityId===action.id && unit.intent.pattern===action.attack
              && unit.intent.radius===action.areaRadius && unit.intent.total===action.windup
              && canResolveOptionalDungeonBossAction(action,unit.actor,unit.intent,layout.obstacles,
                 incomingNavigation.movementSegmentClear);
          })())
        && (unit.intent === null
          || unit.intent.abilityId !== undefined
          || unit.intent.pattern === ENEMY_DEFINITIONS[unit.actor.type].attack)
        && Number.isFinite(unit.cooldown) && unit.cooldown >= 0 && unit.cooldown <= 20
        && (unit.abilityCooldowns === undefined || (!!unit.abilityCooldowns
          && !Array.isArray(unit.abilityCooldowns)
          && typeof unit.abilityCooldowns === 'object'
          && Object.entries(unit.abilityCooldowns).every(([id, cd]) =>
            (!!monsterAction(unit.actor.type, id)
              || optionalDungeonBossAction(restoredVisit?.identity.dungeonId,s.dungeonStage,unit.actor.id)?.id===id)
            && Number.isFinite(cd) && cd >= 0 && cd <= 30)))
        && Array.isArray(unit.effects) && unit.effects.length <= 8
        && unit.effects.every(isActiveEffect)))
      || (s.selectedTargetId !== null && (
        typeof s.selectedTargetId !== 'string'
        || !s.enemies.some(unit => unit.actor.id === s.selectedTargetId && unit.actor.alive)))
      || !Array.isArray(s.inventory) || s.inventory.length !== INVENTORY_SIZE
      || !s.inventory.every(item => item === null || isItem(item))
      || !s.equipment || Object.keys(createEquipment()).some(
        key => !(key in s.equipment)
          || (s.equipment[key as EquipmentSlot] !== null && !isItem(s.equipment[key as EquipmentSlot])))
      || !validateStashContents({ inventory: s.inventory, equipment: s.equipment,
        stash: s.stash === undefined ? Array(STASH_SIZE).fill(null) : s.stash,
        ...(s.stashTabs !== undefined ? { stashTabs: s.stashTabs } : {}),
        ...(s.itemFlags !== undefined ? { flags: s.itemFlags } : {}) })
      || !Array.isArray(s.groundLoot) || s.groundLoot.length > 100
      || !s.groundLoot.every(loot => !!loot && typeof loot.id === 'string'
        && incomingNavigation.canOccupy(loot, 0, layout.obstacles) && isItem(loot.item))
      || s.resource > applyTalentStats(
        deriveStats(s.classId, s.equipment, s.level),
        s.classId === 'WARRIOR' ? (s.talentRanks ?? {}) : {}
      ).maxResource
    ) return false;

    this.world = layout;
    this.optionalVisit = restoredVisit;
    this.optionalDungeonRewards = new Set(s.optionalDungeonRewardIds ?? []);
    this.cryptTheme = restoredCrypt?.theme ?? null;
    this.prepareDungeonMinimap(restoredVisit?.interior??restoredCrypt?.dungeon);
    this.cryptArmedTraps.clear();
    this.pendingCryptPropId = null;
    this.cryptUsedPropIds.clear();
    this.cryptTriggeredTrapIds.clear();
    for (const id of s.cryptUsedPropIds ?? []) this.cryptUsedPropIds.add(id);
    for (const id of s.cryptTriggeredTrapIds ?? []) this.cryptTriggeredTrapIds.add(id);
    this.storyFeatures = restoredWilderness!.features;
    this.initWorldSystems(restoredWilderness!);
    this.environmentUsed=new Set(environmentUsed);
    this.shrineBlessings=(s.environmentBlessings??[]).map(b=>({...b}));
    if (s.mapDiscovery) this.mapDiscovery = structuredClone(s.mapDiscovery);
    if (s.worldFacts) this.worldFacts = structuredClone(s.worldFacts);
    this.actILedger = createCampaignQuestLedger(s.questLedger ?? s.quest)!;
    this.eliteQueue = [];
    this.zone = s.zone;
    this.dungeonStage = s.dungeonStage;
    this.dungeonCleared = s.dungeonCleared;
    this.classId = s.classId;
    this.characterId = s.characterId ?? 'hero';
    this.quest = { ...s.quest };
    this.equipment = cloneEquipment(s.equipment);
    this.inventory = s.inventory.map(cloneItem);
    this.stash = (s.stash === undefined ? Array(STASH_SIZE).fill(null) : s.stash).map(cloneItem);
    this.stashTabs = [
      (s.stashTabs?.[0] ?? Array(STASH_SIZE).fill(null)).map(cloneItem),
      (s.stashTabs?.[1] ?? Array(STASH_SIZE).fill(null)).map(cloneItem)
    ];
    this.itemFlags = Object.fromEntries(Object.entries(s.itemFlags ?? {})
      .map(([id, flags]) => [id, { ...flags }]));
    this.groundLoot = s.groundLoot.map(loot => ({ ...loot, item: cloneItem(loot.item)! }));
    this.player = { ...s.player };
    this.finiteWilderness=restoredPopulation;
    this.wildernessCombat=restoredCombat;
    this.finiteDungeons=restoredDungeons;
    this.dungeonCombat=restoredDungeonCombat;
    this.units=finiteZone?[...restoredPopulation!.population.allUnits(),...s.enemies.slice(canonicalCount).map(cloneUnit)]
      :finiteDungeon?[...restoredDungeons!.units(currentDungeonId),...s.enemies.slice(canonicalCount).map(cloneUnit)]:s.enemies.map(cloneUnit);
    this.activeWorldEventId = activeEventPlan?.id ?? null;
    this.activatedCheckpointIds.clear();
    for (const id of checkpointIds) this.activatedCheckpointIds.add(id);
    this.respawnAt = canonicalRespawn;
    this.respawnProtectionSeconds = s.respawnProtectionSeconds ?? 0;
    this.hollowKing = s.hollowKing ? structuredClone(s.hollowKing) : null;
    this.hollowKingAddActors.clear();
    for (const [id, actorId] of Object.entries(s.hollowKingAddActorIds ?? {}))
      this.hollowKingAddActors.set(id, actorId);
    this.hollowKingHazardDelays.clear();
    this.miniBossStates.clear();
    for (const [id, state] of Object.entries(s.miniBossStates ?? {})) {
      this.miniBossStates.set(id, structuredClone(state));
    }
    this.defeatedMiniBossIds.clear();
    for (const id of s.miniBossDefeatedIds ?? []) this.defeatedMiniBossIds.add(id);
    this.selectedTargetId = s.selectedTargetId;
    this.wave = s.wave;
    this.respawnTimer = s.respawnTimer;
    this.holdPosition = s.holdPosition;
    this.evadeCooldown = s.evadeCooldown;
    this.shield = s.shield;
    this.projectiles = s.projectiles.map(p => ({ ...p, target: { ...p.target } }));
    this.nextProjectileId = this.projectiles.reduce((max, p) =>
      Math.max(max, Number(p.id.replace('projectile-', '')) || 0), 0);
    this.usedObjects = new Set(s.usedInteractables);
    this.pendingObject = null;
    this.kills = s.kills;
    this.level = s.level;
    this.xp = s.xp;
    this.skillPoints = s.skillPoints ?? s.level - 1;
    this.talentPoints = s.talentPoints ?? Math.floor(s.level / 5);
    this.talentRanks = { ...(s.talentRanks ?? {}) };
    const defaultLayout = defaultHotbarLayout(s.classId);
    this.hotbarLayout = s.hotbarLayout && !s.hotbarLayout.every((id, index) => id === defaultLayout[index])
      ? [...s.hotbarLayout] : undefined;
    this.buildPresets = s.buildPresets ? copyBuildPresets(s.buildPresets) : emptyBuildPresets();
    this.materials = { ...(s.materials ?? {}) };
    this.gems = { ...(s.gems ?? {}) };
    this.potions = s.potions ? { ...s.potions, charges: { ...s.potions.charges },
      buffs: { ...s.potions.buffs } } : freshPotions();
    this.gold = s.gold;
    this.resource = s.resource;
    this.rng = new SeededRng(s.rngState);
    this.cooldowns = { ...s.cooldowns };
    this.warriorCooldowns = s.warriorCooldowns ? { ...s.warriorCooldowns } : {};
    this.paladinCooldowns = s.paladinCooldowns ? { ...s.paladinCooldowns } : {};
    this.mageCooldowns = s.mageCooldowns ? { ...s.mageCooldowns } : {};
    this.mageZones = (s.mageZones ?? []).map(z => ({ ...z, position: { ...z.position } }));
    this.necroCooldowns = { ...(s.necroCooldowns ?? {}) };
    this.warlockCooldowns = { ...(s.warlockCooldowns ?? {}) };
    this.rogueCooldowns = { ...(s.rogueCooldowns ?? {}) };
    this.rogueStealthSeconds = s.rogueStealthSeconds ?? 0;
    this.rogueTraps = (s.rogueTraps??[]).map(t=>({...t}));
    this.rogueNextTrapSequence = s.rogueNextTrapSequence??1;
    this.summons = (s.summons ?? []).map(a=>({...a}));
    this.corpses = (s.corpses ?? []).map(c=>({...c}));
    this.nextSummonSequence = s.nextSummonSequence ?? 1;
    this.warriorAction = s.warriorAction ? {
      ...s.warriorAction, timeline: { ...s.warriorAction.timeline }
    } : null;
    this.classAction = s.classAction ? {
      ...s.classAction, timeline: { ...s.classAction.timeline },
      ...(s.classAction.aim ? { aim: structuredClone(s.classAction.aim) } : {})
    } : null;
    this.warriorPending = null;
    this.statusEffects = {
      player: (s.statusEffects?.player ?? []).map(e => ({ ...e })),
      enemies: Object.fromEntries(Object.entries(s.statusEffects?.enemies ?? {})
        .map(([id, arr]) => [id, arr.map(e => ({ ...e }))]))
    };
    this.effects = { player: s.effects.player.map(effect => ({ ...effect })), enemy: [] };
    this.importLegacyStatuses();
    this.paused = false;
    this.movePath = [];
    this.attackTarget = null;
    this.pendingSkill = null;
    this.pendingAim = null;
    this.pendingNpc = null;
    this.pendingTown = null;
    this.pendingPortal = false; this.pendingDungeonEntrance = null;
    this.pickupTarget = null;
    this.attackTimer = 0;
    this.accumulator = 0;
    this.movementSpeed = 0;
    this.healthRegenCarry = 0;
    this.refreshHealthLimit();
    return true;
  }

  reset(classId: ClassId = 'WARRIOR', seed = this.world.seed): void {
    this.finiteWilderness=null;
    this.populationCamera=null;
    this.finiteDungeons=null;
    this.dungeonCombat.clear();
    this.wildernessCombat=undefined;
    this.zone = 'wilderness';
    this.optionalVisit = null;
    this.optionalDungeonRewards.clear();
    this.cryptTheme = null;
    this.prepareDungeonMinimap(undefined);
    this.cryptUsedPropIds.clear();
    this.cryptTriggeredTrapIds.clear();
    this.cryptArmedTraps.clear();
    this.pendingCryptPropId = null;
    this.miniBossStates.clear();
    this.defeatedMiniBossIds.clear();
    this.activatedCheckpointIds.clear();
    this.environmentUsed.clear();
    this.shrineBlessings=[];
    this.pendingEnvironmentId=null;
    this.worldEventPlans = [];
    this.activeWorldEventId = null;
    this.respawnAt = null;
    this.respawnProtectionSeconds = 0;
    this.hollowKing = null;
    this.hollowKingAddActors.clear();
    this.hollowKingHazardDelays.clear();
    this.dungeonStage = 0;
    this.dungeonCleared = false;
    this.pendingPortal = false; this.pendingDungeonEntrance = null;
    this.pendingObject = null;
    this.usedObjects.clear();
    this.shield = 0;
    this.projectiles = [];
    this.nextProjectileId = 0;
    this.movementSpeed = 0;
    this.healthRegenCarry = 0;
    const wilderness = this.worldForSeed(seed);
    this.world = wilderness.layout;
    this.storyFeatures = wilderness.features;
    this.initWorldSystems(wilderness);
    this.classId = classId;
    this.characterId = 'hero';
    this.equipment = createEquipment();
    this.inventory = Array(INVENTORY_SIZE).fill(null);
    this.stash = Array(STASH_SIZE).fill(null);
    this.stashTabs = emptyStashTabs();
    this.itemFlags = {};
    this.rng = new SeededRng(seed === 0 ? 0x49ac127b : ((seed ^ 0x49ac127b) >>> 0));
    this.cooldowns = emptyCooldowns();
    this.warriorCooldowns = {};
    this.paladinCooldowns = {};
    this.mageCooldowns = {};
    this.mageZones = [];
    this.necroCooldowns = {};
    this.warlockCooldowns = {};
    this.rogueCooldowns = {};
    this.rogueStealthSeconds = 0;
    this.rogueTraps = [];
    this.rogueNextTrapSequence = 1;
    this.summons = [];
    this.corpses = [];
    this.nextSummonSequence = 1;
    this.warriorAction = null;
    this.classAction = null;
    this.warriorPending = null;
    this.eliteQueue = [];
    this.statusEffects = { player: [], enemies: {} };
    this.effects = emptyEffects();
    this.quest = freshQuest();
    this.actILedger = createCampaignQuestLedger(this.quest)!;
    this.pendingNpc = null;
    this.pendingTown = null;
    this.units = createPack(0, 1, this.world.encounterPositions);
    this.selectedTargetId = null;
    this.pendingSkill = null;
    this.pendingAim = null;
    this.player = spawnPlayer(classId, this.equipment, this.world.camp);
    this.groundLoot = [];
    this.movePath = [];
    this.attackTarget = null;
    this.pickupTarget = null;
    this.kills = 0;
    this.wave = 0;
    this.level = 1;
    this.xp = 0;
    this.skillPoints = 0;
    this.talentPoints = 0;
    this.talentRanks = {};
    this.hotbarLayout = undefined;
    this.buildPresets = emptyBuildPresets();
    this.materials = {};
    this.gems = {};
    this.potions = freshPotions();
    this.gold = 75;
    this.resource = CLASSES[classId].resourceInitial;
    this.paused = false;
    this.attackTimer = 0;
    this.evadeCooldown = 0;
    this.holdPosition = false;
    this.respawnTimer = 0;
    this.accumulator = 0;
    this.events.splice(0);
  }
}
