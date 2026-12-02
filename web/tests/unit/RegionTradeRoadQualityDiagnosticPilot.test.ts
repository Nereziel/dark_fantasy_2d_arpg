// Temporary diagnostics only; excluded from integration.
import { it,expect } from 'vitest';
import { buildActIRegionSiteCandidate } from '../../src/game/world/actIRegionSites';
import { buildRegionMacroGeography } from '../../src/game/world/macroGeography';
import { buildRegionReplayPassPlan } from '../../src/game/world/regionReplayPasses';
import { buildRegionBiomeField } from '../../src/game/world/regionBiomes';
import { planRegionTradeRoads,COMPACT_ROAD_MAX_WEIGHTED_STRETCH } from '../../src/game/world/regionTradeRoads';
import type { RegionReservedSite } from '../../src/game/world/regionSiteReservations';
import { ACTOR_RADIUS,createZoneNavigation } from '../../src/game/world/navigation';
it('compares weighted and compact road quality on the same eight world roots',()=>{
  const results=[];
  for(let i=0;i<8;i++){
    const seed=Math.imul(i+1,0x85ebca6b)>>>0;
    const c=buildActIRegionSiteCandidate(seed,{cellSize:20,bedCellSize:20,settlementMode:'native-pads'});
    if(c.status!=='accepted'){results.push({seed,sites:'rejected'});continue;}
    const start=performance.now(),weighted=planRegionTradeRoads(c.biomes,c.sitePlan.sites);
    const weightedMs=Math.round(performance.now()-start),startCompact=performance.now(),
      compact=planRegionTradeRoads(c.biomes,c.sitePlan.sites,{routeQuality:'compact'}),compactMs=Math.round(performance.now()-startCompact);
    const summarize=(p:typeof weighted)=>p.status==='planned'?{status:p.status,length:Math.round(p.totalLength),cost:Math.round(p.totalCost),
      edges:p.edges.length,cycles:p.cycleCount,junctions:p.junctionCount,routes:p.routes.map(r=>({from:r.from,to:r.to,kind:r.kind,length:Math.round(r.length),saving:r.loopSavingFraction})),
      crossings:[...new Set(p.edges.flatMap(e=>e.crossingIds))]}:{status:p.status,reason:p.reason};
    if(weighted.status==='planned')expect(compact.status).toBe('planned');
    if(compact.status==='planned'){
      expect(compact.routes.filter(r=>r.kind==='main')).toHaveLength(2);
      expect(compact.pairQuality).toHaveLength(3);
      for(const q of compact.pairQuality!)expect(q.selectedLength/q.shortestLegalLength).toBeLessThanOrEqual(COMPACT_ROAD_MAX_WEIGHTED_STRETCH+1e-10);
      const walls=[...c.terrain.surface.barriers,...c.sitePlan.sites.flatMap(s=>s.settlementPads?.buildings.map(b=>b.obstacle)??[]),
        ...c.sitePlan.sites.filter(s=>s.kind!=='settlement').map(s=>({id:s.id,...s.footprint}))],
        nav=createZoneNavigation(c.bounds,walls),nodes=new Map(compact.nodes.map(n=>[n.id,n.point]));
      for(const e of compact.edges)expect(nav.movementSegmentClear(nodes.get(e.from)!,nodes.get(e.to)!,walls,ACTOR_RADIUS)).toBe(true);
    }
    results.push({seed,sites:'accepted',weighted:summarize(weighted),compact:summarize(compact),weightedMs,compactMs,
      pairs:compact.status==='planned'?compact.pairQuality:[]});
  }
  console.log('WG4F_PILOT '+JSON.stringify(results));
},120000);
it('exercises actual full-size generated replay bridges with diagnostic bank endpoints',()=>{
  const results=[];
  for(const seed of [1788458156,147926629]){
    const f=buildRegionMacroGeography(seed),options={cellSize:20 as const,bedCellSize:10 as const,maxReplayPasses:0};
    const surface=buildRegionReplayPassPlan(f,options).surface;
    expect(surface.decks).toHaveLength(1);
    const deck=surface.decks[0]!;
    const endpoint=(id:'east-village'|'north-village',point:Readonly<{x:number;y:number}>,sampleId:number):RegionReservedSite=>{
      const half=20;
      return {id,kind:'settlement',requestedPoint:point,point,displacement:0,sampleId,minGap:0,
        footprint:{x:point.x-half,y:point.y-half,width:half*2,height:half*2},
        settlementPads:{id,center:point,halfWidth:half,halfHeight:half,buildings:[],gates:[],maxBuildingDisplacement:0}};
    };
    const endpoints=[endpoint('east-village',deck.start,deck.startSampleId),endpoint('north-village',deck.end,deck.endSampleId)];
    const p=planRegionTradeRoads(buildRegionBiomeField(surface,seed),endpoints,{routeQuality:'compact'});
    if(p.status!=='planned')throw Error('Generated bridge route rejected '+seed+': '+p.reason);
    expect(p.edges.some(e=>e.crossingIds.includes(deck.id))).toBe(true);
    const native=buildRegionReplayPassPlan(f,{...options,maxReplayBridges:0}).surface;
    expect(planRegionTradeRoads(buildRegionBiomeField(native,seed),endpoints,{routeQuality:'compact'})).toMatchObject({status:'rejected',reason:'disconnected'});
    results.push({seed,deck:deck.id,span:Math.hypot(deck.end.x-deck.start.x,deck.end.y-deck.start.y),length:p.totalLength,edges:p.edges.length});
  }
  console.log('WG4F_BRIDGES '+JSON.stringify(results));
},120000);
