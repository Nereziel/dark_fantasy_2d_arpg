// GPL-3.0-only — combat territory is independent of viewport residency.
import type {Point} from '../core/types';
import type {EnemySnapshot} from '../enemies/enemies';
import type {WildernessPopulation} from './wildernessPopulation';
import type {QuestPopulation} from './questPopulation';

export interface PopulationCombatPolicy {
  readonly groupId:string;
  readonly anchor:Readonly<Point>;
  readonly starter:boolean;
  readonly engageRadius:number;
  readonly leashRadius:number;
}
const distance=(a:Readonly<Point>,b:Readonly<Point>)=>Math.hypot(a.x-b.x,a.y-b.y);
export function createPopulationCombatIndex(ordinary:WildernessPopulation,hunt:QuestPopulation,camp:Point):ReadonlyMap<string,PopulationCombatPolicy>{
  const ordered=[...ordinary.groups].sort((a,b)=>distance(a.anchor,camp)-distance(b.anchor,camp)||a.id.localeCompare(b.id));
  const result=new Map<string,PopulationCombatPolicy>();
  for(const [i,g] of [...ordered,hunt].entries()){
    const starter=i<2&&g.id!==hunt.id;
    const isHunt=g.id===hunt.id;
    const policy:PopulationCombatPolicy={groupId:g.id,anchor:{...g.anchor},starter,
      engageRadius:isHunt?300:starter?180:220,
      leashRadius:isHunt?420:starter?300:340};
    for(const m of g.members)result.set(m.id,policy);
  }
  return result;
}
/** Healthy actors notice a hero in their territory. An injured actor may
 * defend itself farther out, but never pursue beyond the bounded leash.
 * Neither deactivation nor retreat ever restores health. */
export function canEngagePopulationTarget(policy:PopulationCombatPolicy,actor:EnemySnapshot,target:Readonly<Point>):boolean{
  return actor.alive&&distance(actor,policy.anchor)<=policy.leashRadius
    &&distance(target,policy.anchor)<=(actor.health<actor.maxHealth?policy.leashRadius:policy.engageRadius);
}
