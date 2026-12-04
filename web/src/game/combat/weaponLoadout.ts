// MIT — #277 S1. Pure equipment/weapon projection; no loot or simulation writes.
import { isClassId, type ClassId } from '../data/classes';
import { isItem, type Equipment, type Item } from '../data/items';
import { ITEM_BASES, WEAPON_TYPES, type CatalogItemBase, type WeaponType } from '../items/itemCatalog';

const types=(...values:WeaponType[]):readonly WeaponType[]=>Object.freeze(values);
const caster=types('STAFF','WAND','SPELLBOOK');
export const CLASS_WEAPON_TYPES:Readonly<Record<ClassId,readonly WeaponType[]>>=Object.freeze({
  WARRIOR:types('SWORD','AXE','MACE','SPEAR','GREATSWORD','GREATAXE','HAMMER','SHIELD'),
  PALADIN:types('SWORD','MACE','SPEAR','GREATSWORD','HAMMER','SHIELD'),
  ROGUE:types('DAGGER','SWORD','BOW','CROSSBOW'),
  MAGE:caster, NECROMANCER:caster, WARLOCK:caster
});
export function classWeaponAllowed(classId:unknown,type:unknown):boolean{
  return isClassId(classId)&&typeof type==='string'&&Object.hasOwn(WEAPON_TYPES,type)
    &&CLASS_WEAPON_TYPES[classId].includes(type as WeaponType);
}
export type WeaponDelivery='melee'|'arrow'|'bolt'|'magicProjectile';
export type WeaponStance='unarmed'|'oneHand'|'twoHand'|'dualWield'|'shield'|'focus';
export interface WeaponLoadout {
  readonly main:WeaponType|null;
  readonly off:WeaponType|null;
  readonly stance:WeaponStance;
  readonly delivery:WeaponDelivery;
}
export type WeaponLoadoutFailure='INVALID_CLASS'|'INVALID_LEVEL'|'INVALID_ITEM'|'INVALID_SLOT'
  |'CLASS_WEAPON'|'LEVEL_REQUIRED'|'DUPLICATE_ID'|'HAND_CONFLICT';
export type WeaponLoadoutResult=Readonly<{ok:true;profile:WeaponLoadout}|{ok:false;reason:WeaponLoadoutFailure}>;
const fail=(reason:WeaponLoadoutFailure):WeaponLoadoutResult=>({ok:false,reason});
function definition(item:Item):CatalogItemBase{
  return ITEM_BASES[item.templateId as keyof typeof ITEM_BASES];
}
/** Resolve from canonical template metadata, including old items that omit
 * weaponType/twoHanded. Class/level/slot checks are independent of drops.
 * The caller must not treat an invalid loadout as an unarmed fallback. */
export function resolveWeaponLoadout(classId:unknown,equipment:Readonly<Pick<Equipment,'MAIN_HAND'|'OFF_HAND'>>,
  playerLevel:number):WeaponLoadoutResult {
  if(!isClassId(classId))return fail('INVALID_CLASS');
  if(!Number.isSafeInteger(playerLevel)||playerLevel<1)return fail('INVALID_LEVEL');
  if(!equipment||typeof equipment!=='object')return fail('INVALID_ITEM');
  const mainItem=equipment.MAIN_HAND,offItem=equipment.OFF_HAND;
  if((mainItem!==null&&!isItem(mainItem))||(offItem!==null&&!isItem(offItem)))return fail('INVALID_ITEM');
  if(mainItem&&offItem&&mainItem.id===offItem.id)return fail('DUPLICATE_ID');
  const mainBase=mainItem?definition(mainItem):null,offBase=offItem?definition(offItem):null;
  const main=mainBase?.weaponType??null,off=offBase?.weaponType??null;
  if(mainItem&&(!main||!mainBase?.allowedSlots.includes('mainHand')||!WEAPON_TYPES[main].canMainHand)
    ||offItem&&(!off||!offBase?.allowedSlots.includes('offHand')||!WEAPON_TYPES[off].canOffHand))return fail('INVALID_SLOT');
  if(main&&!classWeaponAllowed(classId,main)||off&&!classWeaponAllowed(classId,off))return fail('CLASS_WEAPON');
  if(mainItem&&playerLevel<Math.max(mainBase!.requiredLevel,mainItem.requiredLevel??1)
    ||offItem&&playerLevel<Math.max(offBase!.requiredLevel,offItem.requiredLevel??1))return fail('LEVEL_REQUIRED');
  if(main&&WEAPON_TYPES[main].twoHanded&&off)return fail('HAND_CONFLICT');
  const offWeapon=off!==null&&off!=='SHIELD'&&off!=='SPELLBOOK';
  // Only the two planned dual-wield classes may pair actual weapons. A
  // shield or book may remain equipped with empty main hand; it never
  // creates a weapon attack. Removing main hand with a second weapon will
  // need an atomic gear transaction in the next integration slice.
  if(offWeapon&&(!main||(classId!=='WARRIOR'&&classId!=='ROGUE')))return fail('HAND_CONFLICT');
  const stance:WeaponStance=!main?'unarmed':WEAPON_TYPES[main].twoHanded?'twoHand'
    :offWeapon?'dualWield':off==='SHIELD'?'shield':off==='SPELLBOOK'?'focus':'oneHand';
  const delivery:WeaponDelivery=main==='BOW'?'arrow':main==='CROSSBOW'?'bolt'
    :main==='STAFF'||main==='WAND'?'magicProjectile':'melee';
  return {ok:true,profile:Object.freeze({main,off,stance,delivery})};
}
