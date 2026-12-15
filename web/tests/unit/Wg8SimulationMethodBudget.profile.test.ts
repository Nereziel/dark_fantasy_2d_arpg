// MIT — Exercise the installed WG8 story with ordinary game commands.
import { expect, it } from 'vitest';
import {mkdirSync,writeFileSync} from 'node:fs';
import { GameSimulation } from '../../src/game/core/GameSimulation';
import type { GameSnapshot, Point } from '../../src/game/core/types';
import { buildWg8Wilderness } from '../../src/game/world/wg8Wilderness';
import {RegionPopulationSession} from '../../src/game/world/regionPopulationSession';
import {RegionalAggroTracker} from '../../src/game/enemies/regionalAggro';

it.runIf(process.env.WG8_SIMULATION_PROFILE === '1')('profiles fixed steps throughout the actual WG8 campaign', () => {
  // Diagnostic-only instrumentation. Preserve the real campaign commands,
  // method receivers, argument order, return values and thrown errors.
  // Exclusive time subtracts nested profiled calls, not arbitrary estimates.
  type Counter={count:number;inclusiveMs:number;exclusiveMs:number;maxMs:number};
  type Phase={steps:number[];methods:Record<string,Counter>};
  const phases:Record<string,Phase>={};
  let active:Phase|undefined;
  const stack:{childMs:number}[]=[];
  const names=['step','currentStats','activeCombatUnits','tickEffects','tickCanonicalStatuses','syncLegacyStatuses',
    'tickElites','updateEnemyAI','updateMonsterTactics','updateHollowKing','updateMiniBoss','tickOwnedSummons',
    'tickProjectiles','tickWarriorTimeline','tickClassTimeline','tickMageZones','tickRogueTraps','tickCryptTraps',
    'discoverStoryLocations','observeExploration','activateNearbyWorldEvent','spawnOptionalMiniBosses','spawnMorrow',
    'pursueBasicWindup','followAttackApproach','follow','inSettlementSafety','resolveEnemyDamage','dealPlayerDamage'];
  const targets=[
    {prefix:'',proto:GameSimulation.prototype,names},
    {prefix:'region.',proto:RegionPopulationSession.prototype,names:['refresh','canEngage','routeBetween','routeTo','canReturnToSpawn','tryStep','returnHome']},
    {prefix:'aggro.',proto:RegionalAggroTracker.prototype,names:['update']}
  ];
  const originals:{proto:Record<string,unknown>;name:string;original:(...args:unknown[])=>unknown}[]=[];
  for(const target of targets){
    const proto=target.proto as unknown as Record<string,unknown>;
    for(const name of target.names){
      const original=proto[name];
      if(typeof original!=='function')throw Error('Missing profile method '+target.prefix+name);
      const fn=original as (...args:unknown[])=>unknown;
      originals.push({proto,name,original:fn});
      const key=target.prefix+name;
      proto[name]=function(this:unknown,...args:unknown[]){
        const phase=active;
        if(!phase)return fn.apply(this,args);
        const frame={childMs:0},parent=stack.at(-1),start=performance.now();
        stack.push(frame);
        try{return fn.apply(this,args);}
        finally{
          const elapsed=performance.now()-start;
          stack.pop();
          if(parent)parent.childMs+=elapsed;
          const counter=phase.methods[key]??={count:0,inclusiveMs:0,exclusiveMs:0,maxMs:0};
          counter.count++;counter.inclusiveMs+=elapsed;
          counter.exclusiveMs+=Math.max(0,elapsed-frame.childMs);
          counter.maxMs=Math.max(counter.maxMs,elapsed);
          if(key==='step')phase.steps.push(elapsed);
        }
      };
    }
  }
  type TacticsProbe=<T>(name:string,run:()=>T)=>T;
  const global=globalThis as typeof globalThis & {__wg8TacticsProbe?:TacticsProbe};
  global.__wg8TacticsProbe=<T>(name:string,run:()=>T):T=>{
    const phase=active;
    if(!phase)return run();
    const frame={childMs:0},parent=stack.at(-1),start=performance.now();
    stack.push(frame);
    try{return run();}
    finally{
      const elapsed=performance.now()-start;
      stack.pop();
      if(parent)parent.childMs+=elapsed;
      const key='tactics.'+name;
      const c=phase.methods[key]??={count:0,inclusiveMs:0,exclusiveMs:0,maxMs:0};
      c.count++;c.inclusiveMs+=elapsed;c.exclusiveMs+=Math.max(0,elapsed-frame.childMs);
      c.maxMs=Math.max(c.maxMs,elapsed);
    }
  };
  function measuredAdvance(game:GameSimulation,label:string,ms:number){
    const group=label==='approach Vesna'||label==='report ready'?'camp':
      label.startsWith('crypt_lord')||label.startsWith('crypt_')||label.includes('crypt')?'crypt':
      label==='morrow_gravebound'||/^(wg8|regional|starter|hunt)[-_/]/.test(label)?'combat':label;
    active=phases[group]??={steps:[],methods:{}};
    try{game.advance(ms);}
    finally{active=undefined;if(stack.length)throw Error('Unbalanced profile stack');}
  }
  try{
  const seed = 2246822507;
  const world = buildWg8Wilderness(seed);
  const region = world.regionManifest!;
  const game = new GameSimulation(seed, () => world);
  game.command({ type: 'createCharacter', seed, classId: 'PALADIN', characterId: 'char-' + 'a'.repeat(32) });
  expect(game.startFinitePopulation('wg8-campaign')).toBe(true);

  const story = (id: string) => game.character().questLedger?.quests.find(quest => quest.questId === id);
  const site = (id: string) => world.features.find(feature => feature.id === 'act1.' + id)!.position;
  const warden = world.campResidents!.find(resident => resident.id === 'warden_vesna')!;
  const crypt = world.dungeonEntrances!.find(entrance => entrance.id === 'crypt')!;

  function advanceUntil(label: string, done: (state: GameSnapshot) => boolean, update?: (state: GameSnapshot) => void) {
    for (let quarter = 0; quarter < 480; quarter++) {
      const state = game.snapshot(false);
      if (done(state)) return;
      expect(state.player.alive, label).toBe(true);
      update?.(state);
      for (let frame = 0; frame < 15; frame++) measuredAdvance(game,label,1000 / 60);
    }
    const state = game.snapshot(false);
    throw new Error(label + ' at ' + state.player.x + ', ' + state.player.y);
  }

  function defend(state: GameSnapshot): boolean {
    const hp = state.player.health / state.player.maxHealth;
    if (hp < 0.7 && (state.potions?.charges.healing ?? 0) > 0) game.command({ type: 'usePotion' });
    if (hp >= 0.8 || (state.paladinCooldowns?.healingLight ?? 0) > 0) return false;
    game.command({ type: 'paladinAbility', id: 'healingLight' });
    return true;
  }

  function walk(label: string, destination: Point) {
    game.command({ type: 'move', destination });
    advanceUntil(label, state => Math.hypot(state.player.x - destination.x, state.player.y - destination.y) < 20);
  }

  function fight(id: string) {
    expect(game.snapshot(false).enemies.some(unit => unit.actor.id === id), id).toBe(true);
    advanceUntil(id, state => state.enemies.some(unit => unit.actor.id === id && !unit.actor.alive), state => {
      if (!defend(state)) game.command({ type: 'attack', targetId: id });
    });
  }

  function talkToWarden() {
    game.command({ type: 'interactNpc', npcId: 'warden_vesna' });
    advanceUntil('approach Vesna', state =>
      Math.hypot(state.player.x - warden.position.x, state.player.y - warden.position.y) <= warden.interactionRange);
  }

  talkToWarden();
  game.command({ type: 'questAccept' });
  expect(story('ashes_at_gate')?.status).toBe('active');
  walk('starter pack', region.population.starter.anchor);
  for (const member of region.population.starter.members) fight(member.id);
  talkToWarden();
  game.command({ type: 'questTurnIn' });
  expect(story('trail_of_black_ash')?.status).toBe('active');

  walk('corruption site', site('corruption_site'));
  expect(story('blighted_pack')?.status).toBe('active');
  walk('blighted pack', region.population.hunt.anchor);
  for (const member of region.population.hunt.members) fight(member.id);
  expect(story('forgotten_graves')?.status).toBe('active');

  walk('graveyard', site('abandoned_graveyard'));
  expect(story('morrow_gravebound')?.status).toBe('active');
  walk('Morrow arena', region.population.morrow.spawn);
  fight('morrow_gravebound');
  walk('crypt evidence', site('evidence_lead'));
  game.command({ type: 'inspectStoryEvidence' });
  expect(story('crypt_descent')?.status).toBe('active');

  walk('crypt entrance', crypt.position);
  game.command({ type: 'usePortal' });
  advanceUntil('enter crypt', state => state.zone === 'crypt');
  const cryptRoster = game.snapshot(false).enemies;
  expect(cryptRoster).toHaveLength(6);
  for (const unit of cryptRoster) fight(unit.actor.id);
  expect(story('crypt_lord_fallen')?.status).toBe('completed');
  expect(story('vesnas_report')?.status).toBe('active');

  game.command({ type: 'usePortal' });
  advanceUntil('leave crypt', state => state.zone === 'wilderness');
  expect(game.snapshot(false).player).toMatchObject(crypt.returnPosition);
  talkToWarden();
  advanceUntil('report ready', () => story('vesnas_report')?.status === 'ready');
  game.command({ type: 'questTurnIn', questId: 'vesnas_report' });
  expect(story('vesnas_report')).toMatchObject({ status: 'completed', rewardClaimed: true });
  }finally{
    delete global.__wg8TacticsProbe;
    for(const {proto,name,original} of originals)proto[name]=original;
    const summary=Object.entries(phases).filter(([,p])=>p.steps.length).map(([name,p])=>{
      const sorted=[...p.steps].sort((a,b)=>a-b);
      const count=sorted.length,total=p.methods.step!.inclusiveMs;
      return {name,count,totalMs:total,meanMs:total/count,p50Ms:sorted[Math.floor((count-1)*.5)],
        p95Ms:sorted[Math.floor((count-1)*.95)],maxMs:sorted.at(-1),
        methods:Object.entries(p.methods).filter(([k])=>k!=='step').map(([name,m])=>({name,...m,
          callsPerStep:m.count/count,exclusiveMsPerStep:m.exclusiveMs/count})).sort((a,b)=>b.exclusiveMs-a.exclusiveMs)};
    });
    const combined:Record<string,Counter>={};
    for(const p of Object.values(phases))for(const [name,m] of Object.entries(p.methods)){
      const c=combined[name]??={count:0,inclusiveMs:0,exclusiveMs:0,maxMs:0};
      c.count+=m.count;c.inclusiveMs+=m.inclusiveMs;c.exclusiveMs+=m.exclusiveMs;c.maxMs=Math.max(c.maxMs,m.maxMs);
    }
    const totalSteps=combined.step?.count??0;
    expect(totalSteps).toBeGreaterThan(100);
    const report={reference:process.env.REFERENCE??'unverified',seed:2246822507,totalSteps,stepMeanMs:combined.step!.inclusiveMs/totalSteps,
      methods:Object.entries(combined).map(([name,m])=>({name,...m,callsPerStep:m.count/totalSteps,
        exclusiveMsPerStep:m.exclusiveMs/totalSteps})).sort((a,b)=>b.exclusiveMs-a.exclusiveMs),phases:summary,
      note:'Node CPU wall time of actual deterministic campaign. Nested exclusive attribution; diagnostic overhead present. Does not measure browser or GPU FPS. Aggro changes can alter the campaign trace and step count; not an exact paired performance comparison.'};
    mkdirSync('simulation-method-budget',{recursive:true});
    writeFileSync('simulation-method-budget/report.json',JSON.stringify(report,null,2));
    console.log('WG8_SIMULATION_METHOD_BUDGET '+JSON.stringify({...report,phases:summary.map(({methods,...p})=>({...p,methods:methods.slice(0,8)}))}));
  }
}, 240_000);
