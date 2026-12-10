// MIT — actual equipped hand art, independent of combat rules (#399).
import {afterEach, describe, expect, it, vi} from 'vitest';
import {createEquipment, rollItemForBase, SeededRng, type Item} from '../../src/game/data/items';
import {ITEM_BASES, WEAPON_TYPES, type WeaponType} from '../../src/game/items/itemCatalog';
import {createStarterEquipment} from '../../src/game/creation/characterCreation';
import {heroHands, heroHandAtlasPrefix, paintHeldWeapon, type HeroHands} from '../../src/game/phaser/heroHandArt';
import {renderPixelAtlas, PIXEL_ANIMATIONS, PIXEL_FRAME_WIDTH as W, PIXEL_FRAME_HEIGHT as H, PIXEL_ANIMATION_FRAMES as N, type PixelActor} from '../../src/game/phaser/pixelSpriteAtlas';
import type {DirectionalPixelView} from '../../src/game/phaser/isometricActorFacing';

const item=(templateId:string,id='gear'):Item=>rollItemForBase(templateId,id,100,'COMMON',new SeededRng(7))!;
const empty={main:'empty',off:'empty'} as const;
const hands={main:'SWORD',off:'SHIELD'} as const;
const views=['s','se','e','ne','n'] as const;
type Rect={color:string;x:number;y:number;w:number;h:number};
function capture(actor:PixelActor,view:DirectionalPixelView,equipment?:HeroHands){
  const cells:Rect[][]=[];
  const ctx={fillStyle:'',imageSmoothingEnabled:true,save(){},restore(){},translate(){cells.push([]);},
    fillRect(x:number,y:number,w:number,h:number){cells.at(-1)!.push({color:this.fillStyle,x,y,w,h});}};
  const canvas={width:0,height:0,getContext:()=>ctx};
  vi.stubGlobal('document',{createElement:()=>canvas});
  renderPixelAtlas(actor,view,equipment);
  expect([canvas.width,canvas.height,cells.length]).toEqual([W*N,H*PIXEL_ANIMATIONS.length,N*PIXEL_ANIMATIONS.length]);
  return cells;
}
afterEach(()=>vi.unstubAllGlobals());

describe('#399 V2 equipment hand appearance',()=>{
  it('derives only actual hand slots from canonical catalog identity, including legacy metadata',()=>{
    const gear=createEquipment();
    expect(heroHands(gear)).toEqual(empty);
    expect(heroHands(undefined)).toEqual(empty);
    for(const base of Object.values(ITEM_BASES)){
      if(!base.weaponType)continue;
      gear.MAIN_HAND=item(base.id);
      delete gear.MAIN_HAND.weaponType;delete gear.MAIN_HAND.twoHanded;
      expect(heroHands(gear).main).toBe(base.weaponType);
    }
    gear.MAIN_HAND=item('broadsword');gear.OFF_HAND=item('shield');
    const before=JSON.stringify(gear);
    expect(heroHands(gear)).toEqual(hands);
    expect(JSON.stringify(gear)).toBe(before);
    gear.OFF_HAND=item('dagger');
    expect(heroHands(gear)).toEqual({main:'SWORD',off:'DAGGER'});
    gear.MAIN_HAND=item('greatsword');gear.OFF_HAND=null;
    expect(heroHands(gear)).toEqual({main:'GREATSWORD',off:'empty'});
    gear.MAIN_HAND={...item('broadsword'),templateId:'__proto__'};
    gear.OFF_HAND=item('signet');
    expect(heroHands(gear)).toEqual(empty);
  });

  it('projects the real menu-created starter loadouts of all six classes',()=>{
    for(const [actor,main,off] of [
      ['WARRIOR','SWORD','empty'],['PALADIN','MACE','SHIELD'],
      ['MAGE','WAND','empty'],['ROGUE','DAGGER','empty'],
      ['NECROMANCER','WAND','empty'],['WARLOCK','WAND','empty']
    ] as const){
      const equipment=createStarterEquipment(actor);
      expect(heroHands(equipment),actor).toEqual({main,off});
      const atlas=capture(actor,'s',heroHands(equipment));
      expect(atlas[0],actor).not.toEqual(capture(actor,'s',empty)[0]);
    }
  });

  it('keys atlas only by class and hand families, never item instance, rarity or upgrades',()=>{
    const gear=createEquipment();gear.MAIN_HAND=item('broadsword','a');gear.OFF_HAND=item('shield','b');
    const first=heroHandAtlasPrefix('PALADIN',heroHands(gear));
    gear.MAIN_HAND={...gear.MAIN_HAND,id:'other',rarity:'MYTHIC',upgrades:3};
    expect(heroHandAtlasPrefix('PALADIN',heroHands(gear))).toBe(first);
    gear.MAIN_HAND=item('axe');
    expect(heroHandAtlasPrefix('PALADIN',heroHands(gear))).not.toBe(first);
    expect(heroHandAtlasPrefix('WARRIOR',hands)).not.toBe(first);
  });

  it('provides geometrically distinct hand silhouettes for every catalog weapon and no paint for empty',()=>{
    const types=Object.keys(WEAPON_TYPES) as WeaponType[];
    const shapes=new Set<string>();
    for(const type of types){
      const pixels:Rect[]=[];
      paintHeldWeapon(type,24,30,1,(color,x,y,w,h)=>pixels.push({color,x,y,w,h}));
      expect(pixels.length,type).toBeGreaterThan(3);
      for(const p of pixels)expect(p.x>=0&&p.y>=0&&p.x+p.w<=W&&p.y+p.h<=H,type).toBe(true);
      shapes.add(JSON.stringify(pixels.map(({x,y,w,h})=>[x,y,w,h])));
    }
    expect(shapes.size).toBe(types.length);
    const paint=vi.fn();paintHeldWeapon('empty',24,30,1,paint);expect(paint).not.toHaveBeenCalled();
  });

  it('changes the actual atlas in every view, preserves idle stability and the final defeat pose',()=>{
    for(const view of views){
      const unarmed=capture('PALADIN',view,empty);
      const equipped=capture('PALADIN',view,hands);
      const dual=capture('PALADIN',view,{main:'AXE',off:'DAGGER'});
      const ranged=capture('PALADIN',view,{main:'BOW',off:'empty'});
      for(const animation of ['idle','run','attack','cast','channel','block'] as const){
        const index=PIXEL_ANIMATIONS.indexOf(animation)*N;
        expect(equipped[index],view+'/'+animation).not.toEqual(unarmed[index]);
        expect(dual[index]).not.toEqual(equipped[index]);
        expect(ranged[index]).not.toEqual(dual[index]);
      }
      for(const atlas of [unarmed,equipped,dual,ranged]){
        for(let i=1;i<N;i++)expect(atlas[i]).toEqual(atlas[0]);
        for(const cell of atlas)for(const p of cell)
          expect(p.x>=0&&p.y>=0&&p.w>0&&p.h>0&&p.x+p.w<=W&&p.y+p.h<=H).toBe(true);
        expect(atlas.at(-1)).toEqual(unarmed.at(-1));
      }
    }
  });

  it('retains the original enemy art even when an equipment argument is supplied',()=>{
    expect(capture('skeleton','s',hands)).toEqual(capture('skeleton','s'));
  });
});
