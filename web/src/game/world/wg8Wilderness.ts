// MIT — install one accepted WG8 manifest into the main game's world contracts.
import { ACT_I_WG8_CANDIDATE_OPTIONS, generateActIRegionManifest, ownsActIRegionManifest, refineActIRegionRouteCoverage,
  type ActIRegionManifest } from './actIRegionManifest';
import { createActIRegionMap } from './actIRegionMap';
import { getTownManifest } from './townManifest';
import type { TerrainId } from './wildernessTerrain';
import type { WildernessRuntimeWorld } from './wildernessRuntime';
import type { VillagePopulation } from './villagePopulation';
import type { MapTerrainId } from './mapDiscovery';
import { MAP_CELL_SIZE } from './mapDiscovery';
import { planWg8EnvironmentObjects } from './environmentInteractions';

const groundMaterial: Partial<Record<MapTerrainId,TerrainId>> = {
  'dry-scrub':'dead_leaves', meadow:'dark_grass', woodland:'dark_grass',
  'deep-forest':'dead_leaves', highland:'broken_stone',
  wetland:'corrupted_soil', 'water-reservation':'corrupted_soil'
};

export function buildWg8Wilderness(seed: number): WildernessRuntimeWorld {
  const manifest = generateActIRegionManifest(seed, 1, ACT_I_WG8_CANDIDATE_OPTIONS);
  if (manifest.status === 'rejected') throw new RangeError(`WG8 ${manifest.stage}: ${manifest.reason}`);
  return installWg8Wilderness(refineActIRegionRouteCoverage(manifest).manifest);
}

export function installWg8Wilderness(manifest: ActIRegionManifest): WildernessRuntimeWorld {
  if (!ownsActIRegionManifest(manifest)) throw new RangeError('WG8 manifest is not owned by the generator');
  const { sites, story, dungeons, population } = manifest;
  const seed = sites.worldSeed;
  const { camp, terrain } = createActIRegionMap(manifest, 'world-' + seed + '-hero');
  const pads = sites.sitePlan.sites.flatMap(site => site.settlementPads ? [site.settlementPads] : []);
  const structures = pads.flatMap(pad => pad.buildings.map(building => ({
    ...building, obstacle:{...building.obstacle}, approach:{...building.approach}, variant:0
  })));
  const villages: VillagePopulation[] = pads.flatMap(pad => {
    if (pad.id === 'camp') return [];
    return [{
      id:pad.id,
      structures:structures.filter(structure => pad.buildings.some(building => building.id === structure.id)),
      residents:story.residents.filter(resident => resident.settlementId === pad.id).flatMap(resident => {
        const { role } = resident;
        if (role !== 'healer' && role !== 'civilian' && role !== 'blacksmith' && role !== 'quest') return [];
        return [{id:resident.id,role,position:{...resident.position},capability:'planned' as const}];
      })
    }];
  });
  const campResidents = getTownManifest().map(entry => {
    const resident = story.residents.find(item => item.settlementId === 'camp' && item.id === entry.id);
    if (!resident) throw new RangeError('WG8 camp resident missing: ' + entry.id);
    return { ...entry,position:resident.position,approach:resident.approach,interactionRange:resident.interactionRange };
  });
  const layout = {
    seed,camp:{...camp},
    obstacles:[...sites.terrain.surface.barriers.map(barrier=>({...barrier,id:barrier.id.replaceAll('/','-')})),
      ...structures.map(structure => structure.obstacle)],
    encounterPositions:population.starter.members.map(member => ({...member.spawn}))
  };
  // The installed simulation and renderer can index these shared static walls.
  layout.obstacles.forEach(Object.freeze);
  Object.freeze(layout.obstacles);
  return {
    layout, structures, villages, campResidents, regionManifest:manifest, usedFeatureFallback:false,
    environmentObjects:planWg8EnvironmentObjects(manifest,layout),
    features:[...story.features,...manifest.events.events.map(event => event.feature),
      ...population.bosses.map(boss => boss.feature)],
    dungeonEntrances:dungeons.map(dungeon => dungeon.link.entrance),
    dungeonInteriors:Object.fromEntries(dungeons.map(dungeon => [dungeon.link.entrance.id,dungeon.link.interior])),
    terrain:{
      ...sites.bounds, layout, biomeId:'corrupted_frontier', tileSize:MAP_CELL_SIZE, roadNetwork:'regional',
      tiles:terrain.tiles.map(tile => ({...tile,terrainId:groundMaterial[tile.terrainId] ?? 'dark_grass',variant:0})),
      roads:terrain.roads.map((road,index) => ({
        id:'road-wg8-' + index,width:road.width,from:{...road.points[0]!},to:{...road.points.at(-1)!},
        points:road.points.map(point => ({...point}))
      })),
      validation:{valid:true,errors:[],generationAttempts:sites.selectedAttempt+1,obstacleAttempts:0,usedFallback:false}
    }
  };
}
