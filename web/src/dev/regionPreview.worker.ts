// MIT — isolated Vite development-only region preview worker.
// Keep the full accepted lattice here; transfer only one display pixel per
// cell and compact diagnostic metadata. A rejected outcome has no raster.
import { buildRegionCandidateWithAnchorPlacement, type RegionCandidateOutcome } from '../game/world/regionCandidateAcceptance';
import type { RegionAnchorPlacementRequest } from '../game/world/regionAnchorPlacement';
import { buildRegionPreviewRaster, inspectRegionPreviewPoint, regionPreviewAnchors, summarizePreviewSurface,
  type RegionPreviewLayer, type PreviewRaster, type PreviewPointInfo, type PreviewAnchor, type PreviewSummary } from '../game/world/regionPreviewGeometry';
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
  readonly anchors: readonly PreviewAnchor[];
  readonly decks: readonly ReplayBridgeFootprint[];
  readonly passes: readonly ReplayBridgeFootprint[];
  readonly rivers: readonly {start:Readonly<Point>;end:Readonly<Point>;supported:boolean}[];
  readonly connectivity: {readonly columns:number;readonly rows:number;readonly sampleSize:number;
    readonly labels:readonly number[];readonly largestComponent:number;readonly count:number};
}
export type PreviewResponse =
  | {kind:'accepted';metadata:PreviewMetadata;raster:PreviewRaster;layer:RegionPreviewLayer;rasterMetrics:PreviewRasterMetrics}
  | {kind:'rejected';reason:string;attempts:readonly PreviewAttempt[];generationMs:number}
  | {kind:'raster';raster:PreviewRaster;layer:RegionPreviewLayer;rasterMetrics:PreviewRasterMetrics}
  | {kind:'point';id:number;info:PreviewPointInfo|null}
  | {kind:'error';message:string};

const scope=self as unknown as {
  onmessage: ((event:MessageEvent<PreviewRequest>)=>void)|null;
  postMessage(message:PreviewResponse,transfer?:Transferable[]):void;
};
let accepted: Extract<RegionCandidateOutcome,{status:'accepted'}>|undefined;
function attempts(outcome: RegionCandidateOutcome): readonly PreviewAttempt[] {
  return outcome.attempts.map(a=>({index:a.index,seed:a.terrainSeed,failure:a.failure,
    placementFailure:a.placement?.status==='rejected'?a.placement.reason:null,
    components:a.componentCount,isolated:a.isolatedSampleCount}));
}
function rasterize(surface: Extract<RegionCandidateOutcome,{status:'accepted'}>['plan']['surface'],
  layer: RegionPreviewLayer): {raster:PreviewRaster;rasterMetrics:PreviewRasterMetrics} {
  const start=performance.now(),raster=buildRegionPreviewRaster(surface,layer);
  return {raster,rasterMetrics:{rasterMs:performance.now()-start,rasterBytes:raster.rgba.byteLength}};
}
scope.onmessage=event=>{
  const message=event.data;
  try{
    if(!import.meta.env.DEV)throw Error('Region preview is development-only');
    if(message.kind==='generate'){
      accepted=undefined;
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
      const s=outcome.plan.surface,c=outcome.plan.after;
      const supported=new Set(s.channelProfiles.filter(p=>p.supported).map(p=>p.riverFrom));
      const largest=[...c.components].sort((a,b)=>b.sampleCount-a.sampleCount||a.id-b.id)[0]?.id??-1;
      const metadata: PreviewMetadata={worldSeed:outcome.worldSeed,terrainSeed:outcome.terrainSeed,
        selectedAttempt:outcome.selectedAttempt,attempts:attempts(outcome),summary:summarizePreviewSurface(s),
        metrics:{generationMs,vertexCount:s.heightGrid.elevation.length,cellCount:s.cells.length,barrierCount:s.barriers.length},
        anchors:regionPreviewAnchors(outcome),decks:s.decks.map(d=>d.footprint),passes:s.replayPasses.map(p=>p.footprint),
        rivers:s.rivers.map(r=>({start:r.start,end:r.end,supported:r.kind==='channel'&&supported.has(r.from)})),
        connectivity:{columns:c.columns,rows:c.rows,sampleSize:c.sampleSize,labels:c.componentBySample,
          largestComponent:largest,count:c.components.length}};
      const {raster,rasterMetrics}=rasterize(s,message.layer);
      scope.postMessage({kind:'accepted',metadata,raster,layer:message.layer,rasterMetrics},[raster.rgba.buffer]);
    }else if(message.kind==='layer'&&accepted){
      const {raster,rasterMetrics}=rasterize(accepted.plan.surface,message.layer);
      scope.postMessage({kind:'raster',raster,layer:message.layer,rasterMetrics},[raster.rgba.buffer]);
    }else if(message.kind==='inspect'){
      scope.postMessage({kind:'point',id:message.id,
        info:accepted?inspectRegionPreviewPoint(accepted.plan.surface,message.point):null});
    }
  }catch(error){
    scope.postMessage({kind:'error',message:error instanceof Error?error.message:String(error)});
  }
};
