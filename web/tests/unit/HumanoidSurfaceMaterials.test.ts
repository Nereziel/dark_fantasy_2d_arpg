// MIT — actual native production art, not a handcrafted sprite fixture.
import {afterEach,describe,expect,it,vi} from 'vitest';
import {PIXEL_ACTOR_LOOKS,PIXEL_ANIMATIONS,renderPixelAtlas} from '../../src/game/phaser/pixelSpriteAtlas';
import {pixelTone} from '../../src/game/phaser/nativePixelArt';
import type {DirectionalPixelView} from '../../src/game/phaser/isometricActorFacing';
const W=96,H=112,views=['s','se','e','ne','n'] as const;
const targets=['banditFighter','banditArcher','banditRogue','fanatic','cultMage','cultHealer','skeleton','skeletonArcher','skeletonMage','ghoul','zombie','crypt_lord','wraith'] as const;
const recipes=targets.flatMap(actor=>(actor==='banditFighter'?[0,1,2]:[0]).map(variant=>({actor,variant})));
type Target=typeof targets[number];
function capture(actor:Target,view:DirectionalPixelView,variant=0){
  const frames:string[][]=[];
  const ctx={fillStyle:'',imageSmoothingEnabled:true,save(){},restore(){},translate(){frames.push(Array<string>(W*H).fill(''));},
    fillRect(x:number,y:number,w:number,h:number){
      if(![x,y,w,h].every(Number.isInteger)||x<0||y<0||w<=0||h<=0||x+w>W||y+h>H)throw Error('Escaped native cell');
      const f=frames.at(-1)!;
      for(let row=y;row<y+h;row++)f.fill(this.fillStyle,row*W+x,row*W+x+w);
    }};
  const canvas={width:0,height:0,getContext:()=>ctx};
  vi.stubGlobal('document',{createElement:()=>canvas});
  expect(renderPixelAtlas(actor,view,undefined,undefined,2,variant)).toBe(canvas);
  expect([canvas.width,canvas.height,frames.length]).toEqual([384,1120,40]);
  return frames;
}
afterEach(()=>vi.unstubAllGlobals());
describe('V6c2b humanoid and specter surface materials',()=>{
  it.each(recipes)('$actor variant $variant has readable inset material in every view',({actor,variant})=>{
    const look=PIXEL_ACTOR_LOOKS[actor];
    const ink=pixelTone(look.highlight,.29);
    for(const view of views){
      const frames=capture(actor,view,variant);
      const idle=frames[0]!;
      expect(idle.filter(c=>c===ink).length,actor+'/'+view+' material detail').toBeGreaterThan(3);
      expect(frames.slice(1,4).every(f=>f.every((c,i)=>c===idle[i]))).toBe(true);
      const fallen=frames[PIXEL_ANIMATIONS.indexOf('death')*4+3]!;
      expect(fallen.includes(ink),actor+'/'+view+' final fallen unchanged').toBe(false);
      expect(frames.every(f=>f.some(Boolean))).toBe(true);
    }
  });
  it('keeps distinct fighter weapons and planted skeleton idle poses',()=>{
    const atlases=[0,1,2].map(variant=>capture('banditFighter','se',variant));
    expect(new Set(atlases.map(a=>a[0]!.join(','))).size).toBe(3);
    const frames=capture('skeleton','se'),run=PIXEL_ANIMATIONS.indexOf('run')*4;
    expect(frames[run+1]).not.toEqual(frames[run+3]);
  });
});
