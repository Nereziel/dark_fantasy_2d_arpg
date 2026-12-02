// Temporary diagnostic; never integrated into production.
import {it,expect} from 'vitest';
import {buildActIRegionSiteCandidate,ACT_I_SECONDARY_TRAIL_SITE_IDS} from '../../src/game/world/actIRegionSites';
import {planRegionTradeRoads} from '../../src/game/world/regionTradeRoads';
import {planRegionContextPois} from '../../src/game/world/regionContextPois';
import {planRegionFieldObjects} from '../../src/game/world/regionFieldObjects';
import {planRegionWorldEvents} from '../../src/game/world/regionWorldEvents';
import {createRegionPopulationSession} from '../../src/game/world/regionPopulationSession';
import {stepRegionPopulationMember} from '../../src/game/world/regionPopulationCombat';
import {FIRST_QUEST_ID} from '../../src/game/quests/firstQuest';
import {HUNT_MEMBER_IDS} from '../../src/game/world/questPopulation';
import {ACTOR_RADIUS,createZoneNavigation} from '../../src/game/world/navigation';
import type {QuestLedger} from '../../src/game/quests/questDialogue';
const near=(p:Readonly<{x:number;y:number}>)=>({player:p,visible:{minX:p.x-30,minY:p.y-30,maxX:p.x+30,maxY:p.y+30}});
const hero=(p:Readonly<{x:number;y:number}>)=>({...p,id:'hero',health:100,maxHealth:100,alive:true});
it('audits real-territory starter tactics and canonical defeat proposals on eight roots',()=>{
  const results:unknown[]=[];
  for(let i=0;i<8;i++){
    const seed=Math.imul(i+1,0x85ebca6b)>>>0,c=buildActIRegionSiteCandidate(seed,{cellSize:20,bedCellSize:20,settlementMode:'native-pads'});
    if(c.status!=='accepted'){results.push({seed,sites:'rejected'});continue;}
    const roads=planRegionTradeRoads(c.biomes,c.sitePlan.sites,{routeQuality:'compact',secondarySiteIds:ACT_I_SECONDARY_TRAIL_SITE_IDS}),
      context=planRegionContextPois(c.biomes,c.sitePlan,roads),field=planRegionFieldObjects(c,roads,context),
      events=planRegionWorldEvents(c,roads,context,field),
      p=createRegionPopulationSession(c,roads,context,field,events,3,'pilot-'+i);
    if(p.status!=='ready'){results.push({seed,sites:'accepted',status:p.status,reason:p.reason});continue;}
    const s=p.session,g=s.plan.starter,h=s.plan.hunt,refs=s.allUnits(),initial=s.snapshot(),
      walls=[...c.terrain.surface.barriers,...c.sitePlan.sites.flatMap(a=>a.settlementPads?.buildings.map(b=>b.obstacle)??[])],
      nav=createZoneNavigation(c.bounds,walls),target=hero(g.anchor),start=performance.now();
    s.refresh(near(g.anchor));
    let impacts=0,leaps=0,returns=0,cancels=0,defeats=0;
    for(const type of ['skeleton','wolf'] as const){
      const m=g.members.find(m=>m.type===type)!,u=refs.find(u=>u.actor.id===m.id)!;
      u.cooldown=0;u.abilityCooldowns={};
      const windup=stepRegionPopulationMember(s,m.id,target,.25);
      expect(windup.status).toBe('windup');
      const from={x:u.actor.x,y:u.actor.y};
      for(let j=0;j<8;j++){
        const next=stepRegionPopulationMember(s,m.id,target,.25);
        if(next.status==='attack-ready'){
          impacts++;expect(next.actorId).toBe(m.id);
          if(next.pattern==='leap'){
            leaps++;expect(nav.movementSegmentClear(from,u.actor,walls,ACTOR_RADIUS)).toBe(true);
            expect(u.actor).toMatchObject(g.anchor);
          }
          break;
        }
      }
      expect(u.intent).toBeNull();
      u.actor.health-=1;const health=u.actor.health;
      for(let j=0;j<20;j++){
        const previous={x:u.actor.x,y:u.actor.y},next=stepRegionPopulationMember(s,m.id,null,.25);
        if(next.status==='movement'&&next.result==='moved'){
          returns++;expect(nav.movementSegmentClear(previous,u.actor,walls,ACTOR_RADIUS)).toBe(true);
        }
      }
      expect(u.actor.health).toBe(health);
      expect(Math.hypot(u.actor.x-m.spawn.x,u.actor.y-m.spawn.y)).toBeLessThanOrEqual(1);
      u.cooldown=0;u.abilityCooldowns={};
      expect(stepRegionPopulationMember(s,m.id,target,.25).status).toBe('windup');
      expect(stepRegionPopulationMember(s,m.id,hero({x:g.anchor.x+g.territoryRadius+50,y:g.anchor.y}),.25).status).toBe('cancelled');cancels++;
      expect(s.applyResolvedDamage(m.id,100000).status).toBe('defeated');defeats++;
      expect(s.applyResolvedDamage(m.id,1).status).toBe('ignored');
    }
    expect(impacts).toBe(2);expect(leaps).toBe(1);
    expect(s.restore(initial)).toBe(false);
    s.refresh(near(h.anchor));
    for(const m of h.members){
      expect(s.applyResolvedDamage(m.id,100000).status).toBe('defeated');defeats++;
      expect(s.applyResolvedDamage(m.id,1).status).toBe('ignored');
    }
    const ledger:QuestLedger={quests:[FIRST_QUEST_ID,'blighted_pack'].map(questId=>({
      questId,status:'active',counters:{},processedEventIds:[],rewardClaimed:false
    }))},credits=s.questCredits(ledger);
    expect(credits.starter).toHaveLength(5);expect(credits.hunt).toEqual(HUNT_MEMBER_IDS.map(m=>'hunt-pilot-'+i+'-'+m));
    const processed:QuestLedger={quests:ledger.quests.map(q=>({...q,processedEventIds:q.questId===FIRST_QUEST_ID?credits.starter:credits.hunt}))};
    expect(s.questCredits(processed)).toEqual({starter:[],hunt:[]});
    const snapshot=s.snapshot();s.refresh(near(g.anchor));expect(s.restore(snapshot)).toBe(true);
    expect(s.questCredits(processed)).toEqual({starter:[],hunt:[]});
    expect(s.snapshot()).toEqual(snapshot);expect(s.allUnits().every((u,j)=>u===refs[j])).toBe(true);
    results.push({seed,sites:'accepted',status:'ready',impacts,leaps,returns,cancels,defeats,
      starterCredits:credits.starter.length,huntCredits:credits.hunt.length,ms:Math.round(performance.now()-start)});
  }
  console.log('WG6F_PILOT '+JSON.stringify(results));
},120000);
