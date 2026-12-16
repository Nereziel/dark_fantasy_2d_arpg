// MIT — #399 P4b2b: session-owned immutable roster and activation projections.
import {describe,expect,it,vi} from 'vitest';
import {GameSimulation} from '../../src/game/core/GameSimulation';
import type {EnemyUnit} from '../../src/game/enemies/enemies';
import type {ActIWildernessSession} from '../../src/game/world/actIWildernessSession';
import {WildernessPopulationSession,type PopulationRoster} from '../../src/game/world/populationLifecycle';

const roster:PopulationRoster={seed:42,groups:[
  {id:'a',members:[{id:'a1',type:'wolf',spawn:{x:200,y:200}},{id:'a2',type:'wolf',spawn:{x:240,y:200}}]},
  {id:'b',members:[{id:'b1',type:'skeleton',spawn:{x:1800,y:900}},{id:'b2',type:'skeleton',spawn:{x:1840,y:900}}]}
]};
const far={player:{x:-10000,y:-10000},visible:{minX:-10020,maxX:-9980,minY:-10020,maxY:-9980}};
describe('P4b2b population activation allocation budget',()=>{
  it('returns detached lists without traversing the groups after a refresh',()=>{
    const session=new WildernessPopulationSession(roster,1);
    const groups=(session as unknown as {groups:unknown[]}).groups;
    session.refresh({...far,pinnedMemberIds:['b1','a1']});
    const filter=vi.spyOn(groups,'filter'),flatMap=vi.spyOn(groups,'flatMap');
    try{
      const first=session.activeUnits(),all=session.allUnits();
      expect(first.map(u=>u.actor.id)).toEqual(['a1','a2','b1','b2']);
      expect(all).toEqual(first);
      expect(all[0]).toBe(first[0]);
      first.pop();all.reverse();
      expect(session.activeUnits().map(u=>u.actor.id)).toEqual(['a1','a2','b1','b2']);
      expect(session.allUnits().map(u=>u.actor.id)).toEqual(['a1','a2','b1','b2']);
      expect(filter).not.toHaveBeenCalled();expect(flatMap).not.toHaveBeenCalled();
    }finally{filter.mockRestore();flatMap.mockRestore();}
  });
  it('rebuilds the active projection on refresh and restore, without changing actor identity',()=>{
    const session=new WildernessPopulationSession(roster,1);
    const unit=session.allUnits()[0]!;
    session.refresh({...far,pinnedMemberIds:['a1']});
    expect(session.activeUnits()[0]).toBe(unit);
    expect(()=>session.refresh({...far,visible:{...far.visible,minX:NaN}})).toThrow();
    expect(session.activeUnits()[0]).toBe(unit);
    const snapshot=session.snapshot();
    expect(session.restore(snapshot,[])).toBe(true);
    expect(session.activeUnits()).toEqual([]);
    session.refresh({...far,pinnedMemberIds:['a1']});
    expect(session.activeUnits()[0]).toBe(unit);
    session.refresh(far);
    expect(session.activeUnits()).toEqual([]);
  });
  it('uses the existing canonical membership index when adding non-roster actors',()=>{
    const game=new GameSimulation(42);
    expect(game.startFinitePopulation('activation-budget')).toBe(true);
    const runtime=game as unknown as {finiteWilderness:ActIWildernessSession;units:EnemyUnit[];activeCombatUnits():EnemyUnit[]};
    const session=runtime.finiteWilderness;
    const canonical=session.population.allUnits();
    const extra=structuredClone(canonical[0]!);
    extra.actor.id='budget-extra';
    runtime.units.push(extra);
    const spy=vi.spyOn(session.population,'allUnits');
    try{
      const units=runtime.activeCombatUnits();
      expect(units).toEqual([...session.population.activeUnits(),...runtime.units.filter(u=>!canonical.some(c=>c.actor.id===u.actor.id))]);
      expect(units.at(-1)).toBe(extra);
      expect(spy).not.toHaveBeenCalled();
    }finally{spy.mockRestore();runtime.units.pop();}
  });
});
