// MIT — explicit strict acceptance sweep for the composed candidate region.
import { expect, it } from 'vitest';
import { ACT_I_WG8_CANDIDATE_OPTIONS, generateActIRegionManifest } from '../../src/game/world/actIRegionManifest';
import { REGION_CANDIDATE_MAX_ATTEMPTS } from '../../src/game/world/regionCandidateAcceptance';
import { GameSimulation } from '../../src/game/core/GameSimulation';
import { ENVIRONMENT_IDS } from '../../src/game/world/environmentInteractions';
import { installWg8Wilderness } from '../../src/game/world/wg8Wilderness';

const start = Number(process.env.ACT_I_CANDIDATE_SWEEP_START ?? 0);
const count = Number(process.env.ACT_I_CANDIDATE_SWEEP_COUNT ?? 0);
const live = process.env.ACT_I_LIVE_SWEEP === '1';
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
    siteAttempts: { terrainSeed: number; reason: string | null; missing: string[] }[];
    manifestAttempts: readonly { terrainSeed: number; stage: string; reason: string; objectId?: string }[];
  }[] = [];
  let extendedSelections = 0;
  let longestSearch = 0;
  for (let offset = 0; offset < count; offset++) {
    const seed = Math.imul(start + offset + 1, 0x85ebca6b) >>> 0;
    const manifest = generateActIRegionManifest(seed, live ? 1 : 3, ACT_I_WG8_CANDIDATE_OPTIONS);
    if (manifest.status === 'planned') {
      longestSearch = Math.max(longestSearch, manifest.sites.attempts.length);
      if (manifest.sites.selectedAttempt >= REGION_CANDIDATE_MAX_ATTEMPTS) extendedSelections++;
      if (live) {
        try {
          const world=installWg8Wilderness(manifest);
          const simulation=new GameSimulation(seed,()=>world);
          if (!simulation.startFinitePopulation('wg8-sweep')) throw new Error('Finite population installation failed');
          const state=simulation.snapshot();
          if (world.environmentObjects?.length!==ENVIRONMENT_IDS.length
            || state.enemies.length!==manifest.population.manifest.groups.reduce((n,g)=>n+g.members.length,0)
            || !simulation.restore(state)) throw new Error('Installed world failed content or round-trip validation');
        } catch (error) {
          failures.push({seed,stage:'runtime',reason:String(error),siteAttempts:[],manifestAttempts:[]});
        }
      }
      continue;
    }
    longestSearch = Math.max(longestSearch, manifest.siteAttempts.length);
    failures.push({
      seed,
      stage: manifest.stage,
      reason: manifest.reason,
      ...(manifest.objectId ? { objectId: manifest.objectId } : {}),
      siteAttempts: manifest.siteAttempts.map(attempt => ({
        terrainSeed: attempt.terrainSeed,
        reason: attempt.failure,
        missing: attempt.evidence.filter(site => site.localCount === 0).map(site => site.id)
      })),
      manifestAttempts: manifest.manifestAttempts
    });
  }
  console.log(JSON.stringify({ start, count, launch:live, options: ACT_I_WG8_CANDIDATE_OPTIONS,
    planned: count - failures.length, extendedSelections, longestSearch, failures }));
  expect(failures.length).toBe(0);
}, Math.max(120_000, count * 18_000));
