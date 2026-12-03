// MIT — #208 WG5g: candidate story markers and service positions.
// No quest credit, service authorization, interaction execution or save mutation.
import type {Point} from '../core/types';
import {ACT_I_EVENT_CONTRACTS,type ActIEventContract,type ActIStoryQuestId} from '../quests/actIQuestChain';
import {VILLAGE_QUESTS} from '../quests/villageQuests';
import {WARDEN_ID} from '../quests/firstQuest';
import {CAMP} from './generator';
import {ACT_I_REGION_SITE_SPECS,actIRegionSiteDisplacementLimit,type ActIRegionSiteCandidate} from './actIRegionSites';
import {type RegionDungeonLinkPlan} from './regionDungeonLinks';
import {dungeonInteriorSeed} from './actIDungeonEntrances';
import {validateProceduralDungeon} from './proceduralDungeon';
import {getTownManifest,type TownEntry} from './townManifest';
import {type VillageResident} from './villagePopulation';
import {waypointDefinition,type WaypointDefinition} from './waypointTravel';
import {MANDATORY_FEATURE_IDS,mandatoryWildernessFeatureAt,type WildernessFeature,type MandatoryFeatureId} from './wildernessFeatures';
import {ACTOR_RADIUS,createZoneNavigation} from './navigation';
import {SETTLEMENT_LANE_HALF_WIDTH,type AdaptedSettlementId} from './regionSettlementPads';
import {regionSiteFootprintsSeparated,type RegionReservedSite} from './regionSiteReservations';
import {regionCandidateTerrainSeed,REGION_CANDIDATE_MAX_ATTEMPTS} from './regionCandidateAcceptance';

type ServiceRole=TownEntry['role']|VillageResident['role'];
interface ServiceBase {
  readonly id:string;readonly role:ServiceRole;readonly capability:TownEntry['capability'];
  readonly interactionRange:number;readonly collisionRadius:number;
  readonly nameKey?:string;readonly descriptionKey?:string;
}
export interface RegionServiceResident extends ServiceBase {
  readonly settlementId:AdaptedSettlementId;readonly position:Readonly<Point>;readonly approach:Readonly<Point>;
}
export interface RegionStoryBinding {
  readonly contract:ActIEventContract;readonly area:'wilderness'|'crypt';
  /** Geometry target identity; the contract's event target is unchanged. */
  readonly targetId:string;readonly position:Readonly<Point>;readonly exteriorEntry?:Readonly<Point>;
}
export interface RegionVillageQuestBinding {
  readonly questId:string;readonly eventId:string;readonly giverId:string;readonly targetId:string;
  readonly giver:Readonly<Point>;readonly target:Readonly<Point>;
}
type Rejection='site-rejected'|'detached-site-plan'|'detached-dungeon-links'|'settlement-layout'|
  'settlement-access'|'service-placement'|'feature-access'|'quest-target';
export type RegionStoryServicePlan=
  | {readonly status:'rejected';readonly reason:Rejection;readonly objectId?:string}
  | {readonly status:'planned';readonly worldSeed:number;readonly terrainSeed:number;
      readonly features:readonly WildernessFeature[];readonly residents:readonly RegionServiceResident[];
      readonly story:readonly RegionStoryBinding[];readonly villageQuests:readonly RegionVillageQuestBinding[];
      readonly campWaypoint:WaypointDefinition};

const reject=(reason:Rejection,objectId?:string):RegionStoryServicePlan=>
  Object.freeze({status:'rejected',reason,...(objectId?{objectId}:{})});
const same=(a:Readonly<Point>,b:Readonly<Point>)=>a.x===b.x&&a.y===b.y;
const dist=(a:Readonly<Point>,b:Readonly<Point>)=>Math.hypot(a.x-b.x,a.y-b.y);
const copy=(p:Readonly<Point>)=>Object.freeze({x:p.x,y:p.y});
const STEP=20,MAX_SERVICE_TRIALS=32;
const STORY_SITES:Readonly<Partial<Record<ActIStoryQuestId,MandatoryFeatureId>>>=Object.freeze({
  trail_of_black_ash:'act1.corruption_site',blighted_pack:'act1.tainted_beasts',
  forgotten_graves:'act1.abandoned_graveyard',morrow_gravebound:'act1.grave_warden',
  seal_of_rot:'act1.evidence_lead',crypt_descent:'act1.crypt_entrance'
});
const villageRoles:readonly {id:AdaptedSettlementId;roles:readonly VillageResident['role'][]}[]=[
  {id:'north-village',roles:['healer','civilian']},{id:'east-village',roles:['blacksmith','quest']}
];
const ring=(p:Point,r:number)=>Array.from({length:8},(_,i)=>({x:p.x+r*Math.cos(i*Math.PI/4),y:p.y+r*Math.sin(i*Math.PI/4)}));

/** Reproject existing story identities and proposed residents into the
 * actual accepted candidate. All ten camp entries and four village roles
 * are required in this candidate manifest. Service/quest/waypoint capability
 * flags are not promoted. Field objects and their waypoint are separate.
 * Check exact two-way paths against the owning replay and building pads. */
export function planRegionStoryServices(c:ActIRegionSiteCandidate,links:RegionDungeonLinkPlan):RegionStoryServicePlan{
  if(c.status!=='accepted')return reject('site-rejected');
  const s=c.terrain.surface,{bounds}=s,cols=Math.ceil(bounds.width/40),rows=Math.ceil(bounds.height/40);
  if(!Number.isSafeInteger(c.selectedAttempt)||c.selectedAttempt<0||c.selectedAttempt>=REGION_CANDIDATE_MAX_ATTEMPTS||
    !Number.isSafeInteger(c.worldSeed)||c.worldSeed<0||c.worldSeed>0xffffffff||
    c.terrainSeed!==regionCandidateTerrainSeed(c.worldSeed,c.selectedAttempt)||
    c.attempts[c.selectedAttempt]?.failure!==null||c.attempts[c.selectedAttempt]?.terrainSeed!==c.terrainSeed||
    c.biomes.surface!==s||c.biomes.worldSeed!==c.worldSeed||s.seed!==c.terrainSeed||
    bounds.width!==c.bounds.width||bounds.height!==c.bounds.height||
    !Number.isSafeInteger(cols*rows)||cols*rows<1||cols*rows>30000)return reject('detached-site-plan');
  const sites=c.sitePlan.sites,byId=new Map<string,RegionReservedSite>();
  if(sites.length!==ACT_I_REGION_SITE_SPECS.length)return reject('detached-site-plan');
  for(const a of sites){
    const spec=ACT_I_REGION_SITE_SPECS.find(k=>k.id===a.id),p=a.point,f=a.footprint;
    if(!spec||byId.has(a.id)||a.kind!==spec.kind||a.minGap!==spec.minGap||
      !Number.isSafeInteger(a.sampleId)||a.sampleId<0||a.sampleId>=cols*rows)return reject('detached-site-plan',a.id);
    const x=a.sampleId%cols*40,y=Math.floor(a.sampleId/cols)*40,
      requested={x:spec.anchor.x*bounds.width,y:spec.anchor.y*bounds.height};
    if(p.x!==x+Math.min(40,bounds.width-x)/2||p.y!==y+Math.min(40,bounds.height-y)/2||
      !same(a.requestedPoint,requested)||a.displacement!==dist(p,requested)||a.displacement>actIRegionSiteDisplacementLimit(c,spec)||
      f.x!==p.x-spec.halfWidth||f.y!==p.y-spec.halfHeight||f.width!==2*spec.halfWidth||f.height!==2*spec.halfHeight||
      f.x<0||f.y<0||f.x+f.width>bounds.width||f.y+f.height>bounds.height)return reject('detached-site-plan',a.id);
    byId.set(a.id,a);
  }
  for(const a of sites)if(sites.some(b=>a!==b&&!regionSiteFootprintsSeparated(a,b)))return reject('detached-site-plan',a.id);
  if(links.status!=='planned'||links.worldSeed!==c.worldSeed||links.terrainSeed!==c.terrainSeed||links.links.length!==3)
    return reject('detached-dungeon-links');
  for(const id of ['crypt','mine','cave'] as const){
    const matches=links.links.filter(l=>l.entrance.id===id),spec=ACT_I_REGION_SITE_SPECS.find(s=>s.dungeonId===id)!;
    const l=matches[0];
    if(matches.length!==1||!l||l.entrance.sourceId!==spec.id||!same(l.entrance.position,byId.get(spec.id)!.point)||
      !same(l.entrance.returnPosition,l.entrance.position)||l.entrance.interiorSeed!==dungeonInteriorSeed(c.worldSeed,id)||
      l.interior.seed!==l.entrance.interiorSeed||(l.interior.profile??'crypt')!==id||!validateProceduralDungeon(l.interior).valid)
      return reject('detached-dungeon-links',id);
  }
  const towns=sites.filter(a=>a.kind==='settlement');
  for(const a of towns){
    const p=a.settlementPads;
    if(!p||p.id!==a.id||!same(p.center,a.point)||p.halfWidth*2!==a.footprint.width||p.halfHeight*2!==a.footprint.height)
      return reject('settlement-layout',a.id);
  }
  const walls=[...s.barriers,...towns.flatMap(a=>a.settlementPads!.buildings.map(b=>b.obstacle))],
    nav=createZoneNavigation(bounds,walls),camp=byId.get('camp')!.point;
  const inside=(site:RegionReservedSite,p:Readonly<Point>,radius:number)=>{
    const f=site.footprint;
    return p.x-radius>=f.x&&p.x+radius<=f.x+f.width&&p.y-radius>=f.y&&p.y+radius<=f.y+f.height;
  };
  const pathClear=(a:Readonly<Point>,b:Readonly<Point>,local?:RegionReservedSite)=>{
    if(!nav.canOccupy(a,ACTOR_RADIUS)||!nav.canOccupy(b,ACTOR_RADIUS))return false;
    if(same(a,b))return !local||inside(local,a,ACTOR_RADIUS);
    const path=nav.findMovementPath(a,b,ACTOR_RADIUS);
    return path.length>0&&same(path.at(-1)!,b)&&(!local||inside(local,a,ACTOR_RADIUS))&&path.every((p,i)=>
      (!local||inside(local,p,ACTOR_RADIUS))&&nav.movementSegmentClear(i?path[i-1]!:a,p,walls,ACTOR_RADIUS));
  };
  for(const town of towns)if(!pathClear(camp,town.point)||!pathClear(town.point,camp))
    return reject('settlement-access',town.id);
  const features:WildernessFeature[]=[];
  for(const id of MANDATORY_FEATURE_IDS){
    const a=byId.get(id)!;
    if(!pathClear(camp,a.point)||!pathClear(a.point,camp))return reject('feature-access',id);
    const f=mandatoryWildernessFeatureAt(id,a.point);
    if(!inside(a,f.position,f.radius))return reject('feature-access',id);
    features.push(Object.freeze({...f,position:copy(f.position)}));
  }
  const residents:RegionServiceResident[]=[];
  function place(site:RegionReservedSite,meta:ServiceBase,preferred:Point):boolean{
    const f=site.footprint,p=site.point,pads=site.settlementPads!,margin=ACTOR_RADIUS+8;
    const protectedPoints=[p,...pads.gates,...pads.buildings.flatMap(b=>b.access)];
    const options:Point[]=[];
    for(let y=p.y-Math.floor((p.y-f.y)/STEP)*STEP;y<=f.y+f.height;y+=STEP)
      for(let x=p.x-Math.floor((p.x-f.x)/STEP)*STEP;x<=f.x+f.width;x+=STEP){
        const q={x,y};
        if(!inside(site,q,margin)||!nav.canOccupy(q,margin)||
          Math.abs(x-p.x)<SETTLEMENT_LANE_HALF_WIDTH+meta.collisionRadius||
          Math.abs(y-p.y)<SETTLEMENT_LANE_HALF_WIDTH+meta.collisionRadius||
          protectedPoints.some(v=>dist(v,q)<meta.collisionRadius+ACTOR_RADIUS+8)||
          residents.some(v=>dist(v.position,q)<v.collisionRadius+meta.collisionRadius+18))continue;
        options.push(q);
      }
    options.sort((a,b)=>dist(a,preferred)-dist(b,preferred)||a.y-b.y||a.x-b.x);
    for(const q of options.slice(0,MAX_SERVICE_TRIALS)){
      if(!pathClear(p,q,site)||!pathClear(q,p,site))continue;
      const approach=ring(q,Math.min(meta.interactionRange-2,meta.collisionRadius+ACTOR_RADIUS+6)).find(a=>
        inside(site,a,ACTOR_RADIUS)&&nav.canOccupy(a,ACTOR_RADIUS)&&nav.hasLineOfSight(a,q)&&
        residents.every(v=>dist(a,v.position)>=ACTOR_RADIUS+v.collisionRadius)&&
        pathClear(p,a,site)&&pathClear(a,p,site));
      if(!approach)continue;
      residents.push(Object.freeze({...meta,settlementId:pads.id,position:copy(q),approach:copy(approach)}));return true;
    }
    return false;
  }
  const campSite=byId.get('camp')!;
  for(const {position,...meta} of getTownManifest()){
    if(!place(campSite,meta,{x:camp.x+position.x-CAMP.x,y:camp.y+position.y-CAMP.y}))
      return reject('service-placement',meta.id);
  }
  for(const v of villageRoles){
    const site=byId.get(v.id)!,p=site.point;
    for(const [i,role] of v.roles.entries()){
      const id=v.id+'-'+role,meta:ServiceBase={id,role,capability:'planned',interactionRange:72,collisionRadius:12};
      if(!place(site,meta,{x:p.x+(i?80:-80),y:p.y+(i?80:-80)}))return reject('service-placement',id);
    }
  }
  // Later residents must not overlap previously chosen approaches. The
  // witnesses are static non-colliding service geometry, not crowd AI.
  for(const n of residents)if(residents.some(v=>v!==n&&dist(n.approach,v.position)<ACTOR_RADIUS+v.collisionRadius)){
    const site=byId.get(n.settlementId)!;
    const alternate=ring(n.position,Math.min(n.interactionRange-2,n.collisionRadius+ACTOR_RADIUS+6)).find(a=>
      inside(site,a,ACTOR_RADIUS)&&nav.canOccupy(a,ACTOR_RADIUS)&&nav.hasLineOfSight(a,n.position)&&
      residents.every(v=>v===n||dist(a,v.position)>=ACTOR_RADIUS+v.collisionRadius)&&
      pathClear(site.point,a,site)&&pathClear(a,site.point,site));
    if(!alternate)return reject('service-placement',n.id);
    residents[residents.indexOf(n)]=Object.freeze({...n,approach:copy(alternate)});
  }
  const story:RegionStoryBinding[]=[],crypt=links.links.find(l=>l.entrance.id==='crypt')!;
  for(const contract of ACT_I_EVENT_CONTRACTS){
    const siteId=STORY_SITES[contract.questId],target=siteId?features.find(f=>f.id===siteId):undefined;
    if(target)story.push(Object.freeze({contract,area:'wilderness',targetId:target.id,position:copy(target.position)}));
    else if(contract.questId==='crypt_lord_fallen')story.push(Object.freeze({contract,area:'crypt',targetId:'crypt_lord',
      position:copy(crypt.interior.bossSpawn),exteriorEntry:copy(crypt.entrance.position)}));
    else if(contract.questId==='vesnas_report'){
      const w=residents.find(n=>n.id===WARDEN_ID);
      if(!w)return reject('quest-target',contract.questId);
      story.push(Object.freeze({contract,area:'wilderness',targetId:w.id,position:w.position}));
    }else return reject('quest-target',contract.questId);
  }
  const villageQuests:RegionVillageQuestBinding[]=[];
  for(const q of VILLAGE_QUESTS){
    const giver=residents.find(n=>n.id===q.giverId),target=residents.find(n=>n.id===q.targetId);
    if(!giver||!target)return reject('quest-target',q.id);
    villageQuests.push(Object.freeze({questId:q.id,eventId:q.eventId,giverId:q.giverId,targetId:q.targetId,
      giver:giver.position,target:target.position}));
  }
  const waypoint=waypointDefinition('town.waypoint'),position=residents.find(n=>n.id==='waypoint_camp')?.position;
  if(!waypoint||!position)return reject('quest-target','town.waypoint');
  return Object.freeze({status:'planned',worldSeed:c.worldSeed,terrainSeed:c.terrainSeed,
    features:Object.freeze(features),residents:Object.freeze(residents),story:Object.freeze(story),
    villageQuests:Object.freeze(villageQuests),campWaypoint:Object.freeze({...waypoint,position})});
}
