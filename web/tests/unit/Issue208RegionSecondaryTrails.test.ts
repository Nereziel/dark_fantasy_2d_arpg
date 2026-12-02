// MIT — #208 WG4g: optional, bounded secondary trails to selected site perimeters.
import { describe,expect,it } from 'vitest';
import { buildRegionMacroGeography } from '../../src/game/world/macroGeography';
import { buildRegionReplayPassPlan } from '../../src/game/world/regionReplayPasses';
import { buildRegionBiomeField,REGION_BIOMES,type RegionBiomeField } from '../../src/game/world/regionBiomes';
import { planRegionSiteReservations,type RegionSiteRequest } from '../../src/game/world/regionSiteReservations';
import { buildActIRegionSiteCandidate,ACT_I_SECONDARY_TRAIL_SITE_IDS } from '../../src/game/world/actIRegionSites';
import { planRegionTradeRoads,DEFAULT_SECONDARY_TRAIL_MAX_LENGTH } from '../../src/game/world/regionTradeRoads';
import { ACTOR_RADIUS,createZoneNavigation } from '../../src/game/world/navigation';

const opts={cellSize:20 as const,bedCellSize:20 as const,riverThreshold:1e12,maxPasses:0,maxReplayPasses:0,maxReplayBridges:0};
function fixture():RegionBiomeField{
  const f=buildRegionMacroGeography(42,{width:1600,height:1100});
  const b=buildRegionBiomeField(buildRegionReplayPassPlan({...f,elevation:f.elevation.map(()=>40),moisture:f.moisture.map(()=>.44)},opts).surface,42);
  return {...b,labels:Object.freeze(b.labels.map(()=>REGION_BIOMES.indexOf('meadow')))};
}
function req(id:string,kind:RegionSiteRequest['kind'],x:number,y:number,halfWidth:number,halfHeight:number):RegionSiteRequest{
  return {id,kind,anchor:{x:x/1600,y:y/1100},halfWidth,halfHeight,maxDisplacement:0,minGap:80};
}
const requests=[
  req('camp','settlement',300,300,260,200),req('east-village','settlement',1220,300,180,160),
  req('mine','exploration',740,740,60,60),req('clearing','exploration',940,740,60,60),
  req('off-road','exploration',780,300,60,60)
] as const;
function fixtureSites(b:RegionBiomeField){
  const p=planRegionSiteReservations(b,requests,50000,'native-pads');
  if(p.status!=='placed')throw Error('Trail fixture site placement failed: '+p.reason);
  return p.sites;
}
describe('#208 WG4g selective secondary site trails',()=>{
  it('keeps main graph unchanged and joins selected sites at legal exterior approaches with shared unique edges',()=>{
    const b=fixture(),sites=fixtureSites(b),before=JSON.stringify(b);
    const main=planRegionTradeRoads(b,sites,{routeQuality:'compact'});
    const p=planRegionTradeRoads(b,sites,{routeQuality:'compact',secondarySiteIds:['mine','clearing']});
    if(main.status!=='planned'||p.status!=='planned')throw Error('Expected main roads');
    const {secondary,...primary}=p;
    expect(primary).toEqual(main);expect(secondary).toBeDefined();
    expect(secondary!.access.map(a=>a.siteId)).toEqual(['clearing','mine']);
    expect(secondary!.access.every(a=>a.status==='connected')).toBe(true);
    expect(secondary!.access.some(a=>a.siteId==='off-road')).toBe(false);
    const allNodes=new Map([...p.nodes,...secondary!.nodes].map(n=>[n.id,n.point]));
    const allWalls=[...b.surface.barriers,...sites.flatMap(s=>s.settlementPads?.buildings.map(x=>x.obstacle)??[]),
      ...sites.filter(s=>s.kind!=='settlement').map(s=>({id:'road-reserved/'+s.id,...s.footprint}))];
    const nav=createZoneNavigation(b.surface.bounds,allWalls),mainIds=new Set(p.nodes.map(n=>n.id));
    const key=(a:number,c:number)=>Math.min(a,c)+':'+Math.max(a,c);
    const edgeKeys=new Set(p.edges.map(e=>key(e.from,e.to)));
    for(const e of secondary!.edges){
      const k=key(e.from,e.to);expect(edgeKeys.has(k)).toBe(false);edgeKeys.add(k);
      expect(nav.movementSegmentClear(allNodes.get(e.from)!,allNodes.get(e.to)!,allWalls,ACTOR_RADIUS)).toBe(true);
    }
    const seen=new Set(mainIds);
    for(let i=0;i<secondary!.nodes.length;i++)for(const e of secondary!.edges){
      if(seen.has(e.from))seen.add(e.to);if(seen.has(e.to))seen.add(e.from);
    }
    for(const a of secondary!.access){
      if(a.status!=='connected')throw Error('Expected accessible approach');
      expect(mainIds.has(a.roadNodeId)).toBe(true);
      expect(a.nodeIds[0]).toBe(a.roadNodeId);expect(a.nodeIds.at(-1)).toBe(a.approachNodeId);
      expect(seen.has(a.approachNodeId)).toBe(true);
      expect(a.length).toBeLessThanOrEqual(DEFAULT_SECONDARY_TRAIL_MAX_LENGTH);
      const site=sites.find(s=>s.id===a.siteId)!,point=allNodes.get(a.approachNodeId)!;
      const walls=allWalls.filter(w=>w.id!=='road-reserved/'+site.id);
      expect(nav.canOccupy(point,ACTOR_RADIUS,allWalls)).toBe(true);
      expect(nav.movementSegmentClear(point,site.point,walls,ACTOR_RADIUS)).toBe(true);
      for(let i=1;i<a.nodeIds.length;i++)expect(edgeKeys.has(key(a.nodeIds[i-1]!,a.nodeIds[i]!))).toBe(true);
    }
    expect(secondary!.totalLength).toBe(secondary!.edges.reduce((n,e)=>n+e.length,0));
    expect(planRegionTradeRoads(b,[...sites].reverse(),{routeQuality:'compact',secondarySiteIds:['clearing','mine']})).toEqual(p);
    expect(JSON.stringify(b)).toBe(before);
  });

  it('does not draw over-budget approaches or make optional access a main-road acceptance gate',()=>{
    const b=fixture(),sites=fixtureSites(b);
    const main=planRegionTradeRoads(b,sites,{routeQuality:'compact'});
    const p=planRegionTradeRoads(b,sites,{routeQuality:'compact',secondarySiteIds:['mine'],maxSecondaryTrailLength:0});
    if(p.status!=='planned')throw Error('Optional trail must not reject the main graph');
    const {secondary,...primary}=p;expect(primary).toEqual(main);
    expect(secondary!.edges).toHaveLength(0);
    expect(secondary!.access[0]).toMatchObject({siteId:'mine',status:'unserved',reason:'length-budget'});
    expect('nodeIds' in secondary!.access[0]!).toBe(false);
  });

  it('rejects invalid selection instead of silently turning every site into a road endpoint',()=>{
    const b=fixture(),sites=fixtureSites(b);
    for(const ids of [['unknown'],['camp'],['mine','mine']]){
      expect(()=>planRegionTradeRoads(b,sites,{secondarySiteIds:ids})).toThrow(RangeError);
    }
    expect(()=>planRegionTradeRoads(b,sites,{secondarySiteIds:['mine'],maxSecondaryTrailLength:NaN})).toThrow(RangeError);
    expect(planRegionTradeRoads(b,sites,{secondarySiteIds:[]})).toEqual(planRegionTradeRoads(b,sites));
  });

  it('uses the selected semantic IDs on a full-size resolved Act I region, leaving others off-road',()=>{
    const c=buildActIRegionSiteCandidate(2246822507,{cellSize:20,bedCellSize:20,settlementMode:'native-pads'});
    if(c.status!=='accepted')throw Error('Reference sites rejected');
    const p=planRegionTradeRoads(c.biomes,c.sitePlan.sites,{routeQuality:'compact',secondarySiteIds:ACT_I_SECONDARY_TRAIL_SITE_IDS});
    if(p.status!=='planned')throw Error('Reference trade network rejected');
    expect(p.secondary!.access.map(a=>a.siteId)).toEqual([...ACT_I_SECONDARY_TRAIL_SITE_IDS].sort());
    expect(p.secondary!.access.some(a=>a.status==='connected')).toBe(true);
    expect(p.secondary!.access.some(a=>a.siteId==='cave')).toBe(false);
    expect(planRegionTradeRoads(c.biomes,c.sitePlan.sites,{routeQuality:'compact',secondarySiteIds:ACT_I_SECONDARY_TRAIL_SITE_IDS})).toEqual(p);
  },30000);
});
