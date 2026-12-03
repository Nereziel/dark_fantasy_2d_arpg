// Issue #121 — discovered-only terrain projection and map camera controls.
// GPL-3.0-only.
import { describe, expect, it } from 'vitest';
import { CAMP } from '../../src/game/world/generator';
import { buildWilderness } from '../../src/game/world/wildernessRuntime';
import {
  createMapDiscovery, projectMap, projectVisibleTerrain, revealAtPosition,
  type MapFogCell, type MapResult
} from '../../src/game/world/mapDiscovery';

function value<T>(r: MapResult<T>): T {
  if (!r.ok) throw new Error(r.error);
  return r.value;
}
const world = buildWilderness(42);
const input = {
  seed: 42, worldInstanceId: 'world-42-hero',
  features: world.features
};

describe('Issue #121 — terrain visibility, stable fog and camera projection', () => {
  it('does not serialize unknown terrain types or distant road segments', () => {
    const unseen = value(createMapDiscovery(input));
    const map = projectVisibleTerrain(
      value(projectMap(unseen, input, CAMP)), world.terrain
    );
    expect(map.roads).toHaveLength(0);
    expect(map.cells.every(c => c.terrainId === undefined)).toBe(true);
    expect(JSON.stringify(map)).not.toContain('dirt_road');
    expect(map.markers.some(m => m.kind === 'optionalPoi')).toBe(false);
  });
  it('reveals exact terrain tiles and only clipped roads inside discovered cells', () => {
    const discovered = value(createMapDiscovery(input, CAMP, 160));
    const base = value(projectMap(discovered, input, CAMP));
    const map = projectVisibleTerrain(base, world.terrain);
    expect(map.cells.some(c => c.visibility === 'discovered' && c.terrainId)).toBe(true);
    expect(map.cells.filter(c => c.visibility === 'unexplored')
      .every(c => c.terrainId === undefined)).toBe(true);
    const visible = new Map(map.cells.filter(c => c.visibility === 'discovered')
      .map(c => [c.id, c]));
    for (const road of map.roads ?? []) {
      const cell = visible.get(road.cellId);
      expect(cell).toBeDefined();
      if (!cell) continue;
      for (const point of [road.from, road.to]) {
        expect(point.x).toBeGreaterThanOrEqual(cell.x - 0.001);
        expect(point.x).toBeLessThanOrEqual(cell.x + cell.width + 0.001);
        expect(point.y).toBeGreaterThanOrEqual(cell.y - 0.001);
        expect(point.y).toBeLessThanOrEqual(cell.y + cell.height + 0.001);
      }
      expect(road.width).toBeGreaterThan(0);
    }
    // Projecting the same historical discovery is deterministic and does not
    // change any persisted revealed cell, fingerprint or world instance ID.
    expect(projectVisibleTerrain(base, world.terrain)).toEqual(map);
    expect(discovered.revealedCells).toEqual(
      value(revealAtPosition(discovered, CAMP, 160, input)).revealedCells
    );
  });
  it('shows local minimap terrain without discovering cells or hidden markers',()=>{
    const state=value(createMapDiscovery(input,CAMP,80));
    const before=JSON.stringify(state);
    const hint={id:'hidden',status:'active' as const,position:{x:CAMP.x+220,y:CAMP.y}};
    const mini=projectVisibleTerrain(value(projectMap(state,input,CAMP,[hint],{mode:'minimap',trackedQuestId:'hidden'})),world.terrain);
    expect(mini.viewport.width).toBe(600);
    expect(mini.viewport.height).toBe(400);
    expect(mini.cells.every(c=>c.terrainId!==undefined)).toBe(true);
    expect(mini.cells.some(c=>c.visibility==='unexplored')).toBe(true);
    expect(mini.navigationTarget).toBeUndefined();
    expect(mini.markers.some(m=>m.kind==='quest')).toBe(false);
    expect(mini.roads?.every(r=>mini.cells.some(c=>c.id===r.cellId))).toBe(true);
    expect(JSON.stringify(state)).toBe(before);
    const full=projectVisibleTerrain(value(projectMap(state,input,CAMP)),world.terrain);
    expect(full.cells.filter(c=>c.visibility==='unexplored').every(c=>c.terrainId===undefined)).toBe(true);
  });
  it('zoom/pan is bounded, follows requested map center and cannot reveal POIs', () => {
    const discovered = value(createMapDiscovery(input, CAMP, 160));
    const center = { x: 800, y: 760 };
    const map = value(projectMap(discovered, input, CAMP, [], {
      mode: 'world', zoom: 2, center
    }));
    expect(map.viewport).toEqual({
      x: 250, y: 410, width: 1100, height: 700
    });
    expect(map.markers.some(m => m.kind === 'optionalPoi')).toBe(false);
    const edge = value(projectMap(discovered, input, CAMP, [], {
      zoom: 4, center: { x: 2199, y: 1399 }
    }));
    expect(edge.viewport.x + edge.viewport.width).toBe(2200);
    expect(edge.viewport.y + edge.viewport.height).toBe(1400);
    expect(projectMap(discovered, input, CAMP, [], {
      zoom: 2, center: { x: Infinity, y: 0 }
    })).toMatchObject({ ok: false, error: 'invalidViewport' });
    expect(map.cells.filter(c => c.visibility === 'discovered').length)
      .toBeLessThan(discovered.revealedCells.length + 1);
  });
  it('clips short road segments only against nearby painted cells on a large map', () => {
    const base = value(projectMap(value(createMapDiscovery(input)), input, CAMP));
    const large = { width: 6600, height: 4200 };
    const cells: MapFogCell[] = Array.from({length: 83*53}, (_, i) => {
      const col=i%83,row=Math.floor(i/83),x=col*80,y=row*80;
      return {id:'fog/'+col+'/'+row,x,y,width:Math.min(80,large.width-x),height:Math.min(80,large.height-y),
        visibility:row===1&&col===1?'unexplored':'discovered'};
    });
    let remoteReads=0;
    cells[cells.length-1]=new Proxy(cells.at(-1)!,{
      get(target,key,receiver){
        if(key==='x')remoteReads++;
        return Reflect.get(target,key,receiver);
      }
    });
    const a={x:40,y:80},b={x:220,y:80};
    const points=Array.from({length:128},(_,i)=>i%2===0?a:b);
    const terrain={...world.terrain,tiles:[],roads:[{id:'sample',from:a,to:b,points,width:40}]};
    const result=projectVisibleTerrain({...base,areaBounds:large,viewport:{x:0,y:0,...large},cells},terrain);
    expect(result.roads?.slice(0,5).map(road=>road.cellId))
      .toEqual(['fog/0/0','fog/1/0','fog/2/0','fog/0/1','fog/2/1']);
    expect(result.roads?.some(road=>road.cellId==='fog/1/1')).toBe(false);
    expect(result.roads).toHaveLength(127*5);
    expect(remoteReads).toBeLessThan(10);
  });
});
