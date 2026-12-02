// MIT — #208 WG5a: optional contextual reservations after the mandatory site
// and trade-road plans. No relocation, structure/spawn/portal installation,
// quest identity changes, terrain editing or new road/crossing permissions.
import type { Point } from '../core/types';
import { deriveRegionStreamSeed } from './macroGeography';
import { REGION_BIOMES,type RegionBiomeField,type RegionLandBiome } from './regionBiomes';
import { createRegionSiteFootprintTest } from './regionSuitability';
import { analyzeRegionSurfaceConnectivity } from './regionSurfaceConnectivity';
import { auditRegionSettlementPads } from './regionSettlementPads';
import { regionSiteFootprintsSeparated,type AcceptedRegionSitePlan,type RegionReservedSite,type RegionReservedFootprint } from './regionSiteReservations';
import { MAX_TRADE_ROAD_SAMPLES,type RegionTradeRoadPlan,type PlannedRegionTradeRoads,type TradeRoadEdge,type TradeRoadNode } from './regionTradeRoads';

export const CONTEXT_POI_ROAD_GAP=40;
export const DEFAULT_CONTEXT_POI_AUDIT_ATTEMPTS=4;
export const MAX_CONTEXT_POI_AUDIT_ATTEMPTS=12;
interface ContextPoiSpec {
  readonly id:string;
  readonly kind:'exploration'|'camp';
  readonly halfWidth:number;readonly halfHeight:number;readonly minGap:number;
  readonly biomes:readonly RegionLandBiome[];
  readonly roadMin:number;readonly roadMax:number;readonly roadPreferred:number;
  readonly settlementMin:number;readonly settlementMax:number;readonly settlementPreferred:number;
}
// Working design ranges in world units. Settlement distance is measured
// from center to the existing envelope, road distance to the main/loop
// centerline. Ruin proximity is an authored context proxy, not historical
// simulation; bandit distance is not a certified runtime safe-zone radius.
export const REGION_CONTEXT_POI_SPECS=Object.freeze([
  Object.freeze({id:'act1.context.ruin',kind:'exploration',halfWidth:70,halfHeight:60,minGap:80,
    biomes:Object.freeze(['dry-scrub','meadow','woodland'] as const),
    roadMin:120,roadMax:560,roadPreferred:240,settlementMin:120,settlementMax:900,settlementPreferred:440}),
  Object.freeze({id:'act1.context.shrine',kind:'exploration',halfWidth:40,halfHeight:40,minGap:80,
    biomes:Object.freeze(['dry-scrub','meadow','woodland','deep-forest'] as const),
    roadMin:100,roadMax:360,roadPreferred:160,settlementMin:80,settlementMax:800,settlementPreferred:320}),
  Object.freeze({id:'act1.context.bandit_camp',kind:'camp',halfWidth:80,halfHeight:60,minGap:80,
    biomes:Object.freeze(['dry-scrub','meadow','woodland','deep-forest'] as const),
    roadMin:160,roadMax:600,roadPreferred:280,settlementMin:320,settlementMax:1200,settlementPreferred:720})
] as const satisfies readonly ContextPoiSpec[]);
/** Separate required legacy object identities; never aliases for the
 * optional contextual shrine or ruin. Working distances in world units. */
export const REGION_FIELD_RESERVATION_SPECS=Object.freeze([
  Object.freeze({id:'act1.field.soul-shrine',kind:'exploration',halfWidth:80,halfHeight:80,minGap:80,
    biomes:Object.freeze(['dry-scrub','meadow','woodland','deep-forest'] as const),
    roadMin:140,roadMax:640,roadPreferred:220,settlementMin:120,settlementMax:1200,settlementPreferred:640}),
  Object.freeze({id:'act1.field.field-chest',kind:'exploration',halfWidth:72,halfHeight:72,minGap:80,
    biomes:Object.freeze(['dry-scrub','meadow','woodland','deep-forest'] as const),
    roadMin:140,roadMax:800,roadPreferred:320,settlementMin:180,settlementMax:1500,settlementPreferred:540})
] as const satisfies readonly ContextPoiSpec[]);
/** Separate finite event slots. The 120 half extent contains the
 * 92-unit trigger and its actor margin; no additional collision shape. */
export const REGION_EVENT_RESERVATION_SPECS=Object.freeze([
  Object.freeze({id:'wild.event.1',kind:'camp',halfWidth:120,halfHeight:120,minGap:80,
    biomes:Object.freeze(['dry-scrub','meadow','woodland'] as const),
    roadMin:200,roadMax:900,roadPreferred:320,settlementMin:400,settlementMax:1700,settlementPreferred:800}),
  Object.freeze({id:'wild.event.2',kind:'camp',halfWidth:120,halfHeight:120,minGap:80,
    biomes:Object.freeze(['dry-scrub','meadow','woodland','deep-forest'] as const),
    roadMin:240,roadMax:1100,roadPreferred:520,settlementMin:400,settlementMax:1900,settlementPreferred:1000})
] as const satisfies readonly ContextPoiSpec[]);
export interface ContextPoiEvidence {
  readonly biome:RegionLandBiome;
  readonly roadDistance:number;
  readonly settlementDistance:number;
  readonly roadGap:number;
  readonly nearestSettlementId:string;
  /** Lower is preferred; relative contextual score, not a balance rating. */
  readonly score:number;
}
export interface ContextPoiReservation extends RegionReservedSite {
  readonly context:ContextPoiEvidence;
}
interface ContextPoiAttemptBase {
  readonly id:string;
  readonly candidateCount:number;
  readonly spacingEligibleCount:number;
  readonly auditAttempts:number;
}
export type ContextPoiAttempt=ContextPoiAttemptBase&
  ({readonly status:'placed';readonly sampleId:number}|{readonly status:'omitted';
    readonly reason:'no-context-candidate'|'spacing-conflict'|'audit-budget'|'audit-rejected'});
export type ContextPoiPlan=
  | {readonly status:'skipped';readonly reason:'road-network-rejected'}
  | {readonly status:'planned';readonly sites:readonly ContextPoiReservation[];readonly evidence:readonly ContextPoiAttempt[]};
export interface ContextPoiOptions {
  readonly maxAuditAttemptsPerSite?:number;
}
interface RoadSegment {readonly x0:number;readonly x1:number;readonly y0:number;readonly y1:number;}
interface Choice {readonly site:ContextPoiReservation;readonly rank:number;}
function rectDistance(p:Readonly<Point>,f:RegionReservedFootprint):number{
  return Math.hypot(Math.max(0,f.x-p.x,p.x-f.x-f.width),Math.max(0,f.y-p.y,p.y-f.y-f.height));
}
function segmentDistance(p:Readonly<Point>,e:RoadSegment):number{
  return Math.hypot(Math.max(0,e.x0-p.x,p.x-e.x1),Math.max(0,e.y0-p.y,p.y-e.y1));
}
function segmentGap(f:RegionReservedFootprint,e:RoadSegment):number{
  return Math.hypot(Math.max(0,e.x0-f.x-f.width,f.x-e.x1),Math.max(0,e.y0-f.y-f.height,f.y-e.y1));
}
function tieRank(seed:number,id:string,sampleId:number):number{
  let h=seed^Math.imul(sampleId,0x9e3779b9);
  for(let i=0;i<id.length;i++)h=Math.imul(h^id.charCodeAt(i),0x01000193);
  return (h^(h>>>16))>>>0;
}
function roadGeometry(roads:PlannedRegionTradeRoads,points:readonly Readonly<Point>[],columns:number){
  const nodes=new Map<number,Readonly<Point>>(),keys=new Set<string>();
  const register=(n:TradeRoadNode):void=>{
    const p=points[n.id];
    if(!Number.isSafeInteger(n.id)||!p||nodes.has(n.id)||n.point.x!==p.x||n.point.y!==p.y)
      throw new RangeError('Detached context road node');
    nodes.set(n.id,n.point);
  };
  roads.nodes.forEach(register);roads.secondary?.nodes.forEach(register);
  const segment=(e:TradeRoadEdge):RoadSegment=>{
    const a=nodes.get(e.from),b=nodes.get(e.to),key=e.from+':'+e.to;
    if(!a||!b||e.from>=e.to||keys.has(key)||
      !((e.to-e.from===1&&Math.floor(e.from/columns)===Math.floor(e.to/columns))||e.to-e.from===columns)||
      e.length!==Math.hypot(b.x-a.x,b.y-a.y))
      throw new RangeError('Detached context road edge');
    keys.add(key);
    return {x0:Math.min(a.x,b.x),x1:Math.max(a.x,b.x),y0:Math.min(a.y,b.y),y1:Math.max(a.y,b.y)};
  };
  const main=roads.edges.map(segment),secondary=roads.secondary?.edges.map(segment)??[];
  if(!main.length)throw new RangeError('Empty context road graph');
  return {main,all:[...main,...secondary]};
}

/** Enumerate the owning sample40 lattice once per catalogue entry.
 * Pre-filter the exact footprint and center biome, nearest settlement
 * envelope, main-road proximity, and spacing to every mandatory site.
 * Keep at least a 40-unit rectangle-to-centerline gap from ALL published
 * road/trail edges. Existing roads, sites and their reserved identities
 * are immutable; the caller must supply them from the same candidate.
 *
 * In fixed semantic catalogue order, rank by preferred distances and
 * the isolated features stream tie-breaker, then check spacing against
 * previously accepted optional sites. Bounded exact access audit includes
 * all required centers and all proposed settlement obstacles. Optional
 * failures are evidence, not rejection of the base region. Greedy,
 * deterministic proposal only, not a maximum-cardinality optimizer.
 */
export function planRegionContextPois(field:RegionBiomeField,sitePlan:AcceptedRegionSitePlan,
  roads:RegionTradeRoadPlan,options:ContextPoiOptions={}):ContextPoiPlan{
  return planCatalogue(field,sitePlan,roads,options,REGION_CONTEXT_POI_SPECS,[]);
}
/** Explicit field catalogue after the existing optional proposals. Do not
 * move or overwrite a previously reserved POI. Caller owns the same region.
 * The object stage interprets an omitted field slot as atomic rejection. */
export function planRegionFieldReservations(field:RegionBiomeField,sitePlan:AcceptedRegionSitePlan,
  roads:RegionTradeRoadPlan,context:Extract<ContextPoiPlan,{status:'planned'}>,options:ContextPoiOptions={}):ContextPoiPlan{
  const previous=context.sites;
  validatePriorReservations(field,sitePlan.sites,previous,context.evidence,REGION_CONTEXT_POI_SPECS);
  return planCatalogue(field,sitePlan,roads,options,REGION_FIELD_RESERVATION_SPECS,previous);
}

/** Plan events after both field objects, protecting all accepted footprints.
 * Omitted event slots are explicit and cannot substitute other POIs. */
export function planRegionEventReservations(field:RegionBiomeField,sitePlan:AcceptedRegionSitePlan,
  roads:RegionTradeRoadPlan,context:Extract<ContextPoiPlan,{status:'planned'}>,
  fieldSites:readonly ContextPoiReservation[],fieldEvidence:readonly ContextPoiAttempt[],
  options:ContextPoiOptions={}):ContextPoiPlan{
  validatePriorReservations(field,sitePlan.sites,context.sites,context.evidence,REGION_CONTEXT_POI_SPECS);
  if(fieldSites.length!==REGION_FIELD_RESERVATION_SPECS.length)throw new RangeError('Missing field reservation');
  validatePriorReservations(field,[...sitePlan.sites,...context.sites],fieldSites,fieldEvidence,REGION_FIELD_RESERVATION_SPECS);
  return planCatalogue(field,sitePlan,roads,options,REGION_EVENT_RESERVATION_SPECS,[...context.sites,...fieldSites]);
}

function validatePriorReservations(field:RegionBiomeField,required:readonly RegionReservedSite[],
  previous:readonly ContextPoiReservation[],evidence:readonly ContextPoiAttempt[],catalogue:readonly ContextPoiSpec[]):void{
  if(previous.length>catalogue.length||new Set(previous.map(a=>a.id)).size!==previous.length)
    throw new RangeError('Detached prior catalogue');
  const tests={camp:createRegionSiteFootprintTest(field,'camp'),exploration:createRegionSiteFootprintTest(field,'exploration')};
  for(const a of previous){
    const spec=catalogue.find(s=>s.id===a.id),p=a.point,f=a.footprint;
    if(!spec||a.kind!==spec.kind||a.minGap!==spec.minGap||a.displacement!==0||
      a.requestedPoint.x!==p.x||a.requestedPoint.y!==p.y||f.x!==p.x-spec.halfWidth||f.y!==p.y-spec.halfHeight||
      f.width!==2*spec.halfWidth||f.height!==2*spec.halfHeight||
      !tests[spec.kind](p,spec.halfWidth,spec.halfHeight)||
      [...required,...previous.filter(b=>b!==a)].some(b=>!regionSiteFootprintsSeparated(a,b))||
      !evidence.some(e=>e.id===a.id&&e.status==='placed'&&e.sampleId===a.sampleId))
      throw new RangeError('Detached prior reservation: '+a.id);
  }
}

function planCatalogue(field:RegionBiomeField,sitePlan:AcceptedRegionSitePlan,roads:RegionTradeRoadPlan,
  options:ContextPoiOptions,catalogue:readonly ContextPoiSpec[],previous:readonly ContextPoiReservation[]):ContextPoiPlan{
  const budget=options.maxAuditAttemptsPerSite??DEFAULT_CONTEXT_POI_AUDIT_ATTEMPTS;
  if(!Number.isSafeInteger(budget)||budget<0||budget>MAX_CONTEXT_POI_AUDIT_ATTEMPTS)
    throw new RangeError('Invalid contextual POI audit budget');
  if(roads.status==='rejected')return Object.freeze({status:'skipped',reason:'road-network-rejected'});
  const s=field.surface,{bounds}=s,columns=Math.ceil(bounds.width/40),rows=Math.ceil(bounds.height/40),count=columns*rows;
  if(!Number.isSafeInteger(count)||count<=0||count>MAX_TRADE_ROAD_SAMPLES)
    throw new RangeError('Contextual POI sample budget exceeded');
  const g=analyzeRegionSurfaceConnectivity(s),step=g.sampleSize;
  const points=Array.from({length:count},(_,id)=>{
    const x=id%columns*step,y=Math.floor(id/columns)*step;
    return Object.freeze({x:x+Math.min(step,bounds.width-x)/2,y:y+Math.min(step,bounds.height-y)/2});
  });
  const required=[...sitePlan.sites,...previous].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0),ids=new Set<string>();
  for(const a of required){
    const p=points[a.sampleId],f=a.footprint;
    if(!p||p.x!==a.point.x||p.y!==a.point.y||ids.has(a.id)||!a.id||
      ![f.x,f.y,f.width,f.height].every(Number.isFinite)||f.width<=0||f.height<=0||
      f.x<0||f.y<0||f.x+f.width>bounds.width||f.y+f.height>bounds.height||
      g.componentBySample[a.sampleId]!==sitePlan.componentId)
      throw new RangeError('Detached required site: '+a.id);
    ids.add(a.id);
  }
  if(catalogue.some(a=>ids.has(a.id)))throw new RangeError('Contextual POI identity collision');
  const towns=required.filter(a=>a.kind==='settlement');
  if(towns.length<2||roads.settlements.length!==towns.length||
    towns.some(a=>!a.settlementPads||!roads.settlements.some(t=>t.id===a.id&&t.nodeId===a.sampleId)||
      !roads.nodes.some(n=>n.id===a.sampleId)))
    throw new RangeError('Detached settlement road plan');
  const geometry=roadGeometry(roads,points,columns),seed=deriveRegionStreamSeed(field.worldSeed,'features'),
    tests={camp:createRegionSiteFootprintTest(field,'camp'),exploration:createRegionSiteFootprintTest(field,'exploration')};
  // Recheck actual road clearance of supplied prior optional footprints.
  for(const a of previous)if(geometry.all.some(e=>segmentGap(a.footprint,e)<CONTEXT_POI_ROAD_GAP))
    throw new RangeError('Detached optional road clearance: '+a.id);
  const placed:ContextPoiReservation[]=[],evidence:ContextPoiAttempt[]=[];
  for(const spec of catalogue){
    const choices:Choice[]=[];
    for(let id=0;id<count;id++){
      if(g.componentBySample[id]!==sitePlan.componentId)continue;
      const p=points[id]!,cellId=Math.floor(p.y/s.cellSize)*s.columns+Math.floor(p.x/s.cellSize),
        biome=REGION_BIOMES[field.labels[cellId]!]!;
      if(!spec.biomes.some(b=>b===biome)||!tests[spec.kind](p,spec.halfWidth,spec.halfHeight))continue;
      const f=Object.freeze({x:p.x-spec.halfWidth,y:p.y-spec.halfHeight,width:2*spec.halfWidth,height:2*spec.halfHeight});
      let settlementDistance=Infinity,nearestSettlementId='';
      for(const town of towns){
        const d=rectDistance(p,town.footprint);
        if(d<settlementDistance){settlementDistance=d;nearestSettlementId=town.id;}
      }
      if(settlementDistance<spec.settlementMin||settlementDistance>spec.settlementMax)continue;
      const proposal={id:spec.id,kind:spec.kind,requestedPoint:p,point:p,displacement:0,sampleId:id,footprint:f,minGap:spec.minGap};
      if(required.some(a=>!regionSiteFootprintsSeparated(a,proposal)))continue;
      let roadDistance=Infinity;
      for(const e of geometry.main)roadDistance=Math.min(roadDistance,segmentDistance(p,e));
      if(roadDistance<spec.roadMin||roadDistance>spec.roadMax)continue;
      let roadGap=Infinity;
      for(const e of geometry.all){roadGap=Math.min(roadGap,segmentGap(f,e));if(roadGap<CONTEXT_POI_ROAD_GAP)break;}
      if(roadGap<CONTEXT_POI_ROAD_GAP)continue;
      const score=Math.abs(roadDistance-spec.roadPreferred)/(spec.roadMax-spec.roadMin)+
        Math.abs(settlementDistance-spec.settlementPreferred)/(spec.settlementMax-spec.settlementMin);
      choices.push({site:Object.freeze({...proposal,context:Object.freeze({biome:biome as RegionLandBiome,
        roadDistance,settlementDistance,roadGap,nearestSettlementId,score})}),rank:tieRank(seed,spec.id,id)});
    }
    choices.sort((a,b)=>a.site.context.score-b.site.context.score||a.rank-b.rank||a.site.sampleId-b.site.sampleId);
    const eligible=choices.filter(a=>placed.every(b=>regionSiteFootprintsSeparated(a.site,b)));
    let auditAttempts=0,selected:ContextPoiReservation|undefined;
    for(const choice of eligible){
      if(auditAttempts>=budget)break;
      auditAttempts++;
      const audit=auditRegionSettlementPads(field,[...required,...placed,choice.site]);
      if(!audit.allAccessClear||!audit.conservativeAnchorAudit.allRequiredReachable)continue;
      selected=choice.site;placed.push(selected);break;
    }
    const base={id:spec.id,candidateCount:choices.length,spacingEligibleCount:eligible.length,auditAttempts};
    if(selected)evidence.push(Object.freeze({...base,status:'placed',sampleId:selected.sampleId}));
    else evidence.push(Object.freeze({...base,status:'omitted',
      reason:!choices.length?'no-context-candidate':!eligible.length?'spacing-conflict':
        auditAttempts<eligible.length&&auditAttempts>=budget?'audit-budget':'audit-rejected'}));
  }
  return Object.freeze({status:'planned',sites:Object.freeze(placed),evidence:Object.freeze(evidence)});
}
