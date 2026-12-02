// Temporary diagnostic; not an integration file.
import {it,expect} from 'vitest';
import {ACT_I_DUNGEON_IDS,buildActIDungeonInteriorCandidate} from '../../src/game/world/actIDungeonEntrances';
import {planRegionDungeonContent} from '../../src/game/world/regionDungeonContent';
import {ACTOR_RADIUS,createZoneNavigation} from '../../src/game/world/navigation';
it('audits all actual profile contents over sixteen world roots',()=>{
  const results:unknown[]=[];
  for(let i=0;i<16;i++){
    const seed=Math.imul(i+1,0x85ebca6b)>>>0;
    for(const id of ACT_I_DUNGEON_IDS){
      const d=buildActIDungeonInteriorCandidate(seed,id),start=performance.now(),p=planRegionDungeonContent(seed,id,d,3),ms=Math.round(performance.now()-start);
      if(p.status!=='planned'){results.push({seed,id,status:p.status,reason:p.reason,objectId:p.objectId,ms});continue;}
      expect(p.actors).toHaveLength(6);
      expect(p.population.layout.obstacles).toEqual(d.obstacles);
      const nav=createZoneNavigation(d,d.obstacles);
      for(const a of [...p.actors,...p.interactions]){
        expect(nav.canOccupy(a.approach,ACTOR_RADIUS)).toBe(true);
        expect(nav.findMovementPath(d.playerSpawn,a.approach,ACTOR_RADIUS).length).toBeGreaterThan(0);
        expect(nav.findMovementPath(a.approach,d.exitPosition,ACTOR_RADIUS).length).toBeGreaterThan(0);
      }
      for(const a of p.traps){
        const t=(p.theme?.traps??[p.optional!.trap]).find(t=>t.id===a.id)!;
        expect(Math.hypot(a.escape.x-t.trigger.center.x,a.escape.y-t.trigger.center.y)).toBeGreaterThan(t.trigger.radius+ACTOR_RADIUS);
        expect(nav.movementSegmentClear(t.trigger.center,a.escape,d.obstacles,ACTOR_RADIUS)).toBe(true);
      }
      results.push({seed,id,status:p.status,ms,actors:p.actors.length,interactions:p.interactions.length,
        traps:p.traps.length,decorations:p.decorations.length,props:p.theme?.props.length??0,rewards:p.optionalRewardIds.length+p.actors.filter(a=>a.rewardId).length});
    }
  }
  console.log('WG5F_PILOT '+JSON.stringify(results));
},120000);
