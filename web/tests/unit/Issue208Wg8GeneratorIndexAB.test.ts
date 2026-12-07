// MIT — exact differential check on the installed production factory.
import {createHash} from 'node:crypto';
import {expect,it} from 'vitest';
import {buildWg8Wilderness} from '../../src/game/world/wg8Wilderness';
import {routeCoverageEliteLineage} from '../../src/game/world/actIRegionManifest';
import {GameSimulation} from '../../src/game/core/GameSimulation';

const seed=Number(process.env.ACT_I_WG8_INDEX_AB_SEED??2246822507);
const enabled=process.env.ACT_I_WG8_INDEX_AB==='1';
function hash(value:unknown):string{
  return createHash('sha256').update(JSON.stringify(value)??'undefined').digest('hex');
}
function fields(value:object,omit:readonly string[]=[]):Record<string,string>{
  // Separate digests make divergences attributable and avoid constructing
  // one additional giant string containing the entire installed world.
  return Object.fromEntries(Object.entries(value).filter(([key])=>!omit.includes(key))
    .map(([key,field])=>[key,hash(field)]));
}
it.runIf(enabled)('compares exact generated and installed WG8 content',()=>{
  expect(Number.isSafeInteger(seed)&&seed>=0&&seed<=0xffffffff).toBe(true);
  const started=performance.now();
  const world=buildWg8Wilderness(seed);
  const built=performance.now();
  const manifest=world.regionManifest!;
  expect(manifest.status).toBe('planned');
  const sim=new GameSimulation(seed,()=>world);
  expect(sim.startFinitePopulation('wg8-index-ab')).toBe(true);
  const snapshot=sim.snapshot();
  expect(snapshot.worldSeed).toBe(seed);
  expect(sim.restore(structuredClone(snapshot))).toBe(true);
  expect(sim.snapshot()).toEqual(snapshot);
  const installed=performance.now();
  const digests={
    manifest:fields(manifest,['sites']),
    sites:fields(manifest.sites,['terrain']),
    terrain:fields(manifest.sites.terrain),
    world:fields(world,['regionManifest']),
    lineage:hash(routeCoverageEliteLineage(manifest)),
    snapshot:hash(snapshot),
  };
  console.log('WG8_INDEX_AB '+JSON.stringify({seed,buildMs:Math.round(built-started),
    installMs:Math.round(installed-built),attempt:manifest.sites.selectedAttempt,
    population:snapshot.enemies.length,digests}));
},120000);
