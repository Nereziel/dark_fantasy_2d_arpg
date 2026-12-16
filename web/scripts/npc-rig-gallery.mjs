// MIT — isolated browser evidence using actual native production painters.
import {chromium,expect} from '@playwright/test';
import {mkdir,writeFile} from 'node:fs/promises';
const output='npc-rig-evidence';
await mkdir(output,{recursive:true});
const browser=await chromium.launch();
const page=await browser.newPage({viewport:{width:1280,height:800}});
const errors=[];page.on('pageerror',e=>errors.push(e.message));
try{
  await page.goto('http://127.0.0.1:4174/npc-rig-gallery.html');
  const result=await page.evaluate(async()=>{
    const old=await import('/src/game/phaser/npcReferenceVisuals.ts');
    const art=await import('/src/game/phaser/npcVisuals.ts');
    const oldAtlas=await import('/src/game/phaser/npcReferenceAtlas.ts');
    const atlas=await import('/src/game/phaser/pixelSpriteAtlas.ts');
    const W=96,H=112,views=['s','se','e','ne','n'];
    const bytes=c=>c.getContext('2d').getImageData(0,0,c.width,c.height).data;
    const eq=(a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i]);
    const stats=c=>{
      const d=bytes(c);let occupied=0,mixed=0;
      for(let i=3;i<d.length;i+=4)if(d[i])occupied++;
      for(let y=0;y<H;y+=2)for(let x=0;x<W;x+=2){
        const ids=[(y*W+x)*4,(y*W+x+1)*4,((y+1)*W+x)*4,((y+1)*W+x+1)*4];
        if(ids.some(i=>d[i+3])&&!ids.every(i=>d[i+3]))mixed++;
      }
      return {occupied,mixed};
    };
    const c=document.createElement('canvas'),dw=W*2,dh=H*2,cw=2*dw+24,ch=dh+54;
    c.width=cw*3+20;c.height=76+ch*Math.ceil(art.NPC_VISUAL_PRESETS.length/3);
    const ctx=c.getContext('2d');ctx.imageSmoothingEnabled=false;
    ctx.fillStyle='#111720';ctx.fillRect(0,0,c.width,c.height);
    ctx.font='bold 22px Arial';ctx.fillStyle='#e7d8bd';ctx.fillText('Aether & Ruin — civilian professions',12,28);
    ctx.font='14px Arial';ctx.fillText('Actual 96×112 production raster, left previous / right anatomical rig',12,50);
    const rows=[];
    for(const [i,preset] of art.NPC_VISUAL_PRESETS.entries()){
      const a=old.renderNpcTexture(preset,2),b=art.renderNpcTexture(preset,2);
      if(a.width!==W||a.height!==H||b.width!==W||b.height!==H)throw Error('Dimension change '+preset);
      if(!eq(bytes(old.renderNpcTexture(preset,1)),bytes(art.renderNpcTexture(preset,1))))throw Error('Legacy changed '+preset);
      const same=eq(bytes(a),bytes(b));
      if(same!==(preset==='waystone'))throw Error('Unexpected native raster result '+preset);
      const x=10+i%3*cw,y=70+Math.floor(i/3)*ch;
      ctx.fillStyle='#e7d8bd';ctx.font='bold 15px Arial';ctx.fillText(preset,x+4,y+16);
      for(const [j,frame] of [a,b].entries()){
        ctx.fillStyle='#1b252c';ctx.fillRect(x+4+j*(dw+6),y+23,dw,dh);
        ctx.drawImage(frame,x+4+j*(dw+6),y+23,dw,dh);
      }
      rows.push({preset,before:stats(a),after:stats(b),same});
    }
    const hands={main:'SWORD',off:'SHIELD'},armor={helmet:'helm',chest:'hauberk',gloves:'gauntlets',boots:'greaves'};
    let unchangedAtlases=0;
    for(const actor of Object.keys(atlas.PIXEL_ACTOR_LOOKS))for(const view of views)for(const variant of actor==='banditFighter'?[0,1,2]:[0]){
      const hero=/^[A-Z]+$/.test(actor);
      const a=oldAtlas.renderPixelAtlas(actor,view,hero?hands:undefined,hero?armor:undefined,2,variant);
      const b=atlas.renderPixelAtlas(actor,view,hero?hands:undefined,hero?armor:undefined,2,variant);
      if(a.width!==b.width||a.height!==b.height||!eq(bytes(a),bytes(b)))throw Error('Non-civilian raster changed '+actor+'/'+view+'/'+variant);
      unchangedAtlases++;
    }
    const timings={before:[],after:[]};
    for(let i=0;i<6;i++)for(const key of i%2?['after','before']:['before','after']){
      const renderer=key==='before'?old:art,start=performance.now();
      const retained=art.NPC_VISUAL_PRESETS.map(p=>renderer.renderNpcTexture(p,2));
      if(retained.length!==14)throw Error('Missing preset');
      timings[key].push(performance.now()-start);
    }
    return {image:c.toDataURL('image/png').split(',')[1],rows,unchangedAtlases,timings};
  });
  const {image,...report}=result;
  if(report.unchangedAtlases!==120)throw Error('Incomplete hero/enemy atlas parity');
  await writeFile(output+'/npc-professions.png',Buffer.from(image,'base64'));
  await writeFile(output+'/npc-rig-stats.json',JSON.stringify(report,null,2));
  console.log('WG8_NPC_GALLERY '+JSON.stringify(report));
  await page.addInitScript(()=>{
    const random=crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues=buffer=>{if(buffer instanceof Uint32Array&&buffer.length===1){buffer[0]=2246822507;return buffer;}return random(buffer);};
  });
  await page.goto('http://127.0.0.1:4174/');
  await page.locator('#menu-language').selectOption('en');
  await page.getByTestId('new-character').click();
  await page.getByTestId('character-name').fill('NPC review');
  await page.getByRole('button',{name:/Paladin/}).click();
  await page.getByRole('button',{name:'Enter the world',exact:true}).click({timeout:30000});
  const canvas=page.locator('canvas[data-renderer="isometric-preview"]');
  await expect(canvas).toHaveAttribute('data-native-art-scale','2',{timeout:30000});
  await expect(page.locator('.game-screen')).toHaveAttribute('data-world-seed','2246822507');
  await page.locator('.game-header').hover();
  await canvas.screenshot({path:output+'/live-camp.png'});
  // The default minimal HUD has no assistance button. Exercise the actual
  // projected NPC body and require the live hover target before clicking.
  const foot=await page.evaluate(async()=>(await import('/src/game/world/npcs.ts')).WARDEN_POSITION);
  const target=await canvas.evaluate((e,foot)=>{
    const rect=e.getBoundingClientRect();
    const [ox,oy]=e.dataset.projectionOrigin.split(',').map(Number);
    const [sx,sy]=e.dataset.cameraViewOrigin.split(',').map(Number);
    const zoom=Number(e.dataset.cameraZoom);
    const x=rect.left+(ox+foot.x-foot.y-sx)*zoom*rect.width/e.width;
    const y=rect.top+(oy+(foot.x+foot.y)/2-sy-20)*zoom*rect.height/e.height;
    if(document.elementFromPoint(x,y)!==e)throw Error('Warden body is not exposed');
    return {x,y};
  },foot);
  await page.mouse.move(target.x,target.y);
  await expect(canvas).toHaveAttribute('data-focused-world-object','npc/warden_vesna');
  await page.mouse.click(target.x,target.y);
  await expect(page.getByRole('dialog',{name:'Warden Vesna'})).toBeVisible();
  await page.screenshot({path:output+'/live-warden-dialog.png'});
  if(errors.length)throw Error(errors.join('\n'));
}finally{await browser.close();}
