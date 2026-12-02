// MIT — #208 WG4e: explicit road graph, terrain cost and exact clearance.
import { describe,expect,it } from 'vitest';
import { buildRegionMacroGeography } from '../../src/game/world/macroGeography';
import { buildRegionReplayPassPlan } from '../../src/game/world/regionReplayPasses';
import { buildRegionSurfaceBarriers } from '../../src/game/world/regionSurfaceGeometry';
import { buildRegionBiomeField, REGION_BIOMES, type RegionBiomeField } from '../../src/game/world/regionBiomes';
import { planRegionSiteReservations, type RegionSiteRequest } from '../../src/game/world/regionSiteReservations';
import { planRegionTradeRoads } from '../../src/game/world/regionTradeRoads';
import { ACTOR_RADIUS,createZoneNavigation } from '../../src/game/world/navigation';
import { buildActIRegionSiteCandidate } from '../../src/game/world/actIRegionSites';

const opts={cellSize:20 as const,bedCellSize:20 as const,riverThreshold:1e12,maxPasses:0,maxReplayPasses:0,maxReplayBridges:0};
function fixture(){
  const f=buildRegionMacroGeography(42,{width:1600,height:1100});
  const b=buildRegionBiomeField(buildRegionReplayPassPlan({...f,elevation:f.elevation.map(()=>40),moisture:f.moisture.map(()=>.44)},opts).surface,42);
  return {...b,labels:Object.freeze(b.labels.map(()=>REGION_BIOMES.indexOf('meadow')))};
}
function request(id:string,kind:RegionSiteRequest['kind'],x:number,y:number,halfWidth:number,halfHeight:number):RegionSiteRequest{
  return {id,kind,anchor:{x:x/1600,y:y/1100},halfWidth,halfHeight,maxDisplacement:0,minGap:80};
}
const camp=request('camp','settlement',300,300,260,200),east=request('east-village','settlement',1220,300,180,160),
  north=request('north-village','settlement',780,780,180,160),poi=request('off-road','exploration',780,300,80,80);
function sites(b:RegionBiomeField,reqs:readonly RegionSiteRequest[]){
  const p=planRegionSiteReservations(b,reqs,50000,'native-pads');
  if(p.status!=='placed')throw Error('Road fixture site placement failed: '+p.reason);
  return p.sites;
}
describe('#208 WG4e terrain-weighted trade graph',()=>{
  it('connects three courts with shared lattice edges, avoids off-road reservations and future buildings, and replays deterministically',()=>{
    const b=fixture(),s=sites(b,[camp,east,north,poi]),before=JSON.stringify(b);
    const p=planRegionTradeRoads(b,s);
    if(p.status!=='planned')throw Error('Trade network rejected: '+p.reason);
    expect(p.routes.filter(r=>r.kind==='main')).toHaveLength(2);
    expect(p.routes.filter(r=>r.kind==='loop').length).toBeLessThanOrEqual(1);
    expect(p.settlements.map(a=>a.id)).toEqual(['camp','east-village','north-village']);
    const nodes=new Map(p.nodes.map(n=>[n.id,n.point]));
    const keys=new Set(p.edges.map(e=>e.from+':'+e.to));
    expect(keys.size).toBe(p.edges.length);
    const walls=[...b.surface.barriers,...s.flatMap(a=>a.settlementPads?.buildings.map(x=>x.obstacle)??[]),
      ...s.filter(a=>a.kind!=='settlement').map(a=>({id:a.id,...a.footprint}))];
    const nav=createZoneNavigation(b.surface.bounds,walls);
    for(const e of p.edges){
      const a=nodes.get(e.from)!,c=nodes.get(e.to)!;
      expect(a.x===c.x||a.y===c.y).toBe(true);
      expect(nav.movementSegmentClear(a,c,walls,ACTOR_RADIUS)).toBe(true);
      expect(e.cost).toBeGreaterThanOrEqual(e.length);
    }
    const seen=new Set<number>([p.settlements[0]!.nodeId]);
    for(let i=0;i<p.nodes.length;i++)for(const e of p.edges){if(seen.has(e.from))seen.add(e.to);if(seen.has(e.to))seen.add(e.from);}
    expect(p.settlements.every(a=>seen.has(a.nodeId))).toBe(true);
    expect(p.cycleCount).toBe(p.edges.length-p.nodes.length+1);
    expect(p.totalLength).toBeCloseTo(p.edges.reduce((n,e)=>n+e.length,0));
    expect(planRegionTradeRoads(b,[...s].reverse())).toEqual(p);
    expect(JSON.stringify(b)).toBe(before);
  });

  it('prefers a longer low-grade route over a high-cost direct strip without editing the terrain',()=>{
    const b=fixture(),s=sites(b,[camp,east]);
    const cells=b.surface.cells.map(c=>c.x>=600&&c.x<960&&c.y>=200&&c.y<440?{...c,maxSlope:.4}:c);
    const h={...b,surface:{...b.surface,cells}};
    const p=planRegionTradeRoads(h,s,{maxLoopFraction:0});
    if(p.status!=='planned')throw Error('Expected low-grade detour');
    expect(p.routes).toHaveLength(1);
    expect(p.totalLength).toBeGreaterThan(920);
    expect(p.edges.every(e=>e.maxGrade<.4)).toBe(true);
    expect(h.surface.cells.some(c=>c.maxSlope===.4)).toBe(true);
  });

  it('fails closed across a full barrier or unauthorized water, with no partial graph',()=>{
    const b=fixture(),s=sites(b,[camp,east]);
    for(const patch of [{blocked:true},{river:true}]){
      const cells=b.surface.cells.map(c=>c.x>=760&&c.x<800?{...c,...patch}:c);
      const h={...b,surface:{...b.surface,cells,barriers:buildRegionSurfaceBarriers(cells,b.surface.columns,b.surface.rows)}};
      const p=planRegionTradeRoads(h,s);
      expect(p.status).toBe('rejected');
      if(p.status==='rejected')expect(p.reason).toBe('disconnected');
      expect('edges' in p).toBe(false);expect('routes' in p).toBe(false);
    }
  });

  it('requires actual proposed layouts and rejects invalid options or duplicate site identity',()=>{
    const b=fixture(),s=sites(b,[camp,east]);
    const strict=s.map(({settlementPads:_,...a})=>a);
    expect(planRegionTradeRoads(b,strict).status).toBe('rejected');
    expect(()=>planRegionTradeRoads(b,[...s,s[0]!])).toThrow(RangeError);
    expect(()=>planRegionTradeRoads(b,s,{maxLoopFraction:NaN})).toThrow(RangeError);
  });

  it('uses the exact resolved world sites and owning replay without changing accepted geometry',()=>{
    const p=buildActIRegionSiteCandidate(2246822507,{cellSize:20,bedCellSize:20,settlementMode:'native-pads'});
    if(p.status!=='accepted')throw Error('Reference world rejected before roads');
    const before=JSON.stringify(p.terrain.surface),roads=planRegionTradeRoads(p.biomes,p.sitePlan.sites);
    if(roads.status==='planned'){
      expect(roads.settlements).toHaveLength(3);
      expect(roads.routes.filter(r=>r.kind==='main')).toHaveLength(2);
      const valid=new Set([...p.terrain.surface.decks,...p.terrain.surface.replayPasses].map(c=>c.id));
      for(const e of roads.edges)for(const id of e.crossingIds)expect(valid.has(id)).toBe(true);
      expect(planRegionTradeRoads(p.biomes,p.sitePlan.sites)).toEqual(roads);
    }else expect('edges' in roads).toBe(false);
    expect(JSON.stringify(p.terrain.surface)).toBe(before);
  },30000);
});
