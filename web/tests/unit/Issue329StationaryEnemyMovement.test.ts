// GPL-3.0-only — #329: test repeated authoritative movement, not just sprite facing.
import { describe, expect, it } from 'vitest';
import { planEnemyBehavior, type EnemyBehaviorActor, type EnemyBehaviorContext } from '../../src/game/enemies/behaviorPlanner';
import { moveToward } from '../../src/game/entities/playerMovement';
import { createZoneNavigation, ACTOR_RADIUS } from '../../src/game/world/navigation';
import { GameSimulation } from '../../src/game/core/GameSimulation';
import { buildWilderness } from '../../src/game/world/wildernessRuntime';
import { planWildernessPopulation } from '../../src/game/world/wildernessPopulation';
import type { EnemyUnit } from '../../src/game/enemies/enemies';
import type { Point } from '../../src/game/core/types';

const dt = 1 / 60;
const distance = (a: Readonly<Point>, b: Readonly<Point>) => Math.hypot(a.x - b.x, a.y - b.y);
const origin = { x: 400, y: 400 };
const patrol = { x: 436, y: 374 };
const actor = (id: string, p: Readonly<Point>): EnemyBehaviorActor =>
  ({ id, ...p, health: 100, maxHealth: 100, alive: true });
function context(overrides: Partial<EnemyBehaviorContext> = {}): EnemyBehaviorContext {
  return {
    actor: actor('mob', origin), origin, target: null, patrolTarget: patrol,
    config: { archetypeId: 'meleeAggressor', aggroRange: 220,
      attackRange: 70, preferredDistance: 40, leashRange: 300 },
    navigation: { targetReachable: true, originReachable: true,
      patrolReachable: true, retreatReachable: true, repositionReachable: true },
    attackCooldown: 0, abilityCooldown: 0, lineOfSight: true,
    ...overrides
  };
}
const navigation = createZoneNavigation({ width: 2200, height: 1400 });

describe('#329 stationary enemy movement', () => {
  it.each(['no target', 'lost aggro'])('completes one valid guard move and settles: %s', reason => {
    const unit = { ...actor('mob', origin) };
    const target = reason === 'lost aggro' ? actor('hero', { x: 950, y: 400 }) : null;
    const actions: string[] = [];
    let last = { x: unit.x, y: unit.y };
    for (let tick = 0; tick < 120; tick++) {
      const decision = planEnemyBehavior(context({ actor: unit, target }));
      actions.push(decision.action);
      if ('destination' in decision) {
        moveToward(unit, decision.destination, 100, dt, 0, [], false, navigation);
      }
      if (tick >= 90) expect({ x: unit.x, y: unit.y }).toEqual(last);
      last = { x: unit.x, y: unit.y };
    }
    expect(actions).toContain('patrol');
    expect(actions).not.toContain('return');
    expect(actions.slice(-30)).toEqual(Array(30).fill('idle'));
    expect(distance(unit, patrol)).toBeLessThanOrEqual(1);
  });

  it('does not send an idle actor toward a guard post outside its leash', () => {
    const base = context();
    expect(planEnemyBehavior(context({
      config: { ...base.config, leashRange: 80 },
      patrolTarget: { x: 520, y: 400 }
    }))).toEqual({ action: 'idle' });
  });

  it('preserves blocked-post fallback, mandatory leash return and normal combat', () => {
    const base = context();
    const displaced = actor('mob', { x: 460, y: 400 });
    expect(planEnemyBehavior(context({
      actor: displaced, navigation: { ...base.navigation, patrolReachable: false }
    }))).toEqual({ action: 'return', destination: origin });
    expect(planEnemyBehavior(context({
      navigation: { ...base.navigation, patrolReachable: false }
    }))).toEqual({ action: 'idle' });
    expect(planEnemyBehavior(context({
      actor: actor('mob', { x: 750, y: 400 }), target: actor('hero', { x: 755, y: 400 })
    }))).toEqual({ action: 'return', destination: origin });
    expect(planEnemyBehavior(context({
      target: actor('hero', { x: 550, y: 400 })
    }))).toEqual({ action: 'chase', destination: { x: 550, y: 400 } });
    expect(planEnemyBehavior(context({
      target: actor('hero', { x: 450, y: 400 })
    }))).toEqual({ action: 'attack', targetId: 'hero' });
  });
});

describe('#329 actual finite wilderness simulation', () => {
  it('keeps reserved home positions stable while the hero is in camp and after streaming', () => {
    const seed = 42;
    const sim = new GameSimulation(seed);
    expect(sim.startFinitePopulation('stable-home')).toBe(true);
    const world = buildWilderness(seed);
    const nav = createZoneNavigation(world.terrain, world.layout.obstacles);
    const initial = sim.snapshot(false);
    const camp = { x: initial.player.x, y: initial.player.y };
    expect(distance(camp, world.layout.camp)).toBeLessThanOrEqual(1);
    // Choose a real, distant canonical group which would previously take a
    // legal artificial patrol step. Exclude elites and every group retained
    // by the 680-unit simulation hysteresis at the camp.
    const candidates = planWildernessPopulation(world).groups
      .filter(group => group.members.every(m => distance(m.spawn, camp) > 760))
      .flatMap(group => group.members.map((member, index) => ({
        member, group,
        oldPost: { x: member.spawn.x + (index % 2 === 0 ? 36 : -36),
          y: member.spawn.y + (index === 1 ? 26 : -26) }
      })))
      .filter(({ member, oldPost }) =>
        initial.enemies.some(u => u.actor.id === member.id && !u.elite)
        && nav.movementSegmentClear(member.spawn, oldPost, world.layout.obstacles, ACTOR_RADIUS));
    expect(candidates.length).toBeGreaterThan(0);
    const { member } = candidates[0]!;
    const runtime = sim as unknown as { activeCombatUnits(): EnemyUnit[] };
    const near = (p: Readonly<Point>) => sim.setPopulationCamera({
      visible: { minX: p.x - 20, minY: p.y - 20, maxX: p.x + 20, maxY: p.y + 20 },
      halfX: 20, halfY: 20
    });
    const read = () => sim.snapshot(false).enemies.find(u => u.actor.id === member.id)!;
    const before = read();
    const positions: Point[] = [];
    const sample = (ticks: number) => {
      for (let i = 0; i < ticks; i++) {
        sim.advance(1000 * dt);
        const unit = read();
        positions.push({ x: unit.actor.x, y: unit.actor.y });
        expect(unit.actor.alive).toBe(true);
        expect(unit.actor.health).toBe(before.actor.health);
        expect(unit.intent).toBeNull();
      }
    };
    near(member.spawn);
    expect(runtime.activeCombatUnits().some(u => u.actor.id === member.id)).toBe(true);
    sample(24);
    near(camp);
    expect(runtime.activeCombatUnits().some(u => u.actor.id === member.id)).toBe(false);
    sample(12);
    near(member.spawn);
    expect(runtime.activeCombatUnits().some(u => u.actor.id === member.id)).toBe(true);
    sample(24);
    expect(positions).toEqual(Array(60).fill(member.spawn));
    expect(sim.snapshot(false).enemies.map(u => u.actor.id))
      .toEqual(initial.enemies.map(u => u.actor.id));
  });
});
