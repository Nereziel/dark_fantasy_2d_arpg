// GPL-3.0-only — #207 B/D: camera-driven residency without actor mutation.
import {describe,it,expect} from 'vitest';
import {populationCameraContext,actorResident} from '../../src/game/phaser/isometricPopulationViewport';
import {GameSimulation} from '../../src/game/core/GameSimulation';
import type {EnemyUnit} from '../../src/game/enemies/enemies';
describe('isometric population viewport',()=>{
  it('inverse-projects all corners including zoom-sized view and preserves follow extents',()=>{
    const c=populationCameraContext({x:100,y:200,width:800,height:400},{x:0,y:0});
    expect(c.visible).toEqual({minX:250,minY:-250,maxX:1050,maxY:550});
    expect(c.halfX).toBe(400);expect(c.halfY).toBe(400);
    expect(()=>populationCameraContext({x:0,y:0,width:0,height:1},{x:0,y:0})).toThrow();
  });
  it('prefetches before visible and retains sprites in a larger band',()=>{
    const view={x:0,y:0,width:100,height:100};
    expect(actorResident({x:190,y:50},view,false)).toBe(true);
    expect(actorResident({x:270,y:50},view,false)).toBe(false);
    expect(actorResident({x:270,y:50},view,true)).toBe(true);
    expect(actorResident({x:400,y:50},view,true)).toBe(false);
  });
  it('activates an offscreen group covered by the real camera and retains the authoritative roster',()=>{
    const sim=new GameSimulation(42);
    expect(sim.startFinitePopulation('camera')).toBe(true);
    const runtime=sim as unknown as {activeCombatUnits():EnemyUnit[]};
    const before=sim.snapshot();
    sim.setPopulationCamera({visible:{minX:0,minY:0,maxX:2200,maxY:1400},halfX:1100,halfY:700});
    expect(runtime.activeCombatUnits().length).toBe(before.enemies.length);
    sim.setPopulationCamera({visible:{minX:before.player.x-20,minY:before.player.y-20,maxX:before.player.x+20,maxY:before.player.y+20},halfX:20,halfY:20});
    expect(runtime.activeCombatUnits().length).toBeLessThan(before.enemies.length);
    expect(sim.snapshot().enemies).toEqual(before.enemies);
    const presentation=sim.snapshot(false);
    expect(presentation.enemies).toEqual(before.enemies);
    expect(presentation.wildernessPopulation).toBeUndefined();
    expect(presentation.dungeonPopulation).toBeUndefined();
    expect(sim.snapshot()).toEqual(before);
  });
});
