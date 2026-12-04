// GPL-3.0-only
import {describe,expect,it,vi} from 'vitest';
import {GameSimulation} from '../../src/game/core/GameSimulation';
import {buildWilderness} from '../../src/game/world/wildernessRuntime';
import {planActIDungeonEntrances,buildActIDungeonInterior} from '../../src/game/world/actIDungeonEntrances';
import {dungeonPortalTargets, dungeonPortalCommand, dungeonRenderSeed, projectDiscoveredDungeonEntrances} from '../../src/game/world/dungeonPortalPresentation';
import {CRYPT_GATE} from '../../src/game/world/generator';
import {ACTOR_RADIUS,findPath,canOccupy} from '../../src/game/world/navigation';

const installedCrypt=vi.hoisted(()=>({position:{x:530,y:460},returnPosition:{x:500,y:450}}));
vi.mock('../../src/game/world/wildernessRuntime',async original=>{
  const runtime=await original<typeof import('../../src/game/world/wildernessRuntime')>();
  const {planActIDungeonEntrances}=await import('../../src/game/world/actIDungeonEntrances');
  return {...runtime,buildWilderness(seed:number){
    const world=runtime.buildWilderness(seed);
    if(seed!==55)return world;
    return {...world,
      features:world.features.map(f=>f.id==='act1.crypt_entrance'?{...f,position:installedCrypt.position}:f),
      dungeonEntrances:planActIDungeonEntrances(world).map(entry=>entry.id==='crypt'?{...entry,...installedCrypt}:entry)
    };
  }};
});

describe('Issue #208 C2.3 shared dungeon portal controls',()=>{
  it('uses the installed story portal for display, entry and return',()=>{
    const sim=new GameSimulation(55);
    const initial=sim.snapshot();
    const targets=dungeonPortalTargets(initial,sim.wildernessPresentation().dungeonEntrances);
    expect(targets.find(target=>target.id==='crypt-portal')?.position).toEqual(installedCrypt.position);
    expect(sim.restore({...initial,player:{...initial.player,...CRYPT_GATE}})).toBe(true);
    sim.command({type:'usePortal'});
    expect(sim.snapshot().zone).toBe('wilderness');
    expect(sim.restore({...initial,player:{...initial.player,...installedCrypt.position}})).toBe(true);
    sim.command({type:'usePortal'});
    expect(sim.snapshot().zone).toBe('crypt');
    expect(dungeonPortalTargets(sim.snapshot(),[],sim.dungeonExitPosition())[0]?.position)
      .toEqual(sim.dungeonExitPosition());
    sim.command({type:'usePortal'});
    expect(sim.snapshot().player).toMatchObject(installedCrypt.returnPosition);
    expect(sim.snapshot()).toMatchObject({zone:'wilderness',worldSeed:55});
  });
  it('rejects installed links with a foreign interior seed or blocked return',()=>{
    const world=buildWilderness(55);
    const installed=planActIDungeonEntrances(world);
    const crypt=installed.find(entry=>entry.id==='crypt')!;
    const others=installed.filter(entry=>entry.id!=='crypt');
    expect(()=>planActIDungeonEntrances({...world,dungeonEntrances:[
      {...crypt,interiorSeed:56},...others
    ]})).toThrow('Invalid installed Act I dungeon entrances');
    expect(()=>planActIDungeonEntrances({...world,dungeonEntrances:[
      {...crypt,returnPosition:{x:0,y:0}},...others
    ]})).toThrow('Invalid installed Act I dungeon entrances');
  });
  it('exposes identical entrance identities, exact positions and interior geometry seed to both renderers',()=>{
    const seed=42,world=buildWilderness(seed),sim=new GameSimulation(seed);
    const targets=dungeonPortalTargets(sim.snapshot(),planActIDungeonEntrances(world));
    expect(targets.map(t=>t.id)).toEqual(['crypt-portal','dungeon-portal:mine','dungeon-portal:cave']);
    expect(targets[0]!.position).toEqual(CRYPT_GATE);
    for(const t of targets.slice(1)){
      const id:'mine'|'cave'=t.id==='dungeon-portal:mine'?'mine':'cave';
      expect(dungeonPortalCommand(t.id)).toEqual({type:'usePortal',dungeonId:id});
      expect(t.position).toEqual(planActIDungeonEntrances(world).find(e=>e.id===id)!.position);
      const snapshot={...sim.snapshot(),zone:'crypt' as const,dungeonId:id} as const;
      expect(dungeonRenderSeed(snapshot)).toBe(buildActIDungeonInterior(seed,id).seed);
      expect(dungeonPortalTargets(snapshot,[])).toHaveLength(1);
      expect(dungeonPortalTargets(snapshot,[])[0]!.position).toEqual(buildActIDungeonInterior(seed,id).exitPosition);
    }
    expect(dungeonPortalCommand('forged')).toBeNull();
  });
  it('projects only discovered portal cells, in both map modes, without changing the original projection',()=>{
    const sim=new GameSimulation(42),world=buildWilderness(42);
    const entries=planActIDungeonEntrances(world).filter(e=>e.id!=='crypt');
    expect(entries).toHaveLength(2);
    const initial=sim.mapProjection()!;
    for(const mode of ['world','minimap'] as const){
      const entry=entries[0]!,other=entries[1]!;
      const base={...initial,mode,viewport:{x:0,y:0,width:2200,height:1400},
        cells:initial.cells.map(cell=>({...cell,visibility:'unexplored' as const}))};
      expect(projectDiscoveredDungeonEntrances(base,entries).markers).toEqual(base.markers);
      const cells=base.cells.map(cell=>entry.position.x>=cell.x&&entry.position.x<cell.x+cell.width
        &&entry.position.y>=cell.y&&entry.position.y<cell.y+cell.height
        ? {...cell,visibility:'discovered' as const}:cell);
      const discovered={...base,cells};
      const next=projectDiscoveredDungeonEntrances(discovered,entries);
      expect(next.markers.find(m=>m.id==='dungeon-portal:'+entry.id)).toMatchObject({
        kind:'dungeonEntrance',position:entry.position,presentationKey:'dungeon.'+entry.id+'Name'});
      expect(next.markers.some(m=>m.id==='dungeon-portal:'+other.id)).toBe(false);
      expect(discovered.markers).toEqual(base.markers);
      const clipped={...discovered,viewport:{x:0,y:0,width:1,height:1}};
      expect(projectDiscoveredDungeonEntrances(clipped,entries).markers).toEqual(base.markers);
    }
  });
  it.each(['mine','cave'] as const)('approaches %s from outside interaction range, and move cancels approach',id=>{
    const seed=42,world=buildWilderness(seed),sim=new GameSimulation(seed);
    const entry=planActIDungeonEntrances(world).find(e=>e.id===id)!;
    const start=[{x:entry.position.x+130,y:entry.position.y},{x:entry.position.x-130,y:entry.position.y},
      {x:entry.position.x,y:entry.position.y+130},{x:entry.position.x,y:entry.position.y-130}]
      .find(p=>canOccupy(p,ACTOR_RADIUS,world.layout.obstacles)&&findPath(p,entry.position,ACTOR_RADIUS,world.layout.obstacles).length>0)!;
    expect(start).toBeDefined();
    const initial=sim.snapshot();
    // Keep actual simulation movement and geometry, avoid unrelated combat during path test.
    expect(sim.restore({...initial,player:{...initial.player,...start}})).toBe(true);
    sim.command({type:'usePortal',dungeonId:id});
    expect(sim.snapshot().zone).toBe('wilderness');
    sim.command({type:'move',destination:start});
    for(let i=0;i<10;i++)sim.advance(100);
    expect(sim.snapshot().zone).toBe('wilderness');
    expect(sim.restore({...initial,player:{...initial.player,...start}})).toBe(true);
    sim.command({type:'usePortal',dungeonId:id});
    for(let i=0;i<120&&sim.snapshot().zone==='wilderness';i++)sim.advance(100);
    expect(sim.snapshot().dungeonId).toBe(id);
    expect(sim.snapshot().zone).toBe('crypt');
  },30000);
});
