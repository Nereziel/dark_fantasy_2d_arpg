// MIT — #208 WG5b: contextual dry relief evidence, not mineral geology
// or a license to excavate a portal through a blocked surface.
import type { Point } from '../core/types';
import { sampleMacroGeography } from './macroGeography';
import type { RegionBiomeField } from './regionBiomes';

export const DUNGEON_ROCK_CONTEXT_POLICY=Object.freeze({
  mine:Object.freeze({maxGap:240,minRise:12}),
  cave:Object.freeze({maxGap:160,minRise:8})
});
export type DungeonRockContextKind=keyof typeof DUNGEON_ROCK_CONTEXT_POLICY;
export interface DungeonRockContextEvidence {
  readonly kind:DungeonRockContextKind;
  readonly cellId:number;
  readonly point:Readonly<Point>;
  /** Exact rectangular footprint to owning cell distance. */
  readonly gap:number;
  /** Ground height at cell center minus ground height at entrance center. */
  readonly rise:number;
  /** Dominant cardinal direction to the supporting cell, not a portal pose. */
  readonly side:'north'|'east'|'south'|'west';
}
export function createRegionDungeonRockContextTest(field:RegionBiomeField){
  const s=field.surface,{bounds,columns,rows,cellSize}=s;
  const rockElevation=new Float64Array(s.cells.length).fill(NaN);
  // Only actual dry, still-blocked, over-limit relief from this replay.
  // High-altitude biome alone and old ford/pass labels do not imply rock.
  for(const c of s.cells){
    if(!c.steep||!c.blocked||c.maxSlope<=s.maxSlope||c.river||c.lakeId!==-1||
      c.wetLakeIds.length||c.lakeShore||c.deckId||c.replayPassId)continue;
    rockElevation[c.id]=sampleMacroGeography(s.heightGrid,{x:c.x+c.width/2,y:c.y+c.height/2})!.elevation;
  }
  return (kind:DungeonRockContextKind,p:Readonly<Point>,halfWidth:number,halfHeight:number):DungeonRockContextEvidence|null=>{
    if(!Object.hasOwn(DUNGEON_ROCK_CONTEXT_POLICY,kind))throw new RangeError('Invalid dungeon rock context kind');
    if(![p.x,p.y,halfWidth,halfHeight].every(Number.isFinite)||halfWidth<=0||halfHeight<=0||
      p.x-halfWidth<0||p.y-halfHeight<0||p.x+halfWidth>bounds.width||p.y+halfHeight>bounds.height)return null;
    const {maxGap,minRise}=DUNGEON_ROCK_CONTEXT_POLICY[kind],origin=sampleMacroGeography(s.heightGrid,p)!.elevation,
      left=p.x-halfWidth,right=p.x+halfWidth,top=p.y-halfHeight,bottom=p.y+halfHeight;
    if(!Number.isFinite(origin))return null;
    const c0=Math.max(0,Math.floor((left-maxGap)/cellSize)-1),
      c1=Math.min(columns-1,Math.floor((right+maxGap)/cellSize)),
      r0=Math.max(0,Math.floor((top-maxGap)/cellSize)-1),
      r1=Math.min(rows-1,Math.floor((bottom+maxGap)/cellSize));
    let best:DungeonRockContextEvidence|null=null;
    for(let row=r0;row<=r1;row++)for(let col=c0;col<=c1;col++){
      const id=row*columns+col,z=rockElevation[id]!;
      if(!Number.isFinite(z)||z-origin<minRise)continue;
      const c=s.cells[id]!;
      if(left<c.x+c.width&&right>c.x&&top<c.y+c.height&&bottom>c.y)continue;
      const gap=Math.hypot(Math.max(0,c.x-right,left-c.x-c.width),Math.max(0,c.y-bottom,top-c.y-c.height));
      const rise=z-origin;
      if(gap>maxGap||(best&&(gap>best.gap||(gap===best.gap&&(rise<best.rise||(rise===best.rise&&id>=best.cellId))))))continue;
      const point=Object.freeze({x:c.x+c.width/2,y:c.y+c.height/2}),dx=point.x-p.x,dy=point.y-p.y;
      const side=Math.abs(dx)>=Math.abs(dy)?(dx>=0?'east':'west'):(dy>=0?'south':'north');
      best=Object.freeze({kind,cellId:id,point,gap,rise,side});
    }
    return best;
  };
}
