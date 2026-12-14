// MIT — actual native production raster and normal live gear transitions.
import {chromium,expect} from '@playwright/test';
import {mkdir,writeFile} from 'node:fs/promises';
const output='hero-rig-evidence';
await mkdir(output,{recursive:true});
const browser=await chromium.launch();
const context=await browser.newContext({viewport:{width:1280,height:800}});
const page=await context.newPage();
const errors=[];page.on('pageerror',error=>errors.push(error.message));
try{
  await page.goto('http://127.0.0.1:4174/hero-rig-gallery.html');
  const result=await page.evaluate(async()=>{
    const old=await import('/src/game/phaser/heroReferenceAtlas.ts');
    const art=await import('/src/game/phaser/pixelSpriteAtlas.ts');
    const {ENEMY_RIG_RECIPES}=await import('/src/game/phaser/actorRigRecipes.ts');
    const {WEAPON_TYPES}=await import('/src/game/items/itemCatalog.ts');
    const classes=['WARRIOR','PALADIN','MAGE','ROGUE','NECROMANCER','WARLOCK'];
    const views=['s','se','e','ne','n'],W=96,H=112;
    const bare={helmet:'empty',chest:'empty'},full={helmet:'helm',chest:'hauberk',gloves:'gauntlets',boots:'greaves'};
    const gear={
      WARRIOR:[{main:'SWORD',off:'empty'},{...bare,helmet:'helm'}],
      PALADIN:[{main:'MACE',off:'SHIELD'},bare],
      MAGE:[{main:'WAND',off:'empty'},bare],
      ROGUE:[{main:'DAGGER',off:'empty'},{...bare,boots:'greaves'}],
      NECROMANCER:[{main:'WAND',off:'empty'},bare],
      WARLOCK:[{main:'WAND',off:'empty'},bare]
    };
    const hand=(type)=>WEAPON_TYPES[type].canMainHand?{main:type,off:'empty'}:{main:'empty',off:type};
    const canvas=(w,h)=>{const c=document.createElement('canvas');c.width=w;c.height=h;return c;};
    const atlases=new Map();
    function frame(id,view,pose='idle',index=0,held=gear[id][0],armor=gear[id][1],version='new'){
      const key=JSON.stringify([id,view,held,armor,version]);
      let atlas=atlases.get(key);
      if(!atlas){
        atlas=(version==='old'?old:art).renderPixelAtlas(id,view,held,armor,2);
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

    const images={};
    images.heroes=sheet('Aether & Ruin — six equipped hero classes','Actual native 96x112 raster: left previous hero, right shared anatomical rig.',
      classes.map(id=>({label:id,frames:[{label:'before',image:frame(id,'se','idle',0,gear[id][0],gear[id][1],'old')},{label:'after',image:frame(id,'se')}]})),3,2);
    images.directions=sheet('Five native views per class','Same gear and same foot anchor; west views are mirrored.',
      classes.map(id=>({label:id,frames:views.map(v=>({label:v,image:frame(id,v)}))})),1,2);
    images.weapons=sheet('All fourteen weapon families','Actual held parts, guard / anticipation / contact.',
      Object.keys(WEAPON_TYPES).map(type=>({label:type,frames:[
        {label:'guard',image:frame('WARRIOR','se','idle',0,hand(type),bare)},
        {label:'windup',image:frame('WARRIOR','se','attack',1,hand(type),bare)},
        {label:'contact',image:frame('WARRIOR','se','attack',2,hand(type),bare)}
      ]})),2,2);
    images.twoHanded=sheet('Two hands, one actual weapon','Side view, previous and current, four strike poses.',
      ['GREATSWORD','GREATAXE','HAMMER','STAFF','BOW','CROSSBOW'].flatMap(type=>['old','new'].map(version=>({label:type+' / '+version,frames:[
        {label:'guard',image:frame('WARRIOR','e','idle',0,hand(type),bare,version)},
        ...Array.from({length:4},(_,i)=>({label:'attack '+i,image:frame('WARRIOR','e','attack',i,hand(type),bare,version)}))
      ]}))),1,2);
    images.armor=sheet('Independent armor on the anatomical rig','Actual slot identities, all four individual armor parts and combined.',
      ['WARRIOR','MAGE'].flatMap(id=>['s','se','n'].map(view=>({label:id+' / '+view,frames:[
        ['bare',bare],['helmet',{...bare,helmet:'helm'}],['chest',{...bare,chest:'hauberk'}],
        ['gloves',{...bare,gloves:'gauntlets'}],['boots',{...bare,boots:'greaves'}],['all',full]
      ].map(([label,armor])=>({label,image:frame(id,view,'idle',0,gear[id][0],armor)}))}))),1,2);
    images.gait=sheet('Ground contact, alternate swing and fallen hero','Run 0..3, death 3; actual starter equipment.',
      classes.map(id=>({label:id,frames:[
        ...Array.from({length:4},(_,i)=>({label:'run '+i,image:frame(id,'se','run',i)})),
        {label:'death 3',image:frame(id,'se','death',3)}
      ]})),1,2);
    let enemyAtlases=0,enemyPixels=0;
    for(const id of Object.keys(ENEMY_RIG_RECIPES))for(const view of views)for(const variant of id==='banditFighter'?[0,1,2]:[0]){
      const before=old.renderPixelAtlas(id,view,undefined,undefined,2,variant),after=art.renderPixelAtlas(id,view,undefined,undefined,2,variant);
      if(before.width!==after.width||before.height!==after.height)throw Error('Enemy dimensions changed '+id);
      const x=before.getContext('2d').getImageData(0,0,before.width,before.height).data,y=after.getContext('2d').getImageData(0,0,after.width,after.height).data;
      for(let i=0;i<x.length;i++)if(x[i]!==y[i])throw Error('Enemy raster changed '+id+'/'+view+'/'+variant+' byte '+i);
      enemyAtlases++;enemyPixels+=before.width*before.height;
    }
    const statsRows=classes.map(id=>({id,old:stats(frame(id,'se','idle',0,gear[id][0],gear[id][1],'old')),new:stats(frame(id,'se'))}));
    const timings={old:[],new:[]};
    for(let i=0;i<6;i++)for(const version of i%2?['new','old']:['old','new']){
      const renderer=version==='old'?old:art,start=performance.now();
      const retained=classes.map(id=>renderer.renderPixelAtlas(id,'se',gear[id][0],gear[id][1],2));
      if(retained.length!==6)throw Error('Incomplete bake');
      timings[version].push(performance.now()-start);
    }
    return {images,stats:statsRows,timings,enemyAtlases,enemyPixels};
  });
  if(result.enemyAtlases!==90)throw Error('Incomplete reference comparison');
  for(const [name,b64] of Object.entries(result.images))await writeFile(output+'/'+name+'.png',Buffer.from(b64,'base64'));
  const {images,...report}=result;
  await writeFile(output+'/hero-rig-stats.json',JSON.stringify(report,null,2));
  console.log('WG8_HERO_GALLERY '+JSON.stringify(report));
  // Real menu-created Paladin, not a simulator shortcut.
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
  await page.getByTestId('character-name').fill('Hero rig review');
  await page.getByRole('button',{name:/Paladin/}).click();
  await page.getByRole('button',{name:'Enter the world',exact:true}).click({timeout:30000});
  const game=page.locator('.game-screen'),canvas=page.locator('canvas[data-renderer="isometric-preview"]');
  await expect(canvas).toHaveAttribute('data-native-art-scale','2',{timeout:30000});
  await expect(canvas).toHaveAttribute('data-area-bounds','8580,5460',{timeout:30000});
  await expect(game).toHaveAttribute('data-world-seed','2246822507');
  const starter=/^ar-hero-PALADIN-MACE-SHIELD-(s|se|e|ne|n)$/;
  const open=async()=>{await page.getByRole('button',{name:'Inventory (I)',exact:true}).click();const modal=page.getByRole('dialog',{name:'Inventory & Equipment'});await expect(modal).toBeVisible();return modal;};
  const close=modal=>modal.getByRole('button',{name:'Close',exact:true}).click();
  const shot=async(name,key)=>{await expect(canvas).toHaveAttribute('data-hero-hand-art',key);await page.locator('.game-header').hover();await canvas.screenshot({path:output+'/'+name+'.png'});};
  await shot('live-starter',starter);
  const a=await open();
  await expect(a.locator('[data-equipment-slot="MAIN_HAND"]')).toHaveAttribute('data-item-id','starter-paladin-main_hand');
  await a.locator('[data-equipment-slot="MAIN_HAND"]').dragTo(a.locator('[data-bag-index="20"]'));
  await expect(a.locator('[data-bag-index="20"]')).toHaveAttribute('data-item-id','starter-paladin-main_hand');
  await close(a);
  await shot('live-shield-only',/^ar-hero-PALADIN-empty-SHIELD-(s|se|e|ne|n)$/);
  const b=await open();
  await expect(b.locator('[data-equipment-slot="OFF_HAND"]')).toHaveAttribute('data-item-id','starter-paladin-off_hand');
  await b.locator('[data-equipment-slot="OFF_HAND"]').dragTo(b.locator('[data-bag-index="21"]'));
  await expect(b.locator('[data-bag-index="21"]')).toHaveAttribute('data-item-id','starter-paladin-off_hand');
  await close(b);
  await shot('live-unarmed',/^ar-hero-PALADIN-empty-empty-(s|se|e|ne|n)$/);
  const c=await open();
  await c.locator('[data-bag-index="20"]').dragTo(c.locator('[data-equipment-slot="MAIN_HAND"]'));
  await c.locator('[data-bag-index="21"]').dragTo(c.locator('[data-equipment-slot="OFF_HAND"]'));
  await expect(c.locator('[data-equipment-slot="MAIN_HAND"]')).toHaveAttribute('data-item-id','starter-paladin-main_hand');
  await expect(c.locator('[data-equipment-slot="OFF_HAND"]')).toHaveAttribute('data-item-id','starter-paladin-off_hand');
  await close(c);
  await shot('live-restored',starter);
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
  const wolf=page.locator('.enemy-roster [data-enemy-id="wolf-3"]');
  await expect(wolf).toBeEnabled({timeout:10000});
  await wolf.click();
  await shot('live-engagement',starter);
  await expect(wolf).toHaveAttribute('data-enemy-alive','false',{timeout:25000});
  console.log('WG8_HERO_LIVE '+JSON.stringify(await canvas.evaluate(e=>({scale:e.dataset.nativeArtScale,actorAtlases:e.dataset.actorAtlasCount,residentEnemies:e.dataset.enemyResidentCount,roster:e.dataset.enemyRosterCount,hero:e.dataset.heroHandArt}))));
  if(errors.length)throw Error(errors.join('\n'));
}finally{await browser.close();}
