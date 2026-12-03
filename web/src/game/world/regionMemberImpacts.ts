// MIT — #208 WG6j: candidate member impacts; no hero HP mutation or RNG.
// A frame's trusted tactical proposal is resolved once by its coordinator.
// Projectile advancement is pure; ownership, persistence and delivery follow.
import type {Point} from '../core/types';
import type {DamageType} from '../combat/typedDamage';
import type {StatusId} from '../status/statusDefinitions';
import type {EnemyBehaviorActor} from '../enemies/behaviorPlanner';
import {ENEMY_DEFINITIONS,validEnemyType} from '../enemies/enemies';
import {monsterAction} from '../enemies/monsterRuntime';
import {REGION_COMBAT_MAX_DELTA,type RegionCombatExecution,type RegionMemberCombatResult} from './regionPopulationCombat';

type Ready=Extract<RegionMemberCombatResult,{status:'attack-ready'}>;
/** A geometric hit witness, NOT final damage, dodge/block or status delivery. */
export interface RegionHitRequest {
  readonly sourceId:string;readonly targetId:string;
  readonly type:DamageType;readonly base:number;
  readonly statusId?:StatusId;readonly statusDuration?:number;readonly statusMagnitude?:number;
}
export interface RegionBolt extends Readonly<Point>{
  readonly target:Readonly<Point>;readonly hit:RegionHitRequest;
  readonly radius:number;readonly remaining:number;
  readonly territoryAnchor:Readonly<Point>;readonly territoryRadius:number;
}
export type RegionAttackResolution=
  | {readonly status:'rejected'|'miss';readonly sourceId:string}
  | {readonly status:'impact';readonly hit:RegionHitRequest}
  | {readonly status:'bolt';readonly bolt:RegionBolt};
export type RegionBoltAdvance=
  | {readonly status:'flight';readonly bolt:RegionBolt}
  | {readonly status:'ended';readonly reason:'hit'|'miss'|'blocked'|'expired'|'target-unavailable';
      readonly hit:RegionHitRequest|null};
export type RegionProjectileClear=(from:Readonly<Point>,to:Readonly<Point>,radius:number)=>boolean;
export const REGION_BOLT_SPEED=560;
export const REGION_BOLT_LIFETIME=2.5;
export const REGION_BOLT_COLLISION_RADIUS=3;
const finite=(p:Readonly<Point>)=>!!p&&Number.isFinite(p.x)&&Number.isFinite(p.y);
const dist=(a:Readonly<Point>,b:Readonly<Point>)=>Math.hypot(a.x-b.x,a.y-b.y);
const copy=(p:Readonly<Point>)=>Object.freeze({x:p.x,y:p.y});
const live=(t:EnemyBehaviorActor|null):t is EnemyBehaviorActor=>!!t&&finite(t)&&t.alive===true&&
  typeof t.id==='string'&&t.id.length>0&&Number.isFinite(t.health)&&Number.isFinite(t.maxHealth)&&
  t.health>0&&t.health<=t.maxHealth;
const inside=(p:Readonly<Point>,anchor:Readonly<Point>,radius:number)=>finite(p)&&finite(anchor)&&
  Number.isFinite(radius)&&radius>0&&dist(p,anchor)<=radius+1e-8;
/** Re-read the canonical active member and action catalogue, not supplied
 * damage/status values. Require actual owning territory and swept access,
 * and preserve the original locked center instead of retargeting on impact.
 * combatLevel uses the candidate session level; future live installation
 * must supply the authoritative scaling policy. */
export function resolveRegionMemberAttack(s:RegionCombatExecution,p:Ready,
  target:EnemyBehaviorActor|null,combatLevel:number):RegionAttackResolution{
  const reject=():RegionAttackResolution=>({status:'rejected',sourceId:p.actorId});
  if(!Number.isSafeInteger(combatLevel)||combatLevel<1||combatLevel>100||
    !live(target)||target.id!==p.targetId||p.actorId===p.targetId||!finite(p.aim))return reject();
  const u=s.activeUnits().find(x=>x.actor.id===p.actorId),policy=s.policyFor(p.actorId);
  if(!u||!policy||!u.actor.alive||!validEnemyType(u.actor.type)||
    !inside(u.actor,policy.anchor,policy.territoryRadius)||
    !inside(p.aim,policy.anchor,policy.territoryRadius)||
    !inside(target,policy.anchor,policy.territoryRadius)||
    !s.canEngage(p.actorId,p.aim)||!s.canEngage(p.actorId,target))return reject();
  const def=ENEMY_DEFINITIONS[u.actor.type],
    action=p.abilityId===undefined?undefined:monsterAction(u.actor.type,p.abilityId);
  if(p.abilityId!==undefined&&(!action||(action.kind!=='damage'&&action.kind!=='debuff')))return reject();
  const pattern=action?.attack??def.attack,
    radius=action?.areaRadius??(action&&pattern==='sweep'?Math.max(65,action.range):def.dangerRadius);
  if(p.pattern!==pattern||p.radius!==radius||!Number.isFinite(radius)||radius<=0||
    (pattern!=='bolt'&&dist(u.actor,p.aim)>1e-8))return reject();
  const base=(action? action.damage:def.baseDamage+combatLevel*2)*(u.elite?.damageMultiplier??1);
  if(!Number.isFinite(base)||base<0)return reject();
  const type:DamageType=pattern==='bolt'?(action?.statusId==='poisoned'?'poison':
    action?.statusId==='slowed'?'frost':'shadow'):pattern==='leap'&&!action?'poison':'physical';
  const hit:RegionHitRequest=Object.freeze({sourceId:p.actorId,targetId:p.targetId,type,base,
    ...(action?.statusId?{statusId:action.statusId}:{}),
    ...(action?.statusDuration!==undefined?{statusDuration:action.statusDuration}:{}),
    ...(action?.statusMagnitude!==undefined?{statusMagnitude:action.statusMagnitude}:{}),
    ...(!action&&pattern==='leap'?{statusId:'poisoned' as const,statusDuration:3,statusMagnitude:3}:{})});
  if(pattern==='bolt')return Object.freeze({status:'bolt',bolt:Object.freeze({...copy(u.actor),target:copy(p.aim),
    hit,radius,remaining:REGION_BOLT_LIFETIME,territoryAnchor:copy(policy.anchor),territoryRadius:policy.territoryRadius})});
  return dist(target,p.aim)<=radius?Object.freeze({status:'impact',hit}):
    Object.freeze({status:'miss',sourceId:p.actorId});
}
/** Advance a trusted launch descriptor for at most one bounded simulation step.
 * Exact swept collision (radius 3) replaces endpoint-only collision.
 * Leaving the authorized target context cancels the projectile. A landed shot
 * can affect only its original target, within the certified source territory
 * and locked splash radius, with a final exact clear segment. No damage,
 * status, projectile IDs, replay protection or persistence here. */
export function advanceRegionBolt(shot:RegionBolt,target:EnemyBehaviorActor|null,dt:number,
  clear:RegionProjectileClear):RegionBoltAdvance{
  if(!Number.isFinite(dt)||dt<=0||dt>REGION_COMBAT_MAX_DELTA)
    throw new RangeError('Invalid regional bolt step');
  const end=(reason:Extract<RegionBoltAdvance,{status:'ended'}>['reason'],
    hit:RegionHitRequest|null=null):RegionBoltAdvance=>Object.freeze({status:'ended',reason,hit});
  if(!shot||!Number.isFinite(shot.remaining)||shot.remaining<=0||
    !inside(shot,shot.territoryAnchor,shot.territoryRadius)||
    !inside(shot.target,shot.territoryAnchor,shot.territoryRadius))return end('expired');
  if(!live(target)||target.id!==shot.hit.targetId)return end('target-unavailable');
  const length=dist(shot,shot.target),travel=Math.min(length,REGION_BOLT_SPEED*Math.min(dt,shot.remaining)),
    next=travel===length?copy(shot.target):copy({x:shot.x+(shot.target.x-shot.x)*travel/length,
      y:shot.y+(shot.target.y-shot.y)*travel/length});
  if(!clear(shot,next,REGION_BOLT_COLLISION_RADIUS))return end('blocked');
  if(travel===length){
    const hit=inside(target,shot.territoryAnchor,shot.territoryRadius)&&
      dist(target,shot.target)<=shot.radius&&clear(shot.target,target,REGION_BOLT_COLLISION_RADIUS);
    return hit?end('hit',shot.hit):end('miss');
  }
  const remaining=shot.remaining-dt;
  return remaining<=0?end('expired'):Object.freeze({status:'flight',
    bolt:Object.freeze({...shot,...next,remaining})});
}
