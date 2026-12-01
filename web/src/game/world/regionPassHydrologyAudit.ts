// MIT — #208 WG2c3c: diagnostic drainage replay after explicit pass grading.
// Not an acceptance gate or a replacement for drainage on the refined surface.
import { sampleMacroGeography, type RegionMacroGeography } from './macroGeography';
import { buildRegionHydrology, type RegionHydrology } from './regionHydrology';
import { buildRegionPassPlan, sampleMountainPassElevation, type RegionPassOptions } from './regionPassCrossings';

export interface RegionPassHydrologyAudit {
  readonly passCount: number;
  readonly changedMacroVertexIds: readonly number[];
  /** Modified pass vertices that the original macro drainage lattice cannot see. */
  readonly changedSubMacroVertexCount: number;
  readonly changedDownstreamVertexCount: number;
  readonly changedFlowVertexCount: number;
  readonly changedLakeAssignmentCount: number;
  readonly lakeGeometryUnchanged: boolean;
  readonly originalLakeCount: number;
  readonly replayLakeCount: number;
  readonly originalRiverCount: number;
  readonly replayRiverCount: number;
  /** Symmetric difference of directed, typed river-edge identities. */
  readonly changedRiverEdgeCount: number;
  readonly changedCommonRiverFlowCount: number;
  readonly changedRiverStageVertexCount: number;
  readonly changedOutletFlowCount: number;
  readonly macroNetworkUnchanged: boolean;
  /** A nonempty sub-macro change cannot be certified by this replay. */
  readonly requiresRefinedDrainageReview: boolean;
}

const EPS=1e-8;
function vertexChanges(a: readonly number[],b: readonly number[]): number {
  let count=0;
  for(let i=0;i<a.length;i++)if(a[i]!==b[i])count++;
  return count;
}
function riverKey(edge: RegionHydrology['rivers'][number]): string {
  return edge.from+'/'+edge.to+'/'+edge.kind;
}

/** Rebuild the existing macro hydrology on macro-vertex elevations sampled
 * from the same deterministic pass plan. Never mutate the field or silently
 * substitute the replay graph for its owning geometry. The audit distinguishes
 * changed drainage/river/lake topology from height changes invisible to the
 * 80-unit lattice; a clean macro replay is not a refined-hydrology proof.
 */
export function auditRegionPassHydrology(field: RegionMacroGeography,
  options: RegionPassOptions = {}): RegionPassHydrologyAudit {
  const plan=buildRegionPassPlan(field,options),original=plan.surface.hydrology;
  const passes=plan.surface.passes,macro=field.cellSize,stride=field.columns+1;
  const elevation=[...field.elevation],changedMacroVertexIds: number[]=[];
  let changedSubMacroVertexCount=0;
  for(let row=0;row<=field.rows;row++)for(let col=0;col<=field.columns;col++){
    const id=row*stride+col;
    const point={x:Math.min(col*macro,field.bounds.width),y:Math.min(row*macro,field.bounds.height)};
    for(const pass of passes){
      const z=sampleMountainPassElevation(pass,point);
      if(z===null)continue;
      if(Math.abs(z-elevation[id]!)>EPS){
        elevation[id]=z;changedMacroVertexIds.push(id);
      }
      break;
    }
  }
  for(const pass of passes){
    const f=pass.footprint,s=pass.cellSize;
    for(let row=0;row<=pass.rows;row++)for(let col=0;col<=pass.columns;col++){
      const point={x:f.x+col*s,y:f.y+row*s};
      const macroX=point.x%macro===0||point.x===field.bounds.width;
      const macroY=point.y%macro===0||point.y===field.bounds.height;
      if(macroX&&macroY)continue;
      const z=pass.elevation[row*(pass.columns+1)+col]!;
      if(Math.abs(z-sampleMacroGeography(field,point)!.elevation)>EPS)changedSubMacroVertexCount++;
    }
  }
  const replay=changedMacroVertexIds.length?
    buildRegionHydrology({...field,elevation},{riverThreshold:original.riverThreshold}):original;
  const changedDownstreamVertexCount=vertexChanges(original.downstream,replay.downstream);
  const changedFlowVertexCount=vertexChanges(original.flow,replay.flow);
  const changedLakeAssignmentCount=vertexChanges(original.lakeByVertex,replay.lakeByVertex);
  const lakeGeometryUnchanged=JSON.stringify(original.lakes)===JSON.stringify(replay.lakes);
  const oldRivers=new Map(original.rivers.map(edge=>[riverKey(edge),edge] as const));
  const newRivers=new Map(replay.rivers.map(edge=>[riverKey(edge),edge] as const));
  let changedRiverEdgeCount=0,changedCommonRiverFlowCount=0,changedRiverStageVertexCount=0;
  const riverVertices=new Set<number>();
  for(const edge of original.rivers){riverVertices.add(edge.from);riverVertices.add(edge.to);}
  for(const edge of replay.rivers){riverVertices.add(edge.from);riverVertices.add(edge.to);}
  for(const [key,edge] of oldRivers){
    const next=newRivers.get(key);
    if(!next)changedRiverEdgeCount++;
    else if(edge.flow!==next.flow)changedCommonRiverFlowCount++;
  }
  for(const key of newRivers.keys())if(!oldRivers.has(key))changedRiverEdgeCount++;
  for(const vertex of riverVertices)
    if(Math.abs(original.surface[vertex]!-replay.surface[vertex]!)>EPS)changedRiverStageVertexCount++;
  let changedOutletFlowCount=0;
  for(const vertex of original.outlets)if(original.flow[vertex]!==replay.flow[vertex])changedOutletFlowCount++;
  const macroNetworkUnchanged=changedDownstreamVertexCount===0&&changedFlowVertexCount===0&&
    changedLakeAssignmentCount===0&&lakeGeometryUnchanged&&changedRiverEdgeCount===0&&
    changedCommonRiverFlowCount===0&&changedRiverStageVertexCount===0&&changedOutletFlowCount===0;
  return Object.freeze({passCount:passes.length,changedMacroVertexIds:Object.freeze(changedMacroVertexIds),
    changedSubMacroVertexCount,changedDownstreamVertexCount,changedFlowVertexCount,
    changedLakeAssignmentCount,lakeGeometryUnchanged,originalLakeCount:original.lakes.length,
    replayLakeCount:replay.lakes.length,originalRiverCount:original.rivers.length,
    replayRiverCount:replay.rivers.length,changedRiverEdgeCount,changedCommonRiverFlowCount,
    changedRiverStageVertexCount,changedOutletFlowCount,macroNetworkUnchanged,
    requiresRefinedDrainageReview:changedSubMacroVertexCount>0||!macroNetworkUnchanged});
}
