// MIT — #208 WG6e: candidate-only finite population execution boundary.
// The existing authoritative lifecycle owns the sole set of ordinary,
// starter and hunt actors. No renderer, quest credit, reward or game install.
import type {Point} from '../core/types';
import type {EnemyUnit} from '../enemies/enemies';
import type {ActIRegionSiteCandidate} from './actIRegionSites';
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

/** Own one existing lifecycle instance for this proposed world instance.
 * The caller must invoke refresh before rendering a new viewport/teleport.
 * Live references are exposed for combat state as in the original session;
 * position changes must pass tryStep/returnHome to enforce the policy.
 * This module is deliberately not yet wired into GameSimulation. Named
 * bosses and one-shot event spawns remain separate runtime authorities. */
export class RegionPopulationSession {
  private readonly population:WildernessPopulationSession;
  private readonly nav:ReturnType<typeof createZoneNavigation>;
  private readonly units:ReadonlyMap<string,EnemyUnit>;
  private activeIds=new Set<string>();
  private readonly rosterKey:string;

  private constructor(readonly plan:Planned,level:number,readonly sessionId:string,
    bounds:Readonly<{width:number;height:number}>,resolution:number,
    private readonly obstacles:readonly Obstacle[],private readonly policies:ReadonlyMap<string,RegionPopulationPolicy>){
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
    if(!/^[A-Za-z0-9_-]{1,40}$/.test(sessionId)||!Number.isSafeInteger(level)||level<1||level>100)
      throw new RangeError('Invalid regional population instance or level');
    const p=planRegionOptionalBosses(c,roads,context,field,events);
    if(p.status!=='planned')return p;
    if(c.status!=='accepted')return Object.freeze({status:'rejected',reason:'detached-plan'});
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
      c.terrain.surface.cellSize,obstacles,policies)});
  }
  allUnits():EnemyUnit[]{return this.population.allUnits();}
  activeUnits():EnemyUnit[]{return this.population.activeUnits();}
  policyFor(id:string):RegionPopulationPolicy|undefined{return this.policies.get(id);}
  refresh(input:PopulationActivation):RegionPopulationActivationDelta{
    const delta=this.population.refresh(input),units=this.population.activeUnits();
    this.activeIds=new Set(units.map(u=>u.actor.id));
    return Object.freeze({...delta,activeChunkIds:Object.freeze([...new Set(units.map(u=>chunk(u.actor)))].sort())});
  }
  /** Conservative regional engagement: target and live active actor must
   * occupy their same bounded certified home; no injury expands its leash. */
  canEngage(id:string,target:Readonly<Point>):boolean{
    const u=this.units.get(id),p=this.policies.get(id);
    return !!u&&!!p&&u.actor.alive&&this.activeIds.has(id)&&contains(u.actor,p)&&contains(target,p)&&
      this.nav.movementSegmentClear(u.actor,target,this.obstacles,ACTOR_RADIUS);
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
    if(!contains(u.actor,p)||!contains(goal,p))return 'outside-territory';
    const length=dist(u.actor,goal);
    if(length===0)return 'unchanged';
    const ratio=Math.min(1,maxDistance/length),
      next=ratio===1?{...goal}:{x:u.actor.x+(goal.x-u.actor.x)*ratio,y:u.actor.y+(goal.y-u.actor.y)*ratio};
    if(!contains(next,p))return 'outside-territory';
    if(!this.nav.movementSegmentClear(u.actor,next,this.obstacles,ACTOR_RADIUS))return 'blocked';
    u.actor.x=next.x;u.actor.y=next.y;return 'moved';
  }
  returnHome(id:string,maxDistance:number):RegionPopulationStep{
    const p=this.policies.get(id);
    return p?this.tryStep(id,p.origin,maxDistance):'unknown-member';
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
      return !p||!contains(u.actor,p);
    }))return false;
    if(!this.population.restore(restored,this.obstacles))return false;
    this.activeIds.clear();return true;
  }
}
export function createRegionPopulationSession(c:ActIRegionSiteCandidate,roads:RegionTradeRoadPlan,
  context:ContextPoiPlan,field:RegionFieldObjectPlan,events:RegionWorldEventPlan,
  level:number,sessionId:string):RegionPopulationSessionResult{
  return RegionPopulationSession.create(c,roads,context,field,events,level,sessionId);
}
