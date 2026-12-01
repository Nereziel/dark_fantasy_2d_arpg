// MIT — #208 WG2c3b: bounded, explicit graded mountain-pass patches.
// Preview only. Graded terrain is a single continuous height surface, not
// a second traversable floor or an exemption from collision.
import type { Point } from '../core/types';
import { ACTOR_RADIUS, createZoneNavigation } from './navigation';
import { sampleMacroGeography, type RegionMacroGeography } from './macroGeography';
import { buildRegionBridgePlan, type RegionBridgeOptions, type RegionBridgeSurface,
  type RegionBridgeCell, type RegionBridgeSelectionPolicy } from './regionBridgeCrossings';
import { buildRegionSurfaceBarriers } from './regionSurfaceGeometry';
import { analyzeRegionSurfaceConnectivity, type RegionSurfaceConnectivity } from './regionSurfaceConnectivity';

export interface RegionPassOptions extends RegionBridgeOptions {
  readonly maxPasses?: number;
}
export interface PassFootprint {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
export interface RegionMountainPass {
  readonly id: string;
  readonly kind: 'pass';
  readonly start: Readonly<Point>;
  readonly end: Readonly<Point>;
  readonly startSampleId: number;
  readonly endSampleId: number;
  readonly footprint: PassFootprint;
  readonly cellSize: number;
  readonly columns: number;
  readonly rows: number;
  /** Row-major vertex elevations. Bilinear patches replace native ground;
   * the complete perimeter is identical to the native height surface. */
  readonly elevation: readonly number[];
  readonly maxCutFill: number;
  readonly openedCellIds: readonly number[];
}
export interface RegionPassCell extends RegionBridgeCell {
  readonly passId?: string;
}
export interface RegionPassSurface extends RegionBridgeSurface {
  readonly cells: readonly RegionPassCell[];
  readonly passes: readonly RegionMountainPass[];
}
export interface RegionPassPlan {
  readonly surface: RegionPassSurface;
  readonly before: RegionSurfaceConnectivity;
  readonly afterBridges: RegionSurfaceConnectivity;
  readonly after: RegionSurfaceConnectivity;
  readonly eligiblePassCount: number;
}
interface CandidatePass {
  readonly pass: RegionMountainPass;
  readonly cells: readonly RegionPassCell[];
}

const SAMPLE=40;
const MAX_PASSES=12;
const MAX_SPAN=320;
const APRON=80;
const MAX_CUT_FILL=48; // provisional world-unit grading budget

function overlaps(a: PassFootprint,b: PassFootprint): boolean {
  return a.x<b.x+b.width&&a.x+a.width>b.x&&a.y<b.y+b.height&&a.y+a.height>b.y;
}
function lerp(a: number,b: number,t: number): number {
  return t===0?a:t===1?b:a+(b-a)*t;
}

/** Sample the exact replacement patch used to classify pass slopes. Outside
 * its closed extent return null; the caller uses the native macro surface.
 * Adjacent patches meet native terrain exactly and cannot overlap interiors. */
export function sampleMountainPassElevation(pass: RegionMountainPass,
  point: Readonly<Point>): number|null {
  const {footprint:f,cellSize:s,columns,rows,elevation}=pass;
  if(!Number.isFinite(point.x)||!Number.isFinite(point.y)||point.x<f.x||point.y<f.y||
    point.x>f.x+f.width||point.y>f.y+f.height)return null;
  const u=(point.x-f.x)/s,v=(point.y-f.y)/s;
  const col=Math.min(columns-1,Math.floor(u)),row=Math.min(rows-1,Math.floor(v));
  const i=row*(columns+1)+col;
  return lerp(lerp(elevation[i]!,elevation[i+1]!,u-col),
    lerp(elevation[i+columns+1]!,elevation[i+columns+2]!,u-col),v-row);
}

/** Build only from one owning macro field and its bridge plan. Search bounded
 * straight cardinal corridors between distinct accessible sample components.
 * Grade a dry corridor and taper into native terrain across a wider apron.
 * Reject excessive cut/fill, wet or bridge patches, excessive grade, or any
 * newly blocked cell. Every accepted opening has an explicit patch owner.
 * This is preview grading, not recomputed drainage or final road routing.
 */
export function buildRegionPassPlan(field: RegionMacroGeography,
  options: RegionPassOptions = {}, selection?: RegionBridgeSelectionPolicy): RegionPassPlan {
  const maxPasses=options.maxPasses??8;
  if(!Number.isSafeInteger(maxPasses)||maxPasses<0||maxPasses>MAX_PASSES)
    throw new RangeError('Invalid mountain pass budget');
  const bridges=buildRegionBridgePlan(field,options,selection);
  const base=bridges.surface, before=bridges.after;
  const {bounds,cellSize:s,columns,rows}=base;
  const center=(id: number): Point=>{
    const x=(id%before.columns)*SAMPLE,y=Math.floor(id/before.columns)*SAMPLE;
    return {x:x+Math.min(SAMPLE,bounds.width-x)/2,y:y+Math.min(SAMPLE,bounds.height-y)/2};
  };
  const makeCandidate=(startId: number,endId: number): CandidatePass|null=>{
    const start=center(startId),end=center(endId),horizontal=start.y===end.y;
    const a=horizontal?start.x:start.y,b=horizontal?end.x:end.y,t=horizontal?start.y:start.x;
    const along0=Math.floor((a-ACTOR_RADIUS)/s)*s,along1=Math.ceil((b+ACTOR_RADIUS)/s)*s;
    const inner0=Math.floor((t-ACTOR_RADIUS)/s)*s,inner1=Math.ceil((t+ACTOR_RADIUS)/s)*s;
    const across0=inner0-APRON,across1=inner1+APRON;
    const footprint=Object.freeze(horizontal?
      {x:along0,y:across0,width:along1-along0,height:across1-across0}:
      {x:across0,y:along0,width:across1-across0,height:along1-along0});
    const {x,y,width,height}=footprint;
    // Do not grade clipped edge cells or alter any part of a bridge corridor.
    if(x<0||y<0||x+width>bounds.width||y+height>bounds.height||
      base.bridges.some(bridge=>overlaps(bridge.footprint,footprint)))return null;
    const nc=width/s,nr=height/s,c0=x/s,r0=y/s;
    // Protect actual water, plus all macro patches touching potential lake
    // vertices (even if their fully submerged core was not rasterized).
    const macro=field.cellSize,stride=field.columns+1;
    for(let row=Math.floor(y/macro);row<=Math.min(field.rows,Math.ceil((y+height)/macro));row++)
      for(let col=Math.floor(x/macro);col<=Math.min(field.columns,Math.ceil((x+width)/macro));col++)
        if(base.hydrology.lakeByVertex[row*stride+col]!==-1)return null;
    let hasSteep=false;
    for(let row=0;row<nr;row++)for(let col=0;col<nc;col++){
      const c=base.cells[(r0+row)*columns+c0+col]!;
      if(c.river||c.lakeId!==-1)return null;
      if(c.steep)hasSteep=true;
    }
    if(!hasSteep)return null;
    const elevation: number[]=[];
    let maxCutFill=0;
    const native=(along: number,across: number): number=>
      sampleMacroGeography(field,horizontal?{x:along,y:across}:{x:across,y:along})!.elevation;
    for(let row=0;row<=nr;row++)for(let col=0;col<=nc;col++){
      const along=horizontal?x+col*s:y+row*s,across=horizontal?y+row*s:x+col*s;
      const original=native(along,across);
      const weight=across<inner0?(across-across0)/APRON:across>inner1?(across1-across)/APRON:1;
      const target=lerp(native(along0,across),native(along1,across),(along-along0)/(along1-along0));
      // Exact native perimeter, including floating point endpoints.
      const z=weight===0||along===along0||along===along1?original:lerp(original,target,weight);
      maxCutFill=Math.max(maxCutFill,Math.abs(z-original));
      if(maxCutFill>MAX_CUT_FILL)return null;
      elevation.push(z);
    }
    const id='pass/'+startId+'/'+endId;
    const changed: RegionPassCell[]=[],openedCellIds: number[]=[];
    for(let row=0;row<nr;row++)for(let col=0;col<nc;col++){
      const old=base.cells[(r0+row)*columns+c0+col]!;
      const i=row*(nc+1)+col,z00=elevation[i]!,z10=elevation[i+1]!,
        z01=elevation[i+nc+1]!,z11=elevation[i+nc+2]!;
      const dx=Math.max(Math.abs(z10-z00),Math.abs(z11-z01))/s;
      const dy=Math.max(Math.abs(z01-z00),Math.abs(z11-z10))/s;
      const maxSlope=Math.hypot(dx,dy),steep=maxSlope>base.maxSlope;
      // The central strip covers the entire swept actor footprint. All
      // its cells must satisfy the grade limit, not just the centerline.
      const across=horizontal?old.y:old.x;
      if(steep&&across<inner1&&across+s>inner0)return null;
      // A graded apron may retain native cliffs, but may not introduce
      // new barriers in previously traversable terrain.
      if(steep&&!old.steep)return null;
      if(old.steep&&!steep)openedCellIds.push(old.id);
      changed.push(Object.freeze({...old,maxSlope,steep,blocked:steep,passId:id}));
    }
    if(!openedCellIds.length)return null;
    const pass=Object.freeze({id,kind:'pass' as const,start:Object.freeze(start),end:Object.freeze(end),
      startSampleId:startId,endSampleId:endId,footprint,cellSize:s,columns:nc,rows:nr,
      elevation:Object.freeze(elevation),maxCutFill,openedCellIds:Object.freeze(openedCellIds)});
    return {pass,cells:changed};
  };
  // Keep only lightweight ranking keys. Rebuild the local height patch at
  // selection time instead of retaining a full raster for every candidate.
  const candidates: {startId: number;endId: number;maxCutFill: number;span: number}[]=[];
  if(maxPasses>0&&before.components.length>1)for(let id=0;id<before.componentBySample.length;id++){
    if(before.componentBySample[id]!<0)continue;
    const col=id%before.columns,row=Math.floor(id/before.columns);
    for(const horizontal of [true,false]){
      for(let step=1;step<=MAX_SPAN/SAMPLE;step++){
        if(horizontal?col+step>=before.columns:row+step>=before.rows)break;
        const to=id+step*(horizontal?1:before.columns),component=before.componentBySample[to]!;
        if(component<0)continue;
        if(component!==before.componentBySample[id]){
          const candidate=makeCandidate(id,to);
          if(candidate)candidates.push({startId:id,endId:to,maxCutFill:candidate.pass.maxCutFill,
            span:Math.hypot(candidate.pass.end.x-candidate.pass.start.x,candidate.pass.end.y-candidate.pass.start.y)});
        }
        break; // nearest accessible bank in this direction only
      }
    }
  }
  candidates.sort((a,b)=>a.maxCutFill-b.maxCutFill||a.span-b.span||a.startId-b.startId||a.endId-b.endId);
  const cells: RegionPassCell[]=[...base.cells],passes: RegionMountainPass[]=[];
  let barriers=base.barriers,after=before;
  for(const key of candidates){
    if(passes.length>=maxPasses)break;
    if(after.componentBySample[key.startId]===after.componentBySample[key.endId])continue;
    const candidate=makeCandidate(key.startId,key.endId);
    if(!candidate)throw Error('Mountain pass candidate did not replay');
    const p=candidate.pass;
    if(passes.some(other=>overlaps(other.footprint,p.footprint)))continue;
    for(const cell of candidate.cells)cells[cell.id]=cell;
    barriers=buildRegionSurfaceBarriers(cells,columns,rows);
    const nav=createZoneNavigation(bounds,barriers);
    if(!nav.movementSegmentClear(p.start,p.end,barriers,ACTOR_RADIUS))
      throw Error('Mountain pass lacks swept actor clearance: '+p.id);
    after=analyzeRegionSurfaceConnectivity({...base,cells,barriers});
    if(after.componentBySample[p.startSampleId]!<0||
      after.componentBySample[p.startSampleId]!==after.componentBySample[p.endSampleId])
      throw Error('Mountain pass failed to join samples: '+p.id);
    passes.push(p);
  }
  const surface=Object.freeze({...base,cells:Object.freeze(cells),barriers,passes:Object.freeze(passes)});
  return Object.freeze({surface,before:bridges.before,afterBridges:before,after,eligiblePassCount:candidates.length});
}
