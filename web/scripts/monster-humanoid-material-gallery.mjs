// MIT — isolated V6c2b native raster acceptance, no production changes.
// Requires pinned reference modules copied from the accepted base.
import {chromium} from '@playwright/test';
import {mkdir,writeFile} from 'node:fs/promises';
const output='humanoid-material-evidence';
const baselineOnly=process.env.MATERIAL_BASELINE_ONLY==='1';
await mkdir(output,{recursive:true});
const browser=await chromium.launch();
const page=await browser.newPage({viewport:{width:1280,height:900}});
try{
  await page.goto('http://127.0.0.1:4174/monster-material-gallery.html');
  const result=await page.evaluate(async({baselineOnly})=>{
    const ref=await import('/src/game/phaser/materialReferenceAtlas.ts');
    const art=await import('/src/game/phaser/pixelSpriteAtlas.ts');
    const npcRef=await import('/src/game/phaser/materialReferenceNpc.ts');
    const npc=await import('/src/game/phaser/npcVisuals.ts');
    const targets=['banditFighter','banditArcher','banditRogue','fanatic','cultMage','cultHealer','skeleton','skeletonArcher','skeletonMage','ghoul','zombie','crypt_lord','wraith'],views=['s','se','e','ne','n'];
    const W=96,H=112,frames=4,rows=art.PIXEL_ANIMATIONS.length;
    const deathRow=art.PIXEL_ANIMATIONS.indexOf('death'),idleRow=art.PIXEL_ANIMATIONS.indexOf('idle');
    if(rows!==10||deathRow<0||idleRow<0)throw Error('Unexpected animation contract');
    if(JSON.stringify(ref.PIXEL_ANIMATIONS)!==JSON.stringify(art.PIXEL_ANIMATIONS))throw Error('Animation order changed');
    const canvas=(w,h)=>{const c=document.createElement('canvas');c.width=w;c.height=h;return c;};
    const bytes=c=>c.getContext('2d').getImageData(0,0,c.width,c.height).data;
    const eq=(a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i]);
    const cell=(c,row,f)=>c.getContext('2d').getImageData(f*W,row*H,W,H).data;
    const hands={main:'SWORD',off:'SHIELD'},armor={helmet:'helm',chest:'hauberk',gloves:'gauntlets',boots:'greaves'};
    const evidence=[],atlases=new Map();
    const recipes=targets.flatMap(actor=>(actor==='banditFighter'?[0,1,2]:[0]).map(variant=>({actor,variant,key:actor+'/'+variant})));
    let unchanged=0,checkedCells=0,checkedPixels=0;
    for(const actor of Object.keys(art.PIXEL_ACTOR_LOOKS))for(const view of views)for(const variant of actor==='banditFighter'?[0,1,2]:[0]){
      const hero=/^[A-Z]+$/.test(actor);
      const a=ref.renderPixelAtlas(actor,view,hero?hands:undefined,hero?armor:undefined,2,variant);
      const b=art.renderPixelAtlas(actor,view,hero?hands:undefined,hero?armor:undefined,2,variant);
      if(a.width!==W*frames||a.height!==H*rows||b.width!==a.width||b.height!==a.height)throw Error('Atlas size changed '+actor+'/'+view);
      if(!targets.includes(actor)){
        if(!eq(bytes(a),bytes(b)))throw Error('Untouched atlas changed '+actor+'/'+view+'/'+variant);
        unchanged++;continue;
      }
      atlases.set(actor+'/'+variant+'/'+view,[a,b]);
      const changes=[];
      for(let row=0;row<rows;row++)for(let f=0;f<frames;f++){
        const x=cell(a,row,f),y=cell(b,row,f);
        let rgb=0;
        for(let i=0;i<x.length;i+=4){
          if(x[i+3]!==y[i+3])throw Error('Alpha silhouette changed '+actor+'/'+view+'/'+row+'/'+f+' pixel '+i/4);
          if(x[i]!==y[i]||x[i+1]!==y[i+1]||x[i+2]!==y[i+2])rgb++;
        }
        if(row===deathRow&&f===3&&!eq(x,y))throw Error('Final fallen pose changed '+actor+'/'+view);
        if(baselineOnly&&rgb)throw Error('Baseline-only check differs '+actor+'/'+view);
        if(!baselineOnly&&row===idleRow&&rgb===0)throw Error('No visible idle material change '+actor+'/'+view);
        if(row===idleRow&&(!eq(cell(a,row,0),x)||!eq(cell(b,row,0),y)))throw Error('Idle frames no longer planted '+actor+'/'+view);
        changes.push({animation:art.PIXEL_ANIMATIONS[row],frame:f,rgb});
        checkedCells++;checkedPixels+=W*H;
      }
      evidence.push({actor,variant,view,changes});
    }
    if(checkedCells!==3000||unchanged!==45)throw Error('Incomplete atlas coverage '+checkedCells+'/'+unchanged);
    for(const preset of npc.NPC_VISUAL_PRESETS)for(const scale of [1,2]){
      if(!eq(bytes(npcRef.renderNpcTexture(preset,scale)),bytes(npc.renderNpcTexture(preset,scale))))throw Error('NPC raster changed '+preset+'/'+scale);
    }
    const images={};
    for(const zoom of [1,2,4]){
      const dw=W*zoom/2,dh=H*zoom/2,cw=dw*2+30,ch=dh+52;
      const c=canvas(cw*5+20,ch*recipes.length+80),ctx=c.getContext('2d');
      ctx.imageSmoothingEnabled=false;ctx.fillStyle='#111720';ctx.fillRect(0,0,c.width,c.height);
      ctx.fillStyle='#e7d8bd';ctx.font='bold 20px Arial';ctx.fillText('Monster materials — '+zoom+'x logical scale',12,26);
      ctx.font='13px Arial';ctx.fillText('Actual native raster: reference / candidate',12,49);
      for(const [i,{actor,variant,key}] of recipes.entries())for(const [j,view] of views.entries()){
        const pair=atlases.get(key+'/'+view),x=10+j*cw,y=68+i*ch;
        ctx.fillStyle='#e7d8bd';ctx.font='12px Arial';ctx.fillText(actor+(actor==='banditFighter'?' v'+variant:'')+' / '+view,x+3,y+13);
        for(const [k,a] of pair.entries()){
          const left=x+k*(dw+5);
          ctx.fillStyle='#20272d';ctx.fillRect(left,y+19,dw,dh);
          ctx.drawImage(a,0,idleRow*H,W,H,left,y+19,dw,dh);
        }
      }
      images['materials-'+zoom+'x']=c.toDataURL('image/png').split(',')[1];
    }
    const poseNames=['idle','run','attack','death'],dw=192,dh=224,cw=2*dw+15,ch=dh+45;
    const c=canvas(cw*4+20,ch*recipes.length+70),ctx=c.getContext('2d');
    ctx.imageSmoothingEnabled=false;ctx.fillStyle='#111720';ctx.fillRect(0,0,c.width,c.height);
    ctx.font='bold 20px Arial';ctx.fillStyle='#e7d8bd';ctx.fillText('Motion and final pose — actual native frames',12,28);
    for(const [i,{actor,variant,key}] of recipes.entries())for(const [j,name] of poseNames.entries()){
      const row=art.PIXEL_ANIMATIONS.indexOf(name),f=name==='death'?3:name==='idle'?0:2;
      if(row<0)throw Error('Missing pose '+name);
      const pair=atlases.get(key+'/se'),x=10+j*cw,y=50+i*ch;
      ctx.fillStyle='#e7d8bd';ctx.font='13px Arial';ctx.fillText(actor+(actor==='banditFighter'?' v'+variant:'')+' / '+name,x,y+14);
      for(const [k,a] of pair.entries()){
        ctx.fillStyle='#20272d';ctx.fillRect(x+k*(dw+5),y+18,dw,dh);
        ctx.drawImage(a,f*W,row*H,W,H,x+k*(dw+5),y+18,dw,dh);
      }
    }
    images.poses=c.toDataURL('image/png').split(',')[1];
    const timings={reference:[],candidate:[]};
    for(let i=0;i<6;i++)for(const key of i%2?['candidate','reference']:['reference','candidate']){
      const renderer=key==='reference'?ref:art,start=performance.now();
      const retained=recipes.flatMap(({actor,variant})=>views.map(view=>renderer.renderPixelAtlas(actor,view,undefined,undefined,2,variant)));
      if(retained.length!==75)throw Error('Missing timed atlas');
      timings[key].push(performance.now()-start);
    }
    return {images,checkedCells,checkedPixels,unchangedAtlases:unchanged,unchangedNpcTextures:npc.NPC_VISUAL_PRESETS.length*2,evidence,timings,baselineOnly};
  },{baselineOnly});
  const {images,...report}=result;
  for(const [name,b64] of Object.entries(images))await writeFile(output+'/'+name+'.png',Buffer.from(b64,'base64'));
  await writeFile(output+'/report.json',JSON.stringify(report,null,2));
  console.log('WG8_HUMANOID_MATERIALS '+JSON.stringify(report));
}finally{await browser.close();}
