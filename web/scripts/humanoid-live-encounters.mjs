// MIT — diagnostic only, never inject actors or mutate simulation state.
import {chromium,expect} from '@playwright/test';
import {mkdir,writeFile} from 'node:fs/promises';
const output='humanoid-material-evidence';
await mkdir(output,{recursive:true});
const browser=await chromium.launch();
const seeds=[2246822507,2226111526,2322765007];
const results=[],failures=[];
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
try{
  for(const species of ['skeleton','banditFighter','cultMage','zombie','wraith']){
    const page=await browser.newPage({viewport:{width:1600,height:1000}});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    try{
      // Choose a naturally nearby encounter from the three already accepted
      // desktop/touch seeds. This is read-only preflight, not a save injection.
      await page.goto('http://127.0.0.1:4174/monster-material-gallery.html');
      const seed=['skeleton','wraith'].includes(species)?seeds[0]:await page.evaluate(async({seeds,species})=>{
        const {buildWg8Wilderness}=await import('/src/game/world/wg8Wilderness.ts');
        const ranked=[];
        for(const seed of seeds){
          const world=buildWg8Wilderness(seed),pop=world.regionManifest.population;
          const camp=world.layout.camp;
          const members=[pop.starter,...pop.ordinaryGroups].flatMap(g=>g.members).filter(m=>m.type===species);
          const nearest=Math.min(...members.map(m=>Math.hypot(m.spawn.x-camp.x,m.spawn.y-camp.y)));
          ranked.push({seed,nearest});
        }
        ranked.sort((a,b)=>a.nearest-b.nearest||a.seed-b.seed);
        if(!Number.isFinite(ranked[0].nearest))throw Error('No naturally generated '+species);
        return ranked[0].seed;
      },{seeds,species});
      await page.addInitScript(seed=>{
        const random=crypto.getRandomValues.bind(crypto);
        crypto.getRandomValues=buffer=>{if(buffer instanceof Uint32Array&&buffer.length===1){buffer[0]=seed;return buffer;}return random(buffer);};
      },seed);
      await page.goto('http://127.0.0.1:4174/');
      await page.locator('#menu-language').selectOption('en');
      await page.getByTestId('new-character').click();
      await page.getByTestId('character-name').fill('Material '+species);
      await page.getByRole('button',{name:/Paladin/}).click();
      // Real optional accessible HUD, as in the released campaign tests.
      await page.evaluate(()=>localStorage.setItem('aether-ruin-world-hud-v2',JSON.stringify({loot:'always',npcNames:false,highlight:true,assistance:true})));
      await page.getByRole('button',{name:'Enter the world',exact:true}).click();
      const game=page.locator('.game-screen'),canvas=page.locator('canvas[data-renderer="isometric-preview"]');
      await expect(game).toHaveAttribute('data-world-seed',String(seed));
      await expect(canvas).toHaveAttribute('data-native-art-scale','2');
      const hero=()=>game.evaluate(e=>({x:Number(e.getAttribute('data-player-x')),y:Number(e.getAttribute('data-player-y'))}));
      const start=await hero();
      // Read the deterministic public generation result, not live simulation
      // internals. Choose a real ordinary/starter member; exclude gated hunt/bosses.
      const plan=await page.evaluate(async({seed,species,start})=>{
        const {buildWg8Wilderness}=await import('/src/game/world/wg8Wilderness.ts');
        const {createZoneNavigation}=await import('/src/game/world/navigation.ts');
        const world=buildWg8Wilderness(seed),pop=world.regionManifest.population;
        const nav=createZoneNavigation(world.terrain,world.layout.obstacles);
        const members=[pop.starter,...pop.ordinaryGroups].flatMap(g=>g.members).filter(m=>m.type===species);
        const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
        const nearest=members.sort((a,b)=>dist(start,a.spawn)-dist(start,b.spawn)).slice(0,8);
        const viable=nearest.flatMap(m=>{
          const path=nav.findMovementPath(start,m.spawn);
          const length=path.reduce((n,p,i)=>n+dist(i?path[i-1]:start,p),0);
          return path.length?[{member:m,path,length}]:[];
        }).sort((a,b)=>a.length-b.length);
        if(!viable.length)throw Error('No ordinary reachable '+species+' in fixed seed');
        return {...viable[0],ids:members.map(m=>m.id)};
      },{seed,species,start});
      const ids=new Set(plan.ids);
      console.log('WG8_LIVE_HUMANOID_PLAN '+JSON.stringify({species,start,member:plan.member,pathLength:plan.length}));
      const roster=game.locator('.enemy-roster');
      const nearestLive=()=>roster.locator('button[data-enemy-alive="true"]').evaluateAll((buttons,ids)=>
        buttons.map(b=>({id:b.dataset.enemyId,distance:Number(b.dataset.enemyDistance)}))
          .filter(x=>ids.includes(x.id)&&Number.isFinite(x.distance)).sort((a,b)=>a.distance-b.distance)[0]??null,plan.ids);
      const project=async(points)=>canvas.evaluate((e,points)=>{
        const rect=e.getBoundingClientRect();
        const [ox,oy]=e.dataset.projectionOrigin.split(',').map(Number);
        const [sx,sy]=e.dataset.cameraViewOrigin.split(',').map(Number);
        const z=Number(e.dataset.cameraZoom),kx=z*rect.width/e.width,ky=z*rect.height/e.height;
        return points.map(p=>({x:rect.left+(ox+p.x-p.y-sx)*kx,y:rect.top+(oy+(p.x+p.y)/2-sy-(p.h??0))*ky}))
          .filter(p=>document.elementFromPoint(p.x,p.y)===e);
      },points);
      const assertAlive=async()=>{if(await page.getByTestId('death-overlay').count())throw Error('Hero died before material evidence '+species+' at '+JSON.stringify(await hero()));};
      // Use exactly the ordinary survival controls used by the campaign
      // acceptance; healing/shield casts can interrupt movement.
      let defensiveActions=0,cleared=0;
      const defend=async()=>{
        await assertAlive();
        const vitals=await game.evaluate(root=>{
          const m=root.querySelector('.health-meter .vital-top strong')?.textContent?.match(/(\d+)\s*\/\s*(\d+)/);
          const ready=s=>{const b=root.querySelector(s);return !!b&&!b.disabled;};
          return {hp:m?Number(m[1])/Number(m[2]):null,potion:ready('[data-testid="use-potion"]'),
            heal:ready('[data-paladin-ability="healingLight"]'),shield:ready('[data-paladin-ability="divineShield"]'),
            shieldActive:!!root.querySelector('.health-meter .resource-label')};
        });
        if(vitals.hp===null)throw Error('Missing visible health meter '+species);
        let key;
        if(vitals.hp<.72&&vitals.potion)key='q';
        else if(vitals.hp<.85&&vitals.heal)key='4';
        else if(vitals.hp<.94&&!vitals.shieldActive&&vitals.shield)key='3';
        if(!key)return false;
        defensiveActions++;await page.keyboard.press(key);
        return true;
      };
      const move=async goal=>{
        const points=await project([goal]);
        if(!points.length)throw Error('Natural route ground not exposed '+JSON.stringify({species,hero:await hero(),goal}));
        await page.mouse.click(points[0].x,points[0].y,{button:'middle'});
      };
      // Clear intervening ordinary hostiles rather than kite several groups
      // into a new encounter. Use only HUD attacks and ordinary skill keys.
      const nearbyHostile=()=>roster.locator('button[data-enemy-alive="true"]:not(.bossTarget)').evaluateAll(buttons=>
        buttons.map(b=>({id:b.dataset.enemyId,distance:Number(b.dataset.enemyDistance)}))
          .filter(x=>Number.isFinite(x.distance)&&x.distance<=165).sort((a,b)=>a.distance-b.distance)[0]??null);
      const clearApproach=async()=>{
        const first=await nearbyHostile();
        if(!first||ids.has(first.id))return;
        if(++cleared>18)throw Error('Approach combat budget exhausted '+species);
        const deadline=Date.now()+35000;
        const target=roster.locator('button[data-enemy-id="'+first.id+'"]');
        let resumeAt=0,lastAttack=0;
        while(Date.now()<deadline){
          const seen=await nearestLive();
          if(seen&&seen.distance<=160)return;
          if(await target.count()===0||await target.getAttribute('data-enemy-alive',{timeout:1500})==='false')return;
          if(await defend()){resumeAt=Date.now()+800;}
          else if(Date.now()>=resumeAt){
            const selected=await target.getAttribute('aria-pressed');
            if(selected!=='true'||Date.now()-lastAttack>4500){
              // The roster is continuously re-sorted during combat. Use the
              // button's native keyboard activation rather than racing its
              // screen coordinates. A transient disappearance is retriable.
              if(await target.isEnabled()){
                try{
                  await target.press('Enter',{timeout:1500});
                  lastAttack=Date.now();
                }catch(error){
                  if(error.name!=='TimeoutError')throw error;
                  await assertAlive();
                }
              }
            }else{
              const skills=await game.evaluate(root=>{
                const ready=s=>{const b=root.querySelector(s);return !!b&&!b.disabled;};
                return {smite:ready('[data-paladin-ability="smite"]'),strike:ready('[data-paladin-ability="holyStrike"]')};
              });
              if(skills.smite||skills.strike){await page.keyboard.press(skills.smite?'6':'2');resumeAt=Date.now()+800;}
            }
          }
          await page.waitForTimeout(140);
        }
        throw Error('Approach hostile not cleared '+first.id+' for '+species);
      };
      let steps=0;
      // Travel on exposed canvas ground in bounded segments of the real
      // generated route, using the same middle-click movement as WG8 campaign.
      for(const end of plan.path){
        while(distance(await hero(),end)>18){
          if(++steps>100)throw Error('Natural approach budget exceeded '+species);
          await defend();
          await clearApproach();
          const seen=await nearestLive();
          if(seen&&seen.distance<=160)break;
          const from=await hero(),d=distance(from,end);
          const scale=Math.min(1,90/d);
          const goal={x:from.x+(end.x-from.x)*scale,y:from.y+(end.y-from.y)*scale};
          await move(goal);
          await expect.poll(async()=>{
            const near=await nearestLive();
            if(near&&near.distance<=160||distance(await hero(),goal)<18)return true;
            const blocker=await nearbyHostile();
            // Return to the outer loop to fight instead of accumulating aggro.
            if(blocker&&!ids.has(blocker.id))return true;
            if(await defend()){await page.waitForTimeout(300);await move(goal);}
            return false;
          },{timeout:10000,intervals:[120,180,250],message:'Reach next visible ground point '+species}).toBe(true);
        }
        const seen=await nearestLive();if(seen&&seen.distance<=160)break;
      }
      const near=await nearestLive();
      if(!near||near.distance>200)throw Error('No living target near real hero '+JSON.stringify({species,near,hero:await hero()}));
      // Require actual renderer hit-testing on the desired species. Search
      // around the real player and original spawn while units may pursue.
      // No synthetic focus, direct command, or state mutation.
      let found=null,captureAttempts=0;
      const isSpecies=focus=>focus?.startsWith('enemy/')&&ids.has(focus.slice(6));
      const readFocus=()=>canvas.evaluate(e=>({focus:e.dataset.focusedWorldObject,label:e.dataset.enemyHover}));
      // A screenshot is not an instantaneous DOM read: a pursuing foe can
      // leave the pointer during encoding. Only retain a capture bracketed
      // by the same species-specific focus AND label. Retry real input,
      // never freeze or alter the game to manufacture evidence.
      const capture=async(point)=>{
        const before=await readFocus();
        if(!isSpecies(before.focus)||!before.label)return null;
        captureAttempts++;
        const box=await canvas.boundingBox();
        if(!box)return null;
        // Page clip avoids the extra element stability/scroll wait.
        const png=await page.screenshot({clip:box,timeout:5000});
        const after=await readFocus();
        if(after.focus!==before.focus||after.label!==before.label)return null;
        await writeFile(output+'/live-'+species+'.png',png);
        return {...before,point};
      };
      for(let pass=0;pass<5&&!found;pass++){
        const player=await hero();
        const samples=[];
        for(const center of [player,plan.member.spawn]){
          for(const radius of [0,18,35,55,70,105,140,175])for(let i=0;i<(radius?12:1);i++){
            const angle=i*Math.PI/6;
            samples.push({x:center.x+radius*Math.cos(angle),y:center.y+radius*Math.sin(angle),h:22});
          }
        }
        const targets=await project(samples);
        for(const [index,point] of targets.entries()){
          if(index%4===0)await defend();
          await page.mouse.move(point.x,point.y);
          await page.waitForTimeout(35);
          const {focus}=await readFocus();
          if(!isSpecies(focus))continue;
          found=await capture(point);
          if(found)break;
          // Reacquire close to the last actual hit rather than repeat a
          // complete scan whenever a moving actor crosses the pointer.
          for(const [dx,dy] of [[0,0],[4,0],[-4,0],[0,4],[0,-4],[8,0],[-8,0],[0,8],[0,-8]]){
            await defend();
            const p={x:point.x+dx,y:point.y+dy};
            await page.mouse.move(p.x,p.y);
            await page.waitForTimeout(35);
            found=await capture(p);
            if(found)break;
          }
          if(found)break;
        }
        await assertAlive();
      }
      if(!found)throw Error('No stable real '+species+' capture: '+JSON.stringify({near,hero:await hero(),captureAttempts}));
      if(errors.length)throw Error(errors.join('\n'));
      results.push({species,seed,steps,defensiveActions,cleared,captureAttempts,near,focus:found.focus,label:found.label,hero:await hero()});
      console.log('WG8_LIVE_HUMANOID '+JSON.stringify(results.at(-1)));
      await writeFile(output+'/live-encounters.json',JSON.stringify(results,null,2));
    }catch(error){
      await page.screenshot({path:output+'/live-'+species+'-failure.png'}).catch(()=>{});
      failures.push({species,error:String(error)});
      console.error('WG8_LIVE_HUMANOID_FAILURE '+JSON.stringify(failures.at(-1)));
      await writeFile(output+'/live-failures.json',JSON.stringify(failures,null,2));
    }finally{await page.close();}
  }
  if(failures.length)throw Error('Live material acceptance incomplete: '+failures.map(f=>f.species).join(', '));
}finally{await browser.close();}
