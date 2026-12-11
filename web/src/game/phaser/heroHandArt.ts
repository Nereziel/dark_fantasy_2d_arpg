// MIT — original equipment hand art. Presentation only, no equip rules.
import type {Equipment,Item} from '../data/items';
import type {ClassId} from '../data/classes';
import {ITEM_BASES,type WeaponType} from '../items/itemCatalog';

export type HeldWeapon=WeaponType|'empty';
export interface HeroHands {readonly main:HeldWeapon;readonly off:HeldWeapon}

function visualType(item:Item|null|undefined):HeldWeapon{
  if(!item||!Object.hasOwn(ITEM_BASES,item.templateId))return 'empty';
  return ITEM_BASES[item.templateId as keyof typeof ITEM_BASES].weaponType??'empty';
}

/** The actual equipped slots, not the class or the instance's optional metadata. */
export function heroHands(equipment:Pick<Equipment,'MAIN_HAND'|'OFF_HAND'>|null|undefined):HeroHands{
  return {main:visualType(equipment?.MAIN_HAND),off:visualType(equipment?.OFF_HAND)};
}

export function heroHandAtlasPrefix(actor:ClassId,hands:HeroHands):string{
  return 'ar-hero-'+actor+'-'+hands.main+'-'+hands.off+'-';
}

type Paint=(color:string,x:number,y:number,w:number,h:number)=>void;
const OUTLINE='#252a32', STEEL='#a8b7bd', EDGE='#e0e5dd', SHADE='#5b6971',
  WOOD='#815a3d', LEATHER='#523d30', GOLD='#c8a265', GEM='#80bfb3';

/** Original low-resolution hand silhouettes, grip at (x,y). Local x is
 * mirrored for the opposite hand; the owning atlas supplies arm lift, body
 * motion, collapse and clipping. All dimensions are integer world pixels. */
export function paintHeldWeapon(kind:HeldWeapon,x:number,y:number,side:1|-1,paint:Paint):void{
  const p=(color:string,dx:number,dy:number,w:number,h:number)=>
    paint(color,x+(side===1?dx:-dx-w),y+dy,w,h);
  const haft=(top:number,bottom=7)=>{
    p(OUTLINE,-2,top,4,bottom-top);
    p(WOOD,-1,top+1,2,bottom-top-2);
    p(LEATHER,-1,-1,2,6);
  };
  const blade=(length:number,width:number)=>{
    const left=-Math.floor(width/2);
    p(OUTLINE,left-1,-length+2,width+2,length-2);
    p(OUTLINE,-1,-length,3,3);
    p(STEEL,left,-length+3,width,length-4);
    p(EDGE,left,-length+3,1,length-4);
    p(SHADE,left+width-1,-length+3,1,length-4);
    p(OUTLINE,left-2,-3,width+4,4);
    p(GOLD,left-1,-2,width+2,2);
    p(OUTLINE,-2,0,4,7);
    p(LEATHER,-1,1,2,5);
    p(GOLD,-2,6,4,2);
  };
  switch(kind){
    case 'empty':return;
    case 'SWORD':blade(17,4);return;
    case 'GREATSWORD':blade(23,6);return;
    case 'DAGGER':blade(9,3);return;
    case 'AXE':
      haft(-16);
      p(OUTLINE,-2,-18,9,10);p(OUTLINE,6,-16,3,6);
      p(STEEL,0,-17,7,8);p(EDGE,6,-16,2,6);p(SHADE,0,-10,5,2);
      return;
    case 'GREATAXE':
      haft(-20,8);
      p(OUTLINE,-8,-21,16,11);p(OUTLINE,-9,-18,18,5);
      p(STEEL,-7,-20,6,9);p(STEEL,1,-20,6,9);
      p(EDGE,-8,-18,2,5);p(EDGE,6,-18,2,5);p(GOLD,-1,-18,2,8);
      return;
    case 'MACE':
      haft(-15);
      p(OUTLINE,-4,-20,8,9);p(OUTLINE,-5,-18,10,5);
      p(STEEL,-3,-19,6,7);p(EDGE,-3,-18,2,5);p(SHADE,1,-18,2,6);
      return;
    case 'HAMMER':
      haft(-19,8);
      p(OUTLINE,-8,-21,16,8);p(STEEL,-7,-20,14,6);
      p(EDGE,-7,-20,14,1);p(SHADE,-7,-15,14,1);p(GOLD,-1,-20,2,6);
      return;
    case 'SPEAR':
      haft(-17,10);p(OUTLINE,-1,-23,3,2);
      p(OUTLINE,-3,-21,6,8);p(STEEL,-2,-21,4,7);
      p(EDGE,-2,-20,1,5);p(GOLD,-2,-14,4,2);
      return;
    case 'BOW': {
      // The wooden bow grip, rather than its string, sits at the hand.
      const b=(color:string,dx:number,dy:number,w:number,h:number)=>p(color,dx+6,dy,w,h);
      b(OUTLINE,-3,-17,3,4);b(OUTLINE,-6,-14,4,5);
      b(OUTLINE,-8,-10,4,17);b(OUTLINE,-6,7,4,5);b(OUTLINE,-3,11,3,4);
      b(WOOD,-3,-16,2,3);b(GOLD,-5,-13,2,4);b(WOOD,-7,-9,2,15);
      b(GOLD,-5,7,2,4);b(WOOD,-3,11,2,3);b(EDGE,0,-15,1,29);
      b(LEATHER,-8,-2,4,5);b(OUTLINE,-3,-1,7,2);b(STEEL,3,-2,3,3);
      return;
    }
    case 'CROSSBOW':
      p(OUTLINE,-3,-11,6,21);p(WOOD,-2,-10,4,19);
      p(OUTLINE,-9,-8,18,5);p(WOOD,-8,-7,16,3);
      p(STEEL,-9,-9,3,3);p(STEEL,6,-9,3,3);
      p(EDGE,-7,-3,14,1);p(STEEL,-1,-11,2,14);p(LEATHER,-2,2,4,5);
      return;
    case 'STAFF':
      haft(-18,10);p(OUTLINE,-4,-23,8,8);p(GOLD,-3,-22,6,6);
      p(GEM,-2,-22,4,5);p(EDGE,-1,-22,2,2);return;
    case 'WAND':
      haft(-9,6);p(OUTLINE,-2,-13,5,5);p(GEM,-1,-12,3,3);
      p(GOLD,-2,-8,4,2);return;
    case 'SPELLBOOK':
      p(OUTLINE,-6,-8,13,16);p(LEATHER,-5,-7,11,14);
      p(GOLD,-5,-7,2,13);p(GOLD,4,-7,2,12);
      p(EDGE,-3,4,7,2);p(GEM,-1,-4,4,4);p(GOLD,-1,0,4,1);
      return;
    case 'SHIELD':
      p(OUTLINE,-7,-10,14,14);p(OUTLINE,-5,4,10,4);
      p(OUTLINE,-2,8,4,2);p(STEEL,-6,-9,12,12);
      p(SHADE,0,-9,6,12);p(STEEL,-4,3,8,4);p(GOLD,-2,6,4,2);
      p(EDGE,-5,-8,2,10);p(GOLD,-2,-4,4,7);p(EDGE,-1,-3,2,3);
      return;
  }
}
