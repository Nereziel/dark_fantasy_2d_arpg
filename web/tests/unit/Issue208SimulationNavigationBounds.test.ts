// MIT - #208 WG1d2e: public simulation commands obey the owning area's bounds.
import { describe, expect, it, vi } from 'vitest';
import { GameSimulation } from '../../src/game/core/GameSimulation';
import type { Point } from '../../src/game/core/types';
import type { ClassId } from '../../src/game/data/classes';
import { CRYPT_EXIT, CRYPT_GATE } from '../../src/game/world/generator';
import { ENEMY_DEFINITIONS } from '../../src/game/enemies/enemies';
import type { TerrainTile } from '../../src/game/world/wildernessTerrain';

// The current generator deliberately accepts only legacy dimensions. Replace
// its output at the builder boundary, NOT simulation, navigation or planners.
// Seed 0: small open arena; 1: large open arena; 3: small divided arena.
// These are consumer fixtures, not accepted generated-world manifests. Keep
// that distinction explicit instead of carrying the original validation PASS.
vi.mock('../../src/game/world/dungeonRuntime', async importOriginal => {
  const actual = await importOriginal<typeof import('../../src/game/world/dungeonRuntime')>();
  return {
    ...actual,
    buildCryptWorld(seed: number) {
      const base = actual.buildCryptWorld(seed);
      if (seed !== 0 && seed !== 1 && seed !== 3) return base;
      const width = seed === 1 ? 6600 : 1800;
      const height = seed === 1 ? 4200 : 1280;
      const obstacles = seed === 3
        ? [{ id: 'fixture-divider', x: 880, y: 0, width: 40, height }]
        : [];
      const columns = width / 40;
      const tiles = Array.from({ length: columns * height / 40 }, (_, index) => {
        const x = index % columns * 40, y = Math.floor(index / columns) * 40;
        return {
          id: 'fixture/' + seed + '/tile/' + index, x, y,
          kind: obstacles.some(w => x >= w.x && x < w.x + w.width
            && y >= w.y && y < w.y + w.height) ? 'wall' as const : 'floor' as const
        };
      });
      return {
        ...base,
        dungeon: {
          ...base.dungeon, width, height, tiles, obstacles,
          validation: { valid: false, errors: ['Consumer fixture, not generator acceptance'], checkedPaths: 0 }
        },
        layout: { ...base.layout, obstacles }
      };
    }
  };
});

// A separate seed exercises the real finite-population owner in a region
// larger than its interior. Preserve the generated metadata and supply a
// complete tile grid with open collision, as in the population-owner tests.
vi.mock('../../src/game/world/wildernessRuntime', async importOriginal => {
  const actual = await importOriginal<typeof import('../../src/game/world/wildernessRuntime')>();
  return {
    ...actual,
    buildWilderness(seed: number) {
      const base = actual.buildWilderness(seed);
      if (seed !== 44) return base;
      const width = 6600, height = 4200;
      const layout = { ...base.layout, obstacles: [] };
      const prior = new Map(base.terrain.tiles.map(tile => [tile.x + '/' + tile.y, tile]));
      const tiles: TerrainTile[] = [];
      for (let y = 0; y < height; y += 80) for (let x = 0; x < width; x += 80) {
        const tile = prior.get(x + '/' + y);
        tiles.push({ x, y, width: Math.min(80, width - x), height: Math.min(80, height - y),
          terrainId: tile?.terrainId ?? 'dark_grass', variant: tile?.variant ?? 0 });
      }
      return { ...base, layout, terrain: { ...base.terrain, width, height, layout, tiles, roads: [] },
        // Spawn the real boss on the portal approach, so this test can archive
        // it via normal fixed ticks without first requiring restore to work.
        features: base.features.map(feature => feature.id === 'wild.poi.1'
          ? { ...feature, position: { x: 560, y: 450 } } : feature) };
    }
  };
});

function enterCrypt(seed: number, classId: ClassId = 'WARRIOR'): GameSimulation {
  const game = new GameSimulation(seed);
  game.command({ type: 'reset', classId, seed });
  const outside = game.snapshot();
  expect(game.restore({ ...outside, player: { ...outside.player, ...CRYPT_GATE } }),
    'The real exterior portal approach must remain valid').toBe(true);
  game.command({ type: 'usePortal' });
  expect(game.snapshot().zone).toBe('crypt');
  game.drainEvents();
  return game;
}

function place(game: GameSimulation, position: Point): void {
  const state = game.snapshot();
  expect(game.restore({ ...state, player: { ...state.player, ...position },
    moveDestination: null, selectedTargetId: null }),
  'Fixture placement is valid in both legacy and local geometry').toBe(true);
  game.drainEvents();
}

function tick(game: GameSimulation, count = 90): void {
  for (let i = 0; i < count; i++) game.advance(1000 / 60);
}

function position(game: GameSimulation): Point {
  const { x, y } = game.snapshot().player;
  return { x, y };
}

describe('#208 GameSimulation area-local movement', () => {
  it.each([
    { start: { x: 2180, y: 300 }, target: { x: 2280, y: 300 } },
    { start: { x: 180, y: 1380 }, target: { x: 180, y: 1480 } }
  ])('moves across the old edge inside a larger interior: %j', ({ start, target }) => {
    const game = enterCrypt(1);
    place(game, start);
    game.command({ type: 'move', destination: target });
    tick(game);
    const at = position(game);
    expect(Math.hypot(at.x - target.x, at.y - target.y)).toBeLessThan(2);
  });

  it.each([
    { start: { x: 1780, y: 300 }, target: { x: 1900, y: 300 } },
    { start: { x: 180, y: 1260 }, target: { x: 180, y: 1380 } }
  ])('repeated movement cannot leave a smaller interior: %j', ({ start, target }) => {
    const game = enterCrypt(0);
    place(game, start);
    for (let i = 0; i < 90; i++) {
      game.command({ type: 'move', destination: target });
      game.advance(1000 / 60);
      const at = position(game);
      expect(at.x).toBeLessThanOrEqual(1782);
      expect(at.y).toBeLessThanOrEqual(1262);
    }
  });

  it('does not use legacy A* to escape around a full-height local divider', () => {
    const game = enterCrypt(3);
    place(game, { x: 860, y: 1240 });
    game.command({ type: 'move', destination: { x: 960, y: 1240 } });
    for (let i = 0; i < 180; i++) {
      game.advance(1000 / 60);
      const at = position(game);
      expect(at.y).toBeLessThanOrEqual(1262);
      expect(at.x).toBeLessThanOrEqual(862);
    }
  });

  it('preserves hold-position suppression in a larger area', () => {
    const game = enterCrypt(1);
    place(game, { x: 2180, y: 300 });
    game.command({ type: 'holdPosition', value: true });
    game.command({ type: 'move', destination: { x: 2280, y: 300 } });
    tick(game);
    expect(position(game)).toEqual({ x: 2180, y: 300 });
  });
});

describe('#208 GameSimulation movement-skill integration', () => {
  it('executes a legal Mage teleport beyond the old world edge', () => {
    const game = enterCrypt(1, 'MAGE');
    place(game, { x: 2180, y: 300 });
    game.command({ type: 'mageAbility', id: 'teleport', position: { x: 2300, y: 300 } });
    tick(game, 60);
    expect(position(game)).toEqual({ x: 2300, y: 300 });
    expect(game.snapshot().mageCooldowns?.teleport ?? 0).toBeGreaterThan(0);
    expect(game.drainEvents().some(e => e.type === 'cast' && e.skillId === 'teleport')).toBe(true);
  });

  it('rejects a locally illegal teleport before spending Mana or cooldown', () => {
    const game = enterCrypt(0, 'MAGE');
    place(game, { x: 1680, y: 300 });
    const before = game.snapshot();
    // The point is inside the 1800-wide rectangle but not its 18-unit clearance.
    game.command({ type: 'mageAbility', id: 'teleport', position: { x: 1790, y: 300 } });
    const after = game.snapshot();
    expect(after.resource).toBe(before.resource);
    expect(after.mageCooldowns?.teleport ?? 0).toBe(0);
    expect(after.classAction).toBeNull();
    tick(game, 60);
    expect(position(game)).toEqual({ x: 1680, y: 300 });
  });
});

describe('#208 GameSimulation incoming-area restore and route lifecycle', () => {
  it('accepts a large-area snapshot while the receiver is in a smaller interior', () => {
    const incoming = enterCrypt(1).snapshot();
    const receiver = enterCrypt(0);
    expect(receiver.restore({ ...incoming, player: { ...incoming.player, x: 3000, y: 2000 } })).toBe(true);
    receiver.command({ type: 'move', destination: { x: 3100, y: 2000 } });
    tick(receiver);
    expect(position(receiver).x).toBeGreaterThan(3098);
    expect(position(receiver).y).toBeCloseTo(2000, 6);
  });

  it.each([{ x: 1810, y: 300 }, { x: 180, y: 1300 }])(
    'rejects a small-area snapshot atomically despite a larger current area: %j', invalid => {
      const incoming = enterCrypt(0).snapshot();
      const receiver = enterCrypt(1);
      const before = receiver.snapshot();
      expect(receiver.restore({ ...incoming, player: { ...incoming.player, ...invalid } })).toBe(false);
      expect(receiver.snapshot()).toEqual(before);
      expect(receiver.drainEvents()).toEqual([]);
    }
  );

  it('retires the pending interior route on a real portal return', () => {
    const game = enterCrypt(1);
    place(game, CRYPT_EXIT);
    game.command({ type: 'move', destination: { x: 700, y: CRYPT_EXIT.y } });
    expect(game.snapshot().moveDestination).not.toBeNull();
    game.command({ type: 'usePortal' });
    expect(game.snapshot().zone).toBe('wilderness');
    const returned = position(game);
    tick(game, 60);
    expect(position(game)).toEqual(returned);
    expect(game.snapshot().moveDestination).toBeNull();
  });

  it('retires the old route when another area snapshot is restored', () => {
    const receiver = enterCrypt(1);
    receiver.command({ type: 'move', destination: { x: 700, y: CRYPT_EXIT.y } });
    expect(receiver.snapshot().moveDestination).not.toBeNull();
    const incoming = enterCrypt(0).snapshot();
    expect(receiver.restore(incoming)).toBe(true);
    const restored = position(receiver);
    tick(receiver, 60);
    expect(position(receiver)).toEqual(restored);
    expect(receiver.snapshot().moveDestination).toBeNull();
  });

  it('retains the unchanged generated crypt as a compatibility control', () => {
    const game = enterCrypt(42);
    const snapshot = game.snapshot();
    expect(game.restore(snapshot)).toBe(true);
    expect(position(game)).toEqual({ x: CRYPT_EXIT.x, y: CRYPT_EXIT.y });
    game.command({ type: 'usePortal' });
    expect(game.snapshot().zone).toBe('wilderness');
    expect(game.snapshot().worldSeed).toBe(42);
  });
});

describe('#208 owning navigation for restored combat records', () => {
  it('accepts a locked enemy target beyond legacy edges in a large incoming interior', () => {
    const incoming = enterCrypt(1).snapshot();
    const enemy = incoming.enemies[0]!;
    enemy.intent = { x: 3000, y: 2000, pattern: ENEMY_DEFINITIONS[enemy.actor.type].attack,
      radius: 50, remaining: 0.5, total: 1 };
    const receiver = enterCrypt(0);
    expect(receiver.restore(incoming)).toBe(true);
    expect(receiver.snapshot().enemies[0]!.intent).toEqual(enemy.intent);
  });

  it.each([{ x: 1810, y: 300 }, { x: 180, y: 1300 }])(
    'rejects a locked target outside a smaller incoming interior atomically: %j', target => {
      const incoming = enterCrypt(0).snapshot();
      const enemy = incoming.enemies[0]!;
      enemy.intent = { ...target, pattern: ENEMY_DEFINITIONS[enemy.actor.type].attack,
        radius: 50, remaining: 0.5, total: 1 };
      const receiver = enterCrypt(1);
      const before = receiver.snapshot();
      expect(receiver.restore(incoming)).toBe(false);
      expect(receiver.snapshot()).toEqual(before);
      expect(receiver.drainEvents()).toEqual([]);
    });

  it('round-trips an active finite-region enemy and its intent beyond legacy edges', () => {
    const game = new GameSimulation(44);
    expect(game.startFinitePopulation('large-region')).toBe(true);
    const incoming = game.snapshot();
    expect(incoming.wildernessPopulation).toBeDefined();
    const enemy = incoming.enemies[0]!;
    const archived = incoming.wildernessPopulation!.enemies.find(unit => unit.actor.id === enemy.actor.id)!;
    expect(archived).toBeDefined();
    for (const unit of [enemy, archived]) {
      Object.assign(unit.actor, { x: 3000, y: 2000, health: unit.actor.health - 1 });
      unit.intent = { x: 3100, y: 2000, pattern: ENEMY_DEFINITIONS[unit.actor.type].attack,
        radius: 50, remaining: 0.5, total: 1 };
    }
    const receiver = new GameSimulation(42);
    expect(receiver.restore(incoming)).toBe(true);
    const restored = receiver.snapshot();
    expect(restored.enemies[0]!.actor).toEqual(enemy.actor);
    expect(restored.enemies[0]!.intent).toEqual(enemy.intent);
    expect(restored.wildernessPopulation).toEqual(incoming.wildernessPopulation);
  });

  it('restores a wilderness boss archive with region bounds while inside a smaller crypt', () => {
    const game = new GameSimulation(44);
    expect(game.startFinitePopulation('large-archive')).toBe(true);
    tick(game, 1);
    expect(game.snapshot().enemies.some(unit => unit.actor.id === 'corrupted_knight')).toBe(true);
    game.command({ type: 'usePortal' });
    tick(game, 180);
    const incoming = game.snapshot();
    expect(incoming.zone).toBe('crypt');
    const boss = incoming.wildernessCombat?.bosses.find(unit => unit.actor.id === 'corrupted_knight');
    expect(boss).toBeDefined();
    Object.assign(boss!.actor, { x: 3000, y: 2000 });
    const receiver = new GameSimulation(42);
    expect(receiver.restore(incoming)).toBe(true);
    expect(receiver.snapshot().wildernessCombat?.bosses.find(unit => unit.actor.id === 'corrupted_knight')?.actor).toEqual(boss!.actor);
  });
});


// WG1d2f: prove the actual Mage cast, hit-frame, tick and restore consumers
// share the same area geometry as movement. Reuse the builder-only fixtures.
function mageFight(seed: number, center: Point, enemies: Point[]) {
  const game = enterCrypt(seed, 'MAGE');
  const before = game.snapshot();
  for (const [index, at] of enemies.entries()) {
    Object.assign(before.enemies[index]!.actor, at);
    before.enemies[index]!.cooldown = 2;
  }
  expect(game.restore({ ...before, player: { ...before.player, ...center } }),
    'Combat fixture must restore before testing the spell').toBe(true);
  game.drainEvents();
  return { game, enemies: game.snapshot().enemies.slice(0, enemies.length) };
}
function frostZone(at: Point) {
  return { id: 'mage-zone-1', ownerId: 'hero', position: { ...at },
    radius: 165, element: 'frost' as const, remaining: 3,
    tickSeconds: 0.75, nextPulseIn: 0.25 };
}

describe('#208 Mage effects use owning area geometry', () => {
  it('resolves deterministic Chain Lightning hits beyond both legacy edges', () => {
    const { game, enemies } = mageFight(1, { x: 3000, y: 2000 }, [
      { x: 3050, y: 2000 }, { x: 3120, y: 2000 }
    ]);
    const before = game.snapshot();
    game.command({ type: 'mageAbility', id: 'chainLightning', targetId: enemies[0]!.actor.id });
    expect(game.snapshot().resource).toBe(before.resource - 30);
    tick(game, 32);
    for (const enemy of enemies) {
      expect(game.snapshot().enemies.find(u => u.actor.id === enemy.actor.id)!.actor.health)
        .toBeLessThan(enemy.actor.health);
    }
  });

  it.each(['meteor', 'blizzard'] as const)(
    'creates and applies %s at a legal large-area target', id => {
      const center = { x: 3000, y: 2000 };
      const { game, enemies } = mageFight(1, center, [{ x: 3040, y: 2000 }]);
      const before = game.snapshot();
      game.command({ type: 'mageAbility', id, position: center });
      expect(game.snapshot().resource).toBe(before.resource - (id === 'meteor' ? 40 : 42));
      expect(game.snapshot().classAction?.mageAbilityId).toBe(id);
      tick(game, 32);
      expect(game.snapshot().mageZones?.[0]?.position).toEqual(center);
      tick(game, 90);
      expect(game.snapshot().enemies.find(u => u.actor.id === enemies[0]!.actor.id)!.actor.health)
        .toBeLessThan(enemies[0]!.actor.health);
      if (id === 'meteor') expect(game.snapshot().mageZones).toEqual([]);
      else expect(game.snapshot().mageZones?.[0]?.remaining).toBeGreaterThan(0);
    });

  it('pulses an existing zone when a valid target is beyond the old boundary', () => {
    const center = { x: 2180, y: 300 };
    const { game, enemies } = mageFight(1, center, [{ x: 2260, y: 300 }]);
    const incoming = { ...game.snapshot(), mageZones: [frostZone(center)] };
    expect(game.restore(incoming)).toBe(true);
    tick(game, 40);
    expect(game.snapshot().mageZones?.[0]?.remaining).toBeGreaterThan(0);
    expect(game.snapshot().enemies.find(u => u.actor.id === enemies[0]!.actor.id)!.actor.health)
      .toBeLessThan(enemies[0]!.actor.health);
  });

  it('restores a legal active zone in the incoming large interior, not the current small one', () => {
    const center = { x: 3000, y: 2000 };
    const incoming = { ...enterCrypt(1, 'MAGE').snapshot(), mageZones: [frostZone(center)] };
    const receiver = enterCrypt(0, 'MAGE');
    expect(receiver.restore(incoming)).toBe(true);
    expect(receiver.snapshot().mageZones).toEqual(incoming.mageZones);
  });

  it.each([{ x: 1810, y: 300 }, { x: 180, y: 1300 }])(
    'rejects a zone outside the incoming smaller interior atomically: %j', at => {
      const incoming = { ...enterCrypt(0, 'MAGE').snapshot(), mageZones: [frostZone(at)] };
      const receiver = enterCrypt(1, 'MAGE');
      const before = receiver.snapshot();
      expect(receiver.restore(incoming)).toBe(false);
      expect(receiver.snapshot()).toEqual(before);
      expect(receiver.drainEvents()).toEqual([]);
    });
});


// WG1d2g: owning-area Rogue cast, hit-frame, trap and restore consumers.
function rogueFight(seed: number, center: Point, enemies: Point[] = [], stealth = 0): GameSimulation {
  const game = enterCrypt(seed, 'ROGUE');
  const before = game.snapshot();
  for (const [index, at] of enemies.entries()) {
    Object.assign(before.enemies[index]!.actor, at);
    before.enemies[index]!.cooldown = 2;
  }
  expect(game.restore({ ...before, player: { ...before.player, ...center }, rogueStealthSeconds: stealth }),
    'Combat fixture must restore before testing the ability').toBe(true);
  game.drainEvents();
  return game;
}
function rogueTrapAt(at: Point) {
  return { id: 'rogue-trap.hero.1', ownerId: 'hero', zone: 'crypt' as const,
    ...at, remaining: 18, radius: 58, damage: 1.25 };
}
describe('#208 Rogue combat uses owning area geometry', () => {
  it.each([
    { id: 'backstab', cost: 24, count: 1 },
    { id: 'multishot', cost: 28, count: 2 },
    { id: 'fanOfKnives', cost: 32, count: 2 }
  ] as const)('casts $id and damages legal targets beyond the legacy edges', ({ id, cost, count }) => {
    const game = rogueFight(1, { x: 3000, y: 2000 }, [{ x: 3050, y: 2000 }, { x: 3120, y: 2000 }]);
    const before = game.snapshot();
    game.command({ type: 'rogueAbility', id, targetId: before.enemies[0]!.actor.id,
      ...(id === 'multishot' ? { position: { x: 3100, y: 2000 } } : {}) });
    expect(game.snapshot().resource).toBe(before.resource - cost);
    expect(game.snapshot().classAction?.rogueAbilityId).toBe(id);
    tick(game, 38);
    for (let i = 0; i < count; i++) {
      expect(game.snapshot().enemies[i]!.actor.health).toBeLessThan(before.enemies[i]!.actor.health);
    }
  });

  it('executes Shadow Step in a larger area with unchanged cost and landing offset', () => {
    const game = rogueFight(1, { x: 3000, y: 2000 }, [{ x: 3050, y: 2000 }]);
    const before = game.snapshot();
    game.command({ type: 'rogueAbility', id: 'shadowStep', targetId: before.enemies[0]!.actor.id });
    expect(game.snapshot().resource).toBe(before.resource - 30);
    tick(game, 38);
    expect(position(game)).toEqual({ x: 3096, y: 2000 });
    expect(game.snapshot().rogueStealthSeconds).toBeGreaterThan(0);
  });

  it('creates a real timed trap at a legal large-area target', () => {
    const game = rogueFight(1, { x: 3000, y: 2000 });
    const before = game.snapshot();
    const at = { x: 3100, y: 2000 };
    game.command({ type: 'rogueAbility', id: 'trap', position: at });
    expect(game.snapshot().resource).toBe(before.resource - 22);
    tick(game, 38);
    expect(game.snapshot().rogueTraps).toHaveLength(1);
    expect(game.snapshot().rogueTraps![0]).toMatchObject({ id: 'rogue-trap.hero.1', ownerId: 'hero', zone: 'crypt', ...at });
    expect(game.snapshot().rogueTraps![0]!.remaining).toBeGreaterThan(0);
    expect(game.snapshot().rogueNextTrapSequence).toBe(2);
  });

  it.each([
    { id: 'multishot', origin: { x: 1760, y: 300 }, target: { x: 1810, y: 300 } },
    { id: 'multishot', origin: { x: 180, y: 1240 }, target: { x: 180, y: 1300 } },
    { id: 'trap', origin: { x: 1760, y: 300 }, target: { x: 1810, y: 300 } },
    { id: 'trap', origin: { x: 180, y: 1240 }, target: { x: 180, y: 1300 } }
  ] as const)('rejects $id outside smaller bounds before payment: $target', ({ id, origin, target }) => {
    const game = rogueFight(0, origin);
    const before = game.snapshot();
    game.command({ type: 'rogueAbility', id, position: target });
    const after = game.snapshot();
    expect(after.resource).toBe(before.resource);
    expect(after.rogueCooldowns).toEqual(before.rogueCooldowns);
    expect(after.classAction).toBeNull();
  });

  it('Multishot hits an eligible enemy beyond the old edge after a legal in-bounds cast', () => {
    const game = rogueFight(1, { x: 2050, y: 300 }, [{ x: 2120, y: 300 }, { x: 2250, y: 300 }]);
    const before = game.snapshot();
    game.command({ type: 'rogueAbility', id: 'multishot', targetId: before.enemies[0]!.actor.id,
      position: { x: 2180, y: 300 } });
    expect(game.snapshot().resource).toBe(before.resource - 28);
    tick(game, 38);
    expect(game.snapshot().enemies[0]!.actor.health).toBeLessThan(before.enemies[0]!.actor.health);
    expect(game.snapshot().enemies[1]!.actor.health).toBeLessThan(before.enemies[1]!.actor.health);
  });

  it('preserves the stealth Backstab damage bonus in the hit frame beyond old edges', () => {
    const game = rogueFight(1, { x: 1000, y: 500 }, [{ x: 1050, y: 500 }], 2);
    const before = game.snapshot();
    game.command({ type: 'rogueAbility', id: 'backstab', targetId: before.enemies[0]!.actor.id });
    const moved = structuredClone(game.snapshot());
    expect(moved.classAction?.rogueAbilityId).toBe('backstab');
    Object.assign(moved.player, { x: 3000, y: 2000 });
    Object.assign(moved.enemies[0]!.actor, { x: 3050, y: 2000 });
    const receiver = enterCrypt(1, 'ROGUE');
    expect(receiver.restore(moved)).toBe(true);
    tick(game, 38);
    tick(receiver, 38);
    const reference = game.snapshot().enemies[0]!.actor.health;
    expect(reference).toBeLessThan(before.enemies[0]!.actor.health);
    expect(receiver.snapshot().enemies[0]!.actor.health).toBe(reference);
  });

  it('triggers an active trap once on an enemy across the legacy edge', () => {
    const game = rogueFight(1, { x: 2100, y: 300 }, [{ x: 2220, y: 300 }]);
    const before = game.snapshot();
    expect(game.restore({ ...before, rogueTraps: [rogueTrapAt({ x: 2180, y: 300 })], rogueNextTrapSequence: 2 })).toBe(true);
    tick(game, 1);
    expect(game.snapshot().enemies[0]!.actor.health).toBeLessThan(before.enemies[0]!.actor.health);
    expect(game.snapshot().rogueTraps).toEqual([]);
    expect(game.snapshot().rogueNextTrapSequence).toBe(2);
  });

  it('restores a legal active trap in the incoming large interior', () => {
    const game = rogueFight(1, { x: 3000, y: 2000 });
    const incoming = { ...game.snapshot(), rogueTraps: [rogueTrapAt({ x: 3100, y: 2000 })], rogueNextTrapSequence: 2 };
    const receiver = enterCrypt(0, 'ROGUE');
    expect(receiver.restore(incoming)).toBe(true);
    expect(receiver.snapshot().rogueTraps).toEqual(incoming.rogueTraps);
    expect(receiver.snapshot().rogueNextTrapSequence).toBe(2);
  });

  it('rejects a trap outside the incoming smaller interior atomically', () => {
    const incoming = { ...enterCrypt(0, 'ROGUE').snapshot(), rogueTraps: [rogueTrapAt({ x: 1810, y: 300 })], rogueNextTrapSequence: 2 };
    const receiver = enterCrypt(1, 'ROGUE');
    const before = receiver.snapshot();
    expect(receiver.restore(incoming)).toBe(false);
    expect(receiver.snapshot()).toEqual(before);
    expect(receiver.drainEvents()).toEqual([]);
  });

  it('preserves the Multishot line-of-sight wall control', () => {
    const game = rogueFight(3, { x: 820, y: 300 }, [{ x: 840, y: 300 }, { x: 960, y: 300 }]);
    const before = game.snapshot();
    game.command({ type: 'rogueAbility', id: 'multishot', targetId: before.enemies[0]!.actor.id,
      position: { x: 960, y: 300 } });
    expect(game.snapshot().resource).toBe(before.resource - 28);
    tick(game, 38);
    expect(game.snapshot().enemies[0]!.actor.health).toBeLessThan(before.enemies[0]!.actor.health);
    expect(game.snapshot().enemies[1]!.actor.health).toBe(before.enemies[1]!.actor.health);
  });
});


// WG1d2h: real public commands and restore; no private writes.
function summonerFight(seed: number, classId: 'NECROMANCER' | 'WARLOCK',
  center: Point, enemies: Point[] = []): GameSimulation {
  const game = enterCrypt(seed, classId);
  const before = game.snapshot();
  for (const [index, at] of enemies.entries()) {
    Object.assign(before.enemies[index]!.actor, at);
    before.enemies[index]!.cooldown = 2;
  }
  expect(game.restore({ ...before, player: { ...before.player, ...center } }),
    'Combat fixture must restore before exercising the skill').toBe(true);
  game.drainEvents();
  return game;
}
function skeletonAt(at: Point) {
  return { id: 'summon.hero.1', ownerId: 'hero', kind: 'skeleton' as const,
    zone: 'crypt' as const, ...at, maxHealth: 74, health: 74, damage: 12,
    range: 66, speed: 138, remaining: 22, attackTimer: 0, targetId: null };
}
function corpseAt(at: Point, enemyId = 'retired-enemy') {
  return { id: 'corpse.' + enemyId, enemyId, zone: 'crypt' as const, ...at, remaining: 20 };
}
function tickUntilSummon(game: GameSimulation): void {
  for (let i = 0; i < 50 && !game.snapshot().summons?.length; i++) tick(game, 1);
}

describe('#208 Necromancer and Warlock effects use owning area geometry', () => {
  it.each([
    { id: 'bloodDrain', cost: 19, damage: true, statuses: [] },
    { id: 'curse', cost: 20, damage: false, statuses: ['cursed', 'vulnerable'] },
    { id: 'deathNova', cost: 32, damage: true, statuses: ['poisoned'] }
  ] as const)('casts Necromancer $id beyond both legacy edges', ({ id, cost, damage, statuses }) => {
    const game = summonerFight(1, 'NECROMANCER', { x: 3000, y: 2000 }, [{ x: 3050, y: 2000 }]);
    const before = game.snapshot(), targetId = before.enemies[0]!.actor.id;
    game.command({ type: 'necroAbility', id, targetId });
    expect(game.snapshot().resource).toBe(before.resource - cost);
    tick(game, 48);
    const after = game.snapshot();
    if (damage) expect(after.enemies[0]!.actor.health).toBeLessThan(before.enemies[0]!.actor.health);
    for (const status of statuses) expect(after.statusEffects?.enemies[targetId]?.some(e => e.id === status)).toBe(true);
  });

  it.each([
    { id: 'shadowBolt', cost: 14, damage: true, statuses: [] },
    { id: 'corruption', cost: 20, damage: false, statuses: ['cursed', 'poisoned'] },
    { id: 'fear', cost: 24, damage: false, statuses: ['stunned', 'silenced'] },
    { id: 'hellfire', cost: 32, damage: true, statuses: ['burning'] }
  ] as const)('casts Warlock $id beyond both legacy edges', ({ id, cost, damage, statuses }) => {
    const game = summonerFight(1, 'WARLOCK', { x: 3000, y: 2000 }, [{ x: 3050, y: 2000 }]);
    const before = game.snapshot(), targetId = before.enemies[0]!.actor.id;
    game.command({ type: 'warlockAbility', id, targetId });
    expect(game.snapshot().resource).toBe(before.resource - cost);
    tick(game, 48);
    const after = game.snapshot();
    if (damage) expect(after.enemies[0]!.actor.health).toBeLessThan(before.enemies[0]!.actor.health);
    for (const status of statuses) expect(after.statusEffects?.enemies[targetId]?.some(e => e.id === status)).toBe(true);
  });

  it.each([
    { classId: 'NECROMANCER', kind: 'skeleton', cost: 20 },
    { classId: 'NECROMANCER', kind: 'golem', cost: 37 },
    { classId: 'WARLOCK', kind: 'demon', cost: 28 }
  ] as const)('creates the owned $kind in a legal large interior', ({ classId, kind, cost }) => {
    const game = summonerFight(1, classId, { x: 3000, y: 2000 });
    const before = game.snapshot();
    if (kind === 'skeleton') game.command({ type: 'cast', slot: 'slot1' });
    else if (kind === 'golem') game.command({ type: 'necroAbility', id: 'summonGolem' });
    else game.command({ type: 'warlockAbility', id: 'demonSummoning' });
    expect(game.snapshot().resource).toBe(before.resource - cost);
    expect(game.snapshot().summons).toEqual([]);
    tickUntilSummon(game);
    const after = game.snapshot();
    expect(after.summons).toHaveLength(1);
    expect(after.summons![0]).toMatchObject({ id: 'summon.hero.1', ownerId: 'hero', kind, zone: 'crypt', x: 2942, y: 2000 });
    expect(after.nextSummonSequence).toBe(2);
    tick(game, 1);
    expect(game.snapshot().summons).toHaveLength(1);
  });

  it.each([
    { origin: { x: 1750, y: 500 }, sequence: 3, landing: { x: 1706, y: 544 } },
    { origin: { x: 200, y: 1240 }, sequence: 8, landing: { x: 142, y: 1240 } }
  ])('skips out-of-area spawn offsets at a smaller boundary: $origin', ({ origin, sequence, landing }) => {
    const game = summonerFight(0, 'NECROMANCER', origin);
    const before = { ...game.snapshot(), nextSummonSequence: sequence };
    expect(game.restore(before)).toBe(true);
    game.command({ type: 'cast', slot: 'slot1' });
    expect(game.snapshot().resource).toBe(before.resource - 20);
    tickUntilSummon(game);
    expect(game.snapshot().summons).toHaveLength(1);
    expect(game.snapshot().summons![0]).toMatchObject({ id: 'summon.hero.' + sequence, ...landing });
    expect(game.snapshot().nextSummonSequence).toBe(sequence + 1);
  });

  it('keeps a summon alive and pursuing an enemy across the legacy edge', () => {
    const game = summonerFight(1, 'NECROMANCER', { x: 2130, y: 300 }, [{ x: 2320, y: 300 }]);
    const before = game.snapshot(), enemyId = before.enemies[0]!.actor.id;
    expect(game.restore({ ...before, summons: [skeletonAt({ x: 2180, y: 300 })], nextSummonSequence: 2 })).toBe(true);
    tick(game, 90);
    const after = game.snapshot();
    expect(after.summons).toHaveLength(1);
    expect(after.summons![0]!.x).toBeGreaterThan(2200);
    expect(after.summons![0]!.targetId).toBe(enemyId);
    expect(after.enemies[0]!.actor.health).toBeLessThan(before.enemies[0]!.actor.health);
    expect(after.summons![0]!.remaining).toBeLessThan(22);
  });

  it('creates a corpse from a real large-area defeat and consumes it on the explosion hit frame', () => {
    const center = { x: 3000, y: 2000 };
    const game = summonerFight(1, 'NECROMANCER', center, [center, { x: 3050, y: 2000 }]);
    const before = game.snapshot(), enemyId = before.enemies[0]!.actor.id;
    before.enemies[0]!.actor.health = 1;
    expect(game.restore(before)).toBe(true);
    game.command({ type: 'cast', slot: 'rmb', targetId: enemyId });
    tick(game, 45);
    const killed = game.snapshot();
    expect(killed.enemies[0]!.actor.alive).toBe(false);
    expect(killed.corpses).toHaveLength(1);
    expect(killed.corpses![0]).toMatchObject({ id: 'corpse.' + enemyId, enemyId, zone: 'crypt', ...center });
    expect(killed.corpses![0]!.remaining).toBeLessThan(20);
    game.command({ type: 'necroAbility', id: 'corpseExplosion', position: center });
    expect(game.snapshot().resource).toBe(killed.resource - 22);
    tick(game, 38);
    const exploded = game.snapshot();
    expect(exploded.corpses?.some(c => c.enemyId === enemyId)).toBe(false);
    expect(exploded.enemies[1]!.actor.health).toBeLessThan(killed.enemies[1]!.actor.health);
  });

  it.each([
    { origin: { x: 1740, y: 300 }, body: { x: 1770, y: 300 }, target: { x: 1810, y: 300 } },
    { origin: { x: 180, y: 1220 }, body: { x: 180, y: 1250 }, target: { x: 180, y: 1300 } }
  ])('rejects a ground aim outside smaller bounds before consuming Essence: $target', ({ origin, body, target }) => {
    const game = summonerFight(0, 'NECROMANCER', origin);
    const incoming = { ...game.snapshot(), corpses: [corpseAt(body)] };
    expect(game.restore(incoming)).toBe(true);
    const before = game.snapshot();
    game.command({ type: 'necroAbility', id: 'corpseExplosion', position: target });
    const after = game.snapshot();
    expect(after.resource).toBe(before.resource);
    expect(after.necroCooldowns).toEqual(before.necroCooldowns);
    expect(after.classAction).toBeNull();
    expect(after.corpses).toEqual(before.corpses);
  });

  it('restores a large-area summon from a smaller receiving interior and keeps its timer', () => {
    const center = { x: 3000, y: 2000 };
    const game = summonerFight(1, 'NECROMANCER', center);
    const incoming = { ...game.snapshot(), summons: [skeletonAt({ x: 2942, y: 2000 })], nextSummonSequence: 2 };
    const receiver = enterCrypt(0, 'NECROMANCER');
    expect(receiver.restore(incoming)).toBe(true);
    expect(receiver.snapshot().summons).toEqual(incoming.summons);
    tick(receiver, 1);
    expect(receiver.snapshot().summons).toHaveLength(1);
    expect(receiver.snapshot().summons![0]!.remaining).toBeLessThan(22);
    expect(receiver.snapshot().nextSummonSequence).toBe(2);
  });

  it('restores a large-area corpse and automatically selects and consumes it', () => {
    const center = { x: 3000, y: 2000 };
    const game = summonerFight(1, 'NECROMANCER', center, [{ x: 3050, y: 2000 }]);
    const incoming = { ...game.snapshot(), corpses: [corpseAt(center)] };
    const receiver = enterCrypt(0, 'NECROMANCER');
    expect(receiver.restore(incoming)).toBe(true);
    expect(receiver.snapshot().corpses).toEqual(incoming.corpses);
    tick(receiver, 1);
    expect(receiver.snapshot().corpses).toHaveLength(1);
    expect(receiver.snapshot().corpses![0]!.remaining).toBeLessThan(20);
    const before = receiver.snapshot();
    receiver.command({ type: 'necroAbility', id: 'corpseExplosion' });
    expect(receiver.snapshot().resource).toBe(before.resource - 22);
    tick(receiver, 38);
    expect(receiver.snapshot().corpses).toEqual([]);
    expect(receiver.snapshot().enemies[0]!.actor.health).toBeLessThan(before.enemies[0]!.actor.health);
  });

  it.each([
    { kind: 'summon', at: { x: 1810, y: 300 } },
    { kind: 'corpse', at: { x: 180, y: 1300 } }
  ] as const)('rejects an outside-$kind snapshot atomically', ({ kind, at }) => {
    const incoming = { ...enterCrypt(0, 'NECROMANCER').snapshot(),
      ...(kind === 'summon' ? { summons: [skeletonAt(at)], nextSummonSequence: 2 } : { corpses: [corpseAt(at)] }) };
    const receiver = enterCrypt(1, 'NECROMANCER');
    const before = receiver.snapshot();
    expect(receiver.restore(incoming)).toBe(false);
    expect(receiver.snapshot()).toEqual(before);
    expect(receiver.drainEvents()).toEqual([]);
  });

  it('preserves the summon line-of-sight wall control', () => {
    const game = summonerFight(3, 'NECROMANCER', { x: 810, y: 300 }, [{ x: 970, y: 300 }]);
    const before = game.snapshot();
    expect(game.restore({ ...before, summons: [skeletonAt({ x: 840, y: 300 })], nextSummonSequence: 2 })).toBe(true);
    tick(game, 30);
    const after = game.snapshot();
    expect(after.summons).toHaveLength(1);
    expect(after.summons![0]).toMatchObject({ x: 840, y: 300, targetId: null });
    expect(after.enemies[0]!.actor.health).toBe(before.enemies[0]!.actor.health);
  });
});
