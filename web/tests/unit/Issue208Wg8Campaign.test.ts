// MIT — Exercise the installed WG8 story with ordinary game commands.
import { expect, it } from 'vitest';
import { GameSimulation } from '../../src/game/core/GameSimulation';
import type { GameSnapshot, Point } from '../../src/game/core/types';
import { buildWg8Wilderness } from '../../src/game/world/wg8Wilderness';

it.runIf(process.env.ACT_I_WG8_CAMPAIGN === '1')('completes Act I in the installed WG8 wilderness', () => {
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
      for (let frame = 0; frame < 15; frame++) game.advance(1000 / 60);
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
}, 180_000);
