// GPL-3.0-only — WG8: periodic status damage is not a new elite attack.
import {describe,expect,it,vi} from 'vitest';
import {GameSimulation} from '../../src/game/core/GameSimulation';
import type {EnemyUnit} from '../../src/game/enemies/enemies';
import type {DamageType} from '../../src/game/combat/typedDamage';
import type {StatusId} from '../../src/game/status/statusDefinitions';
import {rollEliteModifiers} from '../../src/game/enemies/eliteModifiers';
import {SeededRng} from '../../src/game/data/items';

// Isolate the real coordinator from autonomous enemies and travel; no
// balance changes or synthetic replacement damage/status implementation.
type Coordinator={
  units:EnemyUnit[];
  rng:SeededRng;
  decorateElite(unit:EnemyUnit,count:number,rng:SeededRng):void;
  dealPlayerDamage(base:number,type:DamageType,sourceId:string):boolean;
  applyCanonicalStatus(recipient:'player',id:StatusId,sourceId:string,magnitude:number,duration:number):void;
  tickCanonicalStatuses(dt:number):void;
};
function fixture(modifier:'poisonAttacks'|'frostAttacks'){
  const sim=new GameSimulation(118),runtime=sim as unknown as Coordinator;
  const source=runtime.units[0]!;
  const seed=Array.from({length:4096},(_,i)=>i+1).find(n=>
    rollEliteModifiers({count:1},new SeededRng(n))?.[0]===modifier);
  expect(seed).toBeDefined();
  runtime.decorateElite(source,1,new SeededRng(seed!));
  expect(source.elite?.modifiers).toEqual([modifier]);
  // Use the canonical resolver with deterministic, non-dodged rolls.
  vi.spyOn(runtime.rng,'next').mockReturnValue(.99);
  const status=(id:string)=>sim.snapshot().statusEffects?.player.find(s=>s.id===id);
  return {sim,runtime,source,status};
}
describe('WG8 elite attack/status delivery boundary',()=>{
  for(const alive of [true,false]){
    it('poison ticks expire with their original stacks and duration (source '+(alive?'alive':'dead')+')',()=>{
      const {sim,runtime,source,status}=fixture('poisonAttacks'),id=source.actor.id;
      expect(runtime.dealPlayerDamage(12,'physical',id)).toBe(true);
      expect(status('poisoned')).toMatchObject({sourceId:id,stacks:1,remaining:4});
      // A real damaging attack can also apply the monster family poison.
      runtime.applyCanonicalStatus('player','poisoned',id,3,3);
      expect(status('poisoned')).toMatchObject({sourceId:id,stacks:2,magnitude:3,remaining:4});
      if(!alive){source.actor.alive=false;source.actor.health=0;}
      sim.drainEvents();
      runtime.tickCanonicalStatuses(1);
      expect(status('poisoned')).toMatchObject({sourceId:id,stacks:2,magnitude:3,remaining:3});
      for(let i=0;i<5;i++)runtime.tickCanonicalStatuses(1);
      expect(status('poisoned')).toBeUndefined();
      const ticks=sim.drainEvents().filter(e=>e.type==='damageResolved'&&e.sourceId===id&&e.damageType==='poison');
      expect(ticks).toHaveLength(4);
      expect(ticks.every(e=>e.type==='damageResolved'&&e.damage>0)).toBe(true);
      expect(sim.snapshot().player.alive).toBe(true);
    });
  }
  it('burning ticks do not activate frost attacks, while a new landed hit still does',()=>{
    const {runtime,source,status}=fixture('frostAttacks'),id=source.actor.id;
    runtime.applyCanonicalStatus('player','burning',id,6,2);
    runtime.tickCanonicalStatuses(1);
    expect(status('chilled')).toBeUndefined();
    expect(status('burning')?.remaining).toBe(1);
    expect(runtime.dealPlayerDamage(12,'physical',id)).toBe(true);
    expect(status('chilled')).toMatchObject({sourceId:id,remaining:2.5});
    runtime.tickCanonicalStatuses(1);
    expect(status('burning')).toBeUndefined();
    expect(status('chilled')?.remaining).toBe(1.5);
  });
  it('a fresh landed elite hit can still increase stacks and refresh poison normally',()=>{
    const {runtime,source,status}=fixture('poisonAttacks'),id=source.actor.id;
    expect(runtime.dealPlayerDamage(12,'physical',id)).toBe(true);
    runtime.tickCanonicalStatuses(2);
    expect(status('poisoned')?.remaining).toBe(2);
    expect(runtime.dealPlayerDamage(12,'physical',id)).toBe(true);
    expect(status('poisoned')).toMatchObject({sourceId:id,remaining:4,stacks:2});
  });
});
