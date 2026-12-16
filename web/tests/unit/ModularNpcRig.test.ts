// MIT — V6b2, actual production native NPC painter and bounded static textures.
import {afterEach,describe,expect,it,vi} from 'vitest';
import {NPC_VISUAL_PRESETS,npcRigRecipe,npcPixels,renderNpcTexture} from '../../src/game/phaser/npcVisuals';
import * as rig from '../../src/game/phaser/organicActorRig';
const W=96,H=112;
function capture(preset:typeof NPC_VISUAL_PRESETS[number],scale:1|2=2){
  const w=48*scale,h=56*scale,pixels=Array<string>(w*h).fill('');
  const ctx={fillStyle:'',imageSmoothingEnabled:true,fillRect(x:number,y:number,rw:number,rh:number){
    expect([x,y,rw,rh].every(Number.isInteger)).toBe(true);
    expect(x>=0&&y>=0&&x+rw<=w&&y+rh<=h&&rw>0&&rh>0).toBe(true);
    for(let row=y;row<y+rh;row++)pixels.fill(this.fillStyle,row*w+x,row*w+x+rw);
  }};
  const canvas={width:0,height:0,getContext:()=>ctx};
  vi.stubGlobal('document',{createElement:()=>canvas});
  expect(renderNpcTexture(preset,scale)).toBe(canvas);
  expect([canvas.width,canvas.height]).toEqual([w,h]);
  expect(ctx.imageSmoothingEnabled).toBe(false);
  return pixels;
}
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();});
describe('V6b2 profession NPC rig',()=>{
  it('uses the shared humanoid renderer for all 13 living presets, not the waystone or legacy preview',()=>{
    const spy=vi.spyOn(rig,'paintOrganicActor');
    for(const preset of NPC_VISUAL_PRESETS){
      const recipe=npcRigRecipe(preset);
      if(preset==='waystone')expect(recipe).toBeUndefined();
      else expect(recipe).toMatchObject({family:'humanoid',main:'empty',off:'empty',civilian:{prop:expect.any(String),hair:expect.any(String)}});
      capture(preset);
    }
    expect(spy).toHaveBeenCalledTimes(13);
    for(const [,recipe,,animation,frame,view] of spy.mock.calls){
      expect(recipe.family).toBe('humanoid');expect([animation,frame,view]).toEqual(['idle',0,'se']);
    }
    capture('smith',1);expect(spy).toHaveBeenCalledTimes(13);
  });
  it('renders distinct deterministic native civilian silhouettes with feet near the existing anchor',()=>{
    const silhouettes=new Set<string>();
    for(const preset of NPC_VISUAL_PRESETS){
      const pixels=capture(preset);
      expect(capture(preset)).toEqual(pixels);
      const mask=pixels.map(Boolean);
      silhouettes.add(mask.join(''));
      expect(mask.slice(92*W,104*W).some(Boolean),preset).toBe(true);
      expect(mask.slice(108*W).some(Boolean),preset).toBe(false);
      let mixed=0;
      for(let y=0;y<H;y+=2)for(let x=0;x<W;x+=2){
        const block=[mask[y*W+x],mask[y*W+x+1],mask[(y+1)*W+x],mask[(y+1)*W+x+1]];
        if(block.some(Boolean)&&!block.every(Boolean))mixed++;
      }
      if(preset!=='waystone')expect(mixed,preset).toBeGreaterThan(8);
    }
    expect(silhouettes.size).toBe(NPC_VISUAL_PRESETS.length);
  });
  it('keeps 1x legacy pixels unchanged and professional props separate from combat equipment',()=>{
    const before=Array<string>(48*56).fill('');
    for(const p of npcPixels('smith'))for(let y=p.y;y<p.y+p.h;y++)before.fill(p.color,y*48+p.x,y*48+p.x+p.w);
    expect(capture('smith',1)).toEqual(before);
    expect(npcRigRecipe('smith')?.civilian?.prop).toBe('hammer');
    expect(npcRigRecipe('healer')?.civilian?.prop).toBe('staff');
    expect(npcRigRecipe('keeper')?.civilian?.prop).toBe('keys');
  });
});
