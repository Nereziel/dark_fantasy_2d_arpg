// MIT — pinned reference vs actual native Canvas output; branch-only diagnostics.
import {chromium} from '@playwright/test';
import {mkdir,writeFile} from 'node:fs/promises';
const out='rig-scanline-evidence';
await mkdir(out,{recursive:true});
const browser=await chromium.launch();
const url='http://127.0.0.1:4174';
const bench=[];
try{
  // Every trial gets a fresh page/module cache. Alternate paired order.
  for(let trial=0;trial<6;trial++){
    const page=await browser.newPage();
    await page.goto(url+'/rig-scanline-budget.html');
    const result=await page.evaluate(async reverse=>{
      const reference=await import('/src/game/phaser/rigScanlineReferenceAtlas.ts');
      const candidate=await import('/src/game/phaser/pixelSpriteAtlas.ts');
      const gear=[
        ['WARRIOR',{main:'GREATSWORD',off:'empty'}],
        ['PALADIN',{main:'MACE',off:'SHIELD'}],
        ['MAGE',{main:'STAFF',off:'empty'}],
        ['ROGUE',{main:'BOW',off:'empty'}],
        ['NECROMANCER',{main:'WAND',off:'SPELLBOOK'}],
        ['WARLOCK',{main:'WAND',off:'empty'}]
      ];
      const armor={helmet:'helm',chest:'hauberk',gloves:'gauntlets',boots:'greaves'};
      const measure=renderer=>{
        let first=0,remaining=0;
        for(const [actor,hands] of gear){
          let start=performance.now();
          const canvases=[renderer.renderPixelAtlas(actor,'se',hands,armor,2)];
          first+=performance.now()-start;
          start=performance.now();
          for(const view of ['s','e','ne','n'])canvases.push(renderer.renderPixelAtlas(actor,view,hands,armor,2));
          remaining+=performance.now()-start;
          if(canvases.some(c=>c.width!==384||c.height!==1120))throw Error('Incorrect atlas dimensions');
        }
        const start=performance.now();
        for(const actor of ['banditFighter','skeleton','skeletonArcher','wolf','corruptedBoar','spider','wraith'])for(const view of ['s','se','e','ne','n']){
          const atlas=renderer.renderPixelAtlas(actor,view,undefined,undefined,2);
          if(atlas.width!==384||atlas.height!==1120)throw Error('Incorrect enemy atlas dimensions');
          atlas.width=0;
        }
        const enemy=performance.now()-start;
        return {first,remaining,heroes:first+remaining,enemy,total:first+remaining+enemy};
      };
      const result={};
      for(const name of reverse?['candidate','reference']:['reference','candidate'])result[name]=measure(name==='reference'?reference:candidate);
      return result;
    },!!(trial%2));
    bench.push(result);
    await page.close();
  }
  console.log('WG8_SCANLINE_BENCH '+JSON.stringify(bench));
  const page=await browser.newPage();
  await page.goto(url+'/rig-scanline-budget.html');
  const matrix=await page.evaluate(async()=>{
    const reference=await import('/src/game/phaser/rigScanlineReferenceAtlas.ts');
    const candidate=await import('/src/game/phaser/pixelSpriteAtlas.ts');
    const {WEAPON_TYPES}=await import('/src/game/items/itemCatalog.ts');
    const classes=['WARRIOR','PALADIN','MAGE','ROGUE','NECROMANCER','WARLOCK'];
    const views=['s','se','e','ne','n'];
    const bare={helmet:'empty',chest:'empty'},full={helmet:'helm',chest:'hauberk',gloves:'gauntlets',boots:'greaves'};
    const gear=Object.keys(WEAPON_TYPES).map(type=>WEAPON_TYPES[type].canMainHand?{main:type,off:'empty'}:{main:'empty',off:type});
    gear.push({main:'empty',off:'empty'},{main:'DAGGER',off:'DAGGER'},{main:'SWORD',off:'SHIELD'},{main:'WAND',off:'SPELLBOOK'});
    let atlases=0,pixels=0;
    for(const actor of classes)for(const hands of gear)for(const armor of [bare,full])for(const view of views){
      const a=reference.renderPixelAtlas(actor,view,hands,armor,2),b=candidate.renderPixelAtlas(actor,view,hands,armor,2);
      if(a.width!==384||a.height!==1120||a.width!==b.width||a.height!==b.height)throw Error('Atlas dimensions changed');
      const rgba=c=>new Uint32Array(c.getContext('2d').getImageData(0,0,c.width,c.height).data.buffer);
      const old=rgba(a),now=rgba(b);
      for(let i=0;i<old.length;i++)if(old[i]!==now[i])throw Error('Changed RGBA '+JSON.stringify({actor,hands,armor,view,i,old:old[i],now:now[i]}));
      atlases++;pixels+=old.length;
      a.width=0;b.width=0;
    }
    const {ENEMY_RIG_RECIPES}=await import('/src/game/phaser/actorRigRecipes.ts');
    let enemyAtlases=0,enemyPixels=0;
    for(const actor of Object.keys(ENEMY_RIG_RECIPES))for(const view of views)for(const variant of actor==='banditFighter'?[0,1,2]:[0]){
      const a=reference.renderPixelAtlas(actor,view,undefined,undefined,2,variant),b=candidate.renderPixelAtlas(actor,view,undefined,undefined,2,variant);
      if(a.width!==384||a.height!==1120||a.width!==b.width||a.height!==b.height)throw Error('Enemy atlas dimensions changed');
      const rgba=c=>new Uint32Array(c.getContext('2d').getImageData(0,0,c.width,c.height).data.buffer);
      const old=rgba(a),now=rgba(b);
      for(let i=0;i<old.length;i++)if(old[i]!==now[i])throw Error('Changed enemy RGBA '+JSON.stringify({actor,view,variant,i,old:old[i],now:now[i]}));
      enemyAtlases++;enemyPixels+=old.length;
      a.width=0;b.width=0;
    }
    return {atlases,pixels,enemyAtlases,enemyPixels};
  });
  await page.close();
  if(matrix.atlases!==1080||matrix.pixels!==1080*384*1120||matrix.enemyAtlases!==90||matrix.enemyPixels!==90*384*1120)throw Error('Incomplete raster comparison '+JSON.stringify(matrix));
  console.log('WG8_SCANLINE_EQUAL '+JSON.stringify(matrix));
  await writeFile(out+'/raster-and-benchmark.json',JSON.stringify({matrix,bench},null,2));

}finally{await browser.close();}
