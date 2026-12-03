// MIT — shared region map and terrain preview colors.
import type { RegionBiome } from './regionBiomes';

export const REGION_BIOME_COLORS = Object.freeze({
  'dry-scrub': Object.freeze([180, 156, 106] as const),
  meadow: Object.freeze([160, 182, 108] as const),
  woodland: Object.freeze([89, 131, 76] as const),
  'deep-forest': Object.freeze([52, 92, 64] as const),
  wetland: Object.freeze([102, 142, 132] as const),
  highland: Object.freeze([146, 145, 135] as const),
  'water-reservation': Object.freeze([80, 125, 154] as const)
} satisfies Record<RegionBiome, readonly [number, number, number]>);
