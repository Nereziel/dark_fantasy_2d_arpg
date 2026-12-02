// Temporary diagnostic; never integrated into production.
import {it,expect} from 'vitest';
import {buildActIRegionSiteCandidate,ACT_I_SECONDARY_TRAIL_SITE_IDS} from '../../src/game/world/actIRegionSites';
import {planRegionTradeRoads} from '../../src/game/world/regionTradeRoads';
import {planRegionContextPois} from '../../src/game/world/regionContextPois';
import {planRegionFieldObjects} from '../../src/game/world/regionFieldObjects';
import {planRegionWorldEvents} from '../../src/game/world/regionWorldEvents';
import {planRegionPopulationDensity,REGION_POPULATION_DENSITY} from '../../src/game/world/regionPopulationDensity';
it('measures population eligible area and working targets on eight reference roots',()=>{
  const results:unknown[]=[];
  for(let i=0;i<8;i++){
    const seed=Math.imul(i+1,0x85ebca6b)>>>0,c=buildActIRegionSiteCandidate(seed,{cellSize:20,bedCellSize:20,settlementMode:'native-pads'});
    if(c.status!=='accepted'){results.push({seed,sites:'rejected'});continue;}
    const roads=planRegionTradeRoads(c.biomes,c.sitePlan.sites,{routeQuality:'compact',secondarySiteIds:ACT_I_SECONDARY_TRAIL_SITE_IDS}),
      context=planRegionContextPois(c.biomes,c.sitePlan,roads),field=planRegionFieldObjects(c,roads,context),
      events=planRegionWorldEvents(c,roads,context,field),before=JSON.stringify({roads,context,field,events}),
      start=performance.now(),p=planRegionPopulationDensity(c,roads,context,field,events),ms=Math.round(performance.now()-start);
    expect(JSON.stringify({roads,context,field,events})).toBe(before);
    if(p.status!=='planned'){results.push({seed,sites:'accepted',status:p.status,reason:p.reason,ms});continue;}
    expect(p.sampleStatus.length).toBe(p.columns*p.rows);
    expect(p.coverage.reduce((n,r)=>n+r.sampledArea,0)).toBe(c.bounds.width*c.bounds.height);
    expect(p.coverage.reduce((n,r)=>n+r.eligibleSampleCount,0)).toBe(p.sampleStatus.filter(s=>s==='eligible').length);
    expect(p.targetGroups).toBe(p.coverage.reduce((n,r)=>n+Math.round(r.eligibleSampledArea*REGION_POPULATION_DENSITY[r.biome]/1e6),0));
    const exclusions:Record<string,number>={};
    for(const s of p.sampleStatus)exclusions[s]=(exclusions[s]??0)+1;
    results.push({seed,sites:'accepted',status:p.status,ms,targetGroups:p.targetGroups,
      eligibleSampledArea:p.coverage.reduce((n,r)=>n+r.eligibleSampledArea,0),coverage:p.coverage,exclusions});
  }
  console.log('WG6A_PILOT '+JSON.stringify(results));
},120000);
