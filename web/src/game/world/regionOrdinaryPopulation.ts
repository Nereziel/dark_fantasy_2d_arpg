// MIT — #208 WG6b: finite ordinary group proposals on actual region geometry.
// This is a roster manifest, not runtime activation, pursuit or a reward plan.
import type {Point} from '../core/types';
import {ENEMY_DEFINITIONS,type EnemyType} from '../enemies/enemies';
import {CAMP_RADIUS} from './generator';
import type {ActIRegionSiteCandidate} from './actIRegionSites';
import type {RegionTradeRoadPlan} from './regionTradeRoads';
import type {ContextPoiPlan} from './regionContextPois';
import type {RegionFieldObjectPlan} from './regionFieldObjects';
import type {RegionWorldEventPlan} from './regionWorldEvents';
import {planRegionPopulationDensity,REGION_POPULATION_HOME_RADIUS,
  type RegionPopulationDensityPlan,type RegionPopulationCoverage} from './regionPopulationDensity';
import {REGION_BIOMES,type RegionBiome} from './regionBiomes';
import {buildRegionCorruptionField,type RegionCorruptionSource} from './regionCorruption';
import {deriveRegionStreamSeed} from './macroGeography';
import {analyzeRegionSurfaceConnectivity} from './regionSurfaceConnectivity';
import {ACTOR_RADIUS,createZoneNavigation,type Obstacle} from './navigation';
import {CHUNK_SIZE,type ChunkId} from './chunkStreaming';
import type {PopulationMember} from './wildernessPopulation';
import type {RegionReservedFootprint} from './regionSiteReservations';

export const REGION_POPULATION_GROUP_GAP=32;
export const REGION_POPULATION_MEMBER_GAP=ACTOR_RADIUS*2+8;
export const REGION_POPULATION_CONTEXT_POLICY=Object.freeze({
  cultistIntensity:.25,graveDistance:420,banditRoadDistance:420,banditCampDistance:600,
  lowSettlementDistance:600,highSettlementDistance:1300,highCorruptionIntensity:.65
});
export type RegionPopulationAffinity='fauna'|'undead'|'bandit'|'cultist';
export type RegionPopulationThreat='low'|'medium'|'high';
export const REGION_POPULATION_ROSTERS:Readonly<Record<RegionPopulationAffinity,readonly EnemyType[]>>=Object.freeze({
  fauna:Object.freeze(['wolf','spider','corruptedBoar'] as const),
  undead:Object.freeze(['skeleton','skeletonArcher','skeletonMage','wraith','ghoul','zombie'] as const),
  bandit:Object.freeze(['banditFighter','banditArcher','banditRogue'] as const),
  cultist:Object.freeze(['fanatic','cultMage','cultHealer','corruptedBoar'] as const)
});
export interface RegionPopulationContext {
  readonly corruptionIntensity:number;
  readonly settlementDistance:number;
  readonly graveDistance:number;
  readonly roadDistance:number;
  readonly banditCampDistance:number|null;
}
export interface RegionOrdinaryGroup {
  readonly id:string;
  readonly homeChunkId:ChunkId;
  readonly homeSampleId:number;
  readonly anchor:Readonly<Point>;
  readonly homeFootprint:RegionReservedFootprint;
  readonly territoryRadius:number;
  readonly biome:RegionBiome;
  readonly affinity:RegionPopulationAffinity;
  readonly threat:RegionPopulationThreat;
  readonly context:RegionPopulationContext;
  readonly members:readonly PopulationMember[];
}
/** Bounded refinement of the accepted final ordinary roster. The
 * default packing, density and all required/optional special homes stay unchanged. */
export interface RegionRouteCoverageRequest {
  readonly baseline:readonly RegionOrdinaryGroup[];
  readonly protectedHomes:readonly RegionReservedFootprint[];
  readonly protectedCenters:readonly Readonly<Point>[];
}
export interface RegionRouteCoveragePilot {
  readonly groups:readonly RegionOrdinaryGroup[];
  readonly routeSamples:number;
  readonly coveredBefore:number;
  readonly coveredAfter:number;
  readonly budget:number;
  readonly longestGapBefore:number;
  readonly longestGapAfter:number;
  readonly status:'measured'|'route-unavailable';
  readonly moves:readonly {readonly fromId:string;readonly toId:string;readonly gain:number}[];
}
export interface RegionOrdinaryCoverage extends RegionPopulationCoverage {
  readonly consideredCount:number;
  readonly placedGroups:number;
  readonly shortfall:number;
  readonly accessRejectedCount:number;
  readonly spacingRejectedCount:number;
  readonly localRejectedCount:number;
}
type PlannedDensity=Extract<RegionPopulationDensityPlan,{status:'planned'}>;
type RejectedDensity=Extract<RegionPopulationDensityPlan,{status:'rejected'}>;
export type RegionOrdinaryPopulationPlan=
  | {readonly status:'rejected';readonly reason:RejectedDensity['reason']|'camp-access'|'invalid-obstacles'|'invalid-corruption-source'}
  | {readonly status:'planned';readonly seed:number;readonly terrainSeed:number;readonly density:PlannedDensity;
      readonly corruptionSources:readonly RegionCorruptionSource[];readonly groups:readonly RegionOrdinaryGroup[];
      readonly coverage:readonly RegionOrdinaryCoverage[];readonly shortfall:number;
      readonly routeCoveragePilot?:RegionRouteCoveragePilot};
const reject=(reason:Extract<RegionOrdinaryPopulationPlan,{status:'rejected'}>['reason']):RegionOrdinaryPopulationPlan=>
  Object.freeze({status:'rejected',reason});
const dist=(a:Readonly<Point>,b:Readonly<Point>)=>Math.hypot(a.x-b.x,a.y-b.y);
const copy=(p:Readonly<Point>)=>Object.freeze({x:p.x,y:p.y});
const pointGap=(p:Readonly<Point>,f:RegionReservedFootprint)=>Math.hypot(
  Math.max(0,f.x-p.x,p.x-f.x-f.width),Math.max(0,f.y-p.y,p.y-f.y-f.height));
const mix=(input:number)=>{
  let n=Math.imul(input^(input>>>16),0x7feb352d);
  n=Math.imul(n^(n>>>15),0x846ca68b);
  return (n^(n>>>16))>>>0;
};
interface HomeCandidate {
  readonly id:number;readonly point:Readonly<Point>;readonly biome:RegionBiome;readonly rank:number;
}

/** Recompute the density mask from the same upstream geometry (never trust
 * a detached mask). One conservative D4 component on the native raster
 * including ALL actual obstacle rectangles proves home-to-camp access.
 * The entire home rectangle is already dry terrain, and exact collision
 * checks prove actor and home clearance plus direct local member segments.
 * Greedy bounded seeded selection visits each eligible sample at most once;
 * prioritize rarer biomes then alternate between outstanding quotas. No
 * placement fallback outside the mask or over a quota. Missing capacity
 * is explicit per biome, not a reason to waive safety or imply optimal packing. */
export function planRegionOrdinaryPopulation(c:ActIRegionSiteCandidate,roads:RegionTradeRoadPlan,
  context:ContextPoiPlan,field:RegionFieldObjectPlan,events:RegionWorldEventPlan,
  routeCoverage?:RegionRouteCoverageRequest):RegionOrdinaryPopulationPlan{
  const density=planRegionPopulationDensity(c,roads,context,field,events);
  if(density.status!=='planned')return reject(density.reason);
  if(c.status!=='accepted'||roads.status!=='planned'||context.status!=='planned')return reject('detached-plan');
  const s=c.terrain.surface,{bounds,cellSize}=s,step=density.sampleSize,h=REGION_POPULATION_HOME_RADIUS+ACTOR_RADIUS,
    sites=c.sitePlan.sites,byId=new Map(sites.map(a=>[a.id,a])),camp=byId.get('camp')!,
    // These are already immutable, owned terrain and settlement rectangles.
    // Freeze the assembled list so navigation can use its existing broadphase.
    walls=Object.freeze([...s.barriers,...sites.flatMap(a=>a.settlementPads?.buildings.map(b=>b.obstacle)??[])]);
  // Conservatively cover positive intersections with all actual obstacle
  // rectangles. This deliberately does not install or alter the real raster.
  const touched=new Uint8Array(s.cells.length);
  for(const w of walls){
    if(![w.x,w.y,w.width,w.height].every(Number.isFinite)||w.width<=0||w.height<=0||
      w.x<0||w.y<0||w.x+w.width>bounds.width||w.y+w.height>bounds.height)return reject('invalid-obstacles');
    for(let row=Math.floor(w.y/cellSize);row<Math.ceil((w.y+w.height)/cellSize);row++)
      for(let col=Math.floor(w.x/cellSize);col<Math.ceil((w.x+w.width)/cellSize);col++)
        touched[row*s.columns+col]=1;
  }
  const graph=analyzeRegionSurfaceConnectivity({...s,cells:s.cells.map(a=>touched[a.id]&&!a.blocked?{...a,blocked:true}:a)}),
    component=graph.componentBySample[camp.sampleId]!,nav=createZoneNavigation(bounds,walls);
  if(component<0||!nav.canOccupy(camp.point,ACTOR_RADIUS))return reject('camp-access');
  // Explicit sources at existing resolved story sites only; provisional
  // strength/cost radii, no new POI or spontaneous environmental source.
  let corruption:ReturnType<typeof buildRegionCorruptionField>;
  try{corruption=buildRegionCorruptionField(c.biomes,[
    {id:'act1.corruption_site',kind:'ritual',point:byId.get('act1.corruption_site')!.point,radius:1100,strength:1},
    {id:'act1.crypt_entrance',kind:'crypt',point:byId.get('act1.crypt_entrance')!.point,radius:900,strength:.8}
  ]);}catch(e){if(e instanceof RangeError)return reject('invalid-corruption-source');throw e;}
  const settlements=sites.filter(a=>a.kind==='settlement').map(a=>a.footprint),
    graves=[...sites.filter(a=>a.id==='act1.abandoned_graveyard'||a.id==='act1.grave_warden'),
      ...context.sites.filter(a=>a.id==='act1.context.ruin')].map(a=>a.footprint),
    banditCamp=context.sites.find(a=>a.id==='act1.context.bandit_camp')?.footprint,
    nodes=new Map(roads.nodes.map(n=>[n.id,n.point])),
    mainSegments=roads.edges.map(e=>{
      const a=nodes.get(e.from),b=nodes.get(e.to);
      return a&&b?{x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),width:Math.abs(a.x-b.x),height:Math.abs(a.y-b.y)}:null;
    });
  if(mainSegments.some(a=>a===null))return reject('detached-plan');
  const seed=deriveRegionStreamSeed(c.worldSeed,'population'),bins=REGION_BIOMES.map(()=>[] as HomeCandidate[]);
  const cellId=(p:Readonly<Point>)=>Math.floor(p.y/cellSize)*s.columns+Math.floor(p.x/cellSize);
  for(let id=0;id<density.sampleStatus.length;id++){
    if(density.sampleStatus[id]!=='eligible')continue;
    const x=id%density.columns*step,y=Math.floor(id/density.columns)*step,
      point={x:x+Math.min(step,bounds.width-x)/2,y:y+Math.min(step,bounds.height-y)/2},
      biomeIndex=c.biomes.labels[cellId(point)]!,biome=REGION_BIOMES[biomeIndex]!;
    bins[biomeIndex]!.push({id,point,biome,rank:mix(seed^Math.imul(id+1,0x9e3779b1))});
  }
  for(const bin of bins)bin.sort((a,b)=>a.rank-b.rank||a.id-b.id);
  const stats=density.coverage.map(r=>({...r,consideredCount:0,placedGroups:0,
    accessRejectedCount:0,spacingRejectedCount:0,localRejectedCount:0})),
    cursors=new Array<number>(bins.length).fill(0),
    order=stats.map((r,i)=>({i,ratio:r.targetGroups?bins[i]!.length/r.targetGroups:Infinity}))
      .sort((a,b)=>a.ratio-b.ratio||a.i-b.i).map(a=>a.i);
  const groups:RegionOrdinaryGroup[]=[],policy=REGION_POPULATION_CONTEXT_POLICY;
  function makeGroup(a:HomeCandidate):RegionOrdinaryGroup|null{
    const p=a.point,corruptionIntensity=corruption.intensity[cellId(p)]!,
      settlementDistance=Math.min(...settlements.map(f=>pointGap(p,f))),
      graveDistance=Math.min(...graves.map(f=>pointGap(p,f))),
      roadDistance=mainSegments.reduce((n,f)=>Math.min(n,pointGap(p,f!)),Infinity),
      banditCampDistance=banditCamp?pointGap(p,banditCamp):null;
    const affinity:RegionPopulationAffinity=corruptionIntensity>=policy.cultistIntensity?'cultist':
      graveDistance<=policy.graveDistance?'undead':
      a.biome!=='highland'&&roadDistance<=policy.banditRoadDistance&&
      ((banditCampDistance!==null&&banditCampDistance<=policy.banditCampDistance)||a.rank%3===0)?'bandit':'fauna';
    const threat:RegionPopulationThreat=corruptionIntensity>=policy.highCorruptionIntensity||
      settlementDistance>=policy.highSettlementDistance?'high':
      settlementDistance<=policy.lowSettlementDistance&&corruptionIntensity<policy.cultistIntensity&&
      affinity!=='undead'?'low':'medium';
    const desired=threat==='low'?2:threat==='medium'?2+a.rank%2:3+a.rank%2,
      cx=Math.floor(p.x/CHUNK_SIZE),cy=Math.floor(p.y/CHUNK_SIZE),id='population-'+cx+'-'+cy+'-'+(a.id+1);
    // Keep clean beasts uncorrupted; wooded profiles bias spiders and
    // open meadow/scrub bias wolves. No new monster definition or stat scaling.
    const roster:readonly EnemyType[]=affinity!=='fauna'?REGION_POPULATION_ROSTERS[affinity]:
      corruptionIntensity>0?REGION_POPULATION_ROSTERS.fauna:
      a.biome==='deep-forest'?['spider','spider','wolf']:
      a.biome==='woodland'?['wolf','spider']:['wolf','wolf','spider'];
    const members:PopulationMember[]=[],rotation=(mix(a.rank^0x53504157)%16)*Math.PI/8,
      species=mix(a.rank^0x524f5354);
    for(let i=0;i<desired;i++){
      const theta=rotation+i*2*Math.PI/desired,
        spawn={x:p.x+Math.round(64*Math.cos(theta)),y:p.y+Math.round(64*Math.sin(theta))};
      if(dist(p,spawn)>REGION_POPULATION_HOME_RADIUS||
        !nav.canOccupy(spawn,ACTOR_RADIUS)||!nav.movementSegmentClear(p,spawn,walls,ACTOR_RADIUS)||
        !nav.movementSegmentClear(spawn,p,walls,ACTOR_RADIUS)||
        members.some(m=>dist(m.spawn,spawn)<REGION_POPULATION_MEMBER_GAP))return null;
      members.push(Object.freeze({id:id+'-'+(i+1),type:roster[(species+i)%roster.length]!,spawn:copy(spawn)}));
    }
    return Object.freeze({id,homeChunkId:'wilderness/'+cx+'/'+cy,homeSampleId:a.id,anchor:copy(p),
      homeFootprint:Object.freeze({x:p.x-h,y:p.y-h,width:2*h,height:2*h}),territoryRadius:REGION_POPULATION_HOME_RADIUS,
      biome:a.biome,affinity,threat,context:Object.freeze({corruptionIntensity,settlementDistance,graveDistance,
        roadDistance,banditCampDistance}),members:Object.freeze(members)});
  }
  // Alternate quota fills, each biome's deterministic list consumed once.
  // Rectangular gap, not just center distance, keeps entire home squares
  // disjoint. The gap also exceeds member clearance once actor margins
  // are included; cross-group spawn separation follows geometrically.
  let progressed=true;
  while(progressed){
    progressed=false;
    for(const i of order){
      const stat=stats[i]!,bin=bins[i]!;
      if(stat.placedGroups>=stat.targetGroups)continue;
      while(cursors[i]!<bin.length){
        const a=bin[cursors[i]!]!;cursors[i]=cursors[i]!+1;stat.consideredCount++;
        if(graph.componentBySample[a.id]!==component||!nav.canOccupy(a.point,h)){stat.accessRejectedCount++;continue;}
        if(groups.some(g=>Math.hypot(Math.max(0,Math.abs(a.point.x-g.anchor.x)-2*h),
          Math.max(0,Math.abs(a.point.y-g.anchor.y)-2*h))<REGION_POPULATION_GROUP_GAP)){
          stat.spacingRejectedCount++;continue;
        }
        const g=makeGroup(a);
        if(!g){stat.localRejectedCount++;continue;}
        groups.push(g);stat.placedGroups++;progressed=true;break;
      }
    }
  }
  groups.sort((a,b)=>a.homeSampleId-b.homeSampleId);
  let routeCoveragePilot:RegionRouteCoveragePilot|undefined;
  if(routeCoverage){
    // Reuse the canonical group factory and eligibility mask; never relocate
    // an unowned home or waive the original packing checks.
    const canonical=new Map(groups.map(g=>[g.id,g]));
    const baseline=routeCoverage.baseline.map(g=>{
      const original=canonical.get(g.id);
      if(!original||JSON.stringify(g)!==JSON.stringify(original))
        throw new RangeError('Route coverage baseline is not canonical');
      return original;
    });
    if(new Set(baseline.map(g=>g.id)).size!==baseline.length)
      throw new RangeError('Duplicate route coverage baseline');
    // Same exact geometry and index as the canonical packing pass.
    // The local planner never mutates this array or its rectangles.
    const pilotWalls=walls,pilotNav=nav;
    const homes=new Set(groups.map(g=>g.homeSampleId));
    // Keep every original ordinary home near the camp, including possible
    // introductory approaches, and never reuse a retired starter/boss slot.
    const candidates=bins.flat().filter(a=>!homes.has(a.id)&&dist(a.point,camp.point)>1800&&
      graph.componentBySample[a.id]===component);
    routeCoveragePilot=refineRouteCoverage(baseline,routeCoverage.protectedHomes,
      candidates,makeGroup,pilotNav,pilotWalls,sites,camp.point,h,routeCoverage.protectedCenters);
  }
  const coverage=Object.freeze(stats.map(r=>Object.freeze({...r,shortfall:r.targetGroups-r.placedGroups})));
  return Object.freeze({status:'planned',seed:c.worldSeed,terrainSeed:c.terrainSeed,density,
    corruptionSources:corruption.sources,groups:Object.freeze(groups),coverage,shortfall:density.targetGroups-groups.length,
    ...(routeCoveragePilot?{routeCoveragePilot}:{})});
}


// Working experimental limits, not release balance settings. Measure a
// conservative near-home engagement proxy along the actual walking route.
const ROUTE_SAMPLE_STEP=80,ROUTE_COVERAGE_RADIUS=180,ROUTE_MAX_SAMPLES=1024;
// Second pilot: prioritize a single long gap over adding repeated combat.
const ROUTE_MOVE_BUDGET=3,ROUTE_MIN_GAP_SAMPLES=12,ROUTE_MIN_SPLIT_GAIN=3;
const ROUTE_HOME_SEPARATION=440,ROUTE_SPECIAL_SEPARATION=600;
const ROUTE_IDS=['camp','act1.corruption_site','act1.tainted_beasts','act1.abandoned_graveyard',
  'act1.grave_warden','act1.evidence_lead','act1.crypt_entrance','camp'] as const;
function refineRouteCoverage(baseline:readonly RegionOrdinaryGroup[],protectedHomes:readonly RegionReservedFootprint[],
  candidates:readonly HomeCandidate[],makeGroup:(a:HomeCandidate)=>RegionOrdinaryGroup|null,
  nav:ReturnType<typeof createZoneNavigation>,walls:readonly Obstacle[],
  sites:Extract<ActIRegionSiteCandidate,{status:'accepted'}>['sitePlan']['sites'],
  camp:Readonly<Point>,h:number,protectedCenters:readonly Readonly<Point>[]):RegionRouteCoveragePilot{
  const budget=Math.min(ROUTE_MOVE_BUDGET,Math.floor(baseline.length*.08));
  const result=(groups:readonly RegionOrdinaryGroup[],samples:number,before:number,after:number,
    moves:RegionRouteCoveragePilot['moves'],status:RegionRouteCoveragePilot['status'],
    longestGapBefore=0,longestGapAfter=0):RegionRouteCoveragePilot=>
    Object.freeze({groups:Object.freeze([...groups].sort((a,b)=>a.homeSampleId-b.homeSampleId)),
      routeSamples:samples,coveredBefore:before,coveredAfter:after,budget,status,
      longestGapBefore,longestGapAfter,moves:Object.freeze([...moves])});
  const byId=new Map(sites.map(s=>[s.id,s])),samples:(Point&{leg:number;ordinal:number})[]=[];
  const sanctuaries=sites.flatMap(s=>s.kind==='settlement'&&s.settlementPads?
    [{center:s.point,radius:s.id==='camp'?CAMP_RADIUS:
      Math.min(s.settlementPads.halfWidth,s.settlementPads.halfHeight)}]:[]);
  for(let leg=1;leg<ROUTE_IDS.length;leg++){
    const from=byId.get(ROUTE_IDS[leg-1]!)!.point,to=byId.get(ROUTE_IDS[leg]!)!.point;
    const path=nav.findMovementPath(from,to,ACTOR_RADIUS);
    if(!path.length||dist(path.at(-1)!,to)>1e-8)
      return result(baseline,0,0,0,[],'route-unavailable');
    let previous=from,carry=0,ordinal=0;
    for(const next of path){
      if(!nav.movementSegmentClear(previous,next,walls,ACTOR_RADIUS))
        return result(baseline,0,0,0,[],'route-unavailable');
      const length=dist(previous,next);
      if(length>0){
        for(let d=ROUTE_SAMPLE_STEP-carry;d<=length;d+=ROUTE_SAMPLE_STEP){
          const p={x:previous.x+(next.x-previous.x)*d/length,
            y:previous.y+(next.y-previous.y)*d/length};
          ordinal++;
          if(!sanctuaries.some(s=>dist(s.center,p)<=s.radius))samples.push({...p,leg,ordinal});
          if(samples.length>ROUTE_MAX_SAMPLES)return result(baseline,0,0,0,[],'route-unavailable');
        }
        carry=(carry+length)%ROUTE_SAMPLE_STEP;
      }
      previous=next;
    }
  }
  if(!samples.length)return result(baseline,0,0,0,[],'route-unavailable');
  const cover=(g:RegionOrdinaryGroup,indices:readonly number[]):number[]=>indices.filter(i=>{
    const p=samples[i]!;
    return dist(p,g.anchor)<=ROUTE_COVERAGE_RADIUS&&g.members.some(m=>
      dist(p,m.spawn)<=ENEMY_DEFINITIONS[m.type].aggro&&nav.movementSegmentClear(m.spawn,p,walls,ACTOR_RADIUS));
  });
  const indices=samples.map((_,i)=>i),covered=new Set<number>(),donors=new Map<string,RegionOrdinaryGroup>(),
    groups=[...baseline];
  for(const g of baseline){
    const hits=cover(g,indices);
    for(const i of hits)covered.add(i);
    if(!hits.length&&dist(g.anchor,camp)>1800)donors.set(g.id,g);
  }
  // Gaps cannot cross a leg boundary or an excluded sanctuary sample.
  function gaps():number[][]{
    const runs:number[][]=[];
    let current:number[]=[];
    for(const i of indices){
      const p=samples[i]!,last=current.length?samples[current[current.length-1]!]!:undefined;
      if(covered.has(i)||(last&&(p.leg!==last.leg||p.ordinal!==last.ordinal+1))){
        if(current.length)runs.push(current);
        current=[];
      }
      if(!covered.has(i))current.push(i);
    }
    if(current.length)runs.push(current);
    return runs.sort((a,b)=>b.length-a.length||a[0]!-b[0]!);
  }
  const before=covered.size,uncovered=indices.filter(i=>!covered.has(i)),
    longestBefore=gaps()[0]?.length??0;
  const composition=(g:RegionOrdinaryGroup)=>[g.biome,g.affinity,g.threat,
    g.members.map(m=>m.type).sort().join(',')].join('|');
  const donorKinds=new Set([...donors.values()].map(composition));
  const gap=(a:RegionReservedFootprint,b:RegionReservedFootprint)=>Math.hypot(
    Math.max(0,a.x-b.x-b.width,b.x-a.x-a.width),Math.max(0,a.y-b.y-b.height,b.y-a.y-a.height));
  // Generate only candidates that could add uncovered route samples and can
  // replace a completely off-route group with identical ecology/composition.
  const available:{g:RegionOrdinaryGroup;hits:number[];rank:number;kind:string}[]=[];
  for(const a of candidates){
    const nearby=uncovered.filter(i=>dist(samples[i]!,a.point)<=ROUTE_COVERAGE_RADIUS);
    if(!nearby.length||!nav.canOccupy(a.point,h)||
      protectedCenters.some(p=>dist(p,a.point)<ROUTE_SPECIAL_SEPARATION))continue;
    const g=makeGroup(a);
    if(!g||protectedHomes.some(f=>gap(f,g.homeFootprint)<REGION_POPULATION_GROUP_GAP))continue;
    const kind=composition(g);
    if(!donorKinds.has(kind))continue;
    const hits=cover(g,nearby);
    if(hits.length)available.push({g,hits,rank:a.rank,kind});
  }
  const moves:{fromId:string;toId:string;gain:number}[]=[],usedLegs=new Set<number>();
  // Split a long uncovered run instead of maximizing total combat exposure.
  // Never introduce overlapping ordinary live leash circles (2 * 220),
  // never place a new home near a special encounter and at most one moved
  // group per affected leg. Fewer than three safe moves is acceptable.
  while(moves.length<budget){
    let best:{candidate:typeof available[number];donor:RegionOrdinaryGroup;gain:number;
      split:number;affectedLegs:number[]}|undefined;
    for(const run of gaps()){
      if(run.length<ROUTE_MIN_GAP_SAMPLES)break;
      if(usedLegs.has(samples[run[0]!]!.leg))continue;
      for(const candidate of available){
        const {g,hits,kind}=candidate,added=hits.filter(i=>!covered.has(i)),gain=added.length;
        if(!gain||groups.some(x=>x.id===g.id))continue;
        const affectedLegs=[...new Set(hits.map(i=>samples[i]!.leg))];
        if(affectedLegs.some(leg=>usedLegs.has(leg)))continue;
        const hitSet=new Set(added);
        let longest=0,remaining=0,insideHits=0;
        for(const i of run){
          if(hitSet.has(i)){insideHits++;remaining=0;}
          else {remaining++;longest=Math.max(longest,remaining);}
        }
        const split=run.length-longest;
        if(!insideHits||split<ROUTE_MIN_SPLIT_GAIN)continue;
        const conflicts=groups.filter(x=>gap(x.homeFootprint,g.homeFootprint)<REGION_POPULATION_GROUP_GAP||
          dist(x.anchor,g.anchor)<ROUTE_HOME_SEPARATION);
        if(conflicts.length>1)continue;
        const eligible=[...donors.values()].filter(d=>composition(d)===kind&&
          (!conflicts.length||d.id===conflicts[0]!.id));
        eligible.sort((a,b)=>a.homeSampleId-b.homeSampleId);
        const donor=eligible[0];
        if(!donor)continue;
        // First split the selected longest gap as evenly as possible. On
        // ties prefer fewer incidental exposures, then deterministic rank.
        if(best&&(split<best.split||split===best.split&&(gain>best.gain||
          gain===best.gain&&(candidate.rank>best.candidate.rank||candidate.rank===best.candidate.rank&&
            g.homeSampleId>=best.candidate.g.homeSampleId))))continue;
        best={candidate,donor,gain,split,affectedLegs};
      }
      if(best)break;
    }
    if(!best)break;
    const {candidate,donor,gain,affectedLegs}=best;
    groups.splice(groups.findIndex(g=>g.id===donor.id),1,candidate.g);
    donors.delete(donor.id);
    for(const i of candidate.hits)covered.add(i);
    for(const leg of affectedLegs)usedLegs.add(leg);
    moves.push(Object.freeze({fromId:donor.id,toId:candidate.g.id,gain}));
  }
  return result(groups,samples.length,before,covered.size,moves,'measured',longestBefore,gaps()[0]?.length??0);
}
