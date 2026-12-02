// MIT — #208 WG4a: shared full-footprint policy, bounded assignment and stable Act I identity.
import { describe, expect, it } from 'vitest';
import { buildRegionMacroGeography } from '../../src/game/world/macroGeography';
import { buildRegionReplayPassPlan } from '../../src/game/world/regionReplayPasses';
import { buildRegionSurfaceBarriers } from '../../src/game/world/regionSurfaceGeometry';
import { buildRegionBiomeField, REGION_BIOMES } from '../../src/game/world/regionBiomes';
import { createRegionSiteFootprintTest, buildRegionSuitability, REGION_SITE_FLAGS, REGION_SITE_POLICY } from '../../src/game/world/regionSuitability';
import { planRegionSiteReservations, regionSiteFootprintsSeparated, validateRegionSiteRequests, type RegionSiteRequest } from '../../src/game/world/regionSiteReservations';
import { ACT_I_REGION_SITE_SPECS, buildActIRegionSiteCandidate } from '../../src/game/world/actIRegionSites';
import { CAMP, CRYPT_GATE } from '../../src/game/world/generator';
import { MANDATORY_FEATURE_IDS } from '../../src/game/world/wildernessFeatures';
import { ACT_I_DUNGEON_IDS } from '../../src/game/world/actIDungeonEntrances';
import { WORLD_WIDTH, WORLD_HEIGHT, ACTOR_RADIUS } from '../../src/game/world/navigation';
import { regionCandidateTerrainSeed } from '../../src/game/world/regionCandidateAcceptance';

const opts={cellSize:20 as const,bedCellSize:10 as const,riverThreshold:1e12,maxPasses:0,maxReplayPasses:0,maxReplayBridges:0};
function fixture(width=480,height=240,moisture=.44){
  const f=buildRegionMacroGeography(42,{width,height});
  return buildRegionReplayPassPlan({...f,elevation:f.elevation.map(()=>40),moisture:f.moisture.map(()=>moisture)},opts).surface;
}
function request(id:string,x:number,y:number,width:number,height:number,tolerance=0,
  extra:Partial<RegionSiteRequest>={}):RegionSiteRequest{
  return {id,kind:'exploration',anchor:{x:x/width,y:y/height},maxDisplacement:tolerance,
    halfWidth:18,halfHeight:18,minGap:0,...extra};
}
describe('#208 WG4a semantic site reservations',()=>{
  it('uses the exact shared footprint policy including clipped bounds and larger envelopes',()=>{
    const s=fixture(480,240),cells=Object.freeze(s.cells.map(c=>Object.freeze({...c,blocked:c.x===150&&c.y===100})));
    const b=buildRegionBiomeField({...s,cells,barriers:buildRegionSurfaceBarriers(cells,s.columns,s.rows)},42);
    const clear=createRegionSiteFootprintTest(b,'exploration');
    expect(clear({x:100,y:100},18,18)).toBe(true);
    expect(clear({x:100,y:100},50,20)).toBe(true); // exact edge contact
    expect(clear({x:100,y:100},51,20)).toBe(false);
    expect(clear({x:18,y:18},18,18)).toBe(true);
    expect(clear({x:18,y:18},19,18)).toBe(false);
    expect(clear({x:100,y:100},17,18)).toBe(false);
    expect(clear({x:100,y:100},NaN,18)).toBe(false);
    const f=buildRegionSuitability(b),g=f.connectivity;
    for(let i=0;i<f.flags.length;i++){
      const point={x:(i%g.columns)*40+20,y:Math.floor(i/g.columns)*40+20};
      expect(Boolean(f.flags[i]!&REGION_SITE_FLAGS.exploration)).toBe(
        g.componentBySample[i]!>=0&&clear(point,ACTOR_RADIUS,ACTOR_RADIUS));
    }
  });

  it('backtracks to a distinct nonoverlapping assignment and is independent of request order',()=>{
    const b=buildRegionBiomeField(fixture(160,40),42),reqs=[
      request('a',45,20,160,40,25),request('b',80,20,160,40,20),request('c',80,20,160,40,20)];
    const p=planRegionSiteReservations(b,reqs);
    if(p.status!=='placed')throw Error('Expected backtracking assignment');
    expect(p.evidence.map(e=>e.localCount)).toEqual([2,2,2]);
    expect(p.sites[0]!.point).toEqual({x:20,y:20});
    expect(p.sites.slice(1).map(s=>s.point.x).sort((a,b)=>a-b)).toEqual([60,100]);
    expect(p.searchSteps).toBeGreaterThan(3);
    expect(p.audit.allRequiredReachable).toBe(true);
    expect(planRegionSiteReservations(b,[...reqs].reverse())).toEqual(p);
    expect(p.sites.every((a,i)=>p.sites.slice(i+1).every(b=>regionSiteFootprintsSeparated(a,b)))).toBe(true);
    expect(Object.isFrozen(p.sites)).toBe(true);expect(Object.isFrozen(p.sites[0]!.footprint)).toBe(true);
  });

  it('fails closed on unavailable sites, disjoint components, spacing conflicts and budget exhaustion',()=>{
    const s=fixture(),cells=Object.freeze(s.cells.map(c=>Object.freeze({...c,blocked:c.x>=230&&c.x<250})));
    const b=buildRegionBiomeField({...s,cells,barriers:buildRegionSurfaceBarriers(cells,s.columns,s.rows)},42);
    const a=request('a',60,60,480,240),other=request('b',420,60,480,240);
    const cases=[
      {requests:[],reason:'missing-sites'},
      {requests:[request('edge',20,20,480,240,0,{halfWidth:40})],reason:'no-local-candidate'},
      {requests:[a,other],reason:'no-common-component'},
      {requests:[a,{...a,id:'b'}],reason:'spacing-conflict'},
      {requests:[a,request('b',100,60,480,240,0,{minGap:5})],reason:'spacing-conflict'}
    ];
    for(const c of cases){
      const p=planRegionSiteReservations(b,c.requests);
      if(p.status!=='rejected')throw Error('Unexpected successful reservation');
      expect(p.reason).toBe(c.reason);expect('sites' in p).toBe(false);expect('audit' in p).toBe(false);
    }
    const p=planRegionSiteReservations(b,[a,request('b',140,60,480,240)],1);
    expect(p.status).toBe('rejected');
    if(p.status==='rejected')expect(p.reason).toBe('search-budget-exhausted');
    expect(p.searchSteps).toBe(1);
    expect(()=>validateRegionSiteRequests([a,a])).toThrow(RangeError);
    expect(()=>validateRegionSiteRequests([{...a,maxDisplacement:1281}])).toThrow(RangeError);
    expect(()=>validateRegionSiteRequests([{...a,anchor:{x:1.1,y:.5}}])).toThrow(RangeError);
    expect(()=>validateRegionSiteRequests([a],0)).toThrow(RangeError);
  });

  it('selects the common component even when it is not the largest and enforces center ecology',()=>{
    const s=fixture(480,240,.9),cells=Object.freeze(s.cells.map(c=>Object.freeze({...c,blocked:c.x>=330&&c.x<350})));
    const b=buildRegionBiomeField({...s,cells,barriers:buildRegionSurfaceBarriers(cells,s.columns,s.rows)},42);
    const a=request('a',420,60,480,240,0,{centerBiomes:['deep-forest']});
    const p=planRegionSiteReservations(b,[a,request('b',420,140,480,240)]);
    if(p.status!=='placed')throw Error('Expected small component');
    expect(p.componentId).not.toBe(buildRegionSuitability(b).mainComponentId);
    expect(p.audit.commonComponentIds).toContain(p.componentId);
    const no=planRegionSiteReservations(b,[{...a,centerBiomes:['meadow']}]);
    expect(no.status).toBe('rejected');
    expect(REGION_BIOMES[b.labels[Math.floor(60/s.cellSize)*s.columns+Math.floor(420/s.cellSize)]!]).toBe('deep-forest');
  });

  it('preserves all real story and dungeon identities and authored relative camp/crypt anchors',()=>{
    const specs=ACT_I_REGION_SITE_SPECS;
    expect(specs).toHaveLength(12);
    expect(new Set(specs.map(s=>s.id)).size).toBe(12);
    expect(specs.filter(s=>s.kind==='settlement').map(s=>s.id)).toEqual(['camp','north-village','east-village']);
    expect(specs.filter(s=>s.id.startsWith('act1.')).map(s=>s.id).sort()).toEqual([...MANDATORY_FEATURE_IDS].sort());
    expect(specs.flatMap(s=>s.dungeonId?[s.dungeonId]:[]).sort()).toEqual([...ACT_I_DUNGEON_IDS].sort());
    const camp=specs.find(s=>s.id==='camp')!,crypt=specs.find(s=>s.id==='act1.crypt_entrance')!;
    expect(camp.anchor).toEqual({x:CAMP.x/WORLD_WIDTH,y:CAMP.y/WORLD_HEIGHT});
    expect(crypt.anchor).toEqual({x:CRYPT_GATE.x/WORLD_WIDTH,y:CRYPT_GATE.y/WORLD_HEIGHT});
    expect(crypt.dungeonId).toBe('crypt');
    expect(camp.halfWidth).toBeGreaterThan(190+44);
    expect(specs.every(s=>s.halfWidth>=REGION_SITE_POLICY[s.kind].radius&&s.halfHeight>=REGION_SITE_POLICY[s.kind].radius)).toBe(true);
    expect(Object.isFrozen(specs)).toBe(true);expect(Object.isFrozen(camp.anchor)).toBe(true);
  });

  it('accepts actual complete worlds deterministically and preserves every reservation contract after a retry',()=>{
    const options={cellSize:20 as const,bedCellSize:20 as const};
    const first=buildActIRegionSiteCandidate(2246822507,options);
    const retried=buildActIRegionSiteCandidate(198677718,options);
    if(first.status!=='accepted'||retried.status!=='accepted')throw Error('Expected accepted pilot worlds');
    expect(first.selectedAttempt).toBe(0);
    expect(retried.selectedAttempt).toBe(1);
    expect(retried.terrainSeed).toBe(regionCandidateTerrainSeed(198677718,1));
    expect(retried.attempts[0]!.failure).toBe('no-local-candidate');
    expect(retried.worldSeed).toBe(198677718);
    expect(retried.biomes.worldSeed).toBe(retried.worldSeed);
    expect(retried.biomes.terrainSeed).toBe(retried.terrainSeed);
    for(const result of [first,retried]){
      expect(result.sitePlan.sites).toHaveLength(12);
      expect(result.sitePlan.audit.allRequiredReachable).toBe(true);
      expect(result.sitePlan.audit.commonComponentIds).toContain(result.sitePlan.componentId);
      for(const a of result.sitePlan.sites){
        const spec=ACT_I_REGION_SITE_SPECS.find(s=>s.id===a.id)!;
        expect(a.displacement).toBeLessThanOrEqual(spec.maxDisplacement);
        expect(createRegionSiteFootprintTest(result.biomes,a.kind)(a.point,spec.halfWidth,spec.halfHeight)).toBe(true);
        expect(result.sitePlan.sites.every(b=>a===b||regionSiteFootprintsSeparated(a,b))).toBe(true);
      }
    }
    const repeat=buildActIRegionSiteCandidate(198677718,options);
    if(repeat.status!=='accepted')throw Error('Deterministic replay rejected');
    expect(repeat.sitePlan).toEqual(retried.sitePlan);
    expect(repeat.attempts).toEqual(retried.attempts);
    const rejected=buildActIRegionSiteCandidate(2445500225,options);
    if(rejected.status!=='rejected')throw Error('Expected strict footprint failure');
    expect(rejected.attempts.map(a=>a.evidence.filter(e=>!e.localCount).map(e=>e.id)))
      .toEqual([['north-village'],['north-village'],['east-village']]);
    expect('sitePlan' in rejected).toBe(false);
  },30000);

  it('keeps bounded terrain seed provenance and never publishes rejected geometry or partial reservations',()=>{
    const options={...opts,bounds:{width:480,height:240},maxAttempts:2};
    const p=buildActIRegionSiteCandidate(42,options);
    if(p.status!=='rejected')throw Error('Oversized mandatory footprints unexpectedly fit');
    expect(p.reason).toBe('site-attempt-budget-exhausted');expect(p.attempts).toHaveLength(2);
    expect(p.attempts.map(a=>a.terrainSeed)).toEqual([42,regionCandidateTerrainSeed(42,1)]);
    expect(p.attempts.every(a=>a.failure==='no-local-candidate')).toBe(true);
    expect('terrain' in p).toBe(false);expect('sitePlan' in p).toBe(false);expect('biomes' in p).toBe(false);
    const shorter=buildActIRegionSiteCandidate(42,{...options,maxAttempts:1});
    expect(shorter.attempts).toEqual(p.attempts.slice(0,1));
    expect(()=>buildActIRegionSiteCandidate(42,{...options,maxAttempts:5})).toThrow(RangeError);
  },30000);
});
