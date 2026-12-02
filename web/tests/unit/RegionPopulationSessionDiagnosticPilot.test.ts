// Temporary diagnostic; never integrated into production.
import {it,expect} from 'vitest';
import {buildActIRegionSiteCandidate,ACT_I_SECONDARY_TRAIL_SITE_IDS} from '../../src/game/world/actIRegionSites';
import {planRegionTradeRoads} from '../../src/game/world/regionTradeRoads';
import {planRegionContextPois} from '../../src/game/world/regionContextPois';
import {planRegionFieldObjects} from '../../src/game/world/regionFieldObjects';
import {planRegionWorldEvents} from '../../src/game/world/regionWorldEvents';
import {createRegionPopulationSession} from '../../src/game/world/regionPopulationSession';
const near=(p:Readonly<{x:number;y:number}>)=>({player:p,visible:{minX:p.x-30,minY:p.y-30,maxX:p.x+30,maxY:p.y+30}});
it('audits residency, movement and same-instance replay over eight world roots',()=>{
  const results:unknown[]=[];
  for(let i=0;i<8;i++){
    const seed=Math.imul(i+1,0x85ebca6b)>>>0,c=buildActIRegionSiteCandidate(seed,{cellSize:20,bedCellSize:20,settlementMode:'native-pads'});
    if(c.status!=='accepted'){results.push({seed,sites:'rejected'});continue;}
    const roads=planRegionTradeRoads(c.biomes,c.sitePlan.sites,{routeQuality:'compact',secondarySiteIds:ACT_I_SECONDARY_TRAIL_SITE_IDS}),
      context=planRegionContextPois(c.biomes,c.sitePlan,roads),field=planRegionFieldObjects(c,roads,context),
      events=planRegionWorldEvents(c,roads,context,field),start=performance.now(),
      p=createRegionPopulationSession(c,roads,context,field,events,3,'pilot-'+i),ms=Math.round(performance.now()-start);
    if(p.status!=='ready'){results.push({seed,sites:'accepted',status:p.status,reason:p.reason,ms});continue;}
    const s=p.session,refs=s.allUnits(),camp=c.sitePlan.sites.find(a=>a.id==='camp')!.point,
      groups=[...s.plan.ordinaryGroups,s.plan.starter,s.plan.hunt],counts:number[]=[],chunks:number[]=[];
    let moved=0,dead=0;
    for(const g of groups){
      const delta=s.refresh(near(g.anchor));counts.push(s.activeUnits().length);chunks.push(delta.activeChunkIds.length);
      const m=g.members[0]!,u=refs.find(u=>u.actor.id===m.id)!;
      expect(s.activeUnits()).toContain(u);expect(s.canEngage(m.id,g.anchor)).toBe(true);
      const result=s.tryStep(m.id,g.anchor,5);
      expect(['moved','unchanged']).toContain(result);if(result==='moved')moved++;
      expect(s.tryStep(m.id,{x:g.anchor.x+1000,y:g.anchor.y},1000)).toBe('outside-territory');
      u.actor.health-=1;u.cooldown=1;
      const victim=refs.find(u=>u.actor.id===g.members[1]!.id)!;
      victim.actor.health=0;victim.actor.alive=false;dead++;
    }
    const before=s.snapshot();
    s.refresh(near(camp));
    for(const g of groups)s.refresh(near(g.anchor));
    expect(s.snapshot()).toEqual(before);expect(s.allUnits().every((u,i)=>u===refs[i])).toBe(true);
    expect(s.restore(before)).toBe(true);expect(s.activeUnits()).toEqual([]);
    expect(s.snapshot()).toEqual(before);expect(s.allUnits().every((u,i)=>u===refs[i])).toBe(true);
    expect(s.restore({...before,sessionId:'foreign'})).toBe(false);expect(s.snapshot()).toEqual(before);
    const bad=structuredClone(before);bad.enemies[0]!.actor.x=camp.x;bad.enemies[0]!.actor.y=camp.y;
    expect(s.restore(bad)).toBe(false);expect(s.snapshot()).toEqual(before);
    results.push({seed,sites:'accepted',status:p.status,ms,groups:groups.length,units:refs.length,moved,dead,
      minActive:Math.min(...counts),maxActive:Math.max(...counts),maxChunks:Math.max(...chunks),
      huntRadius:s.policyFor(s.plan.hunt.members[0]!.id)!.territoryRadius,keyBytes:before.rosterKey.length});
  }
  console.log('WG6E_PILOT '+JSON.stringify(results));
},120000);
