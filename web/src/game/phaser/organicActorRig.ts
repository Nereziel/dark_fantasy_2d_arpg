// MIT — authored 2.5D anatomical rigs, baked once per view/recipe atlas.
// All joints are local lateral/forward/height coordinates, never world collision.
// Shapes are genuine native pixel polygons, with separate body and attachment art.
import type {DirectionalPixelView} from './isometricActorFacing';
import type {PixelActorLook,PixelAnimation} from './pixelSpriteAtlas';
import type {EnemyRigRecipe,HumanoidRecipe,QuadrupedRecipe} from './actorRigRecipes';
import {createRigPixelPainter,point,offset,type RigPoint,type RigPixelPainter} from './rigPixelPainter';
import {pixelTone} from './nativePixelArt';
import {paintHeldWeapon,type HeldWeapon} from './heroHandArt';

type Painter=RigPixelPainter;
type Look=PixelActorLook;
type Projected=RigPoint&{depth:number};
type Project=(lateral:number,forward:number,height:number)=>Projected;
type ArtPose={animation:PixelAnimation;frame:number;step:number;bob:number;reach:number;lift:number;shift:number};
const DARK='#1c2028', BONE='#d8cba9', STEEL='#a8b7bd', EDGE='#e0e5dd', SHADE='#5b6971',
  WOOD='#815a3d', LEATHER='#523d30', GOLD='#c8a265';
const tone=pixelTone;
const VIEWS:Readonly<Record<DirectionalPixelView,readonly [number,number]>>={
  s:[0,1],se:[Math.SQRT1_2,Math.SQRT1_2],e:[1,0],ne:[Math.SQRT1_2,-Math.SQRT1_2],n:[0,-1]
};
const back=(view:DirectionalPixelView)=>view==='n'||view==='ne';
function poseFor(animation:PixelAnimation,frame:number):ArtPose{
  const walking=animation==='walk'||animation==='run'||animation==='dodge';
  const attack=animation==='attack';
  const casting=animation==='cast'||animation==='channel';
  return {animation,frame,step:walking?[-1,0,1,0][frame]!:0,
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
function weapon(p:Painter,kind:HeldWeapon,grip:RigPoint,side:1|-1,pose:ArtPose,look:Look){
  if(kind==='empty')return;
  const angle=kind==='SHIELD'?0:pose.animation==='attack'?[ -.22,-.45,.7,.12 ][pose.frame]!*side:0;
  const c=Math.cos(angle),s=Math.sin(angle);
  // The wooden bow grip is six local pixels into the arc, even when tilted.
  const local=(x:number,y:number)=>{const u=(x-(kind==='BOW'?6:0))*side;return point(grip.x+u*c-y*s,grip.y+u*s+y*c);};
  const shape=(ink:string,points:readonly (readonly [number,number])[])=>p.poly(ink,points.map(([x,y])=>local(x,y)));
  const line=(ink:string,x1:number,y1:number,x2:number,y2:number,a:number,b=a)=>p.limb(ink,local(x1,y1),local(x2,y2),a,b);
  const dot=(ink:string,x:number,y:number,rx:number,ry:number)=>oval(p,ink,local(x,y),rx,ry);
  const handle=()=>{line(DARK,0,-2,0,5,1.4);line(LEATHER,0,-1,0,4,.85);dot(GOLD,0,5,1.3,1);};
  switch(kind){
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
      const stringPull=pose.animation==='cast'||pose.animation==='attack'?-5:-.5;
      line(tone(STEEL,-.12),0,-16,stringPull,0,.4);
      line(tone(STEEL,-.12),stringPull,0,0,13,.4);
      for(let i=0;i<arc.length-1;i++){
        const a=arc[i]!,b=arc[i+1]!;
        line(DARK,a[0],a[1],b[0],b[1],1.5,1.2);line(WOOD,a[0],a[1],b[0],b[1],.85,.7);
      }
      line(GOLD,4,-12,6,-6,.65);line(GOLD,6,0,4,7,.6);
      line(LEATHER,6,-2,6,2,1);
      if(pose.animation==='cast'||pose.animation==='attack'){
        line(WOOD,stringPull,0,9,0,.45);shape(EDGE,[[10,0],[7,-1.5],[7,1.5]]);
      }
      return;
    }
    case 'STAFF':
      line(DARK,0,-19,0,10,1.5);line(WOOD,0,-18,0,9,.85);
      dot(DARK,0,-20,4.2,4.7);dot(GOLD,0,-20,3.5,4);
      shape(look.accent,[[0,-24],[-2.8,-20],[0,-16],[2.8,-20]]);
      shape(tone(look.accent,.5),[[0,-24],[-2,-20],[0,-20],[.8,-23]]);
      line(LEATHER,0,-2,0,4,1);return;
    case 'SHIELD':
      shape(DARK,[[-7,-9],[-3,-12],[3,-12],[7,-9],[7,1],[4,6],[0,9],[-4,6],[-7,1]]);
      shape(SHADE,[[-6,-8],[-2.5,-11],[2.5,-11],[6,-8],[6,1],[3.3,5.5],[0,8],[-3.3,5.5],[-6,1]]);
      shape(tone(look.body,.05),[[-4.8,-7],[-2,-9],[2,-9],[4.8,-7],[4.8,1],[0,6],[-4.8,1]]);
      line(EDGE,-5.5,-6,-5.5,1,.6);line(GOLD,0,-8,0,5,.65);
      dot(DARK,0,-2,2.7,2.7);dot(STEEL,-.3,-2.5,2,2);dot(EDGE,-1,-3.3,.7,.7);return;
    default:
      paintHeldWeapon(kind,grip.x,grip.y,side,(ink,x,y,w,h)=>p.rect(ink,x,y,w,h));
  }
}

function humanoidHead(p:Painter,recipe:HumanoidRecipe,look:Look,view:DirectionalPixelView,h:RigPoint,rx:number){
  const skin=recipe.head==='skull'?BONE:look.skin,shade=tone(skin,-.28),light=tone(skin,.22);
  const rear=back(view),front=view==='s',profile=view==='e';
  const fx=front?0:profile?rx*.38:rx*.22;
  if(recipe.head==='helm'){
    poly(p,look.shadow,h,[[-rx-1,2],[-rx-1,-4],[-rx+2,-7],[0,-8],[rx-2,-7],[rx+1,-4],[rx+1,2],[rx-1,6],[-rx+1,6]]);
    poly(p,look.body,h,[[-rx,-3],[-rx+2,-6],[0,-7],[rx-2,-6],[rx,-3],[rx,3],[rx-2,5],[-rx+2,5],[-rx,3]]);
    poly(p,look.highlight,h,[[-rx+1,-3],[-rx+2,-5],[0,-6],[rx-2,-5],[0,-4],[-rx+1,-1]]);
    poly(p,look.accent,h,[[-rx+1,-6],[-rx-1,-10],[-rx+2,-8],[0,-7],[rx-2,-8],[rx+1,-10],[rx-1,-6]]);
    if(!rear){p.rect(DARK,h.x-rx+1,h.y-1,rx*2-2,2);p.rect(look.accent,h.x+fx-1,h.y-.5,2.5,.5);}
    return;
  }
  const hood=recipe.head==='hood'||recipe.body==='robe';
  if(hood){
    poly(p,look.shadow,h,[[-rx-3,6],[-rx-1,-2],[-rx+1,-6],[0,-8],[rx-1,-6],[rx+1,-2],[rx+3,6],[rx-1,8],[-rx+1,8]]);
    poly(p,look.body,h,[[-rx-2,5],[-rx,-2],[-rx+1,-5],[0,-7],[rx-1,-5],[rx,-2],[rx+2,5],[0,7]]);
    poly(p,look.highlight,h,[[-rx-1,3],[-rx+1,-4],[0,-6],[rx-2,-4],[-1,-5],[-rx+2,0]]);
  }
  if(rear){
    if(!hood){oval(p,look.shadow,h,rx+1,6.6);oval(p,tone(look.highlight,-.2),offset(h,-.4,-.5),rx,5.8);}
    if(view==='ne')oval(p,shade,offset(h,rx-1,1),1.2,2);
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
  }else{
    if(!hood){
      const hair=recipe.head==='rag'?tone(look.shadow,.15):tone(look.highlight,-.42);
      poly(p,look.shadow,face,[[-fw-1,-1],[-fw-1,-5],[-fw+1,-7],[1,-7],[fw+1,-5],[fw+1,-2],[fw-1,-3],[1,-4],[-fw+1,-1]]);
      poly(p,hair,face,[[-fw,-2],[-fw,-5],[-fw+1,-6],[1,-6],[fw,-4.5],[fw-1,-3],[0,-4],[-fw+1,-2]]);
      seam(p,tone(hair,.24),offset(face,-fw+1,-5),offset(face,1,-5.5),.45);
    }
    const eyes=front?[-2.1,2.1]:profile?[1.7]:[-.7,2.4];
    for(const x of eyes){p.rect(shade,face.x+x-1,face.y-1.6,2,.5);p.rect(DARK,face.x+x-.65,face.y-.75,1.5,1);}
    const nx=front?0:1.6;
    seam(p,light,offset(face,nx,.1),offset(face,nx,1.8),.45);
    seam(p,shade,offset(face,nx-1,3),offset(face,nx+1.5,3),.4);
    if(recipe.head==='rag')seam(p,tone(look.accent,-.3),offset(face,-2,1),offset(face,-1,3.5),.55);
    if(recipe.head==='hair')poly(p,tone(look.shadow,.1),face,[[-fw+1,2],[-1,3],[2,2.5],[fw-1,3],[0,5],[-fw+1,3.5]]);
    if(hood&&recipe.body==='leather')poly(p,look.shadow,face,[[-fw,2],[-1,1.8],[fw,2],[fw-1,4.5],[0,5.5],[-fw+1,4.5]]);
  }
}

function humanoid(p:Painter,recipe:HumanoidRecipe,look:Look,view:DirectionalPixelView,pose:ArtPose){
  const q=projection(view,pose),heavy=recipe.build==='heavy',hunched=recipe.build==='hunched',bone=recipe.body==='bone';
  const [,cos]=VIEWS[view],width=heavy?9.8:recipe.build==='lean'?7:8.2,hip=heavy?5.8:4.7;
  const height=hunched?-4:heavy?1:0,lean=hunched?4:pose.reach*.28;
  const legs=[-1,1].map(side=>{
    const f=pose.step*side*3.5;
    const raised=pose.step*side>0?1.6:0;
    return {side,hip:q(side*hip,0,16+height*.4),knee:q(side*(hip+.6),f*.5+1,8+raised),
      foot:q(side*(hip+.7),f,1.1+raised),toe:q(side*(hip+.7),f+2.2,1.1+raised)};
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
  }
  const arms=[-1,1].map(side=>{
    const main=side===1,held=main?recipe.main:recipe.off;
    const lift=main?pose.lift:pose.animation==='block'?5:0;
    // Bow is held at the bow grip. Support hand is drawn across the chest
    // while drawing/casting; all three joints share the same projected pose.
    const bow=recipe.main==='BOW';
    const f=main?2+pose.reach:bow?5:1;
    const lateral=side*(width+2.5);
    const grip=bow&&main?q(lateral+3,f,20+lift*.45+height):
      bow&&!main?q(2,f+1,23+lift*.2+height):q(lateral,f,16+lift+height);
    return {side,held,shoulder:q(side*width,lean,29+height),
      elbow:q(side*(width+2.1),f*.55+lean,21+lift*.45+height),grip};
  }).sort((a,b)=>a.shoulder.depth-b.shoulder.depth||a.side-b.side);
  function arm(a:typeof arms[number]){
    const raw=bone?BONE:recipe.body==='rag'&&recipe.build==='hunched'?look.skin:look.body;
    const r=bone?1.05:heavy?2.4:2;
    joint(p,look,a.shoulder,a.elbow,r+.3,r,raw);
    joint(p,look,a.elbow,a.grip,r*.85,r*.68,bone?BONE:recipe.body==='robe'?look.body:tone(look.skin,-.12));
    if(!bone){
      oval(p,look.shadow,a.shoulder,r+1.1,r+1);
      oval(p,look.highlight,offset(a.shoulder,-.35,-.65),r+.4,r*.65);
      if(recipe.body==='plate'||recipe.body==='leather')seam(p,tone(look.highlight,-.25),offset(a.grip,-1.5,-2.5),offset(a.grip,1.5,-2.5),.7);
    }
    const handSide:1|-1=cos<-.1?(a.side===1?-1:1):(a.side===1?1:-1);
    weapon(p,a.held,a.grip,handSide,pose,look);
    if(a.held!=='SHIELD'){
      oval(p,look.shadow,a.grip,bone?1.45:1.85,1.8);
      oval(p,bone?BONE:look.skin,offset(a.grip,-.25,-.2),bone?1.05:1.45,1.4);
      if(recipe.body==='rag'&&recipe.build==='hunched'&&a.held==='empty')
        for(let i=-1;i<=1;i++)seam(p,tone(look.skin,.34),offset(a.grip,i*.8,1),offset(a.grip,i*1.1,3),.42);
    }
  }
  // Rear arm behind the body; near arm and its attachment are painted last.
  arm(arms[0]!);
  const shoulder=q(0,lean,29+height),waist=q(0,0,19+height*.3),head=q(0,lean+.3,37+height);
  const torsoW=width*(.72+.28*Math.abs(cos)),waistW=hip*(.85+.15*Math.abs(cos));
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
      const bottom=q(0,0,recipe.body==='robe'?3:11),hem=recipe.body==='robe'?waistW+4:waistW+1;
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
    }else if(!back(view)){
      // Cross-body strap and a clasp; robe uses a shaped hanging stole.
      if(recipe.body==='robe')poly(p,look.accent,shoulder,[[-2,1],[2,1],[3,12],[0,14],[-3,12]]);
      else{
        seam(p,tone(look.shadow,.12),offset(shoulder,-torsoW+1,1),offset(waist,waistW-1,1),1.35);
        seam(p,tone(look.accent,-.12),offset(shoulder,-torsoW+1,.6),offset(waist,waistW-1,.6),.5);
        oval(p,look.accent,offset(shoulder,-1,5),1.35,1.35);
      }
    }else seam(p,tone(look.body,-.23),offset(shoulder,0,2),offset(waist,0,1),.8);
    seam(p,look.shadow,offset(waist,-waistW,1.5),offset(waist,waistW,1.5),1.25);
    seam(p,tone(look.accent,-.32),offset(waist,-waistW+.5,1.2),offset(waist,waistW-.5,1.2),.55);
    if(!back(view))oval(p,GOLD,offset(waist,0,1.3),1.1,1.1);
  }
  joint(p,look,shoulder,offset(head,0,4.2),1.65,1.85,recipe.head==='skull'?BONE:look.skin);
  humanoidHead(p,recipe,look,view,head,heavy?5.65:5);
  arm(arms[1]!);
  // A small rear quiver or cultist pendant follows the torso, not the weapon.
  if(recipe.main==='BOW'&&back(view)){
    const a=offset(shoulder,-3,-5),b=offset(waist,3,-2);
    p.limb(look.shadow,a,b,2.25,2);p.limb(LEATHER,a,b,1.65,1.4);
    for(let i=-1;i<=1;i++)seam(p,look.accent,offset(a,i,-4),offset(a,i+1,0),.5);
  }
}

function quadruped(p:Painter,recipe:QuadrupedRecipe,look:Look,view:DirectionalPixelView,pose:ArtPose){
  const boar=recipe.breed==='boar',q=projection(view,pose),reach=pose.reach*.45;
  const chest=q(0,7+reach,boar?15:16),rump=q(0,-8,boar?13:14);
  const head=q(0,13+reach,boar?17:20+pose.lift*.1),snout=q(0,19+reach,boar?15:17);
  const tailBase=q(0,-12,14),tailMid=q(0,-17,boar?13:18),tailTip=q(0,boar?-19:-21,boar?16:16+pose.step);
  joint(p,look,tailBase,tailMid,boar?1.45:2.8,boar?.7:2.1);
  joint(p,look,tailMid,tailTip,boar?.7:2,boar?.45:.6);
  const legs:{hip:Projected;knee:Projected;ankle:Projected;paw:Projected;front:boolean}[]=[];
  for(const side of [-1,1])for(const front of [false,true]){
    const phase=pose.step*side*(front?1:-1),f=front?7:-8,l=side*(boar?5:4.5);
    const raised=phase>0?1.6:0;
    legs.push({hip:q(l,f,12),knee:q(l,f+(front?1:4)+phase*1.5,7+raised),ankle:q(l,f+(front?0:-1)+phase*3.2,3+raised),
      paw:q(l,f+phase*4+1,1.1+raised),front});
  }
  legs.sort((a,b)=>a.hip.depth-b.hip.depth||a.paw.depth-b.paw.depth);
  const leg=(l:typeof legs[number])=>{
    joint(p,look,l.hip,l.knee,l.front?2.4:3.1,1.55);
    joint(p,look,l.knee,l.ankle,1.5,1.05,tone(look.body,-.12));
    p.limb(look.shadow,l.ankle,l.paw,1.6,1.95);
    p.limb(boar?tone(look.shadow,.25):tone(look.body,-.24),offset(l.ankle,-.25,0),offset(l.paw,-.25,-.4),.95,1.35);
  };
  for(const l of legs.slice(0,2))leg(l);
  p.limb(look.shadow,rump,chest,boar?7.3:6.25,boar?8.7:7.6);
  p.limb(look.body,rump,chest,boar?6.6:5.6,boar?8:6.9);
  p.limb(tone(look.body,-.2),offset(rump,.5,2.7),offset(chest,.5,3),boar?3.7:3,boar?4.8:4);
  p.limb(look.highlight,offset(rump,-.45,-2.4),offset(chest,-.55,-3),boar?3.3:2.8,boar?3.7:3.25);
  // Jagged fur/bristle ridge with an organic stepped silhouette.
  for(let i=0;i<5;i++){
    const f=-8+i*3.5,a=q(0,f,boar?22:21.4);
    poly(p,i%2?look.body:look.highlight,a,[[-2.2,1],[-1,-1.7],[.2,-3+(i%2)],[1.9,1.5]]);
  }
  const rear=back(view);
  if(rear){ // head lies beyond the shoulder in the back view
    oval(p,look.shadow,head,boar?5.6:5.2,5.6);
    oval(p,look.body,offset(head,-.4,-.4),boar?4.8:4.5,4.8);
  }
  for(const l of legs.slice(2))leg(l);
  if(!rear){
    joint(p,look,chest,head,boar?5.9:4.7,boar?5.1:4.25);
    p.limb(look.shadow,head,snout,boar?5.2:4.6,boar?3.5:2.65);
    p.limb(look.body,head,snout,boar?4.55:3.95,boar?3:2.2);
    p.limb(look.skin,offset(head,.4,1.6),offset(snout,.3,1.4),boar?2.6:1.8,boar?2.9:1.75);
    oval(p,look.shadow,offset(snout,.45,.2),boar?2.4:1.7,boar?1.7:1.35);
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
  const q=projection(view,pose),abdomen=q(0,-5,9),head=q(0,6+pose.reach*.25,7.8);
  const legs:{a:Projected;b:Projected;c:Projected;d:Projected}[]=[];
  for(const side of [-1,1])for(let i=0;i<4;i++){
    const f=-6+i*4,phase=pose.step*((i+(side===1?1:0))%2===0?1:-1);
    const stretch=side*(i===0||i===3?17.5:20);
    const spread=(i-1.5)*3;
    legs.push({a:q(side*3,f,8),b:q(side*(9.5+(i%2)),f+spread*.55,15+phase),
      c:q(stretch*.84,f+spread+phase*2,8),d:q(stretch,f+spread+phase*3,phase>0?1.5:0)});
  }
  legs.sort((a,b)=>a.a.depth-b.a.depth||a.d.depth-b.d.depth);
  const leg=(l:typeof legs[number])=>{
    p.limb(look.shadow,l.a,l.b,1.6,1.25);p.limb(look.body,l.a,l.b,1, .72);
    p.limb(look.shadow,l.b,l.c,1.3,1);p.limb(look.highlight,offset(l.b,-.2,-.25),l.c,.65,.55);
    p.limb(look.shadow,l.c,l.d,1.05,.65);p.limb(look.body,l.c,l.d,.65,.4);
    oval(p,look.highlight,l.b,1.05,.85);oval(p,look.body,l.c,.85,.8);
  };
  for(const l of legs.slice(0,4))leg(l);
  oval(p,look.shadow,abdomen,8.8,8.2);oval(p,look.body,offset(abdomen,-.1,-.4),8,7.4);
  oval(p,look.highlight,offset(abdomen,-1.7,-2.5),5.6,3.6);
  // Chitin plates and a restrained venom marking across the abdomen.
  for(let i=-1;i<=1;i++){
    const at=offset(abdomen,i*3,-1.4);
    poly(p,tone(look.accent,-.35),at,[[-1.2,0],[0,-2],[1.5,0],[0,1.7]]);
  }
  oval(p,look.shadow,head,5.9,5.2);oval(p,look.body,offset(head,-.3,-.4),5.2,4.5);
  oval(p,look.highlight,offset(head,-.6,-1.6),3.2,2.3);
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
  for(const side of [-1,1]){
    const a=offset(shoulder,side*7,1),b=offset(shoulder,side*(11+pose.reach*.2),6-pose.lift*.3),c=offset(waist,side*12,-pose.lift*.4);
    joint(p,look,a,b,2.8,2.1);p.limb(look.body,b,c,2,1);
    seam(p,look.highlight,offset(b,-.5,-.5),c,.7);
  }
  poly(p,look.shadow,head,[[-7,5],[-7,-2],[-5,-7],[0,-9],[5,-7],[7,-2],[7,5],[0,8]]);
  poly(p,look.body,head,[[-6,4],[-6,-2],[-4,-6],[0,-8],[4,-6],[6,-2],[6,4],[0,7]]);
  poly(p,look.highlight,head,[[-5,-1],[-3,-6],[0,-7],[4,-5],[-1,-4],[-4,2]]);
  if(!back(view)){
    oval(p,tone(look.shadow,-.15),offset(head,view==='s'?0:1.3,0),4,4.6);
    for(const x of view==='s'?[-2,2]:[1.9]){
      oval(p,look.accent,offset(head,x,-1),1.35,1.15);oval(p,tone(look.accent,.65),offset(head,x,-1.2),.65,.55);
    }
    poly(p,tone(look.skin,-.1),head,[[-2.3,2],[0,3.2],[2.3,2],[0,5]]);
  }
}

export function paintOrganicActor(ctx:CanvasRenderingContext2D,recipe:EnemyRigRecipe,look:Look,
  animation:PixelAnimation,frame:number,view:DirectionalPixelView):void{
  const collapse=animation==='death'?[.84,.62,.38,.16][frame]!:1;
  const p=createRigPixelPainter(ctx,48,56,collapse),pose=poseFor(animation,frame);
  shadow(p,recipe.family==='quadruped'||recipe.family==='arachnid'?18:13);
  // Collapse the same modular parts about the planted foot line, including
  // weapon attachments. The final low silhouette is stable, no out-of-cell art.
  if(animation==='death'&&frame===3){
    oval(p,look.shadow,point(24,36),15,10);oval(p,look.body,point(23,32),12,8);
    oval(p,look.highlight,point(15,28),5,6);
    if(recipe.family==='humanoid'&&recipe.head==='skull')oval(p,BONE,point(13,25),4,5);
    return;
  }
  switch(recipe.family){
    case 'humanoid':humanoid(p,recipe,look,view,pose);break;
    case 'quadruped':quadruped(p,recipe,look,view,pose);break;
    case 'arachnid':arachnid(p,look,view,pose);break;
    case 'specter':specter(p,look,view,pose);break;
  }
}
