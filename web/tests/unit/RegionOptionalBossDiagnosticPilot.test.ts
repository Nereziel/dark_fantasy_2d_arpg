// Temporary diagnostic; never integrated into production.
import {it,expect} from 'vitest';
import {buildActIRegionSiteCandidate,ACT_I_SECONDARY_TRAIL_SITE_IDS} from '../../src/game/world/actIRegionSites';
import {planRegionTradeRoads} from '../../src/game/world/regionTradeRoads';
import {planRegionContextPois} from '../../src/game/world/regionContextPois';
import {planRegionFieldObjects} from '../../src/game/world/regionFieldObjects';
import {planRegionWorldEvents} from '../../src/game/world/regionWorldEvents';
import {planRegionOptionalBosses,REGION_OPTIONAL_BOSS_SPECS,REGION_OPTIONAL_BOSS_HALF_EXTENT} from '../../src/game/world/regionOptionalBosses';
import {REGION_POPULATION_GROUP_GAP} from '../../src/game/world/regionOrdinaryPopulation';
import {ACTOR_RADIUS,createZoneNavigation} from '../../src/game/world/navigation';
import {getMiniBossDefinition} from '../../src/game/enemies/miniBossRules';
import {WildernessPopulationSession} from '../../src/game/world/populationLifecycle';
type Rect={readonly x:number;readonly y:number;readonly width:number;readonly height:number};
const gap=(a:Rect,b:Rect)=>Math.hypot(Math.max(0,a.x-b.x-b.width,b.x-a.x-a.width),Math.max(0,a.y-b.y-b.height,b.y-a.y-a.height));
it('audits optional named boss arenas across the eight reference roots',()=>{
  const results:unknown[]=[];
  for(let i=0;i<8;i++){
    const seed=Math.imul(i+1,0x85ebca6b)>>>0,c=buildActIRegionSiteCandidate(seed,{cellSize:20,bedCellSize:20,settlementMode:'native-pads'});
    if(c.status!=='accepted'){results.push({seed,sites:'rejected'});continue;}
    const roads=planRegionTradeRoads(c.biomes,c.sitePlan.sites,{routeQuality:'compact',secondarySiteIds:ACT_I_SECONDARY_TRAIL_SITE_IDS}),
      context=planRegionContextPois(c.biomes,c.sitePlan,roads),field=planRegionFieldObjects(c,roads,context),
      events=planRegionWorldEvents(c,roads,context,field),before=JSON.stringify({roads,context,field,events}),
      start=performance.now(),p=planRegionOptionalBosses(c,roads,context,field,events),ms=Math.round(performance.now()-start);
    expect(JSON.stringify({roads,context,field,events})).toBe(before);
    if(p.status!=='planned'){results.push({seed,sites:'accepted',status:p.status,reason:p.reason,ms});continue;}
    expect(p.evidence.map(e=>e.id)).toEqual(REGION_OPTIONAL_BOSS_SPECS.map(s=>s.id));
    const walls=[...c.terrain.surface.barriers,...c.sitePlan.sites.flatMap(s=>s.settlementPads?.buildings.map(b=>b.obstacle)??[])],
      nav=createZoneNavigation(c.bounds,walls),members=p.manifest.groups.flatMap(g=>g.members);
    expect(new Set([...members.map(m=>m.id),p.morrow.id,...p.bosses.map(b=>b.id)]).size).toBe(members.length+1+p.bosses.length);
    for(const b of p.bosses){
      expect(b.type).toBe(getMiniBossDefinition(b.id)!.enemyType);
      expect(b.eventId).toBe(getMiniBossDefinition(b.id)!.questEventId);
      expect(b.occurrenceId).toBe(b.id);
      expect(nav.canOccupy(b.spawn,REGION_OPTIONAL_BOSS_HALF_EXTENT)).toBe(true);
      for(const r of p.density.reservations)expect(gap(b.footprint,r.footprint)).toBeGreaterThanOrEqual(r.buffer);
      for(const g of [...p.ordinaryGroups,p.starter])expect(gap(b.footprint,g.homeFootprint)).toBeGreaterThanOrEqual(REGION_POPULATION_GROUP_GAP);
      for(const a of p.bosses.filter(a=>a!==b))expect(gap(a.footprint,b.footprint)).toBeGreaterThanOrEqual(REGION_POPULATION_GROUP_GAP);
      for(const path of [b.outboundPath,b.returnPath])for(let j=1;j<path.length;j++)
        expect(nav.movementSegmentClear(path[j-1]!,path[j]!,walls,ACTOR_RADIUS)).toBe(true);
      expect(nav.movementSegmentClear(b.approach,b.spawn,walls,ACTOR_RADIUS)).toBe(true);
    }
    const session=new WildernessPopulationSession(p.manifest,1,c.bounds);
    expect(session.allUnits().map(u=>u.actor.id)).toEqual(members.map(m=>m.id));
    results.push({seed,sites:'accepted',status:p.status,ms,ordinaryGroups:p.ordinaryGroups.length,ordinaryShortfall:p.ordinaryShortfall,
      bosses:p.bosses.map(b=>({id:b.id,point:b.spawn,replacedGroupId:b.replacedGroupId,context:b.context})),evidence:p.evidence});
  }
  console.log('WG6D_PILOT '+JSON.stringify(results));
},120000);
