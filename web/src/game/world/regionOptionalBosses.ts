// MIT — #208 WG6d: distinct optional named encounters on actual region geometry.
// Candidate-only evidence; never creates boss state, attacks, rewards or collision.
import type {Point} from '../core/types';
import type {EnemyType} from '../enemies/enemies';
import {getMiniBossDefinition,type MiniBossId} from '../enemies/miniBossRules';
import type {ActIRegionSiteCandidate} from './actIRegionSites';
import type {RegionTradeRoadPlan} from './regionTradeRoads';
import type {ContextPoiPlan} from './regionContextPois';
import type {RegionFieldObjectPlan} from './regionFieldObjects';
import type {RegionWorldEventPlan} from './regionWorldEvents';
import {planRegionStoryPopulation,type RegionStoryPopulationPlan} from './regionStoryPopulation';
import {REGION_POPULATION_ROAD_GAP} from './regionPopulationDensity';
import {REGION_POPULATION_GROUP_GAP,REGION_POPULATION_MEMBER_GAP,type RegionOrdinaryGroup} from './regionOrdinaryPopulation';
import {REGION_BIOMES,type RegionBiome} from './regionBiomes';
import {buildRegionCorruptionField} from './regionCorruption';
import {createRegionSiteFootprintTest} from './regionSuitability';
import {deriveRegionStreamSeed} from './macroGeography';
import {ACTOR_RADIUS,createZoneNavigation} from './navigation';
import {optionalBossFeatureAt,type WildernessFeature} from './wildernessFeatures';
import type {RegionReservedFootprint} from './regionSiteReservations';

export const REGION_OPTIONAL_BOSS_HALF_EXTENT=160;
export const REGION_OPTIONAL_BOSS_AUDIT_ATTEMPTS=12;
export const REGION_OPTIONAL_BOSS_SPECS=Object.freeze([
  Object.freeze({id:'bandit_captain',featureId:'wild.encounter.1'}),
  Object.freeze({id:'brood_mother',featureId:'wild.encounter.2'}),
  Object.freeze({id:'corrupted_knight',featureId:'wild.poi.1'})
] as const);
type BossId=Exclude<MiniBossId,'morrow_gravebound'>;
type PlannedStory=Extract<RegionStoryPopulationPlan,{status:'planned'}>;
export interface RegionOptionalBossContext {
  readonly biome:RegionBiome;readonly roadDistance:number;
  readonly banditCampDistance:number|null;readonly corruptionIntensity:number;readonly graveDistance:number;
}
export interface RegionOptionalBoss {
  readonly id:BossId;readonly type:EnemyType;readonly occurrenceId:BossId;readonly eventId:string;
  readonly feature:WildernessFeature;readonly sampleId:number;readonly spawn:Readonly<Point>;
  readonly footprint:RegionReservedFootprint;readonly arenaRadius:number;
  readonly approach:Readonly<Point>;readonly outboundPath:readonly Readonly<Point>[];
  readonly returnPath:readonly Readonly<Point>[];
  readonly context:RegionOptionalBossContext;readonly replacedGroupId?:string;
}
interface BossEvidenceBase {
  readonly id:BossId;readonly candidateCount:number;readonly spacingEligibleCount:number;readonly auditAttempts:number;
}
export type RegionOptionalBossEvidence=BossEvidenceBase&
  ({readonly status:'placed';readonly sampleId:number}|{readonly status:'omitted';
    readonly reason:'no-context-candidate'|'spacing-conflict'|'audit-budget'|'audit-rejected'});
export type RegionOptionalBossPlan=
  | Extract<RegionStoryPopulationPlan,{status:'rejected'}>
  | (PlannedStory&{readonly bosses:readonly RegionOptionalBoss[];readonly evidence:readonly RegionOptionalBossEvidence[]});
export interface RegionOptionalBossOptions {readonly maxAuditAttempts?:number;}
interface Candidate {
  readonly sampleId:number;readonly point:Readonly<Point>;readonly footprint:RegionReservedFootprint;
  readonly context:RegionOptionalBossContext;readonly score:number;readonly rank:number;
}
const dist=(a:Readonly<Point>,b:Readonly<Point>)=>Math.hypot(a.x-b.x,a.y-b.y);
const same=(a:Readonly<Point>,b:Readonly<Point>)=>a.x===b.x&&a.y===b.y;
const copy=(p:Readonly<Point>)=>Object.freeze({x:p.x,y:p.y});
const gap=(a:RegionReservedFootprint,b:RegionReservedFootprint)=>Math.hypot(
  Math.max(0,a.x-b.x-b.width,b.x-a.x-a.width),Math.max(0,a.y-b.y-b.height,b.y-a.y-a.height));
const pointGap=(p:Readonly<Point>,f:RegionReservedFootprint)=>gap({x:p.x,y:p.y,width:0,height:0},f);
const rank=(seed:number,id:number,slot:number)=>{
  let n=seed^Math.imul(id+1,0x9e3779b1)^Math.imul(slot+1,0x85ebca6b);
  n=Math.imul(n^(n>>>16),0x7feb352d);n=Math.imul(n^(n>>>15),0x846ca68b);
  return (n^(n>>>16))>>>0;
};
function score(id:BossId,c:RegionOptionalBossContext):number|null{
  if(id==='bandit_captain'){
    if(c.biome==='highland'||c.roadDistance>700||(c.banditCampDistance!==null&&c.banditCampDistance>1000))return null;
    return Math.abs(c.roadDistance-320)/700+(c.banditCampDistance??0)/1000;
  }
  if(id==='brood_mother')return c.biome==='deep-forest'?0:c.biome==='woodland'?1:null;
  if(c.corruptionIntensity<.05&&c.graveDistance>600)return null;
  return (1-c.corruptionIntensity)+Math.min(c.graveDistance,1200)/1200;
}

/** Start with the exact required story roster, density and corruption sources.
 * Optional placement cannot move its starter/hunt/Morrow, earlier field
 * objects or roads. Require a whole 320x320 exploration-quality square
 * plus actual collision and path checks; a candidate can retire at most
 * one conflicting ordinary proposal, never a required actor or earlier
 * optional boss. Prefer no retirement, then ecological rank, then seed tie.
 * Omission is explicit and does not reject the otherwise valid region.
 * Static arena space is not a proof of boss attack/summon/leash mechanics. */
export function planRegionOptionalBosses(c:ActIRegionSiteCandidate,roads:RegionTradeRoadPlan,
  context:ContextPoiPlan,field:RegionFieldObjectPlan,events:RegionWorldEventPlan,
  options:RegionOptionalBossOptions={}):RegionOptionalBossPlan{
  const budget=options.maxAuditAttempts??REGION_OPTIONAL_BOSS_AUDIT_ATTEMPTS;
  if(!Number.isSafeInteger(budget)||budget<0||budget>REGION_OPTIONAL_BOSS_AUDIT_ATTEMPTS)
    throw new RangeError('Invalid optional boss audit budget');
  const story=planRegionStoryPopulation(c,roads,context,field,events);
  if(story.status!=='planned')return story;
  if(c.status!=='accepted'||roads.status!=='planned'||context.status!=='planned'||events.status!=='planned')
    return Object.freeze({status:'rejected',reason:'detached-plan'});
  const density=story.density,s=c.terrain.surface,{bounds}=s,h=REGION_OPTIONAL_BOSS_HALF_EXTENT,
    clearFootprint=createRegionSiteFootprintTest(c.biomes,'exploration'),
    corruption=buildRegionCorruptionField(c.biomes,story.corruptionSources),
    sites=c.sitePlan.sites,graves=[...sites.filter(a=>a.id==='act1.abandoned_graveyard'||a.id==='act1.grave_warden'),
      ...context.sites.filter(a=>a.id==='act1.context.ruin')].map(a=>a.footprint),
    banditCamp=context.sites.find(a=>a.id==='act1.context.bandit_camp')?.footprint,
    camp=sites.find(a=>a.id==='camp')!.point,
    walls=Object.freeze([...s.barriers,...sites.flatMap(a=>a.settlementPads?.buildings.map(b=>b.obstacle)??[])]),
    nav=createZoneNavigation(bounds,walls),nodes=new Map([...roads.nodes,...(roads.secondary?.nodes??[])].map(n=>[n.id,n.point]));
  const segment=(e:typeof roads.edges[number]):RegionReservedFootprint=>{
    const a=nodes.get(e.from)!,b=nodes.get(e.to)!;
    return {x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),width:Math.abs(a.x-b.x),height:Math.abs(a.y-b.y)};
  };
  const main=roads.edges.map(segment),allRoads=[...main,...(roads.secondary?.edges??[]).map(segment)],
    seed=deriveRegionStreamSeed(c.worldSeed,'population');
  const clear=(a:Readonly<Point>,b:Readonly<Point>)=>nav.movementSegmentClear(a,b,walls,ACTOR_RADIUS);
  const route=(a:Readonly<Point>,b:Readonly<Point>):readonly Readonly<Point>[]|null=>{
    const p=nav.findMovementPath(a,b,ACTOR_RADIUS);
    if(!p.length||!same(p.at(-1)!,b)||p.some((q,i)=>!clear(i?p[i-1]!:a,q)))return null;
    return Object.freeze([a,...p].map(copy));
  };
  // Precompute geometric candidates once. The sample mask already proves
  // same component and smaller home exclusions. Larger arenas recheck every
  // protected rectangle, road edge and dry exact footprint.
  const available:Omit<Candidate,'score'|'rank'>[]=[];
  for(let id=0;id<density.sampleStatus.length;id++){
    if(density.sampleStatus[id]!=='eligible')continue;
    const x=id%density.columns*density.sampleSize,y=Math.floor(id/density.columns)*density.sampleSize,
      point={x:x+Math.min(density.sampleSize,bounds.width-x)/2,y:y+Math.min(density.sampleSize,bounds.height-y)/2},
      footprint={x:point.x-h,y:point.y-h,width:h*2,height:h*2},
      cellId=Math.floor(point.y/s.cellSize)*s.columns+Math.floor(point.x/s.cellSize);
    if(!clearFootprint(point,h,h)||density.reservations.some(r=>gap(footprint,r.footprint)<r.buffer)||
      gap(footprint,story.starter.homeFootprint)<REGION_POPULATION_GROUP_GAP||
      allRoads.some(e=>gap(footprint,e)<REGION_POPULATION_ROAD_GAP))continue;
    available.push({sampleId:id,point,footprint,context:{
      biome:REGION_BIOMES[c.biomes.labels[cellId]!]!,roadDistance:main.reduce((n,f)=>Math.min(n,pointGap(point,f)),Infinity),
      banditCampDistance:banditCamp?pointGap(point,banditCamp):null,corruptionIntensity:corruption.intensity[cellId]!,
      graveDistance:Math.min(...graves.map(f=>pointGap(point,f)))
    }});
  }
  let ordinaryGroups:RegionOrdinaryGroup[]=[...story.ordinaryGroups];
  const bosses:RegionOptionalBoss[]=[],evidence:RegionOptionalBossEvidence[]=[];
  for(const [slot,spec] of REGION_OPTIONAL_BOSS_SPECS.entries()){
    const candidates:Candidate[]=[];
    for(const a of available){
      const value=score(spec.id,a.context);
      if(value!==null)candidates.push({...a,score:value,rank:rank(seed,a.sampleId,slot)});
    }
    const choices=candidates.filter(a=>bosses.every(b=>gap(a.footprint,b.footprint)>=REGION_POPULATION_GROUP_GAP))
      .map(a=>({a,conflicts:ordinaryGroups.filter(g=>gap(a.footprint,g.homeFootprint)<REGION_POPULATION_GROUP_GAP)}))
      .filter(q=>q.conflicts.length<=1)
      .sort((a,b)=>a.conflicts.length-b.conflicts.length||a.a.score-b.a.score||a.a.rank-b.a.rank||a.a.sampleId-b.a.sampleId);
    let attempts=0,placed:RegionOptionalBoss|undefined;
    for(const {a,conflicts} of choices.slice(0,budget)){
      attempts++;
      const def=getMiniBossDefinition(spec.id);
      if(!def||def.id!==spec.id||!nav.canOccupy(a.point,h))continue;
      const approach=[{x:a.point.x,y:a.point.y-72},{x:a.point.x+72,y:a.point.y},
        {x:a.point.x,y:a.point.y+72},{x:a.point.x-72,y:a.point.y}].find(p=>
        nav.canOccupy(p,ACTOR_RADIUS)&&clear(a.point,p)&&clear(p,a.point)&&nav.hasLineOfSight(p,a.point));
      if(!approach)continue;
      const outboundPath=route(camp,approach),returnPath=route(approach,camp);
      if(!outboundPath||!returnPath)continue;
      const replacedGroupId=conflicts[0]?.id,
        members=[...ordinaryGroups.filter(g=>g.id!==replacedGroupId).flatMap(g=>g.members),
          ...story.starter.members,...story.hunt.members,
          {id:story.morrow.id,spawn:story.morrow.spawn},
          ...bosses.map(b=>({id:b.id,spawn:b.spawn})),
          ...events.events.flatMap(e=>e.event.enemySpawns.map(m=>({id:m.id,spawn:m.position})))];
      if(members.some(m=>m.id===spec.id||dist(m.spawn,a.point)<REGION_POPULATION_MEMBER_GAP))continue;
      const feature=optionalBossFeatureAt(spec.featureId,a.point);
      placed=Object.freeze({id:spec.id,type:def.enemyType,occurrenceId:spec.id,eventId:def.questEventId,
        feature:Object.freeze({...feature,position:copy(feature.position)}),sampleId:a.sampleId,spawn:copy(a.point),
        footprint:Object.freeze({...a.footprint}),arenaRadius:h-ACTOR_RADIUS,approach:copy(approach),
        outboundPath,returnPath,context:Object.freeze({...a.context}),...(replacedGroupId?{replacedGroupId}:{})});
      if(replacedGroupId)ordinaryGroups=ordinaryGroups.filter(g=>g.id!==replacedGroupId);
      bosses.push(placed);break;
    }
    const stats={id:spec.id,candidateCount:candidates.length,spacingEligibleCount:choices.length,auditAttempts:attempts};
    evidence.push(Object.freeze(placed?{...stats,status:'placed',sampleId:placed.sampleId}:
      {...stats,status:'omitted',reason:!candidates.length?'no-context-candidate':!choices.length?'spacing-conflict':
        attempts<choices.length?'audit-budget':'audit-rejected'}));
  }
  const groups=Object.freeze(ordinaryGroups),manifest=Object.freeze({seed:story.seed,
    groups:Object.freeze([...groups,story.starter,story.hunt])});
  return Object.freeze({...story,ordinaryGroups:groups,ordinaryShortfall:story.ordinaryShortfall+
    story.ordinaryGroups.length-groups.length,manifest,bosses:Object.freeze(bosses),evidence:Object.freeze(evidence)});
}
