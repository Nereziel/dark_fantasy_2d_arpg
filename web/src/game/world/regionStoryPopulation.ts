// MIT — #208 WG6c: required finite story encounter proposals.
// This stage does not create live actors, emit quest events or grant rewards.
import type {Point} from '../core/types';
import {packTypesForWave,type EnemyType} from '../enemies/enemies';
import {getMiniBossDefinition} from '../enemies/miniBossRules';
import type {ActIRegionSiteCandidate} from './actIRegionSites';
import type {RegionTradeRoadPlan} from './regionTradeRoads';
import type {ContextPoiPlan} from './regionContextPois';
import type {RegionFieldObjectPlan} from './regionFieldObjects';
import type {RegionWorldEventPlan} from './regionWorldEvents';
import {planRegionOrdinaryPopulation,REGION_POPULATION_MEMBER_GAP,type RegionOrdinaryGroup,type RegionOrdinaryPopulationPlan} from './regionOrdinaryPopulation';
import {HUNT_GROUP_ID,HUNT_MEMBER_IDS,type QuestPopulation} from './questPopulation';
import type {PopulationRoster} from './populationLifecycle';
import type {PopulationMember} from './wildernessPopulation';
import type {RegionReservedFootprint} from './regionSiteReservations';
import {deriveRegionStreamSeed} from './macroGeography';
import {ACTOR_RADIUS,createZoneNavigation} from './navigation';

export const REGION_STARTER_GROUP_ID='quest-starter-pack';
export const REGION_STARTER_MAX_PATH=1800;
const STARTER_TRIALS=24;
interface EncounterPaths {
  readonly outboundPath:readonly Readonly<Point>[];
  readonly returnPath:readonly Readonly<Point>[];
}
export interface RegionStarterEncounter extends EncounterPaths {
  readonly id:typeof REGION_STARTER_GROUP_ID;
  readonly replacedGroupId:string;
  readonly homeSampleId:number;
  readonly homeChunkId:RegionOrdinaryGroup['homeChunkId'];
  readonly anchor:Readonly<Point>;
  readonly homeFootprint:RegionReservedFootprint;
  readonly territoryRadius:number;
  readonly members:readonly PopulationMember[];
}
export interface RegionHuntEncounter extends QuestPopulation,EncounterPaths {
  readonly sourceId:'act1.tainted_beasts';
  /** Actual validated spawn envelope, not the entire legacy leash circle. */
  readonly spawnFootprint:RegionReservedFootprint;
}
export interface RegionMorrowEncounter extends EncounterPaths {
  readonly id:'morrow_gravebound';
  readonly type:EnemyType;
  readonly sourceId:'act1.grave_warden';
  readonly questId:'morrow_gravebound';
  readonly eventId:string;
  readonly spawn:Readonly<Point>;
  readonly approach:Readonly<Point>;
}
type Rejection=Extract<RegionOrdinaryPopulationPlan,{status:'rejected'}>['reason']|
  'starter-access'|'hunt-access'|'morrow-access'|'encounter-separation';
export type RegionStoryPopulationPlan=
  | {readonly status:'rejected';readonly reason:Rejection}
  | {readonly status:'planned';readonly seed:number;readonly terrainSeed:number;
      readonly ordinaryGroups:readonly RegionOrdinaryGroup[];readonly ordinaryShortfall:number;
      readonly density:Extract<RegionOrdinaryPopulationPlan,{status:'planned'}>['density'];
      readonly corruptionSources:Extract<RegionOrdinaryPopulationPlan,{status:'planned'}>['corruptionSources'];
      readonly starter:RegionStarterEncounter;readonly hunt:RegionHuntEncounter;
      readonly morrow:RegionMorrowEncounter;readonly manifest:PopulationRoster};
const reject=(reason:Rejection):RegionStoryPopulationPlan=>Object.freeze({status:'rejected',reason});
const copy=(p:Readonly<Point>)=>Object.freeze({x:p.x,y:p.y});
const dist=(a:Readonly<Point>,b:Readonly<Point>)=>Math.hypot(a.x-b.x,a.y-b.y);
const same=(a:Readonly<Point>,b:Readonly<Point>)=>a.x===b.x&&a.y===b.y;
const length=(p:readonly Readonly<Point>[])=>p.reduce((n,q,i)=>i?n+dist(q,p[i-1]!):n,0);

/** Recompute the ordinary roster on the owning geometry, then reassign one
 * already separated home to the finite starter pack. No extra ordinary
 * territory or hidden density increase. Preserve legacy starter actor
 * IDs, hunt IDs and the named quest boss; runtime credit stays in the
 * existing quest engine. A required placement failure rejects atomically. */
export function planRegionStoryPopulation(c:ActIRegionSiteCandidate,roads:RegionTradeRoadPlan,
  context:ContextPoiPlan,field:RegionFieldObjectPlan,events:RegionWorldEventPlan):RegionStoryPopulationPlan{
  const ordinary=planRegionOrdinaryPopulation(c,roads,context,field,events);
  if(ordinary.status!=='planned')return reject(ordinary.reason);
  if(c.status!=='accepted'||events.status!=='planned')return reject('detached-plan');
  const sites=c.sitePlan.sites,byId=new Map(sites.map(s=>[s.id,s])),camp=byId.get('camp')!.point,
    huntSite=byId.get('act1.tainted_beasts')!,grave=byId.get('act1.grave_warden')!,
    walls=Object.freeze([...c.terrain.surface.barriers,...sites.flatMap(s=>s.settlementPads?.buildings.map(b=>b.obstacle)??[])]),
    nav=createZoneNavigation(c.bounds,walls),seed=deriveRegionStreamSeed(c.worldSeed,'population');
  const clear=(a:Readonly<Point>,b:Readonly<Point>)=>nav.movementSegmentClear(a,b,walls,ACTOR_RADIUS);
  const route=(a:Readonly<Point>,b:Readonly<Point>):readonly Readonly<Point>[]|null=>{
    const p=nav.findMovementPath(a,b,ACTOR_RADIUS);
    if(!p.length||!same(p.at(-1)!,b)||p.some((q,i)=>!clear(i?p[i-1]!:a,q)))return null;
    return Object.freeze([a,...p].map(copy));
  };
  const paths=(p:Readonly<Point>):EncounterPaths|null=>{
    const outboundPath=route(camp,p),returnPath=route(p,camp);
    return outboundPath&&returnPath?{outboundPath,returnPath}:null;
  };
  const inside=(p:Readonly<Point>,f:RegionReservedFootprint)=>
    p.x-ACTOR_RADIUS>=f.x&&p.x+ACTOR_RADIUS<=f.x+f.width&&p.y-ACTOR_RADIUS>=f.y&&p.y+ACTOR_RADIUS<=f.y+f.height;
  const local=(p:Readonly<Point>,anchor:Readonly<Point>,f:RegionReservedFootprint)=>
    inside(p,f)&&nav.canOccupy(p,ACTOR_RADIUS)&&clear(anchor,p)&&clear(p,anchor);
  // Only test bounded nearby actual homes. Prefer lower-threat fauna, then
  // actual two-way distance, then sample identity; direct distance is a
  // lower bound, never a substitute for the actual path check.
  const candidates=ordinary.groups.filter(g=>dist(camp,g.anchor)<=REGION_STARTER_MAX_PATH)
    .sort((a,b)=>dist(camp,a.anchor)-dist(camp,b.anchor)||a.homeSampleId-b.homeSampleId)
    .slice(0,STARTER_TRIALS);
  const options:{source:RegionOrdinaryGroup;paths:EncounterPaths;members:readonly PopulationMember[];score:number;length:number}[]=[];
  for(const g of candidates){
    const access=paths(g.anchor);
    if(!access)continue;
    const distance=Math.max(length(access.outboundPath),length(access.returnPath));
    if(distance>REGION_STARTER_MAX_PATH)continue;
    const rotation=(seed^g.homeSampleId)>>>0,types=packTypesForWave(0);
    const members=types.map((type,i)=>{
      const theta=(rotation%16)*Math.PI/8+i*2*Math.PI/types.length,
        spawn={x:g.anchor.x+Math.round(64*Math.cos(theta)),y:g.anchor.y+Math.round(64*Math.sin(theta))};
      return Object.freeze({id:type+'-'+(i+1),type,spawn:copy(spawn)});
    });
    if(members.length!==3||members.some(m=>dist(m.spawn,g.anchor)>g.territoryRadius||
      !local(m.spawn,g.anchor,g.homeFootprint)||members.some(n=>m!==n&&dist(m.spawn,n.spawn)<REGION_POPULATION_MEMBER_GAP)))continue;
    options.push({source:g,paths:access,members:Object.freeze(members),
      score:(g.threat==='low'?0:g.threat==='medium'?1:2)+(g.affinity==='fauna'?0:2),length:distance});
  }
  options.sort((a,b)=>a.score-b.score||a.length-b.length||a.source.homeSampleId-b.source.homeSampleId);
  const chosen=options[0];
  if(!chosen)return reject('starter-access');
  const g=chosen.source,starter:RegionStarterEncounter=Object.freeze({
    id:REGION_STARTER_GROUP_ID,replacedGroupId:g.id,homeSampleId:g.homeSampleId,homeChunkId:g.homeChunkId,
    anchor:g.anchor,homeFootprint:g.homeFootprint,territoryRadius:g.territoryRadius,
    members:chosen.members,...chosen.paths
  });
  const huntAccess=paths(huntSite.point);
  if(!huntAccess)return reject('hunt-access');
  // Canonical hunt actors stay inside the actual dry reservation. Do not
  // assume the much larger legacy pursuit radius is free of obstacles.
  const huntMembers:PopulationMember[]=[],rotation=seed%16;
  const points=[huntSite.point,...Array.from({length:16},(_,i)=>{
    const theta=(i+rotation)*Math.PI/8;
    return {x:huntSite.point.x+Math.round(48*Math.cos(theta)),y:huntSite.point.y+Math.round(48*Math.sin(theta))};
  })];
  for(const p of points){
    if(!local(p,huntSite.point,huntSite.footprint)||huntMembers.some(m=>dist(m.spawn,p)<REGION_POPULATION_MEMBER_GAP))continue;
    huntMembers.push(Object.freeze({id:HUNT_MEMBER_IDS[huntMembers.length]!,type:'corruptedBoar',spawn:copy(p)}));
    if(huntMembers.length===HUNT_MEMBER_IDS.length)break;
  }
  if(huntMembers.length!==HUNT_MEMBER_IDS.length)return reject('hunt-access');
  const hunt:RegionHuntEncounter=Object.freeze({seed:c.worldSeed,id:HUNT_GROUP_ID,sourceId:'act1.tainted_beasts',
    anchor:copy(huntSite.point),territoryRadius:240,spawnFootprint:huntSite.footprint,
    members:Object.freeze(huntMembers),...huntAccess});
  const definition=getMiniBossDefinition('morrow_gravebound'),morrowAccess=paths(grave.point),
    approach=[{x:grave.point.x,y:grave.point.y-48},{x:grave.point.x+48,y:grave.point.y},
      {x:grave.point.x,y:grave.point.y+48},{x:grave.point.x-48,y:grave.point.y}]
      .find(p=>local(p,grave.point,grave.footprint)&&nav.hasLineOfSight(p,grave.point));
  if(!definition||definition.questId!=='morrow_gravebound'||definition.worldMarkerId!=='act1.grave_warden'||
    !morrowAccess||!approach||!local(grave.point,grave.point,grave.footprint))return reject('morrow-access');
  const morrow:RegionMorrowEncounter=Object.freeze({id:definition.id as 'morrow_gravebound',type:definition.enemyType,
    sourceId:'act1.grave_warden',questId:'morrow_gravebound',eventId:definition.questEventId,
    spawn:copy(grave.point),approach:copy(approach),...morrowAccess});
  const ordinaryGroups=Object.freeze(ordinary.groups.filter(a=>a.id!==g.id)),
    groups=Object.freeze([...ordinaryGroups,starter,hunt]),manifest:PopulationRoster=Object.freeze({seed:c.worldSeed,groups});
  const all=[...groups.flatMap(a=>a.members),{id:morrow.id,type:morrow.type,spawn:morrow.spawn},
    ...events.events.flatMap(a=>a.event.enemySpawns.map(m=>({id:m.id,type:m.type,spawn:m.position})))];
  if(new Set(all.map(m=>m.id)).size!==all.length||all.some((m,i)=>all.slice(i+1).some(n=>dist(m.spawn,n.spawn)<REGION_POPULATION_MEMBER_GAP)))
    return reject('encounter-separation');
  return Object.freeze({status:'planned',seed:c.worldSeed,terrainSeed:c.terrainSeed,ordinaryGroups,
    ordinaryShortfall:ordinary.shortfall+1,density:ordinary.density,corruptionSources:ordinary.corruptionSources,
    starter,hunt,morrow,manifest});
}
