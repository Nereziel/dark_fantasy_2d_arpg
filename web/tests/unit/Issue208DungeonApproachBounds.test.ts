// MIT — #208 WG1d2a: real entrance selection must use the region geometry.
import { describe, expect, it } from 'vitest';
import { planActIDungeonEntrances } from '../../src/game/world/actIDungeonEntrances';
import { buildWilderness, type WildernessRuntimeWorld } from '../../src/game/world/wildernessRuntime';
import { type Obstacle } from '../../src/game/world/navigation';
import type { Point } from '../../src/game/core/types';

// Keep a real manifest's metadata while supplying explicit, hand-checked
// approach geometry. No mocked navigation, hidden simulation writes or RNG.
function region(width: number, height: number, positions: readonly Point[],
  obstacles: Obstacle[] = []): WildernessRuntimeWorld {
  const original = buildWilderness(42);
  const poi = original.features.find(feature => feature.kind === 'poi');
  if (!poi) throw new Error('Baseline fixture has no POI metadata');
  const layout = { ...original.layout, obstacles };
  return { ...original, layout, structures: [],
    terrain: { ...original.terrain, width, height, layout },
    features: positions.map((position, index) => ({ ...poi,
      id: `wild.poi.${index + 2}` as const, position: { ...position } })) };
}
const distant = [{ x: 5000, y: 3500 }, { x: 5800, y: 3500 }];

describe('#208 region-scoped dungeon approaches', () => {
  it('keeps reachable optional entrances beyond the legacy world bounds', () => {
    const entries = planActIDungeonEntrances(region(6600, 4200, distant));
    expect(entries.map(entry => entry.id)).toEqual(['crypt', 'mine', 'cave']);
    expect(entries.slice(1).map(entry => entry.position)).toEqual(distant);
    expect(entries.slice(1).map(entry => entry.returnPosition)).toEqual(distant);
    expect(entries.slice(1).map(entry => entry.sourceId)).toEqual(['wild.poi.2', 'wild.poi.3']);
  });

  it('does not publish optional entrances outside a smaller region', () => {
    const world = region(800, 800, [{ x: 1200, y: 600 }, { x: 1600, y: 600 }]);
    expect(planActIDungeonEntrances(world).map(entry => entry.id)).toEqual(['crypt']);
  });

  it('preserves actor clearance at the smaller region edge', () => {
    const world = region(800, 800, [{ x: 783, y: 720 }, { x: 100, y: 740 }]);
    expect(planActIDungeonEntrances(world).map(entry => entry.id)).toEqual(['crypt', 'cave']);
  });

  it('rejects a required entrance outside the actual region', () => {
    expect(() => planActIDungeonEntrances(region(650, 800, [])))
      .toThrow('Required crypt entrance unreachable');
  });

  it('does not bypass an impassable barrier to keep distant entrances', () => {
    const world = region(6600, 4200, distant,
      [{ id: 'full-region-barrier', x: 1000, y: 0, width: 40, height: 4200 }]);
    expect(planActIDungeonEntrances(world).map(entry => entry.id)).toEqual(['crypt']);
  });

  it('keeps the legacy fixture and interleaved regions deterministic', () => {
    const large = region(6600, 4200, distant);
    const before = structuredClone(large);
    const first = planActIDungeonEntrances(large);
    expect(planActIDungeonEntrances(buildWilderness(42)).map(entry => entry.id))
      .toEqual(['crypt', 'mine', 'cave']);
    expect(planActIDungeonEntrances(region(800, 800, distant)).map(entry => entry.id))
      .toEqual(['crypt']);
    expect(planActIDungeonEntrances(large)).toEqual(first);
    expect(large).toEqual(before);
  });
});
