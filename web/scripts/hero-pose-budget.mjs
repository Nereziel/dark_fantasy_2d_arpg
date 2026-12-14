// MIT — pinned reference vs actual native Canvas output; branch-only diagnostics.
import {chromium,expect} from '@playwright/test';
import {mkdir,writeFile} from 'node:fs/promises';
const out='hero-pose-evidence';
await mkdir(out,{recursive:true});
const browser=await chromium.launch();
const url='http://127.0.0.1:4174';
const bench=[];
try{
  // Every trial gets a fresh page/module cache. Alternate paired order.
  for(let trial=0;trial<6;trial++){
    const page=await browser.newPage();
    await page.goto(url+'/hero-pose-budget.html');
    const result=await page.evaluate(async reverse=>{
      const reference=await import('/src/game/phaser/heroPoseReferenceAtlas.ts');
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
        return {first,remaining,total:first+remaining};
      };
      const result={};
      for(const name of reverse?['candidate','reference']:['reference','candidate'])result[name]=measure(name==='reference'?reference:candidate);
      return result;
    },!!(trial%2));
    bench.push(result);
    await page.close();
  }
  console.log('WG8_HERO_POSE_BENCH '+JSON.stringify(bench));
  const page=await browser.newPage();
  await page.goto(url+'/hero-pose-budget.html');
  const matrix=await page.evaluate(async()=>{
    const reference=await import('/src/game/phaser/heroPoseReferenceAtlas.ts');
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
    return {atlases,pixels};
  });
  await page.close();
  if(matrix.atlases!==1080||matrix.pixels!==1080*384*1120)throw Error('Incomplete raster comparison '+JSON.stringify(matrix));
  console.log('WG8_HERO_POSE_EQUAL '+JSON.stringify(matrix));
  await writeFile(out+'/raster-and-benchmark.json',JSON.stringify({matrix,bench},null,2));

  // Measure actual hero atlas bakes in an otherwise identical instrumented
  // IsometricScene copy, using menu, equipment drag/drop and movement.
  const live=[];
  for(const reference of [true,false]){
    const context=await browser.newContext({viewport:{width:1280,height:800}});
    const page=await context.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(reference=>{
      globalThis.__heroPoseProbe={reference,samples:[]};
      const random=crypto.getRandomValues.bind(crypto);
      crypto.getRandomValues=buffer=>{
        if(buffer instanceof Uint32Array&&buffer.length===1){buffer[0]=2246822507;return buffer;}
        return random(buffer);
      };
    },reference);
    await page.goto(url+'/');
    await page.locator('#menu-language').selectOption('en');
    await page.evaluate(()=>localStorage.setItem('aether-ruin-world-hud-v2',JSON.stringify({loot:'off',npcNames:false,highlight:false,assistance:true})));
    await page.getByTestId('new-character').click();
    await page.getByTestId('character-name').fill('Pose budget');
    await page.getByRole('button',{name:/Paladin/}).click();
    await page.getByRole('button',{name:'Enter the world',exact:true}).click({timeout:30000});
    const game=page.locator('.game-screen'),canvas=page.locator('canvas[data-renderer="isometric-preview"]');
    await expect(canvas).toHaveAttribute('data-native-art-scale','2',{timeout:30000});
    await expect(game).toHaveAttribute('data-world-seed','2246822507');
    const starter=/^ar-hero-PALADIN-MACE-SHIELD-(s|se|e|ne|n)$/;
    const open=async()=>{await page.getByRole('button',{name:'Inventory (I)',exact:true}).click();const modal=page.getByRole('dialog',{name:'Inventory & Equipment'});await expect(modal).toBeVisible();return modal;};
    const close=modal=>modal.getByRole('button',{name:'Close',exact:true}).click();
    await expect(canvas).toHaveAttribute('data-hero-hand-art',starter);
    const start=await canvas.getAttribute('data-hero-hand-art');
    const a=await open();
    await expect(a.locator('[data-equipment-slot="MAIN_HAND"]')).toHaveAttribute('data-item-id','starter-paladin-main_hand');
    await a.locator('[data-equipment-slot="MAIN_HAND"]').dragTo(a.locator('[data-bag-index="20"]'));
    await expect(a.locator('[data-bag-index="20"]')).toHaveAttribute('data-item-id','starter-paladin-main_hand');
    await close(a);
    await expect(canvas).toHaveAttribute('data-hero-hand-art',/^ar-hero-PALADIN-empty-SHIELD-(s|se|e|ne|n)$/);
    const b=await open();
    await b.locator('[data-bag-index="20"]').dragTo(b.locator('[data-equipment-slot="MAIN_HAND"]'));
    await expect(b.locator('[data-equipment-slot="MAIN_HAND"]')).toHaveAttribute('data-item-id','starter-paladin-main_hand');
    await close(b);
    await expect(canvas).toHaveAttribute('data-hero-hand-art',starter);
    await page.getByRole('button',{name:'Speak to the warden'}).click();
    const quest=page.getByRole('dialog',{name:'Warden Vesna'});
    await quest.getByRole('button',{name:'Accept quest'}).click();
    await quest.getByRole('button',{name:'Leave'}).click();
    const move=await canvas.evaluate((e,p)=>{
      const b=e.getBoundingClientRect(),[ox,oy]=e.dataset.projectionOrigin.split(',').map(Number),[sx,sy]=e.dataset.cameraViewOrigin.split(',').map(Number),z=Number(e.dataset.cameraZoom);
      const x=b.left+(ox+p.x-p.y-sx)*z*b.width/e.width;
      const y=b.top+(oy+(p.x+p.y)/2-sy)*z*b.height/e.height;
      if(document.elementFromPoint(x,y)!==e)throw Error('Approach not exposed');
      return {x,y};
    },{x:1620,y:1510});
    await page.mouse.click(move.x,move.y,{button:'middle'});
    await expect.poll(async()=>Number(await game.getAttribute('data-player-y')),{timeout:15000}).toBeLessThan(1700);
    const end=await canvas.getAttribute('data-hero-hand-art');
    const samples=await page.evaluate(()=>globalThis.__heroPoseProbe.samples);
    if(samples.length<4||new Set(samples.map(x=>x.view)).size<2||!samples.some(x=>x.key.includes('-empty-SHIELD-')))throw Error('Missing real equip/turn bakes '+JSON.stringify(samples));
    if(samples.some(x=>!Number.isFinite(x.ms)||x.ms<0))throw Error('Invalid timings');
    if(errors.length)throw Error(errors.join('\n'));
    live.push({reference,start,end,samples});
    await context.close();
  }
  console.log('WG8_HERO_POSE_LIVE '+JSON.stringify(live));
  await writeFile(out+'/live.json',JSON.stringify(live,null,2));
}finally{await browser.close();}
