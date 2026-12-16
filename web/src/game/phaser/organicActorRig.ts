// MIT — authored 2.5D anatomical rigs, baked once per view/recipe atlas.
// All joints are local lateral/forward/height coordinates, never world collision.
// Shapes are genuine native pixel polygons, with separate body and attachment art.
import type {DirectionalPixelView} from './isometricActorFacing';
import type {PixelActorLook,PixelAnimation} from './pixelSpriteAtlas';
import type {CivilianRigParts,EnemyRigRecipe,HumanoidRecipe,QuadrupedRecipe} from './actorRigRecipes';
import {createRigPixelPainter,point,offset,type RigPoint,type RigPixelPainter} from './rigPixelPainter';
import {pixelTone} from './nativePixelArt';
import {paintHeldWeapon,type HeldWeapon} from './heroHandArt';
import {createRigAttachment,createCrossbowAttachment,fitSharedGrip,fitRigTranslation,rigDistance,rigVector as v,solveTwoBone,type RigVec3,type RigAttachment,type RigSlab} from './rigKinematics';
import {pixelClassCombatMarks} from './classCombatGlyphs';
import {WEAPON_TYPES} from '../items/itemCatalog';

type Painter=RigPixelPainter;
type Look=PixelActorLook;
type Projected=RigPoint&{depth:number};
type Project=(lateral:number,forward:number,height:number)=>Projected;
type ArtPose={animation:PixelAnimation;frame:number;moving:boolean;step:number;bob:number;reach:number;lift:number;shift:number};
const DARK='#1c2028', BONE='#d8cba9', STEEL='#a8b7bd', EDGE='#e0e5dd', SHADE='#5b6971',
  WOOD='#815a3d', LEATHER='#523d30', GOLD='#c8a265';
const tone=pixelTone;
const MAIL='#8495a0',MAIL_DARK='#48545e',MAIL_LIGHT='#bac9cc',MAIL_EDGE='#d6dcd7';
const VIEWS:Readonly<Record<DirectionalPixelView,readonly [number,number]>>={
  s:[0,1],se:[Math.SQRT1_2,Math.SQRT1_2],e:[1,0],ne:[Math.SQRT1_2,-Math.SQRT1_2],n:[0,-1]
};
const back=(view:DirectionalPixelView)=>view==='n'||view==='ne';
function poseFor(animation:PixelAnimation,frame:number):ArtPose{
  const walking=animation==='walk'||animation==='run'||animation==='dodge';
  const attack=animation==='attack';
  const casting=animation==='cast'||animation==='channel';
  return {animation,frame,moving:walking,step:walking?[-1,0,1,0][frame]!:0,
    bob:walking?[0,-1,0,-1][frame]!:0,
    reach:attack?[-3,1,7,2][frame]!:casting?3:0,
    lift:attack?[8,12,4,0][frame]!:casting?[4,9,7,4][frame]!:0,
    shift:animation==='hit'&&frame>0?1.5:animation==='dodge'?[-2,-1,1,2][frame]!:0};
}
function projection(view:DirectionalPixelView,pose:ArtPose):Project{
  const [s,c]=VIEWS[view];
  return (l,f,h)=>{
    const depth=f*c-l*s;
    return {x:24+pose.shift+l*c+f*s,y:49.5+depth*.34-h+pose.bob,depth};
  };
}
const projectVector=(q:Project,a:RigVec3)=>q(a.l,a.f,a.h);
// Contact frames 0/2 keep both feet on the floor. Opposite limbs lift in
// frames 1/3; body bob is applied to hips/shoulders, not to planted toes.
const swingLift=(pose:ArtPose,group:number,amount:number)=>
  pose.moving&&((pose.frame===1&&group>0)||(pose.frame===3&&group<0))?amount:0;
type HandPosture=readonly [out:number,forward:number,down:number,yaw:number,tilt:number];
const GUARD:Partial<Record<HeldWeapon,HandPosture>>={
  SWORD:[.5,5,-9,.55,.60],AXE:[-.7,5,-10,.7,.78],MACE:[-.9,4.7,-10,.65,.68],
  DAGGER:[1,5,-8,.45,1.05],STAFF:[1.6,3,-11,.2,.12],
  BOW:[-1.6,8,-6.6,.5,.12],SHIELD:[-2.2,6,-7,.25,-.10],empty:[1,1,-13,0,0]
};
const STRIKES:Partial<Record<HeldWeapon,readonly HandPosture[]>>={
  SWORD:[[.5,0,-7,.45,-.20],[.5,-2,-3,.5,-.48],[0,8,-5,.55,1.30],[.1,5,-9,.55,.75]],
  AXE:[[-.6,0,-6,.65,-.18],[-1.5,-2,-2,.7,-.55],[-2,8,-6,.7,1.50],[-1,4,-10,.7,.90]],
  MACE:[[-.3,-1,-6,.65,-.28],[-1.5,-2,-2,.65,-.65],[-1.9,8,-7,.65,1.65],[-1,4,-10,.65,1.05]],
  DAGGER:[[1,0,-8,.45,.5],[1,-1,-7,.45,.6],[-1,10,-7,.45,1.55],[1,4,-9,.45,1.1]],
  STAFF:[[1,3,-11,.3,.16],[.7,5,-9,.4,.32],[.4,8,-8,.55,.66],[1,4,-10,.3,.28]],
  empty:[[1.2,0,-10,0,0],[1,-2,-7,0,0],[.5,10,-6,0,0],[1,4,-11,0,0]]
};
function posture(kind:HeldWeapon,pose:ArtPose,side:1|-1):HandPosture{
  const guard=GUARD[kind]??GUARD.SWORD!;
  if(kind==='SHIELD')return pose.animation==='block'?[-2.7,8,-3,.25,-.08]:guard;
  if(kind==='BOW'){
    if(pose.animation==='attack'||pose.animation==='cast'){
      const aim:readonly HandPosture[]=[[.3,8,1,1.3,.04],[.2,11.6,2.5,1.35,.04],[.2,11.6,2.5,1.35,.04],guard];
      return aim[pose.frame]!;
    }
    return guard;
  }
  if(pose.animation==='attack'||(kind==='STAFF'&&(pose.animation==='cast'||pose.animation==='channel')))
    return (STRIKES[kind]??STRIKES.SWORD!)[pose.frame]!;
  if(pose.moving)return [guard[0],guard[1]+pose.step*side*(kind==='empty'?3:1.2),guard[2],guard[3],guard[4]];
  return guard;
}
// Authored hero stances for longer weapons and magic. Do not change enemy
// profiles; they already have their own measured raster and action cues.
const HERO_GUARD:Partial<Record<HeldWeapon,HandPosture>>={
  GREATSWORD:[-3,6,-9,.45,.95],GREATAXE:[-3,5,-10,.4,.98],HAMMER:[-3,5,-9,.4,.92],
  SPEAR:[-1,5,-10,1.05,.72],CROSSBOW:[-3,6,-7,1.25,-.18],STAFF:[-3,5,-10,.45,.45],
  WAND:[.5,5,-8,.75,.75],SPELLBOOK:[-1.6,6,-7,.35,.30]
};
const HERO_SWINGS:Partial<Record<HeldWeapon,readonly HandPosture[]>>={
  GREATSWORD:[[-2,1,-7,.4,.65],[-1,-1,-5,.35,.28],[-2,8,-7,1.0,1.45],[-3,5,-9,.6,1.0]],
  GREATAXE:[[-2,1,-7,.4,.7],[-2,-1,-4,.4,.35],[-2,7,-8,.85,1.65],[-3,5,-10,.55,1.1]],
  HAMMER:[[-3,1,-7,.5,.75],[-2,-1,-4,.45,.28],[-2,8,-8,1,1.55],[-3,5,-9,.55,.95]],
  SPEAR:[[-1,0,-9,1.15,1.2],[-1,-2,-7,1.2,1.5],[-2,10,-7,1.4,1.52],[-1,5,-10,1.1,.95]],
  STAFF:[[-2,3,-9,.4,.45],[-3,5,-6,.5,.65],[-2,8,-7,1.05,.9],[-3,5,-10,.45,.45]],
  WAND:[[.2,3,-8,.7,.5],[-1,4,-3,.9,.4],[-1,10,-6,1.2,1.1],[.5,5,-8,.75,.75]],
  CROSSBOW:[[-2,7,-6,1.35,-.04],[-2,9,-3,1.45,.02],[-2,10,-3,1.45,.02],[-3,6,-7,1.25,-.18]]
};
function heroPosture(kind:HeldWeapon,pose:ArtPose,side:1|-1):HandPosture{
  if(kind==='SHIELD'||kind==='BOW')return posture(kind,pose,side);
  const active=pose.animation==='attack'||pose.animation==='cast'||pose.animation==='channel';
  if(kind==='SPELLBOOK')return active?[-2,7,-3,.35,.45]:HERO_GUARD.SPELLBOOK!;
  if(active&&HERO_SWINGS[kind])return HERO_SWINGS[kind]![pose.frame]!;
  if(kind==='empty'&&(pose.animation==='cast'||pose.animation==='channel'))
    return [-.8,5+pose.frame*.7,-6+Math.min(pose.frame,2)*2,.5,.4];
  const guard=HERO_GUARD[kind];
  if(guard)return pose.moving?[guard[0],guard[1]+pose.step*side*.8,guard[2],guard[3],guard[4]]:guard;
  return posture(kind,pose,side);
}
const rigidTwoHanded=(recipe:HumanoidRecipe)=>!!recipe.hero&&recipe.off==='empty'&&recipe.main!=='empty'&&recipe.main!=='BOW'&&WEAPON_TYPES[recipe.main].twoHanded;
const supportY=(kind:HeldWeapon)=>kind==='CROSSBOW'?-7:kind==='STAFF'?8:6;
const bowPull=(pose:ArtPose)=>
  pose.animation==='cast'||pose.animation==='attack'?[-3,-8,-.5,-.5][pose.frame]!:-.5;
const bowNocked=(pose:ArtPose)=>(pose.animation==='cast'||pose.animation==='attack')&&pose.frame<2;
const poly=(p:Painter,color:string,origin:RigPoint,points:readonly (readonly [number,number])[])=>
  p.poly(color,points.map(([x,y])=>offset(origin,x,y)));
const oval=(p:Painter,color:string,at:RigPoint,rx:number,ry:number)=>p.ellipse(color,at.x,at.y,rx,ry);
function joint(p:Painter,look:Look,a:RigPoint,b:RigPoint,ra:number,rb:number,color=look.body){
  p.limb(look.shadow,a,b,ra+.65,rb+.65);
  p.limb(color,a,b,ra,rb);
  p.limb(tone(color,.18),offset(a,-.4,-.35),offset(b,-.4,-.25),Math.max(.4,ra*.32),Math.max(.35,rb*.3));
}
function seam(p:Painter,ink:string,a:RigPoint,b:RigPoint,r=.55){p.limb(ink,a,b,r,r);}
function shadow(p:Painter,wide=14){p.ellipse('#10131d',24,51,wide,3.2);}

/** Actual grip attachment with a shaped blade, curved bow, rounded shield or
 * articulated shaft. Unknown future families use the established hand art.
 * The arm rig owns the grip; no separately drifting weapon sprite. */
function weapon(p:Painter,kind:HeldWeapon,attachment:RigAttachment,q:Project,pose:ArtPose,look:Look,view:DirectionalPixelView,hero=false){
  if(kind==='empty')return;
  const local=(x:number,y:number)=>projectVector(q,attachment.local(x,y));
  const shape=(ink:string,points:readonly (readonly [number,number])[])=>p.poly(ink,points.map(([x,y])=>local(x,y)));
  const line=(ink:string,x1:number,y1:number,x2:number,y2:number,a:number,b=a)=>p.limb(ink,local(x1,y1),local(x2,y2),a,b);
  const dot=(ink:string,x:number,y:number,rx:number,ry:number)=>p.poly(ink,Array.from({length:12},(_,i)=>{
    const a=i*Math.PI/6;return local(x+Math.cos(a)*rx,y+Math.sin(a)*ry);
  }));
  const handle=()=>{line(DARK,0,-2,0,5,1.4);line(LEATHER,0,-1,0,4,.85);dot(GOLD,0,5,1.3,1);};
  const wraps=()=>{line(LEATHER,0,-1,0,1,.95);line(LEATHER,0,supportY(kind)-1,0,supportY(kind)+1,.95);};
  switch(kind){
    case 'GREATSWORD':{
      shape(DARK,[[0,-24],[-3.8,-19],[-3.8,-3],[3.8,-3],[3.8,-19]]);
      shape(STEEL,[[0,-23],[-2.8,-19],[-2.8,-4],[2.8,-4],[2.8,-19]]);
      shape(EDGE,[[0,-23],[-2.8,-19],[-2.8,-4],[-1,-4],[-1,-19]]);
      shape(SHADE,[[1,-19],[2.8,-19],[2.8,-4],[1,-4]]);
      line(DARK,-6,-3,6,-3,1.35);line(GOLD,-5,-3,5,-3,.75);
      line(DARK,0,-2,0,10,1.65);line(WOOD,0,-1,0,9,1.05);dot(GOLD,0,10,1.7,1.1);wraps();return;
    }
    case 'GREATAXE':{
      line(DARK,0,-20,0,10,1.8);line(WOOD,0,-19,0,9,1.05);
      shape(DARK,[[-1,-22],[-7,-23],[-10,-19],[-9,-12],[-5,-9],[-1,-13],[1,-13],[5,-9],[9,-12],[10,-19],[7,-23],[1,-22]]);
      for(const side of [-1,1]){
        shape(STEEL,[[0,-20],[side*6,-22],[side*9,-19],[side*8,-13],[side*5,-10.5],[side,-14]]);
        shape(EDGE,[[side*6,-22],[side*9,-19],[side*8,-13],[side*5,-10.5],[side*6.4,-14],[side*7,-19]]);
      }
      line(GOLD,0,-21,0,-13,1.5);wraps();return;
    }
    case 'HAMMER':{
      line(DARK,0,-19,0,10,1.8);line(WOOD,0,-18,0,9,1.05);
      shape(DARK,[[-8,-23],[-10,-20],[-10,-14],[-7,-11],[7,-11],[10,-14],[10,-20],[8,-23]]);
      shape(STEEL,[[-7,-22],[-9,-19],[-9,-15],[-7,-12],[7,-12],[9,-15],[9,-19],[7,-22]]);
      shape(EDGE,[[-7,-22],[7,-22],[9,-19],[-9,-19]]);shape(SHADE,[[-9,-15],[9,-15],[7,-12],[-7,-12]]);
      line(GOLD,0,-22,0,-12,1.35);wraps();return;
    }
    case 'SPEAR':
      line(DARK,0,-19,0,12,1.45);line(WOOD,0,-18,0,11,.8);
      shape(DARK,[[0,-25],[-3.5,-19],[-2,-14],[2,-14],[3.5,-19]]);
      shape(STEEL,[[0,-24],[-2.4,-19],[-1,-15],[1,-15],[2.4,-19]]);
      shape(EDGE,[[0,-24],[-2.4,-19],[-1,-15],[0,-19]]);line(GOLD,-1.7,-14,1.7,-14,.75);
      line(LEATHER,0,-2,0,3,.9);return;
    case 'CROSSBOW':{
      line(DARK,0,-13,0,8,2.1);line(WOOD,0,-12,0,7,1.35);
      const arc=[[-10,-6],[-7,-10],[0,-11],[7,-10],[10,-6]] as const;
      for(let i=0;i<arc.length-1;i++){const a=arc[i]!,b=arc[i+1]!;line(DARK,a[0],a[1],b[0],b[1],1.45);line(WOOD,a[0],a[1],b[0],b[1],.8);}
      line(EDGE,-10,-6,0,-4,.4);line(EDGE,0,-4,10,-6,.4);
      line(SHADE,0,-12,0,1,.65);
      if(pose.animation!=='attack'||pose.frame<2){line(STEEL,0,-13,0,-3,.4);shape(EDGE,[[0,-16],[-1.3,-12],[1.3,-12]]);}
      wraps();return;
    }
    case 'WAND':
      line(DARK,0,-10,0,5,1.35);line(WOOD,0,-9,0,4,.72);
      dot(GOLD,0,-10,2.6,2.3);shape(look.accent,[[0,-15],[-2,-11],[0,-8],[2,-11]]);
      shape(tone(look.accent,.5),[[0,-15],[-2,-11],[0,-11]]);handle();return;
    case 'SPELLBOOK':{
      shape(DARK,[[-6,-8],[0,-7],[6,-8],[7,-5],[6,7],[0,6],[-6,7],[-7,-5]]);
      shape(LEATHER,[[-6,-7],[0,-6],[6,-7],[5.5,6],[0,5],[-5.5,6]]);
      shape(BONE,[[-5,-6],[-.5,-5],[-.5,4],[-5,5]]);shape(tone(BONE,-.15),[[.5,-5],[5,-6],[5,5],[.5,4]]);
      line(GOLD,0,-6,0,5,.65);for(let y=-3;y<=2;y+=2){line(SHADE,-4,y,-1.5,y+.5,.35);line(SHADE,1.5,y+.5,4,y,.35);}
      dot(look.accent,2,-1,1.3,1.4);return;
    }
    case 'SWORD':case 'DAGGER':{
      const length=kind==='DAGGER'?10:19,r=kind==='DAGGER'?1.5:2;
      shape(DARK,[[0,-length-1],[-r-1,-length+4],[-r-1,-2],[r+1,-2],[r+1,-length+4]]);
      shape(STEEL,[[0,-length],[-r,-length+4],[-r,-3],[r,-3],[r,-length+4]]);
      shape(EDGE,[[0,-length],[-r,-length+4],[-r,-3],[-.4,-3],[-.4,-length+4]]);
      shape(SHADE,[[.5,-length+4],[r,-length+4],[r,-3],[.5,-3]]);
      line(DARK,-r-2,-2,r+2,-2,1.2);line(GOLD,-r-1,-2,r+1,-2,.65);handle();return;
    }
    case 'AXE':
      line(DARK,0,-15,0,5,1.6);line(WOOD,0,-14,0,4,.9);
      shape(DARK,[[-1,-17],[3,-19],[7,-17],[8,-13],[6,-8],[1,-10],[-1,-11]]);
      shape(STEEL,[[0,-16],[3,-18],[6,-16],[7,-13],[5.5,-9.5],[1,-11]]);
      shape(EDGE,[[3,-18],[6,-16],[7,-13],[5.5,-9.5],[4.5,-10],[5.5,-13],[5,-16]]);
      line(GOLD,-.3,-13,1.2,-13,1);handle();return;
    case 'MACE':
      line(DARK,0,-15,0,5,1.5);line(WOOD,0,-14,0,4,.8);
      shape(DARK,[[0,-21],[2,-19],[5,-19],[5,-16],[6,-14],[4,-12],[4,-10],[0,-9],[-4,-11],[-5,-15],[-3,-18]]);
      dot(SHADE,0,-15,4,5);dot(STEEL,-.7,-15,3,4);
      line(EDGE,-1.5,-18,-2,-12,.6);line(SHADE,1.5,-18,2,-12,.6);
      handle();return;
    case 'BOW':{
      const arc=[[0,-16],[4,-12],[6,-6],[6,0],[4,7],[0,13]] as const;
      const stringPull=bowPull(pose);
      line(tone(STEEL,-.12),0,-16,stringPull,0,.4);
      line(tone(STEEL,-.12),stringPull,0,0,13,.4);
      for(let i=0;i<arc.length-1;i++){
        const a=arc[i]!,b=arc[i+1]!;
        line(DARK,a[0],a[1],b[0],b[1],1.5,1.2);line(WOOD,a[0],a[1],b[0],b[1],.85,.7);
      }
      line(GOLD,4,-12,6,-6,.65);line(GOLD,6,0,4,7,.6);
      line(LEATHER,6,-2,6,2,1);
      if(bowNocked(pose)){
        line(WOOD,stringPull,0,9,0,.45);shape(EDGE,[[10,0],[7,-1.5],[7,1.5]]);
      }
      return;
    }
    case 'STAFF':
      line(DARK,0,-19,0,10,1.5);line(WOOD,0,-18,0,9,.85);
      dot(DARK,0,-20,4.2,4.7);dot(GOLD,0,-20,3.5,4);
      shape(look.accent,[[0,-24],[-2.8,-20],[0,-16],[2.8,-20]]);
      shape(tone(look.accent,.5),[[0,-24],[-2,-20],[0,-20],[.8,-23]]);
      if(hero)wraps();else line(LEATHER,0,-2,0,4,1);return;
    case 'SHIELD':
      shape(DARK,[[-7,-9],[-3,-12],[3,-12],[7,-9],[7,1],[4,6],[0,9],[-4,6],[-7,1]]);
      shape(SHADE,[[-6,-8],[-2.5,-11],[2.5,-11],[6,-8],[6,1],[3.3,5.5],[0,8],[-3.3,5.5],[-6,1]]);
      shape(tone(look.body,.05),[[-4.8,-7],[-2,-9],[2,-9],[4.8,-7],[4.8,1],[0,6],[-4.8,1]]);
      if(back(view)){
        // The back has a forearm strap and grip instead of a floating boss.
        line(LEATHER,-4,-5,4,-3,1.25);line(DARK,-4,1,3,3,1.4);
        line(GOLD,-3,-5,-1,-4,.6);line(LEATHER,-2,1,2,2,.75);
      }else{
        line(EDGE,-5.5,-6,-5.5,1,.6);line(GOLD,0,-8,0,5,.65);
        dot(DARK,0,-2,2.7,2.7);dot(STEEL,-.3,-2.5,2,2);dot(EDGE,-1,-3.3,.7,.7);
      }
      return;
    default:
      paintHeldWeapon(kind,0,0,1,(ink,x,y,w,h)=>shape(ink,[[x,y],[x+w,y],[x+w,y+h],[x,y+h]]));
  }
}

// Capture the real authored weapon envelope once per shape/draw state.
// It is independent of palette, character identity and camera; all five
// directions must fit one pose, not five differently stretched weapons.
type WeaponSample={x:number;y:number;r:number};
const weaponSamples=new Map<string,readonly WeaponSample[]>();
const weaponEnvelopeKey=(kind:HeldWeapon,pose:ArtPose)=>kind==='BOW'?kind+'/'+bowPull(pose)+'/'+bowNocked(pose):
  kind==='CROSSBOW'?kind+'/'+(pose.animation==='attack'&&pose.frame>=2):kind;
function heldEnvelope(kind:HeldWeapon,pose:ArtPose,look:Look):readonly WeaponSample[]{
  const key=weaponEnvelopeKey(kind,pose);
  const known=weaponSamples.get(key);if(known)return known;
  const samples:WeaponSample[]=[];
  const add=(at:RigPoint,r=0)=>samples.push({x:at.x,y:at.y,r});
  const probe:Painter={
    poly(_ink,points){for(const p of points)add(p);},
    limb(_ink,a,b,ra,rb){add(a,ra);add(b,rb);},
    ellipse(_ink,x,y,rx,ry){add(point(x,y),Math.max(rx,ry));},
    rect(_ink,x,y,w,h){for(const p of [point(x,y),point(x+w,y),point(x+w,y+h),point(x,y+h)])add(p);}
  };
  const identity:RigAttachment={grip:v(0,0,0),local(x,y){return v(x,0,-y);}};
  weapon(probe,kind,identity,(l,_f,h)=>({x:l,y:-h,depth:0}),pose,look,'s',true);
  weaponSamples.set(key,samples);return samples;
}
function weaponAttachment(kind:HeldWeapon,grip:RigVec3,side:1|-1,yaw:number,tilt:number){
  return kind==='CROSSBOW'?createCrossbowAttachment(grip,yaw,tilt):createRigAttachment(grip,side,yaw,tilt,kind==='BOW'?6:0);
}
function heldSlabs(samples:readonly WeaponSample[],attachment:RigAttachment,pose:ArtPose):RigSlab[]{
  const cloud=samples.map(p=>({p:attachment.local(p.x,p.y),r:p.r}));
  const slabs:RigSlab[]=[];
  for(const [sin,cos] of Object.values(VIEWS)){
    let lx=Infinity,hx=-Infinity,ly=Infinity,hy=-Infinity;
    for(const {p,r} of cloud){
      const x=24+pose.shift+p.l*cos+p.f*sin,y=49.5+(p.f*cos-p.l*sin)*.34-p.h;
      lx=Math.min(lx,x-r);hx=Math.max(hx,x+r);ly=Math.min(ly,y-r);hy=Math.max(hy,y+r);
    }
    slabs.push({axis:v(cos,sin,0),min:.65-lx,max:47.35-hx},
      {axis:v(-sin*.34,cos*.34,-1),min:.65-ly,max:55.35-hy});
  }
  return slabs;
}
type GripFit={target:RigVec3;yaw:number;tilt:number};
// Fitting already constrains one authored pose against all five native views.
// Retain only small, exact local-space solutions, never atlases or actor IDs.
// Geometry is independent of palette, armor and camera. Explicit inputs keep
// the result independent of whichever class/weapon/view was rendered first.
const livingFits=new Map<string,GripFit>();
const fallenFits=new Map<string,RigAttachment>();
const vectorKey=(p:RigVec3)=>[p.l,p.f,p.h];
const geometryKey=(...parts:(string|number)[])=>parts.map(p=>Object.is(p,-0)?'-0':String(p)).join('|');
function rememberFit<T>(cache:Map<string,T>,key:string,value:T,limit:number):T{
  if(cache.size>=limit){
    const oldest=cache.keys().next();
    if(!oldest.done)cache.delete(oldest.value);
  }
  cache.set(key,value);
  return value;
}
function fitHeroWeapon(kind:HeldWeapon,side:1|-1,desired:RigVec3,root:RigVec3,yaw:number,tilt:number,
  pose:ArtPose,look:Look,upper:number,lower:number,support?:{root:RigVec3;x:number;y:number}):GripFit{
  const key=geometryKey(weaponEnvelopeKey(kind,pose),side,...vectorKey(desired),...vectorKey(root),yaw,tilt,pose.shift,upper,lower,
    ...(support?['support',...vectorKey(support.root),support.x,support.y]:['none']));
  const known=livingFits.get(key);
  if(known)return known;
  const samples=heldEnvelope(kind,pose,look),reach=upper+lower-.05,minReach=Math.abs(upper-lower)+.05;
  const candidates:readonly [number,number][]=[
    [yaw,tilt],...([.85,.65,1.05,.45,1.25] as const).map(t=>[yaw,Math.sign(tilt||1)*t] as [number,number]),
    ...[-.35,.35,-.65,.65].flatMap(d=>[.65,.9,1.15].map(t=>[yaw+d,Math.sign(tilt||1)*t] as [number,number]))
  ];
  let best:GripFit|undefined,cost=Infinity;
  for(const [angle,pitch] of candidates){
    // Crossbow pitch uses the horizontal plane rather than the vertical
    // sword plane; retain its authored low pitch throughout the search.
    const adjusted=kind==='CROSSBOW'?tilt:pitch;
    const at=weaponAttachment(kind,v(0,0,0),side,angle,adjusted),roots=[root];
    if(support){const d=at.local(support.x,support.y);roots.push(v(support.root.l-d.l,support.root.f-d.f,support.root.h-d.h));}
    if(roots.length===2&&rigDistance(roots[0]!,roots[1]!)>2*reach)continue;
    const target=fitRigTranslation(desired,heldSlabs(samples,at,pose),roots,reach);
    if(!target||roots.some(r=>rigDistance(target,r)<minReach))continue;
    const score=rigDistance(target,desired)**2+15*(angle-yaw)**2+20*(adjusted-tilt)**2;
    if(score<cost){best={target,yaw:angle,tilt:adjusted};cost=score;}
    if(cost<1e-8)break;
  }
  if(best)return rememberFit(livingFits,key,best,256);
  // Defensive fallback for a future, untested authored item. Current
  // catalog poses are all exercised by the complete-cell raster contract.
  const at=weaponAttachment(kind,v(0,0,0),side,yaw,tilt);
  return rememberFit(livingFits,key,{target:support?fitSharedGrip(desired,root,support.root,at.local(support.x,support.y),reach):desired,yaw,tilt},256);
}
function groundWeaponAttachment(grip:RigVec3,kind:HeldWeapon,hand:1|-1,yaw:number):RigAttachment{
  const sin=Math.sin(yaw),cos=Math.cos(yaw),direction=-hand;
  return {grip,local(x,y){const u=x-(kind==='BOW'?6:0);
    return v(grip.l+direction*(-u*sin-y*cos),grip.f+u*cos-y*sin,grip.h);}};
}
function fitFallenWeapon(kind:HeldWeapon,hand:1|-1,desired:RigVec3,pose:ArtPose,look:Look):RigAttachment{
  const key=geometryKey(weaponEnvelopeKey(kind,pose),hand,...vectorKey(desired),pose.shift);
  const known=fallenFits.get(key);
  if(known)return known;
  const samples=heldEnvelope(kind,pose,look);
  let best:RigAttachment|undefined,cost=Infinity;
  for(const yaw of [-.8,-.4,-1.2,0,-1.57,.4,-2]){
    const at=groundWeaponAttachment(v(0,0,0),kind,hand,yaw);
    const slabs=heldSlabs(samples,at,pose);
    slabs.push({axis:v(0,0,1),min:.8,max:3});
    const grip=fitRigTranslation(desired,slabs,[],0);
    if(!grip)continue;
    const score=rigDistance(grip,desired)**2+4*(yaw+.8)**2;
    if(score<cost){cost=score;best=groundWeaponAttachment(grip,kind,hand,yaw);}
    if(cost<1e-8)break;
  }
  return rememberFit(fallenFits,key,best??groundWeaponAttachment(desired,kind,hand,-.8),32);
}

/** Material-only enemy accents: all added vertices stay inset within
 * existing opaque surfaces. Heroes and every civilian recipe are excluded. */
const enemyMaterial=(recipe:HumanoidRecipe)=>!recipe.hero&&!recipe.civilian;
function skullMaterial(p:Painter,look:Look,h:RigPoint,rear:boolean){
  const light=tone(look.highlight,.29),shade=tone(BONE,-.32);
  poly(p,light,h,[[-2.8,-2.8],[-1.8,-3.9],[.7,-3.9],[1.5,-3.15],[-.4,-3.1],[-1.9,-2.15]]);
  poly(p,shade,h,[[1.5,-3.3],[2.65,-2.6],[2.05,-1.7],[2.7,-.9],[1.7,-1.5],[1.5,-2.35]]);
  if(rear)poly(p,tone(BONE,-.19),h,[[-1.3,-1.4],[-.65,-.8],[-.9,.8],[-.35,2.1],[-1.35,1.3],[-1.65,-.2]]);
}
function enemyTorsoMaterial(p:Painter,recipe:HumanoidRecipe,look:Look,shoulder:RigPoint,waist:RigPoint){
  const ink=tone(look.highlight,.29),shade=tone(look.body,-.34);
  // Marks follow interpolated torso centres, not world axes or weapons.
  // Max lateral displacement 3.6 logical pixels, inside the narrowest torso.
  const at=(t:number,x=0)=>point(shoulder.x+(waist.x-shoulder.x)*t+x,shoulder.y+(waist.y-shoulder.y)*t);
  if(recipe.body==='leather'){
    for(const side of [-1,1])for(const t of [.34,.57]){
      const a=at(t,side*2.35);
      poly(p,shade,a,[[side*-.8,-1.15],[side*.65,-.85],[side*1,.65],[side*-.45,.85]]);
      poly(p,ink,a,[[side*-.6,-.75],[side*.65,-.5],[side*.7,.05],[side*-.6,-.15]]);
    }
  }else if(recipe.body==='robe'){
    for(const side of [-1,1]){
      const a=at(.43,side*2.2);
      poly(p,shade,a,[[side*-.65,-2.3],[side*1,-1.2],[side*.85,.6],[side*1.35,2.1],[side*-.2,1.1]]);
      poly(p,ink,a,[[side*-.9,-2],[side*.1,-1.4],[side*-.35,.15],[side*.5,1.5],[side*-.7,.9]]);
    }
  }else if(recipe.body==='plate'){
    for(const t of [.34,.60]){
      const a=at(t);
      poly(p,shade,a,[[-3.4,-.9],[0,-.2],[3.4,-.9],[2.8,.4],[0,1.25],[-2.8,.4]]);
      poly(p,ink,a,[[-3,-.55],[-.3,.15],[.9,.05],[-.1,.7],[-2.7,.1]]);
    }
    poly(p,tone(look.body,-.42),at(.49,2.6),[[-.5,-1.6],[.6,-.9],[-.3,.3],[.4,1.1],[-.65,.55]]);
  }else if(recipe.body==='rag'){
    const a=at(.42,-1.8),b=at(.60,1.6);
    // Torn folds reveal mottled flesh on unarmed undead; fanatics retain cloth.
    const exposed=recipe.main==='empty'?tone(look.skin,-.18):tone(look.body,.16);
    poly(p,exposed,a,[[-1.2,-1.5],[.5,-1.8],[1.1,-.4],[.4,.15],[1.2,1.4],[-.85,1.1]]);
    poly(p,ink,a,[[-1.25,-1.2],[-.55,-1.65],[.15,-.5],[-.45,.2],[-.1,1.15],[-1.1,.6]]);
    poly(p,shade,b,[[-1.4,-1.5],[.1,-1.1],[1.5,.1],[.6,.65],[.9,1.35],[-.65,.45]]);
    poly(p,ink,b,[[-1,-1.2],[.25,-.6],[.85,.1],[-.05,.05],[-1.05,-.65]]);
  }
}
function humanoidHead(p:Painter,recipe:HumanoidRecipe,look:Look,view:DirectionalPixelView,h:RigPoint,rx:number){
  const skin=recipe.head==='skull'?BONE:look.skin,shade=tone(skin,-.28),light=tone(skin,.22);
  const rear=back(view),front=view==='s',profile=view==='e';
  const fx=front?0:profile?rx*.38:rx*.22;
  if(recipe.hero&&recipe.armor?.helmet==='helm'){
    poly(p,DARK,h,[[-rx-1,3],[-rx-1,-3],[-rx+1,-6],[0,-8],[rx-1,-6],[rx+1,-3],[rx+1,3],[rx-1,6],[-rx+1,6]]);
    poly(p,MAIL,h,[[-rx,-3],[-rx+1,-5],[0,-7],[rx-1,-5],[rx,-3],[rx,3],[rx-1,5],[-rx+1,5],[-rx,3]]);
    poly(p,MAIL_LIGHT,h,[[-rx+1,-2],[-rx+1,-4],[0,-6],[rx-2,-4],[0,-3]]);
    poly(p,MAIL_DARK,h,[[rx-1,-4],[rx,-2],[rx,3],[rx-1,5],[1,5],[2,1]]);
    seam(p,look.accent,offset(h,0,-6),offset(h,0,-3),.65);
    if(rear)seam(p,MAIL_LIGHT,offset(h,0,-3),offset(h,0,4),.45);
    else{p.rect(DARK,h.x+(profile?0:-rx+1),h.y-.9,profile?rx-1:rx*2-2,1.8);seam(p,GOLD,offset(h,fx,-1),offset(h,fx,4),.55);}
    return;
  }
  if(recipe.head==='helm'){
    poly(p,look.shadow,h,[[-rx-1,2],[-rx-1,-4],[-rx+2,-7],[0,-8],[rx-2,-7],[rx+1,-4],[rx+1,2],[rx-1,6],[-rx+1,6]]);
    poly(p,look.body,h,[[-rx,-3],[-rx+2,-6],[0,-7],[rx-2,-6],[rx,-3],[rx,3],[rx-2,5],[-rx+2,5],[-rx,3]]);
    poly(p,look.highlight,h,[[-rx+1,-3],[-rx+2,-5],[0,-6],[rx-2,-5],[0,-4],[-rx+1,-1]]);
    poly(p,look.accent,h,[[-rx+1,-6],[-rx-1,-10],[-rx+2,-8],[0,-7],[rx-2,-8],[rx+1,-10],[rx-1,-6]]);
    if(!rear){p.rect(DARK,h.x-rx+1,h.y-1,rx*2-2,2);p.rect(look.accent,h.x+fx-1,h.y-.5,2.5,.5);}
    if(enemyMaterial(recipe)){
      poly(p,tone(look.highlight,.29),h,[[-3.1,-4.4],[-.9,-5.7],[1.8,-5.15],[.25,-4.85],[-2.35,-3.75]]);
      poly(p,tone(look.body,-.34),h,[[2.6,1.7],[3.4,2.3],[2.3,3.8],[1.65,4.1],[2.15,2.8]]);
    }
    return;
  }
  const hood=recipe.head==='hood'||(!recipe.civilian&&recipe.body==='robe');
  if(hood){
    poly(p,look.shadow,h,[[-rx-3,6],[-rx-1,-2],[-rx+1,-6],[0,-8],[rx-1,-6],[rx+1,-2],[rx+3,6],[rx-1,8],[-rx+1,8]]);
    poly(p,look.body,h,[[-rx-2,5],[-rx,-2],[-rx+1,-5],[0,-7],[rx-1,-5],[rx,-2],[rx+2,5],[0,7]]);
    poly(p,look.highlight,h,[[-rx-1,3],[-rx+1,-4],[0,-6],[rx-2,-4],[-1,-5],[-rx+2,0]]);
    if(enemyMaterial(recipe)){
      // Inset folds at the crown remain readable above a foreground staff,
      // bow or dagger. Face and eye geometry retain their original layering.
      poly(p,tone(look.highlight,.29),h,[[-2.8,-4.2],[-1,-5.7],[.75,-5.9],[2.5,-4.75],[.2,-4.9],[-1.85,-3.9]]);
      poly(p,tone(look.body,-.34),h,[[2.6,-4],[3.3,-2.5],[3.1,-.8],[2.2,-2.05]]);
    }
  }
  if(rear){
    if(!hood){oval(p,look.shadow,h,rx+1,6.6);oval(p,tone(look.highlight,-.2),offset(h,-.4,-.5),rx,5.8);}
    if(view==='ne')oval(p,shade,offset(h,rx-1,1),1.2,2);
    if(enemyMaterial(recipe)&&recipe.head==='skull')skullMaterial(p,look,h,true);
    else if(enemyMaterial(recipe)&&!hood){
      poly(p,tone(look.highlight,.29),h,[[-2.6,-3.2],[-1.6,-4.25],[.5,-4.35],[1.7,-3.5],[.1,-3.45],[-1.8,-2.7]]);
      poly(p,tone(look.body,-.34),h,[[1.5,-1.8],[2.65,-1.1],[2.3,.8],[1.45,.1]]);
    }
    return;
  }
  const face=offset(h,fx,hood?1:0),fw=hood?rx*.72:rx*.88;
  poly(p,look.shadow,face,[[-fw-1,-3],[-fw+1,-6],[fw-1,-6],[fw+1,-3],[fw+1,1],[fw-1,5],[0,6],[-fw+1,5],[-fw-1,1]]);
  poly(p,skin,face,[[-fw,-3],[-fw+1,-5],[fw-1,-5],[fw,-3],[fw,1],[fw-1,4],[0,5],[-fw+1,4],[-fw,1]]);
  poly(p,light,face,[[-fw+.5,-2.5],[-fw+1,-4.5],[1,-4.5],[0,-3],[-fw+1,0]]);
  poly(p,shade,face,[[fw-.5,-2],[fw,1],[fw-1,4],[0,5],[-1,3],[fw-1,2]]);
  if(recipe.head==='skull'){
    const eyes=front?[-2.3,2.3]:profile?[1.6]:[-1,2.5];
    for(const x of eyes)oval(p,DARK,offset(face,x,-.5),1.35,1.45);
    poly(p,DARK,face,[[.3,.9],[-.6,2.6],[1.2,2.6]]);
    p.rect(DARK,face.x-2,face.y+3.1,4,.5);
    for(let x=-1.5;x<=1.5;x++)p.rect(shade,face.x+x,face.y+3.6,.5,1.2);
    if(enemyMaterial(recipe))skullMaterial(p,look,face,false);
  }else{
    if(!hood){
      const hair=recipe.civilian?.hair??(recipe.head==='rag'?tone(look.shadow,.15):tone(look.highlight,-.42));
      poly(p,look.shadow,face,[[-fw-1,-1],[-fw-1,-5],[-fw+1,-7],[1,-7],[fw+1,-5],[fw+1,-2],[fw-1,-3],[1,-4],[-fw+1,-1]]);
      poly(p,hair,face,[[-fw,-2],[-fw,-5],[-fw+1,-6],[1,-6],[fw,-4.5],[fw-1,-3],[0,-4],[-fw+1,-2]]);
      seam(p,tone(hair,.24),offset(face,-fw+1,-5),offset(face,1,-5.5),.45);
      if(enemyMaterial(recipe)){
        // Short lit strands or ragged hairline inside the original crown.
        poly(p,tone(look.highlight,.29),face,[[-2.7,-4.8],[-1.35,-5.65],[.65,-5.65],[1.65,-5.1],[.05,-4.95],[-1.7,-4.25]]);
        poly(p,tone(hair,-.25),face,[[1.55,-5.3],[2.8,-4.7],[2.4,-3.85],[1.6,-4.45]]);
      }
    }
    const eyes=front?[-2.1,2.1]:profile?[1.7]:[-.7,2.4];
    for(const x of eyes){p.rect(shade,face.x+x-1,face.y-1.6,2,.5);p.rect(DARK,face.x+x-.65,face.y-.75,1.5,1);}
    const nx=front?0:1.6;
    seam(p,light,offset(face,nx,.1),offset(face,nx,1.8),.45);
    seam(p,shade,offset(face,nx-1,3),offset(face,nx+1.5,3),.4);
    if(recipe.head==='rag')seam(p,tone(look.accent,-.3),offset(face,-2,1),offset(face,-1,3.5),.55);
    if(recipe.head==='hair'&&(!recipe.civilian||recipe.civilian.headwear==='beard'))poly(p,recipe.civilian?.hair??tone(look.shadow,.1),face,[[-fw+1,2],[-1,3],[2,2.5],[fw-1,3],[0,5],[-fw+1,3.5]]);
    if(hood&&recipe.body==='leather')poly(p,look.shadow,face,[[-fw,2],[-1,1.8],[fw,2],[fw-1,4.5],[0,5.5],[-fw+1,4.5]]);
  }
}

/** Non-combat parts follow anatomical wrist/torso/head anchors, not world
 * coordinates. The live civilian uses a single planted three-quarter pose. */
function civilianHeadwear(p:Painter,parts:CivilianRigParts,look:Look,head:RigPoint,view:DirectionalPixelView){
  if(parts.headwear==='cap'&&parts.costume==='tunic'){
    // Rounded felt work cap, with a folded brim rather than a merchant peak.
    poly(p,look.shadow,head,[[-6,-3],[-5.5,-6.5],[-2,-8.5],[3,-8],[6,-5],[6,-2],[-6,-2]]);
    poly(p,look.body,head,[[-5,-4],[-4,-6],[-1,-7.5],[3,-7],[5,-4],[-5,-4]]);
    seam(p,look.highlight,offset(head,-5,-3.3),offset(head,5,-3.3),1.1);
  }else if(parts.headwear==='cap'){
    poly(p,look.shadow,head,[[-6,-3],[-5.5,-7],[0,-9],[5,-7],[6,-4],[8,-3],[7,-2],[-7,-2]]);
    poly(p,look.body,head,[[-5,-4],[-4,-6.5],[0,-8],[4.5,-6],[5,-3],[-5,-3]]);
    seam(p,look.highlight,offset(head,-4,-6),offset(head,1,-7.2),.55);
    seam(p,look.accent,offset(head,-5,-3.3),offset(head,6,-3.1),.6);
  }else if(parts.headwear==='headband'){
    poly(p,look.accent,head,[[-5.5,-4],[-3,-5],[4.5,-4.8],[5.5,-3.6],[2,-3.8],[-5,-3]]);
    if(!back(view))oval(p,tone(look.accent,.3),offset(head,2.4,-4.2),.75,.65);
  }else if(parts.headwear==='longhair'){
    poly(p,parts.hair,head,[[-5.5,-4],[-3.4,-1],[-3.7,5],[-1.9,12],[-4.8,14],[-7.2,10],[-7,3]]);
    seam(p,tone(parts.hair,.25),offset(head,-5,0),offset(head,-5.5,7),.55);
  }
}
function civilianCostume(p:Painter,parts:CivilianRigParts,look:Look,shoulder:RigPoint,waist:RigPoint,torsoW:number,waistW:number){
  const hem=offset(waist,0,13);
  switch(parts.costume){
    case 'cloak':
      poly(p,look.shadow,shoulder,[[-torsoW-2,-1],[-3,-2],[-2,5],[-3,18],[-9,24],[-torsoW-4,17]]);
      poly(p,look.body,shoulder,[[-torsoW-1,0],[-4,-1],[-4,7],[-5,18],[-8,22],[-torsoW-3,17]]);
      seam(p,look.highlight,offset(shoulder,-torsoW,1),offset(shoulder,-8,19),.8);
      oval(p,look.accent,offset(shoulder,-2.5,1.4),1.5,1.2);break;
    case 'shawl':
      poly(p,look.shadow,shoulder,[[-torsoW-2,0],[0,-2],[torsoW+2,0],[torsoW,6],[1,9],[-torsoW,5]]);
      poly(p,look.highlight,shoulder,[[-torsoW-1,0],[0,-1],[torsoW+1,1],[torsoW-1,4],[1,7],[-torsoW+1,4]]);
      seam(p,look.accent,offset(shoulder,-torsoW,4),offset(shoulder,1,7.5),.65);break;
    case 'apron':
      poly(p,LEATHER,shoulder,[[-4,2],[4,2],[waistW+1,12],[waistW+2,23],[-waistW-2,23],[-waistW-1,12]]);
      poly(p,WOOD,shoulder,[[-3,3],[3,3],[waistW,12],[waistW+1,21],[-waistW-1,21],[-waistW,12]]);
      seam(p,look.accent,offset(shoulder,-4,2),offset(shoulder,-3,10),.65);
      seam(p,tone(WOOD,-.3),offset(waist,-3,7),offset(waist,-2,12),.65);
      seam(p,tone(WOOD,.25),offset(waist,2,7),offset(waist,3,12),.55);
      seam(p,GOLD,offset(waist,-3,10),offset(waist,3,10),.55);break;
    case 'vest':
      poly(p,tone(look.shadow,.15),shoulder,[[-torsoW+1,0],[-2,3],[-2,12],[-waistW,14],[-torsoW+1,7]]);
      poly(p,tone(look.body,-.16),shoulder,[[torsoW-1,0],[2,3],[2,12],[waistW,14],[torsoW-1,7]]);
      seam(p,look.accent,offset(shoulder,2,4),offset(waist,2,2),.55);break;
    case 'dress':
      poly(p,look.shadow,waist,[[-waistW,-2],[waistW,-2],[waistW+5,14],[0,16],[-waistW-5,14]]);
      poly(p,look.body,waist,[[-waistW+1,-1],[waistW-1,-1],[waistW+4,13],[0,14.5],[-waistW-4,13]]);
      seam(p,look.highlight,offset(waist,-2,0),offset(hem,-4,0),.8);
      seam(p,look.accent,offset(hem,-waistW-3,0),offset(hem,waistW+3,0),.55);break;
    case 'tunic':
      poly(p,look.body,waist,[[-waistW,-1],[waistW,-1],[waistW+2,6],[0,8],[-waistW-2,6]]);
      seam(p,look.accent,offset(waist,-waistW-1,6),offset(waist,waistW+1,6),.5);break;
  }
}
function civilianProp(p:Painter,prop:CivilianRigParts['prop'],look:Look,grip:RigPoint){
  const paper='#e3cda0',glass='#8dbcb4';
  switch(prop){
    case 'scroll':
      p.limb(LEATHER,offset(grip,-2,5),offset(grip,3,-7),2.1,2.1);
      p.limb(paper,offset(grip,-2,4.7),offset(grip,3,-7),1.5,1.5);
      seam(p,GOLD,offset(grip,-1.7,-1),offset(grip,1.5,.4),.65);break;
    case 'ledger':
      poly(p,LEATHER,grip,[[-3,-6],[5,-7],[6,3],[-2,5]]);
      poly(p,paper,grip,[[-2,-5],[4,-6],[5,2],[-1,3.5]]);
      seam(p,WOOD,offset(grip,0,-3),offset(grip,3,-3.5),.5);
      seam(p,WOOD,offset(grip,0,-1),offset(grip,3,-1.5),.5);break;
    case 'bundle':
      poly(p,LEATHER,grip,[[-4,-3],[4,-4],[7,2],[5,8],[-3,8],[-5,3]]);
      poly(p,'#aa8b64',grip,[[-3,-2],[4,-3],[6,2],[4,7],[-3,7]]);
      seam(p,paper,offset(grip,0,-3),offset(grip,1,7),.8);
      seam(p,paper,offset(grip,-4,2),offset(grip,6,2),.65);break;
    case 'satchel':
      p.limb(LEATHER,grip,offset(grip,0,3),1.2,1.2);
      poly(p,LEATHER,grip,[[-4,2],[5,2],[6,12],[-4,13],[-5,8]]);
      poly(p,WOOD,grip,[[-3,3],[4,3],[5,11],[-3,12]]);
      seam(p,GOLD,offset(grip,-3,7),offset(grip,4,7),.65);break;
    case 'hammer':
      p.limb(LEATHER,offset(grip,-1,7),offset(grip,3,-8),1.3,1.2);
      p.limb(WOOD,offset(grip,-.5,6),offset(grip,3,-8),.75,.75);
      poly(p,DARK,grip,[[-4,-12],[9,-10],[8,-5],[-5,-7]]);
      poly(p,STEEL,grip,[[-3.5,-11],[8,-9.4],[7,-6],[-4,-7.5]]);
      seam(p,EDGE,offset(grip,-3,-10.7),offset(grip,4,-9.6),.65);break;
    case 'staff':
      p.limb(LEATHER,offset(grip,-1,14),offset(grip,1,-23),1,1.1);
      p.limb(WOOD,offset(grip,-.7,13),offset(grip,1,-22),.55,.65);
      oval(p,look.shadow,offset(grip,1,-23),3.1,3.2);
      oval(p,glass,offset(grip,1,-23),2.2,2.4);
      oval(p,'#d9f4e4',offset(grip,.5,-23.7),.8,.85);break;
    case 'medicine':
      poly(p,LEATHER,grip,[[-4,1],[4,1],[5,11],[-5,11]]);
      poly(p,look.body,grip,[[-3,2],[3,2],[4,10],[-4,10]]);
      seam(p,paper,offset(grip,0,4),offset(grip,0,8),.9);
      seam(p,paper,offset(grip,-2,6),offset(grip,2,6),.9);break;
    case 'vials':
      for(const [x,c] of [[-2,glass],[3,'#b88d96']] as const){
        p.rect(paper,grip.x+x-1,grip.y-6,2,1.5);
        p.rect(LEATHER,grip.x+x-1.6,grip.y-4.5,3.2,8);
        p.rect(c,grip.x+x-1,grip.y-3,2,5.5);
        p.rect(tone(c,.4),grip.x+x-.8,grip.y-2.5,.5,4);
      }break;
    case 'keys':
      oval(p,GOLD,offset(grip,0,3),3.1,3.2);oval(p,look.shadow,offset(grip,0,3),1.8,1.8);
      seam(p,GOLD,offset(grip,1,5),offset(grip,2,12),.9);
      seam(p,GOLD,offset(grip,2,11),offset(grip,4,11),.8);
      seam(p,GOLD,offset(grip,-1,5),offset(grip,-3,10),.75);break;
    case 'basket':
      poly(p,LEATHER,grip,[[-6,3],[6,3],[4,11],[-4,11]]);
      poly(p,WOOD,grip,[[-5,4],[5,4],[3.5,10],[-3.5,10]]);
      for(let y=5;y<10;y+=1.5)seam(p,GOLD,offset(grip,-4,y),offset(grip,4,y),.45);
      seam(p,LEATHER,offset(grip,-5,4),offset(grip,-2,-2),.8);
      seam(p,LEATHER,offset(grip,5,4),offset(grip,2,-2),.8);break;
    case 'lantern':
      seam(p,STEEL,grip,offset(grip,0,4),.7);
      poly(p,LEATHER,grip,[[-3,4],[3,4],[4,6],[4,12],[-4,12],[-4,6]]);
      p.rect(GOLD,grip.x-2.5,grip.y+6,5,5);
      p.rect('#e8d1a1',grip.x-.7,grip.y+7,1.4,3);
      seam(p,DARK,offset(grip,-3,11.5),offset(grip,3,11.5),.8);break;
    case 'empty':break;
  }
}

/** Everyday stance: a tool hand is supported by the same arm solver,
 * while an empty hand hangs naturally. Formal Warden art stays untouched. */
function civilianHandPosture(parts:CivilianRigParts,side:1|-1):HandPosture{
  if(side===-1||parts.prop==='empty')return [-.4,-.5,-14,0,0];
  if(parts.prop==='staff')return [1.1,2.4,-10.8,0,0];
  if(parts.stance==='working')return [-.6,4.7,-8.5,0,0];
  if(parts.stance==='upright')return [-.8,3.8,-10.5,0,0];
  return [.15,1,-13.1,0,0];
}
function humanoid(p:Painter,recipe:HumanoidRecipe,look:Look,view:DirectionalPixelView,pose:ArtPose){
  const q=projection(view,pose),ground=projection(view,{...pose,bob:0}),heavy=recipe.build==='heavy',hunched=recipe.build==='hunched',bone=recipe.body==='bone';
  const [,cos]=VIEWS[view],width=heavy?9.8:recipe.build==='lean'?7:8.2,hip=heavy?5.8:4.7;
  const height=hunched?-4:heavy?1:0,lean=hunched?4:pose.reach*.28;
  const civilian=recipe.civilian&&recipe.civilian.stance!=='formal'?recipe.civilian:undefined;
  // Aiming turns the shoulder girdle toward the shot, not the head.
  const bowAim=recipe.main==='BOW'&&(pose.animation==='attack'||pose.animation==='cast');
  const twist=bowAim?[.8,1.05,1.05,0][pose.frame]!:0;
  const legs=[-1,1].map(side=>{
    const f=pose.step*side*3.5+(recipe.main==='empty'?0:side*(twist>0?3:1.1));
    const raised=swingLift(pose,side,2.1);
    // Slightly straighter knees; preserve the exact planted foot targets.
    const root=v(side*hip,0,16+height*.4-pose.bob+(civilian?1.5:0));
    const solved=solveTwoBone(root,v(side*(hip+.7),f,1.1+raised),v(side*.15,1,0),8.8,9);
    const toe=v(solved.end.l,solved.end.f+2.2,solved.end.h);
    return {side,hip:projectVector(ground,root),knee:projectVector(ground,solved.joint),
      foot:projectVector(ground,solved.end),toe:projectVector(ground,toe)};
  }).sort((a,b)=>a.foot.depth-b.foot.depth);
  for(const leg of legs){
    const color=bone?BONE:tone(look.body,-.18),r=bone?1.15:heavy?2.45:2.05;
    joint(p,look,leg.hip,leg.knee,r,r*.79,color);
    joint(p,look,leg.knee,leg.foot,r*.81,r*.61,color);
    if(bone)oval(p,BONE,leg.knee,1.25,1.15);
    else{
      p.limb(look.shadow,leg.knee,leg.foot,r*.83,r*.82);
      p.limb(tone(look.body,-.31),offset(leg.knee,-.25,1),leg.foot,r*.55,r*.62);
    }
    p.limb(look.shadow,leg.foot,leg.toe,r*.85+ .5,r*.88+.35);
    p.limb(bone?BONE:tone(look.body,-.25),offset(leg.foot,-.15,-.4),offset(leg.toe,0,-.4),r*.63,r*.75);
    if(recipe.hero&&recipe.armor?.boots==='greaves'){
      const shin=point(leg.knee.x+(leg.foot.x-leg.knee.x)*.18,leg.knee.y+(leg.foot.y-leg.knee.y)*.18);
      p.limb(DARK,shin,leg.foot,r*.9,r*.73);p.limb(MAIL,shin,leg.foot,r*.65,r*.54);
      seam(p,MAIL_LIGHT,offset(shin,-.45,0),offset(leg.foot,-.35,-.3),.48);
      p.limb(MAIL_DARK,leg.foot,leg.toe,r*.75,r*.8);p.limb(MAIL_LIGHT,offset(leg.foot,-.2,-.4),offset(leg.toe,0,-.4),r*.42,r*.52);
    }
  }
  const armHeight=29+height-pose.bob,upper=heavy?8.2:recipe.build==='lean'?7.3:7.8,lower=heavy?7.8:recipe.build==='lean'?7.1:7.3;
  const rootFor=(side:1|-1)=>v(side*width*Math.cos(twist),lean+side*width*Math.sin(twist),armHeight);
  const stance=(held:HeldWeapon,side:1|-1)=>civilian?civilianHandPosture(civilian,side):recipe.hero?heroPosture(held,pose,side):posture(held,pose,side);
  const rigid=rigidTwoHanded(recipe);
  const bowX=bowAim&&pose.frame===2?-8:bowPull(pose);
  function solveArm(side:1|-1,held:HeldWeapon,support?:RigVec3){
    const root=rootFor(side);
    const [out,forward,down,yaw,tilt]=stance(held,side);
    const desired=support??v(root.l+side*out,root.f+forward,root.h+down);
    const other=side===1?(rigid?{root:rootFor(-1),x:0,y:supportY(held)}:
      held==='BOW'?{root:rootFor(-1),x:bowX,y:0}:undefined):undefined;
    const fit=recipe.hero&&held!=='empty'&&!support?
      fitHeroWeapon(held,side,desired,root,yaw,tilt,pose,look,upper,lower,other):
      {target:desired,yaw,tilt};
    const solved=solveTwoBone(root,fit.target,v(side*.75,-.6,-1),upper,lower);
    return {side,held,shoulder:projectVector(ground,root),elbow:projectVector(ground,solved.joint),
      grip:projectVector(ground,solved.end),attachment:weaponAttachment(held,solved.end,side,fit.yaw,fit.tilt)};
  }
  const mainArm=solveArm(1,recipe.main);
  const otherTarget=rigid?mainArm.attachment.local(0,supportY(recipe.main)):
    recipe.main==='BOW'?mainArm.attachment.local(bowX,0):undefined;
  const offArm=solveArm(-1,recipe.off,otherTarget);
  const arms=[mainArm,offArm].sort((a,b)=>
    (a.shoulder.depth+a.grip.depth*.5)-(b.shoulder.depth+b.grip.depth*.5)||a.side-b.side);
  function arm(a:typeof arms[number]){
    const raw=bone?BONE:recipe.body==='rag'&&recipe.build==='hunched'?look.skin:look.body;
    const r=bone?1.05:heavy?2.4:2;
    joint(p,look,a.shoulder,a.elbow,r+.3,r,raw);
    joint(p,look,a.elbow,a.grip,r*.85,r*.68,bone?BONE:recipe.body==='robe'?look.body:tone(look.skin,-.12));
    if(civilian){
      // A shaped cloth sleeve, not a separately outlined combat pauldron.
      const sleeve=civilian.costume==='apron'?0.48:.82;
      const cuff=point(a.elbow.x+(a.grip.x-a.elbow.x)*sleeve,a.elbow.y+(a.grip.y-a.elbow.y)*sleeve);
      p.limb(look.body,a.elbow,cuff,r*.83,r*.71);
      seam(p,tone(look.body,-.22),offset(cuff,-.65,-.35),offset(cuff,.7,.25),.48);
    }else if(!bone){
      oval(p,look.shadow,a.shoulder,r+1.1,r+1);
      oval(p,look.highlight,offset(a.shoulder,-.35,-.65),r+.4,r*.65);
      if(enemyMaterial(recipe))poly(p,tone(look.highlight,.29),a.shoulder,[[-1.45,-.95],[-.65,-1.45],[.8,-1.25],[1.1,-.6],[-.35,-.65],[-1.2,-.25]]);
      if(recipe.body==='plate'||recipe.body==='leather')seam(p,tone(look.highlight,-.25),offset(a.grip,-1.5,-2.5),offset(a.grip,1.5,-2.5),.7);
    }
    if(recipe.hero&&recipe.armor?.chest==='hauberk'){
      oval(p,DARK,a.shoulder,r+1.5,r+1);oval(p,MAIL,a.shoulder,r+1,r+.55);
      seam(p,MAIL_LIGHT,offset(a.shoulder,-r,-.7),offset(a.shoulder,r*.4,-1.1),.6);
    }
    if(recipe.hero&&recipe.armor?.gloves==='gauntlets'){
      const cuff=point(a.elbow.x+(a.grip.x-a.elbow.x)*.62,a.elbow.y+(a.grip.y-a.elbow.y)*.62);
      p.limb(DARK,cuff,a.grip,r*.86,r*.72);p.limb(MAIL,cuff,a.grip,r*.65,r*.55);
      seam(p,MAIL_LIGHT,offset(cuff,-.35,-.25),offset(a.grip,-.35,-.25),.4);
    }
    weapon(p,a.held,a.attachment,ground,pose,look,view,!!recipe.hero);
    if(recipe.civilian&&a.side===1)civilianProp(p,recipe.civilian.prop,look,a.grip);
    if(a.held!=='SHIELD'){
      oval(p,look.shadow,a.grip,bone?1.45:1.85,1.8);
      const gauntlet=!!recipe.hero&&recipe.armor?.gloves==='gauntlets';
      oval(p,gauntlet?MAIL:bone?BONE:look.skin,offset(a.grip,-.25,-.2),bone?1.05:1.45,1.4);
      if(!bone&&a.held!=='empty')seam(p,gauntlet?MAIL_DARK:tone(look.skin,-.18),offset(a.grip,-.6,.4),offset(a.grip,.8,.2),.35);
      if(recipe.body==='rag'&&recipe.build==='hunched'&&a.held==='empty')
        for(let i=-1;i<=1;i++)seam(p,tone(look.skin,.34),offset(a.grip,i*.8,1),offset(a.grip,i*1.1,3),.42);
    }
  }
  // Rear arm behind the body; near arm and its attachment are painted last.
  arm(arms[0]!);
  const shoulder=q(0,lean,29+height),waist=q(0,0,19+height*.3),head=q(0,lean+.3,37+height);
  const torsoW=twist>0?Math.max(width*.64,Math.abs(mainArm.shoulder.x-offArm.shoulder.x)/2):width*(.72+.28*Math.abs(cos)),waistW=hip*(.85+.15*Math.abs(cos));
  if(bone){
    joint(p,look,shoulder,waist,1.65,1.25,BONE);
    oval(p,look.shadow,offset(waist,0,1.5),waistW,3.5);
    oval(p,BONE,offset(waist,-waistW*.4,1),2.6,2.3);oval(p,BONE,offset(waist,waistW*.4,1),2.6,2.3);
    oval(p,look.shadow,offset(waist,0,1.6),1.5,1.4);
    for(let i=0;i<4;i++){
      const y=shoulder.y+2.5+i*2.7,r=torsoW*(1-i*.11);
      const left=point(shoulder.x-r,y),mid=point(shoulder.x,y+1.5),right=point(shoulder.x+r,y);
      seam(p,look.shadow,left,mid,1.25);seam(p,look.shadow,mid,right,1.25);
      seam(p,BONE,left,mid,.72);seam(p,BONE,mid,right,.72);
      if(enemyMaterial(recipe)){
        // Narrow ivory ridge inside each original rib stroke.
        for(const side of [-1,1]){
          const a=point(shoulder.x+side*r*.28,y+1.08),b=point(shoulder.x+side*r*.70,y+.45);
          p.poly(tone(look.highlight,.29),[offset(a,0,-.29),offset(b,0,-.29),offset(b,0,.24),offset(a,0,.24)]);
        }
      }
    }
  }else{
    const top=shoulder.y,bot=waist.y+3;
    const torso=[point(shoulder.x-torsoW-1,top+2),point(shoulder.x-torsoW+1,top-2),
      point(shoulder.x-3,top-3),point(shoulder.x+3,top-3),point(shoulder.x+torsoW-1,top-2),
      point(shoulder.x+torsoW+1,top+2),point(waist.x+waistW+1,bot),point(waist.x,bot+1),point(waist.x-waistW-1,bot)];
    p.poly(look.shadow,torso);
    p.poly(look.body,[point(shoulder.x-torsoW,top+1),point(shoulder.x-torsoW+2,top-1),
      point(shoulder.x+torsoW-2,top-1),point(shoulder.x+torsoW,top+1),
      point(waist.x+waistW,bot-.6),point(waist.x,bot+.1),point(waist.x-waistW,bot-.6)]);
    p.poly(look.highlight,[point(shoulder.x-torsoW+1,top+.5),point(shoulder.x-2,top-1.4),
      point(shoulder.x+torsoW-2,top+.5),point(shoulder.x+2,top+3),point(shoulder.x-torsoW+2,top+4)]);
    if(recipe.body==='robe'||recipe.body==='rag'){
      const bottom=q(0,0,recipe.body==='robe'?(recipe.hero?8:3):11),hem=recipe.body==='robe'?waistW+4:waistW+1;
      p.poly(look.shadow,[point(waist.x-waistW,waist.y),point(waist.x+waistW,waist.y),
        point(bottom.x+hem,bottom.y),point(bottom.x+hem*.4,bottom.y-1),point(bottom.x,bottom.y+1),
        point(bottom.x-hem*.45,bottom.y-1.3),point(bottom.x-hem,bottom.y)]);
      p.poly(look.body,[point(waist.x-waistW+.6,waist.y),point(waist.x+waistW-.6,waist.y),
        point(bottom.x+hem-1,bottom.y-1),point(bottom.x,bottom.y-.5),point(bottom.x-hem+1,bottom.y-1)]);
      seam(p,look.highlight,offset(waist,-2,0),offset(bottom,-hem*.45,-1),.7);
      seam(p,tone(look.body,-.24),offset(waist,2,0),offset(bottom,hem*.35,-1),.8);
    }
    if(recipe.body==='plate'){
      poly(p,tone(look.highlight,-.12),shoulder,[[-torsoW+1,1],[0,4],[torsoW-1,1],[torsoW-2,7],[0,11],[-torsoW+2,7]]);
      seam(p,tone(look.highlight,.27),offset(shoulder,-torsoW+1,1),offset(shoulder,0,4),.65);
      seam(p,look.accent,offset(shoulder,0,5),offset(waist,0,1),.8);
    }else if(civilian){
      // Linen opening, collar and stitched folds instead of the combat strap.
      seam(p,tone(look.body,-.28),offset(shoulder,-2,-.5),offset(shoulder,0,3.5),.65);
      seam(p,tone(look.body,-.28),offset(shoulder,2,-.5),offset(shoulder,0,3.5),.65);
      seam(p,tone(look.highlight,-.16),offset(shoulder,-torsoW*.55,3),offset(waist,-waistW*.5,0),.55);
    }else if(!back(view)){
      // Cross-body strap and a clasp; robe uses a shaped hanging stole.
      if(recipe.body==='robe')poly(p,look.accent,shoulder,[[-2,1],[2,1],[3,12],[0,14],[-3,12]]);
      else{
        seam(p,tone(look.shadow,.12),offset(shoulder,-torsoW+1,1),offset(waist,waistW-1,1),1.35);
        seam(p,tone(look.accent,-.12),offset(shoulder,-torsoW+1,.6),offset(waist,waistW-1,.6),.5);
        oval(p,look.accent,offset(shoulder,-1,5),1.35,1.35);
      }
    }else seam(p,tone(look.body,-.23),offset(shoulder,0,2),offset(waist,0,1),.8);
    if(enemyMaterial(recipe))enemyTorsoMaterial(p,recipe,look,shoulder,waist);
    if(recipe.hero&&recipe.armor?.chest==='hauberk'){
      poly(p,DARK,shoulder,[[-torsoW,1],[-torsoW+1,-1],[torsoW-1,-1],[torsoW,1],[waistW,bot-top],[-waistW,bot-top]]);
      poly(p,MAIL,shoulder,[[-torsoW+1,1],[torsoW-1,1],[waistW-.6,bot-top-.6],[-waistW+.6,bot-top-.6]]);
      for(let y=3;y<bot-top-1;y+=2.1){const span=torsoW-(torsoW-waistW)*y/Math.max(1,bot-top);for(let x=-span+1;x<span-1;x+=2.7){
        p.rect(MAIL_LIGHT,shoulder.x+x+(Math.round(y)%2)*.4,top+y,.8,.5);
        p.rect(MAIL_DARK,shoulder.x+x+1,top+y+.5,.7,.5);
      }}
      poly(p,look.shadow,shoulder,[[-2,1],[2,1],[2.7,bot-top-.4],[-2.7,bot-top-.4]]);
      poly(p,look.accent,shoulder,[[-1.4,1.5],[1.4,1.5],[1.8,bot-top-1],[-1.8,bot-top-1]]);
    }else if(recipe.hero){
      // Class-specific stitched collar, textile and clasp, not fake armor.
      seam(p,look.accent,offset(shoulder,-torsoW*.55,1),offset(shoulder,0,3),.65);
      seam(p,look.accent,offset(shoulder,0,3),offset(shoulder,torsoW*.55,1),.65);
      if(recipe.hero==='PALADIN'){seam(p,look.accent,offset(shoulder,0,4),offset(waist,0,-1),.65);seam(p,look.accent,offset(shoulder,-2.5,6),offset(shoulder,2.5,6),.65);}
      if(recipe.hero==='NECROMANCER')oval(p,look.accent,offset(shoulder,0,6),1.7,1.35);
      if(recipe.hero==='WARLOCK')poly(p,look.accent,shoulder,[[0,4],[-2.5,7],[0,10],[2.5,7]]);
    }
    if(recipe.civilian)civilianCostume(p,recipe.civilian,look,shoulder,waist,torsoW,waistW);
    seam(p,look.shadow,offset(waist,-waistW,1.5),offset(waist,waistW,1.5),1.25);
    seam(p,tone(look.accent,-.32),offset(waist,-waistW+.5,1.2),offset(waist,waistW-.5,1.2),.55);
    if(!back(view)&&!civilian)oval(p,GOLD,offset(waist,0,1.3),1.1,1.1);
  }
  joint(p,look,shoulder,offset(head,0,4.2),1.65,1.85,recipe.head==='skull'?BONE:look.skin);
  humanoidHead(p,recipe,look,view,head,heavy?5.65:5);
  if(recipe.civilian)civilianHeadwear(p,recipe.civilian,look,head,view);
  arm(arms[1]!);
  if((recipe.main==='BOW'||rigid)&&!back(view)&&arms[0]===offArm){
    // Fingers cover the string at its real draw point, even when the arm
    // was rendered behind the torso and the near bow was painted afterward.
    oval(p,look.shadow,offArm.grip,bone?1.45:1.85,1.8);
    oval(p,recipe.hero&&recipe.armor?.gloves==='gauntlets'?MAIL:bone?BONE:look.skin,offset(offArm.grip,-.25,-.2),bone?1.05:1.45,1.4);
  }
  // A small rear quiver or cultist pendant follows the torso, not the weapon.
  if(recipe.main==='BOW'&&back(view)){
    const a=offset(shoulder,-3,-5),b=offset(waist,3,-2);
    p.limb(look.shadow,a,b,2.25,2);p.limb(LEATHER,a,b,1.65,1.4);
    for(let i=-1;i<=1;i++)seam(p,look.accent,offset(a,i,-4),offset(a,i+1,0),.5);
  }
}

/** Surface marks are deliberately inset into existing opaque shapes.
 * No new exterior geometry, joints, animation frames or runtime sprites. */
function quadrupedCoat(p:Painter,look:Look,rump:RigPoint,chest:RigPoint,boar:boolean){
  const dx=chest.x-rump.x,dy=chest.y-rump.y,length=Math.max(.1,Math.hypot(dx,dy));
  const ux=dx/length,uy=dy/length;
  const ink=tone(look.highlight,boar?.31:.23),shade=tone(look.body,boar?-.30:-.25);
  // Orient tufts along the projected body axis. All vertices are within
  // 4 logical pixels of its centreline, inside even the narrow wolf coat.
  const mark=(color:string,t:number,across:number,vertices:readonly (readonly [number,number])[])=>{
    const center=point(rump.x+dx*t-uy*across,rump.y+dy*t+ux*across);
    p.poly(color,vertices.map(([x,y])=>point(center.x+ux*x-uy*y,center.y+uy*x+ux*y)));
  };
  if(boar){
    for(const t of [.18,.43,.68]){
      mark(shade,t,1.35,[[-1.4,-1.8],[.8,-1.4],[1.8,.7],[.25,.25],[-.8,1.4]]);
      mark(ink,t,-1.35,[[-1.6,-.65],[.7,-1.15],[1.8,.05],[.3,.55],[-.75,.15]]);
    }
  }else{
    for(const t of [.2,.48,.76]){
      mark(shade,t,1.2,[[-2,-1.1],[.4,-1.4],[2.2,-.1],[.5,.4],[1.4,1.2],[-1.4,.8]]);
      mark(ink,t,-1.3,[[-2,-.55],[.35,-1.15],[1.9,-.15],[.4,.1],[1,.65],[-1.2,.35]]);
    }
  }
}
function quadrupedFaceMaterial(p:Painter,look:Look,head:RigPoint,boar:boolean,rear:boolean){
  const ink=tone(look.highlight,boar?.31:.23);
  // Tapered cheek fur versus short coarse bristles. Stay well inside
  // the head radius, below the ear roots and away from the eye sockets.
  if(boar){
    poly(p,ink,head,[[-2.8,-2],[-1.4,-2.8],[-1.8,-.4],[-2.7,.3]]);
    // A broad inset forehead bristle survives the head-on snout/ear layers.
    poly(p,ink,head,[[-1.8,-2.6],[-.8,-3.6],[.6,-3.8],[1.8,-2.8],[.8,-1.9],[-.5,-2.1]]);
    poly(p,tone(look.body,-.30),head,[[.2,-2.7],[1.25,-2.5],[1.8,-.3],[.85,-.8]]);
  }else{
    poly(p,ink,head,[[-3,-1.8],[-1.4,-2.7],[-.6,-2.15],[-1.7,-1.05],[-1.1,-.4],[-2.7,.65]]);
    poly(p,tone(look.body,-.25),head,[[.9,-2.6],[2.4,-1.5],[2.9,.2],[1.7,-.6]]);
  }
  if(rear)poly(p,ink,head,[[-1.3,.5],[-.15,-.15],[1.45,.65],[.2,1.65],[-.1,1.05]]);
}
function quadruped(p:Painter,recipe:QuadrupedRecipe,look:Look,view:DirectionalPixelView,pose:ArtPose){
  const boar=recipe.breed==='boar',q=projection(view,pose),ground=projection(view,{...pose,bob:0}),reach=pose.reach*.45;
  const chest=q(0,7+reach,boar?15:16),rump=q(0,-8,boar?13:14);
  const head=q(0,13+reach,boar?17:20+pose.lift*.1),snout=q(0,19+reach,boar?15:17);
  const tailBase=q(0,-12,14),tailMid=q(0,-17,boar?13:18),tailTip=q(0,boar?-19:-21,boar?16:16+pose.step);
  joint(p,look,tailBase,tailMid,boar?1.45:2.8,boar?.7:2.1);
  joint(p,look,tailMid,tailTip,boar?.7:2,boar?.45:.6);
  const legs:{hip:Projected;knee:Projected;ankle:Projected;paw:Projected;front:boolean}[]=[];
  for(const side of [-1,1])for(const front of [false,true]){
    const group=side*(front?1:-1),phase=pose.step*group,f=front?7:-8,l=side*(boar?5:4.5);
    const raised=swingLift(pose,group,2);
    const root=v(l,f,12-pose.bob);
    const paw=v(l,f+phase*4+1,1.1+raised);
    const solved=solveTwoBone(root,v(l,paw.f-(front?.8:1.8),3.3+raised),
      v(side*.15,front?-1:1,0),front?5.7:6,front?5.5:5.8);
    legs.push({hip:projectVector(ground,root),knee:projectVector(ground,solved.joint),
      ankle:projectVector(ground,solved.end),paw:projectVector(ground,paw),front});
  }
  legs.sort((a,b)=>a.hip.depth-b.hip.depth||a.paw.depth-b.paw.depth);
  const leg=(l:typeof legs[number])=>{
    joint(p,look,l.hip,l.knee,l.front?2.4:3.1,1.55);
    joint(p,look,l.knee,l.ankle,1.5,1.05,tone(look.body,-.12));
    p.limb(look.shadow,l.ankle,l.paw,1.6,1.95);
    p.limb(boar?tone(look.shadow,.25):tone(look.body,-.24),offset(l.ankle,-.25,0),offset(l.paw,-.25,-.4),.95,1.35);
    if(boar)poly(p,tone(look.shadow,.47),l.paw,[[-.95,-.75],[.7,-.75],[.55,.05],[-.65,.3]]);
  };
  for(const l of legs.slice(0,2))leg(l);
  p.limb(look.shadow,rump,chest,boar?7.3:6.25,boar?8.7:7.6);
  p.limb(look.body,rump,chest,boar?6.6:5.6,boar?8:6.9);
  p.limb(tone(look.body,-.2),offset(rump,.5,2.7),offset(chest,.5,3),boar?3.7:3,boar?4.8:4);
  p.limb(look.highlight,offset(rump,-.45,-2.4),offset(chest,-.55,-3),boar?3.3:2.8,boar?3.7:3.25);
  quadrupedCoat(p,look,rump,chest,boar);
  // Jagged fur/bristle ridge with an organic stepped silhouette.
  for(let i=0;i<5;i++){
    const f=-8+i*3.5,a=q(0,f,boar?22:21.4);
    poly(p,i%2?look.body:look.highlight,a,[[-2.2,1],[-1,-1.7],[.2,-3+(i%2)],[1.9,1.5]]);
  }
  const rear=back(view);
  if(rear){ // head lies beyond the shoulder in the back view
    oval(p,look.shadow,head,boar?5.6:5.2,5.6);
    oval(p,look.body,offset(head,-.4,-.4),boar?4.8:4.5,4.8);
    quadrupedFaceMaterial(p,look,head,boar,true);
  }
  for(const l of legs.slice(2))leg(l);
  if(!rear){
    joint(p,look,chest,head,boar?5.9:4.7,boar?5.1:4.25);
    p.limb(look.shadow,head,snout,boar?5.2:4.6,boar?3.5:2.65);
    p.limb(look.body,head,snout,boar?4.55:3.95,boar?3:2.2);
    p.limb(look.skin,offset(head,.4,1.6),offset(snout,.3,1.4),boar?2.6:1.8,boar?2.9:1.75);
    oval(p,look.shadow,offset(snout,.45,.2),boar?2.4:1.7,boar?1.7:1.35);
    quadrupedFaceMaterial(p,look,head,boar,false);
    if(boar)poly(p,tone(look.skin,.26),snout,[[-1.4,-.75],[1.25,-.9],[1.35,-.3],[-1.2,-.2]]);
    if(view==='s')for(const x of [-2.7,2.7]){oval(p,look.shadow,offset(head,x,-1.2),1.2,1.1);oval(p,look.accent,offset(head,x,-1.25),.65,.55);}
    else{oval(p,look.shadow,offset(head,1,-1.55),1.25,1.05);oval(p,look.accent,offset(head,1.3,-1.55),.65,.5);}
    seam(p,look.shadow,offset(snout,-1.5,1.8),offset(snout,1.6,1.7),.45);
    if(boar){
      for(const side of [-1,1])poly(p,BONE,offset(snout,side*2.2,1.5),[[0,0],[side*2.8,2],[side*3.4,-2],[side*1.2,1]]);
    }else if(pose.animation==='attack'&&pose.frame===2)poly(p,BONE,offset(snout,0,1.5),[[-1,0],[1,0],[.5,1.8]]);
  }
  // Ears are triangular lobes (wolf) or broad short folds (boar), attached
  // to the actual head in each direction; no head-sized rectangular blocks.
  const ears=view==='e'?[-2.6,1.5]:[-3.4,3.4];
  for(const x of ears){
    const ear=offset(head,x,-3);
    poly(p,look.shadow,ear,[[-2.1,1],[-1.3,boar?-3.8:-6.2],[1,boar?-3:-5.2],[2.2,1]]);
    poly(p,look.body,ear,[[-1.4,.4],[-.8,boar?-2.8:-4.8],[.8,boar?-2.3:-4],[1.4,.4]]);
    poly(p,tone(look.skin,-.18),ear,[[-.6,0],[0,boar?-2:-3.8],[.8,.1]]);
  }
}

function arachnid(p:Painter,look:Look,view:DirectionalPixelView,pose:ArtPose){
  const q=projection(view,pose),ground=projection(view,{...pose,bob:0}),abdomen=q(0,-5,9),head=q(0,6+pose.reach*.25,7.8);
  const legs:{a:Projected;b:Projected;c:Projected;d:Projected}[]=[];
  for(const side of [-1,1])for(let i=0;i<4;i++){
    const f=-6+i*4,group=(i+(side===1?1:0))%2===0?1:-1,phase=pose.step*group;
    const stretch=side*(i===0||i===3?17.5:20),spread=(i-1.5)*3,raised=swingLift(pose,group,2.3);
    const root=v(side*3,f,8-pose.bob);
    const solved=solveTwoBone(root,v(stretch*.84,f+spread+phase*2,8+raised*.4),v(side*.35,0,1),10.5,10.5);
    legs.push({a:projectVector(ground,root),b:projectVector(ground,solved.joint),c:projectVector(ground,solved.end),
      d:ground(stretch,f+spread+phase*3,raised)});
  }
  legs.sort((a,b)=>a.a.depth-b.a.depth||a.d.depth-b.d.depth);
  const leg=(l:typeof legs[number])=>{
    p.limb(look.shadow,l.a,l.b,1.6,1.25);p.limb(look.body,l.a,l.b,1, .72);
    p.limb(look.shadow,l.b,l.c,1.3,1);p.limb(look.highlight,offset(l.b,-.2,-.25),l.c,.65,.55);
    p.limb(look.shadow,l.c,l.d,1.05,.65);p.limb(look.body,l.c,l.d,.65,.4);
    oval(p,look.highlight,l.b,1.05,.85);oval(p,look.body,l.c,.85,.8);
    poly(p,tone(look.highlight,.38),l.b,[[-.65,-.25],[.5,-.35],[.35,.2],[-.4,.25]]);
  };
  for(const l of legs.slice(0,4))leg(l);
  oval(p,look.shadow,abdomen,8.8,8.2);oval(p,look.body,offset(abdomen,-.1,-.4),8,7.4);
  oval(p,look.highlight,offset(abdomen,-1.7,-2.5),5.6,3.6);
  // Inset segmented shell plates: curved dark seams and short specular
  // edges rather than flat rectangular bands or a new opaque silhouette.
  for(const y of [-3.6,.1,3.8]){
    const at=offset(abdomen,0,y);
    poly(p,tone(look.body,-.32),at,[[-5,-.9],[-2.8,.25],[0,.65],[2.8,.25],[5,-.9],[2.9,1.1],[0,1.5],[-2.9,1.1]]);
    poly(p,tone(look.highlight,.38),at,[[-4.5,-1.4],[-2.5,-.7],[.1,-.4],[1.7,-.65],[.2,.2],[-2.7,-.1],[-4.4,-.85]]);
  }
  // Chitin plates and a restrained venom marking across the abdomen.
  for(let i=-1;i<=1;i++){
    const at=offset(abdomen,i*3,-1.4);
    poly(p,tone(look.accent,-.35),at,[[-1.2,0],[0,-2],[1.5,0],[0,1.7]]);
  }
  oval(p,look.shadow,head,5.9,5.2);oval(p,look.body,offset(head,-.3,-.4),5.2,4.5);
  oval(p,look.highlight,offset(head,-.6,-1.6),3.2,2.3);
  poly(p,tone(look.highlight,.38),head,[[-3,-1.5],[-1.7,-2.75],[.35,-2.8],[1.8,-1.8],[.1,-2.05],[-1.3,-1.7],[-2.3,-.6]]);
  poly(p,tone(look.body,-.32),head,[[1.8,-2.1],[3.3,-.8],[3.6,.9],[2.65,.4],[2.5,-.75]]);
  for(const l of legs.slice(4))leg(l);
  if(!back(view)){
    const eyes=view==='s'?[-3.4,-1.3,1.3,3.4]:[-1,1.2,3];
    for(const x of eyes){oval(p,look.shadow,offset(head,x,1.6),1.15,1);oval(p,look.accent,offset(head,x,1.45),.65,.65);}
    for(const side of [-1,1]){
      const root=offset(head,side*2.1,3),tip=offset(head,side*1.2,6.7);
      p.limb(look.shadow,root,tip,1.15,.55);p.limb(tone(look.highlight,.25),root,tip,.65,.35);
    }
  }
}

function specter(p:Painter,look:Look,view:DirectionalPixelView,pose:ArtPose){
  const q=projection(view,pose),head=q(0,1,33),shoulder=q(0,0,26),waist=q(0,-1,16),tail=q(0,-2,5);
  const sway=pose.step*2+pose.reach*.25;
  poly(p,look.shadow,shoulder,[[-11,1],[-7,-4],[6,-4],[11,1],[9,9],[7,18],[9+sway,23],[2+sway,20],[-2+sway,25],[-7+sway,19],[-10,9]]);
  p.poly(look.body,[offset(shoulder,-9,0),offset(shoulder,-5,-3),offset(shoulder,5,-3),offset(shoulder,9,0),offset(waist,6,2),
    offset(tail,7+sway,-1),offset(tail,1+sway,-3),offset(tail,-2+sway,2),offset(tail,-5+sway,-2),offset(waist,-6,2)]);
  p.poly(look.highlight,[offset(shoulder,-7,0),offset(shoulder,-3,-2),offset(shoulder,3,0),offset(waist,-2,-1),offset(tail,-4+sway,-1),offset(waist,-5,2)]);
  seam(p,tone(look.highlight,.17),offset(shoulder,2,1),offset(waist,3,4),.65);
  // Layered, ghostly mantle folds painted opaquely within the old shape.
  const ink=tone(look.highlight,.29),shade=tone(look.body,-.28);
  p.poly(shade,[offset(shoulder,3,2),offset(waist,4,0),offset(waist,2.8,5),offset(tail,1+sway,-4),offset(waist,1.3,3)]);
  p.poly(ink,[offset(shoulder,-4,1),offset(shoulder,-1,1),offset(waist,-2.2,-1),offset(waist,-3.4,3),offset(waist,-3.5,-1)]);
  p.poly(ink,[offset(waist,-2.2,2),offset(waist,-.7,1),offset(tail,-1+sway,-4),offset(tail,-2.5+sway,-3)]);
  for(const side of [-1,1]){
    const a=offset(shoulder,side*7,1),b=offset(shoulder,side*(11+pose.reach*.2),6-pose.lift*.3),c=offset(waist,side*12,-pose.lift*.4);
    joint(p,look,a,b,2.8,2.1);p.limb(look.body,b,c,2,1);
    seam(p,look.highlight,offset(b,-.5,-.5),c,.7);
  }
  poly(p,look.shadow,head,[[-7,5],[-7,-2],[-5,-7],[0,-9],[5,-7],[7,-2],[7,5],[0,8]]);
  poly(p,look.body,head,[[-6,4],[-6,-2],[-4,-6],[0,-8],[4,-6],[6,-2],[6,4],[0,7]]);
  poly(p,look.highlight,head,[[-5,-1],[-3,-6],[0,-7],[4,-5],[-1,-4],[-4,2]]);
  poly(p,ink,head,[[-3.5,-4.2],[-1.5,-6.2],[.8,-6.5],[2.5,-5.25],[.1,-5.1],[-2.1,-3.8]]);
  if(!back(view)){
    oval(p,tone(look.shadow,-.15),offset(head,view==='s'?0:1.3,0),4,4.6);
    for(const x of view==='s'?[-2,2]:[1.9]){
      oval(p,look.accent,offset(head,x,-1),1.35,1.15);oval(p,tone(look.accent,.65),offset(head,x,-1.2),.65,.55);
    }
    poly(p,tone(look.skin,-.1),head,[[-2.3,2],[0,3.2],[2.3,2],[0,5]]);
  }
}

/** Low, family-specific final silhouettes. Ground origin and footprint
 * remain presentation-only, and all parts are still clipped by the painter. */
function fallen(p:Painter,recipe:EnemyRigRecipe,look:Look,view:DirectionalPixelView,pose:ArtPose){
  const q=projection(view,{...pose,bob:0});
  if(recipe.family==='quadruped'){
    const rump=q(0,-8,2),chest=q(0,6,2.5),head=q(0,13,1.9),snout=q(0,18,1);
    const boar=recipe.breed==='boar';
    for(const side of [-1,1]){
      joint(p,look,q(side*3,-6,1),q(side*7,-10,.8),2.3,1.15);
      joint(p,look,q(side*3,5,1),q(side*7,8,.8),2,1);
    }
    joint(p,look,q(0,-12,1),q(0,-19,.8),boar?1:2,.6);
    joint(p,look,rump,chest,boar?6.4:5.1,boar?6.9:5.5);
    joint(p,look,head,snout,boar?4.1:3.5,2);
    seam(p,look.shadow,offset(snout,-1,.3),offset(snout,1,.3),.65);
    poly(p,look.body,head,[[-2,-1],[-3,-4],[.4,-2],[2,0]]);
    if(boar)poly(p,BONE,snout,[[0,0],[3,1],[2,-1]]);
    return;
  }
  if(recipe.family==='arachnid'){
    const abdomen=q(0,-5,3),head=q(0,5,1.5);
    for(const side of [-1,1])for(let i=0;i<4;i++){
      const f=-5+i*3;
      joint(p,look,q(side*2,f,1.2),q(side*(8+i%2*2),f+2,1.6),1.25,.8);
      joint(p,look,q(side*(8+i%2*2),f+2,1.6),q(side*(5+i%2*3),f+5,.4),.8,.4);
    }
    oval(p,look.shadow,abdomen,8.7,4.6);oval(p,look.body,offset(abdomen,-.3,-.4),7.8,4);
    oval(p,look.highlight,offset(abdomen,-1.5,-1),4.3,2);
    oval(p,look.shadow,head,5.2,3.2);oval(p,look.body,head,4.4,2.5);
    return;
  }
  if(recipe.family==='specter'){
    const middle=q(0,0,1.5);
    poly(p,look.shadow,middle,[[-15,-1],[-8,-5],[2,-4],[12,-2],[15,1],[7,4],[1,2],[-5,4],[-11,1]]);
    poly(p,look.body,middle,[[-12,-1],[-7,-4],[1,-3],[10,-1],[12,1],[5,2],[-2,1],[-6,3]]);
    seam(p,look.highlight,offset(middle,-8,-2),offset(middle,6,.5),.85);return;
  }
  const hips=q(0,-4,1.7),shoulders=q(0,5,2),head=q(0,11,1.4),bone=recipe.body==='bone';
  for(const side of [-1,1]){
    const color=bone?BONE:tone(look.body,-.16);
    joint(p,look,q(side*2,-4,1),q(side*4,-11,.9),bone?1:2,bone?.85:1.4,color);
    joint(p,look,q(side*3,4,1.3),q(side*5,4,.8),bone?1.05:1.9,1.1,color);
    if(recipe.hero&&recipe.armor?.boots==='greaves')p.limb(MAIL,q(side*3,-8,1),q(side*4,-11,.9),1.65,1.25);
  }
  joint(p,look,hips,shoulders,bone?2.2:4.1,bone?2.7:5,bone?BONE:recipe.hero&&recipe.armor?.chest==='hauberk'?MAIL:look.body);
  oval(p,look.shadow,head,4.3,3.3);
  oval(p,recipe.hero&&recipe.armor?.helmet==='helm'?MAIL:recipe.head==='skull'?BONE:recipe.head==='helm'?look.highlight:look.skin,offset(head,-.4,-.4),3.6,2.7);
  // Lay the actual attachment plane flat beside the wrist. Preserve the
  // equipped part (blade/axe/mace/bow/staff/shield) rather than a generic bar.
  const groundedPart=(kind:HeldWeapon,hand:1|-1)=>{
    if(kind==='empty')return;
    const grip=v(hand*5,4,.8);
    const attachment=recipe.hero?fitFallenWeapon(kind,hand,grip,pose,look):groundWeaponAttachment(grip,kind,hand,-.8);
    weapon(p,kind,attachment,q,pose,look,view,!!recipe.hero);
  };
  groundedPart(recipe.main,1);groundedPart(recipe.off,-1);
  // A fallen hand still covers its own grip. Painting it before the torso
  // and discarded weapon hid both gauntlets in oblique views.
  if(recipe.hero){
    for(const side of [-1,1]){
      const wrist=q(side*5,4,.8);
      oval(p,look.shadow,wrist,1.7,1.3);
      oval(p,recipe.armor?.gloves==='gauntlets'?MAIL:look.skin,offset(wrist,-.2,-.25),1.35,1);
      if(recipe.armor?.gloves==='gauntlets')seam(p,MAIL_LIGHT,offset(wrist,-.7,-.6),offset(wrist,.3,-.6),.32);
    }
  }
}

export function paintOrganicActor(ctx:Pick<CanvasRenderingContext2D,'fillStyle'|'fillRect'>,recipe:EnemyRigRecipe,look:Look,
  animation:PixelAnimation,frame:number,view:DirectionalPixelView):void{
  const collapse=animation==='death'?[.84,.62,.38,1][frame]!:1;
  const p=createRigPixelPainter(ctx,48,56,collapse),pose=poseFor(animation,frame);
  shadow(p,recipe.family==='quadruped'||recipe.family==='arachnid'?18:13);
  // Collapse the same modular parts about the planted foot line, including
  // weapon attachments. The final low silhouette is stable, no out-of-cell art.
  if(animation==='death'&&frame===3){fallen(p,recipe,look,view,pose);return;}
  switch(recipe.family){
    case 'humanoid':
      humanoid(p,recipe,look,view,pose);
      if(recipe.hero&&animation!=='attack'&&animation!=='block')for(const mark of pixelClassCombatMarks(recipe.hero,animation,frame))p.rect(mark.color,mark.x,mark.y,mark.size,mark.size);
      break;
    case 'quadruped':quadruped(p,recipe,look,view,pose);break;
    case 'arachnid':arachnid(p,look,view,pose);break;
    case 'specter':specter(p,look,view,pose);break;
  }
}
