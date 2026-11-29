// MIT — #208 WG1d1: composed spatial services and real route projection.
import { describe, expect, it } from 'vitest';
import { createRegionSpatialContext, createInteriorSpatialContext } from '../../src/game/world/areaSpatialContext';
import { knownQuestRoute, projectDungeonMap } from '../../src/game/world/questNavigation';
import { CAMP } from '../../src/game/world/generator';
import { createMapDiscovery } from '../../src/game/world/mapDiscovery';
import type { MapWorldInput } from '../../src/game/world/mapDiscovery';
const input:MapWorldInput={seed:42,worldInstanceId:'test-area',features:[]};
describe('#208 area spatial composition',()=>{
  it('snapshots a single geometry for region navigation, chunking and fog',()=>{
    const dims={width:6600,height:4200};
    const region=createRegionSpatialContext(dims,{x:400,y:400},2);
    dims.width=800;
    for(const bounds of [region.bounds,region.navigation.bounds,region.chunks.bounds,region.map.bounds])
      expect(bounds).toEqual({width:6600,height:4200});
    const from={x:5000,y:4000},to={x:5200,y:4000};
    expect(region.chunks.chunkForPoint(from)).toEqual({cx:12,cy:10});
    const observed=region.map.createMapDiscovery(input,from,320);
    if(!observed.ok)throw Error(observed.error);
    expect(knownQuestRoute(from,to,[],observed.value.revealedCells,undefined,region.navigation)).toEqual([from,to]);
  });
  it('projects interior fog in its own geometry without exterior markers',()=>{
    const interior=createInteriorSpatialContext({width:400,height:300});
    const p={x:360,y:260};
    const state=interior.map.createMapDiscovery(input,p,80);
    if(!state.ok)throw Error(state.error);
    const projection=projectDungeonMap(state.value,input,p,[],null,'minimap',{},'mine',[],[],interior.map.projectMap);
    expect(projection?.viewport).toEqual({x:0,y:0,width:400,height:300});
    expect(projection?.markers.map(m=>m.id)).toEqual(['player']);
    expect(interior.navigation.canOccupy({x:500,y:200})).toBe(false);
  });
  it('preserves the original exterior discovery identity',()=>{
    const context=createRegionSpatialContext({width:2200,height:1400},CAMP);
    expect(context.map.createMapDiscovery(input,CAMP,80)).toEqual(createMapDiscovery(input,CAMP,80));
  });
});
