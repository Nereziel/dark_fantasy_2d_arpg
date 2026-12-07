// MIT — actual WG8 browser HUD and observational desktop/touch evidence.
// No direct GameBridge calls, snapshots, teleport, or timing-based FPS gate.
import {expect,test,type Locator,type Page} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {basename,join} from 'node:path';
import {TraceMap,originalPositionFor} from '@jridgewell/trace-mapping';
import {campMovementTarget,heroPoint,isoGroundPoint} from './iso-input';
import {openCharacterCreation,openSystemMenu,returnToMenu} from './character-menu';

const enabled=process.env.VITE_ACT_I_WG8==='1'&&process.env.ACT_I_WG8_CPU_PROFILE==='1';
const seed=Number(process.env.ACT_I_WG8_BROWSER_SEED??2246822507);
const touch=process.env.ACT_I_WG8_BROWSER_PROFILE==='touch';
const viewport=touch?{width:390,height:740}:{width:1280,height:720};
const roots:Record<number,number>={2246822507:629,2226111526:603,2322765007:504};
const selector='canvas[data-renderer="isometric-preview"]';
const position=async(page:Page)=>heroPoint(page);
const gap=(a:{x:number;y:number},b:{x:number;y:number})=>Math.hypot(a.x-b.x,a.y-b.y);
test.use({viewport,hasTouch:touch,deviceScaleFactor:touch?2:1});

async function ready(page:Page){
  const canvas=page.locator(selector),game=page.locator('.game-screen');
  await expect(canvas).toBeVisible();
  await expect(game).toHaveAttribute('data-world-seed',String(seed));
  await expect(game).toHaveAttribute('data-population-mode','finite');
  await expect(canvas).toHaveAttribute('data-area-bounds','8580,5460');
  await expect(canvas).toHaveAttribute('data-ground-chunks','308');
  await expect(canvas).toHaveAttribute('data-enemy-roster-count',String(roots[seed]));
  await expect.poll(async()=>Number(await canvas.getAttribute('data-ground-resident-chunks'))).toBeGreaterThan(0);
  await expect.poll(async()=>Number(await canvas.getAttribute('data-static-layers'))).toBeGreaterThan(0);
  return canvas;
}

// The ordinary character menu's 10s action timeout can expire while the
// synchronous cold region generator is still running on a shared runner.
// Keep a finite launch-specific budget and record the actual duration.
async function enterObservedWorld(page:Page,gesture:'tap'|'click'){
  const started=Date.now();
  await page.getByRole('button',{name:'Enter the world',exact:true})[gesture]({timeout:30000});
  await expect(page.locator('.main-menu')).toBeHidden({timeout:30000});
  const canvas=await ready(page);
  return {canvas,startupMs:Date.now()-started};
}

async function sample(canvas:Locator,duration:number,from?:{x:number;y:number}){
  return canvas.evaluate((node,{duration,from})=>new Promise<{
    elapsedMs:number;frames:number;effectiveFps:number;medianFrameMs:number;p95FrameMs:number;
    maxFrameMs:number;over50ms:number;heapStartBytes:number|null;heapEndBytes:number|null;
    maxDisplacement:number;motionObservationDelayMs:number|null;domNodes:number;rosterButtons:number;
    ranges:Record<string,{min:number;max:number}>
  }>((resolve,reject)=>{
    const game=node.closest('.game-screen');
    if(!game){reject(new Error('Missing game screen'));return;}
    const names=['ground-resident-chunks','ground-chunks','static-visible-layers',
      'static-layers','enemy-resident-count','enemy-roster-count'] as const;
    const ranges:Record<string,{min:number;max:number}>={};
    for(const name of names)ranges[name]={min:Infinity,max:-Infinity};
    const heap=()=> (performance as Performance&{memory?:{usedJSHeapSize:number}}).memory?.usedJSHeapSize??null;
    const at=()=>({x:Number(game.getAttribute('data-player-x')),y:Number(game.getAttribute('data-player-y'))});
    let startTime:number|undefined,last:number|undefined,start=from??at(),maxDisplacement=0,heapStartBytes=heap();
    let firstObservation:number|undefined,motionObservationDelayMs:number|null=null;
    const intervals:number[]=[];
    const frame=(now:number)=>{
      if(!node.isConnected||!game.isConnected){reject(new Error('Scene detached during sample'));return;}
      firstObservation??=now;
      const p=at();
      // Start the moving/settling sample on actual observed displacement
      // from the pre-click position, not when the driver schedules evaluate.
      // A late pointer event can no longer consume the entire sample window.
      if(startTime===undefined){
        if(from&&Math.hypot(p.x-from.x,p.y-from.y)<=.5){
          if(now-firstObservation>10000){reject(new Error('No observed movement within 10s sampling budget'));return;}
          requestAnimationFrame(frame);return;
        }
        startTime=now;start=from??p;heapStartBytes=heap();
        if(from)motionObservationDelayMs=now-firstObservation;
      }
      if(last!==undefined)intervals.push(now-last);last=now;
      maxDisplacement=Math.max(maxDisplacement,Math.hypot(p.x-start.x,p.y-start.y));
      const values=names.map(name=>{
        const attr=node.getAttribute('data-'+name);
        return attr===null?NaN:Number(attr);
      });
      if(values.some(value=>!Number.isSafeInteger(value)||value<0)||
        values[0]!<=0||values[0]!>values[1]!||values[2]!>values[3]!||values[4]!>values[5]!){
        reject(new Error('Invalid regional residency counters: '+JSON.stringify(values)));return;
      }
      names.forEach((name,i)=>{
        const range=ranges[name]!,value=values[i]!;
        range.min=Math.min(range.min,value);range.max=Math.max(range.max,value);
      });
      const elapsedMs=now-startTime;
      if(elapsedMs<duration||!intervals.length){requestAnimationFrame(frame);return;}
      const sorted=[...intervals].sort((a,b)=>a-b),q=(f:number)=>sorted[Math.ceil(f*sorted.length)-1]!;
      resolve({elapsedMs,frames:intervals.length,effectiveFps:intervals.length*1000/elapsedMs,
        medianFrameMs:q(.5),p95FrameMs:q(.95),maxFrameMs:sorted.at(-1)!,
        over50ms:intervals.filter(ms=>ms>50).length,heapStartBytes,heapEndBytes:heap(),
        maxDisplacement,motionObservationDelayMs,domNodes:document.querySelectorAll('*').length,
        rosterButtons:game.querySelectorAll('.enemy-roster [data-enemy-id]').length,ranges});
    };
    requestAnimationFrame(frame);
  }),{duration,from});
}
type Sample=Awaited<ReturnType<typeof sample>>;
function verify(s:Sample){
  expect(s.frames).toBeGreaterThan(0);
  expect(Number.isFinite(s.effectiveFps)).toBe(true);
  expect(s.ranges['ground-chunks']).toEqual({min:308,max:308});
  expect(s.ranges['enemy-roster-count']).toEqual({min:roots[seed],max:roots[seed]});
  expect(s.ranges['ground-resident-chunks']!.max).toBeLessThan(308);
  expect(s.ranges['enemy-resident-count']!.max).toBeLessThan(roots[seed]!);
  expect(s.ranges['static-layers']!.min).toBe(s.ranges['static-layers']!.max);
}

test('WG8 exact production browser CPU profile (diagnostic only)',async({page,browser},testInfo)=>{
  test.skip(!enabled,'Requires explicit actual WG8 browser observation');
  test.setTimeout(180000);
  expect(roots[seed]).toBeDefined();
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(root=>{
    const random=crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues=(buffer=>{
      if(buffer instanceof Uint32Array&&buffer.length===1){buffer[0]=root;return buffer;}
      return random(buffer);
    }) as typeof crypto.getRandomValues;
  },seed);
  await page.goto('./');
  await page.locator('#menu-language').selectOption('en');
  await openCharacterCreation(page,'Regional HUD hero');
  // Existing helper enables assistance for older suites. Explicitly restore
  // the actual default preference; later turn assistance on in real settings.
  await page.evaluate(()=>localStorage.removeItem('aether-ruin-world-hud-v2'));
  await page.getByRole('button',{name:/Paladin/}).click();
  const gesture=touch?'tap':'click';
  // V8 sampling of the renderer main thread only. Maps come from an
  // otherwise normal production bundle, served locally in this test.
  // Never interpret sample time as GPU time or a physical-device benchmark.
  const cdp=await page.context().newCDPSession(page);
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval',{interval:1000});
  const maps=new Map<string,TraceMap|null>();
  async function stopProfile(stage:string){
    const {profile}=await cdp.send('Profiler.stop');
    await testInfo.attach('wg8-'+stage+'.cpuprofile',{body:JSON.stringify(profile),contentType:'application/json'});
    const nodes=new Map(profile.nodes.map(node=>[node.id,node]));
    const counts=new Map<number,number>();
    for(let i=0;i<(profile.samples??[]).length;i++){
      const id=profile.samples![i]!,delta=profile.timeDeltas?.[i]??0;
      counts.set(id,(counts.get(id)??0)+delta);
    }
    const functions=new Map<string,number>(),sources=new Map<string,number>();
    for(const [id,us] of counts){
      const frame=nodes.get(id)?.callFrame;
      if(!frame)continue;
      let source=frame.url||'(native)',line=frame.lineNumber+1;
      let name=frame.functionName||'(anonymous)';
      if(frame.url.includes('/assets/')&&frame.url.endsWith('.js')&&line>0){
        const file=basename(new URL(frame.url).pathname);
        if(!maps.has(file)){
          try{maps.set(file,new TraceMap(JSON.parse(await readFile(join('dist','assets',file+'.map'),'utf8'))));}
          catch{maps.set(file,null);}
        }
        const map=maps.get(file);
        if(map){
          const original=originalPositionFor(map,{line,column:Math.max(0,frame.columnNumber)});
          if(original.source){source=original.source;line=original.line??line;name=original.name??name;}
        }
      }
      const key=source+':'+line+' '+name;
      functions.set(key,(functions.get(key)??0)+us);
      sources.set(source,(sources.get(source)??0)+us);
    }
    const totalUs=[...counts.values()].reduce((a,b)=>a+b,0);
    const top=(values:Map<string,number>,limit:number)=>[...values].sort((a,b)=>b[1]-a[1]).slice(0,limit)
      .map(([source,us])=>({source,ms:Math.round(us/1000),percent:Math.round(1000*us/Math.max(1,totalUs))/10}));
    console.log('WG8_CPU_PROFILE '+JSON.stringify({seed,touch,stage,totalMs:Math.round(totalUs/1000),
      elapsedMs:(profile.endTime-profile.startTime)/1000,samples:profile.samples?.length??0,
      sources:top(sources,20),functions:top(functions,30)}));
  }
  await cdp.send('Profiler.start');
  const {canvas,startupMs}=await enterObservedWorld(page,gesture);
  await stopProfile('startup');
  const game=page.locator('.game-screen'),camp=await position(page);
  const session=await game.getAttribute('data-world-session');
  expect(session).toBeTruthy();
  await expect(page.locator('.zone-name')).toHaveText('Emberwatch Camp');
  await expect(page.locator('.camp-services,.enemy-roster')).toHaveCount(0);
  await sample(canvas,500);
  await cdp.send('Profiler.start');
  const minimal=await sample(canvas,4000);verify(minimal);
  await stopProfile('minimal');
  expect(minimal.rosterButtons).toBe(0);
  console.log('WG8_BROWSER_SAMPLE '+JSON.stringify({seed,touch,stage:'minimal',startupMs,...minimal}));

  await openSystemMenu(page,gesture);
  await page.getByTestId('open-visual-settings')[gesture]();
  await page.getByTestId('world-hud-assistance').selectOption('on');
  await page.getByTestId('visual-settings-close')[gesture]();
  await page.getByRole('button',{name:'Resume'})[gesture]();
  await expect(page.locator('.zone-name')).toHaveText('Emberwatch Camp');
  await expect(page.locator('.camp-services button')).toHaveCount(5);
  await expect(page.locator('.enemy-roster')).toBeVisible();
  await sample(canvas,500);
  await cdp.send('Profiler.start');
  const assisted=await sample(canvas,4000);verify(assisted);
  await stopProfile('assisted');
  expect(assisted.rosterButtons).toBe(roots[seed]);
  console.log('WG8_BROWSER_SAMPLE '+JSON.stringify({seed,touch,stage:'assisted',...assisted}));

  const target=await campMovementTarget(page,canvas),before=await position(page);
  await cdp.send('Profiler.start');
  const movingPromise=sample(canvas,2500,before);
  if(touch)await page.touchscreen.tap(target.x,target.y);
  else await page.mouse.click(target.x,target.y);
  const moving=await movingPromise;verify(moving);
  await stopProfile('moving');
  await cdp.send('Profiler.disable');
  await cdp.detach();
  await expect.poll(async()=>gap(before,await position(page)),{timeout:10000}).toBeGreaterThan(20);
  expect(moving.maxDisplacement).toBeGreaterThan(0);
  console.log('WG8_BROWSER_SAMPLE '+JSON.stringify({seed,touch,stage:'moving',...moving}));

  if(seed===2246822507&&!touch){
    // Known exposed starter approach is also covered by the existing launch
    // scenario. No hidden target or position injection; middle-click move.
    const outside=await isoGroundPoint(canvas,{x:1620,y:1510});
    await page.mouse.click(outside.x,outside.y,{button:'middle'});
    await expect.poll(async()=>gap(camp,await position(page)),{timeout:15000}).toBeGreaterThan(205);
    await expect(page.locator('.zone-name')).toHaveText('Ravaged Frontier');
    await expect(page.locator('.camp-services')).toHaveCount(0);
    const home=await isoGroundPoint(canvas,camp);
    await page.mouse.click(home.x,home.y,{button:'middle'});
    await expect.poll(async()=>gap(camp,await position(page)),{timeout:15000}).toBeLessThan(120);
    await expect(page.locator('.zone-name')).toHaveText('Emberwatch Camp');
    await expect(page.locator('.camp-services button')).toHaveCount(5);
  }

  await page.setViewportSize({width:viewport.height,height:viewport.width});
  await sample(canvas,500);
  const resized=await sample(canvas,2000);verify(resized);
  console.log('WG8_BROWSER_SAMPLE '+JSON.stringify({seed,touch,stage:'resized',...resized}));
  await expect(page.getByTestId('death-overlay')).toHaveCount(0);
  await returnToMenu(page,gesture);
  await expect(page.locator('canvas')).toHaveCount(0);
  await page.setViewportSize(viewport);
  await openCharacterCreation(page,'Regional restart hero');
  const {canvas:restarted,startupMs:restartStartupMs}=await enterObservedWorld(page,gesture);
  await expect(game).not.toHaveAttribute('data-world-session',session!);
  await expect(page.locator('.zone-name')).toHaveText('Emberwatch Camp');
  await expect(page.locator('.camp-services button')).toHaveCount(5);
  const restart=await sample(restarted,1500);verify(restart);
  expect(errors).toEqual([]);
  const report={seed,touch,viewport,browser:browser.version(),commit:process.env.GITHUB_SHA??null,
    startupMs,restartStartupMs,camp,session,minimal,assisted,moving,resized,restart,
    caveat:'Headless rAF cadence, not GPU draw FPS. Optional JS heap is not GPU memory. Touch emulation is not a physical device.'};
  console.log('WG8_BROWSER_OBSERVATION '+JSON.stringify(report));
  await testInfo.attach('wg8-browser-observation',{body:JSON.stringify(report,null,2),contentType:'application/json'});
});
