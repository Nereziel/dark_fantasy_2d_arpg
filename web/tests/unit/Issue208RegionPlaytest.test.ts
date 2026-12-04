// MIT — WG8 playtest startup, verified movement and world-scoped restoration.
import { beforeAll, describe, expect, it } from 'vitest';
import { ACT_I_WG8_CANDIDATE_OPTIONS, generateActIRegionManifest } from '../../src/game/world/actIRegionManifest';
import { createRegionPlaytest } from '../../src/dev/regionPlaytestSession';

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
});
