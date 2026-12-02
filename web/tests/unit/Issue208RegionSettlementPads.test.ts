// MIT — #208 WG4b: native pads, unchanged strict policy and conservative proposed-layout audit.
import { describe, expect, it } from 'vitest';
import { buildRegionMacroGeography } from '../../src/game/world/macroGeography';
import { buildRegionReplayPassPlan } from '../../src/game/world/regionReplayPasses';
import { buildRegionSurfaceBarriers } from '../../src/game/world/regionSurfaceGeometry';
import { buildRegionBiomeField } from '../../src/game/world/regionBiomes';
import { createRegionSiteFootprintTest, createRegionSettlementEnvelopeTest, createRegionSettlementPadTest } from '../../src/game/world/regionSuitability';
import { planRegionSiteReservations, type RegionSiteRequest } from '../../src/game/world/regionSiteReservations';
import { createRegionSettlementPadPlanner, auditRegionSettlementPads, SETTLEMENT_PAD_APRON,
  SETTLEMENT_COURT_HALF_WIDTH, SETTLEMENT_LANE_HALF_WIDTH } from '../../src/game/world/regionSettlementPads';
import { settlementStructureSize } from '../../src/game/world/settlementStructures';
import { buildActIRegionSiteCandidate, ACT_I_REGION_SITE_SPECS } from '../../src/game/world/actIRegionSites';
import { ACTOR_RADIUS, createZoneNavigation } from '../../src/game/world/navigation';

const opts={cellSize:20 as const,bedCellSize:20 as const,riverThreshold:1e12,maxPasses:0,maxReplayPasses:0,maxReplayBridges:0};
function fixture(width=640,height=480,start=400,slope=.2){
  const f=buildRegionMacroGeography(42,{width,height});
  const elevation=f.elevation.map((_,i)=>40+slope*Math.max(0,Math.min(width,(i%(f.columns+1))*f.cellSize)-start));
  return buildRegionBiomeField(buildRegionReplayPassPlan({...f,elevation,moisture:f.moisture.map(()=>.44)},opts).surface,42);
}
function request(id:string,x:number,y:number,width:number,height:number,halfWidth:number,halfHeight:number):RegionSiteRequest{
  return {id,kind:'settlement',anchor:{x:x/width,y:y/height},maxDisplacement:0,halfWidth,halfHeight,minGap:80};
}

describe('#208 WG4b native settlement pads',()=>{
  it('keeps the original full strict rectangle test and fits all village buildings on native flat quadrants instead',()=>{
    const b=fixture(),s=b.surface,point={x:300,y:220},snapshot=JSON.stringify(s);
    const req=request('east-village',point.x,point.y,s.bounds.width,s.bounds.height,180,160);
    expect(createRegionSiteFootprintTest(b,'settlement')(point,180,160)).toBe(false);
    expect(createRegionSettlementEnvelopeTest(b)(point,180,160)).toBe(true);
    expect(planRegionSiteReservations(b,[req]).status).toBe('rejected');
    expect(planRegionSiteReservations(b,[req],50000,'strict')).toEqual(planRegionSiteReservations(b,[req]));
    const p=planRegionSiteReservations(b,[req],50000,'native-pads');
    if(p.status!=='placed')throw Error('Expected native village pads: '+p.reason);
    const site=p.sites[0]!,plan=site.settlementPads!;
    expect(site.footprint).toEqual({x:120,y:60,width:360,height:320});
    expect(plan.buildings.map(b=>b.kind)).toEqual(['house','smithy']);
    expect(plan.buildings.every(b=>b.obstacle.x+b.obstacle.width+SETTLEMENT_PAD_APRON<=400)).toBe(true);
    expect(new Set(plan.buildings.map(b=>b.quadrant)).size).toBe(2);
    expect(p.evidence[0]).toMatchObject({localCount:1,envelopeCount:1,padRejectedCount:0});
    expect(p.settlementPadAudit?.buildingCount).toBe(2);
    expect(p.settlementPadAudit?.checkedSegmentCount).toBe(8);
    expect(p.settlementPadAudit?.allAccessClear).toBe(true);
    expect(p.settlementPadAudit?.conservativeAnchorAudit.allRequiredReachable).toBe(true);
    expect(JSON.stringify(s)).toBe(snapshot);
  });

  it('reserves the original camp building sizes, strict pads, open service court and clear cardinal access',()=>{
    const b=fixture(800,640,800,0),point={x:420,y:340};
    const p=createRegionSettlementPadPlanner(b).plan('camp',point,260,200);
    if(!p)throw Error('Expected camp layout on flat terrain');
    expect(p.buildings.map(a=>a.id)).toEqual(['camp.house','camp.smithy','camp.storehouse']);
    expect(new Set(p.buildings.map(a=>a.quadrant)).size).toBe(3);
    const strict=createRegionSettlementPadTest(b),walls=p.buildings.map(a=>a.obstacle);
    const nav=createZoneNavigation(b.surface.bounds,[...b.surface.barriers,...walls]);
    expect(strict(point,SETTLEMENT_COURT_HALF_WIDTH,SETTLEMENT_COURT_HALF_WIDTH)).toBe(true);
    expect(p.gates).toHaveLength(4);
    for(const gate of p.gates)expect(nav.movementSegmentClear(point,gate,[...b.surface.barriers,...walls],ACTOR_RADIUS)).toBe(true);
    for(const a of p.buildings){
      const o=a.obstacle,center={x:o.x+o.width/2,y:o.y+o.height/2};
      expect([o.width,o.height]).toEqual([...settlementStructureSize(a.kind)]);
      expect(strict(center,o.width/2+SETTLEMENT_PAD_APRON,o.height/2+SETTLEMENT_PAD_APRON)).toBe(true);
      expect(Math.abs(center.x-point.x)-o.width/2-SETTLEMENT_PAD_APRON).toBeGreaterThanOrEqual(SETTLEMENT_LANE_HALF_WIDTH);
      expect(Math.abs(center.y-point.y)-o.height/2-SETTLEMENT_PAD_APRON).toBeGreaterThanOrEqual(SETTLEMENT_LANE_HALF_WIDTH);
      for(let i=1;i<a.access.length;i++)
        expect(nav.movementSegmentClear(a.access[i-1]!,a.access[i]!,[...b.surface.barriers,...walls],ACTOR_RADIUS)).toBe(true);
    }
    expect(Object.isFrozen(p)).toBe(true);expect(Object.isFrozen(p.buildings[0]!.obstacle)).toBe(true);
    expect(createRegionSettlementPadPlanner(b).plan('camp',point,260,200)).toEqual(p);
  });

  it('rejects slope-only native envelopes without a strict court or pads and never waives water or collision vetoes',()=>{
    const b=fixture(640,480,0,.2),s=b.surface,point={x:300,y:220};
    expect(createRegionSettlementEnvelopeTest(b)(point,180,160)).toBe(true);
    expect(createRegionSettlementPadPlanner(b).plan('east-village',point,180,160)).toBeNull();
    const p=planRegionSiteReservations(b,[request('east-village',300,220,640,480,180,160)],50000,'native-pads');
    expect(p.status).toBe('rejected');
    expect(p.evidence[0]).toMatchObject({envelopeCount:1,padRejectedCount:1,localCount:0});
    expect('sites' in p).toBe(false);
    const dry=fixture(640,480,640,0),cells=dry.surface.cells.map(c=>Object.freeze({...c,
      ...(c.x===140&&c.y===100?{river:true,blocked:true}:{})}));
    const wet=buildRegionBiomeField({...dry.surface,cells,barriers:buildRegionSurfaceBarriers(cells,dry.surface.columns,dry.surface.rows)},42);
    expect(createRegionSettlementEnvelopeTest(wet)(point,180,160)).toBe(false);
    expect(createRegionSettlementPadPlanner(wet).plan('east-village',point,180,160)).toBeNull();
    expect(s.heightGrid.elevation.length).toBeGreaterThan(0);
    expect(()=>planRegionSiteReservations(b,[request('other',300,220,640,480,180,160)],50000,'native-pads')).toThrow(RangeError);
  });

  it('audits all mandatory centers with conservative future building blockers, without installing them',()=>{
    const b=fixture(1200,640,1200,0),reqs=[
      request('camp',300,300,1200,640,260,200),
      request('east-village',940,300,1200,640,180,160)
    ];
    const before=JSON.stringify(b.surface),p=planRegionSiteReservations(b,reqs,50000,'native-pads');
    if(p.status!=='placed')throw Error('Expected separated settlement envelopes');
    const audit=auditRegionSettlementPads(b,p.sites);
    expect(audit).toEqual(p.settlementPadAudit);
    expect(audit.allAccessClear).toBe(true);
    expect(audit.buildingCount).toBe(5);
    expect(audit.additionalBlockedCellCount).toBeGreaterThan(0);
    expect(audit.conservativeAnchorAudit.allRequiredReachable).toBe(true);
    expect(planRegionSiteReservations(b,[...reqs].reverse(),50000,'native-pads')).toEqual(p);
    expect(JSON.stringify(b.surface)).toBe(before);
  });
  it('recovers a previously rejected full-size world without changing strict mode or shrinking any reservation',()=>{
    const options={cellSize:20 as const,bedCellSize:20 as const};
    const seed=2445500225,strict=buildActIRegionSiteCandidate(seed,options);
    expect(strict.status).toBe('rejected');
    const p=buildActIRegionSiteCandidate(seed,{...options,settlementMode:'native-pads'});
    if(p.status!=='accepted')throw Error('Native pad pilot world rejected');
    expect(p.worldSeed).toBe(seed);
    expect(p.selectedAttempt).toBe(2);
    expect(p.terrainSeed).toBe(3459404467);
    expect(p.attempts.slice(0,2).every(a=>a.failure==='no-local-candidate')).toBe(true);
    expect(p.sitePlan.sites).toHaveLength(12);
    expect(p.sitePlan.settlementPadAudit?.buildingCount).toBe(7);
    expect(p.sitePlan.settlementPadAudit?.checkedSegmentCount).toBe(26);
    expect(p.sitePlan.settlementPadAudit?.allAccessClear).toBe(true);
    expect(p.sitePlan.settlementPadAudit?.conservativeAnchorAudit.allRequiredReachable).toBe(true);
    const check=createRegionSettlementPadTest(p.biomes);
    for(const a of p.sitePlan.sites){
      const spec=ACT_I_REGION_SITE_SPECS.find(s=>s.id===a.id)!;
      expect(a.footprint.width).toBe(spec.halfWidth*2);
      expect(a.footprint.height).toBe(spec.halfHeight*2);
      for(const b of a.settlementPads?.buildings??[]){
        const o=b.obstacle;
        expect(check({x:o.x+o.width/2,y:o.y+o.height/2},o.width/2+SETTLEMENT_PAD_APRON,o.height/2+SETTLEMENT_PAD_APRON)).toBe(true);
      }
    }
    const repeat=buildActIRegionSiteCandidate(seed,{...options,settlementMode:'native-pads'});
    if(repeat.status!=='accepted')throw Error('Deterministic native pad replay failed');
    expect(repeat.sitePlan).toEqual(p.sitePlan);
    expect(repeat.attempts).toEqual(p.attempts);
  },30000);

});
