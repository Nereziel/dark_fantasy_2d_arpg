// MIT — #208 WG5e: bind actual exterior sites to candidate interior geometry.
import {describe,expect,it} from 'vitest';
import {buildActIRegionSiteCandidate,type AcceptedActIRegionSites} from '../../src/game/world/actIRegionSites';
import {planActIRegionDungeonLinks} from '../../src/game/world/regionDungeonLinks';
import {ACT_I_DUNGEON_IDS,buildActIDungeonInteriorCandidate,dungeonInteriorSeed} from '../../src/game/world/actIDungeonEntrances';
import {validateProceduralDungeon} from '../../src/game/world/proceduralDungeon';
import {ACTOR_RADIUS,createZoneNavigation} from '../../src/game/world/navigation';
import {CRYPT_GATE} from '../../src/game/world/generator';
import {ACT_I_DUNGEON_ENTRANCE_SPACING} from '../../src/game/world/wildernessFeatures';

const options={cellSize:20 as const,bedCellSize:20 as const,settlementMode:'native-pads' as const};
function accepted(seed=2246822507):AcceptedActIRegionSites{
  const c=buildActIRegionSiteCandidate(seed,options);
  if(c.status!=='accepted')throw Error('Reference sites rejected');
  return c;
}
describe('#208 WG5e candidate exterior/interior links',()=>{
  it('binds each semantic dungeon to its exact resolved exterior site and root-seeded interior',()=>{
    const c=accepted(),before=JSON.stringify(c),p=planActIRegionDungeonLinks(c);
    if(p.status!=='planned')throw Error('Candidate portals rejected: '+p.reason);
    expect(p.worldSeed).toBe(c.worldSeed);expect(p.terrainSeed).toBe(c.terrainSeed);
    expect(p.links.map(l=>l.entrance.id)).toEqual([...ACT_I_DUNGEON_IDS]);
    const walls=[...c.terrain.surface.barriers,...c.sitePlan.sites.flatMap(s=>s.settlementPads?.buildings.map(b=>b.obstacle)??[])],
      nav=createZoneNavigation(c.bounds,walls),camp=c.sitePlan.sites.find(s=>s.id==='camp')!.point;
    const siteIds=['act1.crypt_entrance','mine','cave'];
    for(let i=0;i<p.links.length;i++){
      const l=p.links[i]!,e=l.entrance,site=c.sitePlan.sites.find(s=>s.id===siteIds[i])!;
      expect(e.sourceId).toBe(site.id);expect(e.position).toEqual(site.point);expect(e.returnPosition).toEqual(site.point);
      expect(e.required).toBe(e.id==='crypt');expect(e.interiorSeed).toBe(dungeonInteriorSeed(c.worldSeed,e.id));
      expect(l.interior).toEqual(buildActIDungeonInteriorCandidate(c.worldSeed,e.id));
      expect(validateProceduralDungeon(l.interior).valid).toBe(true);
      expect(l.interiorEntry).toEqual(l.interior.playerSpawn);expect(l.interiorExit).toEqual(l.interior.exitPosition);
      expect(l.outboundPath[0]).toEqual(camp);expect(l.outboundPath.at(-1)).toEqual(e.position);
      expect(l.returnPath[0]).toEqual(e.returnPosition);expect(l.returnPath.at(-1)).toEqual(camp);
      for(const path of [l.outboundPath,l.returnPath])for(let j=1;j<path.length;j++)
        expect(nav.movementSegmentClear(path[j-1]!,path[j]!,walls,ACTOR_RADIUS)).toBe(true);
      const f=site.footprint,d=l.departurePoint;
      expect(d.x-ACTOR_RADIUS).toBeGreaterThanOrEqual(f.x);expect(d.x+ACTOR_RADIUS).toBeLessThanOrEqual(f.x+f.width);
      expect(d.y-ACTOR_RADIUS).toBeGreaterThanOrEqual(f.y);expect(d.y+ACTOR_RADIUS).toBeLessThanOrEqual(f.y+f.height);
      expect(Math.hypot(d.x-e.position.x,d.y-e.position.y)).toBe(20);
      expect(nav.movementSegmentClear(e.returnPosition,d,walls,ACTOR_RADIUS)).toBe(true);
      for(const other of p.links.slice(i+1))expect(Math.hypot(e.position.x-other.entrance.position.x,e.position.y-other.entrance.position.y)).toBeGreaterThanOrEqual(ACT_I_DUNGEON_ENTRANCE_SPACING);
    }
    expect(p.links[0]!.entrance.position).not.toEqual(CRYPT_GATE);
    expect(new Set(p.links.map(l=>l.entrance.interiorSeed)).size).toBe(3);
    expect(planActIRegionDungeonLinks(c)).toEqual(p);
    expect(planActIRegionDungeonLinks({...c,sitePlan:{...c.sitePlan,sites:[...c.sitePlan.sites].reverse()}})).toEqual(p);
    expect(JSON.stringify(c)).toBe(before);
  },30000);
  it('does not publish links from a rejected region or substitute a different semantic reservation',()=>{
    const c=accepted(),rejected=buildActIRegionSiteCandidate(397355436,options);
    expect(planActIRegionDungeonLinks(rejected)).toMatchObject({status:'rejected',reason:'site-candidate-rejected'});
    for(const sites of [c.sitePlan.sites.filter(s=>s.id!=='cave'),
      c.sitePlan.sites.map(s=>s.id==='cave'?{...s,id:'other-cave'}:s),
      c.sitePlan.sites.map(s=>s.id==='mine'?{...s,point:{x:s.point.x+1,y:s.point.y}}:s)]){
      const p=planActIRegionDungeonLinks({...c,sitePlan:{...c.sitePlan,sites}});
      expect(p).toMatchObject({status:'rejected',reason:'detached-site-plan'});
      expect('links' in p).toBe(false);
    }
    expect(planActIRegionDungeonLinks({...c,worldSeed:c.worldSeed^1})).toMatchObject({status:'rejected',reason:'detached-terrain'});
    expect(planActIRegionDungeonLinks({...c,terrainSeed:(c.terrainSeed+1)>>>0})).toMatchObject({status:'rejected',reason:'detached-terrain'});
  },30000);
  it('rechecks actual collision geometry rather than trusting cached site acceptance',()=>{
    const c=accepted(),site=c.sitePlan.sites.find(s=>s.id==='mine')!;
    const surface={...c.terrain.surface,barriers:[...c.terrain.surface.barriers,{id:'fixture/blocked-mine',x:site.point.x-20,y:site.point.y-20,width:40,height:40}]};
    const p=planActIRegionDungeonLinks({...c,terrain:{...c.terrain,surface},biomes:{...c.biomes,surface}});
    expect(p).toMatchObject({status:'rejected',reason:'blocked-exterior',dungeonId:'mine'});
    expect('links' in p).toBe(false);
    const sites=c.sitePlan.sites.map(s=>s.kind==='settlement'?{...s,settlementPads:undefined}:s);
    const noPads=planActIRegionDungeonLinks({...c,sitePlan:{...c.sitePlan,sites}});
    expect(noPads).toMatchObject({status:'rejected',reason:'missing-settlement-layout'});
    expect('links' in noPads).toBe(false);
  },30000);
  it('derives interior seeds from the world root even when the terrain required retries',()=>{
    const c=accepted(198677718),p=planActIRegionDungeonLinks(c);
    expect(c.selectedAttempt).toBeGreaterThan(0);expect(c.terrainSeed).not.toBe(c.worldSeed);
    if(p.status!=='planned')throw Error('Retried terrain portals rejected: '+p.reason);
    for(const l of p.links)expect(l.interior.seed).toBe(dungeonInteriorSeed(c.worldSeed,l.entrance.id));
  },30000);
});
