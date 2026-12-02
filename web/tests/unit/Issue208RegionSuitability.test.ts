// MIT — #208 WG3b: contextual candidates and derived biome preview.
import { describe, expect, it } from 'vitest';
import { buildRegionMacroGeography, type RegionMacroGeography } from '../../src/game/world/macroGeography';
import { buildRegionReplayPassPlan, type ReplayPassSurface } from '../../src/game/world/regionReplayPasses';
import { buildRegionBiomeField, sampleRegionBiome, REGION_BIOMES, type RegionBiomeField } from '../../src/game/world/regionBiomes';
import { buildRegionSuitability, sampleRegionSuitability, REGION_SITE_FLAGS, REGION_SITE_KINDS, REGION_SITE_POLICY, type RegionSiteKind } from '../../src/game/world/regionSuitability';
import { buildRegionPreviewRaster, REGION_BIOME_PALETTE } from '../../src/game/world/regionPreviewGeometry';
import { createZoneNavigation, ACTOR_RADIUS } from '../../src/game/world/navigation';

const opts={cellSize:20 as const,bedCellSize:10 as const,maxPasses:0,maxReplayPasses:0};
function flat(z: number,m: number,width=240,height=240): RegionMacroGeography {
  const f=buildRegionMacroGeography(42,{width,height});
  return {...f,elevation:f.elevation.map(()=>z),moisture:f.moisture.map(()=>m)};
}
function dry(z: number,m: number,width=240,height=240): ReplayPassSurface {
  return buildRegionReplayPassPlan(flat(z,m,width,height),{...opts,riverThreshold:1e12,maxReplayBridges:0}).surface;
}
function valley(): ReplayPassSurface {
  const f=buildRegionMacroGeography(42,{width:480,height:480});
  const field={...f,elevation:f.elevation.map((_,i)=>120-Math.floor(i/7)*2+Math.abs(i%7-3)*20+(i<7?80:0)),
    moisture:f.moisture.map(()=>.5)};
  return buildRegionReplayPassPlan(field,{...opts,riverThreshold:16000}).surface;
}
function oracle(field: RegionBiomeField,kind: Exclude<RegionSiteKind,'road'>,x: number,y: number): boolean {
  const s=field.surface,p=REGION_SITE_POLICY[kind],r=p.radius;
  if(x-r<0||y-r<0||x+r>s.bounds.width||y+r>s.bounds.height)return false;
  return !s.cells.some(c=>{
    if(c.x>=x+r||c.x+c.width<=x-r||c.y>=y+r||c.y+c.height<=y-r)return false;
    const biome=REGION_BIOMES[field.labels[c.id]!]!;
    return c.blocked||c.river||c.lakeId!==-1||c.wetLakeIds.length>0||!!(c.deckId||c.replayPassId)||
      c.maxSlope>p.maxGrade||field.waterDistance[c.id]!<p.minWaterDistance||
      (kind==='settlement'&&!['dry-scrub','meadow','woodland'].includes(biome))||
      (kind==='camp'&&['highland','wetland'].includes(biome));
  });
}
describe('#208 WG3b contextual sample suitability',()=>{
  it('requires the complete footprint, respects exact edge tangency, and distinguishes a sample from the clicked point',()=>{
    const s=dry(40,.44),b=buildRegionBiomeField(s,42),f=buildRegionSuitability(b);
    const count=(kind: RegionSiteKind)=>f.coverage.find(c=>c.kind===kind)!.sampleCount;
    expect(count('settlement')).toBe(4);
    expect(count('camp')).toBe(16);
    expect(count('exploration')).toBe(36);
    expect(count('road')).toBe(36);
    expect(f.coverage.every(c=>c.patchCount===1&&c.sampleCount===c.mainComponentSampleCount)).toBe(true);
    expect(sampleRegionSuitability(f,{x:81,y:83})!.center).toEqual({x:100,y:100});
    expect(sampleRegionSuitability(f,{x:81,y:83})!.kinds).toEqual([...REGION_SITE_KINDS]);
    expect(sampleRegionSuitability(f,{x:0,y:0})!.kinds).toEqual(['exploration','road']);
    expect(sampleRegionSuitability(f,{x:240,y:0})).toBeNull();
    expect(sampleRegionSuitability(f,{x:0,y:NaN})).toBeNull();
    expect(Object.isFrozen(f.flags)).toBe(true);
    expect(Object.isFrozen(f.coverage)).toBe(true);
    expect(f.biomes).toBe(b);
  });
  it('excludes unsuitable ecological contexts without making them impassable',()=>{
    const forest=buildRegionSuitability(buildRegionBiomeField(dry(40,.92),42));
    const high=buildRegionSuitability(buildRegionBiomeField(dry(330,.8),42));
    expect(forest.coverage.find(c=>c.kind==='settlement')!.sampleCount).toBe(0);
    expect(forest.coverage.find(c=>c.kind==='camp')!.sampleCount).toBe(16);
    expect(high.coverage.find(c=>c.kind==='settlement')!.sampleCount).toBe(0);
    expect(high.coverage.find(c=>c.kind==='camp')!.sampleCount).toBe(0);
    expect(high.coverage.find(c=>c.kind==='exploration')!.sampleCount).toBe(36);
    expect(high.coverage.find(c=>c.kind==='road')!.sampleCount).toBe(36);
  });
  it('matches an independent exact footprint and runtime occupancy oracle, including water under decks and clipped cells',()=>{
    for(const s of [valley(),dry(40,.44,215,173)]){
      const b=buildRegionBiomeField(s,42),snapshot=JSON.stringify(s),f=buildRegionSuitability(b);
      const nav=createZoneNavigation(s.bounds,s.barriers),g=f.connectivity;
      let deckRoadNodes=0;
      for(let i=0;i<f.flags.length;i++){
        const x=i%g.columns*g.sampleSize,y=Math.floor(i/g.columns)*g.sampleSize;
        const p={x:x+Math.min(g.sampleSize,s.bounds.width-x)/2,y:y+Math.min(g.sampleSize,s.bounds.height-y)/2};
        const can=nav.canOccupy(p,ACTOR_RADIUS,s.barriers);
        expect(Boolean(f.flags[i]!&REGION_SITE_FLAGS.road)).toBe(can);
        for(const kind of ['settlement','camp','exploration'] as const)
          expect(Boolean(f.flags[i]!&REGION_SITE_FLAGS[kind])).toBe(can&&oracle(b,kind,p.x,p.y));
        if(can&&s.cells.some(c=>c.deckId&&c.river&&c.x<=p.x&&p.x<c.x+c.width&&c.y<=p.y&&p.y<c.y+c.height)){
          deckRoadNodes++;expect(f.flags[i]).toBe(REGION_SITE_FLAGS.road);
        }
      }
      if(s.decks.length)expect(deckRoadNodes).toBeGreaterThan(0);
      for(const stats of f.coverage){
        expect(stats.sampleCount).toBe(f.flags.filter(v=>v&REGION_SITE_FLAGS[stats.kind]).length);
        expect(stats.mainComponentSampleCount).toBeLessThanOrEqual(stats.sampleCount);
        expect(stats.largestPatchSampleCount).toBeLessThanOrEqual(stats.sampleCount);
        expect(stats.sampledArea).toBeLessThanOrEqual(s.bounds.width*s.bounds.height);
      }
      expect(buildRegionSuitability(b).flags).toEqual(f.flags);
      expect(JSON.stringify(s)).toBe(snapshot);
    }
  });
  it('does not count an inaccessible site in a disconnected component as part of the largest navigation component',()=>{
    const s=dry(40,.44,480,240),cells=s.cells.map(c=>Object.freeze({...c,blocked:c.x>=290&&c.x<330}));
    // Build exact shared barriers for an isolated diagnostic fixture.
    const barriers=[{id:'wall',x:290,y:0,width:40,height:240}];
    const split=Object.freeze({...s,cells:Object.freeze(cells),barriers:Object.freeze(barriers)});
    const f=buildRegionSuitability(buildRegionBiomeField(split,42));
    const road=f.coverage.find(c=>c.kind==='road')!;
    expect(f.connectivity.components.length).toBe(2);
    expect(road.mainComponentSampleCount).toBeLessThan(road.sampleCount);
    expect(road.patchCount).toBe(2);
    expect(road.mainComponentSampleCount).toBe(f.connectivity.largestComponentSampleCount);
  });
});

describe('#208 WG3b biome preview',()=>{
  it('renders exact dominant labels and normalized ecological color mixtures without changing water or collision pixels',()=>{
    const s=valley(),b=buildRegionBiomeField(s,42),snapshot=JSON.stringify(s);
    const categorical=buildRegionPreviewRaster(s,'biomes',b),mixed=buildRegionPreviewRaster(s,'biome-blend',b);
    const original=buildRegionPreviewRaster(s,'collision'),again=buildRegionPreviewRaster(s,'collision',b);
    expect(Array.from(original.rgba)).toEqual(Array.from(again.rgba));
    let mixedCells=0;
    const g=s.heightGrid,stride=s.columns+1;
    for(const c of s.cells){
      const pixel=Array.from(categorical.rgba.slice(c.id*4,c.id*4+4));
      expect(pixel).toEqual([...REGION_BIOME_PALETTE[b.labels[c.id]!]!,255]);
      const m=Array.from(mixed.rgba.slice(c.id*4,c.id*4+4));
      if(c.river||c.lakeId!==-1||c.wetLakeIds.length){expect(m).toEqual(pixel);continue;}
      const p=sampleRegionBiome(b,{x:c.x+c.width/2,y:c.y+c.height/2})!;
      const i=Math.floor(c.id/s.columns)*stride+c.id%s.columns;
      const a=g.elevation[i]!,z=g.elevation[i+1]!,d=g.elevation[i+stride]!,e=g.elevation[i+stride+1]!;
      const dx=((z-a)+(e-d))/(2*c.width),dy=((d-a)+(e-z))/(2*c.height);
      const shade=Math.max(.55,Math.min(1.25,1+(dx+dy)*.65));
      const rgb=new Uint8ClampedArray([0,1,2].map(channel=>p.weights.reduce((sum,w,k)=>sum+w*REGION_BIOME_PALETTE[k]![channel]!,0)*shade));
      expect(m).toEqual([...rgb,255]);
      if(m.some((v,i)=>v!==pixel[i]))mixedCells++;
    }
    expect(mixedCells).toBeGreaterThan(0);
    expect(()=>buildRegionPreviewRaster(s,'biomes')).toThrow(Error);
    expect(()=>buildRegionPreviewRaster(dry(40,.44),'biome-blend',b)).toThrow(Error);
    expect(JSON.stringify(s)).toBe(snapshot);
  });
});
