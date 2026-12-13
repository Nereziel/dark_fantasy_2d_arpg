// MIT — observable V6 enemy silhouettes using the real production atlas painter.
import {afterEach,describe,expect,it,vi} from 'vitest';
import {renderPixelAtlas,directionalPixelAtlasKey,type PixelActor} from '../../src/game/phaser/pixelSpriteAtlas';
import type {DirectionalPixelView} from '../../src/game/phaser/isometricActorFacing';
import type {HeroHands} from '../../src/game/phaser/heroHandArt';
import type {HeroArmor} from '../../src/game/phaser/heroArmorArt';
import {enemyRigRecipe,enemyRigVariant,ENEMY_RIG_RECIPES} from '../../src/game/phaser/actorRigRecipes';

// Preserve execution on V5 before the optional visual variant is implemented.
// Only the Canvas2D sink is replaced; compositing and frame clipping are checked.
const render=renderPixelAtlas as (actor:PixelActor,view:DirectionalPixelView,hands?:HeroHands,armor?:HeroArmor,scale?:1|2,variant?:number)=>HTMLCanvasElement;
const key=directionalPixelAtlasKey as (actor:PixelActor,view:DirectionalPixelView,variant?:number)=>string;
const W=96,H=112;
function cells(actor:PixelActor,view:DirectionalPixelView='e',variant=0){
  const frames:string[][]=[];
  const ctx={fillStyle:'',imageSmoothingEnabled:true,save(){},restore(){},translate(){
    frames.push(Array<string>(W*H).fill(''));
  },fillRect(x:number,y:number,w:number,h:number){
    if(![x,y,w,h].every(Number.isInteger)||x<0||y<0||w<=0||h<=0||x+w>W||y+h>H)
      throw Error('Native paint escaped its cell: '+[x,y,w,h].join(','));
    const frame=frames.at(-1)!;
    for(let row=y;row<y+h;row++)frame.fill(this.fillStyle,row*W+x,row*W+x+w);
  }};
  const canvas={width:0,height:0,getContext:()=>ctx};
  vi.stubGlobal('document',{createElement:()=>canvas});
  render(actor,view,undefined,undefined,2,variant);
  expect([canvas.width,canvas.height,frames.length]).toEqual([384,1120,40]);
  return frames;
}
function mixedAlpha(pixels:string[]){
  let mixed=0;
  for(let y=0;y<H;y+=2)for(let x=0;x<W;x+=2){
    const block=[pixels[y*W+x],pixels[y*W+x+1],pixels[(y+1)*W+x],pixels[(y+1)*W+x+1]].map(Boolean);
    if(block.some(Boolean)&&!block.every(Boolean))mixed++;
  }
  return mixed;
}
afterEach(()=>vi.unstubAllGlobals());

describe('#399 V6 enemy rig contract',()=>{
  it('renders three distinct bandit fighter weapons at the same idle pose',()=>{
    const variants=[0,1,2].map(v=>cells('banditFighter','s',v)[0]!.join(','));
    expect(new Set(variants).size,'fighter variants share the same fixed weapon').toBe(3);
  });
  it('renders a living archer rather than skeleton facial anatomy',()=>{
    const human=cells('banditArcher','s')[0]!;
    const bone=cells('skeletonArcher','s')[0]!;
    expect(bone.includes('#d8cba9')).toBe(true);
    expect(human.includes('#d8cba9'),'living archer incorrectly uses bone anatomy').toBe(false);
  });
  it('articulates alternating spider steps at equal body bob',()=>{
    const frames=cells('spider','se');
    // Run row, frames 0 and 2 have equal bob in the V5 painter.
    expect(frames[8]!.join(','),'spider gait is frozen at equal bob').not.toBe(frames[10]!.join(','));
  });
  it('has a tapered native wolf contour rather than a block-upscaled silhouette',()=>{
    expect(mixedAlpha(cells('wolf','e')[0]!),'wolf lacks native silhouette contour').toBeGreaterThan(20);
  });
  it('preserves planted idle and original logical atlas dimensions',()=>{
    const frames=cells('wolf','s');
    expect(frames[1]).toEqual(frames[0]);
    expect(frames[2]).toEqual(frames[0]);
    expect(frames[3]).toEqual(frames[0]);
  });
  it('separates fighter variant keys without multiplying other actor types',()=>{
    expect(new Set([0,1,2].map(v=>key('banditFighter','s',v))).size,'fighter variant keys collide').toBe(3);
    expect(key('banditFighter','s',99)).toBe(key('banditFighter','s',0));
    expect(key('banditFighter','s',NaN)).toBe(key('banditFighter','s',0));
  });
  it('keeps canonical default and non-fighter texture keys stable',()=>{
    expect(key('banditFighter','s',0)).toBe('ar-pixel-banditFighter-iso-s');
    expect(key('wolf','e',2)).toBe('ar-pixel-wolf-iso-e');
  });
});

describe('#399 V6 reusable recipe coverage',()=>{
  it('uses only three deterministic shield-bearing melee variants for any enemy identity',()=>{
    const names=Array.from({length:60},(_,i)=>'population-bandit-'+i);
    const variants=names.map(id=>enemyRigVariant('banditFighter',id));
    expect(new Set(variants)).toEqual(new Set([0,1,2]));
    expect(names.map(id=>enemyRigVariant('banditFighter',id))).toEqual(variants);
    expect(names.map(id=>enemyRigVariant('banditArcher',id))).toEqual(Array(60).fill(0));
    expect(enemyRigVariant('banditFighter','')).toBe(0);
    expect([0,1,2].map(v=>enemyRigRecipe('banditFighter',v))).toMatchObject([
      {family:'humanoid',main:'SWORD',off:'SHIELD'},
      {family:'humanoid',main:'AXE',off:'SHIELD'},
      {family:'humanoid',main:'MACE',off:'SHIELD'}
    ]);
    expect(enemyRigRecipe('banditArcher')).toMatchObject({family:'humanoid',head:'hood',main:'BOW',off:'empty'});
    expect(enemyRigRecipe('skeletonArcher')).toMatchObject({family:'humanoid',head:'skull',main:'BOW'});
    expect(enemyRigRecipe('WARRIOR')).toBeUndefined();
  });

  it('keeps all extra fighter variants bounded and idle planted in all five native views',()=>{
    for(const view of ['s','se','e','ne','n'] as const)for(const variant of [1,2]){
      const frames=cells('banditFighter',view,variant);
      expect(frames.slice(1,4).every(f=>f.every((c,i)=>c===frames[0]![i]))).toBe(true);
      expect(frames.every(f=>f.some(Boolean))).toBe(true);
    }
    expect(Object.keys(ENEMY_RIG_RECIPES)).toHaveLength(16);
  });
});
