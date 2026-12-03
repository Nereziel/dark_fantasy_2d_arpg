// MIT — presentation projection for the owning replayed region surface.
import type { Point } from '../core/types';
import { sampleMacroGeography } from '../world/macroGeography';
import { sampleReplayBridgeElevation } from '../world/regionReplayBridges';
import type { ReplayPassSurface } from '../world/regionReplayPasses';
import { regionSurfaceCellAt } from '../world/regionSurfaceGeometry';
import { isometricBounds, projectIsometric, unprojectIsometric } from './isometricProjection';

export interface ProjectedRegionPoint {
  readonly point: Readonly<Point>;
  readonly scene: Readonly<Point>;
  readonly elevation: number;
  readonly cellId: number;
  readonly blocked: boolean;
  readonly deckId?: string;
}

const TOLERANCE = 1e-7;

/** Roots of the quadratic sampled at 0, 1/2 and 1, in descending order. */
function roots(start: number, middle: number, end: number): number[] {
  const quadratic = 2 * (start + end - 2 * middle);
  const linear = end - start - quadratic;
  if (Math.abs(quadratic) < TOLERANCE) {
    if (Math.abs(linear) >= TOLERANCE) return [-start / linear];
    return Math.abs(start) < TOLERANCE ? [1, 0.5, 0] : [];
  }
  const discriminant = linear * linear - 4 * quadratic * start;
  if (discriminant < -TOLERANCE) return [];
  const squareRoot = Math.sqrt(Math.max(0, discriminant));
  return [(-linear + squareRoot) / (2 * quadratic), (-linear - squareRoot) / (2 * quadratic)]
    .sort((a, b) => b - a);
}

/** Project actual ground/deck height. Inverse picking intersects that same
 * bilinear surface along the viewing diagonal. The foremost intersection
 * retains the owning cell's blocked flag so cliffs cannot expose a click
 * through to an otherwise reachable location behind them.
 */
export function createRegionSurfaceProjection(surface: ReplayPassSurface, origin: Readonly<Point> = { x: 0, y: 0 }) {
  const sceneOrigin = { ...origin };
  const decks = new Map(surface.decks.map(deck => [deck.id, deck]));
  const { width, height } = surface.bounds;
  let minimum = Infinity;
  let maximum = -Infinity;
  for (const heights of [surface.heightGrid.elevation, ...surface.decks.map(deck => deck.elevation)]) {
    for (const elevation of heights) {
      minimum = Math.min(elevation, minimum);
      maximum = Math.max(elevation, maximum);
    }
  }
  const bounds = Object.freeze(isometricBounds(width, height,
    Math.max(0, maximum), Math.max(0, -minimum), sceneOrigin));

  function elevationAt(point: Readonly<Point>, deckId?: string): number | undefined {
    if (deckId) {
      const deck = decks.get(deckId);
      if (!deck) throw Error('Missing owning bridge deck');
      return sampleReplayBridgeElevation(deck, point) ?? undefined;
    }
    return sampleMacroGeography(surface.heightGrid, point)?.elevation;
  }

  function project(point: Readonly<Point>): ProjectedRegionPoint | null {
    const footprint = regionSurfaceCellAt(surface, point);
    if (!footprint) return null;
    const cell = surface.cells[footprint.id]!;
    const elevation = elevationAt(point, cell.deckId);
    if (elevation === undefined) throw Error('Region point outside its owning elevation patch');
    return Object.freeze({ point: Object.freeze({ ...point }),
      scene: Object.freeze(projectIsometric(point, elevation, sceneOrigin)), elevation,
      cellId: cell.id, blocked: cell.blocked, ...(cell.deckId ? { deckId: cell.deckId } : {}) });
  }

  function cellOutline(id: number): readonly Point[] {
    const cell = surface.cells[id];
    if (!cell) throw new RangeError('Unknown region surface cell');
    const { x, y, width, height, deckId } = cell;
    return [{ x, y }, { x: x + width, y }, { x: x + width, y: y + height }, { x, y: y + height }]
      .map(point => {
        const heightAtCorner = elevationAt(point, deckId);
        if (heightAtCorner === undefined) throw Error('Surface corner outside its elevation patch');
        return projectIsometric(point, heightAtCorner, sceneOrigin);
      });
  }

  function pick(scene: Readonly<Point>): ProjectedRegionPoint | null {
    const ray = unprojectIsometric(scene, 0, sceneOrigin);
    // At elevation t, the inverse XY moves by t along both world axes.
    const low = Math.max(minimum, -ray.x, -ray.y);
    const high = Math.min(maximum, width - ray.x, height - ray.y);
    if (low > high) return null;
    const pointAt = (t: number): Point => ({
      x: Math.max(0, Math.min(width, ray.x + t)), y: Math.max(0, Math.min(height, ray.y + t))
    });
    const at = (t: number): ProjectedRegionPoint | null => {
      const p = project(pointAt(t));
      return p && Math.abs(p.scene.x - scene.x) < TOLERANCE && Math.abs(p.scene.y - scene.y) < TOLERANCE ? p : null;
    };
    if (low === high) return at(low);

    // On each owning cell patch the ray's equation is quadratic.
    const stops = new Set([low, high]);
    for (const axis of [ray.x, ray.y]) {
      for (let line = (Math.floor((axis + low) / surface.cellSize) + 1) * surface.cellSize;
        line < axis + high; line += surface.cellSize) {
        const t = line - axis;
        if (t > low && t < high) stops.add(t);
      }
    }
    const descending = [...stops].sort((a, b) => b - a);
    for (let i = 0; i + 1 < descending.length; i++) {
      const highT = descending[i]!, lowT = descending[i + 1]!, midT = (lowT + highT) / 2;
      const mid = pointAt(midT), cell = regionSurfaceCellAt(surface, mid);
      if (!cell) continue;
      const deckId = surface.cells[cell.id]!.deckId;
      const start = elevationAt(pointAt(lowT), deckId);
      const middle = elevationAt(mid, deckId);
      const end = elevationAt(pointAt(highT), deckId);
      if (start === undefined || middle === undefined || end === undefined) continue;
      for (const unit of roots(start - lowT, middle - midT, end - highT)) {
        if (unit < -TOLERANCE || unit > 1 + TOLERANCE) continue;
        const p = at(lowT + Math.max(0, Math.min(1, unit)) * (highT - lowT));
        if (p) return p;
      }
    }
    return null;
  }

  return Object.freeze({ bounds, project, cellOutline, pick });
}
