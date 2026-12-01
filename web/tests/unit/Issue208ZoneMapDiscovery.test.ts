// MIT — #208 WG1c: region-local discovery and viewport contracts.
import { describe, expect, it } from 'vitest';
import { buildWilderness } from '../../src/game/world/wildernessRuntime';
import { createZoneMapDiscovery, createMapDiscovery, validateMapDiscovery, panMapCenter,
  type MapResult, type MapWorldInput } from '../../src/game/world/mapDiscovery';
import { CAMP } from '../../src/game/world/generator';
import { projectDungeonMap } from '../../src/game/world/questNavigation';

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

describe('#208 WG1d2m owning-area map camera geometry',()=>{
  it('carries full immutable area bounds through cropped large-world projections without disclosing unseen landmarks',()=>{
    const state=unwrap(map.createMapDiscovery(world,camp,80));
    const before=JSON.stringify(state);
    const projections=[
      unwrap(map.projectMap(state,world,camp,[],{zoom:4,center:far})),
      unwrap(map.projectMap(state,world,camp,[],{mode:'minimap'})),
      unwrap(map.projectMap(state,world,camp,[],{viewport:{x:2400,y:1500,width:600,height:400},zoom:2}))
    ];
    expect(projections[0]!.viewport).toEqual({x:4950,y:3150,width:1650,height:1050});
    expect(projections[2]!.viewport).toEqual({x:2550,y:1600,width:300,height:200});
    for(const projection of projections){
      // A cropped viewport cannot itself identify the owning area's limits.
      expect(projection).toMatchObject({areaBounds:bounds});
      expect(Object.isFrozen(Reflect.get(projection,'areaBounds'))).toBe(true);
      expect(projection.markers.some(marker=>marker.id===poi.id||marker.id==='town.far')).toBe(false);
    }
    expect(JSON.stringify(state)).toBe(before);
  });

  it('carries local dungeon bounds through the real dungeon map adapter at both map scales',()=>{
    const dimensions={width:400,height:300};
    const dungeon=createZoneMapDiscovery(dimensions);
    const player={x:380,y:280};
    const input:MapWorldInput={seed:42,worldInstanceId:'small-interior-camera',features:[]};
    const state=unwrap(dungeon.createMapDiscovery(input,player,0));
    const full=projectDungeonMap(state,input,player,[],null,'world',{zoom:2,center:player},'cave',[],[],dungeon.projectMap);
    const mini=projectDungeonMap(state,input,player,[],null,'minimap',{},'cave',[],[],dungeon.projectMap);
    expect(full?.viewport).toEqual({x:200,y:150,width:200,height:150});
    expect(mini?.viewport).toEqual({x:0,y:0,width:400,height:300});
    for(const projection of [full,mini]){
      expect(projection).toMatchObject({area:'cave',areaBounds:dimensions});
      expect(projection?.markers.some(marker=>marker.kind==='town')).toBe(false);
    }
  });

  it('retains the legacy world camera extent without changing the saved discovery contract',()=>{
    const legacy=createZoneMapDiscovery({width:2200,height:1400},{camp:CAMP});
    const input:MapWorldInput={seed:42,worldInstanceId:'legacy-camera',features:[]};
    const state=unwrap(legacy.createMapDiscovery(input,CAMP,80));
    const projection=unwrap(legacy.projectMap(state,input,CAMP,[],{zoom:2,center:CAMP}));
    expect(projection.viewport.width).toBe(1100);
    expect(projection.viewport.height).toBe(700);
    expect(projection).toMatchObject({areaBounds:{width:2200,height:1400}});
    expect(state).not.toHaveProperty('areaBounds');
    expect(state).toEqual(createLegacyState());
    function createLegacyState(){return unwrap(createMapDiscovery(input,CAMP,80));}
  });
});

describe('#208 WG1d2m map pan limits',()=>{
  it('pans within the real large region from its displayed east and south edges',()=>{
    const state=unwrap(map.createMapDiscovery(world,camp,80));
    const before=JSON.stringify(state);
    const edge=unwrap(map.projectMap(state,world,camp,[],{zoom:4,center:far}));
    expect(panMapCenter(edge,10000,10000)).toEqual({x:5775,y:3675});
    const center=panMapCenter(edge,-130,-100)!;
    expect(center).toEqual({x:5645,y:3575});
    const inward=unwrap(map.projectMap(state,world,camp,[],{zoom:4,center}));
    expect(inward.viewport).toEqual({x:4820,y:3050,width:1650,height:1050});
    expect(panMapCenter(inward,130,100)).toEqual({x:5775,y:3675});
    expect(panMapCenter(inward,-10000,-10000)).toEqual({x:825,y:525});
    expect(inward.markers.some(marker=>marker.id===poi.id||marker.id==='town.far')).toBe(false);
    expect(JSON.stringify(state)).toBe(before);
  });

  it('clamps a small interior and responds immediately when panning back from the edge',()=>{
    const dungeon=createZoneMapDiscovery({width:400,height:300});
    const player={x:380,y:280};
    const input:MapWorldInput={seed:42,worldInstanceId:'pan-small-interior',features:[]};
    const state=unwrap(dungeon.createMapDiscovery(input,player,0));
    const edge=projectDungeonMap(state,input,player,[],null,'world',{zoom:2,center:player},'cave',[],[],dungeon.projectMap)!;
    expect(panMapCenter(edge,130,100)).toEqual({x:300,y:225});
    const center=panMapCenter(edge,-30,-40)!;
    expect(center).toEqual({x:270,y:185});
    const inward=projectDungeonMap(state,input,player,[],null,'world',{zoom:2,center},'cave',[],[],dungeon.projectMap)!;
    expect(inward.viewport).toEqual({x:170,y:110,width:200,height:150});
    expect(panMapCenter(inward,-1000,-1000)).toEqual({x:100,y:75});
    expect(inward.markers.some(marker=>marker.kind==='town')).toBe(false);
  });

  it('ignores invalid deltas and leaves the full-area viewport centered',()=>{
    const state=unwrap(map.createMapDiscovery(world,camp,0));
    const full=unwrap(map.projectMap(state,world,camp));
    expect(panMapCenter(full,1000,-1000)).toEqual({x:3300,y:2100});
    expect(panMapCenter(full,NaN,0)).toBeNull();
    expect(panMapCenter(full,0,Infinity)).toBeNull();
  });
});
