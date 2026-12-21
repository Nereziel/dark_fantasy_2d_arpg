// MIT — diagnostic only, never inject actors or mutate simulation state.
import {chromium,expect} from '@playwright/test';
import {mkdir,writeFile} from 'node:fs/promises';
const output='humanoid-material-evidence';
await mkdir(output,{recursive:true});
const browser=await chromium.launch();
const seeds=[2246822507,2226111526,2322765007];
const results=[],failures=[];
const speciesList=['skeleton','banditFighter','cultMage','zombie','wraith'];
const requested=process.env.WG8_LIVE_SPECIES;
if(requested&&!speciesList.includes(requested))throw Error('Unknown live species '+requested);
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
try{
  for(const species of requested?[requested]:speciesList){
    const nearLimit=['cultMage','wraith'].includes(species)?310:190;
    const page=await browser.newPage({viewport:{width:1600,height:1000}});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    try{
      // Rank actual walkable approach routes, not Euclidean spawn distance.
      // All maps are generated normally, before any real character is created.
      // A bounded second set of seeds is only used when the accepted set has
      // no reasonably short approach. No actor or save state is injected.
      await page.goto('http://127.0.0.1:4174/monster-material-gallery.html');
      const chosen=await page.evaluate(async({seeds,species,nearLimit})=>{
        const {buildWg8Wilderness}=await import('/src/game/world/wg8Wilderness.ts');
        const {createZoneNavigation}=await import('/src/game/world/navigation.ts');
        const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
        const length=(start,path)=>path.reduce((n,p,i)=>n+dist(i?path[i-1]:start,p),0);
        const ranked=[],rejected=[];
        const inspect=seed=>{
          try{
            const world=buildWg8Wilderness(seed),pop=world.regionManifest.population,start=world.layout.camp;
            const nav=createZoneNavigation(world.terrain,world.layout.obstacles);
            const members=[pop.starter,...pop.ordinaryGroups].flatMap(g=>g.members).filter(m=>m.type===species);
            const nearest=[...members].sort((a,b)=>dist(start,a.spawn)-dist(start,b.spawn)||a.id.localeCompare(b.id)).slice(0,8);
            const goals=[];
            for(const member of nearest){
              const theta=Math.atan2(start.y-member.spawn.y,start.x-member.spawn.x);
              for(const offset of [0,Math.PI/4,-Math.PI/4,Math.PI/2,-Math.PI/2]){
                const r=nearLimit*.68;
                const goal={x:member.spawn.x+r*Math.cos(theta+offset),y:member.spawn.y+r*Math.sin(theta+offset)};
                if(nav.canOccupy(goal)&&nav.hasLineOfSight(goal,member.spawn,world.layout.obstacles))goals.push({member,goal});
              }
              goals.push({member,goal:member.spawn});
            }
            goals.sort((a,b)=>dist(start,a.goal)-dist(start,b.goal)||a.member.id.localeCompare(b.member.id));
            let best=null;
            for(const {member,goal} of goals.slice(0,18)){
              if(best&&dist(start,goal)>=best.length)continue;
              const path=nav.findMovementPath(start,goal);
              if(!path.length)continue;
              const cost=length(start,path);
              if(!best||cost<best.length)best={seed,start,member,goal,path,length:cost,ids:members.map(m=>m.id)};
            }
            if(best)ranked.push(best);else rejected.push({seed,error:'No reachable natural approach'});
          }catch(error){rejected.push({seed,error:String(error)});}
        };
        for(const seed of seeds)inspect(seed);
        if(!ranked.length||Math.min(...ranked.map(p=>p.length))>1800){
          for(const seed of seeds.map(s=>(s+1)>>>0))inspect(seed);
        }
        ranked.sort((a,b)=>a.length-b.length||a.seed-b.seed);
        if(!ranked.length)throw Error('No natural reachable '+species+' '+JSON.stringify(rejected));
        return {...ranked[0],alternatives:ranked.map(p=>({seed:p.seed,length:p.length,id:p.member.id})),rejected};
      },{seeds,species,nearLimit});
      const seed=chosen.seed;
      console.log('WG8_LIVE_HUMANOID_PREFLIGHT '+JSON.stringify({species,seed,alternatives:chosen.alternatives,rejected:chosen.rejected}));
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
      // Replan only from the actual spawn if it differs from the preflight
      // camp point. Navigation remains the public deterministic world query.
      const replan=async(from,goal)=>page.evaluate(async({seed,from,goal})=>{
        const {buildWg8Wilderness}=await import('/src/game/world/wg8Wilderness.ts');
        const {createZoneNavigation}=await import('/src/game/world/navigation.ts');
        const world=buildWg8Wilderness(seed);
        const nav=createZoneNavigation(world.terrain,world.layout.obstacles);
        return nav.findMovementPath(from,goal);
      },{seed,from,goal});
      const plan={...chosen,path:distance(start,chosen.start)<1?chosen.path:await replan(start,chosen.goal)};
      if(!plan.path.length)throw Error('Natural selected approach unreachable from actual hero');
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
          if(seen&&seen.distance<=nearLimit)return;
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
      let steps=0,reroutes=0,found=null,captureAttempts=0;
      const isSpecies=focus=>focus?.startsWith('enemy/')&&ids.has(focus.slice(6));
      const readFocus=()=>canvas.evaluate(e=>({
        focus:e.dataset.focusedWorldObject,label:e.dataset.enemyHover,
        alive:globalThis.__wg8MaterialResidents?.some(r=>'enemy/'+r.id===e.dataset.focusedWorldObject)??false
      }));
      // Use read-only positions of the actual live resident sprites, observed
      // immediately after the renderer draws them. Never set hover or focus
      // directly. Every accepted screenshot still requires ordinary mouse
      // input and matching living ID + real renderer label before and after.
      const livePoints=()=>canvas.evaluate((e,{ids,nearLimit})=>{
        const rect=e.getBoundingClientRect();
        const [ox,oy]=e.dataset.projectionOrigin.split(',').map(Number);
        const [sx,sy]=e.dataset.cameraViewOrigin.split(',').map(Number);
        const z=Number(e.dataset.cameraZoom),kx=z*rect.width/e.width,ky=z*rect.height/e.height;
        const state=document.querySelector('.game-screen');
        const hx=Number(state?.getAttribute('data-player-x')),hy=Number(state?.getAttribute('data-player-y'));
        const residents=globalThis.__wg8MaterialResidents;
        if(!Array.isArray(residents))throw Error('Missing read-only renderer resident observation');
        return residents.filter(r=>ids.includes(r.id)&&Math.hypot(r.x-hx,r.y-hy)<=nearLimit)
          .sort((a,b)=>Math.hypot(a.x-hx,a.y-hy)-Math.hypot(b.x-hx,b.y-hy)||a.id.localeCompare(b.id))
          .slice(0,3).flatMap(r=>[25,36,14].map(h=>({id:r.id,
            x:rect.left+(ox+r.x-r.y-sx)*kx,y:rect.top+(oy+(r.x+r.y)/2-sy-h)*ky})))
          .filter(p=>document.elementFromPoint(p.x,p.y)===e);
      },{ids:plan.ids,nearLimit});
      const capture=async(point)=>{
        const before=await readFocus();
        if(!before.alive||before.focus!=='enemy/'+point.id||!isSpecies(before.focus)||!before.label)return null;
        captureAttempts++;
        const box=await canvas.boundingBox();
        if(!box)return null;
        const png=await page.screenshot({clip:box,timeout:5000});
        const after=await readFocus();
        if(!after.alive||after.focus!==before.focus||after.label!==before.label)return null;
        await writeFile(output+'/live-'+species+'.png',png);
        return {...before,point};
      };
      const tryCapture=async(passes=2)=>{
        for(let pass=0;pass<passes;pass++){
          await defend();
          const points=await livePoints();
          for(const [index,point] of points.entries()){
            if(index%3===0)await assertAlive();
            await page.mouse.move(point.x,point.y);
            await page.waitForTimeout(85);
            const shot=await capture(point);
            if(shot)return shot;
          }
        }
        return null;
      };
      // Travel on exposed canvas ground in bounded segments of a real
      // generated route. Prefer immediate real capture at natural range;
      // don't force casters to close to melee distance. If movement stalls,
      // recompute from the actual current position rather than fake a move.
      let route=plan.path;
      const retryRoute=async()=>{
        if(++reroutes>3)throw Error('Natural approach reroute budget exceeded '+species);
        const from=await hero();
        const next=await replan(from,plan.goal);
        if(!next.length)throw Error('No remaining natural approach '+species);
        route=next;
      };
      let routeIndex=0;
      while(routeIndex<route.length&&!found){
        const end=route[routeIndex];
        if(distance(await hero(),end)<=18){routeIndex++;continue;}
        if(++steps>120)throw Error('Natural approach budget exceeded '+species);
        await defend();
        let triedNear=false;
        const seen=await nearestLive();
        if(seen&&seen.distance<=nearLimit){
          triedNear=true;
          found=await tryCapture();
          if(found)break;
        }
        await clearApproach();
        const afterClear=await nearestLive();
        if(!triedNear&&afterClear&&afterClear.distance<=nearLimit){
          triedNear=true;
          found=await tryCapture();
          if(found)break;
        }
        const from=await hero(),d=distance(from,end);
        if(d<=18){routeIndex++;continue;}
        const scale=Math.min(1,90/d);
        const goal={x:from.x+(end.x-from.x)*scale,y:from.y+(end.y-from.y)*scale};
        try{
          await move(goal);
          await expect.poll(async()=>{
            if(distance(await hero(),goal)<18)return true;
            const near=await nearestLive();
            // Pause the move for a genuine exposed resident, not merely a
            // roster entry outside the current view.
            if(!triedNear&&near&&near.distance<=nearLimit&&(await livePoints()).length)return true;
            const blocker=await nearbyHostile();
            if(!triedNear&&blocker&&!ids.has(blocker.id))return true;
            if(await defend()){await page.waitForTimeout(250);await move(goal);}
            return false;
          },{timeout:10000,intervals:[120,180,250],message:'Reach next visible ground point '+species}).toBe(true);
        }catch(error){
          await assertAlive();
          if(!/Timeout|Reach next visible ground point|Natural route ground not exposed/.test(String(error)))throw error;
          await retryRoute();routeIndex=0;
        }
      }
      if(!found)found=await tryCapture(6);
      const near=await nearestLive();
      if(!found)throw Error('No stable real '+species+' capture: '+JSON.stringify({near,hero:await hero(),captureAttempts,reroutes}));
      await assertAlive();
      if(errors.length)throw Error(errors.join('\n'));
      results.push({species,seed,steps,reroutes,pathLength:plan.length,defensiveActions,cleared,captureAttempts,near,focus:found.focus,label:found.label,hero:await hero()});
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
