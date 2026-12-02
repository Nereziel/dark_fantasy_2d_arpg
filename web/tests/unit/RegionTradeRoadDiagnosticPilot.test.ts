// Temporary diagnostic pilot, excluded from integration.
import { it,expect } from 'vitest';
import { buildActIRegionSiteCandidate } from '../../src/game/world/actIRegionSites';
import { planRegionTradeRoads } from '../../src/game/world/regionTradeRoads';
import { ACTOR_RADIUS,createZoneNavigation } from '../../src/game/world/navigation';
it('measures trade road acceptance and network topology for the eight reference roots',()=>{
  const results=[];
  for(let i=0;i<8;i++){
    const seed=Math.imul(i+1,0x85ebca6b)>>>0;
    const candidate=buildActIRegionSiteCandidate(seed,{cellSize:20,bedCellSize:20,settlementMode:'native-pads'});
    if(candidate.status!=='accepted'){results.push({seed,sites:'rejected'});continue;}
    const start=performance.now(),p=planRegionTradeRoads(candidate.biomes,candidate.sitePlan.sites),ms=Math.round(performance.now()-start);
    if(p.status!=='planned'){results.push({seed,sites:'accepted',roads:p.status,reason:p.reason,candidateEdgeCount:p.candidateEdgeCount,ms});continue;}
    expect(p.settlements).toHaveLength(3);
    expect(p.routes.filter(r=>r.kind==='main')).toHaveLength(2);
    const surface=candidate.terrain.surface,sites=candidate.sitePlan.sites;
    const walls=[...surface.barriers,...sites.flatMap(s=>s.settlementPads?.buildings.map(b=>b.obstacle)??[]),
      ...sites.filter(s=>s.kind!=='settlement').map(s=>({id:s.id,...s.footprint}))];
    const nav=createZoneNavigation(surface.bounds,walls),nodes=new Map(p.nodes.map(n=>[n.id,n.point]));
    const crossings=new Set([...surface.decks,...surface.replayPasses].map(d=>d.id));
    for(const e of p.edges){
      expect(nav.movementSegmentClear(nodes.get(e.from)!,nodes.get(e.to)!,walls,ACTOR_RADIUS)).toBe(true);
      for(const id of e.crossingIds)expect(crossings.has(id)).toBe(true);
    }
    const seen=new Set<number>([p.settlements[0]!.nodeId]);
    for(let i=0;i<p.nodes.length;i++)for(const e of p.edges){if(seen.has(e.from))seen.add(e.to);if(seen.has(e.to))seen.add(e.from);}
    expect(p.settlements.every(s=>seen.has(s.nodeId))).toBe(true);
    expect(p.cycleCount).toBe(p.edges.length-p.nodes.length+1);
    results.push({seed,sites:'accepted',roads:p.status,ms,nodes:p.nodes.length,edges:p.edges.length,
      length:Math.round(p.totalLength),cost:Math.round(p.totalCost),junctions:p.junctionCount,cycles:p.cycleCount,
      crossingIds:[...new Set(p.edges.flatMap(e=>e.crossingIds))],candidateEdgeCount:p.candidateEdgeCount,
      routes:p.routes.map(r=>({from:r.from,to:r.to,kind:r.kind,length:Math.round(r.length),cost:Math.round(r.cost)}))});
  }
  console.log('WG4E_PILOT '+JSON.stringify(results));
},120000);
