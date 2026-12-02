// MIT — #208 WG2c3j: strict dry-pass replay and exact-anchor connectivity evidence.
import { describe, expect, it } from 'vitest';
import { buildRegionMacroGeography, type RegionMacroGeography } from '../../src/game/world/macroGeography';
import { buildRegionDrainageGrid } from '../../src/game/world/regionHydrology';
import { buildRegionReplayBridgePlan } from '../../src/game/world/regionReplayBridges';
import { buildRegionReplayPassPlan } from '../../src/game/world/regionReplayPasses';
import { auditRegionAnchorConnectivity } from '../../src/game/world/regionAnchorConnectivity';
import { buildRegionSurfaceGeometry, buildRegionSurfaceBarriers } from '../../src/game/world/regionSurfaceGeometry';
import { sampleMountainPassElevation } from '../../src/game/world/regionPassCrossings';
import { ACTOR_RADIUS, createZoneNavigation } from '../../src/game/world/navigation';

function dryStep(transpose=false,ridge=false): RegionMacroGeography {
  const f=buildRegionMacroGeography(42,{width:640,height:640});
  return {...f,elevation:f.elevation.map((_,i)=>{
    const a=transpose?Math.floor(i/9):i%9;
    return ridge?200+(a===4?40:0):200+a*24+(a>=4?14:0);
  }),moisture:f.moisture.map(()=>.5)};
}
const opts={cellSize:40 as const,bedCellSize:10 as const,riverThreshold:1e12,maxPasses:0,maxReplayBridges:0};

describe('#208 WG2c3j replayed dry grading',()=>{
  it('joins a monotone steep step at all lattice resolutions without changing drainage routes',()=>{
    for(const transpose of [false,true])for(const bedCellSize of [10,20,40] as const){
      const f=dryStep(transpose),snapshot=JSON.stringify(f),options={...opts,bedCellSize};
      const base=buildRegionReplayBridgePlan(f,options).surface,p=buildRegionReplayPassPlan(f,options),s=p.surface;
      expect(p.before.components).toHaveLength(2);
      expect(p.after.components).toHaveLength(1);
      expect(p.eligibleCandidateCount).toBe(12);
      expect(p.drainageReplayCount).toBe(1);
      expect(p.drainageRejectedCount).toBe(0);
      expect(s.replayPasses).toHaveLength(1);
      expect(s.hydrology).toEqual(buildRegionDrainageGrid(s.heightGrid,{riverThreshold:1e12}));
      expect(s.hydrology.downstream).toEqual(base.hydrology.downstream);
      expect(s.hydrology.flow).toEqual(base.hydrology.flow);
      expect(s.hydrology.lakes).toEqual(base.hydrology.lakes);
      expect(s.hydrology.rivers).toEqual(base.hydrology.rivers);
      const pass=s.replayPasses[0]!,g=s.heightGrid,fp=pass.footprint,cs=g.cellSize;
      const opened=new Set(pass.openedCellIds),coverage=new Uint8Array(s.cells.length);
      expect(pass.maxCutFill).toBeCloseTo(3.5,8);
      expect(pass.openedCellIds.length).toBe(bedCellSize===10?112:bedCellSize===20?24:6);
      expect(Object.isFrozen(pass.elevation)).toBe(true);
      for(let row=0;row<=pass.rows;row++)for(let col=0;col<=pass.columns;col++){
        const point={x:fp.x+col*cs,y:fp.y+row*cs};
        const id=point.y/cs*(g.columns+1)+point.x/cs;
        expect(g.elevation[id]).toBe(pass.elevation[row*(pass.columns+1)+col]);
        expect(sampleMountainPassElevation(pass,point)).toBeCloseTo(g.elevation[id]!,10);
        if(row===0||row===pass.rows||col===0||col===pass.columns)
          expect(g.elevation[id]).toBe(base.heightGrid.elevation[id]);
      }
      for(const b of s.barriers)for(let y=b.y;y<b.y+b.height;y+=cs)for(let x=b.x;x<b.x+b.width;x+=cs){
        const id=Math.floor(y/cs)*s.columns+Math.floor(x/cs);coverage[id]=coverage[id]!+1;
      }
      for(const c of s.cells){
        const old=base.cells[c.id]!;
        if(c.blocked!==(opened.has(c.id)?false:old.blocked)||coverage[c.id]!==Number(c.blocked)
          ||c.river!==old.river||c.lakeId!==old.lakeId||JSON.stringify(c.wetLakeIds)!==JSON.stringify(old.wetLakeIds))
          throw Error('Dry grading modified unowned barriers');
        if(opened.has(c.id)&&(!old.steep||c.steep||c.replayPassId!==pass.id))
          throw Error('Invalid pass opening');
      }
      const nav=createZoneNavigation(s.bounds,s.barriers);
      expect(nav.movementSegmentClear(pass.start,pass.end,s.barriers,ACTOR_RADIUS)).toBe(true);
      const anchors=[{id:'town',point:transpose?{x:300,y:100}:{x:100,y:300}},
        {id:'crypt',point:transpose?{x:300,y:540}:{x:540,y:300}}];
      expect(auditRegionAnchorConnectivity(base,anchors).allRequiredReachable).toBe(false);
      expect(auditRegionAnchorConnectivity(s,anchors).allRequiredReachable).toBe(true);
      expect(JSON.stringify(f)).toBe(snapshot);
    }
  },30000);

  it('rejects a geometrically plausible ridge when drainage changes and bounds the replay work',()=>{
    const f=dryStep(false,true);
    const p=buildRegionReplayPassPlan(f,{...opts,maxPassDrainageReplays:2});
    expect(p.before.components).toHaveLength(2);
    expect(p.eligibleCandidateCount).toBe(12);
    expect(p.drainageReplayCount).toBe(2);
    expect(p.drainageRejectedCount).toBe(2);
    expect(p.replayBudgetExhausted).toBe(true);
    expect(p.surface.replayPasses).toEqual([]);
    expect(p.after).toBe(p.before);
    const base=buildRegionReplayBridgePlan(f,opts).surface;
    expect(p.surface.cells).toEqual(base.cells);
    expect(p.surface.heightGrid).toEqual(base.heightGrid);
    expect(p.surface.hydrology).toEqual(base.hydrology);
  });

  it('keeps bounded first-rejection evidence for all three unresolved pilot seeds',()=>{
    for(const [seed,sizes,considered] of [
      [1013904242,[13468,5],6],[2415085441,[14110,9],0],
      [1161830871,[13339,2,2,1,3,24,7],14]
    ] as const){
      const f=buildRegionMacroGeography(seed);
      const p=buildRegionReplayPassPlan(f,{cellSize:20,bedCellSize:10});
      expect(p.componentEvidence.map(c=>c.sampleCount)).toEqual([...sizes]);
      expect(p.consideredCorridorCount).toBe(considered);
      expect(p.eligibleCandidateCount).toBe(0);
      expect(p.drainageReplayCount).toBe(0);
      expect(p.after).toBe(p.before);
      expect(p.surface.replayPasses).toEqual([]);
      for(const c of p.componentEvidence){
        expect(c.eligible+Object.values(c.rejected).reduce((a,b)=>a+b,0)).toBe(c.corridors);
        expect(Object.isFrozen(c.rejected)).toBe(true);
      }
      expect(p.componentEvidence.reduce((sum,c)=>sum+c.corridors,0)).toBe(considered*2);
    }
  },30000);

  it('preserves accepted replay decks and supports disabled or exhausted pass budgets',()=>{
    const f=buildRegionMacroGeography(1788458156),options={cellSize:20 as const,bedCellSize:10 as const};
    const p=buildRegionReplayPassPlan(f,options);
    const base=buildRegionReplayBridgePlan(f,options);
    expect(p.surface.decks).toHaveLength(1);
    expect(p.surface.decks).toEqual(base.surface.decks);
    expect(p.surface.cells).toEqual(base.surface.cells);
    expect(p.after).toBe(p.before);
    expect(p.surface.heightGrid).toEqual(base.surface.heightGrid);
    const fixture=dryStep();
    const disabled=buildRegionReplayPassPlan(fixture,{...opts,maxReplayPasses:0});
    expect(disabled.eligibleCandidateCount).toBe(12);
    expect(disabled.drainageReplayCount).toBe(0);
    expect(disabled.replayBudgetExhausted).toBe(false);
    expect(disabled.after).toBe(disabled.before);
    const capped=buildRegionReplayPassPlan(fixture,{...opts,maxPassDrainageReplays:0});
    expect(capped.eligibleCandidateCount).toBe(12);
    expect(capped.drainageReplayCount).toBe(0);
    expect(capped.replayBudgetExhausted).toBe(true);
    for(const maxReplayPasses of [-1,13,NaN,1.5])
      expect(()=>buildRegionReplayPassPlan(fixture,{...opts,maxReplayPasses})).toThrow(RangeError);
    for(const maxPassDrainageReplays of [-1,17,NaN,1.5])
      expect(()=>buildRegionReplayPassPlan(fixture,{...opts,maxPassDrainageReplays})).toThrow(RangeError);
  },30000);
});

describe('#208 WG2c3j exact required anchor audit',()=>{
  it('proves swept links from non-grid anchor coordinates and refuses blocked, separate or empty anchors',()=>{
    const base=buildRegionReplayBridgePlan(dryStep(),opts).surface;
    const anchors=[{id:'town',point:{x:105,y:301}},{id:'village',point:{x:112,y:401}}];
    const audit=auditRegionAnchorConnectivity(base,anchors);
    expect(audit.allRequiredReachable).toBe(true);
    expect(audit.commonComponentIds).toHaveLength(1);
    const nav=createZoneNavigation(base.bounds,base.barriers);
    for(const a of audit.anchors){
      expect(a.status).toBe('linked');
      for(const link of a.links){
        expect(Math.hypot(a.point.x-link.point.x,a.point.y-link.point.y)).toBeLessThanOrEqual(80);
        expect(nav.movementSegmentClear(a.point,link.point,base.barriers,ACTOR_RADIUS)).toBe(true);
      }
    }
    const separated=auditRegionAnchorConnectivity(base,[...anchors,{id:'crypt',point:{x:540,y:300}}]);
    expect(separated.anchors.every(a=>a.status==='linked')).toBe(true);
    expect(separated.commonComponentIds).toEqual([]);
    expect(separated.allRequiredReachable).toBe(false);
    const blocked=auditRegionAnchorConnectivity(base,[...anchors,{id:'cliff',point:{x:280,y:300}}]);
    expect(blocked.anchors[2]!.status).toBe('blocked');
    expect(blocked.allRequiredReachable).toBe(false);
    expect(auditRegionAnchorConnectivity(base,[]).allRequiredReachable).toBe(false);
    expect(auditRegionAnchorConnectivity(base,anchors)).toEqual(audit);
    expect(Object.isFrozen(audit.anchors)).toBe(true);
    expect(()=>auditRegionAnchorConnectivity(base,[anchors[0]!,anchors[0]!])).toThrow(RangeError);
    expect(()=>auditRegionAnchorConnectivity(base,[{id:'bad',point:{x:NaN,y:0}}])).toThrow(RangeError);
    expect(()=>auditRegionAnchorConnectivity(base,Array.from({length:129},(_,i)=>({id:String(i),point:{x:100,y:100}})))).toThrow(RangeError);
  });

  it('does not certify an occupiable point inside a pocket without any accessible sample center',()=>{
    const f=buildRegionMacroGeography(42,{width:160,height:160});
    const dry=buildRegionSurfaceGeometry({...f,elevation:f.elevation.map(()=>0)},
      {cellSize:10,riverThreshold:1e12});
    const cells=dry.cells.map(c=>({...c,blocked:!(c.x>=30&&c.x<70&&c.y>=30&&c.y<70)}));
    const surface={...dry,cells,barriers:buildRegionSurfaceBarriers(cells,dry.columns,dry.rows)};
    const anchor={id:'pocket',point:{x:50,y:50}};
    const nav=createZoneNavigation(surface.bounds,surface.barriers);
    expect(nav.canOccupy(anchor.point,ACTOR_RADIUS,surface.barriers)).toBe(true);
    const audit=auditRegionAnchorConnectivity(surface,[anchor]);
    expect(audit.anchors[0]!.status).toBe('no-sample-link');
    expect(audit.anchors[0]!.links).toEqual([]);
    expect(audit.allRequiredReachable).toBe(false);
  });
});
