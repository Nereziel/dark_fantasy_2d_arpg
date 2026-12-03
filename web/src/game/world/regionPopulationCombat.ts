// MIT — #208 WG6f: candidate finite combat adapter on certified territories.
// Existing behavior, monster actions and attack timing are authoritative.
// Outputs are proposals for the combat coordinator, not player damage,
// projectiles, XP, loot, summons or persistent reward transactions.
import type {Point} from '../core/types';
import {ENEMY_DEFINITIONS,enemyArchetype,type EnemyUnit,type EnemyIntent,type AttackPattern} from '../enemies/enemies';
import {getEnemyArchetype} from '../enemies/archetypeCatalog';
import {planEnemyBehavior,type EnemyBehaviorActor} from '../enemies/behaviorPlanner';
import {monsterAction,monsterActions} from '../enemies/monsterRuntime';
import type {RegionPopulationSession,RegionPopulationPolicy,RegionPopulationStep} from './regionPopulationSession';
import {ACTOR_RADIUS} from './navigation';

/** Minimal execution gate shared by finite ordinary and special event rosters. */
export type RegionCombatExecution=Pick<RegionPopulationSession,'policyFor'|'activeUnits'|'canEngage'|'tryStep'>;
export const REGION_COMBAT_MAX_DELTA=.25;
const MIN_ALLY_DISTANCE=ACTOR_RADIUS*2;
const DEAD_BAND=1;
export type RegionMemberCombatResult=
  | {readonly status:'unknown-member'|'inactive'|'dead'|'idle'|'disabled'|'waiting'|'cancelled'|'summon-deferred'}
  | {readonly status:'movement';readonly action:'chase'|'return'|'patrol'|'reposition'|'flee';readonly result:RegionPopulationStep|'ally-blocked'}
  | {readonly status:'windup';readonly intent:Readonly<EnemyIntent>}
  | {readonly status:'attack-ready';readonly actorId:string;readonly targetId:string;
      readonly pattern:AttackPattern;readonly aim:Readonly<Point>;readonly radius:number;readonly abilityId?:string}
  | {readonly status:'support-ready';readonly actorId:string;readonly targetId:string;readonly abilityId:string};
const dist=(a:Readonly<Point>,b:Readonly<Point>)=>Math.hypot(a.x-b.x,a.y-b.y);
const validTarget=(a:EnemyBehaviorActor|null)=>a===null||
  (!!a&&typeof a.id==='string'&&a.id.length>0&&[a.x,a.y,a.health,a.maxHealth].every(Number.isFinite)&&
    a.maxHealth>0&&a.health>=0&&a.health<=a.maxHealth&&a.alive===(a.health>0));
function clampGoal(goal:Readonly<Point>,p:RegionPopulationPolicy):Point{
  const d=dist(goal,p.anchor);
  if(d<=p.territoryRadius)return {...goal};
  const r=(p.territoryRadius-.01)/d;
  return {x:p.anchor.x+(goal.x-p.anchor.x)*r,y:p.anchor.y+(goal.y-p.anchor.y)*r};
}
function segmentDistance(p:Readonly<Point>,a:Readonly<Point>,b:Readonly<Point>):number{
  const dx=b.x-a.x,dy=b.y-a.y,den=dx*dx+dy*dy,
    t=den?Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/den)):0;
  return Math.hypot(p.x-a.x-dx*t,p.y-a.y-dy*t);
}
/** Local formation guard. Every executed segment (including a leap) must
 * keep living allies outside two actor radii. Do not repair existing
 * overlaps by teleport or choose a destination beyond a certified home. */
function move(s:RegionCombatExecution,u:EnemyUnit,goal:Readonly<Point>,distance:number,
  allies:readonly EnemyUnit[]):RegionPopulationStep|'ally-blocked'{
  const from=u.actor,length=dist(from,goal);
  if(!length)return 'unchanged';
  const ratio=Math.min(1,distance/length),next=ratio===1?{...goal}:
    {x:from.x+(goal.x-from.x)*ratio,y:from.y+(goal.y-from.y)*ratio};
  if(allies.some(a=>a.actor.alive&&segmentDistance(a.actor,from,next)<MIN_ALLY_DISTANCE-1e-8))
    return 'ally-blocked';
  return s.tryStep(from.id,goal,distance);
}

/** Run one active member's tactics for a bounded simulation step. A null
 * target represents sanctuary, death or lost target supplied by the
 * coordinator. No inactive cooldown changes. Recheck attack eligibility
 * every step; a departure or stun cancels the unresolved intent. Bolt
 * release is only a projectile proposal; sweep/leap is only an impact
 * proposal at the locked aim. The coordinator must still resolve hit,
 * damage/status and reward rules. Heal/buff proposals are same-group
 * only; summons explicitly deferred until their lifecycle is integrated. */
export function stepRegionPopulationMember(s:RegionCombatExecution,id:string,
  target:EnemyBehaviorActor|null,dt:number):RegionMemberCombatResult{
  if(!Number.isFinite(dt)||dt<=0||dt>REGION_COMBAT_MAX_DELTA||!validTarget(target))
    throw new RangeError('Invalid regional combat step');
  const policy=s.policyFor(id);
  if(!policy)return {status:'unknown-member'};
  const active=s.activeUnits(),u=active.find(a=>a.actor.id===id);
  if(!u)return {status:'inactive'};
  const actor=u.actor;
  if(!actor.alive)return {status:'dead'};
  const def=ENEMY_DEFINITIONS[actor.type],role=enemyArchetype(actor.type),profile=getEnemyArchetype(role);
  if(!profile)return {status:'idle'};
  const allies=active.filter(a=>a!==u&&a.actor.alive&&s.policyFor(a.actor.id)?.groupId===policy.groupId),
    actions=monsterActions(actor.type),cooldowns=u.abilityCooldowns??(u.abilityCooldowns={});
  const ready=(key:string)=>(cooldowns[key]??0)<=0;
  const liveTarget=target&&target.alive&&target.id!==id&&s.canEngage(id,target)?target:null;
  u.cooldown=Math.max(0,u.cooldown-dt);
  for(const key of Object.keys(cooldowns))cooldowns[key]=Math.max(0,cooldowns[key]!-dt);
  if(u.effects.some(e=>e.id==='stunned')){
    if(u.intent){u.intent=null;u.cooldown=Math.max(u.cooldown,.55);}
    return {status:'disabled'};
  }
  if(u.intent){
    const intent=u.intent,action=intent.abilityId?monsterAction(actor.type,intent.abilityId):undefined;
    if(!liveTarget||!s.canEngage(id,intent)||
      (intent.abilityId?(!action||action.attack!==intent.pattern||
        (action.kind!=='damage'&&action.kind!=='debuff')):intent.pattern!==def.attack)){
      u.intent=null;u.cooldown=Math.max(u.cooldown,def.cooldown);return {status:'cancelled'};
    }
    intent.remaining-=dt;
    if(intent.remaining>1e-8)return {status:'waiting'};
    u.intent=null;u.cooldown=def.cooldown;
    if(intent.pattern==='leap'){
      const d=dist(actor,intent);
      if(d>0){
        const result=move(s,u,intent,d,allies);
        if(result!=='moved'&&result!=='unchanged')return {status:'cancelled'};
      }
    }
    return Object.freeze({status:'attack-ready',actorId:id,targetId:liveTarget.id,pattern:intent.pattern,
      aim:Object.freeze({x:intent.x,y:intent.y}),radius:intent.radius,...(intent.abilityId?{abilityId:intent.abilityId}:{})});
  }
  const pace=def.speed*profile.speedMultiplier*(u.elite?.speedMultiplier??1)*(u.effects.some(e=>e.id==='chilled')?.35:1),
    heal=actions.find(a=>a.kind==='heal'),buff=actions.find(a=>a.kind==='buff'),
    range=Math.max(def.attackRange,...actions.filter(a=>a.kind==='damage'||a.kind==='debuff').map(a=>a.range)),
    specialRange=role==='healer'&&heal?heal.range:role==='support'&&buff?buff.range:range,
    allyTargets=allies.map(a=>({...a.actor,lineOfSight:s.canEngage(id,a.actor),reachable:s.canEngage(id,a.actor)}));
  const decision=planEnemyBehavior({
    actor,origin:policy.origin,target:liveTarget,allies:allyTargets,
    config:{archetypeId:role,aggroRange:def.aggro,attackRange:def.attackRange,
      preferredDistance:Math.min(def.preferredRange,def.attackRange),
      leashRange:policy.territoryRadius+dist(policy.origin,policy.anchor),specialRange,
      healHealthRatio:.88,fleeHealthRatio:profile.retreatThreshold},
    attackCooldown:u.cooldown,abilityCooldown:Math.max(u.cooldown,role==='healer'&&heal?cooldowns[heal.id]??0:
      role==='support'&&buff?cooldowns[buff.id]??0:0),
    lineOfSight:!!liveTarget,navigation:{targetReachable:!!liveTarget,originReachable:s.canEngage(id,policy.origin),
      repositionReachable:true,retreatReachable:true,patrolReachable:false}
  });
  if('destination' in decision){
    const goal=clampGoal(decision.destination,policy);
    if(dist(actor,goal)<=DEAD_BAND)return {status:'idle'};
    return {status:'movement',action:decision.action,result:move(s,u,goal,pace*dt,allies)};
  }
  if(decision.action==='summon')return {status:'summon-deferred'};
  if(!liveTarget||u.cooldown>0)return {status:'idle'};
  if(decision.action==='heal'||(decision.action==='cast'&&decision.targetId!==liveTarget.id)){
    const a=allies.find(a=>a.actor.id===decision.targetId),skill=decision.action==='heal'?heal:buff;
    if(!a||!skill||!ready(skill.id)||dist(actor,a.actor)>skill.range||!s.canEngage(id,a.actor))return {status:'idle'};
    cooldowns[skill.id]=skill.cooldown;u.cooldown=Math.max(u.cooldown,.65);
    return Object.freeze({status:'support-ready',actorId:id,targetId:a.actor.id,abilityId:skill.id});
  }
  if((decision.action!=='attack'&&decision.action!=='cast')||decision.targetId!==liveTarget.id)return {status:'idle'};
  const distance=dist(actor,liveTarget),choice=actions.find(a=>(a.kind==='damage'||a.kind==='debuff')&&ready(a.id)&&distance<=a.range);
  if(!choice&&distance>def.attackRange)return {status:'idle'};
  const pattern=choice?.attack??def.attack,aim=pattern==='sweep'?actor:liveTarget,windup=choice?.windup??def.windup;
  if(!s.canEngage(id,aim))return {status:'idle'};
  u.intent={pattern,x:aim.x,y:aim.y,
    radius:choice?.areaRadius??(choice&&pattern==='sweep'?Math.max(65,choice.range):def.dangerRadius),
    remaining:windup,total:windup,...(choice?{abilityId:choice.id}:{})};
  if(choice)cooldowns[choice.id]=choice.cooldown;
  return Object.freeze({status:'windup',intent:Object.freeze({...u.intent})});
}
