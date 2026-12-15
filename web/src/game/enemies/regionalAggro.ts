// MIT — authoritative fixed-step WG8 group detection; no persistent state.
export function regionalDetectionRange(base:number,starter:boolean):number {
  return Math.min(Math.round(base*1.25),starter?330:525);
}
export interface RegionalAggroMember {
  readonly id:string;
  readonly groupId:string;
  readonly distance:number;
  readonly alive:boolean;
  readonly range:number;
}
/** Extend detection only within one canonical group, by at most 20%.
 * Take a pre-movement snapshot and evaluate clearance once per candidate.
 * Extended recipients cannot act as direct detectors. No cross-step cache. */
export function regionalGroupAlertRanges(members:readonly RegionalAggroMember[],
  canEngage:(id:string)=>boolean):ReadonlyMap<string,number> {
  const candidates=members.filter(m=>m.alive&&Number.isFinite(m.distance)&&m.distance>=0&&
    Number.isFinite(m.range)&&m.range>0&&m.distance<=Math.round(m.range*1.2)&&canEngage(m.id));
  const alertedGroups=new Set(candidates.filter(m=>m.distance<=m.range).map(m=>m.groupId));
  return new Map(candidates.filter(m=>alertedGroups.has(m.groupId)).map(m=>[m.id,Math.round(m.range*1.2)]));
}
