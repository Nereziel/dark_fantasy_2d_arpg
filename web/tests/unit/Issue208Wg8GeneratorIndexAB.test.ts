// MIT — exact differential check on the installed production factory.
import {createHash} from 'node:crypto';
import {writeFileSync} from 'node:fs';
import {expect,it} from 'vitest';
import {buildWg8Wilderness} from '../../src/game/world/wg8Wilderness';
import {routeCoverageEliteLineage} from '../../src/game/world/actIRegionManifest';
import {GameSimulation} from '../../src/game/core/GameSimulation';
import {ENVIRONMENT_IDS} from '../../src/game/world/environmentInteractions';

const start=Number(process.env.ACT_I_WG8_INDEX_SWEEP_START??0);
const count=Number(process.env.ACT_I_WG8_INDEX_SWEEP_COUNT??0);
if(!Number.isSafeInteger(start)||!Number.isSafeInteger(count)||start<0||
  count<0||count>125||start+count>1000)throw new RangeError('Invalid differential sweep range');
function hash(value:unknown):string{
  return createHash('sha256').update(JSON.stringify(value)??'undefined').digest('hex');
}
function fields(value:object,omit:readonly string[]=[]):Record<string,string>{
  // Separate digests make divergences attributable and avoid constructing
  // one additional giant string containing the entire installed world.
  return Object.fromEntries(Object.entries(value).filter(([key])=>!omit.includes(key))
    .map(([key,field])=>[key,hash(field)]));
}
function capture(seed:number){
  const started=performance.now();
  const world=buildWg8Wilderness(seed);
  const built=performance.now();
  const manifest=world.regionManifest!;
  expect(manifest.status).toBe('planned');
  const sim=new GameSimulation(seed,()=>world);
  expect(sim.startFinitePopulation('wg8-index-ab')).toBe(true);
  const snapshot=sim.snapshot();
  expect(snapshot.worldSeed).toBe(seed);
  expect(world.environmentObjects?.length).toBe(ENVIRONMENT_IDS.length);
  expect(snapshot.enemies.length).toBe(manifest.population.manifest.groups.reduce((n,g)=>n+g.members.length,0));
  expect(sim.restore(structuredClone(snapshot))).toBe(true);
  expect(sim.snapshot()).toEqual(snapshot);
  const installed=performance.now();
  return {seed,buildMs:Math.round(built-started),installMs:Math.round(installed-built),
    attempt:manifest.sites.selectedAttempt,population:snapshot.enemies.length,
    digests:{
      manifest:fields(manifest,['sites']),
      sites:fields(manifest.sites,['terrain']),
      terrain:fields(manifest.sites.terrain),
      world:fields(world,['regionManifest']),
      lineage:hash(routeCoverageEliteLineage(manifest)),
      snapshot:hash(snapshot),
    }};
}
it.runIf(count>0)('requires exact production content on every paired WG8 sweep root',()=>{
  const results:ReturnType<typeof capture>[]=[];
  for(let offset=0;offset<count;offset++){
    const seed=Math.imul(start+offset+1,0x85ebca6b)>>>0;
    try{results.push(capture(seed));}
    catch(error){throw new Error('WG8 differential root '+seed+' failed',{cause:error});}
    if((offset+1)%25===0||offset+1===count)
      console.log('WG8_INDEX_SWEEP_PROGRESS '+JSON.stringify({start,count,completed:offset+1,seed}));
  }
  expect(results).toHaveLength(count);
  writeFileSync('wg8-index-evidence.json',JSON.stringify({start,count,results}));
  console.log('WG8_INDEX_SWEEP_CAPTURE '+JSON.stringify({start,count,
    buildMs:results.reduce((n,r)=>n+r.buildMs,0),
    installMs:results.reduce((n,r)=>n+r.installMs,0)}));
},Math.max(120000,count*25000));
