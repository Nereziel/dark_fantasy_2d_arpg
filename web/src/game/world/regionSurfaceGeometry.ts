// MIT — #208 WG2c1: shared preview water/slope cells and derived barriers.
// No live collision or rendering activation; no implicit bridge/ford exemptions.
import type { Point } from '../core/types';
import type { Obstacle, ZoneBounds } from './navigation';
import type { RegionMacroGeography } from './macroGeography';
import { buildRegionHydrology, buildRegionDrainageGrid, type RegionDrainageGrid, type HydrologyOptions, type RegionHydrology,
  type RegionRiverEdge } from './regionHydrology';

/** Subdivide the 80-unit macro patches at the existing navigation resolution.
 * All clipped edge cells remain in the owning area's Cartesian coordinates.
 */
export const REGION_SURFACE_CELL_SIZE = 40;
/** Initial design policy, not a final movement/terrain balance threshold. */
export const DEFAULT_MAX_REGION_SLOPE = .45;
export interface RegionSurfaceOptions extends HydrologyOptions {
  readonly maxSlope?: number;
  /** Optional finer preview raster; must divide the macro patch exactly. */
  readonly cellSize?: 10 | 20 | 40;
}
export interface RegionSurfaceCell {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** True upper bound of gradient magnitude inside this bilinear subpatch. */
  readonly maxSlope: number;
  /** Fully submerged lake core, or -1. Does not claim an exact shoreline. */
  readonly lakeId: number;
  readonly river: boolean;
  readonly steep: boolean;
  readonly blocked: boolean;
}
export interface RegionRiverReach extends RegionRiverEdge {
  readonly start: Readonly<Point>;
  readonly end: Readonly<Point>;
  /** Full nominal width before conservative rasterization. */
  readonly width: number;
}
export interface RegionSurfaceGeometry {
  readonly version: RegionMacroGeography['version'];
  readonly seed: number;
  readonly bounds: ZoneBounds;
  readonly cellSize: number;
  readonly columns: number;
  readonly rows: number;
  readonly maxSlope: number;
  readonly hydrology: RegionHydrology;
  readonly rivers: readonly RegionRiverReach[];
  /** Row-major half-open preview footprint; renderer and collision must
   * consume the same cells, not independently classify the terrain. */
  readonly cells: readonly RegionSurfaceCell[];
  /** Exact rectangle union of blocked cells (no extra dilation for actors). */
  readonly barriers: readonly Readonly<Obstacle>[];
  /** Small/ambiguous depressions without a fully covered raster cell.
   * Report rather than drawing a lake on high ground or hiding the omission.
   */
  readonly unrepresentedLakeIds: readonly number[];
}

function lerp(a: number, b: number, t: number): number {
  return t === 0 ? a : t === 1 ? b : a + (b - a) * t;
}

/** Derive a bounded spatial representation from the actual macro field.
 * Hydrology is constructed here, so an unrelated seed/extent cannot be
 * supplied as an independent water authority. The original ground is intact.
 * Lake cores include only whole submerged cells with unambiguous basin
 * support; river cells are a conservative capsule supercover. Shoreline
 * refinement and explicitly legal transitions are separate packages.
 */
export function buildRegionSurfaceGeometry(field: RegionMacroGeography,
  options: RegionSurfaceOptions = {}): RegionSurfaceGeometry {
  return buildSurfaceFromDrainage(field,buildRegionHydrology(field,options),options);
}

/** Candidate replay, not an installed world. The field is the exact refined
 * height lattice; drainage is always derived here from that same field.
 * No finer/coarser independent raster or external river graph is accepted.
 */
export function buildRegionRefinedSurfaceGeometry(field: RegionDrainageGrid,
  options: RegionSurfaceOptions = {}): RegionSurfaceGeometry {
  const size=field.cellSize;
  if((size!==10&&size!==20&&size!==40)||(options.cellSize!==undefined&&options.cellSize!==size))
    throw new RangeError('Refined surface must match its height lattice');
  return buildSurfaceFromDrainage(field,buildRegionDrainageGrid(field,options),{...options,cellSize:size});
}

function buildSurfaceFromDrainage(field: RegionMacroGeography,hydrology: RegionHydrology,
  options: RegionSurfaceOptions): RegionSurfaceGeometry {
  const maxSlope = options.maxSlope ?? DEFAULT_MAX_REGION_SLOPE;
  if (!Number.isFinite(maxSlope) || maxSlope <= 0) throw new RangeError('Invalid region slope limit');
  const { bounds } = hydrology;
  const cellSize = options.cellSize ?? REGION_SURFACE_CELL_SIZE;
  if (cellSize !== 10 && cellSize !== 20 && cellSize !== 40)
    throw new RangeError('Invalid region surface resolution');
  const columns = Math.ceil(bounds.width / cellSize), rows = Math.ceil(bounds.height / cellSize);
  if (columns * rows > 300_000) throw new RangeError('Region surface cell budget exceeded');
  const macroSize = field.cellSize, stride = field.columns + 1;
  const riverCells = new Uint8Array(columns * rows);
  const vertex = (i: number): Readonly<Point> => Object.freeze({
    x: Math.min(bounds.width, i % stride * macroSize),
    y: Math.min(bounds.height, Math.floor(i / stride) * macroSize)
  });
  const rivers: RegionRiverReach[] = [];
  for (const edge of hydrology.rivers) {
    const start = vertex(edge.from), end = vertex(edge.to);
    // Area-weighted runoff, not physical discharge. Width is a pilot policy.
    const width = Math.round(Math.min(64, 16 + 12 * Math.sqrt(edge.flow / hydrology.riverThreshold)));
    const radius = width / 2;
    rivers.push(Object.freeze({ ...edge, start, end, width }));
    const minX = Math.min(start.x, end.x), maxX = Math.max(start.x, end.x);
    const minY = Math.min(start.y, end.y), maxY = Math.max(start.y, end.y);
    // Cardinal segments permit exact rectangle-to-segment distance. Only
    // positive-area capsule intersections are rasterized. Clip to the region.
    const firstCol = Math.max(0, Math.floor((minX - radius) / cellSize));
    const lastCol = Math.min(columns - 1, Math.floor((maxX + radius) / cellSize));
    const firstRow = Math.max(0, Math.floor((minY - radius) / cellSize));
    const lastRow = Math.min(rows - 1, Math.floor((maxY + radius) / cellSize));
    for (let row = firstRow; row <= lastRow; row++) {
      const y = row * cellSize, bottom = Math.min(bounds.height, y + cellSize);
      const dy = Math.max(0, minY - bottom, y - maxY);
      for (let col = firstCol; col <= lastCol; col++) {
        const x = col * cellSize, right = Math.min(bounds.width, x + cellSize);
        const dx = Math.max(0, minX - right, x - maxX);
        if (dx * dx + dy * dy < radius * radius) riverCells[row * columns + col] = 1;
      }
    }
  }

  const cells: RegionSurfaceCell[] = [];
  const represented = new Uint8Array(hydrology.lakes.length);
  for (let row = 0; row < rows; row++) for (let col = 0; col < columns; col++) {
    const id = row * columns + col;
    const x = col * cellSize, y = row * cellSize;
    const width = Math.min(cellSize, bounds.width - x), height = Math.min(cellSize, bounds.height - y);
    const mc = Math.floor(x / macroSize), mr = Math.floor(y / macroSize);
    const mx = mc * macroSize, my = mr * macroSize;
    const mw = Math.min(macroSize, bounds.width - mx), mh = Math.min(macroSize, bounds.height - my);
    const i = mr * stride + mc;
    const corners = [i, i + 1, i + stride, i + stride + 1];
    const z00 = field.elevation[i]!, z10 = field.elevation[i + 1]!;
    const z01 = field.elevation[i + stride]!, z11 = field.elevation[i + stride + 1]!;
    const tx0 = (x - mx) / mw, tx1 = (x + width - mx) / mw;
    const ty0 = (y - my) / mh, ty1 = (y + height - my) / mh;
    // The bilinear patch's dx depends only on y, and dy only on x.
    // Independent interval extrema give the exact maximum gradient norm.
    const dx = Math.max(Math.abs(lerp(z10 - z00, z11 - z01, ty0)),
      Math.abs(lerp(z10 - z00, z11 - z01, ty1))) / mw;
    const dy = Math.max(Math.abs(lerp(z01 - z00, z11 - z10, tx0)),
      Math.abs(lerp(z01 - z00, z11 - z10, tx1))) / mh;
    const cellSlope = Math.hypot(dx, dy);
    const heightAt = (tx: number, ty: number) => lerp(lerp(z00, z10, tx), lerp(z01, z11, tx), ty);
    const heights = [heightAt(tx0, ty0), heightAt(tx1, ty0),
      heightAt(tx0, ty1), heightAt(tx1, ty1)];
    const low = Math.min(...heights), high = Math.max(...heights);
    let lakeId = -1;
    // A bilinear patch reaches its extrema at corners. All submerged macro
    // corners must agree on the basin at this level; don't bridge a diagonal
    // saddle or assign a different depression the wrong water surface.
    for (const corner of corners) {
      const candidate = hydrology.lakeByVertex[corner]!;
      if (candidate === -1) continue;
      const level = hydrology.lakes[candidate]!.surface;
      if (high <= level && low < level
        && corners.every(k => field.elevation[k]! >= level || hydrology.lakeByVertex[k] === candidate)) {
        lakeId = candidate;
        represented[candidate] = 1;
        break;
      }
    }
    const river = riverCells[id] === 1, steep = cellSlope > maxSlope;
    cells.push(Object.freeze({ id, x, y, width, height, maxSlope: cellSlope, lakeId, river, steep,
      blocked: lakeId !== -1 || river || steep }));
  }

  const barriers = buildRegionSurfaceBarriers(cells, columns, rows);
  return Object.freeze({ version: field.version, seed: field.seed, bounds, cellSize, columns, rows, maxSlope,
    hydrology, rivers: Object.freeze(rivers), cells: Object.freeze(cells),
    barriers,
    unrepresentedLakeIds: Object.freeze(hydrology.lakes.filter(lake => !represented[lake.id]).map(lake => lake.id)) });
}

/** Exact canonical obstacle union of a shared surface mask. Used both by
 * untouched preview terrain and explicitly recorded terrain crossings. */
export function buildRegionSurfaceBarriers(cells: readonly RegionSurfaceCell[],
  columns: number, rows: number): readonly Readonly<Obstacle>[] {
  // Exact union of the shared mask, using horizontal runs merged only when
  // the next row has the identical span. No hidden obstacle expansion.
  const barriers: Obstacle[] = [];
  let previous = new Map<string, Obstacle>();
  for (let row = 0; row < rows; row++) {
    const current = new Map<string, Obstacle>();
    for (let col = 0; col < columns;) {
      if (!cells[row * columns + col]!.blocked) { col++; continue; }
      const start = col;
      while (col < columns && cells[row * columns + col]!.blocked) col++;
      const key = start + ':' + col;
      const first = cells[row * columns + start]!;
      const last = cells[row * columns + col - 1]!;
      const existing = previous.get(key);
      if (existing) {
        existing.height += first.height;
        current.set(key, existing);
      } else {
        const rect = { id: 'surface-barrier/' + row + '/' + start,
          x: first.x, y: first.y, width: last.x + last.width - first.x, height: first.height };
        barriers.push(rect);
        current.set(key, rect);
      }
    }
    previous = current;
  }
  return Object.freeze(barriers.map(rect => Object.freeze(rect)));
}

/** Read the same spatial cell used to construct barriers, with half-open
 * actor/world bounds. Does not authorize a move or crossing.
 */
export function regionSurfaceCellAt(geometry: RegionSurfaceGeometry,
  point: Readonly<Point>): RegionSurfaceCell | null {
  const { bounds, cellSize, columns, cells } = geometry;
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y) ||
    point.x < 0 || point.y < 0 || point.x >= bounds.width || point.y >= bounds.height) return null;
  return cells[Math.floor(point.y / cellSize) * columns + Math.floor(point.x / cellSize)] ?? null;
}
