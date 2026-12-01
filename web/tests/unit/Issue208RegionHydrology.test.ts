// MIT — #208 WG2b: drainage on the real shared macro vertex lattice.
import { describe, expect, it } from 'vitest';
import { buildRegionMacroGeography, type RegionMacroGeography } from '../../src/game/world/macroGeography';
import { buildRegionHydrology, type RegionHydrology } from '../../src/game/world/regionHydrology';

function fixture(rows: readonly (readonly number[])[]): RegionMacroGeography {
  const field = buildRegionMacroGeography(42, {
    width: (rows[0]!.length - 1) * 80, height: (rows.length - 1) * 80
  });
  return { ...field, elevation: rows.flat(), moisture: field.moisture.map(() => .5) };
}

function checkDrainage(field: RegionMacroGeography, hydro: RegionHydrology): void {
  const n = field.elevation.length, stride = field.columns + 1;
  const boundary = (i: number) => i % stride === 0 || i % stride === field.columns
    || Math.floor(i / stride) === 0 || Math.floor(i / stride) === field.rows;
  const balance = [...hydro.localRunoff];
  expect(hydro.downstream).toHaveLength(n);
  expect(hydro.surface).toHaveLength(n);
  expect(hydro.flow).toHaveLength(n);
  expect(hydro.lakeByVertex).toHaveLength(n);
  // Keep the exhaustive per-vertex checks cheap enough for the normal unit
  // gate; fail with the seed and vertex instead of allocating hundreds of
  // thousands of matcher objects. Small fixture expectations remain explicit.
  const require = (condition: boolean, label: string, vertex: number): void => {
    if (!condition) throw new Error('seed ' + field.seed + ', vertex ' + vertex + ': ' + label);
  };
  const membership = new Int32Array(n).fill(-1);
  for (const lake of hydro.lakes) {
    expect(lake.vertices.length).toBeGreaterThan(0);
    expect(lake.vertices).toEqual([...lake.vertices].sort((a, b) => a - b));
    expect(lake.vertices.filter(i => hydro.lakeByVertex[hydro.downstream[i]!] !== lake.id)).toEqual([lake.spillFrom]);
    expect(hydro.downstream[lake.spillFrom]).toBe(lake.spillTo);
    expect(hydro.surface[lake.spillTo]!).toBeLessThanOrEqual(lake.surface);
    expect(lake.maxDepth).toBe(Math.max(...lake.vertices.map(i => lake.surface - field.elevation[i]!)));
    for (const i of lake.vertices) {
      require(membership[i] === -1 && hydro.lakeByVertex[i] === lake.id
        && hydro.surface[i] === lake.surface && !boundary(i), 'lake membership/level', i);
      membership[i] = lake.id;
    }
  }
  const visited = new Uint8Array(n);
  // Independently check every path terminates at the boundary, with no cycle.
  for (let i = 0; i < n; i++) {
    let v = i;
    const path: number[] = [];
    while (v !== -1 && visited[v] !== 2) {
      require(v >= 0 && v < n && visited[v] === 0, 'invalid or cyclic route', v);
      visited[v] = 1; path.push(v); v = hydro.downstream[v]!;
    }
    for (const k of path) visited[k] = 2;
    require(hydro.surface[i]! >= field.elevation[i]!, 'surface below ground', i);
    const to = hydro.downstream[i]!;
    require(boundary(i) === (to === -1), 'boundary outlet', i);
    if (to !== -1) {
      require(to >= 0 && to < n, 'invalid downstream', i);
      require(Math.abs(i % stride - to % stride) + Math.abs(Math.floor(i / stride) - Math.floor(to / stride)) === 1,
        'nonadjacent downstream', i);
      require(hydro.surface[to]! <= hydro.surface[i]!, 'uphill flow', i);
      balance[to] = balance[to]! + hydro.flow[i]!;
    }
    require(membership[i] === hydro.lakeByVertex[i], 'unlisted or duplicate wet vertex', i);
    require(membership[i] === -1 ? hydro.surface[i] === field.elevation[i]
      : hydro.surface[i]! > field.elevation[i]!, 'wrong standing water depth', i);
    require(hydro.localRunoff[i]! > 0, 'nonpositive rainfall', i);
  }
  expect(hydro.outlets).toEqual(hydro.downstream.flatMap((to, i) => to === -1 ? [i] : []));
  for (let i = 0; i < n; i++) require(Math.abs(hydro.flow[i]! - balance[i]!) < .0000005, 'runoff balance', i);
  expect(hydro.outlets.reduce((sum, i) => sum + hydro.flow[i]!, 0))
    .toBeCloseTo(hydro.localRunoff.reduce((sum, value) => sum + value, 0), 5);
  const expectedRiverSources = hydro.downstream.flatMap((to, i) =>
    to !== -1 && hydro.flow[i]! >= hydro.riverThreshold
    && !(hydro.lakeByVertex[i] !== -1 && hydro.lakeByVertex[i] === hydro.lakeByVertex[to]) ? [i] : []);
  expect(hydro.rivers.map(river => river.from)).toEqual(expectedRiverSources);
  for (const river of hydro.rivers) {
    expect(river.to).toBe(hydro.downstream[river.from]);
    expect(river.flow).toBe(hydro.flow[river.from]);
    expect(river.kind).toBe(hydro.lakeByVertex[river.from] !== -1 ? 'outlet'
      : hydro.lakeByVertex[river.to] !== -1 ? 'inlet' : 'channel');
    if (river.kind === 'channel') expect(field.elevation[river.to]!).toBeLessThanOrEqual(field.elevation[river.from]!);
  }
}

describe('#208 WG2b regional hydrology', () => {
  it('fills only the actual depression to its lowest spill and publishes one lake outlet', () => {
    const field = fixture([
      [12,12,12,12,12],
      [12, 8, 8, 8,12],
      [ 2, 4, 1, 3,12],
      [12, 8, 8, 8,12],
      [12,12,12,12,12]
    ]);
    const hydro = buildRegionHydrology(field, { riverThreshold: 1 });
    checkDrainage(field, hydro);
    expect(hydro.lakes).toHaveLength(1);
    expect(hydro.lakes[0]).toMatchObject({ id: 0, surface: 4, vertices: [12, 13],
      maxDepth: 3, spillFrom: 12, spillTo: 11 });
    expect(hydro.surface[11]).toBe(4);
    expect(hydro.surface[10]).toBe(2);
    expect(hydro.rivers).toContainEqual({ from: 12, to: 11, flow: hydro.flow[12], kind: 'outlet' });
    expect(hydro.rivers.some(r => r.from === 13 && r.to === 12)).toBe(false);
  });

  it('drains a planar slope without inventing lakes and prefers the steepest downhill edge', () => {
    const field = fixture([
      [9,7,5,3], [10,8,6,4], [11,9,7,5], [12,10,8,6]
    ]);
    const hydro = buildRegionHydrology(field, { riverThreshold: 1 });
    checkDrainage(field, hydro);
    expect(hydro.lakes).toEqual([]);
    expect(hydro.surface).toEqual(field.elevation);
    expect(hydro.downstream[5]).toBe(6);
    expect(hydro.downstream[6]).toBe(7);
  });

  it('routes flat terrain to an open edge without imaginary depth, loops or fallback', () => {
    const field = fixture(Array.from({ length: 7 }, () => Array(7).fill(20)));
    const hydro = buildRegionHydrology(field, { riverThreshold: 1 });
    checkDrainage(field, hydro);
    expect(hydro.lakes).toEqual([]);
    expect(hydro.surface).toEqual(field.elevation);
    expect(buildRegionHydrology(field, { riverThreshold: 1 })).toEqual(hydro);
  });

  it('keeps disconnected equal-height basins separate and uses the lowest saddle', () => {
    const field = fixture([
      [9,9,9,9,9,9,9],
      [9,7,7,7,7,7,9],
      [2,4,1,7,2,5,3],
      [9,7,7,7,7,7,9],
      [9,9,9,9,9,9,9]
    ]);
    const hydro = buildRegionHydrology(field, { riverThreshold: 1 });
    checkDrainage(field, hydro);
    expect(hydro.lakes.map(lake => ({ surface: lake.surface, vertices: lake.vertices })))
      .toEqual([{ surface: 4, vertices: [16] }, { surface: 5, vertices: [18] }]);
  });

  it('matches an independent minimum-escape-elevation solver on small irregular terrains', () => {
    // Slow relaxation oracle, deliberately independent of the production
    // priority queue. Each vertex minimizes the maximum height along a
    // cardinal path to an open edge. At most N-1 edges are ever necessary.
    for (let sample = 0; sample < 12; sample++) {
      const field = fixture(Array.from({ length: 7 }, (_, y) =>
        Array.from({ length: 6 }, (_, x) => (Math.imul(x + 3, 73 + sample * 17)
          ^ Math.imul(y + 5, 151 + sample * 31) ^ Math.imul(x * y + 7, 37)) % 23)));
      const stride = field.columns + 1, n = field.elevation.length;
      let escape = field.elevation.map((height, i) => i % stride === 0 || i % stride === field.columns
        || Math.floor(i / stride) === 0 || Math.floor(i / stride) === field.rows ? height : Infinity);
      for (let pass = 0; pass < n; pass++) {
        const previous = escape;
        escape = previous.map((height, i) => {
          const x = i % stride, y = Math.floor(i / stride);
          if (x === 0 || x === field.columns || y === 0 || y === field.rows) return height;
          return Math.min(height, Math.max(field.elevation[i]!,
            Math.min(previous[i - 1]!, previous[i + 1]!, previous[i - stride]!, previous[i + stride]!)));
        });
      }
      const hydro = buildRegionHydrology(field, { riverThreshold: 1 });
      expect(hydro.surface).toEqual(escape);
      checkDrainage(field, hydro);
    }
  });

  it('conserves area-weighted rainfall at partial edges and follows the exact owner geometry', () => {
    const base = buildRegionMacroGeography(42, { width: 215, height: 95 });
    const field = { ...base, moisture: base.moisture.map(() => 1) };
    const hydro = buildRegionHydrology(field);
    checkDrainage(field, hydro);
    expect(hydro.localRunoff.reduce((sum, value) => sum + value, 0)).toBeCloseTo(215 * 95, 8);
    expect(hydro.bounds).toEqual(base.bounds);
    expect(hydro.localRunoff.at(-1)).toBe(55 * 15 / 4);
    expect(hydro.outlets).toContain(base.elevation.length - 1);
    const tiny = buildRegionMacroGeography(42, { width: 1, height: 1 });
    checkDrainage(tiny, buildRegionHydrology(tiny));
  });

  it('produces deterministic, immutable regional rivers and basin candidates across pilot seeds', () => {
    for (const seed of [0, 1, 42, 123, 65535, 0xffffffff]) {
      const field = buildRegionMacroGeography(seed);
      const before = JSON.stringify(field);
      const hydro = buildRegionHydrology(field);
      checkDrainage(field, hydro);
      expect(buildRegionHydrology(field)).toEqual(hydro);
      expect(JSON.stringify(field)).toBe(before);
      expect(hydro.seed).toBe(seed);
      expect(hydro.version).toBe(field.version);
      expect(hydro.rivers.length).toBeGreaterThan(10);
      expect(hydro.rivers.length).toBeLessThan(field.elevation.length / 2);
      expect(hydro.lakes.every(lake => lake.maxDepth > 0)).toBe(true);
      for (const value of [hydro, hydro.bounds, hydro.surface, hydro.downstream, hydro.flow,
        hydro.localRunoff, hydro.lakeByVertex, hydro.lakes, hydro.rivers, hydro.outlets,
        ...hydro.lakes.flatMap(lake => [lake, lake.vertices]), ...hydro.rivers])
        expect(Object.isFrozen(value)).toBe(true);
      console.log('[hydrology-pilot] ' + JSON.stringify({ seed, vertices: field.elevation.length,
        rivers: hydro.rivers.length, lakes: hydro.lakes.length,
        wetVertices: hydro.lakeByVertex.filter(id => id >= 0).length,
        riverOutlets: hydro.outlets.filter(i => hydro.flow[i]! >= hydro.riverThreshold).length,
        peakFlow: Math.max(...hydro.flow) }));
    }
    expect(buildRegionHydrology(buildRegionMacroGeography(42)).downstream)
      .not.toEqual(buildRegionHydrology(buildRegionMacroGeography(123)).downstream);
  });

  it('changes only the channel selection when the runoff threshold changes', () => {
    const field = buildRegionMacroGeography(42);
    const a = buildRegionHydrology(field, { riverThreshold: 100000 });
    const b = buildRegionHydrology(field, { riverThreshold: 300000 });
    expect(b.rivers.length).toBeLessThan(a.rivers.length);
    expect(b.rivers.every(r => a.rivers.some(other => other.from === r.from && other.to === r.to))).toBe(true);
    expect(a.downstream).toEqual(b.downstream);
    expect(a.surface).toEqual(b.surface);
    expect(a.lakes).toEqual(b.lakes);
    expect(a.flow).toEqual(b.flow);
  });

  it('rejects malformed or oversized fields and nonpositive thresholds', () => {
    const field = buildRegionMacroGeography(42);
    for (const invalid of [
      { ...field, bounds: { width: 20000, height: 20000 } },
      { ...field, columns: 0 }, { ...field, rows: 2 },
      { ...field, cellSize: 40 }, { ...field, seed: -1 },
      { ...field, elevation: field.elevation.slice(1) },
      { ...field, elevation: [NaN, ...field.elevation.slice(1)] },
      { ...field, elevation: [-1, ...field.elevation.slice(1)] },
      { ...field, moisture: [2, ...field.moisture.slice(1)] },
      { ...field, moisture: field.moisture.slice(1) }
    ]) expect(() => buildRegionHydrology(invalid)).toThrow(RangeError);
    for (const riverThreshold of [0, -1, NaN, Infinity])
      expect(() => buildRegionHydrology(field, { riverThreshold })).toThrow(RangeError);
  });
});
