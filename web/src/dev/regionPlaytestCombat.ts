// MIT — temporary player controls for the WG8 starter encounter.
import type { Point } from '../game/core/types';
import { resolveTypedDamage } from '../game/combat/typedDamage';
import { SeededRng } from '../game/data/items';
import type { ActIRegionManifest } from '../game/world/actIRegionManifest';
import type { createActIRegionSession } from '../game/world/actIRegionSession';
import type { RegionHitRequest } from '../game/world/regionMemberImpacts';

type RegionRuntime = Extract<ReturnType<typeof createActIRegionSession>, { status: 'ready' }>;
const HERO_ID = 'wg8-playtest-hero';
const MAX_HEALTH = 220;
const ATTACK_RANGE = 100;
const ATTACK_DELAY_FRAMES = 8;
const VISIBLE_RADIUS = 460;

export function createPlaytestCombat(runtime: RegionRuntime,
  manifest: Extract<ActIRegionManifest, { status: 'planned' }>, frameSeconds: number) {
  const members = new Set(manifest.population.starter.members.map(member => member.id));
  const starterActors = runtime.population.allUnits().filter(unit => members.has(unit.actor.id));
  const rng = new SeededRng(manifest.sites.worldSeed);
  let health = MAX_HEALTH;
  let cooldown = 0;
  let remaining = starterActors.length;
  const status = () => health === 0 ? 'lost' : remaining === 0 ? 'won' : 'active';

  function nearestTarget(hero: Readonly<Point>) {
    if (status() !== 'active' || cooldown > 0) return undefined;
    let closest = ATTACK_RANGE;
    let target: typeof starterActors[number] | undefined;
    for (const unit of starterActors) {
      const distance = Math.hypot(unit.actor.x - hero.x, unit.actor.y - hero.y);
      if (distance > closest || !runtime.population.canEngage(unit.actor.id, hero)) continue;
      closest = distance;
      target = unit;
    }
    return target;
  }

  function attack(hero: Readonly<Point>): boolean {
    const target = nearestTarget(hero);
    if (!target) return false;
    const { damage } = resolveTypedDamage({ type: 'physical', base: 34, defenderLevel: target.actor.level }, rng);
    const result = runtime.population.applyResolvedDamage(target.actor.id, damage);
    if (result.status === 'ignored') return false;
    cooldown = ATTACK_DELAY_FRAMES;
    if (result.status === 'defeated') remaining--;
    return true;
  }

  function receive(hit: RegionHitRequest): void {
    if (hit.targetId !== HERO_ID || !members.has(hit.sourceId)) return;
    const { damage } = resolveTypedDamage({ type: hit.type, base: hit.base, defenderLevel: manifest.level }, rng);
    health = Math.max(0, health - damage);
  }

  function step(hero: Readonly<Point>): void {
    if (status() !== 'active') return;
    if (cooldown > 0) cooldown--;
    const { x, y } = hero;
    const frame = runtime.encounters.stepFrame({
      activation: { player: hero, visible: { minX: x - VISIBLE_RADIUS, maxX: x + VISIBLE_RADIUS,
        minY: y - VISIBLE_RADIUS, maxY: y + VISIBLE_RADIUS } },
      target: { x, y, id: HERO_ID, alive: true, health, maxHealth: MAX_HEALTH },
      morrowQuestActive: false,
      deltaSeconds: frameSeconds
    });
    for (const attack of frame.memberAttacks) if (attack.status === 'impact') receive(attack.hit);
    for (const bolt of frame.bolts.ended) if (bolt.hit) receive(bolt.hit);
  }

  function view(hero: Readonly<Point>) {
    return {
      status: status(), health, maxHealth: MAX_HEALTH, remaining,
      attackReady: nearestTarget(hero) !== undefined,
      enemies: starterActors.filter(unit => unit.actor.alive)
        .map(({ actor: { x, y, health, maxHealth } }) => ({ x, y, health, maxHealth }))
    };
  }

  return { attack, step, view, status };
}

export type PlaytestCombatView = ReturnType<ReturnType<typeof createPlaytestCombat>['view']>;
