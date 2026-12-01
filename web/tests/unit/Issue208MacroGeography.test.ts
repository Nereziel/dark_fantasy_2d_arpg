// MIT — #208 WG2a: first isolated regional geography, not live activation.
import { describe, expect, it } from 'vitest';
import {
  REGION_GENERATOR_VERSION, REGION_PREVIEW_BOUNDS, MACRO_CELL_SIZE,
  deriveRegionStreamSeed, buildRegionMacroGeography, sampleMacroGeography,
  type RegionSeedStream
} from '../../src/game/world/macroGeography';

const streams: RegionSeedStream[] = ['elevation','moisture','hydrology','biomes',
  'settlements','roads','features','population','decoration'];
const seeds = [0, 1, 42, 123, 65535, 0xffffffff];

describe('#208 WG2a regional macro geography', () => {
  it('uses explicit, independent deterministic uint32 seed streams', () => {
    expect(REGION_GENERATOR_VERSION).toBe(2);
    for (const seed of seeds) {
      const first = streams.map(stream => deriveRegionStreamSeed(seed, stream));
      expect(new Set(first).size).toBe(streams.length);
      expect(first.every(value => Number.isInteger(value) && value >= 0 && value <= 0xffffffff)).toBe(true);
      expect([...streams].reverse().map(stream => deriveRegionStreamSeed(seed, stream)).reverse()).toEqual(first);
      expect(deriveRegionStreamSeed(seed, 'elevation')).not.toBe(deriveRegionStreamSeed((seed + 1) >>> 0, 'elevation'));
    }
    expect(() => deriveRegionStreamSeed(42, 'unknown' as RegionSeedStream)).toThrow(RangeError);
  });

  it('replays an immutable versioned field with exact Cartesian partial edges', () => {
    const bounds = { width: 6600, height: 4200 };
    const field = buildRegionMacroGeography(42, bounds);
    bounds.width = 800;
    expect(field.bounds).toEqual(REGION_PREVIEW_BOUNDS);
    expect(field.version).toBe(REGION_GENERATOR_VERSION);
    expect(field.seed).toBe(42);
    expect(field.cellSize).toBe(MACRO_CELL_SIZE);
    expect([field.columns, field.rows]).toEqual([83, 53]);
    expect(field.elevation).toHaveLength(84 * 54);
    expect(field.moisture).toHaveLength(84 * 54);
    expect(field).toEqual(buildRegionMacroGeography(42));
    for (const value of [field, field.bounds, field.elevation, field.moisture]) {
      expect(Object.isFrozen(value)).toBe(true);
    }
    expect(sampleMacroGeography(field, { x: 6600, y: 4200 })).toMatchObject({
      elevation: field.elevation.at(-1), moisture: field.moisture.at(-1)
    });
  });

  it('produces bounded nonflat coherent relief and independent moisture across pilot seeds', () => {
    for (const seed of seeds) {
      const field = buildRegionMacroGeography(seed);
      const n = field.elevation.length;
      const low = field.elevation.filter(value => value < 100).length / n;
      const high = field.elevation.filter(value => value > 200).length / n;
      const min = Math.min(...field.elevation), max = Math.max(...field.elevation);
      const wetMin = Math.min(...field.moisture), wetMax = Math.max(...field.moisture);
      let maxEdgeSlope = 0;
      const stride = field.columns + 1;
      for (let row = 0; row <= field.rows; row++) for (let col = 0; col <= field.columns; col++) {
        const i = row * stride + col;
        if (col < field.columns) {
          const width = Math.min(field.cellSize, field.bounds.width - col * field.cellSize);
          maxEdgeSlope = Math.max(maxEdgeSlope, Math.abs(field.elevation[i + 1]! - field.elevation[i]!) / width);
        }
        if (row < field.rows) {
          const height = Math.min(field.cellSize, field.bounds.height - row * field.cellSize);
          maxEdgeSlope = Math.max(maxEdgeSlope, Math.abs(field.elevation[i + stride]! - field.elevation[i]!) / height);
        }
      }
      console.log('[macro-pilot] ' + JSON.stringify({ seed, min, max, low, high, wetMin, wetMax, maxEdgeSlope }));
      expect(field.elevation.every(value => Number.isFinite(value) && value >= 0 && value <= 480)).toBe(true);
      expect(field.moisture.every(value => Number.isFinite(value) && value >= 0 && value <= 1)).toBe(true);
      // Pilot guardrails, not final biome proportions or movement thresholds.
      expect(min).toBeLessThan(80);
      expect(max).toBeGreaterThan(250);
      expect(low).toBeGreaterThan(.1);
      expect(high).toBeGreaterThan(.06);
      expect(wetMax - wetMin).toBeGreaterThan(.2);
      expect(maxEdgeSlope).toBeLessThan(1.0);
    }
  });

  it('varies the actual relief shape, not just decoration, between seeds', () => {
    const first = buildRegionMacroGeography(42);
    const second = buildRegionMacroGeography(123);
    const averageDelta = (a: readonly number[], b: readonly number[]) =>
      a.reduce((sum, value, i) => sum + Math.abs(value - b[i]!), 0) / a.length;
    expect(averageDelta(first.elevation, second.elevation)).toBeGreaterThan(25);
    expect(averageDelta(first.moisture, second.moisture)).toBeGreaterThan(.06);
    const high = first.elevation.map(value => value > 200);
    expect(high.filter((value, i) => value !== (second.elevation[i]! > 200)).length / high.length)
      .toBeGreaterThan(.08);
  });

  it('samples a continuous surface and reports world-space gradient rather than a tile label', () => {
    const field = buildRegionMacroGeography(42);
    for (const point of [{ x: 2195, y: 1371 }, { x: 4121, y: 2997 }, { x: 6579, y: 4187 }]) {
      const center = sampleMacroGeography(field, point)!;
      const dx = (sampleMacroGeography(field, { ...point, x: point.x + .01 })!.elevation
        - sampleMacroGeography(field, { ...point, x: point.x - .01 })!.elevation) / .02;
      const dy = (sampleMacroGeography(field, { ...point, y: point.y + .01 })!.elevation
        - sampleMacroGeography(field, { ...point, y: point.y - .01 })!.elevation) / .02;
      expect(center.slope).toBeCloseTo(Math.hypot(dx, dy), 7);
    }
    for (const point of [{ x: 2400, y: 1507 }, { x: 5119, y: 3200 }, { x: 6560, y: 4180 }]) {
      const a = sampleMacroGeography(field, { x: point.x - .001, y: point.y - .001 })!;
      const b = sampleMacroGeography(field, { x: point.x + .001, y: point.y + .001 })!;
      expect(Math.abs(a.elevation - b.elevation)).toBeLessThan(.004);
      expect(Math.abs(a.moisture - b.moisture)).toBeLessThan(.0001);
    }
    for (const point of [{x:-1,y:0},{x:0,y:-1},{x:6600.01,y:0},{x:0,y:4200.01},
      {x:NaN,y:0},{x:0,y:Infinity}]) expect(sampleMacroGeography(field, point)).toBeNull();
  });

  it('supports independent rectangular pilot bounds without extending partial edges', () => {
    const field = buildRegionMacroGeography(42, { width: 215, height: 95 });
    expect([field.columns, field.rows]).toEqual([3, 2]);
    expect(field.elevation).toHaveLength(12);
    expect(sampleMacroGeography(field, {x:215,y:95})?.elevation).toBe(field.elevation[11]);
    expect(sampleMacroGeography(field, {x:216,y:95})).toBeNull();
    expect(sampleMacroGeography(field, {x:215,y:96})).toBeNull();
    const tiny = buildRegionMacroGeography(42, {width:1,height:1});
    expect(tiny.elevation).toHaveLength(4);
    expect(Number.isFinite(sampleMacroGeography(tiny,{x:.5,y:.5})!.slope)).toBe(true);
  });

  it('rejects invalid seeds and excessive or invalid geometry without silent fallback', () => {
    for (const seed of [-1, 1.5, 0x100000000, NaN, Infinity])
      expect(() => buildRegionMacroGeography(seed)).toThrow(RangeError);
    for (const bounds of [{width:0,height:100},{width:100,height:-1},{width:80.5,height:100},
      {width:NaN,height:100},{width:20000,height:20000},{width:20001,height:1}])
      expect(() => buildRegionMacroGeography(42,bounds)).toThrow(RangeError);
  });
});
