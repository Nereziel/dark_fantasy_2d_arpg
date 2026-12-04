// MIT — WG8 playtest startup, verified movement and world-scoped restoration.
import { beforeAll, describe, expect, it } from 'vitest';
import { ACT_I_WG8_CANDIDATE_OPTIONS, generateActIRegionManifest } from '../../src/game/world/actIRegionManifest';
import { createRegionPlaytest } from '../../src/dev/regionPlaytestSession';
import { FIRST_QUEST_ID, QUEST_REQUIRED_KILLS, QUEST_REWARD_GOLD, QUEST_REWARD_XP } from '../../src/game/quests/firstQuest';

const seed = 2246822507;
let manifest: ReturnType<typeof generateActIRegionManifest>;

beforeAll(() => {
  manifest = generateActIRegionManifest(seed, 3, ACT_I_WG8_CANDIDATE_OPTIONS);
}, 30_000);

describe('WG8 region playtest', () => {
  it('walks an owning route and restores its exact position and fog', () => {
    const world = createRegionPlaytest(manifest);
    if (!world) throw Error('Expected a WG8 session');
    const initial = world.checkpoint();
    expect(initial.position).toEqual(world.landmarks.find(site => site.id === 'camp')?.point);
    const village = world.landmarks.find(site => site.id === 'north-village');
    if (!village) throw Error('Missing north village');
    expect(world.moveTo(village.point)).toBe(true);
    for (let i = 0; i < 80; i++) world.step();
    const saved = world.checkpoint();
    expect(saved.position).not.toEqual(initial.position);
    expect(saved.discovery.revealedCells.length).toBeGreaterThan(initial.discovery.revealedCells.length);
    expect(createRegionPlaytest(manifest, JSON.parse(JSON.stringify(saved)))?.checkpoint()).toEqual(saved);
  });

  it('rejects invalid movement and detached checkpoints', () => {
    const world = createRegionPlaytest(manifest);
    if (!world) throw Error('Expected a WG8 session');
    const initial = world.checkpoint();
    expect(world.moveTo({ x: -1, y: 0 })).toBe(false);
    world.step();
    expect(world.checkpoint()).toEqual(initial);
    expect(createRegionPlaytest(manifest, { ...initial, seed: seed + 1 })).toBeNull();
    expect(createRegionPlaytest(manifest, { ...initial, position: { x: 0, y: 0 } })).toBeNull();
    expect(createRegionPlaytest(manifest, { ...initial, discovery: null })).toBeNull();
  });

  it('resolves the finite starter fight and dispatches no attack beyond reach', () => {
    const world = createRegionPlaytest(manifest);
    if (!world) throw Error('Expected a WG8 session');
    expect(world.attack()).toBe(false);
    expect(world.beginCombat()).toBe(true);
    expect(world.attack()).toBe(false);
    const opening = world.combatView()!;
    expect(opening.remaining).toBeGreaterThan(0);
    expect(world.beginCombat()).toBe(false);
    for (let frame = 0; frame < 1000 && world.combatView()?.status === 'active'; frame++) {
      world.step();
      world.attack();
    }
    const result = world.combatView();
    expect(result).toMatchObject({ status: 'won', remaining: 0 });
    expect(result!.health).toBeLessThan(opening.health);
    expect(world.attack()).toBe(false);
    expect(world.questView()).toMatchObject({ status: 'available', defeated: 0, canVisit: false });
  });

  it('turns in the starter quest and counts the generated corruption site only after the trail unlocks', () => {
    const world = createRegionPlaytest(manifest);
    if (!world) throw Error('Expected a WG8 session');
    if (manifest.status !== 'planned') throw Error('Expected an owning region manifest');
    const binding = manifest.story.story.find(site => site.contract.questId === 'trail_of_black_ash');
    if (!binding) throw Error('Expected the generated corruption site');
    expect(world.questView()).toMatchObject({ status: 'available', defeated: 0, reward: null });
    expect(world.moveTo(binding.position)).toBe(true);
    while (world.step()) { /* Visit before the quest is active. */ }
    expect(world.questView().trail).toBeNull();
    const village = world.landmarks.find(site => site.id === 'north-village');
    if (!village) throw Error('Missing north village');
    expect(world.moveTo(village.point)).toBe(true);
    for (let frame = 0; frame < 80; frame++) world.step();
    expect(world.talkToVesna()).toBe(false);
    expect(world.moveTo(world.vesna.approach)).toBe(true);
    while (world.step()) { /* Follow the planned route. */ }
    expect(world.talkToVesna()).toBe(true);
    expect(world.canSave()).toBe(false);
    expect(world.questView()).toMatchObject({ status: 'active', defeated: 0 });
    expect(world.talkToVesna()).toBe(false);
    expect(world.beginCombat()).toBe(true);
    for (let frame = 0; frame < 1000 && world.combatView()?.status === 'active'; frame++) {
      world.step();
      world.attack();
    }
    expect(world.questView()).toMatchObject({ status: 'ready', defeated: QUEST_REQUIRED_KILLS, reward: null });
    expect(world.talkToVesna()).toBe(false);
    expect(world.moveTo(world.vesna.approach)).toBe(true);
    while (world.step()) { /* Return to the generated camp. */ }
    expect(world.talkToVesna()).toBe(true);
    expect(world.questView()).toMatchObject({
      status: 'completed', reward: { questId: FIRST_QUEST_ID, gold: QUEST_REWARD_GOLD, xp: QUEST_REWARD_XP }
    });
    expect(world.talkToVesna()).toBe(false);
    expect(world.questView().trail).toEqual({ status: 'active', reward: null });
    expect(world.corruptionSite).toEqual(binding.position);
    expect(world.moveTo(world.corruptionSite)).toBe(true);
    while (world.step()) { /* Reach the owning corruption site. */ }
    const completed = {
      status: 'completed', reward: { questId: 'trail_of_black_ash', gold: 45, xp: 60 }
    };
    expect(world.questView().trail).toEqual(completed);
    for (let frame = 0; frame < 5; frame++) world.step();
    expect(world.questView().trail).toEqual(completed);
  });
});
