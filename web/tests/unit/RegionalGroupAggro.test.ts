// MIT — #415 group alert policy.
import {describe,expect,it} from 'vitest';
import {regionalDetectionRange,regionalGroupAlertRanges,RegionalAggroTracker} from '../../src/game/enemies/regionalAggro';
const member=(id:string,groupId:string,distance:number,alive=true,baseRange=320)=>({id,groupId,distance,alive,range:regionalDetectionRange(baseRange,false)});
describe('regional group alerts',()=>{
  it('retains the first-slice ranges and tutorial cap',()=>{
    expect(regionalDetectionRange(320,false)).toBe(400);
    expect(regionalDetectionRange(420,false)).toBe(525);
    expect(regionalDetectionRange(380,true)).toBe(330);
  });
  it('alerts only the same group within a bounded extension, independent of order',()=>{
    const members=[member('a','pack-a',390),member('b','pack-a',450),
      member('far','pack-a',481),member('other','pack-b',450)];
    const run=(input:typeof members)=>[...regionalGroupAlertRanges(input,()=>true)].sort();
    expect(run(members)).toEqual([['a',480],['b',480]]);
    expect(run([...members].reverse())).toEqual(run(members));
  });
  it('requires a living, directly detecting member and a clear recipient',()=>{
    const members=[member('dead','a',100,false),member('blocked','a',200),member('far','a',450)];
    expect(regionalGroupAlertRanges(members,id=>id!=='blocked').size).toBe(0);
    const next=[member('spotter','a',200),member('blocked','a',450),member('clear','a',450)];
    expect([...regionalGroupAlertRanges(next,id=>id!=='blocked').keys()]).toEqual(['spotter','clear']);
  });
  it('never promotes an already extended range into a new detection source',()=>{
    const members=[member('a','a',450),member('b','a',470)];
    expect(regionalGroupAlertRanges(members,()=>true).size).toBe(0);
  });
});

describe('regional aggro retention',()=>{
  it('retains individual alert beyond acquisition but releases at the outer edge',()=>{
    const tracker=new RegionalAggroTracker();
    const update=(distance:number)=>tracker.update([member('a','pack',distance)],()=>true);
    expect(update(390).get('a')).toBe(480);
    expect(update(450).get('a')).toBe(480);
    expect(update(481).has('a')).toBe(false);
    expect(update(450).has('a')).toBe(false);
    expect(update(400).has('a')).toBe(true);
  });
  it('retention cannot recruit additional members without a direct detector',()=>{
    const tracker=new RegionalAggroTracker();
    tracker.update([member('a','pack',390),member('b','pack',490)],()=>true);
    const alerts=tracker.update([member('a','pack',450),member('b','pack',450)],()=>true);
    expect([...alerts.keys()]).toEqual(['a']);
  });
  it('clears on blocked or inactive actors and explicit session reset',()=>{
    const tracker=new RegionalAggroTracker();
    const near=[member('a','pack',390)],outer=[member('a','pack',450)];
    tracker.update(near,()=>true);
    expect(tracker.update(outer,()=>false).size).toBe(0);
    expect(tracker.update(outer,()=>true).size).toBe(0);
    tracker.update(near,()=>true);
    tracker.update([],()=>true);
    expect(tracker.update(outer,()=>true).size).toBe(0);
    tracker.update(near,()=>true);
    tracker.reset();
    expect(tracker.update(outer,()=>true).size).toBe(0);
  });
});

describe('retained alerts behind an obstacle',()=>{
  it('can retain a reachable actor without turning it into a new direct detector',()=>{
    const tracker=new RegionalAggroTracker();
    tracker.update([member('a','pack',350)],()=>true);
    const alerts=tracker.update([member('a','pack',350),member('b','pack',450)],
      ()=>true,()=>false);
    expect([...alerts.keys()]).toEqual(['a']);
  });
});
