// MIT — #208 WG5b: mandatory dungeon entrances need native dry uphill relief.
import {describe,expect,it} from 'vitest';
import {buildRegionMacroGeography,sampleMacroGeography} from '../../src/game/world/macroGeography';
import {buildRegionReplayPassPlan} from '../../src/game/world/regionReplayPasses';
import {buildRegionBiomeField,REGION_BIOMES,type RegionBiomeField} from '../../src/game/world/regionBiomes';
import {createRegionDungeonRockContextTest,DUNGEON_ROCK_CONTEXT_POLICY} from '../../src/game/world/regionDungeonRockContext';
import {planRegionSiteReservations,type RegionSiteRequest} from '../../src/game/world/regionSiteReservations';
import {createRegionSiteFootprintTest} from '../../src/game/world/regionSuitability';
import {buildActIRegionSiteCandidate,ACT_I_REGION_SITE_SPECS} from '../../src/game/world/actIRegionSites';

function ridge(up=true):RegionBiomeField{
  const f=buildRegionMacroGeography(42,{width:960,height:640});
  const field={...f,elevation:f.elevation.map((_,i)=>240+(up?1:-1)*.5*Math.max(0,(i%(f.columns+1))*80-480)),
    moisture:f.moisture.map(()=>.44)};
  const b=buildRegionBiomeField(buildRegionReplayPassPlan(field,{cellSize:20,bedCellSize:20,riverThreshold:1e12,
    maxPasses:0,maxReplayPasses:0,maxReplayBridges:0}).surface,42);
  return {...b,labels:Object.freeze(b.labels.map(()=>REGION_BIOMES.indexOf('woodland')))};
}
const p={x:380,y:300};
const req:RegionSiteRequest={id:'mine',kind:'exploration',anchor:{x:380/960,y:300/640},
  halfWidth:70,halfHeight:60,maxDisplacement:0,minGap:80,rockContext:'mine'};
describe('#208 WG5b dungeon rock context',()=>{
  it('finds actual higher dry blocked steep terrain outside a legal entrance footprint',()=>{
    const b=ridge(),before=JSON.stringify(b),test=createRegionDungeonRockContextTest(b);
    expect(createRegionSiteFootprintTest(b,'exploration')(p,70,60)).toBe(true);
    for(const kind of ['mine','cave'] as const){
      const rock=test(kind,p,70,60)!;
      expect(rock).not.toBeNull();
      const c=b.surface.cells[rock.cellId]!;
      expect(c.steep&&c.blocked).toBe(true);expect(c.river||c.lakeId!==-1||c.wetLakeIds.length>0).toBe(false);
      expect(rock.gap).toBeLessThanOrEqual(DUNGEON_ROCK_CONTEXT_POLICY[kind].maxGap);
      expect(rock.rise).toBeGreaterThanOrEqual(DUNGEON_ROCK_CONTEXT_POLICY[kind].minRise);
      expect(rock.side).toBe('east');
      expect(rock.rise).toBeCloseTo(sampleMacroGeography(b.surface.heightGrid,rock.point)!.elevation-
        sampleMacroGeography(b.surface.heightGrid,p)!.elevation,10);
      expect(rock.gap).toBeCloseTo(Math.hypot(Math.max(0,c.x-p.x-70,p.x-70-c.x-c.width),
        Math.max(0,c.y-p.y-60,p.y-60-c.y-c.height)),10);
    }
    expect(test('mine',{x:100,y:300},70,60)).toBeNull();
    expect(test('mine',{x:NaN,y:300},70,60)).toBeNull();
    expect(createRegionDungeonRockContextTest(ridge(false))('mine',p,70,60)).toBeNull();
    expect(JSON.stringify(b)).toBe(before);
  });
  it('does not count water, wet shore, opened or crossing-reserved cells as native rock',()=>{
    const b=ridge();
    for(const patch of [{river:true},{wetLakeIds:[1]},{lakeId:1},{deckId:'fixture'},{replayPassId:'fixture'},{blocked:false},{steep:false}]){
      const cells=b.surface.cells.map(c=>c.steep?{...c,...patch}:c);
      expect(createRegionDungeonRockContextTest({...b,surface:{...b.surface,cells}})('mine',p,70,60)).toBeNull();
    }
  });
  it('filters before assignment and preserves the exact footprint, authored tolerance, ecology and anchor audit',()=>{
    const b=ridge(),a=planRegionSiteReservations(b,[req]);
    if(a.status!=='placed')throw Error('Expected actual ridge reservation');
    expect(a.sites[0]!.rockContext).toEqual(createRegionDungeonRockContextTest(b)('mine',p,70,60));
    expect(a.audit.allRequiredReachable).toBe(true);
    expect(a.sites[0]!.footprint).toEqual({x:310,y:240,width:140,height:120});
    const far={...req,anchor:{x:100/960,y:300/640}};
    const rejected=planRegionSiteReservations(b,[far]);
    expect(rejected).toMatchObject({status:'rejected',reason:'no-local-candidate',evidence:[{id:'mine',localCount:0,rockContextRejectedCount:1}]});
    expect('sites' in rejected).toBe(false);
    const {rockContext:_,...legacy}=far;
    expect(planRegionSiteReservations(b,[legacy]).status).toBe('placed');
    expect(planRegionSiteReservations(b,[{...req,centerBiomes:['meadow']}]).status).toBe('rejected');
    expect(()=>planRegionSiteReservations(b,[{...req,kind:'camp'}])).toThrow(RangeError);
    expect(()=>planRegionSiteReservations(b,[{...req,rockContext:'invalid' as 'mine'}])).toThrow(RangeError);
  });
  it('uses explicit Act I context mode without altering the default catalogue or rejecting by silent fallback',()=>{
    const options={cellSize:20 as const,bedCellSize:20 as const,settlementMode:'native-pads' as const};
    const legacy=buildActIRegionSiteCandidate(2246822507,options);
    expect(legacy.status).toBe('accepted');
    expect(buildActIRegionSiteCandidate(2246822507,{...options,dungeonContext:'legacy'})).toEqual(legacy);
    const rock=buildActIRegionSiteCandidate(2246822507,{...options,dungeonContext:'rock-adjacent'});
    if(rock.status==='accepted'){
      expect(rock.sitePlan.sites).toHaveLength(12);
      const test=createRegionDungeonRockContextTest(rock.biomes);
      for(const s of rock.sitePlan.sites){
        const spec=ACT_I_REGION_SITE_SPECS.find(a=>a.id===s.id)!;
        expect(s.footprint.width).toBe(spec.halfWidth*2);expect(s.footprint.height).toBe(spec.halfHeight*2);
        expect(s.displacement).toBeLessThanOrEqual(spec.maxDisplacement);
        if(s.id==='mine'||s.id==='cave')expect(s.rockContext).toEqual(test(s.id,s.point,spec.halfWidth,spec.halfHeight));
        else expect(s.rockContext).toBeUndefined();
      }
      expect(rock.sitePlan.settlementPadAudit?.conservativeAnchorAudit.allRequiredReachable).toBe(true);
    }else{
      expect('terrain' in rock).toBe(false);expect('sitePlan' in rock).toBe(false);
    }
    expect(buildActIRegionSiteCandidate(2246822507,{...options,dungeonContext:'rock-adjacent'})).toEqual(rock);
  },30000);
});
