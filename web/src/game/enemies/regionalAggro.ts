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
 * Extended recipients cannot act as direct detectors, even when retained. */
export function regionalGroupAlertRanges(members:readonly RegionalAggroMember[],
  canEngage:(id:string)=>boolean,previous:ReadonlySet<string>=new Set(),canDetect:(id:string)=>boolean=()=>true):ReadonlyMap<string,number> {
  const candidates=members.filter(m=>m.alive&&Number.isFinite(m.distance)&&m.distance>=0&&
    Number.isFinite(m.range)&&m.range>0&&m.distance<=Math.round(m.range*1.2)&&canEngage(m.id));
  const alertedGroups=new Set(candidates.filter(m=>m.distance<=m.range&&canDetect(m.id)).map(m=>m.groupId));
  return new Map(candidates.filter(m=>alertedGroups.has(m.groupId)||previous.has(m.id)).map(m=>[m.id,Math.round(m.range*1.2)]));
}

/** Transient alert memory owned by one regional population session. Reset on
 * successful restore, death, settlement safety and area transitions. */
export class RegionalAggroTracker {
  private previous:ReadonlySet<string>=new Set();
  update(members:readonly RegionalAggroMember[],canEngage:(id:string)=>boolean,canDetect:(id:string)=>boolean=()=>true):ReadonlyMap<string,number>{
    const alerts=regionalGroupAlertRanges(members,canEngage,this.previous,canDetect);
    this.previous=new Set(alerts.keys());
    return alerts;
  }
  has(id:string):boolean{return this.previous.has(id);}
  reset():void{this.previous=new Set();}
}
