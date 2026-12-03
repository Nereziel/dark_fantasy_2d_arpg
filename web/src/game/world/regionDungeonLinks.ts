// MIT — #208 WG5e: bind accepted region reservations to validated interior
// candidates. This manifest is not a transition authorization or live install.
import type { Point } from '../core/types';
import { ACT_I_REGION_SITE_SPECS,actIRegionSiteDisplacementLimit,type ActIRegionSiteCandidate } from './actIRegionSites';
import { ACT_I_DUNGEON_IDS,buildActIDungeonInteriorCandidate,dungeonInteriorSeed,
  type ActIDungeonId,type ActIDungeonEntrance } from './actIDungeonEntrances';
import { REGION_GENERATOR_VERSION } from './macroGeography';
import { REGION_CANDIDATE_MAX_ATTEMPTS,regionCandidateTerrainSeed } from './regionCandidateAcceptance';
import { regionSiteFootprintsSeparated,type RegionReservedSite } from './regionSiteReservations';
import { createRegionSiteFootprintTest } from './regionSuitability';
import { REGION_BIOMES } from './regionBiomes';
import { ACT_I_DUNGEON_ENTRANCE_SPACING } from './wildernessFeatures';
import { validateProceduralDungeon,type ProceduralDungeonResult } from './proceduralDungeon';
import { ACTOR_RADIUS,createZoneNavigation } from './navigation';

const SAMPLE=40,MAX_SAMPLES=30000,DEPARTURE_STEP=20;
const THEME:Readonly<Record<ActIDungeonId,ActIDungeonEntrance['theme']>>=Object.freeze({
  crypt:'corrupted_crypt',mine:'abandoned_mine',cave:'forest_cave'
});
type LinkRejection='site-candidate-rejected'|'detached-terrain'|'detached-site-plan'|
  'missing-settlement-layout'|'blocked-exterior'|'portal-spacing'|'no-departure'|
  'no-outbound-path'|'no-return-path'|'interior-invalid';
export interface RegionDungeonLink {
  readonly entrance:ActIDungeonEntrance;
  /** Local safe movement witness, not a portal pose or trigger boundary. */
  readonly departurePoint:Readonly<Point>;
  /** Exact swept path evidence including the first and last points. */
  readonly outboundPath:readonly Readonly<Point>[];
  readonly returnPath:readonly Readonly<Point>[];
  readonly interior:ProceduralDungeonResult;
  readonly interiorEntry:Readonly<Point>;
  readonly interiorExit:Readonly<Point>;
}
export type RegionDungeonLinkPlan=
  | {readonly status:'planned';readonly worldSeed:number;readonly terrainSeed:number;readonly links:readonly RegionDungeonLink[]}
  | {readonly status:'rejected';readonly reason:LinkRejection;readonly dungeonId?:ActIDungeonId};

const copyPoint=(p:Readonly<Point>):Readonly<Point>=>Object.freeze({x:p.x,y:p.y});
const same=(a:Readonly<Point>,b:Readonly<Point>):boolean=>a.x===b.x&&a.y===b.y;
const reject=(reason:LinkRejection,dungeonId?:ActIDungeonId):RegionDungeonLinkPlan=>
  Object.freeze({status:'rejected',reason,...(dungeonId?{dungeonId}:{})});

/** Operates on the owning in-memory accepted site candidate, not saved or
 * independently reconstructed data. Reject missing identities, stale root/
 * retry ownership, changed coordinates and spacing. Require actual proposed
 * settlement pads; recheck movement against the current exact terrain and
 * building rectangles, rather than trusting a cached anchor-audit flag.
 * Keep the legacy semantic seed domains and same-point exterior return.
 * All three links must pass; no partial manifest or substitute portal. */
export function planActIRegionDungeonLinks(c:ActIRegionSiteCandidate):RegionDungeonLinkPlan {
  if(c.status!=='accepted')return reject('site-candidate-rejected');
  const s=c.terrain.surface,{bounds}=s,cols=Math.ceil(bounds.width/SAMPLE),rows=Math.ceil(bounds.height/SAMPLE);
  if(c.version!==REGION_GENERATOR_VERSION||s.version!==c.version||
    !Number.isSafeInteger(c.worldSeed)||c.worldSeed<0||c.worldSeed>0xffffffff||
    !Number.isSafeInteger(c.selectedAttempt)||c.selectedAttempt<0||c.selectedAttempt>=REGION_CANDIDATE_MAX_ATTEMPTS||
    c.terrainSeed!==regionCandidateTerrainSeed(c.worldSeed,c.selectedAttempt)||
    c.attempts[c.selectedAttempt]?.terrainSeed!==c.terrainSeed||c.attempts[c.selectedAttempt]?.failure!==null||
    c.biomes.surface!==s||c.biomes.worldSeed!==c.worldSeed||c.biomes.terrainSeed!==c.terrainSeed||
    s.seed!==c.terrainSeed||c.bounds.width!==bounds.width||c.bounds.height!==bounds.height||
    !Number.isSafeInteger(cols*rows)||cols*rows<=0||cols*rows>MAX_SAMPLES)
    return reject('detached-terrain');
  const sites=c.sitePlan.sites,byId=new Map<string,RegionReservedSite>();
  if(c.sitePlan.status!=='placed'||sites.length!==ACT_I_REGION_SITE_SPECS.length)return reject('detached-site-plan');
  for(const a of sites){
    const spec=ACT_I_REGION_SITE_SPECS.find(x=>x.id===a.id),f=a.footprint,p=a.point,id=a.sampleId;
    if(!spec||byId.has(a.id)||a.kind!==spec.kind||a.minGap!==spec.minGap||
      !Number.isSafeInteger(id)||id<0||id>=cols*rows)return reject('detached-site-plan');
    const x=id%cols*SAMPLE,y=Math.floor(id/cols)*SAMPLE;
    const requested={x:spec.anchor.x*bounds.width,y:spec.anchor.y*bounds.height};
    if(p.x!==x+Math.min(SAMPLE,bounds.width-x)/2||p.y!==y+Math.min(SAMPLE,bounds.height-y)/2||
      !same(a.requestedPoint,requested)||a.displacement!==Math.hypot(p.x-requested.x,p.y-requested.y)||
      a.displacement>actIRegionSiteDisplacementLimit(c,spec)||f.x!==p.x-spec.halfWidth||f.y!==p.y-spec.halfHeight||
      f.width!==2*spec.halfWidth||f.height!==2*spec.halfHeight||
      f.x<0||f.y<0||f.x+f.width>bounds.width||f.y+f.height>bounds.height)
      return reject('detached-site-plan');
    byId.set(a.id,a);
  }
  for(let i=0;i<sites.length;i++)for(let j=i+1;j<sites.length;j++)
    if(!regionSiteFootprintsSeparated(sites[i]!,sites[j]!))return reject('detached-site-plan');
  const towns=sites.filter(a=>a.kind==='settlement');
  if(towns.some(a=>!a.settlementPads||a.settlementPads.id!==a.id||
    !same(a.settlementPads.center,a.point)||a.settlementPads.halfWidth*2!==a.footprint.width||
    a.settlementPads.halfHeight*2!==a.footprint.height))return reject('missing-settlement-layout');
  const walls=[...s.barriers,...towns.flatMap(a=>a.settlementPads!.buildings.map(b=>b.obstacle))],
    nav=createZoneNavigation(bounds,walls),camp=byId.get('camp')!.point,
    footprintTest=createRegionSiteFootprintTest(c.biomes,'exploration');
  const clear=(a:Readonly<Point>,b:Readonly<Point>)=>nav.movementSegmentClear(a,b,walls,ACTOR_RADIUS);
  const route=(from:Readonly<Point>,to:Readonly<Point>):readonly Readonly<Point>[]|null=>{
    const p=nav.findMovementPath(from,to,ACTOR_RADIUS);
    if(!p.length||!same(p[p.length-1]!,to))return null;
    const all=[from,...p];
    if(all.some((a,i)=>i>0&&!clear(all[i-1]!,a)))return null;
    return Object.freeze(all.map(copyPoint));
  };
  const links:RegionDungeonLink[]=[];
  for(const id of ACT_I_DUNGEON_IDS){
    const spec=ACT_I_REGION_SITE_SPECS.find(a=>a.dungeonId===id)!,
      site=byId.get(spec.id)!,p=site.point,f=site.footprint;
    const cellId=Math.floor(p.y/s.cellSize)*s.columns+Math.floor(p.x/s.cellSize);
    if(!nav.canOccupy(p,ACTOR_RADIUS)||!footprintTest(p,spec.halfWidth,spec.halfHeight)||
      (spec.centerBiomes&&!spec.centerBiomes.some(k=>k===REGION_BIOMES[c.biomes.labels[cellId]!])))
      return reject('blocked-exterior',id);
    if(links.some(l=>Math.hypot(l.entrance.position.x-p.x,l.entrance.position.y-p.y)<ACT_I_DUNGEON_ENTRANCE_SPACING))
      return reject('portal-spacing',id);
    const departure=[[0,-DEPARTURE_STEP],[DEPARTURE_STEP,0],[0,DEPARTURE_STEP],[-DEPARTURE_STEP,0]]
      .map(([dx,dy])=>({x:p.x+dx!,y:p.y+dy!})).find(q=>
        q.x-ACTOR_RADIUS>=f.x&&q.x+ACTOR_RADIUS<=f.x+f.width&&
        q.y-ACTOR_RADIUS>=f.y&&q.y+ACTOR_RADIUS<=f.y+f.height&&
        nav.canOccupy(q,ACTOR_RADIUS)&&clear(p,q));
    if(!departure)return reject('no-departure',id);
    const outboundPath=route(camp,p);if(!outboundPath)return reject('no-outbound-path',id);
    const returnPath=route(p,camp);if(!returnPath)return reject('no-return-path',id);
    let interior:ProceduralDungeonResult;
    try{interior=buildActIDungeonInteriorCandidate(c.worldSeed,id);}
    catch(e){if(e instanceof RangeError)return reject('interior-invalid',id);throw e;}
    const interiorSeed=dungeonInteriorSeed(c.worldSeed,id);
    if(interior.seed!==interiorSeed||(interior.profile??'crypt')!==id||!validateProceduralDungeon(interior).valid)
      return reject('interior-invalid',id);
    const inside=createZoneNavigation(interior,interior.obstacles);
    if(!inside.canOccupy(interior.playerSpawn,ACTOR_RADIUS)||!inside.canOccupy(interior.exitPosition,ACTOR_RADIUS)||
      (!same(interior.playerSpawn,interior.exitPosition)&&
        !inside.findMovementPath(interior.playerSpawn,interior.exitPosition,ACTOR_RADIUS).length))
      return reject('interior-invalid',id);
    const entrance:ActIDungeonEntrance=Object.freeze({id,theme:THEME[id],position:copyPoint(p),
      returnPosition:copyPoint(p),interiorSeed,sourceId:site.id,required:id==='crypt'});
    links.push(Object.freeze({entrance,departurePoint:copyPoint(departure),outboundPath,returnPath,
      interior,interiorEntry:copyPoint(interior.playerSpawn),interiorExit:copyPoint(interior.exitPosition)}));
  }
  return Object.freeze({status:'planned',worldSeed:c.worldSeed,terrainSeed:c.terrainSeed,links:Object.freeze(links)});
}
