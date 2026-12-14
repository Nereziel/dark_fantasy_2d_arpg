// MIT — V6b1: real native hero raster and actual anatomical paint inputs.
import {afterEach,describe,expect,it,vi} from 'vitest';
import {renderPixelAtlas,PIXEL_ACTOR_LOOKS,PIXEL_ANIMATIONS,type PixelActor,type PixelAnimation} from '../../src/game/phaser/pixelSpriteAtlas';
import {HERO_GLYPH_CLASSES} from '../../src/game/phaser/classCombatGlyphs';
import {WEAPON_TYPES,type WeaponType} from '../../src/game/items/itemCatalog';
import type {DirectionalPixelView} from '../../src/game/phaser/isometricActorFacing';
import type {HeroHands} from '../../src/game/phaser/heroHandArt';
import type {HeroArmor} from '../../src/game/phaser/heroArmorArt';
import * as painter from '../../src/game/phaser/rigPixelPainter';
import type {RigPoint} from '../../src/game/phaser/rigPixelPainter';
import {pixelTone} from '../../src/game/phaser/nativePixelArt';
const views=['s','se','e','ne','n'] as const;
const bare:HeroArmor={helmet:'empty',chest:'empty'};
const all:HeroArmor={helmet:'helm',chest:'hauberk',gloves:'gauntlets',boots:'greaves'};
const empty:HeroHands={main:'empty',off:'empty'};
const row=(animation:PixelAnimation,frame=0)=>PIXEL_ANIMATIONS.indexOf(animation)*4+frame;
const W=96,H=112;
type Trace={polys:{color:string;points:readonly RigPoint[]}[];limbs:{color:string;a:RigPoint;b:RigPoint;ra:number;rb:number}[];ellipses:{color:string;x:number;y:number;rx:number;ry:number}[]};
function capture(actor:PixelActor,view:DirectionalPixelView,hands?:HeroHands,armor?:HeroArmor,scale:1|2=2){
  const frames:string[][]=[],traces:Trace[]=[];
  const w=W*scale/2,h=H*scale/2;
  const ctx={fillStyle:'',imageSmoothingEnabled:true,save(){},restore(){},translate(){frames.push(Array<string>(w*h).fill(''));},
    fillRect(x:number,y:number,width:number,height:number){
      if(![x,y,width,height].every(Number.isInteger)||x<0||y<0||width<=0||height<=0||x+width>w||y+height>h)throw Error('Escaped atlas cell');
      const f=frames.at(-1)!;
      for(let j=y;j<y+height;j++)f.fill(this.fillStyle,j*w+x,j*w+x+width);
    }};
  const canvas={width:0,height:0,getContext:()=>ctx};
  vi.stubGlobal('document',{createElement:()=>canvas});
  const real=painter.createRigPixelPainter;
  const spy=vi.spyOn(painter,'createRigPixelPainter').mockImplementation((...args)=>{
    const actual=real(...args),t:Trace={polys:[],limbs:[],ellipses:[]};traces.push(t);
    return {...actual,
      poly(color,points){t.polys.push({color,points});actual.poly(color,points);},
      limb(color,a,b,ra,rb){t.limbs.push({color,a,b,ra,rb});actual.limb(color,a,b,ra,rb);},
      ellipse(color,x,y,rx,ry){t.ellipses.push({color,x,y,rx,ry});actual.ellipse(color,x,y,rx,ry);}
    };
  });
  try{renderPixelAtlas(actor,view,hands,armor,scale);}finally{spy.mockRestore();}
  expect([canvas.width,canvas.height,frames.length]).toEqual([w*4,h*10,40]);
  return {frames,traces};
}
function native(actor:PixelActor,view:DirectionalPixelView,hands:HeroHands,armor=bare){
  const art=capture(actor,view,hands,armor);
  expect(art.traces.length,'explicit equipped hero bypasses shared articulated painter').toBe(40);
  return art;
}
const midpoint=(a:RigPoint,b:RigPoint)=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2});
const distance=(a:RigPoint,b:RigPoint)=>Math.hypot(a.x-b.x,a.y-b.y);
const gripCenters=(t:Trace,skin:string)=>t.ellipses.filter(e=>e.color===skin&&e.rx===1.45&&e.ry===1.4)
  .map(e=>({x:e.x+.25,y:e.y+.2}));
function checkHands(t:Trace,anchors:RigPoint[],skin:string,label:string){
  const hands=gripCenters(t,skin);
  expect(hands.length,label).toBeGreaterThanOrEqual(2);
  expect(anchors.length,label).toBe(2);
  for(const anchor of anchors)expect(Math.min(...hands.map(h=>distance(h,anchor))),label+' hand misses actual weapon anchor').toBeLessThan(.08);
  expect(distance(anchors[0]!,anchors[1]!),label+' grips collapse').toBeGreaterThan(.1);
  // Distinct wrists, not a single coincident hand satisfying both contacts.
  expect(hands.some((a,i)=>hands.some((b,j)=>i!==j&&distance(a,anchors[0]!)<.08&&distance(b,anchors[1]!)<.08)),label).toBe(true);
}
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();});
describe('#399 V6b1 shared humanoid hero rigs',()=>{
  it('renders all six actual equipped classes with planted idle and alternating native gait',()=>{
    const idle=new Set<string>();
    for(const actor of HERO_GLYPH_CLASSES)for(const view of views){
      const {frames}=native(actor,view,empty);
      expect(frames.slice(1,4).every(f=>f.every((c,i)=>c===frames[0]![i]))).toBe(true);
      expect(frames[row('run',1)]!.join(','),actor+'/'+view+' identical swing phases').not.toBe(frames[row('run',3)]!.join(','));
      expect(frames.every(f=>f.some(Boolean))).toBe(true);
      if(view==='s')idle.add(frames[0]!.join(','));
    }
    expect(idle.size).toBe(6);
  },30000);
  it('keeps both actual wrists on two separated grips on every two-handed rigid weapon in all directions',()=>{
    const rigid=['GREATSWORD','GREATAXE','HAMMER','STAFF','CROSSBOW'] as const;
    for(const actor of ['WARRIOR','ROGUE'] as const)for(const weapon of rigid)for(const view of views){
      const {traces}=native(actor,view,{main:weapon,off:'empty'});
      for(const animation of ['idle','run','attack','cast','channel','block'] as const)for(let f=0;f<4;f++){
        const t=traces[row(animation,f)]!;
        const grips=t.limbs.filter(l=>l.color==='#523d30'&&l.ra===.95&&l.rb===.95).map(l=>midpoint(l.a,l.b));
        checkHands(t,grips,PIXEL_ACTOR_LOOKS[actor].skin,actor+'/'+weapon+'/'+view+'/'+animation+'/'+f);
      }
    }
  },60000);
  it('connects both bow hands to the wooden handle and actual nocked string in all views',()=>{
    for(const view of views){
      const {traces}=native('ROGUE',view,{main:'BOW',off:'empty'});
      for(const f of [0,1]){
        const t=traces[row('attack',f)]!;
        const handle=t.limbs.find(l=>l.color==='#523d30'&&l.ra===1&&l.rb===1)!;
        const lines=t.limbs.filter(l=>l.ra===.4&&l.rb===.4&&l.color===pixelTone('#a8b7bd',-.12));
        expect(handle).toBeDefined();expect(lines).toHaveLength(2);
        expect(distance(lines[0]!.b,lines[1]!.a)).toBeLessThan(1e-6);
        checkHands(t,[midpoint(handle.a,handle.b),lines[0]!.b],PIXEL_ACTOR_LOOKS.ROGUE.skin,'bow/'+view+'/'+f);
      }
    }
  });
  it('paints all four independent actual armor pieces on the rig and preserves equipped wrists',()=>{
    const parts:HeroArmor[]=[{...bare,helmet:'helm'},{...bare,chest:'hauberk'},{...bare,gloves:'gauntlets'},{...bare,boots:'greaves'}];
    for(const actor of ['WARRIOR','MAGE'] as const)for(const view of views){
      const hands={main:'GREATSWORD',off:'empty'} as const;
      const base=native(actor,view,hands);
      const armored=native(actor,view,hands,all);
      for(const piece of parts){
        const {frames}=native(actor,view,hands,piece);
        const diff=frames[0]!.filter((c,i)=>c!==base.frames[0]![i]).length;
        expect(diff,actor+'/'+view+'/'+JSON.stringify(piece)+' invisible armor').toBeGreaterThan(8);
        expect(frames[row('death',3)]!.join(','),'fallen armor disappears '+actor+'/'+view+'/'+JSON.stringify(piece)).not.toBe(base.frames[row('death',3)]!.join(','));
      }
      for(const f of [0,1,2,3]){
        const t=armored.traces[row('attack',f)]!;
        const grips=t.limbs.filter(l=>l.color==='#523d30'&&l.ra===.95&&l.rb===.95).map(l=>midpoint(l.a,l.b));
        checkHands(t,grips,'#8495a0','armored/'+actor+'/'+view+'/'+f);
      }
    }
  },60000);
  it('renders all fourteen real hand families as distinct native attachments',()=>{
    const pictures=new Set<string>();
    for(const type of Object.keys(WEAPON_TYPES) as WeaponType[]){
      const hand:HeroHands=WEAPON_TYPES[type].canMainHand?{main:type,off:'empty'}:{main:'empty',off:type};
      const {frames}=native('WARRIOR','se',hand);
      pictures.add(frames[0]!.join(','));
    }
    expect(pictures.size).toBe(14);
  });
  it('preserves implicit preview and low-resolution explicit art paths, and ignores hero gear for enemies',()=>{
    const hands={main:'SWORD',off:'SHIELD'} as const;
    expect(capture('WARRIOR','s',undefined,undefined).traces).toHaveLength(0);
    expect(capture('WARRIOR','s',hands,all,1).traces).toHaveLength(0);
    expect(capture('wolf','e',hands,all).frames).toEqual(capture('wolf','e').frames);
  });
  it('preserves class cast and hit cues at their real contact frames',()=>{
    const {frames}=native('WARRIOR','s',empty);
    for(const pose of ['cast','hit','channel'] as const){
      expect(frames[row(pose,0)]).not.toContain('#ffe4af');
      expect(frames[row(pose,1)]).toContain('#ffe4af');
      expect(frames[row(pose,2)]).toContain('#ffe4af');
      expect(frames[row(pose,3)]).not.toContain('#ffe4af');
    }
  });
});

describe('#399 V6b1 complete held silhouettes',()=>{
  it('keeps equipped hero raster clear of atlas cell boundaries in all poses and native directions',()=>{
    const clipped:string[]=[];
    for(const actor of ['WARRIOR','ROGUE'] as const)for(const type of Object.keys(WEAPON_TYPES) as WeaponType[])for(const view of views){
      const held:HeroHands=WEAPON_TYPES[type].canMainHand?{main:type,off:'empty'}:{main:'empty',off:type};
      const {frames}=native(actor,view,held);
      for(const [index,pixels] of frames.entries()){
        const edge=pixels.some((color,i)=>!!color&&(i%W===0||i%W===W-1||i<W||i>=W*(H-1)));
        if(edge)clipped.push(actor+'/'+type+'/'+view+'/'+PIXEL_ANIMATIONS[Math.floor(index/4)]+'-'+index%4);
      }
    }
    expect(clipped,'hero weapon silhouette reaches the clipped atlas edge').toEqual([]);
  },120000);
});
