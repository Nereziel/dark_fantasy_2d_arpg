// MIT — #415 group alert policy.
import {describe,expect,it} from 'vitest';
import {regionalDetectionRange,regionalGroupAlertRanges} from '../../src/game/enemies/regionalAggro';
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
