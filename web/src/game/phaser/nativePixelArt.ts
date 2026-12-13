// MIT — original native pixel brushes. No image scaling, random noise or gameplay state.
// Logical coordinates stay in the original world-pixel grid. At scale 2, all
// brush marks are authored on integer native pixels, including half-world-pixel
// seams, facets, fibers and rivets. Later art layers still occlude earlier ones.
export const ART_TEXTURE_SCALE=2 as const;
export type ArtScale=1|2;
export type PixelMaterial='flat'|'metal'|'cloth'|'leather'|'wood'|'bone'|'fur'|'chitin'|'skin'|'stone'|'arcane'|'paper';
export const MAX_WARM_ACTOR_ATLASES=8;
type CanvasPaint=Pick<CanvasRenderingContext2D,'fillStyle'|'fillRect'>;

const MATERIALS:Readonly<Partial<Record<string,PixelMaterial>>>=Object.freeze({
  // Actual equipment and ground-art palettes.
  '#a8b7bd':'metal','#e0e5dd':'metal','#5b6971':'metal','#c0bdb2':'metal',
  '#8495a0':'metal','#bac9cc':'metal','#d6dcd7':'metal','#48545e':'metal',
  '#b69666':'metal','#c8a265':'metal','#9babb0':'metal','#dce2d8':'metal','#5b6870':'metal',
  '#815a3d':'wood','#523d30':'leather','#62493b':'leather','#765039':'leather','#b18b5c':'wood',
  '#80bfb3':'arcane','#81bcaf':'arcane','#d8cba9':'bone',
  // NPC profession materials and environmental props.
  '#aebbc0':'metal','#64737c':'metal','#cfaa66':'metal','#563b2b':'leather',
  '#98704e':'leather','#987049':'leather','#b38a59':'leather','#846c54':'leather',
  '#a68b62':'leather','#9f845b':'leather','#e6d3a2':'paper','#967f5e':'paper',
  '#8dbcb4':'arcane','#b88d96':'arcane','#aacbc1':'arcane','#88d7cc':'arcane',
  '#5d6467':'stone','#969994':'stone','#4a545c':'stone','#8b9896':'stone',
  '#64777a':'stone','#a2bcba':'stone','#29262b':'leather','#b98d74':'skin',
  '#775039':'wood','#ab8052':'wood','#3a2b25':'wood','#454b4e':'metal','#8a9290':'metal',
  '#d4b56b':'metal','#77766d':'metal','#777b7c':'stone','#42484d':'stone',
  '#e2c997':'paper','#ac8d5c':'paper','#a3cdd1':'arcane','#ddf4e4':'arcane',
  '#696f72':'stone','#92948b':'stone','#b4ac91':'bone','#b3aa8b':'stone',
  '#b2945c':'arcane','#e4c986':'arcane'
});
export function paletteMaterial(color:string):PixelMaterial{return MATERIALS[color]??'flat';}
const TONES=new Map<string,string>();
/** Bounded palette shading, stable across animation frames. */
export function pixelTone(color:string,amount:number):string{
  if(!/^#[0-9a-f]{6}$/i.test(color))return color;
  const key=color+':'+amount,cached=TONES.get(key);
  if(cached!==undefined)return cached;
  const value='#'+[1,3,5].map(i=>{
    const v=Number.parseInt(color.slice(i,i+2),16);
    return Math.max(0,Math.min(255,Math.round(v+(amount>=0?(255-v)*amount:v*amount)))).toString(16).padStart(2,'0');
  }).join('');
  // Canonical source palettes only; bound even if used with custom colors.
  if(TONES.size>=1024)TONES.clear();
  TONES.set(key,value);return value;
}

/** Draw a clipped integer native-pixel rectangle, then material-specific
 * fine marks inside that exact silhouette. Small outlines stay flat. */
export function paintNativeRect(ctx:CanvasPaint,color:string,x:number,y:number,w:number,h:number,
  logicalWidth:number,logicalHeight:number,scale:ArtScale,material:PixelMaterial='flat'):void{
  const left=Math.max(0,Math.round(x*scale)),top=Math.max(0,Math.round(y*scale));
  const right=Math.min(logicalWidth*scale,Math.round((x+w)*scale));
  const bottom=Math.min(logicalHeight*scale,Math.round((y+h)*scale));
  if(right<=left||bottom<=top)return;
  const width=right-left,height=bottom-top;
  ctx.fillStyle=color;ctx.fillRect(left,top,width,height);
  if(scale!==2||material==='flat'||width<3||height<3)return;
  const light=pixelTone(color,.19),bright=pixelTone(color,.32),shade=pixelTone(color,-.19),dark=pixelTone(color,-.31);
  const mark=(ink:string,dx:number,dy:number,mw:number,mh:number)=>{
    const l=Math.max(0,dx),t=Math.max(0,dy),r=Math.min(width,dx+mw),b=Math.min(height,dy+mh);
    if(r<=l||b<=t)return;
    ctx.fillStyle=ink;ctx.fillRect(left+l,top+t,r-l,b-t);
  };
  const middle=Math.floor(width/2);
  switch(material){
    case 'metal':
      // Fine bevel and darker underside, plus sparse rivet/edge glints.
      mark(light,0,1,1,height-2);mark(shade,width-1,1,1,height-1);
      mark(light,1,0,width-2,1);mark(shade,1,height-1,width-2,1);
      if(width>=8&&height>=6){
        mark(bright,2,1,Math.min(4,width-4),1);mark(shade,width-3,height-3,1,1);
        mark(bright,1,height-3,1,1);
      }
      break;
    case 'cloth':
      mark(light,1,1,1,height-2);mark(shade,width-2,2,1,height-3);
      if(width>=8&&height>=6){
        const fold=Math.floor(width/3);
        mark(light,fold,2,1,Math.max(1,height-4));mark(shade,fold+1,3,1,Math.max(1,height-5));
        mark(shade,2,height-2,width-4,1);
      }
      break;
    case 'leather':
      mark(light,1,1,width-2,1);mark(shade,1,height-1,width-2,1);
      if(width>=6&&height>=5)for(let i=2;i<width-1;i+=3)mark(light,i,height-3,1,1);
      break;
    case 'wood':
      if(height>=width){
        mark(light,1,1,1,height-2);mark(shade,width-2,1,1,height-2);
        if(height>=9)mark(shade,middle,Math.floor(height/2),1,3);
      }else{
        mark(light,1,1,width-2,1);mark(shade,1,height-2,width-2,1);
        if(width>=9)mark(shade,Math.floor(width/2),Math.floor(height/2),3,1);
      }
      break;
    case 'bone':
      mark(light,1,0,width-2,1);mark(shade,width-1,1,1,height-2);
      if(width>=6&&height>=6){mark(bright,1,1,2,1);mark(shade,middle,height-3,1,2);}
      break;
    case 'fur':
      // Clustered, tapered tufts, not a random speckle overlay.
      mark(light,1,1,2,1);mark(light,2,2,1,1);mark(shade,width-2,height-2,1,1);
      if(width>=9&&height>=6){
        mark(light,middle-1,2,3,1);mark(light,middle,3,1,1);
        mark(shade,middle+1,height-3,3,1);mark(shade,middle+2,height-4,1,1);
      }
      break;
    case 'chitin':
      mark(light,1,1,width-2,1);mark(shade,1,height-2,width-2,1);
      if(width>=8&&height>=6){mark(light,middle-1,2,2,1);mark(dark,middle,3,1,height-4);}
      break;
    case 'skin':
      mark(light,1,1,Math.min(width-2,Math.max(1,Math.floor(width/2))),1);
      mark(shade,width-1,1,1,height-2);mark(shade,1,height-1,width-2,1);
      break;
    case 'stone':
      mark(light,1,0,width-2,1);mark(shade,width-1,1,1,height-1);
      if(width>=7&&height>=6){mark(shade,middle,Math.floor(height/2),3,1);mark(shade,middle+2,Math.floor(height/2)-1,1,1);}
      break;
    case 'arcane':
      mark(light,1,1,1,height-2);mark(shade,width-1,1,1,height-1);
      mark(bright,middle-1,1,2,1);mark(bright,middle,2,1,1);
      break;
    case 'paper':
      mark(light,1,1,width-2,1);mark(shade,width-1,1,1,height-1);
      if(width>=6&&height>=6){mark(shade,2,3,width-4,1);mark(shade,2,5,width-5,1);}
      break;
  }
}

/** Cache policy is independent of actor count and never removes a live key.
 * Retain a small MRU set of inactive atlases; release the rest after sprites
 * have switched textures or been destroyed. */
export function actorAtlasEvictions(entries:ReadonlyMap<string,number>,active:ReadonlySet<string>):string[]{
  const idle=[...entries].filter(([key])=>!active.has(key))
    .sort((a,b)=>a[1]-b[1]||a[0].localeCompare(b[0]));
  return idle.slice(0,Math.max(0,idle.length-MAX_WARM_ACTOR_ATLASES)).map(([key])=>key);
}
