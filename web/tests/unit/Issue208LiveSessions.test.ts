// GPL-3.0-only — #208 D/E: fresh application, same live hero resume.
import {describe,it,expect} from 'vitest';
import {GameBridge} from '../../src/game/bridge/GameBridge';
import {ENVIRONMENT_IDS} from '../../src/game/world/environmentInteractions';
import {createZoneNavigation} from '../../src/game/world/navigation';
const a='char-'+'a'.repeat(32),b='char-'+'b'.repeat(32);
function bridge(seeds:number[]){
  let i=0;
  return new GameBridge({nextSeed:()=>seeds[i++]!,
    nextSessionId:()=> 'instance-'+i});
}
describe('live character sessions',()=>{
  it('lets a WG8 melee enemy pursue beyond its spawn clearing and return to its own spawn',()=>{
    const live=new GameBridge({region:'wg8',nextSeed:()=>2246822507,nextSessionId:()=> 'wg8-pursuit'});
    expect(live.createLiveCharacter('WARRIOR',a)).toBe(true);
    const world=live.wildernessPresentation();
    const initial=live.snapshot();
    const skeleton=()=>live.snapshot().enemies.find(unit=>unit.actor.id==='skeleton-2')!.actor;
    const origin=skeleton();
    const approach={x:1620,y:1210};
    const nav=createZoneNavigation(world.terrain,world.layout.obstacles);
    expect(nav.movementSegmentClear(origin,approach,world.layout.obstacles)).toBe(true);
    expect(live.restore({...initial,player:{...initial.player,...approach}})).toBe(true);
    for(let i=0;i<120;i++)live.tick(1000/60);
    expect(skeleton().y).toBeLessThan(1284);
    const pursuing=live.snapshot();
    expect(live.restore(pursuing)).toBe(true);
    expect(live.restore({...pursuing,player:initial.player})).toBe(true);
    for(let i=0;i<180;i++)live.tick(1000/60);
    expect(Math.hypot(skeleton().x-origin.x,skeleton().y-origin.y)).toBeLessThan(2);
  },60000);
  it('creates and reopens a character through the opt-in WG8 game launch',()=>{
    const seed=2246822507;
    const launch=()=>new GameBridge({region:'wg8',nextSeed:()=>seed,nextSessionId:()=> 'wg8-live'});
    const live=launch();
    expect(live.createLiveCharacter('WARRIOR',a)).toBe(true);
    const world=live.wildernessPresentation();
    expect(world.terrain).toMatchObject({width:8580,height:5460});
    expect(Object.isFrozen(world.layout.obstacles)).toBe(true);
    expect(world.layout.obstacles.every(Object.isFrozen)).toBe(true);
    // The sanctuary and world manifest retain their original center.
    expect(world.layout.camp).toEqual({x:1540,y:1820});
    const arrival={x:1528,y:1828};
    expect(live.snapshot().player).toMatchObject(arrival);
    expect(live.snapshot().enemies.length).toBeGreaterThan(100);
    expect(live.snapshot().interactables.some(o=>o.position.x>2200||o.position.y>1400)).toBe(true);
    const props=live.snapshot().environmentObjects!;
    expect(props.map(prop=>prop.id).sort()).toEqual(ENVIRONMENT_IDS.filter(id=>id!=='env.hiddenWall').sort());
    const door=props.find(prop=>prop.id==='env.lockedDoor')!;
    const lever=props.find(prop=>prop.id==='env.lever')!;
    function at(position:{x:number;y:number}){
      const state=live.snapshot();
      expect(live.restore({...state,player:{...state.player,...position}})).toBe(true);
    }
    at(door.position);
    live.command({type:'interactEnvironment',id:door.id});
    expect(live.worldProgress()?.environmentUsedIds??[]).not.toContain(door.id);
    at(lever.position);
    live.command({type:'interactEnvironment',id:lever.id});
    at(door.position);
    live.command({type:'interactEnvironment',id:door.id});
    expect(live.worldProgress()?.environmentUsedIds).toEqual([lever.id,door.id]);
    expect(live.snapshot().environmentObjects?.some(p=>p.id==='env.hiddenWall')).toBe(true);
    at(world.layout.camp);
    expect(live.snapshot().wildernessPopulation?.sessionId).toBe('wg8-live');
    live.command({type:'interactNpc',npcId:'warden_vesna'});
    for(let i=0;i<240;i++)live.tick(1000/60);
    live.command({type:'questAccept'});
    expect(live.character().quest.status).toBe('active');
    const snapshot=live.snapshot();
    expect(live.restore(snapshot)).toBe(true);
    expect(live.snapshot()).toEqual(snapshot);
    const crypt=world.dungeonEntrances.find(entry=>entry.id==='crypt')!;
    expect(live.restore({...snapshot,player:{...snapshot.player,...crypt.position}})).toBe(true);
    live.command({type:'usePortal'});
    expect(live.snapshot().zone).toBe('crypt');
    live.command({type:'usePortal'});
    expect(live.snapshot()).toMatchObject({zone:'wilderness',player:crypt.returnPosition});
    const town=live.townDialogueEntry('waypoint_camp')!;
    const shrine=live.snapshot().interactables.find(object=>object.id==='soul-shrine')!;
    const atTown=live.snapshot();
    expect(live.restore({...atTown,player:{...atTown.player,...town.position}})).toBe(true);
    live.command({type:'interactTown',entryId:'waypoint_camp'});
    const atShrine=live.snapshot();
    expect(live.restore({...atShrine,player:{...atShrine.player,...shrine.position}})).toBe(true);
    live.command({type:'interactObject',id:'soul-shrine'});
    live.command({type:'travelWaypoint',destinationId:'town.waypoint'});
    expect(live.snapshot().player).toMatchObject(town.position);
    const next=launch();
    expect(next.openLiveCharacter(live.character())).toBe(true);
    expect(next.snapshot().player).toMatchObject(arrival);
    expect(next.character().quest.status).toBe('active');
  },60000);
  it('starts and restores a WG8 region with more barriers than the original world budget',()=>{
    const seed=2226111526;
    const live=new GameBridge({region:'wg8',nextSeed:()=>seed,nextSessionId:()=> 'wg8-dense'});
    expect(live.createLiveCharacter('PALADIN',a)).toBe(true);
    expect(live.wildernessPresentation().layout.obstacles.length).toBeGreaterThan(512);
    expect(live.restore(live.snapshot())).toBe(true);
  },60000);
  it('switches between actual live finite worlds without reseeding',()=>{
    const g=bridge([42,1]);
    expect(g.createLiveCharacter('WARRIOR',a)).toBe(true);
    const first=g.snapshot(),progress=g.character();
    const firstWilderness=g.wildernessPresentation();
    expect(firstWilderness.layout.seed).toBe(first.worldSeed);
    expect(first.wildernessPopulation?.sessionId).toBe('instance-1');
    expect(g.createLiveCharacter('MAGE',b)).toBe(true);
    expect(g.snapshot().worldSeed).toBe(1);
    expect(g.wildernessPresentation().layout.seed).toBe(1);
    expect(g.openLiveCharacter(progress)).toBe(true);
    expect(g.wildernessPresentation()).toBe(firstWilderness);
    expect(g.snapshot().worldSeed).toBe(42);
    expect(g.snapshot().wildernessPopulation).toEqual(first.wildernessPopulation);
    expect(g.character().characterId).toBe(a);
  });
  it('a new bridge starts a fresh world for the same saved hero, retaining progression',()=>{
    const old=bridge([42]);
    expect(old.createLiveCharacter('WARRIOR',a)).toBe(true);
    const progress={...old.character(),gold:1234};
    const next=bridge([1]);
    expect(next.openLiveCharacter(progress)).toBe(true);
    expect(next.snapshot().worldSeed).toBe(1);
    expect(next.character().gold).toBe(1234);
    expect(next.snapshot().enemies.every(u=>u.actor.alive)).toBe(true);
    expect(next.snapshot().enemies.length).toBeGreaterThan(3);
  });
  it('rejects invalid fresh launch without displacing the selected live hero',()=>{
    const g=bridge([42,1,0]);
    expect(g.createLiveCharacter('WARRIOR',a)).toBe(true);
    const before=g.snapshot();
    expect(g.openLiveCharacter({...g.character(),characterId:b,gold:-1})).toBe(false);
    expect(g.snapshot()).toEqual(before);
    g.forgetLiveCharacter(a);
    expect(g.openLiveCharacter({...g.character(),gold:99})).toBe(true);
    expect(g.character().gold).toBe(99);
  });
});
