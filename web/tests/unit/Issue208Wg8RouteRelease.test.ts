// MIT — real WG8 menu factory, deterministic relocated roster, and save compatibility.
import {describe,expect,it} from 'vitest';
import {GameBridge} from '../../src/game/bridge/GameBridge';
import {GameSimulation} from '../../src/game/core/GameSimulation';
import {ACT_I_WG8_CANDIDATE_OPTIONS,generateActIRegionManifest,refineActIRegionRouteCoverage}
  from '../../src/game/world/actIRegionManifest';
import {buildWg8Wilderness,installWg8Wilderness} from '../../src/game/world/wg8Wilderness';
import {createWorldRecord,readWorldRecord} from '../../src/persistence/WorldProgressRepository';
import {campArrivalOverlap,chooseCampArrival,MAX_CAMP_ARRIVAL_SHIFT} from '../../src/game/world/campArrival';
import {ACTOR_RADIUS,createZoneNavigation} from '../../src/game/world/navigation';
import {CAMP_RADIUS} from '../../src/game/world/generator';
const characterId='char-'+'d'.repeat(32);
const sessionId='wg8-route-release';
const bridge=(seed:number)=>new GameBridge({region:'wg8',nextSeed:()=>seed,nextSessionId:()=>sessionId});
function baseline(seed:number){
  const manifest=generateActIRegionManifest(seed,1,ACT_I_WG8_CANDIDATE_OPTIONS);
  if(manifest.status!=='planned')throw new Error('Rejected baseline: '+seed);
  return manifest;
}
describe('WG8 route placement through the normal live world entry point',()=>{
  it.each([2246822507,2226111526,2322765007,376644455])('installs the validated proposal and regenerates its roster for root %i',seed=>{
    const original=baseline(seed),proposal=refineActIRegionRouteCoverage(original);
    expect(proposal.evidence.moves.length).toBeGreaterThan(0);
    const expected=proposal.manifest.population.manifest.groups.flatMap(g=>g.members.map(m=>({
      id:m.id,type:m.type,x:m.spawn.x,y:m.spawn.y
    }))).sort((a,b)=>a.id.localeCompare(b.id));
    const game=bridge(seed);
    expect(game.createLiveCharacter('PALADIN',characterId)).toBe(true);
    const first=game.snapshot();
    expect(first.worldSeed).toBe(seed);
    expect(first.wildernessPopulation?.sessionId).toBe(sessionId);
    // Actual fresh live start, not a relocated world manifest or a test teleport.
    const exterior=game.wildernessPresentation();
    const camp=exterior.layout.camp,residents=exterior.campResidents,obstacles=exterior.layout.obstacles;
    const nav=createZoneNavigation(exterior.terrain,obstacles);
    const arrival=chooseCampArrival(camp,residents,nav,obstacles);
    const distance=(a:Readonly<{x:number;y:number}>,b:Readonly<{x:number;y:number}>)=>Math.hypot(a.x-b.x,a.y-b.y);
    expect({x:first.player.x,y:first.player.y}).toEqual(arrival);
    const shift=distance(camp,arrival),before=campArrivalOverlap(camp,residents),after=campArrivalOverlap(arrival,residents);
    expect(shift).toBeLessThanOrEqual(MAX_CAMP_ARRIVAL_SHIFT);
    expect(shift+ACTOR_RADIUS).toBeLessThan(CAMP_RADIUS);
    expect(nav.canOccupy(arrival,ACTOR_RADIUS,obstacles)).toBe(true);
    expect(nav.movementSegmentClear(camp,arrival,obstacles,ACTOR_RADIUS)).toBe(true);
    expect(after).toBeLessThanOrEqual(before);
    for(const n of residents){
      if(distance(camp,n.position)<=n.interactionRange&&nav.hasLineOfSight(camp,n.position,obstacles)){
        expect(distance(arrival,n.position),n.id).toBeLessThanOrEqual(n.interactionRange);
        expect(nav.hasLineOfSight(arrival,n.position,obstacles),n.id).toBe(true);
      }
    }
    // Reference seed has the documented smith-badge overlap. A no-op is
    // acceptable on other seeds, but must not silently pass this regression.
    if(seed===2246822507){
      expect(shift).toBeGreaterThan(0);
      expect(after).toBeLessThan(before);
    }
    console.log('WG8_CAMP_ARRIVAL '+JSON.stringify({seed,camp,arrival,shift,before,after}));
    expect(first.enemies.map(u=>({id:u.actor.id,type:u.actor.type,x:u.actor.x,y:u.actor.y}))
      .sort((a,b)=>a.id.localeCompare(b.id))).toEqual(expected);
    const recreated=bridge(seed);
    expect(recreated.openLiveCharacter(game.character())).toBe(true);
    expect(recreated.snapshot().enemies).toEqual(first.enemies);
    expect({x:recreated.snapshot().player.x,y:recreated.snapshot().player.y}).toEqual(arrival);
    expect(recreated.restore(structuredClone(first))).toBe(true);
    expect(recreated.snapshot()).toEqual(first);
  },60000);
  it('restores a pre-refinement character and seed-scoped waypoint record without modifying the new roster',()=>{
    const seed=2246822507,original=installWg8Wilderness(baseline(seed));
    const old=new GameSimulation(seed,()=>original);
    old.command({type:'createCharacter',seed,classId:'PALADIN',characterId});
    expect(old.startFinitePopulation(sessionId)).toBe(true);
    const town=old.townDialogueEntry('waypoint_camp')!;
    const start=old.snapshot();
    // Isolate persistence from unrelated travel; the actual waypoint command
    // and world-fact writer still perform their normal authoritative checks.
    expect(old.restore({...start,player:{...start.player,...town.position}})).toBe(true);
    old.command({type:'interactTown',entryId:'waypoint_camp'});
    const progress=old.character(),facts=old.worldProgress()!;
    expect(facts.mapDiscovery.activatedWaypointIds).toContain('town.waypoint');
    expect(facts.worldFacts.entries.some(f=>f.kind==='waypointActivated'&&f.entityId==='waypoint_camp')).toBe(true);
    const record=createWorldRecord(facts,characterId);
    const persisted=readWorldRecord(JSON.parse(JSON.stringify(record)),characterId);
    expect(persisted).not.toBeNull();
    const next=bridge(seed);
    expect(next.openLiveCharacter(JSON.parse(JSON.stringify(progress)))).toBe(true);
    const roster=next.snapshot().enemies;
    expect(roster.map(u=>u.actor.id)).not.toEqual(start.enemies.map(u=>u.actor.id));
    expect(next.restoreWorldProgress(persisted!)).toBe(true);
    expect(next.character()).toEqual(progress);
    expect(next.worldProgress()).toEqual(facts);
    expect(next.snapshot().enemies).toEqual(roster);
    const installed=buildWg8Wilderness(seed);
    expect(installed.features).toEqual(original.features);
    expect(installed.dungeonEntrances).toEqual(original.dungeonEntrances);
    expect(installed.terrain).toEqual(original.terrain);
    expect(installed.environmentObjects?.map(o=>o.id).sort()).toEqual(original.environmentObjects?.map(o=>o.id).sort());
  },60000);
});
