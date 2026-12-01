// MIT — #208 WG2c3c: provisional channel-stage model and explicit shallow fords.
// No live water/deck rendering or fluid simulation. Stage is a design proxy,
// and unsupported banks retain bridges; no new river barrier is removed.
import type { Point } from '../core/types';
import { ACTOR_RADIUS, createZoneNavigation } from './navigation';
import { sampleMacroGeography, type RegionMacroGeography } from './macroGeography';
import type { RegionBridgeCrossing } from './regionBridgeCrossings';
import { buildRegionPassPlan, type RegionPassOptions, type RegionPassSurface,
  type RegionPassCell } from './regionPassCrossings';
import type { RegionRiverReach, RegionSurfaceCell, RegionSurfaceGeometry } from './regionSurfaceGeometry';
import type { RegionSurfaceConnectivity } from './regionSurfaceConnectivity';
import { buildBankLimitedChannelProfiles, type BankLimitedChannelProfile } from './regionChannelGeometry';

/** Working stage above the dry-channel drainage surface. Not calibrated
 * hydraulic discharge, not lake stage, and not a promise of flood containment. */
export const CHANNEL_STAGE_RISE=2;
export const MAX_FORD_DEPTH=6;
export const MAX_FORD_GRADE=.35;
export const MAX_FORD_FLOW_RATIO=4;
const MAX_FORD_WIDTH=40;
const MAX_FORDS=12;

export interface RegionChannelProfile {
  readonly riverFrom: number;
  readonly riverTo: number;
  readonly start: Readonly<Point>;
  readonly end: Readonly<Point>;
  readonly width: number;
  readonly flow: number;
  readonly stageStart: number;
  readonly stageEnd: number;
}
export interface RegionChannelSample {
  readonly waterElevation: number;
  readonly groundElevation: number;
  readonly depth: number;
}
export interface FordCellDepth {
  readonly cellId: number;
  /** Conservative upper bound over the entire raster cell, not a center sample. */
  readonly maxDepth: number;
}
export interface RegionFordCrossing extends Omit<RegionBridgeCrossing,'kind'> {
  readonly kind: 'ford';
  readonly maxDepth: number;
  readonly maxGrade: number;
  readonly cellDepths: readonly FordCellDepth[];
}
export interface RegionFordCell extends RegionPassCell {
  readonly fordId?: string;
}
export interface RegionFordSurface extends RegionPassSurface {
  readonly cells: readonly RegionFordCell[];
  readonly fords: readonly RegionFordCrossing[];
  readonly channelProfiles: readonly RegionChannelProfile[];
  readonly channelStageModel: 'fixed'|'bank-limited';
}
export interface RegionFordOptions extends RegionPassOptions {
  readonly maxFords?: number;
  /** Opt in to selecting admissible shallow corridors before bridge fallback. */
  readonly preferFords?: boolean;
  /** Experimental native-bank stage model; fixed stage remains the default. */
  readonly channelStageModel?: 'fixed'|'bank-limited';
}
export type FordRejectionReason = 'missing-channel'|'stage'|'width-or-flow'|'unsupported-bank'|'grade-or-water'|'depth'|'wet-approach'|'coverage';
export interface FordRejection {
  readonly bridgeId: string;
  readonly reason: FordRejectionReason;
}
export interface RegionFordPlan {
  readonly surface: RegionFordSurface;
  readonly before: RegionSurfaceConnectivity;
  readonly afterWaterCrossings: RegionSurfaceConnectivity;
  readonly after: RegionSurfaceConnectivity;
  readonly evaluatedCorridorCount: number;
  readonly eligibleFordCount: number;
  readonly rejections: readonly FordRejection[];
  /** All geometrically eligible water corridors, before selection. */
  readonly candidateCount: number;
  readonly eligibleCandidateFordCount: number;
  readonly candidateRejections: readonly FordRejection[];
}

function projection(profile: RegionChannelProfile,point: Readonly<Point>): number {
  const dx=profile.end.x-profile.start.x,dy=profile.end.y-profile.start.y;
  return Math.max(0,Math.min(1,((point.x-profile.start.x)*dx+(point.y-profile.start.y)*dy)/(dx*dx+dy*dy)));
}
function stageAt(profile: RegionChannelProfile,point: Readonly<Point>): number {
  const t=projection(profile,point);
  return t===0?profile.stageStart:t===1?profile.stageEnd:
    profile.stageStart+(profile.stageEnd-profile.stageStart)*t;
}

/** Sample the nominal cardinal channel capsule on its owning native field.
 * Outside the capsule return null. A positive stage may exceed local banks;
 * such a profile is diagnostic and may not be used to authorize a ford.
 * At joined dry channel vertices stage is identical in both profiles.
 */
export function sampleRegionChannelDepth(field: RegionMacroGeography,
  profile: RegionChannelProfile,point: Readonly<Point>): RegionChannelSample|null {
  const ground=sampleMacroGeography(field,point);
  if(!ground)return null;
  const t=projection(profile,point);
  const x=profile.start.x+(profile.end.x-profile.start.x)*t;
  const y=profile.start.y+(profile.end.y-profile.start.y)*t;
  if(Math.hypot(point.x-x,point.y-y)>=profile.width/2)return null;
  const waterElevation=stageAt(profile,point);
  return {waterElevation,groundElevation:ground.elevation,depth:Math.max(0,waterElevation-ground.elevation)};
}

function touches(rect: RegionBridgeCrossing['footprint'],profile: RegionChannelProfile): boolean {
  const dx=Math.max(0,Math.min(profile.start.x,profile.end.x)-rect.x-rect.width,
    rect.x-Math.max(profile.start.x,profile.end.x));
  const dy=Math.max(0,Math.min(profile.start.y,profile.end.y)-rect.y-rect.height,
    rect.y-Math.max(profile.start.y,profile.end.y));
  return Math.hypot(dx,dy)<profile.width/2;
}
function upperDepth(field: RegionMacroGeography,profile: RegionChannelProfile,
  cell: RegionSurfaceCell): number {
  // Surface cells subdivide macro patches. Cardinal projection clamp changes
  // only at macro vertices; stage minus bilinear native ground has extrema
  // at cell corners. Include dry portions of a touched cell conservatively.
  let max=0;
  for(const x of [cell.x,cell.x+cell.width])for(const y of [cell.y,cell.y+cell.height]){
    const p={x,y};
    max=Math.max(max,stageAt(profile,p)-sampleMacroGeography(field,p)!.elevation);
  }
  return max;
}

function supportedBanks(field: RegionMacroGeography,profile: RegionChannelProfile,
  footprint: RegionBridgeCrossing['footprint']): boolean {
  const vertical=profile.start.x===profile.end.x;
  const axis=vertical?profile.start.x:profile.start.y;
  const from=vertical?footprint.y:footprint.x,to=from+(vertical?footprint.height:footprint.width);
  // Fixed lateral coordinates; elevation/stage are piecewise linear along
  // each bank. Check every macro breakpoint and the exact clipped endpoints.
  const breaks=[from,to];
  for(let n=Math.ceil(from/field.cellSize)*field.cellSize;n<to;n+=field.cellSize)
    if(n>from)breaks.push(n);
  for(const side of [-1,1])for(const along of breaks){
    const cross=axis+side*profile.width/2;
    const point=vertical?{x:cross,y:along}:{x:along,y:cross};
    const ground=sampleMacroGeography(field,point);
    if(!ground||ground.elevation+1e-9<stageAt(profile,point))return false;
  }
  return true;
}

function buildChannelProfiles(base: RegionSurfaceGeometry): readonly RegionChannelProfile[] {
  return Object.freeze(base.rivers.filter(reach=>reach.kind==='channel')
    .map((reach: RegionRiverReach)=>Object.freeze({riverFrom:reach.from,riverTo:reach.to,
      start:reach.start,end:reach.end,width:reach.width,flow:reach.flow,
      stageStart:base.hydrology.surface[reach.from]!+CHANNEL_STAGE_RISE,
      stageEnd:base.hydrology.surface[reach.to]!+CHANNEL_STAGE_RISE})));
}

interface FordAssessmentSurface extends RegionSurfaceGeometry {
  readonly cells: readonly RegionPassCell[];
}
type FordAssessment = {readonly ford: RegionFordCrossing; readonly reason?: never}
  | {readonly ford?: never; readonly reason: FordRejectionReason};

/** Same conservative policy before selection and after pass grading. Candidate
 * geometry is supplied only by the shared water corridor builder. */
function assessFordCandidate(field: RegionMacroGeography,base: FordAssessmentSurface,
  bridge: RegionBridgeCrossing,channelProfiles: readonly RegionChannelProfile[]): FordAssessment {
  const relevant=channelProfiles.filter(profile=>touches(bridge.footprint,profile));
  const own=relevant.some(p=>p.riverFrom===bridge.riverFrom&&p.riverTo===bridge.riverTo);
  const footprint=bridge.footprint,s=base.cellSize,limit=Math.min(base.maxSlope,MAX_FORD_GRADE);
  let reason: FordRejectionReason|null=!own?'missing-channel':
    relevant.some(p=>p.stageStart<p.stageEnd||('supported' in p&&!(p as BankLimitedChannelProfile).supported))?'stage':
    relevant.some(p=>p.width>MAX_FORD_WIDTH||p.flow/base.hydrology.riverThreshold>MAX_FORD_FLOW_RATIO)?'width-or-flow':
    relevant.some(p=>!supportedBanks(field,p,footprint))?'unsupported-bank':null;
  let maxDepth=0,maxGrade=0;
  const cellDepths: FordCellDepth[]=[];
  const opened=new Set(bridge.openedCellIds);
  if(!reason)for(let y=footprint.y;y<footprint.y+footprint.height;y+=s)
    for(let x=footprint.x;x<footprint.x+footprint.width;x+=s){
    const cell=base.cells[Math.floor(y/s)*base.columns+Math.floor(x/s)]!;
    maxGrade=Math.max(maxGrade,cell.maxSlope);
    if(cell.passId||cell.lakeId!==-1||cell.steep||cell.maxSlope>limit||
      (cell.river&&!opened.has(cell.id))){reason??='grade-or-water';continue;}
    // Dry approaches must also remain above the projected stage of
    // every relevant reach. This deliberately rejects marginal banks.
    let depth=0,covered=false;
    for(const p of relevant){
      if(touches(cell,p))covered=true;
      depth=Math.max(depth,upperDepth(field,p,cell));
    }
    if(opened.has(cell.id)){
      if(!covered||!cell.river){reason??='coverage';continue;}
      if(depth>MAX_FORD_DEPTH){reason??='depth';continue;}
      cellDepths.push(Object.freeze({cellId:cell.id,maxDepth:depth}));
      maxDepth=Math.max(maxDepth,depth);
    }else if(depth>1e-9)reason??='wet-approach';
    }
  if(cellDepths.length!==opened.size||!(maxDepth>0))reason??='coverage';
  if(reason)return {reason};
  return {ford:Object.freeze({...bridge,id:bridge.id.replace(/^bridge\//,'ford/'),kind:'ford' as const,
    maxDepth,maxGrade,cellDepths:Object.freeze(cellDepths)})};
}

/** Assess every geometrically eligible candidate, not just selected bridges.
 * With preferFords, spend the ford preference budget first, then use the
 * original bridge ordering. The shared planner still validates every opening;
 * maxBridges remains the total corridor cap. Recheck selected fords against
 * the final graded surface and keep its exact obstacle union.
 */
export function buildRegionFordPlan(field: RegionMacroGeography,
  options: RegionFordOptions = {}): RegionFordPlan {
  const maxFords=options.maxFords??8;
  if(!Number.isSafeInteger(maxFords)||maxFords<0||maxFords>MAX_FORDS)
    throw new RangeError('Invalid region ford budget');
  if(options.preferFords!==undefined&&typeof options.preferFords!=='boolean')
    throw new RangeError('Invalid ford preference');
  const channelStageModel=options.channelStageModel??'fixed';
  if(channelStageModel!=='fixed'&&channelStageModel!=='bank-limited')
    throw new RangeError('Invalid channel stage model');
  let channelProfiles: readonly RegionChannelProfile[]=[];
  let candidateCount=0;
  const preferredIds=new Set<string>(),candidateRejections: FordRejection[]=[];
  const plan=buildRegionPassPlan(field,options,{
    maxPreferred:options.preferFords?maxFords:0,
    preferredCandidateIds:(base,candidates)=>{
      channelProfiles=channelStageModel==='bank-limited'?
        buildBankLimitedChannelProfiles(field,base,CHANNEL_STAGE_RISE):buildChannelProfiles(base);
      candidateCount=candidates.length;
      for(const bridge of candidates){
        const result=assessFordCandidate(field,base,bridge,channelProfiles);
        if(result.ford)preferredIds.add(bridge.id);
        else candidateRejections.push(Object.freeze({bridgeId:bridge.id,reason:result.reason}));
      }
      return preferredIds;
    }
  }),base=plan.surface;
  const cells: RegionFordCell[]=[...base.cells],fords: RegionFordCrossing[]=[],bridges: RegionBridgeCrossing[]=[];
  const nav=createZoneNavigation(base.bounds,base.barriers);
  const rejections: FordRejection[]=[];
  let eligibleFordCount=0;
  for(const bridge of base.bridges){
    const result=assessFordCandidate(field,base,bridge,channelProfiles);
    if(Boolean(result.ford)!==preferredIds.has(bridge.id))
      throw Error('Ford assessment changed after corridor selection: '+bridge.id);
    if(!result.ford){
      rejections.push(Object.freeze({bridgeId:bridge.id,reason:result.reason}));bridges.push(bridge);continue;
    }
    eligibleFordCount++;
    if(fords.length>=maxFords){bridges.push(bridge);continue;}
    const ford=result.ford;
    for(const id of ford.openedCellIds){
      const {bridgeId,...cell}=cells[id]!;
      if(bridgeId!==bridge.id||cell.blocked||cell.passId)
        throw Error('Invalid ford opening owner: '+id);
      cells[id]=Object.freeze({...cell,fordId:ford.id});
    }
    if(!nav.movementSegmentClear(ford.start,ford.end,base.barriers,ACTOR_RADIUS))
      throw new Error('Ford lost verified actor clearance: '+ford.id);
    fords.push(ford);
  }
  const surface=Object.freeze({...base,cells:Object.freeze(cells),bridges:Object.freeze(bridges),
    fords:Object.freeze(fords),channelProfiles,channelStageModel});
  return Object.freeze({surface,before:plan.before,afterWaterCrossings:plan.afterBridges,after:plan.after,
    evaluatedCorridorCount:base.bridges.length,eligibleFordCount,rejections:Object.freeze(rejections),
    candidateCount,eligibleCandidateFordCount:preferredIds.size,candidateRejections:Object.freeze(candidateRejections)});
}
