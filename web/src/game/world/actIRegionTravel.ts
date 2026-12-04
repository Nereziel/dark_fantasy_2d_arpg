// MIT — route queries against the owning Act I region manifest.
import type { Point } from '../core/types';
import type { ActIRegionManifest } from './actIRegionManifest';
import { createZoneNavigation } from './navigation';
import { createTradeRoadPathfinder } from './regionTradeRoads';

type TravelPlan = {
  readonly kind: 'direct' | 'roads' | 'area' | 'unreachable';
  readonly points: readonly Readonly<Point>[];
};
const ROAD_ACCESS_RADIUS = 320;
const ROAD_ACCESS_CHOICES = 3;
const distance = (a: Readonly<Point>, b: Readonly<Point>) => Math.hypot(a.x - b.x, a.y - b.y);
const result = (kind: TravelPlan['kind'], points: readonly Readonly<Point>[]): TravelPlan =>
  Object.freeze({ kind, points: Object.freeze(points.map(point => Object.freeze({ ...point }))) });

export function createActIRegionTravelPlanner(manifest: Extract<ActIRegionManifest, { status: 'planned' }>) {
  const { sites, roads } = manifest;
  const walls = Object.freeze([...sites.terrain.surface.barriers,
    ...sites.sitePlan.sites.flatMap(site => site.settlementPads?.buildings.map(building => building.obstacle) ?? [])]
    .map(wall => Object.freeze({ ...wall })));
  const navigation = createZoneNavigation(sites.bounds, walls);
  const findRoadRoutes = createTradeRoadPathfinder(roads);
  const nodes = [...roads.nodes, ...(roads.secondary?.nodes ?? [])];
  const clear = (a: Readonly<Point>, b: Readonly<Point>) => navigation.movementSegmentClear(a, b, walls);
  const access = (point: Readonly<Point>) => {
    const nearby = nodes.map(node => ({ node, gap: distance(point, node.point) }))
      .filter(({ gap }) => gap <= ROAD_ACCESS_RADIUS)
      .sort((a, b) => a.gap - b.gap || a.node.id - b.node.id);
    const accessible: typeof nearby = [];
    for (const entry of nearby) {
      if (!clear(point, entry.node.point) || !clear(entry.node.point, point)) continue;
      accessible.push(entry);
      if (accessible.length === ROAD_ACCESS_CHOICES) break;
    }
    return accessible;
  };

  function plan(from: Readonly<Point>, goal: Readonly<Point>): TravelPlan {
    if (!navigation.canOccupy(from) || !navigation.canOccupy(goal)) return result('unreachable', []);
    if (clear(from, goal)) return result('direct', [goal]);

    const starts = access(from), destinations = access(goal);
    const goalIds = destinations.map(({ node }) => node.id);
    let best: { points: readonly Readonly<Point>[]; length: number } | undefined;
    for (const start of starts) {
      for (const route of findRoadRoutes(start.node.id, goalIds)) {
        const destination = destinations.find(({ node }) => node.id === route.id)!;
        const length = start.gap + route.length + destination.gap;
        if (best && length >= best.length) continue;
        const points = [...route.points, goal].filter((point, index, path) =>
          distance(point, index === 0 ? from : path[index - 1]!) > 0);
        if (points.every((point, index) => clear(index === 0 ? from : points[index - 1]!, point))) {
          best = { points, length };
        }
      }
    }
    if (best) return result('roads', best.points);
    const path = navigation.findMovementPath(from, goal);
    return result(path.length ? 'area' : 'unreachable', path);
  }

  return Object.freeze({ plan, canMove: clear });
}
