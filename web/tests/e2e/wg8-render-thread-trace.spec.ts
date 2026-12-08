// MIT — actual WG8 browser HUD and observational desktop/touch evidence.
// No direct GameBridge calls, snapshots, teleport, or timing-based FPS gate.
import {expect,test,type Locator,type Page} from '@playwright/test';
import {campMovementTarget,heroPoint,isoGroundPoint} from './iso-input';
import {openCharacterCreation,openSystemMenu,returnToMenu} from './character-menu';

const enabled=process.env.VITE_ACT_I_WG8==='1'&&process.env.ACT_I_WG8_THREAD_TRACE==='1';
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

test('WG8 production browser thread trace (diagnostic only)',async({page,browser},testInfo)=>{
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
  const cdp=await browser.newBrowserCDPSession();
  try{
    const info=await cdp.send('SystemInfo.getInfo');
    const gpu={devices:info.gpu.devices,auxAttributes:info.gpu.auxAttributes,featureStatus:info.gpu.featureStatus};
    console.log('WG8_GPU_INFO '+JSON.stringify(gpu));
    await testInfo.attach('chromium-gpu-info',{body:JSON.stringify(gpu,null,2),contentType:'application/json'});
  }catch(error){console.log('WG8_GPU_INFO_UNAVAILABLE '+String(error));}
  // Trace browser threads instead of treating V8's native bucket as GPU work.
  // Complete event durations are inclusive; union intervals per thread to
  // avoid counting nested spans twice. Neither represents GPU hardware time.
  type Event={ph?:string;name?:string;pid?:number;tid?:number;ts?:number;dur?:number;args?:{name?:string}};
  const union=(intervals:[number,number][])=>{
    let total=0,end=-Infinity;
    for(const [a,b] of intervals.sort((x,y)=>x[0]-y[0])){
      total+=Math.max(0,b-Math.max(a,end));end=Math.max(end,b);
    }
    return total;
  };
  async function beginTrace(){
    await cdp.send('Tracing.start',{categories:'toplevel,devtools.timeline,disabled-by-default-devtools.timeline.frame,cc,viz,gpu',transferMode:'ReturnAsStream'});
  }
  async function endTrace(stage:string){
    const done=new Promise<{stream?:string;dataLossOccurred?:boolean}>(resolve=>cdp.once('Tracing.tracingComplete',resolve));
    await cdp.send('Tracing.end');
    const result=await done;
    if(!result.stream)throw new Error('Missing Chromium trace stream');
    const chunks:Buffer[]=[];
    try{
      for(;;){
        const part=await cdp.send('IO.read',{handle:result.stream,size:1048576});
        chunks.push(Buffer.from(part.data,part.base64Encoded?'base64':'utf8'));
        if(part.eof)break;
      }
    }finally{await cdp.send('IO.close',{handle:result.stream});}
    const raw=Buffer.concat(chunks);
    await testInfo.attach('wg8-'+stage+'-trace.json',{body:raw,contentType:'application/json'});
    const parsed=JSON.parse(raw.toString('utf8')) as {traceEvents:Event[]};
    expect(Array.isArray(parsed.traceEvents)).toBe(true);
    expect(parsed.traceEvents.length).toBeGreaterThan(0);
    const processNames=new Map<number,string>(),threadNames=new Map<string,string>();
    for(const e of parsed.traceEvents){
      if(e.ph!=='M'||!e.args?.name||e.pid===undefined)continue;
      if(e.name==='process_name')processNames.set(e.pid,e.args.name);
      if(e.name==='thread_name')threadNames.set(e.pid+':'+e.tid,e.args.name);
    }
    const threads=new Map<string,{pid:number;tid:number;spans:[number,number][];names:Map<string,number>;complete:number}>();
    let incomplete=0;
    for(const e of parsed.traceEvents){
      if(e.ph==='B'||e.ph==='E'){incomplete++;continue;}
      if(e.ph!=='X'||e.pid===undefined||e.tid===undefined||e.ts===undefined||e.dur===undefined||
        !Number.isFinite(e.ts)||!Number.isFinite(e.dur)||e.dur<=0)continue;
      const key=e.pid+':'+e.tid;
      let t=threads.get(key);
      if(!t){t={pid:e.pid,tid:e.tid,spans:[],names:new Map(),complete:0};threads.set(key,t);}
      t.spans.push([e.ts,e.ts+e.dur]);t.complete++;
      const name=e.name??'(unnamed)';t.names.set(name,(t.names.get(name)??0)+e.dur);
    }
    const report={seed,touch,stage,eventCount:parsed.traceEvents.length,dataLoss:result.dataLossOccurred??null,
      rawBytes:raw.length,unpairedBeginEndEvents:incomplete,
      threads:[...threads.entries()].map(([key,t])=>({pid:t.pid,tid:t.tid,
        process:processNames.get(t.pid)??'(unknown)',thread:threadNames.get(key)??'(unknown)',
        complete:t.complete,unionMs:Math.round(union(t.spans)/1000),
        inclusiveTop:[...t.names].sort((a,b)=>b[1]-a[1]).slice(0,8).map(([name,us])=>({name,ms:Math.round(us/1000)}))
      })).sort((a,b)=>b.unionMs-a.unionMs).slice(0,20),
      caveat:'Complete trace spans only; nested inclusive event totals overlap. Union is per thread and is not GPU hardware or CPU utilization time. Begin/end pairs are not summed. Tracing adds overhead.'};
    console.log('WG8_THREAD_TRACE '+JSON.stringify(report));
    await testInfo.attach('wg8-'+stage+'-summary.json',{body:JSON.stringify(report,null,2),contentType:'application/json'});
  }
  const {canvas,startupMs}=await enterObservedWorld(page,gesture);
  const game=page.locator('.game-screen'),camp=await position(page);
  const session=await game.getAttribute('data-world-session');
  expect(session).toBeTruthy();
  await expect(page.locator('.zone-name')).toHaveText('Emberwatch Camp');
  await expect(page.locator('.camp-services,.enemy-roster')).toHaveCount(0);
  await sample(canvas,500);
  await beginTrace();
  const minimal=await sample(canvas,3000);verify(minimal);
  await endTrace('minimal');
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
  await beginTrace();
  const assisted=await sample(canvas,3000);verify(assisted);
  await endTrace('assisted');
  expect(assisted.rosterButtons).toBe(roots[seed]);
  console.log('WG8_BROWSER_SAMPLE '+JSON.stringify({seed,touch,stage:'assisted',...assisted}));

  const target=await campMovementTarget(page,canvas),before=await position(page);
  await beginTrace();
  const movingPromise=sample(canvas,2500,before);
  if(touch)await page.touchscreen.tap(target.x,target.y);
  else await page.mouse.click(target.x,target.y);
  const moving=await movingPromise;verify(moving);
  await endTrace('moving');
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
