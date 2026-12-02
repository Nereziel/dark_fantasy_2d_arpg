// MIT — #208 WG5f: actual profile geometry owns all proposed content.
import {describe,expect,it} from 'vitest';
import {ACT_I_DUNGEON_IDS,buildActIDungeonInteriorCandidate} from '../../src/game/world/actIDungeonEntrances';
import {planDungeonPopulation} from '../../src/game/world/dungeonPopulation';
import {planOptionalDungeonFeatures} from '../../src/game/world/optionalDungeonFeatures';
import {planOptionalDungeonDecorations} from '../../src/game/world/optionalDungeonDecorations';
import {buildCryptTheme} from '../../src/game/world/cryptTheme';
import {planRegionDungeonContent} from '../../src/game/world/regionDungeonContent';
import {ACTOR_RADIUS,createZoneNavigation} from '../../src/game/world/navigation';
import {buildActIRegionSiteCandidate} from '../../src/game/world/actIRegionSites';
import {planActIRegionDungeonLinks} from '../../src/game/world/regionDungeonLinks';

describe('#208 WG5f candidate dungeon content',()=>{
  it('uses the exact supplied profile geometry and preserves existing actor IDs, reward slots and theme content',()=>{
    for(const id of ACT_I_DUNGEON_IDS){
      const seed=42,d=buildActIDungeonInteriorCandidate(seed,id),before=JSON.stringify(d),p=planRegionDungeonContent(seed,id,d,3);
      if(p.status!=='planned')throw Error(id+' content rejected: '+p.reason+' '+p.objectId);
      const old=planDungeonPopulation(seed,id,3),units=[...p.population.guards,...p.population.bossGroup],
        oldUnits=[...old.guards,...old.bossGroup];
      expect(p.population.layout.obstacles).toEqual(d.obstacles);
      expect(p.population.layout.camp).toEqual(d.playerSpawn);
      expect(units.map(u=>u.actor.id)).toEqual(oldUnits.map(u=>u.actor.id));
      expect(units.map(u=>u.actor.type)).toEqual(oldUnits.map(u=>u.actor.type));
      expect(units).toHaveLength(6);
      expect(p.actors.map(a=>a.actorId)).toEqual(units.map(u=>u.actor.id));
      if(id==='crypt'){
        expect(p.population).toEqual(old);expect(p.theme).toEqual(buildCryptTheme(d));
        expect(p.optional).toBeUndefined();expect(p.decorations).toEqual([]);
      }else{
        expect(p.optional).toEqual(planOptionalDungeonFeatures(d,id));
        expect(p.decorations).toEqual(planOptionalDungeonDecorations(d,id));
        expect(p.decorations.length).toBeGreaterThan(0);
        expect(p.theme).toBeUndefined();
        expect(p.actors.map(a=>a.rewardId)).toEqual(['skeleton-1','wolf-2','wraith-3','crypt_lord-4','skeleton-5','wraith-6'].map(slot=>id+':'+slot));
        expect(p.optionalRewardIds).toEqual([id+':clear',id+':treasure',id+':trap']);
      }
      expect(planRegionDungeonContent(seed,id,d,3)).toEqual(p);
      expect(JSON.stringify(d)).toBe(before);
    }
  },30000);
  it('proves reachable combat approaches, interaction reach and line of sight, and geometric escape from every trap',()=>{
    for(const id of ACT_I_DUNGEON_IDS){
      const d=buildActIDungeonInteriorCandidate(99,id),p=planRegionDungeonContent(99,id,d,8);
      if(p.status!=='planned')throw Error(id+' content rejected: '+p.reason+' '+p.objectId);
      const nav=createZoneNavigation(d,d.obstacles);
      const reachable=(point:Readonly<{x:number;y:number}>)=>{
        expect(nav.canOccupy(point,ACTOR_RADIUS)).toBe(true);
        expect(nav.findMovementPath(d.playerSpawn,point,ACTOR_RADIUS).length).toBeGreaterThan(0);
        expect(nav.findMovementPath(point,d.exitPosition,ACTOR_RADIUS).length).toBeGreaterThan(0);
      };
      for(const a of p.actors){
        const actor=[...p.population.guards,...p.population.bossGroup].find(u=>u.actor.id===a.actorId)!.actor;
        reachable(a.approach);
        expect(Math.hypot(a.approach.x-actor.x,a.approach.y-actor.y)).toBeCloseTo(ACTOR_RADIUS*2,9);
        expect(nav.hasLineOfSight(a.approach,actor)).toBe(true);
      }
      const interactables=p.theme?.interactables??[p.optional!.chest],traps=p.theme?.traps??[p.optional!.trap];
      expect(p.interactions).toHaveLength(interactables.length);expect(p.traps).toHaveLength(traps.length);
      for(const a of p.interactions){
        const i=interactables.find(x=>x.id===a.id)!;
        reachable(a.approach);
        expect(Math.hypot(a.approach.x-i.position.x,a.approach.y-i.position.y)).toBeLessThanOrEqual(i.reach);
        expect(nav.hasLineOfSight(a.approach,i.position)).toBe(true);
      }
      for(const a of p.traps){
        const t=traps.find(x=>x.id===a.id)!;
        reachable(t.trigger.center);reachable(a.escape);
        expect(Math.hypot(a.escape.x-t.trigger.center.x,a.escape.y-t.trigger.center.y)).toBeGreaterThan(t.trigger.radius+ACTOR_RADIUS);
        expect(nav.movementSegmentClear(t.trigger.center,a.escape,d.obstacles,ACTOR_RADIUS)).toBe(true);
      }
      const tiles=new Map(d.tiles.filter(t=>t.kind==='floor').map(t=>[t.id,t]));
      for(const a of p.decorations){
        const tile=tiles.get(a.tileId)!;expect(tile).toBeDefined();
        for(const q of a.points){
          expect(q.x).toBeGreaterThanOrEqual(tile.x);expect(q.x).toBeLessThanOrEqual(tile.x+40);
          expect(q.y).toBeGreaterThanOrEqual(tile.y);expect(q.y).toBeLessThanOrEqual(tile.y+40);
        }
      }
    }
  },30000);
  it('rejects mismatched semantic ownership, forged wall geometry or invalid level without partial content',()=>{
    const d=buildActIDungeonInteriorCandidate(42,'mine');
    for(const p of [planRegionDungeonContent(43,'mine',d,1),planRegionDungeonContent(42,'cave',d,1),
      planRegionDungeonContent(42,'mine',{...d,profile:'crypt'},1),
      planRegionDungeonContent(42,'mine',{...d,obstacles:d.obstacles.slice(1)},1)]){
      expect(p.status).toBe('rejected');expect('population' in p).toBe(false);expect('interactions' in p).toBe(false);
    }
    expect(()=>planRegionDungeonContent(42,'mine',d,0)).toThrow(RangeError);
  });
  it('consumes the same interior object from every resolved region dungeon link without regenerating the exterior',()=>{
    const c=buildActIRegionSiteCandidate(2246822507,{cellSize:20,bedCellSize:20,settlementMode:'native-pads'});
    const links=planActIRegionDungeonLinks(c);
    if(links.status!=='planned')throw Error('Reference links rejected');
    const before=JSON.stringify(links);
    for(const l of links.links){
      const p=planRegionDungeonContent(links.worldSeed,l.entrance.id,l.interior,3);
      if(p.status!=='planned')throw Error(l.entrance.id+' content rejected: '+p.reason+' '+p.objectId);
      expect(p.interiorSeed).toBe(l.interior.seed);
      expect(p.population.layout.obstacles).toEqual(l.interior.obstacles);
    }
    expect(JSON.stringify(links)).toBe(before);
  },30000);
});
