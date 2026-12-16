// MIT — isolated presentation regression for NPC labels over equipment (#399 V4e).
// This is an intentional RED contract on the existing one-argument layout.
// The future implementation may accept protected projected art bounds without
// moving gameplay anchors. The cast permits running the test against today's
// API; remove it when implementing the optional second parameter.
import {describe,expect,it} from 'vitest';
import {layoutWorldLabels,type WorldLabel} from '../../src/game/ui/worldReadability';

const layout=layoutWorldLabels as (input:readonly WorldLabel[],protectedArt?:readonly WorldLabel[])=>WorldLabel[];
const rect=(id:string,x:number,y:number,width:number,height:number):WorldLabel=>({id,x,y,width,height});
const conflict=(a:WorldLabel,b:WorldLabel)=>Math.abs(a.x-b.x)<(a.width+b.width)/2+4
  &&Math.abs(a.y-b.y)<(a.height+b.height)/2+2;
const find=(labels:readonly WorldLabel[],id:string)=>labels.find(p=>p.id===id)!;

describe('#399 V4e NPC label clearance contract (current RED preparation)',()=>{
  it('moves a smith badge clear of the projected hero',()=>{
    const smith=rect('npc/smith_odan',100,100,26,26);
    const hero=rect('art/hero',100,128,48,56);
    const merchant=rect('npc/merchant_bram',260,100,26,26);
    const input=[smith,merchant];
    const original=JSON.stringify(input);
    const out=layout(input,[hero]);
    const placed=find(out,smith.id);
    expect(conflict(placed,hero),'NPC badge overlaps hero art').toBe(false);
    expect(placed.x).toBe(smith.x);
    expect(placed.y).toBeLessThan(smith.y);
    expect(smith.y-placed.y).toBeLessThanOrEqual(64);
    expect(find(out,merchant.id)).toEqual(merchant);
    expect(JSON.stringify(input)).toBe(original);
  });

  it('moves a smith badge clear of loot without covering its existing label',()=>{
    const smith=rect('npc/smith_odan',100,100,26,26);
    const loot=rect('art/loot/drop',100,100,32,20);
    const caption=rect('loot/drop',100,65,58,18);
    const input=[smith,caption];
    const out=layout(input,[loot]);
    const placed=find(out,smith.id);
    expect(conflict(placed,loot),'NPC badge overlaps ground equipment art').toBe(false);
    expect(conflict(placed,find(out,caption.id))).toBe(false);
    expect(find(out,caption.id)).toEqual(caption);
    expect(placed.x).toBe(smith.x);
    expect(smith.y-placed.y).toBeLessThanOrEqual(64);
    expect(layout([...input].reverse(),[loot])).toEqual(out);
  });

  it('keeps already clear labels and legacy layout unchanged',()=>{
    const input=[rect('npc/smith_odan',100,100,26,26),rect('npc/merchant_bram',260,100,26,26)];
    const art=rect('art/hero',400,400,48,56);
    expect(layout(input,[art])).toEqual(layoutWorldLabels(input));
    expect(layout(input,[])).toEqual(layoutWorldLabels(input));
  });

  it('keeps quest and service labels when no bounded position is available',()=>{
    const input=[rect('npc/warden_vesna',100,100,24,26),rect('npc/smith_odan',180,100,26,26)];
    const blocked=rect('art/blocked',140,60,220,220);
    const out=layout(input,[blocked]);
    expect(out.map(p=>p.id)).toEqual(layoutWorldLabels(input).map(p=>p.id));
    for(const label of out){
      const initial=find(input,label.id);
      expect(label.x).toBe(initial.x);
      expect(Math.abs(initial.y-label.y)).toBeLessThanOrEqual(64);
    }
    expect(conflict(out[0]!,out[1]!)).toBe(false);
  });
  it('uses the downward slot if a loot caption blocks the upward slot',()=>{
    const badge=rect('npc/smith_odan',100,100,26,26);
    const caption=rect('loot/drop',100,56,70,30);
    const art=rect('art/hero',100,100,48,56);
    const out=layout([badge,caption],[art]);
    const placed=find(out,badge.id);
    expect(find(out,caption.id)).toEqual(caption);
    expect(conflict(placed,art)).toBe(false);
    expect(conflict(placed,caption)).toBe(false);
    expect(placed.x).toBe(badge.x);
    expect(placed.y).toBeGreaterThan(badge.y);
    expect(placed.y-badge.y).toBeLessThanOrEqual(64);
  });

  it('does not move any loot, enemy or portal caption due to protected art',()=>{
    const input=[rect('loot/a',100,100,52,18),rect('enemy/b',180,100,65,20),rect('object/portal',260,100,72,20)];
    const art=input.map(p=>rect('art/'+p.id,p.x,p.y,48,56));
    expect(layout(input,art)).toEqual(layoutWorldLabels(input));
  });

  it('preserves deterministic NPC separation for stacked markers and nearby hero',()=>{
    const input=[rect('npc/warden',100,100,24,26),rect('npc/smith',100,102,24,26),rect('npc/merchant',100,104,24,26)];
    const art=[rect('art/hero',100,120,48,56)];
    const out=layout(input,art);
    expect(layout([...input].reverse(),art)).toEqual(out);
    for(const a of out){
      expect(Math.abs(a.y-find(input,a.id).y)).toBeLessThanOrEqual(64);
      for(const b of out)if(a.id!==b.id)expect(conflict(a,b)).toBe(false);
    }
    expect(out.map(p=>p.id).sort()).toEqual(input.map(p=>p.id).sort());
  });

});
