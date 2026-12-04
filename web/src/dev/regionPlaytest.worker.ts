// MIT — WG8 generation and movement stay off the UI thread.
import type { Point } from '../game/core/types';
import { ACT_I_WG8_CANDIDATE_OPTIONS, generateActIRegionManifest } from '../game/world/actIRegionManifest';
import { createRegionPlaytest, PLAYTEST_FRAME_MS, type PlaytestQuestView } from './regionPlaytestSession';
import type { RegionPlaytestCheckpoint } from './regionPlaytestCheckpoint';
import type { PlaytestCombatView } from './regionPlaytestCombat';

type ReadyPlaytest = NonNullable<ReturnType<typeof createRegionPlaytest>>;

export type PlaytestRequest =
  | { kind: 'start'; seed: number; saved?: unknown }
  | { kind: 'move'; goal: Point }
  | { kind: 'fight' }
  | { kind: 'attack' }
  | { kind: 'talk-to-vesna' }
  | { kind: 'save' };

export type PlaytestResponse =
  | { kind: 'ready'; terrain: ReadyPlaytest['terrain']; landmarks: ReadyPlaytest['landmarks']; vesna: ReadyPlaytest['vesna'];
      corruptionSite: Point;
      state: RegionPlaytestCheckpoint; quest: PlaytestQuestView; generationMs: number; startupMs: number; attempt: number }
  | { kind: 'state'; state: RegionPlaytestCheckpoint; moving: boolean; combat: PlaytestCombatView | null;
      quest: PlaytestQuestView; canSave: boolean }
  | { kind: 'saved'; state: RegionPlaytestCheckpoint }
  | { kind: 'unreachable' }
  | { kind: 'error'; message: string };

let world: ReadyPlaytest | null = null;
let movementTimer: ReturnType<typeof setInterval> | undefined;
let moving = false;
const send = (message: PlaytestResponse) => self.postMessage(message);
function stopMovement() {
  clearInterval(movementTimer);
  movementTimer = undefined;
}

function reportState(session: ReadyPlaytest) {
  const combat = session.combatView();
  send({ kind: 'state', state: session.checkpoint(), moving, combat, quest: session.questView(), canSave: session.canSave() });
  if (!moving && combat?.status !== 'active') stopMovement();
}

function runFrames(session: ReadyPlaytest) {
  if (movementTimer !== undefined) return;
  movementTimer = setInterval(() => {
    try {
      moving = session.step();
      reportState(session);
    } catch (error) {
      stopMovement();
      send({ kind: 'error', message: error instanceof Error ? error.message : String(error) });
    }
  }, PLAYTEST_FRAME_MS);
}

self.onmessage = ({ data }: MessageEvent<PlaytestRequest>) => {
  try {
    if (data.kind === 'start') {
      stopMovement();
      moving = false;
      world = null;
      const started = performance.now();
      const manifest = generateActIRegionManifest(data.seed, 3, ACT_I_WG8_CANDIDATE_OPTIONS);
      const generationMs = Math.round(performance.now() - started);
      if (manifest.status === 'rejected') throw Error(`${manifest.stage}: ${manifest.reason}`);
      world = createRegionPlaytest(manifest, data.saved);
      if (!world) throw Error(data.saved === undefined ? 'Region nelze spustit.' : 'Uložená výprava nepatří k tomuto regionu.');
      send({ kind: 'ready', terrain: world.terrain, landmarks: world.landmarks, vesna: world.vesna,
        corruptionSite: world.corruptionSite, state: world.checkpoint(), quest: world.questView(),
        generationMs, startupMs: Math.round(performance.now() - started),
        attempt: manifest.sites.selectedAttempt + 1 });
    } else if (data.kind === 'move' && world) {
      moving = world.moveTo(data.goal);
      if (!moving) { send({ kind: 'unreachable' }); reportState(world); return; }
      runFrames(world);
    } else if (data.kind === 'fight' && world && !world.combatView()) {
      if (!world.beginCombat()) { send({ kind: 'unreachable' }); return; }
      moving = true;
      reportState(world);
      runFrames(world);
    } else if (data.kind === 'attack' && world) {
      world.attack();
      reportState(world);
    } else if (data.kind === 'talk-to-vesna' && world) {
      world.talkToVesna();
      reportState(world);
    } else if (data.kind === 'save' && world?.canSave()) {
      send({ kind: 'saved', state: world.checkpoint() });
    }
  } catch (error) {
    stopMovement();
    send({ kind: 'error', message: error instanceof Error ? error.message : String(error) });
  }
};
