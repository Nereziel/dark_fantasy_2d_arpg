// MIT - #208 WG1d2c: real population owners must retain their region geometry.
import { beforeAll, describe, expect, it } from 'vitest';
import type { Point } from '../../src/game/core/types';
import { ENEMY_DEFINITIONS } from '../../src/game/enemies/enemies';
import { ActIWildernessSession } from '../../src/game/world/actIWildernessSession';
import { planQuestPopulation } from '../../src/game/world/questPopulation';
import type { Obstacle } from '../../src/game/world/navigation';
import type { TerrainTile } from '../../src/game/world/wildernessTerrain';
import { buildWilderness, type WildernessRuntimeWorld } from '../../src/game/world/wildernessRuntime';

let baseline: WildernessRuntimeWorld;
beforeAll(() => { baseline = buildWilderness(42); });

// Complete region-grid consumer fixtures, not a new generator or a simulation
// test hook. Keep real story metadata and use hand-checked open collision space.
function region(width: number, height: number, hunt?: Point): WildernessRuntimeWorld {
  const layout = { ...baseline.layout, obstacles: [] as Obstacle[] };
  const prior = new Map(baseline.terrain.tiles.map(t => [t.x + '/' + t.y, t]));
  const tiles: TerrainTile[] = [];
  for (let y = 0; y < height; y += 80) for (let x = 0; x < width; x += 80) {
    const tile = prior.get(x + '/' + y);
    tiles.push({ x, y, width: Math.min(80, width - x), height: Math.min(80, height - y),
      terrainId: tile?.terrainId ?? 'dark_grass', variant: tile?.variant ?? 0 });
  }
  return { layout, terrain: { ...baseline.terrain, width, height, layout, tiles, roads: [] },
    features: baseline.features.map(f => hunt && f.id === 'act1.tainted_beasts'
      ? { ...f, position: { ...hunt } } : f), usedFeatureFallback: false };
}
function huntOnly(width: number, height: number, position: Point): WildernessRuntimeWorld {
  const world = region(width, height, position);
  world.features = world.features.filter(f => f.id === 'act1.tainted_beasts');
  return world;
}
const emptyOrdinary = { seed: 42, groups: [] };
const smallRegion = () => region(2190, 1390);
const largeRegion = () => region(6600, 4200);

function activateAll(session: ActIWildernessSession): void {
  session.population.refresh({ player: baseline.layout.camp,
    visible: { minX: 0, minY: 0, maxX: 6600, maxY: 4200 } });
}

describe('#208 region-scoped hunt and population restoration', () => {
  it('plans the canonical hunt beyond legacy bounds using real region navigation', () => {
    const world = region(6600, 4200, { x: 5000, y: 3500 });
    const before = structuredClone(world);
    const plan = planQuestPopulation(world);
    expect(plan.members.map(m => m.id)).toEqual([
      'quest-blighted-pack-1', 'quest-blighted-pack-2', 'quest-blighted-pack-3'
    ]);
    expect(plan.members[0]!.spawn).toEqual({ x: 5000, y: 3500 });
    expect(plan.members.every(m => m.type === 'corruptedBoar'
      && m.spawn.x >= 18 && m.spawn.x <= 6582 && m.spawn.y >= 18 && m.spawn.y <= 4182)).toBe(true);
    expect(planQuestPopulation(world)).toEqual(plan);
    expect(world).toEqual(before);
  });

  it.each([
    { width: 800, height: 1400, position: { x: 1600, y: 1100 } },
    { width: 2200, height: 800, position: { x: 1800, y: 1100 } }
  ])('rejects a hunt whose entire territory lies outside the local area: %j', ({ width, height, position }) => {
    expect(() => planQuestPopulation(huntOnly(width, height, position), emptyOrdinary))
      .toThrow('Required hunt population unavailable');
  });

  it('cannot leave the local area to route around a full-height hunt barrier', () => {
    const world = huntOnly(2200, 800, { x: 1800, y: 600 });
    world.layout.obstacles.push({ id: 'hunt-barrier', x: 1100, y: 0, width: 40, height: 800 });
    expect(() => planQuestPopulation(world, emptyOrdinary))
      .toThrow('Required hunt population unavailable');
  });

  it('restores large-region wounds, deaths and locked attacks without replacing actors', () => {
    const session = new ActIWildernessSession(largeRegion(), 3, 'large');
    const live = session.population.allUnits(), actors = live.map(u => u.actor);
    const raw = session.snapshot();
    raw.enemies[0]!.actor.health = 0; raw.enemies[0]!.actor.alive = false;
    const wounded = raw.enemies[1]!;
    Object.assign(wounded.actor, { x: 3000, y: 2000, health: wounded.actor.health - 7 });
    wounded.cooldown = 2;
    wounded.intent = { x: 3100, y: 2000, pattern: ENEMY_DEFINITIONS[wounded.actor.type].attack,
      radius: 50, remaining: 0.5, total: 1 };
    const expected = structuredClone(raw);
    activateAll(session);
    expect(session.restore(raw)).toBe(true);
    expect(session.snapshot()).toEqual(expected);
    expect(session.population.activeUnits()).toEqual([]);
    for (const [i, unit] of session.population.allUnits().entries()) {
      expect(unit).toBe(live[i]); expect(unit.actor).toBe(actors[i]);
    }
    raw.enemies[1]!.actor.health = 0;
    expect(session.snapshot()).toEqual(expected);
  });

  it.each([{ x: 2180, y: 600 }, { x: 600, y: 1380 }])(
    'rejects a local actor-clearance violation atomically: %j', position => {
      const session = new ActIWildernessSession(smallRegion(), 3, 'small');
      activateAll(session);
      const before = session.snapshot(), active = session.population.activeUnits();
      const raw = session.snapshot();
      raw.enemies[0]!.actor.health -= 7;
      Object.assign(raw.enemies.at(-1)!.actor, position);
      expect(session.restore(raw)).toBe(false);
      expect(session.snapshot()).toEqual(before);
      expect(session.population.activeUnits()).toEqual(active);
      expect(session.population.activeUnits()[0]).toBe(active[0]);
    });

  it.each([{ x: 2191, y: 600 }, { x: 600, y: 1391 }])(
    'rejects a locked target outside the local region without partial mutation: %j', target => {
      const session = new ActIWildernessSession(smallRegion(), 3, 'small-intent');
      const before = session.snapshot(), raw = session.snapshot();
      raw.enemies[0]!.actor.health -= 7;
      const last = raw.enemies.at(-1)!;
      last.intent = { ...target, pattern: ENEMY_DEFINITIONS[last.actor.type].attack,
        radius: 50, remaining: 0.5, total: 1 };
      expect(session.restore(raw)).toBe(false);
      expect(session.snapshot()).toEqual(before);
    });

  it('accepts exact legal actor and locked-target edges rather than shrinking the region', () => {
    const session = new ActIWildernessSession(smallRegion(), 3, 'edges');
    const raw = session.snapshot(), last = raw.enemies.at(-1)!;
    Object.assign(last.actor, { x: 2172, y: 1372 });
    last.intent = { x: 2190, y: 1390, pattern: ENEMY_DEFINITIONS[last.actor.type].attack,
      radius: 50, remaining: 0.5, total: 1 };
    expect(session.restore(raw)).toBe(true);
    expect(session.snapshot()).toEqual(raw);
  });

  it('captures immutable region dimensions and keeps interleaved sessions independent', () => {
    const world = smallRegion();
    const small = new ActIWildernessSession(world, 3, 'small-captured');
    const before = small.snapshot();
    Object.assign(world.terrain, { width: 6600, height: 4200 });
    const large = new ActIWildernessSession(largeRegion(), 3, 'large-independent');
    const smallRaw = small.snapshot(), largeRaw = large.snapshot();
    Object.assign(smallRaw.enemies.at(-1)!.actor, { x: 2180, y: 600 });
    Object.assign(largeRaw.enemies.at(-1)!.actor, { x: 2180, y: 600 });
    expect(large.restore(largeRaw)).toBe(true);
    expect(small.restore(smallRaw)).toBe(false);
    expect(small.snapshot()).toEqual(before);
    expect(large.restore(largeRaw)).toBe(true);
  });

  it('keeps the original generated world and seed/session rejection rules', () => {
    const session = new ActIWildernessSession(baseline, 3, 'legacy');
    const before = session.snapshot(), live = session.population.allUnits();
    expect(session.restore({ ...before, seed: 43 })).toBe(false);
    expect(session.restore({ ...before, sessionId: 'foreign' })).toBe(false);
    expect(session.snapshot()).toEqual(before);
    expect(session.restore(before)).toBe(true);
    expect(session.snapshot()).toEqual(before);
    expect(session.population.allUnits()[0]).toBe(live[0]);
  });
});
