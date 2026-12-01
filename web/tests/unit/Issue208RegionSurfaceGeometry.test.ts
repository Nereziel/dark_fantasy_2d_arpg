// MIT — #208 WG2c1: shared preview water/slope geometry and barrier coverage.
import { describe, expect, it } from 'vitest';
import { buildRegionMacroGeography, sampleMacroGeography, type RegionMacroGeography } from '../../src/game/world/macroGeography';
import { createZoneNavigation } from '../../src/game/world/navigation';
import { buildRegionSurfaceGeometry, regionSurfaceCellAt, REGION_SURFACE_CELL_SIZE,
  type RegionSurfaceGeometry } from '../../src/game/world/regionSurfaceGeometry';

function fixture(rows: readonly (readonly number[])[]): RegionMacroGeography {
  const field = buildRegionMacroGeography(42, {
    width: (rows[0]!.length - 1) * 80, height: (rows.length - 1) * 80
  });
  return { ...field, elevation: rows.flat(), moisture: field.moisture.map(() => .5) };
}

const dry = { riverThreshold: 1e12 };

/** Rasterize the emitted rectangles independently: every blocked cell has
 * exactly one obstacle, and dry traversable cells have none. */
function checkCoverage(geometry: RegionSurfaceGeometry): void {
  const { columns, rows, cellSize, bounds, cells, barriers } = geometry;
  const coverage = new Uint8Array(cells.length);
  for (const rect of barriers) {
    if (rect.x < 0 || rect.y < 0 || rect.width <= 0 || rect.height <= 0
      || rect.x + rect.width > bounds.width || rect.y + rect.height > bounds.height
      || rect.x % cellSize !== 0 || rect.y % cellSize !== 0)
      throw Error('Invalid surface obstacle ' + rect.id);
    for (let y = rect.y; y < rect.y + rect.height; y += cellSize) {
      for (let x = rect.x; x < rect.x + rect.width; x += cellSize) {
        const i = Math.floor(y / cellSize) * columns + Math.floor(x / cellSize);
        const cell = cells[i]!;
        if (!cell || x + cell.width > rect.x + rect.width || y + cell.height > rect.y + rect.height)
          throw Error('Noncanonical barrier coverage ' + rect.id);
        coverage[i] = coverage[i]! + 1;
      }
    }
  }
  expect(new Set(barriers.map(rect => rect.id)).size).toBe(barriers.length);
  expect(cells).toHaveLength(columns * rows);
  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i]!;
    if (cell.id !== i || cell.x !== i % columns * cellSize
      || cell.y !== Math.floor(i / columns) * cellSize
      || cell.width !== Math.min(cellSize, bounds.width - cell.x)
      || cell.height !== Math.min(cellSize, bounds.height - cell.y)
      || cell.blocked !== (cell.lakeId !== -1 || cell.river || cell.steep)
      || coverage[i] !== Number(cell.blocked))
      throw Error('Surface mask/obstacle disagreement at cell ' + i);
    if (regionSurfaceCellAt(geometry, { x: cell.x + cell.width / 2, y: cell.y + cell.height / 2 }) !== cell)
      throw Error('Surface point lookup disagreement at cell ' + i);
  }
  expect(cells.reduce((sum, cell) => sum + cell.width * cell.height, 0)).toBe(bounds.width * bounds.height);
}

function checkLakeCores(field: RegionMacroGeography, geometry: RegionSurfaceGeometry): void {
  const represented = new Set<number>();
  for (const cell of geometry.cells) {
    if (cell.lakeId === -1) continue;
    const lake = geometry.hydrology.lakes[cell.lakeId]!;
    represented.add(lake.id);
    const heights = [
      { x: cell.x, y: cell.y },
      { x: cell.x + cell.width, y: cell.y },
      { x: cell.x, y: cell.y + cell.height },
      { x: cell.x + cell.width, y: cell.y + cell.height }
    ].map(p => sampleMacroGeography(field, p)!.elevation);
    if (Math.max(...heights) > lake.surface + 1e-8 || Math.min(...heights) >= lake.surface)
      throw Error('Lake core covers dry/high ground at cell ' + cell.id);
  }
  expect(geometry.unrepresentedLakeIds).toEqual(geometry.hydrology.lakes
    .filter(lake => !represented.has(lake.id)).map(lake => lake.id));
}

describe('#208 WG2c1 region surface geometry', () => {
  it('uses the maximum local gradient, blocks steep slopes, and emits exact merged obstacles', () => {
    const field = fixture([[0,80,80],[0,80,80],[0,80,80]]);
    const geometry = buildRegionSurfaceGeometry(field, { ...dry, maxSlope: .45 });
    expect(REGION_SURFACE_CELL_SIZE).toBe(40);
    expect(geometry.cells.filter(cell => cell.steep)).toHaveLength(8);
    expect(geometry.cells.every(cell => cell.maxSlope === (cell.x < 80 ? 1 : 0))).toBe(true);
    expect(geometry.barriers).toEqual([{ id: 'surface-barrier/0/0', x: 0, y: 0, width: 80, height: 160 }]);
    expect(geometry.hydrology.lakes).toEqual([]);
    expect(geometry.rivers).toEqual([]);
    checkCoverage(geometry);
    const nav = createZoneNavigation(geometry.bounds, geometry.barriers);
    expect(nav.canOccupy({ x: 40, y: 80 }, 0)).toBe(false);
    expect(nav.canOccupy({ x: 120, y: 80 }, 18)).toBe(true);
  });

  it('captures slope maxima of a bilinear patch, not just its center or a neighboring patch', () => {
    const field = fixture([[0,0],[0,80]]);
    const geometry = buildRegionSurfaceGeometry(field, { ...dry, maxSlope: 1 });
    const slopes = geometry.cells.map(cell => cell.maxSlope);
    expect(slopes[0]).toBeCloseTo(Math.hypot(.5,.5), 10);
    expect(slopes[1]).toBeCloseTo(Math.hypot(.5,1), 10);
    expect(slopes[2]).toBeCloseTo(Math.hypot(1,.5), 10);
    expect(slopes[3]).toBeCloseTo(Math.SQRT2, 10);
    expect(geometry.cells.map(cell => cell.steep)).toEqual([false,true,true,true]);
    checkCoverage(geometry);
  });

  it('publishes fully submerged lake-core rectangles at the actual spill level', () => {
    const field = fixture([
      [12,12,12,12,12], [12,8,1,2,12], [2,4,1,3,12],
      [12,8,1,2,12], [12,12,12,12,12]
    ]);
    const geometry = buildRegionSurfaceGeometry(field, dry);
    expect(geometry.hydrology.lakes).toHaveLength(1);
    expect(geometry.hydrology.lakes[0]!.surface).toBe(4);
    expect(geometry.cells.filter(cell => cell.lakeId === 0).length).toBeGreaterThan(0);
    expect(geometry.unrepresentedLakeIds).toEqual([]);
    checkLakeCores(field, geometry);
    checkCoverage(geometry);
    expect(regionSurfaceCellAt(geometry, { x: 5, y: 5 })?.lakeId).toBe(-1);
    const lakeCell = geometry.cells.find(cell => cell.lakeId === 0)!;
    const nav = createZoneNavigation(geometry.bounds, geometry.barriers);
    expect(nav.canOccupy({ x: lakeCell.x + 20, y: lakeCell.y + 20 }, 0)).toBe(false);
  });

  it('reports sub-resolution lake candidates instead of painting a high bank as water', () => {
    const field = fixture([[100,4,100],[100,3,100],[100,100,100]]);
    const geometry = buildRegionSurfaceGeometry(field, dry);
    expect(geometry.hydrology.lakes).toHaveLength(1);
    expect(geometry.hydrology.lakes[0]!.surface).toBe(4);
    expect(geometry.cells.every(cell => cell.lakeId === -1)).toBe(true);
    expect(geometry.unrepresentedLakeIds).toEqual([0]);
    checkLakeCores(field, geometry);
    checkCoverage(geometry);
  });

  it('does not connect diagonal depressions across an ambiguous bilinear saddle', () => {
    const field = fixture([
      [9,4,9,9], [9,1,7,9], [9,7,2,5], [9,9,9,9]
    ]);
    const geometry = buildRegionSurfaceGeometry(field, dry);
    expect(geometry.hydrology.lakes.map(lake => lake.surface)).toEqual([4,5]);
    const sharedPatch = geometry.cells.filter(cell => cell.x >= 80 && cell.x < 160
      && cell.y >= 80 && cell.y < 160);
    expect(sharedPatch).toHaveLength(4);
    expect(sharedPatch.every(cell => cell.lakeId === -1)).toBe(true);
    checkLakeCores(field, geometry);
    checkCoverage(geometry);
  });

  it('rasterizes real directed river reaches into a clipped conservative water mask', () => {
    const field = fixture([[9,7,5,3],[10,8,6,4],[11,9,7,5],[12,10,8,6]]);
    const geometry = buildRegionSurfaceGeometry(field, { riverThreshold: 2000 });
    expect(geometry.rivers.length).toBeGreaterThan(0);
    expect(geometry.rivers).toHaveLength(geometry.hydrology.rivers.length);
    for (let i = 0; i < geometry.rivers.length; i++) {
      const reach = geometry.rivers[i]!, edge = geometry.hydrology.rivers[i]!;
      const point = (index: number) => ({
        x: Math.min(field.bounds.width, index % (field.columns + 1) * field.cellSize),
        y: Math.min(field.bounds.height, Math.floor(index / (field.columns + 1)) * field.cellSize)
      });
      expect(reach).toMatchObject({ ...edge, start: point(edge.from), end: point(edge.to) });
      expect(reach.width).toBeGreaterThanOrEqual(28);
      expect(reach.width).toBeLessThanOrEqual(64);
      expect(geometry.hydrology.surface[reach.from]!).toBeGreaterThanOrEqual(geometry.hydrology.surface[reach.to]!);
      const center = { x: (reach.start.x + reach.end.x) / 2, y: (reach.start.y + reach.end.y) / 2 };
      expect(regionSurfaceCellAt(geometry, center)?.river).toBe(true);
    }
    const ordered = [...geometry.rivers].sort((a,b) => a.flow - b.flow);
    expect(ordered.every((reach,i) => i === 0 || reach.width >= ordered[i-1]!.width)).toBe(true);
    // Independent interval-distance oracle for the cardinal capsule/rectangle mask.
    for (const cell of geometry.cells) {
      const expected = geometry.rivers.some(reach => {
        const dx = Math.max(0, Math.min(reach.start.x, reach.end.x) - cell.x - cell.width,
          cell.x - Math.max(reach.start.x, reach.end.x));
        const dy = Math.max(0, Math.min(reach.start.y, reach.end.y) - cell.y - cell.height,
          cell.y - Math.max(reach.start.y, reach.end.y));
        return Math.hypot(dx, dy) < reach.width / 2;
      });
      expect(cell.river).toBe(expected);
    }
    checkCoverage(geometry);
  });

  it('uses exact partial area edges and half-open lookup, even for one-unit regions', () => {
    const field = buildRegionMacroGeography(42, { width: 215, height: 95 });
    const geometry = buildRegionSurfaceGeometry(field);
    expect([geometry.columns,geometry.rows]).toEqual([6,3]);
    expect(geometry.cells.at(-1)).toMatchObject({ x: 200, y: 80, width: 15, height: 15 });
    expect(regionSurfaceCellAt(geometry,{x:214.99,y:94.99})).toBe(geometry.cells.at(-1));
    for (const p of [{x:-1,y:0},{x:0,y:-1},{x:215,y:0},{x:0,y:95},{x:NaN,y:0},{x:0,y:Infinity}])
      expect(regionSurfaceCellAt(geometry,p)).toBeNull();
    checkCoverage(geometry);
    checkCoverage(buildRegionSurfaceGeometry(buildRegionMacroGeography(42,{width:1,height:1})));
  });

  it('replays immutable geometry, keeps the macro surface unchanged and accounts for every barrier cell', () => {
    for (const seed of [0,1,42,123,65535,0xffffffff]) {
      const field = buildRegionMacroGeography(seed);
      const before = JSON.stringify(field);
      const geometry = buildRegionSurfaceGeometry(field);
      // Exact serialized replay avoids per-property matcher overhead on large grids.
      expect(JSON.stringify(geometry)).toBe(JSON.stringify(buildRegionSurfaceGeometry(field)));
      expect(JSON.stringify(field)).toBe(before);
      expect(geometry.bounds).toEqual(field.bounds);
      expect(geometry.seed).toBe(seed);
      expect(geometry.version).toBe(field.version);
      expect(geometry.cells).toHaveLength(17325);
      expect(geometry.cells.some(cell => !cell.blocked)).toBe(true);
      expect(geometry.cells.some(cell => cell.blocked)).toBe(true);
      expect(geometry.rivers.length).toBeGreaterThan(0);
      checkLakeCores(field, geometry);
      checkCoverage(geometry);
      expect(Object.isFrozen(geometry)).toBe(true);
      for (const value of [geometry.bounds, geometry.cells, geometry.rivers, geometry.barriers,
        geometry.unrepresentedLakeIds, geometry.cells[0], geometry.rivers[0], geometry.rivers[0]!.start,
        geometry.rivers[0]!.end, geometry.barriers[0]]) expect(Object.isFrozen(value)).toBe(true);
      console.log('[surface-pilot] ' + JSON.stringify({seed,
        cells:geometry.cells.length, lakeCells:geometry.cells.filter(cell=>cell.lakeId!==-1).length,
        riverCells:geometry.cells.filter(cell=>cell.river).length,
        steepCells:geometry.cells.filter(cell=>cell.steep).length,
        blockedCells:geometry.cells.filter(cell=>cell.blocked).length, barriers:geometry.barriers.length,
        unrepresentedLakes:geometry.unrepresentedLakeIds.length}));
    }
  });

  it('changes the slope policy without changing hydrology or water geometry', () => {
    const field = buildRegionMacroGeography(42);
    const a = buildRegionSurfaceGeometry(field,{maxSlope:.3});
    const b = buildRegionSurfaceGeometry(field,{maxSlope:.8});
    expect(a.hydrology).toEqual(b.hydrology);
    expect(a.rivers).toEqual(b.rivers);
    expect(a.cells.map(cell=>[cell.lakeId,cell.river])).toEqual(b.cells.map(cell=>[cell.lakeId,cell.river]));
    expect(a.cells.filter(cell=>cell.steep).length).toBeGreaterThan(b.cells.filter(cell=>cell.steep).length);
    expect(b.cells.every((cell,i)=>!cell.blocked||a.cells[i]!.blocked)).toBe(true);
  });

  it('rejects invalid slopes and malformed macro geometry instead of silently dropping barriers', () => {
    const field = buildRegionMacroGeography(42);
    for (const maxSlope of [0,-1,NaN,Infinity])
      expect(()=>buildRegionSurfaceGeometry(field,{maxSlope})).toThrow(RangeError);
    expect(()=>buildRegionSurfaceGeometry(field,{riverThreshold:0})).toThrow(RangeError);
    expect(()=>buildRegionSurfaceGeometry({...field,elevation:field.elevation.slice(1)})).toThrow(RangeError);
    expect(()=>buildRegionSurfaceGeometry({...field,bounds:{width:20000,height:20000}})).toThrow(RangeError);
  });
});
