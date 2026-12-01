// MIT — #208 WG2c3b: pass grading, exact slope and swept movement contract.
import { describe, expect, it } from 'vitest';
import { buildRegionMacroGeography, sampleMacroGeography, type RegionMacroGeography } from '../../src/game/world/macroGeography';
import { ACTOR_RADIUS, createZoneNavigation } from '../../src/game/world/navigation';
import { buildRegionBridgePlan, type RegionBridgeSurface } from '../../src/game/world/regionBridgeCrossings';
import { buildRegionPassPlan, sampleMountainPassElevation, type RegionPassPlan } from '../../src/game/world/regionPassCrossings';

function ridge(peak=40,transpose=false): RegionMacroGeography {
  const field=buildRegionMacroGeography(42,{width:640,height:640});
  return {...field,elevation:field.elevation.map((_,i)=>(transpose?Math.floor(i/9):i%9)===4?peak:0),
    moisture:field.moisture.map(()=>.5)};
}
const dry={riverThreshold:1e12};

function checkPlan(field: RegionMacroGeography,base: RegionBridgeSurface,plan: RegionPassPlan): void {
  const {surface,afterBridges,after}=plan;
  if(JSON.stringify(surface.hydrology)!==JSON.stringify(base.hydrology)
    ||JSON.stringify(surface.rivers)!==JSON.stringify(base.rivers)
    ||JSON.stringify(surface.bridges)!==JSON.stringify(base.bridges)
    ||JSON.stringify(surface.unrepresentedLakeIds)!==JSON.stringify(base.unrepresentedLakeIds))
    throw Error('Pass changed water or bridges');
  const owner=new Map<number,string>(),opened=new Set<number>();
  const nav=createZoneNavigation(surface.bounds,surface.barriers),original=createZoneNavigation(base.bounds,base.barriers);
  for(const p of surface.passes){
    const f=p.footprint,s=p.cellSize;
    expect(p.elevation.length).toBe((p.columns+1)*(p.rows+1));
    expect(p.maxCutFill).toBeLessThanOrEqual(48);
    expect(Object.isFrozen(p)).toBe(true);
    expect(Object.isFrozen(p.elevation)).toBe(true);
    expect(Object.isFrozen(p.openedCellIds)).toBe(true);
    expect(sampleMountainPassElevation(p,{x:f.x-1,y:f.y})).toBeNull();
    expect(sampleMountainPassElevation(p,{x:NaN,y:f.y})).toBeNull();
    // Check native seam continuity, including non-vertex samples.
    for(let x=f.x;x<=f.x+f.width;x+=s/2)for(const y of [f.y,f.y+f.height]){
      expect(sampleMountainPassElevation(p,{x,y})).toBeCloseTo(sampleMacroGeography(field,{x,y})!.elevation,9);
    }
    for(let y=f.y;y<=f.y+f.height;y+=s/2)for(const x of [f.x,f.x+f.width]){
      expect(sampleMountainPassElevation(p,{x,y})).toBeCloseTo(sampleMacroGeography(field,{x,y})!.elevation,9);
    }
    let cut=0;
    for(let row=0;row<=p.rows;row++)for(let col=0;col<=p.columns;col++){
      const point={x:f.x+col*s,y:f.y+row*s};
      const z=sampleMountainPassElevation(p,point)!;
      expect(z).toBeCloseTo(p.elevation[row*(p.columns+1)+col]!,10);
      cut=Math.max(cut,Math.abs(z-sampleMacroGeography(field,point)!.elevation));
    }
    expect(cut).toBeCloseTo(p.maxCutFill,10);
    for(let row=0;row<p.rows;row++)for(let col=0;col<p.columns;col++){
      const id=(f.y/s+row)*surface.columns+f.x/s+col,c=surface.cells[id]!;
      if(owner.has(id)||base.cells[id]!.river||base.cells[id]!.lakeId!==-1||base.cells[id]!.bridgeId)
        throw Error('Overlapping or wet graded patch '+id);
      owner.set(id,p.id);
      // Independent gradient oracle on all four corners of each bilinear subpatch.
      const z00=sampleMountainPassElevation(p,{x:c.x,y:c.y})!;
      const z10=sampleMountainPassElevation(p,{x:c.x+s,y:c.y})!;
      const z01=sampleMountainPassElevation(p,{x:c.x,y:c.y+s})!;
      const z11=sampleMountainPassElevation(p,{x:c.x+s,y:c.y+s})!;
      const dx0=(z10-z00)/s,dx1=(z11-z01)/s,dy0=(z01-z00)/s,dy1=(z11-z10)/s;
      const slope=Math.max(Math.hypot(dx0,dy0),Math.hypot(dx1,dy0),
        Math.hypot(dx0,dy1),Math.hypot(dx1,dy1));
      expect(c.maxSlope).toBeCloseTo(slope,10);
      expect(c.steep).toBe(c.maxSlope>surface.maxSlope);
      expect(c.blocked).toBe(c.steep);
    }
    for(const id of p.openedCellIds){
      if(opened.has(id)||owner.get(id)!==p.id||!base.cells[id]!.steep||surface.cells[id]!.blocked)
        throw Error('Invalid pass opening '+id);
      opened.add(id);
    }
    expect(original.canOccupy(p.start,ACTOR_RADIUS)).toBe(true);
    expect(original.canOccupy(p.end,ACTOR_RADIUS)).toBe(true);
    expect(original.movementSegmentClear(p.start,p.end,base.barriers,ACTOR_RADIUS)).toBe(false);
    expect(nav.movementSegmentClear(p.start,p.end,surface.barriers,ACTOR_RADIUS)).toBe(true);
    expect(afterBridges.componentBySample[p.startSampleId]).not.toBe(afterBridges.componentBySample[p.endSampleId]);
    expect(after.componentBySample[p.startSampleId]).toBe(after.componentBySample[p.endSampleId]);
    expect(after.componentBySample[p.startSampleId]).toBeGreaterThanOrEqual(0);
  }
  // Exact shared barrier union, unchanged water/bridge flags and no unowned changes.
  const coverage=new Uint8Array(surface.cells.length);
  for(const b of surface.barriers){
    if(b.x<0||b.y<0||b.width<=0||b.height<=0||b.x+b.width>surface.bounds.width||b.y+b.height>surface.bounds.height)
      throw Error('Invalid pass obstacle');
    for(let y=b.y;y<b.y+b.height;y+=surface.cellSize)
      for(let x=b.x;x<b.x+b.width;x+=surface.cellSize){
        const id=Math.floor(y/surface.cellSize)*surface.columns+Math.floor(x/surface.cellSize);
        coverage[id]=coverage[id]!+1;
      }
  }
  for(const c of surface.cells){
    const old=base.cells[c.id]!,id=owner.get(c.id);
    if(c.passId!==id||c.river!==old.river||c.lakeId!==old.lakeId||c.bridgeId!==old.bridgeId
      ||c.blocked!==(opened.has(c.id)?false:old.blocked)
      ||coverage[c.id]!==Number(c.blocked)
      ||(!id&&(c.maxSlope!==old.maxSlope||c.steep!==old.steep)))
      throw Error('Unowned pass geometry change '+c.id);
  }
  expect(after.walkableSampleCount).toBeGreaterThanOrEqual(afterBridges.walkableSampleCount);
  expect(after.largestComponentSampleCount).toBeGreaterThanOrEqual(afterBridges.largestComponentSampleCount);
}

describe('#208 WG2c3b graded mountain passes',()=>{
  it('grades both cardinal ridge orientations at all surface resolutions with continuous seams',()=>{
    for(const transpose of [false,true])for(const cellSize of [40,20,10] as const){
      const field=ridge(40,transpose),opts={...dry,cellSize},snapshot=JSON.stringify(field);
      const base=buildRegionBridgePlan(field,opts).surface,plan=buildRegionPassPlan(field,opts);
      expect(plan.afterBridges.components.map(c=>c.sampleCount)).toEqual([96,96]);
      expect(plan.after.components.map(c=>c.sampleCount)).toEqual([200]);
      expect(plan.eligiblePassCount).toBe(12);
      expect(plan.surface.passes).toHaveLength(1);
      expect(plan.surface.passes[0]!.maxCutFill).toBe(40);
      checkPlan(field,base,plan);
      expect(JSON.stringify(field)).toBe(snapshot);
    }
  });

  it('rejects excessive cut/fill and leaves steep terrain untouched',()=>{
    const field=ridge(80),opts={...dry,cellSize:20 as const};
    const base=buildRegionBridgePlan(field,opts).surface,plan=buildRegionPassPlan(field,opts);
    expect(plan.afterBridges.components).toHaveLength(2);
    expect(plan.after).toBe(plan.afterBridges);
    expect(plan.eligiblePassCount).toBe(0);
    expect(plan.surface.passes).toEqual([]);
    checkPlan(field,base,plan);
  });

  it('does not open a wet river channel as a mountain pass',()=>{
    const f=buildRegionMacroGeography(42,{width:480,height:480});
    const field={...f,elevation:f.elevation.map((_,i)=>120-Math.floor(i/7)*10+Math.abs(i%7-3)*20+(i<7?80:0)),
      moisture:f.moisture.map(()=>.5)};
    const opts={cellSize:20 as const,riverThreshold:16000,maxBridges:0};
    const plan=buildRegionPassPlan(field,opts);
    expect(plan.afterBridges.components).toHaveLength(2);
    expect(plan.surface.passes).toEqual([]);
    expect(plan.after).toBe(plan.afterBridges);
    checkPlan(field,buildRegionBridgePlan(field,opts).surface,plan);
  });

  it('replays the same graded patch and preserves the option to disable grading',()=>{
    const field=ridge(),opts={...dry,cellSize:20 as const};
    const first=buildRegionPassPlan(field,opts),second=buildRegionPassPlan(field,opts);
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
    for(const v of [first,first.surface,first.surface.passes,first.surface.cells,first.surface.passes[0]!.footprint])
      expect(Object.isFrozen(v)).toBe(true);
    const disabled=buildRegionPassPlan(field,{...opts,maxPasses:0});
    expect(disabled.surface.passes).toEqual([]);
    expect(disabled.after).toBe(disabled.afterBridges);
    checkPlan(field,buildRegionBridgePlan(field,opts).surface,disabled);
  });

  it('connects two real previously unresolved seeds with sub-unit grading',()=>{
    const opts={cellSize:20 as const};
    for(const seed of [774553914,1788458156]){
      const field=buildRegionMacroGeography(seed);
      const plan=buildRegionPassPlan(field,opts);
      expect(plan.afterBridges.components).toHaveLength(2);
      expect(plan.after.components).toHaveLength(1);
      expect(plan.surface.passes).toHaveLength(1);
      expect(plan.surface.passes[0]!.maxCutFill).toBeLessThan(1);
      checkPlan(field,buildRegionBridgePlan(field,opts).surface,plan);
    }
  },30000);

  it('preserves existing bridges and refuses to fabricate crossings for unresolved terrain',()=>{
    const opts={cellSize:20 as const};
    for(const [seed,count] of [[2175735113,1],[3576916312,5]] as const){
      const field=buildRegionMacroGeography(seed);
      const base=buildRegionBridgePlan(field,opts).surface;
      const plan=buildRegionPassPlan(field,opts);
      expect(base.bridges.length).toBeGreaterThan(0);
      expect(plan.surface.passes).toEqual([]);
      expect(plan.after.components).toHaveLength(count);
      checkPlan(field,base,plan);
    }
  },30000);

  it('rejects invalid budgets and handles tiny and clipped dry bounds',()=>{
    for(const maxPasses of [-1,1.5,13,NaN,Infinity])
      expect(()=>buildRegionPassPlan(ridge(),{maxPasses})).toThrow(RangeError);
    for(const bounds of [{width:19,height:25},{width:95,height:65}]){
      const f=buildRegionMacroGeography(42,bounds),field={...f,elevation:f.elevation.map(()=>0)};
      const plan=buildRegionPassPlan(field,dry);
      expect(plan.surface.passes).toEqual([]);
      expect(plan.after).toBe(plan.afterBridges);
    }
  });
});
