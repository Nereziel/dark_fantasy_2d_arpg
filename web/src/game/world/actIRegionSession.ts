// MIT — bootstrap the prepared Act I candidate session.
import { createRegionSurfaceProjection } from '../phaser/regionSurfaceProjection';
import type { ActIRegionManifest } from './actIRegionManifest';
import { createActIRegionMap } from './actIRegionMap';
import { createActIRegionTravelPlanner } from './actIRegionTravel';
import { RegionEncounterSession } from './regionEncounterSession';

export function createActIRegionSession(manifest: Extract<ActIRegionManifest, { status: 'planned' }>,
  instanceId: string, revealRadius: number) {
  const actors = RegionEncounterSession.fromManifest(manifest, instanceId);
  if (actors.status !== 'ready') return actors;
  const map = createActIRegionMap(manifest, instanceId);
  const initial = map.map.createMapDiscovery(map.input, map.camp, revealRadius);
  if (!initial.ok) return Object.freeze({ status: 'rejected' as const, reason: initial.error });
  return Object.freeze({
    ...actors, map: Object.freeze({ ...map, initial: initial.value }),
    terrain: createRegionSurfaceProjection(manifest.sites.terrain.surface),
    travel: createActIRegionTravelPlanner(manifest)
  });
}
