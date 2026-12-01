// MIT — #208 WG2c2: finer water coverage and actor-clearance graph.
import { describe, expect, it } from 'vitest';
import { buildRegionMacroGeography, sampleMacroGeography } from '../../src/game/world/macroGeography';
import { ACTOR_RADIUS, createZoneNavigation } from '../../src/game/world/navigation';
import { buildRegionSurfaceGeometry, regionSurfaceCellAt, type RegionSurfaceGeometry } from '../../src/game/world/regionSurfaceGeometry';
import { analyzeRegionSurfaceConnectivity } from '../../src/game/world/regionSurfaceConnectivity';

const dry = { riverThreshold: 1e12, maxSlope: 100 };

/** Synthetic, consistent raster and exact one-rectangle-per-cell obstacle union. */
function mask(width: number, height: number, blocked: (x: number,y: number)=>boolean): RegionSurfaceGeometry {
  const field = buildRegionMacroGeography(42,{width,height});
  const base = buildRegionSurfaceGeometry({...field,elevation:field.elevation.map(()=>0)}, {...dry,cellSize:10});
  const cells = base.cells.map(c=>({...c,river:blocked(c.x,c.y),blocked:blocked(c.x,c.y)}));
  return {...base,cells,barriers:cells.filter(c=>c.blocked).map(c=>({
    id:'test/'+c.id,x:c.x,y:c.y,width:c.width,height:c.height
  }))};
}

/** Independent reference: actual runtime canOccupy and movementSegmentClear,
 * not the prefix-sum implementation. D4 only, on the same clipped sample lattice. */
function checkAgainstNavigation(geometry: RegionSurfaceGeometry, sampleSize: 10|20|40, radius: number): void {
  const actual = analyzeRegionSurfaceConnectivity(geometry,{sampleSize,radius});
  const nav = createZoneNavigation(geometry.bounds,geometry.barriers);
  const {columns,rows} = actual;
  const centers = Array.from({length:columns*rows},(_,i)=>{
    const x = i%columns*sampleSize, y = Math.floor(i/columns)*sampleSize;
    return {x:x+Math.min(sampleSize,geometry.bounds.width-x)/2,
      y:y+Math.min(sampleSize,geometry.bounds.height-y)/2};
  });
  const expected: number[] = centers.map(p=>nav.canOccupy(p,radius)?-2:-1);
  const sizes: number[] = [];
  for(let i=0;i<expected.length;i++){
    if(expected[i]!==-2)continue;
    const queue=[i],id=sizes.length;
    expected[i]=id;
    for(let head=0;head<queue.length;head++){
      const n=queue[head]!, col=n%columns,row=Math.floor(n/columns);
      const neighbors=[col>0?n-1:-1,col+1<columns?n+1:-1,row>0?n-columns:-1,row+1<rows?n+columns:-1];
      for(const to of neighbors){
        if(to<0||expected[to]!==-2||!nav.movementSegmentClear(centers[n]!,centers[to]!,geometry.barriers,radius))continue;
        expected[to]=id;queue.push(to);
      }
    }
    sizes.push(queue.length);
  }
  expect(actual.componentBySample).toEqual(expected);
  expect(actual.components.map(c=>c.sampleCount)).toEqual(sizes);
  expect(actual.walkableSampleCount).toBe(sizes.reduce((a,b)=>a+b,0));
  expect(actual.largestComponentSampleCount).toBe(Math.max(0,...sizes));
  expect(actual.components.every(c=>actual.componentBySample[c.firstSampleId]===c.id)).toBe(true);
}

describe('#208 WG2c2 refined surface and actor clearance',()=>{
  it('recovers a shallow lake core missed at 40 without painting dry ground',()=>{
    const field=buildRegionMacroGeography(42,{width:240,height:240});
    const fixture={...field,elevation:[100,100,100,100, 100,0,100,100, 100,100,100,100, 100,100,100,100]};
    // Set one spill saddle at height 40: the positive-depth basin extends
    // less than 40 units toward the high corners but more than 20.
    fixture.elevation[1]=40;
    const coarse=buildRegionSurfaceGeometry(fixture,{...dry,cellSize:40});
    const fine=buildRegionSurfaceGeometry(fixture,{...dry,cellSize:20});
    expect(coarse.unrepresentedLakeIds).toEqual([0]);
    expect(fine.unrepresentedLakeIds).toEqual([]);
    expect(fine.hydrology).toEqual(coarse.hydrology);
    for(const c of fine.cells.filter(c=>c.lakeId!==-1)){
      const lake=fine.hydrology.lakes[c.lakeId]!;
      for(const x of [c.x,c.x+c.width])for(const y of [c.y,c.y+c.height])
        expect(sampleMacroGeography(fixture,{x,y})!.elevation).toBeLessThanOrEqual(lake.surface+1e-8);
    }
  });

  it('keeps river and slope refinement nested and shared with exact barriers on partial bounds',()=>{
    const field=buildRegionMacroGeography(123,{width:515,height:315});
    const coarse=buildRegionSurfaceGeometry(field,{riverThreshold:4000,cellSize:40});
    const fine=buildRegionSurfaceGeometry(field,{riverThreshold:4000,cellSize:10});
    expect(fine.hydrology).toEqual(coarse.hydrology);
    expect(fine.rivers).toEqual(coarse.rivers);
    expect(fine.cells.at(-1)).toMatchObject({x:510,y:310,width:5,height:5});
    const nav=createZoneNavigation(fine.bounds,fine.barriers);
    for(const c of fine.cells){
      const p={x:c.x+c.width/2,y:c.y+c.height/2};
      const parent=regionSurfaceCellAt(coarse,p)!;
      if(c.river)expect(parent.river).toBe(true);
      if(c.steep)expect(parent.steep).toBe(true);
      if(parent.lakeId!==-1)expect(c.lakeId).toBe(parent.lakeId);
      expect(nav.canOccupy(p,0)).toBe(!c.blocked);
    }
    expect(fine.unrepresentedLakeIds.every(id=>coarse.unrepresentedLakeIds.includes(id))).toBe(true);
  });

  it('rejects invalid resolution, oversized refinement and invalid clearance parameters',()=>{
    const field=buildRegionMacroGeography(42,{width:80,height:80});
    expect(()=>buildRegionSurfaceGeometry(field,{cellSize:30 as 20})).toThrow(RangeError);
    expect(()=>buildRegionSurfaceGeometry(buildRegionMacroGeography(42,{width:8000,height:8000}),{cellSize:10})).toThrow(RangeError);
    const geometry=buildRegionSurfaceGeometry(field,dry);
    for(const radius of [0,-1,NaN,Infinity])
      expect(()=>analyzeRegionSurfaceConnectivity(geometry,{radius})).toThrow(RangeError);
    expect(()=>analyzeRegionSurfaceConnectivity(geometry,{sampleSize:30 as 20})).toThrow(RangeError);
  });

  it('does not connect two free sample centers through a thin refined barrier',()=>{
    const geometry=mask(120,80,x=>x===40);
    const actual=analyzeRegionSurfaceConnectivity(geometry,{radius:5});
    expect(actual.sampleSize).toBe(40);
    expect(actual.walkableSampleCount).toBe(6);
    expect(actual.components.map(c=>c.sampleCount)).toEqual([2,4]);
    expect(actual.componentBySample).toEqual([0,1,1,0,1,1]);
    checkAgainstNavigation(geometry,40,5);
  });

  it('rejects a 30-unit corridor for the 36-unit actor footprint without deleting barriers',()=>{
    const geometry=mask(120,100,(_x,y)=>y<30||y>=60);
    const before=JSON.stringify(geometry);
    expect(analyzeRegionSurfaceConnectivity(geometry,{sampleSize:10,radius:5}).walkableSampleCount).toBeGreaterThan(0);
    const hero=analyzeRegionSurfaceConnectivity(geometry,{sampleSize:10});
    expect(hero.radius).toBe(ACTOR_RADIUS);
    expect(hero.walkableSampleCount).toBe(0);
    expect(hero.components).toEqual([]);
    expect(hero.largestComponentSampleCount).toBe(0);
    checkAgainstNavigation(geometry,10,ACTOR_RADIUS);
    expect(JSON.stringify(geometry)).toBe(before);
  });

  it('matches runtime swept cardinal segments and occupancy on clipped grids',()=>{
    const geometry=mask(95,65,(x,y)=>(x===40&&y!==30)||(x===80&&y===10));
    for(const size of [10,20,40] as const)for(const radius of [5,ACTOR_RADIUS,30])
      checkAgainstNavigation(geometry,size,radius);
    const real=buildRegionSurfaceGeometry(buildRegionMacroGeography(123,{width:515,height:315}),
      {cellSize:20,riverThreshold:4000});
    checkAgainstNavigation(real,20,ACTOR_RADIUS);
    checkAgainstNavigation(real,40,ACTOR_RADIUS);
  });

  it('allows exact tangency in a corridor matching the actor width',()=>{
    const geometry=mask(120,100,(_x,y)=>y<30||y>=60);
    const exact=analyzeRegionSurfaceConnectivity(geometry,{sampleSize:10,radius:15});
    expect(exact.walkableSampleCount).toBe(10);
    expect(exact.components).toHaveLength(1);
    checkAgainstNavigation(geometry,10,15);
  });

  it('replays a bounded representative region refinement pilot with unchanged hydrology',()=>{
    for(const seed of [0,42,Math.imul(1,0x9e3779b9)>>>0]){
      const field=buildRegionMacroGeography(seed);
      let previous: RegionSurfaceGeometry|undefined;
      const metrics=[];
      for(const cellSize of [40,20,10] as const){
        const g=buildRegionSurfaceGeometry(field,{cellSize});
        expect(g.cells.length).toBe(Math.ceil(field.bounds.width/cellSize)*Math.ceil(field.bounds.height/cellSize));
        if(previous){
          expect(g.hydrology).toEqual(previous.hydrology);
          expect(g.unrepresentedLakeIds.every(id=>previous!.unrepresentedLakeIds.includes(id))).toBe(true);
        }
        const connectivity=analyzeRegionSurfaceConnectivity(g);
        expect(connectivity.walkableSampleCount).toBeGreaterThan(0);
        metrics.push({cellSize,lakes:g.hydrology.lakes.length,omitted:g.unrepresentedLakeIds.length,
          components:connectivity.components.length,walkable:connectivity.walkableSampleCount,
          largest:connectivity.largestComponentSampleCount,barriers:g.barriers.length});
        previous=g;
      }
      console.log('[surface-refinement-pilot] '+JSON.stringify({seed,metrics}));
    }
  },30000);

  it('labels deterministically, respects world edges and reports a completely inaccessible region',()=>{
    const geometry=mask(95,65,()=>false);
    const actual=analyzeRegionSurfaceConnectivity(geometry);
    expect(actual).toEqual(analyzeRegionSurfaceConnectivity(geometry));
    expect(actual.components).toHaveLength(1);
    expect(actual.walkableSampleCount).toBe(2);
    expect(actual.componentBySample).toEqual([0,0,-1,-1,-1,-1]);
    expect(Object.isFrozen(actual)).toBe(true);
    expect(Object.isFrozen(actual.componentBySample)).toBe(true);
    expect(Object.isFrozen(actual.components)).toBe(true);
    expect(Object.isFrozen(actual.components[0])).toBe(true);
    const tiny=mask(20,20,()=>false);
    expect(analyzeRegionSurfaceConnectivity(tiny).componentBySample).toEqual([-1]);
  });
});
