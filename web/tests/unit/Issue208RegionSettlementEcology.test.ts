// MIT — #208 WG4d: mixed dry surroundings, unchanged strict construction pads.
import { describe, expect, it } from 'vitest';
import { buildRegionMacroGeography } from '../../src/game/world/macroGeography';
import { buildRegionReplayPassPlan } from '../../src/game/world/regionReplayPasses';
import { buildRegionBiomeField, REGION_BIOMES, type RegionBiomeField, type RegionBiome } from '../../src/game/world/regionBiomes';
import { createRegionSettlementEnvelopeTest, createRegionMixedDrySettlementEnvelopeTest, createRegionSettlementPadTest } from '../../src/game/world/regionSuitability';
import { planRegionSiteReservations, type RegionSiteRequest } from '../../src/game/world/regionSiteReservations';
import { createRegionSettlementPadPlanner, SETTLEMENT_PAD_APRON, SETTLEMENT_COURT_HALF_WIDTH } from '../../src/game/world/regionSettlementPads';
import { buildActIRegionSiteCandidate, ACT_I_REGION_SITE_SPECS } from '../../src/game/world/actIRegionSites';

const opts={cellSize:20 as const,bedCellSize:20 as const,riverThreshold:1e12,maxPasses:0,maxReplayPasses:0,maxReplayBridges:0};
function fixture():RegionBiomeField {
  const f=buildRegionMacroGeography(42,{width:640,height:480});
  const b=buildRegionBiomeField(buildRegionReplayPassPlan({...f,elevation:f.elevation.map(()=>40),moisture:f.moisture.map(()=>.44)},opts).surface,42);
  return {...b,labels:Object.freeze(b.labels.map(()=>REGION_BIOMES.indexOf('meadow')))};
}
function labels(b:RegionBiomeField,select:(x:number,y:number)=>RegionBiome):RegionBiomeField{
  return {...b,labels:Object.freeze(b.surface.cells.map(c=>REGION_BIOMES.indexOf(select(c.x,c.y))))};
}
const point={x:300,y:220},req:RegionSiteRequest={id:'east-village',kind:'settlement',anchor:{x:300/640,y:220/480},maxDisplacement:0,halfWidth:180,halfHeight:160,minGap:80};
describe('#208 WG4d mixed dry settlement envelopes',()=>{
  it('uses exact positive overlap area, not cell count, and requires at least half favorable dry ecology',()=>{
    const b=labels(fixture(),x=>x<300?'highland':'meadow');
    const mixed=createRegionMixedDrySettlementEnvelopeTest(b);
    expect(mixed(point,180,160)).toBe(true);
    expect(mixed({x:301,y:220},180,160)).toBe(true);
    expect(mixed({x:299,y:220},180,160)).toBe(false);
    expect(createRegionSettlementEnvelopeTest(b)(point,180,160)).toBe(false);
    expect(mixed({x:120,y:220},180,160)).toBe(false);
    expect(mixed({x:NaN,y:220},180,160)).toBe(false);
  });
  it('permits a dry forest/highland fringe without changing the construction policy or footprint',()=>{
    const b=labels(fixture(),(x,y)=>y===80&&x===140?'deep-forest':y===80&&x===160?'highland':'meadow');
    const before=JSON.stringify(b),native=planRegionSiteReservations(b,[req],50000,'native-pads');
    expect(native.status).toBe('rejected');
    expect(planRegionSiteReservations(b,[req])).toEqual(planRegionSiteReservations(b,[req],50000,'strict'));
    const p=planRegionSiteReservations(b,[req],50000,'mixed-dry-pads');
    if(p.status!=='placed')throw Error('Mixed dry fringe should admit native pads: '+p.reason);
    const site=p.sites[0]!,plan=site.settlementPads!,strict=createRegionSettlementPadTest(b);
    expect(site.footprint).toEqual({x:120,y:60,width:360,height:320});
    expect(strict(point,SETTLEMENT_COURT_HALF_WIDTH,SETTLEMENT_COURT_HALF_WIDTH)).toBe(true);
    expect(plan.buildings).toHaveLength(2);
    for(const a of plan.buildings){const o=a.obstacle;
      expect(strict({x:o.x+o.width/2,y:o.y+o.height/2},o.width/2+SETTLEMENT_PAD_APRON,o.height/2+SETTLEMENT_PAD_APRON)).toBe(true);
    }
    expect(p.settlementPadAudit?.allAccessClear).toBe(true);
    expect(p.settlementPadAudit?.conservativeAnchorAudit.allRequiredReachable).toBe(true);
    expect(planRegionSiteReservations(b,[req],50000,'mixed-dry-pads')).toEqual(p);
    expect(JSON.stringify(b)).toBe(before);
  });
  it('rejects wetland, water, blockers, crossings, water-distance and steep ground even at the fringe',()=>{
    const b=fixture(),index=b.surface.cells.findIndex(c=>c.x===140&&c.y===80);
    for(const biome of ['wetland','water-reservation'] as const){
      const f=labels(b,(x,y)=>x===140&&y===80?biome:'meadow');
      expect(createRegionMixedDrySettlementEnvelopeTest(f)(point,180,160)).toBe(false);
    }
    for(const patch of [{blocked:true},{river:true},{deckId:'fixture'},{maxSlope:.301}]){
      const cells=b.surface.cells.map((c,i)=>i===index?{...c,...patch}:c);
      expect(createRegionMixedDrySettlementEnvelopeTest({...b,surface:{...b.surface,cells}})(point,180,160)).toBe(false);
    }
    const distance=b.waterDistance.map((d,i)=>i===index?39:d);
    expect(createRegionMixedDrySettlementEnvelopeTest({...b,waterDistance:distance})(point,180,160)).toBe(false);
    // Exact boundary touch is not positive overlap.
    const outside=labels(b,(x,y)=>x===100&&y===80?'wetland':'meadow');
    expect(createRegionMixedDrySettlementEnvelopeTest(outside)(point,180,160)).toBe(true);
  });
  it('does not waive the strict service court or buildable pad ecology',()=>{
    const b=labels(fixture(),(x,y)=>x===300&&y===220?'deep-forest':'meadow');
    expect(createRegionMixedDrySettlementEnvelopeTest(b)(point,180,160)).toBe(true);
    expect(createRegionSettlementPadTest(b)(point,40,40)).toBe(false);
    expect(createRegionSettlementPadPlanner(b,'mixed-dry').plan('east-village',point,180,160)).toBeNull();
    expect(planRegionSiteReservations(b,[req],50000,'mixed-dry-pads').status).toBe('rejected');
  });
  it('keeps bounded full-size deterministic replay and all mandatory reservations in explicit mixed mode',()=>{
    const options={cellSize:20 as const,bedCellSize:20 as const,settlementMode:'mixed-dry-pads' as const};
    const p=buildActIRegionSiteCandidate(2445500225,options);
    if(p.status!=='accepted')throw Error('Previously accepted root rejected in mixed dry mode');
    expect(p.sitePlan.sites).toHaveLength(12);
    expect(p.sitePlan.settlementPadAudit?.buildingCount).toBe(7);
    expect(p.sitePlan.settlementPadAudit?.allAccessClear).toBe(true);
    expect(p.sitePlan.settlementPadAudit?.conservativeAnchorAudit.allRequiredReachable).toBe(true);
    for(const site of p.sitePlan.sites){
      const spec=ACT_I_REGION_SITE_SPECS.find(s=>s.id===site.id)!;
      expect(site.footprint.width).toBe(spec.halfWidth*2);expect(site.footprint.height).toBe(spec.halfHeight*2);
    }
    expect(buildActIRegionSiteCandidate(2445500225,options)).toEqual(p);
  },30000);
});
