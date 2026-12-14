// MIT — compare the actual native rig painter through both Canvas sinks.
// No expected pixels are regenerated from a second art implementation:
// the reference is the existing ordered opaque fillRect API.
import {afterEach,describe,expect,it,vi} from 'vitest';
import {renderPixelAtlas,PIXEL_ACTOR_LOOKS,type PixelActor} from '../../src/game/phaser/pixelSpriteAtlas';
import type {DirectionalPixelView} from '../../src/game/phaser/isometricActorFacing';

const W=384,H=1120;
const little=new Uint8Array(new Uint32Array([1]).buffer)[0]===1;
function packed(color:string){
  if(!/^#[0-9a-f]{6}$/i.test(color))throw Error('Non-opaque source color '+color);
  const c=Number.parseInt(color.slice(1),16),r=c>>>16,g=(c>>>8)&255,b=c&255;
  return little?(0xff000000|(b<<16)|(g<<8)|r)>>>0:((r<<24)|(g<<16)|(b<<8)|255)>>>0;
}
function capture(actor:PixelActor,view:DirectionalPixelView,variant:number,bulk:boolean){
  const pixels=new Uint32Array(W*H),stack:number[][]=[];
  let ox=0,oy=0,rects=0,uploads=0;
  const colors=new Map<string,number>();
  const ctx={fillStyle:'',imageSmoothingEnabled:true,
    save(){stack.push([ox,oy]);},
    restore(){[ox,oy]=stack.pop()! as [number,number];},
    translate(x:number,y:number){ox+=x;oy+=y;},
    fillRect(x:number,y:number,w:number,h:number){
      if(![x,y,w,h].every(Number.isInteger)||x<0||y<0||w<=0||h<=0||ox+x+w>W||oy+y+h>H)
        throw Error('Unbounded native span');
      rects++;
      let color=colors.get(this.fillStyle);
      if(color===undefined){color=packed(this.fillStyle);colors.set(this.fillStyle,color);}
      for(let j=oy+y;j<oy+y+h;j++)pixels.fill(color,j*W+ox+x,j*W+ox+x+w);
    },
    ...(bulk?{
      createImageData(w:number,h:number){return {width:w,height:h,data:new Uint8ClampedArray(w*h*4)};},
      putImageData(image:ImageData,x:number,y:number){
        expect([image.width,image.height,x,y]).toEqual([W,H,0,0]);uploads++;
        pixels.set(new Uint32Array(image.data.buffer,image.data.byteOffset,image.data.byteLength/4));
      }
    }:{})
  };
  const canvas={width:0,height:0,getContext:()=>ctx};
  vi.stubGlobal('document',{createElement:()=>canvas});
  expect(renderPixelAtlas(actor,view,undefined,undefined,2,variant)).toBe(canvas);
  expect([canvas.width,canvas.height]).toEqual([W,H]);
  return {pixels,rects,uploads};
}
afterEach(()=>vi.unstubAllGlobals());

describe('#399 P1 native raster budget',()=>{
  it('uploads the complete atlas once instead of issuing thousands of small Canvas commands',()=>{
    const baseline=capture('banditFighter','se',1,false);
    const fast=capture('banditFighter','se',1,true);
    expect(baseline.rects).toBeGreaterThan(1000);
    expect(fast.uploads,'native rig misses bulk raster upload').toBe(1);
    expect(fast.rects).toBe(0);
    expect(Buffer.compare(Buffer.from(fast.pixels.buffer),Buffer.from(baseline.pixels.buffer))).toBe(0);
  });

  it.each(Object.keys(PIXEL_ACTOR_LOOKS).filter(k=>!/^[A-Z]+$/.test(k)) as PixelActor[])(
    'preserves every %s native pixel in all views and bounded variants',actor=>{
      for(const view of ['s','se','e','ne','n'] as const)for(const variant of actor==='banditFighter'?[0,1,2]:[0]){
        const before=capture(actor,view,variant,false),after=capture(actor,view,variant,true);
        expect(Buffer.compare(Buffer.from(after.pixels.buffer),Buffer.from(before.pixels.buffer)),
          actor+'/'+view+'/'+variant+' changed native pixels').toBe(0);
      }
    },30000);
});
