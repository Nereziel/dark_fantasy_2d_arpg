// MIT — observational scheduling/residency benchmark on real WG8 UI.
// Same exact production builds and browser profile on the same runner.
// Browser rAF intervals are not GPU timing or physical-device FPS.
import {expect,test,type Page,type Locator} from '@playwright/test';
import {writeFile,mkdir} from 'node:fs/promises';
import {openCharacterCreation,enterWorld,openSystemMenu} from './character-menu';
import {heroPoint,campMovementTarget} from './iso-input';

type Timing={intervals:number[],elapsed:number};
async function beginSample(page:Page,duration:number){
  await page.evaluate(duration=>{
    type Sample={intervals:number[],started:number,elapsed:number,done:boolean};
    const global=window as Window & {__nativeArtPerf?:Sample};
    const sample:Sample={intervals:[],started:performance.now(),elapsed:0,done:false};
    global.__nativeArtPerf=sample;
    let last:number|undefined;
    function frame(t:number){
      if(last!==undefined)sample.intervals.push(t-last);
      last=t;
      sample.elapsed=performance.now()-sample.started;
      if(sample.elapsed>=duration){sample.done=true;return;}
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  },duration);
}
async function finishSample(page:Page):Promise<Timing>{
  await page.waitForFunction(()=>Boolean((window as Window & {__nativeArtPerf?:{done:boolean}}).__nativeArtPerf?.done),undefined,{timeout:15000});
  return page.evaluate(()=>{
    const sample=(window as Window & {__nativeArtPerf?:Timing}).__nativeArtPerf;
    if(!sample)throw Error('Missing observational sample');
    return {intervals:sample.intervals,elapsed:sample.elapsed};
  });
}
function summarize(t:Timing){
  expect(t.intervals.length).toBeGreaterThan(5);
  const a=[...t.intervals].sort((a,b)=>a-b);
  const q=(p:number)=>a[Math.min(a.length-1,Math.floor(p*(a.length-1)))]!;
  return {frames:a.length,elapsedMs:t.elapsed,medianMs:q(.5),p95Ms:q(.95),maxMs:a.at(-1),over33ms:a.filter(x=>x>33.4).length};
}
async function residency(canvas:Locator){
  return canvas.evaluate(node=>{
    const d=(node as HTMLCanvasElement).dataset;
    return {nativeScale:d.nativeArtScale??'1',zoom:Number(d.cameraZoom),actorAtlases:d.actorAtlasCount===undefined?null:Number(d.actorAtlasCount),
      enemies:Number(d.enemyResidentCount),groundChunks:d.groundResidentChunks,roster:Number(d.enemyRosterCount)};
  });
}
test('WG8 frame snapshot budget comparative browser scheduling and movement',async({browser})=>{
  test.setTimeout(180000);
  const variant=process.env.WG8_ART_VARIANT;
  expect(['reference','native']).toContain(variant);
  const mobile=process.env.WG8_ART_PROFILE==='mobile';
  const context=await browser.newContext(mobile?{
    viewport:{width:430,height:760},deviceScaleFactor:1,isMobile:true,hasTouch:true
  }:{viewport:{width:1280,height:800},deviceScaleFactor:1});
  const page=await context.newPage();
  
  const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
  const results:unknown[]=[];
  try{
    await page.addInitScript(()=>{
      const random=crypto.getRandomValues.bind(crypto);
      crypto.getRandomValues=(buffer=>{
        if(buffer instanceof Uint32Array&&buffer.length===1){buffer[0]=2246822507;return buffer;}
        return random(buffer);
      }) as typeof crypto.getRandomValues;
    });
    await page.addInitScript(()=>{
      (window as Window & {__frameBudget?:{reads:number;ms:number;updates:number}}).__frameBudget={reads:0,ms:0,updates:0};
    });
    await page.goto('http://127.0.0.1:4173/dark_fantasy_2d_arpg/');
    await page.locator('#menu-language').selectOption('en');
    await page.evaluate(()=>localStorage.setItem('aether-ruin-world-hud-v2',JSON.stringify({loot:'hover',npcNames:false,highlight:false,assistance:true})));
    await openCharacterCreation(page,'Native performance');
    await page.getByRole('button',{name:/Warrior/}).click();
    const start=Date.now();
    await enterWorld(page);
    const game=page.locator('.game-screen'),canvas=page.locator('canvas[data-renderer="isometric-preview"]');
    await expect(canvas).toHaveAttribute('data-area-bounds','8580,5460',{timeout:30000});
    await expect(canvas).toHaveAttribute('data-enemy-roster-count','629');
    await expect(game).toHaveAttribute('data-world-seed','2246822507');
    await expect(canvas).toHaveAttribute('data-hero-hand-art',/^ar-hero-WARRIOR-SWORD-empty-armor-helm-empty-/);
    const startupMs=Date.now()-start;
    const renderer=await canvas.evaluate(node=>{
      const c=node as HTMLCanvasElement;
      const gl=c.getContext('webgl2')??c.getContext('webgl');
      if(!gl)return {mode:'non-WebGL',vendor:null,renderer:null};
      const debug=gl.getExtension('WEBGL_debug_renderer_info');
      return {mode:gl instanceof WebGL2RenderingContext?'WebGL2':'WebGL1',
        vendor:debug?gl.getParameter(debug.UNMASKED_VENDOR_WEBGL):gl.getParameter(gl.VENDOR),
        renderer:debug?gl.getParameter(debug.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER)};
    });
    const readCounters=()=>page.evaluate(()=>{
      const meter=(window as Window & {__frameBudget?:{reads:number;ms:number;updates:number}}).__frameBudget;
      if(!meter)throw Error('Missing diagnostic probe');
      return {...meter};
    });
    const diff=(a:Awaited<ReturnType<typeof readCounters>>,b:Awaited<ReturnType<typeof readCounters>>)=>{
      const reads=b.reads-a.reads,updates=b.updates-a.updates,ms=b.ms-a.ms;
      expect(updates).toBeGreaterThan(5);expect(reads).toBeGreaterThan(0);
      return {reads,updates,ms,readsPerUpdate:reads/updates,msPerUpdate:ms/updates};
    };
    expect(await heroPoint(page)).toEqual({x:1528,y:1828});
    const baseZoom=Number(await canvas.getAttribute('data-camera-zoom'));
    expect(baseZoom).toBe(mobile?.82:1);
    const scales=[1,2];
    await expect(canvas).toHaveAttribute('data-native-art-scale','2');
    for(const multiplier of scales){
      if(multiplier!==1){
        await openSystemMenu(page);
        await page.getByTestId('open-visual-settings').click();
        await page.getByTestId('visual-camera-zoom').selectOption(String(multiplier));
        await page.getByTestId('visual-settings-close').click();
        await page.getByRole('button',{name:'Resume',exact:true}).click();
      }
      await expect.poll(async()=>Number(await canvas.getAttribute('data-camera-zoom'))).toBeCloseTo(baseZoom*multiplier,3);
      // Give the camera/atlas lazy work time to settle before the idle sample.
      await page.waitForTimeout(700);
      const before=await heroPoint(page);
      const idleResident=await residency(canvas);
      const beforeIdle=await readCounters();
      await beginSample(page,3000);
      const idle=summarize(await finishSample(page));
      const idleCalls=diff(beforeIdle,await readCounters());
      const target=await campMovementTarget(page,canvas);
      const beforeMoving=await readCounters();
      await beginSample(page,3500);
      // Real exposed canvas input; touch profile uses genuine touchscreen.
      if(mobile)await page.touchscreen.tap(target.x,target.y);
      else await page.mouse.click(target.x,target.y);
      await expect.poll(async()=>{
        const p=await heroPoint(page);return Math.hypot(p.x-before.x,p.y-before.y);
      },{timeout:10000}).toBeGreaterThan(20);
      const moving=summarize(await finishSample(page));
      const movingCalls=diff(beforeMoving,await readCounters());
      const after=await heroPoint(page);
      const afterResident=await residency(canvas);
      expect(afterResident.roster).toBe(629);
      results.push({multiplier,idle,moving,before,after,idleResident,afterResident,idleCalls,movingCalls});
    }
    expect(errors).toEqual([]);
    const report={variant,profile:mobile?'mobile-emulation':'desktop',startupMs,renderer,results,probe:'identical diagnostic-only snapshot and update counters'};
    console.log('WG8_NATIVE_PERF '+JSON.stringify(report));
    await mkdir('native-performance',{recursive:true});
    await writeFile('native-performance/'+variant+'.json',JSON.stringify(report,null,2));
    await canvas.screenshot({path:'native-performance/'+variant+'.png'});
  }finally{await context.close();}
});
