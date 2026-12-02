// Temporary diagnostic; never integrated into production.
import {it,expect} from 'vitest';
import {buildActIRegionSiteCandidate,ACT_I_SECONDARY_TRAIL_SITE_IDS} from '../../src/game/world/actIRegionSites';
import {planRegionTradeRoads} from '../../src/game/world/regionTradeRoads';
import {planRegionContextPois} from '../../src/game/world/regionContextPois';
import {planRegionFieldObjects} from '../../src/game/world/regionFieldObjects';
import {planRegionWorldEvents} from '../../src/game/world/regionWorldEvents';
import {createRegionEncounterSession,type RegionEncounterSnapshot} from '../../src/game/world/regionEncounterSession';
import {worldEventReward} from '../../src/game/world/worldEvents';
const hero=(p:Readonly<{x:number;y:number}>)=>({...p,id:'hero',health:100,maxHealth:100,alive:true});
const near=(p:Readonly<{x:number;y:number}>)=>({player:p,visible:{minX:p.x-30,minY:p.y-30,maxX:p.x+30,maxY:p.y+30}});
const json=(p:RegionEncounterSnapshot)=>JSON.parse(JSON.stringify(p)) as RegionEncounterSnapshot;
it('audits atomic composite JSON restore across eight world roots',()=>{
  const results:unknown[]=[];
  for(let i=0;i<8;i++){
    const seed=Math.imul(i+1,0x85ebca6b)>>>0,c=buildActIRegionSiteCandidate(seed,{cellSize:20,bedCellSize:20,settlementMode:'native-pads'});
    if(c.status!=='accepted'){results.push({seed,sites:'rejected'});continue;}
    const roads=planRegionTradeRoads(c.biomes,c.sitePlan.sites,{routeQuality:'compact',secondarySiteIds:ACT_I_SECONDARY_TRAIL_SITE_IDS}),
      context=planRegionContextPois(c.biomes,c.sitePlan,roads),field=planRegionFieldObjects(c,roads,context),
      events=planRegionWorldEvents(c,roads,context,field),
      create=()=>createRegionEncounterSession(c,roads,context,field,events,3,'snapshot-'+i),
      p=create();
    if(p.status!=='ready'){results.push({seed,sites:'accepted',status:p.status,reason:p.reason});continue;}
    if(events.status!=='planned')throw Error('Detached events');
    const s=p.encounters,g=p.population.plan.starter,m=p.population.plan.morrow,brood=p.population.plan.bosses.find(b=>b.id==='brood_mother'),
      [first,second]=events.events,e=first!.event,f=second!.event,start=performance.now();
    const initial=s.snapshot();
    p.population.refresh(near(g.anchor));
    expect(p.population.applyResolvedDamage(g.members[0]!.id,100000).status).toBe('defeated');
    s.refresh(hero(m.approach),true);
    expect(s.damageBoss(m.id,100000).status).toBe('defeated');
    let summonPoints=0;
    if(brood){
      s.refresh(hero(brood.approach),true);
      expect(s.damageBoss(brood.id,s.bossView(brood.id)!.actor.maxHealth*.7).status).toBe('damaged');
      for(let j=0;j<100;j++){
        const step=s.stepBoss(brood.id,.25);
        if(step.status==='stepped')summonPoints+=step.summonProposals.length;
      }
    }
    s.refresh(hero(e.position),false);
    expect(s.damageEventMember(e.enemySpawns[0]!.id,100000)).toMatchObject({status:'defeated',completed:false});
    expect(s.damageEventMember(e.enemySpawns[1]!.id,7).status).toBe('damaged');
    for(let j=0;j<3;j++)s.stepEventMember(e.enemySpawns[1]!.id,.25);
    const saved=json(s.snapshot()),resumed=create();
    if(resumed.status!=='ready')throw Error('Same candidate not ready');
    const refs=resumed.population.allUnits(),t=resumed.encounters;
    expect(t.restore(saved)).toBe(true);
    expect(t.snapshot()).toEqual(saved);expect(resumed.population.activeUnits()).toEqual([]);
    expect(resumed.population.allUnits().every((u,j)=>u===refs[j])).toBe(true);
    expect(t.completedBossIds()).toEqual([m.id]);expect(t.completedEventIds()).toEqual([]);
    expect(t.damageEventMember(e.enemySpawns[1]!.id,100000)).toMatchObject({status:'ignored',reason:'inactive'});
    expect(t.refresh(hero(f.position),false).activeEventId).toBe(e.id);
    t.refresh(hero(e.position),false);
    const before=t.snapshot(),bad=json(saved),forged=json(saved),badOrdinary=json(saved),lostSummon=json(saved);
    bad.events.find(a=>a.id===e.id)!.status='completed';
    forged.bosses[0]!.actor.x=0;badOrdinary.population.enemies[0]!.actor.x=0;
    let rejected=0;
    const cases:unknown[]=[initial,bad,forged,badOrdinary,{...saved,specialKey:'wrong'},null];
    if(brood&&summonPoints){
      lostSummon.bosses.find(b=>b.actor.id===brood.id)!.summonPoints=[];
      cases.push(lostSummon);
    }
    for(const raw of cases){expect(t.restore(raw)).toBe(false);expect(t.snapshot()).toEqual(before);rejected++;}
    expect(t.damageEventMember(e.enemySpawns[1]!.id,100000)).toMatchObject({status:'defeated',completed:true,reward:worldEventReward(e.kind,3)});
    expect(t.restore(saved)).toBe(false);
    t.refresh(hero(f.position),false);
    for(const m of f.enemySpawns)expect(t.damageEventMember(m.id,100000).status).toBe('defeated');
    const finished=json(t.snapshot());
    expect(t.restore(finished)).toBe(true);expect(t.snapshot()).toEqual(finished);
    expect(t.completedEventIds()).toEqual([e.id,f.id].sort());
    expect(t.refresh(hero(e.position),false).activeEventId).toBeNull();
    expect(t.damageEventMember(e.enemySpawns[1]!.id,1).status).toBe('ignored');
    t.refresh(hero(m.approach),true);expect(t.damageBoss(m.id,100000).status).toBe('ignored');
    expect(resumed.population.allUnits().every((u,j)=>u===refs[j])).toBe(true);
    results.push({seed,sites:'accepted',status:'ready',ordinary:refs.length,bosses:finished.bosses.length,
      events:finished.events.length,summonPoints,rejected:rejected+1,bytes:JSON.stringify(finished).length,
      ms:Math.round(performance.now()-start)});
  }
  console.log('WG6H_PILOT '+JSON.stringify(results));
},120000);
