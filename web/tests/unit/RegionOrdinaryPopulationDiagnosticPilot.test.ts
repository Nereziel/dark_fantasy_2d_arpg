// Temporary diagnostic; never integrated into production.
import {it,expect} from 'vitest';
import {buildActIRegionSiteCandidate,ACT_I_SECONDARY_TRAIL_SITE_IDS} from '../../src/game/world/actIRegionSites';
import {planRegionTradeRoads} from '../../src/game/world/regionTradeRoads';
import {planRegionContextPois} from '../../src/game/world/regionContextPois';
import {planRegionFieldObjects} from '../../src/game/world/regionFieldObjects';
import {planRegionWorldEvents} from '../../src/game/world/regionWorldEvents';
import {planRegionOrdinaryPopulation,REGION_POPULATION_GROUP_GAP,REGION_POPULATION_MEMBER_GAP} from '../../src/game/world/regionOrdinaryPopulation';
import {ACTOR_RADIUS,createZoneNavigation} from '../../src/game/world/navigation';
import {WildernessPopulationSession} from '../../src/game/world/populationLifecycle';
it('measures finite ecological group placement on eight reference roots',()=>{
  const results:unknown[]=[];
  for(let i=0;i<8;i++){
    const seed=Math.imul(i+1,0x85ebca6b)>>>0,c=buildActIRegionSiteCandidate(seed,{cellSize:20,bedCellSize:20,settlementMode:'native-pads'});
    if(c.status!=='accepted'){results.push({seed,sites:'rejected'});continue;}
    const roads=planRegionTradeRoads(c.biomes,c.sitePlan.sites,{routeQuality:'compact',secondarySiteIds:ACT_I_SECONDARY_TRAIL_SITE_IDS}),
      context=planRegionContextPois(c.biomes,c.sitePlan,roads),field=planRegionFieldObjects(c,roads,context),
      events=planRegionWorldEvents(c,roads,context,field),before=JSON.stringify({roads,context,field,events}),
      start=performance.now(),p=planRegionOrdinaryPopulation(c,roads,context,field,events),ms=Math.round(performance.now()-start);
    expect(JSON.stringify({roads,context,field,events})).toBe(before);
    if(p.status!=='planned'){results.push({seed,sites:'accepted',status:p.status,reason:p.reason,ms});continue;}
    const walls=[...c.terrain.surface.barriers,...c.sitePlan.sites.flatMap(s=>s.settlementPads?.buildings.map(b=>b.obstacle)??[])],
      nav=createZoneNavigation(c.bounds,walls),camp=c.sitePlan.sites.find(s=>s.id==='camp')!.point,
      members=p.groups.flatMap(g=>g.members),affinities:Record<string,number>={},threats:Record<string,number>={},species:Record<string,number>={};
    expect(p.groups.length).toBeLessThanOrEqual(p.density.targetGroups);
    expect(p.shortfall).toBe(p.density.targetGroups-p.groups.length);
    expect(new Set(members.map(m=>m.id)).size).toBe(members.length);
    for(const g of p.groups){
      expect(p.density.sampleStatus[g.homeSampleId]).toBe('eligible');
      expect(nav.canOccupy(g.anchor,g.territoryRadius+ACTOR_RADIUS)).toBe(true);
      affinities[g.affinity]=(affinities[g.affinity]??0)+1;threats[g.threat]=(threats[g.threat]??0)+1;
      for(const b of p.groups.filter(b=>b!==g)){
        const h=g.territoryRadius+ACTOR_RADIUS;
        expect(Math.hypot(Math.max(0,Math.abs(g.anchor.x-b.anchor.x)-2*h),Math.max(0,Math.abs(g.anchor.y-b.anchor.y)-2*h))).toBeGreaterThanOrEqual(REGION_POPULATION_GROUP_GAP);
      }
      for(const m of g.members){
        expect(nav.canOccupy(m.spawn,ACTOR_RADIUS)).toBe(true);
        expect(nav.movementSegmentClear(g.anchor,m.spawn,walls,ACTOR_RADIUS)).toBe(true);
        expect(members.every(x=>x===m||Math.hypot(x.spawn.x-m.spawn.x,x.spawn.y-m.spawn.y)>=REGION_POPULATION_MEMBER_GAP)).toBe(true);
        species[m.type]=(species[m.type]??0)+1;
      }
    }
    for(const g of [p.groups[0],p.groups[Math.floor(p.groups.length/2)],p.groups.at(-1)])if(g){
      expect(nav.findMovementPath(camp,g.anchor,ACTOR_RADIUS).length).toBeGreaterThan(0);
      expect(nav.findMovementPath(g.anchor,camp,ACTOR_RADIUS).length).toBeGreaterThan(0);
    }
    const session=new WildernessPopulationSession(p,1,c.bounds);
    expect(session.allUnits().map(u=>u.actor.id)).toEqual(members.map(m=>m.id));
    results.push({seed,sites:'accepted',status:p.status,ms,target:p.density.targetGroups,groups:p.groups.length,members:members.length,
      shortfall:p.shortfall,affinities,threats,species,coverage:p.coverage});
  }
  console.log('WG6B_PILOT '+JSON.stringify(results));
},120000);
