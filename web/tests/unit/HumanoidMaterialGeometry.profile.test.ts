// MIT — diagnostic only. Reference rig is copied from the exact accepted SHA.
import {describe,expect,it,vi} from 'vitest';
import * as painter from '../../src/game/phaser/rigPixelPainter';
import {paintOrganicActor as baseline} from '../../src/game/phaser/materialReferenceRig';
import {paintOrganicActor as candidate} from '../../src/game/phaser/organicActorRig';
import {enemyRigRecipe} from '../../src/game/phaser/actorRigRecipes';
import {PIXEL_ACTOR_LOOKS,PIXEL_ANIMATIONS} from '../../src/game/phaser/pixelSpriteAtlas';
import type {DirectionalPixelView} from '../../src/game/phaser/isometricActorFacing';
const actors=['banditFighter','banditArcher','banditRogue','fanatic','cultMage','cultHealer','skeleton','skeletonArcher','skeletonMage','ghoul','zombie','crypt_lord','wraith'] as const;
type Actor=typeof actors[number];
const recipes=actors.flatMap(actor=>(actor==='banditFighter'?[0,1,2]:[0]).map(variant=>({actor,variant})));
function trace(paint:typeof candidate,actor:Actor,variant:number,view:DirectionalPixelView,animation:typeof PIXEL_ANIMATIONS[number],frame:number){
  const events:{kind:string;value:string}[]=[];
  const original=painter.createRigPixelPainter;
  const spy=vi.spyOn(painter,'createRigPixelPainter').mockImplementation((...args)=>{
    const actual=original(...args);
    const record=(kind:string,args:unknown[])=>events.push({kind,value:JSON.stringify(args)});
    return {...actual,poly(...args){record('poly',args);actual.poly(...args);},
      ellipse(...args){record('ellipse',args);actual.ellipse(...args);},
      limb(...args){record('limb',args);actual.limb(...args);},
      rect(...args){record('rect',args);actual.rect(...args);}};
  });
  try{paint({fillStyle:'',fillRect(){}},enemyRigRecipe(actor,variant)!,PIXEL_ACTOR_LOOKS[actor],animation,frame,view);}
  finally{spy.mockRestore();}
  return events;
}
describe('V6c2b exact original anatomical and cue geometry',()=>{
  it.each(recipes)('$actor variant $variant preserves original geometry in all 200 cells',({actor,variant})=>{
    let cells=0;
    for(const view of ['s','se','e','ne','n'] as const)for(const animation of PIXEL_ANIMATIONS)for(let frame=0;frame<4;frame++){
      const before=trace(baseline,actor,variant,view,animation,frame),after=trace(candidate,actor,variant,view,animation,frame);
      let index=0,extra=0;
      for(const event of after){
        const expected=before[index];
        if(expected&&expected.kind===event.kind&&expected.value===event.value){index++;continue;}
        expect(event.kind,actor+'/'+view+'/'+animation+'/'+frame+' added geometry').toBe('poly');
        extra++;
      }
      expect(index,actor+'/'+view+'/'+animation+'/'+frame+' original operations').toBe(before.length);
      expect(after[0]).toEqual(before[0]); // original shadow
      if(animation==='death'&&frame===3)expect(extra).toBe(0);
      else if(process.env.MATERIAL_BASELINE_ONLY==='1')expect(extra).toBe(0);
      else expect(extra).toBeGreaterThan(0);
      cells++;
    }
    expect(cells).toBe(200);
  });
});
