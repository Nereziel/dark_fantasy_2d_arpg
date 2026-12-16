// MIT — Exercise the installed WG8 story with ordinary game commands.
import { expect, it } from 'vitest';
import {createHash} from 'node:crypto';
import {mkdirSync,writeFileSync} from 'node:fs';
import { GameSimulation } from '../../src/game/core/GameSimulation';
import type { GameSnapshot, Point } from '../../src/game/core/types';
import { buildWg8Wilderness } from '../../src/game/world/wg8Wilderness';

it.runIf(process.env.WG8_ALLY_PROFILE==='1')('compares exact natural WG8 campaign traces and tactical ally geometry work',()=>{
  type Count={calls:number;ms:number};
  const counts:Record<string,Count>={};
  const phases:Record<string,{frames:number;ms:number}>={};
  const trace:{label:string;quarter:number;hash:string}[]=[];
  const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const proto=GameSimulation.prototype as unknown as {updateMonsterTactics:(...args:unknown[])=>unknown};
  const original=proto.updateMonsterTactics;
  proto.updateMonsterTactics=function(this:GameSimulation,...args:unknown[]){
    const start=performance.now();
    try{return original.apply(this,args);}
    finally{
      const c=counts.tactics??={calls:0,ms:0};c.calls++;c.ms+=performance.now()-start;
    }
  };
  type AllyProbe=<T>(name:string,run:()=>T)=>T;
  const global=globalThis as typeof globalThis & {__wg8AllyProbe?:AllyProbe};
  global.__wg8AllyProbe=<T>(name:string,run:()=>T):T=>{
    const start=performance.now();
    try{return run();}
    finally{
      const c=counts[name]??={calls:0,ms:0};c.calls++;c.ms+=performance.now()-start;
    }
  };
  try {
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
      trace.push({label,quarter,hash:hash({state,events:(game as unknown as {events:readonly unknown[]}).events})});
      if (done(state)) return;
      expect(state.player.alive, label).toBe(true);
      update?.(state);
      const start=performance.now();
      for (let frame = 0; frame < 15; frame++) game.advance(1000 / 60);
      const phase=phases[label]??={frames:0,ms:0};phase.frames+=15;phase.ms+=performance.now()-start;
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
    const final=hash({snapshot:game.snapshot(),character:game.character(),events:(game as unknown as {events:readonly unknown[]}).events});
    const frames=Object.values(phases).reduce((n,p)=>n+p.frames,0);
    const advanceMs=Object.values(phases).reduce((n,p)=>n+p.ms,0);
    const tacticsCalls=counts.tactics?.calls??0;
    expect(frames).toBeGreaterThan(10000);expect(trace.length).toBeGreaterThan(500);expect(tacticsCalls).toBeGreaterThan(10000);
    const name=process.env.WG8_ALLY_RUN??'unlabeled';
    const report={name,seed,frames,advanceMs,meanAdvanceMs:advanceMs/frames,tacticsCalls,counts,phases,trace,final};
    mkdirSync('ally-budget',{recursive:true});
    writeFileSync('ally-budget/'+name+'.json',JSON.stringify(report,null,2));
    console.log('WG8_ALLY_TRIAL '+JSON.stringify({name,frames,advanceMs,tacticsCalls,counts,checkpoints:trace.length,final}));
  } finally {proto.updateMonsterTactics=original;delete global.__wg8AllyProbe;}
},240_000);
