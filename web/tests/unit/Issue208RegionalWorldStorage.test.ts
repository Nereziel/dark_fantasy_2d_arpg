// MIT — #208 WG1d2o: persistence boundary for an expanded regional fixture.
// Synthetic full exploration represents the storage budget, not gameplay reveal.
import { beforeAll, describe, expect, it } from 'vitest';
import { GameSimulation } from '../../src/game/core/GameSimulation';
import type { WorldSessionProgress } from '../../src/game/core/types';
import { createRegionSpatialContext } from '../../src/game/world/areaSpatialContext';
import type { MapWorldInput } from '../../src/game/world/mapDiscovery';
import { buildWilderness, type WildernessRuntimeWorld } from '../../src/game/world/wildernessRuntime';
import type { TerrainTile } from '../../src/game/world/wildernessTerrain';
import { getTownManifest } from '../../src/game/world/townManifest';
import { createWorldRecord, readWorldRecord } from '../../src/persistence/WorldProgressRepository';

const bounds = { width: 6600, height: 4200 };
const far = { x: 6500, y: 4100 };
const hero = 'char-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const otherHero = 'char-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
let region: ReturnType<typeof createRegionSpatialContext>;
let world: WildernessRuntimeWorld;
let input: MapWorldInput;
let index: ReturnType<typeof region.chunks.createChunkIndex>;
let progress: WorldSessionProgress;

beforeAll(() => {
  const legacy = buildWilderness(42);
  const oldTiles = new Map(legacy.terrain.tiles.map(tile => [tile.x + '/' + tile.y, tile]));
  const tiles: TerrainTile[] = [];
  for (let y = 0; y < bounds.height; y += 80) for (let x = 0; x < bounds.width; x += 80) {
    const prior = oldTiles.get(x + '/' + y);
    tiles.push({ x, y, width: Math.min(80, bounds.width - x), height: Math.min(80, bounds.height - y),
      terrainId: prior?.terrainId ?? 'dark_grass', variant: prior?.variant ?? 0 });
  }
  const poi = legacy.features.find(feature => !feature.mandatory)!;
  world = { ...legacy, terrain: { ...legacy.terrain, ...bounds, tiles },
    features: legacy.features.map(feature => feature.id === poi.id
      ? { ...feature, position: far } : feature) };
  region = createRegionSpatialContext(bounds, world.layout.camp, 2);
  const waypoint = getTownManifest().find(entry => entry.role === 'waypoint')!;
  input = { seed: 42, worldInstanceId: 'world-42-hero', features: world.features,
    waypoints: [{ id: 'town.waypoint', position: waypoint.position, presentationKey: waypoint.nameKey }] };
  index = region.chunks.createChunkIndex(world);
  const initial = region.map.createMapDiscovery(input, far, 80);
  if (!initial.ok) throw Error(initial.error);
  const projection = region.map.projectMap(initial.value, input, far);
  if (!projection.ok) throw Error(projection.error);
  const mapDiscovery = {
    ...initial.value,
    revealedCells: projection.value.cells.map(cell => cell.id),
    discoveredLandmarkIds: input.features.map(feature => feature.id).sort(),
    discoveredWaypointIds: ['town.waypoint'], activatedWaypointIds: ['town.waypoint']
  };
  const ledger = region.chunks.createWorldFactLedger(index, 'hero');
  // Size the record using all actual fact targets from this fixture's manifest.
  // This is a serialization fixture, not a claim that every reward was earned.
  const entries = index.factTargets.map(target => region.chunks.makeWorldFact(
    index, ledger.worldInstanceId, target.kind, target.entityId));
  progress = { version: 1, seed: 42, mapDiscovery, worldFacts: { ...ledger, entries } };
});

const raw = () => ({ format: 1, characterId: hero, progress: structuredClone(progress) });

describe('#208 regional world-record storage', () => {
  it('round-trips fully explored 6600x4200 geometry and all fixture fact targets within the existing format and budget', () => {
    expect(progress.mapDiscovery.revealedCells).toHaveLength(4399);
    expect(progress.mapDiscovery.revealedCells.at(-1)).toBe('fog/82/52');
    expect(index.chunks).toHaveLength(187);
    expect(progress.worldFacts.entries.length).toBeGreaterThan(0);
    expect(progress.worldFacts.entries.some(fact => fact.chunkId === 'wilderness/16/10')).toBe(true);
    expect(region.map.validateMapDiscovery(progress.mapDiscovery, input)).toBe(true);
    expect(region.chunks.validateWorldFactLedger(index, progress.worldFacts)).toBe(true);
    const before = JSON.stringify(progress);
    const record = createWorldRecord(progress, hero);
    expect(record?.format).toBe(1);
    expect(record).toEqual(raw());
    // Report the actual fixture budget to CI; retain the strict storage cap.
    console.log('[regional-storage] ' + JSON.stringify({
      cells: progress.mapDiscovery.revealedCells.length, chunks: index.chunks.length,
      landmarks: progress.mapDiscovery.discoveredLandmarkIds.length,
      facts: progress.worldFacts.entries.length, recordChars: JSON.stringify(record).length,
      cap: 120000
    }));
    expect(JSON.stringify(record).length).toBeLessThan(120000);
    const decoded = readWorldRecord(record, hero);
    expect(decoded).toEqual(progress);
    expect(decoded).not.toBe(progress);
    expect(decoded?.mapDiscovery.revealedCells).not.toBe(progress.mapDiscovery.revealedCells);
    expect(JSON.stringify(progress)).toBe(before);
  });

  it('decodes structurally without granting authority to a different seed, instance, version or manifest', () => {
    const decoded = readWorldRecord(raw(), hero);
    expect(decoded).not.toBeNull();
    expect(region.map.restoreMapDiscovery(decoded!.mapDiscovery, input))
      .toEqual({ ok: true, value: progress.mapDiscovery });
    expect(region.map.restoreMapDiscovery(decoded!.mapDiscovery, { ...input, worldInstanceId: 'other-instance' }).ok).toBe(false);
    expect(region.map.restoreMapDiscovery(decoded!.mapDiscovery, { ...input, seed: 43 }).ok).toBe(false);
    const differentVersion = createRegionSpatialContext(bounds, world.layout.camp, 3);
    expect(differentVersion.map.restoreMapDiscovery(decoded!.mapDiscovery, input).ok).toBe(false);
    const shifted = { ...input, features: input.features.map(feature =>
      feature.position.x === far.x && feature.position.y === far.y
        ? { ...feature, position: { x: far.x - 80, y: far.y } } : feature) };
    expect(region.map.restoreMapDiscovery(decoded!.mapDiscovery, shifted).ok).toBe(false);
    // The real current runtime still owns the original region. A structurally
    // valid larger record must not overwrite its map, facts or character.
    const sim = new GameSimulation(42);
    const original = sim.worldProgress();
    const character = sim.character();
    expect(sim.restoreWorldProgress(decoded!)).toBe(false);
    expect(sim.worldProgress()).toEqual(original);
    expect(sim.character()).toEqual(character);
  });

  it('preserves the record limit, per-character isolation, and seed checks', () => {
    expect(readWorldRecord(raw(), otherHero)).toBeNull();
    expect(readWorldRecord({ ...raw(), format: 2 }, hero)).toBeNull();
    const wrongSeed = raw(); wrongSeed.progress.seed = 43;
    expect(readWorldRecord(wrongSeed, hero)).toBeNull();
    const wrongLedger = raw(); wrongLedger.progress.worldFacts = {
      ...wrongLedger.progress.worldFacts, worldSeed: 43 };
    expect(readWorldRecord(wrongLedger, hero)).toBeNull();
    expect(readWorldRecord({ ...raw(), padding: 'x'.repeat(120000) }, hero)).toBeNull();
    // Legacy storage is still valid; no new format or character migration.
    const sim = new GameSimulation(42);
    expect(readWorldRecord(createWorldRecord(sim.worldProgress()!, hero), hero)).toEqual(sim.worldProgress());
  });

  it.each([
    { width: 0, height: 4200 }, { width: -1, height: 4200 },
    { width: 6600.5, height: 4200 }, { width: NaN, height: 4200 },
    { width: Infinity, height: 4200 }, { width: 6600, height: 0 },
    { width: 20000, height: 20000 }, { width: 9007199254740992, height: 4200 }
  ])('rejects invalid or excessive stored dimensions %j', extent => {
    const record = raw();
    record.progress.mapDiscovery = { ...record.progress.mapDiscovery, ...extent };
    expect(readWorldRecord(record, hero)).toBeNull();
  });

  it('rejects forged cells, noncanonical ordering and positions outside their own area', () => {
    const map = progress.mapDiscovery;
    const malformed = [
      { ...map, revealedCells: [...map.revealedCells, 'fog/83/52'] },
      { ...map, revealedCells: [...map.revealedCells, 'fog/82/53'] },
      { ...map, revealedCells: [map.revealedCells[0]!, ...map.revealedCells] },
      { ...map, revealedCells: [...map.revealedCells].reverse() },
      { ...map, lastObservedPosition: { x: 6600, y: 4100 } },
      { ...map, lastObservedPosition: { x: 6500, y: 4200 } },
      { ...map, revealedCells: ['fog/0/0'] },
      { ...map, worldFingerprint: 'forged' },
      { ...map, activatedWaypointIds: ['town.unknown'] },
      { ...map, discoveredLandmarkIds: ['__proto__'] },
      { ...map, cellSize: 40 }
    ];
    for (const mapDiscovery of malformed) {
      expect(readWorldRecord({ ...raw(), progress: { ...progress, mapDiscovery } }, hero)).toBeNull();
    }
  });
});
