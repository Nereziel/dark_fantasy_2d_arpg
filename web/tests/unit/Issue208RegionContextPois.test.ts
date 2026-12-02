// MIT — #208 WG5a: contextual optional POIs, immutable existing world plan.
import {describe,expect,it} from 'vitest';
import {buildRegionMacroGeography} from '../../src/game/world/macroGeography';
import {buildRegionReplayPassPlan} from '../../src/game/world/regionReplayPasses';
import {buildRegionBiomeField,REGION_BIOMES,type RegionBiomeField} from '../../src/game/world/regionBiomes';
import {planRegionSiteReservations,regionSiteFootprintsSeparated,type RegionSiteRequest} from '../../src/game/world/regionSiteReservations';
import {planRegionTradeRoads} from '../../src/game/world/regionTradeRoads';
import {planRegionContextPois,REGION_CONTEXT_POI_SPECS,CONTEXT_POI_ROAD_GAP} from '../../src/game/world/regionContextPois';
import {auditRegionSettlementPads} from '../../src/game/world/regionSettlementPads';
import {createRegionSiteFootprintTest} from '../../src/game/world/regionSuitability';
import {buildActIRegionSiteCandidate,ACT_I_SECONDARY_TRAIL_SITE_IDS} from '../../src/game/world/actIRegionSites';

function fixture(){
  const f=buildRegionMacroGeography(42,{width:2000,height:1440});
  const b=buildRegionBiomeField(buildRegionReplayPassPlan({...f,elevation:f.elevation.map(()=>40),moisture:f.moisture.map(()=>.44)},
    {cellSize:20,bedCellSize:20,riverThreshold:1e12,maxPasses:0,maxReplayPasses:0,maxReplayBridges:0}).surface,42);
  const field:RegionBiomeField={...b,labels:Object.freeze(b.labels.map(()=>REGION_BIOMES.indexOf('meadow')))};
  const req=(id:string,x:number,y:number,halfWidth:number,halfHeight:number):RegionSiteRequest=>
    ({id,kind:'settlement',anchor:{x:x/2000,y:y/1440},halfWidth,halfHeight,maxDisplacement:0,minGap:80});
  const sites=planRegionSiteReservations(field,[req('camp',300,420,260,200),req('east-village',1660,420,180,160)],50000,'native-pads');
  if(sites.status!=='placed')throw Error('POI fixture sites failed: '+sites.reason);
  const roads=planRegionTradeRoads(field,sites.sites,{routeQuality:'compact'});
  if(roads.status!=='planned')throw Error('POI fixture roads failed: '+roads.reason);
  return {field,sites,roads};
}
describe('#208 WG5a contextual POI reservations',()=>{
  it('places a bounded semantic catalogue using actual context before selection, never overlapping roads or existing sites',()=>{
    const {field,sites,roads}=fixture(),before=JSON.stringify({field,sites,roads});
    const p=planRegionContextPois(field,sites,roads);
    if(p.status!=='planned')throw Error('Expected contextual proposal');
    expect(p.sites).toHaveLength(3);
    expect(p.evidence.map(x=>x.id)).toEqual(REGION_CONTEXT_POI_SPECS.map(x=>x.id));
    const clear=createRegionSiteFootprintTest(field,'exploration'),nodes=new Map(roads.nodes.map(n=>[n.id,n.point]));
    for(const a of p.sites){
      const spec=REGION_CONTEXT_POI_SPECS.find(x=>x.id===a.id)!;
      expect(clear(a.point,a.footprint.width/2,a.footprint.height/2)).toBe(true);
      expect(a.context.roadDistance).toBeGreaterThanOrEqual(spec.roadMin);
      expect(a.context.roadDistance).toBeLessThanOrEqual(spec.roadMax);
      expect(a.context.settlementDistance).toBeGreaterThanOrEqual(spec.settlementMin);
      expect(a.context.settlementDistance).toBeLessThanOrEqual(spec.settlementMax);
      expect(spec.biomes).toContain(a.context.biome);
      for(const b of [...sites.sites,...p.sites.filter(s=>s.id!==a.id)])expect(regionSiteFootprintsSeparated(a,b)).toBe(true);
      // Independent exact rectangle-to-cardinal-segment distance oracle.
      for(const e of roads.edges){
        const x=nodes.get(e.from)!,y=nodes.get(e.to)!,f=a.footprint;
        const dx=Math.max(0,Math.min(x.x,y.x)-f.x-f.width,f.x-Math.max(x.x,y.x)),
          dy=Math.max(0,Math.min(x.y,y.y)-f.y-f.height,f.y-Math.max(x.y,y.y));
        expect(Math.hypot(dx,dy)).toBeGreaterThanOrEqual(CONTEXT_POI_ROAD_GAP);
      }
    }
    const audit=auditRegionSettlementPads(field,[...sites.sites,...p.sites]);
    expect(audit.allAccessClear).toBe(true);expect(audit.conservativeAnchorAudit.allRequiredReachable).toBe(true);
    expect(planRegionContextPois(field,sites,roads)).toEqual(p);
    expect(planRegionContextPois(field,{...sites,sites:[...sites.sites].reverse()},roads)).toEqual(p);
    expect(JSON.stringify({field,sites,roads})).toBe(before);
  });
  it('returns explicit optional omissions rather than forcing unsuitable biomes or changing required sites',()=>{
    const {field,sites,roads}=fixture();
    const h={...field,labels:field.labels.map(()=>REGION_BIOMES.indexOf('wetland'))};
    const p=planRegionContextPois(h,sites,roads);
    if(p.status!=='planned')throw Error('Optional omissions must not reject mandatory sites');
    expect(p.sites).toEqual([]);
    expect(p.evidence.every(e=>e.status==='omitted'&&e.reason==='no-context-candidate')).toBe(true);
    expect(planRegionContextPois(field,sites,{status:'rejected',reason:'disconnected',candidateEdgeCount:0})).toMatchObject({status:'skipped',reason:'road-network-rejected'});
  });
  it('fails closed on detached road geometry and respects a bounded exact-audit budget',()=>{
    const {field,sites,roads}=fixture();
    expect(()=>planRegionContextPois(field,sites,{...roads,nodes:roads.nodes.map((n,i)=>i===0?{...n,point:{x:n.point.x+1,y:n.point.y}}:n)})).toThrow(RangeError);
    const p=planRegionContextPois(field,sites,roads,{maxAuditAttemptsPerSite:0});
    if(p.status!=='planned')throw Error('Expected optional audit omissions');
    expect(p.sites).toHaveLength(0);
    expect(p.evidence.every(e=>e.status==='omitted'&&e.reason==='audit-budget')).toBe(true);
    expect(()=>planRegionContextPois(field,sites,roads,{maxAuditAttemptsPerSite:NaN})).toThrow(RangeError);
  });
  it('adds only optional semantic reservations on a full-size resolved Act I world',()=>{
    const c=buildActIRegionSiteCandidate(2246822507,{cellSize:20,bedCellSize:20,settlementMode:'native-pads'});
    if(c.status!=='accepted')throw Error('Reference sites rejected');
    const roads=planRegionTradeRoads(c.biomes,c.sitePlan.sites,{routeQuality:'compact',secondarySiteIds:ACT_I_SECONDARY_TRAIL_SITE_IDS});
    if(roads.status!=='planned')throw Error('Reference roads rejected');
    const p=planRegionContextPois(c.biomes,c.sitePlan,roads);
    if(p.status!=='planned')throw Error('Expected optional POI plan');
    expect(p.sites.length).toBeGreaterThan(0);
    expect(p.sites.length).toBeLessThanOrEqual(3);
    expect(p.sites.every(a=>!c.sitePlan.sites.some(s=>s.id===a.id))).toBe(true);
    expect(auditRegionSettlementPads(c.biomes,[...c.sitePlan.sites,...p.sites]).conservativeAnchorAudit.allRequiredReachable).toBe(true);
    expect(planRegionContextPois(c.biomes,c.sitePlan,roads)).toEqual(p);
  },30000);
});
