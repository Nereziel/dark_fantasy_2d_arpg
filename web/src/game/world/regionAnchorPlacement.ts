// MIT — #208 WG2c3l: bounded candidate anchor placement, not live POI generation.
// An exact requested point or a legal sampled center within its explicit tolerance.
// Geometry, semantic IDs and root world seed are never modified.
import type { Point } from '../core/types';
import { type RegionSurfaceGeometry } from './regionSurfaceGeometry';
import { analyzeRegionSurfaceConnectivity } from './regionSurfaceConnectivity';
import { auditRegionAnchorConnectivity, validateRequiredRegionAnchors,
  type RequiredRegionAnchor, type RegionAnchorConnectivityAudit } from './regionAnchorConnectivity';

export const MAX_ANCHOR_DISPLACEMENT=320;
export interface RegionAnchorPlacementRequest extends RequiredRegionAnchor {
  /** World-unit Euclidean radius. Zero keeps the exact prescribed point. */
  readonly maxDisplacement: number;
}
export interface AnchorPlacementEvidence {
  readonly id: string;
  readonly candidateCount: number;
  readonly componentIds: readonly number[];
}
export interface ResolvedRegionAnchor extends RequiredRegionAnchor {
  readonly requestedPoint: Readonly<Point>;
  readonly displacement: number;
  readonly maxDisplacement: number;
}
interface PlacementBase {
  readonly originalAudit: RegionAnchorConnectivityAudit;
  readonly evidence: readonly AnchorPlacementEvidence[];
}
export interface AcceptedAnchorPlacement extends PlacementBase {
  readonly status: 'placed';
  readonly componentId: number;
  readonly placements: readonly ResolvedRegionAnchor[];
  readonly anchorAudit: RegionAnchorConnectivityAudit;
}
export interface RejectedAnchorPlacement extends PlacementBase {
  readonly status: 'rejected';
  readonly reason: 'missing-required-anchors'|'no-local-candidate'|'no-common-component'|'no-distinct-assignment';
}
export type RegionAnchorPlacementPlan=AcceptedAnchorPlacement|RejectedAnchorPlacement;

interface PlacementChoice {
  readonly point: Readonly<Point>;
  readonly key: string;
  readonly displacementSquared: number;
}
interface PlacementCandidateRow {
  readonly request: RegionAnchorPlacementRequest;
  readonly choices: Map<number,PlacementChoice[]>;
}
const SAMPLE=40;
function pointKey(p: Readonly<Point>): string {
  return p.x+'/'+p.y;
}
export function validateRegionAnchorPlacementRequests(requests: readonly RegionAnchorPlacementRequest[]): void {
  validateRequiredRegionAnchors(requests);
  for(const a of requests)
    if(!Number.isFinite(a.maxDisplacement)||a.maxDisplacement<0||a.maxDisplacement>MAX_ANCHOR_DISPLACEMENT)
      throw new RangeError('Invalid anchor displacement tolerance');
}

/** Match distinct points within one component by bounded augmenting paths.
 * Try free nearest choices first, then reassign existing matches if needed.
 * Complete for the enumerated points, not continuous space. Does not
 * minimize global assignment cost or certify footprint separation. */
function matchComponent(rows: readonly PlacementCandidateRow[],componentId: number): readonly PlacementChoice[]|null {
  const choices=rows.map(r=>r.choices.get(componentId)!);
  const order=rows.map((_,i)=>i).sort((a,b)=>choices[a]!.length-choices[b]!.length||
    (rows[a]!.request.id<rows[b]!.request.id?-1:rows[a]!.request.id>rows[b]!.request.id?1:0));
  const owner=new Map<string,number>(),matched=new Map<number,PlacementChoice>();
  const assign=(index: number,choice: PlacementChoice): void=>{
    owner.set(choice.key,index);matched.set(index,choice);
  };
  const augment=(index: number,seen: Set<string>): boolean=>{
    for(const choice of choices[index]!)
      if(!seen.has(choice.key)&&!owner.has(choice.key)){assign(index,choice);return true;}
    for(const choice of choices[index]!){
      if(seen.has(choice.key))continue;
      seen.add(choice.key);
      const old=owner.get(choice.key);
      if(old!==undefined&&augment(old,seen)){assign(index,choice);return true;}
    }
    return false;
  };
  for(const index of order)if(!augment(index,new Set<string>()))return null;
  return rows.map((_,i)=>matched.get(i)!);
}

/** Enumerate original exact points and accessible centers on the shared
 * 40-unit actor-clearance graph within each requested disk. One common
 * component and distinct positions are required. No barriers are opened,
 * no point is snapped outside its tolerance, no placement is accepted
 * without repeating the exact swept-anchor audit. Only point placement;
 * real building/quest footprints and minimum separations belong to WG4.
 */
export function planRegionAnchorPlacement(surface: RegionSurfaceGeometry,
  requests: readonly RegionAnchorPlacementRequest[]): RegionAnchorPlacementPlan {
  validateRegionAnchorPlacementRequests(requests);
  const originalAudit=auditRegionAnchorConnectivity(surface,requests);
  const graph=analyzeRegionSurfaceConnectivity(surface),{bounds}=surface;
  const rows: PlacementCandidateRow[]=requests.map((request,index)=>{
    const choices=new Map<number,PlacementChoice[]>(),p=request.point,r=request.maxDisplacement;
    const add=(componentId: number,point: Readonly<Point>,displacementSquared: number): void=>{
      const key=pointKey(point),list=choices.get(componentId)??[];
      if(list.some(c=>c.key===key))return;
      list.push({point,key,displacementSquared});choices.set(componentId,list);
    };
    for(const link of originalAudit.anchors[index]!.links)add(link.componentId,p,0);
    if(r>0){
      const c0=Math.max(0,Math.floor((p.x-r)/SAMPLE)),c1=Math.min(graph.columns-1,Math.floor((p.x+r)/SAMPLE));
      const r0=Math.max(0,Math.floor((p.y-r)/SAMPLE)),r1=Math.min(graph.rows-1,Math.floor((p.y+r)/SAMPLE));
      for(let row=r0;row<=r1;row++)for(let col=c0;col<=c1;col++){
        const componentId=graph.componentBySample[row*graph.columns+col]!;
        if(componentId<0)continue;
        const x=col*SAMPLE,y=row*SAMPLE;
        const point={x:x+Math.min(SAMPLE,bounds.width-x)/2,y:y+Math.min(SAMPLE,bounds.height-y)/2};
        const d=(point.x-p.x)**2+(point.y-p.y)**2;
        if(d<=r*r)add(componentId,point,d);
      }
    }
    for(const list of choices.values())list.sort((a,b)=>a.displacementSquared-b.displacementSquared||
      a.point.y-b.point.y||a.point.x-b.point.x);
    return {request,choices};
  });
  const evidence=Object.freeze(rows.map(row=>Object.freeze({id:row.request.id,
    candidateCount:new Set([...row.choices.values()].flatMap(list=>list.map(c=>c.key))).size,
    componentIds:Object.freeze([...row.choices.keys()].sort((a,b)=>a-b))})));
  const base={originalAudit,evidence};
  if(!rows.length)return Object.freeze({...base,status:'rejected',reason:'missing-required-anchors'});
  if(rows.some(row=>!row.choices.size))return Object.freeze({...base,status:'rejected',reason:'no-local-candidate'});
  const common=[...rows[0]!.choices.keys()].filter(id=>rows.every(r=>r.choices.has(id))).sort((a,b)=>a-b);
  if(!common.length)return Object.freeze({...base,status:'rejected',reason:'no-common-component'});
  let selected: readonly PlacementChoice[]|null=null,selectedComponent=-1,bestCost=Infinity,bestMax=Infinity;
  // Canonical cost summation order independent of caller order.
  const order=rows.map((_,i)=>i).sort((a,b)=>rows[a]!.request.id<rows[b]!.request.id?-1:1);
  for(const id of common){
    const matched=matchComponent(rows,id);
    if(!matched)continue;
    const cost=order.reduce((sum,i)=>sum+matched[i]!.displacementSquared,0);
    const max=Math.max(...matched.map(c=>c.displacementSquared));
    if(cost<bestCost||(cost===bestCost&&max<bestMax)){
      selected=matched;selectedComponent=id;bestCost=cost;bestMax=max;
    }
  }
  if(!selected)return Object.freeze({...base,status:'rejected',reason:'no-distinct-assignment'});
  const placements=Object.freeze(rows.map((row,i)=>{
    const request=row.request,choice=selected![i]!;
    return Object.freeze({id:request.id,point:Object.freeze({...choice.point}),
      requestedPoint:Object.freeze({...request.point}),maxDisplacement:request.maxDisplacement,
      displacement:Math.sqrt(choice.displacementSquared)});
  }));
  const anchorAudit=auditRegionAnchorConnectivity(surface,placements);
  if(!anchorAudit.allRequiredReachable||!anchorAudit.commonComponentIds.includes(selectedComponent))
    throw Error('Placed anchors failed exact shared-component verification');
  return Object.freeze({...base,status:'placed',componentId:selectedComponent,placements,anchorAudit});
}
