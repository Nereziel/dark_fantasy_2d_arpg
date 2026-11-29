// MIT - #208 WG1d2d: movement consumers use their owning area's geometry.
import { describe, expect, it } from 'vitest';
import type { Point } from '../../src/game/core/types';
import { moveToward } from '../../src/game/entities/playerMovement';
import { planMageTeleport } from '../../src/game/skills/mageCombatPlans';
import { planRogueStep } from '../../src/game/skills/rogueCombatPlans';
import { createZoneNavigation, type Obstacle } from '../../src/game/world/navigation';

type Navigation = ReturnType<typeof createZoneNavigation>;
// Type-safe extended contracts let the pre-migration functions run unchanged:
// they ignore the extra context, so RED is behavioral rather than a type error.
const moveInArea: (actor: Point, target: Point, speed: number, dt: number,
  stop: number, walls: readonly Obstacle[], blocked: boolean, nav: Navigation) => void = moveToward;
const teleportInArea: (from: unknown, to: unknown, range: unknown, walls: unknown,
  radius: number, nav: Navigation) => ReturnType<typeof planMageTeleport> = planMageTeleport;
const stepInArea: (from: Point, to: Point, range: number, walls: readonly Obstacle[],
  nav: Navigation) => Point | null = planRogueStep;
const small = createZoneNavigation({ width: 800, height: 600 });
const large = createZoneNavigation({ width: 6600, height: 4200 });

describe('#208 area-local actor movement', () => {
  it('moves beyond the old world while retaining the stopping distance', () => {
    const actor = { x: 3000, y: 2000 };
    moveInArea(actor, { x: 3120, y: 2000 }, 200, 1, 20, [], false, large);
    expect(actor.x).toBeCloseTo(3100, 8);
    expect(actor.y).toBe(2000);
  });

  it.each([
    { start: { x: 780, y: 300 }, target: { x: 900, y: 300 } },
    { start: { x: 300, y: 580 }, target: { x: 300, y: 700 } }
  ])('does not cross the smaller actor-clearance edge: %j', ({ start, target }) => {
    const actor = { ...start };
    moveInArea(actor, target, 200, 1, 0, [], false, small);
    expect(actor.x).toBeLessThanOrEqual(782);
    expect(actor.y).toBeLessThanOrEqual(582);
    expect(actor.x).toBeGreaterThanOrEqual(start.x);
    expect(actor.y).toBeGreaterThanOrEqual(start.y);
  });

  it('uses the local A* fallback when a large-area wall blocks direct motion', () => {
    const actor = { x: 3082, y: 2000 }, before = { ...actor };
    const walls = [{ id: 'large-wall', x: 3100, y: 1900, width: 40, height: 200 }];
    moveInArea(actor, { x: 3200, y: 2000 }, 20, 1, 0, walls, false, large);
    expect(Math.hypot(actor.x - before.x, actor.y - before.y)).toBeGreaterThan(1);
    expect(actor.x).toBeLessThanOrEqual(3082);
    expect(large.canOccupy(actor, 18, walls)).toBe(true);
    expect(large.movementSegmentClear(before, actor, walls)).toBe(true);
  });

  it('cannot route outside a small area around a full-height barrier', () => {
    const actor = { x: 382, y: 300 };
    const walls = [{ id: 'boundary-wall', x: 400, y: 0, width: 40, height: 600 }];
    moveInArea(actor, { x: 600, y: 300 }, 20, 1, 0, walls, false, small);
    expect(actor).toEqual({ x: 382, y: 300 });
  });

  it('retains blocked, zero-speed and nonfinite-input guards', () => {
    const actor = { x: 3000, y: 2000 }, target = { x: 3100, y: 2000 };
    moveInArea(actor, target, 100, 1, 0, [], true, large);
    moveInArea(actor, target, 0, 1, 0, [], false, large);
    moveInArea(actor, target, NaN, 1, 0, [], false, large);
    expect(actor).toEqual({ x: 3000, y: 2000 });
  });
});

describe('#208 area-local Mage teleport', () => {
  it('accepts a large-area route and valid far obstacles without mutating input', () => {
    const from = { x: 3000, y: 2000 }, to = { x: 3100, y: 2000 };
    const walls = [{ id: 'far-wall', x: 4000, y: 3000, width: 50, height: 50 }];
    const before = structuredClone({ from, to, walls });
    expect(teleportInArea(from, to, 200, walls, 18, large)).toEqual(to);
    expect({ from, to, walls }).toEqual(before);
  });

  it.each([
    { from: { x: 600, y: 300 }, to: { x: 790, y: 300 } },
    { from: { x: 300, y: 400 }, to: { x: 300, y: 590 } },
    { from: { x: 790, y: 300 }, to: { x: 600, y: 300 } },
    { from: { x: 300, y: 590 }, to: { x: 300, y: 400 } }
  ])('rejects origin or destination outside local actor clearance: %j', ({ from, to }) => {
    expect(teleportInArea(from, to, 300, [], 18, small)).toBeNull();
  });

  it.each([
    { id: 'bad-x', x: 790, y: 100, width: 20, height: 10 },
    { id: 'bad-y', x: 100, y: 590, width: 10, height: 20 }
  ])('rejects obstacles extending outside the area: %j', wall => {
    expect(teleportInArea({ x: 200, y: 300 }, { x: 300, y: 300 }, 200, [wall], 18, small)).toBeNull();
  });

  it.each([
    { id: 'thin-wall', x: 3040, y: 1900, width: 2, height: 200 },
    { id: 'radius-wall', x: 3040, y: 2010, width: 10, height: 10 }
  ])('preserves swept actor-radius collision between free endpoints: %j', wall => {
    const from = { x: 3000, y: 2000 }, to = { x: 3100, y: 2000 };
    expect(large.canOccupy(from, 18, [wall])).toBe(true);
    expect(large.canOccupy(to, 18, [wall])).toBe(true);
    expect(teleportInArea(from, to, 200, [wall], 18, large)).toBeNull();
  });

  it('accepts exact legal local edges and retains range/radius limits', () => {
    expect(teleportInArea({ x: 18, y: 18 }, { x: 782, y: 582 }, 1500, [], 18, small))
      .toEqual({ x: 782, y: 582 });
    const from = { x: 3000, y: 2000 }, to = { x: 3100, y: 2000 };
    for (const range of [99, 0, 1501, NaN])
      expect(teleportInArea(from, to, range, [], 18, large)).toBeNull();
    for (const radius of [0, 101, NaN])
      expect(teleportInArea(from, to, 200, [], radius, large)).toBeNull();
  });
});

describe('#208 area-local Rogue step', () => {
  it('keeps the existing behind-target landing rule in a large area', () => {
    const from = { x: 3000, y: 2000 }, target = { x: 3100, y: 2000 };
    const walls = [{ id: 'far-wall', x: 4000, y: 3000, width: 50, height: 50 }];
    const before = structuredClone({ from, target, walls });
    expect(stepInArea(from, target, 200, walls, large)).toEqual({ x: 3146, y: 2000 });
    expect({ from, target, walls }).toEqual(before);
  });

  it.each([
    { from: { x: 670, y: 300 }, target: { x: 770, y: 300 }, want: { x: 770, y: 255 } },
    { from: { x: 300, y: 470 }, target: { x: 300, y: 570 }, want: { x: 345, y: 570 } }
  ])('uses the first legal side landing when the far landing leaves the area: %j', ({ from, target, want }) => {
    expect(stepInArea(from, target, 200, [], small)).toEqual(want);
  });

  it.each([
    { from: { x: 700, y: 300 }, target: { x: 801, y: 300 } },
    { from: { x: 810, y: 300 }, target: { x: 700, y: 300 } }
  ])('rejects an origin or target outside the local area: %j', ({ from, target }) => {
    expect(stepInArea(from, target, 200, [], small)).toBeNull();
  });

  it.each([
    { id: 'bad-x', x: 790, y: 100, width: 20, height: 10 },
    { id: 'bad-y', x: 100, y: 590, width: 10, height: 20 }
  ])('rejects an out-of-area obstacle rather than using legacy validation: %j', wall => {
    expect(stepInArea({ x: 200, y: 300 }, { x: 300, y: 300 }, 200, [wall], small)).toBeNull();
  });

  it('retains line-of-sight and range restrictions in large coordinates', () => {
    const from = { x: 3000, y: 2000 }, target = { x: 3100, y: 2000 };
    const walls = [{ id: 'crossing-wall', x: 3050, y: 1700, width: 10, height: 600 }];
    expect(stepInArea(from, target, 200, walls, large)).toBeNull();
    for (const range of [99, 44, 401, NaN])
      expect(stepInArea(from, target, range, [], large)).toBeNull();
  });
});

it('keeps captured contexts independent while different areas interleave', () => {
  const dimensions = { width: 800, height: 600 };
  const captured = createZoneNavigation(dimensions);
  dimensions.width = 6600; dimensions.height = 4200;
  const from = { x: 670, y: 300 }, target = { x: 770, y: 300 };
  expect(stepInArea(from, target, 200, [], large)).toEqual({ x: 816, y: 300 });
  expect(stepInArea(from, target, 200, [], captured)).toEqual({ x: 770, y: 255 });
  expect(stepInArea(from, target, 200, [], large)).toEqual({ x: 816, y: 300 });
  expect(teleportInArea(from, { x: 790, y: 300 }, 200, [], 18, captured)).toBeNull();
});

it('retains legacy callers without a context and the same actor movement result', () => {
  const actor = { x: 200, y: 300 };
  moveToward(actor, { x: 320, y: 300 }, 200, 1, 20, []);
  expect(actor.x).toBeCloseTo(300, 8);
  expect(actor.y).toBe(300);
  expect(planMageTeleport({ x: 200, y: 300 }, { x: 300, y: 300 }, 200, []))
    .toEqual({ x: 300, y: 300 });
  expect(planRogueStep({ x: 200, y: 300 }, { x: 300, y: 300 }, 200, []))
    .toEqual({ x: 346, y: 300 });
  expect(planMageTeleport({ x: 3000, y: 2000 }, { x: 3100, y: 2000 }, 200, [])).toBeNull();
  expect(planRogueStep({ x: 3000, y: 2000 }, { x: 3100, y: 2000 }, 200, [])).toBeNull();
});
