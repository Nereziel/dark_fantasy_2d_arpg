// GPL-3.0-only — #207 B2b2. One session owns the immutable roster plan
// and all live ordinary + mandatory hunt actors, independent of activation.
import {planWildernessPopulation,type WildernessPopulation} from './wildernessPopulation';
import {planQuestPopulation,questKillCredits,type QuestPopulation} from './questPopulation';
import {WildernessPopulationSession,type PopulationRoster} from './populationLifecycle';
import type {WildernessRuntimeWorld} from './wildernessRuntime';
import type {QuestLedger} from '../quests/questDialogue';
import type {PopulationSnapshot} from './populationSnapshot';
import type {Obstacle} from './navigation';
import {createPopulationCombatIndex,type PopulationCombatPolicy} from './populationCombat';
import {RegionPopulationSession} from './regionPopulationSession';
import {createPopulationHomeIndex,type PopulationHomeIndex} from '../enemies/enemyHome';

export class ActIWildernessSession {
  readonly ordinary:WildernessPopulation;
  readonly hunt:QuestPopulation;
  readonly manifest:PopulationRoster;
  readonly homeIndex:PopulationHomeIndex;
  readonly population:Pick<WildernessPopulationSession,'allUnits'|'activeUnits'|'refresh'|'snapshot'>;
  readonly regional:RegionPopulationSession|null;
  readonly combatIndex:ReadonlyMap<string,PopulationCombatPolicy>;
  private readonly obstacles:readonly Obstacle[];
  /** Caller supplies a unique instance token, NOT the seed or hero ID.
   * Retain it for same-instance resume; new game gets a new token. */
  constructor(world:WildernessRuntimeWorld,level:number,readonly sessionId:string){
    if(!/^[A-Za-z0-9_-]{1,40}$/.test(sessionId))
      throw new RangeError('Invalid population session identity');
    this.obstacles=world.layout.obstacles.map(o=>({...o}));
    this.regional=null;
    if(world.regionManifest){
      const {population}=world.regionManifest;
      const result=RegionPopulationSession.fromManifest(world.regionManifest,sessionId,level,{livePursuit:true});
      if(result.status!=='ready')throw new RangeError('WG8 population could not be installed: '+result.reason);
      this.regional=result.session;
      this.ordinary={seed:world.layout.seed,groups:population.ordinaryGroups.map(group=>({
        ...group,anchor:{...group.anchor},terrainId:'dark_grass'
      }))};
      this.hunt=population.hunt;
      this.manifest=population.manifest;
      this.homeIndex=createPopulationHomeIndex(this.manifest);
      const session=this.regional;
      this.population={
        allUnits:()=>session.allUnits(),activeUnits:()=>session.activeUnits(),
        refresh:input=>session.refresh(input),snapshot:()=>session.snapshot().enemies
      };
      const policies=new Map<string,PopulationCombatPolicy>();
      for(const group of this.manifest.groups){
        const home=session.policyFor(group.members[0]!.id)!;
        const radius=session.leashRadius(home);
        const policy={groupId:group.id,anchor:home.anchor,starter:group.id===population.starter.id,
          engageRadius:radius,leashRadius:radius};
        for(const member of group.members)policies.set(member.id,policy);
      }
      this.combatIndex=policies;
      return;
    }
    this.ordinary=planWildernessPopulation(world);
    this.hunt=planQuestPopulation(world,this.ordinary);
    this.manifest={seed:this.ordinary.seed,groups:[...this.ordinary.groups,this.hunt]};
    this.homeIndex=createPopulationHomeIndex(this.manifest);
    this.population=new WildernessPopulationSession(this.manifest,level,world.terrain);
    this.combatIndex=createPopulationCombatIndex(this.ordinary,this.hunt,world.layout.camp);
  }
  snapshot():PopulationSnapshot{
    return this.regional?.snapshot()
      ?? {seed:this.manifest.seed,sessionId:this.sessionId,enemies:this.population.snapshot()};
  }
  /** Only the caller's already-selected same instance may be restored.
   * Never infer instance identity from the seed or character progression. */
  restore(raw:unknown):boolean{
    if(this.regional)return this.regional.restore(raw);
    if(!raw||typeof raw!=='object'||Array.isArray(raw))return false;
    const value=raw as Partial<PopulationSnapshot>;
    return value.seed===this.manifest.seed&&value.sessionId===this.sessionId
      &&this.population instanceof WildernessPopulationSession
      &&this.population.restore(value.enemies,this.obstacles);
  }
  /** Reconcile authoritative deaths even when the hunt group is inactive.
   * Only the existing quest engine may advance objectives or award rewards. */
  huntCredits(ledger:QuestLedger):string[]{
    return questKillCredits(this.hunt,this.population.allUnits().map(u=>u.actor),ledger,this.sessionId);
  }
}
