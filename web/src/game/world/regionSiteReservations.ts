// MIT — #208 WG4a: bounded semantic site reservations on accepted replay terrain.
// A reserved rectangle is NOT a building layout, obstacle, safe-zone or runtime portal.
import type { Point } from '../core/types';
import { deriveRegionStreamSeed } from './macroGeography';
import { REGION_BIOMES, type RegionBiomeField, type RegionLandBiome } from './regionBiomes';
import { createRegionSiteFootprintTest, REGION_SITE_POLICY, type RegionSiteKind } from './regionSuitability';
import { analyzeRegionSurfaceConnectivity } from './regionSurfaceConnectivity';
import { auditRegionAnchorConnectivity, type RegionAnchorConnectivityAudit } from './regionAnchorConnectivity';
import { createRegionDungeonRockContextTest, DUNGEON_ROCK_CONTEXT_POLICY, type DungeonRockContextKind, type DungeonRockContextEvidence } from './regionDungeonRockContext';

import { createRegionSettlementPadPlanner, isAdaptedSettlementId, auditRegionSettlementPads,
  type SettlementPadPlan, type SettlementPadAudit } from './regionSettlementPads';

export const MAX_REGION_SITE_REQUESTS=32;
export const MAX_SITE_TOLERANCE=1280;
export const MAX_SITE_HALF_EXTENT=320;
export const MAX_SITE_SEARCH_STEPS=50000;
/** Working separation window from a graveyard footprint to the nearest actual settlement. */
export const GRAVEYARD_SETTLEMENT_CONTEXT_POLICY=Object.freeze({minGap:120,maxGap:640});
export type RegionReservationKind=Exclude<RegionSiteKind,'road'>;
export interface RegionSiteRequest {
  readonly id: string;
  readonly kind: RegionReservationKind;
  /** Authored fraction of the region width and height, NOT a runtime coordinate. */
  readonly anchor: Readonly<Point>;
  readonly maxDisplacement: number;
  readonly halfWidth: number;
  readonly halfHeight: number;
  readonly minGap: number;
  /** Optional ecological constraint on center only. Entire footprint still passes site policy. */
  readonly centerBiomes?: readonly RegionLandBiome[];
  /** Optional hard context constraint, never permission to occupy rock. */
  readonly rockContext?: DungeonRockContextKind;
  /** Optional joint-assignment relation, not evidence of historical settlement. */
  readonly settlementContext?: 'graveyard';
}
export interface RegionReservedFootprint {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
export interface GraveyardSettlementContextEvidence {
  readonly kind:'graveyard';readonly settlementId:string;readonly gap:number;
}
export interface RegionReservedSite {
  readonly id: string;
  readonly kind: RegionReservationKind;
  readonly requestedPoint: Readonly<Point>;
  readonly point: Readonly<Point>;
  readonly displacement: number;
  readonly sampleId: number;
  readonly footprint: RegionReservedFootprint;
  readonly minGap: number;
  readonly settlementPads?: SettlementPadPlan;
  readonly rockContext?: DungeonRockContextEvidence;
  readonly settlementContext?: GraveyardSettlementContextEvidence;
}
export interface RegionSiteEvidence {
  readonly id: string;
  readonly localCount: number;
  readonly componentIds: readonly number[];
  readonly envelopeCount?: number;
  readonly padRejectedCount?: number;
  readonly rockContextRejectedCount?: number;
  /** Count of joint search choices rejected by the context after ordinary spacing. */
  readonly settlementContextRejectedCount?: number;
}
interface SitePlanBase {
  readonly evidence: readonly RegionSiteEvidence[];
  readonly searchSteps: number;
}
export interface AcceptedRegionSitePlan extends SitePlanBase {
  readonly status: 'placed';
  readonly componentId: number;
  readonly sites: readonly RegionReservedSite[];
  readonly audit: RegionAnchorConnectivityAudit;
  readonly settlementPadAudit?: SettlementPadAudit;
}
export interface RejectedRegionSitePlan extends SitePlanBase {
  readonly status: 'rejected';
  readonly reason: 'missing-sites'|'no-local-candidate'|'no-common-component'|'spacing-conflict'|'search-budget-exhausted'|'settlement-layout-disconnected';
}
export type RegionSitePlan=AcceptedRegionSitePlan|RejectedRegionSitePlan;
export function validateRegionSiteRequests(requests: readonly RegionSiteRequest[],maxSearchSteps=MAX_SITE_SEARCH_STEPS): void {
  if(requests.length>MAX_REGION_SITE_REQUESTS||!Number.isSafeInteger(maxSearchSteps)||maxSearchSteps<1||maxSearchSteps>MAX_SITE_SEARCH_STEPS)
    throw new RangeError('Invalid site planning budget');
  const ids=new Set<string>();
  for(const a of requests){
    if(typeof a.id!=='string'||!a.id.trim()||a.id.length>128||ids.has(a.id)||
      !['settlement','camp','exploration'].includes(a.kind)||
      !Number.isFinite(a.anchor.x)||!Number.isFinite(a.anchor.y)||a.anchor.x<0||a.anchor.x>1||a.anchor.y<0||a.anchor.y>1||
      !Number.isFinite(a.maxDisplacement)||a.maxDisplacement<0||a.maxDisplacement>MAX_SITE_TOLERANCE||
      !Number.isFinite(a.halfWidth)||!Number.isFinite(a.halfHeight)||
      a.halfWidth<REGION_SITE_POLICY[a.kind].radius||a.halfHeight<REGION_SITE_POLICY[a.kind].radius||
      a.halfWidth>MAX_SITE_HALF_EXTENT||a.halfHeight>MAX_SITE_HALF_EXTENT||
      !Number.isFinite(a.minGap)||a.minGap<0||a.minGap>320||
      (a.settlementContext!==undefined&&(a.kind!=='exploration'||a.settlementContext!=='graveyard'||
        !requests.some(t=>t.kind==='settlement')))||
      (a.rockContext!==undefined&&(a.kind!=='exploration'||!Object.hasOwn(DUNGEON_ROCK_CONTEXT_POLICY,a.rockContext)))||
      (a.centerBiomes!==undefined&&(!a.centerBiomes.length||a.centerBiomes.some(k=>!REGION_BIOMES.includes(k)||String(k)==='water-reservation'))))
      throw new RangeError('Invalid site request: '+a.id);
    ids.add(a.id);
  }
}
function hash(seed: number,id: string,sample: number): number {
  let h=seed^Math.imul(sample,0x9e3779b9);
  for(let i=0;i<id.length;i++)h=Math.imul(h^id.charCodeAt(i),0x01000193);
  return (h^(h>>>16))>>>0;
}
/** Exact rectangular separation, including a positive-overlap prohibition
 * when both requests have zero gap. Touching is otherwise allowed. */
export function regionSiteFootprintsSeparated(a: RegionReservedSite,b: RegionReservedSite): boolean {
  const x=a.footprint,y=b.footprint;
  const dx=Math.max(x.x-y.x-y.width,y.x-x.x-x.width);
  const dy=Math.max(x.y-y.y-y.height,y.y-x.y-x.height);
  if(dx<0&&dy<0)return false;
  return Math.hypot(Math.max(0,dx),Math.max(0,dy))>=Math.max(a.minGap,b.minGap);
}
/** The actual nearest selected town, including a too-near town, is
 * authoritative. A farther town cannot excuse a too-close graveyard. */
function graveyardContext(site:RegionReservedSite,selected:readonly RegionReservedSite[]):GraveyardSettlementContextEvidence|null{
  const x=site.footprint;
  let gap=Infinity,settlementId='';
  for(const a of selected){
    if(a.kind!=='settlement')continue;
    const y=a.footprint,d=Math.hypot(Math.max(0,x.x-y.x-y.width,y.x-x.x-x.width),
      Math.max(0,x.y-y.y-y.height,y.y-x.y-x.height));
    if(d<gap||(d===gap&&a.id<settlementId)){gap=d;settlementId=a.id;}
  }
  if(gap<GRAVEYARD_SETTLEMENT_CONTEXT_POLICY.minGap||gap>GRAVEYARD_SETTLEMENT_CONTEXT_POLICY.maxGap)return null;
  return Object.freeze({kind:'graveyard',settlementId,gap});
}
interface Choice {readonly site:RegionReservedSite;readonly component:number;readonly rank:number;}
interface Row {readonly id:string;readonly choices:readonly Choice[];readonly envelopeCount?:number;readonly padRejectedCount?:number;readonly rockContextRejectedCount?:number;}
/** Enumerate all sample40 centers in the authored disk. Validate the
 * entire footprint using WG3b's actual policy; select a common actor
 * component and nonoverlapping reservations with bounded backtracking.
 * Stable candidate order: nearest first, semantic seed tie, sample ID.
 * No global cost optimum or completeness beyond sampled centers/budget.
 * Never publish a partial assignment on rejection. */
export function planRegionSiteReservations(field: RegionBiomeField,requests: readonly RegionSiteRequest[],
  maxSearchSteps=MAX_SITE_SEARCH_STEPS,settlementMode: 'strict'|'native-pads'|'mixed-dry-pads'='strict'): RegionSitePlan {
  validateRegionSiteRequests(requests,maxSearchSteps);
  if(settlementMode!=='strict'&&settlementMode!=='native-pads'&&settlementMode!=='mixed-dry-pads')throw new RangeError('Invalid settlement mode');
  if(settlementMode!=='strict'&&requests.some(a=>a.kind==='settlement'&&!isAdaptedSettlementId(a.id)))
    throw new RangeError('Unknown adapted settlement ID');
  // Preserve all successful native assignments. Only a missing settlement
  // can trigger the alternative, and missing non-settlement sites cannot.
  if(settlementMode==='mixed-dry-pads'){
    const native=planRegionSiteReservations(field,requests,maxSearchSteps,'native-pads');
    if(native.status==='placed'||native.reason!=='no-local-candidate'||
      native.evidence.some(e=>!e.localCount&&!requests.some(r=>r.id===e.id&&r.kind==='settlement')))return native;
  }
  const padPlanner=settlementMode!=='strict'?createRegionSettlementPadPlanner(field,settlementMode==='mixed-dry-pads'?'mixed-dry':'strict'):undefined;
  const s=field.surface,g=analyzeRegionSurfaceConnectivity(s),{bounds}=s,step=g.sampleSize;
  const tests={
    settlement:createRegionSiteFootprintTest(field,'settlement'),
    camp:createRegionSiteFootprintTest(field,'camp'),
    exploration:createRegionSiteFootprintTest(field,'exploration')
  };
  const rockTest=requests.some(a=>a.rockContext!==undefined)?createRegionDungeonRockContextTest(field):undefined;
  const settlementSeed=deriveRegionStreamSeed(field.worldSeed,'settlements'),featureSeed=deriveRegionStreamSeed(field.worldSeed,'features');
  const rows: Row[]=[...requests].sort((a,b)=>a.id<b.id?-1:1).map(a=>{
    const point=Object.freeze({x:a.anchor.x*bounds.width,y:a.anchor.y*bounds.height}),r=a.maxDisplacement;
    const c0=Math.max(0,Math.floor((point.x-r)/step)),c1=Math.min(g.columns-1,Math.floor((point.x+r)/step));
    const r0=Math.max(0,Math.floor((point.y-r)/step)),r1=Math.min(g.rows-1,Math.floor((point.y+r)/step));
    const choices: Choice[]=[];
    const adapted=!!padPlanner&&a.kind==='settlement';
    let envelopeCount=0,padRejectedCount=0,rockContextRejectedCount=0;
    for(let row=r0;row<=r1;row++)for(let col=c0;col<=c1;col++){
      const sampleId=row*g.columns+col,component=g.componentBySample[sampleId]!;
      if(component<0)continue;
      const x=col*step+Math.min(step,bounds.width-col*step)/2,y=row*step+Math.min(step,bounds.height-row*step)/2;
      const p=Object.freeze({x,y}),displacement=Math.hypot(x-point.x,y-point.y);
      if(displacement>r||!(adapted?padPlanner!.envelope:tests[a.kind])(p,a.halfWidth,a.halfHeight))continue;
      const id=Math.floor(y/s.cellSize)*s.columns+Math.floor(x/s.cellSize);
      if(a.centerBiomes&&!a.centerBiomes.some(k=>k===REGION_BIOMES[field.labels[id]!]))continue;
      const rockContext=a.rockContext?rockTest!(a.rockContext,p,a.halfWidth,a.halfHeight):null;
      if(a.rockContext&&!rockContext){rockContextRejectedCount++;continue;}
      let settlementPads: SettlementPadPlan|null=null;
      if(adapted){
        envelopeCount++;
        if(!isAdaptedSettlementId(a.id))throw Error('Unknown adapted settlement ID');
        settlementPads=padPlanner!.plan(a.id,p,a.halfWidth,a.halfHeight);
        if(!settlementPads){padRejectedCount++;continue;}
      }
      const site=Object.freeze({id:a.id,kind:a.kind,requestedPoint:point,point:p,displacement,sampleId,
        footprint:Object.freeze({x:x-a.halfWidth,y:y-a.halfHeight,width:2*a.halfWidth,height:2*a.halfHeight}),minGap:a.minGap,...(settlementPads?{settlementPads}:{}),...(rockContext?{rockContext}:{})});
      choices.push({site,component,rank:hash(a.kind==='exploration'?featureSeed:settlementSeed,a.id,sampleId)});
    }
    choices.sort((a,b)=>a.site.displacement-b.site.displacement||a.rank-b.rank||a.site.sampleId-b.site.sampleId);
    return {id:a.id,choices,...(adapted?{envelopeCount,padRejectedCount}:{}),...(a.rockContext?{rockContextRejectedCount}:{})};
  });
  const evidence=Object.freeze(rows.map(row=>Object.freeze({id:row.id,localCount:row.choices.length,
    componentIds:Object.freeze([...new Set(row.choices.map(c=>c.component))].sort((a,b)=>a-b)),
    ...(row.envelopeCount!==undefined?{envelopeCount:row.envelopeCount,padRejectedCount:row.padRejectedCount}:{}),
    ...(row.rockContextRejectedCount!==undefined?{rockContextRejectedCount:row.rockContextRejectedCount}:{})})));
  const contextualIds=new Set(requests.filter(a=>a.settlementContext==='graveyard').map(a=>a.id)),
    contextRejections=new Map<string,number>();
  const finalEvidence=():readonly RegionSiteEvidence[]=>contextualIds.size?
    Object.freeze(evidence.map(e=>contextualIds.has(e.id)?Object.freeze({...e,settlementContextRejectedCount:contextRejections.get(e.id)??0}):e)):evidence;
  let searchSteps=0;
  const reject=(reason:RejectedRegionSitePlan['reason']): RejectedRegionSitePlan=>
    Object.freeze({status:'rejected',reason,evidence:finalEvidence(),searchSteps});
  if(!rows.length)return reject('missing-sites');
  if(rows.some(row=>!row.choices.length))return reject('no-local-candidate');
  const common=evidence[0]!.componentIds.filter(c=>evidence.every(e=>e.componentIds.includes(c)));
  if(!common.length)return reject('no-common-component');
  // Prefer components with lower sum of individual minimum displacements,
  // not automatically the largest component.
  const ordered=common.map(component=>({component,cost:rows.reduce((n,row)=>n+row.choices.find(c=>c.component===component)!.site.displacement,0)}))
    .sort((a,b)=>a.cost-b.cost||a.component-b.component);
  for(const {component} of ordered){
    const orderedLocal=rows.map(row=>({id:row.id,choices:row.choices.filter(c=>c.component===component)}))
      .sort((a,b)=>a.choices.length-b.choices.length||(a.id<b.id?-1:1));
    // Keep the relative order of every unconstrained row. Only defer
    // contextual rows until all actual town footprints are assigned.
    const local=orderedLocal.filter(row=>!contextualIds.has(row.id));
    if(contextualIds.size){
      const lastTown=local.reduce((last,row,i)=>row.choices[0]!.site.kind==='settlement'?i:last,-1);
      local.splice(lastTown+1,0,...orderedLocal.filter(row=>contextualIds.has(row.id)));
    }
    const selected: RegionReservedSite[]=[];
    const search=(index: number): boolean=>{
      if(index===local.length)return true;
      for(const choice of local[index]!.choices){
        if(searchSteps>=maxSearchSteps)return false;
        searchSteps++;
        if(selected.some(other=>!regionSiteFootprintsSeparated(choice.site,other)))continue;
        let site=choice.site;
        if(contextualIds.has(site.id)){
          const relation=graveyardContext(site,selected);
          if(!relation){contextRejections.set(site.id,(contextRejections.get(site.id)??0)+1);continue;}
          site=Object.freeze({...site,settlementContext:relation});
        }
        selected.push(site);
        if(search(index+1))return true;
        selected.pop();
      }
      return false;
    };
    if(search(0)){
      const sites=Object.freeze([...selected].sort((a,b)=>a.id<b.id?-1:1));
      const audit=auditRegionAnchorConnectivity(s,sites.map(a=>({id:a.id,point:a.point})));
      if(!audit.allRequiredReachable||!audit.commonComponentIds.includes(component))throw Error('Site assignment failed exact anchor revalidation');
      const settlementPadAudit=padPlanner?auditRegionSettlementPads(field,sites):undefined;
      if(settlementPadAudit&&(!settlementPadAudit.allAccessClear||!settlementPadAudit.conservativeAnchorAudit.allRequiredReachable))
        return reject('settlement-layout-disconnected');
      return Object.freeze({status:'placed',componentId:component,sites,audit,evidence:finalEvidence(),searchSteps,
        ...(settlementPadAudit?{settlementPadAudit}:{})});
    }
    if(searchSteps>=maxSearchSteps)return reject('search-budget-exhausted');
  }
  return reject('spacing-conflict');
}
