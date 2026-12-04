// MIT — checkpoint format for the isolated WG8 playtest.
import type { Point } from '../game/core/types';
import type { MapDiscoveryState } from '../game/world/mapDiscovery';

export interface RegionPlaytestCheckpoint {
  version: 1;
  seed: number;
  terrainSeed: number;
  position: Readonly<Point>;
  discovery: MapDiscoveryState;
}

export function playtestSeed(input: unknown): number | undefined {
  if (!input || typeof input !== 'object') return undefined;
  const { seed, version } = input as Partial<RegionPlaytestCheckpoint>;
  return version === 1 && typeof seed === 'number' && Number.isSafeInteger(seed) &&
    seed >= 0 && seed <= 0xffffffff ? seed : undefined;
}
