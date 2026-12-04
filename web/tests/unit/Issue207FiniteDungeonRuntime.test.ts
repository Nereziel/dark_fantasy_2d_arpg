// GPL-3.0-only — #207 C2: actual dungeon lifecycle in finite mode.
import {describe,it,expect,vi} from 'vitest';
import {GameSimulation} from '../../src/game/core/GameSimulation';
import {planOptionalDungeonEntry,type OptionalDungeonVisit} from '../../src/game/world/optionalDungeonVisit';
import {buildActIDungeonInteriorCandidate,planActIDungeonEntrances} from '../../src/game/world/actIDungeonEntrances';
import {buildWilderness} from '../../src/game/world/wildernessRuntime';
import type {EnemyUnit} from '../../src/game/enemies/enemies';

vi.mock('../../src/game/world/wildernessRuntime',async original=>{
  const runtime=await original<typeof import('../../src/game/world/wildernessRuntime')>();
  const {buildActIDungeonInteriorCandidate}=await import('../../src/game/world/actIDungeonEntrances');
  return {...runtime,buildWilderness(seed:number){
    const world=runtime.buildWilderness(seed);
    return seed===55
      ? {...world,dungeonInteriors:{mine:buildActIDungeonInteriorCandidate(seed,'mine')}}
      : world;
  }};
});
const world=buildWilderness(42);
function fixture(){
  const sim=new GameSimulation(42);
  expect(sim.startFinitePopulation('dungeons')).toBe(true);
  const runtime=sim as unknown as {units:EnemyUnit[];changeZone(visit?:OptionalDungeonVisit):void;
    defeatEnemy(u:EnemyUnit):void;hitPlayer(n:number):void};
  return {sim,runtime};
}
describe('#207 finite dungeon runtime',()=>{
  it('uses the installed mine profile for entry, presentation, enemies, and restore',()=>{
    const seed=55,world=buildWilderness(seed),sim=new GameSimulation(seed);
    const interior=buildActIDungeonInteriorCandidate(seed,'mine');
    const entrance=planActIDungeonEntrances(world).find(e=>e.id==='mine')!;
    const visit=planOptionalDungeonEntry(world,'mine',{...entrance.position,alive:true})!;
    expect(visit.interior.profile).toBe('mine');
    expect(sim.startFinitePopulation('profiled-mine')).toBe(true);
    const runtime=sim as unknown as {changeZone(visit:OptionalDungeonVisit):void};
    runtime.changeZone(visit);
    const view=sim.dungeonPresentation();
    expect(view?.interior).toEqual(interior);
    expect(view?.layout.obstacles).toEqual(interior.obstacles);
    expect(sim.snapshot().enemies[0]?.actor).toMatchObject(interior.encounterSpawns.find(s=>s.kind==='combat')!.position);
    const active=sim.snapshot();
    expect(sim.restore(active)).toBe(true);
    expect(sim.dungeonPresentation()?.interior.profile).toBe('mine');
    expect(sim.snapshot()).toEqual(active);
  });
  it('preallocates all six crypt units and retains wounds and deaths on reentry',()=>{
    const {sim,runtime}=fixture();
    runtime.changeZone();
    expect(runtime.units).toHaveLength(6);
    expect(runtime.units.some(u=>u.actor.id==='crypt_lord-4')).toBe(true);
    const [dead,hurt]=runtime.units;
    runtime.defeatEnemy(dead!);hurt!.actor.health-=5;hurt!.cooldown=2;
    const before=sim.snapshot().enemies;
    runtime.changeZone();
    runtime.changeZone();
    expect(sim.snapshot().enemies).toEqual(before);
    expect(runtime.units[0]).toBe(dead);
    expect(runtime.units[1]).toBe(hurt);
  });
  it('preserves an optional dungeon independently through death, snapshot restore and reentry',()=>{
    const {sim,runtime}=fixture();
    const e=planActIDungeonEntrances(world).find(e=>e.id==='mine')!;
    const visit=planOptionalDungeonEntry(world,'mine',{...e.position,alive:true})!;
    runtime.changeZone(visit);
    const [dead,hurt]=runtime.units;
    runtime.defeatEnemy(dead!);hurt!.actor.health-=5;hurt!.cooldown=2;
    const before=sim.snapshot().enemies;
    runtime.hitPlayer(1000000);sim.command({type:'respawn'});
    expect(sim.snapshot().zone).toBe('wilderness');
    const saved=sim.snapshot();
    const forged=structuredClone(saved);
    forged.dungeonPopulation!.mine.enemies[0]!.actor.id='foreign-guard';
    expect(sim.restore(forged)).toBe(false);
    expect(sim.snapshot()).toEqual(saved);
    expect(sim.restore(saved)).toBe(true);
    runtime.changeZone(visit);
    expect(sim.snapshot().enemies).toEqual(before);
    const active=sim.snapshot();
    const conflicting=structuredClone(active);
    conflicting.enemies[1]!.actor.health-=1;
    expect(sim.restore(conflicting)).toBe(false);
    expect(sim.snapshot()).toEqual(active);
    expect(sim.restore(active)).toBe(true);
  });
  it('clears once without a second wave or additional clear reward',()=>{
    const {sim,runtime}=fixture();
    runtime.changeZone();
    const ids=runtime.units.map(u=>u.actor.id);
    for(const u of [...runtime.units])runtime.defeatEnemy(u);
    sim.advance(100);
    expect(sim.snapshot().dungeonCleared).toBe(true);
    expect(sim.snapshot().enemies.map(u=>u.actor.id)).toEqual(ids);
    const gold=sim.snapshot().gold;
    runtime.changeZone();runtime.changeZone();
    for(let i=0;i<60;i++)sim.advance(100);
    expect(sim.snapshot().dungeonCleared).toBe(true);
    expect(sim.snapshot().enemies.every(u=>!u.actor.alive)).toBe(true);
    expect(sim.snapshot().gold).toBe(gold);
  });
});
