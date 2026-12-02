// MIT — #208 WG3c: source-driven corruption as a derived ecological overlay.
// No spontaneous sources, new obstacles, water edits, biome relabeling or content.
import type { Point } from '../core/types';
import { REGION_BIOMES, type RegionBiomeField } from './regionBiomes';

export const REGION_CORRUPTION_KINDS=Object.freeze(['crypt','ruin','ritual'] as const);
export type RegionCorruptionKind=typeof REGION_CORRUPTION_KINDS[number];
export const MAX_CORRUPTION_SOURCES=16;
export const MAX_CORRUPTION_RADIUS=1280;
export const REGION_CORRUPTION_BANDS=Object.freeze(['clean','trace','blighted','severe'] as const);
export type RegionCorruptionBand=typeof REGION_CORRUPTION_BANDS[number];
export interface RegionCorruptionSource {
  readonly id: string;
  readonly kind: RegionCorruptionKind;
  readonly point: Readonly<Point>;
  /** Maximum terrain-weighted travel cost in world units. */
  readonly radius: number;
  readonly strength: number;
}
export interface RegionCorruptionCoverage {
  readonly band: RegionCorruptionBand;
  readonly cellCount: number;
  readonly area: number;
}
export interface RegionCorruptionSourceEvidence {
  readonly id: string;
  readonly cellId: number;
  readonly influencedCellCount: number;
  readonly influencedArea: number;
  readonly dominantArea: number;
}
export interface RegionCorruptionField {
  readonly biomes: RegionBiomeField;
  /** Canonical ID order, not caller order. */
  readonly sources: readonly RegionCorruptionSource[];
  readonly intensity: readonly number[];
  /** Index into sources, or -1 on clean cells. */
  readonly dominantSource: readonly number[];
  readonly coverage: readonly RegionCorruptionCoverage[];
  readonly sourceEvidence: readonly RegionCorruptionSourceEvidence[];
}
export interface RegionCorruptionSample {
  readonly cellId: number;
  readonly intensity: number;
  readonly band: RegionCorruptionBand;
  readonly sourceId: string|null;
  readonly sourceKind: RegionCorruptionKind|null;
}

function cellAt(b: RegionBiomeField,p: Readonly<Point>): number {
  const {bounds,columns,cellSize}=b.surface;
  if(!Number.isFinite(p.x)||!Number.isFinite(p.y)||p.x<0||p.y<0||p.x>=bounds.width||p.y>=bounds.height)return -1;
  return Math.floor(p.y/cellSize)*columns+Math.floor(p.x/cellSize);
}
function water(b: RegionBiomeField,id: number): boolean {
  return REGION_BIOMES[b.labels[id]!] === 'water-reservation';
}
/** A source must occupy a dry, unblocked, non-crossing owning cell. This
 * checks a single cell, not a building footprint or story/quest validity. */
export function canPlaceRegionCorruptionSource(b: RegionBiomeField,p: Readonly<Point>): boolean {
  const id=cellAt(b,p);if(id<0)return false;
  const c=b.surface.cells[id]!;
  return !water(b,id)&&!c.blocked&&!c.deckId&&!c.replayPassId;
}
export function regionCorruptionBand(intensity: number): RegionCorruptionBand {
  if(!Number.isFinite(intensity)||intensity<0||intensity>1)throw new RangeError('Invalid corruption intensity');
  return intensity===0?'clean':intensity<.25?'trace':intensity<.65?'blighted':'severe';
}
interface QueueItem {readonly id:number;readonly cost:number;}
function earlier(a: QueueItem,b: QueueItem): boolean {
  return a.cost<b.cost||(a.cost===b.cost&&a.id<b.id);
}
class CostQueue {
  private readonly heap: QueueItem[]=[];
  push(item: QueueItem): void {
    const h=this.heap;let i=h.length;h.push(item);
    while(i>0){const parent=(i-1)>>1;if(!earlier(item,h[parent]!))break;h[i]=h[parent]!;i=parent;}
    h[i]=item;
  }
  pop(): QueueItem|undefined {
    const h=this.heap,first=h[0],last=h.pop();
    if(!first||!last||!h.length)return first;
    let i=0;
    while(i*2+1<h.length){
      let child=i*2+1;
      if(child+1<h.length&&earlier(h[child+1]!,h[child]!))child++;
      if(!earlier(h[child]!,last))break;
      h[i]=h[child]!;i=child;
    }
    h[i]=last;return first;
  }
}

/** Each explicit source starts at its owning dry cell center. D4 shortest
 * cost = actual center distance + 2 * absolute ground elevation change.
 * Reserved water (including under decks) cannot carry the field; dry
 * steep land may, because environmental influence is not actor motion.
 * A smooth compact falloff reaches zero at the radius. Max composition
 * avoids overlapping source inflation; canonical ID breaks exact ties.
 * No global random term; no sources means identically zero everywhere.
 * Work is bounded by the existing lattice cap and MAX_CORRUPTION_SOURCES.
 */
export function buildRegionCorruptionField(biomes: RegionBiomeField,
  inputs: readonly RegionCorruptionSource[]): RegionCorruptionField {
  const s=biomes.surface,{cells,columns,rows,heightGrid:g}=s,n=cells.length;
  if(inputs.length>MAX_CORRUPTION_SOURCES)throw new RangeError('Too many corruption sources');
  if(n>300_000||n!==columns*rows||biomes.labels.length!==n)throw new RangeError('Invalid corruption lattice');
  const ids=new Set<string>();
  for(const a of inputs){
    if(typeof a.id!=='string'||!a.id.trim()||a.id.length>128||ids.has(a.id)||
      !REGION_CORRUPTION_KINDS.includes(a.kind)||!Number.isFinite(a.radius)||a.radius<=0||a.radius>MAX_CORRUPTION_RADIUS||
      !Number.isFinite(a.strength)||a.strength<=0||a.strength>1||!canPlaceRegionCorruptionSource(biomes,a.point))
      throw new RangeError('Invalid corruption source: '+a.id);
    ids.add(a.id);
  }
  const sources=Object.freeze([...inputs].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0)
    .map(a=>Object.freeze({...a,point:Object.freeze({...a.point})})));
  const intensity=new Array<number>(n).fill(0),dominantSource=new Array<number>(n).fill(-1);
  const dist=new Float64Array(n),elevation=new Float64Array(n),xs=new Float64Array(columns),ys=new Float64Array(rows);
  for(let col=0;col<columns;col++){const c=cells[col]!;xs[col]=c.x+c.width/2;}
  for(let row=0;row<rows;row++){const c=cells[row*columns]!;ys[row]=c.y+c.height/2;}
  const stride=columns+1;
  for(const c of cells){
    const i=Math.floor(c.id/columns)*stride+c.id%columns;
    elevation[c.id]=(g.elevation[i]!+g.elevation[i+1]!+g.elevation[i+stride]!+g.elevation[i+stride+1]!)/4;
  }
  const evidence=sources.map(a=>({id:a.id,cellId:cellAt(biomes,a.point),influencedCellCount:0,influencedArea:0,dominantArea:0}));
  for(let k=0;k<sources.length;k++){
    const a=sources[k]!,stats=evidence[k]!,origin=stats.cellId,queue=new CostQueue();
    dist.fill(Infinity);dist[origin]=0;queue.push({id:origin,cost:0});
    for(let item=queue.pop();item;item=queue.pop()){
      const {id,cost}=item;if(cost!==dist[id])continue;
      const t=cost/a.radius,value=a.strength*(1-t)*(1-t)*(1+2*t);
      if(value<=0)continue;
      const c=cells[id]!,col=id%columns,row=Math.floor(id/columns);
      stats.influencedCellCount++;stats.influencedArea+=c.width*c.height;
      if(value>intensity[id]!){intensity[id]=value;dominantSource[id]=k;}
      const visit=(to: number,step: number): void=>{
        if(water(biomes,to))return;
        const next=cost+step+2*Math.abs(elevation[to]!-elevation[id]!);
        if(next>=a.radius||next>=dist[to]!)return;
        dist[to]=next;queue.push({id:to,cost:next});
      };
      if(col>0)visit(id-1,xs[col]!-xs[col-1]!);
      if(col+1<columns)visit(id+1,xs[col+1]!-xs[col]!);
      if(row>0)visit(id-columns,ys[row]!-ys[row-1]!);
      if(row+1<rows)visit(id+columns,ys[row+1]!-ys[row]!);
    }
  }
  const coverage=REGION_CORRUPTION_BANDS.map(band=>({band,cellCount:0,area:0}));
  for(const c of cells){
    const area=c.width*c.height,stats=coverage[REGION_CORRUPTION_BANDS.indexOf(regionCorruptionBand(intensity[c.id]!))]!;
    stats.cellCount++;stats.area+=area;
    const owner=dominantSource[c.id]!;if(owner>=0)evidence[owner]!.dominantArea+=area;
  }
  return Object.freeze({biomes,sources,intensity:Object.freeze(intensity),dominantSource:Object.freeze(dominantSource),
    coverage:Object.freeze(coverage.map(c=>Object.freeze(c))),sourceEvidence:Object.freeze(evidence.map(c=>Object.freeze(c)))});
}
export function sampleRegionCorruption(field: RegionCorruptionField,p: Readonly<Point>): RegionCorruptionSample|null {
  const cellId=cellAt(field.biomes,p);if(cellId<0)return null;
  const intensity=field.intensity[cellId]!,source=field.sources[field.dominantSource[cellId]!];
  return Object.freeze({cellId,intensity,band:regionCorruptionBand(intensity),sourceId:source?.id??null,sourceKind:source?.kind??null});
}
