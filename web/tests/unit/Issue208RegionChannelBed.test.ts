// MIT — #208 WG2c3g: continuous excavation, protected terrain and drainage replay.
import { describe, expect, it } from 'vitest';
import { buildRegionMacroGeography, sampleMacroGeography, type RegionMacroGeography } from '../../src/game/world/macroGeography';
import { buildRegionPassPlan } from '../../src/game/world/regionPassCrossings';
import { buildRegionDrainageGrid } from '../../src/game/world/regionHydrology';
import { buildRegionChannelBedPlan, MAX_CHANNEL_CUT } from '../../src/game/world/regionChannelBed';

function valley(transpose=false): RegionMacroGeography {
  const f=buildRegionMacroGeography(42,{width:480,height:480});
  const elevation=f.elevation.map((_,i)=>{
    const col=transpose?Math.floor(i/7):i%7,row=transpose?i%7:Math.floor(i/7);
    return 120-row*2+Math.abs(col-3)*20+(row===0?80:0);
  });
  return {...f,elevation,moisture:f.moisture.map(()=>.5)};
}
const opts={cellSize:20 as const,bedCellSize:10 as const,riverThreshold:16000,maxPasses:0,maxBridges:0};

describe('#208 WG2c3g river-bed candidate geometry',()=>{
  it('lowers only existing river cells, keeps native boundary and has exact bounded vertex cuts',()=>{
    for(const transpose of [false,true]){
      const f=valley(transpose),snapshot=JSON.stringify(f),p=buildRegionChannelBedPlan(f,opts);
      const {nativeGrid,bedGrid,surface,audit}=p,s=bedGrid.cellSize,stride=bedGrid.columns+1;
      expect(audit.cutVertexCount).toBeGreaterThan(0);
      expect(audit.maxCut).toBeLessThanOrEqual(MAX_CHANNEL_CUT);
      const center=transpose?{x:120,y:240}:{x:240,y:120};
      expect(sampleMacroGeography(nativeGrid,center)!.elevation-sampleMacroGeography(bedGrid,center)!.elevation)
        .toBeCloseTo(2+Math.sqrt(1.25),8);
      const cutIds=new Set(p.cutVertexIds);
      let volume=0;
      for(let row=0;row<=bedGrid.rows;row++)for(let col=0;col<=bedGrid.columns;col++){
        const id=row*stride+col,cut=nativeGrid.elevation[id]!-bedGrid.elevation[id]!;
        if(cut<0||cut>MAX_CHANNEL_CUT+1e-8||cutIds.has(id)!==(cut>1e-8))throw Error('Invalid bounded cut');
        if(!cutIds.has(id))continue;
        if(row===0||col===0||row===bedGrid.rows||col===bedGrid.columns)throw Error('Changed world seam');
        for(const dy of [-1,0])for(const dx of [-1,0]){
          const c=surface.cells[Math.floor((row+dy)*s/surface.cellSize)*surface.columns+
            Math.floor((col+dx)*s/surface.cellSize)]!;
          if(!c.river||c.steep||c.lakeId!==-1)throw Error('Cut outside eligible river mask');
        }
        volume+=cut*s*s;
      }
      expect(volume).toBeCloseTo(audit.excavatedVolume,7);
      expect(bedGrid.moisture).toBe(nativeGrid.moisture);
      expect(p.surface).toEqual(buildRegionPassPlan(f,opts).surface);
      expect(JSON.stringify(f)).toBe(snapshot);
      expect(Object.isFrozen(bedGrid.elevation)).toBe(true);
      expect(Object.isFrozen(p.cutVertexIds)).toBe(true);
    }
  });

  it('limits excavation along downstream routes and avoids the artificial terminal pond',()=>{
    const p=buildRegionChannelBedPlan(valley(),opts);
    const {audit,nativeGrid,bedGrid}=p;
    expect(audit.proposedCutVertexCount).toBe(149);
    expect(audit.drainageLimitedVertexCount).toBe(16);
    expect(audit.changedWetDepthVertexCount).toBe(0);
    expect(audit.newlyWetVertexCount).toBe(0);
    expect(audit.originalLakeCount).toBe(0);
    expect(audit.replayLakeCount).toBe(0);
    expect(audit.addedRiverEdgeCount).toBe(0);
    expect(audit.removedRiverEdgeCount).toBe(0);
    expect(audit.newlySteepCellCount).toBeGreaterThan(0);
    const h=buildRegionDrainageGrid(nativeGrid,{riverThreshold:16000});
    for(let i=0;i<bedGrid.elevation.length;i++){
      const to=h.downstream[i]!;
      if(to>=0&&bedGrid.elevation[i]!+1e-8<bedGrid.elevation[to]!)
        throw Error('Projected bed introduced uphill escape');
    }
    expect(audit.originalOutletRunoff).toBeCloseTo(audit.totalRunoff,8);
    expect(audit.replayOutletRunoff).toBeCloseTo(audit.totalRunoff,8);
  });

  it('preserves the full bridge reservation, not merely its opened cells',()=>{
    const p=buildRegionChannelBedPlan(valley(),{...opts,maxBridges:1});
    expect(p.surface.bridges).toHaveLength(1);
    expect(p.audit.cutVertexCount).toBeGreaterThan(0);
    const b=p.surface.bridges[0]!,f=b.footprint,g=p.bedGrid;
    for(let y=f.y;y<=f.y+f.height;y+=g.cellSize)for(let x=f.x;x<=f.x+f.width;x+=g.cellSize){
      const id=y/g.cellSize*(g.columns+1)+x/g.cellSize;
      expect(g.elevation[id]).toBe(p.nativeGrid.elevation[id]);
    }
    expect(p.audit.changedWetDepthVertexCount).toBe(0);
    expect(p.audit.newlyWetProtectedVertexCount).toBe(0);
  });

  it('protects the graded pass and refined lakes, with conserved runoff on generated terrain',()=>{
    const f=buildRegionMacroGeography(774553914);
    const p=buildRegionChannelBedPlan(f,{cellSize:20,bedCellSize:10});
    expect(p.surface.passes).toHaveLength(1);
    expect(p.audit.cutVertexCount).toBeGreaterThan(0);
    expect(p.audit.protectedFineLakeVertexCount).toBeGreaterThan(0);
    expect(p.audit.changedWetDepthVertexCount).toBe(0);
    expect(p.audit.newlyWetVertexCount).toBe(0);
    expect(p.audit.newlyDryVertexCount).toBe(0);
    expect(p.audit.replayLakeCount).toBe(p.audit.originalLakeCount);
    expect(p.audit.changedDownstreamVertexCount).toBeGreaterThan(0);
    expect(p.audit.addedRiverEdgeCount).toBeGreaterThan(0);
    expect(p.audit.removedRiverEdgeCount).toBeGreaterThan(0);
    expect(Math.abs(p.audit.totalRunoff-p.audit.replayOutletRunoff)).toBeLessThan(1e-5);
    const patch=p.surface.passes[0]!.footprint,g=p.bedGrid;
    for(let y=patch.y;y<=patch.y+patch.height;y+=g.cellSize)for(let x=patch.x;x<=patch.x+patch.width;x+=g.cellSize){
      const id=y/g.cellSize*(g.columns+1)+x/g.cellSize;
      expect(g.elevation[id]).toBe(p.nativeGrid.elevation[id]);
    }
    // Independent fine drainage replay verifies all pre-existing wet vertices
    // and all incident native bilinear cells, not just macro lake labels.
    const h=buildRegionDrainageGrid(p.nativeGrid,{riverThreshold:p.surface.hydrology.riverThreshold});
    const stride=g.columns+1;
    for(let id=0;id<h.surface.length;id++){
      if(h.surface[id]!<=p.nativeGrid.elevation[id]!)continue;
      const col=id%stride,row=Math.floor(id/stride);
      for(let y=Math.max(0,row-1);y<=Math.min(g.rows,row+1);y++)
        for(let x=Math.max(0,col-1);x<=Math.min(g.columns,col+1);x++){
          const v=y*stride+x;
          if(g.elevation[v]!==p.nativeGrid.elevation[v])throw Error('Changed protected fine-lake patch');
        }
    }
  },30000);

  it('leaves dry regions identical and rejects inconsistent bed resolution',()=>{
    const f=buildRegionMacroGeography(42,{width:95,height:65});
    const p=buildRegionChannelBedPlan(f,{cellSize:20,bedCellSize:10,riverThreshold:1e12});
    expect(p.bedGrid).toEqual(p.nativeGrid);
    expect(p.cutVertexIds).toEqual([]);
    expect(p.audit.cutVertexCount).toBe(0);
    expect(p.audit.changedDownstreamVertexCount).toBe(0);
    expect(p.audit.totalRunoff).toBeCloseTo(p.audit.replayOutletRunoff,8);
    expect(()=>buildRegionChannelBedPlan(f,{cellSize:10,bedCellSize:20})).toThrow(RangeError);
    expect(()=>buildRegionChannelBedPlan(f,{bedCellSize:80 as unknown as 40})).toThrow(RangeError);
    expect(JSON.stringify(buildRegionChannelBedPlan(f,{cellSize:20,bedCellSize:10,riverThreshold:1e12}))).toBe(JSON.stringify(p));
  });
});
