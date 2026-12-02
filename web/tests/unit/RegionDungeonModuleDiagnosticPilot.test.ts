// Temporary diagnostic; not an integration file.
import {it,expect} from 'vitest';
import {ACT_I_DUNGEON_IDS,buildActIDungeonInteriorCandidate,dungeonInteriorSeed} from '../../src/game/world/actIDungeonEntrances';
import {validateProceduralDungeon,generateProceduralDungeon} from '../../src/game/world/proceduralDungeon';
import {ACTOR_RADIUS,createZoneNavigation} from '../../src/game/world/navigation';
it('measures distinct geometry profiles and exact two-way travel over sixteen world roots',()=>{
  const results:{seed:number;id:typeof ACT_I_DUNGEON_IDS[number];ms:number;source:'generated'|'fallback';rooms:number;doors:number;walls:number;floor:number;legacyFloor:number;secret:boolean;mask:string}[]=[];
  for(let i=0;i<16;i++){
    const seed=Math.imul(i+1,0x85ebca6b)>>>0;
    for(const id of ACT_I_DUNGEON_IDS){
      const start=performance.now(),d=buildActIDungeonInteriorCandidate(seed,id),ms=Math.round(performance.now()-start);
      expect(d.seed).toBe(dungeonInteriorSeed(seed,id));expect(d.profile??'crypt').toBe(id);
      expect(validateProceduralDungeon(d).valid).toBe(true);
      const nav=createZoneNavigation(d,d.obstacles);
      for(const door of d.doors)expect(nav.movementSegmentClear(door.portalA,door.portalB,d.obstacles,ACTOR_RADIUS)).toBe(true);
      for(const room of d.rooms){
        if(room.center.x===d.playerSpawn.x&&room.center.y===d.playerSpawn.y)continue;
        expect(nav.findMovementPath(d.playerSpawn,room.center,ACTOR_RADIUS).length).toBeGreaterThan(0);
        expect(nav.findMovementPath(room.center,d.exitPosition,ACTOR_RADIUS).length).toBeGreaterThan(0);
      }
      const floor=d.tiles.filter(t=>t.kind==='floor').length;
      const legacy=generateProceduralDungeon(d.seed);
      if(id!=='crypt')expect(d.tiles.map(t=>t.kind)).not.toEqual(legacy.tiles.map(t=>t.kind));
      results.push({seed,id,ms,source:d.source,rooms:d.rooms.length,doors:d.doors.length,walls:d.obstacles.length,floor,
        legacyFloor:legacy.tiles.filter(t=>t.kind==='floor').length,secret:d.rooms.some(r=>r.type==='secret'),
        mask:d.tiles.filter(t=>t.kind==='floor').map(t=>t.x/40+':'+t.y/40).join(',')});
    }
  }
  console.log('WG5D_PILOT '+JSON.stringify(results.map(({mask,...rest})=>rest)));
  console.log('WG5D_MASKS '+JSON.stringify(ACT_I_DUNGEON_IDS.map(id=>({id,unique:new Set(results.filter(r=>r.id===id).map(r=>r.mask)).size}))));
},120000);
