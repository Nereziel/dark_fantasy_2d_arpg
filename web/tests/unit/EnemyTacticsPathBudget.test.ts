// MIT — P4b1: actual tactical coordinator must not resolve unused A* routes.
import {afterEach,describe,expect,it,vi} from 'vitest';
import {GameSimulation} from '../../src/game/core/GameSimulation';
import type {Point} from '../../src/game/core/types';
import {createPack,type EnemyUnit} from '../../src/game/enemies/enemies';
import type {createZoneNavigation,Obstacle} from '../../src/game/world/navigation';

type Probe={
  player:Point;
  world:{encounterPositions:readonly Point[]};
  units:EnemyUnit[];
  wave:number;
  readonly areaNavigation:ReturnType<typeof createZoneNavigation>;
  inSettlementSafety():boolean;
  updateMonsterTactics(unit:EnemyUnit,dt:number):void;
  follow(actor:Point,target:Point,speed:number,dt:number,stop?:number):void;
};
function fixture(){
  const game=new GameSimulation(123) as unknown as Probe;
  const unit=createPack(0,1,game.world.encounterPositions)[1]!;
  expect(unit.actor.type).toBe('skeleton');
  unit.cooldown=1;
  game.units=[unit];game.wave=0;
  const home={x:unit.actor.x,y:unit.actor.y};
  const findPath=vi.fn((_from:Point,goal:Point,_radius?:number,_obstacles?:readonly Obstacle[]):Point[]=>[{x:goal.x,y:goal.y}]);
  const navigation=game.areaNavigation;
  vi.spyOn(game,'areaNavigation','get').mockReturnValue({...navigation,findPath,hasLineOfSight:()=>true,canOccupy:()=>true});
  vi.spyOn(game,'inSettlementSafety').mockReturnValue(false);
  const follow=vi.spyOn(game,'follow').mockImplementation(()=>{});
  const playerAt=(dx:number)=>{game.player.x=home.x+dx;game.player.y=home.y;};
  return {game,unit,home,findPath,follow,playerAt,run:()=>game.updateMonsterTactics(unit,1/60)};
}
afterEach(()=>vi.restoreAllMocks());
describe('#399 P4b1 demand-driven tactical path budget',()=>{
  it('does not resolve either route for a settled enemy outside aggro',()=>{
    const f=fixture();f.playerAt(1200);f.run();
    expect(f.follow).not.toHaveBeenCalled();
    expect(f.findPath.mock.calls.length,'settled enemy must not search unused routes').toBe(0);
  });
  it('reuses the exact player route for a chase without querying home',()=>{
    const f=fixture();f.playerAt(150);
    const first={x:f.home.x+20,y:f.home.y+12};
    f.findPath.mockImplementation((_from,goal)=>[{...first},{x:goal.x,y:goal.y}]);
    f.run();
    expect(f.follow).toHaveBeenCalledTimes(1);
    expect(f.follow.mock.calls[0]![1]).toEqual(first);
    expect(f.findPath.mock.calls.length,'chase should resolve the target route once').toBe(1);
    expect(f.findPath.mock.calls[0]![1]).toMatchObject({x:f.home.x+150,y:f.home.y});
  });
  it('returns home using only the home route after losing aggro',()=>{
    const f=fixture();f.playerAt(1200);f.unit.actor.x+=20;f.run();
    expect(f.follow).toHaveBeenCalledTimes(1);
    expect(f.follow.mock.calls[0]![1]).toEqual(f.home);
    expect(f.findPath.mock.calls.length,'return should resolve the home route once').toBe(1);
    expect(f.findPath.mock.calls[0]![1]).toEqual(f.home);
  });
  it('preserves blocked-target idle and never checks an unused home route',()=>{
    const f=fixture();f.playerAt(150);
    f.findPath.mockImplementation((_from,goal)=>goal.x===f.game.player.x&&goal.y===f.game.player.y?[]:[{x:goal.x,y:goal.y}]);
    f.run();
    expect(f.follow).not.toHaveBeenCalled();
    expect(f.unit.intent).toBeNull();
    expect(f.findPath.mock.calls.length,'blocked target should resolve only the target route').toBe(1);
  });
});
