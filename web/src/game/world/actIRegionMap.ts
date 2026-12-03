// MIT — map and fog inputs from the owned Act I region manifest.
import type { ActIRegionManifest } from './actIRegionManifest';
import { createZoneMapDiscovery, MAP_CELL_SIZE, type MapTerrainInput, type MapWorldInput } from './mapDiscovery';
import { sampleRegionBiome } from './regionBiomes';
import { SETTLEMENT_LANE_HALF_WIDTH } from './regionSettlementPads';

export function createActIRegionMap(manifest: Extract<ActIRegionManifest, { status: 'planned' }>, worldInstanceId: string) {
  const { sites, roads } = manifest;
  const camp = sites.sitePlan.sites.find(site => site.id === 'camp');
  if (!camp) throw Error('Missing owning region camp');
  const map = createZoneMapDiscovery(sites.bounds, { camp: camp.point, generatorVersion: sites.version });
  const input: MapWorldInput = Object.freeze({
    seed: sites.worldSeed, worldInstanceId, features: manifest.story.features,
    waypoints: Object.freeze([manifest.story.campWaypoint, manifest.field.fieldWaypoint].map(waypoint =>
      Object.freeze({ id: waypoint.id, position: waypoint.position, presentationKey: waypoint.nameKey })))
  });

  const tiles = Array.from({ length: map.cellCount }, (_, id) => {
    const x = (id % map.columns) * MAP_CELL_SIZE, y = Math.floor(id / map.columns) * MAP_CELL_SIZE;
    const width = Math.min(MAP_CELL_SIZE, sites.bounds.width - x);
    const height = Math.min(MAP_CELL_SIZE, sites.bounds.height - y);
    const biome = sampleRegionBiome(sites.biomes, { x: x + width / 2, y: y + height / 2 });
    if (!biome) throw Error('Missing owning region biome');
    return Object.freeze({ x, y, width, height, terrainId: biome.biome });
  });
  const nodes = new Map([...roads.nodes, ...(roads.secondary?.nodes ?? [])].map(node => [node.id, node.point]));
  const edges = [...roads.edges, ...(roads.secondary?.edges ?? [])];
  const mapRoads = edges.map(({ from, to }) => {
    const start = nodes.get(from), end = nodes.get(to);
    if (!start || !end) throw Error('Missing owning regional road node');
    return Object.freeze({ id: 'regional/' + from + '/' + to, width: 2 * SETTLEMENT_LANE_HALF_WIDTH,
      points: Object.freeze([start, end]) });
  });
  const terrain: MapTerrainInput = Object.freeze({ tiles: Object.freeze(tiles), roads: Object.freeze(mapRoads) });
  return Object.freeze({ map, camp: camp.point, input, terrain });
}
