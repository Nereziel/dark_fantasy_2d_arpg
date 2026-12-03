// MIT — #208 composed candidate manifest.
import { describe, expect, it } from 'vitest';
import { buildActIRegionSiteCandidate } from '../../src/game/world/actIRegionSites';
import { planActIRegionManifest } from '../../src/game/world/actIRegionManifest';

const options = { cellSize: 20, bedCellSize: 20, settlementMode: 'native-pads' } as const;

describe('#208 composed Act I region', () => {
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
