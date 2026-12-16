// MIT — diagnostic only. Reference rig is copied from the exact accepted SHA.
import {describe,expect,it,vi} from 'vitest';
import * as painter from '../../src/game/phaser/rigPixelPainter';
import {paintOrganicActor as baseline} from '../../src/game/phaser/materialReferenceRig';
import {paintOrganicActor as candidate} from '../../src/game/phaser/organicActorRig';
import {enemyRigRecipe} from '../../src/game/phaser/actorRigRecipes';
import {PIXEL_ACTOR_LOOKS,PIXEL_ANIMATIONS} from '../../src/game/phaser/pixelSpriteAtlas';
import type {DirectionalPixelView} from '../../src/game/phaser/isometricActorFacing';
type Actor='wolf'|'corruptedBoar'|'spider';
function trace(paint:typeof candidate,actor:Actor,view:DirectionalPixelView,animation:typeof PIXEL_ANIMATIONS[number],frame:number){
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
  try{paint({fillStyle:'',fillRect(){}},enemyRigRecipe(actor)!,PIXEL_ACTOR_LOOKS[actor],animation,frame,view);}
  finally{spy.mockRestore();}
  return events;
}
describe('V6c2a exact original anatomical and cue geometry',()=>{
  it.each(['wolf','corruptedBoar','spider'] as const)('%s preserves the complete original geometry sequence in all 200 cells',actor=>{
    let cells=0;
    for(const view of ['s','se','e','ne','n'] as const)for(const animation of PIXEL_ANIMATIONS)for(let frame=0;frame<4;frame++){
      const before=trace(baseline,actor,view,animation,frame),after=trace(candidate,actor,view,animation,frame);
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
      else expect(extra).toBeGreaterThan(0);
      cells++;
    }
    expect(cells).toBe(200);
  });
});
