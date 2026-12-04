// MIT — Prompt 36, pure seed-scoped waypoint travel validation.
// No UI, game mutations, scene references, storage calls or hidden RNG.
import type { Point, ZoneId } from '../core/types';
import type { WorldLayout } from './generator';
import { CAMP } from './generator';
import { getTownManifest } from './townManifest';
import { WORLD_OBJECTS } from './interactables';
import { ACTOR_RADIUS, createZoneNavigation, WORLD_WIDTH, WORLD_HEIGHT, type ZoneBounds } from './navigation';

export const WAYPOINT_IDS = ['town.waypoint', 'shrine.soul-shrine'] as const;
export type WaypointId = typeof WAYPOINT_IDS[number];
export interface WaypointDefinition {
  readonly id: WaypointId;
  readonly position: Readonly<Point>;
  readonly interactionRange: number;
  readonly nameKey: string;
}
export function waypointDefinition(id: unknown): WaypointDefinition | null {
  if (id === 'town.waypoint') {
    const entry = getTownManifest().find(entry => entry.id === 'waypoint_camp' && entry.role === 'waypoint');
    return entry ? {
      id, position: { ...entry.position }, interactionRange: entry.interactionRange,
      nameKey: entry.nameKey
    } : null;
  }
  if (id === 'shrine.soul-shrine') {
    const shrine = WORLD_OBJECTS.find(object =>
      object.id === 'soul-shrine' && object.kind === 'shrine' && object.zone === 'wilderness');
    return shrine ? {
      id, position: { ...shrine.position }, interactionRange: shrine.reach,
      nameKey: 'waypoints.field.name'
    } : null;
  }
  return null;
}
export function waypointPosition(id: unknown): Point | null {
  const definition = waypointDefinition(id);
  return definition ? { ...definition.position } : null;
}
/**
 * The town activation is already stored in MapDiscoveryState v1 and shrine
 * activation already in activatedCheckpointIds on the seed-scoped world record.
 * Do not change the historic map fingerprint or expand CharacterProgress v11.
 */
export function activatedWaypoints(
  mapWaypointIds: unknown, checkpointIds: unknown
): WaypointId[] {
  const town = Array.isArray(mapWaypointIds)
    && mapWaypointIds.includes('town.waypoint');
  const shrine = Array.isArray(checkpointIds)
    && checkpointIds.includes('shrine.soul-shrine');
  return WAYPOINT_IDS.filter(id => id === 'town.waypoint' ? town : shrine);
}
export interface WaypointTravelContext {
  readonly world: Readonly<WorldLayout>;
  readonly zone: ZoneId;
  readonly player: Readonly<Point> & { readonly alive: boolean };
  readonly activated: readonly WaypointId[];
  /** Position supplied by the owning simulation, including explicit absence. */
  readonly campWaypoint?: Omit<WaypointDefinition, 'id'> | null;
  readonly fieldWaypoint?: WaypointDefinition;
  readonly bounds?: ZoneBounds;
}
export interface WaypointTravelPlan {
  readonly from: WaypointId;
  readonly to: WaypointId;
  readonly position: Readonly<Point>;
}
const legacyBounds={width:WORLD_WIDTH,height:WORLD_HEIGHT};
function finitePoint(point: unknown,bounds=legacyBounds): point is Point {
  if (!point || typeof point !== 'object' || Array.isArray(point)) return false;
  const candidate = point as Partial<Point>;
  return typeof candidate.x === 'number' && Number.isFinite(candidate.x)
    && typeof candidate.y === 'number' && Number.isFinite(candidate.y)
    && candidate.x >= 0 && candidate.y >= 0
    && candidate.x <= bounds.width && candidate.y <= bounds.height;
}
function safeWorld(layout: unknown,bounds:ZoneBounds,legacy:boolean): layout is WorldLayout {
  if (!layout || typeof layout !== 'object' || Array.isArray(layout)) return false;
  const value = layout as Partial<WorldLayout>;
  return typeof value.seed === 'number' && Number.isSafeInteger(value.seed)
    && value.seed >= 0 && value.seed <= 0xffffffff
    && finitePoint(value.camp,bounds) && (!legacy || (value.camp.x === CAMP.x && value.camp.y === CAMP.y))
    && Array.isArray(value.obstacles) && value.obstacles.length <= 4096
    && value.obstacles.every(obstacle => obstacle
      && typeof obstacle.id === 'string'
      && Number.isFinite(obstacle.x) && Number.isFinite(obstacle.y)
      && Number.isFinite(obstacle.width) && Number.isFinite(obstacle.height)
      && obstacle.width > 0 && obstacle.height > 0
      && obstacle.x >= 0 && obstacle.y >= 0
      && obstacle.x + obstacle.width <= bounds.width
      && obstacle.y + obstacle.height <= bounds.height);
}
function validActivation(value: unknown): value is readonly WaypointId[] {
  return Array.isArray(value) && value.length <= WAYPOINT_IDS.length
    && value.every(id => WAYPOINT_IDS.some(known => known === id))
    && new Set(value).size === value.length;
}
/**
 * Require actual physical proximity to an activated source and an activated,
 * collision-safe, reachable target in the same wilderness instance.
 * Never accept a client-provided source coordinate or an undiscovered target.
 */
export function planWaypointTravel(
  context: WaypointTravelContext, destinationId: unknown
): WaypointTravelPlan | null {
  const bounds=context?.bounds??legacyBounds;
  if (!context || context.zone !== 'wilderness' || !context.player
    || context.player.alive !== true || !finitePoint(context.player,bounds)
    || !safeWorld(context.world,bounds,context.bounds===undefined) || !validActivation(context.activated)) return null;
  const navigation=createZoneNavigation(bounds);
  const safeDestination=(definition:WaypointDefinition)=>
    navigation.canOccupy(definition.position,ACTOR_RADIUS,context.world.obstacles)
    &&navigation.findPath(context.world.camp,definition.position,ACTOR_RADIUS,context.world.obstacles).length>0;
  const resolve = (id: unknown): WaypointDefinition | null => {
    if(id==='shrine.soul-shrine'&&context.fieldWaypoint)return context.fieldWaypoint.id===id?context.fieldWaypoint:null;
    if (id !== 'town.waypoint' || context.campWaypoint === undefined) return waypointDefinition(id);
    const waypoint = context.campWaypoint;
    return waypoint && finitePoint(waypoint.position,bounds) && Number.isFinite(waypoint.interactionRange)
      && waypoint.interactionRange > 0 ? { ...waypoint, id } : null;
  };
  const target = resolve(destinationId);
  if (!target || !context.activated.includes(target.id)
    || !safeDestination(target)) return null;
  const sources = context.activated.flatMap(id => {
    const source = resolve(id);
    if (!source || source.id === target.id || !safeDestination(source)) return [];
    const separation = Math.hypot(
      source.position.x - context.player.x, source.position.y - context.player.y);
    return separation <= source.interactionRange ? [{
      source, separation
    }] : [];
  }).sort((a,b) => a.separation - b.separation);
  const source = sources[0]?.source;
  return source ? { from: source.id, to: target.id,
    position: { ...target.position } } : null;
}
