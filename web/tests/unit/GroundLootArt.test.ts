// MIT — presentation-only ground item archetypes (#399).
import {afterEach, describe, expect, it, vi} from 'vitest';
import {ITEM_TEMPLATES} from '../../src/game/data/items';
import {ITEM_BASES} from '../../src/game/items/itemCatalog';
import {GROUND_LOOT_KINDS, GROUND_LOOT_WIDTH, GROUND_LOOT_HEIGHT,
  groundLootVisualKind, groundLootPixels, renderGroundLootTexture} from '../../src/game/phaser/groundLootArt';
import {unprojectIsometric} from '../../src/game/phaser/isometricProjection';

afterEach(()=>vi.unstubAllGlobals());

describe('#399 ground equipment silhouettes',()=>{
  it('covers the real catalog and keeps accessories and small items in a shared pouch',()=>{
    for(const template of ITEM_TEMPLATES){
      const base=ITEM_BASES[template.id as keyof typeof ITEM_BASES];
      const kind=groundLootVisualKind(template.id);
      if(base.category==='accessory'||template.id==='belt')expect(kind,template.id).toBe('pouch');
      else expect(kind,template.id).not.toBe('pouch');
      expect(GROUND_LOOT_KINDS).toContain(kind);
    }
    for(const id of ['potion','healthPotion','signet','bloodstone','relic','charm','belt','__proto__',null,undefined,123])
      expect(groundLootVisualKind(id)).toBe('pouch');
    expect(groundLootVisualKind('broadsword')).toBe('sword');
    expect(groundLootVisualKind('hauberk')).toBe('armor');
    expect(groundLootVisualKind('shield')).toBe('shield');
    expect(groundLootVisualKind('greaves')).toBe('boots');
  });

  it('uses deterministic geometrically distinct silhouettes inside the unchanged 30-unit picking radius',()=>{
    const silhouettes=new Set<string>();
    for(const kind of GROUND_LOOT_KINDS){
      const pixels=groundLootPixels(kind);
      expect(pixels.length,kind).toBeGreaterThan(8);
      expect(pixels).toEqual(groundLootPixels(kind));
      expect(new Set(pixels.map(p=>p.color)).size,kind).toBeGreaterThanOrEqual(3);
      const positions=new Set<string>();
      for(const p of pixels){
        expect(Number.isInteger(p.x)&&Number.isInteger(p.y),kind).toBe(true);
        expect(p.x).toBeGreaterThanOrEqual(0);expect(p.y).toBeGreaterThanOrEqual(0);
        expect(p.x+2).toBeLessThanOrEqual(GROUND_LOOT_WIDTH);
        expect(p.y+2).toBeLessThanOrEqual(GROUND_LOOT_HEIGHT);
        expect(positions.has(p.x+','+p.y)).toBe(false);
        positions.add(p.x+','+p.y);
        for(const dx of [0,2])for(const dy of [0,2]){
          const world=unprojectIsometric({x:p.x+dx-GROUND_LOOT_WIDTH/2,y:p.y+dy-GROUND_LOOT_HEIGHT/2});
          expect(Math.hypot(world.x,world.y),kind).toBeLessThan(30);
        }
      }
      silhouettes.add([...positions].sort().join(';'));
    }
    expect(silhouettes.size).toBe(GROUND_LOOT_KINDS.length);
  });

  it('rasterizes original bounded pixel art without scaling or per-instance input',()=>{
    const paint:{color:string;x:number;y:number;w:number;h:number}[]=[];
    const ctx={imageSmoothingEnabled:true,fillStyle:'',fillRect(x:number,y:number,w:number,h:number){
      paint.push({color:this.fillStyle,x,y,w,h});
    }};
    const canvas={width:0,height:0,getContext:()=>ctx};
    vi.stubGlobal('document',{createElement:()=>canvas});
    expect(renderGroundLootTexture('axe')).toBe(canvas);
    expect(canvas.width).toBe(GROUND_LOOT_WIDTH);expect(canvas.height).toBe(GROUND_LOOT_HEIGHT);
    expect(ctx.imageSmoothingEnabled).toBe(false);
    expect(paint.slice(-groundLootPixels('axe').length)).toEqual(groundLootPixels('axe').map(p=>({...p,w:2,h:2})));
    for(const p of paint)expect(p.x>=0&&p.y>=0&&p.x+p.w<=canvas.width&&p.y+p.h<=canvas.height).toBe(true);
  });
});
