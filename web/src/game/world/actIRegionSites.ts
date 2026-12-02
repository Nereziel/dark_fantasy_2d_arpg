// MIT — #208 WG4a: preserve Act I semantic IDs in a candidate region.
// The old 2200x1400 authoring reference is used ONLY to express relative
// anchors. Never scale the live world, NPCs, dungeon interiors or saves.
import { REGION_GENERATOR_VERSION, REGION_PREVIEW_BOUNDS, buildRegionMacroGeography } from './macroGeography';
import { buildRegionBiomeField, type RegionBiomeField } from './regionBiomes';
import { buildRegionReplayPassPlan, type ReplayPassPlan } from './regionReplayPasses';
import { REGION_CANDIDATE_DEFAULT_ATTEMPTS, REGION_CANDIDATE_MAX_ATTEMPTS, regionCandidateTerrainSeed,
  type RegionCandidateOptions } from './regionCandidateAcceptance';
import { createZoneNavigation, type ZoneBounds } from './navigation';
import { MAX_SITE_SEARCH_STEPS, planRegionSiteReservations, validateRegionSiteRequests,
  type RegionSiteRequest, type RegionSiteEvidence, type AcceptedRegionSitePlan, type RejectedRegionSitePlan } from './regionSiteReservations';

import { planGradedRegionSiteReservations, type SettlementGradingSearchEvidence } from './regionSettlementGradingSearch';

export interface ActIRegionSiteSpec extends RegionSiteRequest {
  readonly presentationKey: string;
  readonly dungeonId?: 'crypt'|'mine'|'cave';
}
function spec(id: string,kind: RegionSiteRequest['kind'],x: number,y: number,
  halfWidth: number,halfHeight: number,maxDisplacement: number,presentationKey: string,
  extra: Pick<ActIRegionSiteSpec,'dungeonId'|'centerBiomes'>={}): ActIRegionSiteSpec {
  return Object.freeze({id,kind,anchor:Object.freeze({x:x/2200,y:y/1400}),
    halfWidth,halfHeight,maxDisplacement,minGap:80,presentationKey,...extra,
    ...(extra.centerBiomes?{centerBiomes:Object.freeze([...extra.centerBiomes])}:{})});
}
/** All currently mandatory story features, three authored settlements
 * and three dungeon entrance identities. Crypt is one site with both
 * feature and dungeon identity. Mine/cave never had fixed authored
 * exterior points; their relative anchors are provisional design choices.
 * Reserve room for existing service/building envelopes, not a guarantee
 * of future successful internal building/NPC layout. */
export const ACT_I_REGION_SITE_SPECS=Object.freeze([
  spec('camp','settlement',390,470,260,200,1120,'region.camp'),
  spec('north-village','settlement',1120,230,180,160,960,'region.north-village'),
  spec('east-village','settlement',1910,960,180,160,960,'region.east-village'),
  spec('act1.corruption_site','exploration',1550,280,70,70,960,'world.corruptionSite'),
  spec('act1.corrupted_forest','exploration',1370,940,72,72,960,'world.corruptedForest',{centerBiomes:['woodland','deep-forest']}),
  spec('act1.abandoned_graveyard','exploration',1900,690,68,68,960,'world.abandonedGraveyard'),
  spec('act1.evidence_lead','exploration',870,1050,44,44,960,'world.evidenceLead'),
  spec('act1.grave_warden','exploration',1760,1140,86,86,960,'world.graveWarden'),
  spec('act1.tainted_beasts','exploration',1050,860,74,74,960,'world.taintedBeasts'),
  spec('act1.crypt_entrance','exploration',689,397,48,48,960,'world.cryptEntrance',{dungeonId:'crypt'}),
  spec('mine','exploration',1730,410,70,60,960,'dungeon.mineName',{dungeonId:'mine'}),
  spec('cave','exploration',1460,1190,60,60,960,'dungeon.caveName',{dungeonId:'cave',centerBiomes:['woodland','deep-forest']})
] as const);

/** Working selection of optional authored trail targets. The other six
 * exploration reservations stay off-road; mandatory walking access is
 * independent of whether these optional trails can be proposed. */
export const ACT_I_SECONDARY_TRAIL_SITE_IDS=Object.freeze(['act1.crypt_entrance','act1.corrupted_forest','mine'] as const);

export interface ActIRegionSiteOptions extends RegionCandidateOptions {
  /** Explicit joint assignment with the nearest resolved settlement. */
  readonly graveyardContext?: 'legacy'|'settlement-adjacent';
  /** Opt-in hard relief context for mine/cave, with the original default unchanged. */
  readonly dungeonContext?: 'legacy'|'rock-adjacent';
  readonly maxSiteSearchSteps?: number;
  /** Explicit alternative; old strict rectangle policy remains default. */
  readonly settlementMode?: 'strict'|'native-pads'|'graded-pads'|'mixed-dry-pads';
}
export interface ActIRegionSiteAttempt {
  readonly index: number;
  readonly terrainSeed: number;
  readonly failure: RejectedRegionSitePlan['reason']|null;
  readonly evidence: readonly RegionSiteEvidence[];
  readonly searchSteps: number;
  readonly grading?: SettlementGradingSearchEvidence;
}
interface CandidateBase {
  readonly version: typeof REGION_GENERATOR_VERSION;
  readonly worldSeed: number;
  readonly bounds: ZoneBounds;
  readonly attempts: readonly ActIRegionSiteAttempt[];
}
export interface AcceptedActIRegionSites extends CandidateBase {
  readonly status:'accepted';
  readonly terrainSeed:number;
  readonly selectedAttempt:number;
  readonly terrain:ReplayPassPlan;
  readonly biomes:RegionBiomeField;
  readonly sitePlan:AcceptedRegionSitePlan;
}
export interface RejectedActIRegionSites extends CandidateBase {
  readonly status:'rejected';
  readonly reason:'site-attempt-budget-exhausted';
}
export type ActIRegionSiteCandidate=AcceptedActIRegionSites|RejectedActIRegionSites;

/** Retry complete terrain candidates directly against semantic footprints,
 * not earlier synthetic point anchors. Preserve the root seed and reuse
 * the existing bounded terrain seed schedule. No unchecked fallback or
 * rejected installable geometry. This is still a preview manifest stage;
 * final buildings, entries/returns, routes, service and quest validation
 * must rerun on the installed geometry in later packages. */
export function buildActIRegionSiteCandidate(worldSeed: number,options:ActIRegionSiteOptions={}):ActIRegionSiteCandidate {
  regionCandidateTerrainSeed(worldSeed,0);
  const {bounds:dimensions=REGION_PREVIEW_BOUNDS,maxAttempts=REGION_CANDIDATE_DEFAULT_ATTEMPTS,
    maxSiteSearchSteps=MAX_SITE_SEARCH_STEPS,settlementMode='strict',dungeonContext='legacy',graveyardContext='legacy',...geometryOptions}=options;
  if(!Number.isSafeInteger(maxAttempts)||maxAttempts<1||maxAttempts>REGION_CANDIDATE_MAX_ATTEMPTS)
    throw new RangeError('Invalid Act I site attempt budget');
  if(settlementMode!=='strict'&&settlementMode!=='native-pads'&&settlementMode!=='graded-pads'&&settlementMode!=='mixed-dry-pads')throw new RangeError('Invalid settlement mode');
  if(dungeonContext!=='legacy'&&dungeonContext!=='rock-adjacent')throw new RangeError('Invalid dungeon context mode');
  if(graveyardContext!=='legacy'&&graveyardContext!=='settlement-adjacent')throw new RangeError('Invalid graveyard context mode');
  const requests=dungeonContext==='legacy'&&graveyardContext==='legacy'?ACT_I_REGION_SITE_SPECS:ACT_I_REGION_SITE_SPECS.map<RegionSiteRequest>(s=>{
    if(dungeonContext==='rock-adjacent'&&(s.id==='mine'||s.id==='cave'))return {...s,rockContext:s.id};
    if(graveyardContext==='settlement-adjacent'&&s.id==='act1.abandoned_graveyard')return {...s,settlementContext:'graveyard'};
    return s;
  });
  validateRegionSiteRequests(requests,maxSiteSearchSteps);
  const bounds=createZoneNavigation(dimensions).bounds,attempts:ActIRegionSiteAttempt[]=[];
  const base={version:REGION_GENERATOR_VERSION,worldSeed,bounds};
  for(let index=0;index<maxAttempts;index++){
    const terrainSeed=regionCandidateTerrainSeed(worldSeed,index);
    const terrain=buildRegionReplayPassPlan(buildRegionMacroGeography(terrainSeed,bounds),geometryOptions);
    const nativeBiomes=buildRegionBiomeField(terrain.surface,worldSeed);
    const graded=settlementMode==='graded-pads'?
      planGradedRegionSiteReservations(nativeBiomes,requests,maxSiteSearchSteps):undefined;
    const biomes=graded?.field??nativeBiomes;
    const sitePlan=graded?.plan??planRegionSiteReservations(biomes,requests,maxSiteSearchSteps,
      settlementMode==='graded-pads'?'native-pads':settlementMode);
    attempts.push(Object.freeze({index,terrainSeed,evidence:sitePlan.evidence,searchSteps:sitePlan.searchSteps,
      failure:sitePlan.status==='rejected'?sitePlan.reason:null,...(graded?{grading:graded.grading}:{})}));
    if(sitePlan.status==='placed')
      return Object.freeze({...base,status:'accepted',terrainSeed,selectedAttempt:index,terrain:biomes.surface===terrain.surface?terrain:Object.freeze({...terrain,surface:biomes.surface}),biomes,sitePlan,
        attempts:Object.freeze(attempts)});
  }
  return Object.freeze({...base,status:'rejected',reason:'site-attempt-budget-exhausted',attempts:Object.freeze(attempts)});
}
