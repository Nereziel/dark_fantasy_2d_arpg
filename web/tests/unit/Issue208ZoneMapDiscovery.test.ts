// MIT — #208 WG1c: region-local discovery and viewport contracts.
import { describe, expect, it } from 'vitest';
import { buildWilderness } from '../../src/game/world/wildernessRuntime';
import { createZoneMapDiscovery, createMapDiscovery, validateMapDiscovery,
  type MapResult, type MapWorldInput } from '../../src/game/world/mapDiscovery';
import { CAMP } from '../../src/game/world/generator';

const bounds={width:6600,height:4200};
const camp={x:400,y:400};
const far={x:6500,y:4100};
const map=createZoneMapDiscovery(bounds,{camp,generatorVersion:2});
const poi={...buildWilderness(42).features.find(f=>!f.mandatory)!,position:far};
const world:MapWorldInput={seed:42,worldInstanceId:'region-test',features:[poi],
  waypoints:[{id:'town.far',position:far,presentationKey:'map.waypoint'}]};
function unwrap<T>(result:MapResult<T>):T{
  if(!result.ok)throw Error(result.error);
  return result.value;
}
describe('#208 region map discovery',()=>{
  it('projects the complete enlarged fog grid with clipped last cells and no hidden POI',()=>{
    const state=unwrap(map.createMapDiscovery(world,camp,80));
    expect(state).toMatchObject(bounds);
    const projection=unwrap(map.projectMap(state,world,camp,[{id:'search',status:'active',featureId:poi.id}]));
    expect(projection.cells).toHaveLength(4399);
    expect(projection.cells.at(-1)).toMatchObject({id:'fog/82/52',x:6560,y:4160,width:40,height:40,visibility:'unexplored'});
    expect(projection.markers.some(m=>m.id===poi.id)).toBe(false);
    expect(projection.markers.find(m=>m.id==='town.camp')?.position).toEqual(camp);
    expect(projection.hints).toEqual([{id:'search',status:'active'}]);
    expect(validateMapDiscovery(state)).toBe(false);
  });
  it('reveals only real observations near the far edge, not a teleport corridor',()=>{
    const initial=unwrap(map.createMapDiscovery(world,camp,0));
    expect(map.revealTravelSegment(initial,camp,far,80,world)).toEqual({ok:false,error:'invalidSegment'});
    const state=unwrap(map.revealAtPosition(initial,far,80,world));
    expect(state.revealedCells).toContain('fog/81/51');
    expect(state.revealedCells).not.toContain('fog/40/25');
    expect(state.discoveredLandmarkIds).toContain(poi.id);
    expect(state.discoveredWaypointIds).toContain('town.far');
    const activated=unwrap(map.activateMapWaypoint(state,'town.far',world));
    expect(activated.activatedWaypointIds).toEqual(['town.far']);
    const projected=unwrap(map.projectMap(activated,world,far,[],{mode:'minimap'}));
    expect(projected.viewport).toEqual({x:6000,y:3800,width:600,height:400});
    expect(projected.cells.length).toBeLessThan(60);
    expect(projected.markers.find(m=>m.id==='town.far')?.activated).toBe(true);
    expect(map.revealAtPosition(state,{x:6600,y:4100},0,world)).toEqual({ok:false,error:'invalidPosition'});
  });
  it('rejects foreign geometry, version, session, and forged far cell IDs',()=>{
    const state=unwrap(map.createMapDiscovery(world,far,0));
    const clone=JSON.parse(JSON.stringify(state));
    expect(unwrap(map.restoreMapDiscovery(clone,world))).toEqual(state);
    expect(map.restoreMapDiscovery(clone,{...world,worldInstanceId:'other'})).toEqual({ok:false,error:'worldMismatch'});
    const other=createZoneMapDiscovery(bounds,{camp,generatorVersion:3});
    expect(other.restoreMapDiscovery(clone,world)).toEqual({ok:false,error:'worldMismatch'});
    const wider=createZoneMapDiscovery({width:6800,height:4200},{camp,generatorVersion:2});
    expect(wider.validateMapDiscovery(clone)).toBe(false);
    expect(map.validateMapDiscovery({...clone,revealedCells:['fog/83/52']})).toBe(false);
    expect(map.validateMapDiscovery({...clone,revealedCells:['fog/82/53']})).toBe(false);
  });
  it('supports small independent dungeon viewports without revealing a phantom town',()=>{
    const dungeon=createZoneMapDiscovery({width:400,height:300});
    const local:MapWorldInput={seed:42,worldInstanceId:'dungeon-test',features:[]};
    const state=unwrap(dungeon.createMapDiscovery(local,{x:380,y:280},0));
    const projected=unwrap(dungeon.projectMap(state,local,{x:380,y:280},[],{mode:'minimap'}));
    expect(projected.viewport).toEqual({x:0,y:0,width:400,height:300});
    expect(projected.cells).toHaveLength(20);
    expect(projected.markers.map(m=>m.id)).toEqual(['player']);
    expect(projected.cells.at(-1)).toMatchObject({width:80,height:60});
  });
  it('preserves legacy discovery identity and validates configuration',()=>{
    const legacy=createZoneMapDiscovery({width:2200,height:1400},{camp:CAMP});
    const input:MapWorldInput={seed:42,worldInstanceId:'legacy-test',features:[]};
    expect(legacy.createMapDiscovery(input,CAMP,80)).toEqual(createMapDiscovery(input,CAMP,80));
    expect(()=>createZoneMapDiscovery({width:0,height:4200})).toThrow(RangeError);
    expect(()=>createZoneMapDiscovery(bounds,{camp:{x:6600,y:0}})).toThrow(RangeError);
    expect(()=>createZoneMapDiscovery(bounds,{generatorVersion:0})).toThrow(RangeError);
    const mutable={width:6600,height:4200};
    const scoped=createZoneMapDiscovery(mutable);mutable.width=100;
    expect(scoped.bounds).toEqual(bounds);
  });
});
