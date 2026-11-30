// #332 — diagnostic fixture, not a replacement for the random-seed natural gate.
import { describe, expect, it } from 'vitest';
import { GameSimulation } from '../../src/game/core/GameSimulation';
import { buildWilderness } from '../../src/game/world/wildernessRuntime';
import { createZoneNavigation } from '../../src/game/world/navigation';
import {
  GRAVEYARD_SURVEY_WAYPOINTS as waypoints, GRAVEYARD_SAMPLE_MS as SAMPLE,
  GRAVEYARD_OBSERVATION_MS as OBSERVE, GRAVEYARD_CAST_MS as CAST,
  surveyDistance as distance, startGraveyardSurvey, recordGraveyardStep, graveyardDefense
} from '../support/graveyardSurvey';

describe('#332 graveyard exploration progress', () => {
  it('moves on from the actual blocked survey point on seed 1241152643', () => {
    const world = buildWilderness(1241152643);
    const nav = createZoneNavigation(world.terrain, world.layout.obstacles);
    const from = waypoints[1], goal = waypoints[2];
    expect(nav.canOccupy(goal)).toBe(false);
    const resolved = nav.resolveReachableDestination(from, goal);
    expect(resolved).toEqual({ x: 1820, y: 340 });
    expect(distance(resolved!, goal)).toBe(60);
    let cursor = recordGraveyardStep(startGraveyardSurvey(2), from, resolved!, true);
    expect(cursor.index).toBe(2);
    cursor = recordGraveyardStep(cursor, resolved!, resolved!, true);
    expect(cursor.stalled).toBe(1);
    cursor = recordGraveyardStep(cursor, resolved!, resolved!, true);
    expect(cursor.index).toBe(3);
    expect(nav.resolveReachableDestination(resolved!, waypoints[3])).toEqual(waypoints[3]);
  });

  it('distinguishes moving around a corner and an interrupted cast from settled stalls', () => {
    const from = { x: 1800, y: 340 }, away = { x: 1740, y: 360 };
    const cursor = recordGraveyardStep(startGraveyardSurvey(2), from, away, false);
    expect(cursor.index).toBe(2);
    expect(cursor.stalled).toBe(0);
    const casting = recordGraveyardStep(cursor, away, away, true, true);
    expect(casting.attempts).toBe(cursor.attempts);
    expect(casting.stalled).toBe(0);
    const capped = recordGraveyardStep({ ...cursor, attempts: 8 }, away, away, false);
    expect(capped.index).toBe(3);
  });

  it('selects only available ordinary defensive controls', () => {
    const ready = { hp: 0.9, potion: true, heal: true, shield: true, shieldActive: false };
    expect(graveyardDefense(ready)).toEqual({ potion: false, spell: 'divineShield' });
    expect(graveyardDefense({ ...ready, shieldActive: true })).toEqual({ potion: false, spell: null });
    expect(graveyardDefense({ ...ready, hp: 0.6 })).toEqual({ potion: true, spell: 'healingLight' });
    expect(graveyardDefense({ ...ready, hp: 0.2, potion: false, heal: false, shield: false }))
      .toEqual({ potion: false, spell: null });
  });

  it.each([1241152643, 338234412])('surveys real terrain with the finite combat roster alive: seed %i', seed => {
    // Match the observed class, level and max HP; earlier inventory/quest/loot
    // are not reconstructed. This is a bounded real-simulation diagnostic,
    // not the browser trace or the natural quest acceptance scenario.
    const game = new GameSimulation(seed);
    game.command({ type: 'reset', classId: 'PALADIN', seed });
    const initial = game.snapshot();
    expect(game.restore({ ...initial, level: 4, player: {
      ...initial.player, health: 440, maxHealth: 440
    } })).toBe(true);
    expect(game.startFinitePopulation('graveyard-replay')).toBe(true);
    const world = buildWilderness(seed);
    const grave = world.features.find(feature => feature.id === 'act1.abandoned_graveyard')!;
    expect(grave).toBeDefined();
    let state = game.snapshot(false);
    let cursor = startGraveyardSurvey();
    let elapsedTicks = 0, low = state.player.health, steps = 0;
    const arrived = () => distance(state.player, grave.position) <= grave.radius;
    const tick = (ms: number) => {
      for (let i = 0; i < Math.round(ms * 60 / 1000); i++) {
        game.advance(1000 / 60);
        elapsedTicks++;
      }
      state = game.snapshot(false);
      expect(state.player.alive).toBe(true);
      low = Math.min(low, state.player.health);
      game.drainEvents();
    };
    const protect = () => {
      const action = graveyardDefense({
        hp: state.player.health / state.player.maxHealth,
        potion: state.potions?.selected === 'healing'
          && state.potions.charges.healing > 0 && state.potions.cooldown <= 0,
        heal: (state.paladinCooldowns?.healingLight ?? 0) <= 0.0001 && state.resource >= 27,
        shield: (state.paladinCooldowns?.divineShield ?? 0) <= 0.0001 && state.resource >= 32,
        shieldActive: state.shield > 0
      });
      if (action.potion) game.command({ type: 'usePotion' });
      if (!action.spell) return false;
      game.command({ type: 'paladinAbility', id: action.spell });
      tick(CAST);
      return true;
    };
    // Same observation/defense/progress policy as the browser survey.
    // Commands are permitted in this unit diagnostic, not in the E2E gate.
    while (!arrived() && elapsedTicks < 30 * 60 && steps++ < 90) {
      if (protect()) continue;
      const before = { ...state.player };
      const goal = waypoints[cursor.index]!;
      game.command({ type: 'move', destination: goal });
      let latest = before, still = 0, settled = false, interrupted = false;
      for (let i = 0; i < OBSERVE / SAMPLE; i++) {
        tick(SAMPLE);
        if (arrived()) break;
        const point = { ...state.player };
        still = distance(latest, point) < 2 ? still + 1 : 0;
        latest = point;
        if (protect()) { interrupted = true; break; }
        if (still >= 2) { settled = true; break; }
        if (distance(point, goal) < 20) break;
      }
      cursor = recordGraveyardStep(cursor, before, state.player, settled, interrupted);
    }
    expect(arrived(), 'Reach the real generated graveyard with normal movement').toBe(true);
    expect(elapsedTicks).toBeLessThanOrEqual(30 * 60);
    expect(low, 'Avoid prolonged exposure on the reproduced survey route').toBeGreaterThanOrEqual(220);
  }, 10_000);
});
