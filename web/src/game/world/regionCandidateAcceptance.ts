// MIT — #208 WG2c3k: bounded deterministic candidate generation with exact-anchor acceptance.
// Preview only. A rejected generation has no installable surface. The root
// world seed remains separate from the selected terrain seed; future content
// streams and semantic IDs must not silently switch to a retry's seed.
import { REGION_GENERATOR_VERSION, REGION_PREVIEW_BOUNDS, buildRegionMacroGeography } from './macroGeography';
import { createZoneNavigation, type ZoneBounds } from './navigation';
import { buildRegionReplayPassPlan, type ReplayPassOptions, type ReplayPassPlan } from './regionReplayPasses';
import { auditRegionAnchorConnectivity, validateRequiredRegionAnchors,
  type RequiredRegionAnchor, type RegionAnchorConnectivityAudit } from './regionAnchorConnectivity';

export const REGION_CANDIDATE_MAX_ATTEMPTS=4;
export const REGION_CANDIDATE_DEFAULT_ATTEMPTS=3;
const RETRY_STRIDE=0x9e3779b9; // odd: distinct uint32 seeds over the bounded sequence

export interface RegionCandidateOptions extends ReplayPassOptions {
  readonly bounds?: ZoneBounds;
  /** Includes the unchanged original terrain seed as the first attempt. */
  readonly maxAttempts?: number;
}
export type RegionCandidateFailure = 'anchor-blocked'|'anchor-unlinked'|'anchors-separated';
export interface RegionCandidateAttempt {
  readonly index: number;
  readonly terrainSeed: number;
  readonly anchorAudit: RegionAnchorConnectivityAudit;
  readonly failure: RegionCandidateFailure|null;
  readonly componentCount: number;
  readonly walkableSampleCount: number;
  readonly isolatedSampleCount: number;
  readonly deckCount: number;
  readonly passCount: number;
  readonly drainageReplayCount: number;
  readonly replayBudgetExhausted: boolean;
}
interface RegionCandidateBase {
  readonly version: typeof REGION_GENERATOR_VERSION;
  readonly worldSeed: number;
  readonly bounds: ZoneBounds;
  readonly requiredAnchors: readonly RequiredRegionAnchor[];
  readonly maxAttempts: number;
  /** Only bounded diagnostic summaries, never rejected height grids. */
  readonly attempts: readonly RegionCandidateAttempt[];
}
export interface AcceptedRegionCandidate extends RegionCandidateBase {
  readonly status: 'accepted';
  readonly selectedAttempt: number;
  readonly terrainSeed: number;
  readonly plan: ReplayPassPlan;
}
export interface RejectedRegionCandidate extends RegionCandidateBase {
  readonly status: 'rejected';
  readonly reason: 'missing-required-anchors'|'attempt-budget-exhausted';
}
export type RegionCandidateOutcome = AcceptedRegionCandidate|RejectedRegionCandidate;

/** Versioned, stateless retry schedule. No new RNG draw, no mutation of the
 * root seed, no dependence on pass/bridge or future content RNG consumption.
 * Prefixes stay identical when the caller raises the attempt budget. */
export function regionCandidateTerrainSeed(worldSeed: number,index: number): number {
  if(!Number.isSafeInteger(worldSeed)||worldSeed<0||worldSeed>0xffffffff||
    !Number.isSafeInteger(index)||index<0||index>=REGION_CANDIDATE_MAX_ATTEMPTS)
    throw new RangeError('Invalid region candidate seed or attempt');
  return (worldSeed+Math.imul(index,RETRY_STRIDE))>>>0;
}

/** Generate at most maxAttempts complete candidates at the requested
 * resolution and unchanged crossing budgets. Accept the first candidate
 * that proves exact required-anchor occupancy and a common sampled
 * component via swept actor links. Optional isolated terrain may remain.
 * No anchor relocation, hidden geometry edits, lowered collision checks
 * or legacy flat fallback. Exhaustion is an explicit fail-closed result.
 * This only certifies supplied points on terrain/crossing geometry;
 * settlement footprints, final obstacles, quest/return routes, render and
 * actual gameplay still require later acceptance on the final manifest.
 * Invalid configuration and unexpected invariants propagate; a retry is
 * not an exception handler for broken generation.
 */
export function buildRegionCandidate(worldSeed: number,
  anchors: readonly RequiredRegionAnchor[],options: RegionCandidateOptions = {}): RegionCandidateOutcome {
  regionCandidateTerrainSeed(worldSeed,0);
  const {bounds:dimensions=REGION_PREVIEW_BOUNDS,maxAttempts=REGION_CANDIDATE_DEFAULT_ATTEMPTS,...geometryOptions}=options;
  if(!Number.isSafeInteger(maxAttempts)||maxAttempts<1||maxAttempts>REGION_CANDIDATE_MAX_ATTEMPTS)
    throw new RangeError('Invalid region candidate attempt budget');
  validateRequiredRegionAnchors(anchors);
  const bounds=createZoneNavigation(dimensions).bounds;
  const requiredAnchors=Object.freeze(anchors.map(a=>Object.freeze({id:a.id,point:Object.freeze({...a.point})})));
  const attempts: RegionCandidateAttempt[]=[];
  const base=Object.freeze({version:REGION_GENERATOR_VERSION,worldSeed,bounds,requiredAnchors,maxAttempts});
  if(!requiredAnchors.length)
    return Object.freeze({...base,status:'rejected',reason:'missing-required-anchors',attempts:Object.freeze(attempts)});

  for(let index=0;index<maxAttempts;index++){
    const terrainSeed=regionCandidateTerrainSeed(worldSeed,index);
    const field=buildRegionMacroGeography(terrainSeed,bounds);
    const plan=buildRegionReplayPassPlan(field,geometryOptions);
    const audit=auditRegionAnchorConnectivity(plan.surface,requiredAnchors);
    const failure: RegionCandidateFailure|null=audit.allRequiredReachable?null:
      audit.anchors.some(a=>a.status==='blocked')?'anchor-blocked':
      audit.anchors.some(a=>a.status==='no-sample-link')?'anchor-unlinked':'anchors-separated';
    attempts.push(Object.freeze({index,terrainSeed,anchorAudit:audit,failure,
      componentCount:plan.after.components.length,walkableSampleCount:plan.after.walkableSampleCount,
      isolatedSampleCount:plan.after.walkableSampleCount-plan.after.largestComponentSampleCount,
      deckCount:plan.surface.decks.length,passCount:plan.surface.replayPasses.length,
      drainageReplayCount:plan.drainageReplayCount,replayBudgetExhausted:plan.replayBudgetExhausted}));
    if(failure===null)
      return Object.freeze({...base,status:'accepted',selectedAttempt:index,terrainSeed,plan,
        attempts:Object.freeze(attempts)});
  }
  return Object.freeze({...base,status:'rejected',reason:'attempt-budget-exhausted',
    attempts:Object.freeze(attempts)});
}
