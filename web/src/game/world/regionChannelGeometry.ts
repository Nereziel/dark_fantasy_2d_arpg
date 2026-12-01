// MIT — #208 WG2c3f: bank-constrained stage and native cross-section shoreline.
// Preview hydraulic proxy, not a fluid solver. No terrain cutting, change of
// the river graph, replacement of conservative water masks or live rendering.
import type { Point } from '../core/types';
import { sampleMacroGeography, type RegionMacroGeography } from './macroGeography';
import type { RegionSurfaceGeometry } from './regionSurfaceGeometry';
import type { RegionChannelProfile } from './regionFordCrossings';

export const MIN_SUPPORTED_CHANNEL_DEPTH=.5;
const EPS=1e-8;

export interface BankLimitedChannelProfile extends RegionChannelProfile {
  readonly minCenterDepth: number;
  /** Both native lateral banks support stage over the entire cardinal reach.
   * Does not certify cap geometry, tributaries, flooding or hydraulic capacity. */
  readonly bankContained: boolean;
  readonly supported: boolean;
}
export interface ChannelCrossSection {
  readonly center: Readonly<Point>;
  readonly stage: number;
  readonly centerDepth: number;
  /** First dry intersection on each side, null if wet at the nominal bank
   * or clipped before a bank can be verified. No fabricated shoreline. */
  readonly negativeShore: Readonly<Point>|null;
  readonly positiveShore: Readonly<Point>|null;
  readonly wetWidth: number|null;
  readonly wettedArea: number|null;
  readonly maxDepth: number;
}

function linear(a: number,b: number,t: number): number {
  return t===0?a:t===1?b:a+(b-a)*t;
}
function sidePoint(point: Readonly<Point>,vertical: boolean,offset: number): Point {
  return vertical?{x:point.x+offset,y:point.y}:{x:point.x,y:point.y+offset};
}

/** Fit one stage per dry-channel vertex, capped by both native banks at
 * all incident reaches. The target rise is an upper bound, not a physical
 * discharge model. Missing/low banks cannot manufacture positive depth.
 * Propagate stage caps downstream in DAG order; no uphill water surface.
 * Ground and banks are linear along each cardinal macro edge, hence the
 * endpoint containment and center depth tests cover its whole length.
 */
export function buildBankLimitedChannelProfiles(field: RegionMacroGeography,
  base: RegionSurfaceGeometry,targetRise: number): readonly BankLimitedChannelProfile[] {
  if(!Number.isFinite(targetRise)||targetRise<MIN_SUPPORTED_CHANNEL_DEPTH)
    throw new RangeError('Invalid channel target rise');
  const reaches=base.rivers.filter(r=>r.kind==='channel'),ground=base.hydrology.surface;
  const n=ground.length,stage=new Float64Array(n),cap=new Float64Array(n);
  cap.fill(Infinity);
  const outgoing=new Map<number,number>(),indegree=new Uint32Array(n),active=new Uint8Array(n);
  const bankCap=(point: Readonly<Point>,vertical: boolean,width: number): number=>{
    const a=sampleMacroGeography(field,sidePoint(point,vertical,-width/2));
    const b=sampleMacroGeography(field,sidePoint(point,vertical,width/2));
    return a&&b?Math.min(a.elevation,b.elevation):-Infinity;
  };
  for(const r of reaches){
    const vertical=r.start.x===r.end.x;
    cap[r.from]=Math.min(cap[r.from]!,bankCap(r.start,vertical,r.width));
    cap[r.to]=Math.min(cap[r.to]!,bankCap(r.end,vertical,r.width));
    if(outgoing.has(r.from))throw Error('Multiple outgoing channel reaches');
    outgoing.set(r.from,r.to);indegree[r.to]=indegree[r.to]!+1;
    active[r.from]=1;active[r.to]=1;
  }
  const queue: number[]=[];let activeCount=0;
  for(let id=0;id<n;id++)if(active[id]){
    activeCount++;
    stage[id]=Math.max(ground[id]!,Math.min(ground[id]!+targetRise,cap[id]!));
    if(indegree[id]===0)queue.push(id);
  }
  for(let head=0;head<queue.length;head++){
    const from=queue[head]!,to=outgoing.get(from);
    if(to===undefined)continue;
    stage[to]=Math.min(stage[to]!,stage[from]!);
    indegree[to]=indegree[to]!-1;
    if(indegree[to]===0)queue.push(to);
  }
  if(queue.length!==activeCount)throw Error('Cyclic channel stage network');
  return Object.freeze(reaches.map(r=>{
    const stageStart=stage[r.from]!,stageEnd=stage[r.to]!;
    const minCenterDepth=Math.min(stageStart-ground[r.from]!,stageEnd-ground[r.to]!);
    const vertical=r.start.x===r.end.x;
    const bankContained=stageStart<=bankCap(r.start,vertical,r.width)+EPS&&
      stageEnd<=bankCap(r.end,vertical,r.width)+EPS;
    return Object.freeze({riverFrom:r.from,riverTo:r.to,start:r.start,end:r.end,width:r.width,flow:r.flow,
      stageStart,stageEnd,minCenterDepth,bankContained,
      supported:bankContained&&minCenterDepth+EPS>=MIN_SUPPORTED_CHANNEL_DEPTH&&stageStart>=stageEnd});
  }));
}

/** Exact piecewise-linear native cross-section at a fraction of a cardinal
 * reach. Intersect the center-connected water with the first dry point on
 * each side; split at every native macro breakpoint (including clipped
 * bounds). Integrate only that center-connected section. An unsupported
 * section reports null width/area, not a guessed rectangular channel.
 */
export function sampleChannelCrossSection(field: RegionMacroGeography,
  profile: RegionChannelProfile,fraction: number): ChannelCrossSection|null {
  if(!Number.isFinite(fraction)||fraction<0||fraction>1)return null;
  const center=Object.freeze({x:linear(profile.start.x,profile.end.x,fraction),
    y:linear(profile.start.y,profile.end.y,fraction)});
  const native=sampleMacroGeography(field,center);
  if(!native)return null;
  const vertical=profile.start.x===profile.end.x;
  if(!vertical&&profile.start.y!==profile.end.y)return null;
  const stage=linear(profile.stageStart,profile.stageEnd,fraction);
  const centerDepth=Math.max(0,stage-native.elevation);
  if(centerDepth<=EPS)return Object.freeze({center,stage,centerDepth,
    negativeShore:null,positiveShore:null,wetWidth:null,wettedArea:null,maxDepth:centerDepth});
  const axis=vertical?center.x:center.y,bound=vertical?field.bounds.width:field.bounds.height;
  const side=(sign: number)=>{
    const limit=Math.min(profile.width/2,sign<0?axis:bound-axis);
    const distances=[0,limit];
    const a=Math.min(axis,axis+sign*limit),b=Math.max(axis,axis+sign*limit);
    for(let v=Math.ceil(a/field.cellSize)*field.cellSize;v<b;v+=field.cellSize)
      if(v>a)distances.push(Math.abs(v-axis));
    distances.sort((a,b)=>a-b);
    let previous=0,depth=centerDepth,area=0,maxDepth=centerDepth;
    for(const distance of distances.slice(1)){
      const z=sampleMacroGeography(field,sidePoint(center,vertical,sign*distance))!.elevation;
      const next=stage-z,span=distance-previous;
      // Endpoint stage may equal the bank to within arithmetic roundoff.
      if(next<=EPS){
        const wetLength=span*depth/(depth-Math.min(next,0)),shoreDistance=previous+wetLength;
        return {shore:Object.freeze(sidePoint(center,vertical,sign*shoreDistance)),
          distance:shoreDistance,area:area+depth*wetLength/2,maxDepth};
      }
      area+=(depth+next)*span/2;maxDepth=Math.max(maxDepth,next);
      previous=distance;depth=next;
    }
    return {shore:null,distance:limit,area,maxDepth};
  };
  const negative=side(-1),positive=side(1),contained=negative.shore!==null&&positive.shore!==null;
  return Object.freeze({center,stage,centerDepth,negativeShore:negative.shore,positiveShore:positive.shore,
    wetWidth:contained?negative.distance+positive.distance:null,
    wettedArea:contained?negative.area+positive.area:null,
    maxDepth:Math.max(negative.maxDepth,positive.maxDepth)});
}
