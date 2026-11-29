// MIT - #208 WG1d2j: mandatory crypt runtime adapter owns its geometry.
// The legacy generator and theme validator deliberately reject alternate
// dimensions. Substitute their output contracts at this adapter boundary
// only; neither production navigation nor runtime path checks are mocked.
// These fixtures are NOT accepted generated dungeons.
import { describe, expect, it, vi } from 'vitest';
import { buildCryptWorld } from '../../src/game/world/dungeonRuntime';
import type { ProceduralDungeonResult } from '../../src/game/world/proceduralDungeon';
import type { Point } from '../../src/game/core/types';

const fixtures = vi.hoisted(() => ({
  current: undefined as { width: number; height: number; guardian: Point;
    barrier?: boolean; reject?: boolean } | undefined,
  generated: undefined as ProceduralDungeonResult | undefined
}));
vi.mock('../../src/game/world/proceduralDungeon', async importOriginal => {
  const actual = await importOriginal<typeof import('../../src/game/world/proceduralDungeon')>();
  return {
    ...actual,
    generateProceduralDungeon(seed: number) {
      const base = actual.generateProceduralDungeon(seed);
      const f = fixtures.current;
      if (!f) return base;
      const obstacles = f.barrier
        ? [{ id: 'fixture-full-height-wall', x: 880, y: 0, width: 40, height: f.height }]
        : [];
      const fixture: ProceduralDungeonResult = {
        ...base, width: f.width, height: f.height, obstacles,
        encounterSpawns: base.encounterSpawns.map(s => ({ ...s,
          position: s.kind === 'combat' ? { ...f.guardian } : { x: 500, y: 500 } })),
        rooms: base.rooms.map(r => r.type === 'event'
          ? { ...r, center: { x: 600, y: 900 } } : r),
        validation: { valid: false, errors: ['Adapter fixture; not generator acceptance'], checkedPaths: 0 }
      };
      fixtures.generated = fixture;
      return fixture;
    },
    validateProceduralDungeon(input: unknown) {
      // Only substitute validation of the exact alternate geometry object.
      // The legacy dungeon created for the real theme must still receive
      // its real validation report, including the exact checkedPaths count.
      if (!fixtures.current || input !== fixtures.generated) return actual.validateProceduralDungeon(input);
      // Substitute the upstream validation result, not the adapter's own
      // independent occupancy and reachability checks.
      return fixtures.current.reject
        ? { valid: false, errors: ['Fixture validator rejected input'], checkedPaths: 0 }
        : { valid: true, errors: [], checkedPaths: 8 };
    }
  };
});
vi.mock('../../src/game/world/cryptTheme', async importOriginal => {
  const actual = await importOriginal<typeof import('../../src/game/world/cryptTheme')>();
  const generator = await vi.importActual<typeof import('../../src/game/world/proceduralDungeon')>(
    '../../src/game/world/proceduralDungeon');
  return {
    ...actual,
    buildCryptTheme(dungeon: ProceduralDungeonResult) {
      // Theme output is unused by these pathing assertions. Supply the real
      // theme for the corresponding legacy geometry, without weakening its
      // independent canonical validation or changing any production code.
      return actual.buildCryptTheme(generator.generateProceduralDungeon(dungeon.seed));
    }
  };
});
function withGeometry<T>(geometry: NonNullable<typeof fixtures.current>, run: () => T): T {
  fixtures.current = geometry;
  try { return run(); }
  finally { fixtures.current = undefined; fixtures.generated = undefined; }
}

describe('#208 mandatory crypt adapter area-local navigation', () => {
  it.each([{ x: 3000, y: 500 }, { x: 600, y: 2000 }])(
    'accepts a reachable guardian beyond the old edge: %j', guardian => {
      const world = withGeometry({ width: 6600, height: 4200, guardian }, () => buildCryptWorld(42));
      expect(world.layout.camp).toEqual({ x: 310, y: 705 });
      expect(world.layout.encounterPositions).toEqual([guardian, { x: 500, y: 500 }, { x: 600, y: 900 }]);
      expect(world.dungeon.width).toBe(6600);
      expect(world.dungeon.height).toBe(4200);
    });
  it.each([{ x: 1810, y: 500 }, { x: 600, y: 1300 }])(
    'rejects a guardian outside the owning smaller interior: %j', guardian => {
      expect(() => withGeometry({ width: 1800, height: 1280, guardian },
        () => buildCryptWorld(42))).toThrow('Crypt pathing or legacy portal invariant failed');
    });
  it('cannot leave a smaller interior to bypass a full-height barrier', () => {
    expect(() => withGeometry({ width: 1800, height: 1280, guardian: { x: 1200, y: 500 }, barrier: true },
      () => buildCryptWorld(42))).toThrow('Crypt pathing or legacy portal invariant failed');
  });
  it('accepts a complete reachable roster in an open smaller interior', () => {
    const world = withGeometry({ width: 1800, height: 1280, guardian: { x: 1200, y: 500 } },
      () => buildCryptWorld(42));
    expect(world.layout.encounterPositions).toEqual([{ x: 1200, y: 500 }, { x: 500, y: 500 }, { x: 600, y: 900 }]);
    expect(world.layout.camp).toEqual({ x: 310, y: 705 });
    expect(world.layout.obstacles).toEqual([]);
  });
  it('retains the independent generator rejection gate', () => {
    expect(() => withGeometry({ width: 1800, height: 1280, guardian: { x: 1200, y: 500 }, reject: true },
      () => buildCryptWorld(42))).toThrow('Generated crypt failed runtime validation');
  });
});
