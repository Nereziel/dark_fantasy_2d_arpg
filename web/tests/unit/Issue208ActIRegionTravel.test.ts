// MIT — #208 long-distance routing on verified regional roads.
import { describe, expect, it } from 'vitest';
import { buildActIRegionSiteCandidate } from '../../src/game/world/actIRegionSites';
import { planActIRegionManifest } from '../../src/game/world/actIRegionManifest';
import { createActIRegionTravelPlanner } from '../../src/game/world/actIRegionTravel';
import { ACTOR_RADIUS, createZoneNavigation } from '../../src/game/world/navigation';

describe('#208 regional travel routing', () => {
  it('uses the existing trade graph for a long trip and preserves exact collision and endpoints', () => {
    const candidate = buildActIRegionSiteCandidate(2246822507, {
      cellSize: 20, bedCellSize: 20, settlementMode: 'native-pads'
    });
    const manifest = planActIRegionManifest(candidate, 3);
    if (manifest.status !== 'planned') throw Error(manifest.stage + ': ' + manifest.reason);
    const planner = createActIRegionTravelPlanner(manifest);
    const sites = manifest.sites.sitePlan.sites;
    const obstacles = [...manifest.sites.terrain.surface.barriers,
      ...sites.flatMap(site => site.settlementPads?.buildings.map(building => building.obstacle) ?? [])];
    const nav = createZoneNavigation(manifest.sites.bounds, obstacles);
    const camp = sites.find(site => site.id === 'camp')!.point;
    const villages = sites.filter(site => site.kind === 'settlement' && site.id !== 'camp');
    let roadTrips = 0;
    for (const village of villages) {
      const outward = planner.plan(camp, village.point);
      if (outward.kind === 'roads') roadTrips++;
      expect(outward.points.at(-1)).toEqual(village.point);
      expect(outward.points.every((point, i, route) =>
        nav.movementSegmentClear(i === 0 ? camp : route[i - 1]!, point, obstacles, ACTOR_RADIUS))).toBe(true);
      const back = planner.plan(village.point, camp);
      expect(back.points.at(-1)).toEqual(camp);
      expect(planner.plan(camp, village.point)).toEqual(outward);
    }
    expect(roadTrips).toBeGreaterThan(0);
    expect(planner.plan(camp, camp)).toEqual({ kind: 'direct', points: [camp] });
    expect(planner.plan(camp, { x: -1, y: -1 })).toEqual({ kind: 'unreachable', points: [] });
  }, 30000);
});
