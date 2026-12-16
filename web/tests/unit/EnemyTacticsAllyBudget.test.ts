// MIT — P4b2c: preserve support behavior while removing unused ally geometry.
import {afterEach,describe,expect,it,vi} from 'vitest';
import {GameSimulation} from '../../src/game/core/GameSimulation';
import {createPack,enemyArchetype,type EnemyUnit} from '../../src/game/enemies/enemies';
import type {Point} from '../../src/game/core/types';
import type {createZoneNavigation} from '../../src/game/world/navigation';
type Probe={player:Point;world:{encounterPositions:readonly Point[]};units:EnemyUnit[];wave:number;
  readonly areaNavigation:ReturnType<typeof createZoneNavigation>;
  inSettlementSafety():boolean;updateMonsterTactics(unit:EnemyUnit,dt:number):void;
  follow(actor:Point,target:Point,speed:number,dt:number,stop?:number):void;};
function fixture(wave:number,slot:number){
  const game=new GameSimulation(123) as unknown as Probe;
  const pack=createPack(wave,1,game.world.encounterPositions);
  const unit=pack[slot]!,ally=pack[(slot+1)%pack.length]!;
  game.units=[unit,ally];game.wave=wave;
  const home={x:unit.actor.x,y:unit.actor.y};
  Object.assign(ally.actor,{x:home.x+20,y:home.y+20,health:1});
  Object.assign(game.player,{x:home.x+120,y:home.y});
  const findPath=vi.fn((_from:Point,goal:Point)=>[{x:goal.x,y:goal.y}]);
  const hasLineOfSight=vi.fn((_from:Point,_to:Point)=>true);
  vi.spyOn(game,'areaNavigation','get').mockReturnValue({...game.areaNavigation,findPath,hasLineOfSight,canOccupy:()=>true});
  vi.spyOn(game,'inSettlementSafety').mockReturnValue(false);
  vi.spyOn(game,'follow').mockImplementation(()=>{});
  return {game,unit,ally,findPath,hasLineOfSight,run:()=>game.updateMonsterTactics(unit,1/60)};
}
afterEach(()=>vi.restoreAllMocks());
describe('P4b2c demand-driven ally geometry',()=>{
  it.each([[0,0],[0,2],[2,0],[3,1]])('skips ally queries for non-support wave %i slot %i',(wave,slot)=>{
    const f=fixture(wave,slot);
    expect(['healer','support']).not.toContain(enemyArchetype(f.unit.actor.type));
    f.unit.cooldown=1;f.run();
    expect(f.findPath.mock.calls.some(([,to])=>to===f.ally.actor)).toBe(false);
    expect(f.hasLineOfSight.mock.calls.some(([,to])=>to===f.ally.actor)).toBe(false);
  });
  it('still finds and heals a reachable wounded ally when the healer is ready',()=>{
    const f=fixture(5,2);
    expect(enemyArchetype(f.unit.actor.type)).toBe('healer');
    f.unit.cooldown=0;f.run();
    expect(f.findPath.mock.calls.some(([,to])=>to===f.ally.actor)).toBe(true);
    expect(f.ally.actor.health).toBeGreaterThan(1);
  });
  it('does not query allies while the healer ability is on cooldown',()=>{
    const f=fixture(5,2);f.unit.cooldown=1;f.run();
    expect(f.findPath.mock.calls.some(([,to])=>to===f.ally.actor)).toBe(false);
    expect(f.ally.actor.health).toBe(1);
  });
});
