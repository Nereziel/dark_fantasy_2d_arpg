// MIT — #208 WG5h: retain existing field object and checkpoint identities.
// Candidate-only positions; no checkpoint activation, teleport or reward.
import type {Point} from '../core/types';
import type {ActIRegionSiteCandidate} from './actIRegionSites';
import {regionCandidateTerrainSeed,REGION_CANDIDATE_MAX_ATTEMPTS} from './regionCandidateAcceptance';
import type {RegionTradeRoadPlan} from './regionTradeRoads';
import {planRegionFieldReservations,DEFAULT_CONTEXT_POI_AUDIT_ATTEMPTS,MAX_CONTEXT_POI_AUDIT_ATTEMPTS,
  type ContextPoiOptions,type ContextPoiPlan,type ContextPoiReservation,type ContextPoiAttempt} from './regionContextPois';
import {WORLD_OBJECTS,type WorldObject,type WorldObjectId} from './interactables';
import {waypointDefinition,type WaypointDefinition} from './waypointTravel';
import {ACTOR_RADIUS,createZoneNavigation} from './navigation';

export const REGION_FIELD_OBJECT_SITE_IDS:Readonly<Record<WorldObjectId,string>>=Object.freeze({
  'soul-shrine':'act1.field.soul-shrine','field-chest':'act1.field.field-chest'
});
export interface RegionFieldObject {
  readonly object:Readonly<WorldObject>;
  readonly site:ContextPoiReservation;
  readonly approach:Readonly<Point>;
  readonly outboundPath:readonly Readonly<Point>[];
  readonly returnPath:readonly Readonly<Point>[];
}
type Rejection='site-rejected'|'road-rejected'|'context-skipped'|'detached-plan'|'missing-field-reservation'|'interaction-access';
export type RegionFieldObjectPlan=
  | {readonly status:'rejected';readonly reason:Rejection;readonly objectId?:string;readonly evidence?:readonly ContextPoiAttempt[]}
  | {readonly status:'planned';readonly worldSeed:number;readonly terrainSeed:number;readonly objects:readonly RegionFieldObject[];
      readonly fieldWaypoint:WaypointDefinition;readonly evidence:readonly ContextPoiAttempt[]};
const reject=(reason:Rejection,objectId?:string,evidence?:readonly ContextPoiAttempt[]):RegionFieldObjectPlan=>
  Object.freeze({status:'rejected',reason,...(objectId?{objectId}:{}),...(evidence?{evidence}:{})});
const same=(a:Readonly<Point>,b:Readonly<Point>)=>a.x===b.x&&a.y===b.y;
const copy=(p:Readonly<Point>)=>Object.freeze({x:p.x,y:p.y});
const directions=Object.freeze([{x:0,y:-1},{x:1,y:0},{x:0,y:1},{x:-1,y:0}]);

/** Use the actual earlier site/road/context proposals, not the legacy
 * absolute object coordinates. The two field slots are required together.
 * The existing context stage stays immutable and optional. A failed field
 * reservation is explicit evidence for future whole-world acceptance. */
export function planRegionFieldObjects(c:ActIRegionSiteCandidate,roads:RegionTradeRoadPlan,
  context:ContextPoiPlan,options:ContextPoiOptions={}):RegionFieldObjectPlan{
  const budget=options.maxAuditAttemptsPerSite??DEFAULT_CONTEXT_POI_AUDIT_ATTEMPTS;
  if(!Number.isSafeInteger(budget)||budget<0||budget>MAX_CONTEXT_POI_AUDIT_ATTEMPTS)
    throw new RangeError('Invalid field reservation audit budget');
  if(c.status!=='accepted')return reject('site-rejected');
  if(roads.status!=='planned')return reject('road-rejected');
  if(context.status!=='planned')return reject('context-skipped');
  const surface=c.terrain.surface,{bounds}=surface;
  if(!Number.isSafeInteger(c.worldSeed)||c.worldSeed<0||c.worldSeed>0xffffffff||
    !Number.isSafeInteger(c.selectedAttempt)||c.selectedAttempt<0||c.selectedAttempt>=REGION_CANDIDATE_MAX_ATTEMPTS||
    c.terrainSeed!==regionCandidateTerrainSeed(c.worldSeed,c.selectedAttempt)||
    c.attempts[c.selectedAttempt]?.terrainSeed!==c.terrainSeed||c.attempts[c.selectedAttempt]?.failure!==null||
    c.biomes.surface!==surface||c.biomes.worldSeed!==c.worldSeed||c.biomes.terrainSeed!==c.terrainSeed||
    surface.seed!==c.terrainSeed||c.bounds.width!==bounds.width||c.bounds.height!==bounds.height)
    return reject('detached-plan');
  let plan:ContextPoiPlan;
  try{plan=planRegionFieldReservations(c.biomes,c.sitePlan,roads,context,options);}
  catch(e){if(e instanceof RangeError)return reject('detached-plan');throw e;}
  if(plan.status!=='planned')return reject('road-rejected');
  const camp=c.sitePlan.sites.find(s=>s.id==='camp')?.point;
  if(!camp)return reject('detached-plan');
  const walls=[...surface.barriers,...c.sitePlan.sites.flatMap(s=>s.settlementPads?.buildings.map(b=>b.obstacle)??[])],
    nav=createZoneNavigation(bounds,walls);
  const clear=(a:Readonly<Point>,b:Readonly<Point>)=>nav.movementSegmentClear(a,b,walls,ACTOR_RADIUS);
  const route=(a:Readonly<Point>,b:Readonly<Point>):readonly Readonly<Point>[]|null=>{
    const p=nav.findMovementPath(a,b,ACTOR_RADIUS);
    if(!p.length||!same(p.at(-1)!,b)||p.some((q,i)=>!clear(i?p[i-1]!:a,q)))return null;
    return Object.freeze([a,...p].map(copy));
  };
  const objects:RegionFieldObject[]=[];
  for(const legacy of WORLD_OBJECTS){
    const site=plan.sites.find(s=>s.id===REGION_FIELD_OBJECT_SITE_IDS[legacy.id]);
    if(!site)return reject('missing-field-reservation',legacy.id,plan.evidence);
    const p=site.point,f=site.footprint,r=legacy.hitRadius+ACTOR_RADIUS+2;
    if(r>legacy.reach||!nav.canOccupy(p,ACTOR_RADIUS))return reject('interaction-access',legacy.id,plan.evidence);
    let result:RegionFieldObject|undefined;
    for(const dir of directions){
      const q={x:p.x+dir.x*r,y:p.y+dir.y*r};
      if(q.x-ACTOR_RADIUS<f.x||q.x+ACTOR_RADIUS>f.x+f.width||
        q.y-ACTOR_RADIUS<f.y||q.y+ACTOR_RADIUS>f.y+f.height||
        !nav.canOccupy(q,ACTOR_RADIUS)||!nav.hasLineOfSight(q,p)||!clear(p,q)||!clear(q,p))continue;
      const outboundPath=route(camp,q),returnPath=route(q,camp);
      if(!outboundPath||!returnPath)continue;
      result=Object.freeze({site,object:Object.freeze({...legacy,position:copy(p)}),approach:copy(q),outboundPath,returnPath});
      break;
    }
    if(!result)return reject('interaction-access',legacy.id,plan.evidence);
    objects.push(result);
  }
  const waypoint=waypointDefinition('shrine.soul-shrine'),shrine=objects.find(o=>o.object.id==='soul-shrine');
  if(!waypoint||!shrine)return reject('detached-plan');
  return Object.freeze({status:'planned',worldSeed:c.worldSeed,terrainSeed:c.terrainSeed,
    objects:Object.freeze(objects),fieldWaypoint:Object.freeze({...waypoint,position:copy(shrine.object.position)}),
    evidence:plan.evidence});
}
