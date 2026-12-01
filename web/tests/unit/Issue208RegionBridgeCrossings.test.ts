// MIT — #208 WG2c3a: explicit bridge footprint, collision and connectivity.
import { describe, expect, it } from 'vitest';
import { buildRegionMacroGeography, type RegionMacroGeography } from '../../src/game/world/macroGeography';
import { ACTOR_RADIUS, createZoneNavigation } from '../../src/game/world/navigation';
import { buildRegionSurfaceGeometry, type RegionSurfaceGeometry } from '../../src/game/world/regionSurfaceGeometry';
import { buildRegionBridgePlan, type RegionBridgePlan } from '../../src/game/world/regionBridgeCrossings';

function channelFixture(transpose=false): RegionMacroGeography {
  const field=buildRegionMacroGeography(42,{width:480,height:480});
  const elevation=field.elevation.map((_,i)=>{
    const col=transpose?Math.floor(i/7):i%7, row=transpose?i%7:Math.floor(i/7);
    // The top strip is steep; the dry, shallow-gradient central valley
    // drains down a straight channel to the opposite open boundary.
    return 120-row*10+Math.abs(col-3)*20+(row===0?80:0);
  });
  return {...field,elevation,moisture:field.moisture.map(()=>.5)};
}

function checkPlan(base: RegionSurfaceGeometry, plan: RegionBridgePlan): void {
  const {surface,before,after}=plan;
  if(JSON.stringify(surface.hydrology)!==JSON.stringify(base.hydrology)
    ||JSON.stringify(surface.rivers)!==JSON.stringify(base.rivers)
    ||JSON.stringify(surface.unrepresentedLakeIds)!==JSON.stringify(base.unrepresentedLakeIds))
    throw Error('Crossing changed hydrology');
  const opened=new Map<number,string>();
  const originalNav=createZoneNavigation(base.bounds,base.barriers);
  const nav=createZoneNavigation(surface.bounds,surface.barriers);
  for(const bridge of surface.bridges){
    const reach=base.rivers.find(r=>r.from===bridge.riverFrom&&r.to===bridge.riverTo)!;
    expect(reach.kind).toBe('channel');
    const vertical=reach.start.x===reach.end.x;
    if(vertical){
      expect(bridge.start.y).toBe(bridge.end.y);
      expect(bridge.start.x).toBeLessThan(reach.start.x);
      expect(bridge.end.x).toBeGreaterThan(reach.start.x);
      expect(bridge.start.y).toBeGreaterThan(Math.min(reach.start.y,reach.end.y));
      expect(bridge.start.y).toBeLessThan(Math.max(reach.start.y,reach.end.y));
    }else{
      expect(bridge.start.x).toBe(bridge.end.x);
      expect(bridge.start.y).toBeLessThan(reach.start.y);
      expect(bridge.end.y).toBeGreaterThan(reach.start.y);
      expect(bridge.start.x).toBeGreaterThan(Math.min(reach.start.x,reach.end.x));
      expect(bridge.start.x).toBeLessThan(Math.max(reach.start.x,reach.end.x));
    }
    expect(originalNav.canOccupy(bridge.start,ACTOR_RADIUS)).toBe(true);
    expect(originalNav.canOccupy(bridge.end,ACTOR_RADIUS)).toBe(true);
    expect(originalNav.movementSegmentClear(bridge.start,bridge.end,base.barriers,ACTOR_RADIUS)).toBe(false);
    expect(nav.movementSegmentClear(bridge.start,bridge.end,surface.barriers,ACTOR_RADIUS)).toBe(true);
    expect(before.componentBySample[bridge.startSampleId]).not.toBe(before.componentBySample[bridge.endSampleId]);
    expect(after.componentBySample[bridge.startSampleId]).toBe(after.componentBySample[bridge.endSampleId]);
    expect(after.componentBySample[bridge.startSampleId]).toBeGreaterThanOrEqual(0);
    expect(Object.isFrozen(bridge)).toBe(true);
    expect(Object.isFrozen(bridge.footprint)).toBe(true);
    expect(Object.isFrozen(bridge.openedCellIds)).toBe(true);
    for(const id of bridge.openedCellIds){
      const c=base.cells[id]!, f=bridge.footprint;
      if(opened.has(id)||!c.blocked||!c.river||c.steep||c.lakeId!==-1
        ||c.x<f.x||c.y<f.y||c.x+c.width>f.x+f.width||c.y+c.height>f.y+f.height)
        throw Error('Illegal bridge cell '+id);
      opened.set(id,bridge.id);
    }
  }
  // Rasterize the emitted barriers independently and verify that each
  // and every changed cell has an explicit, unique crossing owner.
  const coverage=new Uint8Array(surface.cells.length);
  for(const rect of surface.barriers){
    if(rect.x<0||rect.y<0||rect.width<=0||rect.height<=0
      ||rect.x+rect.width>surface.bounds.width||rect.y+rect.height>surface.bounds.height)
      throw Error('Invalid obstacle '+rect.id);
    for(let y=rect.y;y<rect.y+rect.height;y+=surface.cellSize)
      for(let x=rect.x;x<rect.x+rect.width;x+=surface.cellSize){
        const id=Math.floor(y/surface.cellSize)*surface.columns+Math.floor(x/surface.cellSize);
        coverage[id]=coverage[id]!+1;
      }
  }
  expect(surface.cells.length).toBe(base.cells.length);
  for(const c of surface.cells){
    const old=base.cells[c.id]!,owner=opened.get(c.id);
    if(c.x!==old.x||c.y!==old.y||c.width!==old.width||c.height!==old.height
      ||c.lakeId!==old.lakeId||c.river!==old.river||c.steep!==old.steep||c.maxSlope!==old.maxSlope
      ||c.bridgeId!==owner||c.blocked!==(owner?false:old.blocked)
      ||coverage[c.id]!==Number(c.blocked))
      throw Error('Surface crossing/obstacle disagreement '+c.id);
  }
  expect(after.walkableSampleCount).toBeGreaterThanOrEqual(before.walkableSampleCount);
  expect(after.largestComponentSampleCount).toBeGreaterThanOrEqual(before.largestComponentSampleCount);
}

describe('#208 WG2c3a explicit bridge footprints',()=>{
  it('connects opposite banks at all supported surface resolutions without clearing slopes',()=>{
    for(const transpose of [false,true])for(const cellSize of [40,20,10] as const){
      const field=channelFixture(transpose);
      const opts={cellSize,riverThreshold:16000};
      const base=buildRegionSurfaceGeometry(field,opts);
      const snapshot=JSON.stringify(field);
      const plan=buildRegionBridgePlan(field,opts);
      expect(plan.before.components.map(c=>c.sampleCount)).toEqual([50,50]);
      expect(plan.after.components.map(c=>c.sampleCount)).toEqual([102]);
      expect(plan.surface.bridges).toHaveLength(1);
      expect(plan.eligibleCandidateCount).toBe(10);
      checkPlan(base,plan);
      expect(JSON.stringify(field)).toBe(snapshot);
    }
  });

  it('retains the original geometry when bridge construction is disabled',()=>{
    const field=channelFixture(),opts={riverThreshold:16000,cellSize:20 as const};
    const base=buildRegionSurfaceGeometry(field,opts);
    const plan=buildRegionBridgePlan(field,{...opts,maxBridges:0});
    expect(plan.surface.bridges).toEqual([]);
    expect(plan.before).toBe(plan.after);
    expect(plan.before.components).toHaveLength(2);
    expect(plan.surface.cells).toEqual(base.cells);
    expect(plan.surface.barriers).toEqual(base.barriers);
    checkPlan(base,plan);
  });

  it('does not open a dry steep barrier or invent bridges in a tiny dry region',()=>{
    const field=buildRegionMacroGeography(42,{width:480,height:480});
    const dry={...field,elevation:field.elevation.map((_,i)=>i%7<3?0:80)};
    const opts={riverThreshold:1e12};
    const plan=buildRegionBridgePlan(dry,opts);
    expect(plan.before.components).toHaveLength(2);
    expect(plan.after).toBe(plan.before);
    expect(plan.surface.bridges).toEqual([]);
    expect(plan.eligibleCandidateCount).toBe(0);
    checkPlan(buildRegionSurfaceGeometry(dry,opts),plan);
    const tiny=buildRegionBridgePlan(buildRegionMacroGeography(1,{width:19,height:25}),opts);
    expect(tiny.surface.bridges).toEqual([]);
    expect(tiny.after.walkableSampleCount).toBe(0);
  });

  it('replays canonical, immutable bridge identities and collision geometry',()=>{
    const field=channelFixture(),opts={riverThreshold:16000,cellSize:20 as const};
    const first=buildRegionBridgePlan(field,opts),second=buildRegionBridgePlan(field,opts);
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
    for(const v of [first,first.surface,first.surface.cells,first.surface.bridges,first.surface.barriers])
      expect(Object.isFrozen(v)).toBe(true);
    expect(first.surface.bridges[0]!.id).toBe('bridge/10/17/100');
    expect(first.surface.bridges[0]!.footprint).toEqual({x:160,y:80,width:160,height:40});
  });

  it('bounds bridge construction and preserves unresolved components on real seeds',()=>{
    const field=buildRegionMacroGeography(2175735113),opts={cellSize:20 as const};
    const base=buildRegionSurfaceGeometry(field,opts);
    const limited=buildRegionBridgePlan(field,{...opts,maxBridges:1});
    const full=buildRegionBridgePlan(field,opts);
    expect(limited.before.components).toHaveLength(3);
    expect(limited.surface.bridges).toHaveLength(1);
    expect(limited.after.components).toHaveLength(2);
    expect(full.surface.bridges).toHaveLength(2);
    expect(full.after.components).toHaveLength(1);
    checkPlan(base,limited);checkPlan(base,full);
    const other=buildRegionMacroGeography(3576916312);
    const partial=buildRegionBridgePlan(other,opts);
    expect(partial.before.components).toHaveLength(6);
    expect(partial.after.components).toHaveLength(5);
    expect(partial.surface.bridges).toHaveLength(1);
    checkPlan(buildRegionSurfaceGeometry(other,opts),partial);
  },30000);

  it('leaves real terrain alone when no legal cross-component channel exists',()=>{
    const field=buildRegionMacroGeography(774553914);
    const opts={cellSize:20 as const};
    const plan=buildRegionBridgePlan(field,opts);
    expect(plan.before.components).toHaveLength(2);
    expect(plan.after).toBe(plan.before);
    expect(plan.eligibleCandidateCount).toBe(0);
    expect(plan.surface.bridges).toEqual([]);
    checkPlan(buildRegionSurfaceGeometry(field,opts),plan);
  },30000);

  it('rejects invalid bridge budgets before constructing the surface',()=>{
    const field=channelFixture();
    for(const maxBridges of [-1,1.5,13,NaN,Infinity])
      expect(()=>buildRegionBridgePlan(field,{maxBridges})).toThrow(RangeError);
  });
});
