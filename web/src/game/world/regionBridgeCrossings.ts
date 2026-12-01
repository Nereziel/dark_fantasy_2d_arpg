// MIT — #208 WG2c3a: explicit single-level bridge crossing footprints.
// Preview only. No live renderer, height/deck simulation, ford depth model,
// slope exception, road graph, or implicit permission to cross other water.
import type { Point } from '../core/types';
import { ACTOR_RADIUS, createZoneNavigation } from './navigation';
import { sampleMacroGeography, type RegionMacroGeography } from './macroGeography';
import { buildRegionSurfaceGeometry, buildRegionSurfaceBarriers, type RegionSurfaceOptions,
  type RegionSurfaceGeometry, type RegionSurfaceCell, type RegionRiverReach } from './regionSurfaceGeometry';
import { analyzeRegionSurfaceConnectivity, type RegionSurfaceConnectivity } from './regionSurfaceConnectivity';

export interface RegionBridgeOptions extends RegionSurfaceOptions {
  /** Working preview cap, not a road/content quota. */
  readonly maxBridges?: number;
}
interface BridgeFootprint {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
export interface RegionBridgeCrossing {
  readonly id: string;
  readonly kind: 'bridge';
  readonly riverFrom: number;
  readonly riverTo: number;
  /** Opposite dry-bank navigation centers; the segment crosses the reach at right angles. */
  readonly start: Readonly<Point>;
  readonly end: Readonly<Point>;
  readonly startSampleId: number;
  readonly endSampleId: number;
  readonly bankStartElevation: number;
  readonly bankEndElevation: number;
  /** Exact raster-aligned reserved corridor. No independently guessed visual footprint. */
  readonly footprint: BridgeFootprint;
  /** Only river-only cells in the corridor may become traversable. */
  readonly openedCellIds: readonly number[];
}
/** Optional candidate preference only. The shared planner retains authority
 * over geometry, budget, ownership, runtime clearance and connectivity.
 * The total water-corridor budget remains maxBridges for compatibility. */
export interface RegionBridgeSelectionPolicy {
  readonly maxPreferred: number;
  readonly preferredCandidateIds: (base: RegionSurfaceGeometry,
    candidates: readonly RegionBridgeCrossing[]) => ReadonlySet<string>;
}
export interface RegionBridgeCell extends RegionSurfaceCell {
  readonly bridgeId?: string;
}
export interface RegionBridgeSurface extends RegionSurfaceGeometry {
  readonly cells: readonly RegionBridgeCell[];
  readonly bridges: readonly RegionBridgeCrossing[];
}
export interface RegionBridgePlan {
  readonly surface: RegionBridgeSurface;
  readonly before: RegionSurfaceConnectivity;
  readonly after: RegionSurfaceConnectivity;
  readonly eligibleCandidateCount: number;
}

const SAMPLE = 40;
const MAX_BRIDGES = 12;
const MAX_BANK_DISTANCE = 140;

function overlaps(a: BridgeFootprint,b: BridgeFootprint): boolean {
  return a.x < b.x+b.width && a.x+a.width > b.x && a.y < b.y+b.height && a.y+a.height > b.y;
}
function touchesReach(rect: BridgeFootprint,reach: RegionRiverReach): boolean {
  const dx=Math.max(0,Math.min(reach.start.x,reach.end.x)-rect.x-rect.width,
    rect.x-Math.max(reach.start.x,reach.end.x));
  const dy=Math.max(0,Math.min(reach.start.y,reach.end.y)-rect.y-rect.height,
    rect.y-Math.max(reach.start.y,reach.end.y));
  return Math.hypot(dx,dy)<reach.width/2;
}
function sameStraightChannel(a: RegionRiverReach,b: RegionRiverReach): boolean {
  if(b.kind!=='channel')return false;
  const vertical=a.start.x===a.end.x;
  return (vertical ? b.start.x===a.start.x&&b.end.x===a.start.x
    : b.start.y===a.start.y&&b.end.y===a.start.y)
    && (a.from===b.from||a.from===b.to||a.to===b.from||a.to===b.to);
}

/** Build only from the actual owning field. A candidate must cross a cardinal
 * channel at right angles, join accessible dry banks from different sampled
 * components, preserve all lake/steep cells and avoid bends, tributaries and
 * potential lake patches (including unresolved lake cores). No water depth
 * or deck-height model yet: this is a single-level bridge footprint contract.
 * Selection is deterministic and bounded; unresolved components are reported,
 * never connected by a fabricated or silently cleared route.
 */
export function buildRegionBridgePlan(field: RegionMacroGeography,
  options: RegionBridgeOptions = {}, selection?: RegionBridgeSelectionPolicy): RegionBridgePlan {
  const maxBridges=options.maxBridges??8;
  if(!Number.isSafeInteger(maxBridges)||maxBridges<0||maxBridges>MAX_BRIDGES)
    throw new RangeError('Invalid region bridge budget');
  if(selection&&(!Number.isSafeInteger(selection.maxPreferred)||selection.maxPreferred<0||
    selection.maxPreferred>MAX_BRIDGES))throw new RangeError('Invalid preferred crossing budget');
  const base=buildRegionSurfaceGeometry(field,options);
  const before=analyzeRegionSurfaceConnectivity(base);
  const {bounds,cellSize,columns,rows}=base;
  const nav=createZoneNavigation(bounds,base.barriers);
  const sampleId=(p: Readonly<Point>): number=>{
    if(p.x<0||p.y<0||p.x>=bounds.width||p.y>=bounds.height)return -1;
    const col=Math.floor(p.x/SAMPLE),row=Math.floor(p.y/SAMPLE);
    const x=col*SAMPLE,y=row*SAMPLE;
    if(p.x!==x+Math.min(SAMPLE,bounds.width-x)/2||p.y!==y+Math.min(SAMPLE,bounds.height-y)/2)return -1;
    return row*before.columns+col;
  };
  const hasWetMacroVertex=(rect: BridgeFootprint): boolean=>{
    const size=field.cellSize,stride=field.columns+1;
    const firstCol=Math.floor(rect.x/size),lastCol=Math.min(field.columns,Math.ceil((rect.x+rect.width)/size));
    const firstRow=Math.floor(rect.y/size),lastRow=Math.min(field.rows,Math.ceil((rect.y+rect.height)/size));
    for(let row=firstRow;row<=lastRow;row++)for(let col=firstCol;col<=lastCol;col++)
      if(base.hydrology.lakeByVertex[row*stride+col]!==-1)return true;
    return false;
  };
  const candidates: RegionBridgeCrossing[]=[];
  if(maxBridges>0&&before.components.length>1)for(const reach of base.rivers){
    if(reach.kind!=='channel')continue;
    const vertical=reach.start.x===reach.end.x;
    const axis=vertical?reach.start.x:reach.start.y;
    const lo=vertical?Math.min(reach.start.y,reach.end.y):Math.min(reach.start.x,reach.end.x);
    const hi=vertical?Math.max(reach.start.y,reach.end.y):Math.max(reach.start.x,reach.end.x);
    if(axis%SAMPLE!==0)continue;
    for(let along=Math.floor(lo/SAMPLE)*SAMPLE+SAMPLE/2;along<hi;along+=SAMPLE){
      if(along-ACTOR_RADIUS<lo||along+ACTOR_RADIUS>hi)continue;
      const bank=(sign: number): {point: Readonly<Point>;id: number}|null=>{
        for(let distance=SAMPLE/2;distance<=MAX_BANK_DISTANCE;distance+=SAMPLE){
          const cross=axis+sign*distance;
          const point=vertical?{x:cross,y:along}:{x:along,y:cross};
          const id=sampleId(point);
          if(id>=0&&before.componentBySample[id]!>=0&&nav.canOccupy(point,ACTOR_RADIUS))
            return {point:Object.freeze(point),id};
        }
        return null;
      };
      const a=bank(-1),b=bank(1);
      if(!a||!b||before.componentBySample[a.id]===before.componentBySample[b.id])continue;
      const c0=Math.floor((Math.min(a.point.x,b.point.x)-ACTOR_RADIUS)/cellSize);
      const c1=Math.ceil((Math.max(a.point.x,b.point.x)+ACTOR_RADIUS)/cellSize);
      const r0=Math.floor((Math.min(a.point.y,b.point.y)-ACTOR_RADIUS)/cellSize);
      const r1=Math.ceil((Math.max(a.point.y,b.point.y)+ACTOR_RADIUS)/cellSize);
      if(c0<0||r0<0||c1>columns||r1>rows)continue;
      const x=c0*cellSize,y=r0*cellSize;
      const footprint=Object.freeze({x,y,width:Math.min(bounds.width,c1*cellSize)-x,
        height:Math.min(bounds.height,r1*cellSize)-y});
      if(hasWetMacroVertex(footprint))continue;
      if(base.rivers.some(other=>other!==reach&&touchesReach(footprint,other)&&!sameStraightChannel(reach,other)))continue;
      const openedCellIds: number[]=[];
      let unsafe=false;
      for(let row=r0;row<r1;row++)for(let col=c0;col<c1;col++){
        const cell=base.cells[row*columns+col]!;
        if(cell.steep||cell.lakeId!==-1){unsafe=true;continue;}
        if(cell.river)openedCellIds.push(cell.id);
      }
      if(unsafe||!openedCellIds.length)continue;
      const bankStartElevation=sampleMacroGeography(field,a.point)!.elevation;
      const bankEndElevation=sampleMacroGeography(field,b.point)!.elevation;
      if(Math.abs(bankStartElevation-bankEndElevation)/Math.hypot(b.point.x-a.point.x,b.point.y-a.point.y)>base.maxSlope)continue;
      candidates.push(Object.freeze({id:'bridge/'+reach.from+'/'+reach.to+'/'+along,kind:'bridge',
        riverFrom:reach.from,riverTo:reach.to,start:a.point,end:b.point,startSampleId:a.id,endSampleId:b.id,
        bankStartElevation,bankEndElevation,footprint,openedCellIds:Object.freeze(openedCellIds)}));
    }
  }
  candidates.sort((a,b)=>Math.hypot(a.end.x-a.start.x,a.end.y-a.start.y)
    -Math.hypot(b.end.x-b.start.x,b.end.y-b.start.y)||a.openedCellIds.length-b.openedCellIds.length
    ||a.riverFrom-b.riverFrom||a.riverTo-b.riverTo||a.start.y-b.start.y||a.start.x-b.start.x);
  const cells: RegionBridgeCell[]=[...base.cells];
  const bridges: RegionBridgeCrossing[]=[];
  let barriers=base.barriers,after=before;
  const preferred=selection?.preferredCandidateIds(base,Object.freeze([...candidates]));
  const select=(candidate: RegionBridgeCrossing): boolean=>{
    if(after.componentBySample[candidate.startSampleId]===after.componentBySample[candidate.endSampleId]
      ||bridges.some(bridge=>overlaps(bridge.footprint,candidate.footprint)))return false;
    for(const id of candidate.openedCellIds)
      cells[id]=Object.freeze({...cells[id]!,blocked:false,bridgeId:candidate.id});
    barriers=buildRegionSurfaceBarriers(cells,columns,rows);
    const updated={...base,cells,barriers};
    const currentNav=createZoneNavigation(bounds,barriers);
    if(!currentNav.movementSegmentClear(candidate.start,candidate.end,barriers,ACTOR_RADIUS))
      throw new Error('Bridge footprint does not support actor movement: '+candidate.id);
    after=analyzeRegionSurfaceConnectivity(updated);
    if(after.componentBySample[candidate.startSampleId]!<0||
      after.componentBySample[candidate.startSampleId]!==after.componentBySample[candidate.endSampleId])
      throw new Error('Bridge failed to connect sampled banks: '+candidate.id);
    bridges.push(candidate);
    return true;
  };
  // Spend preference slots only on actually accepted corridors. Then return
  // to the original deterministic ordering for remaining budget/components.
  let selectedPreferred=0;
  if(selection&&preferred)for(const candidate of candidates){
    if(bridges.length>=maxBridges||selectedPreferred>=selection.maxPreferred)break;
    if(preferred.has(candidate.id)&&select(candidate))selectedPreferred++;
  }
  for(const candidate of candidates){
    if(bridges.length>=maxBridges)break;
    select(candidate);
  }
  const surface=Object.freeze({...base,cells:Object.freeze(cells),barriers,bridges:Object.freeze(bridges)});
  return Object.freeze({surface,before,after,eligibleCandidateCount:candidates.length});
}
