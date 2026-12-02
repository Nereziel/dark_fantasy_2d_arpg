// Temporary diagnostic; not an integration file.
import {it,expect} from 'vitest';
import {buildActIRegionSiteCandidate} from '../../src/game/world/actIRegionSites';
import {planActIRegionDungeonLinks} from '../../src/game/world/regionDungeonLinks';
import {planRegionStoryServices} from '../../src/game/world/regionStoryServices';
import {ACT_I_EVENT_CONTRACTS} from '../../src/game/quests/actIQuestChain';
import {ACTOR_RADIUS,createZoneNavigation} from '../../src/game/world/navigation';
it('audits all story/service bindings over the eight reference roots',()=>{
  const results:unknown[]=[];
  for(let i=0;i<8;i++){
    const seed=Math.imul(i+1,0x85ebca6b)>>>0;
    const c=buildActIRegionSiteCandidate(seed,{cellSize:20,bedCellSize:20,settlementMode:'native-pads'});
    const links=planActIRegionDungeonLinks(c),start=performance.now(),p=planRegionStoryServices(c,links),ms=Math.round(performance.now()-start);
    if(p.status!=='planned'){
      results.push({seed,sites:c.status,links:links.status,status:p.status,reason:p.reason,objectId:p.objectId,ms});continue;
    }
    if(c.status!=='accepted')throw Error('Detached planned services');
    expect(p.features).toHaveLength(7);expect(p.residents).toHaveLength(14);expect(p.villageQuests).toHaveLength(2);
    expect(p.story.map(b=>b.contract)).toEqual(ACT_I_EVENT_CONTRACTS);
    const walls=[...c.terrain.surface.barriers,...c.sitePlan.sites.flatMap(s=>s.settlementPads?.buildings.map(b=>b.obstacle)??[])],
      nav=createZoneNavigation(c.bounds,walls);
    for(const n of p.residents){
      expect(nav.canOccupy(n.position,ACTOR_RADIUS)).toBe(true);
      expect(nav.canOccupy(n.approach,ACTOR_RADIUS)).toBe(true);
      expect(nav.hasLineOfSight(n.approach,n.position)).toBe(true);
      expect(nav.findMovementPath(c.sitePlan.sites.find(s=>s.id==='camp')!.point,n.approach,ACTOR_RADIUS).length).toBeGreaterThan(0);
    }
    results.push({seed,sites:c.status,links:links.status,status:p.status,ms,features:p.features.length,residents:p.residents.length,
      story:p.story.length,villageQuests:p.villageQuests.length,campWaypoint:p.campWaypoint.position});
  }
  console.log('WG5G_PILOT '+JSON.stringify(results));
},120000);
