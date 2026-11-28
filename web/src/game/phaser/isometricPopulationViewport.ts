// GPL-3.0-only — isometric view adapter. No renderer ownership of game actors.
import type {Point} from '../core/types';
import type {PopulationViewport} from '../world/populationLifecycle';
import {unprojectIsometric,type IsometricRect} from './isometricProjection';

export interface PopulationCameraContext {
  readonly visible:PopulationViewport;
  readonly halfX:number;
  readonly halfY:number;
}

/** Camera coordinates already include the effective zoom. The four corners
 * bound the ground-plane diamond; simulation unions these bounds with a
 * hero-centred destination view before every active tick. */
export function populationCameraContext(view:IsometricRect,origin:Point):PopulationCameraContext{
  if(![view.x,view.y,view.width,view.height].every(Number.isFinite)||view.width<=0||view.height<=0)
    throw new RangeError('Invalid population viewport');
  const corners=[{x:view.x,y:view.y},{x:view.x+view.width,y:view.y},
    {x:view.x,y:view.y+view.height},{x:view.x+view.width,y:view.y+view.height}]
    .map(p=>unprojectIsometric(p,0,origin));
  const visible={minX:Math.min(...corners.map(p=>p.x)),minY:Math.min(...corners.map(p=>p.y)),
    maxX:Math.max(...corners.map(p=>p.x)),maxY:Math.max(...corners.map(p=>p.y))};
  return {visible,halfX:(visible.maxX-visible.minX)/2,halfY:(visible.maxY-visible.minY)/2};
}
export const ACTOR_PREFETCH_MARGIN=120;
export const ACTOR_RETENTION_MARGIN=224;
/** Visual residency only; bounds are projected pixels/scene units. Padding
 * covers actor art above its ground foot as well as movement between frames. */
export function actorResident(p:Point,view:IsometricRect,resident:boolean):boolean{
  const margin=resident?ACTOR_RETENTION_MARGIN:ACTOR_PREFETCH_MARGIN;
  return p.x>=view.x-margin&&p.x<=view.x+view.width+margin
    &&p.y>=view.y-margin&&p.y<=view.y+view.height+margin;
}
