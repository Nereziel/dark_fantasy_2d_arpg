// MIT — #208 WG3c: explicit source provenance, compact terrain-weighted influence.
import { describe, expect, it } from 'vitest';
import { buildRegionMacroGeography } from '../../src/game/world/macroGeography';
import { buildRegionReplayPassPlan } from '../../src/game/world/regionReplayPasses';
import { buildRegionSurfaceBarriers } from '../../src/game/world/regionSurfaceGeometry';
import { buildRegionBiomeField, REGION_BIOMES } from '../../src/game/world/regionBiomes';
import { buildRegionSuitability } from '../../src/game/world/regionSuitability';
import { buildRegionPreviewRaster } from '../../src/game/world/regionPreviewGeometry';
import { buildRegionCorruptionField, canPlaceRegionCorruptionSource, sampleRegionCorruption,
  regionCorruptionBand, MAX_CORRUPTION_SOURCES, MAX_CORRUPTION_RADIUS, type RegionCorruptionSource } from '../../src/game/world/regionCorruption';

const opts={cellSize:20 as const,bedCellSize:10 as const,riverThreshold:1e12,maxPasses:0,maxReplayPasses:0,maxReplayBridges:0};
function fixture(width=240,height=240,slope=0){
  const f=buildRegionMacroGeography(42,{width,height});
  const elevation=f.elevation.map((_,i)=>40+slope*Math.min(width,(i%(f.columns+1))*f.cellSize));
  return buildRegionReplayPassPlan({...f,elevation,moisture:f.moisture.map(()=>.5)},opts).surface;
}
const source: RegionCorruptionSource={id:'crypt-a',kind:'crypt',point:{x:105,y:105},radius:100,strength:.8};
const falloff=(t:number)=>1-3*t*t+2*t*t*t;

describe('#208 WG3c source-driven corruption',()=>{
  it('has no ambient corruption without explicit sources, and preserves every owning field',()=>{
    const s=fixture(95,65),b=buildRegionBiomeField(s,42),snapshot=JSON.stringify(s);
    const f=buildRegionCorruptionField(b,[]);
    expect(f.biomes).toBe(b);
    expect(f.intensity.every(v=>v===0)).toBe(true);
    expect(f.dominantSource.every(v=>v===-1)).toBe(true);
    expect(f.coverage).toEqual([
      {band:'clean',cellCount:s.cells.length,area:95*65},
      {band:'trace',cellCount:0,area:0},{band:'blighted',cellCount:0,area:0},{band:'severe',cellCount:0,area:0}]);
    expect(f.sourceEvidence).toEqual([]);
    expect(sampleRegionCorruption(f,{x:94.99,y:64.99})).toEqual({cellId:69,intensity:0,band:'clean',sourceId:null,sourceKind:null});
    expect(sampleRegionCorruption(f,{x:95,y:0})).toBeNull();
    expect(sampleRegionCorruption(f,{x:0,y:NaN})).toBeNull();
    expect(Array.from(buildRegionPreviewRaster(s,'corruption',b,f).rgba)).toEqual(Array.from(buildRegionPreviewRaster(s,'biome-blend',b).rgba));
    expect(JSON.stringify(s)).toBe(snapshot);
  });

  it('matches compact Manhattan falloff on a flat lattice and exact clipped center distances',()=>{
    const b=buildRegionBiomeField(fixture(),42),f=buildRegionCorruptionField(b,[source]);
    for(const c of b.surface.cells){
      const x=c.x+c.width/2,y=c.y+c.height/2,d=Math.abs(x-105)+Math.abs(y-105);
      const p=sampleRegionCorruption(f,{x,y})!;
      expect(p.intensity).toBeCloseTo(d<100?.8*falloff(d/100):0,12);
      expect(p.sourceId).toBe(d<100?'crypt-a':null);
    }
    expect(sampleRegionCorruption(f,source.point)!.intensity).toBe(.8);
    expect(sampleRegionCorruption(f,{x:155,y:105})!.intensity).toBeCloseTo(.4,12);
    expect(sampleRegionCorruption(f,{x:205,y:105})!.intensity).toBe(0);
    const clipped=buildRegionBiomeField(fixture(95,65),42),g=buildRegionCorruptionField(clipped,[
      {...source,point:{x:85,y:55},radius:20}]);
    expect(sampleRegionCorruption(g,{x:92.5,y:62.5})!.intensity).toBeCloseTo(.8*falloff(15/20),12);
    expect(g.coverage.reduce((n,c)=>n+c.area,0)).toBe(95*65);
    expect(g.sourceEvidence[0]!.dominantArea).toBe(g.sourceEvidence[0]!.influencedArea);
  });

  it('attenuates influence on actual sloped ground and does not create collision changes',()=>{
    const s=fixture(240,240,.10),b=buildRegionBiomeField(s,42);
    const before=buildRegionSuitability(b),f=buildRegionCorruptionField(b,[{...source,radius:120}]);
    const a=sampleRegionCorruption(f,{x:155,y:105})!;
    expect(a.intensity).toBeCloseTo(.8*falloff((50+2*5)/120),12);
    const flat=buildRegionCorruptionField(buildRegionBiomeField(fixture(),42),[{...source,radius:120}]);
    expect(a.intensity).toBeLessThan(sampleRegionCorruption(flat,{x:155,y:105})!.intensity);
    expect(buildRegionSuitability(b).flags).toEqual(before.flags);
    expect(f.biomes.surface).toBe(s);
  });

  it('does not cross a reserved water wall, even if a bridge permits actor movement',()=>{
    const s=fixture(),cells=Object.freeze(s.cells.map(c=>Object.freeze({...c,
      ...(c.x>=120&&c.x<130?{river:true,blocked:c.y!==100,...(c.y===100?{deckId:'fixture-deck'}:{})}:{})})));
    const surface=Object.freeze({...s,cells,barriers:buildRegionSurfaceBarriers(cells,s.columns,s.rows)});
    const b=buildRegionBiomeField(surface,42),f=buildRegionCorruptionField(b,[{...source,radius:240}]);
    expect(canPlaceRegionCorruptionSource(b,{x:125,y:105})).toBe(false);
    expect(b.surface.cells.find(c=>c.deckId)!.blocked).toBe(false);
    for(const c of cells)if(c.x>=120)expect(f.intensity[c.id]).toBe(0);
    expect(sampleRegionCorruption(f,{x:115,y:105})!.intensity).toBeGreaterThan(0);
    expect(f.coverage.reduce((n,c)=>n+c.area,0)).toBe(240*240);
    const r=buildRegionPreviewRaster(surface,'corruption',b,f),blend=buildRegionPreviewRaster(surface,'biome-blend',b);
    for(const c of cells)if(REGION_BIOMES[b.labels[c.id]!] === 'water-reservation')
      expect(Array.from(r.rgba.slice(c.id*4,c.id*4+4))).toEqual(Array.from(blend.rgba.slice(c.id*4,c.id*4+4)));
    expect(()=>buildRegionCorruptionField(b,[{...source,point:{x:125,y:105}}])).toThrow(RangeError);
  });

  it('uses maximum composition and stable ID tie-break, not additive inflation or caller order',()=>{
    const b=buildRegionBiomeField(fixture(),42),a={...source,id:'a',kind:'ruin' as const},z={...source,id:'z'};
    const other={...source,id:'b',kind:'ritual' as const,point:{x:165,y:105},radius:120,strength:1};
    const left=buildRegionCorruptionField(b,[a]),right=buildRegionCorruptionField(b,[other]);
    const f=buildRegionCorruptionField(b,[z,other,a]),again=buildRegionCorruptionField(b,[a,z,other]);
    expect(f.sources.map(s=>s.id)).toEqual(['a','b','z']);
    expect(f.intensity).toEqual(again.intensity);expect(f.dominantSource).toEqual(again.dominantSource);
    expect(f.sourceEvidence).toEqual(again.sourceEvidence);
    expect(f.sourceEvidence[2]!.dominantArea).toBe(0);
    for(let i=0;i<f.intensity.length;i++)expect(f.intensity[i]).toBe(Math.max(left.intensity[i]!,right.intensity[i]!));
    expect(sampleRegionCorruption(f,source.point)!.sourceId).toBe('a');
    expect(sampleRegionCorruption(f,other.point)!.sourceKind).toBe('ritual');
    expect(f.sourceEvidence.reduce((n,c)=>n+c.dominantArea,0)).toBe(f.coverage.filter(c=>c.band!=='clean').reduce((n,c)=>n+c.area,0));
    for(const v of [f,f.intensity,f.dominantSource,f.sources,f.sources[0]!.point,f.coverage,f.sourceEvidence])expect(Object.isFrozen(v)).toBe(true);
    expect(regionCorruptionBand(.249)).toBe('trace');expect(regionCorruptionBand(.25)).toBe('blighted');expect(regionCorruptionBand(.65)).toBe('severe');
  });

  it('rejects invalid source inputs before propagation and rejects detached preview ownership',()=>{
    const b=buildRegionBiomeField(fixture(),42);
    for(const a of [{...source,id:''},{...source,radius:0},{...source,radius:MAX_CORRUPTION_RADIUS+1},
      {...source,strength:NaN},{...source,strength:0},{...source,strength:1.01},
      {...source,point:{x:-1,y:0}},{...source,point:{x:240,y:0}},{...source,point:{x:0,y:NaN}}])
      expect(()=>buildRegionCorruptionField(b,[a])).toThrow(RangeError);
    expect(()=>buildRegionCorruptionField(b,[source,source])).toThrow(RangeError);
    expect(()=>buildRegionCorruptionField(b,Array.from({length:MAX_CORRUPTION_SOURCES+1},(_,i)=>({...source,id:String(i)})))).toThrow(RangeError);
    const f=buildRegionCorruptionField(b,[source]),other=buildRegionBiomeField(b.surface,7);
    expect(()=>buildRegionPreviewRaster(b.surface,'corruption',b)).toThrow(Error);
    expect(()=>buildRegionPreviewRaster(b.surface,'corruption',other,f)).toThrow(Error);
    expect(()=>regionCorruptionBand(-1)).toThrow(RangeError);
  });
});
