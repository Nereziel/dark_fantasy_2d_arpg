// MIT — #207 C1. Finite, per-instance dungeon rosters.
// All guards and arena actors are allocated before combat, never by a timer.
import {ACT_I_DUNGEON_IDS,buildActIDungeonInterior,dungeonInteriorSeed,type ActIDungeonId} from './actIDungeonEntrances';
import {buildCryptWorld,CRYPT_RUNTIME_BOSS_POSITIONS} from './dungeonRuntime';
import type {WorldLayout} from './generator';
import {validateProceduralDungeon,type ProceduralDungeonResult} from './proceduralDungeon';
import {ACTOR_RADIUS,createZoneNavigation,type ZoneBounds} from './navigation';
import {createCryptPack,type EnemyUnit} from '../enemies/enemies';
import {validatedPopulationUnits} from './populationSnapshot';
import {createOptionalDungeonPack,optionalDungeonBossAction,canResolveOptionalDungeonBossAction} from '../enemies/optionalDungeonEncounters';
import type {WildernessRuntimeWorld} from './wildernessRuntime';

export interface DungeonPopulationPlan {
  readonly worldSeed:number;
  readonly interiorSeed:number;
  readonly dungeonId:ActIDungeonId;
  readonly layout:WorldLayout;
  readonly bounds:ZoneBounds;
  /** Compatibility IDs and roles are retained for existing reward/boss rules.
   * These are spatial encounter groups, not spawning waves. */
  readonly guards:readonly EnemyUnit[];
  readonly bossGroup:readonly EnemyUnit[];
}

export function planDungeonPopulation(seed:number,id:ActIDungeonId,level:number):DungeonPopulationPlan{
  const interiorSeed=dungeonInteriorSeed(seed,id);
  if(!Number.isSafeInteger(level)||level<1||level>100)throw new RangeError('Invalid dungeon population level');
  const crypt=id==='crypt'?buildCryptWorld(seed):null;
  const interior=crypt?.dungeon??buildActIDungeonInterior(seed,id);
  return populationOnInterior(seed,id,level,interior,crypt?.layout);
}

/** Candidate-only entry point: use the supplied geometry, never regenerate
 * a legacy interior or accept a mismatched semantic seed/profile. */
export function planCandidateDungeonPopulation(seed:number,id:ActIDungeonId,level:number,
  interior:ProceduralDungeonResult):DungeonPopulationPlan{
  const interiorSeed=dungeonInteriorSeed(seed,id);
  if(!Number.isSafeInteger(level)||level<1||level>100)throw new RangeError('Invalid dungeon population level');
  if(interior.seed!==interiorSeed||(interior.profile??'crypt')!==id||!validateProceduralDungeon(interior).valid)
    throw new RangeError('Invalid candidate dungeon population geometry');
  return populationOnInterior(seed,id,level,interior);
}

function populationOnInterior(seed:number,id:ActIDungeonId,level:number,
  interior:ProceduralDungeonResult,cryptLayout?:WorldLayout):DungeonPopulationPlan{
  const interiorSeed=dungeonInteriorSeed(seed,id),navigation=createZoneNavigation(interior);
  const combat=interior.encounterSpawns.find(s=>s.kind==='combat');
  const elite=interior.encounterSpawns.find(s=>s.kind==='elite');
  const event=interior.rooms.find(r=>r.type==='event');
  if(!combat||!elite||!event)throw new RangeError('Incomplete dungeon encounter geometry');
  const layout:WorldLayout=cryptLayout??{
    seed,camp:{...interior.playerSpawn},obstacles:interior.obstacles.map(o=>({...o})),
    encounterPositions:[combat.position,elite.position,event.center].map(p=>({...p}))
  };
  // The story boss still uses the existing Hollow King arena contract.
  const bossPositions=(id==='crypt'?CRYPT_RUNTIME_BOSS_POSITIONS:
    [interior.bossSpawn,...interior.bossGuardSpawns]).map(p=>({...p}));
  if(layout.encounterPositions.length!==3||bossPositions.length!==3)throw new RangeError('Incomplete dungeon roster');
  const guards=id==='crypt'?createCryptPack(0,level,layout.encounterPositions)
    :createOptionalDungeonPack(id,0,level,layout.encounterPositions);
  const bossGroup=id==='crypt'?createCryptPack(1,level,bossPositions)
    :createOptionalDungeonPack(id,1,level,bossPositions);
  const units=[...guards,...bossGroup];
  if(new Set(units.map(u=>u.actor.id)).size!==units.length||units.some(u=>
    !navigation.canOccupy(u.actor,ACTOR_RADIUS,layout.obstacles)
    ||navigation.findPath(layout.camp,u.actor,ACTOR_RADIUS,layout.obstacles).length===0))
    throw new RangeError('Unsafe dungeon population');
  return {worldSeed:seed,interiorSeed,dungeonId:id,layout,bounds:navigation.bounds,guards,bossGroup};
}

/** One owner per world instance. Dungeon ID scopes existing actor IDs, so a
 * skeleton in one dungeon never aliases a skeleton in another. Returning
 * arrays contain the authoritative actors, not newly allocated copies.
 * The simulation will use spatial activation and explicit boss mechanics. */
export class ActIDungeonPopulation {
  private readonly rosters:ReadonlyMap<ActIDungeonId,DungeonPopulationPlan>;
  constructor(readonly seed:number,level:number,interiors?:WildernessRuntimeWorld['dungeonInteriors']){
    this.rosters=new Map(ACT_I_DUNGEON_IDS.map(id=>{
      const interior=interiors?.[id];
      return [id,interior?planCandidateDungeonPopulation(seed,id,level,interior):planDungeonPopulation(seed,id,level)];
    }));
  }
  units(id:ActIDungeonId):EnemyUnit[]{
    const plan=this.rosters.get(id);
    if(!plan)throw new RangeError('Unknown dungeon population');
    return [...plan.guards,...plan.bossGroup];
  }
  snapshot(id:ActIDungeonId):EnemyUnit[]{return structuredClone(this.units(id));}
  restore(id:ActIDungeonId,raw:unknown):boolean{
    const plan=this.rosters.get(id);
    if(!plan)return false;
    const live=this.units(id);
    const navigation=createZoneNavigation(plan.bounds);
    const next=validatedPopulationUnits(raw,live,plan.layout.obstacles,(u,ability)=>{
      const action=optionalDungeonBossAction(id==='crypt'?undefined:id,1,u.actor.id);
      if(!action||action.id!==ability)return false;
      if(u.intent?.abilityId!==ability)return true;
      return u.intent.pattern===action.attack&&u.intent.radius===action.areaRadius
        &&u.intent.total===action.windup&&canResolveOptionalDungeonBossAction(action,u.actor,u.intent,plan.layout.obstacles,navigation.movementSegmentClear);
    },navigation);
    if(!next)return false;
    for(const [i,u] of live.entries()){
      const v=next[i]!;
      Object.assign(u.actor,v.actor);
      u.intent=v.intent;u.cooldown=v.cooldown;u.effects=v.effects;
      delete u.summoned;
      if(v.elite)u.elite=v.elite;else delete u.elite;
      if(v.abilityCooldowns)u.abilityCooldowns=v.abilityCooldowns;else delete u.abilityCooldowns;
    }
    return true;
  }
  cleared(id:ActIDungeonId):boolean{return this.units(id).every(u=>!u.actor.alive);}
}
