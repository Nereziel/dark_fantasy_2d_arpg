// MIT — observable V6 enemy silhouettes using the real production atlas painter.
import {afterEach,describe,expect,it,vi} from 'vitest';
import {renderPixelAtlas,directionalPixelAtlasKey,PIXEL_ANIMATIONS,PIXEL_ACTOR_LOOKS,type PixelActor} from '../../src/game/phaser/pixelSpriteAtlas';
import * as rigPainter from '../../src/game/phaser/rigPixelPainter';
import {pixelTone} from '../../src/game/phaser/nativePixelArt';
import type {RigPoint} from '../../src/game/phaser/rigPixelPainter';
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
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();});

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


// Observe the actual geometry fed into the real scan converter. The wrapper
// delegates every draw call, so the geometry and raster both exercise production.
type Trace={polys:{color:string;points:readonly RigPoint[]}[];
  limbs:{color:string;a:RigPoint;b:RigPoint;ra:number;rb:number}[];
  ellipses:{color:string;x:number;y:number;rx:number;ry:number}[]};
function traceFrames(actor:PixelActor,view:DirectionalPixelView,variant=0){
  const traces:Trace[]=[];
  const original=rigPainter.createRigPixelPainter;
  const spy=vi.spyOn(rigPainter,'createRigPixelPainter').mockImplementation((...args)=>{
    const actual=original(...args);
    const trace:Trace={polys:[],limbs:[],ellipses:[]};traces.push(trace);
    return {...actual,
      poly(color,points){trace.polys.push({color,points});actual.poly(color,points);},
      limb(color,a,b,ra,rb){trace.limbs.push({color,a,b,ra,rb});actual.limb(color,a,b,ra,rb);},
      ellipse(color,x,y,rx,ry){trace.ellipses.push({color,x,y,rx,ry});actual.ellipse(color,x,y,rx,ry);}
    };
  });
  try{cells(actor,view,variant);}finally{spy.mockRestore();}
  expect(traces.length).toBe(40);
  return traces;
}
const row=(pose:typeof PIXEL_ANIMATIONS[number],frame=0)=>PIXEL_ANIMATIONS.indexOf(pose)*4+frame;
const dist=(a:RigPoint,b:RigPoint)=>Math.hypot(a.x-b.x,a.y-b.y);
const widthOf=(points:readonly RigPoint[])=>Math.max(...points.map(p=>p.x))-Math.min(...points.map(p=>p.x));
describe('#399 V6a2 natural grips and grounded poses',()=>{
  it('carries a sword diagonally in the actual front idle pose',()=>{
    const trace=traceFrames('banditFighter','s')[0]!;
    const blade=trace.polys.find(p=>p.color==='#e0e5dd'&&p.points.length===5)!;
    expect(blade).toBeDefined();
    const [tip,,a,b]=blade.points;
    const heel={x:(a!.x+b!.x)/2,y:(a!.y+b!.y)/2};
    expect(Math.abs(tip!.x-heel.x),'idle sword is a vertically pasted attachment').toBeGreaterThan(4);
  });
  it('does not collapse the visible forearm during the four front melee attack poses',()=>{
    const traces=traceFrames('banditFighter','s');
    const skin=pixelTone(PIXEL_ACTOR_LOOKS.banditFighter.skin,-.12);
    const lengths=Array.from({length:4},(_,i)=>traces[row('attack',i)]!.limbs
      .filter(l=>l.color===skin&&Math.abs(l.ra-1.7)<1e-6&&Math.abs(l.rb-1.36)<1e-6)
      .map(l=>dist(l.a,l.b))).flat();
    expect(lengths).toHaveLength(8);
    expect(Math.min(...lengths),'forearm shrinks into the wrist during attack').toBeGreaterThan(2.5);
  });
  it('places the archer support hand on the drawn bow string',()=>{
    const trace=traceFrames('banditArcher','s')[row('attack',1)]!;
    const lines=trace.limbs.filter(l=>l.color===pixelTone('#a8b7bd',-.12)&&l.ra===.4&&l.rb===.4);
    expect(lines).toHaveLength(2);
    const pull=lines[0]!.b;
    expect(dist(pull,lines[1]!.a)).toBeLessThan(1e-6);
    const hands=trace.ellipses.filter(e=>e.color===PIXEL_ACTOR_LOOKS.banditArcher.skin&&e.rx===1.45&&e.ry===1.4)
      .map(e=>({x:e.x+.25,y:e.y+.2}));
    expect(hands.length).toBeGreaterThanOrEqual(2);
    expect(Math.min(...hands.map(h=>dist(h,pull))),'second hand misses the bow string').toBeLessThan(.25);
  });
  it('foreshortens the actual shield face in the side view',()=>{
    const shield=(view:DirectionalPixelView)=>traceFrames('banditFighter',view)[0]!.polys
      .find(p=>p.color==='#1c2028'&&p.points.length===9)!;
    const front=shield('s'),profile=shield('e');
    expect(front).toBeDefined();expect(profile).toBeDefined();
    expect(widthOf(profile.points),'shield is a billboard rather than a projected attachment').toBeLessThan(widthOf(front.points)*.7);
  });
  it.each(['banditFighter','wolf','spider'] as const)('uses distinct alternating swing phases for %s',actor=>{
    const f=cells(actor,'se');
    expect(f[row('run',1)]!.join(','),'opposite swing frames are identical').not.toBe(f[row('run',3)]!.join(','));
  });
  it('keeps recognizable different wolf and spider silhouettes in final death',()=>{
    const alpha=(actor:PixelActor)=>cells(actor,'se')[row('death',3)]!.map(Boolean).join('');
    expect(alpha('wolf'),'wolf and spider collapse to the same generic oval').not.toBe(alpha('spider'));
  });
});

describe('#399 V6a2 independent defensive arm',()=>{
  it('keeps the shield upright while the main weapon strikes',()=>{
    const traces=traceFrames('banditFighter','s');
    const faces=Array.from({length:4},(_,i)=>traces[row('attack',i)]!.polys
      .find(p=>p.color==='#1c2028'&&p.points.length===9)!);
    for(const shield of faces){
      expect(shield).toBeDefined();
      const top=(shield.points[1]!.x+shield.points[2]!.x)/2;
      expect(Math.abs(top-shield.points[6]!.x),'shield incorrectly follows the sword swing').toBeLessThan(4);
    }
  });
});

describe('#399 V6a2 visual-review refinements',()=>{
  it('raises and extends the leading bow hand into a real aiming stance',()=>{
    const traces=traceFrames('banditArcher','e');
    const handle=(t:Trace)=>{
      const l=t.limbs.find(l=>l.color==='#523d30'&&l.ra===1&&l.rb===1)!;
      expect(l).toBeDefined();
      return {x:(l.a.x+l.b.x)/2,y:(l.a.y+l.b.y)/2};
    };
    const idle=handle(traces[0]!),draw=handle(traces[row('attack',1)]!);
    expect(draw.x-idle.x,'bow remains tucked against the body while aiming').toBeGreaterThan(6);
    expect(idle.y-draw.y,'bow aim remains at waist height').toBeGreaterThan(4);
  });
  it('draws the arrow forward along the aiming direction in side view',()=>{
    const trace=traceFrames('banditArcher','e')[row('attack',1)]!;
    const arrow=trace.limbs.find(l=>l.color==='#815a3d'&&l.ra===.45&&l.rb===.45)!;
    expect(arrow).toBeDefined();
    expect(arrow.b.x-arrow.a.x,'arrow aims sideways instead of toward the target').toBeGreaterThan(11);
  });
  it('preserves the visual weapon family on a fallen bandit',()=>{
    const variants=[0,1,2].map(v=>cells('banditFighter','se',v)[row('death',3)]!.join(','));
    expect(new Set(variants).size,'fallen fighter loses the equipped weapon identity').toBe(3);
  });
});
