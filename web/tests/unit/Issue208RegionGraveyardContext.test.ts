// MIT — #208 WG5c: graveyard context is a relation between resolved sites.
import {describe,expect,it} from 'vitest';
import {buildRegionMacroGeography} from '../../src/game/world/macroGeography';
import {buildRegionReplayPassPlan} from '../../src/game/world/regionReplayPasses';
import {buildRegionBiomeField,REGION_BIOMES,type RegionBiomeField} from '../../src/game/world/regionBiomes';
import {planRegionSiteReservations,regionSiteFootprintsSeparated,GRAVEYARD_SETTLEMENT_CONTEXT_POLICY,
  type RegionSiteRequest,type RegionReservedSite} from '../../src/game/world/regionSiteReservations';
import {createRegionSiteFootprintTest} from '../../src/game/world/regionSuitability';
import {buildActIRegionSiteCandidate,ACT_I_REGION_SITE_SPECS} from '../../src/game/world/actIRegionSites';

function flat():RegionBiomeField{
  const f=buildRegionMacroGeography(42,{width:1600,height:1200});
  const b=buildRegionBiomeField(buildRegionReplayPassPlan({...f,elevation:f.elevation.map(()=>40),moisture:f.moisture.map(()=>.44)},
    {cellSize:20,bedCellSize:20,riverThreshold:1e12,maxPasses:0,maxReplayPasses:0,maxReplayBridges:0}).surface,42);
  return {...b,labels:Object.freeze(b.labels.map(()=>REGION_BIOMES.indexOf('meadow')))};
}
function req(id:string,kind:RegionSiteRequest['kind'],x:number,y:number,halfWidth:number,halfHeight:number,maxDisplacement=0):RegionSiteRequest{
  return {id,kind,anchor:{x:x/1600,y:y/1200},halfWidth,halfHeight,maxDisplacement,minGap:80};
}
const town=req('town','settlement',300,300,80,80);
const grave:RegionSiteRequest={...req('graveyard','exploration',620,300,68,68),settlementContext:'graveyard'};
function gap(a:RegionReservedSite,b:RegionReservedSite){
  const x=a.footprint,y=b.footprint;
  return Math.hypot(Math.max(0,x.x-y.x-y.width,y.x-x.x-x.width),Math.max(0,x.y-y.y-y.height,y.y-x.y-x.height));
}
describe('#208 WG5c graveyard settlement context',()=>{
  it('uses the nearest actual resolved settlement footprint, not its authored anchor or a center distance',()=>{
    const b=flat(),before=JSON.stringify(b),shifted={...town,anchor:{x:310/1600,y:300/1200},maxDisplacement:11},
      other=req('far-town','settlement',1100,300,80,80),p=planRegionSiteReservations(b,[grave,other,shifted]);
    if(p.status!=='placed')throw Error('Expected contextual reservation: '+p.reason);
    const g=p.sites.find(s=>s.id==='graveyard')!,t=p.sites.find(s=>s.id==='town')!;
    expect(t.point).toEqual({x:300,y:300});
    expect(t.requestedPoint.x).toBeCloseTo(310);
    expect(g.settlementContext).toEqual({kind:'graveyard',settlementId:'town',gap:172});
    expect(g.settlementContext!.gap).toBe(gap(g,t));
    expect(p.sites.filter(s=>s.id!=='graveyard').every(s=>s.settlementContext===undefined)).toBe(true);
    expect(p.audit.allRequiredReachable).toBe(true);
    expect(planRegionSiteReservations(b,[shifted,grave,other])).toEqual(p);
    expect(JSON.stringify(b)).toBe(before);
  });
  it('filters joint assignments without changing the existing footprint, spacing or tolerance',()=>{
    const b=flat(),far={...grave,anchor:{x:1180/1600,y:300/1200},maxDisplacement:160},
      p=planRegionSiteReservations(b,[town,far]);
    if(p.status!=='placed')throw Error('Expected nearer legal contextual alternative');
    const g=p.sites.find(s=>s.id==='graveyard')!,t=p.sites.find(s=>s.id==='town')!;
    expect(g.displacement).toBeGreaterThan(0);
    expect(g.displacement).toBeLessThanOrEqual(far.maxDisplacement);
    expect(g.footprint.width).toBe(136);expect(g.footprint.height).toBe(136);
    expect(createRegionSiteFootprintTest(b,'exploration')(g.point,68,68)).toBe(true);
    expect(regionSiteFootprintsSeparated(g,t)).toBe(true);
    expect(gap(g,t)).toBeGreaterThanOrEqual(GRAVEYARD_SETTLEMENT_CONTEXT_POLICY.minGap);
    expect(gap(g,t)).toBeLessThanOrEqual(GRAVEYARD_SETTLEMENT_CONTEXT_POLICY.maxGap);
    expect(p.evidence.find(e=>e.id===g.id)!.settlementContextRejectedCount).toBeGreaterThan(0);
  });
  it('rejects both too near and too distant contexts and never publishes a partial plan',()=>{
    const b=flat();
    for(const x of [540,1180]){
      const g={...grave,anchor:{x:x/1600,y:300/1200}};
      const p=planRegionSiteReservations(b,[town,g]);
      expect(p).toMatchObject({status:'rejected',reason:'spacing-conflict'});
      expect(p.evidence.find(e=>e.id===g.id)).toMatchObject({localCount:1,settlementContextRejectedCount:1});
      expect('sites' in p).toBe(false);
      const {settlementContext:_,...legacy}=g;
      expect(planRegionSiteReservations(b,[town,legacy]).status).toBe('placed');
    }
    expect(()=>planRegionSiteReservations(b,[grave])).toThrow(RangeError);
    expect(()=>planRegionSiteReservations(b,[town,{...grave,kind:'camp'}])).toThrow(RangeError);
    expect(()=>planRegionSiteReservations(b,[town,{...grave,settlementContext:'invalid' as 'graveyard'}])).toThrow(RangeError);
  });
  it('retains the legacy catalogue and audits mandatory Act I identity in the explicit mode',()=>{
    const opts={cellSize:20 as const,bedCellSize:20 as const,settlementMode:'native-pads' as const};
    const legacy=buildActIRegionSiteCandidate(2246822507,opts);
    expect(legacy.status).toBe('accepted');
    expect(buildActIRegionSiteCandidate(2246822507,{...opts,graveyardContext:'legacy'})).toEqual(legacy);
    const p=buildActIRegionSiteCandidate(2246822507,{...opts,graveyardContext:'settlement-adjacent'});
    if(p.status==='accepted'){
      expect(p.sitePlan.sites).toHaveLength(12);
      const g=p.sitePlan.sites.find(s=>s.id==='act1.abandoned_graveyard')!,towns=p.sitePlan.sites.filter(s=>s.kind==='settlement');
      const nearest=[...towns].sort((a,b)=>gap(g,a)-gap(g,b)||(a.id<b.id?-1:1))[0]!;
      expect(g.settlementContext).toEqual({kind:'graveyard',settlementId:nearest.id,gap:gap(g,nearest)});
      for(const s of p.sitePlan.sites){
        const spec=ACT_I_REGION_SITE_SPECS.find(a=>a.id===s.id)!;
        expect(s.footprint.width).toBe(spec.halfWidth*2);expect(s.footprint.height).toBe(spec.halfHeight*2);
        expect(s.displacement).toBeLessThanOrEqual(spec.maxDisplacement);
      }
      expect(p.sitePlan.settlementPadAudit?.conservativeAnchorAudit.allRequiredReachable).toBe(true);
    }else expect('sitePlan' in p).toBe(false);
    expect(buildActIRegionSiteCandidate(2246822507,{...opts,graveyardContext:'settlement-adjacent'})).toEqual(p);
  },30000);
});
