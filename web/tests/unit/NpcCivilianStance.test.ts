// MIT — V6c1: civilian-only geometry, actual organic painter.
import {afterEach,describe,expect,it,vi} from 'vitest';
import {NPC_VISUAL_PRESETS,npcRigRecipe,renderNpcTexture} from '../../src/game/phaser/npcVisuals';
import * as painter from '../../src/game/phaser/rigPixelPainter';
import type {RigPoint} from '../../src/game/phaser/rigPixelPainter';

function trace(preset:typeof NPC_VISUAL_PRESETS[number]){
  const ellipses:{x:number;y:number;rx:number;ry:number}[]=[],limbs:{a:RigPoint;b:RigPoint;ra:number;rb:number}[]=[];
  const original=painter.createRigPixelPainter;
  const spy=vi.spyOn(painter,'createRigPixelPainter').mockImplementation((...args)=>{
    const actual=original(...args);
    return {...actual,ellipse(color,x,y,rx,ry){ellipses.push({x,y,rx,ry});actual.ellipse(color,x,y,rx,ry);},
      limb(color,a,b,ra,rb){limbs.push({a,b,ra,rb});actual.limb(color,a,b,ra,rb);}};
  });
  const canvas={width:0,height:0,getContext:()=>({fillStyle:'',imageSmoothingEnabled:true,fillRect(){}})};
  vi.stubGlobal('document',{createElement:()=>canvas});
  try{renderNpcTexture(preset,2);}finally{spy.mockRestore();}
  return {ellipses,limbs};
}
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();});
describe('V6c1 civilian tailoring and pose',()=>{
  it('assigns the thirteen existing professions bounded distinct non-combat poses',()=>{
    const modes=NPC_VISUAL_PRESETS.filter(p=>p!=='waystone').map(p=>npcRigRecipe(p)?.civilian?.stance);
    expect(new Set(modes)).toEqual(new Set(['formal','upright','relaxed','working']));
    expect(npcRigRecipe('warden')?.civilian?.stance).toBe('formal');
    expect(npcRigRecipe('smith')?.civilian?.stance).toBe('working');
    expect(npcRigRecipe('resident-lio')?.civilian?.stance).toBe('relaxed');
  });
  it('retains the Warden shoulder treatment but removes oversized pads from civilians',()=>{
    const pads=(preset:typeof NPC_VISUAL_PRESETS[number])=>trace(preset).ellipses.filter(e=>e.y>15&&e.y<25&&Math.abs(e.rx-3.1)<1e-6&&Math.abs(e.ry-3)<1e-6);
    expect(pads('warden')).toHaveLength(2);
    expect(pads('resident-mira')).toHaveLength(0);
  });
  it('uses distinct hand placements on medium-build working and relaxed poses',()=>{
    const grip=(preset:typeof NPC_VISUAL_PRESETS[number])=>trace(preset).ellipses.filter(e=>e.rx===1.85&&e.ry===1.8).map(e=>[e.x,e.y]);
    const smith=grip('village-smith'),mira=grip('resident-mira');
    expect(smith).toHaveLength(2);expect(mira).toHaveLength(2);
    expect(smith).not.toEqual(mira);
    expect(Math.min(...smith.map(p=>p[1]!))).toBeLessThan(Math.min(...mira.map(p=>p[1]!)));
  });
});
