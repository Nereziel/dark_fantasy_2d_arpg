// Temporary diagnostic; not an integration file.
import {it,expect} from 'vitest';
import {buildActIRegionSiteCandidate} from '../../src/game/world/actIRegionSites';
import {planActIRegionDungeonLinks} from '../../src/game/world/regionDungeonLinks';
import {ACT_I_DUNGEON_IDS,dungeonInteriorSeed} from '../../src/game/world/actIDungeonEntrances';
import {ACTOR_RADIUS,createZoneNavigation} from '../../src/game/world/navigation';
import type {Point} from '../../src/game/core/types';
const length=(path:readonly Readonly<Point>[])=>path.reduce((n,p,i)=>i?n+Math.hypot(p.x-path[i-1]!.x,p.y-path[i-1]!.y):n,0);
it('audits all resolved dungeon portals and paired interiors across eight world roots',()=>{
  const results:unknown[]=[];
  for(let i=0;i<8;i++){
    const seed=Math.imul(i+1,0x85ebca6b)>>>0;
    const c=buildActIRegionSiteCandidate(seed,{cellSize:20,bedCellSize:20,settlementMode:'native-pads'});
    const start=performance.now(),p=planActIRegionDungeonLinks(c),ms=Math.round(performance.now()-start);
    if(c.status!=='accepted'){
      expect(p).toMatchObject({status:'rejected',reason:'site-candidate-rejected'});
      results.push({seed,sites:'rejected',links:'rejected'});continue;
    }
    if(p.status!=='planned'){
      results.push({seed,sites:'accepted',links:'rejected',reason:p.reason,dungeonId:p.dungeonId,ms});continue;
    }
    expect(p.links.map(l=>l.entrance.id)).toEqual([...ACT_I_DUNGEON_IDS]);
    const walls=[...c.terrain.surface.barriers,...c.sitePlan.sites.flatMap(s=>s.settlementPads?.buildings.map(b=>b.obstacle)??[])],
      nav=createZoneNavigation(c.bounds,walls),camp=c.sitePlan.sites.find(s=>s.id==='camp')!.point;
    for(const l of p.links){
      const e=l.entrance;
      expect(e.position).toEqual(c.sitePlan.sites.find(s=>s.id===e.sourceId)!.point);
      expect(e.returnPosition).toEqual(e.position);
      expect(l.interior.seed).toBe(dungeonInteriorSeed(c.worldSeed,e.id));
      expect(l.interior.profile??'crypt').toBe(e.id);
      expect(l.outboundPath[0]).toEqual(camp);expect(l.outboundPath.at(-1)).toEqual(e.position);
      expect(l.returnPath[0]).toEqual(e.returnPosition);expect(l.returnPath.at(-1)).toEqual(camp);
      for(const path of [l.outboundPath,l.returnPath])for(let j=1;j<path.length;j++)
        expect(nav.movementSegmentClear(path[j-1]!,path[j]!,walls,ACTOR_RADIUS)).toBe(true);
    }
    results.push({seed,terrainSeed:c.terrainSeed,attempt:c.selectedAttempt,sites:'accepted',links:'planned',ms,
      portals:p.links.map(l=>({id:l.entrance.id,point:l.entrance.position,interiorSeed:l.interior.seed,profile:l.interior.profile??'crypt',
        outbound:Math.round(length(l.outboundPath)),return:Math.round(length(l.returnPath)),
        segments:l.outboundPath.length+l.returnPath.length-2,source:l.interior.source}))});
  }
  console.log('WG5E_PILOT '+JSON.stringify(results));
},120000);
