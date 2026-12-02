// MIT — #208 WG4c: bounded dry pad earthworks with a full owning-grid replay.
// Proposals never become terrain if any water, crossing or collision gate fails.
import type { Point } from '../core/types';
import { buildRegionBiomeField, type RegionBiomeField } from './regionBiomes';
import { buildRegionRefinedSurfaceGeometry } from './regionSurfaceGeometry';
import { regionReplayDrainageUnchanged, type ReplayPassCell, type ReplayPassSurface } from './regionReplayPasses';
import { buildBankLimitedChannelProfiles } from './regionChannelGeometry';
import { CHANNEL_STAGE_RISE } from './regionFordCrossings';
import { ACTOR_RADIUS, createZoneNavigation } from './navigation';
import { createRegionSettlementPadTest } from './regionSuitability';

export const SETTLEMENT_GRADE_APRON=80;
export const SETTLEMENT_NEIGHBOR_PAD_FADE=40;
export const SETTLEMENT_MAX_CUT_FILL=24;
export const SETTLEMENT_TARGET_GRADE=.10;
export const MAX_SETTLEMENT_GRADE_PADS=4;
export interface SettlementGradePad {
  readonly id: string;
  readonly point: Readonly<Point>;
  readonly halfWidth: number;
  readonly halfHeight: number;
}
export interface SettlementGradePatch {
  readonly id: string;
  readonly core: Readonly<{x:number;y:number;width:number;height:number}>;
  readonly support: Readonly<{x:number;y:number;width:number;height:number}>;
  readonly inputGrade: number;
}
export type SettlementGradeFailure='boundary'|'protected-ground'|'cut-fill'|'pad-grade'|'new-barrier'|
  'overlapping-cores'|'no-change'|'drainage'|'water-mask'|'channel-stage'|'crossing'|'pad-policy';
export interface SettlementGradeEvidence {
  readonly patches: readonly SettlementGradePatch[];
  readonly replayed: boolean;
  readonly changedVertexCount: number;
  readonly maxCutFill: number;
  readonly cutVolume: number;
  readonly fillVolume: number;
}
export type SettlementGradeResult=
  | {readonly status:'accepted';readonly field:RegionBiomeField;readonly evidence:SettlementGradeEvidence}
  | {readonly status:'rejected';readonly reason:SettlementGradeFailure;readonly evidence:SettlementGradeEvidence};

function touches(a: SettlementGradePatch['support'],b: SettlementGradePatch['support']): boolean {
  return a.x<=b.x+b.width&&a.x+a.width>=b.x&&a.y<=b.y+b.height&&a.y+a.height>=b.y;
}

/** Compress the native height differences of a small raster-aligned core
 * toward its mean, retaining a gentle nonzero grade rather than carving
 * a pond-like flat plane. An 80-unit linear apron returns exactly to the
 * native seam. Up to four disjoint core proposals may be attempted atomically;
 * apron overlaps fade toward every other core and cannot alter it.
 * Touching cores are rejected; all final pad grades are checked again. Changes are capped relative to
 * the original lattice, not each intermediate proposal.
 * Whole-region priority flood, water mask, steep mask and bank-limited
 * profiles must agree exactly with the previously accepted authority.
 * The footprint of every old deck/pass is protected, including its seam.
 * No collision openings, wet edits or fallback surface on rejection.
 */
export function gradeRegionSettlementPads(field: RegionBiomeField,requests: readonly SettlementGradePad[]): SettlementGradeResult {
  const ids=new Set<string>();
  if(!requests.length||requests.length>MAX_SETTLEMENT_GRADE_PADS)throw new RangeError('Invalid settlement pad count');
  for(const p of requests){
    if(typeof p.id!=='string'||!p.id.trim()||ids.has(p.id)||
      !Number.isFinite(p.point.x)||!Number.isFinite(p.point.y)||
      !Number.isFinite(p.halfWidth)||!Number.isFinite(p.halfHeight)||
      p.halfWidth<ACTOR_RADIUS||p.halfHeight<ACTOR_RADIUS||p.halfWidth>100||p.halfHeight>100)
      throw new RangeError('Invalid settlement grading pad: '+p.id);
    ids.add(p.id);
  }
  const s=field.surface,g=s.heightGrid,size=s.cellSize,stride=s.columns+1;
  const native=g.elevation,elevation=[...native],patches: SettlementGradePatch[]=[];
  const touched=new Set<number>(),changed=new Set<number>();
  let replayed=false;
  const evidence=(): SettlementGradeEvidence=>{
    let maxCutFill=0,cutVolume=0,fillVolume=0;
    for(const i of changed){
      const delta=elevation[i]!-native[i]!;
      maxCutFill=Math.max(maxCutFill,Math.abs(delta));
      // Interior vertices of complete cells have exactly size² support area.
      if(delta<0)cutVolume-=delta*size*size;else fillVolume+=delta*size*size;
    }
    return Object.freeze({patches:Object.freeze([...patches]),replayed,
      changedVertexCount:changed.size,maxCutFill,cutVolume,fillVolume});
  };
  const reject=(reason:SettlementGradeFailure): SettlementGradeResult=>Object.freeze({status:'rejected',reason,evidence:evidence()});
  const grade=(row:number,col:number):number=>{
    const i=row*stride+col,z=elevation[i]!,a=elevation[i+1]!,b=elevation[i+stride]!,d=elevation[i+stride+1]!;
    return Math.hypot(Math.max(Math.abs(a-z),Math.abs(d-b))/size,Math.max(Math.abs(b-z),Math.abs(d-a))/size);
  };
  const maxGrade=(x0:number,y0:number,x1:number,y1:number):number=>{
    let max=0;
    for(let row=y0/size;row<y1/size;row++)for(let col=x0/size;col<x1/size;col++)max=Math.max(max,grade(row,col));
    return max;
  };
  // Canonical order so callers cannot change the earthworks by reordering pads.
  const sorted=[...requests].sort((a,b)=>a.id<b.id?-1:1);
  const cores=sorted.map(p=>({p,x0:Math.floor((p.point.x-p.halfWidth)/size)*size,
    x1:Math.ceil((p.point.x+p.halfWidth)/size)*size,
    y0:Math.floor((p.point.y-p.halfHeight)/size)*size,
    y1:Math.ceil((p.point.y+p.halfHeight)/size)*size}));
  if(cores.some(q=>q.x0<0||q.y0<0||q.x1>s.bounds.width||q.y1>s.bounds.height))
    return reject('boundary');
  const needsGrading=cores.some(q=>maxGrade(q.x0,q.y0,q.x1,q.y1)>.12);
  if(!needsGrading)return reject('no-change');
  if(cores.some((q,i)=>cores.slice(i+1).some(t=>q.x0<=t.x1&&q.x1>=t.x0&&q.y0<=t.y1&&q.y1>=t.y0)))
    return reject('overlapping-cores');
  for(const entry of cores){
    const {p,x0,x1,y0,y1}=entry;
    const originalGrade=maxGrade(x0,y0,x1,y1);
    if(originalGrade<=.12)continue;
    const a=SETTLEMENT_GRADE_APRON,ax0=x0-a,ax1=x1+a,ay0=y0-a,ay1=y1+a;
    const core=Object.freeze({x:x0,y:y0,width:x1-x0,height:y1-y0});
    const support=Object.freeze({x:ax0,y:ay0,width:ax1-ax0,height:ay1-ay0});
    patches.push(Object.freeze({id:p.id,core,support,inputGrade:originalGrade}));
    if(ax0<0||ay0<0||ax1>s.bounds.width||ay1>s.bounds.height)return reject('boundary');
    if([...s.decks,...s.replayPasses].some(c=>touches(c.footprint,support)))return reject('protected-ground');
    for(let row=ay0/size;row<ay1/size;row++)for(let col=ax0/size;col<ax1/size;col++){
      const c=s.cells[row*s.columns+col]!;
      if(c.blocked||c.river||c.lakeId!==-1||c.wetLakeIds.length||c.deckId||c.replayPassId)return reject('protected-ground');
      touched.add(c.id);
    }
    let sum=0,count=0;
    for(let row=y0/size;row<=y1/size;row++)for(let col=x0/size;col<=x1/size;col++){
      sum+=elevation[row*stride+col]!;count++;
    }
    const mean=sum/count,scale=SETTLEMENT_TARGET_GRADE/originalGrade;
    for(let y=ay0+size;y<ay1;y+=size)for(let x=ax0+size;x<ax1;x+=size){
      const i=y/size*stride+x/size,z=elevation[i]!;
      if(s.hydrology.lakeByVertex[i]!==-1)return reject('protected-ground');
      let weight=Math.min(1,(x-ax0)/a,(ax1-x)/a,(y-ay0)/a,(ay1-y)/a);
      const inCore=x>=x0&&x<=x1&&y>=y0&&y<=y1;
      if(!inCore)for(const other of cores){
        if(other===entry)continue;
        const distance=Math.max(0,other.x0-x,x-other.x1,other.y0-y,y-other.y1);
        weight*=Math.min(1,distance/SETTLEMENT_NEIGHBOR_PAD_FADE);
      }
      if(weight===0)continue;
      const next=z+(mean-z)*(1-scale)*weight;
      const delta=Math.abs(next-native[i]!);
      if(!Number.isFinite(next)||next<0||next>480||delta>SETTLEMENT_MAX_CUT_FILL)return reject('cut-fill');
      elevation[i]=next;
      if(next===native[i])changed.delete(i);else changed.add(i);
    }
  }
  if(!changed.size)return reject('no-change');
  for(const p of requests){
    const x0=Math.floor((p.point.x-p.halfWidth)/size)*size,x1=Math.ceil((p.point.x+p.halfWidth)/size)*size;
    const y0=Math.floor((p.point.y-p.halfHeight)/size)*size,y1=Math.ceil((p.point.y+p.halfHeight)/size)*size;
    if(maxGrade(x0,y0,x1,y1)>.12)return reject('pad-grade');
  }
  for(const id of touched){
    const row=Math.floor(id/s.columns),col=id%s.columns;
    if(grade(row,col)>s.maxSlope)return reject('new-barrier');
  }
  const grid=Object.freeze({...g,elevation:Object.freeze(elevation)});
  replayed=true;
  const replay=buildRegionRefinedSurfaceGeometry(grid,{maxSlope:s.maxSlope,riverThreshold:s.hydrology.riverThreshold});
  if(!regionReplayDrainageUnchanged(s,replay))return reject('drainage');
  const cells: ReplayPassCell[]=[];
  for(const c of replay.cells){
    const old=s.cells[c.id]!;
    // Identical wet vertex IDs + unchanged wet elevations and lake cores
    // preserve the conservative shoreline reservations, including wet corners.
    if(c.river!==old.river||c.lakeId!==old.lakeId||c.steep!==old.steep)return reject('water-mask');
    if(!touched.has(c.id)&&c.maxSlope!==old.maxSlope)return reject('water-mask');
    cells.push(c.maxSlope===old.maxSlope?old:Object.freeze({...old,maxSlope:c.maxSlope}));
  }
  const profiles=buildBankLimitedChannelProfiles(grid,replay,CHANNEL_STAGE_RISE);
  if(JSON.stringify(profiles)!==JSON.stringify(s.channelProfiles))return reject('channel-stage');
  // No blocked flags changed; the exact shared barrier union remains valid.
  // Crossings also retain their entire native footprint by the support veto.
  const nav=createZoneNavigation(s.bounds,s.barriers);
  if([...s.decks,...s.replayPasses].some(c=>!nav.movementSegmentClear(c.start,c.end,s.barriers,ACTOR_RADIUS)))
    return reject('crossing');
  const surface: ReplayPassSurface=Object.freeze({...s,heightGrid:grid,hydrology:replay.hydrology,
    rivers:replay.rivers,unrepresentedLakeIds:replay.unrepresentedLakeIds,channelProfiles:profiles,cells:Object.freeze(cells)});
  const biomes=buildRegionBiomeField(surface,field.worldSeed),pad=createRegionSettlementPadTest(biomes);
  if(requests.some(p=>!pad(p.point,p.halfWidth,p.halfHeight)))return reject('pad-policy');
  return Object.freeze({status:'accepted',field:biomes,evidence:evidence()});
}
