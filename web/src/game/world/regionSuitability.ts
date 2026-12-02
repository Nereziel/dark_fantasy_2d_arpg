// MIT — #208 WG3b: conservative site suitability on the shared replay authority.
// Sampled candidates only. No footprint installation, roads, relocation or new permissions.
import type { Point } from '../core/types';
import { ACTOR_RADIUS } from './navigation';
import { analyzeRegionSurfaceConnectivity, type RegionSurfaceConnectivity } from './regionSurfaceConnectivity';
import { REGION_BIOMES, type RegionBiomeField } from './regionBiomes';

export const REGION_SITE_KINDS=Object.freeze(['settlement','camp','exploration','road'] as const);
export type RegionSiteKind=typeof REGION_SITE_KINDS[number];
export const REGION_SITE_POLICY=Object.freeze({
  settlement:Object.freeze({radius:80,maxGrade:.12,minWaterDistance:40}),
  camp:Object.freeze({radius:40,maxGrade:.20,minWaterDistance:20}),
  exploration:Object.freeze({radius:ACTOR_RADIUS,maxGrade:.30,minWaterDistance:0}),
  road:Object.freeze({radius:ACTOR_RADIUS})
});
export const REGION_SITE_FLAGS=Object.freeze({settlement:1,camp:2,exploration:4,road:8});
export interface RegionSiteCoverage {
  readonly kind: RegionSiteKind;
  readonly sampleCount: number;
  readonly mainComponentSampleCount: number;
  /** D4 patches of candidate centers, NOT a buildable polygon or path proof. */
  readonly patchCount: number;
  readonly largestPatchSampleCount: number;
  readonly sampledArea: number;
}
export interface RegionSuitabilityField {
  readonly biomes: RegionBiomeField;
  readonly connectivity: RegionSurfaceConnectivity;
  readonly mainComponentId: number;
  /** Bit mask of REGION_SITE_FLAGS on the existing sample40 lattice. */
  readonly flags: readonly number[];
  readonly coverage: readonly RegionSiteCoverage[];
}

/** Summed-area table of forbidden owning cells. All positive overlap is
 * checked, including clipped edge cells; exact touching is permitted. */
export const REGION_SITE_VETO_FLAGS=Object.freeze({blocked:1,water:2,crossing:4,grade:8,waterDistance:16,biome:32});
export type RegionSiteVeto=keyof typeof REGION_SITE_VETO_FLAGS;
function cellVetoes(field: RegionBiomeField,kind: Exclude<RegionSiteKind,'road'>,i: number,maxGrade: number,mixedDry=false): number {
  const c=field.surface.cells[i]!,biome=REGION_BIOMES[field.labels[i]!]!;
  const wrongBiome=kind==='settlement'?
    (!isFavorableSettlementBiome(biome)&&!(mixedDry&&(biome==='deep-forest'||biome==='highland'))):
    kind==='camp'?(biome==='highland'||biome==='wetland'):false;
  const v=REGION_SITE_VETO_FLAGS;
  return (c.blocked?v.blocked:0)|(c.river||c.lakeId!==-1||c.wetLakeIds.length?v.water:0)|
    (c.deckId||c.replayPassId?v.crossing:0)|(c.maxSlope>maxGrade?v.grade:0)|
    (field.waterDistance[i]!<REGION_SITE_POLICY[kind].minWaterDistance?v.waterDistance:0)|(wrongBiome?v.biome:0);
}
function isFavorableSettlementBiome(biome: string): boolean {
  return biome==='dry-scrub'||biome==='meadow'||biome==='woodland';
}
function prefixMask(field: RegionBiomeField,kind: Exclude<RegionSiteKind,'road'>,maxGrade: number=REGION_SITE_POLICY[kind].maxGrade,mixedDry=false): Uint32Array {
  const {columns,rows}=field.surface,stride=columns+1;
  const prefix=new Uint32Array(stride*(rows+1));
  for(let row=0;row<rows;row++){
    let count=0;
    for(let col=0;col<columns;col++){
      count+=Number(cellVetoes(field,kind,row*columns+col,maxGrade,mixedDry)!==0);
      prefix[(row+1)*stride+col+1]=prefix[row*stride+col+1]!+count;
    }
  }
  return prefix;
}

/** Reuse the exact same policy for larger rectangular site reservations.
 * A legal footprint is terrain evidence, not permission to build obstacles. */
export function createRegionSiteFootprintTest(field: RegionBiomeField,kind: Exclude<RegionSiteKind,'road'>) {
  return createRectTest(field,kind,REGION_SITE_POLICY[kind].maxGrade,REGION_SITE_POLICY[kind].radius);
}
/** Opt-in terrain-adapted settlement. Same dry/biome/clearance/crossing
 * vetoes across the entire envelope, but non-building ground may slope
 * up to the exploration-grade limit. This does not certify flat pads. */
export function createRegionSettlementEnvelopeTest(field: RegionBiomeField) {
  return createRectTest(field,'settlement',REGION_SITE_POLICY.exploration.maxGrade,REGION_SITE_POLICY.settlement.radius);
}
/** Working mixed-dry envelope policy: retain all physical vetoes and exclude
 * wetland; allow deep forest/highland only outside strict construction pads.
 * At least half the actual footprint area must retain the original ecology. */
export const MIXED_DRY_MIN_FAVORABLE_FRACTION=.5;
export function createRegionMixedDrySettlementEnvelopeTest(field: RegionBiomeField) {
  return createRectTest(field,'settlement',REGION_SITE_POLICY.exploration.maxGrade,REGION_SITE_POLICY.settlement.radius,true);
}
/** Strict native building terrace or service court. Actual smaller
 * rectangles use the unchanged settlement grade and all other vetoes. */
export function createRegionSettlementPadTest(field: RegionBiomeField) {
  return createRectTest(field,'settlement',REGION_SITE_POLICY.settlement.maxGrade,ACTOR_RADIUS);
}
/** Proposal-only pad test for candidate earthworks. Never a construction
 * certificate. Keeps every non-grade veto and the envelope .30 ceiling. */
export function createRegionSettlementGradingProposalTest(field: RegionBiomeField) {
  return createRectTest(field,'settlement',REGION_SITE_POLICY.exploration.maxGrade,ACTOR_RADIUS);
}
export interface SettlementEnvelopeVetoes {
  readonly outside: boolean;
  readonly counts: Readonly<Record<RegionSiteVeto,number>>;
}
/** Independent counts of every veto, not a first-failure partition.
 * Same exact mask policy and positive-overlap rectangle convention.
 * Diagnostic only; cost is proportional to the inspected rectangle. */
export function inspectRegionSettlementEnvelope(field: RegionBiomeField,point: Readonly<Point>,
  halfWidth: number,halfHeight: number): SettlementEnvelopeVetoes {
  const {bounds,columns,cellSize}=field.surface,{x,y}=point;
  const counts={blocked:0,water:0,crossing:0,grade:0,waterDistance:0,biome:0};
  const outside=!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(halfWidth)||!Number.isFinite(halfHeight)||
    halfWidth<REGION_SITE_POLICY.settlement.radius||halfHeight<REGION_SITE_POLICY.settlement.radius||
    x-halfWidth<0||y-halfHeight<0||x+halfWidth>bounds.width||y+halfHeight>bounds.height;
  if(!outside){
    const c0=Math.floor((x-halfWidth)/cellSize),c1=Math.ceil((x+halfWidth)/cellSize);
    const r0=Math.floor((y-halfHeight)/cellSize),r1=Math.ceil((y+halfHeight)/cellSize);
    for(let row=r0;row<r1;row++)for(let col=c0;col<c1;col++){
      const mask=cellVetoes(field,'settlement',row*columns+col,REGION_SITE_POLICY.exploration.maxGrade);
      for(const key of Object.keys(REGION_SITE_VETO_FLAGS) as RegionSiteVeto[])
        if(mask&REGION_SITE_VETO_FLAGS[key])counts[key]++;
    }
  }
  return Object.freeze({outside,counts:Object.freeze(counts)});
}
function createRectTest(field: RegionBiomeField,kind: Exclude<RegionSiteKind,'road'>,maxGrade: number,minHalfExtent: number,mixedDry=false) {
  const {bounds,cellSize,columns}=field.surface,stride=columns+1;
  const prefix=prefixMask(field,kind,maxGrade,mixedDry);
  return (point: Readonly<Point>,halfWidth: number,halfHeight: number): boolean=>{
    const {x,y}=point;
    if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(halfWidth)||!Number.isFinite(halfHeight)||
      halfWidth<minHalfExtent||halfHeight<minHalfExtent||
      x-halfWidth<0||y-halfHeight<0||x+halfWidth>bounds.width||y+halfHeight>bounds.height)return false;
    const c0=Math.floor((x-halfWidth)/cellSize),c1=Math.ceil((x+halfWidth)/cellSize);
    const r0=Math.floor((y-halfHeight)/cellSize),r1=Math.ceil((y+halfHeight)/cellSize);
    if(prefix[r1*stride+c1]!-prefix[r0*stride+c1]!-prefix[r1*stride+c0]!+prefix[r0*stride+c0]! !== 0)return false;
    if(!mixedDry)return true;
    // Exact overlap area, including fractional and clipped edge cells.
    let favorableArea=0;
    for(let row=r0;row<r1;row++)for(let col=c0;col<c1;col++){
      const i=row*columns+col,c=field.surface.cells[i]!;
      if(!isFavorableSettlementBiome(REGION_BIOMES[field.labels[i]!]!))continue;
      favorableArea+=Math.max(0,Math.min(x+halfWidth,c.x+c.width)-Math.max(x-halfWidth,c.x))*
        Math.max(0,Math.min(y+halfHeight,c.y+c.height)-Math.max(y-halfHeight,c.y));
    }
    return favorableArea>=4*halfWidth*halfHeight*MIXED_DRY_MIN_FAVORABLE_FRACTION;
  };
}

export function buildRegionSuitability(field: RegionBiomeField): RegionSuitabilityField {
  const surface=field.surface,{bounds}=surface;
  const graph=analyzeRegionSurfaceConnectivity(surface);
  const mainComponentId=[...graph.components].sort((a,b)=>b.sampleCount-a.sampleCount||a.id-b.id)[0]?.id??-1;
  const flags=new Array<number>(graph.componentBySample.length).fill(0);
  const xs=Array.from({length:graph.columns},(_,i)=>i*graph.sampleSize+Math.min(graph.sampleSize,bounds.width-i*graph.sampleSize)/2);
  const ys=Array.from({length:graph.rows},(_,i)=>i*graph.sampleSize+Math.min(graph.sampleSize,bounds.height-i*graph.sampleSize)/2);
  // Road candidates reuse actual actor-clearance nodes, including approved
  // crossings. No assertion about a particular edge, road grade or route.
  for(let i=0;i<flags.length;i++)if(graph.componentBySample[i]!>=0)flags[i]=REGION_SITE_FLAGS.road;
  for(const kind of ['settlement','camp','exploration'] as const){
    const clear=createRegionSiteFootprintTest(field,kind),r=REGION_SITE_POLICY[kind].radius;
    for(let i=0;i<flags.length;i++){
      if(graph.componentBySample[i]!<0)continue;
      if(clear({x:xs[i%graph.columns]!,y:ys[Math.floor(i/graph.columns)]!},r,r))
        flags[i]=flags[i]!|REGION_SITE_FLAGS[kind];
    }
  }
  const coverage=REGION_SITE_KINDS.map(kind=>{
    const bit=REGION_SITE_FLAGS[kind],seen=new Uint8Array(flags.length),queue=new Int32Array(flags.length);
    let sampleCount=0,mainComponentSampleCount=0,patchCount=0,largestPatchSampleCount=0,sampledArea=0;
    for(let i=0;i<flags.length;i++){
      if(!(flags[i]!&bit))continue;
      sampleCount++;
      if(graph.componentBySample[i]===mainComponentId)mainComponentSampleCount++;
      const x=i%graph.columns*graph.sampleSize,y=Math.floor(i/graph.columns)*graph.sampleSize;
      sampledArea+=Math.min(graph.sampleSize,bounds.width-x)*Math.min(graph.sampleSize,bounds.height-y);
      if(seen[i])continue;
      patchCount++;let head=0,tail=1;seen[i]=1;queue[0]=i;
      const component=graph.componentBySample[i];
      const visit=(j: number): void=>{
        if(!seen[j]&&(flags[j]!&bit)&&graph.componentBySample[j]===component){seen[j]=1;queue[tail++]=j;}
      };
      while(head<tail){
        const id=queue[head++]!,col=id%graph.columns,row=Math.floor(id/graph.columns);
        if(col>0)visit(id-1);
        if(col+1<graph.columns)visit(id+1);
        if(row>0)visit(id-graph.columns);
        if(row+1<graph.rows)visit(id+graph.columns);
      }
      largestPatchSampleCount=Math.max(largestPatchSampleCount,tail);
    }
    return Object.freeze({kind,sampleCount,mainComponentSampleCount,patchCount,largestPatchSampleCount,sampledArea});
  });
  return Object.freeze({biomes:field,connectivity:graph,mainComponentId,flags:Object.freeze(flags),coverage:Object.freeze(coverage)});
}

export interface RegionSiteSample {
  readonly sampleId: number;
  readonly center: Readonly<Point>;
  readonly componentId: number;
  readonly kinds: readonly RegionSiteKind[];
}
/** Reports the center of the sample bucket containing the query. A click
 * away from this center is NOT a certificate of that exact location. */
export function sampleRegionSuitability(field: RegionSuitabilityField,point: Readonly<Point>): RegionSiteSample|null {
  const {bounds}=field.biomes.surface,g=field.connectivity,s=g.sampleSize;
  if(!Number.isFinite(point.x)||!Number.isFinite(point.y)||point.x<0||point.y<0||
    point.x>=bounds.width||point.y>=bounds.height)return null;
  const col=Math.floor(point.x/s),row=Math.floor(point.y/s),sampleId=row*g.columns+col;
  const x=col*s,y=row*s;
  return Object.freeze({sampleId,center:Object.freeze({
    x:x+Math.min(s,bounds.width-x)/2,y:y+Math.min(s,bounds.height-y)/2}),
    componentId:g.componentBySample[sampleId]!,
    kinds:Object.freeze(REGION_SITE_KINDS.filter(k=>(field.flags[sampleId]!&REGION_SITE_FLAGS[k])!==0))});
}
