// MIT — #208 composed candidate region. Installed gameplay uses its own entry point.
import { ACT_I_SECONDARY_TRAIL_SITE_IDS, type AcceptedActIRegionSites,
  type ActIRegionSiteCandidate } from './actIRegionSites';
import { planRegionTradeRoads, type PlannedRegionTradeRoads } from './regionTradeRoads';
import { planRegionContextPois, type ContextPoiPlan } from './regionContextPois';
import { planRegionFieldObjects, type RegionFieldObjectPlan } from './regionFieldObjects';
import { planRegionWorldEvents, type RegionWorldEventPlan } from './regionWorldEvents';
import { planActIRegionDungeonLinks, type RegionDungeonLink } from './regionDungeonLinks';
import { planRegionDungeonContent, type RegionDungeonContentPlan } from './regionDungeonContent';
import { planRegionStoryServices, type RegionStoryServicePlan } from './regionStoryServices';
import { planRegionOptionalBosses, type RegionOptionalBossPlan } from './regionOptionalBosses';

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
const plannedManifests = new WeakSet<PlannedActIRegionManifest>();

export function ownsActIRegionManifest(manifest: ActIRegionManifest): manifest is PlannedActIRegionManifest {
  return manifest.status === 'planned' && plannedManifests.has(manifest);
}

function reject(stage: RejectedActIRegionManifest['stage'], reason: string,
  objectId?: string): RejectedActIRegionManifest {
  return Object.freeze({ status: 'rejected', stage, reason, ...(objectId ? { objectId } : {}) });
}

/** Assemble an accepted candidate through the same bounded planners used
 * by the stage diagnostics. Publish all required placements together.
 */
export function planActIRegionManifest(sites: ActIRegionSiteCandidate, level: number): ActIRegionManifest {
  if (!Number.isSafeInteger(level) || level < 1 || level > 100) throw new RangeError('Invalid region level');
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
