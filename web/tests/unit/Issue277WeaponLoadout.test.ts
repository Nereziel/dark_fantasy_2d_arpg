// MIT — #277 S1: shared class/weapon/loadout contract, independent of loot.
import { describe, expect, it } from 'vitest';
import { CLASS_IDS, type ClassId } from '../../src/game/data/classes';
import { createEquipment, rollItemForBase, SeededRng, type Item } from '../../src/game/data/items';
import { createStarterEquipment } from '../../src/game/creation/characterCreation';
import { ITEM_BASES } from '../../src/game/items/itemCatalog';
import { classWeaponAllowed, resolveWeaponLoadout } from '../../src/game/combat/weaponLoadout';

const weapon = (templateId:string,id=templateId):Item => {
  const item=rollItemForBase(templateId,id,10,'COMMON',new SeededRng(42));
  if(!item)throw new Error('Missing base '+templateId);
  return item;
};
const hands=(main:Item|null,off:Item|null=null)=>({...createEquipment(),MAIN_HAND:main,OFF_HAND:off});
const expected:Record<ClassId,readonly string[]>={
  WARRIOR:['SWORD','AXE','MACE','SPEAR','GREATSWORD','GREATAXE','HAMMER','SHIELD'],
  PALADIN:['SWORD','MACE','SPEAR','GREATSWORD','HAMMER','SHIELD'],
  ROGUE:['DAGGER','SWORD','BOW','CROSSBOW'],
  MAGE:['STAFF','WAND','SPELLBOOK'],
  NECROMANCER:['STAFF','WAND','SPELLBOOK'],
  WARLOCK:['STAFF','WAND','SPELLBOOK']
};
describe('#277 S1 class weapon/loadout contract',()=>{
  it.each(CLASS_IDS)('%s allows exactly its catalog weapon types and legal starter gear',classId=>{
    for(const base of Object.values(ITEM_BASES))if(base.weaponType)
      expect(classWeaponAllowed(classId,base.weaponType),base.id).toBe(expected[classId].includes(base.weaponType));
    expect(resolveWeaponLoadout(classId,createStarterEquipment(classId),1).ok).toBe(true);
  });
  it('projects actual equipped delivery and handedness, including legacy items',()=>{
    const bow=weapon('bow');delete bow.weaponType;delete bow.twoHanded;delete bow.requiredLevel;
    expect(resolveWeaponLoadout('ROGUE',hands(bow),2)).toEqual({ok:true,profile:{main:'BOW',off:null,stance:'twoHand',delivery:'arrow'}});
    expect(resolveWeaponLoadout('ROGUE',hands(weapon('crossbow')),5)).toMatchObject({ok:true,profile:{delivery:'bolt'}});
    expect(resolveWeaponLoadout('MAGE',hands(weapon('staff')),4)).toMatchObject({ok:true,profile:{delivery:'magicProjectile',stance:'twoHand'}});
    expect(resolveWeaponLoadout('WARRIOR',hands(weapon('spear')),2)).toMatchObject({ok:true,profile:{stance:'oneHand',delivery:'melee'}});
    expect(resolveWeaponLoadout('ROGUE',hands(null),1)).toMatchObject({ok:true,profile:{stance:'unarmed',delivery:'melee'}});
  });
  it('distinguishes dual wield, shield and focus without pretending an offhand is the main weapon',()=>{
    expect(resolveWeaponLoadout('WARRIOR',hands(weapon('axe'),weapon('broadsword')),10)).toMatchObject({ok:true,profile:{stance:'dualWield'}});
    expect(resolveWeaponLoadout('ROGUE',hands(weapon('dagger'),weapon('dagger','second')),10)).toMatchObject({ok:true,profile:{stance:'dualWield'}});
    expect(resolveWeaponLoadout('PALADIN',hands(weapon('mace'),weapon('shield')),10)).toMatchObject({ok:true,profile:{stance:'shield'}});
    expect(resolveWeaponLoadout('NECROMANCER',hands(weapon('wand'),weapon('spellbook')),10)).toMatchObject({ok:true,profile:{stance:'focus',delivery:'magicProjectile'}});
    expect(resolveWeaponLoadout('PALADIN',hands(null,weapon('shield')),10)).toMatchObject({ok:true,profile:{stance:'unarmed',off:'SHIELD'}});
  });
  it('rejects foreign weapons, invalid slots, invalid pairings, levels and forged metadata',()=>{
    expect(resolveWeaponLoadout('WARRIOR',hands(weapon('wand')),10)).toEqual({ok:false,reason:'CLASS_WEAPON'});
    expect(resolveWeaponLoadout('PALADIN',hands(weapon('mace'),weapon('broadsword')),10)).toEqual({ok:false,reason:'HAND_CONFLICT'});
    expect(resolveWeaponLoadout('ROGUE',hands(weapon('bow'),weapon('dagger')),10)).toEqual({ok:false,reason:'HAND_CONFLICT'});
    expect(resolveWeaponLoadout('ROGUE',hands(null,weapon('dagger')),10)).toEqual({ok:false,reason:'HAND_CONFLICT'});
    expect(resolveWeaponLoadout('MAGE',hands(weapon('spellbook')),10)).toEqual({ok:false,reason:'INVALID_SLOT'});
    expect(resolveWeaponLoadout('WARRIOR',hands(weapon('helm')),10)).toEqual({ok:false,reason:'INVALID_SLOT'});
    expect(resolveWeaponLoadout('ROGUE',hands(weapon('bow')),1)).toEqual({ok:false,reason:'LEVEL_REQUIRED'});
    expect(resolveWeaponLoadout('ROGUE',hands({...weapon('bow'),weaponType:'DAGGER'}),10)).toEqual({ok:false,reason:'INVALID_ITEM'});
    const duplicate=weapon('dagger');
    expect(resolveWeaponLoadout('ROGUE',hands(duplicate,duplicate),10)).toEqual({ok:false,reason:'DUPLICATE_ID'});
    expect(resolveWeaponLoadout('not-a-class',hands(null),10)).toEqual({ok:false,reason:'INVALID_CLASS'});
    expect(resolveWeaponLoadout('MAGE',hands(null),NaN)).toEqual({ok:false,reason:'INVALID_LEVEL'});
    expect(classWeaponAllowed('WARRIOR','__proto__')).toBe(false);
  });
  it('does not mutate gear or share mutable profiles',()=>{
    const gear=hands(weapon('wand'),weapon('spellbook'));
    const before=structuredClone(gear);
    const first=resolveWeaponLoadout('WARLOCK',gear,10);
    const second=resolveWeaponLoadout('WARLOCK',gear,10);
    expect(first).toEqual(second);expect(first).not.toBe(second);
    expect(gear).toEqual(before);
  });
});
