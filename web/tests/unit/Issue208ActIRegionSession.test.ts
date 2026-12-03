// MIT — #208 composed candidate session startup.
import { describe, expect, it } from 'vitest';
import { buildActIRegionSiteCandidate } from '../../src/game/world/actIRegionSites';
import { planActIRegionManifest } from '../../src/game/world/actIRegionManifest';
import { createActIRegionSession } from '../../src/game/world/actIRegionSession';

describe('#208 prepared region session', () => {
  it('initializes one owning population, map, terrain projection and travel planner', () => {
    const candidate = buildActIRegionSiteCandidate(2246822507, {
      cellSize: 20, bedCellSize: 20, settlementMode: 'native-pads'
    });
    const manifest = planActIRegionManifest(candidate, 3);
    if (manifest.status !== 'planned') throw Error(manifest.stage + ': ' + manifest.reason);
    const session = createActIRegionSession(manifest, 'region-candidate', 180);
    if (session.status !== 'ready') throw Error(session.reason);
    expect(session.population.plan).toBe(manifest.population);
    expect(session.population.allUnits().every(unit => unit.actor.level === 3)).toBe(true);
    const { camp } = session.map;
    expect(session.map.initial.worldSeed).toBe(manifest.sites.worldSeed);
    expect(session.map.initial.lastObservedPosition).toEqual(camp);
    expect(session.map.initial.revealedCells.length).toBeGreaterThan(0);
    expect(session.terrain.project(camp)?.blocked).toBe(false);
    expect(session.travel.plan(camp, camp).kind).toBe('direct');

    const frame = session.encounters.stepFrame({
      activation: { player: camp, visible: { minX: camp.x - 100, maxX: camp.x + 100,
        minY: camp.y - 100, maxY: camp.y + 100 } },
      target: null, morrowQuestActive: false, deltaSeconds: .1
    });
    expect(frame.activeEventId).toBeNull();
    expect(frame.memberAttacks).toEqual([]);
    expect(createActIRegionSession({ ...manifest }, 'detached', 180))
      .toEqual({ status: 'rejected', reason: 'detached-plan' });
  }, 30000);
});
