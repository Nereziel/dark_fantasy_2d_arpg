// MIT — #208 WG2c3l: bounded point placement and unchanged exact candidate API.
import { describe, expect, it } from 'vitest';
import { buildRegionMacroGeography } from '../../src/game/world/macroGeography';
import { buildRegionSurfaceGeometry, buildRegionSurfaceBarriers } from '../../src/game/world/regionSurfaceGeometry';
import { buildRegionReplayPassPlan } from '../../src/game/world/regionReplayPasses';
import { auditRegionAnchorConnectivity } from '../../src/game/world/regionAnchorConnectivity';
import { planRegionAnchorPlacement, MAX_ANCHOR_DISPLACEMENT, type RegionAnchorPlacementRequest } from '../../src/game/world/regionAnchorPlacement';
import { buildRegionCandidate, buildRegionCandidateWithAnchorPlacement } from '../../src/game/world/regionCandidateAcceptance';

function fixture(width: number,height: number,blocked: (x: number,y: number)=>boolean) {
  const f=buildRegionMacroGeography(42,{width,height});
  const base=buildRegionSurfaceGeometry({...f,elevation:f.elevation.map(()=>0)},
    {cellSize:10,riverThreshold:1e12});
  const cells=base.cells.map(c=>({...c,blocked:blocked(c.x,c.y)}));
  return {...base,cells,barriers:buildRegionSurfaceBarriers(cells,base.columns,base.rows)};
}
function wall(){return fixture(240,240,x=>x>=110&&x<130);}
const smallOptions={bounds:{width:960,height:640},cellSize:20 as const,bedCellSize:20 as const,
  maxPasses:0,maxReplayPasses:0,maxReplayBridges:0};

describe('#208 WG2c3l bounded anchor placement',()=>{
  it('moves a blocked point only inside its tolerance into the fixed anchor component',()=>{
    const s=wall(),snapshot=JSON.stringify(s);
    const requests=[{id:'fixed',point:{x:60,y:60},maxDisplacement:0},
      {id:'flex',point:{x:120,y:60},maxDisplacement:80}];
    const p=planRegionAnchorPlacement(s,requests);
    if(p.status!=='placed')throw Error('Expected local placement');
    expect(p.originalAudit.anchors[1]!.status).toBe('blocked');
    expect(p.originalAudit.allRequiredReachable).toBe(false);
    expect(p.placements[0]!.point).toEqual(requests[0]!.point);
    expect(p.placements[1]!.point).toEqual({x:60,y:20});
    expect(p.placements[1]!.displacement).toBeCloseTo(Math.hypot(60,40),10);
    expect(p.placements.every(a=>a.displacement<=a.maxDisplacement)).toBe(true);
    expect(p.anchorAudit).toEqual(auditRegionAnchorConnectivity(s,p.placements));
    expect(p.anchorAudit.allRequiredReachable).toBe(true);
    expect(p.anchorAudit.commonComponentIds.includes(p.componentId)).toBe(true);
    expect(JSON.stringify(s)).toBe(snapshot);
    expect(planRegionAnchorPlacement(s,requests)).toEqual(p);
    expect(Object.isFrozen(p)).toBe(true);
    expect(Object.isFrozen(p.placements)).toBe(true);
    expect(Object.isFrozen(p.placements[1]!.requestedPoint)).toBe(true);
  });

  it('finds an augmenting assignment when the nearest-free greedy assignment would fail',()=>{
    const s=fixture(160,120,(_,y)=>y<40||y>=80);
    const requests=[{id:'a',point:{x:45,y:30},maxDisplacement:40},
      {id:'b',point:{x:80,y:30},maxDisplacement:37},
      {id:'c',point:{x:80,y:30},maxDisplacement:37}];
    const p=planRegionAnchorPlacement(s,requests);
    if(p.status!=='placed')throw Error('Expected augmenting path to free x60');
    expect(p.evidence.map(e=>e.candidateCount)).toEqual([2,2,2]);
    expect(p.placements.map(a=>a.point)).toEqual([{x:20,y:60},{x:100,y:60},{x:60,y:60}]);
    expect(p.placements.every(a=>a.displacement<=a.maxDisplacement)).toBe(true);
    expect(p.anchorAudit.allRequiredReachable).toBe(true);
    const reverse=planRegionAnchorPlacement(s,[...requests].reverse());
    if(reverse.status!=='placed')throw Error('Placement depends on caller order');
    expect([...reverse.placements].reverse()).toEqual(p.placements);
    expect(reverse.componentId).toBe(p.componentId);
  });

  it('rejects missing points, separate components and impossible distinct assignments without moving fixed points',()=>{
    const s=wall();
    const fixed={id:'a',point:{x:60,y:60},maxDisplacement:0};
    const cases: {requests: RegionAnchorPlacementRequest[];reason: string}[]=[
      {requests:[],reason:'missing-required-anchors'},
      {requests:[{id:'wall',point:{x:120,y:60},maxDisplacement:0}],reason:'no-local-candidate'},
      {requests:[fixed,{id:'b',point:{x:180,y:60},maxDisplacement:0}],reason:'no-common-component'},
      {requests:[fixed,{id:'b',point:fixed.point,maxDisplacement:0}],reason:'no-distinct-assignment'},
      {requests:[fixed,{id:'b',point:{x:120,y:60},maxDisplacement:60}],reason:'no-distinct-assignment'}
    ];
    for(const entry of cases){
      const p=planRegionAnchorPlacement(s,entry.requests);
      if(p.status!=='rejected')throw Error('Unexpected successful placement');
      expect(p.reason).toBe(entry.reason);
      expect('placements' in p).toBe(false);
      expect('anchorAudit' in p).toBe(false);
    }
    const movable=planRegionAnchorPlacement(s,[{...fixed,id:'b',maxDisplacement:40},fixed]);
    if(movable.status!=='placed')throw Error('Expected distinct flexible point');
    expect(movable.placements[1]!.point).toEqual(fixed.point);
    expect(movable.placements[0]!.displacement).toBe(40);
    expect(MAX_ANCHOR_DISPLACEMENT).toBe(320);
    for(const maxDisplacement of [-1,321,Infinity,NaN])
      expect(()=>planRegionAnchorPlacement(s,[{...fixed,maxDisplacement}])).toThrow(RangeError);
  });

  it('keeps the exact candidate API and its retry prefix unchanged for distinct fixed requests',()=>{
    const anchors=[{id:'a',point:{x:140,y:180}},{id:'b',point:{x:145,y:185}}];
    const requests=anchors.map(a=>({...a,maxDisplacement:0}));
    const exact=buildRegionCandidate(3,anchors,smallOptions);
    const p=buildRegionCandidateWithAnchorPlacement(3,requests,smallOptions);
    if(exact.status!=='accepted'||p.status!=='accepted')throw Error('Expected second candidate');
    expect(exact.selectedAttempt).toBe(1);
    expect(p.selectedAttempt).toBe(exact.selectedAttempt);
    expect(p.terrainSeed).toBe(exact.terrainSeed);
    expect(p.worldSeed).toBe(3);
    expect(p.plan).toEqual(exact.plan);
    expect(p.requiredAnchors).toEqual(anchors);
    expect(p.placementRequests).toEqual(requests);
    expect(p.resolvedAnchors?.map(a=>({id:a.id,point:a.point}))).toEqual(anchors);
    expect(p.resolvedAnchors?.every(a=>a.displacement===0)).toBe(true);
    expect(p.attempts[0]!.failure).toBe('anchor-placement-unavailable');
    expect(exact.attempts[0]!.failure).toBe('anchor-blocked');
    expect('placementRequests' in exact).toBe(false);
    expect('resolvedAnchors' in exact).toBe(false);
    expect(exact.attempts.every(a=>!('placement' in a))).toBe(true);
    const failed=buildRegionCandidateWithAnchorPlacement(3,requests,{...smallOptions,maxAttempts:1});
    expect(failed.status).toBe('rejected');
    expect(failed.attempts).toEqual(p.attempts.slice(0,1));
    expect('plan' in failed).toBe(false);
    expect('resolvedAnchors' in failed).toBe(false);
    expect(()=>buildRegionCandidateWithAnchorPlacement(3,[{...requests[0]!,maxDisplacement:321}],smallOptions)).toThrow(RangeError);
  },30000);

  it('accepts a full-size region using a measured local shift without changing its terrain seed or geometry',()=>{
    const requests=[
      {id:'town-fixture',point:{x:1100,y:2100},maxDisplacement:160},
      {id:'north-fixture',point:{x:3100,y:900},maxDisplacement:160},
      {id:'east-fixture',point:{x:5500,y:2500},maxDisplacement:160},
      {id:'crypt-fixture',point:{x:4300,y:3400},maxDisplacement:160}
    ];
    const seed=198677718,options={cellSize:20 as const,bedCellSize:10 as const,maxAttempts:1};
    const p=buildRegionCandidateWithAnchorPlacement(seed,requests,options);
    if(p.status!=='accepted')throw Error('Expected first terrain with local placement');
    expect(p.worldSeed).toBe(seed);
    expect(p.terrainSeed).toBe(seed);
    expect(p.selectedAttempt).toBe(0);
    expect(p.resolvedAnchors?.map(a=>a.displacement)).toEqual([0,0,0,20]);
    expect(p.resolvedAnchors?.[3]?.point).toEqual({x:4300,y:3380});
    const placement=p.attempts[0]!.placement;
    if(!placement||placement.status!=='placed')throw Error('Missing placement evidence');
    expect(placement.originalAudit.allRequiredReachable).toBe(false);
    expect(placement.anchorAudit.allRequiredReachable).toBe(true);
    expect(p.attempts[0]!.anchorAudit).toEqual(placement.anchorAudit);
    expect(p.plan).toEqual(buildRegionReplayPassPlan(buildRegionMacroGeography(seed),options));
    expect(Object.isFrozen(p.resolvedAnchors)).toBe(true);
  },30000);
});
