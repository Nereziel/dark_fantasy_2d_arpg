// MIT — WG8 playability evidence using the installed production simulation.
// No actor/quest mutation, teleport, fabricated damage or renderer timing claim.
import { expect, it } from 'vitest';
import { GameSimulation } from '../../src/game/core/GameSimulation';
import type { GameSnapshot, Point } from '../../src/game/core/types';
import { isClassId, type ClassId } from '../../src/game/data/classes';
import type { EnemyUnit } from '../../src/game/enemies/enemies';
import { buildWg8Wilderness, installWg8Wilderness } from '../../src/game/world/wg8Wilderness';
import { ACT_I_WG8_CANDIDATE_OPTIONS, generateActIRegionManifest, refineActIRegionRouteCoverage, routeCoverageEliteLineage } from '../../src/game/world/actIRegionManifest';
import type { RegionOrdinaryGroup } from '../../src/game/world/regionOrdinaryPopulation';
import { createWorldRecord, readWorldRecord } from '../../src/persistence/WorldProgressRepository';
import { RegionPopulationSession } from '../../src/game/world/regionPopulationSession';
import { ACTOR_RADIUS, createZoneNavigation } from '../../src/game/world/navigation';
import { CAMP_RADIUS } from '../../src/game/world/generator';
import { villageSanctuaries, inVillageSanctuary } from '../../src/game/world/villageSanctuary';
import { ENEMY_DEFINITIONS } from '../../src/game/enemies/enemies';

const mode=process.env.ACT_I_WG8_PLAYABILITY_MODE;
const variant=process.env.ACT_I_WG8_PLAYABILITY_VARIANT??'gap-split';
function readDiagnosticClass():ClassId{
  const value=process.env.ACT_I_WG8_PLAYABILITY_CLASS??'PALADIN';
  if(!isClassId(value))
    throw new RangeError('Unsupported diagnostic class');
  return value;
}
const classId=readDiagnosticClass();
const seed=Number(process.env.ACT_I_WG8_PLAYABILITY_SEED ?? 2246822507);
const characterId='char-'+'b'.repeat(32);
const distance=(a:Readonly<Point>,b:Readonly<Point>)=>Math.hypot(a.x-b.x,a.y-b.y);
const QUARTERS=4800; // 4 samples/s × 1200 simulated seconds = 20 minutes.
class TimeBudget extends Error {}
type QuietReason='sanctuary'|'no-leash-coverage'|'cleared'|'outside-actor-range'|'blocked-segment'|'geometrically-eligible';
type QuietEvidence={startSeconds:number;endSeconds:number;startStage:string;endStage:string;
  from:Point;to:Point;seconds:number;distance:number;nearRoadSeconds:number;maxLivingLeashGap:number|null;
  reasons:Record<QuietReason,number>};
const emptyReasons=():Record<QuietReason,number>=>({
  sanctuary:0,'no-leash-coverage':0,cleared:0,'outside-actor-range':0,'blocked-segment':0,'geometrically-eligible':0
});
function segmentGap(p:Readonly<Point>,a:Readonly<Point>,b:Readonly<Point>){
  const dx=b.x-a.x,dy=b.y-a.y,den=dx*dx+dy*dy;
  const t=den?Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/den)):0;
  return Math.hypot(p.x-a.x-dx*t,p.y-a.y-dy*t);
}
const point=(p:Readonly<Point>):Point=>({x:Math.round(p.x),y:Math.round(p.y)});

function harness(seed:number,mode:string){
  const baseline=generateActIRegionManifest(seed,1,ACT_I_WG8_CANDIDATE_OPTIONS);
  if(baseline.status!=='planned')throw new Error('Rejected playability baseline');
  const original=installWg8Wilderness(baseline);
  let world=original;
  if(variant==='gap-split'){
    const base=original.regionManifest!,pilot=refineActIRegionRouteCoverage(base),p=pilot.manifest.population,
      evidence=pilot.evidence;
    const composition=(groups:readonly RegionOrdinaryGroup[])=>groups.map(g=>[
      g.biome,g.affinity,g.threat,g.members.map(m=>m.type).sort().join(',')
    ].join('|')).sort();
    expect(pilot.manifest.sites).toBe(base.sites);
    expect(pilot.manifest.roads).toBe(base.roads);
    expect(pilot.manifest.story).toBe(base.story);
    expect(pilot.manifest.context).toBe(base.context);
    expect(pilot.manifest.dungeons).toBe(base.dungeons);
    expect(pilot.manifest.field).toBe(base.field);
    expect(pilot.manifest.events).toBe(base.events);
    expect(p.starter).toBe(base.population.starter);
    expect(p.hunt).toBe(base.population.hunt);
    expect(p.morrow).toBe(base.population.morrow);
    expect(p.bosses).toBe(base.population.bosses);
    expect(p.ordinaryShortfall).toBe(base.population.ordinaryShortfall);
    expect(composition(p.ordinaryGroups)).toEqual(composition(base.population.ordinaryGroups));
    expect(evidence.budget).toBeLessThanOrEqual(3);
    expect(evidence.moves.length).toBeLessThanOrEqual(evidence.budget);
    expect(evidence.longestGapAfter).toBeLessThanOrEqual(evidence.longestGapBefore);
    expect(evidence.coveredAfter).toBeGreaterThanOrEqual(evidence.coveredBefore);
    expect(evidence.coveredAfter-evidence.coveredBefore).toBe(evidence.moves.reduce((n,m)=>n+m.gain,0));
    const retained=new Map(p.ordinaryGroups.map(g=>[g.id,g]));
    const moved=new Set(evidence.moves.map(m=>m.fromId));
    const special=[p.starter.anchor,p.hunt.anchor,p.morrow.spawn,...p.bosses.map(b=>b.spawn),
      ...base.events.events.map(e=>e.event.position)];
    for(const move of evidence.moves){
      const g=retained.get(move.toId)!;
      expect(g).toBeDefined();
      expect(special.every(point=>distance(point,g.anchor)>=600)).toBe(true);
      expect(p.ordinaryGroups.every(other=>other===g||distance(other.anchor,g.anchor)>=440)).toBe(true);
    }
    for(const g of base.population.ordinaryGroups){
      if(!moved.has(g.id))expect(retained.get(g.id)).toEqual(g);
    }
    console.log('WG8_ROUTE_PILOT '+JSON.stringify({seed,status:evidence.status,budget:evidence.budget,
      samples:evidence.routeSamples,coveredBefore:evidence.coveredBefore,coveredAfter:evidence.coveredAfter,
      longestGapBefore:evidence.longestGapBefore,longestGapAfter:evidence.longestGapAfter,
      moves:evidence.moves,ordinaryGroups:p.ordinaryGroups.length}));
    expect(evidence.status).toBe('measured');
    // Exercise the same entry point as the real menu; compare the exact
    // proposal, rather than installing an unrepresentative test-only roster.
    world=buildWg8Wilderness(seed);
    expect(world.regionManifest!.population).toEqual(pilot.manifest.population);
    expect(world.terrain).toEqual(original.terrain);
    expect(world.dungeonEntrances).toEqual(original.dungeonEntrances);
    // Reproduce the candidate on the reference root; no random global state.
    if(seed===2246822507)expect(refineActIRegionRouteCoverage(base).evidence).toEqual(evidence);
  }else expect(variant).toBe('baseline');
  const region=world.regionManifest!;
  let game=new GameSimulation(seed,()=>world);
  game.command({type:'createCharacter',seed,classId,characterId});
  expect(game.startFinitePopulation('wg8-pacing')).toBe(true);
  // Compare the actual live elite signatures on retained and relocated
  // groups against the unrefined world before any combat commands.
  if(variant==='gap-split'){
    const before=new GameSimulation(seed,()=>original);
    before.command({type:'createCharacter',seed,classId,characterId});
    expect(before.startFinitePopulation('wg8-pacing')).toBe(true);
    const signature=(s:GameSnapshot)=>{
      const result=new Map<string,string>();
      for(const u of s.enemies)result.set(u.actor.id,JSON.stringify(u.elite?{
        modifiers:[...u.elite.modifiers].sort(),maxHealth:u.actor.maxHealth,
        shield:u.elite.shield,damageMultiplier:u.elite.damageMultiplier,
        speedMultiplier:u.elite.speedMultiplier}:null));
      return result;
    };
    const a=signature(before.snapshot(false)),b=signature(game.snapshot(false));
    const base=original.regionManifest!,retained=region.population.ordinaryGroups.filter(g=>
      base.population.ordinaryGroups.some(old=>old.id===g.id));
    const changes=retained.flatMap(g=>{
      const changed=g.members.filter(m=>a.get(m.id)!==b.get(m.id)).map(m=>({
        id:m.id,before:a.get(m.id),after:b.get(m.id)}));
      return changed.length?[{id:g.id,changed}]:[];
    });
    const eliteCount=(s:Map<string,string>)=>[...s.values()].filter(v=>v!=='null').length;
    console.log('WG8_ELITE_DRIFT '+JSON.stringify({seed,mode,retainedGroups:retained.length,
      changedRetainedGroups:changes.length,changedRetainedMembers:changes.reduce((n,g)=>n+g.changed.length,0),
      eliteBefore:eliteCount(a),eliteAfter:eliteCount(b),examples:changes.slice(0,8)}));
    expect(changes).toEqual([]);
    expect(eliteCount(b)).toBe(eliteCount(a));
    const lineage=routeCoverageEliteLineage(region);
    const signatures=(g:RegionOrdinaryGroup,values:Map<string,string>)=>g.members.map(m=>{
      expect(values.has(m.id)).toBe(true);
      return m.type+'|'+values.get(m.id);
    }).sort();
    if(lineage){
      expect(lineage).toHaveLength(base.population.ordinaryGroups.length);
      for(const row of lineage)expect(signatures(row.target,b)).toEqual(signatures(row.source,a));
    }else expect(region.population).toEqual(base.population);
  }
  const owners=new Map<string,string>();
  for(const g of region.population.manifest.groups)for(const m of g.members)owners.set(m.id,g.id);
  // A separate read-only policy observer uses the actual live leash contract.
  // Never refresh or step it, and never modify the real game's units.
  const observer=RegionPopulationSession.fromManifest(region,'wg8-quiet-observer',1,{livePursuit:true});
  if(observer.status!=='ready')throw Error('Missing installed population policy');
  const policy=observer.session;
  const groupPolicies=region.population.manifest.groups.map(g=>{
    const p=policy.policyFor(g.members[0]!.id)!;
    return {id:g.id,anchor:p.anchor,radius:policy.leashRadius(p)};
  });
  const nav=createZoneNavigation(world.terrain,world.layout.obstacles),sanctuaries=villageSanctuaries(world);
  const roadSegments=world.terrain.roads.flatMap(r=>r.points.slice(1).map((b,i)=>({a:r.points[i]!,b})));
  const quietTotals=emptyReasons(),quietStretches:QuietEvidence[]=[];
  let quietEvidence:QuietEvidence|null=null,quietNearRoad=0;
  function classifyQuiet(s:GameSnapshot):{reason:QuietReason;nearRoad:boolean;livingGap:number|null}{
    const p=s.player;
    const living=s.enemies.filter(u=>u.actor.alive&&owners.has(u.actor.id));
    const liveGroups=new Set(living.map(u=>owners.get(u.actor.id)!));
    const covering=new Set(groupPolicies.filter(g=>distance(g.anchor,p)<=g.radius+1e-8).map(g=>g.id));
    let livingGap=Infinity;
    for(const g of groupPolicies)if(liveGroups.has(g.id))
      livingGap=Math.min(livingGap,Math.max(0,distance(g.anchor,p)-g.radius));
    const nearRoad=roadSegments.some(seg=>segmentGap(p,seg.a,seg.b)<=80);
    let reason:QuietReason;
    if(distance(p,world.layout.camp)<=CAMP_RADIUS||inVillageSanctuary(s.zone,p,sanctuaries))reason='sanctuary';
    else if(!covering.size)reason='no-leash-coverage';
    else if(!living.some(u=>covering.has(owners.get(u.actor.id)!)))reason='cleared';
    else {
      const inRange=living.filter(u=>{
        const home=policy.policyFor(u.actor.id)!;
        return covering.has(home.groupId)&&distance(u.actor,home.anchor)<=policy.leashRadius(home)+1e-8&&
          distance(u.actor,p)<=ENEMY_DEFINITIONS[u.actor.type].aggro;
      });
      reason=!inRange.length?'outside-actor-range':
        inRange.some(u=>nav.movementSegmentClear(u.actor,p,world.layout.obstacles,ACTOR_RADIUS))?
          'geometrically-eligible':'blocked-segment';
    }
    return {reason,nearRoad,livingGap:Number.isFinite(livingGap)?livingGap:null};
  }
  function finishQuiet(){
    if(!quietEvidence)return;
    quietStretches.push(quietEvidence);
    quietEvidence=null;
  }
  const stages:{label:string;seconds:number;distance:number;result:string}[]=[];
  const dungeonResults:{id:string;gold:number;xpBefore:number;xpAfter:number;levelBefore:number;level:number;claims:string[];loot:number}[]=[];
  const seenGroups=new Set<string>(),seenEnemies=new Set<string>(),recent=new Map<string,number>();
  let ticks=0,stage='launch',travel=0,quietTravel=0,quietSeconds=0,quietRun=0,quietRunDistance=0,
    longestQuiet=0,longestQuietDistance=0,maxGroups5s=0,maxEnemies5s=0,maxWindupGroups=0,
    firstHostileSeconds:number|null=null,firstHostileDistance:number|null=null,lowestHealth=1,
    deaths=0,loot=0,pickups=0,damage=0,firstAccepted:number|null=null;
  type DamageCue={seconds:number;sourceId:string;damage:number;type:string;groupId:string|null};
  const recentDamage:DamageCue[]=[];
  const deathEvidence:{stage:string;seconds:number;player:Point;healthBefore:number;maxHealth:number;
    healingCharges:number;healingCooldown:number;recentDamage:DamageCue[]}[]=[];
  const skillCasts=new Map<string,number>();
  let peakSummons=0,summonDamageHits=0,summonDamage=0;
  let previous=game.snapshot(false);
  const read=()=>game.snapshot(false);
  const story=(id:string)=>game.character().questLedger?.quests.find(q=>q.questId===id);
  const warden=world.campResidents!.find(r=>r.id==='warden_vesna')!;
  const site=(id:string)=>world.features.find(f=>f.id==='act1.'+id)!.position;
  function tick(){
    if(mode==='route'&&ticks>=QUARTERS)throw new TimeBudget('20 simulated minutes reached');
    // Keep the same 60 Hz simulation inputs as the established WG8 campaign.
    for(let i=0;i<15;i++)game.advance(1000/60);
    ticks++;
    const now=read(),events=game.drainEvents(),time=ticks/4;
    while(recentDamage.length&&time-recentDamage[0]!.seconds>10)recentDamage.shift();
    peakSummons=Math.max(peakSummons,now.summons?.length??0);
    for(const e of events){
      if(e.type==='cast')skillCasts.set(e.skillId,(skillCasts.get(e.skillId)??0)+1);
      if(e.type==='damageResolved'&&e.sourceId.startsWith('summon.hero.')&&
        e.targetId!==now.player.id&&e.damage>0){summonDamageHits++;summonDamage+=e.damage;}
      if(e.type==='playerDeath')deaths++;
      if(e.type==='loot')loot++;
      if(e.type==='pickup')pickups++;
      if(e.type==='damageResolved'&&e.targetId===now.player.id){
        damage+=e.damage;
        if(e.damage>0)recentDamage.push({seconds:time,sourceId:e.sourceId,damage:e.damage,
          type:e.damageType,groupId:now.zone==='wilderness'?owners.get(e.sourceId)??null:null});
      }
      // Hostile cues, not all active/resident enemies. Scope group metrics to wilderness.
      const id=e.type==='enemyWindup'||e.type==='enemyAttack'?e.enemyId:
        e.type==='projectileLaunch'?e.sourceId:
        e.type==='damageResolved'&&e.targetId===now.player.id?e.sourceId:null;
      if(now.zone==='wilderness'&&id&&owners.has(id)){
        recent.set(id,time);
        seenEnemies.add(id);seenGroups.add(owners.get(id)!);
        if(firstHostileSeconds===null){
          firstHostileSeconds=time;
          const actor=now.enemies.find(u=>u.actor.id===id)?.actor;
          if(actor)firstHostileDistance=distance(actor,now.player);
        }
      }
    }
    if(events.some(e=>e.type==='playerDeath'))deathEvidence.push({stage,seconds:time,player:point(now.player),
      healthBefore:previous.player.health,maxHealth:now.player.maxHealth,
      healingCharges:now.potions?.charges.healing??0,healingCooldown:now.paladinCooldowns?.healingLight??0,
      recentDamage:[...recentDamage]});
    for(const [id,t] of recent)if(time-t>=5||now.zone!=='wilderness')recent.delete(id);
    const windup=now.zone==='wilderness'?now.enemies.filter(u=>u.actor.alive&&u.intent&&owners.has(u.actor.id)):[];
    const groups=new Set([...recent.keys()].map(id=>owners.get(id)!));
    for(const u of windup)groups.add(owners.get(u.actor.id)!);
    maxGroups5s=Math.max(maxGroups5s,groups.size);
    maxEnemies5s=Math.max(maxEnemies5s,new Set([...recent.keys(),...windup.map(u=>u.actor.id)]).size);
    maxWindupGroups=Math.max(maxWindupGroups,new Set(windup.map(u=>owners.get(u.actor.id)!)).size);
    if(now.zone==='wilderness'&&previous.zone==='wilderness'){
      const d=distance(now.player,previous.player);
      travel+=d;
      if(d>.1&&groups.size===0){
        quietTravel+=d;quietSeconds+=.25;quietRun+=.25;quietRunDistance+=d;
        longestQuiet=Math.max(longestQuiet,quietRun);
        longestQuietDistance=Math.max(longestQuietDistance,quietRunDistance);
        const sample=classifyQuiet(now);
        quietTotals[sample.reason]+=.25;
        if(sample.nearRoad)quietNearRoad+=.25;
        quietEvidence??={startSeconds:time-.25,endSeconds:time,startStage:stage,endStage:stage,
          from:point(previous.player),to:point(now.player),seconds:0,distance:0,nearRoadSeconds:0,
          maxLivingLeashGap:null,reasons:emptyReasons()};
        quietEvidence.endSeconds=time;quietEvidence.endStage=stage;quietEvidence.to=point(now.player);
        quietEvidence.seconds+=.25;quietEvidence.distance+=d;quietEvidence.reasons[sample.reason]+=.25;
        if(sample.nearRoad)quietEvidence.nearRoadSeconds+=.25;
        if(sample.livingGap!==null)quietEvidence.maxLivingLeashGap=Math.max(quietEvidence.maxLivingLeashGap??0,sample.livingGap);
      }else{finishQuiet();quietRun=0;quietRunDistance=0;}
    }else{finishQuiet();quietRun=0;quietRunDistance=0;}
    lowestHealth=Math.min(lowestHealth,now.player.health/now.player.maxHealth);
    previous=now;
    return now;
  }
  function until(label:string,done:(s:GameSnapshot)=>boolean,update?:(s:GameSnapshot)=>void,limit=120){
    stage=label;
    const start=ticks,dist=travel;
    let result='failed';
    try{
      for(let q=0;q<limit*4;q++){
        const s=read();
        expect(s.player.alive,label).toBe(true);
        if(done(s)){result='done';return;}
        update?.(s);
        tick();
      }
      const s=read();
      expect(s.player.alive,label).toBe(true);
      if(done(s)){result='done';return;}
      throw Error(label+' stalled at '+s.player.x+', '+s.player.y);
    }catch(error){if(error instanceof TimeBudget)result='budget';throw error;}
    finally{stages.push({label,seconds:(ticks-start)/4,distance:Math.round(travel-dist),result});}
  }
  function defend(s:GameSnapshot){
    const hp=s.player.health/s.player.maxHealth;
    if(hp<.7&&(s.potions?.charges.healing??0)>0)game.command({type:'usePotion'});
    if(classId==='MAGE'&&hp<.8&&s.shield===0&&s.resource>=28&&!(s.mageCooldowns?.arcaneBarrier??0)){
      game.command({type:'mageAbility',id:'arcaneBarrier'});return true;
    }
    if(classId!=='PALADIN'||hp>=.8||(s.paladinCooldowns?.healingLight??0)>0)return false;
    game.command({type:'paladinAbility',id:'healingLight'});return true;
  }
  // A fixed normal-command policy for each class, identical in both
  // variants. It is not a full build, gear or skill-tree optimization.
  function combat(s:GameSnapshot,u:EnemyUnit){
    const targetId=u.actor.id,range=distance(s.player,u.actor);
    if(classId==='WARRIOR'){
      if(s.warriorAction&&s.warriorAction.id!=='basicAttack')return;
      if(range<=90&&s.resource>=15&&!(s.warriorCooldowns?.cleave??0)){
        game.command({type:'warriorAbility',id:'cleave',targetId});return;
      }
    }else if(classId==='MAGE'){
      if(s.classAction&&s.classAction.kind!=='basic')return;
      if(range<=310&&s.resource>=30&&!(s.mageCooldowns?.chainLightning??0)){
        game.command({type:'mageAbility',id:'chainLightning',targetId});return;
      }
    }else if(classId==='ROGUE'){
      if(s.classAction&&s.classAction.kind!=='basic')return;
      if(range<=145&&s.resource>=32&&!(s.rogueCooldowns?.fanOfKnives??0)&&
        s.enemies.filter(e=>e.actor.alive&&distance(e.actor,s.player)<=145).length>=2){
        game.command({type:'rogueAbility',id:'fanOfKnives'});
        if((game.snapshot(false).rogueCooldowns?.fanOfKnives??0)>0)return;
      }else if(range<=94&&s.resource>=24&&!(s.rogueCooldowns?.backstab??0)){
        game.command({type:'rogueAbility',id:'backstab',targetId});
        if((game.snapshot(false).rogueCooldowns?.backstab??0)>0)return;
      }
    }else if(classId==='NECROMANCER'){
      if(s.classAction&&s.classAction.kind!=='basic')return;
      if(range<=255&&s.player.health/s.player.maxHealth<.85&&s.resource>=19&&
        !(s.necroCooldowns?.bloodDrain??0)){
        game.command({type:'necroAbility',id:'bloodDrain',targetId});
        if((game.snapshot(false).necroCooldowns?.bloodDrain??0)>0)return;
      }else if(range<=280&&s.resource>=56&&!(s.necroCooldowns?.summonGolem??0)&&
        !(s.summons??[]).some(a=>a.kind==='golem')){
        game.command({type:'necroAbility',id:'summonGolem'});
        if((game.snapshot(false).necroCooldowns?.summonGolem??0)>0)return;
      }else if(range<=300&&s.resource>=25&&!(s.cooldowns.rmb??0)){
        game.command({type:'cast',slot:'rmb',targetId});
        if((game.snapshot(false).cooldowns.rmb??0)>0)return;
      }
    }else if(classId==='WARLOCK'){
      if(s.classAction&&s.classAction.kind!=='basic')return;
      if(range<=275&&s.player.health/s.player.maxHealth<.85&&s.resource>=15&&!(s.cooldowns.rmb??0)){
        game.command({type:'cast',slot:'rmb',targetId});
        if((game.snapshot(false).cooldowns.rmb??0)>0)return;
      }else if(range<=275&&s.resource>=43&&!(s.warlockCooldowns?.demonSummoning??0)&&
        !(s.summons??[]).some(a=>a.kind==='demon')){
        game.command({type:'warlockAbility',id:'demonSummoning'});
        if((game.snapshot(false).warlockCooldowns?.demonSummoning??0)>0)return;
      }else if(range<=305&&s.resource>=14&&!(s.warlockCooldowns?.shadowBolt??0)){
        game.command({type:'warlockAbility',id:'shadowBolt',targetId});
        if((game.snapshot(false).warlockCooldowns?.shadowBolt??0)>0)return;
      }
    }
    // A rejected special cast (e.g. line of sight) must not prevent
    // normal navigation/attack from making progress.
    game.command({type:'attack',targetId});
  }
  function walk(label:string,to:Readonly<Point>){
    let target:string|null=null,issued=false;
    until(label,s=>distance(s.player,to)<20,s=>{
      // Respond only to nearby living enemies with an observed windup or recent
      // attack, not the full unseen manifest roster.
      const current=s.enemies.find(u=>u.actor.id===target&&u.actor.alive&&distance(u.actor,s.player)<=350);
      const threat=current??s.enemies.filter(u=>u.actor.alive&&distance(u.actor,s.player)<=300&&
        (u.intent!==null||recent.has(u.actor.id))).sort((a,b)=>distance(a.actor,s.player)-distance(b.actor,s.player)||
          a.actor.id.localeCompare(b.actor.id))[0];
      if(classId!=='PALADIN'&&((s.warriorAction&&s.warriorAction.id!=='basicAttack')||
        (s.classAction&&s.classAction.kind!=='basic'))){issued=false;return;}
      if(defend(s)){issued=false;return;}
      if(threat){
        target=threat.actor.id;issued=false;
        combat(s,threat);return;
      }
      target=null;
      if(!issued||s.status==='ready'){game.command({type:'move',destination:{...to}});issued=true;}
    },180);
  }
  function fight(id:string){
    expect(read().enemies.some(u=>u.actor.id===id),id).toBe(true);
    until('fight '+id,s=>s.enemies.some(u=>u.actor.id===id&&!u.actor.alive),s=>{
      if(classId!=='PALADIN'&&((s.warriorAction&&s.warriorAction.id!=='basicAttack')||
        (s.classAction&&s.classAction.kind!=='basic')))return;
      if(!defend(s)){const u=s.enemies.find(u=>u.actor.id===id&&u.actor.alive);if(u)combat(s,u);}
    });
  }
  function collectOne(){
    const s=read(),item=s.groundLoot.filter(l=>distance(l,s.player)<150)
      .sort((a,b)=>distance(a,s.player)-distance(b,s.player))[0];
    if(!item||!s.inventory.some(v=>v===null))return;
    game.command({type:'pickup',id:item.id});
    until('pickup '+item.id,s=>!s.groundLoot.some(l=>l.id===item.id),s=>{defend(s);},15);
  }
  function talk(){
    game.command({type:'interactNpc',npcId:'warden_vesna'});
    until('approach Vesna',s=>distance(s.player,warden.position)<=warden.interactionRange,undefined,180);
  }
  function starter(){
    talk();game.command({type:'questAccept'});
    expect(story('ashes_at_gate')?.status).toBe('active');firstAccepted=ticks/4;
    walk('starter pack',region.population.starter.anchor);
    for(const m of region.population.starter.members)fight(m.id);
    collectOne();talk();game.command({type:'questTurnIn'});
    expect(story('trail_of_black_ash')?.status).toBe('active');
  }
  function campaign(){
    starter();
    walk('corruption site',site('corruption_site'));
    expect(story('blighted_pack')?.status).toBe('active');
    walk('blighted pack',region.population.hunt.anchor);
    for(const m of region.population.hunt.members)fight(m.id);
    expect(story('forgotten_graves')?.status).toBe('active');
    walk('graveyard',site('abandoned_graveyard'));
    expect(story('morrow_gravebound')?.status).toBe('active');
    walk('Morrow arena',region.population.morrow.spawn);fight('morrow_gravebound');
    walk('crypt evidence',site('evidence_lead'));game.command({type:'inspectStoryEvidence'});
    expect(story('crypt_descent')?.status).toBe('active');
    const crypt=world.dungeonEntrances!.find(e=>e.id==='crypt')!;
    walk('crypt entrance',crypt.position);game.command({type:'usePortal'});
    until('enter crypt',s=>s.zone==='crypt');
    const roster=read().enemies;
    expect(roster).toHaveLength(6);
    for(const u of roster)fight(u.actor.id);
    expect(story('crypt_lord_fallen')?.status).toBe('completed');
    game.command({type:'usePortal'});until('return from crypt',s=>s.zone==='wilderness',undefined,180);
    expect(read().player).toMatchObject(crypt.returnPosition);
    talk();until('report ready',()=>story('vesnas_report')?.status==='ready');
    game.command({type:'questTurnIn',questId:'vesnas_report'});
    expect(story('vesnas_report')).toMatchObject({status:'completed',rewardClaimed:true});
  }
  function enter(id:'mine'|'cave'){
    const entry=world.dungeonEntrances!.find(e=>e.id===id)!;
    expect(entry,id).toBeDefined();
    walk('approach '+id,entry.position);game.command({type:'usePortal',dungeonId:id});
    until('enter '+id,s=>s.zone==='crypt'&&s.dungeonId===id);
    return entry;
  }
  function clear(id:'mine'|'cave',replay=false){
    const initial=read(),claimsBefore=new Set(initial.optionalDungeonRewardIds??[]),beforeLoot=loot;
    expect(initial.enemies).toHaveLength(6);
    for(const u of initial.enemies)fight(u.actor.id);
    until('clear '+id,s=>s.dungeonCleared);
    const chest=read().cryptInteractables?.find(p=>p.capability==='lootContainer');
    if(!replay){
      expect(chest,id+' treasure').toBeDefined();
      game.command({type:'interactCrypt',id:chest!.id});
      until('treasure '+id,s=>(s.optionalDungeonRewardIds??[]).some(k=>k===id+':treasure'));
      collectOne();
    }else expect(chest).toBeUndefined();
    const after=read(),claims=(after.optionalDungeonRewardIds??[]).filter(k=>k.startsWith(id+':'));
    for(const slot of ['skeleton-1','wolf-2','wraith-3','crypt_lord-4','skeleton-5','wraith-6','clear','treasure'])
      expect(claims).toContain(id+':'+slot);
    expect(new Set(claims).size).toBe(claims.length);
    if(replay){
      expect(after.gold).toBe(initial.gold);expect(after.xp).toBe(initial.xp);expect(after.level).toBe(initial.level);
      expect(after.kills).toBe(initial.kills);expect(loot).toBe(beforeLoot);
      expect([...claimsBefore].filter(k=>k.startsWith(id+':')).every(k=>claims.includes(k))).toBe(true);
      // A trap not encountered on the original visit can legitimately be used now.
      expect(claims.filter(k=>!k.endsWith(':trap')).every(k=>claimsBefore.has(k))).toBe(true);
    }else{
      expect(after.gold).toBeGreaterThan(initial.gold);expect(loot).toBeGreaterThan(beforeLoot);
    }
    dungeonResults.push({id:replay?id+' replay':id,gold:after.gold-initial.gold,xpBefore:initial.xp,xpAfter:after.xp,levelBefore:initial.level,
      level:after.level,claims,loot:loot-beforeLoot});
  }
  function leave(id:'mine'|'cave',returnPosition:Readonly<Point>){
    game.command({type:'usePortal'});until('leave '+id,s=>s.zone==='wilderness',undefined,180);
    expect(read().player).toMatchObject(returnPosition);
    expect(read().worldSeed).toBe(seed);
  }
  function dungeons(){
    starter();
    for(const id of ['mine','cave'] as const){
      const entry=enter(id);const beforeStory=read().questLedger;
      clear(id);
      expect(read().questLedger).toEqual(beforeStory);
      leave(id,entry.returnPosition);
      // Re-entry in the same live instance must retain the six canonical deaths.
      enter(id);expect(read().dungeonCleared).toBe(true);
      expect(read().enemies.every(u=>!u.actor.alive)).toBe(true);
      leave(id,entry.returnPosition);
    }
    const progress=JSON.parse(JSON.stringify(game.character())) as ReturnType<GameSimulation['character']>;
    const facts=game.worldProgress()!;
    const record=readWorldRecord(JSON.parse(JSON.stringify(createWorldRecord(facts,characterId))),characterId);
    expect(record).not.toBeNull();
    // Explicit same-seed world-record restoration, distinct from a normal
    // fresh application launch (which intentionally chooses a new world seed).
    const loaded=new GameSimulation(seed,()=>world);
    expect(loaded.restoreCharacter(progress,seed)).toBe(true);
    expect(loaded.startFinitePopulation('wg8-pacing-reload')).toBe(true);
    expect(loaded.restoreWorldProgress(record!)).toBe(true);
    expect(loaded.character()).toEqual(progress);
    expect(loaded.worldProgress()?.optionalDungeonRewardIds).toEqual(facts.optionalDungeonRewardIds);
    finishQuiet();quietRun=0;quietRunDistance=0;
    game=loaded;previous=read();recent.clear();recentDamage.splice(0);
    for(const id of ['mine','cave'] as const){
      const entry=enter(id);
      clear(id,true);leave(id,entry.returnPosition);
    }
  }
  function summary(result:string){
    finishQuiet();
    const s=read();
    // Reasons are geometric evidence, not proof of AI failure. The near-road
    // distance is an 80-unit centerline diagnostic, not a balance threshold.
    expect(Object.values(quietTotals).reduce((a,b)=>a+b,0)).toBeCloseTo(quietSeconds);
    console.log('WG8_QUIET_ROUTE '+JSON.stringify({seed,mode,variant,quietSeconds,quietNearRoad,quietTotals,
      longest:quietStretches.sort((a,b)=>b.seconds-a.seconds||a.startSeconds-b.startSeconds).slice(0,5)
        .map(q=>({...q,distance:Math.round(q.distance),
          maxLivingLeashGap:q.maxLivingLeashGap===null?null:Math.round(q.maxLivingLeashGap)}))}));
    console.log('WG8_PLAYABILITY '+JSON.stringify({seed,mode,variant,classId,result,stage,simSeconds:ticks/4,
      firstAccepted,firstHostileSeconds,firstHostileDistance,terrainSeed:region.sites.terrainSeed,
      attempts:region.sites.attempts.length,selectedAttempt:region.sites.selectedAttempt+1,roster:region.population.manifest.groups.reduce((n,g)=>n+g.members.length,0),
      distance:Math.round(travel),quietTravel:Math.round(quietTravel),quietSeconds,
      longestQuiet,longestQuietDistance:Math.round(longestQuietDistance),maxGroups5s,maxEnemies5s,maxWindupGroups,
      groupsSeen:seenGroups.size,enemiesSeen:seenEnemies.size,lowestHealth,deaths,damage,loot,pickups,
      level:s.level,kills:s.kills,gold:s.gold,quests:s.questLedger?.quests.map(q=>({id:q.questId,status:q.status})),
      dungeonResults,deathEvidence,skillCasts:Object.fromEntries([...skillCasts].sort(([a],[b])=>a.localeCompare(b))),
      peakSummons,summonDamageHits,summonDamage,stages}));
    if(result==='route-complete'&&(classId==='NECROMANCER'||classId==='WARLOCK')){
      expect(peakSummons,'live owned ally never appeared').toBeGreaterThan(0);
      expect(summonDamageHits,'live owned ally never landed damage').toBeGreaterThan(0);
    }
  }
  return {campaign,dungeons,summary};
}
it.runIf(mode==='route'||mode==='dungeons')('records the actual installed WG8 player-command route and dungeon rewards',()=>{
  const h=harness(seed,mode!);
  let result='failed';
  try{
    if(mode==='route')h.campaign();else h.dungeons();
    result='route-complete';
  }catch(error){
    if(mode==='route'&&error instanceof TimeBudget)result='20-minute-budget';
    // Release acceptance requires a finished campaign, not only a time-budget report.
    throw error;
  }finally{h.summary(result);}
},900_000);
