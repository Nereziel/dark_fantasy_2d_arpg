// MIT — #208 WG2b: deterministic drainage over the shared macro surface.
// Hydrology is a derived preview, not a second elevation field or collision mask.
import { createZoneNavigation, type ZoneBounds } from './navigation';
import { MACRO_CELL_SIZE, REGION_GENERATOR_VERSION, deriveRegionStreamSeed,
  type RegionMacroGeography } from './macroGeography';

/** Runoff threshold in effective contributing square world units.
 * Pilot choice; not a physical discharge rate or a final content quota.
 */
export const DEFAULT_RIVER_THRESHOLD = 160000;
export interface HydrologyOptions {
  readonly riverThreshold?: number;
}
/** Explicit sampled drainage lattice. Macro geography retains its own
 * version and 80-unit contract; a refined diagnostic cannot masquerade as it. */
export interface RegionDrainageGrid extends Omit<RegionMacroGeography,'cellSize'> {
  readonly cellSize: 10 | 20 | 40 | 80;
}
export interface RegionLake {
  readonly id: number;
  /** Canonical row-major wet vertices in a connected filled depression. */
  readonly vertices: readonly number[];
  readonly surface: number;
  readonly maxDepth: number;
  readonly spillFrom: number;
  readonly spillTo: number;
}
export interface RegionRiverEdge {
  readonly from: number;
  readonly to: number;
  readonly flow: number;
  readonly kind: 'channel' | 'inlet' | 'outlet';
}
export interface RegionHydrology {
  readonly version: typeof REGION_GENERATOR_VERSION;
  readonly seed: number;
  readonly bounds: ZoneBounds;
  readonly cellSize: number;
  readonly columns: number;
  readonly rows: number;
  readonly riverThreshold: number;
  /** Minimum escape elevation; equal to terrain on dry vertices. */
  readonly surface: readonly number[];
  /** A cardinal neighbour, or -1 at an open region boundary. */
  readonly downstream: readonly number[];
  /** Area-weighted effective rainfall, including partial boundary cells. */
  readonly localRunoff: readonly number[];
  readonly flow: readonly number[];
  readonly lakeByVertex: readonly number[];
  readonly lakes: readonly RegionLake[];
  /** Canonical directed river edges, excluding submerged internal edges. */
  readonly rivers: readonly RegionRiverEdge[];
  readonly outlets: readonly number[];
}

/** Priority flood from all open boundary vertices. Each vertex is discovered
 * once; a min heap establishes its minimum possible escape elevation.
 * Preserve actual ground elevation. Filled depressions represent potential
 * standing water at spill level (steady-state runoff; no evaporation model).
 * D4 edges follow the bilinear surface's linear lattice edges without
 * diagonal corner cutting. Later geometry derives water and legal crossings
 * from this graph, rather than inventing unrelated water decorations.
 */
export function buildRegionHydrology(field: RegionMacroGeography, options: HydrologyOptions = {}): RegionHydrology {
  if (!field || field.version !== REGION_GENERATOR_VERSION || field.cellSize !== MACRO_CELL_SIZE) {
    throw new RangeError('Invalid macro geography');
  }
  return buildRegionDrainageGrid(field as RegionDrainageGrid, options);
}

/** Same deterministic D4 priority flood at a bounded explicit resolution.
 * No live surface classification or replacement of the macro authority. */
export function buildRegionDrainageGrid(field: RegionDrainageGrid, options: HydrologyOptions = {}): RegionHydrology {
  if (!field || field.version !== REGION_GENERATOR_VERSION ||
    (field.cellSize !== 10 && field.cellSize !== 20 && field.cellSize !== 40 && field.cellSize !== 80)) {
    throw new RangeError('Invalid drainage grid');
  }
  const salt = deriveRegionStreamSeed(field.seed, 'hydrology');
  const bounds = createZoneNavigation(field.bounds).bounds;
  const cellSize = field.cellSize;
  const columns = Math.ceil(bounds.width / cellSize), rows = Math.ceil(bounds.height / cellSize);
  const stride = columns + 1, n = stride * (rows + 1);
  if (n > 300_000) throw new RangeError('Region drainage vertex budget exceeded');
  const riverThreshold = options.riverThreshold ?? DEFAULT_RIVER_THRESHOLD;
  if (!Number.isFinite(riverThreshold) || riverThreshold <= 0 ||
    field.columns !== columns || field.rows !== rows ||
    !Array.isArray(field.elevation) || !Array.isArray(field.moisture) ||
    field.elevation.length !== n || field.moisture.length !== n) {
    throw new RangeError('Invalid macro geography or river threshold');
  }
  // Inspect every slot, including sparse-array holes.
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(field.elevation[i]) || field.elevation[i]! < 0 || field.elevation[i]! > 480 ||
      !Number.isFinite(field.moisture[i]) || field.moisture[i]! < 0 || field.moisture[i]! > 1) {
      throw new RangeError('Invalid macro geography samples');
    }
  }

  const elevation = field.elevation;
  const surface = [...elevation];
  const downstream = new Array<number>(n).fill(-1);
  const rank = new Array<number>(n).fill(-1);
  const discovered = new Uint8Array(n);
  const heap: number[] = [];
  const outlets: number[] = [];
  // Odd multiplication is a uint32 permutation: distinct, seeded tie keys.
  const tie = (i: number) => Math.imul(i ^ salt, 0x9e3779b1) >>> 0;
  const before = (a: number, b: number) => surface[a]! < surface[b]!
    || (surface[a] === surface[b] && tie(a) < tie(b));
  const neighbors = (i: number): number[] => {
    const col = i % stride, row = Math.floor(i / stride);
    const result: number[] = [];
    if (col > 0) result.push(i - 1);
    if (col < columns) result.push(i + 1);
    if (row > 0) result.push(i - stride);
    if (row < rows) result.push(i + stride);
    return result;
  };
  const push = (value: number): void => {
    let k = heap.length;
    heap.push(value);
    while (k > 0) {
      const parent = (k - 1) >> 1;
      if (!before(value, heap[parent]!)) break;
      heap[k] = heap[parent]!; k = parent;
    }
    heap[k] = value;
  };
  const pop = (): number => {
    const first = heap[0]!, last = heap.pop()!;
    if (heap.length) {
      let k = 0;
      while (k * 2 + 1 < heap.length) {
        let child = k * 2 + 1;
        if (child + 1 < heap.length && before(heap[child + 1]!, heap[child]!)) child++;
        if (!before(heap[child]!, last)) break;
        heap[k] = heap[child]!; k = child;
      }
      heap[k] = last;
    }
    return first;
  };
  for (let i = 0; i < n; i++) {
    const col = i % stride, row = Math.floor(i / stride);
    if (col === 0 || col === columns || row === 0 || row === rows) {
      discovered[i] = 1; outlets.push(i); push(i);
    }
  }
  let order = 0;
  while (heap.length) {
    const i = pop();
    rank[i] = order++;
    for (const to of neighbors(i)) {
      if (discovered[to]) continue;
      discovered[to] = 1;
      surface[to] = Math.max(elevation[to]!, surface[i]!);
      downstream[to] = i;
      push(to);
    }
  }
  if (order !== n) throw new Error('Incomplete region drainage');

  const vertexX = (i: number) => Math.min((i % stride) * cellSize, bounds.width);
  const vertexY = (i: number) => Math.min(Math.floor(i / stride) * cellSize, bounds.height);
  const wet = (i: number) => surface[i]! > elevation[i]!;
  // Prefer the steepest strictly descending water/ground-surface edge on
  // dry land. A flat vertex retains its earlier priority-flood parent.
  // Lower surface or earlier flat flood rank gives an acyclic route.
  for (let i = 0; i < n; i++) {
    if (downstream[i] === -1 || wet(i)) continue;
    let best = -1, gradient = 0;
    for (const to of neighbors(i)) {
      const drop = surface[i]! - surface[to]!;
      if (drop <= 0) continue;
      const distance = Math.abs(vertexX(i) - vertexX(to)) + Math.abs(vertexY(i) - vertexY(to));
      const slope = drop / distance;
      if (slope > gradient || (slope === gradient && best !== -1 && tie(to) < tie(best))) {
        gradient = slope; best = to;
      }
    }
    if (best !== -1) downstream[i] = best;
  }

  const lakeByVertex = new Array<number>(n).fill(-1);
  const routed = new Uint8Array(n);
  const lakes: RegionLake[] = [];
  // Each connected positive-depth basin at one spill level gets exactly
  // one outlet: the earliest flooded wet vertex and its existing parent.
  // Redirect internal flat flow toward that spill, not through higher land.
  for (let i = 0; i < n; i++) {
    if (!wet(i) || lakeByVertex[i] !== -1) continue;
    const id = lakes.length, level = surface[i]!;
    const members = [i];
    lakeByVertex[i] = id;
    let root = i, maxDepth = 0;
    for (let head = 0; head < members.length; head++) {
      const v = members[head]!;
      if (rank[v]! < rank[root]!) root = v;
      maxDepth = Math.max(maxDepth, level - elevation[v]!);
      for (const to of neighbors(v)) {
        if (lakeByVertex[to] !== -1 || !wet(to) || surface[to] !== level) continue;
        lakeByVertex[to] = id; members.push(to);
      }
    }
    const spillTo = downstream[root]!;
    if (spillTo < 0 || lakeByVertex[spillTo] === id) throw new Error('Invalid depression spill');
    const queue = [root]; routed[root] = 1;
    for (let head = 0; head < queue.length; head++) {
      const v = queue[head]!;
      for (const to of neighbors(v)) {
        if (lakeByVertex[to] !== id || routed[to]) continue;
        downstream[to] = v; routed[to] = 1; queue.push(to);
      }
    }
    if (queue.length !== members.length) throw new Error('Incomplete lake routing');
    members.sort((a, b) => a - b);
    lakes.push(Object.freeze({ id, surface: level, vertices: Object.freeze(members),
      maxDepth, spillFrom: root, spillTo }));
  }

  // Vertex control area: half the incident cell width on each side.
  // The sum of areas is exactly width*height, even on partial last cells.
  const localRunoff: number[] = [];
  const indegree = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    const col = i % stride, row = Math.floor(i / stride);
    const left = col > 0 ? vertexX(i) - vertexX(i - 1) : 0;
    const right = col < columns ? vertexX(i + 1) - vertexX(i) : 0;
    const top = row > 0 ? vertexY(i) - vertexY(i - stride) : 0;
    const bottom = row < rows ? vertexY(i + stride) - vertexY(i) : 0;
    localRunoff.push((left + right) * (top + bottom) / 4 * (.25 + .75 * field.moisture[i]!));
    const to = downstream[i]!;
    if (to !== -1) indegree[to] = indegree[to]! + 1;
  }
  // Topological accumulation after lake routing, never recursion per vertex.
  // A cycle or incomplete basin is a hard failure, not a silent fallback.
  const flow = [...localRunoff], queue: number[] = [];
  for (let i = 0; i < n; i++) if (indegree[i] === 0) queue.push(i);
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head]!, to = downstream[i]!;
    if (to === -1) continue;
    flow[to] = flow[to]! + flow[i]!;
    indegree[to] = indegree[to]! - 1;
    if (indegree[to] === 0) queue.push(to);
  }
  if (queue.length !== n) throw new Error('Cyclic region drainage');

  const rivers: RegionRiverEdge[] = [];
  for (let i = 0; i < n; i++) {
    const to = downstream[i]!;
    if (to === -1 || flow[i]! < riverThreshold ||
      (lakeByVertex[i] !== -1 && lakeByVertex[i] === lakeByVertex[to])) continue;
    const kind = lakeByVertex[i] !== -1 ? 'outlet' : lakeByVertex[to] !== -1 ? 'inlet' : 'channel';
    rivers.push(Object.freeze({ from: i, to, flow: flow[i]!, kind }));
  }
  return Object.freeze({ version: field.version, seed: field.seed, bounds, cellSize, columns, rows, riverThreshold,
    surface: Object.freeze(surface), downstream: Object.freeze(downstream),
    localRunoff: Object.freeze(localRunoff), flow: Object.freeze(flow),
    lakeByVertex: Object.freeze(lakeByVertex), lakes: Object.freeze(lakes),
    rivers: Object.freeze(rivers), outlets: Object.freeze(outlets) });
}
