// MIT — #208 WG2c3f: native channel stage and exact cross-section geometry.
import { describe, expect, it } from 'vitest';
import { buildRegionMacroGeography, sampleMacroGeography, type RegionMacroGeography } from '../../src/game/world/macroGeography';
import { buildRegionSurfaceGeometry } from '../../src/game/world/regionSurfaceGeometry';
import { ACTOR_RADIUS, createZoneNavigation } from '../../src/game/world/navigation';
import { buildBankLimitedChannelProfiles, sampleChannelCrossSection, MIN_SUPPORTED_CHANNEL_DEPTH } from '../../src/game/world/regionChannelGeometry';
import { buildRegionFordPlan, CHANNEL_STAGE_RISE, MAX_FORD_DEPTH, MAX_FORD_GRADE, type RegionChannelProfile } from '../../src/game/world/regionFordCrossings';

function valley(transpose=false): RegionMacroGeography {
  const f=buildRegionMacroGeography(42,{width:480,height:480});
  const elevation=f.elevation.map((_,i)=>{
    const col=transpose?Math.floor(i/7):i%7,row=transpose?i%7:Math.floor(i/7);
    return 120-row*2+Math.abs(col-3)*20+(row===0?80:0);
  });
  return {...f,elevation,moisture:f.moisture.map(()=>.5)};
}
const opts={cellSize:20 as const,riverThreshold:16000,maxPasses:0,preferFords:true};

describe('#208 WG2c3f native channel geometry',()=>{
  it('finds exact triangular wet sections instead of nominal capsule width, in both orientations',()=>{
    for(const transpose of [false,true]){
      const field=valley(transpose),base=buildRegionSurfaceGeometry(field,opts);
      const profiles=buildBankLimitedChannelProfiles(field,base,CHANNEL_STAGE_RISE);
      expect(profiles).toHaveLength(5);
      for(const p of profiles){
        expect(p.supported).toBe(true);
        expect(p.minCenterDepth).toBe(2);
        for(const t of [0,.25,.5,.75,1]){
          const s=sampleChannelCrossSection(field,p,t)!;
          expect(s.wetWidth).toBeCloseTo(16,8);
          expect(s.wettedArea).toBeCloseTo(16,8);
          expect(s.centerDepth).toBeCloseTo(2,8);
          expect(s.maxDepth).toBeCloseTo(2,8);
          for(const shore of [s.negativeShore!,s.positiveShore!])
            expect(sampleMacroGeography(field,shore)!.elevation).toBeCloseTo(s.stage,8);
          expect(Object.isFrozen(s)).toBe(true);
        }
      }
    }
  });

  it('does not fabricate a shoreline on a flat wet or clipped cross-section',()=>{
    const f=buildRegionMacroGeography(42,{width:80,height:80});
    const field={...f,elevation:f.elevation.map(()=>10)};
    const profile: RegionChannelProfile={riverFrom:0,riverTo:1,start:{x:0,y:0},end:{x:0,y:80},
      width:30,flow:1,stageStart:12,stageEnd:12};
    const s=sampleChannelCrossSection(field,profile,.5)!;
    expect(s.centerDepth).toBe(2);
    expect(s.negativeShore).toBeNull();
    expect(s.positiveShore).toBeNull();
    expect(s.wetWidth).toBeNull();
    expect(s.wettedArea).toBeNull();
    expect(sampleChannelCrossSection(field,{...profile,stageStart:10,stageEnd:10},.5)!.wetWidth).toBeNull();
    expect(sampleChannelCrossSection(field,profile,-.1)).toBeNull();
    expect(sampleChannelCrossSection(field,profile,NaN)).toBeNull();
    expect(sampleChannelCrossSection(field,{...profile,end:{x:80,y:80}},.5)).toBeNull();
  });

  it('keeps one nonincreasing stage at joined native channel vertices and verifies supported banks',()=>{
    const field=buildRegionMacroGeography(3668340011),snapshot=JSON.stringify(field);
    const base=buildRegionSurfaceGeometry(field,{cellSize:20});
    const profiles=buildBankLimitedChannelProfiles(field,base,CHANNEL_STAGE_RISE);
    const at=new Map<number,number>();
    let supported=0,unsupported=0;
    for(const p of profiles){
      expect(p.stageStart).toBeGreaterThanOrEqual(p.stageEnd);
      expect(p.minCenterDepth).toBeGreaterThanOrEqual(-1e-8);
      for(const [id,z] of [[p.riverFrom,p.stageStart],[p.riverTo,p.stageEnd]] as const){
        const ground=base.hydrology.surface[id]!;
        expect(z).toBeGreaterThanOrEqual(ground-1e-8);
        expect(z).toBeLessThanOrEqual(ground+CHANNEL_STAGE_RISE+1e-8);
        if(at.has(id))expect(z).toBe(at.get(id));
        else at.set(id,z);
      }
      if(!p.supported){unsupported++;continue;}
      supported++;
      expect(p.bankContained).toBe(true);
      expect(p.minCenterDepth).toBeGreaterThanOrEqual(MIN_SUPPORTED_CHANNEL_DEPTH-1e-8);
      for(const fraction of [0,.25,.5,.75,1]){
        const s=sampleChannelCrossSection(field,p,fraction)!;
        if(s.wetWidth===null||s.wettedArea===null)throw Error('Missing supported shoreline');
        expect(s.wetWidth).toBeGreaterThan(0);
        expect(s.wetWidth).toBeLessThanOrEqual(p.width+1e-8);
        for(const shore of [s.negativeShore!,s.positiveShore!])
          expect(sampleMacroGeography(field,shore)!.elevation).toBeCloseTo(s.stage,7);
      }
    }
    expect(supported).toBeGreaterThan(0);
    expect(unsupported).toBeGreaterThan(0);
    expect(buildBankLimitedChannelProfiles(field,base,CHANNEL_STAGE_RISE)).toEqual(profiles);
    expect(Object.isFrozen(profiles)).toBe(true);
    expect(JSON.stringify(field)).toBe(snapshot);
    expect(()=>buildBankLimitedChannelProfiles(field,base,NaN)).toThrow(RangeError);
    expect(()=>buildBankLimitedChannelProfiles(field,base,0)).toThrow(RangeError);
  },30000);

  it('allows the supported shallow fixture without changing its original water mask or clearance',()=>{
    const field=valley();
    const fixed=buildRegionFordPlan(field,opts),bank=buildRegionFordPlan(field,{...opts,channelStageModel:'bank-limited'});
    expect(fixed.surface.channelStageModel).toBe('fixed');
    expect(bank.surface.channelStageModel).toBe('bank-limited');
    expect(bank.surface.fords).toHaveLength(1);
    expect(bank.surface.fords).toEqual(fixed.surface.fords);
    expect(bank.surface.barriers).toEqual(fixed.surface.barriers);
    expect(bank.surface.cells).toEqual(fixed.surface.cells);
    expect(bank.surface.hydrology).toEqual(fixed.surface.hydrology);
    expect(bank.after).toEqual(fixed.after);
    const ford=bank.surface.fords[0]!;
    expect(ford.maxDepth).toBeLessThanOrEqual(MAX_FORD_DEPTH);
    expect(ford.maxGrade).toBeLessThanOrEqual(MAX_FORD_GRADE);
    const nav=createZoneNavigation(bank.surface.bounds,bank.surface.barriers);
    expect(nav.movementSegmentClear(ford.start,ford.end,bank.surface.barriers,ACTOR_RADIUS)).toBe(true);
  });

  it('retains bridges for unsupported generated reaches and leaves the fixed default unchanged',()=>{
    const field=buildRegionMacroGeography(2175735113),options={cellSize:20 as const,preferFords:true};
    const normal=buildRegionFordPlan(field,options);
    expect(buildRegionFordPlan(field,{...options,channelStageModel:'fixed'})).toEqual(normal);
    const bank=buildRegionFordPlan(field,{...options,channelStageModel:'bank-limited'});
    expect(bank.surface.fords).toEqual([]);
    expect(bank.surface.bridges).toEqual(normal.surface.bridges);
    expect(bank.after).toEqual(normal.after);
    expect(bank.candidateRejections).toHaveLength(bank.candidateCount);
    expect(bank.candidateRejections.some(r=>r.reason==='stage')).toBe(true);
    expect(()=>buildRegionFordPlan(field,{...options,channelStageModel:'invalid' as unknown as 'fixed'})).toThrow(RangeError);
  },30000);
});
