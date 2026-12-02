// MIT — #208 WG3a: ecology follows the same final replay surface.
import { describe, expect, it } from 'vitest';
import { buildRegionMacroGeography, deriveRegionStreamSeed, type RegionMacroGeography } from '../../src/game/world/macroGeography';
import { buildRegionReplayPassPlan } from '../../src/game/world/regionReplayPasses';
import { buildRegionBiomeField, sampleRegionBiome, REGION_BIOMES, REGION_LAND_BIOMES,
  BIOME_WATER_RADIUS, BIOME_SMALL_PATCH_AREA } from '../../src/game/world/regionBiomes';

const options={cellSize:20 as const,bedCellSize:10 as const,maxPasses:0,maxReplayPasses:0};
function flat(z: number,m: number,width=160,height=160): RegionMacroGeography {
  const f=buildRegionMacroGeography(42,{width,height});
  return {...f,elevation:f.elevation.map(()=>z),moisture:f.moisture.map(()=>m)};
}
function valley(): RegionMacroGeography {
  const f=buildRegionMacroGeography(42,{width:480,height:480});
  return {...f,elevation:f.elevation.map((_,i)=>120-Math.floor(i/7)*2+Math.abs(i%7-3)*20+(i<7?80:0)),
    moisture:f.moisture.map(()=>.5)};
}
const dryOptions={...options,riverThreshold:1e12,maxReplayBridges:0};

describe('#208 WG3a replay biome field',()=>{
  it('classifies five dry climate/elevation regimes without forcing arbitrary biome quotas',()=>{
    for(const [z,m,biome] of [[40,.12,'dry-scrub'],[40,.44,'meadow'],
      [40,.60,'woodland'],[40,.90,'deep-forest'],[330,.9,'highland']] as const){
      const s=buildRegionReplayPassPlan(flat(z,m),dryOptions).surface;
      const b=buildRegionBiomeField(s,42);
      expect(b.labels.every(id=>REGION_BIOMES[id]===biome)).toBe(true);
      expect(b.waterDistance.every(d=>d===BIOME_WATER_RADIUS)).toBe(true);
      const sample=sampleRegionBiome(b,{x:40,y:40})!;
      expect(sample.biome).toBe(biome);
      expect(sample.weights.reduce((a,v)=>a+v,0)).toBeCloseTo(1,12);
      expect(sample.weights[REGION_BIOMES.indexOf('wetland')]).toBe(0);
      expect(sample.weights.every(v=>Number.isFinite(v)&&v>=0&&v<=1)).toBe(true);
      const stats=b.coverage.find(c=>c.biome===biome)!;
      expect(stats.area).toBe(25600);expect(stats.fraction).toBe(1);
      expect(stats.patchCount).toBe(1);expect(stats.largestPatchArea).toBe(25600);
      expect(b.coverage.filter(c=>c.area>0)).toHaveLength(1);
    }
    expect(REGION_LAND_BIOMES).toHaveLength(6);
  });

  it('uses the exact water-reservation mask including bridge cells and an independent center-distance oracle',()=>{
    const s=buildRegionReplayPassPlan(valley(),{...options,riverThreshold:16000}).surface;
    const before=JSON.stringify(s),b=buildRegionBiomeField(s,42);
    const reserved=s.cells.filter(c=>c.river||c.lakeId!==-1||c.wetLakeIds.length>0);
    expect(reserved.length).toBeGreaterThan(0);
    expect(s.decks.length).toBeGreaterThan(0);
    for(const c of s.cells){
      const p={x:c.x+c.width/2,y:c.y+c.height/2},sample=sampleRegionBiome(b,p)!;
      const d=reserved.reduce((best,w)=>Math.min(best,
        Math.abs(p.x-w.x-w.width/2)+Math.abs(p.y-w.y-w.height/2)),BIOME_WATER_RADIUS);
      expect(sample.waterDistance).toBeCloseTo(d,10);
      expect(sample.biome=== 'water-reservation').toBe(c.river||c.lakeId!==-1||c.wetLakeIds.length>0);
      expect(sample.blocked).toBe(c.blocked);
      expect(sample.crossingReserved).toBe(!!(c.deckId||c.replayPassId));
      expect(sample.weights.reduce((a,v)=>a+v,0)).toBeCloseTo(1,12);
      if(sample.biome==='water-reservation')expect(sample.weights).toEqual([0,0,0,0,0,0,1]);
      expect(b.labels[c.id]).toBe(REGION_BIOMES.indexOf(sample.biome));
    }
    const deck=s.cells.find(c=>c.deckId&&c.river&&!c.blocked)!;
    expect(deck).toBeDefined();
    const bridge=sampleRegionBiome(b,{x:deck.x+1,y:deck.y+1})!;
    expect(bridge.biome).toBe('water-reservation');
    expect(bridge.crossingReserved).toBe(true);expect(bridge.blocked).toBe(false);
    expect(b.surface).toBe(s);expect(JSON.stringify(s)).toBe(before);
  });

  it('makes a low gentle moist river margin eligible for wetland without labeling reserved water as land',()=>{
    const f=buildRegionMacroGeography(42,{width:640,height:640});
    const field={...f,elevation:f.elevation.map((_,i)=>45-Math.floor(i/9)*2+Math.abs(i%9-4)*5),
      moisture:f.moisture.map(()=>.78)};
    const s=buildRegionReplayPassPlan(field,{...dryOptions,riverThreshold:12000}).surface;
    const b=buildRegionBiomeField(s,42);
    const wetlands=s.cells.filter(c=>REGION_BIOMES[b.labels[c.id]!]==='wetland');
    expect(wetlands.length).toBeGreaterThan(0);
    for(const c of wetlands){
      const p=sampleRegionBiome(b,{x:c.x+1,y:c.y+1})!;
      expect(c.river||c.wetLakeIds.length>0||c.lakeId!==-1).toBe(false);
      expect(p.waterDistance).toBeLessThan(BIOME_WATER_RADIUS);
      expect(p.reliefGrade).toBeLessThan(.18);
      expect(p.effectiveMoisture).toBeGreaterThanOrEqual(.48);
    }
  });

  it('accounts for exact clipped area and D4 patches rather than counting tiles as area',()=>{
    const s=buildRegionReplayPassPlan(flat(40,.44,95,65),dryOptions).surface;
    const b=buildRegionBiomeField(s,42),total=95*65;
    expect(b.coverage.reduce((a,c)=>a+c.area,0)).toBe(total);
    expect(b.coverage.reduce((a,c)=>a+c.fraction,0)).toBeCloseTo(1,12);
    expect(b.coverage.reduce((a,c)=>a+c.cellCount,0)).toBe(s.cells.length);
    const meadow=b.coverage.find(c=>c.biome==='meadow')!;
    expect(meadow.area).toBe(total);
    expect(meadow.patchCount).toBe(1);
    expect(meadow.largestPatchArea).toBe(total);
    expect(total).toBeLessThan(BIOME_SMALL_PATCH_AREA);
    expect(meadow.smallPatchCount).toBe(1);
    expect(meadow.smallPatchArea).toBe(total);
    expect(sampleRegionBiome(b,{x:94.99,y:64.99})!.cellId).toBe(69);
    for(const p of [{x:95,y:0},{x:0,y:65},{x:-1,y:0},{x:NaN,y:0}])
      expect(sampleRegionBiome(b,p)).toBeNull();
  });

  it('has deterministic immutable seed provenance and smoothly varying edge weights independent of terrain seed',()=>{
    const s=buildRegionReplayPassPlan(flat(40,.51,640,640),dryOptions).surface;
    const a=buildRegionBiomeField(s,7),again=buildRegionBiomeField(s,7),other=buildRegionBiomeField(s,8);
    expect(a.labels).toEqual(again.labels);expect(a.coverage).toEqual(again.coverage);
    expect(a.waterDistance).toEqual(other.waterDistance);
    expect(a.worldSeed).toBe(7);expect(a.terrainSeed).toBe(42);
    expect(a.biomeSeed).toBe(deriveRegionStreamSeed(7,'biomes'));
    expect(a.biomeSeed).not.toBe(other.biomeSeed);
    expect(other.surface).toBe(s);
    expect(a.labels).not.toEqual(other.labels);
    for(const v of [a,a.labels,a.waterDistance,a.coverage,a.coverage[0]!])expect(Object.isFrozen(v)).toBe(true);
    for(let x=5;x<635;x+=10){
      const p=sampleRegionBiome(a,{x,y:200})!,q=sampleRegionBiome(a,{x:x+10,y:200})!;
      expect(Math.abs(p.effectiveMoisture-q.effectiveMoisture)).toBeLessThan(.02);
    }
    expect(()=>buildRegionBiomeField(s,-1)).toThrow(RangeError);
    expect(()=>buildRegionBiomeField({...s,seed:43},7)).toThrow(Error);
  });

  it('accounts for all final replay areas and connected biome patches on a representative generated region',()=>{
    const s=buildRegionReplayPassPlan(buildRegionMacroGeography(198677718),{cellSize:20,bedCellSize:20}).surface;
    const b=buildRegionBiomeField(s,198677718);
    expect(b.coverage.reduce((sum,c)=>sum+c.area,0)).toBe(s.bounds.width*s.bounds.height);
    expect(b.coverage.reduce((sum,c)=>sum+c.blockedArea,0)).toBe(
      s.cells.reduce((sum,c)=>sum+(c.blocked?c.width*c.height:0),0));
    expect(b.coverage.reduce((sum,c)=>sum+c.crossingArea,0)).toBe(
      s.cells.reduce((sum,c)=>sum+(c.deckId||c.replayPassId?c.width*c.height:0),0));
    expect(b.coverage.filter(c=>c.area>0).length).toBeGreaterThan(3);
    for(const c of b.coverage){
      expect(c.largestPatchArea).toBeLessThanOrEqual(c.area);
      expect(c.smallPatchCount).toBeLessThanOrEqual(c.patchCount);
      expect(c.smallPatchArea).toBeLessThanOrEqual(c.area);
      if(c.area>0)expect(c.patchCount).toBeGreaterThan(0);
    }
  },30000);
});
