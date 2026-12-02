// MIT — #208 WG2c3j: conservative acceptance proof for exact required anchor points.
// No placement, snapping, relocation, teleport or artificial connectivity.
import type { Point } from '../core/types';
import { ACTOR_RADIUS, createZoneNavigation } from './navigation';
import { type RegionSurfaceGeometry } from './regionSurfaceGeometry';
import { analyzeRegionSurfaceConnectivity } from './regionSurfaceConnectivity';

export interface RequiredRegionAnchor {
  readonly id: string;
  readonly point: Readonly<Point>;
}
export interface AnchorSampleLink {
  readonly componentId: number;
  readonly sampleId: number;
  readonly point: Readonly<Point>;
}
export interface AnchorConnectivityEvidence {
  readonly id: string;
  readonly point: Readonly<Point>;
  readonly status: 'blocked'|'no-sample-link'|'linked';
  /** At most one verified local link per component. */
  readonly links: readonly AnchorSampleLink[];
}
export interface RegionAnchorConnectivityAudit {
  readonly anchors: readonly AnchorConnectivityEvidence[];
  readonly commonComponentIds: readonly number[];
  /** A shared sample component proves a swept path between all exact
   * points on this geometry. False means not proven by this bounded
   * search, not necessarily impossible in continuous space. */
  readonly allRequiredReachable: boolean;
}

const SAMPLE=40,LOCAL_RADIUS=80,MAX_ANCHORS=128;

/** Validate caller input before allocating any candidate geometry. */
export function validateRequiredRegionAnchors(anchors: readonly RequiredRegionAnchor[]): void {
  if(anchors.length>MAX_ANCHORS)throw new RangeError('Required anchor budget exceeded');
  const ids=new Set<string>();
  for(const a of anchors){
    if(typeof a.id!=='string'||!a.id.trim()||ids.has(a.id)||
      !Number.isFinite(a.point.x)||!Number.isFinite(a.point.y))
      throw new RangeError('Invalid required anchor');
    ids.add(a.id);
  }
}

/** For each actual anchor, prove occupancy and an exact swept connection
 * to nearby accessible lattice centers. The intersection of their component
 * sets is a conservative shared-path certificate. A center across a thin
 * wall cannot certify an anchor. Empty sets are not an acceptance proof.
 * Must be rerun on final geometry after settlements/POIs/obstacles.
 */
export function auditRegionAnchorConnectivity(surface: RegionSurfaceGeometry,
  anchors: readonly RequiredRegionAnchor[]): RegionAnchorConnectivityAudit {
  validateRequiredRegionAnchors(anchors);
  const graph=analyzeRegionSurfaceConnectivity(surface);
  const nav=createZoneNavigation(surface.bounds,surface.barriers),{bounds}=surface;
  const evidence: AnchorConnectivityEvidence[]=[];
  let common: number[]=[];
  for(const a of anchors){
    const point=Object.freeze({...a.point}),links: AnchorSampleLink[]=[];
    const occupied=nav.canOccupy(point,ACTOR_RADIUS,surface.barriers);
    if(occupied){
      const c0=Math.max(0,Math.floor((point.x-LOCAL_RADIUS)/SAMPLE)),
        c1=Math.min(graph.columns-1,Math.floor((point.x+LOCAL_RADIUS)/SAMPLE)),
        r0=Math.max(0,Math.floor((point.y-LOCAL_RADIUS)/SAMPLE)),
        r1=Math.min(graph.rows-1,Math.floor((point.y+LOCAL_RADIUS)/SAMPLE));
      const seen=new Set<number>();
      for(let row=r0;row<=r1;row++)for(let col=c0;col<=c1;col++){
        const sampleId=row*graph.columns+col,componentId=graph.componentBySample[sampleId]!;
        if(componentId<0||seen.has(componentId))continue;
        const x=col*SAMPLE,y=row*SAMPLE;
        const center=Object.freeze({x:x+Math.min(SAMPLE,bounds.width-x)/2,y:y+Math.min(SAMPLE,bounds.height-y)/2});
        if(Math.hypot(center.x-point.x,center.y-point.y)>LOCAL_RADIUS||
          !nav.movementSegmentClear(point,center,surface.barriers,ACTOR_RADIUS))continue;
        seen.add(componentId);links.push(Object.freeze({componentId,sampleId,point:center}));
      }
      links.sort((a,b)=>a.componentId-b.componentId);
    }
    const available=links.map(link=>link.componentId);
    common=evidence.length===0?available:common.filter(id=>available.includes(id));
    evidence.push(Object.freeze({id:a.id,point,status:!occupied?'blocked':links.length?'linked':'no-sample-link',
      links:Object.freeze(links)}));
  }
  return Object.freeze({anchors:Object.freeze(evidence),commonComponentIds:Object.freeze(common),
    allRequiredReachable:anchors.length>0&&common.length>0});
}
