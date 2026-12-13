// MIT — actual Canvas2D raster from the production art source, not a mockup.
import {chromium,expect} from '@playwright/test';
import {mkdir,writeFile} from 'node:fs/promises';
const output='native-art-evidence';
await mkdir(output,{recursive:true});
const browser=await chromium.launch();
const context=await browser.newContext({viewport:{width:1280,height:800}});
const page=await context.newPage();
const errors=[];page.on('pageerror',error=>errors.push(error.message));
try{
  await page.goto('http://127.0.0.1:4174/native-art-gallery.html');
  const results=await page.evaluate(async()=>{
    const actorArt=await import('/src/game/phaser/pixelSpriteAtlas.ts');
    const npcArt=await import('/src/game/phaser/npcVisuals.ts');
    const lootArt=await import('/src/game/phaser/groundLootArt.ts');
    const propArt=await import('/src/game/phaser/propVisuals.ts');
    const creation=await import('/src/game/creation/characterCreation.ts');
    const handArt=await import('/src/game/phaser/heroHandArt.ts');
    const armorArt=await import('/src/game/phaser/heroArmorArt.ts');
    const classes=Object.keys(actorArt.PIXEL_ACTOR_LOOKS).filter(id=>id===id.toUpperCase());
    const enemies=Object.keys(actorArt.PIXEL_ACTOR_LOOKS).filter(id=>!classes.includes(id));
    const canvas=(w,h)=>{const c=document.createElement('canvas');c.width=w;c.height=h;return c;};
    function actorPair(id,view='s',fullyArmored=false){
      const equipment=classes.includes(id)?creation.createStarterEquipment(id):null;
      const hands=equipment?handArt.heroHands(equipment):undefined;
      const armor=equipment?(fullyArmored?{helmet:'helm',chest:'hauberk',gloves:'gauntlets',boots:'greaves'}:armorArt.heroArmor(equipment)):undefined;
      return [1,2].map(scale=>{
        const atlas=actorArt.renderPixelAtlas(id,view,hands,armor,scale);
        const frame=canvas(48*scale,56*scale);
        const ctx=frame.getContext('2d');ctx.imageSmoothingEnabled=false;
        ctx.drawImage(atlas,0,0,frame.width,frame.height,0,0,frame.width,frame.height);
        return frame;
      });
    }
    function nativeStats(c){
      const {width:w,height:h}=c,data=c.getContext('2d').getImageData(0,0,w,h).data;
      let occupied=0,mixed=0;
      for(let i=3;i<data.length;i+=4)if(data[i]>0)occupied++;
      for(let y=0;y<h;y+=2)for(let x=0;x<w;x+=2){
        const ids=[(y*w+x)*4,(y*w+x+1)*4,((y+1)*w+x)*4,((y+1)*w+x+1)*4];
        if(ids.every(i=>data[i+3]===255)&&ids.some(i=>data[i]!==data[ids[0]]||data[i+1]!==data[ids[0]+1]||data[i+2]!==data[ids[0]+2]))mixed++;
      }
      return {width:w,height:h,occupied,mixed};
    }
    const stats={};
    function gallery(name,entries,w,h,cols=3,zoom=2){
      const dw=w*zoom,dh=h*zoom,cardW=dw*2+32,cardH=dh+67;
      const c=canvas(cardW*cols+32,cardH*Math.ceil(entries.length/cols)+82);
      const ctx=c.getContext('2d');ctx.imageSmoothingEnabled=false;
      ctx.fillStyle='#111720';ctx.fillRect(0,0,c.width,c.height);
      ctx.fillStyle='#ebd9b6';ctx.font='bold 22px Arial';ctx.fillText(name+' — actual renderer source',16,30);
      ctx.font='14px Arial';ctx.fillStyle='#aab4bc';
      ctx.fillText('Left: original grid   |   Right: native 2x detail   |   Same logical size, enlarged preview',16,54);
      stats[name]=[];
      entries.forEach(([label,pair],index)=>{
        const x=16+(index%cols)*cardW,y=70+Math.floor(index/cols)*cardH;
        ctx.fillStyle='#1b252c';ctx.fillRect(x+4,y+24,dw*2+12,dh+8);
        ctx.fillStyle='#e2d3b9';ctx.font='bold 14px Arial';ctx.fillText(label,x+8,y+16);
        ctx.drawImage(pair[0],x+8,y+28,dw,dh);ctx.drawImage(pair[1],x+12+dw,y+28,dw,dh);
        ctx.fillStyle='#9eabb3';ctx.font='12px Arial';
        ctx.fillText(pair[0].width+' x '+pair[0].height,x+8,y+dh+48);
        ctx.fillText(pair[1].width+' x '+pair[1].height,x+12+dw,y+dh+48);
        stats[name].push({label,...nativeStats(pair[1])});
      });
      return c.toDataURL('image/png').split(',')[1];
    }
    const images={};
    images.heroes=gallery('Heroes / actual starter equipment',classes.map(id=>[id,actorPair(id)]),96,112);
    images.equipment=gallery('Equipped armor / directional frames', ['s','se','e','ne','n'].map(view=>['PALADIN '+view,actorPair('PALADIN',view,true)]),96,112);
    images.monsters=gallery('Monsters',enemies.map(id=>[id,actorPair(id)]),96,112);
    images.npcs=gallery('NPC and waystone',npcArt.NPC_VISUAL_PRESETS.map(id=>[id,[1,2].map(scale=>npcArt.renderNpcTexture(id,scale))]),96,112);
    images.loot=gallery('Ground loot',lootArt.GROUND_LOOT_KINDS.map(id=>[id,[1,2].map(scale=>lootArt.renderGroundLootTexture(id,scale))]),64,40,4,2);
    images.props=gallery('World props',propArt.PROP_PRESETS.map(id=>[id,[1,2].map(scale=>propArt.renderPropTexture(id,true,scale))]),128,128,3,1);
    // Browser pixel-level evidence independent of the fake unit canvas.
    for(const [name,rows] of Object.entries(stats)){
      if(!name.startsWith('World props')&&rows.some(r=>r.mixed<(name==='Ground loot'?5:9)))throw Error('Insufficient native detail: '+name);
    }
    const start=performance.now();
    for(const id of [...classes,...enemies])actorArt.renderPixelAtlas(id,'s',undefined,undefined,2);
    return {images,stats,canvasAtlasBakeMs:performance.now()-start};
  });
  for(const [name,b64] of Object.entries(results.images))await writeFile(output+'/'+name+'.png',Buffer.from(b64,'base64'));
  await writeFile(output+'/native-raster.json',JSON.stringify({stats:results.stats,canvasAtlasBakeMs:results.canvasAtlasBakeMs},null,2));
  console.log('WG8_NATIVE_GALLERY '+JSON.stringify({counts:Object.fromEntries(Object.entries(results.stats).map(([k,v])=>[k,v.length])),canvasAtlasBakeMs:results.canvasAtlasBakeMs}));

  // Actual live game, same normal UI and reference seed as earlier captures.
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
  await page.getByTestId('character-name').fill('Native art review');
  await page.getByRole('button',{name:/Warrior/}).click();
  await page.getByRole('button',{name:'Enter the world',exact:true}).click({timeout:30000});
  const game=page.locator('.game-screen'),canvas=page.locator('canvas[data-renderer="isometric-preview"]');
  await expect(canvas).toHaveAttribute('data-native-art-scale','2',{timeout:30000});
  await expect(canvas).toHaveAttribute('data-area-bounds','8580,5460',{timeout:30000});
  await expect(game).toHaveAttribute('data-world-seed','2246822507');
  const x=await game.getAttribute('data-player-x'),y=await game.getAttribute('data-player-y');
  await expect(canvas).toHaveAttribute('data-camera-zoom','1');
  await page.locator('.game-header').hover();
  await canvas.screenshot({path:output+'/live-100.png'});
  await page.getByTestId('system-menu').click();
  await page.getByTestId('open-visual-settings').click();
  await page.getByTestId('visual-camera-zoom').selectOption('2');
  await page.getByTestId('visual-settings-close').click();
  await page.getByRole('button',{name:/^(Resume|Pokračovat)$/}).click();
  await expect(canvas).toHaveAttribute('data-camera-zoom','2');
  await expect(game).toHaveAttribute('data-player-x',x);
  await expect(game).toHaveAttribute('data-player-y',y);
  await page.locator('.game-header').hover();
  await canvas.screenshot({path:output+'/live-200.png'});
  const live=await canvas.evaluate(e=>({scale:e.dataset.nativeArtScale,zoom:e.dataset.cameraZoom,atlasCount:e.dataset.actorAtlasCount,seed:e.closest('.game-screen')?.dataset.worldSeed}));
  console.log('WG8_NATIVE_LIVE '+JSON.stringify(live));
  await writeFile(output+'/live.json',JSON.stringify(live,null,2));
  if(errors.length)throw Error(errors.join('\n'));
}finally{await browser.close();}
