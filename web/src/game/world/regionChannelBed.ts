// MIT — #208 WG2c3g: explicitly sampled, bounded river-bed excavation preview.
// The resulting height lattice is a candidate, NOT a new water/collision authority.
// No live activation, automatic ford authorization, or calibrated erosion model.
import { sampleMacroGeography, type RegionMacroGeography } from './macroGeography';
import { buildRegionDrainageGrid, type RegionDrainageGrid } from './regionHydrology';
import { buildRegionPassPlan, sampleMountainPassElevation, type RegionPassOptions,
  type RegionPassSurface } from './regionPassCrossings';
import type { RegionRiverReach, RegionSurfaceCell } from './regionSurfaceGeometry';

export const MAX_CHANNEL_CUT=6;
const EPS=1e-8;
export interface RegionChannelBedOptions extends RegionPassOptions {
  /** Fine height lattice; never coarser than the owning crossing raster. */
  readonly bedCellSize?: 10|20|40;
}
export interface RegionChannelBedAudit {
  readonly cutVertexCount: number;
  readonly changedCellCount: number;
  readonly maxCut: number;
  /** Integral of the bilinear excavation, in cubic world units. */
  readonly excavatedVolume: number;
  readonly newlySteepCellCount: number;
  readonly changedDownstreamVertexCount: number;
  readonly newlyWetVertexCount: number;
  readonly newlyWetOutsideRiverVertexCount: number;
  readonly newlyWetProtectedVertexCount: number;
  readonly newlyDryVertexCount: number;
  readonly addedRiverEdgeCount: number;
  readonly removedRiverEdgeCount: number;
  readonly originalLakeCount: number;
  readonly replayLakeCount: number;
  readonly totalRunoff: number;
  readonly originalOutletRunoff: number;
  readonly replayOutletRunoff: number;
}
export interface RegionChannelBedPlan {
  /** Original shared barrier/crossing authority. The new bed is not installed. */
  readonly surface: RegionPassSurface;
  readonly nativeGrid: RegionDrainageGrid;
  readonly bedGrid: RegionDrainageGrid;
  readonly cutVertexIds: readonly number[];
  readonly audit: RegionChannelBedAudit;
}

function touches(c: RegionSurfaceCell,r: RegionRiverReach): boolean {
  const dx=Math.max(0,Math.min(r.start.x,r.end.x)-c.x-c.width,c.x-Math.max(r.start.x,r.end.x));
  const dy=Math.max(0,Math.min(r.start.y,r.end.y)-c.y-c.height,c.y-Math.max(r.start.y,r.end.y));
  return dx*dx+dy*dy<(r.width/2)**2;
}

/** Lower the native-plus-pass height surface, never raise it. A changed
 * vertex requires every incident fine cell to belong to an unprotected
 * river raster cell: no modification can leak into dry cells by bilinear
 * interpolation. Preserve world boundary vertices, potential lake patches,
 * inlet/outlet masks, steep cells and every existing crossing reservation.
 * Radial smoothstep tapers a bounded flow-scaled cut; overlapping reaches
 * take the maximum cut, not the sum. The lattice is continuous bilinear
 * terrain, not independent trench meshes. Re-run drainage on both lattices
 * at identical resolution and moisture; report, rather than hide, changes.
 */
export function buildRegionChannelBedPlan(field: RegionMacroGeography,
  options: RegionChannelBedOptions = {}): RegionChannelBedPlan {
  const surfaceSize=options.cellSize??40,s=options.bedCellSize??10;
  if((s!==10&&s!==20&&s!==40)||(surfaceSize!==10&&surfaceSize!==20&&surfaceSize!==40)||s>surfaceSize)
    throw new RangeError('Invalid channel bed resolution');
  const plan=buildRegionPassPlan(field,options),surface=plan.surface;
  const {bounds,hydrology}=surface,columns=Math.ceil(bounds.width/s),rows=Math.ceil(bounds.height/s);
  const stride=columns+1,n=stride*(rows+1);
  if(n>300_000)throw new RangeError('Channel bed vertex budget exceeded');
  const elevation: number[]=[],moisture: number[]=[];
  const vx=(col: number)=>Math.min(col*s,bounds.width),vy=(row: number)=>Math.min(row*s,bounds.height);
  for(let row=0;row<=rows;row++)for(let col=0;col<=columns;col++){
    const p={x:vx(col),y:vy(row)},native=sampleMacroGeography(field,p)!;
    elevation.push(native.elevation);moisture.push(native.moisture);
  }
  // Existing grading is part of BOTH drainage replays, not a confounder.
  for(const pass of surface.passes){
    const f=pass.footprint;
    for(let y=f.y;y<=f.y+f.height;y+=s)for(let x=f.x;x<=f.x+f.width;x+=s){
      const id=y/s*stride+x/s,z=sampleMountainPassElevation(pass,{x,y})!;
      if(Math.abs(z-elevation[id]!)>EPS)elevation[id]=z;
    }
  }
  const macro=field.cellSize,macroStride=field.columns+1;
  const protectedCells=new Uint8Array(surface.cells.length);
  for(const c of surface.cells){
    const i=Math.floor(c.y/macro)*macroStride+Math.floor(c.x/macro);
    if(c.steep||c.lakeId!==-1||c.passId||c.bridgeId||
      [i,i+1,i+macroStride,i+macroStride+1].some(v=>hydrology.lakeByVertex[v]!==-1))
      protectedCells[c.id]=1;
  }
  // Protect the complete reserved footprint, including dry approaches.
  for(const crossing of [...surface.bridges,...surface.passes]){
    const f=crossing.footprint;
    for(let y=f.y;y<f.y+f.height;y+=surfaceSize)for(let x=f.x;x<f.x+f.width;x+=surfaceSize)
      protectedCells[Math.floor(y/surfaceSize)*surface.columns+Math.floor(x/surfaceSize)]=1;
  }
  // Keep the native geometry at standing-water inlet and outlet transitions.
  for(const r of surface.rivers){
    if(r.kind==='channel')continue;
    const radius=r.width/2;
    const c0=Math.max(0,Math.floor((Math.min(r.start.x,r.end.x)-radius)/surfaceSize));
    const c1=Math.min(surface.columns-1,Math.floor((Math.max(r.start.x,r.end.x)+radius)/surfaceSize));
    const r0=Math.max(0,Math.floor((Math.min(r.start.y,r.end.y)-radius)/surfaceSize));
    const r1=Math.min(surface.rows-1,Math.floor((Math.max(r.start.y,r.end.y)+radius)/surfaceSize));
    for(let row=r0;row<=r1;row++)for(let col=c0;col<=c1;col++){
      const c=surface.cells[row*surface.columns+col]!;
      if(touches(c,r))protectedCells[c.id]=1;
    }
  }
  const eligible=new Uint8Array(n),nearRiver=new Uint8Array(n),nearProtected=new Uint8Array(n);
  const parent=(col: number,row: number): number=>
    Math.floor(vy(row)/surfaceSize)*surface.columns+Math.floor(vx(col)/surfaceSize);
  for(let row=0;row<=rows;row++)for(let col=0;col<=columns;col++){
    const id=row*stride+col;
    let allowed=col>0&&row>0&&col<columns&&row<rows;
    for(const dy of [-1,0])for(const dx of [-1,0]){
      const x=col+dx,y=row+dy;
      if(x<0||y<0||x>=columns||y>=rows)continue;
      const p=parent(x,y),c=surface.cells[p]!;
      if(c.river)nearRiver[id]=1;
      if(protectedCells[p])nearProtected[id]=1;
      if(!c.river||protectedCells[p])allowed=false;
    }
    if(allowed)eligible[id]=1;
  }

  const cuts=new Float64Array(n);
  for(const r of surface.rivers){
    if(r.kind!=='channel')continue;
    const radius=r.width/2,depth=Math.min(MAX_CHANNEL_CUT,2+Math.sqrt(r.flow/hydrology.riverThreshold));
    const minX=Math.min(r.start.x,r.end.x),maxX=Math.max(r.start.x,r.end.x);
    const minY=Math.min(r.start.y,r.end.y),maxY=Math.max(r.start.y,r.end.y);
    const c0=Math.max(1,Math.floor((minX-radius)/s)),c1=Math.min(columns-1,Math.ceil((maxX+radius)/s));
    const r0=Math.max(1,Math.floor((minY-radius)/s)),r1=Math.min(rows-1,Math.ceil((maxY+radius)/s));
    for(let row=r0;row<=r1;row++)for(let col=c0;col<=c1;col++){
      const id=row*stride+col;
      if(!eligible[id])continue;
      const x=vx(col),y=vy(row),dx=Math.max(0,minX-x,x-maxX),dy=Math.max(0,minY-y,y-maxY);
      const t=1-Math.hypot(dx,dy)/radius;
      if(t<=0)continue;
      cuts[id]=Math.max(cuts[id]!,Math.min(elevation[id]!,depth*t*t*(3-2*t)));
    }
  }
  const bed=[...elevation],cutVertexIds: number[]=[];
  let maxCut=0,excavatedVolume=0;
  for(let id=0;id<n;id++){
    if(cuts[id]!<=EPS)continue;
    bed[id]=elevation[id]!-cuts[id]!;cutVertexIds.push(id);
    const col=id%stride,row=Math.floor(id/stride);
    const area=(vx(col+1)-vx(col-1))*(vy(row+1)-vy(row-1))/4;
    excavatedVolume+=cuts[id]!*area;maxCut=Math.max(maxCut,cuts[id]!);
  }
  const nativeGrid: RegionDrainageGrid=Object.freeze({version:field.version,seed:field.seed,bounds,
    cellSize:s,columns,rows,elevation:Object.freeze(elevation),moisture:Object.freeze(moisture)});
  const bedGrid: RegionDrainageGrid=Object.freeze({...nativeGrid,elevation:Object.freeze(bed)});
  let changedCellCount=0,newlySteepCellCount=0;
  const slope=(z: readonly number[],id: number,w: number,h: number): number=>
    Math.hypot(Math.max(Math.abs(z[id+1]!-z[id]!),Math.abs(z[id+stride+1]!-z[id+stride]!))/w,
      Math.max(Math.abs(z[id+stride]!-z[id]!),Math.abs(z[id+stride+1]!-z[id+1]!))/h);
  for(let row=0;row<rows;row++)for(let col=0;col<columns;col++){
    const id=row*stride+col;
    if([id,id+1,id+stride,id+stride+1].every(v=>bed[v]===elevation[v]))continue;
    changedCellCount++;
    const p=parent(col,row);
    if(!surface.cells[p]!.river||protectedCells[p])throw Error('Channel excavation escaped its reserved mask');
    const w=vx(col+1)-vx(col),h=vy(row+1)-vy(row);
    if(slope(elevation,id,w,h)<=surface.maxSlope&&slope(bed,id,w,h)>surface.maxSlope)newlySteepCellCount++;
  }
  const h0=buildRegionDrainageGrid(nativeGrid,{riverThreshold:hydrology.riverThreshold});
  const h1=cutVertexIds.length?buildRegionDrainageGrid(bedGrid,{riverThreshold:hydrology.riverThreshold}):h0;
  let changedDownstreamVertexCount=0,newlyWetVertexCount=0,newlyWetOutsideRiverVertexCount=0;
  let newlyWetProtectedVertexCount=0,newlyDryVertexCount=0;
  for(let id=0;id<n;id++){
    if(h0.downstream[id]!==h1.downstream[id])changedDownstreamVertexCount++;
    const a=h0.surface[id]!-elevation[id]!,b=h1.surface[id]!-bed[id]!;
    if(a<=EPS&&b>EPS){
      newlyWetVertexCount++;
      if(!nearRiver[id])newlyWetOutsideRiverVertexCount++;
      if(nearProtected[id])newlyWetProtectedVertexCount++;
    }
    if(a>EPS&&b<=EPS)newlyDryVertexCount++;
  }
  const key=(e: RegionRiverReach|typeof h0.rivers[number])=>e.from+'/'+e.to+'/'+e.kind;
  const oldEdges=new Set(h0.rivers.map(key)),newEdges=new Set(h1.rivers.map(key));
  const addedRiverEdgeCount=[...newEdges].filter(e=>!oldEdges.has(e)).length;
  const removedRiverEdgeCount=[...oldEdges].filter(e=>!newEdges.has(e)).length;
  const audit=Object.freeze({cutVertexCount:cutVertexIds.length,changedCellCount,maxCut,excavatedVolume,
    newlySteepCellCount,changedDownstreamVertexCount,newlyWetVertexCount,newlyWetOutsideRiverVertexCount,
    newlyWetProtectedVertexCount,newlyDryVertexCount,addedRiverEdgeCount,removedRiverEdgeCount,
    originalLakeCount:h0.lakes.length,replayLakeCount:h1.lakes.length,
    totalRunoff:h0.localRunoff.reduce((a,b)=>a+b,0),
    originalOutletRunoff:h0.outlets.reduce((sum,id)=>sum+h0.flow[id]!,0),
    replayOutletRunoff:h1.outlets.reduce((sum,id)=>sum+h1.flow[id]!,0)});
  return Object.freeze({surface,nativeGrid,bedGrid,cutVertexIds:Object.freeze(cutVertexIds),audit});
}
