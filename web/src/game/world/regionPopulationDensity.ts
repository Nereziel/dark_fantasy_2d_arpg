// MIT — #208 WG6a: sample-derived ordinary population capacity on the
// owning candidate. No enemy creation, runtime safe zones or activation.
import type {Point} from '../core/types';
import {ACT_I_REGION_SITE_SPECS,actIRegionSiteDisplacementLimit,type ActIRegionSiteCandidate} from './actIRegionSites';
import {regionCandidateTerrainSeed,REGION_CANDIDATE_MAX_ATTEMPTS} from './regionCandidateAcceptance';
import {REGION_BIOMES,type RegionBiome} from './regionBiomes';
import {REGION_CONTEXT_POI_SPECS,REGION_FIELD_RESERVATION_SPECS,REGION_EVENT_RESERVATION_SPECS,
  type ContextPoiPlan,type ContextPoiAttempt,type ContextPoiReservation} from './regionContextPois';
import {REGION_FIELD_OBJECT_SITE_IDS,type RegionFieldObjectPlan} from './regionFieldObjects';
import type {RegionWorldEventPlan} from './regionWorldEvents';
import {WORLD_OBJECTS} from './interactables';
import {regionSiteFootprintsSeparated,type RegionReservedSite,type RegionReservedFootprint} from './regionSiteReservations';
import {analyzeRegionSurfaceConnectivity} from './regionSurfaceConnectivity';
import {createRegionSiteFootprintTest} from './regionSuitability';
import type {RegionTradeRoadPlan} from './regionTradeRoads';
import {ACTOR_RADIUS} from './navigation';

export const REGION_POPULATION_SAMPLE_SIZE=40;
export const REGION_POPULATION_HOME_RADIUS=96;
export const REGION_POPULATION_ROAD_GAP=40;
export const REGION_POPULATION_HUNT_HALF_EXTENT=240+ACTOR_RADIUS;
// Working groups per million eligible sampled world-unit², not a balance
// guarantee or an independent packing/capacity proof.
export const REGION_POPULATION_DENSITY:Readonly<Record<RegionBiome,number>>=Object.freeze({
  'dry-scrub':12,meadow:16,woodland:20,'deep-forest':24,wetland:0,highland:6,'water-reservation':0
});
export type RegionPopulationSampleStatus='component'|'biome'|'terrain'|'reserved'|'road'|'eligible';
export interface RegionPopulationReservation {
  readonly siteId:string;
  readonly footprint:RegionReservedFootprint;
  readonly buffer:number;
}
export interface RegionPopulationCoverage {
  readonly biome:RegionBiome;
  readonly sampleCount:number;
  readonly sampledArea:number;
  readonly eligibleSampleCount:number;
  readonly eligibleSampledArea:number;
  readonly targetGroups:number;
}
type Rejection='site-rejected'|'road-rejected'|'context-skipped'|'field-rejected'|'event-rejected'|'detached-plan';
export type RegionPopulationDensityPlan=
  | {readonly status:'rejected';readonly reason:Rejection}
  | {readonly status:'planned';readonly worldSeed:number;readonly terrainSeed:number;readonly sampleSize:40;
      readonly columns:number;readonly rows:number;readonly sampleStatus:readonly RegionPopulationSampleStatus[];
      readonly reservations:readonly RegionPopulationReservation[];
      readonly coverage:readonly RegionPopulationCoverage[];readonly targetGroups:number};
type CatalogueSpec=Pick<RegionReservedSite,'id'|'kind'|'minGap'>&{readonly halfWidth:number;readonly halfHeight:number};
interface Segment {readonly minX:number;readonly maxX:number;readonly minY:number;readonly maxY:number;}
const same=(a:Readonly<Point>,b:Readonly<Point>)=>a.x===b.x&&a.y===b.y;
const reject=(reason:Rejection):RegionPopulationDensityPlan=>Object.freeze({status:'rejected',reason});
const finiteFootprint=(f:RegionReservedFootprint)=>[f.x,f.y,f.width,f.height].every(Number.isFinite)&&f.width>0&&f.height>0;
const rectGap=(p:Readonly<Point>,h:number,f:RegionReservedFootprint)=>Math.hypot(
  Math.max(0,f.x-p.x-h,p.x-h-f.x-f.width),Math.max(0,f.y-p.y-h,p.y-h-f.y-f.height));

/** Density measurement on a conservative 40-unit sample lattice. A home
 * center must belong to the mandatory sites' actual sampled component,
 * have a dry exploration-quality square of half extent homeRadius + actor
 * radius, and clear every protected rectangle and actual road/trail edge.
 * Center biome determines the working density; each clipped sample counts
 * once. This is sampled eligible-center area, not exact traversable polygon
 * area, not independently packable territory area, and not a runtime leash.
 * The next placement stage must still prove group separation, exact paths,
 * protected starter/quest rosters and runtime movement restrictions. */
export function planRegionPopulationDensity(c:ActIRegionSiteCandidate,roads:RegionTradeRoadPlan,
  context:ContextPoiPlan,field:RegionFieldObjectPlan,events:RegionWorldEventPlan):RegionPopulationDensityPlan{
  if(c.status!=='accepted')return reject('site-rejected');
  if(roads.status!=='planned')return reject('road-rejected');
  if(context.status!=='planned')return reject('context-skipped');
  if(field.status!=='planned')return reject('field-rejected');
  if(events.status!=='planned')return reject('event-rejected');
  const s=c.terrain.surface,{bounds}=s,step=REGION_POPULATION_SAMPLE_SIZE,
    columns=Math.ceil(bounds.width/step),rows=Math.ceil(bounds.height/step),count=columns*rows;
  if(!Number.isSafeInteger(c.worldSeed)||c.worldSeed<0||c.worldSeed>0xffffffff||
    !Number.isSafeInteger(c.selectedAttempt)||c.selectedAttempt<0||c.selectedAttempt>=REGION_CANDIDATE_MAX_ATTEMPTS||
    c.terrainSeed!==regionCandidateTerrainSeed(c.worldSeed,c.selectedAttempt)||
    c.attempts[c.selectedAttempt]?.terrainSeed!==c.terrainSeed||c.attempts[c.selectedAttempt]?.failure!==null||
    c.biomes.surface!==s||c.biomes.worldSeed!==c.worldSeed||c.biomes.terrainSeed!==c.terrainSeed||
    s.seed!==c.terrainSeed||c.bounds.width!==bounds.width||c.bounds.height!==bounds.height||
    field.worldSeed!==c.worldSeed||field.terrainSeed!==c.terrainSeed||events.worldSeed!==c.worldSeed||events.terrainSeed!==c.terrainSeed||
    !Number.isSafeInteger(count)||count<=0||count>30000||
    c.biomes.labels.length!==s.cells.length||c.biomes.labels.some(v=>!Number.isSafeInteger(v)||v<0||v>=REGION_BIOMES.length))
    return reject('detached-plan');
  const g=analyzeRegionSurfaceConnectivity(s),points=Array.from({length:count},(_,id)=>{
    const x=id%columns*step,y=Math.floor(id/columns)*step;
    return {x:x+Math.min(step,bounds.width-x)/2,y:y+Math.min(step,bounds.height-y)/2};
  });
  const sites=c.sitePlan.sites,ids=new Set<string>();
  const validSite=(a:RegionReservedSite,spec:CatalogueSpec):boolean=>{
    const f=a.footprint,p=points[a.sampleId];
    return !!p&&same(p,a.point)&&g.componentBySample[a.sampleId]===c.sitePlan.componentId&&
      a.id===spec.id&&a.kind===spec.kind&&a.minGap===spec.minGap&&!ids.has(a.id)&&
      finiteFootprint(f)&&f.x===p.x-spec.halfWidth&&f.y===p.y-spec.halfHeight&&
      f.width===2*spec.halfWidth&&f.height===2*spec.halfHeight&&
      f.x>=0&&f.y>=0&&f.x+f.width<=bounds.width&&f.y+f.height<=bounds.height;
  };
  if(sites.length!==ACT_I_REGION_SITE_SPECS.length)return reject('detached-plan');
  for(const a of sites){
    const spec=ACT_I_REGION_SITE_SPECS.find(x=>x.id===a.id);
    if(!spec||!validSite(a,spec))return reject('detached-plan');
    const requested={x:spec.anchor.x*bounds.width,y:spec.anchor.y*bounds.height};
    if(!same(a.requestedPoint,requested)||a.displacement!==Math.hypot(a.point.x-requested.x,a.point.y-requested.y)||
      a.displacement>actIRegionSiteDisplacementLimit(c,spec)||(a.kind==='settlement'&&(!a.settlementPads||a.settlementPads.id!==a.id||
      !same(a.settlementPads.center,a.point)||a.settlementPads.halfWidth*2!==a.footprint.width||
      a.settlementPads.halfHeight*2!==a.footprint.height)))return reject('detached-plan');
    ids.add(a.id);
  }
  const towns=sites.filter(a=>a.kind==='settlement');
  if(roads.settlements.length!==towns.length||towns.some(a=>roads.settlements.filter(t=>t.id===a.id&&t.nodeId===a.sampleId).length!==1))
    return reject('detached-plan');
  const validCatalogue=(prior:readonly ContextPoiReservation[],evidence:readonly ContextPoiAttempt[],
    specs:readonly CatalogueSpec[],required:boolean):boolean=>{
    if(prior.length>specs.length||(required&&prior.length!==specs.length)||evidence.length!==specs.length)return false;
    for(const spec of specs){
      const matches=prior.filter(a=>a.id===spec.id),attempts=evidence.filter(e=>e.id===spec.id),a=matches[0],e=attempts[0];
      if(matches.length>1||attempts.length!==1||!e)return false;
      if(!a){if(required||e.status!=='omitted')return false;continue;}
      if(e.status!=='placed'||e.sampleId!==a.sampleId||!validSite(a,spec)||a.displacement!==0||!same(a.requestedPoint,a.point))
        return false;
      ids.add(a.id);
    }
    return true;
  };
  if(!validCatalogue(context.sites,context.evidence,REGION_CONTEXT_POI_SPECS,false)||
    !validCatalogue(field.objects.map(o=>o.site),field.evidence,REGION_FIELD_RESERVATION_SPECS,true)||
    !validCatalogue(events.events.map(e=>e.site),events.evidence,REGION_EVENT_RESERVATION_SPECS,true))
    return reject('detached-plan');
  if(field.objects.length!==WORLD_OBJECTS.length||WORLD_OBJECTS.some(legacy=>{
    const matches=field.objects.filter(o=>o.object.id===legacy.id),a=matches[0];
    return matches.length!==1||!a||a.site.id!==REGION_FIELD_OBJECT_SITE_IDS[legacy.id]||!same(a.object.position,a.site.point);
  })||events.events.length!==2||REGION_EVENT_RESERVATION_SPECS.some(spec=>{
    const matches=events.events.filter(e=>e.event.id===spec.id),a=matches[0];
    return matches.length!==1||!a||a.site.id!==spec.id||!same(a.event.position,a.site.point)||a.feature.id!==spec.id||
      !same(a.feature.position,a.site.point)||a.event.enemySpawns.length!==2;
  }))return reject('detached-plan');
  const previous=[...context.sites,...field.objects.map(o=>o.site),...events.events.map(e=>e.site)],
    all=[...sites,...previous].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
  for(let i=0;i<all.length;i++)for(let j=i+1;j<all.length;j++)
    if(!regionSiteFootprintsSeparated(all[i]!,all[j]!))return reject('detached-plan');
  const nodes=new Map<number,Readonly<Point>>(),edgeIds=new Set<string>(),segments:Segment[]=[];
  for(const n of [...roads.nodes,...(roads.secondary?.nodes??[])]){
    if(nodes.has(n.id)||!Number.isSafeInteger(n.id)||!points[n.id]||!same(n.point,points[n.id]!))return reject('detached-plan');
    nodes.set(n.id,n.point);
  }
  if(towns.some(a=>!nodes.has(a.sampleId))||!roads.edges.length)return reject('detached-plan');
  for(const e of [...roads.edges,...(roads.secondary?.edges??[])]){
    const a=nodes.get(e.from),b=nodes.get(e.to),key=e.from+':'+e.to;
    if(!a||!b||e.from>=e.to||edgeIds.has(key)||
      !((e.to-e.from===1&&Math.floor(e.from/columns)===Math.floor(e.to/columns))||e.to-e.from===columns)||
      e.length!==Math.hypot(a.x-b.x,a.y-b.y))return reject('detached-plan');
    edgeIds.add(key);
    segments.push({minX:Math.min(a.x,b.x),maxX:Math.max(a.x,b.x),minY:Math.min(a.y,b.y),maxY:Math.max(a.y,b.y)});
  }
  const requiredIds=new Set(sites.map(a=>a.id));
  const reservations=Object.freeze(all.map(a=>{
    const h=REGION_POPULATION_HUNT_HALF_EXTENT,
      footprint=a.id==='act1.tainted_beasts'?{x:a.point.x-h,y:a.point.y-h,width:2*h,height:2*h}:{...a.footprint};
    const buffer=a.kind==='settlement'?100:a.id==='act1.tainted_beasts'?40:requiredIds.has(a.id)?80:40;
    return Object.freeze({siteId:a.id,footprint:Object.freeze(footprint),buffer});
  }));
  const clear=createRegionSiteFootprintTest(c.biomes,'exploration'),h=REGION_POPULATION_HOME_RADIUS+ACTOR_RADIUS;
  const coverage=REGION_BIOMES.map(biome=>({biome,sampleCount:0,sampledArea:0,eligibleSampleCount:0,eligibleSampledArea:0}));
  const sampleStatus:RegionPopulationSampleStatus[]=[];
  for(let id=0;id<count;id++){
    const p=points[id]!,col=id%columns,row=Math.floor(id/columns),
      area=Math.min(step,bounds.width-col*step)*Math.min(step,bounds.height-row*step),
      biomeId=c.biomes.labels[Math.floor(p.y/s.cellSize)*s.columns+Math.floor(p.x/s.cellSize)]!,
      stats=coverage[biomeId]!;
    stats.sampleCount++;stats.sampledArea+=area;
    let status:RegionPopulationSampleStatus;
    if(g.componentBySample[id]!==c.sitePlan.componentId)status='component';
    else if(!REGION_POPULATION_DENSITY[stats.biome])status='biome';
    else if(!clear(p,h,h))status='terrain';
    else if(reservations.some(r=>rectGap(p,h,r.footprint)<r.buffer))status='reserved';
    else if(segments.some(e=>Math.hypot(Math.max(0,e.minX-p.x-h,p.x-h-e.maxX),
      Math.max(0,e.minY-p.y-h,p.y-h-e.maxY))<REGION_POPULATION_ROAD_GAP))status='road';
    else {status='eligible';stats.eligibleSampleCount++;stats.eligibleSampledArea+=area;}
    sampleStatus.push(status);
  }
  const density=Object.freeze(coverage.map(r=>Object.freeze({...r,
    targetGroups:Math.round(r.eligibleSampledArea*REGION_POPULATION_DENSITY[r.biome]/1e6)})));
  return Object.freeze({status:'planned',worldSeed:c.worldSeed,terrainSeed:c.terrainSeed,sampleSize:step,columns,rows,
    sampleStatus:Object.freeze(sampleStatus),reservations,coverage:density,targetGroups:density.reduce((n,r)=>n+r.targetGroups,0)});
}
