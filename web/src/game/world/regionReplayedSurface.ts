// MIT — #208 WG2c3h: single candidate replay height/water/slope/barrier authority.
// Never installed in the live world. Old crossings are evidence, not permits
// on a different drainage graph. No silent barrier opening or new bridge deck.
import { type RegionMacroGeography } from './macroGeography';
import { ACTOR_RADIUS, createZoneNavigation } from './navigation';
import { buildRegionChannelBedPlan, type RegionChannelBedOptions,
  type RegionChannelBedAudit } from './regionChannelBed';
import { buildRegionRefinedSurfaceGeometry, buildRegionSurfaceBarriers,
  type RegionSurfaceGeometry, type RegionSurfaceCell } from './regionSurfaceGeometry';
import { type RegionDrainageGrid } from './regionHydrology';
import { buildBankLimitedChannelProfiles, type BankLimitedChannelProfile } from './regionChannelGeometry';
import { CHANNEL_STAGE_RISE } from './regionFordCrossings';
import { analyzeRegionSurfaceConnectivity, type RegionSurfaceConnectivity } from './regionSurfaceConnectivity';

export interface RegionReplayedCell extends RegionSurfaceCell {
  /** All positive-depth corner basin IDs. The full-core lakeId retains its
   * original semantics. A partial cell is blocked conservatively, not
   * claimed to be entirely under water or an exact shoreline polygon. */
  readonly wetLakeIds: readonly number[];
  readonly lakeShore: boolean;
}
export interface RegionReplayedSurface extends RegionSurfaceGeometry {
  readonly heightGrid: RegionDrainageGrid;
  readonly cells: readonly RegionReplayedCell[];
  readonly channelProfiles: readonly BankLimitedChannelProfile[];
}
export interface ReplayedCrossingCheck {
  readonly id: string;
  readonly kind: 'bridge'|'pass';
  readonly waterCellCount: number;
  readonly steepCellCount: number;
  readonly movementClear: boolean;
  /** Diagnostic only. No old crossing reservation is a replay permission. */
  readonly status: 'water-review'|'blocked'|'dry-clear';
}
export interface RegionReplayedSurfacePlan {
  readonly surface: RegionReplayedSurface;
  readonly bedAudit: RegionChannelBedAudit;
  readonly previousConnectivity: RegionSurfaceConnectivity;
  readonly connectivity: RegionSurfaceConnectivity;
  readonly crossingChecks: readonly ReplayedCrossingCheck[];
  readonly lakeShoreCellCount: number;
  readonly supportedChannelCount: number;
  readonly unsupportedChannelCount: number;
}

const NO_LAKES: readonly number[]=Object.freeze([]);

/** Rebuild both the nominal conservative river supercover and all gradients
 * from the same modified lattice that the priority flood consumes. A wet
 * corner is sufficient to reserve the incident lake cell (including small
 * depressions omitted by full-core rasterization). Channel stage profiles
 * are a separately flagged support diagnostic on those SAME river edges;
 * an unsupported profile cannot shrink the reserved river mask. No claim
 * of exact continuous water polygons or hydraulic capacity.
 */
export function buildRegionReplayedSurface(field: RegionMacroGeography,
  options: RegionChannelBedOptions = {}): RegionReplayedSurfacePlan {
  const bed=buildRegionChannelBedPlan(field,options),heightGrid=bed.bedGrid;
  const previous=bed.surface;
  const base=buildRegionRefinedSurfaceGeometry(heightGrid,{
    maxSlope:previous.maxSlope,riverThreshold:previous.hydrology.riverThreshold
  });
  const {columns,rows,hydrology}=base,stride=columns+1;
  let lakeShoreCellCount=0;
  const cells: RegionReplayedCell[]=base.cells.map(c=>{
    const col=c.id%columns,row=Math.floor(c.id/columns),i=row*stride+col;
    const wetLakeIds=[...new Set([i,i+1,i+stride,i+stride+1].map(v=>hydrology.lakeByVertex[v]!)
      .filter(id=>id!==-1))].sort((a,b)=>a-b);
    const lakeShore=wetLakeIds.some(id=>id!==c.lakeId);
    if(lakeShore)lakeShoreCellCount++;
    return Object.freeze({...c,wetLakeIds:wetLakeIds.length?Object.freeze(wetLakeIds):NO_LAKES,
      lakeShore,blocked:c.blocked||wetLakeIds.length>0});
  });
  const barriers=buildRegionSurfaceBarriers(cells,columns,rows);
  const channelProfiles=buildBankLimitedChannelProfiles(heightGrid,base,CHANNEL_STAGE_RISE);
  const surface: RegionReplayedSurface=Object.freeze({...base,heightGrid,
    cells:Object.freeze(cells),barriers,channelProfiles});
  const connectivity=analyzeRegionSurfaceConnectivity(surface);
  const nav=createZoneNavigation(surface.bounds,barriers);
  const crossingChecks: ReplayedCrossingCheck[]=[];
  for(const crossing of [...previous.bridges,...previous.passes]){
    const f=crossing.footprint,s=surface.cellSize;
    let waterCellCount=0,steepCellCount=0;
    for(let row=Math.floor(f.y/s);row<Math.min(rows,Math.ceil((f.y+f.height)/s));row++)
      for(let col=Math.floor(f.x/s);col<Math.min(columns,Math.ceil((f.x+f.width)/s));col++){
        const c=cells[row*columns+col]!;
        if(c.river||c.lakeId!==-1||c.wetLakeIds.length>0)waterCellCount++;
        if(c.steep)steepCellCount++;
      }
    const movementClear=nav.movementSegmentClear(crossing.start,crossing.end,barriers,ACTOR_RADIUS);
    crossingChecks.push(Object.freeze({id:crossing.id,kind:crossing.kind,waterCellCount,steepCellCount,
      movementClear,status:waterCellCount>0?'water-review':movementClear?'dry-clear':'blocked'}));
  }
  const supportedChannelCount=channelProfiles.filter(p=>p.supported).length;
  return Object.freeze({surface,bedAudit:bed.audit,previousConnectivity:analyzeRegionSurfaceConnectivity(previous),
    connectivity,crossingChecks:Object.freeze(crossingChecks),lakeShoreCellCount,supportedChannelCount,
    unsupportedChannelCount:channelProfiles.length-supportedChannelCount});
}
