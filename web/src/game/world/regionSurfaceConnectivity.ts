// MIT — #208 WG2c2: actor-clearance diagnostic on shared surface geometry.
// Preview only: never opens a crossing, modifies a barrier, or guarantees
// connectivity in continuous space or at future settlement/quest anchors.
import { ACTOR_RADIUS } from './navigation';
import type { RegionSurfaceGeometry } from './regionSurfaceGeometry';

export interface RegionConnectivityOptions {
  readonly radius?: number;
  /** 40 matches the current navigation lattice. Finer samples are diagnostic. */
  readonly sampleSize?: 10 | 20 | 40;
}
export interface RegionSurfaceComponent {
  readonly id: number;
  readonly firstSampleId: number;
  readonly sampleCount: number;
}
export interface RegionSurfaceConnectivity {
  readonly radius: number;
  readonly sampleSize: number;
  readonly columns: number;
  readonly rows: number;
  /** Canonical row-major labels: -1 is inaccessible, nonnegative is component ID. */
  readonly componentBySample: readonly number[];
  readonly components: readonly RegionSurfaceComponent[];
  readonly walkableSampleCount: number;
  readonly largestComponentSampleCount: number;
}

/** Count blocked raster cells intersecting a positive-area swept actor
 * rectangle using a summed-area table. The navigation contract is a square
 * footprint (strict rectangle overlap), not a disk. Every cardinal segment
 * sweeps exactly an axis-aligned rectangle; tangency is legal. The shared
 * raster has the same union as the emitted obstacle rectangles.
 * O(surface cells + sample cells) time and memory, independent of radius
 * and obstacle count. D4 center-to-center graph is a conservative sampled
 * connectivity result; a missing edge/component is not proof of isolation
 * in continuous space. No new runtime navigation or passage authorization.
 */
export function analyzeRegionSurfaceConnectivity(geometry: RegionSurfaceGeometry,
  options: RegionConnectivityOptions = {}): RegionSurfaceConnectivity {
  const radius = options.radius ?? ACTOR_RADIUS;
  const sampleSize = options.sampleSize ?? 40;
  if (!Number.isFinite(radius) || radius <= 0 ||
    (sampleSize !== 10 && sampleSize !== 20 && sampleSize !== 40))
    throw new RangeError('Invalid region clearance options');
  const { bounds, cellSize, columns: rasterColumns, rows: rasterRows, cells } = geometry;
  const columns = Math.ceil(bounds.width / sampleSize), rows = Math.ceil(bounds.height / sampleSize);
  if (columns * rows > 300_000) throw new RangeError('Region clearance sample budget exceeded');
  const stride = rasterColumns + 1;
  const prefix = new Uint32Array(stride * (rasterRows + 1));
  for (let row = 0; row < rasterRows; row++) {
    let count = 0;
    for (let col = 0; col < rasterColumns; col++) {
      count += Number(cells[row * rasterColumns + col]!.blocked);
      prefix[(row + 1) * stride + col + 1] = prefix[row * stride + col + 1]! + count;
    }
  }
  const sweptClear = (ax: number, ay: number, bx: number, by: number): boolean => {
    const left = Math.min(ax,bx) - radius, right = Math.max(ax,bx) + radius;
    const top = Math.min(ay,by) - radius, bottom = Math.max(ay,by) + radius;
    if (left < 0 || top < 0 || right > bounds.width || bottom > bounds.height) return false;
    // Strict overlap: include only cells with positive intersection, even
    // when an actor exactly touches a barrier or the clipped world edge.
    const c0 = Math.floor(left / cellSize), c1 = Math.ceil(right / cellSize);
    const r0 = Math.floor(top / cellSize), r1 = Math.ceil(bottom / cellSize);
    return prefix[r1 * stride + c1]! - prefix[r0 * stride + c1]!
      - prefix[r1 * stride + c0]! + prefix[r0 * stride + c0]! === 0;
  };
  const xs = Array.from({length:columns},(_,col)=>{
    const x = col * sampleSize;
    return x + Math.min(sampleSize,bounds.width-x)/2;
  });
  const ys = Array.from({length:rows},(_,row)=>{
    const y = row * sampleSize;
    return y + Math.min(sampleSize,bounds.height-y)/2;
  });
  const labels = new Array<number>(columns * rows).fill(-1);
  let walkableSampleCount = 0;
  for (let row = 0; row < rows; row++) for (let col = 0; col < columns; col++) {
    if (!sweptClear(xs[col]!,ys[row]!,xs[col]!,ys[row]!)) continue;
    labels[row * columns + col] = -2; // accessible, not yet assigned
    walkableSampleCount++;
  }
  const components: RegionSurfaceComponent[] = [];
  let largestComponentSampleCount = 0;
  for (let start = 0; start < labels.length; start++) {
    if (labels[start] !== -2) continue;
    const id = components.length, queue = [start];
    labels[start] = id;
    for (let head = 0; head < queue.length; head++) {
      const current = queue[head]!, col = current % columns, row = Math.floor(current / columns);
      const neighbors = [col > 0 ? current - 1 : -1,
        col + 1 < columns ? current + 1 : -1,
        row > 0 ? current - columns : -1,
        row + 1 < rows ? current + columns : -1];
      for (const to of neighbors) {
        if (to < 0 || labels[to] !== -2 ||
          !sweptClear(xs[col]!,ys[row]!,xs[to % columns]!,ys[Math.floor(to / columns)]!)) continue;
        labels[to] = id;
        queue.push(to);
      }
    }
    largestComponentSampleCount = Math.max(largestComponentSampleCount,queue.length);
    components.push(Object.freeze({id,firstSampleId:start,sampleCount:queue.length}));
  }
  return Object.freeze({radius,sampleSize,columns,rows,componentBySample:Object.freeze(labels),
    components:Object.freeze(components),walkableSampleCount,largestComponentSampleCount});
}
