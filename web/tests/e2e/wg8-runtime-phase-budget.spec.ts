// MIT — branch-only phase profiling of the actual public WG8 runtime.
// Scene CPU wall time and rAF scheduling are not hardware GPU/FPS measurements.
import {expect,test,type Page,type Locator} from '@playwright/test';
import {writeFile,mkdir} from 'node:fs/promises';
import {openCharacterCreation,enterWorld,openSystemMenu} from './character-menu';
import {heroPoint,campMovementTarget} from './iso-input';

type PhaseSample={intervals:number[],elapsed:number,phases:Record<string,number[]>};
async function begin(page:Page,duration:number){
  await page.evaluate(duration=>{
    type Sample={intervals:number[],started:number,elapsed:number,done:boolean,phases:Record<string,number[]>};
    type Probe={record:(name:string,ms:number)=>void};
    const global=window as Window & {__runtimeSample?:Sample;__runtimeBudget?:Probe};
    const sample:Sample={intervals:[],started:performance.now(),elapsed:0,done:false,phases:{}};
    global.__runtimeSample=sample;
    global.__runtimeBudget={record(name,ms){
      if(!Number.isFinite(ms)||ms<0)throw Error('Invalid phase '+name);
      const values=sample.phases[name]??=[];
      if(values.length>=10000)throw Error('Unexpected unbounded phase '+name);
      values.push(ms);
    }};
    let last:number|undefined;
    function frame(t:number){
      if(last!==undefined)sample.intervals.push(t-last);
      last=t;
      sample.elapsed=performance.now()-sample.started;
      if(sample.elapsed>=duration){sample.done=true;delete global.__runtimeBudget;return;}
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  },duration);
}
async function finish(page:Page):Promise<PhaseSample>{
  await page.waitForFunction(()=>Boolean((window as Window & {__runtimeSample?:{done:boolean}}).__runtimeSample?.done),undefined,{timeout:15000});
  return page.evaluate(()=>{
    const s=(window as Window & {__runtimeSample?:PhaseSample}).__runtimeSample;
    if(!s)throw Error('Missing phase sample');
    return {intervals:s.intervals,elapsed:s.elapsed,phases:s.phases};
  });
}
function stats(values:number[]){
  const a=[...values].sort((a,b)=>a-b);
  const q=(p:number)=>a[Math.min(a.length-1,Math.floor(p*(a.length-1)))]??0;
  return {count:a.length,totalMs:a.reduce((sum,n)=>sum+n,0),medianMs:q(.5),p95Ms:q(.95),maxMs:a.at(-1)??0};
}
const exclusive=['camera','bridgeTick','snapshot','areaRebuild','cutawayInput','ground','heroSetup','targetsAndCleanup','combat','labels','impacts'] as const;
function summarize(s:PhaseSample){
  expect(s.intervals.length).toBeGreaterThan(5);
  const updates=s.phases.sceneUpdate?.length??0;
  expect(updates).toBeGreaterThan(5);
  const phases=Object.fromEntries(Object.entries(s.phases).map(([name,values])=>{
    const report=stats(values);
    return [name,{...report,msPerUpdate:report.totalMs/updates}];
  }));
  for(const name of exclusive)expect(phases[name]?.count,name).toBe(updates);
  const exclusiveTotal=exclusive.reduce((sum,name)=>sum+phases[name]!.totalMs,0);
  // Nested bridge/atlas timings intentionally excluded from this sum.
  expect(exclusiveTotal).toBeLessThanOrEqual(phases.sceneUpdate!.totalMs+.01);
  return {elapsedMs:s.elapsed,updates,raf:stats(s.intervals),exclusiveTotalMs:exclusiveTotal,phases};
}
async function residency(canvas:Locator){
  return canvas.evaluate(node=>{
    const d=(node as HTMLCanvasElement).dataset;
    return {nativeScale:d.nativeArtScale,zoom:Number(d.cameraZoom),actorAtlases:Number(d.actorAtlasCount),
      enemies:Number(d.enemyResidentCount),groundChunks:d.groundResidentChunks,staticVisibleLayers:Number(d.staticVisibleLayers),
      roster:Number(d.enemyRosterCount)};
  });
}
test('WG8 public baseline phase budget in actual gameplay',async({browser})=>{
  test.setTimeout(180000);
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
    await page.goto('http://127.0.0.1:4173/dark_fantasy_2d_arpg/');
    await page.locator('#menu-language').selectOption('en');
    await page.evaluate(()=>localStorage.setItem('aether-ruin-world-hud-v2',JSON.stringify({loot:'hover',npcNames:false,highlight:false,assistance:true})));
    await openCharacterCreation(page,'Runtime phase budget');
    await page.getByRole('button',{name:/Warrior/}).click();
    await enterWorld(page);
    const game=page.locator('.game-screen'),canvas=page.locator('canvas[data-renderer="isometric-preview"]');
    await expect(canvas).toHaveAttribute('data-area-bounds','8580,5460',{timeout:30000});
    await expect(canvas).toHaveAttribute('data-enemy-roster-count','629');
    await expect(game).toHaveAttribute('data-world-seed','2246822507');
    await expect(canvas).toHaveAttribute('data-hero-hand-art',/^ar-hero-WARRIOR-SWORD-empty-armor-helm-empty-/);
    await expect(canvas).toHaveAttribute('data-native-art-scale','2');
    const renderer=await canvas.evaluate(node=>{
      const c=node as HTMLCanvasElement;
      const gl=c.getContext('webgl2')??c.getContext('webgl');
      if(!gl)return {mode:'non-WebGL',vendor:null,renderer:null};
      const debug=gl.getExtension('WEBGL_debug_renderer_info');
      return {mode:gl instanceof WebGL2RenderingContext?'WebGL2':'WebGL1',
        vendor:debug?gl.getParameter(debug.UNMASKED_VENDOR_WEBGL):gl.getParameter(gl.VENDOR),
        renderer:debug?gl.getParameter(debug.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER)};
    });
    const baseZoom=Number(await canvas.getAttribute('data-camera-zoom'));
    expect(baseZoom).toBe(mobile?.82:1);
    expect(await heroPoint(page)).toEqual({x:1528,y:1828});
    for(const multiplier of [1,2]){
      if(multiplier!==1){
        await openSystemMenu(page);
        await page.getByTestId('open-visual-settings').click();
        await page.getByTestId('visual-camera-zoom').selectOption(String(multiplier));
        await page.getByTestId('visual-settings-close').click();
        await page.getByRole('button',{name:'Resume',exact:true}).click();
      }
      await expect.poll(async()=>Number(await canvas.getAttribute('data-camera-zoom'))).toBeCloseTo(baseZoom*multiplier,3);
      await page.waitForTimeout(700);
      const before=await heroPoint(page),idleResident=await residency(canvas);
      await begin(page,3000);
      const idle=summarize(await finish(page));
      const target=await campMovementTarget(page,canvas);
      await begin(page,3500);
      if(mobile)await page.touchscreen.tap(target.x,target.y);
      else await page.mouse.click(target.x,target.y);
      await expect.poll(async()=>{
        const p=await heroPoint(page);return Math.hypot(p.x-before.x,p.y-before.y);
      },{timeout:10000}).toBeGreaterThan(20);
      const moving=summarize(await finish(page));
      const after=await heroPoint(page),afterResident=await residency(canvas);
      expect(afterResident.roster).toBe(629);
      results.push({multiplier,idle,moving,before,after,idleResident,afterResident});
    }
    expect(errors).toEqual([]);
    const report={profile:mobile?'mobile-emulation':'desktop',reference:'fc9f12713153d79407d934f11c749d4c9d11515a',renderer,results,
      note:'Exclusive CPU wall time in synchronous Scene.update; bridgeAdvance, bridgeEvents, bridgeHud and atlasCreation are nested. Synchronous HUD publication is not asynchronous DOM/GPU cost. rAF is observational software-rendered scheduling, not physical-device FPS.'};
    console.log('WG8_RUNTIME_PHASE_BUDGET '+JSON.stringify(report));
    await mkdir('runtime-phase-budget',{recursive:true});
    await writeFile('runtime-phase-budget/report.json',JSON.stringify(report,null,2));
    await canvas.screenshot({path:'runtime-phase-budget/canvas.png'});
  }finally{await context.close();}
});
