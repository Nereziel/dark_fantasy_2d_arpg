// Temporary diagnostic; not an integration file.
import {it,expect} from 'vitest';
import {buildActIRegionSiteCandidate,ACT_I_SECONDARY_TRAIL_SITE_IDS} from '../../src/game/world/actIRegionSites';
import {planRegionTradeRoads} from '../../src/game/world/regionTradeRoads';
import {planRegionContextPois} from '../../src/game/world/regionContextPois';
import {planRegionFieldObjects} from '../../src/game/world/regionFieldObjects';
import {planRegionWorldEvents} from '../../src/game/world/regionWorldEvents';
import {createRegionEncounterSession} from '../../src/game/world/regionEncounterSession';
import {getMiniBossDefinition} from '../../src/game/enemies/miniBossRules';
import {worldEventReward} from '../../src/game/world/worldEvents';
import {ACTOR_RADIUS,createZoneNavigation} from '../../src/game/world/navigation';
const hero=(p:Readonly<{x:number;y:number}>)=>({...p,id:'hero',health:100,maxHealth:100,alive:true});
const dist=(a:Readonly<{x:number;y:number}>,b:Readonly<{x:number;y:number}>)=>Math.hypot(a.x-b.x,a.y-b.y);
it('audits all named boss and one-shot event state transitions across eight roots',()=>{
  const results:unknown[]=[];
  for(let i=0;i<8;i++){
    const seed=Math.imul(i+1,0x85ebca6b)>>>0,c=buildActIRegionSiteCandidate(seed,{cellSize:20,bedCellSize:20,settlementMode:'native-pads'});
    if(c.status!=='accepted'){results.push({seed,sites:'rejected'});continue;}
    const roads=planRegionTradeRoads(c.biomes,c.sitePlan.sites,{routeQuality:'compact',secondarySiteIds:ACT_I_SECONDARY_TRAIL_SITE_IDS}),
      context=planRegionContextPois(c.biomes,c.sitePlan,roads),field=planRegionFieldObjects(c,roads,context),
      events=planRegionWorldEvents(c,roads,context,field),
      p=createRegionEncounterSession(c,roads,context,field,events,3,'special-'+i);
    if(p.status!=='ready'){results.push({seed,sites:'accepted',status:p.status,reason:p.reason});continue;}
    if(events.status!=='planned')throw Error('Detached events');
    const s=p.encounters,ordinary=p.population.snapshot(),camp=c.sitePlan.sites.find(a=>a.id==='camp')!.point,
      walls=[...c.terrain.surface.barriers,...c.sitePlan.sites.flatMap(a=>a.settlementPads?.buildings.map(b=>b.obstacle)??[])],
      nav=createZoneNavigation(c.bounds,walls),start=performance.now();
    const bossRows:unknown[]=[],eventRows:unknown[]=[];
    for(const b of [p.population.plan.morrow,...p.population.plan.bosses]){
      const def=getMiniBossDefinition(b.id)!,initial=s.bossView(b.id)!;
      expect(s.refresh(hero(b.approach),b.id!=='morrow_gravebound').activeBossIds.includes(b.id)).toBe(b.id!=='morrow_gravebound');
      s.refresh(hero(b.approach),true);
      expect(s.damageBoss(b.id,initial.actor.maxHealth*.7).status).toBe('damaged');
      const warnings=new Set<string>(),impacts=new Set<string>(),summons=new Set<string>();
      let intro=0,phase=0,charges=0,eligible=0,suppressed=0;
      for(let j=0;j<100;j++){
        const previous=s.bossView(b.id)!.actor,step=s.stepBoss(b.id,.25),current=s.bossView(b.id)!;
        expect(step.status).toBe('stepped');
        if(step.status!=='stepped')continue;
        expect(dist(current.actor,current.arena.center)).toBeLessThanOrEqual(current.arena.radius+1e-8);
        expect(nav.movementSegmentClear(previous,current.actor,walls,ACTOR_RADIUS)).toBe(true);
        suppressed+=step.suppressedActions;eligible+=step.eligibleImpactIds.length;
        for(const a of step.actions){
          if(a.kind==='intro')intro++;
          if(a.kind==='phase')phase++;
          if('point' in a){
            expect(dist(a.point,current.arena.center)).toBeLessThanOrEqual(current.arena.radius+1e-8);
            expect(nav.canOccupy(a.point,ACTOR_RADIUS)).toBe(true);
          }
          if(a.kind==='telegraph')warnings.add(a.abilityId);
          if(a.kind==='impact'){impacts.add(a.abilityId);if(a.effect==='charge')charges++;}
        }
        for(const proposal of step.summonProposals){
          expect(summons.has(proposal.id)).toBe(false);summons.add(proposal.id);
          expect(nav.canOccupy(proposal.point,ACTOR_RADIUS)).toBe(true);
        }
      }
      expect(intro).toBe(1);expect(phase).toBe(1);expect(impacts.size).toBeGreaterThan(0);
      expect([...impacts].every(id=>warnings.has(id)&&def.abilities.some(a=>a.id===id))).toBe(true);
      expect(summons.size).toBeLessThanOrEqual(def.maxSummonRequests);
      s.refresh(hero(camp),true);
      const paused=s.bossView(b.id);
      expect(s.stepBoss(b.id,.25).status).toBe('inactive');expect(s.bossView(b.id)).toEqual(paused);
      s.refresh(hero(b.approach),true);
      expect(s.damageBoss(b.id,100000)).toMatchObject({status:'defeated',reward:{bossId:b.id,occurrenceId:b.id}});
      expect(s.damageBoss(b.id,1).status).toBe('ignored');
      s.refresh(hero(camp),true);s.refresh(hero(b.approach),true);
      expect(s.bossView(b.id)!.actor.alive).toBe(false);
      bossRows.push({id:b.id,radius:initial.arena.radius,warnings:[...warnings],impacts:[...impacts],
        summons:summons.size,charges,eligible,suppressed,far:initial.actor.x>2200||initial.actor.y>1400});
    }
    for(const item of events.events){
      const e=item.event;
      expect(s.refresh(hero(e.position),false).activeEventId).toBe(e.id);
      const ids=e.enemySpawns.map(m=>m.id);let attacks=0,moves=0;
      for(let j=0;j<32;j++)for(const id of ids){
        const before=s.eventView(e.id)!.enemies.find(u=>u.actor.id===id)!.actor,
          step=s.stepEventMember(id,.25),after=s.eventView(e.id)!.enemies.find(u=>u.actor.id===id)!.actor;
        expect(dist(after,e.position)).toBeLessThanOrEqual(102+1e-8);
        expect(nav.movementSegmentClear(before,after,walls,ACTOR_RADIUS)).toBe(true);
        if(step.status==='attack-ready')attacks++;
        if(step.status==='movement'&&step.result==='moved')moves++;
      }
      expect(s.damageEventMember(ids[0]!,100000)).toMatchObject({status:'defeated',completed:false});
      s.refresh(hero(camp),false);const paused=s.eventView(e.id);
      expect(s.damageEventMember(ids[1]!,1).status).toBe('ignored');
      s.refresh(hero(e.position),false);expect(s.eventView(e.id)).toEqual(paused);
      expect(s.damageEventMember(ids[1]!,100000)).toMatchObject({status:'defeated',completed:true,reward:worldEventReward(e.kind,3)});
      expect(s.damageEventMember(ids[1]!,1).status).toBe('ignored');
      expect(s.refresh(hero(e.position),false).activeEventId).toBeNull();
      eventRows.push({id:e.id,kind:e.kind,attacks,moves});
    }
    expect(s.completedBossIds()).toEqual(s.bossIds().sort());
    expect(s.completedEventIds()).toEqual(events.events.map(e=>e.event.id).sort());
    expect(p.population.snapshot()).toEqual(ordinary);
    results.push({seed,sites:'accepted',status:'ready',bosses:bossRows,events:eventRows,ms:Math.round(performance.now()-start)});
  }
  console.log('WG6G_PILOT '+JSON.stringify(results));
},120000);
