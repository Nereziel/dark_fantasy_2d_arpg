// MIT - #208 WG1d2i: optional dungeon runtime uses the owning area.
// Substitute the generator boundary only, not movement or combat. The
// handcrafted interiors are consumer fixtures, not generator acceptance.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GameSimulation } from '../../src/game/core/GameSimulation';
import type { GameSnapshot, Point } from '../../src/game/core/types';
import type { Obstacle } from '../../src/game/world/navigation';
import { planOptionalDungeonEntry } from '../../src/game/world/optionalDungeonVisit';
import { buildWilderness } from '../../src/game/world/wildernessRuntime';
import { planActIDungeonEntrances } from '../../src/game/world/actIDungeonEntrances';

// Both variants exercise the same canonical exterior and synthetic cave.
// A test-controlled wall, not a second wilderness seed, selects the blocked
// geometry. This avoids unrelated cold region generation in the charge test.
const caveFixture = vi.hoisted(() => ({ blocked: false }));
beforeEach(() => { caveFixture.blocked = false; });

vi.mock('../../src/game/world/actIDungeonEntrances', async importOriginal => {
  const actual = await importOriginal<typeof import('../../src/game/world/actIDungeonEntrances')>();
  return {
    ...actual,
    buildActIDungeonInterior(...args: Parameters<typeof actual.buildActIDungeonInterior>) {
      const [seed, id] = args;
      const base = actual.buildActIDungeonInterior(...args);
      if (id !== 'cave' || seed !== 42) return base;
      const width = 6600, height = 4200;
      const obstacles = caveFixture.blocked
        ? [{ id: 'fixture-charge-wall', x: 4660, y: 2880, width: 40, height: 120 }] : [];
      const tiles = Array.from({ length: width / 40 * height / 40 }, (_, i) => {
        const x = i % (width / 40) * 40, y = Math.floor(i / (width / 40)) * 40;
        return { id: 'fixture/' + i, x, y,
          kind: obstacles.some(w => x >= w.x && x < w.x + w.width
            && y >= w.y && y < w.y + w.height) ? 'wall' as const : 'floor' as const };
      });
      return { ...base, width, height, obstacles, tiles,
        playerSpawn: { x: 4120, y: 2620 }, exitPosition: { x: 4120, y: 2620 },
        encounterSpawns: base.encounterSpawns.map(s => ({ ...s,
          position: { x: s.kind === 'combat' ? 4280 : 4440, y: 2700 } })),
        rooms: base.rooms.map(r => r.type === 'event'
          ? { ...r, center: { x: 4600, y: 2700 } } : r),
        bossSpawn: { x: 4800, y: 2940 },
        bossGuardSpawns: [{ x: 4600, y: 2800 }, { x: 4740, y: 2800 }],
        validation: { valid: false, errors: ['Consumer fixture, not generator acceptance'], checkedPaths: 0 }
      };
    }
  };
});
function tick(game: GameSimulation, count: number): void {
  for (let i = 0; i < count; i++) game.advance(1000 / 60);
}
function enter(seed: number, finite: boolean, blocked = false) {
  caveFixture.blocked = blocked;
  const game = new GameSimulation(seed);
  game.command({ type: 'reset', classId: 'WARRIOR', seed });
  if (finite) expect(game.startFinitePopulation('fixture')).toBe(true);
  const entry = planActIDungeonEntrances(buildWilderness(seed)).find(e => e.id === 'cave')!;
  expect(entry).toBeDefined();
  const outside = game.snapshot();
  expect(game.restore({ ...outside, player: { ...outside.player, ...entry.position } })).toBe(true);
  game.command({ type: 'usePortal', dungeonId: 'cave' });
  expect(game.snapshot().dungeonId).toBe('cave');
  game.drainEvents();
  return { game, entry };
}
function mirrorArchive(state: GameSnapshot): GameSnapshot {
  const archive = state.dungeonPopulation;
  return archive ? { ...state, dungeonPopulation: { ...archive,
    cave: { ...archive.cave, enemies: structuredClone(state.enemies) } } } : state;
}
function bossOf(state: GameSnapshot) {
  return state.enemies.find(u => u.actor.id === 'corruptedBoar-4')!;
}
function stageBoss(seed: number, finite: boolean, blocked = false) {
  const { game } = enter(seed, finite, blocked);
  if (!finite) {
    const guards = game.snapshot();
    for (const unit of guards.enemies) {
      unit.actor.health = 0; unit.actor.alive = false; unit.intent = null;
    }
    expect(game.restore(guards)).toBe(true);
    tick(game, 240);
  }
  const stage = game.snapshot();
  expect(stage.dungeonStage).toBe(1);
  for (const unit of stage.enemies) {
    unit.intent = null;
    unit.cooldown = unit.actor.id === 'corruptedBoar-4' ? 0 : 2;
    unit.abilityCooldowns = {};
  }
  Object.assign(bossOf(stage).actor, { x: 4800, y: 2940 });
  Object.assign(stage.player, { x: 4620, y: 2940 });
  expect(game.restore(mirrorArchive(stage))).toBe(true);
  game.drainEvents();
  return game;
}
function lockedCharge(state: GameSnapshot): GameSnapshot {
  const boss = bossOf(state);
  boss.intent = { x: 4620, y: 2940, pattern: 'leap', radius: 70,
    remaining: 0.01, total: 1.2, abilityId: 'deepBoarCharge' };
  boss.abilityCooldowns = { deepBoarCharge: 4 };
  return mirrorArchive(state);
}
describe('#208 optional dungeon runtime area geometry', () => {
  it.each([false, true])('starts a clear charge beyond legacy bounds (finite=%s)', finite => {
    const game = stageBoss(42, finite);
    tick(game, 1);
    expect(bossOf(game.snapshot()).intent).toMatchObject({
      abilityId: 'deepBoarCharge', pattern: 'leap', x: 4620, y: 2940, total: 1.2
    });
  });
  it.each([false, true])('restores and resolves a clear locked charge (finite=%s)', finite => {
    const game = stageBoss(42, finite), before = game.snapshot();
    expect(game.restore(lockedCharge(structuredClone(before)))).toBe(true);
    game.drainEvents();
    tick(game, 1);
    const after = game.snapshot();
    expect(bossOf(after).actor).toMatchObject({ x: 4620, y: 2940 });
    expect(game.drainEvents()).toContainEqual({ type: 'enemyAttack', enemyId: 'corruptedBoar-4', hit: true });
    expect(after.player.health).toBeLessThan(before.player.health);
  });
  it.each([false, true])('rejects a charge through the wall atomically (finite=%s)', finite => {
    const game = stageBoss(42, finite, true);
    const before = game.snapshot();
    tick(game, 1);
    expect(bossOf(game.snapshot()).intent?.abilityId).not.toBe('deepBoarCharge');
    expect(game.restore(before)).toBe(true);
    game.drainEvents();
    const stable = game.snapshot();
    expect(game.restore(lockedCharge(structuredClone(stable)))).toBe(false);
    expect(game.snapshot()).toEqual(stable);
    expect(game.drainEvents()).toEqual([]);
  });
  it.each([false, true])('exits the large cave at the authored exterior anchor (finite=%s)', finite => {
    const { game, entry } = enter(42, finite);
    const inside = game.snapshot();
    expect(inside.player).toMatchObject({ x: 4120, y: 2620 });
    game.command({ type: 'usePortal' });
    const outside = game.snapshot();
    expect(outside.zone).toBe('wilderness');
    expect(outside.dungeonId).toBeUndefined();
    expect(outside.player).toMatchObject(entry.returnPosition);
    expect(outside.worldSeed).toBe(inside.worldSeed);
    expect(outside.questLedger).toEqual(inside.questLedger);
  });
});

describe('#208 optional dungeon entry uses the owning exterior', () => {
  // Consumer-only world fixture: keep real feature identities and move the
  // authored cave anchor, not the entrance resolver or reach validation.
  function worldAt(width: number, height: number, position: Point, obstacles: Obstacle[] = []) {
    const base = buildWilderness(42);
    const layout = { ...base.layout, obstacles };
    return { ...base, layout, terrain: { ...base.terrain, width, height, layout },
      features: base.features.map(f => f.id === 'wild.poi.3' ? { ...f, position } : f) };
  }
  it('accepts a reachable authored cave entry beyond both legacy edges', () => {
    const at = { x: 3000, y: 2000 }, world = worldAt(6600, 4200, at);
    expect(planActIDungeonEntrances(world).find(e => e.id === 'cave')?.position).toEqual(at);
    const visit = planOptionalDungeonEntry(world, 'cave', { x: 2940, y: 2000, alive: true });
    expect(visit?.identity).toEqual({ worldSeed: 42, dungeonId: 'cave' });
    expect(visit?.returnPosition).toEqual(at);
    expect(visit?.layout.camp).toEqual({ x: 4120, y: 2620 });
  });
  it('rejects a near actor outside the owning smaller exterior', () => {
    const at = { x: 1760, y: 300 }, world = worldAt(1800, 1280, at);
    expect(planActIDungeonEntrances(world).find(e => e.id === 'cave')?.position).toEqual(at);
    expect(planOptionalDungeonEntry(world, 'cave', { x: 1810, y: 300, alive: true })).toBeNull();
  });
  it('preserves the wall-separated entry rejection in a large exterior', () => {
    const at = { x: 3000, y: 2000 }, world = worldAt(6600, 4200, at, [
      { id: 'entry-wall', x: 2965, y: 1980, width: 10, height: 40 }
    ]);
    expect(planActIDungeonEntrances(world).find(e => e.id === 'cave')?.position).toEqual(at);
    expect(planOptionalDungeonEntry(world, 'cave', { x: 2940, y: 2000, alive: true })).toBeNull();
  });
});
