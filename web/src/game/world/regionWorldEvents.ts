// MIT — #208 WG5i: finite world-event candidates on actual region geometry.
// No event activation, enemy lifecycle, reward delivery or save mutation.
import type {Point} from '../core/types';
import type {ActIRegionSiteCandidate} from './actIRegionSites';
import {regionCandidateTerrainSeed,REGION_CANDIDATE_MAX_ATTEMPTS} from './regionCandidateAcceptance';
import type {RegionTradeRoadPlan} from './regionTradeRoads';
import {planRegionEventReservations,DEFAULT_CONTEXT_POI_AUDIT_ATTEMPTS,MAX_CONTEXT_POI_AUDIT_ATTEMPTS,
  type ContextPoiOptions,type ContextPoiPlan,type ContextPoiReservation,type ContextPoiAttempt} from './regionContextPois';
import {REGION_FIELD_OBJECT_SITE_IDS,type RegionFieldObjectPlan} from './regionFieldObjects';
import {WORLD_OBJECTS} from './interactables';
import {worldEventFeatureAt,MANDATORY_FEATURE_IDS,mandatoryWildernessFeatureAt,type WildernessFeature} from './wildernessFeatures';
import {projectWorldEventCandidate,WORLD_EVENT_TRIGGER_RADIUS,type WorldEventId,type WorldEventPlan,type WorldEventRegion} from './worldEvents';
import {selectEventSpawnPair} from './eventSpawnPlacement';
import {ACTOR_RADIUS,createZoneNavigation} from './navigation';

const EVENT_IDS=['wild.event.1','wild.event.2'] as const;
const REGIONS:readonly {region:WorldEventRegion;ids:readonly string[]}[]=[
  {region:'ashenRoad',ids:['camp','north-village','east-village']},
  {region:'corruptedWilds',ids:['act1.corruption_site','act1.corrupted_forest']},
  {region:'graveApproach',ids:['act1.abandoned_graveyard','act1.grave_warden']}
];
export interface RegionWorldEvent {
  readonly site:ContextPoiReservation;
  readonly feature:WildernessFeature;
  readonly event:WorldEventPlan;
  readonly outboundPath:readonly Readonly<Point>[];
  readonly returnPath:readonly Readonly<Point>[];
}
type Rejection='site-rejected'|'road-rejected'|'context-skipped'|'field-rejected'|'detached-plan'|'missing-event-reservation'|'event-access'|'spawn-access';
export type RegionWorldEventPlan=
  | {readonly status:'rejected';readonly reason:Rejection;readonly eventId?:WorldEventId;readonly evidence?:readonly ContextPoiAttempt[]}
  | {readonly status:'planned';readonly worldSeed:number;readonly terrainSeed:number;readonly events:readonly RegionWorldEvent[];
      readonly evidence:readonly ContextPoiAttempt[]};
const reject=(reason:Rejection,eventId?:WorldEventId,evidence?:readonly ContextPoiAttempt[]):RegionWorldEventPlan=>
  Object.freeze({status:'rejected',reason,...(eventId?{eventId}:{}),...(evidence?{evidence}:{})});
const same=(a:Readonly<Point>,b:Readonly<Point>)=>a.x===b.x&&a.y===b.y;
const dist=(a:Readonly<Point>,b:Readonly<Point>)=>Math.hypot(a.x-b.x,a.y-b.y);
const copy=(p:Readonly<Point>)=>Object.freeze({x:p.x,y:p.y});

/** Both legacy event slots are proposed after actual earlier reservations.
 * Theme region is the nearest actual semantic reference group, not a
 * hardcoded legacy x boundary. Spawn choices keep the original finite
 * preference sequence but require exact geometry in this candidate.
 * Later ordinary population must respect the entire event reservation. */
export function planRegionWorldEvents(c:ActIRegionSiteCandidate,roads:RegionTradeRoadPlan,
  context:ContextPoiPlan,field:RegionFieldObjectPlan,options:ContextPoiOptions={}):RegionWorldEventPlan{
  const budget=options.maxAuditAttemptsPerSite??DEFAULT_CONTEXT_POI_AUDIT_ATTEMPTS;
  if(!Number.isSafeInteger(budget)||budget<0||budget>MAX_CONTEXT_POI_AUDIT_ATTEMPTS)
    throw new RangeError('Invalid event reservation audit budget');
  if(c.status!=='accepted')return reject('site-rejected');
  if(roads.status!=='planned')return reject('road-rejected');
  if(context.status!=='planned')return reject('context-skipped');
  if(field.status!=='planned')return reject('field-rejected');
  const surface=c.terrain.surface,{bounds}=surface;
  if(!Number.isSafeInteger(c.worldSeed)||c.worldSeed<0||c.worldSeed>0xffffffff||
    !Number.isSafeInteger(c.selectedAttempt)||c.selectedAttempt<0||c.selectedAttempt>=REGION_CANDIDATE_MAX_ATTEMPTS||
    c.terrainSeed!==regionCandidateTerrainSeed(c.worldSeed,c.selectedAttempt)||
    c.attempts[c.selectedAttempt]?.terrainSeed!==c.terrainSeed||c.attempts[c.selectedAttempt]?.failure!==null||
    c.biomes.surface!==surface||c.biomes.worldSeed!==c.worldSeed||c.biomes.terrainSeed!==c.terrainSeed||
    surface.seed!==c.terrainSeed||c.bounds.width!==bounds.width||c.bounds.height!==bounds.height||
    field.worldSeed!==c.worldSeed||field.terrainSeed!==c.terrainSeed||field.objects.length!==WORLD_OBJECTS.length)
    return reject('detached-plan');
  for(const legacy of WORLD_OBJECTS){
    const matches=field.objects.filter(o=>o.object.id===legacy.id),a=matches[0];
    if(matches.length!==1||!a||a.site.id!==REGION_FIELD_OBJECT_SITE_IDS[legacy.id]||
      !same(a.object.position,a.site.point)||a.object.kind!==legacy.kind||
      a.object.hitRadius!==legacy.hitRadius||a.object.reach!==legacy.reach)return reject('detached-plan');
  }
  const shrine=field.objects.find(o=>o.object.id==='soul-shrine')!;
  if(field.fieldWaypoint.id!=='shrine.soul-shrine'||!same(field.fieldWaypoint.position,shrine.object.position))
    return reject('detached-plan');
  const byId=new Map(c.sitePlan.sites.map(s=>[s.id,s]));
  if(byId.size!==c.sitePlan.sites.length||!REGIONS.every(r=>r.ids.every(id=>byId.has(id)))||
    !MANDATORY_FEATURE_IDS.every(id=>byId.has(id)))return reject('detached-plan');
  let plan:ContextPoiPlan;
  try{plan=planRegionEventReservations(c.biomes,c.sitePlan,roads,context,field.objects.map(o=>o.site),field.evidence,options);}
  catch(e){if(e instanceof RangeError)return reject('detached-plan');throw e;}
  if(plan.status!=='planned')return reject('road-rejected');
  const camp=byId.get('camp')!.point,
    mandatory=MANDATORY_FEATURE_IDS.map(id=>mandatoryWildernessFeatureAt(id,byId.get(id)!.point)),
    walls=[...surface.barriers,...c.sitePlan.sites.flatMap(s=>s.settlementPads?.buildings.map(b=>b.obstacle)??[])],
    nav=createZoneNavigation(bounds,walls);
  const clear=(a:Readonly<Point>,b:Readonly<Point>)=>nav.movementSegmentClear(a,b,walls,ACTOR_RADIUS);
  const route=(a:Readonly<Point>,b:Readonly<Point>):readonly Readonly<Point>[]|null=>{
    const p=nav.findMovementPath(a,b,ACTOR_RADIUS);
    if(!p.length||!same(p.at(-1)!,b)||p.some((q,i)=>!clear(i?p[i-1]!:a,q)))return null;
    return Object.freeze([a,...p].map(copy));
  };
  const events:RegionWorldEvent[]=[];
  for(const id of EVENT_IDS){
    const site=plan.sites.find(s=>s.id===id);
    if(!site)return reject('missing-event-reservation',id,plan.evidence);
    const p=site.point,f=site.footprint;
    const inside=(q:Readonly<Point>,r:number)=>q.x-r>=f.x&&q.x+r<=f.x+f.width&&q.y-r>=f.y&&q.y+r<=f.y+f.height;
    if(!inside(p,WORLD_EVENT_TRIGGER_RADIUS+ACTOR_RADIUS)||!nav.canOccupy(p,ACTOR_RADIUS))
      return reject('event-access',id,plan.evidence);
    const outboundPath=route(camp,p),returnPath=route(p,camp);
    if(!outboundPath||!returnPath)return reject('event-access',id,plan.evidence);
    const spawns=selectEventSpawnPair(c.worldSeed,id,p,q=>
      inside(q,ACTOR_RADIUS)&&dist(q,p)<=75&&nav.canOccupy(q,ACTOR_RADIUS)&&clear(p,q)&&clear(q,p)&&
      mandatory.every(m=>dist(q,m.position)>m.radius+20));
    if(spawns.length!==2)return reject('spawn-access',id,plan.evidence);
    const region=REGIONS.map((r,i)=>({region:r.region,i,distance:Math.min(...r.ids.map(key=>dist(p,byId.get(key)!.point)))}))
      .sort((a,b)=>a.distance-b.distance||a.i-b.i)[0]!.region;
    const raw=projectWorldEventCandidate(c.worldSeed,id,region,p,spawns),
      event=Object.freeze({...raw,position:copy(raw.position),enemySpawns:Object.freeze(raw.enemySpawns.map(s=>Object.freeze({...s,position:copy(s.position)})))}),
      feature=worldEventFeatureAt(id,p);
    events.push(Object.freeze({site,event,feature:Object.freeze({...feature,position:copy(feature.position)}),outboundPath,returnPath}));
  }
  return Object.freeze({status:'planned',worldSeed:c.worldSeed,terrainSeed:c.terrainSeed,events:Object.freeze(events),evidence:plan.evidence});
}
