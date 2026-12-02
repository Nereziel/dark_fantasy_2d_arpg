// MIT — #208 WG2c3m: diagnostic visualization of the accepted replay surface.
// No terrain generation, water reclassification, collision edits or live renderer dependency.
import type { Point } from '../core/types';
import { sampleMacroGeography } from './macroGeography';
import { sampleReplayBridgeElevation } from './regionReplayBridges';
import type { RegionCandidateOutcome } from './regionCandidateAcceptance';
import type { ReplayPassSurface } from './regionReplayPasses';

import { REGION_BIOMES, sampleRegionBiome, type RegionBiomeField } from './regionBiomes';

import type { RegionCorruptionField } from './regionCorruption';

export type RegionPreviewLayer = 'terrain'|'water'|'crossings'|'collision'|'biomes'|'biome-blend'|'corruption';
export const REGION_CORRUPTION_COLOR=Object.freeze([85,48,100] as const);
export const REGION_BIOME_PALETTE=Object.freeze([
  Object.freeze([180,156,106] as const), // dry scrub
  Object.freeze([160,182,108] as const), // meadow
  Object.freeze([89,131,76] as const),   // woodland
  Object.freeze([52,92,64] as const),    // deep forest
  Object.freeze([102,142,132] as const), // wetland
  Object.freeze([146,145,135] as const), // highland
  Object.freeze([80,125,154] as const)   // water reservation
] as const);
export function isBiomePreviewLayer(layer: RegionPreviewLayer): boolean {
  return layer==='biomes'||layer==='biome-blend'||layer==='corruption';
}
export const REGION_PREVIEW_COLORS=Object.freeze({
  river:Object.freeze([46,112,147] as const),
  lake:Object.freeze([36,83,130] as const),
  shore:Object.freeze([90,141,166] as const),
  steep:Object.freeze([142,84,66] as const),
  blocked:Object.freeze([178,76,71] as const),
  clear:Object.freeze([55,79,67] as const),
  deck:Object.freeze([216,169,96] as const),
  pass:Object.freeze([140,183,117] as const)
});
export interface PreviewRaster {
  readonly columns: number;
  readonly rows: number;
  readonly cellSize: number;
  readonly width: number;
  readonly height: number;
  /** Row-major RGBA, one pixel per owning cell. Last row/column must be
   * clipped to bounds at draw time; do not stretch the entire raster. */
  readonly rgba: Uint8ClampedArray<ArrayBuffer>;
  readonly minElevation: number;
  readonly maxElevation: number;
}
export interface PreviewPointInfo {
  readonly cellId: number;
  readonly groundElevation: number;
  readonly walkingElevation: number;
  readonly maxSlope: number;
  readonly blocked: boolean;
  readonly steep: boolean;
  readonly river: boolean;
  readonly lakeId: number;
  readonly wetLakeIds: readonly number[];
  readonly lakeShore: boolean;
  readonly deckId?: string;
  readonly replayPassId?: string;
}
export interface PreviewAnchor {
  readonly id: string;
  readonly requested: Readonly<Point>;
  readonly resolved: Readonly<Point>;
  readonly displacement: number;
}
export interface PreviewSummary {
  readonly blockedCells: number;
  readonly riverCells: number;
  readonly lakeCoreCells: number;
  readonly shoreCells: number;
  readonly steepCells: number;
  readonly deckCells: number;
  readonly passCells: number;
  readonly supportedChannels: number;
  readonly unsupportedChannels: number;
}
export function summarizePreviewSurface(surface: ReplayPassSurface): PreviewSummary {
  let blockedCells=0,riverCells=0,lakeCoreCells=0,shoreCells=0,steepCells=0,deckCells=0,passCells=0;
  for(const c of surface.cells){
    if(c.blocked)blockedCells++;
    if(c.river)riverCells++;
    if(c.lakeId!==-1)lakeCoreCells++;
    if(c.lakeShore)shoreCells++;
    if(c.steep)steepCells++;
    if(c.deckId)deckCells++;
    if(c.replayPassId)passCells++;
  }
  const supportedChannels=surface.channelProfiles.filter(p=>p.supported).length;
  return Object.freeze({blockedCells,riverCells,lakeCoreCells,shoreCells,steepCells,deckCells,passCells,
    supportedChannels,unsupportedChannels:surface.channelProfiles.length-supportedChannels});
}

/** Preview exact classifications, not a second approximate water mask.
 * Terrain colors use the real bilinear cell midpoint and its native slope
 * direction, never substitute deck height for the river bed. */
export function buildRegionPreviewRaster(surface: ReplayPassSurface,layer: RegionPreviewLayer,biomes?: RegionBiomeField,corruption?: RegionCorruptionField): PreviewRaster {
  if(!['terrain','water','crossings','collision','biomes','biome-blend','corruption'].includes(layer))throw new RangeError('Invalid preview layer');
  if(isBiomePreviewLayer(layer)&&(!biomes||biomes.surface!==surface))throw Error('Missing owning biome field');
  if(layer==='corruption'&&(!corruption||corruption.biomes!==biomes))throw Error('Missing owning corruption field');
  const g=surface.heightGrid,{columns,rows,cellSize,bounds}=surface;
  if(g.columns!==columns||g.rows!==rows||g.cellSize!==cellSize||
    surface.cells.length!==columns*rows)throw Error('Detached preview lattice');
  let minElevation=Infinity,maxElevation=-Infinity;
  for(const z of g.elevation){minElevation=Math.min(minElevation,z);maxElevation=Math.max(maxElevation,z);}
  const range=Math.max(1,maxElevation-minElevation),stride=columns+1;
  const rgba=new Uint8ClampedArray(columns*rows*4);
  for(const c of surface.cells){
    const i=Math.floor(c.id/columns)*stride+c.id%columns;
    const a=g.elevation[i]!,b=g.elevation[i+1]!,d=g.elevation[i+stride]!,e=g.elevation[i+stride+1]!;
    const z=(a+b+d+e)/4,t=(z-minElevation)/range;
    const dx=((b-a)+(e-d))/(2*c.width),dy=((d-a)+(e-b))/(2*c.height);
    // Fixed directional hillshade, purely visual. Normal from actual ground.
    const shade=Math.max(.55,Math.min(1.25,1+(dx+dy)*.65));
    const terrain=[(61+114*t)*shade,(87+85*t)*shade,(58+84*t)*shade];
    const colors=REGION_PREVIEW_COLORS;
    let color: readonly number[]=terrain;
    if(layer==='water'||layer==='crossings'){
      if(c.lakeId!==-1)color=colors.lake;
      else if(c.lakeShore)color=colors.shore;
      else if(c.river)color=colors.river;
      else if(c.steep)color=colors.steep;
      if(layer==='crossings'){
        if(c.replayPassId)color=colors.pass;
        if(c.deckId)color=colors.deck;
      }
    }else if(layer==='collision')color=c.blocked?colors.blocked:colors.clear;
    else if(isBiomePreviewLayer(layer)){
      const field=biomes!,label=field.labels[c.id]!;
      if(layer==='biomes'||REGION_BIOMES[label]==='water-reservation')color=REGION_BIOME_PALETTE[label]!;
      else{
        const p=sampleRegionBiome(field,{x:c.x+c.width/2,y:c.y+c.height/2})!;
        color=[0,1,2].map(channel=>p.weights.reduce((sum,w,k)=>sum+w*REGION_BIOME_PALETTE[k]![channel]!,0)*shade);
        if(layer==='corruption'){
          const t=corruption!.intensity[c.id]!;
          color=color.map((v,k)=>v*(1-t)+REGION_CORRUPTION_COLOR[k]!*t);
        }
      }
    }
    rgba.set([color[0]!,color[1]!,color[2]!,255],c.id*4);
  }
  return Object.freeze({columns,rows,cellSize,width:bounds.width,height:bounds.height,rgba,minElevation,maxElevation});
}

/** Half-open owning cell at the inspected point. Ground is continuous;
 * a deck is a separate walking surface only inside its owned footprint. */
export function inspectRegionPreviewPoint(surface: ReplayPassSurface,point: Readonly<Point>): PreviewPointInfo|null {
  const {bounds,cellSize,columns}=surface;
  if(!Number.isFinite(point.x)||!Number.isFinite(point.y)||point.x<0||point.y<0||
    point.x>=bounds.width||point.y>=bounds.height)return null;
  const cellId=Math.floor(point.y/cellSize)*columns+Math.floor(point.x/cellSize),c=surface.cells[cellId]!;
  const groundElevation=sampleMacroGeography(surface.heightGrid,point)!.elevation;
  let walkingElevation=groundElevation;
  if(c.deckId){
    const deck=surface.decks.find(d=>d.id===c.deckId);
    if(!deck)throw Error('Missing owning deck in preview');
    const z=sampleReplayBridgeElevation(deck,point);
    if(z===null)throw Error('Deck owner outside its preview footprint');
    walkingElevation=z;
  }
  return Object.freeze({cellId,groundElevation,walkingElevation,maxSlope:c.maxSlope,
    blocked:c.blocked,steep:c.steep,river:c.river,lakeId:c.lakeId,wetLakeIds:c.wetLakeIds,
    lakeShore:c.lakeShore,...(c.deckId?{deckId:c.deckId}:{}),
    ...(c.replayPassId?{replayPassId:c.replayPassId}:{})});
}

/** Reject outcomes do not have geometry or resolved anchors to visualize. */
export function regionPreviewAnchors(outcome: RegionCandidateOutcome): readonly PreviewAnchor[] {
  if(outcome.status!=='accepted')return Object.freeze([]);
  const resolved=outcome.resolvedAnchors??outcome.requiredAnchors.map(a=>({
    id:a.id,point:a.point,requestedPoint:a.point,displacement:0
  }));
  return Object.freeze(resolved.map(a=>Object.freeze({id:a.id,requested:a.requestedPoint,
    resolved:a.point,displacement:a.displacement})));
}
