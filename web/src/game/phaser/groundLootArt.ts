// MIT — original, compact pixel-art ground equipment silhouettes (#399).
// No RNG, asset downloads, save data or gameplay authority. Each family uses
// one lazy Phaser texture, shared by every matching instance.
import {itemArtKind} from '../items/itemArt';
import {paintNativeRect,paletteMaterial,type ArtScale} from './nativePixelArt';

export const GROUND_LOOT_WIDTH=32;
export const GROUND_LOOT_HEIGHT=20;
const PALETTE={
  o:'#20242a',m:'#9babb0',h:'#dce2d8',s:'#5b6870',
  b:'#765039',w:'#b18b5c',g:'#c8a265',c:'#81bcaf'
} as const;
// 2×2 pixel blocks at the existing world-pixel scale. Dots are transparent.
// Low, diagonal profiles fit the ground footprint rather than standing up
// as another actor; steel edge highlights, leather and muted bronze accents
// keep the drop readable on the regional terrain.
const GLYPHS={
  sword: [
    '............oh.',
    '..........ohmo.',
    '........ohmso..',
    '......ohmso....',
    '....ogmso......',
    '...oggo........',
    '..obgo.........',
    '.owo...........',
    'ogo............',
    '.o.............'
  ],
  greatsword: [
    '.............oh.',
    '...........ohmho',
    '.........ohmmso.',
    '.......ohmmso...',
    '.....ohmmso.....',
    '....ogmso.......',
    '...oggo.........',
    '..obgo..........',
    '.owo............',
    'og..............'
  ],
  axe: [
    '........ooohho',
    '.......ohmmmho',
    '......ohmmmso.',
    '......osmmso..',
    '.....owosso...',
    '....owo.......',
    '...owo........',
    '..obo.........',
    '.oo...........'
  ],
  greataxe: [
    '.......oohhhho.',
    '......ohmmmmmo.',
    '.....ohmmmmso..',
    '.....osmmso....',
    '....owooo......',
    '...owosso......',
    '..owoosso......',
    '.obo.osso......',
    'oo....oo.......'
  ],
  mace: [
    '...........oo..',
    '.........ohmso.',
    '........ohmmmo.',
    '........osmmso.',
    '.......owooo...',
    '......owo......',
    '....owoo.......',
    '...owo.........',
    '..obo..........'
  ],
  hammer: [
    '.......oooooo..',
    '......ohhhhho..',
    '.....ohmmmmsso.',
    '.....ommmmmsso.',
    '......osssso...',
    '.....owo.......',
    '....owo........',
    '...obo.........',
    '..oo...........'
  ],
  dagger: [
    '.........oh.',
    '.......ohmo.',
    '.....ohmso..',
    '....ogso....',
    '...oggo.....',
    '..obo.......',
    '.oo.........'
  ],
  spear: [
    '.............oh.',
    '...........ohmho',
    '..........ohmso.',
    '.........ogso...',
    '.......owoo.....',
    '.....owoo.......',
    '...owoo.........',
    '.owoo...........',
    'oo..............'
  ],
  bow: [
    '....owwo.......',
    '...owo.owwo....',
    '..owo.....owo..',
    '..obo.......ogo',
    '..owo......oco.',
    '...owo...oco...',
    '....owoco......',
    '.....oo........'
  ],
  crossbow: [
    '....ohho.......',
    '..ohmso.ohho...',
    '.ohmso.ohmso...',
    '...oowomso.....',
    '....owgo.......',
    '.....obwo......',
    '......obwo.....',
    '.......obo.....'
  ],
  staff: [
    '...........oco.',
    '..........ocgco',
    '..........ogcgo',
    '..........owoo.',
    '........owo....',
    '......owo......',
    '....owo........',
    '..owo..........',
    '.obo...........'
  ],
  wand: [
    '........oco.',
    '......ocgco.',
    '.....owgo...',
    '....owo.....',
    '...obo......',
    '..obo.......',
    '.oo.........'
  ],
  spellbook: [
    '....oooooo....',
    '..oogwwwwgoo..',
    '.ogwwggwwgso..',
    '.ogwwggwwgsoo.',
    '.ogwwwwwwgsoo.',
    '..ogggggggoo..',
    '...ohhhhso....',
    '....ooooo.....'
  ],
  shield: [
    '.....oooo.....',
    '...oohmhhoo...',
    '..ohmmmmmmso..',
    '..ohmgmmgmso..',
    '..ohmmgmmmso..',
    '...ohmmmmso...',
    '....ohmmso....',
    '.....osso.....',
    '......oo......'
  ],
  helmet: [
    '....ooooo....',
    '...ohhhmso...',
    '..ohmmmmmsso.',
    '..ohmmmmmsoo.',
    '..ohmsoooso..',
    '..oms...oso..',
    '...oo...oo...'
  ],
  armor: [
    '....oo..oo....',
    '..oohmoomhoo..',
    '.ohmmmmmmmmso.',
    'omshmmmmmmmsso',
    '.oohmhhmmsoo..',
    '..ohmmmmso....',
    '..ohmmmmsso...',
    '..ohmmmmsso...',
    '...ooooooo....'
  ],
  gloves: [
    '..ooo...ooo...',
    '.ohmso.ohmso..',
    'ohmmsooohmmso.',
    'ommmsoo.ommsso',
    '.omsso...omsso',
    '..ogo.....ogo.',
    '..ooo.....ooo.'
  ],
  boots: [
    '...ooo..ooo...',
    '..ohmsoohmso..',
    '..ommsommmso..',
    '..ommsommmso..',
    '.obmmsooobmso.',
    'obbbmmsoobbbso',
    'oooooooooooooo'
  ],
  pouch: [
    '....owo....',
    '...ogwgo...',
    '....ogo....',
    '...owwbo...',
    '..owwwwbo..',
    '.owwwbbbbo.',
    '.owwbbbsbo.',
    '..obbbboo..',
    '...oooo....'
  ]
} as const;

export type GroundLootKind=keyof typeof GLYPHS;
export const GROUND_LOOT_KINDS=Object.freeze(Object.keys(GLYPHS) as GroundLootKind[]);

/** Existing catalog identity determines the art. Accessories, belt and any
 * unrecognized/small drop deliberately share the pouch, not a new game type. */
export function groundLootVisualKind(templateId:unknown):GroundLootKind{
  const art=itemArtKind(templateId);
  return Object.hasOwn(GLYPHS,art)?art as GroundLootKind:'pouch';
}

export interface GroundLootPixel {readonly x:number;readonly y:number;readonly color:string}
export function groundLootPixels(kind:GroundLootKind):GroundLootPixel[]{
  const rows=GLYPHS[kind];
  const width=Math.max(...rows.map(row=>row.length));
  const left=Math.floor((GROUND_LOOT_WIDTH-width*2)/2);
  const top=Math.floor((GROUND_LOOT_HEIGHT-rows.length*2)/2);
  const pixels:GroundLootPixel[]=[];
  rows.forEach((row,y)=>{
    for(let x=0;x<row.length;x++){
      const symbol=row[x]!;
      if(symbol==='.')continue;
      pixels.push({x:left+x*2,y:top+y*2,color:PALETTE[symbol as keyof typeof PALETTE]});
    }
  });
  return pixels;
}

export function renderGroundLootTexture(kind:GroundLootKind,scale:ArtScale=1):HTMLCanvasElement{
  const canvas=document.createElement('canvas');
  canvas.width=GROUND_LOOT_WIDTH*scale;canvas.height=GROUND_LOOT_HEIGHT*scale;
  const ctx=canvas.getContext('2d');
  if(!ctx)throw Error('Missing ground loot canvas context');
  ctx.imageSmoothingEnabled=false;
  // A subdued contact shadow, contained within the same pick footprint.
  ctx.fillStyle='rgba(10,15,17,0.42)';
  ctx.fillRect(6*scale,12*scale,20*scale,4*scale);
  ctx.fillRect(10*scale,16*scale,12*scale,2*scale);
  for(const pixel of groundLootPixels(kind))paintNativeRect(ctx,pixel.color,pixel.x,pixel.y,2,2,
    GROUND_LOOT_WIDTH,GROUND_LOOT_HEIGHT,scale,scale===2?paletteMaterial(pixel.color):'flat');
  return canvas;
}
