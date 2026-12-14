// MIT — paired real-browser label state and CPU budget; diagnostic branch only.
import {expect,test,type Page,type Locator} from '@playwright/test';
import {writeFile,mkdir} from 'node:fs/promises';
import {openCharacterCreation,enterWorld,openSystemMenu} from './character-menu';
import {heroPoint,campMovementTarget} from './iso-input';

type Entry={id:string;text:string;x:number;y:number;visible:boolean;color:string;fontSize:string;depth:number};
type LabelSnapshot={labels:Entry[];markers:string;names:string;focus:string;loot:string};
type Sample={ms:number;refreshed:boolean};
type Probe={capture?:boolean;snapshot?:LabelSnapshot;samples?:Sample[]};
type Raf={intervals:number[],elapsed:number,done:boolean};
type DiagnosticWindow=Window & {__worldLabelBudget?:Probe;__worldLabelRaf?:Raf};

async function capture(page:Page){
  await page.evaluate(()=>{(window as DiagnosticWindow).__worldLabelBudget={capture:true};});
  await page.waitForFunction(()=>!!(window as DiagnosticWindow).__worldLabelBudget?.snapshot,undefined,{timeout:10000});
  return page.evaluate(()=>{
    const global=window as DiagnosticWindow;
    const snapshot=global.__worldLabelBudget!.snapshot!;
    delete global.__worldLabelBudget;
    return snapshot;
  });
}
async function begin(page:Page,duration:number){
  await page.evaluate(duration=>{
    const global=window as DiagnosticWindow;
    global.__worldLabelBudget={samples:[]};
    const raf:Raf={intervals:[],elapsed:0,done:false};
    global.__worldLabelRaf=raf;
    const start=performance.now();let last:number|undefined;
    function frame(t:number){
      if(last!==undefined)raf.intervals.push(t-last);
      last=t;raf.elapsed=performance.now()-start;
      if(raf.elapsed>=duration){raf.done=true;return;}
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  },duration);
}
function stats(values:number[]){
  const a=[...values].sort((a,b)=>a-b);
  const sum=a.reduce((n,x)=>n+x,0);
  return {count:a.length,meanMs:sum/a.length,medianMs:a[Math.floor((a.length-1)/2)],p95Ms:a[Math.floor(.95*(a.length-1))],maxMs:a.at(-1)};
}
async function finish(page:Page){
  await page.waitForFunction(()=>!!(window as DiagnosticWindow).__worldLabelRaf?.done,undefined,{timeout:15000});
  const result=await page.evaluate(()=>{
    const global=window as DiagnosticWindow;
    const samples=global.__worldLabelBudget?.samples??[],raf=global.__worldLabelRaf!;
    delete global.__worldLabelBudget;delete global.__worldLabelRaf;
    return {samples,raf};
  });
  const updates=result.samples.map(s=>s.ms),refreshes=result.samples.filter(s=>s.refreshed).map(s=>s.ms);
  expect(updates.length).toBeGreaterThan(5);expect(refreshes.length).toBeGreaterThan(3);
  expect(result.raf.intervals.length).toBeGreaterThan(5);
  expect(updates.every(n=>Number.isFinite(n)&&n>=0)).toBe(true);
  return {updates:stats(updates),refreshes:stats(refreshes),raf:stats(result.raf.intervals),elapsedMs:result.raf.elapsed};
}
async function enter(page:Page,npcNames:boolean){
  await page.addInitScript(()=>{
    const random=crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues=(buffer=>{
      if(buffer instanceof Uint32Array&&buffer.length===1){buffer[0]=2246822507;return buffer;}
      return random(buffer);
    }) as typeof crypto.getRandomValues;
  });
  await page.goto('http://127.0.0.1:4173/dark_fantasy_2d_arpg/');
  await page.locator('#menu-language').selectOption('en');
  await page.evaluate(npcNames=>localStorage.setItem('aether-ruin-world-hud-v2',JSON.stringify({loot:'hover',npcNames,highlight:true,assistance:true})),npcNames);
  await openCharacterCreation(page,'Label phase budget');
  await page.getByRole('button',{name:/Warrior/}).click();
  await enterWorld(page);
  const game=page.locator('.game-screen'),canvas=page.locator('canvas[data-renderer="isometric-preview"]');
  await expect(canvas).toHaveAttribute('data-area-bounds','8580,5460',{timeout:30000});
  await expect(canvas).toHaveAttribute('data-enemy-roster-count','629');
  await expect(game).toHaveAttribute('data-world-seed','2246822507');
  await expect(canvas).toHaveAttribute('data-native-art-scale','2');
  await expect.poll(()=>heroPoint(page)).toEqual({x:1528,y:1828});
  return canvas;
}
test('WG8 paired label state and update budget',async({browser})=>{
  test.setTimeout(240000);
  const mobile=process.env.WG8_ART_PROFILE==='mobile',variant=process.env.WG8_ART_VARIANT;
  expect(['reference','candidate']).toContain(variant);
  const parity:Record<string,LabelSnapshot>={},results:unknown[]=[];
  for(const npcNames of [false,true]){
    const context=await browser.newContext(mobile?{
      viewport:{width:430,height:760},deviceScaleFactor:1,isMobile:true,hasTouch:true
    }:{viewport:{width:1280,height:800},deviceScaleFactor:1});
    const page=await context.newPage(),errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
    try{
      const canvas=await enter(page,npcNames);
      const zoom=Number(await canvas.getAttribute('data-camera-zoom'));
      expect(zoom).toBe(mobile?.82:1);
      await page.waitForTimeout(700);
      const initial=await capture(page);
      expect(initial.labels.every(l=>l.visible&&Number.isFinite(l.x)&&Number.isFinite(l.y))).toBe(true);
      expect(initial.focus).toBe('');
      expect(initial.labels.filter(l=>l.id.startsWith('npc/')).length).toBeGreaterThan(0);
      if(npcNames)expect(JSON.parse(initial.names).length).toBeGreaterThan(0);
      parity[npcNames?'names':'markers']=initial;
      if(!npcNames){
        for(const multiplier of [1,2]){
          if(multiplier!==1){
            await openSystemMenu(page);
            await page.getByTestId('open-visual-settings').click();
            await page.getByTestId('visual-camera-zoom').selectOption(String(multiplier));
            await page.getByTestId('visual-settings-close').click();
            await page.getByRole('button',{name:'Resume',exact:true}).click();
          }
          await expect.poll(async()=>Number(await canvas.getAttribute('data-camera-zoom'))).toBeCloseTo(zoom*multiplier,3);
          await page.waitForTimeout(700);
          const before=await heroPoint(page);
          await begin(page,3000);const idle=await finish(page);
          const target=await campMovementTarget(page,canvas);
          await begin(page,3500);
          if(mobile)await page.touchscreen.tap(target.x,target.y);
          else await page.mouse.click(target.x,target.y);
          await expect.poll(async()=>{const p=await heroPoint(page);return Math.hypot(p.x-before.x,p.y-before.y);},{timeout:10000}).toBeGreaterThan(20);
          const moving=await finish(page);
          expect(await canvas.getAttribute('data-enemy-roster-count')).toBe('629');
          results.push({multiplier,idle,moving,before,after:await heroPoint(page)});
        }
      }
      expect(errors).toEqual([]);
      await mkdir('world-label-budget',{recursive:true});
      await canvas.screenshot({path:'world-label-budget/'+variant+'-'+(npcNames?'names':'markers')+'.png'});
    }finally{await context.close();}
  }
  const report={variant,profile:mobile?'mobile-emulation':'desktop',parity,results,
    note:'Identical diagnostic-only label timing and state probe; CPU wall times and software-rendered rAF scheduling are not hardware FPS.'};
  console.log('WG8_WORLD_LABEL_BUDGET '+JSON.stringify(report));
  await writeFile('world-label-budget/'+variant+'.json',JSON.stringify(report,null,2));
});
