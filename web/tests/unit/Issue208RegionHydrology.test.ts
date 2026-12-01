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
  const visited = new Uint8Array(n);
  // Independently check every path terminates at the boundary, with no cycle.
  for (let i = 0; i < n; i++) {
    let v = i;
    const path: number[] = [];
    while (v !== -1 && visited[v] !== 2) {
      expect(visited[v]).toBe(0);
      visited[v] = 1; path.push(v); v = hydro.downstream[v]!;
    }
    for (const k of path) visited[k] = 2;
    expect(hydro.surface[i]!).toBeGreaterThanOrEqual(field.elevation[i]!);
    const to = hydro.downstream[i]!;
    if (boundary(i)) expect(to).toBe(-1);
    else {
      expect(to).toBeGreaterThanOrEqual(0);
      expect(to).toBeLessThan(n);
      expect(Math.abs(i % stride - to % stride) + Math.abs(Math.floor(i / stride) - Math.floor(to / stride))).toBe(1);
      expect(hydro.surface[to]!).toBeLessThanOrEqual(hydro.surface[i]!);
      balance[to] = balance[to]! + hydro.flow[i]!;
    }
    if (hydro.lakeByVertex[i] === -1) expect(hydro.surface[i]).toBe(field.elevation[i]);
    else expect(hydro.surface[i]!).toBeGreaterThan(field.elevation[i]!);
    expect(hydro.localRunoff[i]!).toBeGreaterThan(0);
  }
  expect(hydro.outlets).toEqual(hydro.downstream.flatMap((to, i) => to === -1 ? [i] : []));
  for (let i = 0; i < n; i++) expect(hydro.flow[i]).toBeCloseTo(balance[i]!, 6);
  expect(hydro.outlets.reduce((sum, i) => sum + hydro.flow[i]!, 0))
    .toBeCloseTo(hydro.localRunoff.reduce((sum, value) => sum + value, 0), 5);
  for (const lake of hydro.lakes) {
    expect(lake.vertices.length).toBeGreaterThan(0);
    expect(lake.vertices).toEqual([...lake.vertices].sort((a, b) => a - b));
    expect(lake.vertices.filter(i => hydro.lakeByVertex[hydro.downstream[i]!] !== lake.id)).toEqual([lake.spillFrom]);
    expect(hydro.downstream[lake.spillFrom]).toBe(lake.spillTo);
    expect(hydro.surface[lake.spillTo]!).toBeLessThanOrEqual(lake.surface);
    expect(lake.maxDepth).toBe(Math.max(...lake.vertices.map(i => lake.surface - field.elevation[i]!)));
    for (const i of lake.vertices) {
      expect(hydro.lakeByVertex[i]).toBe(lake.id);
      expect(hydro.surface[i]).toBe(lake.surface);
      expect(boundary(i)).toBe(false);
    }
  }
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
