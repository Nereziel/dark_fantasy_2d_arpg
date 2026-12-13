// MIT — actual Chromium Canvas2D, pinned source before/after, no mocked timings.
import {chromium} from '@playwright/test';
import {writeFile,mkdir} from 'node:fs/promises';
const out='render-budget-evidence';
await mkdir(out,{recursive:true});
const browser=await chromium.launch();
try{
  const page=await browser.newPage();
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:4174/render-budget.html');
  const result=await page.evaluate(async()=>{
    const old=await import('/src/game/phaser/referencePixelSpriteAtlas.ts');
    const current=await import('/src/game/phaser/pixelSpriteAtlas.ts');
    const actors=Object.keys(current.PIXEL_ACTOR_LOOKS).filter(k=>!/^[A-Z]+$/.test(k));
    const fixtures=actors.flatMap(actor=>['s','se','e','ne','n'].flatMap(view=>(actor==='banditFighter'?[0,1,2]:[0]).map(variant=>[actor,view,variant])));
    const render=(module,[actor,view,variant])=>module.renderPixelAtlas(actor,view,undefined,undefined,2,variant);
    let comparedPixels=0;
    for(const f of fixtures){
      const a=render(old,f),b=render(current,f);
      if(a.width!==b.width||a.height!==b.height)throw Error('Dimension mismatch '+f);
      const x=a.getContext('2d').getImageData(0,0,a.width,a.height).data,y=b.getContext('2d').getImageData(0,0,b.width,b.height).data;
      if(x.length!==y.length)throw Error('Raster length mismatch '+f);
      for(let i=0;i<x.length;i++)if(x[i]!==y[i])throw Error('Native pixel changed '+f+' byte '+i);
      comparedPixels+=a.width*a.height;
    }
    const selected=actors.map(actor=>[actor,'se',0]);
    const rounds={before:[],after:[]};
    // Alternate order to limit JIT/GC order bias. Same 16 actual atlases.
    const build=(module)=>{const start=performance.now();
      const retained=selected.map(f=>render(module,f));
      if(retained.length!==16)throw Error('Atlas set incomplete');
      return performance.now()-start;
    };
    for(let i=0;i<8;i++){
      const order=i%2?['after','before']:['before','after'];
      for(const name of order)rounds[name].push(build(name==='before'?old:current));
    }
    const median=a=>{const b=[...a].sort((a,b)=>a-b);return (b[3]+b[4])/2;};
    return {atlases:fixtures.length,comparedPixels,comparedBytes:comparedPixels*4,rounds,medianMs:{before:median(rounds.before),after:median(rounds.after)}};
  });
  if(result.atlases!==90||errors.length)throw Error('Incomplete raster comparison '+JSON.stringify({result,errors}));
  console.log('WG8_RENDER_RASTER_BUDGET '+JSON.stringify(result));
  await writeFile(out+'/raster-comparison.json',JSON.stringify(result,null,2));
}finally{await browser.close();}
