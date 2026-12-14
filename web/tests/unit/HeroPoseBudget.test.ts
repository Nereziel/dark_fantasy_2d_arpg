// MIT — P3a: count the actual expensive anatomical fitting calls, not FPS.
import {afterEach,describe,expect,it,vi} from 'vitest';
import {renderPixelAtlas,type PixelActor} from '../../src/game/phaser/pixelSpriteAtlas';
import * as kinematics from '../../src/game/phaser/rigKinematics';
import {WEAPON_TYPES,type WeaponType} from '../../src/game/items/itemCatalog';
import type {DirectionalPixelView} from '../../src/game/phaser/isometricActorFacing';
import type {HeroHands} from '../../src/game/phaser/heroHandArt';
import type {HeroArmor} from '../../src/game/phaser/heroArmorArt';
import {createHash} from 'node:crypto';

const bare:HeroArmor={helmet:'empty',chest:'empty'};
const all:HeroArmor={helmet:'helm',chest:'hauberk',gloves:'gauntlets',boots:'greaves'};
const great:HeroHands={main:'GREATSWORD',off:'empty'};
const bow:HeroHands={main:'BOW',off:'empty'};
function raster(actor:PixelActor,view:DirectionalPixelView,hands:HeroHands,armor=bare){
  let digest='';
  const ctx={imageSmoothingEnabled:true,
    createImageData(w:number,h:number){return {width:w,height:h,data:new Uint8ClampedArray(w*h*4)};},
    putImageData(image:ImageData,x:number,y:number){
      expect([image.width,image.height,x,y]).toEqual([384,1120,0,0]);
      digest=createHash('sha256').update(image.data).digest('hex');
    }};
  const canvas={width:0,height:0,getContext:()=>ctx};
  vi.stubGlobal('document',{createElement:()=>canvas});
  expect(renderPixelAtlas(actor,view,hands,armor,2)).toBe(canvas);
  expect(digest).toMatch(/^[a-f0-9]{64}$/);
  return digest;
}
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();});
describe('#399 P3a view-independent hero grip fitting',()=>{
  it('reuses the same solved weapon geometry for other views and armor without changing painted output',()=>{
    const solve=vi.spyOn(kinematics,'fitRigTranslation');
    const before=raster('WARRIOR','s',great);
    expect(solve.mock.calls.length).toBeGreaterThan(0);
    solve.mockClear();
    const east=raster('WARRIOR','e',great);
    const north=raster('WARRIOR','n',great);
    expect(east).not.toBe(north);
    expect(raster('WARRIOR','s',great)).toBe(before);
    expect(raster('WARRIOR','s',great,all)).not.toBe(before);
    expect(solve.mock.calls.length,'view-independent grip fit was recomputed').toBe(0);
  });
  it('retains the actual weapon, class geometry and bow states when interleaving loadouts',()=>{
    const before=raster('ROGUE','se',bow);
    const others=[
      raster('WARRIOR','se',bow),
      raster('ROGUE','se',{main:'CROSSBOW',off:'empty'}),
      raster('ROGUE','se',{main:'DAGGER',off:'DAGGER'}),
      raster('ROGUE','se',bow,all)
    ];
    expect(new Set([before,...others]).size).toBe(5);
    expect(raster('ROGUE','se',bow)).toBe(before);
  });
  it('evicts old living fits under many different valid authored geometries and recomputes identical pixels',()=>{
    const before=raster('WARRIOR','ne',great);
    for(const actor of ['ROGUE','PALADIN','WARRIOR'] as const){
      for(const type of Object.keys(WEAPON_TYPES) as WeaponType[]){
        if(actor==='WARRIOR'&&type==='GREATSWORD')continue;
        const hands:HeroHands=WEAPON_TYPES[type].canMainHand?{main:type,off:'empty'}:{main:'empty',off:type};
        raster(actor,'s',hands);
      }
    }
    const solve=vi.spyOn(kinematics,'fitRigTranslation');
    expect(raster('WARRIOR','ne',great)).toBe(before);
    expect(solve.mock.calls.length,'old fit should be recomputed after bounded eviction').toBeGreaterThan(0);
  },30000);
});
