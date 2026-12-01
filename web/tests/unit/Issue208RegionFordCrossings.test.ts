// MIT — #208 WG2c3c: shared shallow-water corridor and drainage replay.
import { describe, expect, it } from 'vitest';
import { buildRegionMacroGeography, type RegionMacroGeography } from '../../src/game/world/macroGeography';
import { ACTOR_RADIUS, createZoneNavigation } from '../../src/game/world/navigation';
import { buildRegionPassPlan } from '../../src/game/world/regionPassCrossings';
import { buildRegionFordPlan, sampleRegionChannelDepth, CHANNEL_STAGE_RISE,
  MAX_FORD_DEPTH, MAX_FORD_GRADE } from '../../src/game/world/regionFordCrossings';
import { auditRegionPassHydrology } from '../../src/game/world/regionPassHydrologyAudit';

function valley(transverse=20,transpose=false): RegionMacroGeography {
  const f=buildRegionMacroGeography(42,{width:480,height:480});
  const elevation=f.elevation.map((_,i)=>{
    const col=transpose?Math.floor(i/7):i%7,row=transpose?i%7:Math.floor(i/7);
    return 120-row*2+Math.abs(col-3)*transverse+(row===0?80:0);
  });
  return {...f,elevation,moisture:f.moisture.map(()=>.5)};
}
const opts={riverThreshold:16000,cellSize:20 as const,maxPasses:0};

describe('#208 WG2c3c shallow river crossings',()=>{
  it('derives downhill continuous stage from the actual owning field',()=>{
    const field=valley(),plan=buildRegionFordPlan(field,opts);
    const {channelProfiles,hydrology}=plan.surface;
    expect(channelProfiles.length).toBeGreaterThan(1);
    for(const p of channelProfiles){
      expect(p.stageStart).toBe(hydrology.surface[p.riverFrom]!+CHANNEL_STAGE_RISE);
      expect(p.stageEnd).toBe(hydrology.surface[p.riverTo]!+CHANNEL_STAGE_RISE);
      expect(p.stageStart).toBeGreaterThanOrEqual(p.stageEnd);
      const midpoint={x:(p.start.x+p.end.x)/2,y:(p.start.y+p.end.y)/2};
      const sample=sampleRegionChannelDepth(field,p,midpoint)!;
      expect(sample.depth).toBeCloseTo(CHANNEL_STAGE_RISE,10);
      expect(sample.waterElevation).toBeCloseTo(sample.groundElevation+sample.depth,10);
      const next=channelProfiles.find(q=>q.riverFrom===p.riverTo);
      if(next)expect(next.stageStart).toBe(p.stageEnd);
      const outside=p.start.x===p.end.x?
        {x:midpoint.x+p.width/2+1,y:midpoint.y}:{x:midpoint.x,y:midpoint.y+p.width/2+1};
      expect(sampleRegionChannelDepth(field,p,outside)).toBeNull();
      expect(sampleRegionChannelDepth(field,p,{x:NaN,y:0})).toBeNull();
    }
  });

  it('converts only a verified shallow corridor, with exact unchanged obstacles at 40/20/10 resolution',()=>{
    for(const transpose of [false,true])for(const cellSize of [40,20,10] as const){
      const field=valley(20,transpose),options={...opts,cellSize};
      const base=buildRegionPassPlan(field,options),plan=buildRegionFordPlan(field,options);
      expect(base.surface.bridges).toHaveLength(1);
      expect(plan.eligibleFordCount).toBe(1);
      expect(plan.surface.fords).toHaveLength(1);
      expect(plan.surface.bridges).toEqual([]);
      expect(plan.rejections).toEqual([]);
      expect(plan.surface.barriers).toEqual(base.surface.barriers);
      expect(plan.after).toEqual(base.after);
      expect(plan.surface.hydrology).toEqual(base.surface.hydrology);
      expect(plan.surface.rivers).toEqual(base.surface.rivers);
      const ford=plan.surface.fords[0]!,bridge=base.surface.bridges[0]!;
      expect(ford.id).toBe(bridge.id.replace('bridge/','ford/'));
      expect(ford.openedCellIds).toEqual(bridge.openedCellIds);
      expect(ford.footprint).toEqual(bridge.footprint);
      expect(ford.maxDepth).toBeCloseTo(CHANNEL_STAGE_RISE,10);
      expect(ford.maxGrade).toBeLessThanOrEqual(MAX_FORD_GRADE);
      expect(ford.cellDepths.map(d=>d.cellId)).toEqual(ford.openedCellIds);
      const opened=new Set(ford.openedCellIds);
      for(const cell of plan.surface.cells){
        const old=base.surface.cells[cell.id]!;
        expect(cell.blocked).toBe(old.blocked);
        if(opened.has(cell.id)){
          expect(cell.fordId).toBe(ford.id);
          expect(cell.bridgeId).toBeUndefined();
          expect(cell.river).toBe(true);
          expect(cell.lakeId).toBe(-1);
          expect(cell.steep).toBe(false);
        }else expect(cell).toEqual(old);
      }
      // Independent dense point checks against each conservative depth bound.
      for(const d of ford.cellDepths){
        expect(d.maxDepth).toBeLessThanOrEqual(MAX_FORD_DEPTH);
        const c=plan.surface.cells[d.cellId]!;
        for(let x=c.x;x<=c.x+c.width;x+=c.width/4)
          for(let y=c.y;y<=c.y+c.height;y+=c.height/4)
            for(const profile of plan.surface.channelProfiles){
              const sample=sampleRegionChannelDepth(field,profile,{x,y});
              if(sample)expect(sample.depth).toBeLessThanOrEqual(d.maxDepth+1e-8);
            }
      }
      const nav=createZoneNavigation(plan.surface.bounds,plan.surface.barriers);
      expect(nav.movementSegmentClear(ford.start,ford.end,plan.surface.barriers,ACTOR_RADIUS)).toBe(true);
      expect(Object.isFrozen(ford)).toBe(true);
      expect(Object.isFrozen(ford.cellDepths)).toBe(true);
    }
  });

  it('retains the bridge when banks, flow or grade cannot support a ford',()=>{
    for(const [field,options,reason] of [
      [valley(10),opts,'unsupported-bank'],
      [valley(20),{...opts,riverThreshold:4000},'width-or-flow'],
      [valley(30),opts,'grade-or-water']
    ] as const){
      const base=buildRegionPassPlan(field,options),plan=buildRegionFordPlan(field,options);
      expect(plan.surface.bridges).toEqual(base.surface.bridges);
      expect(plan.surface.fords).toEqual([]);
      expect(plan.eligibleFordCount).toBe(0);
      expect(plan.rejections.map(r=>r.reason)).toEqual([reason]);
      expect(plan.surface.cells).toEqual(base.surface.cells);
      expect(plan.surface.barriers).toEqual(base.surface.barriers);
    }
  });

  it('has deterministic immutable metadata and respects disabled and invalid ford budgets',()=>{
    const field=valley(),first=buildRegionFordPlan(field,opts);
    expect(JSON.stringify(buildRegionFordPlan(field,opts))).toBe(JSON.stringify(first));
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(first.surface.channelProfiles)).toBe(true);
    expect(Object.isFrozen(first.rejections)).toBe(true);
    const disabled=buildRegionFordPlan(field,{...opts,maxFords:0});
    expect(disabled.eligibleFordCount).toBe(1);
    expect(disabled.surface.fords).toEqual([]);
    expect(disabled.surface.bridges).toHaveLength(1);
    expect(disabled.surface.barriers).toEqual(first.surface.barriers);
    for(const maxFords of [-1,1.5,13,NaN,Infinity])
      expect(()=>buildRegionFordPlan(field,{...opts,maxFords})).toThrow(RangeError);
  });

  it('does not force a ford on representative generated crossings',()=>{
    for(const seed of [1161830871,2175735113]){
      const field=buildRegionMacroGeography(seed),options={cellSize:20 as const};
      const base=buildRegionPassPlan(field,options),plan=buildRegionFordPlan(field,options);
      expect(base.surface.bridges.length).toBeGreaterThan(0);
      expect(plan.surface.fords).toEqual([]);
      expect(plan.surface.bridges).toEqual(base.surface.bridges);
      expect(plan.rejections).toHaveLength(base.surface.bridges.length);
      expect(plan.after).toEqual(base.after);
    }
  },30000);
});

describe('#208 WG2c3c graded hydrology diagnostic',()=>{
  it('reports an unchanged macro network when no terrain was graded',()=>{
    const field=valley(),audit=auditRegionPassHydrology(field,opts);
    expect(audit.passCount).toBe(0);
    expect(audit.changedMacroVertexIds).toEqual([]);
    expect(audit.changedSubMacroVertexCount).toBe(0);
    expect(audit.macroNetworkUnchanged).toBe(true);
    expect(audit.requiresRefinedDrainageReview).toBe(false);
  });

  it('replays changed native vertices without claiming sub-macro drainage is certified',()=>{
    const field=buildRegionMacroGeography(774553914),options={cellSize:20 as const};
    const before=JSON.stringify(field);
    const a=auditRegionPassHydrology(field,options);
    expect(a.passCount).toBe(1);
    expect(a.changedMacroVertexIds).toEqual([3062,3063,3146,3147,3230,3231]);
    expect(a.changedSubMacroVertexCount).toBe(93);
    expect(a.changedDownstreamVertexCount).toBe(0);
    expect(a.changedFlowVertexCount).toBe(0);
    expect(a.changedRiverEdgeCount).toBe(0);
    expect(a.changedOutletFlowCount).toBe(0);
    expect(a.lakeGeometryUnchanged).toBe(true);
    expect(a.macroNetworkUnchanged).toBe(true);
    expect(a.requiresRefinedDrainageReview).toBe(true);
    expect(Object.isFrozen(a.changedMacroVertexIds)).toBe(true);
    expect(auditRegionPassHydrology(field,options)).toEqual(a);
    expect(JSON.stringify(field)).toBe(before);
  },30000);
});

describe('#208 WG2c3d full crossing candidate selection',()=>{
  function varyingBanks(): RegionMacroGeography {
    const field=valley();
    const transverse=[10,10,20,20,20,20,20];
    return {...field,elevation:field.elevation.map((_,i)=>{
      const row=Math.floor(i/7),col=i%7;
      return 120-row*2+Math.abs(col-3)*transverse[row]!+(row===0?80:0);
    })};
  }

  it('finds a valid shallow alternative before selecting the canonical bridge',()=>{
    const field=varyingBanks(),snapshot=JSON.stringify(field);
    const normal=buildRegionFordPlan(field,opts);
    const preferred=buildRegionFordPlan(field,{...opts,preferFords:true});
    expect(normal.candidateCount).toBe(10);
    expect(normal.eligibleCandidateFordCount).toBe(4);
    expect(normal.candidateRejections).toHaveLength(6);
    expect(preferred.candidateRejections).toEqual(normal.candidateRejections);
    expect(normal.surface.bridges.map(b=>b.id)).toEqual(['bridge/10/17/100']);
    expect(normal.rejections.map(r=>r.reason)).toEqual(['unsupported-bank']);
    expect(normal.surface.fords).toEqual([]);
    expect(preferred.surface.bridges).toEqual([]);
    expect(preferred.surface.fords.map(f=>f.id)).toEqual(['ford/10/17/140']);
    expect(preferred.rejections).toEqual([]);
    expect(preferred.before.components).toHaveLength(2);
    expect(preferred.after.components).toHaveLength(1);
    expect(preferred.surface.hydrology).toEqual(normal.surface.hydrology);
    expect(preferred.surface.rivers).toEqual(normal.surface.rivers);
    const ford=preferred.surface.fords[0]!;
    expect(ford.maxDepth).toBeLessThanOrEqual(MAX_FORD_DEPTH);
    expect(ford.maxGrade).toBeLessThanOrEqual(MAX_FORD_GRADE);
    const nav=createZoneNavigation(preferred.surface.bounds,preferred.surface.barriers);
    expect(nav.movementSegmentClear(ford.start,ford.end,preferred.surface.barriers,ACTOR_RADIUS)).toBe(true);
    const native=buildRegionPassPlan(field,{...opts,maxBridges:0});
    const opened=new Set(ford.openedCellIds);
    for(const cell of preferred.surface.cells){
      const old=native.surface.cells[cell.id]!;
      if(opened.has(cell.id)){
        expect(old.river&&old.blocked&&!old.steep&&old.lakeId===-1).toBe(true);
        expect(cell.fordId).toBe(ford.id);
        expect(cell.blocked).toBe(false);
      }else expect(cell).toEqual(old);
    }
    expect(Object.isFrozen(preferred.candidateRejections)).toBe(true);
    expect(JSON.stringify(buildRegionFordPlan(field,{...opts,preferFords:true}))).toBe(JSON.stringify(preferred));
    expect(JSON.stringify(field)).toBe(snapshot);
  });

  it('keeps canonical fallback when ford preference slots or the shared corridor budget are zero',()=>{
    const field=varyingBanks();
    const normal=buildRegionFordPlan(field,opts);
    const noPreference=buildRegionFordPlan(field,{...opts,preferFords:true,maxFords:0});
    expect(noPreference).toEqual(normal);
    const none=buildRegionFordPlan(field,{...opts,preferFords:true,maxBridges:0});
    expect(none.candidateCount).toBe(0);
    expect(none.eligibleCandidateFordCount).toBe(0);
    expect(none.evaluatedCorridorCount).toBe(0);
    expect(none.surface.bridges).toEqual([]);
    expect(none.surface.fords).toEqual([]);
    expect(none.after.components).toHaveLength(2);
  });

  it('preserves fallback when every generated candidate fails the same depth and bank policy',()=>{
    const field=buildRegionMacroGeography(2175735113),options={cellSize:20 as const};
    const normal=buildRegionFordPlan(field,options);
    const preferred=buildRegionFordPlan(field,{...options,preferFords:true});
    expect(normal.candidateCount).toBeGreaterThan(normal.evaluatedCorridorCount);
    expect(normal.eligibleCandidateFordCount).toBe(0);
    expect(normal.candidateRejections).toHaveLength(normal.candidateCount);
    expect(preferred).toEqual(normal);
  },30000);
});
