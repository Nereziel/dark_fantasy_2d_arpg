// MIT — #208 WG4e: terrain-weighted trade-road candidate graph.
// Consume the final replay terrain and existing settlement proposals;
// never authorize crossings, modify geometry, install roads or spawn content.
import type { Point } from '../core/types';
import { ACTOR_RADIUS, createZoneNavigation, type Obstacle } from './navigation';
import { REGION_BIOMES, type RegionBiome, type RegionBiomeField } from './regionBiomes';
import { type RegionReservedSite, MAX_REGION_SITE_REQUESTS } from './regionSiteReservations';
import { SETTLEMENT_LANE_HALF_WIDTH } from './regionSettlementPads';

const SAMPLE=40;
export const MAX_TRADE_ROAD_SAMPLES=30000;
export const MAX_TRADE_ROAD_SETTLEMENTS=8;
export const DEFAULT_TRADE_ROAD_LOOP_FRACTION=.35;
// Working quality policy, not final balance or an absolute travel-time guarantee.
export const COMPACT_ROAD_MAX_WEIGHTED_STRETCH=1.20;
export const COMPACT_ROAD_MIN_LOOP_SAVING=.20;
export const COMPACT_ROAD_MAX_LOOP_DIRECT_RATIO=3;
const BIOME_COST: Readonly<Record<RegionBiome,number>>=Object.freeze({
  'dry-scrub':.10,meadow:0,woodland:.20,'deep-forest':.55,wetland:.85,highland:.45,'water-reservation':0
});
export interface TradeRoadOptions {
  /** Optional extra unique road length, relative to the selected main network. */
  readonly maxLoopFraction?: number;
  /** Opt-in compact proposal; original weighted strategy remains the default. */
  readonly routeQuality?: 'weighted'|'compact';
}
export interface TradeRoadNode {readonly id:number;readonly point:Readonly<Point>;}
export interface TradeRoadSettlement {readonly id:string;readonly nodeId:number;}
export interface TradeRoadEdge {
  readonly from:number;readonly to:number;readonly length:number;readonly cost:number;
  readonly maxGrade:number;
  /** Existing replay reservation IDs touched by the entire swept footprint. */
  readonly crossingIds:readonly string[];
}
export interface TradeRoadRoute {
  readonly from:string;readonly to:string;readonly kind:'main'|'loop';
  readonly nodeIds:readonly number[];readonly length:number;readonly cost:number;
  /** Conservative trip saving against the pre-loop union, compact mode only. */
  readonly loopSavingFraction?:number;
}
export interface TradeRoadPairQuality {
  readonly from:string;readonly to:string;readonly directDistance:number;
  readonly shortestLegalLength:number;readonly weightedLength:number;readonly selectedLength:number;
  readonly usedLengthFallback:boolean;
}
export interface PlannedRegionTradeRoads {
  readonly status:'planned';readonly settlements:readonly TradeRoadSettlement[];
  readonly nodes:readonly TradeRoadNode[];readonly edges:readonly TradeRoadEdge[];readonly routes:readonly TradeRoadRoute[];
  readonly totalLength:number;readonly totalCost:number;readonly junctionCount:number;readonly cycleCount:number;
  readonly candidateEdgeCount:number;
  /** Candidate pairs, including links not selected into the final network. */
  readonly pairQuality?:readonly TradeRoadPairQuality[];
}
export interface RejectedRegionTradeRoads {
  readonly status:'rejected';readonly reason:'missing-settlements'|'missing-settlement-layout'|'disconnected'|'exact-audit';
  readonly candidateEdgeCount:number;
}
export type RegionTradeRoadPlan=PlannedRegionTradeRoads|RejectedRegionTradeRoads;
interface Neighbor {readonly id:number;readonly edge:TradeRoadEdge;}
interface PairRoad {
  readonly a:number;readonly b:number;readonly nodeIds:readonly number[];readonly edges:readonly TradeRoadEdge[];
  readonly cost:number;readonly length:number;
  readonly quality?:TradeRoadPairQuality;
}
interface HeapEntry {readonly id:number;readonly cost:number;readonly tie:number;}
const edgeKey=(e:TradeRoadEdge):string=>e.from+':'+e.to;
const less=(a:HeapEntry,b:HeapEntry):boolean=>a.cost<b.cost||(a.cost===b.cost&&(a.tie<b.tie||(a.tie===b.tie&&a.id<b.id)));
function push(heap:HeapEntry[],entry:HeapEntry):void{
  let i=heap.length;heap.push(entry);
  while(i>0){const parent=(i-1)>>1;if(!less(entry,heap[parent]!))break;heap[i]=heap[parent]!;i=parent;}
  heap[i]=entry;
}
function pop(heap:HeapEntry[]):HeapEntry|undefined{
  const first=heap[0],last=heap.pop();
  if(!last||!heap.length)return first;
  let i=0;
  while(2*i+1<heap.length){
    let child=2*i+1;if(child+1<heap.length&&less(heap[child+1]!,heap[child]!))child++;
    if(!less(heap[child]!,last))break;heap[i]=heap[child]!;i=child;
  }
  heap[i]=last;return first;
}
function shortestPaths(graph:readonly Neighbor[][],start:number,targets:readonly number[],metric:'cost'|'length'='cost'){
  const dist=new Float64Array(graph.length).fill(Infinity),tie=new Float64Array(graph.length).fill(Infinity),
    parent=new Int32Array(graph.length).fill(-1);
  const heap:HeapEntry[]=[],pending=new Set(targets);
  dist[start]=0;tie[start]=0;push(heap,{id:start,cost:0,tie:0});
  while(heap.length&&pending.size){
    const u=pop(heap)!;
    if(u.cost!==dist[u.id]||u.tie!==tie[u.id])continue;
    pending.delete(u.id);
    for(const n of graph[u.id]!){
      const cost=u.cost+(metric==='length'?n.edge.length:n.edge.cost),
        secondary=metric==='length'?u.tie+n.edge.cost:0;
      if(cost>dist[n.id]!||(cost===dist[n.id]&&secondary>=tie[n.id]!))continue;
      dist[n.id]=cost;tie[n.id]=secondary;parent[n.id]=u.id;push(heap,{id:n.id,cost,tie:secondary});
    }
  }
  return {dist,parent};
}
function recoverPath(graph:readonly Neighbor[][],start:number,goal:number,parent:Int32Array){
  const nodeIds=[goal],edges:TradeRoadEdge[]=[];
  for(let id=goal;id!==start;){
    const prev=parent[id]!,edge=graph[id]!.find(n=>n.id===prev)?.edge;
    if(!edge)return null;
    edges.push(edge);nodeIds.push(prev);id=prev;
  }
  nodeIds.reverse();edges.reverse();
  return {nodeIds,edges,length:edges.reduce((n,e)=>n+e.length,0),cost:edges.reduce((n,e)=>n+e.cost,0)};
}

/** Exact axis-aligned swept actor footprint, including virtual road policy
 * exclusions. These exclusions are NOT installed as gameplay obstacles.
 * Protect off-road site reservations and the four non-lane quadrants
 * of each settlement, plus every proposed actual structure rectangle.
 */
function roadPolicyWalls(sites:readonly RegionReservedSite[]):Obstacle[]{
  const walls:Obstacle[]=[];
  for(const s of sites){
    const f=s.footprint,p=s.point;
    if(s.kind!=='settlement'){walls.push({id:'road-reserved/'+s.id,...f});continue;}
    const lane=SETTLEMENT_LANE_HALF_WIDTH;
    const xs=[[f.x,p.x-lane],[p.x+lane,f.x+f.width]] as const,
      ys=[[f.y,p.y-lane],[p.y+lane,f.y+f.height]] as const;
    for(let i=0;i<2;i++)for(let j=0;j<2;j++){
      const [x,x1]=xs[i]!,[y,y1]=ys[j]!;
      if(x1>x&&y1>y)walls.push({id:'road-quadrant/'+s.id+'/'+i+'/'+j,x,y,width:x1-x,height:y1-y});
    }
    for(const b of s.settlementPads!.buildings)walls.push({...b.obstacle});
  }
  return walls;
}

/** D4 sample40 road proposal graph. Positive-area swept-cell inspection
 * uses the final replay surface, not a separately generated road mask.
 * Existing deck/pass IDs are referenced, never invented. Wet lake cells
 * are always excluded; wet river cells require an owning deck and its
 * cardinal travel axis. Working cost = length * (1 + 4*max grade +
 * max biome penalty + .35 if a crossing reservation is touched).
 *
 * Deterministic shortest pair paths, then a minimum spanning tree of the
 * settlement pairs. Their union deduplicates shared edges and junctions.
 * Optionally add ONE pair path with positive novel length under the loop
 * budget. This is not a global network optimum or guarantee of a loop.
 */
export function planRegionTradeRoads(field:RegionBiomeField,sites:readonly RegionReservedSite[],
  options:TradeRoadOptions={}):RegionTradeRoadPlan{
  const s=field.surface,{bounds}=s,cols=Math.ceil(bounds.width/SAMPLE),rows=Math.ceil(bounds.height/SAMPLE);
  const count=cols*rows,maxLoop=options.maxLoopFraction??DEFAULT_TRADE_ROAD_LOOP_FRACTION,
    quality=options.routeQuality??'weighted',compact=quality==='compact';
  if((quality!=='weighted'&&quality!=='compact')||!Number.isFinite(maxLoop)||maxLoop<0||maxLoop>1||sites.length>MAX_REGION_SITE_REQUESTS||
    !Number.isSafeInteger(count)||count<=0||count>MAX_TRADE_ROAD_SAMPLES)throw new RangeError('Invalid trade road budget');
  const points=Array.from({length:count},(_,id)=>{
    const x=id%cols*SAMPLE,y=Math.floor(id/cols)*SAMPLE;
    return Object.freeze({x:x+Math.min(SAMPLE,bounds.width-x)/2,y:y+Math.min(SAMPLE,bounds.height-y)/2});
  });
  const ordered=[...sites].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0),ids=new Set<string>(),sampleIds=new Set<number>();
  for(const a of ordered){
    const f=a.footprint,p=points[a.sampleId];
    if(!a.id||ids.has(a.id)||sampleIds.has(a.sampleId)||!p||p.x!==a.point.x||p.y!==a.point.y||
      !['settlement','camp','exploration'].includes(a.kind)||
      ![f.x,f.y,f.width,f.height].every(Number.isFinite)||f.width<=0||f.height<=0||
      f.x<0||f.y<0||f.x+f.width>bounds.width||f.y+f.height>bounds.height||
      p.x<=f.x||p.x>=f.x+f.width||p.y<=f.y||p.y>=f.y+f.height)throw new RangeError('Invalid trade road site: '+a.id);
    ids.add(a.id);sampleIds.add(a.sampleId);
  }
  const towns=ordered.filter(a=>a.kind==='settlement');
  if(towns.length>MAX_TRADE_ROAD_SETTLEMENTS)throw new RangeError('Trade road settlement budget exceeded');
  let candidateEdgeCount=0;
  const reject=(reason:RejectedRegionTradeRoads['reason']):RejectedRegionTradeRoads=>Object.freeze({status:'rejected',reason,candidateEdgeCount});
  if(towns.length<2)return reject('missing-settlements');
  if(towns.some(a=>!a.settlementPads||a.settlementPads.id!==a.id||a.settlementPads.center.x!==a.point.x||
    a.settlementPads.center.y!==a.point.y||a.settlementPads.halfWidth*2!==a.footprint.width||
    a.settlementPads.halfHeight*2!==a.footprint.height))return reject('missing-settlement-layout');
  const settlements=Object.freeze(towns.map(a=>Object.freeze({id:a.id,nodeId:a.sampleId})));
  const walls=roadPolicyWalls(ordered),deckById=new Map(s.decks.map(d=>[d.id,d])),
    openedByDeck=new Map(s.decks.map(d=>[d.id,new Set(d.openedCellIds)])),
    passIds=new Set(s.replayPasses.map(p=>p.id)),size=s.cellSize;
  const graph=Array.from({length:count},()=>[] as Neighbor[]);
  const makeEdge=(from:number,to:number):TradeRoadEdge|null=>{
    const a=points[from]!,b=points[to]!,r=ACTOR_RADIUS;
    const left=Math.min(a.x,b.x)-r,right=Math.max(a.x,b.x)+r,top=Math.min(a.y,b.y)-r,bottom=Math.max(a.y,b.y)+r;
    if(left<0||top<0||right>bounds.width||bottom>bounds.height||
      walls.some(w=>left<w.x+w.width&&right>w.x&&top<w.y+w.height&&bottom>w.y))return null;
    const c0=Math.floor(left/size),c1=Math.ceil(right/size),r0=Math.floor(top/size),r1=Math.ceil(bottom/size);
    const crossings=new Set<string>();let maxGrade=0,biomeCost=0;
    for(let row=r0;row<r1;row++)for(let col=c0;col<c1;col++){
      const i=row*s.columns+col,c=s.cells[i]!,biome=REGION_BIOMES[field.labels[i]!];
      if(c.blocked||!biome||c.lakeId!==-1||c.wetLakeIds.length)return null;
      const deck=c.deckId?deckById.get(c.deckId):undefined;
      if(c.deckId&&!deck)return null;
      if(deck&&(c.x<deck.footprint.x||c.y<deck.footprint.y||
        c.x+c.width>deck.footprint.x+deck.footprint.width||c.y+c.height>deck.footprint.y+deck.footprint.height))return null;
      if(c.river||biome==='water-reservation'){
        if(!c.river||!deck||!openedByDeck.get(deck.id)?.has(c.id)||
          (a.y===b.y)!==(deck.start.y===deck.end.y))return null;
      }
      if(deck)crossings.add(deck.id);
      if(c.replayPassId){if(!passIds.has(c.replayPassId))return null;crossings.add(c.replayPassId);}
      const grade=deck?deck.maxGrade:c.maxSlope;
      if(!Number.isFinite(grade)||grade<0)return null;
      maxGrade=Math.max(maxGrade,grade);biomeCost=Math.max(biomeCost,BIOME_COST[biome]);
    }
    const length=Math.hypot(b.x-a.x,b.y-a.y),cost=length*(1+4*maxGrade+biomeCost+(crossings.size?.35:0));
    if(!Number.isFinite(cost)||length<=0)return null;
    return Object.freeze({from,to,length,cost,maxGrade,crossingIds:Object.freeze([...crossings].sort())});
  };
  const connect=(from:number,to:number):void=>{
    const edge=makeEdge(from,to);if(!edge)return;
    graph[from]!.push({id:to,edge});graph[to]!.push({id:from,edge});candidateEdgeCount++;
  };
  for(let id=0;id<count;id++){
    if(id%cols+1<cols)connect(id,id+1);
    if(Math.floor(id/cols)+1<rows)connect(id,id+cols);
  }
  const pairs:PairRoad[]=[];
  for(let a=0;a<settlements.length-1;a++){
    const start=settlements[a]!.nodeId,targets=settlements.slice(a+1).map(t=>t.nodeId),
      {dist,parent}=shortestPaths(graph,start,targets),
      shortest=compact?shortestPaths(graph,start,targets,'length'):undefined;
    for(let b=a+1;b<settlements.length;b++){
      const goal=settlements[b]!.nodeId;if(!Number.isFinite(dist[goal]))return reject('disconnected');
      const weighted=recoverPath(graph,start,goal,parent);
      if(!weighted)return reject('disconnected');
      if(!shortest){pairs.push({a,b,...weighted,cost:dist[goal]!});continue;}
      const shortestLegalLength=shortest.dist[goal]!;
      if(!Number.isFinite(shortestLegalLength)||shortestLegalLength<=0)return reject('disconnected');
      const usedLengthFallback=weighted.length>shortestLegalLength*COMPACT_ROAD_MAX_WEIGHTED_STRETCH;
      const selected=usedLengthFallback?recoverPath(graph,start,goal,shortest.parent):weighted;
      if(!selected)return reject('disconnected');
      const p=points[start]!,q=points[goal]!;
      pairs.push({a,b,...selected,quality:Object.freeze({from:settlements[a]!.id,to:settlements[b]!.id,
        directDistance:Math.hypot(p.x-q.x,p.y-q.y),shortestLegalLength,weightedLength:weighted.length,
        selectedLength:selected.length,usedLengthFallback})});
    }
  }
  pairs.sort((a,b)=>(compact?a.length-b.length:0)||a.cost-b.cost||a.a-b.a||a.b-b.b);
  const roots=settlements.map((_,i)=>i);
  const root=(i:number):number=>{while(roots[i]!==i)i=roots[i]!;return i;};
  const union=new Map<string,TradeRoadEdge>(),routes:TradeRoadRoute[]=[],chosen=new Set<PairRoad>();
  const add=(p:PairRoad,kind:TradeRoadRoute['kind'],loopSavingFraction?:number):void=>{
    chosen.add(p);
    for(const e of p.edges)union.set(edgeKey(e),e);
    routes.push(Object.freeze({from:settlements[p.a]!.id,to:settlements[p.b]!.id,kind,
      nodeIds:Object.freeze([...p.nodeIds]),length:p.length,cost:p.cost,
      ...(loopSavingFraction!==undefined?{loopSavingFraction}:{})}));
  };
  for(const p of pairs){
    const a=root(p.a),b=root(p.b);if(a===b)continue;
    roots[b]=a;add(p,'main');if(routes.length===settlements.length-1)break;
  }
  if(routes.length!==settlements.length-1)return reject('disconnected');
  const mainLength=[...union.values()].reduce((n,e)=>n+e.length,0);
  const mainGraph=compact&&maxLoop>0?Array.from({length:count},()=>[] as Neighbor[]):undefined;
  if(mainGraph)for(const e of union.values()){
    mainGraph[e.from]!.push({id:e.to,edge:e});mainGraph[e.to]!.push({id:e.from,edge:e});
  }
  const alternatives=pairs.filter(p=>!chosen.has(p)).map(p=>({p,extra:p.edges.reduce((n,e)=>n+(union.has(edgeKey(e))?0:e.length),0)}))
    .filter(x=>x.extra>0&&x.extra<=maxLoop*mainLength)
    .map(x=>{
      if(!mainGraph)return {...x,saving:undefined};
      const start=settlements[x.p.a]!.nodeId,goal=settlements[x.p.b]!.nodeId,
        previous=shortestPaths(mainGraph,start,[goal],'length').dist[goal]!;
      return {...x,saving:Number.isFinite(previous)&&previous>0?Math.max(0,1-x.p.length/previous):0};
    })
    .filter(x=>!compact||(x.saving!==undefined&&x.saving>=COMPACT_ROAD_MIN_LOOP_SAVING&&
      x.p.length<=x.p.quality!.directDistance*COMPACT_ROAD_MAX_LOOP_DIRECT_RATIO))
    .sort((a,b)=>(compact?(b.saving??0)-(a.saving??0):0)||a.extra-b.extra||a.p.cost-b.p.cost||a.p.a-b.p.a||a.p.b-b.p.b);
  if(alternatives.length)add(alternatives[0]!.p,'loop',alternatives[0]!.saving);
  const edges=Object.freeze([...union.values()].sort((a,b)=>a.from-b.from||a.to-b.to));
  const exactWalls=[...s.barriers,...walls],nav=createZoneNavigation(bounds,exactWalls),degree=new Map<number,number>();
  for(const e of edges){
    if(!nav.movementSegmentClear(points[e.from]!,points[e.to]!,exactWalls,ACTOR_RADIUS))return reject('exact-audit');
    degree.set(e.from,(degree.get(e.from)??0)+1);degree.set(e.to,(degree.get(e.to)??0)+1);
  }
  const nodes=Object.freeze([...degree.keys()].sort((a,b)=>a-b).map(id=>Object.freeze({id,point:points[id]!})));
  return Object.freeze({status:'planned',settlements,nodes,edges,routes:Object.freeze(routes),
    totalLength:edges.reduce((n,e)=>n+e.length,0),totalCost:edges.reduce((n,e)=>n+e.cost,0),
    junctionCount:[...degree.values()].filter(n=>n>=3).length,cycleCount:edges.length-nodes.length+1,candidateEdgeCount,
    ...(compact?{pairQuality:Object.freeze([...pairs].sort((a,b)=>a.a-b.a||a.b-b.b).map(p=>p.quality!))}:{})});
}
