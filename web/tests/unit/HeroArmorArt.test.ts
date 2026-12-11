// MIT — actual equipped helmet and hauberk art (#399 V3).
import {afterEach,describe,expect,it,vi} from 'vitest';
import {createEquipment,rollItemForBase,SeededRng} from '../../src/game/data/items';
import {createStarterEquipment} from '../../src/game/creation/characterCreation';
import {heroHands} from '../../src/game/phaser/heroHandArt';
import {heroArmor,heroEquipmentAtlasPrefix,type HeroArmor} from '../../src/game/phaser/heroArmorArt';
import {renderPixelAtlas,PIXEL_ANIMATIONS,PIXEL_FRAME_WIDTH as W,PIXEL_FRAME_HEIGHT as H,PIXEL_ANIMATION_FRAMES as N,type PixelActor} from '../../src/game/phaser/pixelSpriteAtlas';
import type {DirectionalPixelView} from '../../src/game/phaser/isometricActorFacing';

const noArmor={helmet:'empty',chest:'empty'} as const;
const helmet={helmet:'helm',chest:'empty'} as const;
const chest={helmet:'empty',chest:'hauberk'} as const;
const both={helmet:'helm',chest:'hauberk'} as const;
const hands={main:'SWORD',off:'SHIELD'} as const;
const item=(templateId:string,id='gear')=>rollItemForBase(templateId,id,100,'COMMON',new SeededRng(7))!;
const classes=['WARRIOR','PALADIN','MAGE','ROGUE','NECROMANCER','WARLOCK'] as const;
const views=['s','se','e','ne','n'] as const;
type Rect={color:string;x:number;y:number;w:number;h:number};
function capture(actor:PixelActor,view:DirectionalPixelView,armor?:HeroArmor){
  const cells:Rect[][]=[];
  const ctx={fillStyle:'',imageSmoothingEnabled:true,save(){},restore(){},translate(){cells.push([]);},
    fillRect(x:number,y:number,w:number,h:number){cells.at(-1)!.push({color:this.fillStyle,x,y,w,h});}};
  const canvas={width:0,height:0,getContext:()=>ctx};
  vi.stubGlobal('document',{createElement:()=>canvas});
  renderPixelAtlas(actor,view,hands,armor);
  expect([canvas.width,canvas.height,cells.length]).toEqual([W*N,H*PIXEL_ANIMATIONS.length,N*PIXEL_ANIMATIONS.length]);
  return cells;
}
afterEach(()=>vi.unstubAllGlobals());

describe('#399 V3 actual helmet and chest armor appearance',()=>{
  it('uses only canonical templates in their real armor slots, including the actual warrior starter',()=>{
    const gear=createEquipment();
    expect(heroArmor(undefined)).toEqual(noArmor);
    expect(heroArmor(gear)).toEqual(noArmor);
    gear.HELMET=item('helm');gear.CHEST=item('hauberk');
    const before=JSON.stringify(gear);
    expect(heroArmor(gear)).toEqual(both);
    expect(JSON.stringify(gear)).toBe(before);
    gear.HELMET={...gear.HELMET,templateId:'__proto__'};
    expect(heroArmor(gear)).toEqual(chest);
    gear.CHEST=item('belt');
    expect(heroArmor(gear)).toEqual(noArmor);
    expect(heroArmor(createStarterEquipment('WARRIOR'))).toEqual(helmet);
    for(const actor of classes.filter(c=>c!=='WARRIOR'))
      expect(heroArmor(createStarterEquipment(actor))).toEqual(noArmor);
  });

  it('separates all four armor states without per-instance texture keys or hand regression',()=>{
    const gear=createEquipment();
    gear.MAIN_HAND=item('broadsword','a');gear.OFF_HAND=item('shield','b');
    const plain=heroEquipmentAtlasPrefix('PALADIN',heroHands(gear),heroArmor(gear));
    expect(plain).toBe('ar-hero-PALADIN-SWORD-SHIELD-');
    gear.HELMET=item('helm','h');
    const h=heroEquipmentAtlasPrefix('PALADIN',heroHands(gear),heroArmor(gear));
    expect(h).toBe(plain+'armor-helm-empty-');
    gear.CHEST=item('hauberk','c');
    const all=heroEquipmentAtlasPrefix('PALADIN',heroHands(gear),heroArmor(gear));
    gear.HELMET={...gear.HELMET,id:'different',rarity:'MYTHIC',upgrades:3};
    expect(heroEquipmentAtlasPrefix('PALADIN',heroHands(gear),heroArmor(gear))).toBe(all);
    gear.HELMET=null;
    const c=heroEquipmentAtlasPrefix('PALADIN',heroHands(gear),heroArmor(gear));
    expect(new Set([plain,h,c,all]).size).toBe(4);
  });

  it.each(classes)('changes %s armor frames across all five views without changing hands, origin or idle stability',actor=>{
    // Colors exclusive to the existing held-weapon paint path. New armor art
    // uses a different palette, so every actual weapon rectangle must survive.
    const handColors=new Set(['#a8b7bd','#e0e5dd','#5b6971','#c8a265','#523d30']);
    const handRects=(cell:Rect[])=>cell.filter(p=>handColors.has(p.color));
    for(const view of views){
      const base=capture(actor,view,noArmor);
      expect(base).toEqual(capture(actor,view));
      const variants=[capture(actor,view,helmet),capture(actor,view,chest),capture(actor,view,both)];
      for(const [i,cell] of base.entries()){
        const finalDeath=i===base.length-1;
        if(!finalDeath)expect(new Set([cell,...variants.map(v=>v[i])].map(v=>JSON.stringify(v))).size,
          actor+'/'+view+'/'+i).toBe(4);
        for(const v of variants){
          const changed=v[i]!;
          expect(changed.every(p=>Number.isInteger(p.x)&&Number.isInteger(p.y)&&p.x>=0&&p.y>=0&&p.w>0&&p.h>0&&p.x+p.w<=W&&p.y+p.h<=H)).toBe(true);
          expect(handRects(changed)).toEqual(handRects(cell));
          expect(changed.filter(p=>p.color==='#10131d')).toEqual(cell.filter(p=>p.color==='#10131d'));
          if(finalDeath)expect(changed).toEqual(cell);
          if(i<N)expect(changed).toEqual(v[0]);
        }
      }
    }
  });

  it('keeps the enemy atlas unchanged by hero armor arguments',()=>{
    expect(capture('skeleton','s',both)).toEqual(capture('skeleton','s'));
  });
});
