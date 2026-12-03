// MIT — #208 WG6g: special encounter execution on the owning region.
// Compose one ordinary population session with separate named/event actors.
// No live GameSimulation install, persistent ledger, actual reward or player damage.
import type {Point} from '../core/types';
import {ENEMY_DEFINITIONS,type EnemyUnit,type EnemySnapshot} from '../enemies/enemies';
import type {EnemyBehaviorActor} from '../enemies/behaviorPlanner';
import {createMiniBossState,getMiniBossDefinition,stepMiniBoss,planMiniBossDefeat,
  validateMiniBossState,type MiniBossId,type MiniBossState,type MiniBossActionPlan,
  type MiniBossRewardProposal} from '../enemies/miniBossRules';
import type {ActIRegionSiteCandidate} from './actIRegionSites';
import type {ActIRegionManifest} from './actIRegionManifest';
import type {RegionTradeRoadPlan} from './regionTradeRoads';
import type {ContextPoiPlan} from './regionContextPois';
import type {RegionFieldObjectPlan} from './regionFieldObjects';
import type {RegionWorldEventPlan,RegionWorldEvent} from './regionWorldEvents';
import {createRegionPopulationSession,RegionPopulationSession,type RegionPopulationSessionResult,
  type RegionPopulationPolicy,type RegionPopulationStep,type RegionPopulationSnapshot} from './regionPopulationSession';
import {validatedPopulationUnits} from './populationSnapshot';
import type {PopulationActivation} from './populationLifecycle';
import {stepRegionPopulationMember,REGION_COMBAT_MAX_DELTA,type RegionCombatExecution,
  type RegionMemberCombatResult} from './regionPopulationCombat';
import {advanceRegionBolt,resolveRegionMemberAttack,type RegionAttackResolution,type RegionBolt,
  type RegionBoltAdvance} from './regionMemberImpacts';
import {worldEventReward,projectWorldEventCandidate,type WorldEventId,type WorldEventReward,
  type WorldEventStatus} from './worldEvents';
import {ACTOR_RADIUS,createZoneNavigation,type Obstacle,type ZoneBounds} from './navigation';
import type {RegionReservedFootprint} from './regionSiteReservations';

interface Arena {
  readonly center:Readonly<Point>;readonly footprint:RegionReservedFootprint;readonly radius:number;
}
interface BossRecord {
  readonly actor:EnemySnapshot;readonly arena:Arena;state:MiniBossState;
  readonly summonPoints:Readonly<Point>[];
}
interface EventRecord {
  readonly plan:RegionWorldEvent;readonly arena:Arena;
  status:WorldEventStatus;units:EnemyUnit[];
}
export interface RegionBossView {
  readonly actor:EnemySnapshot;readonly arena:Arena;
  /** Inspection coordinates in the actual region, not raw planner state. */
  readonly state:MiniBossState;
}
export interface RegionEventView {
  readonly id:WorldEventId;readonly status:WorldEventStatus;readonly enemies:EnemyUnit[];
}
export interface RegionEncounterSnapshot {
  version:1;
  /** Exact owning catalogue, level and arena geometry, not a terrain hash. */
  specialKey:string;
  population:RegionPopulationSnapshot;
  bosses:{actor:EnemySnapshot;state:MiniBossState;summonPoints:Point[]}[];
  events:{id:WorldEventId;status:WorldEventStatus;enemies:EnemyUnit[]}[];
  /** Unfinished event ownership, not viewport/local activation. */
  activeEventId:WorldEventId|null;
}
export interface RegionBossStep {
  readonly status:'stepped';readonly actions:readonly MiniBossActionPlan[];
  /** A shape/LOS/arena witness for the current target, not applied damage. */
  readonly eligibleImpactIds:readonly string[];
  /** Checked requests only, not created actors; integrator owns summons. */
  readonly summonProposals:readonly {id:string;point:Readonly<Point>;enemyType:'spider'}[];
  readonly suppressedActions:number;
}
type Ignored={readonly status:'ignored';readonly reason:'unknown'|'inactive'|'dead'|'invalid-damage'|'invalid-state'};
type Damaged={readonly status:'damaged';readonly applied:number};
export type RegionBossDamage=Ignored|Damaged|
  {readonly status:'defeated';readonly applied:number;readonly reward:MiniBossRewardProposal};
export type RegionEventDamage=Ignored|Damaged|
  ({readonly status:'defeated';readonly applied:number;readonly actorId:string;readonly eventId:WorldEventId}&
    ({readonly completed:false}|{readonly completed:true;readonly reward:WorldEventReward;readonly rewardItemId:string}));
export type RegionEncounterSessionResult=
  | Extract<RegionPopulationSessionResult,{status:'rejected'}>
  | {readonly status:'rejected';readonly reason:'invalid-special-arena'}
  | {readonly status:'ready';readonly population:RegionPopulationSession;readonly encounters:RegionEncounterSession};
/** Candidate-only orchestration; null target means sanctuary, death or no combat. */
export interface RegionEncounterFrameInput {
  readonly activation:PopulationActivation;
  readonly target:EnemyBehaviorActor|null;
  readonly morrowQuestActive:boolean;
  readonly deltaSeconds:number;
}
interface ActiveRegionBolt {
  readonly id:number;
  readonly bolt:RegionBolt;
}
type EndedRegionBolt=Readonly<Omit<Extract<RegionBoltAdvance,{status:'ended'}>,'status'>&{id:number}>;
export interface RegionEncounterFrame {
  readonly activation:ReturnType<RegionPopulationSession['refresh']>;
  readonly activeEventId:WorldEventId|null;
  readonly eventLocal:boolean;
  readonly ordinary:readonly {readonly id:string;readonly result:RegionMemberCombatResult}[];
  readonly bosses:readonly {readonly id:MiniBossId;readonly result:ReturnType<RegionEncounterSession['stepBoss']>}[];
  readonly events:readonly {readonly id:string;readonly result:RegionMemberCombatResult}[];
  /** Canonical member attack witnesses before any player effects. */
  readonly memberAttacks:readonly RegionAttackResolution[];
  readonly bolts:{
    readonly active:readonly ActiveRegionBolt[];
    readonly ended:readonly EndedRegionBolt[];
  };
}
const FRAME=Object.freeze({x:1100,y:700});
const plain=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)&&
  (Object.getPrototypeOf(v)===Object.prototype||Object.getPrototypeOf(v)===null);
const keys=(v:unknown,names:readonly string[]):v is Record<string,unknown>=>plain(v)&&
  Object.keys(v).length===names.length&&!Object.getOwnPropertySymbols(v).length&&names.every(k=>Object.hasOwn(v,k));
const pointRecord=(p:unknown):p is Point=>keys(p,['x','y'])&&typeof p.x==='number'&&typeof p.y==='number'&&
  Number.isFinite(p.x)&&Number.isFinite(p.y);
const equalPoint=(a:Readonly<Point>,b:Readonly<Point>)=>a.x===b.x&&a.y===b.y;
const copy=(p:Readonly<Point>)=>Object.freeze({x:p.x,y:p.y});
const dist=(a:Readonly<Point>,b:Readonly<Point>)=>Math.hypot(a.x-b.x,a.y-b.y);
const finite=(p:Readonly<Point>)=>!!p&&Number.isFinite(p.x)&&Number.isFinite(p.y);
const inside=(a:Arena,p:Readonly<Point>)=>finite(p)&&dist(a.center,p)<=a.radius+1e-8&&
  p.x-ACTOR_RADIUS>=a.footprint.x&&p.x+ACTOR_RADIUS<=a.footprint.x+a.footprint.width&&
  p.y-ACTOR_RADIUS>=a.footprint.y&&p.y+ACTOR_RADIUS<=a.footprint.y+a.footprint.height;
const local=(a:Arena,p:Readonly<Point>):Point=>({x:FRAME.x+p.x-a.center.x,y:FRAME.y+p.y-a.center.y});
const world=(a:Arena,p:Readonly<Point>):Point=>({x:a.center.x+p.x-FRAME.x,y:a.center.y+p.y-FRAME.y});
const ignored=(reason:Ignored['reason']):Ignored=>({status:'ignored',reason});
function validTarget(a:EnemyBehaviorActor|null):boolean{
  return a===null||!!a&&typeof a.id==='string'&&a.id.length>0&&finite(a)&&
    Number.isFinite(a.health)&&Number.isFinite(a.maxHealth)&&a.maxHealth>0&&
    a.health>=0&&a.health<=a.maxHealth&&a.alive===(a.health>0);
}
function arena(center:Readonly<Point>,f:RegionReservedFootprint):Arena{
  const radius=Math.min(center.x-f.x,f.x+f.width-center.x,center.y-f.y,f.y+f.height-center.y)-ACTOR_RADIUS;
  return Object.freeze({center:copy(center),footprint:Object.freeze({...f}),radius});
}
function unitAt(id:string,type:EnemyUnit['actor']['type'],p:Readonly<Point>,level:number,hp:number,cooldown:number):EnemyUnit{
  return {actor:{id,type,level,x:p.x,y:p.y,health:hp,maxHealth:hp,alive:true},
    intent:null,cooldown,effects:[],abilityCooldowns:{}};
}
function validDelta(dt:number):void{
  if(!Number.isFinite(dt)||dt<=0||dt>REGION_COMBAT_MAX_DELTA)throw new RangeError('Invalid regional encounter step');
}

/** One candidate special encounter authority, created along with the
 * ordinary session. No ordinary IDs/actors are copied or re-created.
 * A local translation preserves all original mini-boss distances and
 * ability definitions despite their legacy 2200x1400 validation bounds.
 * The actual certified arena remains the stricter execution boundary. */
export class RegionEncounterSession {
  private readonly nav:ReturnType<typeof createZoneNavigation>;
  private readonly specialKey:string;
  private readonly activeBosses=new Set<MiniBossId>();
  private readonly defeatedBosses=new Set<MiniBossId>();
  private readonly completedEvents=new Set<WorldEventId>();
  private activeEvent:WorldEventId|null=null;
  private eventLocal=false;
  private target:EnemyBehaviorActor|null=null;
  private activeBolts:readonly ActiveRegionBolt[]=[];
  private nextBoltId=1;
  private constructor(private readonly population:RegionPopulationSession,private readonly level:number,
    bounds:ZoneBounds,private readonly obstacles:readonly Obstacle[],
    private readonly bosses:Map<MiniBossId,BossRecord>,private readonly events:Map<WorldEventId,EventRecord>){
    this.nav=createZoneNavigation(bounds,obstacles);
    // Canonical static binding, independent of caller order and live state.
    const geometry=(a:Arena)=>[a.center.x,a.center.y,a.footprint.x,a.footprint.y,
      a.footprint.width,a.footprint.height,a.radius];
    this.specialKey=JSON.stringify([1,level,bounds.width,bounds.height,population.plan.seed,population.plan.terrainSeed,
      [...bosses.values()].sort((a,b)=>a.actor.id.localeCompare(b.actor.id)).map(b=>
        [b.actor.id,b.actor.type,b.actor.maxHealth,geometry(b.arena)]),
      [...events.values()].sort((a,b)=>a.plan.event.id.localeCompare(b.plan.event.id)).map(e=>
        [e.plan.event.id,e.plan.event.kind,e.plan.event.region,e.plan.event.triggerRadius,geometry(e.arena),
          e.plan.event.enemySpawns.map(m=>[m.id,m.type,m.position.x,m.position.y])])]);
  }
  static create(c:ActIRegionSiteCandidate,roads:RegionTradeRoadPlan,context:ContextPoiPlan,
    field:RegionFieldObjectPlan,events:RegionWorldEventPlan,level:number,sessionId:string):RegionEncounterSessionResult{
    const p=createRegionPopulationSession(c,roads,context,field,events,level,sessionId);
    if(p.status!=='ready')return p;
    if(c.status!=='accepted'||events.status!=='planned')return {status:'rejected',reason:'invalid-special-arena'};
    return this.compose(c,events,level,p.session);
  }

  static fromManifest(manifest:Extract<ActIRegionManifest,{status:'planned'}>,sessionId:string):RegionEncounterSessionResult{
    const p=RegionPopulationSession.fromManifest(manifest,sessionId);
    if(p.status!=='ready')return p;
    return this.compose(manifest.sites,manifest.events,manifest.level,p.session);
  }

  private static compose(c:Extract<ActIRegionSiteCandidate,{status:'accepted'}>,
    events:Extract<RegionWorldEventPlan,{status:'planned'}>,level:number,
    population:RegionPopulationSession):RegionEncounterSessionResult{
    const obstacles=Object.freeze([...c.terrain.surface.barriers,
      ...c.sitePlan.sites.flatMap(s=>s.settlementPads?.buildings.map(b=>b.obstacle)??[])].map(o=>Object.freeze({...o}))),
      nav=createZoneNavigation(c.bounds,obstacles),bosses=new Map<MiniBossId,BossRecord>(),
      eventRecords=new Map<WorldEventId,EventRecord>(),ids=new Set(population.allUnits().map(u=>u.actor.id));
    const validArena=(a:Arena)=>Number.isFinite(a.radius)&&a.radius>0&&a.radius<=500&&
      a.footprint.width>0&&a.footprint.height>0&&
      nav.canOccupy(a.center,a.radius+ACTOR_RADIUS)&&inside(a,a.center);
    const morrow=population.plan.morrow,grave=c.sitePlan.sites.find(s=>s.id===morrow.sourceId)!;
    for(const b of [{id:morrow.id,type:morrow.type,spawn:morrow.spawn,footprint:grave.footprint},...population.plan.bosses]){
      const def=getMiniBossDefinition(b.id),state=createMiniBossState(b.id,b.id),a=arena(b.spawn,b.footprint);
      if(!def||!state||def.enemyType!==b.type||ids.has(b.id)||!validArena(a))
        return {status:'rejected',reason:'invalid-special-arena'};
      const hp=Math.round(def.baseHealth+Math.max(0,level-1)*24);
      bosses.set(b.id,{actor:unitAt(b.id,b.type,b.spawn,level,hp,.9).actor,arena:a,state,summonPoints:[]});
      ids.add(b.id);
    }
    for(const item of events.events){
      const e=item.event,a=arena(e.position,item.site.footprint);
      if(eventRecords.has(e.id)||!validArena(a)||e.triggerRadius>a.radius||
        !worldEventReward(e.kind,level)||e.enemySpawns.length!==2)return {status:'rejected',reason:'invalid-special-arena'};
      let expected:ReturnType<typeof projectWorldEventCandidate>;
      try{expected=projectWorldEventCandidate(c.worldSeed,e.id,e.region,e.position,e.enemySpawns.map(m=>m.position));}
      catch(e){if(e instanceof RangeError)return {status:'rejected',reason:'invalid-special-arena'};throw e;}
      if(e.kind!==expected.kind||e.triggerRadius!==expected.triggerRadius||e.enemySpawns.some((m,i)=>
        ids.has(m.id)||m.id!==expected.enemySpawns[i]!.id||m.type!==expected.enemySpawns[i]!.type||
        !inside(a,m.position)||!nav.canOccupy(m.position,ACTOR_RADIUS)||
        !nav.movementSegmentClear(a.center,m.position,obstacles,ACTOR_RADIUS)))
        return {status:'rejected',reason:'invalid-special-arena'};
      e.enemySpawns.forEach(m=>ids.add(m.id));
      // Capture detached geometry so later caller edits cannot change an active event.
      eventRecords.set(e.id,{plan:structuredClone(item),arena:a,status:'available',units:[]});
    }
    return Object.freeze({status:'ready',population,encounters:new RegionEncounterSession(
      population,level,c.bounds,obstacles,bosses,eventRecords)});
  }
  bossIds():MiniBossId[]{return [...this.bosses.keys()];}
  completedBossIds():MiniBossId[]{return [...this.defeatedBosses].sort();}
  completedEventIds():WorldEventId[]{return [...this.completedEvents].sort();}
  bossView(id:string):RegionBossView|undefined{
    const b=this.bosses.get(id as MiniBossId);
    return b?structuredClone({actor:b.actor,arena:b.arena,state:{...b.state,
      lockedPoint:b.state.lockedPoint?world(b.arena,b.state.lockedPoint):null}}):undefined;
  }
  eventView(id:WorldEventId):RegionEventView|undefined{
    const e=this.events.get(id);
    return e?{id,status:e.status,enemies:structuredClone(e.units)}:undefined;
  }
  private clear(a:Readonly<Point>,b:Readonly<Point>):boolean{
    return this.nav.movementSegmentClear(a,b,this.obstacles,ACTOR_RADIUS);
  }
  private allowed(a:Arena,p:Readonly<Point>):boolean{
    return inside(a,p)&&this.nav.canOccupy(p,ACTOR_RADIUS)&&this.clear(a.center,p);
  }
  /** One local event at a time; an unfinished event keeps its ownership
   * while the hero is away. Morrow requires the existing quest's active
   * flag from the coordinator. No inferred quest advancement. */
  refresh(hero:EnemyBehaviorActor|null,morrowQuestActive:boolean):{
    readonly activeBossIds:readonly MiniBossId[];readonly activeEventId:WorldEventId|null;readonly eventLocal:boolean
  }{
    if(!validTarget(hero)||typeof morrowQuestActive!=='boolean')throw new RangeError('Invalid encounter activation');
    this.target=hero?.alive&&this.nav.canOccupy(hero,ACTOR_RADIUS)?{...hero}:null;
    this.activeBosses.clear();
    for(const [id,b] of this.bosses){
      if(b.actor.alive&&this.target&&this.allowed(b.arena,this.target)&&this.clear(b.actor,this.target)&&
        (id!=='morrow_gravebound'||morrowQuestActive)){this.activeBosses.add(id);continue;}
      // Match the canonical loss-of-target cancellation; do not tick a
      // remote actor, consume an intro, or drop a phase-transition cue.
      if(b.state.stage==='windup'){
        const next:MiniBossState=Object.freeze({...b.state,stage:'ready',remainingSeconds:0,activeAbilityId:null,lockedPoint:null});
        if(!validateMiniBossState(next))throw new Error('Invalid boss cancellation');
        b.state=next;
      }
    }
    if(this.activeEvent===null&&this.target){
      for(const [id,e] of this.events){
        if(e.status!=='available'||dist(e.arena.center,this.target)>e.plan.event.triggerRadius||!this.allowed(e.arena,this.target))continue;
        e.units=e.plan.event.enemySpawns.map((m,i)=>unitAt(m.id,m.type,m.position,this.level,
          ENEMY_DEFINITIONS[m.type].health+Math.max(0,this.level-1)*12,.35+i*.3));
        e.status='active';this.activeEvent=id;break;
      }
    }
    const e=this.activeEvent?this.events.get(this.activeEvent):undefined;
    this.eventLocal=!!e&&!!this.target&&this.allowed(e.arena,this.target);
    if(e&&!this.eventLocal)for(const u of e.units)u.intent=null;
    return Object.freeze({activeBossIds:Object.freeze([...this.activeBosses].sort()),activeEventId:this.activeEvent,eventLocal:this.eventLocal});
  }
  /** Advance the owning encounter authorities exactly once per bounded frame.
   * Validate before activation, which changes residency and can materialize an
   * event. Sort IDs explicitly so the tactical ordering does not depend on
   * insertion order. Results are proposals, not applied effects or rewards.
   * An inactive named/event encounter does not tick remotely. */
  stepFrame(input:RegionEncounterFrameInput):RegionEncounterFrame{
    if(!input||!input.activation)throw new RangeError('Invalid regional encounter frame');
    validDelta(input.deltaSeconds);
    const a=input.activation,p=a.player,b=a.visible,t=input.target;
    if(!finite(p)||!b||![b.minX,b.minY,b.maxX,b.maxY].every(Number.isFinite)||
      b.minX>b.maxX||b.minY>b.maxY||
      (a.pinnedMemberIds!==undefined&&(!Array.isArray(a.pinnedMemberIds)||
        a.pinnedMemberIds.some(id=>typeof id!=='string')))||
      !validTarget(t)||typeof input.morrowQuestActive!=='boolean'||
      (t!==null&&!equalPoint(p,t)))throw new RangeError('Invalid regional encounter frame');
    // Keep ordinary and special target eligibility identical. A caller may
    // explicitly suppress combat by passing null even inside a valid arena.
    const target=t?.alive&&this.nav.canOccupy(t,ACTOR_RADIUS)?{...t}:null;
    const activation=this.population.refresh(a),special=this.refresh(target,input.morrowQuestActive);
    const ordinaryIds=this.population.activeUnits().filter(u=>u.actor.alive).map(u=>u.actor.id).sort();
    const eventIds=special.eventLocal&&special.activeEventId!==null?
      (this.events.get(special.activeEventId)?.units??[]).filter(u=>u.actor.alive).map(u=>u.actor.id).sort():[];
    const ordinary=ordinaryIds.map(id=>Object.freeze({id,result:stepRegionPopulationMember(
      this.population,id,target,input.deltaSeconds)}));
    const bosses=[...special.activeBossIds].sort().map(id=>Object.freeze({id,result:this.stepBoss(id,input.deltaSeconds)}));
    const events=eventIds.map(id=>Object.freeze({id,result:this.stepEventMember(id,input.deltaSeconds)}));
    const memberAttacks:RegionAttackResolution[]=[];
    for(const row of ordinary)if(row.result.status==='attack-ready')
      memberAttacks.push(resolveRegionMemberAttack(this.population,row.result,target,this.level));
    const eventGate=this.eventExecution();
    for(const row of events)if(row.result.status==='attack-ready')
      memberAttacks.push(resolveRegionMemberAttack(eventGate,row.result,target,this.level));
    return Object.freeze({activation,activeEventId:special.activeEventId,eventLocal:special.eventLocal,
      ordinary:Object.freeze(ordinary),bosses:Object.freeze(bosses),events:Object.freeze(events),
      memberAttacks:Object.freeze(memberAttacks),bolts:this.stepBolts(memberAttacks,target,input.deltaSeconds)});
  }
  private stepBolts(attacks:readonly RegionAttackResolution[],target:EnemyBehaviorActor|null,
    dt:number):RegionEncounterFrame['bolts']{
    const active:ActiveRegionBolt[]=[],ended:EndedRegionBolt[]=[];
    for(const {id,bolt} of this.activeBolts){
      const step=advanceRegionBolt(bolt,target,dt,(from,to,radius)=>
        this.nav.movementSegmentClear(from,to,this.obstacles,radius));
      if(step.status==='flight')active.push(Object.freeze({id,bolt:step.bolt}));
      else ended.push(Object.freeze({id,reason:step.reason,hit:step.hit}));
    }
    // A launch completes at this frame boundary. Only existing bolts consume dt.
    for(const attack of attacks)if(attack.status==='bolt')
      active.push(Object.freeze({id:this.nextBoltId++,bolt:attack.bolt}));
    this.activeBolts=Object.freeze(active);
    return Object.freeze({active:this.activeBolts,ended:Object.freeze(ended)});
  }
  private bossInput(b:BossRecord,dt:number,health=b.actor.health){
    return {deltaSeconds:dt,health,maxHealth:b.actor.maxHealth,alive:health>0,
      position:local(b.arena,b.actor),target:this.target&&this.allowed(b.arena,this.target)&&this.clear(b.actor,this.target)?
        {...local(b.arena,this.target),id:'hero',alive:true}:null,
      // The old planner has a minimum radius of 80; the execution gate
      // never uses that padding to extend the actual Morrow arena.
      arena:{center:{...FRAME},radius:Math.max(80,b.arena.radius)}};
  }
  private hitEligible(b:BossRecord,a:Extract<MiniBossActionPlan,{kind:'telegraph'|'impact'}>,origin:Readonly<Point>):boolean{
    const t=this.target;
    if(!t||!this.allowed(b.arena,t)||!this.clear(origin,t))return false;
    if(a.shape==='circle')return dist(t,a.point)<=a.radius;
    const dx=a.point.x-origin.x,dy=a.point.y-origin.y,len=Math.hypot(dx,dy);
    if(len<1||dist(origin,t)>a.range)return false;
    const px=t.x-origin.x,py=t.y-origin.y,along=(px*dx+py*dy)/len,side=Math.abs(px*dy-py*dx)/len;
    return along>=0&&along<=a.range&&side<=(a.shape==='line'?a.radius:Math.max(18,along*.58));
  }
  /** Execute bounded movement only. Every point-bearing action is mapped
   * to actual world coordinates and checked against the real arena.
   * Existing shape/range/time descriptors are preserved; their harmful
   * effect must still be clipped to the certified arena by the coordinator. */
  stepBoss(id:string,dt:number):RegionBossStep|{readonly status:'unknown'|'inactive'|'dead'|'invalid-state'}{
    validDelta(dt);
    const b=this.bosses.get(id as MiniBossId);
    if(!b)return {status:'unknown'};
    if(!b.actor.alive)return {status:'dead'};
    if(!this.activeBosses.has(b.state.bossId))return {status:'inactive'};
    if(!this.allowed(b.arena,b.actor))return {status:'invalid-state'};
    const next=stepMiniBoss(b.state,this.bossInput(b,dt));
    if(!next)return {status:'invalid-state'};
    b.state=next.state;
    const actions:MiniBossActionPlan[]=[],eligibleImpactIds:string[]=[],
      summonProposals:{id:string;point:Readonly<Point>;enemyType:'spider'}[]=[];
    let suppressedActions=0;
    for(const raw of next.actions){
      const a:MiniBossActionPlan='point' in raw?{...raw,point:copy(world(b.arena,raw.point))}:raw;
      if('point' in a&&(!this.allowed(b.arena,a.point)||!this.clear(b.actor,a.point))){suppressedActions++;continue;}
      if(a.kind==='move'){
        const length=dist(b.actor,a.point),ratio=length?Math.min(1,ENEMY_DEFINITIONS[b.actor.type].speed*dt/length):0,
          q={x:b.actor.x+(a.point.x-b.actor.x)*ratio,y:b.actor.y+(a.point.y-b.actor.y)*ratio};
        if(!this.allowed(b.arena,q)||!this.clear(b.actor,q)){suppressedActions++;continue;}
        b.actor.x=q.x;b.actor.y=q.y;
      }else if(a.kind==='impact'){
        const origin=copy(b.actor),hit=this.hitEligible(b,a,origin);
        if(a.effect==='charge'){
          if(!this.allowed(b.arena,a.point)||!this.clear(origin,a.point)){suppressedActions++;continue;}
          b.actor.x=a.point.x;b.actor.y=a.point.y;
        }
        if(hit&&(a.effect==='damage'||a.effect==='hazard'||a.effect==='control'||a.effect==='charge'))
          eligibleImpactIds.push(a.abilityId);
      }else if(a.kind==='summon'){
        // Reserve only distinct clear requests. No actual add lifecycle or
        // damage/reward authority until the coordinator consumes a request.
        if(dist(b.actor,a.point)<54||(this.target&&dist(this.target,a.point)<54)||
          b.summonPoints.some(p=>dist(p,a.point)<ACTOR_RADIUS*2)){
          suppressedActions++;continue;
        }
        b.summonPoints.push(copy(a.point));
        summonProposals.push(Object.freeze({id:b.actor.id+'-summon-'+b.state.summonsRequested,point:copy(a.point),enemyType:'spider'}));
      }
      actions.push(Object.freeze(a));
    }
    return Object.freeze({status:'stepped',actions:Object.freeze(actions),eligibleImpactIds:Object.freeze(eligibleImpactIds),
      summonProposals:Object.freeze(summonProposals),suppressedActions});
  }
  damageBoss(id:string,damage:number):RegionBossDamage{
    const b=this.bosses.get(id as MiniBossId);
    if(!b)return ignored('unknown');
    if(!Number.isFinite(damage)||damage<=0)return ignored('invalid-damage');
    if(!b.actor.alive)return ignored('dead');
    if(!this.activeBosses.has(b.state.bossId))return ignored('inactive');
    const applied=Math.min(damage,b.actor.health),remaining=b.actor.health-applied;
    if(remaining>0){b.actor.health=remaining;return {status:'damaged',applied};}
    const result=stepMiniBoss(b.state,this.bossInput(b,0,0)),
      reward=result&&planMiniBossDefeat(result.state,{processedOccurrenceIds:this.completedBossIds()});
    if(!reward?.proposal)return ignored('invalid-state');
    // Commit the death and occurrence before emitting the one reward proposal.
    b.actor.health=0;b.actor.alive=false;b.state=reward.state;
    this.defeatedBosses.add(b.state.bossId);this.activeBosses.delete(b.state.bossId);
    return Object.freeze({status:'defeated',applied,reward:reward.proposal});
  }
  /** One detached JSON-safe snapshot of the owning ordinary and special
   * combat records. Boss state retains the canonical planner's local frame;
   * actor and summon positions remain world coordinates. Activation, target,
   * transient cues and reward delivery are intentionally not serialized. */
  snapshot():RegionEncounterSnapshot{
    return structuredClone({version:1,specialKey:this.specialKey,population:this.population.snapshot(),
      bosses:[...this.bosses.values()].map(b=>({actor:b.actor,state:b.state,summonPoints:b.summonPoints})),
      events:[...this.events.values()].sort((a,b)=>a.plan.event.id.localeCompare(b.plan.event.id))
        .map(e=>({id:e.plan.event.id,status:e.status,enemies:e.units})),activeEventId:this.activeEvent});
  }
  /** Validate all special records before asking the existing ordinary
   * authority to restore. Only then commit prevalidated detached special
   * records, with no reward, spawn or cue side effects. Same-instance
   * monotonic facts cannot be rolled back: deaths, phase/intro/summon
   * consumption and event activation/completion. This is not a trusted
   * persistent transaction or anti-replay across independent sessions. */
  restore(raw:unknown):boolean{
    if(!keys(raw,['version','specialKey','population','bosses','events','activeEventId'])||
      raw.version!==1||raw.specialKey!==this.specialKey||
      !Array.isArray(raw.bosses)||raw.bosses.length!==this.bosses.size||
      !Array.isArray(raw.events)||raw.events.length!==this.events.size)return false;
    const nextBosses=new Map<MiniBossId,RegionEncounterSnapshot['bosses'][number]>(),
      nextEvents=new Map<WorldEventId,RegionEncounterSnapshot['events'][number]>();
    let owner:WorldEventId|null=null;
    try{
      for(const row of raw.bosses){
        if(!keys(row,['actor','state','summonPoints'])||
          !keys(row.actor,['id','type','level','x','y','health','maxHealth','alive'])||
          typeof row.actor.id!=='string'||!validateMiniBossState(row.state)||
          !Array.isArray(row.summonPoints))return false;
        const id=row.actor.id as MiniBossId,b=this.bosses.get(id),a=row.actor as unknown as EnemySnapshot,state=row.state;
        if(!b||nextBosses.has(id)||a.type!==b.actor.type||a.level!==this.level||a.maxHealth!==b.actor.maxHealth||
          !Number.isFinite(a.health)||a.health<0||a.health>a.maxHealth||a.alive!==(a.health>0)||
          !this.allowed(b.arena,a)||state.bossId!==id||state.occurrenceId!==id||
          (state.stage==='dead')===a.alive||state.deathPlanned!==!a.alive||
          (!b.actor.alive&&a.alive)||state.phase<b.state.phase||
          (b.state.introPlayed&&!state.introPlayed)||state.summonsRequested<b.state.summonsRequested||
          (state.lockedPoint!==null&&(!this.allowed(b.arena,world(b.arena,state.lockedPoint))||
            !this.clear(a,world(b.arena,state.lockedPoint)))))return false;
        const points:Point[]=[];
        if(row.summonPoints.length>state.summonsRequested||row.summonPoints.length<b.summonPoints.length)
          return false;
        for(const [i,p] of row.summonPoints.entries()){
          if(!pointRecord(p)||!this.allowed(b.arena,p)||points.some(q=>dist(p,q)<ACTOR_RADIUS*2)||
            (i<b.summonPoints.length&&!equalPoint(p,b.summonPoints[i]!)))return false;
          points.push({...p});
        }
        nextBosses.set(id,{actor:{...a},state:structuredClone(state),summonPoints:points});
      }
      for(const row of raw.events){
        if(!keys(row,['id','status','enemies'])||typeof row.id!=='string'||
          (row.status!=='available'&&row.status!=='active'&&row.status!=='completed'))return false;
        const id=row.id as WorldEventId,e=this.events.get(id),status=row.status;
        if(!e||nextEvents.has(id)||(e.status==='completed'&&status!=='completed')||
          (e.status==='active'&&status==='available'))return false;
        if(status==='available'){
          if(!Array.isArray(row.enemies)||row.enemies.length)return false;
          nextEvents.set(id,{id,status,enemies:[]});continue;
        }
        const canonical=e.plan.event.enemySpawns.map((m,i)=>unitAt(m.id,m.type,m.position,this.level,
          ENEMY_DEFINITIONS[m.type].health+Math.max(0,this.level-1)*12,.35+i*.3)),
          units=validatedPopulationUnits(row.enemies,canonical,this.obstacles,undefined,this.nav);
        if(!units||units.some((u,i)=>{
          const a=u.actor,old=e.units.find(x=>x.actor.id===a.id);
          return a.level!==this.level||a.maxHealth!==canonical[i]!.actor.maxHealth||u.elite!==undefined||
            !this.allowed(e.arena,a)||(old!==undefined&&!old.actor.alive&&a.alive)||
            (u.intent!==null&&(!a.alive||!this.allowed(e.arena,u.intent)||!this.clear(a,u.intent)));
        })||(status==='completed'&&units.some(u=>u.actor.alive))||
          (status==='active'&&!units.some(u=>u.actor.alive)))return false;
        if(status==='active'){if(owner!==null)return false;owner=id;}
        nextEvents.set(id,{id,status,enemies:units});
      }
      if(owner!==raw.activeEventId)return false;
      // The ordinary schema validates IDs, geometry, cooldowns and deaths;
      // bind its immutable scaling too. No foreign level/max HP can enter
      // via the ordinary part of an otherwise valid composite snapshot.
      if(!keys(raw.population,['seed','terrainSeed','sessionId','rosterKey','enemies'])||
        !Array.isArray(raw.population.enemies))return false;
      const canonical=new Map(this.population.allUnits().map(u=>[u.actor.id,u.actor]));
      if(raw.population.enemies.length!==canonical.size||raw.population.enemies.some(u=>{
        if(!plain(u)||!plain(u.actor)||typeof u.actor.id!=='string')return true;
        const a=canonical.get(u.actor.id);
        return !a||u.actor.level!==this.level||u.actor.maxHealth!==a.maxHealth;
      }))return false;
      if(!this.population.restore(raw.population))return false;
    }catch{
      // All shape/clone validation precedes special mutation; the existing
      // ordinary restore likewise validates before its in-place commit.
      return false;
    }
    this.defeatedBosses.clear();this.completedEvents.clear();
    for(const [id,b] of this.bosses){
      const next=nextBosses.get(id)!;
      Object.assign(b.actor,next.actor);b.state=next.state;
      b.summonPoints.splice(0,b.summonPoints.length,...next.summonPoints.map(copy));
      if(!b.actor.alive)this.defeatedBosses.add(id);
    }
    for(const [id,e] of this.events){
      const next=nextEvents.get(id)!;
      e.status=next.status;e.units=next.enemies;
      if(e.status==='completed')this.completedEvents.add(id);
    }
    this.activeEvent=owner;this.activeBosses.clear();this.eventLocal=false;this.target=null;
    // In-flight bolts are transient. Keep IDs monotonic for this session.
    this.activeBolts=[];
    return true;
  }
  private eventMember(id:string):{record:EventRecord;unit:EnemyUnit;policy:RegionPopulationPolicy}|undefined{
    const record=this.activeEvent?this.events.get(this.activeEvent):undefined,
      unit=record?.units.find(u=>u.actor.id===id),spawn=record?.plan.event.enemySpawns.find(m=>m.id===id);
    return record&&unit&&spawn?{record,unit,policy:{groupId:record.plan.event.id,anchor:record.arena.center,
      footprint:record.arena.footprint,territoryRadius:record.arena.radius,origin:spawn.position}}:undefined;
  }
  private eventExecution():RegionCombatExecution{
    return {
      policyFor:id=>this.eventMember(id)?.policy,
      activeUnits:()=>this.eventLocal&&this.activeEvent?this.events.get(this.activeEvent)!.units:[],
      canEngage:(id,target)=>{
        const m=this.eventMember(id);
        return !!m&&this.eventLocal&&m.unit.actor.alive&&this.allowed(m.record.arena,m.unit.actor)&&
          this.allowed(m.record.arena,target)&&this.clear(m.unit.actor,target);
      },
      tryStep:(id,goal,maxDistance):RegionPopulationStep=>{
        const m=this.eventMember(id);
        if(!m)return 'unknown-member';
        if(!finite(goal)||!Number.isFinite(maxDistance)||maxDistance<=0)return 'invalid-input';
        if(!m.unit.actor.alive)return 'dead';
        if(!this.eventLocal)return 'inactive';
        const p=m.unit.actor,a=m.record.arena;
        if(!inside(a,p)||!inside(a,goal))return 'outside-territory';
        const len=dist(p,goal);
        if(!len)return 'unchanged';
        const ratio=Math.min(1,maxDistance/len),q=ratio===1?goal:{x:p.x+(goal.x-p.x)*ratio,y:p.y+(goal.y-p.y)*ratio};
        if(!this.allowed(a,q)||!this.clear(p,q))return 'blocked';
        p.x=q.x;p.y=q.y;return 'moved';
      }
    };
  }
  stepEventMember(id:string,dt:number):RegionMemberCombatResult{
    return stepRegionPopulationMember(this.eventExecution(),id,this.eventLocal?this.target:null,dt);
  }
  damageEventMember(id:string,damage:number):RegionEventDamage{
    const m=this.eventMember(id);
    if(!m)return ignored('unknown');
    if(!Number.isFinite(damage)||damage<=0)return ignored('invalid-damage');
    if(!m.unit.actor.alive)return ignored('dead');
    if(!this.eventLocal)return ignored('inactive');
    const u=m.unit,applied=Math.min(damage,u.actor.health);
    u.actor.health-=applied;
    if(u.actor.health>0)return {status:'damaged',applied};
    u.actor.health=0;u.actor.alive=false;u.intent=null;u.effects=[];
    const e=m.record,eventId=e.plan.event.id;
    if(e.units.some(a=>a.actor.alive))return {status:'defeated',actorId:id,eventId,applied,completed:false};
    const reward=worldEventReward(e.plan.event.kind,this.level)!;
    e.status='completed';this.completedEvents.add(eventId);this.activeEvent=null;this.eventLocal=false;
    return Object.freeze({status:'defeated',actorId:id,eventId,applied,completed:true,reward,
      rewardItemId:'world-event-'+this.population.plan.seed+'-'+eventId.replaceAll('.','_')+'-reward'});
  }
}
export function createRegionEncounterSession(c:ActIRegionSiteCandidate,roads:RegionTradeRoadPlan,
  context:ContextPoiPlan,field:RegionFieldObjectPlan,events:RegionWorldEventPlan,
  level:number,sessionId:string):RegionEncounterSessionResult{
  return RegionEncounterSession.create(c,roads,context,field,events,level,sessionId);
}
