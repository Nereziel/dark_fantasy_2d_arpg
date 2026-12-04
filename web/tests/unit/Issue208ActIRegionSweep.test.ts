// MIT — explicit strict acceptance sweep for the composed candidate region.
import { expect, it } from 'vitest';
import { buildActIRegionSiteCandidate } from '../../src/game/world/actIRegionSites';
import { planActIRegionManifest } from '../../src/game/world/actIRegionManifest';

const start = Number(process.env.ACT_I_CANDIDATE_SWEEP_START ?? 0);
const count = Number(process.env.ACT_I_CANDIDATE_SWEEP_COUNT ?? 0);
if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(count) ||
  count < 0 || count > 250 || start + count > 0x100000000) {
  throw new RangeError('Invalid Act I candidate sweep range');
}

it.runIf(count > 0)('requires a complete manifest for every selected Act I root', () => {
  const failures: {
    seed: number;
    stage: string;
    reason: string;
    objectId?: string;
    terrainSeed?: number;
    attempts?: { terrainSeed: number; reason: string | null; missing: string[] }[];
  }[] = [];
  for (let offset = 0; offset < count; offset++) {
    const seed = Math.imul(start + offset + 1, 0x85ebca6b) >>> 0;
    const sites = buildActIRegionSiteCandidate(seed, {
      cellSize: 20, bedCellSize: 20, settlementMode: 'mixed-dry-pads',
      settlementSearch: 'bounded-wider', maxAttempts: 4
    });
    const manifest = planActIRegionManifest(sites, 3);
    if (manifest.status === 'rejected') {
      failures.push({
        seed,
        stage: manifest.stage,
        reason: manifest.reason,
        ...(manifest.objectId ? { objectId: manifest.objectId } : {}),
        ...(sites.status === 'accepted' ? { terrainSeed: sites.terrainSeed } : {
          attempts: sites.attempts.map(attempt => ({
            terrainSeed: attempt.terrainSeed,
            reason: attempt.failure,
            missing: attempt.evidence.filter(site => site.localCount === 0).map(site => site.id)
          }))
        })
      });
    }
  }
  console.log(JSON.stringify({ start, count, planned: count - failures.length, failures }));
  expect(failures).toEqual([]);
}, Math.max(120_000, count * 12_000));
