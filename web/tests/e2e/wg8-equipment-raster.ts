// MIT — branch-only readback of actual composited Chromium pixels (#399 V4).
import {expect,type Locator,type Page,type TestInfo} from '@playwright/test';
import {mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import type {ClassId} from '../../src/game/data/classes';
import type {HeroHands} from '../../src/game/phaser/heroHandArt';
import type {HeroArmor} from '../../src/game/phaser/heroArmorArt';
import type {DirectionalPixelView} from '../../src/game/phaser/isometricActorFacing';
import {renderPixelAtlas,PIXEL_FRAME_WIDTH as W,PIXEL_FRAME_HEIGHT as H} from '../../src/game/phaser/pixelSpriteAtlas';
import {groundLootPixels,GROUND_LOOT_WIDTH,GROUND_LOOT_HEIGHT,type GroundLootKind} from '../../src/game/phaser/groundLootArt';
import {projectIsometric} from '../../src/game/phaser/isometricProjection';
import {heroPoint} from './iso-input';

type Point={x:number;y:number};
type Sample={x:number;y:number;rgb:number[]};
type SampleGroup={name:string;samples:Sample[];minimum:number};
const rgb=(color:string)=>[1,3,5].map(i=>Number.parseInt(color.slice(i,i+2),16));

async function geometry(canvas:Locator){
  return canvas.evaluate(node=>{
    const e=node as HTMLCanvasElement,box=e.getBoundingClientRect();
    const [x,y]=(e.dataset.cameraViewOrigin??'').split(',').map(Number);
    const [ox,oy]=(e.dataset.projectionOrigin??'').split(',').map(Number);
    const zoom=Number(e.dataset.cameraZoom);
    const sx=box.width/e.width*zoom,sy=box.height/e.height*zoom;
    if(![x,y,ox,oy,sx,sy].every(Number.isFinite)||!(sx>0&&sy>0))throw Error('Missing live canvas geometry');
    return {x:x!,y:y!,origin:{x:ox!,y:oy!},sx,sy,left:box.left,top:box.top};
  });
}
async function settled(page:Page,canvas:Locator){
  await expect.poll(async()=>{
    const a=await geometry(canvas),p=await heroPoint(page);
    await page.waitForTimeout(300);
    const b=await geometry(canvas),q=await heroPoint(page);
    return Math.hypot(a.x-b.x,a.y-b.y)<.03&&Math.hypot(p.x-q.x,p.y-q.y)<.03
      &&a.sx===b.sx&&a.sy===b.sy;
  },{timeout:12000,message:'Wait for actual hero/camera to settle, not an arbitrary frame'}).toBe(true);
  return geometry(canvas);
}

/** Record only the first idle cell from the real production drawing code.
 * The fake document exists only in this Node test worker, never in the game.
 * Paint order is respected: later armor/hand rectangles replace earlier ones. */
function idlePixels(actor:ClassId,view:DirectionalPixelView,hands:HeroHands,armor:HeroArmor,flip:boolean){
  const pixels=new Map<number,string>();let cell=-1;
  const ctx={fillStyle:'',imageSmoothingEnabled:true,save(){},restore(){},translate(){cell++;},
    fillRect(x:number,y:number,w:number,h:number){
      if(cell!==0)return;
      for(let py=y;py<y+h;py++)for(let px=x;px<x+w;px++)
        pixels.set(py*W+(flip?W-1-px:px),this.fillStyle);
    }};
  const original=Object.getOwnPropertyDescriptor(globalThis,'document');
  Object.defineProperty(globalThis,'document',{configurable:true,value:{createElement:()=>({width:0,height:0,getContext:()=>ctx})}});
  try{renderPixelAtlas(actor,view,hands,armor);}
  finally{
    if(original)Object.defineProperty(globalThis,'document',original);
    else Reflect.deleteProperty(globalThis,'document');
  }
  return pixels;
}
function samples(pixels:Map<number,string>,width:number):Sample[]{
  return [...pixels].map(([i,color])=>({x:i%width,y:Math.floor(i/width),rgb:rgb(color)}));
}
function heroGroups(actor:ClassId,view:DirectionalPixelView,hands:HeroHands,armor:HeroArmor,flip:boolean,checkHands=false,checkLimbs=false):SampleGroup[]{
  const actual=idlePixels(actor,view,hands,armor,flip);
  const groups:SampleGroup[]=[{name:'whole hero',samples:samples(actual,W),minimum:.70}];
  for(const slot of ['helmet','chest'] as const){
    const alternative:HeroArmor=slot==='helmet'
      ?{...armor,helmet:armor.helmet==='helm'?'empty':'helm'}
      :{...armor,chest:armor.chest==='hauberk'?'empty':'hauberk'};
    const other=idlePixels(actor,view,hands,alternative,flip);
    const different=new Map([...actual].filter(([i,color])=>other.get(i)!==color));
    expect(different.size,slot+' must alter visible source pixels').toBeGreaterThan(20);
    groups.push({name:slot+' distinguishing pixels',samples:samples(different,W),minimum:.60});
  }
  if(checkLimbs){
    for(const slot of ['gloves','boots'] as const){
      const otherArmor:HeroArmor={...armor};
      // Copy the same source armor and toggle only the tested art family.
      const {gloves,boots,...base}=otherArmor;
      const comparison:HeroArmor=slot==='gloves'
        ?{...base,...(boots?{boots}:{}),...(gloves?{}:{gloves:'gauntlets' as const})}
        :{...base,...(gloves?{gloves}:{}),...(boots?{}:{boots:'greaves' as const})};
      const other=idlePixels(actor,view,hands,comparison,flip);
      const different=new Map([...actual].filter(([i,color])=>other.get(i)!==color));
      expect(different.size,slot+' must alter visible source pixels').toBeGreaterThan(5);
      groups.push({name:slot+' distinguishing pixels',samples:samples(different,W),minimum:.60});
    }
  }
  if(checkHands){
    // Compare the visible pixels which distinguish each actual hand state
    // from a deliberate counterfactual, independently of total body match.
    for(const slot of ['main','off'] as const){
      const alternative:HeroHands={...hands,[slot]:hands[slot]==='empty'?(slot==='main'?'SWORD':'SHIELD'):'empty'};
      const other=idlePixels(actor,view,alternative,armor,flip);
      const different=new Map([...actual].filter(([i,color])=>other.get(i)!==color));
      expect(different.size,slot+' must alter visible source pixels').toBeGreaterThan(5);
      groups.push({name:slot+' distinguishing pixels',samples:samples(different,W),minimum:.60});
    }
  }
  return groups;
}

/** Decode the actual screenshot only; no new game GL context or changes to
 * the runtime. Allow a small shared rounding offset for all sample groups,
 * never an independently chosen position for each piece of armor. */
async function observe(page:Page,canvas:Locator,info:TestInfo,stage:string,foot:Point,
  width:number,height:number,originY:number,variants:SampleGroup[][],camera:Awaited<ReturnType<typeof geometry>>,absent=false){
  const p=projectIsometric(foot,0,camera.origin);
  const x=camera.left+(p.x-camera.x)*camera.sx;
  const y=camera.top+(p.y-camera.y)*camera.sy;
  const left=x-width*.5*camera.sx,top=y-height*originY*camera.sy;
  const clip={x:Math.floor(left)-4,y:Math.floor(top)-4,width:Math.ceil(width*camera.sx)+10,height:Math.ceil(height*camera.sy)+10};
  const viewport=page.viewportSize()!;
  expect(clip.x).toBeGreaterThanOrEqual(0);expect(clip.y).toBeGreaterThanOrEqual(0);
  expect(clip.x+clip.width).toBeLessThanOrEqual(viewport.width);
  expect(clip.y+clip.height).toBeLessThanOrEqual(viewport.height);
  expect(await canvas.evaluate((node,p)=>document.elementFromPoint(p.x,p.y)===node,{x,y:y-height*originY*.5*camera.sy})).toBe(true);
  // A body attachment alone is not persisted by the list reporter. Write
  // both actual PNGs to an explicit directory outside Playwright's cleaned
  // per-test output tree, then attach those paths. CI verifies the count.
  const directory=resolve('wg8-equipment-screenshots',info.title.replace(/[^a-zA-Z0-9]+/g,'-'));
  await mkdir(directory,{recursive:true});
  const cropPath=resolve(directory,stage+'-crop.png');
  const scenePath=resolve(directory,stage+'-scene.png');
  const png=await page.screenshot({clip,scale:'css',path:cropPath});
  await canvas.screenshot({path:scenePath});
  await info.attach(stage+'-crop',{path:cropPath,contentType:'image/png'});
  await info.attach(stage+'-scene',{path:scenePath,contentType:'image/png'});
  const result=await page.evaluate(async({data,variants,sx,sy,left,top})=>{
    const bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0));
    const image=await createImageBitmap(new Blob([bytes],{type:'image/png'}));
    const copy=document.createElement('canvas');copy.width=image.width;copy.height=image.height;
    const ctx=copy.getContext('2d')!;ctx.drawImage(image,0,0);image.close();
    const pixels=ctx.getImageData(0,0,copy.width,copy.height).data;
    let best:{variant:number;dx:number;dy:number;groups:{name:string;ratio:number;minimum:number;count:number}[];score:number}|undefined;
    for(const [variant,groups] of variants.entries()){
      for(let dy=-3;dy<=3;dy++)for(let dx=-3;dx<=3;dx++){
        const ratios=groups.map(group=>{
          let matches=0;
          for(const s of group.samples){
            const px=Math.floor(left+(s.x+.5)*sx+dx),py=Math.floor(top+(s.y+.5)*sy+dy);
            if(px<0||py<0||px>=copy.width||py>=copy.height)continue;
            const i=(py*copy.width+px)*4;
            if(s.rgb.every((v,c)=>Math.abs(pixels[i+c]!-v)<=10))matches++;
          }
          return {name:group.name,ratio:matches/group.samples.length,minimum:group.minimum,count:group.samples.length};
        });
        const score=Math.min(...ratios.map(g=>g.ratio/g.minimum));
        if(!best||score>best.score)best={variant,dx,dy,groups:ratios,score};
      }
    }
    return best!;
  },{data:png.toString('base64'),variants,sx:camera.sx,sy:camera.sy,left:left-clip.x,top:top-clip.y});
  console.log('WG8_EQUIPMENT_RASTER '+JSON.stringify({stage,absent,foot,scale:[camera.sx,camera.sy],...result}));
  for(const group of result.groups){
    if(absent)expect(group.ratio,stage+' filtered silhouette must be absent').toBeLessThan(.50);
    else expect(group.ratio,stage+' '+group.name).toBeGreaterThanOrEqual(group.minimum);
  }
  return result;
}

export async function observeHeroArmor(page:Page,canvas:Locator,info:TestInfo,stage:string,actor:ClassId,hands:HeroHands,armor:HeroArmor,checkHands=false,checkLimbs=false){
  const camera=await settled(page,canvas);
  const foot=await heroPoint(page);
  const key=await canvas.getAttribute('data-hero-hand-art');
  const view=key?.split('-').at(-1) as DirectionalPixelView;
  expect(['s','se','e','ne','n']).toContain(view);
  const variants=(view==='s'||view==='n'?[false]:[false,true]).map(flip=>heroGroups(actor,view,hands,armor,flip,checkHands,checkLimbs));
  return observe(page,canvas,info,stage,foot,W,H,.9,variants,camera);
}
export async function observeGroundLoot(page:Page,canvas:Locator,info:TestInfo,stage:string,foot:Point,kind:GroundLootKind,absent=false){
  const camera=await settled(page,canvas);
  const pixels=new Map<number,string>();
  for(const p of groundLootPixels(kind))
    for(let dy=0;dy<2;dy++)for(let dx=0;dx<2;dx++)
      pixels.set((p.y+dy)*GROUND_LOOT_WIDTH+p.x+dx,p.color);
  return observe(page,canvas,info,stage,foot,GROUND_LOOT_WIDTH,GROUND_LOOT_HEIGHT,.5,
    [[{name:kind,samples:samples(pixels,GROUND_LOOT_WIDTH),minimum:.70}]],camera,absent);
}
