// MIT — #208 WG5g: bind existing quest contracts and residents to resolved region geometry.
import {describe,expect,it} from 'vitest';
import {buildActIRegionSiteCandidate} from '../../src/game/world/actIRegionSites';
import {planActIRegionDungeonLinks} from '../../src/game/world/regionDungeonLinks';
import {planRegionStoryServices} from '../../src/game/world/regionStoryServices';
import {ACT_I_EVENT_CONTRACTS} from '../../src/game/quests/actIQuestChain';
import {VILLAGE_QUESTS} from '../../src/game/quests/villageQuests';
import {getTownManifest} from '../../src/game/world/townManifest';
import {MANDATORY_FEATURE_IDS,FEATURE_EVENT_KINDS} from '../../src/game/world/wildernessFeatures';
import {waypointDefinition} from '../../src/game/world/waypointTravel';
import {NPC_POSITIONS} from '../../src/game/world/npcs';
import {ACTOR_RADIUS,createZoneNavigation} from '../../src/game/world/navigation';

const opts={cellSize:20 as const,bedCellSize:20 as const,settlementMode:'native-pads' as const};
function fixture(seed=2246822507){
  const c=buildActIRegionSiteCandidate(seed,opts);
  if(c.status!=='accepted')throw Error('Required reference region rejected');
  const links=planActIRegionDungeonLinks(c);
  if(links.status!=='planned')throw Error('Reference links rejected');
  return {c,links};
}
describe('#208 WG5g region story and service candidates',()=>{
  it('preserves canonical story feature and quest metadata while resolving actual targets',()=>{
    const {c,links}=fixture(),before=JSON.stringify({c,links}),p=planRegionStoryServices(c,links);
    if(p.status!=='planned')throw Error('Story/services rejected: '+p.reason+' '+p.objectId);
    expect(p.worldSeed).toBe(c.worldSeed);expect(p.terrainSeed).toBe(c.terrainSeed);
    expect(p.features.map(f=>f.id)).toEqual([...MANDATORY_FEATURE_IDS]);
    for(const f of p.features){
      expect(f.position).toEqual(c.sitePlan.sites.find(s=>s.id===f.id)!.point);
      const id=MANDATORY_FEATURE_IDS.find(id=>id===f.id);
      if(!id)throw Error('Non-mandatory feature in story plan: '+f.id);
      expect(f.eventKind).toBe(FEATURE_EVENT_KINDS[id]);expect(f.mandatory).toBe(true);
    }
    expect(p.story.map(b=>b.contract)).toEqual(ACT_I_EVENT_CONTRACTS);
    const crypt=links.links.find(l=>l.entrance.id==='crypt')!;
    const mapping=['act1.corruption_site','act1.tainted_beasts','act1.abandoned_graveyard','act1.grave_warden','act1.evidence_lead','act1.crypt_entrance'];
    for(let i=0;i<mapping.length;i++){
      const b=p.story[i]!;
      expect(b.area).toBe('wilderness');expect(b.targetId).toBe(mapping[i]);
      expect(b.position).toEqual(c.sitePlan.sites.find(s=>s.id===mapping[i])!.point);
    }
    expect(p.story[6]).toMatchObject({area:'crypt',targetId:'crypt_lord',position:crypt.interior.bossSpawn,exteriorEntry:crypt.entrance.position});
    expect(p.story[7]).toMatchObject({area:'wilderness',targetId:'warden_vesna',position:p.residents.find(n=>n.id==='warden_vesna')!.position});
    expect(p.villageQuests.map(q=>({id:q.questId,giverId:q.giverId,targetId:q.targetId,eventId:q.eventId}))).toEqual(VILLAGE_QUESTS.map(q=>({id:q.id,giverId:q.giverId,targetId:q.targetId,eventId:q.eventId})));
    for(const q of p.villageQuests){
      expect(q.giver).toEqual(p.residents.find(n=>n.id===q.giverId)!.position);
      expect(q.target).toEqual(p.residents.find(n=>n.id===q.targetId)!.position);
    }
    expect(JSON.stringify({c,links})).toBe(before);
  },30000);
  it('places all canonical camp and village entries with local exact interaction witnesses',()=>{
    const {c,links}=fixture(),p=planRegionStoryServices(c,links);
    if(p.status!=='planned')throw Error('Story/services rejected: '+p.reason+' '+p.objectId);
    const town=getTownManifest(),walls=[...c.terrain.surface.barriers,...c.sitePlan.sites.flatMap(s=>s.settlementPads?.buildings.map(b=>b.obstacle)??[])],
      nav=createZoneNavigation(c.bounds,walls);
    expect(p.residents).toHaveLength(14);
    expect(p.residents.filter(n=>n.settlementId==='camp').map(({id,role,capability,interactionRange,collisionRadius,nameKey,descriptionKey})=>
      ({id,role,capability,interactionRange,collisionRadius,nameKey,descriptionKey}))).toEqual(town.map(({position,...entry})=>entry));
    expect(p.residents.filter(n=>n.settlementId!=='camp').map(n=>n.id)).toEqual(['north-village-healer','north-village-civilian','east-village-blacksmith','east-village-quest']);
    expect(p.residents.filter(n=>n.settlementId!=='camp').every(n=>n.capability==='planned')).toBe(true);
    for(const n of p.residents){
      const f=c.sitePlan.sites.find(s=>s.id===n.settlementId)!.footprint;
      for(const q of [n.position,n.approach]){
        expect(q.x-ACTOR_RADIUS).toBeGreaterThanOrEqual(f.x);expect(q.x+ACTOR_RADIUS).toBeLessThanOrEqual(f.x+f.width);
        expect(q.y-ACTOR_RADIUS).toBeGreaterThanOrEqual(f.y);expect(q.y+ACTOR_RADIUS).toBeLessThanOrEqual(f.y+f.height);
        expect(nav.canOccupy(q,ACTOR_RADIUS)).toBe(true);
      }
      expect(Math.hypot(n.approach.x-n.position.x,n.approach.y-n.position.y)).toBeLessThanOrEqual(n.interactionRange);
      expect(nav.hasLineOfSight(n.approach,n.position)).toBe(true);
      expect(nav.findMovementPath(c.sitePlan.sites.find(s=>s.id==='camp')!.point,n.approach,ACTOR_RADIUS).length).toBeGreaterThan(0);
      for(const other of p.residents.filter(x=>x.id!==n.id))
        expect(Math.hypot(n.position.x-other.position.x,n.position.y-other.position.y)).toBeGreaterThanOrEqual(n.collisionRadius+other.collisionRadius+18);
    }
    expect(p.campWaypoint).toEqual({...waypointDefinition('town.waypoint'),position:p.residents.find(n=>n.id==='waypoint_camp')!.position});
    expect(p.residents.find(n=>n.id==='warden_vesna')!.position).not.toEqual(NPC_POSITIONS.warden_vesna);
    expect(planRegionStoryServices(c,links)).toEqual(p);
    expect(planRegionStoryServices({...c,sitePlan:{...c.sitePlan,sites:[...c.sitePlan.sites].reverse()}},links)).toEqual(p);
  },30000);
  it('rejects detached sites, stale link ownership and blocked mandatory targets without partial manifests',()=>{
    const {c,links}=fixture();
    for(const p of [
      planRegionStoryServices(buildActIRegionSiteCandidate(397355436,opts),links),
      planRegionStoryServices(c,{...links,worldSeed:43}),
      planRegionStoryServices({...c,sitePlan:{...c.sitePlan,sites:c.sitePlan.sites.filter(s=>s.id!=='act1.evidence_lead')}},links),
      planRegionStoryServices({...c,sitePlan:{...c.sitePlan,sites:c.sitePlan.sites.map(s=>s.id==='act1.grave_warden'?{...s,point:{x:s.point.x+1,y:s.point.y}}:s)}},links)
    ]){
      expect(p.status).toBe('rejected');expect('residents' in p).toBe(false);expect('story' in p).toBe(false);
    }
    const a=c.sitePlan.sites.find(s=>s.id==='act1.evidence_lead')!;
    const surface={...c.terrain.surface,barriers:[...c.terrain.surface.barriers,{id:'fixture/evidence-wall',x:a.point.x-20,y:a.point.y-20,width:40,height:40}]};
    expect(planRegionStoryServices({...c,terrain:{...c.terrain,surface},biomes:{...c.biomes,surface}},links)).toMatchObject({status:'rejected',reason:'feature-access',objectId:a.id});
  },30000);
});
