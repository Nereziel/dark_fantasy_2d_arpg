// MIT — #208 WG5d: distinct modular interior geometry with legacy compatibility.
import {describe,expect,it} from 'vitest';
import {generateProceduralDungeon,validateProceduralDungeon,type ProceduralDungeonResult} from '../../src/game/world/proceduralDungeon';
import {ACT_I_DUNGEON_IDS,buildActIDungeonInterior,buildActIDungeonInteriorCandidate,dungeonInteriorSeed} from '../../src/game/world/actIDungeonEntrances';
import {CRYPT_EXIT,CRYPT_BOSS_POSITIONS} from '../../src/game/world/generator';
import {ACTOR_RADIUS,createZoneNavigation} from '../../src/game/world/navigation';

const seeds=[0,1,42,0xffffffff,2246822507,2842855661];
function audit(d:ProceduralDungeonResult):void{
  const nav=createZoneNavigation(d,d.obstacles);
  expect(validateProceduralDungeon(d).valid).toBe(true);
  expect(d.playerSpawn).toEqual(CRYPT_EXIT);expect(d.exitPosition).toEqual(CRYPT_EXIT);
  expect(d.bossSpawn).toEqual(CRYPT_BOSS_POSITIONS[0]);
  expect(d.bossGuardSpawns).toEqual(CRYPT_BOSS_POSITIONS.slice(1));
  for(const p of [...d.rooms.map(r=>r.center),d.bossSpawn,...d.bossGuardSpawns,...d.encounterSpawns.map(s=>s.position)]){
    expect(nav.canOccupy(p,ACTOR_RADIUS)).toBe(true);
    if(p.x!==d.playerSpawn.x||p.y!==d.playerSpawn.y){
      const path=nav.findMovementPath(d.playerSpawn,p,ACTOR_RADIUS);
      expect(path.length).toBeGreaterThan(0);
      expect(nav.findMovementPath(p,d.exitPosition,ACTOR_RADIUS).length).toBeGreaterThan(0);
      for(let i=0;i<path.length;i++)expect(nav.movementSegmentClear(i?path[i-1]!:d.playerSpawn,path[i]!,d.obstacles,ACTOR_RADIUS)).toBe(true);
    }
  }
  for(const door of d.doors)expect(nav.movementSegmentClear(door.portalA,door.portalB,d.obstacles,ACTOR_RADIUS)).toBe(true);
  expect(new Set(d.rooms.map(r=>r.type)).size).toBe(d.rooms.length);
  for(const type of ['entrance','corridor','combat','elite','event','treasure','trap','boss'])
    expect(d.rooms.some(r=>r.type===type&&r.required)).toBe(true);
}
describe('#208 WG5d modular dungeon profiles',()=>{
  it('keeps the existing live entry points and default crypt layout exactly unchanged',()=>{
    for(const seed of seeds){
      expect(generateProceduralDungeon(seed,{profile:'crypt'})).toEqual(generateProceduralDungeon(seed));
      expect(buildActIDungeonInteriorCandidate(seed,'crypt')).toEqual(buildActIDungeonInterior(seed,'crypt'));
      for(const id of ACT_I_DUNGEON_IDS)
        expect(buildActIDungeonInterior(seed,id)).toEqual(generateProceduralDungeon(dungeonInteriorSeed(seed,id)));
    }
  },30000);
  it('uses distinct actual room and corridor geometry even with the same seed and module topology',()=>{
    const seed=42,crypt=generateProceduralDungeon(seed),mine=generateProceduralDungeon(seed,{profile:'mine'}),
      cave=generateProceduralDungeon(seed,{profile:'cave'});
    expect(mine.profile).toBe('mine');expect(cave.profile).toBe('cave');
    const slots=(d:ProceduralDungeonResult)=>d.rooms.map(r=>[r.slot,r.type,r.id]);
    expect(slots(mine)).toEqual(slots(crypt));expect(slots(cave)).toEqual(slots(crypt));
    expect(mine.rooms.filter(r=>r.type!=='entrance'&&r.type!=='boss').every(r=>r.bounds.height===160&&r.bounds.width===320)).toBe(true);
    expect(mine.doors.every(d=>Math.min(d.passage.width,d.passage.height)<=80)).toBe(true);
    const chambers=cave.rooms.filter(r=>r.type!=='entrance'&&r.type!=='boss');
    expect(new Set(chambers.map(r=>r.bounds.width+'x'+r.bounds.height)).size).toBeGreaterThan(1);
    const masks=[crypt,mine,cave].map(d=>d.tiles.map(t=>t.kind==='floor'?'1':'0').join(''));
    expect(new Set(masks).size).toBe(3);
    for(const d of [crypt,mine,cave])audit(d);
  },30000);
  it('replays all three semantic interiors on edge seeds with exact access and no hidden fallback to crypt',()=>{
    for(const seed of seeds)for(const id of ACT_I_DUNGEON_IDS){
      const d=buildActIDungeonInteriorCandidate(seed,id);
      expect(d.seed).toBe(dungeonInteriorSeed(seed,id));
      expect(d.profile??'crypt').toBe(id);
      expect(d.source).toBe('generated');
      expect(buildActIDungeonInteriorCandidate(seed,id)).toEqual(d);
      audit(d);
    }
  },60000);
  it('retains the declared profile through bounded fallback and rejects forged profile geometry',()=>{
    for(const profile of ['mine','cave'] as const){
      const d=generateProceduralDungeon(42,{profile,maxAttempts:0});
      expect(d.source).toBe('fallback');expect(d.profile).toBe(profile);audit(d);
      expect(generateProceduralDungeon(42,{profile,maxAttempts:0})).toEqual(d);
      expect(validateProceduralDungeon({...d,profile:'crypt'}).valid).toBe(false);
      expect(validateProceduralDungeon({...d,profile:profile==='mine'?'cave':'mine'}).valid).toBe(false);
      expect(validateProceduralDungeon({...d,profile:'invalid'}).valid).toBe(false);
      const bad={...d,doors:d.doors.map((door,i)=>i===0?{...door,passage:{...door.passage,width:door.passage.width+40}}:door)};
      expect(validateProceduralDungeon(bad).valid).toBe(false);
    }
    expect(()=>generateProceduralDungeon(42,{profile:'invalid' as 'mine'})).toThrow(RangeError);
  },30000);
});
