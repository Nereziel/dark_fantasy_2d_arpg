// MIT — #208 WG2c3i: new bridge decks on the owning replay height/river lattice.
// Preview only: no old crossing permissions, flood certification, structural
// simulation, runtime height physics, or renderer/gameplay activation.
import type { Point } from '../core/types';
import type { RegionMacroGeography } from './macroGeography';
import { ACTOR_RADIUS, createZoneNavigation } from './navigation';
import { buildRegionReplayedSurface, type RegionReplayedSurface, type RegionReplayedCell } from './regionReplayedSurface';
import type { RegionChannelBedOptions } from './regionChannelBed';
import { buildRegionSurfaceBarriers, type RegionRiverReach } from './regionSurfaceGeometry';
import { CHANNEL_STAGE_RISE } from './regionFordCrossings';
import { analyzeRegionSurfaceConnectivity, type RegionSurfaceConnectivity } from './regionSurfaceConnectivity';

export const REPLAY_BRIDGE_MAX_RISE=24;
export const REPLAY_BRIDGE_CLEARANCE=1;
export const REPLAY_BRIDGE_MAX_GRADE=.35;
const SAMPLE=40,MAX_SPAN=320,MAX_BRIDGES=12,EPS=1e-8;

export interface ReplayBridgeOptions extends RegionChannelBedOptions {
  readonly maxReplayBridges?: number;
}
export interface ReplayBridgeFootprint {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
export interface ReplayBridgeDeck {
  readonly id: string;
  readonly kind: 'bridge';
  readonly start: Readonly<Point>;
  readonly end: Readonly<Point>;
  readonly startSampleId: number;
  readonly endSampleId: number;
  readonly footprint: ReplayBridgeFootprint;
  readonly cellSize: number;
  readonly columns: number;
  readonly rows: number;
  /** Separate continuous bilinear walking surface. Native bed remains intact. */
  readonly elevation: readonly number[];
  readonly maxRise: number;
  readonly maxGrade: number;
  /** Bounds all replay channel-stage proxies over the intersecting reaches,
   * not a physical flood level. Every opened cell lies above its local bound. */
  readonly maxDesignStage: number;
  readonly reachFromIds: readonly number[];
  readonly unsupportedReachCount: number;
  readonly openedCellIds: readonly number[];
}
export interface ReplayBridgeCell extends RegionReplayedCell {
  readonly deckId?: string;
}
export interface ReplayBridgeSurface extends RegionReplayedSurface {
  readonly cells: readonly ReplayBridgeCell[];
  readonly decks: readonly ReplayBridgeDeck[];
}
export interface ReplayBridgePlan {
  readonly surface: ReplayBridgeSurface;
  readonly before: RegionSurfaceConnectivity;
  readonly after: RegionSurfaceConnectivity;
  readonly eligibleCandidateCount: number;
  readonly consideredCorridorCount: number;
}

function touches(rect: ReplayBridgeFootprint,r: RegionRiverReach): boolean {
  const dx=Math.max(0,Math.min(r.start.x,r.end.x)-rect.x-rect.width,rect.x-Math.max(r.start.x,r.end.x));
  const dy=Math.max(0,Math.min(r.start.y,r.end.y)-rect.y-rect.height,rect.y-Math.max(r.start.y,r.end.y));
  return dx*dx+dy*dy<(r.width/2)**2;
}
function adjacent(a: ReplayBridgeFootprint,b: ReplayBridgeFootprint): boolean {
  return a.x<=b.x+b.width&&a.x+a.width>=b.x&&a.y<=b.y+b.height&&a.y+a.height>=b.y;
}
function blend(a: number,b: number,t: number): number {
  return t===0?a:t===1?b:a+(b-a)*t;
}
export function sampleReplayBridgeElevation(deck: ReplayBridgeDeck,point: Readonly<Point>): number|null {
  const f=deck.footprint,s=deck.cellSize;
  if(!Number.isFinite(point.x)||!Number.isFinite(point.y)||point.x<f.x||point.y<f.y||
    point.x>f.x+f.width||point.y>f.y+f.height)return null;
  const u=(point.x-f.x)/s,v=(point.y-f.y)/s;
  const col=Math.min(deck.columns-1,Math.floor(u)),row=Math.min(deck.rows-1,Math.floor(v));
  const stride=deck.columns+1,i=row*stride+col,z=deck.elevation;
  return blend(blend(z[i]!,z[i+1]!,u-col),blend(z[i+stride]!,z[i+stride+1]!,u-col),v-row);
}

/** A single unbranched connected replay channel must traverse the proposed
 * corridor once. Fine reaches may bend: no assumption that a 10-unit reach
 * is long enough to contain the entire actor footprint. Half-open line
 * intersections count shared perpendicular endpoints exactly once. */
function singleChannel(reaches: readonly RegionRiverReach[],start: Readonly<Point>,end: Readonly<Point>): boolean {
  if(!reaches.length||reaches.some(r=>r.kind!=='channel'))return false;
  const incoming=new Set<number>(),outgoing=new Map<number,number>();
  let crossings=0;
  const horizontal=start.y===end.y,along=horizontal?start.y:start.x;
  const low=horizontal?start.x:start.y,high=horizontal?end.x:end.y;
  for(const r of reaches){
    if(incoming.has(r.to)||outgoing.has(r.from))return false;
    incoming.add(r.to);outgoing.set(r.from,r.to);
    const a=horizontal?r.start.y:r.start.x,b=horizontal?r.end.y:r.end.x;
    const cross=horizontal?r.start.x:r.start.y;
    if(a===b){
      if(a===along)return false; // no longitudinal channel on the deck centerline
    }else if(along>=Math.min(a,b)&&along<Math.max(a,b)&&cross>low&&cross<high)crossings++;
  }
  if(crossings!==1)return false;
  const roots=[...outgoing.keys()].filter(v=>!incoming.has(v));
  if(roots.length!==1)return false;
  let visited=0,at=roots[0]!;
  while(outgoing.has(at)){
    at=outgoing.get(at)!;
    if(++visited>reaches.length)return false;
  }
  return visited===reaches.length;
}

/** Find new dry-bank corridors on the replay mask. Fit a separate deck
 * above native ground and the local conservative channel-stage envelope
 * (drainage surface + target rise + clearance). Extend the required deck
 * height into approaches using an axis-wise slope-limited envelope; reject
 * if the exact bilinear slope/rise limits or native dry-side/entry seams
 * fail. Unsupported bank stages are reported, not assumed contained.
 * Every accepted water-only opening is owned by one exact deck mesh.
 */
export function buildRegionReplayBridgePlan(field: RegionMacroGeography,
  options: ReplayBridgeOptions = {}): ReplayBridgePlan {
  const budget=options.maxReplayBridges??8;
  if(!Number.isSafeInteger(budget)||budget<0||budget>MAX_BRIDGES)
    throw new RangeError('Invalid replay bridge budget');
  const replay=buildRegionReplayedSurface(field,options),base=replay.surface,before=replay.connectivity;
  const {bounds,columns,rows,heightGrid,hydrology}=base,s=base.cellSize,gridStride=columns+1;
  const limit=Math.min(base.maxSlope,REPLAY_BRIDGE_MAX_GRADE);
  const supported=new Set(base.channelProfiles.filter(p=>p.supported).map(p=>p.riverFrom));
  const center=(id: number): Point=>{
    const x=id%before.columns*SAMPLE,y=Math.floor(id/before.columns)*SAMPLE;
    return {x:x+Math.min(SAMPLE,bounds.width-x)/2,y:y+Math.min(SAMPLE,bounds.height-y)/2};
  };
  const makeCandidate=(startId: number,endId: number): ReplayBridgeDeck|null=>{
    const start=center(startId),end=center(endId),horizontal=start.y===end.y;
    const c0=Math.floor((Math.min(start.x,end.x)-ACTOR_RADIUS)/s);
    const c1=Math.ceil((Math.max(start.x,end.x)+ACTOR_RADIUS)/s);
    const r0=Math.floor((Math.min(start.y,end.y)-ACTOR_RADIUS)/s);
    const r1=Math.ceil((Math.max(start.y,end.y)+ACTOR_RADIUS)/s);
    const nc=c1-c0,nr=r1-r0,stride=nc+1;
    const f=Object.freeze({x:c0*s,y:r0*s,width:nc*s,height:nr*s});
    if(c0<0||r0<0||c1>columns||r1>rows||f.x+f.width>bounds.width||f.y+f.height>bounds.height)return null;
    const opened: number[]=[];
    for(let row=r0;row<r1;row++)for(let col=c0;col<c1;col++){
      const c=base.cells[row*columns+col]!;
      if(c.steep||c.lakeId!==-1||c.wetLakeIds.length>0)return null;
      if(c.river)opened.push(c.id);
    }
    if(!opened.length)return null;
    const reaches=base.rivers.filter(r=>touches(f,r));
    if(!singleChannel(reaches,start,end))return null;
    const required=new Float64Array((nc+1)*(nr+1));required.fill(-Infinity);
    let maxDesignStage=-Infinity;
    for(const id of opened){
      const c=base.cells[id]!;
      const near=reaches.filter(r=>touches(c,r));
      if(!near.length)return null;
      const stage=Math.max(...near.map(r=>Math.max(hydrology.surface[r.from]!,hydrology.surface[r.to]!)+CHANNEL_STAGE_RISE));
      maxDesignStage=Math.max(maxDesignStage,stage);
      const v=(Math.floor(id/columns)-r0)*stride+id%columns-c0;
      for(const k of [v,v+1,v+stride,v+stride+1])required[k]=Math.max(required[k]!,stage+REPLAY_BRIDGE_CLEARANCE);
    }
    // Separable max-plus distance transform: exact bounded Manhattan
    // envelope of the water-cell vertex constraints, O(deck vertices).
    const delta=limit/Math.SQRT2*s;
    for(let row=0;row<=nr;row++){
      for(let col=1;col<=nc;col++){
        const i=row*stride+col;required[i]=Math.max(required[i]!,required[i-1]!-delta);
      }
      for(let col=nc-1;col>=0;col--){
        const i=row*stride+col;required[i]=Math.max(required[i]!,required[i+1]!-delta);
      }
    }
    for(let col=0;col<=nc;col++){
      for(let row=1;row<=nr;row++){
        const i=row*stride+col;required[i]=Math.max(required[i]!,required[i-stride]!-delta);
      }
      for(let row=nr-1;row>=0;row--){
        const i=row*stride+col;required[i]=Math.max(required[i]!,required[i+stride]!-delta);
      }
    }
    const elevation: number[]=[];let maxRise=0,maxGrade=0;
    for(let row=0;row<=nr;row++)for(let col=0;col<=nc;col++){
      const x=c0+col,y=r0+row,native=heightGrid.elevation[y*gridStride+x]!;
      const z=Math.max(native,required[row*stride+col]!);
      const rise=z-native;
      if(rise>REPLAY_BRIDGE_MAX_RISE)return null;
      // Exact entry seams and all side seams adjoining walkable land.
      // No new vertical step on a legal transition into the deck.
      if(rise>EPS){
        if(horizontal?(col===0||col===nc):(row===0||row===nr))return null;
        for(const dy of [-1,0])for(const dx of [-1,0]){
          const xx=x+dx,yy=y+dy;
          if(xx<0||yy<0||xx>=columns||yy>=rows)continue;
          if((xx<c0||xx>=c1||yy<r0||yy>=r1)&&!base.cells[yy*columns+xx]!.blocked)return null;
        }
      }
      elevation.push(rise<=EPS?native:z);maxRise=Math.max(maxRise,rise<=EPS?0:rise);
    }
    for(let row=0;row<nr;row++)for(let col=0;col<nc;col++){
      const i=row*stride+col,z=elevation[i]!,a=elevation[i+1]!,b=elevation[i+stride]!,d=elevation[i+stride+1]!;
      const grade=Math.hypot(Math.max(Math.abs(a-z),Math.abs(d-b))/s,
        Math.max(Math.abs(b-z),Math.abs(d-a))/s);
      if(grade>limit)return null;
      maxGrade=Math.max(maxGrade,grade);
    }
    const id='replay-bridge/'+startId+'/'+endId;
    return Object.freeze({id,kind:'bridge' as const,start:Object.freeze(start),end:Object.freeze(end),
      startSampleId:startId,endSampleId:endId,footprint:f,cellSize:s,columns:nc,rows:nr,
      elevation:Object.freeze(elevation),maxRise,maxGrade,maxDesignStage,
      reachFromIds:Object.freeze(reaches.map(r=>r.from)),
      unsupportedReachCount:reaches.filter(r=>!supported.has(r.from)).length,
      openedCellIds:Object.freeze(opened)});
  };
  const candidates: {startId: number;endId: number;span: number;rise: number}[]=[];
  let consideredCorridorCount=0;
  if(budget>0&&before.components.length>1)for(let id=0;id<before.componentBySample.length;id++){
    if(before.componentBySample[id]!<0)continue;
    const col=id%before.columns,row=Math.floor(id/before.columns);
    for(const horizontal of [true,false]){
      for(let step=1;step<=MAX_SPAN/SAMPLE;step++){
        if(horizontal?col+step>=before.columns:row+step>=before.rows)break;
        const to=id+step*(horizontal?1:before.columns),component=before.componentBySample[to]!;
        if(component<0)continue;
        if(component!==before.componentBySample[id]){
          consideredCorridorCount++;
          const d=makeCandidate(id,to);
          if(d)candidates.push({startId:id,endId:to,span:Math.hypot(d.end.x-d.start.x,d.end.y-d.start.y),rise:d.maxRise});
        }
        break;
      }
    }
  }
  candidates.sort((a,b)=>a.span-b.span||a.rise-b.rise||a.startId-b.startId||a.endId-b.endId);
  const cells: ReplayBridgeCell[]=[...base.cells],decks: ReplayBridgeDeck[]=[];
  let barriers=base.barriers,after=before;
  for(const key of candidates){
    if(decks.length>=budget)break;
    if(after.componentBySample[key.startId]===after.componentBySample[key.endId])continue;
    const d=makeCandidate(key.startId,key.endId);
    if(!d)throw Error('Replay bridge candidate did not replay');
    if(decks.some(other=>adjacent(d.footprint,other.footprint)))continue;
    const f=d.footprint,opened=new Set(d.openedCellIds);
    for(let y=f.y;y<f.y+f.height;y+=s)for(let x=f.x;x<f.x+f.width;x+=s){
      const id=y/s*columns+x/s,c=cells[id]!;
      cells[id]=Object.freeze({...c,deckId:d.id,blocked:opened.has(id)?false:c.blocked});
    }
    barriers=buildRegionSurfaceBarriers(cells,columns,rows);
    const nav=createZoneNavigation(bounds,barriers);
    if(!nav.movementSegmentClear(d.start,d.end,barriers,ACTOR_RADIUS))
      throw Error('Replay bridge failed actor clearance: '+d.id);
    after=analyzeRegionSurfaceConnectivity({...base,cells,barriers});
    if(after.componentBySample[d.startSampleId]!<0||
      after.componentBySample[d.startSampleId]!==after.componentBySample[d.endSampleId])
      throw Error('Replay bridge failed to connect banks: '+d.id);
    decks.push(d);
  }
  const surface=Object.freeze({...base,cells:Object.freeze(cells),barriers,decks:Object.freeze(decks)});
  return Object.freeze({surface,before,after,eligibleCandidateCount:candidates.length,consideredCorridorCount});
}
