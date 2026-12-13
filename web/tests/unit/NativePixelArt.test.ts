// MIT — native 2x art is not nearest-neighbor enlargement (#399 V5).
import {afterEach,describe,expect,it,vi} from 'vitest';
import {ART_TEXTURE_SCALE,actorAtlasEvictions,MAX_WARM_ACTOR_ATLASES} from '../../src/game/phaser/nativePixelArt';
import {PIXEL_ACTOR_LOOKS,PIXEL_ANIMATIONS,PIXEL_ANIMATION_FRAMES,PIXEL_FRAME_WIDTH,PIXEL_FRAME_HEIGHT,
  renderPixelAtlas,type PixelActor} from '../../src/game/phaser/pixelSpriteAtlas';
import {NPC_VISUAL_PRESETS,NPC_FRAME_WIDTH,NPC_FRAME_HEIGHT,renderNpcTexture} from '../../src/game/phaser/npcVisuals';
import {GROUND_LOOT_KINDS,GROUND_LOOT_WIDTH,GROUND_LOOT_HEIGHT,renderGroundLootTexture} from '../../src/game/phaser/groundLootArt';
import {PROP_PRESETS,renderPropTexture} from '../../src/game/phaser/propVisuals';
import type {HeroHands} from '../../src/game/phaser/heroHandArt';
import type {HeroArmor} from '../../src/game/phaser/heroArmorArt';
type Rect={color:string;x:number;y:number;w:number;h:number};
const views=['s','se','e','ne','n'] as const;
const hands={main:'SWORD',off:'SHIELD'} as const;
const armor={helmet:'helm',chest:'hauberk',gloves:'gauntlets',boots:'greaves'} as const;

function capture(draw:()=>HTMLCanvasElement){
  const cells:Rect[][]=[[]];
  const ctx={fillStyle:'',imageSmoothingEnabled:true,save(){},restore(){},
    translate(){cells.push([]);},beginPath(){},moveTo(){},lineTo(){},closePath(){},fill(){},clip(){},
    fillRect(x:number,y:number,w:number,h:number){cells.at(-1)!.push({color:this.fillStyle,x,y,w,h});}};
  const canvas={width:0,height:0,getContext:()=>ctx};
  vi.stubGlobal('document',{createElement:()=>canvas});
  expect(draw()).toBe(canvas);
  return {cells:cells.filter(c=>c.length>0),width:canvas.width,height:canvas.height,smoothing:ctx.imageSmoothingEnabled};
}
function raster(rects:Rect[],w:number,h:number){
  const pixels=Array<string>(w*h).fill('');
  for(const p of rects)for(let y=p.y;y<p.y+p.h;y++)for(let x=p.x;x<p.x+p.w;x++)pixels[y*w+x]=p.color;
  return pixels;
}
function mixedSubpixels(pixels:string[],w:number,h:number){
  let count=0;
  for(let y=0;y<h;y+=2)for(let x=0;x<w;x+=2){
    const block=[pixels[y*w+x],pixels[y*w+x+1],pixels[(y+1)*w+x],pixels[(y+1)*w+x+1]];
    if(block.every(Boolean)&&new Set(block).size>1)count++;
  }
  return count;
}
function bounded(rects:Rect[],w:number,h:number){
  return rects.every(p=>[p.x,p.y,p.w,p.h].every(Number.isInteger)&&p.x>=0&&p.y>=0&&p.w>0&&p.h>0&&p.x+p.w<=w&&p.y+p.h<=h);
}
afterEach(()=>vi.unstubAllGlobals());

describe('#399 native detail art',()=>{
  it('uses 96x112, 64x40 and 128x128 native cells with unchanged world footprints',()=>{
    expect(ART_TEXTURE_SCALE).toBe(2);
    expect([PIXEL_FRAME_WIDTH,PIXEL_FRAME_HEIGHT,NPC_FRAME_WIDTH,NPC_FRAME_HEIGHT,GROUND_LOOT_WIDTH,GROUND_LOOT_HEIGHT])
      .toEqual([48,56,48,56,32,20]);
    const hero=capture(()=>renderPixelAtlas('PALADIN','s',hands,armor,ART_TEXTURE_SCALE));
    expect([hero.width,hero.height]).toEqual([96*4,112*10]);
    expect(hero.smoothing).toBe(false);
    const npc=capture(()=>renderNpcTexture('smith',ART_TEXTURE_SCALE));
    expect([npc.width,npc.height]).toEqual([96,112]);
    const loot=capture(()=>renderGroundLootTexture('sword',ART_TEXTURE_SCALE));
    expect([loot.width,loot.height]).toEqual([64,40]);
    for(const preset of PROP_PRESETS){
      const prop=capture(()=>renderPropTexture(preset,true,ART_TEXTURE_SCALE));
      expect([prop.width,prop.height],preset).toEqual([128,128]);
      expect(prop.smoothing).toBe(false);
    }
  });

  it.each(Object.keys(PIXEL_ACTOR_LOOKS) as PixelActor[])('gives %s genuine fine detail in every direction and bounded animation cells',actor=>{
    const isHero=/^[A-Z]+$/.test(actor);
    for(const view of views){
      const art=capture(()=>renderPixelAtlas(actor,view,isHero?hands:undefined,isHero?armor:undefined,ART_TEXTURE_SCALE));
      expect([art.width,art.height,art.cells.length]).toEqual([96*PIXEL_ANIMATION_FRAMES,112*PIXEL_ANIMATIONS.length,40]);
      expect(art.cells.every(c=>bounded(c,96,112)),actor+'/'+view).toBe(true);
      for(let i=1;i<4;i++)expect(art.cells[i]).toEqual(art.cells[0]);
      const first=raster(art.cells[0]!,96,112);
      expect(mixedSubpixels(first,96,112),actor+'/'+view+' must not be a block upscale').toBeGreaterThan(8);
      expect(art.cells.at(-1)!.length).toBeGreaterThan(0);
    }
  });

  it('keeps equipped families, armor and empty hands visibly distinct at native resolution',()=>{
    const idle=(held:HeroHands,gear?:HeroArmor)=>raster(capture(()=>renderPixelAtlas('PALADIN','s',held,gear,2)).cells[0]!,96,112).join(',');
    const combinations=[
      idle({main:'empty',off:'empty'}),idle(hands),idle({main:'MACE',off:'SHIELD'}),
      idle(hands,{helmet:'helm',chest:'empty'}),idle(hands,armor)
    ];
    expect(new Set(combinations).size).toBe(combinations.length);
  });
  it('gives every civilian preset and every ground family real native subpixels',()=>{
    for(const preset of NPC_VISUAL_PRESETS){
      const a=capture(()=>renderNpcTexture(preset,2));
      expect([a.width,a.height]).toEqual([96,112]);
      expect(bounded(a.cells[0]!,96,112),preset).toBe(true);
      expect(mixedSubpixels(raster(a.cells[0]!,96,112),96,112),preset).toBeGreaterThan(8);
    }
    const silhouettes=new Set<string>();
    for(const kind of GROUND_LOOT_KINDS){
      const a=capture(()=>renderGroundLootTexture(kind,2));
      expect([a.width,a.height]).toEqual([64,40]);
      expect(bounded(a.cells[0]!,64,40),kind).toBe(true);
      const pixels=raster(a.cells[0]!,64,40);
      expect(mixedSubpixels(pixels,64,40),kind).toBeGreaterThan(4);
      silhouettes.add(pixels.join(','));
    }
    expect(silhouettes.size).toBe(GROUND_LOOT_KINDS.length);
  });

  it('bounds idle actor atlases and never evicts an atlas referenced by a live sprite',()=>{
    const entries=new Map<string,number>(Array.from({length:MAX_WARM_ACTOR_ATLASES+5},(_,i)=>['a'+i,i] as const));
    const active=new Set(['a0','a1']);
    const remove=actorAtlasEvictions(entries,active);
    expect(remove).toEqual(['a2','a3','a4']);
    expect(remove.every(k=>!active.has(k))).toBe(true);
    expect(entries.size).toBe(MAX_WARM_ACTOR_ATLASES+5);
    expect(actorAtlasEvictions(entries,new Set(entries.keys()))).toEqual([]);
  });
});
