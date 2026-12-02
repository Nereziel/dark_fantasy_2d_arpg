// MIT — #208 WG4c: exact local earthworks and strict whole-region replay.
import { describe, expect, it } from 'vitest';
import { buildRegionMacroGeography } from '../../src/game/world/macroGeography';
import { buildRegionReplayPassPlan, regionReplayDrainageUnchanged } from '../../src/game/world/regionReplayPasses';
import { buildRegionBiomeField } from '../../src/game/world/regionBiomes';
import { buildRegionSurfaceBarriers } from '../../src/game/world/regionSurfaceGeometry';
import { createRegionSettlementEnvelopeTest, createRegionSettlementPadTest, inspectRegionSettlementEnvelope } from '../../src/game/world/regionSuitability';
import { gradeRegionSettlementPads, SETTLEMENT_GRADE_APRON, SETTLEMENT_MAX_CUT_FILL } from '../../src/game/world/regionSettlementGrading';
import { planGradedRegionSiteReservations, MAX_SETTLEMENT_GRADE_REPLAYS, MAX_SETTLEMENT_GRADE_PROPOSALS } from '../../src/game/world/regionSettlementGradingSearch';
import { planRegionSiteReservations, type RegionSiteRequest } from '../../src/game/world/regionSiteReservations';
import { buildActIRegionSiteCandidate, ACT_I_REGION_SITE_SPECS } from '../../src/game/world/actIRegionSites';

const opts={cellSize:20 as const,bedCellSize:20 as const,riverThreshold:1e12,maxPasses:0,maxReplayPasses:0,maxReplayBridges:0};
function fixture(slope=.16,width=640,height=640,moisture=.44){
  const f=buildRegionMacroGeography(42,{width,height});
  const elevation=f.elevation.map((_,i)=>40+slope*Math.min(width,(i%(f.columns+1))*f.cellSize));
  return buildRegionBiomeField(buildRegionReplayPassPlan({...f,elevation,moisture:f.moisture.map(()=>moisture)},opts).surface,42);
}
const pad={id:'court',point:{x:320,y:320},halfWidth:40,halfHeight:40};
describe('#208 WG4c drainage-gated settlement earthworks',()=>{
  it('compresses native grade with exact seams, unchanged drainage, water and collision authority',()=>{
    const field=fixture(),s=field.surface,before=JSON.stringify(s);
    expect(createRegionSettlementPadTest(field)(pad.point,40,40)).toBe(false);
    const p=gradeRegionSettlementPads(field,[pad]);
    if(p.status!=='accepted')throw Error('Expected drainage-preserving mild-slope patch: '+p.reason);
    const t=p.field.surface,g=s.heightGrid,stride=s.columns+1,patch=p.evidence.patches[0]!;
    expect(patch.core).toEqual({x:280,y:280,width:80,height:80});
    expect(patch.support).toEqual({x:200,y:200,width:240,height:240});
    expect(p.evidence.replayed).toBe(true);
    expect(p.evidence.changedVertexCount).toBeGreaterThan(0);
    expect(p.evidence.maxCutFill).toBeLessThanOrEqual(SETTLEMENT_MAX_CUT_FILL);
    expect(p.evidence.cutVolume).toBeGreaterThan(0);expect(p.evidence.fillVolume).toBeGreaterThan(0);
    expect(regionReplayDrainageUnchanged(s,t)).toBe(true);
    expect(t.hydrology.downstream).toEqual(s.hydrology.downstream);
    expect(t.hydrology.flow).toEqual(s.hydrology.flow);
    expect(t.channelProfiles).toEqual(s.channelProfiles);
    expect(t.barriers).toBe(s.barriers);expect(t.decks).toBe(s.decks);expect(t.replayPasses).toBe(s.replayPasses);
    expect(t.cells.map(c=>c.blocked)).toEqual(s.cells.map(c=>c.blocked));
    expect(createRegionSettlementPadTest(p.field)(pad.point,40,40)).toBe(true);
    let cut=0,fill=0,changed=0;
    for(let i=0;i<g.elevation.length;i++){
      const x=i%stride*s.cellSize,y=Math.floor(i/stride)*s.cellSize,d=t.heightGrid.elevation[i]!-g.elevation[i]!;
      if(x<=200||x>=440||y<=200||y>=440)expect(d).toBe(0);
      if(d!==0)changed++;
      if(d<0)cut-=d*s.cellSize*s.cellSize;else fill+=d*s.cellSize*s.cellSize;
    }
    expect(changed).toBe(p.evidence.changedVertexCount);
    expect(cut).toBeCloseTo(p.evidence.cutVolume,8);expect(fill).toBeCloseTo(p.evidence.fillVolume,8);
    expect(JSON.stringify(s)).toBe(before);
    expect(Object.isFrozen(t.heightGrid.elevation)).toBe(true);
    const repeat=gradeRegionSettlementPads(field,[pad]);
    expect(repeat).toEqual(p);
  });

  it('protects disjoint pad cores from overlapping aprons and rejects shared core vertices',()=>{
    const b=fixture(),a={...pad,id:'a',point:{x:320,y:260}},c={...pad,id:'b',point:{x:320,y:380}};
    const p=gradeRegionSettlementPads(b,[a,c]);
    if(p.status!=='accepted')throw Error('Expected protected multi-pad replay: '+p.reason);
    expect(p.evidence.patches).toHaveLength(2);
    expect(p.evidence.patches[0]!.support.y+p.evidence.patches[0]!.support.height)
      .toBeGreaterThan(p.evidence.patches[1]!.support.y);
    const strict=createRegionSettlementPadTest(p.field);
    expect(strict(a.point,40,40)).toBe(true);expect(strict(c.point,40,40)).toBe(true);
    expect(regionReplayDrainageUnchanged(b.surface,p.field.surface)).toBe(true);
    expect(gradeRegionSettlementPads(b,[c,a])).toEqual(p);
    const overlap=gradeRegionSettlementPads(b,[a,{...c,point:{x:320,y:340}}]);
    expect(overlap.status).toBe('rejected');
    if(overlap.status==='rejected')expect(overlap.reason).toBe('overlapping-cores');
    expect(overlap.evidence.replayed).toBe(false);expect('field' in overlap).toBe(false);
  });

  it('fails closed at boundaries, protected water and unsupported pad requests',()=>{
    const b=fixture(),s=b.surface;
    const edge=gradeRegionSettlementPads(b,[{...pad,point:{x:80,y:320}}]);
    expect(edge.status).toBe('rejected');
    if(edge.status==='rejected')expect(edge.reason).toBe('boundary');
    const cells=s.cells.map(c=>Object.freeze({...c,...(c.x===220&&c.y===220?{river:true,blocked:true}:{})}));
    const wet=buildRegionBiomeField({...s,cells,barriers:buildRegionSurfaceBarriers(cells,s.columns,s.rows)},42);
    const p=gradeRegionSettlementPads(wet,[pad]);
    expect(p.status).toBe('rejected');
    if(p.status==='rejected')expect(p.reason).toBe('protected-ground');
    expect(p.evidence.replayed).toBe(false);expect('field' in p).toBe(false);
    const flat=gradeRegionSettlementPads(fixture(0),[pad]);
    expect(flat.status).toBe('rejected');if(flat.status==='rejected')expect(flat.reason).toBe('no-change');
    expect(()=>gradeRegionSettlementPads(b,[pad,pad])).toThrow(RangeError);
    expect(()=>gradeRegionSettlementPads(b,[{...pad,halfWidth:101}])).toThrow(RangeError);
    expect(()=>gradeRegionSettlementPads(b,[])).toThrow(RangeError);
  });

  it('rejects newly steep apron cells before drainage replay and never publishes failed proposals',()=>{
    const field=fixture(.16);
    const p=gradeRegionSettlementPads(field,[{...pad,halfWidth:100,halfHeight:100}]);
    if(p.status==='accepted')expect(regionReplayDrainageUnchanged(field.surface,p.field.surface)).toBe(true);
    else expect('field' in p).toBe(false);
    const f=buildRegionMacroGeography(42,{width:640,height:640});
    const v=f.elevation.map((_,i)=>40+.16*(i%(f.columns+1))*80+.15*Math.floor(i/(f.columns+1))*80);
    const terrain=buildRegionReplayPassPlan({...f,elevation:v,moisture:f.moisture.map(()=>.44)},opts).surface;
    const b=buildRegionBiomeField(terrain,42),before=JSON.stringify(terrain);
    const trial=gradeRegionSettlementPads(b,[pad]);
    expect(trial.status).toBe('rejected');
    if(trial.status==='rejected')expect(trial.reason).toBe('new-barrier');
    expect(trial.evidence.replayed).toBe(false);expect('field' in trial).toBe(false);
    expect(JSON.stringify(terrain)).toBe(before);
  });

  it('pins real-world exact drainage rejection and preserves the original owning field',()=>{
    const terrain=buildRegionReplayPassPlan(buildRegionMacroGeography(1609937396),{cellSize:20,bedCellSize:20}).surface;
    const field=buildRegionBiomeField(terrain,596033154);
    const p=planGradedRegionSiteReservations(field,ACT_I_REGION_SITE_SPECS,50000);
    expect(p.plan.status).toBe('rejected');
    expect(p.field).toBe(field);
    expect(p.grading.attemptedSiteId).toBe('north-village');
    const trial=p.grading.trials.find(t=>t.sampleId===3070);
    expect(trial?.result).toBe('drainage');
    expect(trial?.evidence.replayed).toBe(true);
    expect(trial?.evidence.changedVertexCount).toBe(211);
  },30000);

  it('reports all vetoes with the exact envelope predicate, including overlapping reasons',()=>{
    const dry=fixture(.16),s=dry.surface;
    const cells=s.cells.map(c=>Object.freeze({...c,...(c.x===220&&c.y===220?{river:true,blocked:true,deckId:'fixture'}:{})}));
    const b=buildRegionBiomeField({...s,cells,barriers:buildRegionSurfaceBarriers(cells,s.columns,s.rows)},42);
    const p={x:320,y:320},original=inspectRegionSettlementEnvelope(dry,p,100,100);
    expect(original.outside).toBe(false);expect(Object.values(original.counts).every(v=>v===0)).toBe(true);
    expect(createRegionSettlementEnvelopeTest(dry)(p,100,100)).toBe(true);
    const veto=inspectRegionSettlementEnvelope(b,p,110,110);
    expect(veto.counts.blocked).toBe(1);expect(veto.counts.water).toBe(1);expect(veto.counts.crossing).toBe(1);
    expect(veto.counts.waterDistance).toBeGreaterThan(0);expect(veto.counts.biome).toBeGreaterThan(0);
    expect(createRegionSettlementEnvelopeTest(b)(p,110,110)).toBe(false);
    expect(inspectRegionSettlementEnvelope(b,{x:20,y:20},100,100).outside).toBe(true);
    expect(inspectRegionSettlementEnvelope(fixture(.35),p,100,100).counts.grade).toBeGreaterThan(0);
  });

  it('keeps native acceptance and rejects bounded unsuccessful grading without replacing the original field',()=>{
    const b=fixture(0),req:RegionSiteRequest={id:'east-village',kind:'settlement',anchor:{x:300/640,y:300/640},
      maxDisplacement:0,halfWidth:180,halfHeight:160,minGap:80};
    const p=planGradedRegionSiteReservations(b,[req],50000);
    expect(p.plan).toEqual(planRegionSiteReservations(b,[req],50000,'native-pads'));
    expect(p.field).toBe(b);expect(p.grading.trials).toHaveLength(0);
    const sloped=fixture(.16);
    const attempt=planGradedRegionSiteReservations(sloped,[req],50000);
    expect(attempt.grading.proposalCount).toBeLessThanOrEqual(MAX_SETTLEMENT_GRADE_PROPOSALS);
    expect(attempt.grading.replayCount).toBeLessThanOrEqual(MAX_SETTLEMENT_GRADE_REPLAYS);
    if(attempt.plan.status==='rejected')expect(attempt.field).toBe(sloped);
    else{
      expect(attempt.plan.settlementPadAudit?.allAccessClear).toBe(true);
      expect(attempt.plan.settlementPadAudit?.conservativeAnchorAudit.allRequiredReachable).toBe(true);
      expect(regionReplayDrainageUnchanged(sloped.surface,attempt.field.surface)).toBe(true);
    }
    const p2=buildActIRegionSiteCandidate(42,{...opts,bounds:{width:480,height:240},maxAttempts:1,settlementMode:'graded-pads'});
    expect(p2.status).toBe('rejected');expect('terrain' in p2).toBe(false);
    expect(p2.attempts[0]!.grading?.trials).toHaveLength(0);
  },30000);
});
