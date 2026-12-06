// MIT — WG8 real owned summons must survive the full finite world roster.
import {beforeAll,describe,expect,it} from 'vitest';
import {GameSimulation} from '../../src/game/core/GameSimulation';
import {buildWg8Wilderness} from '../../src/game/world/wg8Wilderness';
import {createOwnedSummon,stepOwnedSummons,SUMMON_OWNER_ENGAGE_RADIUS} from '../../src/game/summons/summonOwnership';
import {createZoneNavigation,type Obstacle} from '../../src/game/world/navigation';

const seed=2246822507;
let world:ReturnType<typeof buildWg8Wilderness>;
beforeAll(()=>{world=buildWg8Wilderness(seed);},30000);
const distance=(a:{x:number;y:number},b:{x:number;y:number})=>Math.hypot(a.x-b.x,a.y-b.y);
function advance(game:GameSimulation,frames:number){
  for(let i=0;i<frames;i++)game.advance(1000/60);
}

describe('WG8 local summon targeting and installed runtime',()=>{
  for(const entry of [{classId:'NECROMANCER',kind:'golem'},{classId:'WARLOCK',kind:'demon'}] as const){
    it('keeps '+entry.kind+' alive with over 256 canonical enemies, fights locally and restores its state',()=>{
      const game=new GameSimulation(seed,()=>world);
      game.command({type:'createCharacter',seed,classId:entry.classId,characterId:'char-'+'c'.repeat(32)});
      expect(game.startFinitePopulation('wg8-summon-regression')).toBe(true);
      const initial=game.snapshot(false);
      expect(initial.enemies.length).toBeGreaterThan(256);
      if(entry.classId==='NECROMANCER')game.command({type:'necroAbility',id:'summonGolem'});
      else game.command({type:'warlockAbility',id:'demonSummoning'});
      advance(game,60);
      const spawned=game.snapshot();
      expect(spawned.summons).toHaveLength(1);
      expect(spawned.summons![0]).toMatchObject({kind:entry.kind,ownerId:'hero',zone:'wilderness'});
      expect(game.restore(structuredClone(spawned))).toBe(true);
      expect(game.snapshot(false).summons).toEqual(spawned.summons);
      const allyId=spawned.summons![0]!.id;
      const anchor=world.regionManifest!.population.starter.anchor;
      game.drainEvents();
      game.command({type:'move',destination:{...anchor}});
      let landed=false;
      for(let quarter=0;quarter<60;quarter++){
        advance(game,15);
        const s=game.snapshot(false);
        expect(s.player.alive).toBe(true);
        expect(s.summons?.some(a=>a.id===allyId)).toBe(true);
        for(const e of game.drainEvents()){
          if(e.type==='damageResolved'&&e.sourceId===allyId&&e.damage>0){
            const target=s.enemies.find(u=>u.actor.id===e.targetId);
            expect(target).toBeDefined();
            // The snapshot is up to one quarter second after the attack.
            expect(distance(s.player,target!.actor)).toBeLessThan(SUMMON_OWNER_ENGAGE_RADIUS+100);
            landed=true;
          }
        }
        if(landed)break;
      }
      expect(landed,'summon must land a real hit, not merely complete a cast').toBe(true);
    },60000);
  }
  it('validates a larger region wall list without relaxing ID and bounds checks',()=>{
    const bounds={width:8580,height:5460};
    const walls:Obstacle[]=Array.from({length:601},(_,i)=>({
      id:'wall-'+i,x:3000+i%40*40,y:3000+Math.floor(i/40)*40,width:20,height:20
    }));
    const navigation=createZoneNavigation(bounds,walls);
    const origin={x:1000,y:1000},request={
      ownerId:'hero',kind:'golem' as const,zone:'wilderness' as const,sequence:1,
      origin,level:1,spellPower:1,obstacles:walls
    };
    const summon=createOwnedSummon(request,navigation);
    expect(summon).not.toBeNull();
    const context={dt:1/60,ownerId:'hero',ownerPosition:origin,ownerAlive:true,
      zone:'wilderness' as const,enemies:[],obstacles:walls};
    expect(stepOwnedSummons([summon!],context,navigation)?.summons).toHaveLength(1);
    expect(createOwnedSummon({...request,obstacles:[...walls,walls[0]!]},navigation)).toBeNull();
    expect(stepOwnedSummons([summon!],{...context,obstacles:[...walls,
      {id:'outside',x:8580,y:1,width:20,height:20}]},navigation)).toBeNull();
  });
});
