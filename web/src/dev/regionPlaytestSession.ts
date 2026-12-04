// MIT — isolated WG8 movement and world-scoped checkpoint playtest.
import type { Point } from '../game/core/types';
import type { ActIRegionManifest } from '../game/world/actIRegionManifest';
import { createActIRegionSession } from '../game/world/actIRegionSession';
import { playtestSeed, type RegionPlaytestCheckpoint } from './regionPlaytestCheckpoint';

export const PLAYTEST_FRAME_MS = 50;
const REVEAL_RADIUS = 180;
const STEP_DISTANCE = 13;

export function createRegionPlaytest(manifest: ActIRegionManifest, saved?: unknown) {
  if (manifest.status !== 'planned') return null;
  const { worldSeed: seed, terrainSeed } = manifest.sites;
  const runtime = createActIRegionSession(manifest, `wg8-${seed}`, REVEAL_RADIUS);
  if (runtime.status !== 'ready') return null;
  const { travel } = runtime;
  const { map, camp, input, terrain, initial } = runtime.map;
  let position = camp;
  let discovery = initial;
  let route: readonly Readonly<Point>[] = [];
  let nextWaypoint = 0;

  if (saved !== undefined) {
    if (playtestSeed(saved) !== seed) return null;
    const record = saved as Partial<RegionPlaytestCheckpoint>;
    if (record.terrainSeed !== terrainSeed || !record.position) return null;
    const restored = map.restoreMapDiscovery(record.discovery, input);
    if (!restored.ok) return null;
    const observed = restored.value.lastObservedPosition;
    if (!observed || observed.x !== record.position.x || observed.y !== record.position.y ||
      !travel.canMove(observed, observed)) return null;
    position = observed;
    discovery = restored.value;
  }

  function moveTo(goal: Readonly<Point>): boolean {
    const next = travel.plan(position, goal);
    route = next.points;
    nextWaypoint = 0;
    return next.kind !== 'unreachable';
  }

  function step(): boolean {
    let remaining = STEP_DISTANCE;
    while (remaining > 0) {
      const waypoint = route[nextWaypoint];
      if (!waypoint) break;
      const distance = Math.hypot(waypoint.x - position.x, waypoint.y - position.y);
      if (distance === 0) { nextWaypoint++; continue; }
      const reached = distance <= remaining;
      const next = reached ? waypoint : {
        x: position.x + (waypoint.x - position.x) * remaining / distance,
        y: position.y + (waypoint.y - position.y) * remaining / distance
      };
      if (!travel.canMove(position, next)) { route = []; break; }
      const reveal = map.revealTravelSegment(discovery, position, next, REVEAL_RADIUS, input);
      if (!reveal.ok) { route = []; break; }
      position = next;
      discovery = reveal.value;
      remaining -= Math.min(remaining, distance);
      if (reached) nextWaypoint++;
    }
    return route[nextWaypoint] !== undefined;
  }

  const landmarks = manifest.sites.sitePlan.sites
    .filter(site => site.kind === 'settlement')
    .map(({ id, point }) => ({ id, point }));
  return {
    landmarks, terrain, moveTo, step,
    checkpoint: (): RegionPlaytestCheckpoint => ({
      version: 1, seed, terrainSeed, position: { ...position }, discovery
    })
  };
}
