// MIT — isolated WG8 movement, starter quest and world-scoped checkpoint playtest.
import type { Point } from '../game/core/types';
import { FIRST_QUEST_ID, WARDEN_ID } from '../game/quests/firstQuest';
import { acceptQuest, advanceObjective, createQuestLedger, turnInQuest, type QuestRewardPlan } from '../game/quests/questDialogue';
import { STARTER_QUEST_CATALOG, firstQuestFromLedger } from '../game/quests/starterQuestRegistry';
import type { ActIRegionManifest } from '../game/world/actIRegionManifest';
import { createActIRegionSession } from '../game/world/actIRegionSession';
import { playtestSeed, type RegionPlaytestCheckpoint } from './regionPlaytestCheckpoint';
import { createPlaytestCombat } from './regionPlaytestCombat';

export const PLAYTEST_FRAME_MS = 50;
const REVEAL_RADIUS = 180;
const STEP_DISTANCE = 13;

export function createRegionPlaytest(manifest: ActIRegionManifest, saved?: unknown) {
  if (manifest.status !== 'planned') return null;
  const { worldSeed: seed, terrainSeed } = manifest.sites;
  const runtime = createActIRegionSession(manifest, `wg8-${seed}`, REVEAL_RADIUS);
  if (runtime.status !== 'ready') return null;
  const vesna = manifest.story.residents.find(resident => resident.id === WARDEN_ID);
  const initialQuest = createQuestLedger(STARTER_QUEST_CATALOG);
  if (!vesna || !initialQuest) return null;
  const { travel } = runtime;
  const { map, camp, input, terrain, initial } = runtime.map;
  let position = camp;
  let discovery = initial;
  let route: readonly Readonly<Point>[] = [];
  let nextWaypoint = 0;
  let combat: ReturnType<typeof createPlaytestCombat> | undefined;
  let ledger = initialQuest;
  let reward: QuestRewardPlan | null = null;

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
    const quest = firstQuestFromLedger(ledger)!;
    const canVisit = (quest.status === 'available' && !combat) || quest.status === 'ready';
    const canTalk = canVisit && Math.hypot(position.x - warden.position.x, position.y - warden.position.y)
      <= warden.interactionRange && travel.canMove(position, warden.position);
    return { ...quest, reward, canVisit, canTalk };
  }

  function talkToVesna(): boolean {
    const quest = questView();
    if (!quest.canTalk) return false;
    const change = quest.status === 'available'
      ? acceptQuest(STARTER_QUEST_CATALOG, ledger, FIRST_QUEST_ID)
      : turnInQuest(STARTER_QUEST_CATALOG, ledger, FIRST_QUEST_ID);
    if (!change?.changed) return false;
    ledger = change.ledger;
    reward = change.rewardPlan;
    return true;
  }

  function attack(): boolean {
    if (!combat?.attack(position)) return false;
    for (const id of readyRuntime.population.questCredits(ledger).starter) {
      const change = advanceObjective(STARTER_QUEST_CATALOG, ledger, FIRST_QUEST_ID, 'enemy_defeated', id);
      if (change) ledger = change.ledger;
    }
    return true;
  }

  const plannedManifest = manifest;
  const readyRuntime = runtime;
  const warden = vesna;
  const starter = manifest.population.starter;
  const landmarks = manifest.sites.sitePlan.sites
    .filter(site => site.kind === 'settlement')
    .map(({ id, point }) => ({ id, point }));
  return {
    landmarks, terrain, vesna, moveTo, step, beginCombat, attack, questView, talkToVesna,
    canSave: () => !combat && ledger.quests[0]?.status === 'available',
    combatView: () => combat?.view(position) ?? null,
    checkpoint: (): RegionPlaytestCheckpoint => ({
      version: 1, seed, terrainSeed, position: { ...position }, discovery
    })
  };
}

export type PlaytestQuestView = ReturnType<NonNullable<ReturnType<typeof createRegionPlaytest>>['questView']>;
