// MIT — invariant local-space limb and attachment geometry (#399 V6a2).
import {describe,expect,it} from 'vitest';
import {rigVector,rigDistance,solveTwoBone,createRigAttachment} from '../../src/game/phaser/rigKinematics';

describe('local-space anatomical constraints',()=>{
  it('reaches a valid grip with fixed upper and lower bone lengths',()=>{
    const root=rigVector(1,2,12),target=rigVector(4,6,6);
    const arm=solveTwoBone(root,target,rigVector(1,-1,0),7,6);
    expect(rigDistance(arm.end,target)).toBeCloseTo(0,8);
    expect(rigDistance(root,arm.joint)).toBeCloseTo(7,8);
    expect(rigDistance(arm.joint,arm.end)).toBeCloseTo(6,8);
  });
  it('bounds impossible and coincident targets without NaN or stretching',()=>{
    const root=rigVector(0,0,10);
    for(const target of [rigVector(99,99,-99),root,rigVector(0,0,-1)]){
      const arm=solveTwoBone(root,target,rigVector(0,0,-1),8,7);
      expect(Object.values(arm.joint).every(Number.isFinite)).toBe(true);
      expect(Object.values(arm.end).every(Number.isFinite)).toBe(true);
      expect(rigDistance(root,arm.joint)).toBeCloseTo(8,8);
      expect(rigDistance(arm.joint,arm.end)).toBeCloseTo(7,8);
      expect(rigDistance(root,arm.end)).toBeLessThan(15);
      expect(rigDistance(root,arm.end)).toBeGreaterThan(1);
    }
  });
  it('keeps mirrored attachments on the same anatomical anchor and preserves lengths',()=>{
    const hand=rigVector(6,3,20);
    const right=createRigAttachment(hand,1,.6,.7,6);
    const left=createRigAttachment(hand,-1,.6,.7,6);
    for(const a of [right,left]){
      expect(rigDistance(a.local(6,0),hand)).toBeCloseTo(0,8);
      expect(rigDistance(a.local(6,-16),hand)).toBeCloseTo(16,8);
      expect(rigDistance(a.local(-5,0),hand)).toBeCloseTo(11,8);
      expect(rigDistance(a.local(6,-16),a.local(-5,0))).toBeCloseTo(Math.hypot(16,11),8);
    }
    expect(right.local(6,-16).l).toBeGreaterThan(hand.l);
    expect(left.local(6,-16).l).toBeLessThan(hand.l);
  });
});
