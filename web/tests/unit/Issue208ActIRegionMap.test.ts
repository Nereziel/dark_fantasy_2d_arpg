// MIT — #208 map projection from the composed regional authority.
import { describe, expect, it } from 'vitest';
import { buildActIRegionSiteCandidate } from '../../src/game/world/actIRegionSites';
import { planActIRegionManifest } from '../../src/game/world/actIRegionManifest';
import { createActIRegionMap } from '../../src/game/world/actIRegionMap';
import { projectVisibleTerrain, type MapResult } from '../../src/game/world/mapDiscovery';
import { sampleRegionBiome } from '../../src/game/world/regionBiomes';

function value<T>(result: MapResult<T>): T {
  if (!result.ok) throw Error(result.error);
  return result.value;
}

describe('#208 regional map and fog', () => {
  it('paints owning biome cells and roads without exposing the undiscovered region', () => {
    const candidate = buildActIRegionSiteCandidate(2246822507, {
      cellSize: 20, bedCellSize: 20, settlementMode: 'native-pads'
    });
    const manifest = planActIRegionManifest(candidate, 3);
    if (manifest.status !== 'planned') throw Error(manifest.stage + ': ' + manifest.reason);
    const { map, camp, input, terrain } = createActIRegionMap(manifest, 'regional-map-test');
    const initial = value(map.createMapDiscovery(input, camp, 160));
    const before = JSON.stringify(initial);
    const full = projectVisibleTerrain(value(map.projectMap(initial, input, camp)), terrain);
    expect(full.areaBounds).toEqual(manifest.sites.bounds);
    expect(full.cells.length).toBe(map.columns * map.rows);
    expect(full.cells.filter(c => c.visibility === 'unexplored').every(c => c.terrainId === undefined)).toBe(true);
    for (const cell of full.cells.filter(c => c.visibility === 'discovered')) {
      expect(cell.terrainId).toBe(sampleRegionBiome(manifest.sites.biomes, {
        x: cell.x + cell.width / 2, y: cell.y + cell.height / 2
      })?.biome);
    }
    const painted = new Set(full.cells.filter(c => c.visibility === 'discovered').map(c => c.id));
    expect(full.roads?.every(road => painted.has(road.cellId))).toBe(true);
    expect(terrain.roads).toHaveLength(manifest.roads.edges.length + (manifest.roads.secondary?.edges.length ?? 0));
    expect(input.waypoints?.find(w => w.id === manifest.field.fieldWaypoint.id)?.position)
      .toEqual(manifest.field.fieldWaypoint.position);

    const distant = manifest.field.fieldWaypoint.position;
    const local = projectVisibleTerrain(value(map.projectMap(initial, input, distant, [], { mode: 'minimap' })), terrain);
    expect(local.cells.every(c => c.terrainId !== undefined)).toBe(true);
    expect(local.markers.some(marker => marker.id === manifest.field.fieldWaypoint.id)).toBe(false);
    expect(JSON.stringify(initial)).toBe(before);
  }, 30000);
});
