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
import type {RegionTradeRoadPlan} from './regionTradeRoads';
import type {ContextPoiPlan} from './regionContextPois';
import type {RegionFieldObjectPlan} from './regionFieldObjects';
import type {RegionWorldEventPlan,RegionWorldEvent} from './regionWorldEvents';
import {createRegionPopulationSession,type RegionPopulationSession,type RegionPopulationSessionResult,
  type RegionPopulationPolicy,type RegionPopulationStep} from './regionPopulationSession';
import {stepRegionPopulationMember,REGION_COMBAT_MAX_DELTA,type RegionCombatExecution,
  type RegionMemberCombatResult} from './regionPopulationCombat';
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
const FRAME=Object.freeze({x:1100,y:700});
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
  private readonly activeBosses=new Set<MiniBossId>();
  private readonly defeatedBosses=new Set<MiniBossId>();
  private readonly completedEvents=new Set<WorldEventId>();
  private activeEvent:WorldEventId|null=null;
  private eventLocal=false;
  private target:EnemyBehaviorActor|null=null;
  private constructor(private readonly population:RegionPopulationSession,private readonly level:number,
    bounds:ZoneBounds,private readonly obstacles:readonly Obstacle[],
    private readonly bosses:Map<MiniBossId,BossRecord>,private readonly events:Map<WorldEventId,EventRecord>){
    this.nav=createZoneNavigation(bounds,obstacles);
  }
  static create(c:ActIRegionSiteCandidate,roads:RegionTradeRoadPlan,context:ContextPoiPlan,
    field:RegionFieldObjectPlan,events:RegionWorldEventPlan,level:number,sessionId:string):RegionEncounterSessionResult{
    const p=createRegionPopulationSession(c,roads,context,field,events,level,sessionId);
    if(p.status!=='ready')return p;
    if(c.status!=='accepted'||events.status!=='planned')return {status:'rejected',reason:'invalid-special-arena'};
    const obstacles=Object.freeze([...c.terrain.surface.barriers,
      ...c.sitePlan.sites.flatMap(s=>s.settlementPads?.buildings.map(b=>b.obstacle)??[])].map(o=>Object.freeze({...o}))),
      nav=createZoneNavigation(c.bounds,obstacles),bosses=new Map<MiniBossId,BossRecord>(),
      eventRecords=new Map<WorldEventId,EventRecord>(),ids=new Set(p.session.allUnits().map(u=>u.actor.id));
    const validArena=(a:Arena)=>Number.isFinite(a.radius)&&a.radius>0&&a.radius<=500&&
      a.footprint.width>0&&a.footprint.height>0&&
      nav.canOccupy(a.center,a.radius+ACTOR_RADIUS)&&inside(a,a.center);
    const morrow=p.session.plan.morrow,grave=c.sitePlan.sites.find(s=>s.id===morrow.sourceId)!;
    for(const b of [{id:morrow.id,type:morrow.type,spawn:morrow.spawn,footprint:grave.footprint},...p.session.plan.bosses]){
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
    return Object.freeze({status:'ready',population:p.session,encounters:new RegionEncounterSession(
      p.session,level,c.bounds,obstacles,bosses,eventRecords)});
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
