// MIT — #208 WG2a: isolated versioned regional relief and climate field.
// No terrain collision, biome labels, live world assembly or save changes here.
import type { Point } from '../core/types';
import { createZoneNavigation, type ZoneBounds } from './navigation';

/** Candidate generator identity. Activate only with the complete region pipeline. */
export const REGION_GENERATOR_VERSION = 2 as const;
export const REGION_PREVIEW_BOUNDS: ZoneBounds = Object.freeze({ width: 6600, height: 4200 });
export const MACRO_CELL_SIZE = 80;

const STREAM_SALTS = Object.freeze({
  elevation: 0x454c4556, moisture: 0x4d4f4953, hydrology: 0x48594452,
  biomes: 0x42494f4d, settlements: 0x53455454, roads: 0x524f4144,
  features: 0x46454154, population: 0x504f5055, decoration: 0x4445434f
});
export type RegionSeedStream = keyof typeof STREAM_SALTS;

/** Rectangular cells with a shared vertex lattice (row-major).
 * Last vertices are exactly at the area boundary, including partial cells.
 * Elevation is in world units; moisture is a unitless pre-hydrology climate.
 * Neither field is a walkability mask or a complete biome classification.
 */
export interface RegionMacroGeography {
  readonly version: typeof REGION_GENERATOR_VERSION;
  readonly seed: number;
  readonly bounds: ZoneBounds;
  readonly cellSize: number;
  readonly columns: number;
  readonly rows: number;
  readonly elevation: readonly number[];
  readonly moisture: readonly number[];
}
export interface MacroGeographySample {
  readonly elevation: number;
  readonly moisture: number;
  /** Magnitude of local elevation gradient in world units / world unit. */
  readonly slope: number;
}

function validSeed(seed: number): boolean {
  return Number.isSafeInteger(seed) && seed >= 0 && seed <= 0xffffffff;
}
function mix32(value: number): number {
  let h = value >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return (h ^ (h >>> 16)) >>> 0;
}
/** Stateless named streams: consuming one stream can never advance another. */
export function deriveRegionStreamSeed(seed: number, stream: RegionSeedStream): number {
  if (!validSeed(seed) || !Object.hasOwn(STREAM_SALTS, stream)) {
    throw new RangeError('Invalid region seed or stream');
  }
  return mix32(seed ^ STREAM_SALTS[stream] ^ Math.imul(REGION_GENERATOR_VERSION, 0x9e3779b9));
}
function hash01(seed: number, x: number, y: number): number {
  return mix32(seed ^ Math.imul(x, 0x1f123bb5) ^ Math.imul(y, 0x5f356495)) / 0x100000000;
}
function smooth(value: number): number { return value * value * (3 - 2 * value); }
function lerp(a: number, b: number, t: number): number {
  return t === 0 ? a : t === 1 ? b : a + (b - a) * t;
}
function clamp01(value: number): number { return Math.max(0, Math.min(1, value)); }
function noise2(seed: number, x: number, y: number): number {
  const ix = Math.floor(x), iy = Math.floor(y);
  const tx = smooth(x - ix), ty = smooth(y - iy);
  return lerp(lerp(hash01(seed, ix, iy), hash01(seed, ix + 1, iy), tx),
    lerp(hash01(seed, ix, iy + 1), hash01(seed, ix + 1, iy + 1), tx), ty);
}
function band(distance: number, width: number): number {
  return smooth(clamp01(1 - Math.abs(distance) / width));
}

// Fixed unit directions avoid engine-specific trigonometric rounding.
// Seeded curvature, variable shoulders and ridge height prevent a straight wall.
const DIRECTIONS = [
  [1, 0], [.7071067811865476, .7071067811865476], [0, 1],
  [-.7071067811865476, .7071067811865476], [-1, 0],
  [-.7071067811865476, -.7071067811865476], [0, -1],
  [.7071067811865476, -.7071067811865476]
] as const;

/** Build a bounded, fresh, immutable preview. Uses the existing shared
 * geometry guard rather than introducing a second world-size authority.
 * The macro shape is continuous and varies across seeds; do not activate
 * traversal until hydrology, barriers and legal crossings are integrated.
 */
export function buildRegionMacroGeography(seed: number, dimensions: ZoneBounds = REGION_PREVIEW_BOUNDS): RegionMacroGeography {
  const elevationSeed = deriveRegionStreamSeed(seed, 'elevation');
  const moistureSeed = deriveRegionStreamSeed(seed, 'moisture');
  const bounds = createZoneNavigation(dimensions).bounds;
  const columns = Math.ceil(bounds.width / MACRO_CELL_SIZE);
  const rows = Math.ceil(bounds.height / MACRO_CELL_SIZE);
  const elevation: number[] = [], moisture: number[] = [];
  const [cos, sin] = DIRECTIONS[mix32(elevationSeed ^ 0x52494447) % DIRECTIONS.length]!;
  for (let row = 0; row <= rows; row++) {
    const v = Math.min(row * MACRO_CELL_SIZE, bounds.height) / bounds.height;
    for (let col = 0; col <= columns; col++) {
      const u = Math.min(col * MACRO_CELL_SIZE, bounds.width) / bounds.width;
      const across = (u - .5) * cos + (v - .5) * sin;
      const along = -(u - .5) * sin + (v - .5) * cos;
      const center = (noise2(elevationSeed ^ 0x43555256, .37, along * 3.2) - .5) * .32;
      const width = .20 + .07 * noise2(elevationSeed ^ 0x57494454, .71, along * 2.4);
      const ridge = band(across - center, width);
      const crest = .72 + .28 * noise2(elevationSeed ^ 0x43524553, .13, along * 4.1);
      const valley = band(across - center + .29, .20);
      const broad = noise2(elevationSeed ^ 0x42415345, u * 3.4, v * 3.4);
      const detail = noise2(elevationSeed ^ 0x44455441, u * 11.3, v * 11.3);
      const z = Math.max(0, Math.min(480, 35 + 90 * broad + 35 * detail + 310 * ridge * crest - 65 * valley));
      // Moisture has its own stream, before runoff, rain shadows or water proximity.
      const climate = .7 * noise2(moistureSeed, u * 3.2, v * 3.2)
        + .3 * noise2(moistureSeed ^ 0x44455441, u * 9.7, v * 9.7);
      elevation.push(Math.round(z * 100) / 100);
      moisture.push(Math.round((.1 + .8 * climate) * 10000) / 10000);
    }
  }
  return Object.freeze({ version: REGION_GENERATOR_VERSION, seed, bounds,
    cellSize: MACRO_CELL_SIZE, columns, rows,
    elevation: Object.freeze(elevation), moisture: Object.freeze(moisture) });
}

/** Sample the actual shared surface, not a categorical tile. Includes the
 * last boundary vertex; ordinary actor occupancy remains half-open elsewhere.
 * Bilinear height and moisture are continuous across cell edges. Slope is
 * the gradient of that patch, with a one-sided value at grid boundaries.
 */
export function sampleMacroGeography(field: RegionMacroGeography, point: Readonly<Point>): MacroGeographySample | null {
  const { bounds, cellSize, columns, rows, elevation, moisture } = field;
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y) ||
    point.x < 0 || point.y < 0 || point.x > bounds.width || point.y > bounds.height) return null;
  const col = Math.min(columns - 1, Math.floor(point.x / cellSize));
  const row = Math.min(rows - 1, Math.floor(point.y / cellSize));
  const cellWidth = Math.min(cellSize, bounds.width - col * cellSize);
  const cellHeight = Math.min(cellSize, bounds.height - row * cellSize);
  const tx = (point.x - col * cellSize) / cellWidth;
  const ty = (point.y - row * cellSize) / cellHeight;
  const stride = columns + 1;
  const i = row * stride + col;
  const z00 = elevation[i]!, z10 = elevation[i + 1]!;
  const z01 = elevation[i + stride]!, z11 = elevation[i + stride + 1]!;
  const dx = lerp(z10 - z00, z11 - z01, ty) / cellWidth;
  const dy = lerp(z01 - z00, z11 - z10, tx) / cellHeight;
  return {
    elevation: lerp(lerp(z00, z10, tx), lerp(z01, z11, tx), ty),
    moisture: lerp(lerp(moisture[i]!, moisture[i + 1]!, tx),
      lerp(moisture[i + stride]!, moisture[i + stride + 1]!, tx), ty),
    slope: Math.hypot(dx, dy)
  };
}
