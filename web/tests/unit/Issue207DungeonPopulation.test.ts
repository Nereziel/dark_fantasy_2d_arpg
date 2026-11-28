// GPL-3.0-only — #207 C1, all dungeon encounters exist before combat.
import {describe,it,expect} from 'vitest';
import {planDungeonPopulation,ActIDungeonPopulation} from '../../src/game/world/dungeonPopulation';
import {ACT_I_DUNGEON_IDS,dungeonInteriorSeed} from '../../src/game/world/actIDungeonEntrances';
import {ACTOR_RADIUS,canOccupy,findPath} from '../../src/game/world/navigation';
import {isOptionalDungeonBoss,optionalDungeonRewardSlot} from '../../src/game/enemies/optionalDungeonEncounters';

describe('#207 finite dungeon population',()=>{
  it.each([0,1,42,245489,411788,4775157,7808134,0xffffffff])('seed %i preplans all three complete dungeon rosters',seed=>{
    for(const id of ACT_I_DUNGEON_IDS){
      const p=planDungeonPopulation(seed,id,3);
      expect(p).toEqual(planDungeonPopulation(seed,id,3));
      expect(p.worldSeed).toBe(seed);
      expect(p.interiorSeed).toBe(dungeonInteriorSeed(seed,id));
      expect(p.dungeonId).toBe(id);
      expect(p.guards).toHaveLength(3);
      expect(p.bossGroup).toHaveLength(3);
      const all=[...p.guards,...p.bossGroup];
      expect(new Set(all.map(u=>u.actor.id)).size).toBe(6);
      expect(all.every(u=>u.actor.alive&&u.actor.health===u.actor.maxHealth&&u.actor.level===3)).toBe(true);
      for(const u of all){
        expect(canOccupy(u.actor,ACTOR_RADIUS,p.layout.obstacles)).toBe(true);
        expect(findPath(p.layout.camp,u.actor,ACTOR_RADIUS,p.layout.obstacles).length).toBeGreaterThan(0);
      }
      if(id==='crypt')expect(p.bossGroup[0]!.actor.id).toBe('crypt_lord-4');
      else{
        expect(isOptionalDungeonBoss(id,1,p.bossGroup[0]!.actor.id)).toBe(true);
        expect(new Set(all.map((u,i)=>optionalDungeonRewardSlot(id,i<3?0:1,u.actor.id))).size).toBe(6);
      }
    }
  },30000);
  it('keeps isolated stable actors for every dungeon, no creation on reentry or clear',()=>{
    const session=new ActIDungeonPopulation(42,1);
    const crypt=session.units('crypt'),mine=session.units('mine'),cave=session.units('cave');
    expect(new Set([...crypt,...mine,...cave]).size).toBe(18);
    crypt[0]!.actor.health=0;crypt[0]!.actor.alive=false;
    crypt[1]!.actor.health-=5;crypt[1]!.cooldown=2;
    const before=session.snapshot('crypt');
    expect(session.units('crypt')[0]).toBe(crypt[0]);
    expect(session.snapshot('crypt')).toEqual(before);
    expect(session.units('mine').every(u=>u.actor.alive)).toBe(true);
    expect(session.units('cave').every(u=>u.actor.alive)).toBe(true);
    expect(session.cleared('crypt')).toBe(false);
    for(const u of crypt){u.actor.health=0;u.actor.alive=false;}
    expect(session.cleared('crypt')).toBe(true);
    expect(session.units('crypt').every(u=>!u.actor.alive)).toBe(true);
    const fresh=new ActIDungeonPopulation(42,1);
    expect(fresh.units('crypt').every(u=>u.actor.alive)).toBe(true);
    before[1]!.actor.health=0;
    expect(session.units('crypt')[1]).toBe(crypt[1]);
  });
  it('rejects invalid identity or level',()=>{
    expect(()=>planDungeonPopulation(-1,'crypt',1)).toThrow(RangeError);
    expect(()=>planDungeonPopulation(42,'mine',0)).toThrow(RangeError);
    expect(()=>planDungeonPopulation(42,'unknown' as 'crypt',1)).toThrow(RangeError);
  });
});
