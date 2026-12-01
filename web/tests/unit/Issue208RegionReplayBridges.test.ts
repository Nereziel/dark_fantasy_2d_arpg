// MIT — #208 WG2c3i: new replay-channel decks, conservative stage and approach seams.
import { describe, expect, it } from 'vitest';
import { buildRegionMacroGeography, type RegionMacroGeography } from '../../src/game/world/macroGeography';
import { buildRegionReplayedSurface, type RegionReplayedSurface } from '../../src/game/world/regionReplayedSurface';
import { ACTOR_RADIUS, createZoneNavigation } from '../../src/game/world/navigation';
import { CHANNEL_STAGE_RISE } from '../../src/game/world/regionFordCrossings';
import { buildRegionReplayBridgePlan, sampleReplayBridgeElevation, type ReplayBridgePlan,
  REPLAY_BRIDGE_CLEARANCE, REPLAY_BRIDGE_MAX_GRADE, REPLAY_BRIDGE_MAX_RISE } from '../../src/game/world/regionReplayBridges';

function valley(transpose=false): RegionMacroGeography {
  const f=buildRegionMacroGeography(42,{width:480,height:480});
  const elevation=f.elevation.map((_,i)=>{
    const col=transpose?Math.floor(i/7):i%7,row=transpose?i%7:Math.floor(i/7);
    return 120-row*2+Math.abs(col-3)*20+(row===0?80:0);
  });
  return {...f,elevation,moisture:f.moisture.map(()=>.5)};
}
const opts={cellSize:20 as const,bedCellSize:10 as const,riverThreshold:16000,maxPasses:0};

function checkPlan(base: RegionReplayedSurface,plan: ReplayBridgePlan): void {
  const {surface,before,after}=plan,g=surface.heightGrid,s=g.cellSize,gridStride=g.columns+1;
  const owner=new Map<number,string>(),opened=new Set<number>();
  const nav=createZoneNavigation(surface.bounds,surface.barriers),nativeNav=createZoneNavigation(base.bounds,base.barriers);
  if(JSON.stringify(surface.hydrology)!==JSON.stringify(base.hydrology)
    ||JSON.stringify(surface.heightGrid)!==JSON.stringify(base.heightGrid)
    ||JSON.stringify(surface.rivers)!==JSON.stringify(base.rivers)
    ||JSON.stringify(surface.channelProfiles)!==JSON.stringify(base.channelProfiles))
    throw Error('Deck modified the replay ground or hydrology');
  for(const d of surface.decks){
    const f=d.footprint,c0=f.x/s,r0=f.y/s,stride=d.columns+1,horizontal=d.start.y===d.end.y;
    const c1=c0+d.columns,r1=r0+d.rows;
    expect(d.elevation.length).toBe(stride*(d.rows+1));
    expect(d.maxRise).toBeLessThanOrEqual(REPLAY_BRIDGE_MAX_RISE);
    expect(d.maxGrade).toBeLessThanOrEqual(Math.min(surface.maxSlope,REPLAY_BRIDGE_MAX_GRADE));
    expect(d.reachFromIds.length).toBeGreaterThan(0);
    expect(Object.isFrozen(d)).toBe(true);
    expect(Object.isFrozen(d.elevation)).toBe(true);
    expect(Object.isFrozen(d.openedCellIds)).toBe(true);
    expect(sampleReplayBridgeElevation(d,{x:f.x-1,y:f.y})).toBeNull();
    expect(sampleReplayBridgeElevation(d,{x:NaN,y:f.y})).toBeNull();
    let maxRise=0,maxGrade=0,maxStage=-Infinity;
    for(let row=0;row<=d.rows;row++)for(let col=0;col<=d.columns;col++){
      const x=c0+col,y=r0+row,z=d.elevation[row*stride+col]!,native=g.elevation[y*gridStride+x]!;
      if(z<native||z-native>REPLAY_BRIDGE_MAX_RISE)throw Error('Deck penetrates terrain or exceeds rise budget');
      maxRise=Math.max(maxRise,z-native);
      expect(sampleReplayBridgeElevation(d,{x:x*s,y:y*s})).toBeCloseTo(z,10);
      if(horizontal?(col===0||col===d.columns):(row===0||row===d.rows))expect(z).toBe(native);
      for(const dy of [-1,0])for(const dx of [-1,0]){
        const xx=x+dx,yy=y+dy;
        if(xx<0||yy<0||xx>=g.columns||yy>=g.rows)continue;
        if((xx<c0||xx>=c1||yy<r0||yy>=r1)&&!base.cells[yy*g.columns+xx]!.blocked)
          expect(z).toBe(native);
      }
    }
    const ids=new Set(d.openedCellIds);
    for(let row=0;row<d.rows;row++)for(let col=0;col<d.columns;col++){
      const id=(r0+row)*g.columns+c0+col,c=base.cells[id]!;
      if(owner.has(id)||c.steep||c.lakeId!==-1||c.wetLakeIds.length)throw Error('Invalid deck reservation');
      owner.set(id,d.id);
      const i=row*stride+col,z00=d.elevation[i]!,z10=d.elevation[i+1]!,
        z01=d.elevation[i+stride]!,z11=d.elevation[i+stride+1]!;
      const dx0=(z10-z00)/s,dx1=(z11-z01)/s,dy0=(z01-z00)/s,dy1=(z11-z10)/s;
      const grade=Math.max(Math.hypot(dx0,dy0),Math.hypot(dx0,dy1),Math.hypot(dx1,dy0),Math.hypot(dx1,dy1));
      maxGrade=Math.max(maxGrade,grade);
      if(grade>Math.min(surface.maxSlope,REPLAY_BRIDGE_MAX_GRADE)+1e-10)throw Error('Steep deck surface');
      if(c.river!==ids.has(id))throw Error('Deck opening is not exactly the river mask in its footprint');
      if(!ids.has(id))continue;
      opened.add(id);
      // Independent nominal capsule intersection and stage envelope oracle.
      const near=base.rivers.filter(r=>{
        const dx=Math.max(0,Math.min(r.start.x,r.end.x)-c.x-c.width,c.x-Math.max(r.start.x,r.end.x));
        const dy=Math.max(0,Math.min(r.start.y,r.end.y)-c.y-c.height,c.y-Math.max(r.start.y,r.end.y));
        return Math.hypot(dx,dy)<r.width/2;
      });
      if(!near.length||near.some(r=>r.kind!=='channel'||!d.reachFromIds.includes(r.from)))
        throw Error('Unowned or nonchannel water beneath deck');
      const stage=Math.max(...near.map(r=>Math.max(base.hydrology.surface[r.from]!,base.hydrology.surface[r.to]!)+CHANNEL_STAGE_RISE));
      maxStage=Math.max(maxStage,stage);
      if(Math.min(z00,z10,z01,z11)+1e-8<stage+REPLAY_BRIDGE_CLEARANCE)
        throw Error('Deck below design stage');
    }
    expect(d.maxRise).toBeCloseTo(maxRise,8);
    expect(d.maxGrade).toBeCloseTo(maxGrade,8);
    expect(d.maxDesignStage).toBeCloseTo(maxStage,8);
    expect(d.unsupportedReachCount).toBe(d.reachFromIds.filter(id=>!base.channelProfiles.some(p=>p.riverFrom===id&&p.supported)).length);
    expect(nativeNav.canOccupy(d.start,ACTOR_RADIUS)).toBe(true);
    expect(nativeNav.canOccupy(d.end,ACTOR_RADIUS)).toBe(true);
    expect(nativeNav.movementSegmentClear(d.start,d.end,base.barriers,ACTOR_RADIUS)).toBe(false);
    expect(nav.movementSegmentClear(d.start,d.end,surface.barriers,ACTOR_RADIUS)).toBe(true);
    if(before.componentBySample[d.startSampleId]===before.componentBySample[d.endSampleId]
      ||after.componentBySample[d.startSampleId]!==after.componentBySample[d.endSampleId]
      ||after.componentBySample[d.startSampleId]!<0)throw Error('Deck failed component connection');
  }
  const coverage=new Uint8Array(surface.cells.length);
  for(const b of surface.barriers){
    if(b.x<0||b.y<0||b.width<=0||b.height<=0||b.x+b.width>surface.bounds.width||b.y+b.height>surface.bounds.height)
      throw Error('Invalid deck barrier');
    for(let y=b.y;y<b.y+b.height;y+=s)for(let x=b.x;x<b.x+b.width;x+=s){
      const id=Math.floor(y/s)*surface.columns+Math.floor(x/s);
      coverage[id]=coverage[id]!+1;
    }
  }
  for(const c of surface.cells){
    const old=base.cells[c.id]!;
    if(c.deckId!==owner.get(c.id)||c.blocked!==(opened.has(c.id)?false:old.blocked)
      ||c.river!==old.river||c.steep!==old.steep||c.lakeId!==old.lakeId||c.maxSlope!==old.maxSlope
      ||JSON.stringify(c.wetLakeIds)!==JSON.stringify(old.wetLakeIds)||coverage[c.id]!==Number(c.blocked))
      throw Error('Unowned change to replay mask');
  }
  expect(after.walkableSampleCount).toBeGreaterThanOrEqual(before.walkableSampleCount);
  expect(after.largestComponentSampleCount).toBeGreaterThanOrEqual(before.largestComponentSampleCount);
}

describe('#208 WG2c3i replay bridge geometry',()=>{
  it('creates a new multi-reach bridge with exact native entry seams in both orientations',()=>{
    for(const transpose of [false,true]){
      const field=valley(transpose),snapshot=JSON.stringify(field);
      const base=buildRegionReplayedSurface(field,opts),p=buildRegionReplayBridgePlan(field,opts);
      expect(p.before.components).toHaveLength(2);
      expect(p.after.components).toHaveLength(1);
      expect(p.surface.decks).toHaveLength(1);
      expect(p.surface.decks[0]!.reachFromIds.length).toBeGreaterThan(1);
      expect(p.surface.decks[0]!.maxRise).toBeGreaterThan(0);
      expect(p.surface.decks[0]!.unsupportedReachCount).toBe(0);
      checkPlan(base.surface,p);
      expect(JSON.stringify(field)).toBe(snapshot);
    }
  });

  it('does not open a stale bridge if new deck construction is disabled',()=>{
    const field=valley(),base=buildRegionReplayedSurface(field,opts);
    const p=buildRegionReplayBridgePlan(field,{...opts,maxReplayBridges:0});
    expect(base.crossingChecks[0]!.status).toBe('water-review');
    expect(p.surface.decks).toEqual([]);
    expect(p.eligibleCandidateCount).toBe(0);
    expect(p.after).toBe(p.before);
    expect(p.surface.cells).toEqual(base.surface.cells);
    expect(p.surface.barriers).toEqual(base.surface.barriers);
    checkPlan(base.surface,p);
  });

  it('keeps canonical immutable deck meshes and rejects invalid budgets',()=>{
    const field=valley(),p=buildRegionReplayBridgePlan(field,opts);
    expect(JSON.stringify(buildRegionReplayBridgePlan(field,opts))).toBe(JSON.stringify(p));
    for(const v of [p,p.surface,p.surface.cells,p.surface.decks,p.surface.decks[0]!.footprint])
      expect(Object.isFrozen(v)).toBe(true);
    for(const maxReplayBridges of [-1,1.5,13,NaN,Infinity])
      expect(()=>buildRegionReplayBridgePlan(field,{maxReplayBridges})).toThrow(RangeError);
  });

  it('connects two real replay regions while exposing unsupported channel-stage evidence',()=>{
    for(const seed of [1788458156,147926629]){
      const field=buildRegionMacroGeography(seed),options={cellSize:20 as const,bedCellSize:10 as const};
      const base=buildRegionReplayedSurface(field,options),p=buildRegionReplayBridgePlan(field,options);
      expect(p.before.components).toHaveLength(2);
      expect(p.after.components).toHaveLength(1);
      expect(p.surface.decks).toHaveLength(1);
      expect(p.surface.decks[0]!.unsupportedReachCount).toBeGreaterThan(0);
      checkPlan(base.surface,p);
    }
  },30000);

  it('leaves incompatible generated and dry steep barriers unresolved',()=>{
    const f=buildRegionMacroGeography(42,{width:640,height:640});
    const dry={...f,elevation:f.elevation.map((_,i)=>i%9===4?80:0)};
    const a=buildRegionReplayBridgePlan(dry,{cellSize:20,bedCellSize:10,riverThreshold:1e12,maxPasses:0});
    expect(a.before.components).toHaveLength(2);
    expect(a.after).toBe(a.before);
    expect(a.surface.decks).toEqual([]);
    const field=buildRegionMacroGeography(1161830871),options={cellSize:20 as const,bedCellSize:10 as const};
    const p=buildRegionReplayBridgePlan(field,options);
    expect(p.before.components).toHaveLength(7);
    expect(p.after).toBe(p.before);
    expect(p.consideredCorridorCount).toBeGreaterThan(0);
    expect(p.eligibleCandidateCount).toBe(0);
    expect(p.surface.decks).toEqual([]);
  },30000);
});
