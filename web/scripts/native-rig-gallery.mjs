// MIT — actual Canvas2D before/after raster; never generated concept art.
import {chromium,expect} from '@playwright/test';
import {mkdir,writeFile} from 'node:fs/promises';
const output='modular-rig-evidence';
await mkdir(output,{recursive:true});
const browser=await chromium.launch();
const context=await browser.newContext({viewport:{width:1280,height:800}});
const page=await context.newPage();
const errors=[];page.on('pageerror',error=>errors.push(error.message));
try{
  await page.goto('http://127.0.0.1:4174/native-rig-gallery.html');
  const result=await page.evaluate(async()=>{
    const old=await import('/src/game/phaser/v6aReferenceAtlas.ts');
    const art=await import('/src/game/phaser/pixelSpriteAtlas.ts');
    const {ENEMY_RIG_RECIPES,enemyRigRecipe}=await import('/src/game/phaser/actorRigRecipes.ts');
    const actors=Object.keys(ENEMY_RIG_RECIPES);
    const views=['s','se','e','ne','n'];
    const W=96,H=112;
    const canvas=(w,h)=>{const c=document.createElement('canvas');c.width=w;c.height=h;return c;};
    const atlases=new Map();
    function frame(id,view,pose='idle',index=0,variant=0,version='V6a2'){
      const key=[id,view,variant,version].join('/');
      let atlas=atlases.get(key);
      if(!atlas){
        atlas=(version==='V6a'?old:art).renderPixelAtlas(id,view,undefined,undefined,2,variant);
        atlases.set(key,atlas);
      }
      const c=canvas(W,H),ctx=c.getContext('2d');ctx.imageSmoothingEnabled=false;
      const row=art.PIXEL_ANIMATIONS.indexOf(pose);
      ctx.drawImage(atlas,W*index,H*row,W,H,0,0,W,H);
      return c;
    }
    function stats(c){
      const ctx=c.getContext('2d'),d=ctx.getImageData(0,0,W,H).data;
      let occupied=0,mixedAlpha=0,mixedOpaque=0;
      for(let i=3;i<d.length;i+=4)if(d[i])occupied++;
      for(let y=0;y<H;y+=2)for(let x=0;x<W;x+=2){
        const ids=[(y*W+x)*4,(y*W+x+1)*4,((y+1)*W+x)*4,((y+1)*W+x+1)*4];
        if(ids.some(i=>d[i+3])&&!ids.every(i=>d[i+3]))mixedAlpha++;
        if(ids.every(i=>d[i+3]===255)&&ids.some(i=>d[i]!==d[ids[0]]||d[i+1]!==d[ids[0]+1]||d[i+2]!==d[ids[0]+2]))mixedOpaque++;
      }
      return {occupied,mixedAlpha,mixedOpaque};
    }
    function sheet(title,subtitle,rows,columns=3,zoom=2){
      const count=Math.max(...rows.map(r=>r.frames.length)),dw=W*zoom,dh=H*zoom;
      const cw=count*(dw+6)+18,ch=dh+63,c=canvas(cw*columns+28,ch*Math.ceil(rows.length/columns)+80),ctx=c.getContext('2d');
      ctx.imageSmoothingEnabled=false;ctx.fillStyle='#111720';ctx.fillRect(0,0,c.width,c.height);
      ctx.fillStyle='#e7d8bd';ctx.font='bold 22px Arial';ctx.fillText(title,14,27);
      ctx.fillStyle='#a5adb6';ctx.font='14px Arial';ctx.fillText(subtitle,14,50);
      rows.forEach((row,i)=>{
        const x=14+i%columns*cw,y=66+Math.floor(i/columns)*ch;
        ctx.fillStyle='#e7d8bd';ctx.font='bold 15px Arial';ctx.fillText(row.label,x+5,y+15);
        row.frames.forEach(({image,label},j)=>{
          const left=x+5+j*(dw+6);ctx.fillStyle='#1b252c';ctx.fillRect(left,y+23,dw,dh);
          ctx.drawImage(image,left,y+23,dw,dh);ctx.font='12px Arial';ctx.fillStyle='#a5adb6';ctx.fillText(label,left+4,y+dh+42);
        });
      });
      return c.toDataURL('image/png').split(',')[1];
    }
    const rows=actors.map(id=>({label:id,frames:[
      {label:'V6a before',image:frame(id,'s','idle',0,0,'V6a')},
      {label:'V6a2 refined',image:frame(id,'s')}
    ]}));
    const statsRows=actors.map(id=>({id,old:stats(frame(id,'s','idle',0,0,'V6a')),native:stats(frame(id,'s'))}));
    const images={};
    images.enemies=sheet('Aether & Ruin — enemy anatomy','Same source resolution. Left: initial rig; right: refined anatomical rig.',rows,3,2);
    images.directions=sheet('Native views','Each family uses shared projected joints; west views are mirrored.',
      ['banditFighter','skeleton','wolf','spider','corruptedBoar','wraith'].map(id=>({label:id,frames:views.map(v=>({label:v,image:frame(id,v)}))})),1,2);
    images.weapons=sheet('Bandit fighter — independently posed weapons and shield','Before/after: original V6a and refined V6a2 in the same 96x112 cells.',
      [0,1,2].flatMap(variant=>['V6a','V6a2'].map(version=>({label:enemyRigRecipe('banditFighter',variant).main+' + SHIELD / '+version,
        frames:[{label:'idle',image:frame('banditFighter','s','idle',0,variant,version)},...Array.from({length:4},(_,i)=>({label:'attack '+i,image:frame('banditFighter','s','attack',i,variant,version)}))]}))),1,2);
    images.archery=sheet('Archery and shield profile','Both hands share the same bow-string transform; arrow leaves after draw. Actual raster.',
      ['s','se','e'].flatMap(view=>['V6a','V6a2'].map(version=>({label:'banditArcher / '+view+' / '+version,
        frames:[{label:'idle',image:frame('banditArcher',view,'idle',0,0,version)},...Array.from({length:4},(_,i)=>({label:'attack '+i,image:frame('banditArcher',view,'attack',i,0,version)}))]}))),1,2);
    images.gait=sheet('Ground contact, alternate swing and family-specific death','Before/after: four running poses and final death in the same view.',
      ['wolf','spider','banditArcher','skeleton'].flatMap(id=>['V6a','V6a2'].map(version=>({label:id+' / '+version,
        frames:[...Array.from({length:4},(_,i)=>({label:'run '+i,image:frame(id,'se','run',i,0,version)})),{label:'death 3',image:frame(id,'se','death',3,0,version)}]}))),1,2);
    const timings={};
    for(const [version,renderer] of [['V6a',old],['V6a2',art]]){
      const rounds=[];
      for(let round=0;round<3;round++){
        const start=performance.now();
        for(const id of actors)renderer.renderPixelAtlas(id,'se',undefined,undefined,2);
        rounds.push(performance.now()-start);
      }
      timings[version]=rounds;
    }
    return {images,stats:statsRows,timings};
  });
  for(const [name,b64] of Object.entries(result.images))await writeFile(output+'/'+name+'.png',Buffer.from(b64,'base64'));
  await writeFile(output+'/rig-stats.json',JSON.stringify({stats:result.stats,timings:result.timings},null,2));
  console.log('WG8_MODULAR_GALLERY '+JSON.stringify({stats:result.stats,timings:result.timings}));
  // Actual live game and native zoom; reference seed and real quest/movement.
  await page.addInitScript(()=>{
    const random=crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues=buffer=>{
      if(buffer instanceof Uint32Array&&buffer.length===1){buffer[0]=2246822507;return buffer;}
      return random(buffer);
    };
  });
  await page.goto('http://127.0.0.1:4174/');
  await page.locator('#menu-language').selectOption('en');
  await page.evaluate(()=>localStorage.setItem('aether-ruin-world-hud-v2',JSON.stringify({loot:'off',npcNames:false,highlight:false,assistance:true})));
  await page.getByTestId('new-character').click();
  await page.getByTestId('character-name').fill('Organic rig review');
  await page.getByRole('button',{name:/Paladin/}).click();
  await page.getByRole('button',{name:'Enter the world',exact:true}).click({timeout:30000});
  const game=page.locator('.game-screen'),canvas=page.locator('canvas[data-renderer="isometric-preview"]');
  await expect(canvas).toHaveAttribute('data-native-art-scale','2',{timeout:30000});
  await expect(canvas).toHaveAttribute('data-area-bounds','8580,5460',{timeout:30000});
  await expect(game).toHaveAttribute('data-world-seed','2246822507');
  await page.getByRole('button',{name:'Speak to the warden'}).click();
  const quest=page.getByRole('dialog',{name:'Warden Vesna'});
  await quest.getByRole('button',{name:'Accept quest'}).click();
  await quest.getByRole('button',{name:'Leave'}).click();
  const world={x:1620,y:1510};
  const move=await canvas.evaluate((e,p)=>{
    const b=e.getBoundingClientRect(),[ox,oy]=e.dataset.projectionOrigin.split(',').map(Number),[sx,sy]=e.dataset.cameraViewOrigin.split(',').map(Number),z=Number(e.dataset.cameraZoom);
    const x=b.left+(ox+p.x-p.y-sx)*z*b.width/e.width;
    const y=b.top+(oy+(p.x+p.y)/2-sy)*z*b.height/e.height;
    if(document.elementFromPoint(x,y)!==e)throw Error('Approach not exposed');
    return {x,y};
  },world);
  await page.mouse.click(move.x,move.y,{button:'middle'});
  await expect.poll(async()=>Number(await game.getAttribute('data-player-y')),{timeout:15000}).toBeLessThan(1700);
  await page.locator('.game-header').hover();
  await canvas.screenshot({path:output+'/live-approach.png'});
  const wolf=page.locator('.enemy-roster [data-enemy-id="wolf-3"]');
  await expect(wolf).toBeEnabled({timeout:10000});
  await wolf.click();
  await canvas.screenshot({path:output+'/live-engagement.png'});
  await expect(wolf).toHaveAttribute('data-enemy-alive','false',{timeout:25000});
  console.log('WG8_MODULAR_LIVE '+JSON.stringify(await canvas.evaluate(e=>({scale:e.dataset.nativeArtScale,actorAtlases:e.dataset.actorAtlasCount,residentEnemies:e.dataset.enemyResidentCount,roster:e.dataset.enemyRosterCount}))));
  if(errors.length)throw Error(errors.join('\n'));
}finally{await browser.close();}
