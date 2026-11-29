// MIT - #208 WG1d2b: population geometry belongs to its dungeon instance.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Point } from '../../src/game/core/types';
import { ENEMY_DEFINITIONS } from '../../src/game/enemies/enemies';
import { optionalDungeonBossAction } from '../../src/game/enemies/optionalDungeonEncounters';
import * as interiors from '../../src/game/world/actIDungeonEntrances';
import { ActIDungeonPopulation, planDungeonPopulation } from '../../src/game/world/dungeonPopulation';
import type { Obstacle } from '../../src/game/world/navigation';
import type { ProceduralDungeonResult } from '../../src/game/world/proceduralDungeon';

type OptionalId = 'mine' | 'cave';
const originalInterior = interiors.buildActIDungeonInterior;

// The current generator explicitly supports legacy dimensions only. Substitute
// that boundary, not navigation or validation. Preserve the complete metadata
// and supply hand-checked open geometry consumed by the population planner.
// These are consumer fixtures, not acceptance fixtures for a new generator.
function geometry(id: OptionalId, width = 800, height = 600,
  offset: Point = { x: 0, y: 0 }, obstacles: readonly Obstacle[] = []): ProceduralDungeonResult {
  const base = originalInterior(42, id);
  const point = (x: number, y: number): Point => ({ x: x + offset.x, y: y + offset.y });
  return { ...base, width, height, obstacles,
    playerSpawn: point(120, 120), exitPosition: point(120, 120),
    encounterSpawns: base.encounterSpawns.map(s => ({ ...s,
      position: point(s.kind === 'combat' ? 280 : 440, 200) })),
    rooms: base.rooms.map(r => r.type === 'event' ? { ...r, center: point(600, 200) } : r),
    bossSpawn: point(680, 440), bossGuardSpawns: [point(600, 400), point(740, 400)] };
}
function useGeometry(mine: ProceduralDungeonResult, cave = geometry('cave')): void {
  vi.spyOn(interiors, 'buildActIDungeonInterior').mockImplementation((seed, id) =>
    seed === 42 && id !== 'crypt' ? (id === 'mine' ? mine : cave) : originalInterior(seed, id));
}
afterEach(() => vi.restoreAllMocks());

describe('#208 dungeon population local bounds', () => {
  it.each(['mine', 'cave'] as const)('plans the complete %s roster beyond legacy bounds', id => {
    useGeometry(geometry('mine', 6600, 4200, { x: 4000, y: 2500 }),
      geometry('cave', 6600, 4200, { x: 4000, y: 2500 }));
    const plan = planDungeonPopulation(42, id, 3);
    expect([...plan.guards, ...plan.bossGroup].map(u => [u.actor.x, u.actor.y])).toEqual([
      [4280, 2700], [4440, 2700], [4600, 2700],
      [4680, 2940], [4600, 2900], [4740, 2900]
    ]);
    expect(new Set([...plan.guards, ...plan.bossGroup].map(u => u.actor.id)).size).toBe(6);
  });

  it.each([{ x: 900, y: 400 }, { x: 740, y: 650 }, { x: 783, y: 400 }])(
    'rejects a spawn outside the local actor-clearance boundary: %j', position => {
      const mine = geometry('mine');
      useGeometry({ ...mine, bossGuardSpawns: [mine.bossGuardSpawns[0]!, position] });
      expect(() => planDungeonPopulation(42, 'mine', 1)).toThrow('Unsafe dungeon population');
    });

  it('does not route outside a small dungeon around a full-height barrier', () => {
    useGeometry(geometry('mine', 800, 600, { x: 0, y: 0 }, [
      { id: 'barrier', x: 200, y: 0, width: 40, height: 600 }
    ]));
    expect(() => planDungeonPopulation(42, 'mine', 1)).toThrow('Unsafe dungeon population');
  });

  it.each([{ x: 900, y: 200 }, { x: 280, y: 650 }, { x: 783, y: 200 }])(
    'rejects an out-of-bounds restore atomically: %j', position => {
      useGeometry(geometry('mine'));
      const session = new ActIDungeonPopulation(42, 3);
      const live = session.units('mine'), before = session.snapshot('mine');
      const raw = session.snapshot('mine');
      raw[0]!.actor.health -= 5;
      Object.assign(raw[raw.length - 1]!.actor, position);
      expect(session.restore('mine', raw)).toBe(false);
      expect(session.snapshot('mine')).toEqual(before);
      expect(session.units('mine')[0]).toBe(live[0]);
    });

  it.each([{ x: 801, y: 200 }, { x: 280, y: 601 }])(
    'rejects a locked attack target outside the local dungeon: %j', target => {
      useGeometry(geometry('mine'));
      const session = new ActIDungeonPopulation(42, 3);
      const before = session.snapshot('mine'), raw = session.snapshot('mine');
      const u = raw[0]!;
      u.intent = { ...target, pattern: ENEMY_DEFINITIONS[u.actor.type].attack,
        radius: 50, remaining: 0.5, total: 1 };
      expect(session.restore('mine', raw)).toBe(false);
      expect(session.snapshot('mine')).toEqual(before);
    });

  it.each(['mine', 'cave'] as const)('restores %s wounds, deaths and a legal boss windup in large local geometry', id => {
    useGeometry(geometry('mine', 6600, 4200, { x: 4000, y: 2500 }),
      geometry('cave', 6600, 4200, { x: 4000, y: 2500 }));
    const session = new ActIDungeonPopulation(42, 3);
    const live = session.units(id), other = session.snapshot('crypt');
    const raw = session.snapshot(id);
    raw[0]!.actor.health = 0; raw[0]!.actor.alive = false;
    raw[1]!.actor.health -= 7; raw[1]!.cooldown = 2;
    const boss = raw[3]!, action = optionalDungeonBossAction(id, 1, boss.actor.id)!;
    boss.intent = { x: boss.actor.x - 100, y: boss.actor.y, pattern: action.attack,
      radius: action.areaRadius!, remaining: 0.4, total: action.windup, abilityId: action.id };
    boss.abilityCooldowns = { [action.id]: 2 };
    const expected = structuredClone(raw);
    expect(session.restore(id, raw)).toBe(true);
    expect(session.snapshot(id)).toEqual(expected);
    for (const [i, unit] of session.units(id).entries()) expect(unit).toBe(live[i]);
    expect(session.snapshot('crypt')).toEqual(other);
    raw[1]!.actor.health = 0;
    expect(session.snapshot(id)).toEqual(expected);
  });

  it('retains the original bounds when source geometry changes and sessions interleave', () => {
    const mine = geometry('mine');
    useGeometry(mine);
    const small = new ActIDungeonPopulation(42, 3);
    const before = small.snapshot('mine');
    Object.assign(mine, { width: 6600, height: 4200 });
    const large = new ActIDungeonPopulation(42, 3);
    const raw = large.snapshot('mine');
    raw[0]!.actor.x = 900;
    expect(large.restore('mine', raw)).toBe(true);
    expect(small.restore('mine', raw)).toBe(false);
    expect(small.snapshot('mine')).toEqual(before);
    expect(large.restore('mine', raw)).toBe(true);
  });

  it('rejects a cave charge through a wall even with a free locked destination', () => {
    useGeometry(geometry('mine'), geometry('cave', 800, 600, { x: 0, y: 0 }, [
      { id: 'charge-wall', x: 600, y: 420, width: 20, height: 60 }
    ]));
    const session = new ActIDungeonPopulation(42, 3);
    const before = session.snapshot('cave'), raw = session.snapshot('cave');
    const boss = raw[3]!, action = optionalDungeonBossAction('cave', 1, boss.actor.id)!;
    boss.intent = { x: 520, y: 440, pattern: action.attack, radius: action.areaRadius!,
      remaining: 0.4, total: action.windup, abilityId: action.id };
    expect(session.restore('cave', raw)).toBe(false);
    expect(session.snapshot('cave')).toEqual(before);
  });

  it('retains legacy generated rosters and their independent restore identities', () => {
    const session = new ActIDungeonPopulation(42, 3);
    for (const id of interiors.ACT_I_DUNGEON_IDS) {
      const live = session.units(id), snapshot = session.snapshot(id);
      expect(snapshot).toHaveLength(6);
      expect(session.restore(id, snapshot)).toBe(true);
      expect(session.units(id)[0]).toBe(live[0]);
      expect(session.snapshot(id)).toEqual(snapshot);
    }
  });
});
