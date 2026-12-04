// MIT — WG8 generation and movement stay off the UI thread.
import type { Point } from '../game/core/types';
import { ACT_I_WG8_CANDIDATE_OPTIONS, generateActIRegionManifest } from '../game/world/actIRegionManifest';
import { createRegionPlaytest, PLAYTEST_FRAME_MS } from './regionPlaytestSession';
import type { RegionPlaytestCheckpoint } from './regionPlaytestCheckpoint';

type ReadyPlaytest = NonNullable<ReturnType<typeof createRegionPlaytest>>;

export type PlaytestRequest =
  | { kind: 'start'; seed: number; saved?: unknown }
  | { kind: 'move'; goal: Point }
  | { kind: 'save' };

export type PlaytestResponse =
  | { kind: 'ready'; terrain: ReadyPlaytest['terrain']; landmarks: ReadyPlaytest['landmarks'];
      state: RegionPlaytestCheckpoint; generationMs: number; startupMs: number; attempt: number }
  | { kind: 'state'; state: RegionPlaytestCheckpoint; moving: boolean }
  | { kind: 'saved'; state: RegionPlaytestCheckpoint }
  | { kind: 'unreachable' }
  | { kind: 'error'; message: string };

let world: ReadyPlaytest | null = null;
let movementTimer: ReturnType<typeof setInterval> | undefined;
const send = (message: PlaytestResponse) => self.postMessage(message);
function stopMovement() {
  clearInterval(movementTimer);
  movementTimer = undefined;
}

self.onmessage = ({ data }: MessageEvent<PlaytestRequest>) => {
  try {
    if (data.kind === 'start') {
      stopMovement();
      world = null;
      const started = performance.now();
      const manifest = generateActIRegionManifest(data.seed, 3, ACT_I_WG8_CANDIDATE_OPTIONS);
      const generationMs = Math.round(performance.now() - started);
      if (manifest.status === 'rejected') throw Error(`${manifest.stage}: ${manifest.reason}`);
      world = createRegionPlaytest(manifest, data.saved);
      if (!world) throw Error(data.saved === undefined ? 'Region nelze spustit.' : 'Uložená výprava nepatří k tomuto regionu.');
      send({ kind: 'ready', terrain: world.terrain, landmarks: world.landmarks, state: world.checkpoint(),
        generationMs, startupMs: Math.round(performance.now() - started),
        attempt: manifest.sites.selectedAttempt + 1 });
    } else if (data.kind === 'move' && world) {
      stopMovement();
      if (!world.moveTo(data.goal)) { send({ kind: 'unreachable' }); return; }
      const walking = world;
      movementTimer = setInterval(() => {
        const moving = walking.step();
        if (!moving) stopMovement();
        send({ kind: 'state', state: walking.checkpoint(), moving });
      }, PLAYTEST_FRAME_MS);
    } else if (data.kind === 'save' && world) {
      send({ kind: 'saved', state: world.checkpoint() });
    }
  } catch (error) {
    stopMovement();
    send({ kind: 'error', message: error instanceof Error ? error.message : String(error) });
  }
};
