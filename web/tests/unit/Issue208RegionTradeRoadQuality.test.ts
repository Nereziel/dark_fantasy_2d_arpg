// MIT — #208 WG4f: measured detours, bounded weighted stretch, and replay bridges.
import { describe,expect,it } from 'vitest';
import { buildRegionMacroGeography } from '../../src/game/world/macroGeography';
import { buildRegionReplayPassPlan } from '../../src/game/world/regionReplayPasses';
import { buildRegionSurfaceBarriers } from '../../src/game/world/regionSurfaceGeometry';
import { buildRegionBiomeField,REGION_BIOMES,type RegionBiomeField } from '../../src/game/world/regionBiomes';
import { planRegionSiteReservations,type RegionSiteRequest,type RegionReservedSite } from '../../src/game/world/regionSiteReservations';
import { planRegionTradeRoads,COMPACT_ROAD_MAX_WEIGHTED_STRETCH,COMPACT_ROAD_MIN_LOOP_SAVING } from '../../src/game/world/regionTradeRoads';
import { ACTOR_RADIUS,createZoneNavigation } from '../../src/game/world/navigation';

const opts={cellSize:20 as const,bedCellSize:20 as const,riverThreshold:1e12,maxPasses:0,maxReplayPasses:0,maxReplayBridges:0};
function fixture():RegionBiomeField{
  const f=buildRegionMacroGeography(42,{width:1600,height:1100});
  const b=buildRegionBiomeField(buildRegionReplayPassPlan({...f,elevation:f.elevation.map(()=>40),moisture:f.moisture.map(()=>.44)},opts).surface,42);
  return {...b,labels:Object.freeze(b.labels.map(()=>REGION_BIOMES.indexOf('meadow')))};
}
function request(id:string,kind:RegionSiteRequest['kind'],x:number,y:number,width:number,height:number,halfWidth:number,halfHeight:number):RegionSiteRequest{
  return {id,kind,anchor:{x:x/width,y:y/height},halfWidth,halfHeight,maxDisplacement:0,minGap:80};
}
function placed(b:RegionBiomeField,reqs:readonly RegionSiteRequest[]):readonly RegionReservedSite[]{
  const p=planRegionSiteReservations(b,reqs,50000,'native-pads');
  if(p.status!=='placed')throw Error('Fixture site assignment failed: '+p.reason);
  return p.sites;
}
const camp=request('camp','settlement',300,300,1600,1100,260,200),east=request('east-village','settlement',1220,300,1600,1100,180,160),
  north=request('north-village','settlement',780,780,1600,1100,180,160);
describe('#208 WG4f compact trade roads',()=>{
  it('limits optional terrain-driven stretch and reports the unavoidable geometric detour separately',()=>{
    const b=fixture(),sites=placed(b,[camp,east]),before=JSON.stringify(b);
    const cells=b.surface.cells.map(c=>c.x>=600&&c.x<960&&c.y>=140&&c.y<480?{...c,maxSlope:.4}:c);
    const h={...b,surface:{...b.surface,cells}};
    const weighted=planRegionTradeRoads(h,sites,{maxLoopFraction:0});
    const p=planRegionTradeRoads(h,sites,{maxLoopFraction:0,routeQuality:'compact'});
    if(weighted.status!=='planned'||p.status!=='planned')throw Error('Expected both route alternatives');
    expect(weighted.totalLength).toBeGreaterThan(920);
    expect(p.totalLength).toBe(920);
    const q=p.pairQuality?.[0]!;
    expect(q.directDistance).toBe(920);
    expect(q.shortestLegalLength).toBe(920);
    expect(q.weightedLength).toBe(weighted.totalLength);
    expect(q.selectedLength).toBe(p.totalLength);
    expect(q.usedLengthFallback).toBe(true);
    expect(q.selectedLength/q.shortestLegalLength).toBeLessThanOrEqual(COMPACT_ROAD_MAX_WEIGHTED_STRETCH);
    expect(planRegionTradeRoads(h,sites,{maxLoopFraction:0,routeQuality:'compact'})).toEqual(p);
    expect(planRegionTradeRoads(h,sites,{maxLoopFraction:0,routeQuality:'weighted'})).toEqual(weighted);
    expect(JSON.stringify(b)).toBe(before);
  });
  it('does not shortcut an actual barrier even when the legal detour is long',()=>{
    const b=fixture(),sites=placed(b,[camp,east]);
    const cells=b.surface.cells.map(c=>c.x>=740&&c.x<820&&c.y<680?{...c,blocked:true}:c);
    const h={...b,surface:{...b.surface,cells,barriers:buildRegionSurfaceBarriers(cells,b.surface.columns,b.surface.rows)}};
    const p=planRegionTradeRoads(h,sites,{routeQuality:'compact'});
    if(p.status!=='planned')throw Error('Expected legal detour');
    const q=p.pairQuality?.[0]!;
    expect(q.shortestLegalLength).toBeGreaterThan(q.directDistance*1.5);
    expect(q.selectedLength).toBeGreaterThanOrEqual(q.shortestLegalLength);
    const nodes=new Map(p.nodes.map(n=>[n.id,n.point])),nav=createZoneNavigation(h.surface.bounds,h.surface.barriers);
    for(const e of p.edges)expect(nav.movementSegmentClear(nodes.get(e.from)!,nodes.get(e.to)!,h.surface.barriers,ACTOR_RADIUS)).toBe(true);
    expect(()=>planRegionTradeRoads(h,sites,{routeQuality:'invalid' as 'compact'})).toThrow(RangeError);
  });
  it('preserves useful optional loops only when the existing network trip is materially improved',()=>{
    const b=fixture(),s=placed(b,[camp,east,north]),p=planRegionTradeRoads(b,s,{routeQuality:'compact',maxLoopFraction:1});
    if(p.status!=='planned')throw Error('Expected compact network');
    expect(p.routes.filter(r=>r.kind==='main')).toHaveLength(2);
    expect(p.pairQuality).toHaveLength(3);
    for(const q of p.pairQuality!)expect(q.selectedLength/q.shortestLegalLength).toBeLessThanOrEqual(COMPACT_ROAD_MAX_WEIGHTED_STRETCH+1e-10);
    for(const route of p.routes.filter(r=>r.kind==='loop')){
      expect(route.loopSavingFraction).toBeGreaterThanOrEqual(COMPACT_ROAD_MIN_LOOP_SAVING);
      expect(p.cycleCount).toBeGreaterThan(0);
    }
    const noLoop=planRegionTradeRoads(b,s,{routeQuality:'compact',maxLoopFraction:0});
    if(noLoop.status!=='planned')throw Error('Expected main network');
    expect(noLoop.routes).toHaveLength(2);
    expect(p.totalLength).toBeLessThanOrEqual(noLoop.totalLength*2);
    expect(planRegionTradeRoads(b,[...s].reverse(),{routeQuality:'compact',maxLoopFraction:1})).toEqual(p);
  });

  it('routes between the banks of an actual generated replay deck and rejects a disabled deck in both orientations',()=>{
    // Authentic generated WG2c3i valley/deck; small diagnostic court-only
    // endpoints deliberately isolate the road crossing from full village
    // footprint placement. These are not accepted Act I settlement layouts.
    for(const transpose of [false,true]){
      const f=buildRegionMacroGeography(42,{width:480,height:480});
      const elevation=f.elevation.map((_,i)=>{
        const col=transpose?Math.floor(i/7):i%7,row=transpose?i%7:Math.floor(i/7);
        return 120-row*2+Math.abs(col-3)*20+(row===0?80:0);
      });
      const valley={...f,elevation,moisture:f.moisture.map(()=>.5)};
      const options={cellSize:20 as const,bedCellSize:10 as const,riverThreshold:16000,maxPasses:0,maxReplayPasses:0};
      const surface=buildRegionReplayPassPlan(valley,options).surface,deck=surface.decks[0]!;
      expect(surface.decks).toHaveLength(1);
      const endpoint=(id:'east-village'|'north-village',point:Readonly<{x:number;y:number}>,sampleId:number):RegionReservedSite=>{
        const half=20;
        return {id,kind:'settlement',requestedPoint:point,point,displacement:0,sampleId,minGap:0,
          footprint:{x:point.x-half,y:point.y-half,width:half*2,height:half*2},
          settlementPads:{id,center:point,halfWidth:half,halfHeight:half,buildings:[],gates:[],maxBuildingDisplacement:0}};
      };
      const sites=[endpoint('east-village',deck.start,deck.startSampleId),endpoint('north-village',deck.end,deck.endSampleId)];
      const b=buildRegionBiomeField(surface,42),before=JSON.stringify(surface),p=planRegionTradeRoads(b,sites,{routeQuality:'compact'});
      if(p.status!=='planned')throw Error('Actual replay deck road rejected: '+p.reason);
      expect(p.edges.some(e=>e.crossingIds.includes(deck.id))).toBe(true);
      const nodes=new Map(p.nodes.map(n=>[n.id,n.point])),nav=createZoneNavigation(surface.bounds,surface.barriers);
      for(const e of p.edges)expect(nav.movementSegmentClear(nodes.get(e.from)!,nodes.get(e.to)!,surface.barriers,ACTOR_RADIUS)).toBe(true);
      expect(JSON.stringify(surface)).toBe(before);
      const native=buildRegionReplayPassPlan(valley,{...options,maxReplayBridges:0}).surface;
      expect(planRegionTradeRoads(buildRegionBiomeField(native,42),sites,{routeQuality:'compact'})).toMatchObject({status:'rejected',reason:'disconnected'});
    }
  });
});
