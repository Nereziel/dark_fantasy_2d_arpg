// MIT — #208 WG2c3h: a common replay lattice owns elevation, water and collision.
import { describe, expect, it } from 'vitest';
import { buildRegionMacroGeography, type RegionMacroGeography } from '../../src/game/world/macroGeography';
import { buildRegionDrainageGrid } from '../../src/game/world/regionHydrology';
import { buildRegionRefinedSurfaceGeometry, buildRegionSurfaceGeometry } from '../../src/game/world/regionSurfaceGeometry';
import { ACTOR_RADIUS, createZoneNavigation } from '../../src/game/world/navigation';
import { buildRegionReplayedSurface, type RegionReplayedSurface } from '../../src/game/world/regionReplayedSurface';
import { buildRegionPassPlan } from '../../src/game/world/regionPassCrossings';

function valley(): RegionMacroGeography {
  const f=buildRegionMacroGeography(42,{width:480,height:480});
  return {...f,elevation:f.elevation.map((_,i)=>120-Math.floor(i/7)*2+Math.abs(i%7-3)*20+(i<7?80:0)),
    moisture:f.moisture.map(()=>.5)};
}
const opts={cellSize:20 as const,bedCellSize:10 as const,riverThreshold:16000,maxPasses:0};

function checkGeometry(surface: RegionReplayedSurface): void {
  const g=surface.heightGrid,h=surface.hydrology,s=g.cellSize,stride=g.columns+1;
  expect(surface.cellSize).toBe(s);
  expect(surface.columns).toBe(g.columns);
  expect(surface.rows).toBe(g.rows);
  expect(h.cellSize).toBe(s);
  const seen=new Set<number>(),coverage=new Uint8Array(surface.cells.length);
  for(const b of surface.barriers){
    if(b.x<0||b.y<0||b.width<=0||b.height<=0||b.x+b.width>g.bounds.width||b.y+b.height>g.bounds.height)
      throw Error('Invalid shared barrier');
    for(let y=b.y;y<b.y+b.height;y+=s)for(let x=b.x;x<b.x+b.width;x+=s){
      const id=Math.floor(y/s)*g.columns+Math.floor(x/s);
      coverage[id]=coverage[id]!+1;
    }
  }
  for(const c of surface.cells){
    const i=Math.floor(c.id/g.columns)*stride+c.id%g.columns;
    const ids=[i,i+1,i+stride,i+stride+1];
    const expected=[...new Set(ids.filter(v=>h.surface[v]!>g.elevation[v]!)
      .map(v=>h.lakeByVertex[v]!))].sort((a,b)=>a-b);
    for(const id of expected)seen.add(id);
    if(JSON.stringify(c.wetLakeIds)!==JSON.stringify(expected)
      ||c.lakeShore!==expected.some(id=>id!==c.lakeId))
      throw Error('Lake corner/shore ownership mismatch');
    const z00=g.elevation[i]!,z10=g.elevation[i+1]!,z01=g.elevation[i+stride]!,z11=g.elevation[i+stride+1]!;
    const dx0=(z10-z00)/c.width,dx1=(z11-z01)/c.width,dy0=(z01-z00)/c.height,dy1=(z11-z10)/c.height;
    const gradient=Math.max(Math.hypot(dx0,dy0),Math.hypot(dx1,dy0),Math.hypot(dx0,dy1),Math.hypot(dx1,dy1));
    if(Math.abs(c.maxSlope-gradient)>1e-10||c.steep!==(c.maxSlope>surface.maxSlope))
      throw Error('Replayed slope does not match height lattice');
    if(c.blocked!==(c.steep||c.river||c.lakeId!==-1||expected.length>0)
      ||coverage[c.id]!==Number(c.blocked))
      throw Error('Collision mask not equal to conservative water/slope union');
    // No bridge/pass override survives reclassification.
    if('bridgeId' in c||'passId' in c||'fordId' in c)throw Error('Stale crossing ownership');
  }
  expect(seen.size).toBe(h.lakes.length);
  for(const r of surface.rivers){
    const edge=h.rivers.find(e=>e.from===r.from&&e.to===r.to);
    if(!edge||edge.flow!==r.flow||edge.kind!==r.kind)throw Error('Detached river edge');
    const vertex=(id: number)=>({x:Math.min(g.bounds.width,id%stride*s),y:Math.min(g.bounds.height,Math.floor(id/stride)*s)});
    expect(r.start).toEqual(vertex(r.from));expect(r.end).toEqual(vertex(r.to));
  }
  expect(surface.rivers.length).toBe(h.rivers.length);
  const profiles=new Map(surface.channelProfiles.map(p=>[p.riverFrom,p] as const));
  for(const r of surface.rivers){
    if(r.kind!=='channel')continue;
    const p=profiles.get(r.from);
    if(!p||p.riverTo!==r.to||p.flow!==r.flow||p.width!==r.width||p.stageStart<p.stageEnd)
      throw Error('Stage profile not owned by replay river');
    const next=profiles.get(r.to);
    if(next)expect(next.stageStart).toBe(p.stageEnd);
  }
  expect(profiles.size).toBe(surface.rivers.filter(r=>r.kind==='channel').length);
}

describe('#208 WG2c3h shared replay geometry',()=>{
  it('uses the exact candidate height lattice for drainage, slope, river reaches and barriers',()=>{
    const field=valley(),snapshot=JSON.stringify(field);
    const p=buildRegionReplayedSurface(field,opts),s=p.surface;
    expect(s.heightGrid.cellSize).toBe(10);
    expect(s.hydrology).toEqual(buildRegionDrainageGrid(s.heightGrid,{riverThreshold:16000}));
    expect(p.bedAudit.cutVertexCount).toBeGreaterThan(0);
    expect(p.supportedChannelCount+p.unsupportedChannelCount).toBe(s.channelProfiles.length);
    checkGeometry(s);
    expect(Object.isFrozen(s)).toBe(true);
    expect(Object.isFrozen(s.cells)).toBe(true);
    expect(Object.isFrozen(s.heightGrid.elevation)).toBe(true);
    expect(Object.isFrozen(p.crossingChecks)).toBe(true);
    expect(JSON.stringify(buildRegionReplayedSurface(field,opts))).toBe(JSON.stringify(p));
    expect(JSON.stringify(field)).toBe(snapshot);
  });

  it('does not silently carry an old bridge opening across the new river graph',()=>{
    const f=valley(),old=buildRegionPassPlan(f,opts),p=buildRegionReplayedSurface(f,opts);
    const bridge=old.surface.bridges[0]!,check=p.crossingChecks[0]!;
    expect(p.previousConnectivity.components).toHaveLength(1);
    expect(p.connectivity.components).toHaveLength(2);
    expect(check.id).toBe(bridge.id);
    expect(check.kind).toBe('bridge');
    expect(check.status).toBe('water-review');
    expect(check.waterCellCount).toBeGreaterThan(0);
    expect(check.movementClear).toBe(false);
    const nav=createZoneNavigation(p.surface.bounds,p.surface.barriers);
    expect(nav.movementSegmentClear(bridge.start,bridge.end,p.surface.barriers,ACTOR_RADIUS)).toBe(false);
  });

  it('reserves partial lake cells even when a full-core footprint is missing',()=>{
    const f=buildRegionMacroGeography(42,{width:240,height:240});
    const field={...f,elevation:[100,40,100,100,100,0,100,100,100,100,100,100,100,100,100,100]};
    const p=buildRegionReplayedSurface(field,{cellSize:40,bedCellSize:40,riverThreshold:1e12,
      maxSlope:100,maxBridges:0,maxPasses:0});
    const s=p.surface;
    expect(s.hydrology.lakes.length).toBeGreaterThan(0);
    expect(p.lakeShoreCellCount).toBeGreaterThan(0);
    expect(s.cells.some(c=>c.lakeShore&&c.lakeId===-1&&c.blocked)).toBe(true);
    expect(p.lakeShoreCellCount).toBe(s.cells.filter(c=>c.lakeShore).length);
    checkGeometry(s);
  });

  it('keeps dry clipped bounds and rejects a different independent surface resolution',()=>{
    const f=buildRegionMacroGeography(42,{width:95,height:65}),field={...f,elevation:f.elevation.map(()=>0)};
    const p=buildRegionReplayedSurface(field,{cellSize:20,bedCellSize:10,riverThreshold:1e12});
    const s=p.surface;
    expect(s.cells.at(-1)).toMatchObject({x:90,y:60,width:5,height:5});
    expect(s.cells.every(c=>!c.blocked)).toBe(true);
    expect(s.barriers).toEqual([]);
    expect(p.bedAudit.cutVertexCount).toBe(0);
    expect(p.crossingChecks).toEqual([]);
    expect(()=>buildRegionRefinedSurfaceGeometry(s.heightGrid,{cellSize:20})).toThrow(RangeError);
    expect(()=>buildRegionRefinedSurfaceGeometry({...field,cellSize:80})).toThrow(RangeError);
    expect(buildRegionSurfaceGeometry(field,{cellSize:20}).cells.at(-1)).toMatchObject({x:80,y:60,width:15,height:5});
    checkGeometry(s);
  });

  it('reports the dry verified pass and preserves the actual replay connectivity on a real seed',()=>{
    const field=buildRegionMacroGeography(774553914);
    const p=buildRegionReplayedSurface(field,{cellSize:20,bedCellSize:10});
    expect(p.previousConnectivity.components).toHaveLength(1);
    expect(p.connectivity.components).toHaveLength(1);
    expect(p.crossingChecks).toHaveLength(1);
    expect(p.crossingChecks[0]).toMatchObject({kind:'pass',status:'dry-clear',waterCellCount:0,movementClear:true});
    expect(p.lakeShoreCellCount).toBeGreaterThan(0);
    expect(p.supportedChannelCount).toBeGreaterThan(0);
    expect(p.unsupportedChannelCount).toBeGreaterThan(0);
    checkGeometry(p.surface);
  },30000);
});
