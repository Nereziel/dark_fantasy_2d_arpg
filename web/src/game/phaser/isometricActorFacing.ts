// MIT — presentation state, never simulation steering.
import type { Point } from '../core/types';
import type { SkillAim } from '../input/skillAiming';
import { isometricFacing, type IsometricFacing } from './isometricProjection';

export type DirectionalPixelView = 's' | 'se' | 'e' | 'ne' | 'n';
export type FacingInput = {
  position: Readonly<Point>;
  previous?: Readonly<Point>;
  /** Provide only an authoritative active attack/cast aim, not hover. */
  aim?: Readonly<Point>;
  last?: IsometricFacing;
};

export function resolveActorFacing(input: Readonly<FacingInput>): IsometricFacing {
  const { position, previous, aim, last = 's' } = input;
  const finite = (p: Readonly<Point>) => Number.isFinite(p.x) && Number.isFinite(p.y);
  if (!finite(position)) return last;
  const direction = (x: number, y: number) =>
    Number.isFinite(x) && Number.isFinite(y) && Math.hypot(x, y) > 0.3
      ? isometricFacing({ x, y }) : null;
  if (aim && finite(aim)) {
    const facing = direction(aim.x - position.x, aim.y - position.y);
    if (facing) return facing;
  }
  if (previous && finite(previous)) {
    const facing = direction(position.x - previous.x, position.y - previous.y);
    if (facing) return facing;
  }
  return last;
}

/** Five native views plus mirrored west-facing variants; no rotated bodies. */
export function directionalPixelView(facing: IsometricFacing): {
  view: DirectionalPixelView; flipX: boolean;
} {
  switch (facing) {
    case 'w': return { view: 'e', flipX: true };
    case 'nw': return { view: 'ne', flipX: true };
    case 'sw': return { view: 'se', flipX: true };
    default: return { view: facing, flipX: false };
  }
}

/** Resolve only an active simulation action, never the current pointer position. */
export function activeFacingAim(position: Readonly<Point>, aim: SkillAim | undefined,
  targetId: string | null | undefined, lookup: (id: string) => Readonly<Point> | undefined): Readonly<Point> | undefined {
  if (!aim) return targetId ? lookup(targetId) : undefined;
  switch (aim.mode) {
    case 'SELF': return undefined;
    case 'TARGET_ENTITY': return lookup(aim.targetId);
    case 'GROUND_POSITION':
    case 'AREA': return aim.position;
    case 'DIRECTION': return { x: position.x + aim.direction.x, y: position.y + aim.direction.y };
  }
}


// Enemy movement is fixed-step, but the renderer may see repeated snapshots
// or small alternating collision/steering corrections. Use net travel over
// a short time window, rather than classifying each rendered delta as a step.
export interface EnemyMotionMemory {
  readonly anchor: Readonly<Point>;
  readonly previous: Readonly<Point>;
  readonly since: number;
  readonly travelled: number;
  readonly moving: boolean;
  readonly facing: IsometricFacing;
}
const ENEMY_MOTION_WINDOW_MS = 100;
const ENEMY_MIN_NET_TRAVEL = 4;
const ENEMY_MIN_DIRECTNESS = 0.65;
export function sampleEnemyMotion(position: Readonly<Point>, now: number,
  memory?: EnemyMotionMemory, aim?: Readonly<Point>): EnemyMotionMemory {
  const point = { x: position.x, y: position.y };
  const initial = (facing: IsometricFacing): EnemyMotionMemory => ({
    anchor: point, previous: point, since: now, travelled: 0, moving: false, facing
  });
  if (!Number.isFinite(now) || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
    return memory ?? initial('s');
  }
  const last = memory?.facing ?? 's';
  // Active windup uses the actual authoritative aim immediately; no stale
  // movement window can turn a stationary attacker away from its target.
  if (aim) return initial(resolveActorFacing({ position: point, aim, last }));
  if (!memory || now < memory.since || now - memory.since > 500) return initial(last);
  const travelled = memory.travelled + Math.hypot(point.x - memory.previous.x, point.y - memory.previous.y);
  if (now - memory.since < ENEMY_MOTION_WINDOW_MS) return { ...memory, previous: point, travelled };
  const net = Math.hypot(point.x - memory.anchor.x, point.y - memory.anchor.y);
  const moving = net >= ENEMY_MIN_NET_TRAVEL && net >= travelled * ENEMY_MIN_DIRECTNESS;
  const facing = moving ? resolveActorFacing({ position: point, previous: memory.anchor, last }) : last;
  return { ...initial(facing), moving };
}
