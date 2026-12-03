// MIT — #208 WG2c3m: renderer diagnostics consume the actual replay authority.
import { describe, expect, it } from 'vitest';
import { buildRegionMacroGeography, sampleMacroGeography, type RegionMacroGeography } from '../../src/game/world/macroGeography';
import { buildRegionReplayPassPlan } from '../../src/game/world/regionReplayPasses';
import { sampleReplayBridgeElevation } from '../../src/game/world/regionReplayBridges';
import { buildRegionCandidate, buildRegionCandidateWithAnchorPlacement } from '../../src/game/world/regionCandidateAcceptance';
import { buildRegionPreviewRaster, inspectRegionPreviewPoint, regionPreviewAnchors, summarizePreviewSurface,
  REGION_PREVIEW_COLORS, type RegionPreviewLayer, type PreviewRaster } from '../../src/game/world/regionPreviewGeometry';
import { createRegionSurfaceProjection } from '../../src/game/phaser/regionSurfaceProjection';

function valley(): RegionMacroGeography {
  const f=buildRegionMacroGeography(42,{width:480,height:480});
  return {...f,elevation:f.elevation.map((_,i)=>120-Math.floor(i/7)*2+Math.abs(i%7-3)*20+(i<7?80:0)),
    moisture:f.moisture.map(()=>.5)};
}
function pixel(r: PreviewRaster,id: number): number[]{return Array.from(r.rgba.slice(id*4,id*4+4));}
const opts={cellSize:20 as const,bedCellSize:10 as const,riverThreshold:16000,maxPasses:0};

describe('#208 WG2c3m preview geometry',()=>{
  it('picks the owning walking surface in elevated isometric coordinates',()=>{
    const surface=buildRegionReplayPassPlan(valley(),opts).surface;
    const origin={x:51,y:23},projection=createRegionSurfaceProjection(surface,origin);
    const samples=[...surface.decks.flatMap(deck=>deck.openedCellIds),...surface.cells.filter(c=>c.blocked).slice(0,20).map(c=>c.id)];
    let deckPicks=0,blockedPicks=0;
    for(const id of samples){
      const cell=surface.cells[id]!,p={x:cell.x+cell.width*.37,y:cell.y+cell.height*.61};
      const projected=projection.project(p)!;
      const actual=inspectRegionPreviewPoint(surface,p)!;
      expect(projected.elevation).toBeCloseTo(actual.walkingElevation,9);
      expect(projected.blocked).toBe(actual.blocked);
      expect(projected.scene.x).toBeCloseTo(origin.x+p.x-p.y,9);
      const picked=projection.pick(projected.scene)!;
      expect(picked.scene.x).toBeCloseTo(projected.scene.x,6);
      expect(picked.scene.y).toBeCloseTo(projected.scene.y,6);
      expect(picked.elevation).toBeGreaterThanOrEqual(projected.elevation-1e-5);
      if(picked.deckId)deckPicks++;
      if(picked.blocked)blockedPicks++;
    }
    expect(deckPicks).toBeGreaterThan(0);
    expect(blockedPicks).toBeGreaterThan(0);
    expect(projection.pick({x:-5000,y:0})).toBeNull();
    expect(projection.project({x:surface.bounds.width,y:120})).toBeNull();
  });
  it('paints every collision and water pixel from the shared flags without independent classification',()=>{
    const s=buildRegionReplayPassPlan(valley(),opts).surface,snapshot=JSON.stringify(s);
    const water=buildRegionPreviewRaster(s,'water'),collision=buildRegionPreviewRaster(s,'collision'),
      crossings=buildRegionPreviewRaster(s,'crossings'),terrain=buildRegionPreviewRaster(s,'terrain');
    expect(s.decks).toHaveLength(1);
    expect(water.rgba.length).toBe(s.cells.length*4);
    expect(water.columns).toBe(s.columns);expect(water.rows).toBe(s.rows);
    expect(water.width).toBe(s.bounds.width);expect(water.height).toBe(s.bounds.height);
    const colors=REGION_PREVIEW_COLORS;
    for(const c of s.cells){
      const expected=[...(c.blocked?colors.blocked:colors.clear),255];
      if(pixel(collision,c.id).some((v,i)=>v!==expected[i]))throw Error('Detached collision pixel');
      const t=pixel(terrain,c.id),w=pixel(water,c.id),p=pixel(crossings,c.id);
      const base=c.lakeId!==-1?colors.lake:c.lakeShore?colors.shore:c.river?colors.river:c.steep?colors.steep:t.slice(0,3);
      if(w.some((v,i)=>v!==[...base,255][i]))throw Error('Detached water pixel');
      const overlay=c.deckId?colors.deck:c.replayPassId?colors.pass:base;
      if(p.some((v,i)=>v!==[...overlay,255][i]))throw Error('Detached crossing pixel');
    }
    const a=summarizePreviewSurface(s);
    expect(a.blockedCells).toBe(s.cells.filter(c=>c.blocked).length);
    expect(a.riverCells).toBe(s.cells.filter(c=>c.river).length);
    expect(a.deckCells).toBe(s.cells.filter(c=>c.deckId).length);
    expect(a.supportedChannels+a.unsupportedChannels).toBe(s.channelProfiles.length);
    expect(Array.from(buildRegionPreviewRaster(s,'crossings').rgba)).toEqual(Array.from(crossings.rgba));
    expect(JSON.stringify(s)).toBe(snapshot);
  });

  it('reports the actual bilinear walking height separately from the unchanged river bed',()=>{
    const s=buildRegionReplayPassPlan(valley(),opts).surface,d=s.decks[0]!;
    let raised=0;
    for(const id of d.openedCellIds){
      const c=s.cells[id]!,p={x:c.x+c.width*.37,y:c.y+c.height*.61};
      const info=inspectRegionPreviewPoint(s,p)!;
      expect(info.cellId).toBe(id);
      expect(info.deckId).toBe(d.id);
      expect(info.blocked).toBe(false);expect(info.river).toBe(true);
      expect(info.groundElevation).toBeCloseTo(sampleMacroGeography(s.heightGrid,p)!.elevation,10);
      expect(info.walkingElevation).toBeCloseTo(sampleReplayBridgeElevation(d,p)!,10);
      if(info.walkingElevation>info.groundElevation)raised++;
    }
    expect(raised).toBeGreaterThan(0);
    const outside=inspectRegionPreviewPoint(s,{x:20,y:20})!;
    expect(outside.walkingElevation).toBe(outside.groundElevation);
  });

  it('shows a real replay pass and exact underlying grades without creating a deck',()=>{
    const f=buildRegionMacroGeography(42,{width:640,height:640});
    const field={...f,elevation:f.elevation.map((_,i)=>200+(i%9)*24+(i%9>=4?14:0)),moisture:f.moisture.map(()=>.5)};
    const s=buildRegionReplayPassPlan(field,{cellSize:40,bedCellSize:20,riverThreshold:1e12,
      maxPasses:0,maxReplayBridges:0}).surface;
    expect(s.replayPasses).toHaveLength(1);
    const pass=s.replayPasses[0]!,r=buildRegionPreviewRaster(s,'crossings');
    for(const id of pass.openedCellIds){
      const c=s.cells[id]!,p=inspectRegionPreviewPoint(s,{x:c.x+1,y:c.y+1})!;
      expect(pixel(r,id)).toEqual([...REGION_PREVIEW_COLORS.pass,255]);
      expect(p.replayPassId).toBe(pass.id);expect(p.blocked).toBe(false);
      expect(p.walkingElevation).toBe(p.groundElevation);
    }
    expect(summarizePreviewSurface(s).passCells).toBe(s.cells.filter(c=>c.replayPassId).length);
  });

  it('uses the exact clipped world extent and half-open point ownership',()=>{
    const f=buildRegionMacroGeography(42,{width:95,height:65});
    const s=buildRegionReplayPassPlan({...f,elevation:f.elevation.map(()=>0)},
      {cellSize:20,bedCellSize:10,riverThreshold:1e12}).surface;
    const r=buildRegionPreviewRaster(s,'terrain');
    expect(r.width).toBe(95);expect(r.height).toBe(65);expect(r.columns).toBe(10);expect(r.rows).toBe(7);
    expect(r.minElevation).toBe(0);expect(r.maxElevation).toBe(0);
    expect(inspectRegionPreviewPoint(s,{x:94.99,y:64.99})!.cellId).toBe(69);
    expect(inspectRegionPreviewPoint(s,{x:95,y:64})).toBeNull();
    expect(inspectRegionPreviewPoint(s,{x:94,y:65})).toBeNull();
    expect(inspectRegionPreviewPoint(s,{x:NaN,y:0})).toBeNull();
    expect(inspectRegionPreviewPoint(s,{x:-1,y:0})).toBeNull();
    expect(()=>buildRegionPreviewRaster(s,'invalid' as RegionPreviewLayer)).toThrow(RangeError);
  });

  it('does not visualize a rejected candidate and preserves requested/resolved provenance',()=>{
    const anchors=[{id:'a',point:{x:140,y:180}},{id:'b',point:{x:145,y:185}}];
    const options={bounds:{width:960,height:640},cellSize:20 as const,bedCellSize:20 as const,
      maxPasses:0,maxReplayPasses:0,maxReplayBridges:0,maxAttempts:1};
    const rejected=buildRegionCandidate(2,anchors,options);
    expect(rejected.status).toBe('rejected');
    expect(regionPreviewAnchors(rejected)).toEqual([]);
    const exact=buildRegionCandidate(0,anchors,options);
    expect(exact.status).toBe('accepted');
    expect(regionPreviewAnchors(exact)).toEqual(anchors.map(a=>({id:a.id,requested:a.point,resolved:a.point,displacement:0})));
    const moved=buildRegionCandidateWithAnchorPlacement(198677718,[
      {id:'crypt-fixture',point:{x:4300,y:3400},maxDisplacement:160}
    ],{cellSize:20,bedCellSize:10,maxAttempts:1});
    if(moved.status!=='accepted')throw Error('Expected accepted local placement');
    expect(regionPreviewAnchors(moved)).toEqual([{id:'crypt-fixture',requested:{x:4300,y:3400},
      resolved:{x:4300,y:3380},displacement:20}]);
  },30000);
});
