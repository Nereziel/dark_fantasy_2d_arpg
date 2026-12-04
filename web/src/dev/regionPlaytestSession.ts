// MIT — isolated WG8 movement, Act I quest and world-scoped checkpoint playtest.
import type { Point } from '../game/core/types';
import { ACT_I_QUEST_CATALOG } from '../game/quests/actIQuestChain';
import { FIRST_QUEST_ID, WARDEN_ID } from '../game/quests/firstQuest';
import { acceptQuest, advanceObjective, createQuestLedger, turnInQuest, type QuestRewardPlan } from '../game/quests/questDialogue';
import { firstQuestFromLedger } from '../game/quests/starterQuestRegistry';
import type { ActIRegionManifest } from '../game/world/actIRegionManifest';
import { createActIRegionSession } from '../game/world/actIRegionSession';
import { playtestSeed, type RegionPlaytestCheckpoint } from './regionPlaytestCheckpoint';
import { createPlaytestCombat } from './regionPlaytestCombat';

export const PLAYTEST_FRAME_MS = 50;
const REVEAL_RADIUS = 180;
const STEP_DISTANCE = 13;
const TRAIL_QUEST_ID = 'trail_of_black_ash';

export function createRegionPlaytest(manifest: ActIRegionManifest, saved?: unknown) {
  if (manifest.status !== 'planned') return null;
  const { worldSeed: seed, terrainSeed } = manifest.sites;
  const runtime = createActIRegionSession(manifest, `wg8-${seed}`, REVEAL_RADIUS);
  if (runtime.status !== 'ready') return null;
  const vesna = manifest.story.residents.find(resident => resident.id === WARDEN_ID);
  const trail = manifest.story.story.find(binding => binding.contract.questId === TRAIL_QUEST_ID);
  const corruption = manifest.story.features.find(feature => feature.id === trail?.targetId);
  const initialQuest = createQuestLedger(ACT_I_QUEST_CATALOG);
  if (!vesna || !trail || !corruption || !initialQuest) return null;
  const corruptionSite = trail.position;
  const discoveryRange = corruption.radius + 18;
  const trailOccurrence = `feature_${seed}_${terrainSeed}_${corruption.id.replaceAll('.', '_')}`;
  const { travel } = runtime;
  const { map, camp, input, terrain, initial } = runtime.map;
  let position = camp;
  let discovery = initial;
  let route: readonly Readonly<Point>[] = [];
  let nextWaypoint = 0;
  let combat: ReturnType<typeof createPlaytestCombat> | undefined;
  let ledger = initialQuest;
  let reward: QuestRewardPlan | null = null;
  let trailReward: QuestRewardPlan | null = null;
  const trailStatus = () => ledger.quests.find(quest => quest.questId === TRAIL_QUEST_ID)?.status;

  if (saved !== undefined) {
    if (playtestSeed(saved) !== seed) return null;
    const record = saved as Partial<RegionPlaytestCheckpoint>;
    if (record.terrainSeed !== terrainSeed || !record.position) return null;
    const restored = map.restoreMapDiscovery(record.discovery, input);
    if (!restored.ok) return null;
    const observed = restored.value.lastObservedPosition;
    if (!observed || observed.x !== record.position.x || observed.y !== record.position.y ||
      !travel.canMove(observed, observed)) return null;
    position = observed;
    discovery = restored.value;
  }

  function moveTo(goal: Readonly<Point>): boolean {
    if (combat?.status() === 'lost') return false;
    const next = travel.plan(position, goal);
    route = next.points;
    nextWaypoint = 0;
    return next.kind !== 'unreachable';
  }

  function step(): boolean {
    let remaining = STEP_DISTANCE;
    while (remaining > 0) {
      const waypoint = route[nextWaypoint];
      if (!waypoint) break;
      const distance = Math.hypot(waypoint.x - position.x, waypoint.y - position.y);
      if (distance === 0) { nextWaypoint++; continue; }
      const reached = distance <= remaining;
      const next = reached ? waypoint : {
        x: position.x + (waypoint.x - position.x) * remaining / distance,
        y: position.y + (waypoint.y - position.y) * remaining / distance
      };
      if (!travel.canMove(position, next)) { route = []; break; }
      const reveal = map.revealTravelSegment(discovery, position, next, REVEAL_RADIUS, input);
      if (!reveal.ok) { route = []; break; }
      position = next;
      discovery = reveal.value;
      discoverTrail();
      remaining -= Math.min(remaining, distance);
      if (reached) nextWaypoint++;
    }
    combat?.step(position);
    if (combat?.status() === 'lost') route = [];
    return route[nextWaypoint] !== undefined;
  }

  function beginCombat(): boolean {
    if (combat || !moveTo(starter.anchor)) return false;
    combat = createPlaytestCombat(readyRuntime, plannedManifest, PLAYTEST_FRAME_MS / 1000);
    return true;
  }

  function questView() {
    const quest = firstQuestFromLedger({ quests: ledger.quests.slice(0, 1) })!;
    const canVisit = (quest.status === 'available' && !combat) || quest.status === 'ready';
    const canTalk = canVisit && Math.hypot(position.x - warden.position.x, position.y - warden.position.y)
      <= warden.interactionRange && travel.canMove(position, warden.position);
    const status = trailStatus();
    const trail = status === 'active' || status === 'completed' ? { status, reward: trailReward } : null;
    return { ...quest, reward, canVisit, canTalk, trail };
  }

  function talkToVesna(): boolean {
    const quest = questView();
    if (!quest.canTalk) return false;
    const change = quest.status === 'available'
      ? acceptQuest(ACT_I_QUEST_CATALOG, ledger, FIRST_QUEST_ID)
      : turnInQuest(ACT_I_QUEST_CATALOG, ledger, FIRST_QUEST_ID);
    if (!change?.changed) return false;
    ledger = change.ledger;
    reward = change.rewardPlan;
    if (reward) {
      const next = acceptQuest(ACT_I_QUEST_CATALOG, ledger, TRAIL_QUEST_ID);
      if (next) ledger = next.ledger;
    }
    return true;
  }

  function discoverTrail() {
    if (trailStatus() !== 'active' ||
      Math.hypot(position.x - corruptionSite.x, position.y - corruptionSite.y) > discoveryRange) return;
    const progress = advanceObjective(ACT_I_QUEST_CATALOG, ledger, TRAIL_QUEST_ID, trailEventId, trailOccurrence);
    if (!progress?.changed) return;
    const completion = turnInQuest(ACT_I_QUEST_CATALOG, progress.ledger, TRAIL_QUEST_ID);
    if (!completion?.changed) return;
    ledger = completion.ledger;
    trailReward = completion.rewardPlan;
  }

  function attack(): boolean {
    if (!combat?.attack(position)) return false;
    for (const id of readyRuntime.population.questCredits(ledger).starter) {
      const change = advanceObjective(ACT_I_QUEST_CATALOG, ledger, FIRST_QUEST_ID, 'enemy_defeated', id);
      if (change) ledger = change.ledger;
    }
    return true;
  }

  const plannedManifest = manifest;
  const readyRuntime = runtime;
  const warden = vesna;
  const trailEventId = trail.contract.eventId;
  const starter = manifest.population.starter;
  const landmarks = manifest.sites.sitePlan.sites
    .filter(site => site.kind === 'settlement')
    .map(({ id, point }) => ({ id, point }));
  return {
    landmarks, terrain, vesna, corruptionSite, moveTo, step, beginCombat, attack, questView, talkToVesna,
    canSave: () => !combat && ledger.quests[0]?.status === 'available',
    combatView: () => combat?.view(position) ?? null,
    checkpoint: (): RegionPlaytestCheckpoint => ({
      version: 1, seed, terrainSeed, position: { ...position }, discovery
    })
  };
}

export type PlaytestQuestView = ReturnType<NonNullable<ReturnType<typeof createRegionPlaytest>>['questView']>;
