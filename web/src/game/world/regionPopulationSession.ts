// MIT — #208 WG6e: candidate-only finite population execution boundary.
// The existing authoritative lifecycle owns the sole set of ordinary,
// starter and hunt actors. No renderer, quest credit, reward or game install.
import type {Point} from '../core/types';
import type {EnemyUnit} from '../enemies/enemies';
import {RegionalAggroTracker} from '../enemies/regionalAggro';
import {createRegionalLeashRouter} from './regionalPursuitRoute';
import type {QuestLedger} from '../quests/questDialogue';
import {FIRST_QUEST_ID} from '../quests/firstQuest';
import {questKillCredits} from './questPopulation';
import type {ActIRegionSiteCandidate} from './actIRegionSites';
import {ownsActIRegionManifest,type ActIRegionManifest} from './actIRegionManifest';
import type {RegionTradeRoadPlan} from './regionTradeRoads';
import type {ContextPoiPlan} from './regionContextPois';
import type {RegionFieldObjectPlan} from './regionFieldObjects';
import type {RegionWorldEventPlan} from './regionWorldEvents';
import {planRegionOptionalBosses,type RegionOptionalBossPlan} from './regionOptionalBosses';
import {WildernessPopulationSession,type PopulationActivation,type PopulationDelta} from './populationLifecycle';
import {validatedPopulationUnits,type PopulationSnapshot} from './populationSnapshot';
import {ACTOR_RADIUS,createZoneNavigation,type Obstacle} from './navigation';
import {CHUNK_SIZE,type ChunkId} from './chunkStreaming';
import type {RegionReservedFootprint} from './regionSiteReservations';

export interface RegionPopulationPolicy {
  readonly groupId:string;
  readonly anchor:Readonly<Point>;
  readonly footprint:RegionReservedFootprint;
  readonly territoryRadius:number;
  readonly origin:Readonly<Point>;
}
type Planned=Extract<RegionOptionalBossPlan,{status:'planned'}>;
type Rejection=Extract<RegionOptionalBossPlan,{status:'rejected'}>['reason']|'invalid-territory';
export type RegionPopulationSessionResult=
  | {readonly status:'rejected';readonly reason:Rejection}
  | {readonly status:'ready';readonly session:RegionPopulationSession};
export type RegionPopulationStep='moved'|'unchanged'|'inactive'|'dead'|'unknown-member'|'invalid-input'|'outside-territory'|'blocked';
export type RegionPopulationDamageResult=
  | {readonly status:'ignored';readonly reason:'unknown-member'|'invalid-damage'|'inactive'|'dead'|'invalid-state'}
  | {readonly status:'damaged';readonly actorId:string;readonly applied:number}
  | {readonly status:'defeated';readonly actorId:string;readonly applied:number;readonly occurrenceId:string};
export interface RegionPopulationQuestCredits {
  readonly starter:string[];
  readonly hunt:string[];
}
export interface RegionPopulationActivationDelta extends PopulationDelta {
  /** Current resident actor chunks, not a second streaming/load authority. */
  readonly activeChunkIds:readonly ChunkId[];
}
export interface RegionPopulationSnapshot extends PopulationSnapshot {
  readonly terrainSeed:number;
  /** Exact canonical roster/policy geometry key, not a full terrain hash. */
  readonly rosterKey:string;
}
const finite=(p:Readonly<Point>)=>!!p&&Number.isFinite(p.x)&&Number.isFinite(p.y);
const copy=(p:Readonly<Point>)=>Object.freeze({x:p.x,y:p.y});
const dist=(a:Readonly<Point>,b:Readonly<Point>)=>Math.hypot(a.x-b.x,a.y-b.y);
const contains=(p:Readonly<Point>,policy:RegionPopulationPolicy)=>{
  const f=policy.footprint;
  return finite(p)&&dist(p,policy.anchor)<=policy.territoryRadius+1e-8&&
    p.x-ACTOR_RADIUS>=f.x&&p.x+ACTOR_RADIUS<=f.x+f.width&&
    p.y-ACTOR_RADIUS>=f.y&&p.y+ACTOR_RADIUS<=f.y+f.height;
};
const chunk=(p:Readonly<Point>):ChunkId=>'wilderness/'+Math.floor(p.x/CHUNK_SIZE)+'/'+Math.floor(p.y/CHUNK_SIZE);
function validateInstance(level:number,sessionId:string):void{
  if(!/^[A-Za-z0-9_-]{1,40}$/.test(sessionId)||!Number.isSafeInteger(level)||level<1||level>100)
    throw new RangeError('Invalid regional population instance or level');
}

/** Own one existing lifecycle instance for this proposed world instance.
 * The caller must invoke refresh before rendering a new viewport/teleport.
 * Live references are exposed for combat state as in the original session;
 * position changes must pass tryStep/returnHome to enforce the policy.
 * Named bosses and one-shot event spawns remain separate runtime authorities. */
export class RegionPopulationSession {
  private readonly population:WildernessPopulationSession;
  private readonly nav:ReturnType<typeof createZoneNavigation>;
  private readonly units:ReadonlyMap<string,EnemyUnit>;
  private activeIds=new Set<string>();
  readonly aggroTracker=new RegionalAggroTracker();
  private readonly leashRouters=new Map<string,ReturnType<typeof createRegionalLeashRouter>>();
  private readonly rosterKey:string;

  private constructor(readonly plan:Planned,level:number,readonly sessionId:string,
    bounds:Readonly<{width:number;height:number}>,resolution:number,
    private readonly obstacles:readonly Obstacle[],private readonly policies:ReadonlyMap<string,RegionPopulationPolicy>,
    private readonly livePursuit:boolean){
    this.nav=createZoneNavigation(bounds,obstacles);
    this.population=new WildernessPopulationSession(plan.manifest,level,bounds);
    this.units=new Map(this.population.allUnits().map(u=>[u.actor.id,u]));
    // Include exact canonical spawn identities and permitted geometry. A
    // different candidate cannot borrow the same instance snapshot merely
    // because some semantic IDs happen to match. Do not serialize activation.
    this.rosterKey=JSON.stringify([bounds.width,bounds.height,resolution,plan.seed,plan.terrainSeed,
      plan.manifest.groups.map(g=>[g.id,g.members.map(m=>{
        const p=policies.get(m.id)!;
        return [m.id,m.type,m.spawn.x,m.spawn.y,p.anchor.x,p.anchor.y,
          p.footprint.x,p.footprint.y,p.footprint.width,p.footprint.height,p.territoryRadius];
      })])]);
  }

  static create(c:ActIRegionSiteCandidate,roads:RegionTradeRoadPlan,context:ContextPoiPlan,
    field:RegionFieldObjectPlan,events:RegionWorldEventPlan,level:number,sessionId:string):RegionPopulationSessionResult{
    validateInstance(level,sessionId);
    const p=planRegionOptionalBosses(c,roads,context,field,events);
    if(p.status!=='planned')return p;
    if(c.status!=='accepted')return Object.freeze({status:'rejected',reason:'detached-plan'});
    return this.fromPlan(c,p,level,sessionId);
  }

  static fromManifest(manifest:ActIRegionManifest,sessionId:string,level?:number,
    options?:{readonly livePursuit?:boolean}):RegionPopulationSessionResult{
    if(!ownsActIRegionManifest(manifest))return Object.freeze({status:'rejected',reason:'detached-plan'});
    const actorLevel=level??manifest.level;
    validateInstance(actorLevel,sessionId);
    return this.fromPlan(manifest.sites,manifest.population,actorLevel,sessionId,options?.livePursuit??false);
  }

  private static fromPlan(c:Extract<ActIRegionSiteCandidate,{status:'accepted'}>,p:Planned,level:number,
    sessionId:string,livePursuit=false):RegionPopulationSessionResult{
    const obstacles=Object.freeze([...c.terrain.surface.barriers,
      ...c.sitePlan.sites.flatMap(s=>s.settlementPads?.buildings.map(b=>b.obstacle)??[])].map(o=>Object.freeze({...o}))),
      nav=createZoneNavigation(c.bounds,obstacles),policies=new Map<string,RegionPopulationPolicy>();
    const groups=[...p.ordinaryGroups.map(g=>({g,footprint:g.homeFootprint})),
      {g:p.starter,footprint:p.starter.homeFootprint},{g:p.hunt,footprint:p.hunt.spawnFootprint}];
    for(const {g,footprint:f} of groups){
      // Whole certified envelope must be clear even for the hunt. Its
      // historical 240 leash is only metadata; use the smaller inscribed
      // radius after the actor margin, never the unverified outer circle.
      const radius=Math.min(g.territoryRadius,g.anchor.x-f.x-ACTOR_RADIUS,
        f.x+f.width-g.anchor.x-ACTOR_RADIUS,g.anchor.y-f.y-ACTOR_RADIUS,
        f.y+f.height-g.anchor.y-ACTOR_RADIUS);
      const halfExtent=Math.max(g.anchor.x-f.x,f.x+f.width-g.anchor.x,g.anchor.y-f.y,f.y+f.height-g.anchor.y);
      if(!Number.isFinite(radius)||radius<=0||!nav.canOccupy(g.anchor,halfExtent))
        return Object.freeze({status:'rejected',reason:'invalid-territory'});
      for(const m of g.members){
        const policy:RegionPopulationPolicy=Object.freeze({groupId:g.id,anchor:copy(g.anchor),footprint:Object.freeze({...f}),
          territoryRadius:radius,origin:copy(m.spawn)});
        if(policies.has(m.id)||!contains(m.spawn,policy)||!nav.canOccupy(m.spawn,ACTOR_RADIUS)||
          !nav.movementSegmentClear(g.anchor,m.spawn,obstacles,ACTOR_RADIUS))
          return Object.freeze({status:'rejected',reason:'invalid-territory'});
        policies.set(m.id,policy);
      }
    }
    if(policies.size!==p.manifest.groups.reduce((n,g)=>n+g.members.length,0))
      return Object.freeze({status:'rejected',reason:'invalid-territory'});
    return Object.freeze({status:'ready',session:new RegionPopulationSession(p,level,sessionId,c.bounds,
      c.terrain.surface.cellSize,obstacles,policies,livePursuit)});
  }
  allUnits():EnemyUnit[]{return this.population.allUnits();}
  activeUnits():EnemyUnit[]{return this.population.activeUnits();}
  policyFor(id:string):RegionPopulationPolicy|undefined{return this.policies.get(id);}
  leashRadius(policy:RegionPopulationPolicy):number{
    if(!this.livePursuit)return policy.territoryRadius;
    // Live pursuit is distinct from the certified spawn clearing. Keep the
    // tutorial gentler while allowing ordinary actors to use their aggro.
    if(policy.groupId===this.plan.starter.id)return 320;
    return policy.groupId===this.plan.hunt.id?600:650;
  }
  private withinLeash(point:Readonly<Point>,policy:RegionPopulationPolicy):boolean{
    return this.livePursuit
      ?finite(point)&&dist(point,policy.anchor)<=this.leashRadius(policy)+1e-8
      :contains(point,policy);
  }
  private routeBetween(from:Readonly<Point>,goal:Readonly<Point>,policy:RegionPopulationPolicy):Point[]{
    if(!this.withinLeash(from,policy)||!this.withinLeash(goal,policy))return [];
    if(this.nav.movementSegmentClear(from,goal,this.obstacles,ACTOR_RADIUS))return [{...goal}];
    if(!this.livePursuit)return [];
    let router=this.leashRouters.get(policy.groupId);
    if(!router){
      router=createRegionalLeashRouter(this.nav.bounds,this.obstacles,policy.anchor,this.leashRadius(policy));
      this.leashRouters.set(policy.groupId,router);
    }
    return router.route(from,goal);
  }
  routeTo(id:string,goal:Readonly<Point>):Point[]{
    const u=this.units.get(id),p=this.policies.get(id);
    return u&&p&&u.actor.alive&&this.activeIds.has(id)?this.routeBetween(u.actor,goal,p):[];
  }
  private canReturnToSpawn(point:Readonly<Point>,policy:RegionPopulationPolicy):boolean{
    return !this.livePursuit||this.routeBetween(point,policy.origin,policy).length>0;
  }
  refresh(input:PopulationActivation):RegionPopulationActivationDelta{
    const delta=this.population.refresh(input),units=this.population.activeUnits();
    this.activeIds=new Set(units.map(u=>u.actor.id));
    return Object.freeze({...delta,activeChunkIds:Object.freeze([...new Set(units.map(u=>chunk(u.actor)))].sort())});
  }
  /** The live game can pursue beyond the certified spawn clearing, while
   * collision clearance and the group's bounded leash still apply. */
  canEngage(id:string,target:Readonly<Point>,allowDetour=true):boolean{
    const u=this.units.get(id),p=this.policies.get(id);
    return !!u&&!!p&&u.actor.alive&&this.activeIds.has(id)&&this.withinLeash(u.actor,p)&&this.withinLeash(target,p)&&
      (this.nav.movementSegmentClear(u.actor,target,this.obstacles,ACTOR_RADIUS)||
        (allowDetour&&this.livePursuit&&this.aggroTracker.has(id)&&this.routeBetween(u.actor,target,p).length>0));
  }
  /** Exact swept bounded movement only. No slide, warp, heal, reset or
   * collision bypass. Outside goals are rejected rather than silently
   * dragging an actor toward a forbidden region; caller may returnHome. */
  tryStep(id:string,goal:Readonly<Point>,maxDistance:number):RegionPopulationStep{
    const u=this.units.get(id),p=this.policies.get(id);
    if(!u||!p)return 'unknown-member';
    if(!finite(goal)||!Number.isFinite(maxDistance)||maxDistance<=0)return 'invalid-input';
    if(!u.actor.alive)return 'dead';
    if(!this.activeIds.has(id))return 'inactive';
    if(!this.withinLeash(u.actor,p)||!this.withinLeash(goal,p))return 'outside-territory';
    const length=dist(u.actor,goal);
    if(length===0)return 'unchanged';
    const ratio=Math.min(1,maxDistance/length),
      next=ratio===1?{...goal}:{x:u.actor.x+(goal.x-u.actor.x)*ratio,y:u.actor.y+(goal.y-u.actor.y)*ratio};
    if(!this.withinLeash(next,p))return 'outside-territory';
    if(!this.nav.movementSegmentClear(u.actor,next,this.obstacles,ACTOR_RADIUS)||
      !this.canReturnToSpawn(next,p))return 'blocked';
    u.actor.x=next.x;u.actor.y=next.y;return 'moved';
  }
  returnHome(id:string,maxDistance:number):RegionPopulationStep{
    const p=this.policies.get(id);
    if(!p)return 'unknown-member';
    if(!this.livePursuit)return this.tryStep(id,p.origin,maxDistance);
    const route=this.routeTo(id,p.origin);
    return route.length?this.tryStep(id,route[0]!,maxDistance):this.tryStep(id,p.origin,maxDistance);

  }
  /** Trusted simulation boundary: accept already-resolved damage, not a
   * player request or a damage formula. Only the first live-to-dead
   * transition emits a defeat occurrence. This does not deliver rewards. */
  applyResolvedDamage(id:string,damage:number):RegionPopulationDamageResult{
    const u=this.units.get(id);
    if(!u)return {status:'ignored',reason:'unknown-member'};
    if(!Number.isFinite(damage)||damage<=0)return {status:'ignored',reason:'invalid-damage'};
    if(!u.actor.alive)return {status:'ignored',reason:'dead'};
    if(!this.activeIds.has(id))return {status:'ignored',reason:'inactive'};
    if(!Number.isFinite(u.actor.health)||!Number.isFinite(u.actor.maxHealth)||
      u.actor.health<=0||u.actor.health>u.actor.maxHealth||!this.withinLeash(u.actor,this.policies.get(id)!))
      return {status:'ignored',reason:'invalid-state'};
    const applied=Math.min(damage,u.actor.health);
    u.actor.health-=applied;
    if(u.actor.health>0)return Object.freeze({status:'damaged',actorId:id,applied});
    u.actor.health=0;u.actor.alive=false;u.intent=null;u.effects=[];
    return Object.freeze({status:'defeated',actorId:id,applied,occurrenceId:'population-'+this.sessionId+'-'+id});
  }
  /** Same finite starter and hunt reconciliation as the live authority:
   * any authoritative finite death may count for the active first quest;
   * only the canonical three hunt boars may count for the active hunt.
   * Re-read the authoritative quest ledger before committing each credit. */
  questCredits(ledger:QuestLedger):RegionPopulationQuestCredits{
    const actors=this.population.allUnits().map(u=>u.actor),
      first=ledger.quests.find(q=>q.questId===FIRST_QUEST_ID),
      processed=new Set(first?.processedEventIds??[]),
      starter=first?.status==='active'?actors.filter(a=>!a.alive&&a.health===0)
        .map(a=>'first-'+this.sessionId+'-'+a.id).filter(id=>!processed.has(id)):[];
    return {starter,hunt:questKillCredits(this.plan.hunt,actors,ledger,this.sessionId)};
  }
  snapshot():RegionPopulationSnapshot{
    return {seed:this.plan.seed,terrainSeed:this.plan.terrainSeed,sessionId:this.sessionId,
      rosterKey:this.rosterKey,enemies:this.population.snapshot()};
  }
  /** Validate all records against exact current geometry and the owning
   * territory before the existing all-or-nothing restore mutates anything. */
  restore(raw:unknown):boolean{
    if(!raw||typeof raw!=='object'||Array.isArray(raw))return false;
    const value=raw as Partial<RegionPopulationSnapshot>;
    if(value.seed!==this.plan.seed||value.terrainSeed!==this.plan.terrainSeed||
      value.sessionId!==this.sessionId||value.rosterKey!==this.rosterKey)return false;
    const restored=validatedPopulationUnits(value.enemies,this.population.allUnits(),this.obstacles,undefined,this.nav);
    if(!restored||restored.some(u=>{
      const p=this.policies.get(u.actor.id);
      const current=this.units.get(u.actor.id);
      // A stale same-instance snapshot cannot reanimate a defeated unit
      // or restore a windup centered outside its leash.
      return !p||!current||!this.withinLeash(u.actor,p)||!this.canReturnToSpawn(u.actor,p)||
        (!current.actor.alive&&u.actor.alive)||
        (u.intent!==null&&(!u.actor.alive||!this.withinLeash(u.intent,p)));
    }))return false;
    if(!this.population.restore(restored,this.obstacles))return false;
    this.activeIds.clear();this.aggroTracker.reset();return true;
  }
}
export function createRegionPopulationSession(c:ActIRegionSiteCandidate,roads:RegionTradeRoadPlan,
  context:ContextPoiPlan,field:RegionFieldObjectPlan,events:RegionWorldEventPlan,
  level:number,sessionId:string):RegionPopulationSessionResult{
  return RegionPopulationSession.create(c,roads,context,field,events,level,sessionId);
}
