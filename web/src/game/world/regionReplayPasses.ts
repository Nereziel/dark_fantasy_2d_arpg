// MIT — #208 WG2c3j: dry grading on the replay lattice, with a strict drainage gate.
// Preview only. Preserve the final deck reservations and never excuse a water cell.
import type { Point } from '../core/types';
import type { RegionMacroGeography } from './macroGeography';
import { ACTOR_RADIUS, createZoneNavigation } from './navigation';
import { buildRegionReplayBridgePlan, type ReplayBridgeOptions, type ReplayBridgeSurface,
  type ReplayBridgeCell } from './regionReplayBridges';
import { type RegionMountainPass, type PassFootprint } from './regionPassCrossings';
import { buildRegionRefinedSurfaceGeometry, buildRegionSurfaceBarriers,
  type RegionSurfaceGeometry } from './regionSurfaceGeometry';
import { buildBankLimitedChannelProfiles } from './regionChannelGeometry';
import { CHANNEL_STAGE_RISE } from './regionFordCrossings';
import { analyzeRegionSurfaceConnectivity, type RegionSurfaceConnectivity } from './regionSurfaceConnectivity';

const SAMPLE=40,SPAN=320,APRON=80,MAX_CUT_FILL=48,MAX_PASSES=12,MAX_REPLAYS=16;
export interface ReplayPassOptions extends ReplayBridgeOptions {
  readonly maxReplayPasses?: number;
  /** Cap expensive whole-region replays, independent of successful passes. */
  readonly maxPassDrainageReplays?: number;
}
export interface ReplayPassCell extends ReplayBridgeCell {
  readonly replayPassId?: string;
}
export interface ReplayPassSurface extends ReplayBridgeSurface {
  readonly cells: readonly ReplayPassCell[];
  readonly replayPasses: readonly RegionMountainPass[];
}
export type PassRejection = 'boundary'|'deck'|'lake'|'river'|'no-steep'|'cut-fill'|'grade'|'new-barrier'|'no-opening';
export interface PassCorridorEvidence {
  readonly componentId: number;
  readonly sampleCount: number;
  readonly corridors: number;
  readonly eligible: number;
  readonly rejected: Readonly<Record<PassRejection,number>>;
}
export interface ReplayPassPlan {
  readonly surface: ReplayPassSurface;
  readonly before: RegionSurfaceConnectivity;
  readonly after: RegionSurfaceConnectivity;
  readonly componentEvidence: readonly PassCorridorEvidence[];
  readonly consideredCorridorCount: number;
  readonly eligibleCandidateCount: number;
  readonly drainageReplayCount: number;
  readonly drainageRejectedCount: number;
  readonly maskRejectedCount: number;
  readonly stageRejectedCount: number;
  readonly replayBudgetExhausted: boolean;
}
type Candidate = {readonly pass: RegionMountainPass; readonly cells: readonly ReplayPassCell[]};
function emptyRejections(): Record<PassRejection,number> {
  return {boundary:0,deck:0,lake:0,river:0,'no-steep':0,'cut-fill':0,grade:0,'new-barrier':0,'no-opening':0};
}
function adjacent(a: PassFootprint,b: PassFootprint): boolean {
  return a.x<=b.x+b.width&&a.x+a.width>=b.x&&a.y<=b.y+b.height&&a.y+a.height>=b.y;
}
function blend(a: number,b: number,t: number): number {
  return t===0?a:t===1?b:a+(b-a)*t;
}
function sameNumbers(a: readonly number[],b: readonly number[]): boolean {
  return a.length===b.length&&a.every((v,i)=>v===b[i]);
}
/** A deliberately strict acceptance policy: not just the absence of a new
 * pond. Keep discrete drainage routes, all runoff, lake spill geometry,
 * river identities/flows, and stage at every river vertex unchanged.
 * Dry escape elevations may follow the new terrain. */
export function regionReplayDrainageUnchanged(base: RegionSurfaceGeometry,replay: RegionSurfaceGeometry): boolean {
  const a=base.hydrology,b=replay.hydrology;
  if(!sameNumbers(a.downstream,b.downstream)||!sameNumbers(a.flow,b.flow)||
    !sameNumbers(a.localRunoff,b.localRunoff)||!sameNumbers(a.lakeByVertex,b.lakeByVertex)||
    !sameNumbers(a.outlets,b.outlets)||JSON.stringify(a.lakes)!==JSON.stringify(b.lakes)||
    JSON.stringify(a.rivers)!==JSON.stringify(b.rivers))return false;
  for(const r of a.rivers)
    if(a.surface[r.from]!==b.surface[r.from]||a.surface[r.to]!==b.surface[r.to])return false;
  return true;
}

/** Search the nearest accessible bank in each positive cardinal direction,
 * at most 320 units away. Per-component evidence describes only this
 * bounded search, not a proof of continuous-space isolation or a required
 * anchor. Grading patches have exact native seams and preserve all water,
 * deck reservations and previously walkable cells. Replay the complete
 * fine drainage and stage models before making any opening authoritative.
 */
export function buildRegionReplayPassPlan(field: RegionMacroGeography,
  options: ReplayPassOptions = {}): ReplayPassPlan {
  const budget=options.maxReplayPasses??8,replayBudget=options.maxPassDrainageReplays??8;
  if(!Number.isSafeInteger(budget)||budget<0||budget>MAX_PASSES||
    !Number.isSafeInteger(replayBudget)||replayBudget<0||replayBudget>MAX_REPLAYS)
    throw new RangeError('Invalid replay pass budget');
  const bridges=buildRegionReplayBridgePlan(field,options),base=bridges.surface,before=bridges.after;
  const {bounds,columns,rows,heightGrid}=base,s=base.cellSize,gridStride=columns+1;
  const center=(id: number): Point=>{
    const x=id%before.columns*SAMPLE,y=Math.floor(id/before.columns)*SAMPLE;
    return {x:x+Math.min(SAMPLE,bounds.width-x)/2,y:y+Math.min(SAMPLE,bounds.height-y)/2};
  };
  const makeCandidate=(startId: number,endId: number): Candidate|PassRejection=>{
    const start=center(startId),end=center(endId),horizontal=start.y===end.y;
    const a=horizontal?start.x:start.y,b=horizontal?end.x:end.y,t=horizontal?start.y:start.x;
    const along0=Math.floor((a-ACTOR_RADIUS)/s)*s,along1=Math.ceil((b+ACTOR_RADIUS)/s)*s;
    const inner0=Math.floor((t-ACTOR_RADIUS)/s)*s,inner1=Math.ceil((t+ACTOR_RADIUS)/s)*s;
    const across0=inner0-APRON,across1=inner1+APRON;
    const f=Object.freeze(horizontal?
      {x:along0,y:across0,width:along1-along0,height:across1-across0}:
      {x:across0,y:along0,width:across1-across0,height:along1-along0});
    if(f.x<0||f.y<0||f.x+f.width>bounds.width||f.y+f.height>bounds.height)return 'boundary';
    if(base.decks.some(d=>adjacent(d.footprint,f)))return 'deck';
    const c0=f.x/s,r0=f.y/s,nc=f.width/s,nr=f.height/s,stride=nc+1;
    let lake=false,river=false,steep=false;
    for(let row=0;row<nr;row++)for(let col=0;col<nc;col++){
      const c=base.cells[(r0+row)*columns+c0+col]!;
      if(c.lakeId!==-1||c.wetLakeIds.length)lake=true;
      if(c.river)river=true;
      if(c.steep)steep=true;
    }
    if(lake)return 'lake';
    if(river)return 'river';
    if(!steep)return 'no-steep';
    const native=(along: number,across: number): number=>
      heightGrid.elevation[horizontal?across/s*gridStride+along/s:along/s*gridStride+across/s]!;
    const elevation: number[]=[];let maxCutFill=0;
    for(let row=0;row<=nr;row++)for(let col=0;col<=nc;col++){
      const along=horizontal?f.x+col*s:f.y+row*s,across=horizontal?f.y+row*s:f.x+col*s;
      const original=native(along,across);
      const weight=across<inner0?(across-across0)/APRON:across>inner1?(across1-across)/APRON:1;
      const z=weight===0||along===along0||along===along1?original:
        blend(original,blend(native(along0,across),native(along1,across),(along-along0)/(along1-along0)),weight);
      maxCutFill=Math.max(maxCutFill,Math.abs(z-original));
      if(maxCutFill>MAX_CUT_FILL)return 'cut-fill';
      elevation.push(z);
    }
    const id='replay-pass/'+startId+'/'+endId;
    const cells: ReplayPassCell[]=[],openedCellIds: number[]=[];
    for(let row=0;row<nr;row++)for(let col=0;col<nc;col++){
      const old=base.cells[(r0+row)*columns+c0+col]!,i=row*stride+col,z=elevation[i]!,
        a=elevation[i+1]!,b=elevation[i+stride]!,d=elevation[i+stride+1]!;
      const maxSlope=Math.hypot(Math.max(Math.abs(a-z),Math.abs(d-b))/s,
        Math.max(Math.abs(b-z),Math.abs(d-a))/s),steep=maxSlope>base.maxSlope;
      const across=horizontal?old.y:old.x;
      if(steep&&across<inner1&&across+s>inner0)return 'grade';
      if(steep&&!old.steep)return 'new-barrier';
      if(old.steep&&!steep)openedCellIds.push(old.id);
      cells.push(Object.freeze({...old,maxSlope,steep,blocked:steep,replayPassId:id}));
    }
    if(!openedCellIds.length)return 'no-opening';
    const pass=Object.freeze({id,kind:'pass' as const,start:Object.freeze(start),end:Object.freeze(end),
      startSampleId:startId,endSampleId:endId,footprint:f,cellSize:s,columns:nc,rows:nr,
      elevation:Object.freeze(elevation),maxCutFill,openedCellIds:Object.freeze(openedCellIds)});
    return {pass,cells};
  };
  const evidence=before.components.map(c=>({componentId:c.id,sampleCount:c.sampleCount,
    corridors:0,eligible:0,rejected:emptyRejections()}));
  const candidates: {startId: number;endId: number;cut: number;span: number}[]=[];
  let consideredCorridorCount=0;
  if(before.components.length>1)for(let id=0;id<before.componentBySample.length;id++){
    const from=before.componentBySample[id]!;
    if(from<0)continue;
    const col=id%before.columns,row=Math.floor(id/before.columns);
    for(const horizontal of [true,false]){
      for(let step=1;step<=SPAN/SAMPLE;step++){
        if(horizontal?col+step>=before.columns:row+step>=before.rows)break;
        const to=id+step*(horizontal?1:before.columns),component=before.componentBySample[to]!;
        if(component<0)continue;
        if(component!==from){
          consideredCorridorCount++;
          const a=evidence[from]!,b=evidence[component]!;
          a.corridors++;b.corridors++;
          const c=makeCandidate(id,to);
          if(typeof c==='string'){a.rejected[c]++;b.rejected[c]++;}
          else {
            a.eligible++;b.eligible++;
            candidates.push({startId:id,endId:to,cut:c.pass.maxCutFill,
              span:Math.hypot(c.pass.end.x-c.pass.start.x,c.pass.end.y-c.pass.start.y)});
          }
        }
        break;
      }
    }
  }
  candidates.sort((a,b)=>a.cut-b.cut||a.span-b.span||a.startId-b.startId||a.endId-b.endId);
  let current: ReplayBridgeSurface=base,after=before;
  const passes: RegionMountainPass[]=[];
  let drainageReplayCount=0,drainageRejectedCount=0,maskRejectedCount=0,stageRejectedCount=0;
  let replayBudgetExhausted=false;
  for(const key of candidates){
    if(passes.length>=budget)break;
    if(after.componentBySample[key.startId]===after.componentBySample[key.endId])continue;
    const c=makeCandidate(key.startId,key.endId);
    if(typeof c==='string')throw Error('Replay pass candidate did not replay');
    const p=c.pass,f=p.footprint;
    if(passes.some(other=>adjacent(other.footprint,f)))continue;
    if(drainageReplayCount>=replayBudget){replayBudgetExhausted=true;break;}
    const elevation=[...current.heightGrid.elevation];
    for(let row=0;row<=p.rows;row++)for(let col=0;col<=p.columns;col++)
      elevation[(f.y/s+row)*gridStride+f.x/s+col]=p.elevation[row*(p.columns+1)+col]!;
    const grid=Object.freeze({...current.heightGrid,elevation:Object.freeze(elevation)});
    drainageReplayCount++;
    const replay=buildRegionRefinedSurfaceGeometry(grid,{maxSlope:base.maxSlope,riverThreshold:base.hydrology.riverThreshold});
    if(!regionReplayDrainageUnchanged(current,replay)){drainageRejectedCount++;continue;}
    const cells: ReplayPassCell[]=[...current.cells];
    for(const cell of c.cells)cells[cell.id]=cell;
    // Independently check the shared refined classifier, including the
    // unchanged native grades underneath already verified deck surfaces.
    if(replay.cells.some((r,i)=>{
      const old=current.cells[i]!,next=cells[i]!;
      return r.river!==old.river||r.lakeId!==old.lakeId||r.steep!==next.steep||r.maxSlope!==next.maxSlope;
    })){maskRejectedCount++;continue;}
    const profiles=buildBankLimitedChannelProfiles(grid,replay,CHANNEL_STAGE_RISE);
    if(JSON.stringify(profiles)!==JSON.stringify(current.channelProfiles)){stageRejectedCount++;continue;}
    const barriers=buildRegionSurfaceBarriers(cells,columns,rows);
    const nav=createZoneNavigation(bounds,barriers);
    if(!nav.movementSegmentClear(p.start,p.end,barriers,ACTOR_RADIUS))
      throw Error('Replay pass failed actor clearance: '+p.id);
    const next=Object.freeze({...current,heightGrid:grid,hydrology:replay.hydrology,
      rivers:replay.rivers,unrepresentedLakeIds:replay.unrepresentedLakeIds,
      channelProfiles:profiles,cells:Object.freeze(cells),barriers});
    const connected=analyzeRegionSurfaceConnectivity(next);
    if(connected.componentBySample[p.startSampleId]!<0||
      connected.componentBySample[p.startSampleId]!==connected.componentBySample[p.endSampleId])
      throw Error('Replay pass failed sample connectivity: '+p.id);
    current=next;after=connected;passes.push(p);
  }
  const surface=Object.freeze({...current,replayPasses:Object.freeze(passes)});
  return Object.freeze({surface,before,after,componentEvidence:Object.freeze(evidence.map(e=>
    Object.freeze({...e,rejected:Object.freeze(e.rejected)}))),consideredCorridorCount,
    eligibleCandidateCount:candidates.length,drainageReplayCount,drainageRejectedCount,
    maskRejectedCount,stageRejectedCount,replayBudgetExhausted});
}
