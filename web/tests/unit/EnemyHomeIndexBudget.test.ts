// GPL-3.0-only — #399 P4b2a. Session index avoids repeated roster traversal.
import {describe,expect,it,vi} from 'vitest';
import {resolveEnemyHome} from '../../src/game/enemies/enemyHome';
import type {EnemyType} from '../../src/game/enemies/enemies';
import type {PopulationRoster} from '../../src/game/world/populationLifecycle';
import type {WorldEventPlan} from '../../src/game/world/worldEvents';

const member={id:'fixed-wolf',type:'wolf' as const,spawn:{x:120,y:220}};
const group={id:'pack',members:[{id:'fixed-skeleton',type:'skeleton' as const,spawn:{x:100,y:200}},member]};
const actor={id:member.id,type:member.type,x:500,y:600};
const unit={actor};
const event:WorldEventPlan={id:'wild.event.1',kind:'banditAmbush',region:'ashenRoad',
  position:{x:300,y:400},triggerRadius:92,enemySpawns:[{id:'event-wolf',type:'wolf',position:{x:305,y:405}}]};
function fixture(){
  const groups=vi.fn(()=>[group]);
  const population:PopulationRoster={seed:123,get groups(){return groups();}};
  // The coordinator owns this index for the lifetime of an immutable roster.
  const populationHomeIndex=new Map(group.members.map((m,i)=>[m.id,{
    type:m.type as EnemyType,origin:{...m.spawn},patrolSlot:i
  }]));
  const context={wave:1,positions:[{x:10,y:20},{x:30,y:40},{x:50,y:60}],
    events:[event],population,populationHomeIndex};
  return {groups,population,context};
}
describe('P4b2a indexed population homes',()=>{
  it('resolves a known immutable member without traversing the roster',()=>{
    const f=fixture();
    expect(resolveEnemyHome(unit,f.context)).toEqual({origin:{x:120,y:220},patrolSlot:1});
    expect(f.groups.mock.calls.length,'indexed home must not read roster groups').toBe(0);
  });
  it('keeps returned origin points detached from the immutable home',()=>{
    const f=fixture();const first=resolveEnemyHome(unit,f.context)!;
    first.origin.x=-1;
    expect(resolveEnemyHome(unit,f.context)).toEqual({origin:{x:120,y:220},patrolSlot:1});
  });
  it('preserves type mismatch and falls back only for identities absent from the population',()=>{
    const f=fixture();
    const collision={...event,enemySpawns:[{id:member.id,type:'skeleton' as const,position:{x:1,y:2}}]};
    expect(resolveEnemyHome({actor:{...actor,type:'skeleton'}},{...f.context,events:[collision]})).toBeUndefined();
    expect(resolveEnemyHome({actor:{...actor,id:'event-wolf'}},f.context)).toEqual({origin:{x:305,y:405},patrolSlot:0});
    const summon={actor:{...actor,id:'summon-0-1'},summoned:true};
    expect(resolveEnemyHome(summon,f.context)).toEqual({origin:{x:500,y:600},patrolSlot:1});
    summon.actor.x=501;
    expect(resolveEnemyHome(summon,f.context)).toEqual({origin:{x:501,y:600},patrolSlot:1});
    expect(resolveEnemyHome({actor:{...actor,id:'wolf-5'}},f.context)).toEqual({origin:{x:30,y:65},patrolSlot:1});
    expect(resolveEnemyHome({actor:{...actor,id:'wolf-5'}},{...f.context,crypt:true})).toEqual({origin:{x:30,y:40},patrolSlot:1});
    expect(resolveEnemyHome({actor:{...actor,id:'missing'}},f.context)).toBeUndefined();
  });
});
