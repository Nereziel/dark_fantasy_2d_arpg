// MIT — #208 WG3a: ecological classification of the final replay terrain.
// No new water, collision, crossing permissions, population or live activation.
import type { Point } from '../core/types';
import { deriveRegionStreamSeed, sampleMacroGeography } from './macroGeography';
import type { ReplayPassSurface, ReplayPassCell } from './regionReplayPasses';

export const REGION_LAND_BIOMES=Object.freeze([
  'dry-scrub','meadow','woodland','deep-forest','wetland','highland'
] as const);
export type RegionLandBiome=typeof REGION_LAND_BIOMES[number];
export type RegionBiome=RegionLandBiome|'water-reservation';
export const REGION_BIOMES=Object.freeze([...REGION_LAND_BIOMES,'water-reservation'] as const);
const WATER=REGION_LAND_BIOMES.length;
export const BIOME_WATER_RADIUS=320;
export const BIOME_SMALL_PATCH_AREA=80*80;

export interface RegionBiomeCoverage {
  readonly biome: RegionBiome;
  readonly area: number;
  readonly fraction: number;
  readonly cellCount: number;
  readonly blockedArea: number;
  readonly crossingArea: number;
  /** D4 categorical patches, not actor-navigation components. */
  readonly patchCount: number;
  readonly largestPatchArea: number;
  readonly smallPatchCount: number;
  readonly smallPatchArea: number;
}
export interface RegionBiomeField {
  readonly surface: ReplayPassSurface;
  readonly worldSeed: number;
  readonly terrainSeed: number;
  readonly biomeSeed: number;
  /** Compact indices into REGION_BIOMES, owning-cell row-major. */
  readonly labels: readonly number[];
  /** Exact capped Manhattan distance between owning cell centers and the
   * nearest water-reserved center, NOT distance to a physical shoreline.
   * BIOME_WATER_RADIUS also denotes no nearby reserved center. */
  readonly waterDistance: readonly number[];
  readonly coverage: readonly RegionBiomeCoverage[];
}
export interface RegionBiomeSample {
  readonly cellId: number;
  readonly center: Readonly<Point>;
  readonly biome: RegionBiome;
  readonly elevation: number;
  readonly climateMoisture: number;
  readonly effectiveMoisture: number;
  readonly reliefGrade: number;
  readonly waterDistance: number;
  /** Ordered by REGION_BIOMES. Six terrestrial blend weights sum to one
   * on dry land; water-reserved cells are exclusively water. */
  readonly weights: readonly number[];
  readonly blocked: boolean;
  readonly crossingReserved: boolean;
}

function clamp01(v: number): number {return Math.max(0,Math.min(1,v));}
function smoothstep(a: number,b: number,v: number): number {
  const t=clamp01((v-a)/(b-a));return t*t*(3-2*t);
}
function blend(a: number,b: number,t: number): number{return a+(b-a)*t;}
function mix(v: number): number {
  let h=v>>>0;h=Math.imul(h^(h>>>16),0x7feb352d);h=Math.imul(h^(h>>>15),0x846ca68b);
  return (h^(h>>>16))>>>0;
}
function hash(seed: number,x: number,y: number): number {
  return mix(seed^Math.imul(x,0x1f123bb5)^Math.imul(y,0x5f356495))/0x100000000;
}
/** Smooth world-coordinate noise, not one random decision per cell.
 * Stable when changing raster size, independent of decoration/population. */
function noise(seed: number,x: number,y: number): number {
  const ix=Math.floor(x),iy=Math.floor(y),u=smoothstep(0,1,x-ix),v=smoothstep(0,1,y-iy);
  return blend(blend(hash(seed,ix,iy),hash(seed,ix+1,iy),u),
    blend(hash(seed,ix,iy+1),hash(seed,ix+1,iy+1),u),v);
}
function water(c: ReplayPassCell): boolean {
  return c.river||c.lakeId!==-1||c.wetLakeIds.length>0;
}
function crossing(c: ReplayPassCell): boolean {return !!(c.deckId||c.replayPassId);}

/** Separable exact D4 center-distance transform, O(cells). Clipped edge
 * cell centers use their actual width/height. Keep the reservation as a
 * moisture influence even under a permitted bridge. */
function waterDistances(s: ReplayPassSurface): readonly number[] {
  const {columns,rows,cells}=s,dist: number[]=cells.map(c=>water(c)?0:BIOME_WATER_RADIUS);
  const x=cells.slice(0,columns).map(c=>c.x+c.width/2);
  const y=Array.from({length:rows},(_,i)=>{const c=cells[i*columns]!;return c.y+c.height/2;});
  for(let row=0;row<rows;row++){
    const start=row*columns;
    for(let col=1;col<columns;col++){
      const i=start+col;dist[i]=Math.min(dist[i]!,dist[i-1]!+x[col]!-x[col-1]!);
    }
    for(let col=columns-2;col>=0;col--){
      const i=start+col;dist[i]=Math.min(dist[i]!,dist[i+1]!+x[col+1]!-x[col]!);
    }
  }
  for(let col=0;col<columns;col++){
    for(let row=1;row<rows;row++){
      const i=row*columns+col;dist[i]=Math.min(dist[i]!,dist[i-columns]!+y[row]!-y[row-1]!);
    }
    for(let row=rows-2;row>=0;row--){
      const i=row*columns+col;dist[i]=Math.min(dist[i]!,dist[i+columns]!+y[row+1]!-y[row]!);
    }
  }
  return Object.freeze(dist);
}
type BiomeInputs=Pick<RegionBiomeField,'surface'|'biomeSeed'|'waterDistance'>;
function classify(f: BiomeInputs,id: number): RegionBiomeSample {
  const s=f.surface,g=s.heightGrid,c=s.cells[id]!;
  const center=Object.freeze({x:c.x+c.width/2,y:c.y+c.height/2});
  const {x,y}=center,climate=sampleMacroGeography(g,center)!;
  // Broad actual relief, measured over 80 world units. Fine river-bed
  // microgradients need not turn each adjacent dry cell into a mountain.
  const x0=Math.max(0,x-40),x1=Math.min(g.bounds.width,x+40);
  const y0=Math.max(0,y-40),y1=Math.min(g.bounds.height,y+40);
  const reliefGrade=Math.hypot(
    (sampleMacroGeography(g,{x:x1,y})!.elevation-sampleMacroGeography(g,{x:x0,y})!.elevation)/(x1-x0),
    (sampleMacroGeography(g,{x,y:y1})!.elevation-sampleMacroGeography(g,{x,y:y0})!.elevation)/(y1-y0));
  const distance=f.waterDistance[id]!;
  const proximity=1-smoothstep(0,BIOME_WATER_RADIUS,distance);
  const edge=(noise(f.biomeSeed,x/520,y/520)-.5)*.10+
    (noise(f.biomeSeed^0x45444745,x/180,y/180)-.5)*.025;
  const moisture=clamp01(climate.moisture+.22*proximity+edge);
  const z=climate.elevation;
  // Provisional smooth, physically interpretable factors; no quotas or
  // height normalization by seed. Highland from altitude/broad relief.
  const high=Math.max(smoothstep(190,300,z),
    smoothstep(100,190,z)*smoothstep(.20,.42,reliefGrade));
  const wet=(1-high)*(1-smoothstep(95,165,z))*
    (1-smoothstep(.04,.18,reliefGrade))*proximity*smoothstep(.48,.73,moisture);
  const remaining=Math.max(0,1-high-wet);
  const scrub=1-smoothstep(.28,.43,moisture);
  const forest=smoothstep(.42,.60,moisture);
  const dense=smoothstep(.60,.78,moisture);
  const weights=water(c)?[0,0,0,0,0,0,1]:[
    remaining*scrub,remaining*(1-scrub)*(1-forest),
    remaining*(1-scrub)*forest*(1-dense),
    remaining*(1-scrub)*forest*dense,wet,high,0
  ];
  let dominant=0;
  for(let i=1;i<weights.length;i++)if(weights[i]!>weights[dominant]!)dominant=i;
  return Object.freeze({cellId:id,center,biome:REGION_BIOMES[dominant]!,
    elevation:z,climateMoisture:climate.moisture,effectiveMoisture:moisture,
    reliefGrade,waterDistance:distance,weights:Object.freeze(weights),
    blocked:c.blocked,crossingReserved:crossing(c)});
}

/** Build only derived labels and evidence. Keep the immutable owning
 * terrain reference; do not copy/modify its bed, water or obstacles.
 * Categorical patch statistics use exact clipped areas, including blocked
 * dry highland and reserved crossings. No synthetic biome forced to exist.
 * Corruption is intentionally absent until explicit story sources exist. */
export function buildRegionBiomeField(surface: ReplayPassSurface,worldSeed: number): RegionBiomeField {
  const biomeSeed=deriveRegionStreamSeed(worldSeed,'biomes');
  const g=surface.heightGrid,{columns,rows,cells,bounds}=surface;
  if(g.seed!==surface.seed||g.columns!==columns||g.rows!==rows||g.cellSize!==surface.cellSize||
    g.bounds.width!==bounds.width||g.bounds.height!==bounds.height||cells.length!==columns*rows)
    throw Error('Detached biome lattice');
  const waterDistance=waterDistances(surface),inputs={surface,biomeSeed,waterDistance};
  const labels=cells.map(c=>REGION_BIOMES.indexOf(classify(inputs,c.id).biome));
  const coverage=REGION_BIOMES.map(biome=>({biome,area:0,fraction:0,cellCount:0,blockedArea:0,
    crossingArea:0,patchCount:0,largestPatchArea:0,smallPatchCount:0,smallPatchArea:0}));
  for(const c of cells){
    const area=c.width*c.height,stats=coverage[labels[c.id]!]!;
    stats.area+=area;stats.cellCount++;
    if(c.blocked)stats.blockedArea+=area;
    if(crossing(c))stats.crossingArea+=area;
  }
  const seen=new Uint8Array(cells.length),queue=new Int32Array(cells.length);
  for(let start=0;start<cells.length;start++){
    if(seen[start])continue;
    const label=labels[start]!,stats=coverage[label]!;
    let head=0,tail=1,area=0;queue[0]=start;seen[start]=1;
    const visit=(id: number): void=>{
      if(!seen[id]&&labels[id]===label){seen[id]=1;queue[tail++]=id;}
    };
    while(head<tail){
      const id=queue[head++]!,c=cells[id]!,col=id%columns,row=Math.floor(id/columns);
      area+=c.width*c.height;
      if(col>0)visit(id-1);
      if(col+1<columns)visit(id+1);
      if(row>0)visit(id-columns);
      if(row+1<rows)visit(id+columns);
    }
    stats.patchCount++;stats.largestPatchArea=Math.max(stats.largestPatchArea,area);
    if(area<BIOME_SMALL_PATCH_AREA){stats.smallPatchCount++;stats.smallPatchArea+=area;}
  }
  const total=bounds.width*bounds.height;
  return Object.freeze({surface,worldSeed,terrainSeed:surface.seed,biomeSeed,waterDistance,
    labels:Object.freeze(labels),coverage:Object.freeze(coverage.map(c=>Object.freeze({...c,fraction:c.area/total})))});
}

/** Exact half-open owning-cell classification. Scores are recomputed
 * from the same center, not independently rerolled at the queried point. */
export function sampleRegionBiome(field: RegionBiomeField,point: Readonly<Point>): RegionBiomeSample|null {
  const {bounds,columns,cellSize}=field.surface;
  if(!Number.isFinite(point.x)||!Number.isFinite(point.y)||point.x<0||point.y<0||
    point.x>=bounds.width||point.y>=bounds.height)return null;
  const id=Math.floor(point.y/cellSize)*columns+Math.floor(point.x/cellSize);
  return classify(field,id);
}
