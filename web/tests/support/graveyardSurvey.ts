// Test-only survey policy: public authored search points, not generated feature locations.
export const GRAVEYARD_SURVEY_WAYPOINTS = [
  { x: 1610, y: 390 }, { x: 1690, y: 280 }, { x: 1820, y: 280 },
  { x: 1980, y: 360 }, { x: 2000, y: 520 }, { x: 1950, y: 670 },
  { x: 1880, y: 690 }, { x: 2000, y: 780 }, { x: 1870, y: 830 },
  { x: 1780, y: 960 }, { x: 1940, y: 980 }, { x: 2040, y: 670 },
  { x: 1860, y: 570 }, { x: 1780, y: 450 }
] as const;
export const GRAVEYARD_SAMPLE_MS = 300;
export const GRAVEYARD_OBSERVATION_MS = 3600;
export const GRAVEYARD_CAST_MS = 850;

type Point = Readonly<{ x: number; y: number }>;
export const surveyDistance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
export interface SurveyCursor {
  readonly index: number;
  readonly attempts: number;
  readonly stalled: number;
  readonly bestDistance: number;
}
export function startGraveyardSurvey(index = 0): SurveyCursor {
  return { index, attempts: 0, stalled: 0, bestDistance: Infinity };
}

/** A survey waypoint may be inside a procedural obstacle. Observe the actual
 * motion, and after two settled attempts with no progress survey the next
 * region. Never reverse toward arbitrary offsets just because a point is
 * blocked. A moving route can go around a corner; a defensive cast can pause
 * it. Neither is evidence of a settled stall. Keep the original attempt cap. */
export function recordGraveyardStep(cursor: SurveyCursor, before: Point, after: Point,
  settled: boolean, interrupted = false): SurveyCursor {
  const goal = GRAVEYARD_SURVEY_WAYPOINTS[cursor.index]!;
  const remaining = surveyDistance(after, goal);
  const next = () => startGraveyardSurvey((cursor.index + 1) % GRAVEYARD_SURVEY_WAYPOINTS.length);
  if (remaining < 48) return next();
  const previousBest = Math.min(cursor.bestDistance, surveyDistance(before, goal));
  const progressed = remaining < previousBest - 6;
  const bestDistance = Math.min(previousBest, remaining);
  if (interrupted) return { ...cursor, bestDistance, stalled: progressed ? 0 : cursor.stalled };
  const stalled = settled && !progressed ? cursor.stalled + 1 : 0;
  const attempts = cursor.attempts + 1;
  if (stalled >= 2 || attempts >= 9) return next();
  return { ...cursor, attempts, stalled, bestDistance };
}

export interface GraveyardVitals {
  readonly hp: number;
  readonly potion: boolean;
  readonly heal: boolean;
  readonly shield: boolean;
  readonly shieldActive: boolean;
}
/** Same ordinary defensive controls as the evidence-travel scenario. */
export function graveyardDefense(vitals: GraveyardVitals): {
  potion: boolean; spell: 'healingLight' | 'divineShield' | null
} {
  return {
    potion: vitals.hp < 0.68 && vitals.potion,
    spell: vitals.hp < 0.82 && vitals.heal ? 'healingLight'
      : vitals.hp < 0.91 && vitals.shield && !vitals.shieldActive ? 'divineShield' : null
  };
}
