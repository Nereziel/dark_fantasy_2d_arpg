// GPL-3.0-only — #207 finite territorial combat, distinct from viewport activation.
import {describe,it,expect} from 'vitest';
import {createPopulationCombatIndex,canEngagePopulationTarget} from '../../src/game/world/populationCombat';
import {GameSimulation} from '../../src/game/core/GameSimulation';
import {ActIWildernessSession} from '../../src/game/world/actIWildernessSession';
import {buildWilderness} from '../../src/game/world/wildernessRuntime';
import type {EnemyUnit} from '../../src/game/enemies/enemies';

describe('finite territorial encounters',()=>{
  it('protects the two closest ordinary groups, scopes support and preserves hunt identity',()=>{
    const world=buildWilderness(42),session=new ActIWildernessSession(world,1,'territory');
    const index=createPopulationCombatIndex(session.ordinary,session.hunt,world.layout.camp);
    const groups=[...session.ordinary.groups].sort((a,b)=>
      Math.hypot(a.anchor.x-world.layout.camp.x,a.anchor.y-world.layout.camp.y)
      -Math.hypot(b.anchor.x-world.layout.camp.x,b.anchor.y-world.layout.camp.y)||a.id.localeCompare(b.id));
    for(const [i,group] of groups.entries()){
      const policy=index.get(group.members[0]!.id)!;
      expect(policy.starter).toBe(i<2);
      expect(policy.engageRadius).toBeLessThan(policy.leashRadius);
      expect(group.members.every(m=>index.get(m.id)===policy)).toBe(true);
    }
    expect(index.get(session.hunt.members[0]!.id)?.starter).toBe(false);
    expect(index.get('summon-0-0')).toBeUndefined();
  });
  it('does not aggro healthy actors outside territory but allows a wounded actor to defend its home',()=>{
    const world=buildWilderness(42),session=new ActIWildernessSession(world,1,'territory');
    const index=createPopulationCombatIndex(session.ordinary,session.hunt,world.layout.camp);
    const actor=session.population.allUnits()[0]!.actor,policy=index.get(actor.id)!;
    const inside={...policy.anchor},outside={x:policy.anchor.x+policy.engageRadius+1,y:policy.anchor.y};
    const beyond={x:policy.anchor.x+policy.leashRadius+1,y:policy.anchor.y};
    expect(canEngagePopulationTarget(policy,actor,inside)).toBe(true);
    expect(canEngagePopulationTarget(policy,actor,outside)).toBe(false);
    actor.health--;
    expect(canEngagePopulationTarget(policy,actor,outside)).toBe(true);
    expect(canEngagePopulationTarget(policy,actor,beyond)).toBe(false);
    expect(canEngagePopulationTarget(policy,{...actor,x:beyond.x,y:beyond.y},inside)).toBe(false);
  });
  it('keeps a full-health distant group from starting a special attack despite a nearby player',()=>{
    const sim=new GameSimulation(42);
    expect(sim.startFinitePopulation('territory-runtime')).toBe(true);
    const runtime=sim as unknown as {units:EnemyUnit[];player:{x:number;y:number};updateMonsterTactics(u:EnemyUnit,dt:number):void};
    const world=buildWilderness(42),session=new ActIWildernessSession(world,1,'territory-runtime');
    const index=createPopulationCombatIndex(session.ordinary,session.hunt,world.layout.camp);
    const group=session.ordinary.groups.find(g=>g.anchor.x>1000&&g.anchor.x<1800)!;
    const u=runtime.units.find(u=>u.actor.id===group.members[0]!.id)!;
    const p=index.get(u.actor.id)!;
    // A chasing actor at the territory edge must not recruit its healthy
    // group to follow a hero outside the group's engagement radius.
    u.actor.x=p.anchor.x+p.engageRadius+5;u.actor.y=p.anchor.y;
    runtime.player.x=u.actor.x+5;runtime.player.y=u.actor.y;
    u.cooldown=0;
    runtime.updateMonsterTactics(u,0.05);
    expect(u.intent).toBeNull();
    expect(u.actor.health).toBe(u.actor.maxHealth);
  });
});
