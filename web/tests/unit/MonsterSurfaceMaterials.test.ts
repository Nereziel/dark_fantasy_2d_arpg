// MIT — actual native production art, not a handcrafted sprite fixture.
import {afterEach,describe,expect,it,vi} from 'vitest';
import {PIXEL_ACTOR_LOOKS,PIXEL_ANIMATIONS,renderPixelAtlas} from '../../src/game/phaser/pixelSpriteAtlas';
import {pixelTone} from '../../src/game/phaser/nativePixelArt';
import type {DirectionalPixelView} from '../../src/game/phaser/isometricActorFacing';
const W=96,H=112,views=['s','se','e','ne','n'] as const;
const targets=['wolf','corruptedBoar','spider'] as const;
type Target=typeof targets[number];
function capture(actor:Target,view:DirectionalPixelView){
  const frames:string[][]=[];
  const ctx={fillStyle:'',imageSmoothingEnabled:true,save(){},restore(){},translate(){frames.push(Array<string>(W*H).fill(''));},
    fillRect(x:number,y:number,w:number,h:number){
      if(![x,y,w,h].every(Number.isInteger)||x<0||y<0||w<=0||h<=0||x+w>W||y+h>H)throw Error('Escaped native cell');
      const f=frames.at(-1)!;
      for(let row=y;row<y+h;row++)f.fill(this.fillStyle,row*W+x,row*W+x+w);
    }};
  const canvas={width:0,height:0,getContext:()=>ctx};
  vi.stubGlobal('document',{createElement:()=>canvas});
  expect(renderPixelAtlas(actor,view,undefined,undefined,2)).toBe(canvas);
  expect([canvas.width,canvas.height,frames.length]).toEqual([384,1120,40]);
  return frames;
}
afterEach(()=>vi.unstubAllGlobals());
describe('V6c2a species surface materials',()=>{
  it.each(targets)('%s uses actual material detail in every idle view, not only a flat palette',actor=>{
    const look=PIXEL_ACTOR_LOOKS[actor];
    const ink=pixelTone(look.highlight,actor==='wolf'?.23:actor==='corruptedBoar'?.31:.38);
    for(const view of views){
      const frames=capture(actor,view);
      const idle=frames[0]!;
      expect(idle.filter(c=>c===ink).length,actor+'/'+view+' material detail').toBeGreaterThan(3);
      expect(frames.slice(1,4).every(f=>f.every((c,i)=>c===idle[i]))).toBe(true);
      const fallen=frames[PIXEL_ANIMATIONS.indexOf('death')*4+3]!;
      expect(fallen.includes(ink),actor+'/'+view+' final fallen unchanged').toBe(false);
      expect(frames.every(f=>f.some(Boolean))).toBe(true);
    }
  });
  it('keeps the original alternating run phases and distinct final species silhouettes',()=>{
    const fallen=new Set<string>();
    for(const actor of targets){
      const frames=capture(actor,'se'),run=PIXEL_ANIMATIONS.indexOf('run')*4;
      expect(frames[run+1]).not.toEqual(frames[run+3]);
      fallen.add(frames.at(-1)!.map(Boolean).join(''));
    }
    expect(fallen.size).toBe(3);
  });
});
