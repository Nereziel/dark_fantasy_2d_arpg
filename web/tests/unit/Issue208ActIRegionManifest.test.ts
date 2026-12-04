// MIT — #208 composed candidate manifest.
import { describe, expect, it, vi } from 'vitest';
import { buildActIRegionSiteCandidate } from '../../src/game/world/actIRegionSites';
import { ACT_I_WG8_CANDIDATE_OPTIONS, generateActIRegionManifest, ownsActIRegionManifest,
  planActIRegionManifest } from '../../src/game/world/actIRegionManifest';
import * as navigation from '../../src/game/world/navigation';
import { planActIRegionDungeonLinks } from '../../src/game/world/regionDungeonLinks';
import { planRegionStoryServices } from '../../src/game/world/regionStoryServices';

const options = { cellSize: 20, bedCellSize: 20, settlementMode: 'native-pads' } as const;

describe('#208 composed Act I region', () => {
  it('provides the immutable obstacles needed to index story movement checks', () => {
    const sites = buildActIRegionSiteCandidate(2246822507, { ...ACT_I_WG8_CANDIDATE_OPTIONS, maxAttempts: 1 });
    const links = planActIRegionDungeonLinks(sites);
    expect(links.status).toBe('planned');
    const createNavigation = vi.spyOn(navigation, 'createZoneNavigation');
    try {
      expect(planRegionStoryServices(sites, links).status).toBe('planned');
      expect(createNavigation.mock.calls.some(([, walls]) =>
        walls && walls.length >= 32 && Object.isFrozen(walls) && walls.every(Object.isFrozen)
      )).toBe(true);
    } finally {
      createNavigation.mockRestore();
    }
  }, 30000);

  it('uses the owning terrain and preserves story, dungeon, event and population identities', () => {
    const candidate = buildActIRegionSiteCandidate(2246822507, options);
    if (candidate.status !== 'accepted') throw Error('Reference region rejected');
    const plan = planActIRegionManifest(candidate, 3);
    if (plan.status !== 'planned') throw Error('Reference manifest rejected: ' + plan.stage + ' ' + plan.reason);

    expect(plan.sites).toBe(candidate);
    expect(plan.population.manifest.seed).toBe(candidate.worldSeed);
    expect(plan.population.terrainSeed).toBe(candidate.terrainSeed);
    expect(plan.dungeons.map(d => d.link.entrance.id).sort()).toEqual(['cave', 'crypt', 'mine']);
    for (const { link, content } of plan.dungeons) {
      expect(content.worldSeed).toBe(candidate.worldSeed);
      expect(content.dungeonId).toBe(link.entrance.id);
      expect(link.interiorEntry).toEqual(link.interior.playerSpawn);
    }
    expect(plan.story).toMatchObject({ status: 'planned', worldSeed: candidate.worldSeed });
    expect(plan.field.objects).toHaveLength(2);
    expect(plan.events.events).toHaveLength(2);
    expect(plan.population.starter.id).toBe('quest-starter-pack');
    expect(plan.population.morrow.id).toBe('morrow_gravebound');
  }, 30000);

  it('reports the rejected stage without publishing an installable manifest', () => {
    const candidate = buildActIRegionSiteCandidate(397355436, options);
    expect(candidate.status).toBe('rejected');
    expect(planActIRegionManifest(candidate, 3)).toEqual({
      status: 'rejected', stage: 'sites', reason: 'site-attempt-budget-exhausted'
    });
    expect(() => planActIRegionManifest(candidate, 0)).toThrow(RangeError);
  }, 30000);

  it('recovers a required settlement within the existing tolerance cap and validates the whole manifest', () => {
    const root = 397355436;
    const recovered = buildActIRegionSiteCandidate(root, { ...options, settlementSearch: 'bounded-wider' });
    if (recovered.status !== 'accepted') throw Error(recovered.reason);
    const attempt = recovered.attempts[recovered.selectedAttempt]!;
    expect(attempt.widerSettlements).toEqual({ authoredMissing: ['north-village'] });
    expect(recovered.worldSeed).toBe(root);
    expect(recovered.sitePlan.sites.find(s => s.id === 'north-village')?.displacement).toBeGreaterThan(960);
    expect(recovered.sitePlan.sites.find(s => s.id === 'north-village')?.displacement).toBeLessThanOrEqual(1280);
    const plan = planActIRegionManifest(recovered, 3);
    if (plan.status === 'rejected') throw Error(plan.stage + ': ' + plan.reason);
    const detached = { ...recovered, attempts: recovered.attempts.map(row => ({ ...row, widerSettlements: undefined })) };
    expect(planActIRegionManifest(detached, 3)).toMatchObject({ status: 'rejected', stage: 'dungeon-links' });
  }, 30000);

  it('keeps already successful authored site placement when the wider search is allowed', () => {
    const root = 2445500225;
    const baseline = buildActIRegionSiteCandidate(root, options);
    expect(baseline.status).toBe('accepted');
    expect(buildActIRegionSiteCandidate(root, { ...options, settlementSearch: 'bounded-wider' })).toEqual(baseline);
  }, 30000);
});

describe('#208 complete region generation', () => {
  const sweepOptions = {
    ...options, settlementMode: 'mixed-dry-pads', settlementSearch: 'bounded-wider', maxAttempts: 4
  } as const;

  it('tries another terrain when the first site plan cannot connect the road network', () => {
    const root = 3590773815;
    const first = buildActIRegionSiteCandidate(root, sweepOptions);
    if (first.status !== 'accepted') throw Error('Expected sites on the first terrain');
    expect(planActIRegionManifest(first, 3)).toMatchObject({ status: 'rejected', stage: 'roads' });

    const generated = generateActIRegionManifest(root, 3, sweepOptions);
    expect(ownsActIRegionManifest(generated)).toBe(true);
    expect(generated).toMatchObject({ status: 'planned', sites: { worldSeed: root } });
    if (generated.status !== 'planned') throw Error(generated.reason);
    expect(generated.sites.terrainSeed).not.toBe(first.terrainSeed);
  }, 30000);

  it('reports both exhausted search and rejected content without a partial manifest', () => {
    const root = 3590773815;
    const first = buildActIRegionSiteCandidate(root, sweepOptions);
    if (first.status !== 'accepted') throw Error('Expected sites on the first terrain');
    const failure = generateActIRegionManifest(root, 3, { ...sweepOptions, maxAttempts: first.selectedAttempt + 1 });
    expect(failure).toMatchObject({
      status: 'rejected', stage: 'roads', reason: 'disconnected',
      manifestAttempts: [{ terrainSeed: first.terrainSeed, stage: 'roads', reason: 'disconnected' }]
    });
    expect(ownsActIRegionManifest(failure)).toBe(false);
    expect(failure).not.toHaveProperty('sites');
    if (failure.status !== 'rejected') throw Error('Expected rejected manifest');
    expect(failure.siteAttempts).toHaveLength(first.selectedAttempt + 1);

    const missingSites = generateActIRegionManifest(root, 3, {
      ...sweepOptions, maxAttempts: 1, bounds: { width: 480, height: 240 }
    });
    expect(missingSites).toMatchObject({
      status: 'rejected', stage: 'sites', reason: 'site-attempt-budget-exhausted',
      siteAttempts: [{ terrainSeed: root, failure: 'no-local-candidate' }],
      manifestAttempts: []
    });
  }, 30000);
});

describe('#208 larger region acceptance budget', () => {
  const fullOptions = ACT_I_WG8_CANDIDATE_OPTIONS;

  it('can accept a complete larger region after the first four terrain attempts', () => {
    const root = 2322765007;
    expect(() => generateActIRegionManifest(root, 3, { ...fullOptions, maxAttempts: 13 })).toThrow(RangeError);
    expect(generateActIRegionManifest(root, 3, { ...fullOptions, maxAttempts: 4 }))
      .toMatchObject({ status: 'rejected', stage: 'sites' });

    const generated = generateActIRegionManifest(root, 3, fullOptions);
    if (!ownsActIRegionManifest(generated)) throw Error('Expected a complete region');
    expect(generated.sites.bounds).toEqual(fullOptions.bounds);
    expect(generated.sites.worldSeed).toBe(root);
    expect(generated.sites.selectedAttempt).toBeGreaterThanOrEqual(4);
    expect(generated.sites.attempts.length).toBeLessThanOrEqual(12);
    expect(generated.population.terrainSeed).toBe(generated.sites.terrainSeed);
  }, 60000);

  it('preserves a wider settlement placement accepted in the initial four attempts', () => {
    const root = 534665545;
    const first = generateActIRegionManifest(root, 3, { ...fullOptions, maxAttempts: 4 });
    if (!ownsActIRegionManifest(first)) throw Error('Expected the original region');
    expect(first.sites.attempts[first.sites.selectedAttempt]?.widerSettlements).toBeDefined();
    const extended = generateActIRegionManifest(root, 3, fullOptions);
    expect(extended).toEqual(first);
  }, 60000);
});
