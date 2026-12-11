// MIT — original equipped armor art. Presentation only (#399).
import type {ClassId} from '../data/classes';
import type {Equipment} from '../data/items';
import type {DirectionalPixelView} from './isometricActorFacing';
import {heroHandAtlasPrefix,type HeroHands} from './heroHandArt';

export interface HeroArmor {
  readonly helmet:'empty'|'helm';
  readonly chest:'empty'|'hauberk';
  readonly gloves?:'gauntlets';
  readonly boots?:'greaves';
}

export function heroArmor(equipment:Pick<Equipment,'HELMET'|'CHEST'|'GLOVES'|'BOOTS'>|null|undefined):HeroArmor{
  return {
    helmet:equipment?.HELMET?.templateId==='helm'?'helm':'empty',
    chest:equipment?.CHEST?.templateId==='hauberk'?'hauberk':'empty',
    ...(equipment?.GLOVES?.templateId==='gauntlets'?{gloves:'gauntlets' as const}:{}),
    ...(equipment?.BOOTS?.templateId==='greaves'?{boots:'greaves' as const}:{})
  };
}

/** One active equipment combination per hero, up to five native views.
 * Preserve the V2 key for an unarmored hero. No item-instance metadata. */
export function heroEquipmentAtlasPrefix(actor:ClassId,hands:HeroHands,armor?:HeroArmor):string{
  const prefix=heroHandAtlasPrefix(actor,hands);
  if(!armor)return prefix;
  const limbs=armor.gloves==='gauntlets'||armor.boots==='greaves';
  const base=(armor.helmet!=='empty'||armor.chest!=='empty'||limbs)
    ?prefix+'armor-'+armor.helmet+'-'+armor.chest+'-':prefix;
  return limbs?base+'limbs-'+(armor.gloves??'empty')+'-'+(armor.boots??'empty')+'-':base;
}

type Paint=(color:string,x:number,y:number,w:number,h:number)=>void;
const OUTLINE='#292e37',DARK='#48545e',STEEL='#8495a0',LIGHT='#bac9cc',
  EDGE='#d6dcd7',BRONZE='#b69666',STRAP='#62493b';

/** Hauberk: steel shoulders, patterned mail and a class-colored tabard.
 * All coordinates share the body anchor and its animation bob/collapse.
 * Draw before the head and arms so equipment respects the existing pose. */
export function paintHeroChest(x:number,y:number,view:DirectionalPixelView,accent:string,paint:Paint):void{
  const p=(color:string,dx:number,dy:number,w:number,h:number)=>paint(color,x+dx,y+dy,w,h);
  const back=view==='n'||view==='ne';
  p(OUTLINE,-12,22,24,20);
  p(OUTLINE,-15,23,30,7);
  p(DARK,-11,24,22,16);
  p(STEEL,-10,25,20,13);
  p(STEEL,-14,24,8,5);p(STEEL,6,24,8,5);
  p(LIGHT,-13,23,7,2);p(LIGHT,6,23,7,2);
  p(EDGE,-11,24,2,2);p(EDGE,8,24,2,2);
  // Alternating mail links remain visible beside the class textile.
  for(let row=0;row<4;row++){
    for(let col=0;col<4;col++){
      const dx=-9+col*5+(row%2);
      p(LIGHT,dx,28+row*3,2,1);
      p(DARK,dx+2,29+row*3,2,1);
    }
  }
  if(back){
    p(DARK,-2,25,4,13);
    p(accent,-3,26,2,10);
    p(LIGHT,2,27,1,9);
  }else if(view==='e'||view==='se'){
    p(DARK,2,26,7,12);p(accent,3,26,4,10);
    p(LIGHT,7,27,2,8);
  }else{
    p(DARK,-4,25,8,13);p(accent,-3,25,6,12);
    p(LIGHT,-2,27,4,1);
  }
  p(STRAP,-11,38,22,3);
  p(BRONZE,view==='e'||view==='se'?4:-2,38,4,3);
  p(DARK,-10,41,20,1);
}

/** Closed great helm with a class-color crest and view-specific visor.
 * Replaces the old head/hood, rather than overlaying a second face. */
export function paintHeroHelmet(x:number,y:number,view:DirectionalPixelView,accent:string,paint:Paint):void{
  const p=(color:string,dx:number,dy:number,w:number,h:number)=>paint(color,x+dx,y+dy,w,h);
  p(OUTLINE,-9,6,18,3);
  p(OUTLINE,-12,9,24,15);
  p(OUTLINE,-10,24,20,2);
  p(STEEL,-10,10,20,13);
  p(STEEL,-8,7,16,5);
  p(DARK,5,11,5,12);
  p(LIGHT,-8,8,15,2);
  p(EDGE,-10,11,2,10);
  p(accent,-2,7,4,7);
  if(view==='n'||view==='ne'){
    p(DARK,-2,14,4,9);
    p(LIGHT,-1,14,1,9);
    if(view==='ne')p(DARK,8,16,2,3);
  }else if(view==='e'){
    p(OUTLINE,1,14,9,4);
    p(LIGHT,1,13,9,1);
    p(BRONZE,4,19,2,4);
    p(DARK,8,20,2,2);
  }else if(view==='se'){
    p(OUTLINE,-3,14,13,4);
    p(LIGHT,-3,13,13,1);
    p(BRONZE,3,18,2,5);
    p(DARK,7,20,2,2);
  }else{
    p(OUTLINE,-8,14,16,4);
    p(LIGHT,-8,13,16,1);
    p(BRONZE,-1,13,2,10);
    p(DARK,-6,20,3,2);p(DARK,3,20,3,2);
  }
  p(DARK,-8,23,16,2);
  p(BRONZE,-2,23,4,1);
}


/** Greaves follow the existing animation's two separate leg anchors. Metal
 * plates and toe caps stay entirely inside the original 8×12 leg rectangles;
 * no change to ground contact, stride, frame dimensions or picking. */
export function paintHeroGreaves(x:number,y:number,spread:number,view:DirectionalPixelView,paint:Paint):void{
  const side=view==='e'||view==='se'||view==='ne';
  for(const [index,left] of [x-10-spread,x+3+spread].entries()){
    const p=(color:string,dx:number,dy:number,w:number,h:number)=>paint(color,left+dx,y+39+dy,w,h);
    p(OUTLINE,0,3,8,9);
    p(DARK,1,3,6,7);
    p(STEEL,1,4,6,5);
    p(LIGHT,1,3,5,1);
    p(EDGE,side&&index===1?5:1,5,1,3);
    p(DARK,1,9,6,2);
    p(STEEL,1,9,6,1);
    p(OUTLINE,0,11,8,1);
  }
}

/** Wrist armor is beneath the weapon layer, within the original sleeve. A
 * shield or spellbook can hide it naturally; no armor painted over the item. */
export function paintHeroGauntletCuff(left:number,top:number,paint:Paint):void{
  paint(OUTLINE,left,top,6,5);
  paint(STEEL,left+1,top+1,4,3);
  paint(LIGHT,left+1,top+1,3,1);
  paint(DARK,left+1,top+3,4,1);
}

/** Same 4×3 visible grip as the bare hand; the gauntlet replaces skin only
 * after the item is painted, preserving the existing grasp and hand anchor. */
export function paintHeroGauntletGrip(x:number,y:number,paint:Paint):void{
  paint(DARK,x-2,y,4,3);
  paint(STEEL,x-2,y,3,2);
  paint(EDGE,x-2,y,2,1);
}
