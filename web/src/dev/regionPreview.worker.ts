// MIT — isolated Vite development-only region preview worker.
// Keep the full accepted lattice here; transfer only one display pixel per
// cell and compact diagnostic metadata. A rejected outcome has no raster.
import { buildRegionCandidateWithAnchorPlacement, type RegionCandidateOutcome } from '../game/world/regionCandidateAcceptance';
import { buildActIRegionSiteCandidate, ACT_I_SECONDARY_TRAIL_SITE_IDS, type ActIRegionSiteCandidate } from '../game/world/actIRegionSites';
import { planRegionTradeRoads, type RegionTradeRoadPlan } from '../game/world/regionTradeRoads';
import type { RegionReservedSite } from '../game/world/regionSiteReservations';
import type { ReplayPassSurface } from '../game/world/regionReplayPasses';
import type { RegionAnchorPlacementRequest } from '../game/world/regionAnchorPlacement';
import { buildRegionPreviewRaster, inspectRegionPreviewPoint, regionPreviewAnchors, summarizePreviewSurface,
  type RegionPreviewLayer, type PreviewRaster, type PreviewPointInfo, type PreviewAnchor, type PreviewSummary } from '../game/world/regionPreviewGeometry';
import { buildRegionBiomeField, sampleRegionBiome, type RegionBiomeField, type RegionBiomeCoverage, type RegionBiome } from '../game/world/regionBiomes';
import { buildRegionSuitability, sampleRegionSuitability, type RegionSuitabilityField, type RegionSiteCoverage, type RegionSiteSample } from '../game/world/regionSuitability';
import { buildRegionCorruptionField, canPlaceRegionCorruptionSource, sampleRegionCorruption,
  type RegionCorruptionField, type RegionCorruptionSource, type RegionCorruptionCoverage,
  type RegionCorruptionSourceEvidence, type RegionCorruptionSample } from '../game/world/regionCorruption';
import type { Point } from '../game/core/types';
import type { ReplayBridgeFootprint } from '../game/world/regionReplayBridges';
import { createRegionSurfaceProjection } from '../game/phaser/regionSurfaceProjection';
import type { IsometricRect } from '../game/phaser/isometricProjection';

export type PreviewMode='fixture'|'act-i';
export type PreviewRequest =
  | {kind:'generate';seed:number;tolerance:number;resolution:10|20|40;layer:RegionPreviewLayer;mode:PreviewMode}
  | {kind:'layer';layer:RegionPreviewLayer}
  | {kind:'isometric'}
  | {kind:'inspect'|'inspect-isometric';id:number;point:Point};
export interface PreviewIsometricGeometry {
  readonly bounds: Readonly<IsometricRect>;
  /** Four projected XY corners per row-major owning cell. */
  readonly corners: Float32Array<ArrayBuffer>;
}
export interface PreviewAttempt {
  readonly index: number;
  readonly seed: number;
  readonly failure: string|null;
  readonly placementFailure: string|null;
  readonly components?: number;
  readonly isolated?: number;
  readonly missingSites?: readonly string[];
  readonly searchSteps?: number;
}
export interface PreviewMetrics {
  readonly generationMs: number;
  readonly vertexCount: number;
  readonly cellCount: number;
  readonly barrierCount: number;
  readonly biomeMs: number;
  readonly suitabilityMs: number;
  readonly corruptionMs: number;
  readonly roadMs?: number;
}
export interface PreviewRasterMetrics {
  readonly rasterMs: number;
  readonly rasterBytes: number;
}
export interface PreviewActILayout {
  readonly sites: readonly RegionReservedSite[];
  readonly roads: RegionTradeRoadPlan;
}
export interface PreviewMetadata {
  readonly mode: PreviewMode;
  readonly layout?: PreviewActILayout;
  readonly metrics: PreviewMetrics;
  readonly worldSeed: number;
  readonly terrainSeed: number;
  readonly selectedAttempt: number;
  readonly attempts: readonly PreviewAttempt[];
  readonly summary: PreviewSummary;
  readonly biomeCoverage: readonly RegionBiomeCoverage[];
  readonly suitabilityCoverage: readonly RegionSiteCoverage[];
  readonly siteFlags: readonly number[];
  readonly corruptionCoverage: readonly RegionCorruptionCoverage[];
  readonly corruptionSources: readonly RegionCorruptionSource[];
  readonly corruptionEvidence: readonly RegionCorruptionSourceEvidence[];
  readonly skippedCorruptionSources: readonly string[];
  readonly anchors: readonly PreviewAnchor[];
  readonly decks: readonly ReplayBridgeFootprint[];
  readonly passes: readonly ReplayBridgeFootprint[];
  readonly rivers: readonly {start:Readonly<Point>;end:Readonly<Point>;supported:boolean}[];
  readonly connectivity: {readonly columns:number;readonly rows:number;readonly sampleSize:number;
    readonly labels:readonly number[];readonly largestComponent:number;readonly count:number};
}
export interface PreviewInspectedPoint extends PreviewPointInfo {
  readonly biome: RegionBiome;
  readonly biomeWeights: readonly number[];
  readonly effectiveMoisture: number;
  readonly waterDistance: number;
  readonly siteSample: RegionSiteSample;
  readonly corruption: RegionCorruptionSample;
  readonly reservationIds?: readonly string[];
  readonly proposedBuildingIds?: readonly string[];
}
export type PreviewResponse =
  | {kind:'accepted';metadata:PreviewMetadata;raster:PreviewRaster;layer:RegionPreviewLayer;rasterMetrics:PreviewRasterMetrics}
  | {kind:'rejected';reason:string;attempts:readonly PreviewAttempt[];generationMs:number}
  | {kind:'raster';raster:PreviewRaster;layer:RegionPreviewLayer;rasterMetrics:PreviewRasterMetrics}
  | {kind:'isometric';geometry:PreviewIsometricGeometry}
  | {kind:'point';id:number;info:PreviewInspectedPoint|null}
  | {kind:'error';message:string};

const scope=self as unknown as {
  onmessage: ((event:MessageEvent<PreviewRequest>)=>void)|null;
  postMessage(message:PreviewResponse,transfer?:Transferable[]):void;
};
let accepted: ReplayPassSurface|undefined,layout:PreviewActILayout|undefined;
let projection: ReturnType<typeof createRegionSurfaceProjection>|undefined;
let biomes: RegionBiomeField|undefined,suitability: RegionSuitabilityField|undefined,corruption: RegionCorruptionField|undefined;
function attempts(outcome: RegionCandidateOutcome): readonly PreviewAttempt[] {
  return outcome.attempts.map(a=>({index:a.index,seed:a.terrainSeed,failure:a.failure,
    placementFailure:a.placement?.status==='rejected'?a.placement.reason:null,
    components:a.componentCount,isolated:a.isolatedSampleCount}));
}
function siteAttempts(outcome:ActIRegionSiteCandidate):readonly PreviewAttempt[]{
  return outcome.attempts.map(a=>({index:a.index,seed:a.terrainSeed,failure:a.failure,placementFailure:null,
    missingSites:a.evidence.filter(e=>!e.localCount).map(e=>e.id),searchSteps:a.searchSteps}));
}
function rasterize(surface: ReplayPassSurface,
  layer: RegionPreviewLayer): {raster:PreviewRaster;rasterMetrics:PreviewRasterMetrics} {
  const start=performance.now(),raster=buildRegionPreviewRaster(surface,layer,biomes,corruption);
  return {raster,rasterMetrics:{rasterMs:performance.now()-start,rasterBytes:raster.rgba.byteLength}};
}
scope.onmessage=event=>{
  const message=event.data;
  try{
    if(!import.meta.env.DEV)throw Error('Region preview is development-only');
    if(message.kind==='generate'){
      accepted=undefined;layout=undefined;biomes=undefined;suitability=undefined;corruption=undefined;projection=undefined;
      if(message.mode!=='fixture'&&message.mode!=='act-i')throw new RangeError('Invalid preview mode');
      const anchors: RegionAnchorPlacementRequest[]=[
        {id:'Town fixture',point:{x:1100,y:2100},maxDisplacement:message.tolerance},
        {id:'North fixture',point:{x:3100,y:900},maxDisplacement:message.tolerance},
        {id:'East fixture',point:{x:5500,y:2500},maxDisplacement:message.tolerance},
        {id:'Crypt fixture',point:{x:4300,y:3400},maxDisplacement:message.tolerance}
      ];
      const generationStart=performance.now(),options={cellSize:message.resolution===40?40 as const:20 as const,
        bedCellSize:message.resolution};
      let worldSeed:number,terrainSeed:number,selectedAttempt:number,attemptEvidence:readonly PreviewAttempt[],
        previewAnchors:readonly PreviewAnchor[],generationMs:number,biomeMs:number,roadMs:number|undefined;
      if(message.mode==='act-i'){
        const outcome=buildActIRegionSiteCandidate(message.seed,{...options,settlementMode:'native-pads'});
        generationMs=performance.now()-generationStart;
        attemptEvidence=siteAttempts(outcome);
        if(outcome.status==='rejected'){
          scope.postMessage({kind:'rejected',reason:outcome.reason,attempts:attemptEvidence,generationMs});return;
        }
        accepted=outcome.terrain.surface;biomes=outcome.biomes;
        // Already included in the site-candidate generation metric.
        biomeMs=0;
        worldSeed=outcome.worldSeed;terrainSeed=outcome.terrainSeed;selectedAttempt=outcome.selectedAttempt;
        const start=performance.now(),roads=planRegionTradeRoads(biomes,outcome.sitePlan.sites,
          {routeQuality:'compact',secondarySiteIds:ACT_I_SECONDARY_TRAIL_SITE_IDS});
        roadMs=performance.now()-start;
        layout={sites:outcome.sitePlan.sites,roads};
        previewAnchors=layout.sites.map(s=>({id:s.id,requested:s.requestedPoint,resolved:s.point,displacement:s.displacement}));
      }else{
        const outcome=buildRegionCandidateWithAnchorPlacement(message.seed,anchors,options);
        generationMs=performance.now()-generationStart;attemptEvidence=attempts(outcome);
        if(outcome.status==='rejected'){
          scope.postMessage({kind:'rejected',reason:outcome.reason,attempts:attemptEvidence,generationMs});return;
        }
        accepted=outcome.plan.surface;
        worldSeed=outcome.worldSeed;terrainSeed=outcome.terrainSeed;selectedAttempt=outcome.selectedAttempt;
        const start=performance.now();biomes=buildRegionBiomeField(accepted,worldSeed);biomeMs=performance.now()-start;
        previewAnchors=regionPreviewAnchors(outcome);
      }
      const s=accepted,suitabilityStart=performance.now();
      suitability=buildRegionSuitability(biomes);
      const suitabilityMs=performance.now()-suitabilityStart,c=suitability.connectivity;
      // Explicit synthetic story sources for this diagnostic only. Use
      // resolved locations, never stale requested coordinates.
      const sourceSpecs=[
        {id:'crypt-fixture',anchor:'Crypt fixture',kind:'crypt',radius:960,strength:.9},
        {id:'ruin-fixture',anchor:'North fixture',kind:'ruin',radius:640,strength:.65},
        {id:'ritual-fixture',anchor:'East fixture',kind:'ritual',radius:800,strength:.95}
      ] as const;
      const sourceInputs: RegionCorruptionSource[]=[],skippedCorruptionSources: string[]=[];
      for(const spec of message.mode==='fixture'?sourceSpecs:[]){
        const anchor=previewAnchors.find(a=>a.id===spec.anchor);
        if(!anchor||!canPlaceRegionCorruptionSource(biomes,anchor.resolved)){
          skippedCorruptionSources.push(spec.id+': unavailable dry non-crossing cell');continue;
        }
        sourceInputs.push({id:spec.id,kind:spec.kind,radius:spec.radius,strength:spec.strength,point:anchor.resolved});
      }
      const corruptionStart=performance.now();
      corruption=buildRegionCorruptionField(biomes,sourceInputs);
      const corruptionMs=performance.now()-corruptionStart;
      const supported=new Set(s.channelProfiles.filter(p=>p.supported).map(p=>p.riverFrom));
      const largest=[...c.components].sort((a,b)=>b.sampleCount-a.sampleCount||a.id-b.id)[0]?.id??-1;
      const metadata: PreviewMetadata={mode:message.mode,...(layout?{layout}:{}),worldSeed,terrainSeed,
        selectedAttempt,attempts:attemptEvidence,summary:summarizePreviewSurface(s),
        metrics:{generationMs,vertexCount:s.heightGrid.elevation.length,cellCount:s.cells.length,barrierCount:s.barriers.length,biomeMs,suitabilityMs,corruptionMs,
          ...(roadMs!==undefined?{roadMs}:{})},
        biomeCoverage:biomes.coverage,suitabilityCoverage:suitability.coverage,siteFlags:suitability.flags,
        corruptionCoverage:corruption.coverage,corruptionSources:corruption.sources,corruptionEvidence:corruption.sourceEvidence,skippedCorruptionSources,
        anchors:previewAnchors,decks:s.decks.map(d=>d.footprint),passes:s.replayPasses.map(p=>p.footprint),
        rivers:s.rivers.map(r=>({start:r.start,end:r.end,supported:r.kind==='channel'&&supported.has(r.from)})),
        connectivity:{columns:c.columns,rows:c.rows,sampleSize:c.sampleSize,labels:c.componentBySample,
          largestComponent:largest,count:c.components.length}};
      const {raster,rasterMetrics}=rasterize(s,message.layer);
      scope.postMessage({kind:'accepted',metadata,raster,layer:message.layer,rasterMetrics},[raster.rgba.buffer]);
    }else if(message.kind==='layer'&&accepted){
      const {raster,rasterMetrics}=rasterize(accepted,message.layer);
      scope.postMessage({kind:'raster',raster,layer:message.layer,rasterMetrics},[raster.rgba.buffer]);
    }else if(message.kind==='isometric'&&accepted){
      projection??=createRegionSurfaceProjection(accepted);
      const corners=new Float32Array(accepted.cells.length*8);
      for(const cell of accepted.cells)for(const [i,p] of projection.cellOutline(cell.id).entries()){
        corners[cell.id*8+i*2]=p.x;
        corners[cell.id*8+i*2+1]=p.y;
      }
      scope.postMessage({kind:'isometric',geometry:{bounds:projection.bounds,corners}},[corners.buffer]);
    }else if(message.kind==='inspect'||message.kind==='inspect-isometric'){
      const world=message.kind==='inspect-isometric'?projection?.pick(message.point)?.point:message.point;
      if(!world){scope.postMessage({kind:'point',id:message.id,info:null});return;}
      const p=accepted?inspectRegionPreviewPoint(accepted,world):null;
      const b=biomes?sampleRegionBiome(biomes,world):null;
      const site=suitability?sampleRegionSuitability(suitability,world):null;
      const taint=corruption?sampleRegionCorruption(corruption,world):null;
      const owns=(f:Readonly<{x:number;y:number;width:number;height:number}>)=>world.x>=f.x&&world.y>=f.y&&
        world.x<f.x+f.width&&world.y<f.y+f.height;
      scope.postMessage({kind:'point',id:message.id,
        info:p&&b&&site&&taint?{...p,biome:b.biome,biomeWeights:b.weights,effectiveMoisture:b.effectiveMoisture,
          waterDistance:b.waterDistance,siteSample:site,corruption:taint,...(layout?{
            reservationIds:layout.sites.filter(s=>owns(s.footprint)).map(s=>s.id),
            proposedBuildingIds:layout.sites.flatMap(s=>s.settlementPads?.buildings.filter(b=>owns(b.obstacle)).map(b=>b.id)??[])
          }:{})}:null});
    }
  }catch(error){
    scope.postMessage({kind:'error',message:error instanceof Error?error.message:String(error)});
  }
};
