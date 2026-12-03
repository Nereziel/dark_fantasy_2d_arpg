// MIT — #208 WG6e: candidate-only population residency and bounded movement.
import {describe,expect,it,beforeAll} from 'vitest';
import {buildActIRegionSiteCandidate,ACT_I_SECONDARY_TRAIL_SITE_IDS} from '../../src/game/world/actIRegionSites';
import {planRegionTradeRoads} from '../../src/game/world/regionTradeRoads';
import {planRegionContextPois} from '../../src/game/world/regionContextPois';
import {planRegionFieldObjects} from '../../src/game/world/regionFieldObjects';
import {planRegionWorldEvents} from '../../src/game/world/regionWorldEvents';
import {createRegionPopulationSession} from '../../src/game/world/regionPopulationSession';
import {ACTOR_RADIUS,createZoneNavigation} from '../../src/game/world/navigation';
import {CHUNK_SIZE} from '../../src/game/world/chunkStreaming';
import {REGION_POPULATION_HOME_RADIUS} from '../../src/game/world/regionPopulationDensity';
import {HUNT_GROUP_ID} from '../../src/game/world/questPopulation';

function fixture(){
  const c=buildActIRegionSiteCandidate(2246822507,{cellSize:20,bedCellSize:20,settlementMode:'native-pads'});
  if(c.status!=='accepted')throw Error('Required reference region rejected');
  const roads=planRegionTradeRoads(c.biomes,c.sitePlan.sites,{routeQuality:'compact',secondarySiteIds:ACT_I_SECONDARY_TRAIL_SITE_IDS}),
    context=planRegionContextPois(c.biomes,c.sitePlan,roads),field=planRegionFieldObjects(c,roads,context),
    events=planRegionWorldEvents(c,roads,context,field);
  if(roads.status!=='planned'||context.status!=='planned'||field.status!=='planned'||events.status!=='planned')
    throw Error('Reference prerequisites rejected');
  return {c,roads,context,field,events};
}
const near=(p:Readonly<{x:number;y:number}>)=>({player:p,visible:{minX:p.x-30,minY:p.y-30,maxX:p.x+30,maxY:p.y+30}});
let world:ReturnType<typeof fixture>;
beforeAll(()=>{world=fixture();},30000);
function session(id='regionA'){
  const {c,roads,context,field,events}=world;
  const p=createRegionPopulationSession(c,roads,context,field,events,3,id);
  if(p.status!=='ready')throw Error('Session rejected: '+p.reason);
  return p.session;
}
describe('#208 WG6e candidate finite population session',()=>{
  it('preactivates by current viewport, keeps combat pins and preserves the exact live objects through return',()=>{
    const s=session(),camp=world.c.sitePlan.sites.find(a=>a.id==='camp')!.point,
      g=s.plan.ordinaryGroups.reduce((a,b)=>Math.hypot(a.anchor.x-camp.x,a.anchor.y-camp.y)>
        Math.hypot(b.anchor.x-camp.x,b.anchor.y-camp.y)?a:b);
    expect(s.activeUnits()).toEqual([]);
    const refs=s.allUnits(),u=refs.find(u=>u.actor.id===g.members[0]!.id)!,dead=refs.find(u=>u.actor.id===g.members[1]!.id)!;
    const view=near(g.anchor);
    expect(s.refresh({...view,player:camp}).activated).toContain(g.id);
    expect(s.activeUnits()).toContain(u);
    u.actor.health-=7;u.cooldown=1.5;
    dead.actor.alive=false;dead.actor.health=0;
    const before=s.snapshot();
    expect(s.refresh({...near(camp),pinnedMemberIds:[u.actor.id]}).activeChunkIds)
      .toContain('wilderness/'+Math.floor(u.actor.x/CHUNK_SIZE)+'/'+Math.floor(u.actor.y/CHUNK_SIZE));
    expect(s.activeUnits()).toContain(u);
    expect(s.refresh(near(camp)).deactivated).toContain(g.id);
    for(let i=0;i<3;i++){s.refresh(view);s.refresh(near(camp));}
    const active=s.refresh(view);
    expect(active.activeChunkIds).toEqual([...new Set(s.activeUnits().map(u=>'wilderness/'+Math.floor(u.actor.x/CHUNK_SIZE)+'/'+Math.floor(u.actor.y/CHUNK_SIZE)))].sort());
    expect(s.activeUnits()).toContain(u);expect(s.activeUnits()).toContain(dead);
    expect(s.allUnits().every((u,i)=>u===refs[i])).toBe(true);
    expect(s.snapshot()).toEqual(before);
  },30000);
  it('only moves active living members on exact segments inside their certified home, not the legacy hunt leash',()=>{
    const s=session(),g=s.plan.ordinaryGroups[0]!,m=g.members[0]!,u=s.allUnits().find(u=>u.actor.id===m.id)!,
      walls=[...world.c.terrain.surface.barriers,...world.c.sitePlan.sites.flatMap(a=>a.settlementPads?.buildings.map(b=>b.obstacle)??[])],
      nav=createZoneNavigation(world.c.bounds,walls);
    expect(s.tryStep(m.id,g.anchor,10)).toBe('inactive');
    s.refresh(near(g.anchor));
    const from={x:u.actor.x,y:u.actor.y};
    expect(s.policyFor(m.id)?.territoryRadius).toBe(REGION_POPULATION_HOME_RADIUS);
    expect(s.canEngage(m.id,g.anchor)).toBe(true);
    expect(s.tryStep(m.id,g.anchor,10)).toBe('moved');
    expect(Math.hypot(u.actor.x-from.x,u.actor.y-from.y)).toBeCloseTo(10,8);
    expect(nav.movementSegmentClear(from,u.actor,walls,ACTOR_RADIUS)).toBe(true);
    const before=s.snapshot(),outside={x:g.anchor.x+g.territoryRadius+1,y:g.anchor.y};
    expect(s.canEngage(m.id,outside)).toBe(false);
    expect(s.tryStep(m.id,outside,1000)).toBe('outside-territory');
    expect(s.tryStep(m.id,g.anchor,NaN)).toBe('invalid-input');
    expect(s.tryStep('unknown',g.anchor,10)).toBe('unknown-member');
    expect(s.snapshot()).toEqual(before);
    const h=s.plan.hunt,hm=h.members[0]!;
    s.refresh(near(h.anchor));
    expect(s.policyFor(hm.id)?.groupId).toBe(HUNT_GROUP_ID);
    expect(s.policyFor(hm.id)?.footprint).toEqual(h.spawnFootprint);
    expect(s.canEngage(hm.id,{x:h.anchor.x+120,y:h.anchor.y})).toBe(false);
    expect(s.tryStep(hm.id,{x:h.anchor.x+120,y:h.anchor.y},1000)).toBe('outside-territory');
    expect(s.tryStep(hm.id,{x:h.anchor.x+40,y:h.anchor.y},1000)).toBe('moved');
    expect(s.returnHome(hm.id,1000)).toBe('moved');
    expect(s.allUnits().find(u=>u.actor.id===hm.id)!.actor).toMatchObject(hm.spawn);
    u.actor.health=0;u.actor.alive=false;s.refresh(near(g.anchor));
    expect(s.tryStep(m.id,g.anchor,10)).toBe('dead');
    expect(s.canEngage(m.id,g.anchor)).toBe(false);
  },30000);
  it('round-trips an owning instance atomically, rejects forged territory, seed and roster identities',()=>{
    const s=session(),g=s.plan.ordinaryGroups[0]!,m=g.members[0]!,u=s.allUnits().find(u=>u.actor.id===m.id)!;
    s.refresh(near(g.anchor));expect(s.tryStep(m.id,g.anchor,10)).toBe('moved');
    u.actor.health-=7;u.cooldown=1.5;
    const dead=s.allUnits().find(u=>u.actor.id===g.members[1]!.id)!;dead.actor.health=0;dead.actor.alive=false;
    const snapshot=s.snapshot(),resumed=session(),refs=resumed.allUnits();
    expect(resumed.restore(snapshot)).toBe(true);
    expect(resumed.snapshot()).toEqual(snapshot);expect(resumed.activeUnits()).toEqual([]);
    expect(resumed.allUnits().every((u,i)=>u===refs[i])).toBe(true);
    resumed.refresh(near(g.anchor));expect(resumed.activeUnits().find(u=>u.actor.id===dead.actor.id)!.actor.alive).toBe(false);
    const before=resumed.snapshot(),active=resumed.activeUnits(),other=s.plan.ordinaryGroups[1]!.anchor;
    const bad=structuredClone(snapshot),a=bad.enemies.find(u=>u.actor.id===m.id)!.actor;
    a.x=other.x;a.y=other.y;
    for(const raw of [bad,{...snapshot,sessionId:'different'},{...snapshot,terrainSeed:(snapshot.terrainSeed+1)>>>0},
      {...snapshot,rosterKey:'forged'},{...snapshot,enemies:snapshot.enemies.slice(1)},null]){
      expect(resumed.restore(raw)).toBe(false);
      expect(resumed.snapshot()).toEqual(before);expect(resumed.activeUnits()).toEqual(active);
    }
    const detached=structuredClone(snapshot);detached.enemies[0]!.actor.health=0;
    expect(resumed.snapshot()).toEqual(before);
    const {c,roads,context,field,events}=world;
    expect(createRegionPopulationSession(c,roads,context,field,{...events,worldSeed:c.worldSeed^1},3,'regionA').status).toBe('rejected');
  },30000);
});
