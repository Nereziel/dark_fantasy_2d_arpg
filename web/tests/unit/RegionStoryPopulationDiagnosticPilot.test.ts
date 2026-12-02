// Temporary diagnostic; never integrated into production.
import {it,expect} from 'vitest';
import {buildActIRegionSiteCandidate,ACT_I_SECONDARY_TRAIL_SITE_IDS} from '../../src/game/world/actIRegionSites';
import {planRegionTradeRoads} from '../../src/game/world/regionTradeRoads';
import {planRegionContextPois} from '../../src/game/world/regionContextPois';
import {planRegionFieldObjects} from '../../src/game/world/regionFieldObjects';
import {planRegionWorldEvents} from '../../src/game/world/regionWorldEvents';
import {planRegionStoryPopulation,REGION_STARTER_MAX_PATH} from '../../src/game/world/regionStoryPopulation';
import {ACTOR_RADIUS,createZoneNavigation} from '../../src/game/world/navigation';
import {WildernessPopulationSession} from '../../src/game/world/populationLifecycle';
import {HUNT_MEMBER_IDS} from '../../src/game/world/questPopulation';
const length=(path:readonly Readonly<{x:number;y:number}>[])=>path.reduce((n,p,i)=>i?n+Math.hypot(p.x-path[i-1]!.x,p.y-path[i-1]!.y):n,0);
it('audits required story encounters on eight world roots',()=>{
  const results:unknown[]=[];
  for(let i=0;i<8;i++){
    const seed=Math.imul(i+1,0x85ebca6b)>>>0,c=buildActIRegionSiteCandidate(seed,{cellSize:20,bedCellSize:20,settlementMode:'native-pads'});
    if(c.status!=='accepted'){results.push({seed,sites:'rejected'});continue;}
    const roads=planRegionTradeRoads(c.biomes,c.sitePlan.sites,{routeQuality:'compact',secondarySiteIds:ACT_I_SECONDARY_TRAIL_SITE_IDS}),
      context=planRegionContextPois(c.biomes,c.sitePlan,roads),field=planRegionFieldObjects(c,roads,context),
      events=planRegionWorldEvents(c,roads,context,field),before=JSON.stringify({roads,context,field,events}),
      start=performance.now(),p=planRegionStoryPopulation(c,roads,context,field,events),ms=Math.round(performance.now()-start);
    expect(JSON.stringify({roads,context,field,events})).toBe(before);
    if(p.status!=='planned'){results.push({seed,sites:'accepted',status:p.status,reason:p.reason,ms});continue;}
    expect(p.hunt.members.map(m=>m.id)).toEqual([...HUNT_MEMBER_IDS]);
    expect(p.starter.members.map(m=>m.id)).toEqual(['wraith-1','skeleton-2','wolf-3']);
    expect(p.ordinaryGroups.some(g=>g.id===p.starter.replacedGroupId)).toBe(false);
    expect(length(p.starter.outboundPath)).toBeLessThanOrEqual(REGION_STARTER_MAX_PATH);
    expect(length(p.starter.returnPath)).toBeLessThanOrEqual(REGION_STARTER_MAX_PATH);
    const walls=[...c.terrain.surface.barriers,...c.sitePlan.sites.flatMap(s=>s.settlementPads?.buildings.map(b=>b.obstacle)??[])],
      nav=createZoneNavigation(c.bounds,walls),members=p.manifest.groups.flatMap(g=>g.members);
    expect(new Set(members.map(m=>m.id)).size).toBe(members.length);
    for(const a of [p.starter,p.hunt,p.morrow])for(const path of [a.outboundPath,a.returnPath])
      for(let j=1;j<path.length;j++)expect(nav.movementSegmentClear(path[j-1]!,path[j]!,walls,ACTOR_RADIUS)).toBe(true);
    for(const a of [p.starter,p.hunt])for(const m of a.members){
      expect(nav.canOccupy(m.spawn,ACTOR_RADIUS)).toBe(true);
      expect(nav.movementSegmentClear(a.anchor,m.spawn,walls,ACTOR_RADIUS)).toBe(true);
    }
    const session=new WildernessPopulationSession(p.manifest,1,c.bounds);
    expect(session.allUnits().map(u=>u.actor.id)).toEqual(members.map(m=>m.id));
    results.push({seed,sites:'accepted',status:p.status,ms,ordinaryGroups:p.ordinaryGroups.length,ordinaryShortfall:p.ordinaryShortfall,
      starter:{point:p.starter.anchor,outbound:Math.round(length(p.starter.outboundPath)),return:Math.round(length(p.starter.returnPath))},
      hunt:{point:p.hunt.anchor,members:p.hunt.members.length,outbound:Math.round(length(p.hunt.outboundPath))},
      morrow:{point:p.morrow.spawn,outbound:Math.round(length(p.morrow.outboundPath))},members:members.length});
  }
  console.log('WG6C_PILOT '+JSON.stringify(results));
},120000);
