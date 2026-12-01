// MIT — #208 WG2c3e: refined drainage uses the same priority flood and exact pass heights.
import { describe, expect, it } from 'vitest';
import { buildRegionMacroGeography, type RegionMacroGeography } from '../../src/game/world/macroGeography';
import { buildRegionHydrology, buildRegionDrainageGrid, type RegionDrainageGrid } from '../../src/game/world/regionHydrology';
import { auditRegionRefinedDrainage } from '../../src/game/world/regionRefinedDrainageAudit';
import { auditRegionPassHydrology } from '../../src/game/world/regionPassHydrologyAudit';

describe('#208 WG2c3e bounded refined drainage',()=>{
  it('retains the original macro entry point and rejects refined or oversized macro input',()=>{
    const field=buildRegionMacroGeography(42,{width:95,height:65});
    expect(buildRegionDrainageGrid({...field,cellSize:80})).toEqual(buildRegionHydrology(field));
    expect(()=>buildRegionHydrology({...field,cellSize:20})).toThrow(RangeError);
    expect(()=>buildRegionDrainageGrid({...field,cellSize:30} as unknown as RegionDrainageGrid)).toThrow(RangeError);
    expect(()=>buildRegionDrainageGrid({...field,bounds:{width:10000,height:10000},cellSize:10,
      columns:1000,rows:1000})).toThrow(RangeError);
  });

  it('preserves exact clipped-area runoff and acyclic drainage at all diagnostic resolutions',()=>{
    for(const cellSize of [10,20,40] as const){
      const bounds={width:95,height:65},columns=Math.ceil(bounds.width/cellSize),rows=Math.ceil(bounds.height/cellSize);
      const n=(columns+1)*(rows+1),stride=columns+1;
      const field=buildRegionMacroGeography(42,bounds);
      const grid: RegionDrainageGrid={version:field.version,seed:42,bounds,cellSize,columns,rows,
        elevation:Array.from({length:n},(_,i)=>200-Math.min(i%stride*cellSize,bounds.width)-Math.min(Math.floor(i/stride)*cellSize,bounds.height)),
        moisture:new Array<number>(n).fill(1)};
      const h=buildRegionDrainageGrid(grid,{riverThreshold:100});
      expect(h.localRunoff.reduce((a,b)=>a+b,0)).toBeCloseTo(bounds.width*bounds.height,8);
      expect(h.outlets.reduce((sum,id)=>sum+h.flow[id]!,0)).toBeCloseTo(bounds.width*bounds.height,8);
      expect(h.lakes).toEqual([]);
      expect(h.downstream).toHaveLength(n);
      for(let id=0;id<n;id++){
        let at=id,steps=0;
        while(h.downstream[at]!==-1){
          const to=h.downstream[at]!;
          expect(Math.abs(to%stride-at%stride)+Math.abs(Math.floor(to/stride)-Math.floor(at/stride))).toBe(1);
          expect(h.surface[to]!).toBeLessThanOrEqual(h.surface[at]!);
          at=to;
          if(++steps>n)throw Error('Cycle in refined drainage');
        }
        expect(h.outlets.includes(at)).toBe(true);
      }
    }
  });

  it('does not silently coarsen or exceed the requested diagnostic vertex budget',()=>{
    const field=buildRegionMacroGeography(42,{width:95,height:65});
    expect(()=>auditRegionRefinedDrainage(field,{cellSize:10,drainageCellSize:20})).toThrow(RangeError);
    expect(()=>auditRegionRefinedDrainage(field,{drainageCellSize:80 as unknown as 40})).toThrow(RangeError);
    const a=auditRegionRefinedDrainage(field,{cellSize:40,drainageCellSize:10,maxPasses:0});
    expect(a).toMatchObject({cellSize:10,columns:10,rows:7,vertexCount:88,passCount:0,
      changedElevationVertexCount:0,sampledNetworkUnchanged:true});
    expect(a.originalOutletRunoff).toBeCloseTo(a.totalRunoff,8);
    expect(a.replayOutletRunoff).toBeCloseTo(a.totalRunoff,8);
  });

  it('detects changed refined drainage where macro replay misses a graded ridge',()=>{
    const f=buildRegionMacroGeography(42,{width:640,height:640});
    const field: RegionMacroGeography={...f,elevation:f.elevation.map((_,i)=>i%9===4?40:0),
      moisture:f.moisture.map(()=>.5)};
    const options={cellSize:20 as const,riverThreshold:1e12};
    const original=JSON.stringify(field);
    const coarse=auditRegionPassHydrology(field,options);
    const fine=auditRegionRefinedDrainage(field,options);
    expect(coarse.macroNetworkUnchanged).toBe(true);
    expect(fine).toMatchObject({passCount:1,vertexCount:1089,changedElevationVertexCount:63,
      changedDownstreamVertexCount:39,changedFlowVertexCount:136,changedOutletFlowCount:5,
      sampledNetworkUnchanged:false});
    expect(fine.originalOutletRunoff).toBeCloseTo(fine.totalRunoff,8);
    expect(fine.replayOutletRunoff).toBeCloseTo(fine.totalRunoff,8);
    expect(JSON.stringify(field)).toBe(original);
  },30000);

  it('replays a real graded pass on 20 and 10 unit lattices without mutating its field',()=>{
    const field=buildRegionMacroGeography(774553914);
    const original=JSON.stringify(field);
    for(const drainageCellSize of [20,10] as const){
      const a=auditRegionRefinedDrainage(field,{cellSize:20,drainageCellSize});
      expect(a).toMatchObject({passCount:1,changedDownstreamVertexCount:0,changedFlowVertexCount:0,
        newlyWetPassVertexCount:0,addedRiverEdgesTouchingPass:0,changedRiverStageVertexCount:0,
        lakeGeometryUnchanged:true,sampledNetworkUnchanged:true});
      expect(a.changedElevationVertexCount).toBe(drainageCellSize===20?99:437);
      expect(a.vertexCount).toBe(drainageCellSize===20?69841:278281);
      expect(Math.abs(a.originalOutletRunoff-a.totalRunoff)).toBeLessThan(1e-5);
      expect(Math.abs(a.replayOutletRunoff-a.totalRunoff)).toBeLessThan(1e-5);
      expect(Object.isFrozen(a)).toBe(true);
    }
    expect(JSON.stringify(field)).toBe(original);
  },30000);
});
