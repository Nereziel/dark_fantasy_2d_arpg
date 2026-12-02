// MIT — #208 WG2c3k: deterministic retries and explicit fail-closed acceptance.
import { describe, expect, it } from 'vitest';
import { buildRegionMacroGeography, deriveRegionStreamSeed, REGION_GENERATOR_VERSION } from '../../src/game/world/macroGeography';
import { buildRegionReplayPassPlan } from '../../src/game/world/regionReplayPasses';
import { auditRegionAnchorConnectivity } from '../../src/game/world/regionAnchorConnectivity';
import { buildRegionCandidate, regionCandidateTerrainSeed, REGION_CANDIDATE_MAX_ATTEMPTS,
  REGION_CANDIDATE_DEFAULT_ATTEMPTS } from '../../src/game/world/regionCandidateAcceptance';

const opts={bounds:{width:960,height:640},cellSize:20 as const,bedCellSize:20 as const,
  maxPasses:0,maxReplayPasses:0,maxReplayBridges:0};
const anchors=[{id:'town-fixture',point:{x:140,y:180}},
  {id:'crypt-fixture',point:{x:145,y:185}}];

describe('#208 WG2c3k bounded region candidate acceptance',()=>{
  it('uses a stable distinct uint32 retry prefix and keeps the original seed first',()=>{
    expect(REGION_CANDIDATE_MAX_ATTEMPTS).toBe(4);
    expect(REGION_CANDIDATE_DEFAULT_ATTEMPTS).toBe(3);
    for(const seed of [0,1,42,0xffffffff]){
      const sequence=Array.from({length:REGION_CANDIDATE_MAX_ATTEMPTS},(_,i)=>regionCandidateTerrainSeed(seed,i));
      expect(sequence[0]).toBe(seed);
      expect(new Set(sequence).size).toBe(sequence.length);
      expect(sequence.every(s=>Number.isSafeInteger(s)&&s>=0&&s<=0xffffffff)).toBe(true);
    }
    expect(regionCandidateTerrainSeed(3,1)).toBe(2654435772);
    expect(regionCandidateTerrainSeed(6,2)).toBe(1013904248);
    expect(regionCandidateTerrainSeed(0xffffffff,1)).toBe(2654435768);
    for(const seed of [-1,0x100000000,NaN,1.5])
      expect(()=>regionCandidateTerrainSeed(seed,0)).toThrow(RangeError);
    for(const index of [-1,4,NaN,1.5])
      expect(()=>regionCandidateTerrainSeed(0,index)).toThrow(RangeError);
  });

  it('accepts the first valid unmodified pipeline result even with optional isolated terrain',()=>{
    const p=buildRegionCandidate(0,anchors,opts);
    if(p.status!=='accepted')throw Error('Expected accepted original terrain');
    expect(p.version).toBe(REGION_GENERATOR_VERSION);
    expect(p.worldSeed).toBe(0);
    expect(p.terrainSeed).toBe(0);
    expect(p.selectedAttempt).toBe(0);
    expect(p.attempts).toHaveLength(1);
    expect(p.attempts[0]!.componentCount).toBe(7);
    expect(p.attempts[0]!.isolatedSampleCount).toBeGreaterThan(0);
    expect(p.attempts[0]!.failure).toBe(null);
    const field=buildRegionMacroGeography(0,opts.bounds);
    expect(p.plan).toEqual(buildRegionReplayPassPlan(field,opts));
    expect(p.attempts[0]!.anchorAudit).toEqual(auditRegionAnchorConnectivity(p.plan.surface,anchors));
    expect(p.attempts[0]!.anchorAudit.allRequiredReachable).toBe(true);
    expect(p.plan.surface.heightGrid.cellSize).toBe(20);
    expect(p.plan.surface.heightGrid.seed).toBe(p.terrainSeed);
  });

  it('selects the second or third valid terrain without replacing the root world seed',()=>{
    for(const [seed,index,terrainSeed] of [[3,1,2654435772],[6,2,1013904248]] as const){
      const p=buildRegionCandidate(seed,anchors,opts);
      if(p.status!=='accepted')throw Error('Expected deterministic accepted retry');
      expect(p.worldSeed).toBe(seed);
      expect(p.selectedAttempt).toBe(index);
      expect(p.terrainSeed).toBe(terrainSeed);
      expect(p.attempts).toHaveLength(index+1);
      expect(p.attempts.map(a=>a.terrainSeed)).toEqual(
        Array.from({length:index+1},(_,i)=>regionCandidateTerrainSeed(seed,i)));
      expect(p.attempts.slice(0,index).every(a=>a.failure==='anchor-blocked')).toBe(true);
      expect(p.attempts[index]!.failure).toBe(null);
      expect(p.plan.surface.heightGrid.seed).toBe(terrainSeed);
      expect(p.requiredAnchors).toEqual(anchors);
      expect(p.attempts[index]!.anchorAudit.allRequiredReachable).toBe(true);
      expect(deriveRegionStreamSeed(p.worldSeed,'population')).toBe(deriveRegionStreamSeed(seed,'population'));
      const shorter=buildRegionCandidate(seed,anchors,{...opts,maxAttempts:index});
      expect(shorter.status).toBe('rejected');
      expect(shorter.attempts).toEqual(p.attempts.slice(0,index));
      const longer=buildRegionCandidate(seed,anchors,{...opts,maxAttempts:4});
      if(longer.status!=='accepted')throw Error('Longer budget lost accepted prefix');
      expect(longer.attempts).toEqual(p.attempts);
      expect(longer.plan).toEqual(p.plan);
    }
  },30000);

  it('returns no installable plan on exhausted, empty or separated anchor requests',()=>{
    const rejected=buildRegionCandidate(2,anchors,opts);
    if(rejected.status!=='rejected')throw Error('Unexpected successful candidate');
    expect(rejected.reason).toBe('attempt-budget-exhausted');
    expect(rejected.attempts).toHaveLength(3);
    expect(rejected.attempts.every(a=>a.failure==='anchor-blocked')).toBe(true);
    expect('plan' in rejected).toBe(false);
    expect('terrainSeed' in rejected).toBe(false);
    expect(rejected.attempts.every(a=>!('plan' in a)&&!('surface' in a))).toBe(true);
    const separated=buildRegionCandidate(17,[anchors[0]!,{id:'far',point:{x:780,y:460}}],
      {...opts,maxAttempts:1});
    expect(separated.status).toBe('rejected');
    expect(separated.attempts[0]!.failure).toBe('anchors-separated');
    expect(separated.attempts[0]!.anchorAudit.anchors.every(a=>a.status==='linked')).toBe(true);
    const empty=buildRegionCandidate(0,[],opts);
    if(empty.status!=='rejected')throw Error('Empty anchor set accepted');
    expect(empty.reason).toBe('missing-required-anchors');
    expect(empty.attempts).toEqual([]);
    expect('plan' in empty).toBe(false);
  });

  it('snapshots immutable evidence without changing anchors or hiding invalid input',()=>{
    const mutable=anchors.map(a=>({id:a.id,point:{...a.point}}));
    const a=buildRegionCandidate(3,mutable,opts),b=buildRegionCandidate(3,anchors,opts);
    expect(a).toEqual(b);
    expect(mutable).toEqual(anchors);
    mutable[0]!.point.x=900;
    expect(a.requiredAnchors).toEqual(anchors);
    expect(Object.isFrozen(a)).toBe(true);
    expect(Object.isFrozen(a.requiredAnchors)).toBe(true);
    expect(Object.isFrozen(a.requiredAnchors[0]!.point)).toBe(true);
    expect(Object.isFrozen(a.attempts)).toBe(true);
    expect(Object.isFrozen(a.attempts[0]!)).toBe(true);
    for(const maxAttempts of [0,5,NaN,1.5])
      expect(()=>buildRegionCandidate(0,anchors,{...opts,maxAttempts})).toThrow(RangeError);
    expect(()=>buildRegionCandidate(-1,anchors,opts)).toThrow(RangeError);
    expect(()=>buildRegionCandidate(0,[anchors[0]!,anchors[0]!],opts)).toThrow(RangeError);
    expect(()=>buildRegionCandidate(0,[{id:'bad',point:{x:NaN,y:0}}],opts)).toThrow(RangeError);
    expect(()=>buildRegionCandidate(0,anchors,{...opts,maxReplayPasses:13})).toThrow(RangeError);
  });
});
