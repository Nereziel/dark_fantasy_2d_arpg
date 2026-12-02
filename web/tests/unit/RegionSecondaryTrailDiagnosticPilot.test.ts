// Temporary diagnostics only; excluded from integration.
import { it,expect } from 'vitest';
import { buildActIRegionSiteCandidate,ACT_I_SECONDARY_TRAIL_SITE_IDS } from '../../src/game/world/actIRegionSites';
import { planRegionTradeRoads,DEFAULT_SECONDARY_TRAIL_MAX_LENGTH } from '../../src/game/world/regionTradeRoads';
import { ACTOR_RADIUS,createZoneNavigation } from '../../src/game/world/navigation';
it('measures selective trail access and shared branches for the eight reference roots',()=>{
  const results=[];
  for(let i=0;i<8;i++){
    const seed=Math.imul(i+1,0x85ebca6b)>>>0;
    const c=buildActIRegionSiteCandidate(seed,{cellSize:20,bedCellSize:20,settlementMode:'native-pads'});
    if(c.status!=='accepted'){results.push({seed,sites:'rejected'});continue;}
    const main=planRegionTradeRoads(c.biomes,c.sitePlan.sites,{routeQuality:'compact'});
    const start=performance.now(),p=planRegionTradeRoads(c.biomes,c.sitePlan.sites,{routeQuality:'compact',secondarySiteIds:ACT_I_SECONDARY_TRAIL_SITE_IDS});
    const ms=Math.round(performance.now()-start);
    if(p.status!=='planned'){expect(p).toEqual(main);results.push({seed,sites:'accepted',roads:p.status,reason:p.reason,ms});continue;}
    const {secondary,...primary}=p;expect(primary).toEqual(main);
    expect(secondary!.access.map(a=>a.siteId)).toEqual([...ACT_I_SECONDARY_TRAIL_SITE_IDS].sort());
    const allNodes=new Map([...p.nodes,...secondary!.nodes].map(n=>[n.id,n.point]));
    const allWalls=[...c.terrain.surface.barriers,...c.sitePlan.sites.flatMap(s=>s.settlementPads?.buildings.map(b=>b.obstacle)??[]),
      ...c.sitePlan.sites.filter(s=>s.kind!=='settlement').map(s=>({id:'road-reserved/'+s.id,...s.footprint}))],
      nav=createZoneNavigation(c.bounds,allWalls),mainIds=new Set(p.nodes.map(n=>n.id));
    const key=(a:number,b:number)=>Math.min(a,b)+':'+Math.max(a,b);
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
      if(a.status!=='connected')continue;
      expect(a.length).toBeLessThanOrEqual(DEFAULT_SECONDARY_TRAIL_MAX_LENGTH);
      expect(mainIds.has(a.roadNodeId)).toBe(true);
      expect(seen.has(a.approachNodeId)).toBe(true);
      const site=c.sitePlan.sites.find(s=>s.id===a.siteId)!;
      expect(nav.movementSegmentClear(allNodes.get(a.approachNodeId)!,site.point,
        allWalls.filter(w=>w.id!=='road-reserved/'+site.id),ACTOR_RADIUS)).toBe(true);
      for(let j=1;j<a.nodeIds.length;j++)expect(edgeKeys.has(key(a.nodeIds[j-1]!,a.nodeIds[j]!))).toBe(true);
    }
    const connected=secondary!.access.filter(a=>a.status==='connected');
    results.push({seed,sites:'accepted',roads:p.status,ms,primaryLength:p.totalLength,
      uniqueTrailLength:secondary!.totalLength,uniqueTrailEdges:secondary!.edges.length,
      summedTrailLength:connected.reduce((n,a)=>n+a.length,0),
      access:secondary!.access.map(a=>a.status==='connected'?{id:a.siteId,status:a.status,length:a.length,side:a.side,centerLink:a.centerLinkLength,root:a.roadNodeId}:{id:a.siteId,status:a.status,reason:a.reason})});
  }
  console.log('WG4G_PILOT '+JSON.stringify(results));
},120000);
