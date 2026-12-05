// MIT — #208 composed candidate region. Installed gameplay uses its own entry point.
import { ACT_I_SECONDARY_TRAIL_SITE_IDS, iterateActIRegionSiteCandidates, type AcceptedActIRegionSites,
  type ActIRegionSiteAttempt, type ActIRegionSiteCandidate, type ActIRegionSiteOptions } from './actIRegionSites';
import { planRegionTradeRoads, type PlannedRegionTradeRoads } from './regionTradeRoads';
import { planRegionContextPois, type ContextPoiPlan } from './regionContextPois';
import { planRegionFieldObjects, type RegionFieldObjectPlan } from './regionFieldObjects';
import { planRegionWorldEvents, type RegionWorldEventPlan } from './regionWorldEvents';
import { planActIRegionDungeonLinks, type RegionDungeonLink } from './regionDungeonLinks';
import { planRegionDungeonContent, type RegionDungeonContentPlan } from './regionDungeonContent';
import { planRegionStoryServices, type RegionStoryServicePlan } from './regionStoryServices';
import { planRegionOptionalBosses, type RegionOptionalBossPlan } from './regionOptionalBosses';
import { ACT_I_REGION_MAX_ATTEMPTS } from './regionCandidateAcceptance';
import { planRegionOrdinaryPopulation, REGION_POPULATION_MEMBER_GAP, type RegionRouteCoveragePilot, type RegionOrdinaryGroup } from './regionOrdinaryPopulation';

export const ACT_I_WG8_CANDIDATE_OPTIONS = Object.freeze({
  bounds: Object.freeze({ width: 8580, height: 5460 }),
  cellSize: 20,
  bedCellSize: 20,
  settlementMode: 'mixed-dry-pads',
  settlementSearch: 'bounded-wider',
  maxAttempts: ACT_I_REGION_MAX_ATTEMPTS
} satisfies ActIRegionSiteOptions);

type Planned<T> = Extract<T, { status: 'planned' }>;
interface PlannedDungeon {
  readonly link: RegionDungeonLink;
  readonly content: Planned<RegionDungeonContentPlan>;
}
interface PlannedActIRegionManifest {
  readonly status: 'planned';
  readonly level: number;
  readonly sites: AcceptedActIRegionSites;
  readonly roads: PlannedRegionTradeRoads;
  readonly context: Planned<ContextPoiPlan>;
  readonly dungeons: readonly PlannedDungeon[];
  readonly story: Planned<RegionStoryServicePlan>;
  readonly field: Planned<RegionFieldObjectPlan>;
  readonly events: Planned<RegionWorldEventPlan>;
  readonly population: Planned<RegionOptionalBossPlan>;
}
interface RejectedActIRegionManifest {
  readonly status: 'rejected';
  readonly stage: 'sites' | 'roads' | 'context' | 'dungeon-links' | 'dungeon-content' |
    'story' | 'field' | 'events' | 'population';
  readonly reason: string;
  readonly objectId?: string;
}
export type ActIRegionManifest = PlannedActIRegionManifest | RejectedActIRegionManifest;
interface ManifestAttemptFailure extends RejectedActIRegionManifest {
  readonly terrainSeed: number;
}
type GeneratedActIRegionManifest = PlannedActIRegionManifest | (RejectedActIRegionManifest & {
  readonly siteAttempts: readonly ActIRegionSiteAttempt[];
  readonly manifestAttempts: readonly ManifestAttemptFailure[];
});
const plannedManifests = new WeakSet<PlannedActIRegionManifest>();
/** Session-local lineage for explicit route experiments only. It is not
 * serialized and cannot be supplied by an unowned manifest. The ordinary
 * launch path has no lineage and retains its exact existing elite policy. */
interface RegionEliteLineage {
  readonly source: RegionOrdinaryGroup;
  readonly target: RegionOrdinaryGroup;
}
const routeEliteLineages = new WeakMap<PlannedActIRegionManifest, readonly RegionEliteLineage[]>();
export function routeCoverageEliteLineage(manifest: ActIRegionManifest): readonly RegionEliteLineage[] | undefined {
  return ownsActIRegionManifest(manifest) ? routeEliteLineages.get(manifest) : undefined;
}

export function ownsActIRegionManifest(manifest: ActIRegionManifest): manifest is PlannedActIRegionManifest {
  return manifest.status === 'planned' && plannedManifests.has(manifest);
}

function reject(stage: RejectedActIRegionManifest['stage'], reason: string,
  objectId?: string): RejectedActIRegionManifest {
  return Object.freeze({ status: 'rejected', stage, reason, ...(objectId ? { objectId } : {}) });
}

function validateLevel(level: number): void {
  if (!Number.isSafeInteger(level) || level < 1 || level > 100) throw new RangeError('Invalid region level');
}

/** Assemble an accepted candidate through the same bounded planners used
 * by the stage diagnostics. Publish all required placements together.
 */
export function planActIRegionManifest(sites: ActIRegionSiteCandidate, level: number): ActIRegionManifest {
  validateLevel(level);
  if (sites.status !== 'accepted') return reject('sites', sites.reason);

  const roads = planRegionTradeRoads(sites.biomes, sites.sitePlan.sites, {
    routeQuality: 'compact', secondarySiteIds: ACT_I_SECONDARY_TRAIL_SITE_IDS
  });
  if (roads.status !== 'planned') return reject('roads', roads.reason);
  const context = planRegionContextPois(sites.biomes, sites.sitePlan, roads);
  if (context.status !== 'planned') return reject('context', context.reason);

  const links = planActIRegionDungeonLinks(sites);
  if (links.status !== 'planned') return reject('dungeon-links', links.reason, links.dungeonId);
  const dungeons: PlannedDungeon[] = [];
  for (const link of links.links) {
    const content = planRegionDungeonContent(sites.worldSeed, link.entrance.id, link.interior, level);
    if (content.status !== 'planned') return reject('dungeon-content', content.reason, content.objectId ?? link.entrance.id);
    dungeons.push(Object.freeze({ link, content }));
  }
  const story = planRegionStoryServices(sites, links);
  if (story.status !== 'planned') return reject('story', story.reason, story.objectId);
  const field = planRegionFieldObjects(sites, roads, context);
  if (field.status !== 'planned') return reject('field', field.reason, field.objectId);
  const events = planRegionWorldEvents(sites, roads, context, field);
  if (events.status !== 'planned') return reject('events', events.reason, events.eventId);
  const population = planRegionOptionalBosses(sites, roads, context, field, events);
  if (population.status !== 'planned') return reject('population', population.reason);

  const manifest: PlannedActIRegionManifest = Object.freeze({ status: 'planned', level, sites, roads, context, dungeons: Object.freeze(dungeons),
    story, field, events, population });
  plannedManifests.add(manifest);
  return manifest;
}

/** Accept a terrain only after all content stages succeed for the same world seed. */
export function generateActIRegionManifest(
  worldSeed: number, level: number, options?: ActIRegionSiteOptions
): GeneratedActIRegionManifest {
  validateLevel(level);
  const candidates = iterateActIRegionSiteCandidates(worldSeed, options);
  const manifestAttempts: ManifestAttemptFailure[] = [];
  let step = candidates.next();
  while (!step.done) {
    const sites = step.value;
    const manifest = planActIRegionManifest(sites, level);
    if (manifest.status === 'planned') return manifest;
    manifestAttempts.push(Object.freeze({ ...manifest, terrainSeed: sites.terrainSeed }));
    step = candidates.next();
  }
  const firstFailure = manifestAttempts[0] ?? reject('sites', step.value.reason);
  return Object.freeze({
    ...firstFailure,
    siteAttempts: step.value.attempts,
    manifestAttempts: Object.freeze(manifestAttempts)
  });
}


/** Explicit candidate comparison on an already accepted manifest. Not called
 * by normal character launch. Keep terrain, story, dungeon, event and special
 * encounter identities; only a bounded subset of ordinary homes can move. */
export function refineActIRegionRouteCoverage(baseline: ActIRegionManifest): {
  readonly manifest: PlannedActIRegionManifest;
  readonly evidence: RegionRouteCoveragePilot;
} {
  if (!ownsActIRegionManifest(baseline)) throw new RangeError('Route coverage requires an owned manifest');
  const p = baseline.population;
  const proposal = planRegionOrdinaryPopulation(baseline.sites, baseline.roads, baseline.context,
    baseline.field, baseline.events, {
      baseline: p.ordinaryGroups,
      protectedHomes: [p.starter.homeFootprint, ...p.bosses.map(b => b.footprint)],
      protectedCenters: [p.starter.anchor, p.hunt.anchor, p.morrow.spawn,
        ...p.bosses.map(b => b.spawn), ...baseline.events.events.map(e => e.event.position)]
    });
  if (proposal.status !== 'planned' || !proposal.routeCoveragePilot)
    throw new RangeError('Route coverage baseline could not be reproduced');
  const evidence = proposal.routeCoveragePilot;
  if (!evidence.moves.length) return Object.freeze({ manifest: baseline, evidence });
  const groups = Object.freeze([...evidence.groups, p.starter, p.hunt]);
  const actors = [...groups.flatMap(g => g.members), { id: p.morrow.id, spawn: p.morrow.spawn },
    ...p.bosses.map(b => ({ id: b.id, spawn: b.spawn })),
    ...baseline.events.events.flatMap(e => e.event.enemySpawns.map(m => ({ id: m.id, spawn: m.position })))];
  if (new Set(actors.map(a => a.id)).size !== actors.length ||
      actors.some((a, i) => actors.slice(i + 1).some(b =>
        Math.hypot(a.spawn.x - b.spawn.x, a.spawn.y - b.spawn.y) < REGION_POPULATION_MEMBER_GAP)))
    throw new RangeError('Route coverage violates encounter separation');
  const population = Object.freeze({ ...p, ordinaryGroups: evidence.groups,
    manifest: Object.freeze({ seed: p.seed, groups }) });
  const manifest: PlannedActIRegionManifest = Object.freeze({ ...baseline, population });
  // Bind the new homes to the original distance rank and RNG identity.
  // Source and target have identical species multisets; never transfer
  // a runtime actor, health, cooldown, or mutable combat state.
  const relocated = new Map(evidence.moves.map(move => [move.fromId, move.toId]));
  const targets = new Map(evidence.groups.map(group => [group.id, group]));
  const lineage = p.ordinaryGroups.map(source => {
    const target = targets.get(relocated.get(source.id) ?? source.id);
    if (!target || source.members.map(m => m.type).sort().join(',') !==
      target.members.map(m => m.type).sort().join(','))
      throw new RangeError('Route coverage violates elite lineage');
    return Object.freeze({ source, target });
  });
  if (new Set(lineage.map(row => row.target.id)).size !== evidence.groups.length ||
      lineage.length !== evidence.groups.length)
    throw new RangeError('Route coverage has incomplete elite lineage');
  routeEliteLineages.set(manifest, Object.freeze(lineage));
  plannedManifests.add(manifest);
  return Object.freeze({ manifest, evidence });
}
