// MIT — isolated Vite development-only region preview worker.
// Keep the full accepted lattice here; transfer only one display pixel per
// cell and compact diagnostic metadata. A rejected outcome has no raster.
import { buildRegionCandidateWithAnchorPlacement, type RegionCandidateOutcome } from '../game/world/regionCandidateAcceptance';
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

export type PreviewRequest =
  | {kind:'generate';seed:number;tolerance:number;resolution:10|20|40;layer:RegionPreviewLayer}
  | {kind:'layer';layer:RegionPreviewLayer}
  | {kind:'inspect';id:number;point:Point};
export interface PreviewAttempt {
  readonly index: number;
  readonly seed: number;
  readonly failure: string|null;
  readonly placementFailure: string|null;
  readonly components: number;
  readonly isolated: number;
}
export interface PreviewMetrics {
  readonly generationMs: number;
  readonly vertexCount: number;
  readonly cellCount: number;
  readonly barrierCount: number;
  readonly biomeMs: number;
  readonly suitabilityMs: number;
  readonly corruptionMs: number;
}
export interface PreviewRasterMetrics {
  readonly rasterMs: number;
  readonly rasterBytes: number;
}
export interface PreviewMetadata {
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
}
export type PreviewResponse =
  | {kind:'accepted';metadata:PreviewMetadata;raster:PreviewRaster;layer:RegionPreviewLayer;rasterMetrics:PreviewRasterMetrics}
  | {kind:'rejected';reason:string;attempts:readonly PreviewAttempt[];generationMs:number}
  | {kind:'raster';raster:PreviewRaster;layer:RegionPreviewLayer;rasterMetrics:PreviewRasterMetrics}
  | {kind:'point';id:number;info:PreviewInspectedPoint|null}
  | {kind:'error';message:string};

const scope=self as unknown as {
  onmessage: ((event:MessageEvent<PreviewRequest>)=>void)|null;
  postMessage(message:PreviewResponse,transfer?:Transferable[]):void;
};
let accepted: Extract<RegionCandidateOutcome,{status:'accepted'}>|undefined;
let biomes: RegionBiomeField|undefined,suitability: RegionSuitabilityField|undefined,corruption: RegionCorruptionField|undefined;
function attempts(outcome: RegionCandidateOutcome): readonly PreviewAttempt[] {
  return outcome.attempts.map(a=>({index:a.index,seed:a.terrainSeed,failure:a.failure,
    placementFailure:a.placement?.status==='rejected'?a.placement.reason:null,
    components:a.componentCount,isolated:a.isolatedSampleCount}));
}
function rasterize(surface: Extract<RegionCandidateOutcome,{status:'accepted'}>['plan']['surface'],
  layer: RegionPreviewLayer): {raster:PreviewRaster;rasterMetrics:PreviewRasterMetrics} {
  const start=performance.now(),raster=buildRegionPreviewRaster(surface,layer,biomes,corruption);
  return {raster,rasterMetrics:{rasterMs:performance.now()-start,rasterBytes:raster.rgba.byteLength}};
}
scope.onmessage=event=>{
  const message=event.data;
  try{
    if(!import.meta.env.DEV)throw Error('Region preview is development-only');
    if(message.kind==='generate'){
      accepted=undefined;biomes=undefined;suitability=undefined;corruption=undefined;
      const anchors: RegionAnchorPlacementRequest[]=[
        {id:'Town fixture',point:{x:1100,y:2100},maxDisplacement:message.tolerance},
        {id:'North fixture',point:{x:3100,y:900},maxDisplacement:message.tolerance},
        {id:'East fixture',point:{x:5500,y:2500},maxDisplacement:message.tolerance},
        {id:'Crypt fixture',point:{x:4300,y:3400},maxDisplacement:message.tolerance}
      ];
      const generationStart=performance.now();
      const outcome=buildRegionCandidateWithAnchorPlacement(message.seed,anchors,{
        cellSize:message.resolution===40?40:20,bedCellSize:message.resolution
      });
      const generationMs=performance.now()-generationStart;
      if(outcome.status==='rejected'){
        scope.postMessage({kind:'rejected',reason:outcome.reason,attempts:attempts(outcome),generationMs});
        return;
      }
      accepted=outcome;
      const s=outcome.plan.surface;
      const biomeStart=performance.now();
      biomes=buildRegionBiomeField(s,outcome.worldSeed);
      const biomeMs=performance.now()-biomeStart,suitabilityStart=performance.now();
      suitability=buildRegionSuitability(biomes);
      const suitabilityMs=performance.now()-suitabilityStart,c=suitability.connectivity;
      const previewAnchors=regionPreviewAnchors(outcome);
      // Explicit synthetic story sources for this diagnostic only. Use
      // resolved locations, never stale requested coordinates.
      const sourceSpecs=[
        {id:'crypt-fixture',anchor:'Crypt fixture',kind:'crypt',radius:960,strength:.9},
        {id:'ruin-fixture',anchor:'North fixture',kind:'ruin',radius:640,strength:.65},
        {id:'ritual-fixture',anchor:'East fixture',kind:'ritual',radius:800,strength:.95}
      ] as const;
      const sourceInputs: RegionCorruptionSource[]=[],skippedCorruptionSources: string[]=[];
      for(const spec of sourceSpecs){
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
      const metadata: PreviewMetadata={worldSeed:outcome.worldSeed,terrainSeed:outcome.terrainSeed,
        selectedAttempt:outcome.selectedAttempt,attempts:attempts(outcome),summary:summarizePreviewSurface(s),
        metrics:{generationMs,vertexCount:s.heightGrid.elevation.length,cellCount:s.cells.length,barrierCount:s.barriers.length,biomeMs,suitabilityMs,corruptionMs},
        biomeCoverage:biomes.coverage,suitabilityCoverage:suitability.coverage,siteFlags:suitability.flags,
        corruptionCoverage:corruption.coverage,corruptionSources:corruption.sources,corruptionEvidence:corruption.sourceEvidence,skippedCorruptionSources,
        anchors:previewAnchors,decks:s.decks.map(d=>d.footprint),passes:s.replayPasses.map(p=>p.footprint),
        rivers:s.rivers.map(r=>({start:r.start,end:r.end,supported:r.kind==='channel'&&supported.has(r.from)})),
        connectivity:{columns:c.columns,rows:c.rows,sampleSize:c.sampleSize,labels:c.componentBySample,
          largestComponent:largest,count:c.components.length}};
      const {raster,rasterMetrics}=rasterize(s,message.layer);
      scope.postMessage({kind:'accepted',metadata,raster,layer:message.layer,rasterMetrics},[raster.rgba.buffer]);
    }else if(message.kind==='layer'&&accepted){
      const {raster,rasterMetrics}=rasterize(accepted.plan.surface,message.layer);
      scope.postMessage({kind:'raster',raster,layer:message.layer,rasterMetrics},[raster.rgba.buffer]);
    }else if(message.kind==='inspect'){
      const p=accepted?inspectRegionPreviewPoint(accepted.plan.surface,message.point):null;
      const b=biomes?sampleRegionBiome(biomes,message.point):null;
      const site=suitability?sampleRegionSuitability(suitability,message.point):null;
      const taint=corruption?sampleRegionCorruption(corruption,message.point):null;
      scope.postMessage({kind:'point',id:message.id,
        info:p&&b&&site&&taint?{...p,biome:b.biome,biomeWeights:b.weights,effectiveMoisture:b.effectiveMoisture,
          waterDistance:b.waterDistance,siteSample:site,corruption:taint}:null});
    }
  }catch(error){
    scope.postMessage({kind:'error',message:error instanceof Error?error.message:String(error)});
  }
};
