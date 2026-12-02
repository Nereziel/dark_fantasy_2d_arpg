// MIT — #208 WG5f: content proposals for the exact owning interior.
// Existing roster, theme, decoration and reward functions remain the
// authority. No hooks, rewards, combat, collision or runtime installation.
import type {Point} from '../core/types';
import {dungeonInteriorSeed,type ActIDungeonId} from './actIDungeonEntrances';
import {planCandidateDungeonPopulation,type DungeonPopulationPlan} from './dungeonPopulation';
import {optionalDungeonRewardSlot} from '../enemies/optionalDungeonEncounters';
import {optionalDungeonRewardId,type OptionalDungeonRewardId} from './optionalDungeonRewards';
import {buildCryptTheme,type CryptThemePlan} from './cryptTheme';
import {planOptionalDungeonFeatures,type OptionalDungeonFeatures} from './optionalDungeonFeatures';
import {planOptionalDungeonDecorations,type DungeonDecoration} from './optionalDungeonDecorations';
import {ACTOR_RADIUS,createZoneNavigation} from './navigation';
import {DUNGEON_TILE_SIZE,validateProceduralDungeon,type ProceduralDungeonResult,type DungeonRoom} from './proceduralDungeon';

type ContentRejection='interior-invalid'|'population-invalid'|'theme-invalid'|'actor-approach'|
  'interaction-approach'|'trap-escape'|'decoration-geometry'|'reward-identity';
export interface DungeonActorApproach {
  readonly actorId:string;
  readonly approach:Readonly<Point>;
  readonly rewardId?:OptionalDungeonRewardId;
}
export interface DungeonInteractionApproach {readonly id:string;readonly approach:Readonly<Point>;}
export interface DungeonTrapEscape {readonly id:string;readonly escape:Readonly<Point>;}
export type RegionDungeonContentPlan=
  | {readonly status:'rejected';readonly reason:ContentRejection;readonly objectId?:string}
  | {readonly status:'planned';readonly worldSeed:number;readonly interiorSeed:number;readonly dungeonId:ActIDungeonId;
      readonly population:DungeonPopulationPlan;readonly actors:readonly DungeonActorApproach[];
      readonly interactions:readonly DungeonInteractionApproach[];readonly traps:readonly DungeonTrapEscape[];
      readonly theme?:CryptThemePlan;readonly optional?:OptionalDungeonFeatures;
      readonly decorations:readonly DungeonDecoration[];readonly optionalRewardIds:readonly OptionalDungeonRewardId[]};
const reject=(reason:ContentRejection,objectId?:string):RegionDungeonContentPlan=>
  Object.freeze({status:'rejected',reason,...(objectId?{objectId}:{})});
const dist=(a:Readonly<Point>,b:Readonly<Point>)=>Math.hypot(a.x-b.x,a.y-b.y);
const same=(a:Readonly<Point>,b:Readonly<Point>)=>a.x===b.x&&a.y===b.y;
const freezePoint=(p:Point)=>Object.freeze({...p});
function insideRoom(room:DungeonRoom,p:Readonly<Point>,margin:number):boolean{
  const b=room.bounds;
  return p.x-margin>=b.x&&p.x+margin<=b.x+b.width&&p.y-margin>=b.y&&p.y+margin<=b.y+b.height;
}
const DIRECTIONS=Object.freeze(Array.from({length:16},(_,i)=>Object.freeze({
  x:Math.cos(i*Math.PI/8),y:Math.sin(i*Math.PI/8)
})));
function ring(p:Readonly<Point>,r:number):Point[]{
  return DIRECTIONS.map(d=>({x:p.x+d.x*r,y:p.y+d.y*r}));
}

/** Audit candidate content without mutating the interior or granting any
 * reward/transition. Actor/interaction witnesses prove static geometric
 * access, not combat survival, timed trap dodge, or secret discovery.
 * Decorations stay on their owning floor tile and are non-colliding.
 * The existing finite roster and semantic reward slots are retained. */
export function planRegionDungeonContent(worldSeed:number,id:ActIDungeonId,
  interior:ProceduralDungeonResult,level:number):RegionDungeonContentPlan{
  const interiorSeed=dungeonInteriorSeed(worldSeed,id);
  if(!Number.isSafeInteger(level)||level<1||level>100)throw new RangeError('Invalid dungeon population level');
  if(interior.seed!==interiorSeed||(interior.profile??'crypt')!==id||
    !validateProceduralDungeon(interior).valid)return reject('interior-invalid');
  let population:DungeonPopulationPlan;
  try{population=planCandidateDungeonPopulation(worldSeed,id,level,interior);}
  catch(e){if(e instanceof RangeError)return reject('population-invalid');throw e;}
  let theme:CryptThemePlan|undefined;
  try{if(id==='crypt')theme=buildCryptTheme(interior);}
  catch(e){if(e instanceof RangeError)return reject('theme-invalid');throw e;}
  const optional=id==='crypt'?undefined:planOptionalDungeonFeatures(interior,id),
    decorations=id==='crypt'?[]:planOptionalDungeonDecorations(interior,id);
  const nav=createZoneNavigation(interior,interior.obstacles),walls=interior.obstacles,
    units=[...population.guards,...population.bossGroup],actors:DungeonActorApproach[]=[],
    interactions:DungeonInteractionApproach[]=[],traps:DungeonTrapEscape[]=[];
  const rooms=new Map(interior.rooms.map(r=>[r.id,r]));
  const reachable=(p:Readonly<Point>):boolean=>{
    if(!nav.canOccupy(p,ACTOR_RADIUS))return false;
    const valid=(from:Readonly<Point>,to:Readonly<Point>)=>{
      if(same(from,to))return true;
      const path=nav.findMovementPath(from,to,ACTOR_RADIUS);
      return path.length>0&&same(path[path.length-1]!,to)&&path.every((q,i)=>
        nav.movementSegmentClear(i?path[i-1]!:from,q,walls,ACTOR_RADIUS));
    };
    return valid(interior.playerSpawn,p)&&valid(p,interior.exitPosition);
  };
  if(units.length!==6)return reject('population-invalid');
  for(const [index,u] of units.entries()){
    const a=u.actor,room=interior.rooms.find(r=>insideRoom(r,a,ACTOR_RADIUS));
    if(!room||!reachable(a)||units.some(v=>v!==u&&dist(a,v.actor)<ACTOR_RADIUS*2)||
      dist(a,interior.playerSpawn)<ACTOR_RADIUS*2)return reject('population-invalid',a.id);
    const approach=ring(a,ACTOR_RADIUS*2).find(p=>insideRoom(room,p,ACTOR_RADIUS)&&
      units.every(v=>v===u||dist(p,v.actor)>=ACTOR_RADIUS*2)&&nav.hasLineOfSight(p,a)&&reachable(p));
    if(!approach)return reject('actor-approach',a.id);
    let rewardId:OptionalDungeonRewardId|undefined;
    if(id!=='crypt'){
      const slot=optionalDungeonRewardSlot(id,index<population.guards.length?0:1,a.id);
      rewardId=optionalDungeonRewardId(id,slot)??undefined;
      if(!rewardId||actors.some(v=>v.rewardId===rewardId))return reject('reward-identity',a.id);
    }
    actors.push(Object.freeze({actorId:a.id,approach:freezePoint(approach),...(rewardId?{rewardId}:{})}));
  }
  for(const i of theme?.interactables??(optional?[optional.chest]:[])){
    const room=rooms.get(i.roomId);
    if(!room||!insideRoom(room,i.position,i.hitRadius)||!Number.isFinite(i.reach)||i.reach<=0)
      return reject('interaction-approach',i.id);
    const radius=Math.min(i.reach,i.hitRadius+ACTOR_RADIUS+4);
    const approach=ring(i.position,radius).find(p=>insideRoom(room,p,ACTOR_RADIUS)&&
      dist(p,i.position)<=i.reach+1e-8&&nav.hasLineOfSight(p,i.position)&&reachable(p));
    if(!approach)return reject('interaction-approach',i.id);
    interactions.push(Object.freeze({id:i.id,approach:freezePoint(approach)}));
  }
  const trapSpecs=theme?.traps??(optional?[optional.trap]:[]);
  for(const t of trapSpecs){
    const room=rooms.get(t.roomId),center=t.trigger.center,radius=t.trigger.radius;
    if(!room||!Number.isFinite(radius)||radius<=0||!insideRoom(room,center,radius)||!reachable(center))
      return reject('trap-escape',t.id);
    const escape=ring(center,radius+ACTOR_RADIUS+4).find(p=>insideRoom(room,p,ACTOR_RADIUS)&&
      trapSpecs.every(other=>dist(p,other.trigger.center)>other.trigger.radius+ACTOR_RADIUS)&&
      nav.movementSegmentClear(center,p,walls,ACTOR_RADIUS)&&reachable(p));
    if(!escape)return reject('trap-escape',t.id);
    traps.push(Object.freeze({id:t.id,escape:freezePoint(escape)}));
  }
  const floor=new Map(interior.tiles.filter(t=>t.kind==='floor').map(t=>[t.id,t])),decorationIds=new Set<string>();
  for(const a of decorations){
    const tile=floor.get(a.tileId);
    if(!tile||decorationIds.has(a.id)||a.points.length<3||a.points.some(p=>!Number.isFinite(p.x)||!Number.isFinite(p.y)||
      p.x<tile.x||p.y<tile.y||p.x>tile.x+DUNGEON_TILE_SIZE||p.y>tile.y+DUNGEON_TILE_SIZE))
      return reject('decoration-geometry',a.id);
    decorationIds.add(a.id);
  }
  const optionalRewardIds=id==='crypt'?[]:(['clear','treasure','trap'] as const).map(slot=>optionalDungeonRewardId(id,slot)!);
  return Object.freeze({status:'planned',worldSeed,interiorSeed,dungeonId:id,population,actors:Object.freeze(actors),
    interactions:Object.freeze(interactions),traps:Object.freeze(traps),decorations:Object.freeze(decorations),
    optionalRewardIds:Object.freeze(optionalRewardIds),...(theme?{theme}:{}),...(optional?{optional}:{})});
}
