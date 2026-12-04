// MIT — #208 WG1d1: shared region/interior spatial services.
import type { Point } from '../core/types';
import { createZoneNavigation, type Obstacle, type ZoneBounds } from './navigation';
import { createZoneChunkStreaming } from './chunkStreaming';
import { createZoneMapDiscovery } from './mapDiscovery';

/** Each area uses one immutable dimension snapshot for all spatial services.
 * Omitting generatorVersion preserves the historical region fingerprint
 * when dimensions and camp match the original fixture. */
export function createRegionSpatialContext(dimensions: ZoneBounds, camp: Readonly<Point>,
  generatorVersion?: number, obstacles?: readonly Obstacle[]) {
  const navigation = createZoneNavigation(dimensions, obstacles);
  const bounds = navigation.bounds;
  return Object.freeze({
    bounds, navigation,
    chunks: createZoneChunkStreaming(bounds, camp),
    map: createZoneMapDiscovery(bounds, { camp, ...(generatorVersion === undefined ? {} : { generatorVersion }) })
  });
}

/** Interior discovery is transient and has no exterior town or fact ledger. */
export function createInteriorSpatialContext(dimensions: ZoneBounds) {
  const navigation = createZoneNavigation(dimensions);
  return Object.freeze({ bounds: navigation.bounds, navigation,
    map: createZoneMapDiscovery(navigation.bounds) });
}
