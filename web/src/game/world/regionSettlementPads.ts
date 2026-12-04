// MIT — #208 WG4b: native terrain-adapted settlement pads and local access.
// Preserve the full authored reservation. No grading, hydrology edits,
// obstacle installation, NPC spawning or service authorization.
import type { Point } from '../core/types';
import { ACTOR_RADIUS, createZoneNavigation, type Obstacle } from './navigation';
import { settlementStructureSize, type StructureKind } from './settlementStructures';
import { createRegionSettlementEnvelopeTest, createRegionMixedDrySettlementEnvelopeTest, createRegionSettlementPadTest, createRegionSettlementGradingProposalTest } from './regionSuitability';
import type { RegionBiomeField } from './regionBiomes';
import type { RegionReservedSite } from './regionSiteReservations';
import { buildRegionSurfaceBarriers } from './regionSurfaceGeometry';
import { auditRegionAnchorConnectivity, type RegionAnchorConnectivityAudit } from './regionAnchorConnectivity';

export const SETTLEMENT_PAD_APRON=8;
export const SETTLEMENT_LANE_HALF_WIDTH=36;
export const SETTLEMENT_COURT_HALF_WIDTH=40;
const STEP=10,APPROACH_GAP=ACTOR_RADIUS+12;
export const ADAPTED_SETTLEMENT_IDS=Object.freeze(['camp','north-village','east-village'] as const);
export type AdaptedSettlementId=typeof ADAPTED_SETTLEMENT_IDS[number];
interface BuildingSpec {readonly id:string;readonly kind:StructureKind;readonly x:number;readonly y:number;}
const specs: Readonly<Record<AdaptedSettlementId,readonly BuildingSpec[]>>=Object.freeze({
  camp:Object.freeze([
    {id:'camp.house',kind:'house' as const,x:-150,y:-100},
    {id:'camp.smithy',kind:'smithy' as const,x:190,y:80},
    {id:'camp.storehouse',kind:'house' as const,x:-150,y:125}
  ]),
  'north-village':Object.freeze([
    {id:'northvillage.house',kind:'house' as const,x:-108,y:-90},
    {id:'northvillage.service',kind:'house' as const,x:108,y:90}
  ]),
  'east-village':Object.freeze([
    {id:'eastvillage.house',kind:'house' as const,x:-108,y:-90},
    {id:'eastvillage.service',kind:'smithy' as const,x:108,y:90}
  ])
});
export interface SettlementBuildingPad {
  readonly id: string;
  readonly kind: StructureKind;
  readonly quadrant: number;
  readonly obstacle: Readonly<Obstacle>;
  readonly approach: Readonly<Point>;
  readonly entranceSide: 'east'|'west';
  /** Actual cardinal actor-clearance route from service court. */
  readonly access: readonly Readonly<Point>[];
}
export interface SettlementPadPlan {
  readonly id: AdaptedSettlementId;
  readonly center: Readonly<Point>;
  readonly halfWidth: number;
  readonly halfHeight: number;
  readonly buildings: readonly SettlementBuildingPad[];
  readonly gates: readonly Readonly<Point>[];
  readonly maxBuildingDisplacement: number;
}
interface PadChoice {readonly building:SettlementBuildingPad;readonly cost:number;}
const quadrants=Object.freeze([{x:-1,y:-1},{x:1,y:-1},{x:-1,y:1},{x:1,y:1}]);
export function isAdaptedSettlementId(id: string): id is AdaptedSettlementId {
  return ADAPTED_SETTLEMENT_IDS.some(s=>s===id);
}

/** Whole envelope: original ecology/water/collision vetoes, max grade .30.
 * Court and every building+8 apron: unchanged grade .12. A cross-shaped
 * lane and distinct quadrants reserve actor-clearance corridors before
 * buildings are chosen. Use native ground only; no fabricated flat planes.
 * Enumerate 10-unit centers, choose the best in each quadrant, then try
 * all distinct-quadrant assignments (at most 4P3). */
export function createRegionSettlementPadPlanner(field: RegionBiomeField,ecology: 'strict'|'mixed-dry'='strict') {
  if(ecology!=='strict'&&ecology!=='mixed-dry')throw new RangeError('Invalid settlement envelope ecology');
  return makePlanner(field,false,ecology==='mixed-dry');
}
/** Geometry proposal only: these pads may require actual grading.
 * Never use this result as a placed settlement or obstacle permission. */
export function createRegionSettlementEarthworkProposalPlanner(field: RegionBiomeField) {
  return makePlanner(field,true);
}
function makePlanner(field: RegionBiomeField,proposal: boolean,mixedDry=false) {
  const envelope=mixedDry?createRegionMixedDrySettlementEnvelopeTest(field):createRegionSettlementEnvelopeTest(field),
    pad=proposal?createRegionSettlementGradingProposalTest(field):createRegionSettlementPadTest(field);
  function plan(id: AdaptedSettlementId,center: Readonly<Point>,halfWidth: number,halfHeight: number): SettlementPadPlan|null {
    if(!isAdaptedSettlementId(id)||!Number.isFinite(halfWidth)||!Number.isFinite(halfHeight)||
      halfWidth>320||halfHeight>320||!envelope(center,halfWidth,halfHeight)||
      !pad(center,SETTLEMENT_COURT_HALF_WIDTH,SETTLEMENT_COURT_HALF_WIDTH))return null;
    const rows=specs[id].map(spec=>{
      const [width,height]=settlementStructureSize(spec.kind),w=width/2,h=height/2,
        pw=w+SETTLEMENT_PAD_APRON,ph=h+SETTLEMENT_PAD_APRON;
      const choices: PadChoice[]=[];
      for(let q=0;q<quadrants.length;q++){
        const sign=quadrants[q]!;let best:PadChoice|undefined;
        const x0=Math.ceil((SETTLEMENT_LANE_HALF_WIDTH+pw)/STEP)*STEP;
        const y0=Math.ceil((SETTLEMENT_LANE_HALF_WIDTH+ph)/STEP)*STEP;
        for(let ay=y0;ay<=halfHeight-ph-ACTOR_RADIUS;ay+=STEP)
          for(let ax=x0;ax<=halfWidth-pw-ACTOR_RADIUS;ax+=STEP){
            const dx=sign.x*ax,dy=sign.y*ay,x=center.x+dx,y=center.y+dy;
            const cost=(dx-spec.x)**2+(dy-spec.y)**2;
            if(best&&cost>=best.cost)continue;
            if(!pad({x,y},pw,ph))continue;
            const approach=Object.freeze({x:x-sign.x*(w+APPROACH_GAP),y});
            const building=Object.freeze({id:spec.id,kind:spec.kind,quadrant:q,
              obstacle:Object.freeze({id:'structure-'+spec.id.replaceAll('.','-'),x:x-w,y:y-h,width,height}),
              approach,entranceSide:sign.x<0?'east' as const:'west' as const,
              access:Object.freeze([Object.freeze({...center}),Object.freeze({x:center.x,y}),approach])});
            best={building,cost};
          }
        if(best)choices.push(best);
      }
      return choices.sort((a,b)=>a.cost-b.cost||a.building.quadrant-b.building.quadrant);
    });
    let best: readonly PadChoice[]|null=null,bestCost=Infinity;
    const selected: PadChoice[]=[];
    const search=(i: number,cost: number): void=>{
      if(cost>=bestCost)return;
      if(i===rows.length){best=[...selected];bestCost=cost;return;}
      for(const choice of rows[i]!)if(!selected.some(c=>c.building.quadrant===choice.building.quadrant)){
        selected.push(choice);search(i+1,cost+choice.cost);selected.pop();
      }
    };
    search(0,0);
    // Keep inference explicit: best is assigned by the bounded search.
    const result=best as readonly PadChoice[]|null;
    if(!result)return null;
    const gates=Object.freeze([
      Object.freeze({x:center.x-halfWidth+ACTOR_RADIUS,y:center.y}),
      Object.freeze({x:center.x+halfWidth-ACTOR_RADIUS,y:center.y}),
      Object.freeze({x:center.x,y:center.y-halfHeight+ACTOR_RADIUS}),
      Object.freeze({x:center.x,y:center.y+halfHeight-ACTOR_RADIUS})
    ]);
    return Object.freeze({id,center:Object.freeze({...center}),halfWidth,halfHeight,
      buildings:Object.freeze(result.map(c=>c.building)),gates,
      maxBuildingDisplacement:Math.sqrt(Math.max(...result.map(c=>c.cost)))});
  }
  return {envelope,plan};
}
export interface SettlementPadAudit {
  readonly allAccessClear: boolean;
  readonly buildingCount: number;
  readonly checkedSegmentCount: number;
  readonly additionalBlockedCellCount: number;
  readonly conservativeAnchorAudit: RegionAnchorConnectivityAudit;
}

/** Independently verify the proposed exact building rectangles and local
 * paths against native barriers. Also test all required site centers on
 * a temporary conservative cell raster including these future obstacles.
 * Both are evidence only; never install this raster or the obstacles. */
export function auditRegionSettlementPads(field: RegionBiomeField,sites: readonly RegionReservedSite[]): SettlementPadAudit {
  const surface=field.surface;
  const plans=sites.flatMap(s=>s.settlementPads?[s.settlementPads]:[]);
  const buildings=plans.flatMap(p=>p.buildings),walls=buildings.map(b=>b.obstacle);
  const obstacles=Object.freeze([...surface.barriers,...walls]),nav=createZoneNavigation(surface.bounds,obstacles);
  let allAccessClear=true,checkedSegmentCount=0;
  const check=(a: Readonly<Point>,b: Readonly<Point>): void=>{
    checkedSegmentCount++;
    if(!nav.movementSegmentClear(a,b,obstacles,ACTOR_RADIUS))allAccessClear=false;
  };
  for(const plan of plans){
    for(const gate of plan.gates)check(plan.center,gate);
    for(const b of plan.buildings)
      for(let i=1;i<b.access.length;i++)check(b.access[i-1]!,b.access[i]!);
  }
  const touched=new Set<number>(),size=surface.cellSize;
  for(const wall of walls){
    const c0=Math.floor(wall.x/size),c1=Math.ceil((wall.x+wall.width)/size);
    const r0=Math.floor(wall.y/size),r1=Math.ceil((wall.y+wall.height)/size);
    for(let row=r0;row<r1;row++)for(let col=c0;col<c1;col++)
      touched.add(row*surface.columns+col);
  }
  let additionalBlockedCellCount=0;
  const cells=surface.cells.map(c=>{
    if(c.blocked||!touched.has(c.id))return c;
    additionalBlockedCellCount++;return Object.freeze({...c,blocked:true});
  });
  const barriers=buildRegionSurfaceBarriers(cells,surface.columns,surface.rows);
  const conservativeAnchorAudit=auditRegionAnchorConnectivity({...surface,cells,barriers},
    sites.map(s=>({id:s.id,point:s.point})));
  return Object.freeze({allAccessClear,buildingCount:buildings.length,checkedSegmentCount,additionalBlockedCellCount,conservativeAnchorAudit});
}
