// MIT — presentation-only recipes. No dependency on simulation RNG or items.
import type {EnemyType} from '../enemies/enemies';
import type {PixelActor} from './pixelSpriteAtlas';
import type {HeldWeapon,HeroHands} from './heroHandArt';
import type {HeroArmor} from './heroArmorArt';
import type {ClassId} from '../data/classes';

export type RigVariant=0|1|2;
export type HumanoidHead='hair'|'hood'|'skull'|'rag'|'helm';
export type HumanoidBody='leather'|'robe'|'bone'|'rag'|'plate';
/** Civilian costume parts are cosmetic only and never equipment slots. */
export interface CivilianRigParts{
  readonly stance:'formal'|'upright'|'relaxed'|'working';
  readonly hair:string;
  readonly headwear:'none'|'cap'|'headband'|'longhair'|'beard';
  readonly costume:'cloak'|'shawl'|'apron'|'vest'|'dress'|'tunic';
  readonly prop:'scroll'|'ledger'|'bundle'|'satchel'|'hammer'|'staff'|'medicine'|'vials'|'keys'|'basket'|'lantern'|'empty';
}
export interface HumanoidRecipe{
  readonly family:'humanoid';
  readonly head:HumanoidHead;
  readonly body:HumanoidBody;
  readonly build:'lean'|'medium'|'heavy'|'hunched';
  readonly main:HeldWeapon;
  readonly off:HeldWeapon;
  readonly hero?:ClassId;
  readonly civilian?:CivilianRigParts;
  readonly armor?:HeroArmor;
}
export interface QuadrupedRecipe{readonly family:'quadruped';readonly breed:'wolf'|'boar'}
export interface ArachnidRecipe{readonly family:'arachnid';readonly shell:'chitin'}
export interface SpecterRecipe{readonly family:'specter';readonly mantle:'tattered'}
export type EnemyRigRecipe=HumanoidRecipe|QuadrupedRecipe|ArachnidRecipe|SpecterRecipe;
function human(head:HumanoidHead,body:HumanoidBody,build:HumanoidRecipe['build'],main:HeldWeapon='empty',off:HeldWeapon='empty'):HumanoidRecipe{
  return Object.freeze({family:'humanoid',head,body,build,main,off});
}
// Fighter shieldBash remains visually credible with every one-handed weapon.
const FIGHTERS=Object.freeze([
  human('hair','leather','medium','SWORD','SHIELD'),
  human('hair','leather','medium','AXE','SHIELD'),
  human('hair','leather','medium','MACE','SHIELD')
] as const);
export const ENEMY_RIG_RECIPES:Readonly<Record<EnemyType,EnemyRigRecipe>>=Object.freeze({
  banditFighter:FIGHTERS[0],
  banditArcher:human('hood','leather','lean','BOW'),
  banditRogue:human('hood','leather','lean','DAGGER'),
  fanatic:human('rag','rag','heavy','AXE'),
  cultMage:human('hood','robe','lean','STAFF'),
  cultHealer:human('hood','robe','medium','STAFF'),
  skeleton:human('skull','bone','lean','SWORD'),
  skeletonArcher:human('skull','bone','lean','BOW'),
  skeletonMage:human('skull','robe','lean','STAFF'),
  ghoul:human('rag','rag','hunched'),
  zombie:human('rag','rag','heavy'),
  crypt_lord:human('helm','plate','heavy','SWORD'),
  wolf:Object.freeze({family:'quadruped',breed:'wolf'}),
  corruptedBoar:Object.freeze({family:'quadruped',breed:'boar'}),
  spider:Object.freeze({family:'arachnid',shell:'chitin'}),
  wraith:Object.freeze({family:'specter',mantle:'tattered'})
});
export function canonicalRigVariant(actor:PixelActor,variant:number):RigVariant{
  return actor==='banditFighter'&&(variant===1||variant===2)?variant:0;
}
/** FNV-1a on stable actor identity, independent of movement, seed RNG and saves.
 * Only three fighter recipes can be cached, regardless of instance count. */
export function enemyRigVariant(actor:PixelActor,id:string):RigVariant{
  if(actor!=='banditFighter'||!id)return 0;
  let hash=2166136261;
  for(let i=0;i<id.length;i++)hash=Math.imul(hash^id.charCodeAt(i),16777619);
  return ((hash>>>0)%3) as RigVariant;
}
export function enemyRigRecipe(actor:PixelActor,variant=0):EnemyRigRecipe|undefined{
  if(actor==='banditFighter')return FIGHTERS[canonicalRigVariant(actor,variant)];
  return Object.hasOwn(ENEMY_RIG_RECIPES,actor)?ENEMY_RIG_RECIPES[actor as EnemyType]:undefined;
}

/** Class outfit supplies no imaginary equipped weapons or armor. The actual
 * canonical visual slots are the sole source of modular equipment. */
const HERO_BODIES:Readonly<Record<ClassId,readonly [HumanoidHead,HumanoidBody,HumanoidRecipe['build']]>>={
  WARRIOR:['hair','leather','heavy'],PALADIN:['hair','leather','medium'],
  MAGE:['hood','robe','lean'],ROGUE:['hood','leather','lean'],
  NECROMANCER:['hood','robe','medium'],WARLOCK:['hood','robe','lean']
};
export function heroRigRecipe(actor:ClassId,hands:HeroHands,armor?:HeroArmor):HumanoidRecipe{
  const [head,body,build]=HERO_BODIES[actor];
  return {family:'humanoid',hero:actor,head,body,build,main:hands.main,off:hands.off,armor};
}
