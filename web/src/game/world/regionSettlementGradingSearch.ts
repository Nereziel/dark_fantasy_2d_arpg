// MIT — #208 WG4c: bounded fallback for ONE missing settlement per terrain.
// All accepted outputs still pass the original native-pad planner and audits.
import type { RegionBiomeField } from './regionBiomes';
import { analyzeRegionSurfaceConnectivity } from './regionSurfaceConnectivity';
import { createRegionSettlementEarthworkProposalPlanner, isAdaptedSettlementId,
  SETTLEMENT_PAD_APRON, SETTLEMENT_COURT_HALF_WIDTH } from './regionSettlementPads';
import { gradeRegionSettlementPads, type SettlementGradeEvidence, type SettlementGradeFailure,
  type SettlementGradePad } from './regionSettlementGrading';
import { planRegionSiteReservations, type RegionSiteRequest, type RegionSitePlan } from './regionSiteReservations';

export const MAX_SETTLEMENT_GRADE_PROPOSALS=24;
export const MAX_SETTLEMENT_GRADE_REPLAYS=8;
export interface SettlementGradingTrial {
  readonly siteId: string;
  readonly sampleId: number;
  readonly result: SettlementGradeFailure|'site-revalidation'|'accepted';
  readonly evidence: SettlementGradeEvidence;
}
export interface SettlementGradingSearchEvidence {
  readonly attemptedSiteId: string|null;
  readonly proposalCount: number;
  readonly trials: readonly SettlementGradingTrial[];
  readonly replayCount: number;
}
export interface GradedRegionSiteSearch {
  readonly field: RegionBiomeField;
  readonly plan: RegionSitePlan;
  readonly grading: SettlementGradingSearchEvidence;
}

/** Start with native pads. Only one missing settlement can trigger a
 * bounded fallback, and only on an otherwise eligible dry .30 envelope.
 * Never grade over a water/biome/collision veto. Candidates are nearest
 * first, stable sample IDs; no global optimization. Each trial starts
 * from the same unmodified field. No partially graded rejected outcome.
 */
export function planGradedRegionSiteReservations(field: RegionBiomeField,requests: readonly RegionSiteRequest[],
  maxSearchSteps: number): GradedRegionSiteSearch {
  const native=planRegionSiteReservations(field,requests,maxSearchSteps,'native-pads');
  const trials: SettlementGradingTrial[]=[];
  let attemptedSiteId:string|null=null,proposalCount=0,replayCount=0;
  const finish=(f:RegionBiomeField,plan:RegionSitePlan): GradedRegionSiteSearch=>Object.freeze({
    field:f,plan,grading:Object.freeze({attemptedSiteId,proposalCount,trials:Object.freeze([...trials]),replayCount})});
  if(native.status==='placed'||native.reason!=='no-local-candidate')return finish(field,native);
  const missing=native.evidence.filter(e=>e.localCount===0);
  if(missing.length!==1||!missing[0]!.envelopeCount)return finish(field,native);
  const req=requests.find(r=>r.id===missing[0]!.id)!;
  if(req.kind!=='settlement'||!isAdaptedSettlementId(req.id))return finish(field,native);
  attemptedSiteId=req.id;
  const s=field.surface,g=analyzeRegionSurfaceConnectivity(s),step=g.sampleSize,
    target={x:req.anchor.x*s.bounds.width,y:req.anchor.y*s.bounds.height};
  const planner=createRegionSettlementEarthworkProposalPlanner(field);
  const centers:{sampleId:number;x:number;y:number;distance:number}[]=[];
  for(let row=0;row<g.rows;row++)for(let col=0;col<g.columns;col++){
    const sampleId=row*g.columns+col;
    if(g.componentBySample[sampleId]!<0)continue;
    const x=col*step+Math.min(step,s.bounds.width-col*step)/2,
      y=row*step+Math.min(step,s.bounds.height-row*step)/2,distance=Math.hypot(x-target.x,y-target.y);
    if(distance<=req.maxDisplacement&&planner.envelope({x,y},req.halfWidth,req.halfHeight))
      centers.push({sampleId,x,y,distance});
  }
  centers.sort((a,b)=>a.distance-b.distance||a.sampleId-b.sampleId);
  for(const c of centers){
    if(proposalCount>=MAX_SETTLEMENT_GRADE_PROPOSALS||replayCount>=MAX_SETTLEMENT_GRADE_REPLAYS)break;
    proposalCount++;
    const point={x:c.x,y:c.y},proposal=planner.plan(req.id,point,req.halfWidth,req.halfHeight);
    if(!proposal)continue;
    const pads: SettlementGradePad[]=[{id:'court',point,halfWidth:SETTLEMENT_COURT_HALF_WIDTH,halfHeight:SETTLEMENT_COURT_HALF_WIDTH}];
    for(const b of proposal.buildings){
      const o=b.obstacle;
      pads.push({id:b.id,point:{x:o.x+o.width/2,y:o.y+o.height/2},
        halfWidth:o.width/2+SETTLEMENT_PAD_APRON,halfHeight:o.height/2+SETTLEMENT_PAD_APRON});
    }
    const result=gradeRegionSettlementPads(field,pads);
    replayCount+=Number(result.evidence.replayed);
    if(result.status==='rejected'){
      trials.push(Object.freeze({siteId:req.id,sampleId:c.sampleId,result:result.reason,evidence:result.evidence}));continue;
    }
    const plan=planRegionSiteReservations(result.field,requests,maxSearchSteps,'native-pads');
    trials.push(Object.freeze({siteId:req.id,sampleId:c.sampleId,result:plan.status==='placed'?'accepted':'site-revalidation',
      evidence:result.evidence}));
    if(plan.status==='placed')return finish(result.field,plan);
  }
  return finish(field,native);
}
