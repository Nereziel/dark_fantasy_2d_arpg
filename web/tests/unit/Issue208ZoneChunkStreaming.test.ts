// MIT — #208 WG1b: bounded region-local chunk indexing.
import { beforeAll, describe, expect, it } from 'vitest';
import { buildWilderness, type WildernessRuntimeWorld } from '../../src/game/world/wildernessRuntime';
import { chunkId, chunkSeed, createChunkIndex, createZoneChunkStreaming, validateChunkIndex } from '../../src/game/world/chunkStreaming';
import type { TerrainTile } from '../../src/game/world/wildernessTerrain';
import { createRegionSpatialContext } from '../../src/game/world/areaSpatialContext';

const bounds={width:6600,height:4200};
const nav=createZoneChunkStreaming(bounds);
let world:WildernessRuntimeWorld;
let expanded:WildernessRuntimeWorld;
let poiId:string;
beforeAll(()=>{
  world=buildWilderness(42);
  const prior=new Map(world.terrain.tiles.map(t=>[t.x+'/'+t.y,t]));
  const tiles:TerrainTile[]=[];
  for(let y=0;y<bounds.height;y+=80)for(let x=0;x<bounds.width;x+=80){
    const tile=prior.get(x+'/'+y);
    tiles.push({x,y,width:Math.min(80,bounds.width-x),height:Math.min(80,bounds.height-y),
      terrainId:tile?.terrainId??'dark_grass',variant:tile?.variant??0});
  }
  const layout={...world.layout,obstacles:[...world.layout.obstacles,
    {id:'expanded-wall',x:6350,y:3980,width:100,height:60}]};
  poiId=world.features.find(f=>!f.mandatory)!.id;
  expanded={...world,layout,terrain:{...world.terrain,...bounds,layout,tiles,
    roads:[...world.terrain.roads,{id:'road-expanded-trail',from:{x:6150,y:3850},
      to:{x:6550,y:3900},points:[{x:6150,y:3850},{x:6550,y:3900}],width:20}]},
    features:world.features.map(f=>f.id===poiId?{...f,position:{x:6500,y:4100}}:f)};
});
describe('#208 independent chunk geometry',()=>{
  it('indexes a relocated regional camp and a 426-edge road network',()=>{
    const camp={x:1540,y:1820};
    const layout={...expanded.layout,camp};
    const roads=Array.from({length:426},(_,i)=>{
      const from={x:1000+40*(i%40),y:1200+40*Math.floor(i/40)};
      const to={x:from.x+40,y:from.y};
      return {id:'road-fixture-'+i,from,to,points:[from,to],width:20};
    });
    const scoped=createRegionSpatialContext(bounds,camp).chunks;
    const index=scoped.createChunkIndex({...expanded,layout,terrain:{...expanded.terrain,layout,roads}});
    expect(index.chunks.flatMap(c=>c.anchors).find(anchor=>anchor.id==='camp')?.position).toEqual(camp);
    expect(index.factTargets.find(fact=>fact.entityId==='camp')?.homeChunkId).toBe('wilderness/3/4');
    expect(new Set(index.chunks.flatMap(c=>c.roads.map(road=>road.roadId))).size).toBe(roads.length);
    expect(scoped.validateChunkIndex(structuredClone(index))).toBe(true);
    expect(()=>nav.createChunkIndex({...expanded,layout,terrain:{...expanded.terrain,layout,roads}})).toThrow();
  });
  it('preserves legacy coordinates and hash while supporting partial far edges',()=>{
    expect(nav.columns).toBe(17);expect(nav.rows).toBe(11);
    expect(nav.chunkId({cx:16,cy:10})).toBe('wilderness/16/10');
    expect(nav.chunkBounds({cx:16,cy:10})).toEqual({minX:6400,minY:4000,maxX:6600,maxY:4200});
    expect(nav.chunkForPoint({x:6599.9,y:4199.9})).toEqual({cx:16,cy:10});
    expect(nav.chunkForPoint({x:6600,y:4199})).toBeNull();
    expect(nav.chunkForPoint({x:6599,y:4200})).toBeNull();
    expect(nav.chunkForPoint({x:6400,y:4000})).toEqual({cx:16,cy:10});
    expect(nav.chunkSeed(42,'wilderness/2/1')).toBe(chunkSeed(42,'wilderness/2/1'));
    expect(()=>chunkId({cx:16,cy:10})).toThrow();
    expect(()=>nav.chunkId({cx:17,cy:0})).toThrow();
  });
  it('indexes all 4399 tiles exactly once, keeps cross-chunk geometry and stable facts',()=>{
    const before=JSON.stringify(expanded);
    const index=nav.createChunkIndex(expanded);
    expect(index.chunks).toHaveLength(187);
    expect(index.chunks.flatMap(c=>c.tiles)).toHaveLength(4399);
    const ids=index.chunks.flatMap(c=>c.tiles.map(t=>t.x+'/'+t.y));
    expect(new Set(ids).size).toBe(4399);
    expect(index.chunks.at(-1)?.tiles).toContainEqual({x:6560,y:4160,width:40,height:40,terrainId:'dark_grass',variant:0});
    expect(index.chunks.filter(c=>c.obstacles.some(o=>o.id==='expanded-wall'))).toHaveLength(4);
    expect(index.chunks.filter(c=>c.roads.some(o=>o.roadId==='road-expanded-trail'))).toHaveLength(2);
    expect(index.factTargets).toContainEqual({kind:'landmarkDiscovered',entityId:poiId,homeChunkId:'wilderness/16/10'});
    expect(nav.validateChunkIndex(index)).toBe(true);
    expect(nav.validateChunkIndex(JSON.parse(JSON.stringify(index)))).toBe(true);
    expect(validateChunkIndex(index)).toBe(false);
    expect(nav.validateChunkIndex(createChunkIndex(world))).toBe(false);
    expect(JSON.stringify(expanded)).toBe(before);
    expect(Object.isFrozen(index.chunks.at(-1)?.tiles)).toBe(true);
    expect(nav.createChunkIndex(expanded)).toEqual(index);
  });
  it('loads the far destination within budget and unloads distant chunks',()=>{
    const index=nav.createChunkIndex(expanded);
    const plan=nav.planVisibleChunks(index,{x:6500,y:4100},['wilderness/0/0'],
      {loadBudget:2,unloadBudget:1});
    expect(plan.ok).toBe(true);
    if(!plan.ok)return;
    expect(plan.load[0]).toBe('wilderness/16/10');
    expect(plan.load).toHaveLength(2);
    expect(plan.unload).toEqual(['wilderness/0/0']);
    expect(plan.nextActive).not.toContain('wilderness/0/0');
    expect(nav.planVisibleChunks(index,{x:6600,y:4100},[])).toEqual({ok:false,error:'invalidPosition'});
  });
  it('validates imported manifests without trusting mutable copies and records facts once',()=>{
    const index=nav.createChunkIndex(expanded);
    const clone=JSON.parse(JSON.stringify(index));
    expect(nav.validateChunkIndex(clone)).toBe(true);
    clone.chunks.at(-1).tiles.pop();
    expect(nav.validateChunkIndex(clone)).toBe(false);
    const ledger=nav.createWorldFactLedger(index,'region-session');
    const fact=nav.makeWorldFact(index,ledger.worldInstanceId,'landmarkDiscovered',poiId);
    expect(fact.chunkId).toBe('wilderness/16/10');
    const first=nav.applyWorldFact(index,ledger,fact);
    expect(first.changed).toBe(true);
    expect(nav.applyWorldFact(index,first.state,fact)).toEqual({changed:false,state:first.state});
    expect(nav.validateWorldFactLedger(index,first.state)).toBe(true);
  });
  it('rejects invalid or excessive bounds and snapshots its input',()=>{
    const dims={width:800,height:560};
    const small=createZoneChunkStreaming(dims);
    dims.width=6600;
    expect(small.columns).toBe(2);
    expect(small.chunkForPoint({x:801,y:0})).toBeNull();
    expect(Object.isFrozen(small.bounds)).toBe(true);
    for(const invalid of [{width:0,height:100},{width:NaN,height:500},{width:500.5,height:100},{width:100000,height:100000}]){
      expect(()=>createZoneChunkStreaming(invalid)).toThrow(RangeError);
    }
  });
});
