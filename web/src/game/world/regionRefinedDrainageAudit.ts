// MIT — #208 WG2c3e: compare native and graded terrain on the same fine drainage lattice.
// Diagnostic only: this does not replace the owning macro river/lake geometry,
// authorize a crossing, or prove continuous hydraulic containment.
import { sampleMacroGeography, type RegionMacroGeography } from './macroGeography';
import { buildRegionDrainageGrid, type RegionDrainageGrid, type RegionHydrology } from './regionHydrology';
import { buildRegionPassPlan, sampleMountainPassElevation, type RegionPassOptions } from './regionPassCrossings';

export interface RegionRefinedDrainageOptions extends RegionPassOptions {
  /** Must be at least as fine as the pass surface so every patch vertex is represented. */
  readonly drainageCellSize?: 10 | 20 | 40;
}
export interface RegionRefinedDrainageAudit {
  readonly cellSize: number;
  readonly columns: number;
  readonly rows: number;
  readonly vertexCount: number;
  readonly passCount: number;
  readonly changedElevationVertexCount: number;
  readonly changedDownstreamVertexCount: number;
  readonly changedFlowVertexCount: number;
  readonly changedWetDepthVertexCount: number;
  readonly changedLakeAssignmentCount: number;
  readonly lakeGeometryUnchanged: boolean;
  readonly newlyWetVertexCount: number;
  readonly newlyDryVertexCount: number;
  readonly newlyWetPassVertexCount: number;
  readonly originalLakeCount: number;
  readonly replayLakeCount: number;
  readonly originalRiverCount: number;
  readonly replayRiverCount: number;
  readonly addedRiverEdgeCount: number;
  readonly removedRiverEdgeCount: number;
  readonly addedRiverEdgesTouchingPass: number;
  readonly changedCommonRiverFlowCount: number;
  readonly changedRiverStageVertexCount: number;
  readonly changedOutletFlowCount: number;
  readonly totalRunoff: number;
  readonly originalOutletRunoff: number;
  readonly replayOutletRunoff: number;
  /** True only when the compared discrete network and wet-depth field agree.
   * Even true is not a continuous-space or final gameplay certificate. */
  readonly sampledNetworkUnchanged: boolean;
}

const EPS=1e-8;
function differs(a: number,b: number): boolean {
  return Math.abs(a-b)>EPS;
}
function edgeKey(edge: RegionHydrology['rivers'][number]): string {
  return edge.from+'/'+edge.to+'/'+edge.kind;
}

/** Sample the exact same native field for both runs; replace only the
 * elevations inside selected, non-overlapping pass patches. Unlike a
 * macro-vertex replay, this includes every height vertex of the pass.
 * The hydrology budget also bounds this diagnostic's working arrays. */
export function auditRegionRefinedDrainage(field: RegionMacroGeography,
  options: RegionRefinedDrainageOptions = {}): RegionRefinedDrainageAudit {
  const surfaceSize=options.cellSize??40;
  const s=options.drainageCellSize??surfaceSize;
  if((s!==10&&s!==20&&s!==40)||(surfaceSize!==10&&surfaceSize!==20&&surfaceSize!==40)||s>surfaceSize)
    throw new RangeError('Invalid refined drainage resolution');
  // Validate/build the owning surface before sampling; preserve its native field.
  const plan=buildRegionPassPlan(field,options);
  const {bounds,hydrology,passes}=plan.surface;
  const columns=Math.ceil(bounds.width/s),rows=Math.ceil(bounds.height/s);
  const stride=columns+1,n=stride*(rows+1);
  if(n>300_000)throw new RangeError('Region drainage vertex budget exceeded');
  const elevation: number[]=[],moisture: number[]=[];
  for(let row=0;row<=rows;row++)for(let col=0;col<=columns;col++){
    const native=sampleMacroGeography(field,{x:Math.min(col*s,bounds.width),y:Math.min(row*s,bounds.height)})!;
    elevation.push(native.elevation);moisture.push(native.moisture);
  }
  const graded=[...elevation],insidePass=new Uint8Array(n);
  let changedElevationVertexCount=0;
  for(const pass of passes){
    const f=pass.footprint;
    for(let y=f.y;y<=f.y+f.height;y+=s)for(let x=f.x;x<=f.x+f.width;x+=s){
      const id=(y/s)*stride+x/s;
      const z=sampleMountainPassElevation(pass,{x,y})!;
      // The exact native perimeter may differ by roundoff when sampled
      // through an equivalent bilinear patch. Do not introduce fake pits.
      if(!insidePass[id]&&differs(z,elevation[id]!)){
        graded[id]=z;changedElevationVertexCount++;
      }
      insidePass[id]=1;
    }
  }
  const grid: RegionDrainageGrid={version:field.version,seed:field.seed,bounds,
    cellSize:s,columns,rows,elevation,moisture};
  const original=buildRegionDrainageGrid(grid,{riverThreshold:hydrology.riverThreshold});
  const replay=changedElevationVertexCount===0?original:
    buildRegionDrainageGrid({...grid,elevation:graded},{riverThreshold:hydrology.riverThreshold});
  let changedDownstreamVertexCount=0,changedFlowVertexCount=0,changedWetDepthVertexCount=0;
  let newlyWetVertexCount=0,newlyDryVertexCount=0,newlyWetPassVertexCount=0,changedLakeAssignmentCount=0;
  for(let id=0;id<n;id++){
    if(original.downstream[id]!==replay.downstream[id])changedDownstreamVertexCount++;
    if(differs(original.flow[id]!,replay.flow[id]!))changedFlowVertexCount++;
    if(original.lakeByVertex[id]!==replay.lakeByVertex[id])changedLakeAssignmentCount++;
    const a=original.surface[id]!-elevation[id]!,b=replay.surface[id]!-graded[id]!;
    if(differs(a,b))changedWetDepthVertexCount++;
    if(a<=EPS&&b>EPS){newlyWetVertexCount++;if(insidePass[id])newlyWetPassVertexCount++;}
    if(a>EPS&&b<=EPS)newlyDryVertexCount++;
  }
  const lakeGeometryUnchanged=JSON.stringify(original.lakes)===JSON.stringify(replay.lakes);
  const oldRivers=new Map(original.rivers.map(e=>[edgeKey(e),e] as const));
  const newRivers=new Map(replay.rivers.map(e=>[edgeKey(e),e] as const));
  let addedRiverEdgeCount=0,removedRiverEdgeCount=0,addedRiverEdgesTouchingPass=0,changedCommonRiverFlowCount=0;
  for(const [key,e] of oldRivers){
    const next=newRivers.get(key);
    if(!next)removedRiverEdgeCount++;
    else if(differs(e.flow,next.flow))changedCommonRiverFlowCount++;
  }
  for(const [key,e] of newRivers)if(!oldRivers.has(key)){
    addedRiverEdgeCount++;
    if(insidePass[e.from]||insidePass[e.to])addedRiverEdgesTouchingPass++;
  }
  const riverVertices=new Set<number>();
  for(const edge of original.rivers){riverVertices.add(edge.from);riverVertices.add(edge.to);}
  for(const edge of replay.rivers){riverVertices.add(edge.from);riverVertices.add(edge.to);}
  let changedRiverStageVertexCount=0;
  for(const id of riverVertices)if(differs(original.surface[id]!,replay.surface[id]!))changedRiverStageVertexCount++;
  let changedOutletFlowCount=0,originalOutletRunoff=0,replayOutletRunoff=0;
  for(const id of original.outlets){
    const a=original.flow[id]!,b=replay.flow[id]!;
    originalOutletRunoff+=a;replayOutletRunoff+=b;
    if(differs(a,b))changedOutletFlowCount++;
  }
  const totalRunoff=original.localRunoff.reduce((sum,v)=>sum+v,0);
  const sampledNetworkUnchanged=changedDownstreamVertexCount===0&&changedFlowVertexCount===0&&
    changedWetDepthVertexCount===0&&changedLakeAssignmentCount===0&&lakeGeometryUnchanged&&newlyWetVertexCount===0&&newlyDryVertexCount===0&&
    addedRiverEdgeCount===0&&removedRiverEdgeCount===0&&changedCommonRiverFlowCount===0&&
    changedOutletFlowCount===0&&changedRiverStageVertexCount===0;
  return Object.freeze({cellSize:s,columns,rows,vertexCount:n,passCount:passes.length,
    changedElevationVertexCount,changedDownstreamVertexCount,changedFlowVertexCount,
    changedWetDepthVertexCount,changedLakeAssignmentCount,lakeGeometryUnchanged,
    newlyWetVertexCount,newlyDryVertexCount,newlyWetPassVertexCount,
    originalLakeCount:original.lakes.length,replayLakeCount:replay.lakes.length,
    originalRiverCount:original.rivers.length,replayRiverCount:replay.rivers.length,
    addedRiverEdgeCount,removedRiverEdgeCount,addedRiverEdgesTouchingPass,changedCommonRiverFlowCount,
    changedRiverStageVertexCount,changedOutletFlowCount,totalRunoff,originalOutletRunoff,replayOutletRunoff,sampledNetworkUnchanged});
}
