import { openCharacterCreation, enterWorld } from './character-menu';
// GPL-3.0-only — actual isometric canvas picking, no debug commands or injected loot.
import { test, expect } from '@playwright/test';
import { CRYPT_GATE, CRYPT_EXIT } from '../../src/game/world/generator';
import { isoGroundPoint } from './iso-input';

test('canvas portal picking enters the crypt and returns to camp', async ({ page }) => {
  test.setTimeout(60000);
  const root=Number(process.env.ACT_I_PORTAL_REPRO_SEED??3197815476);
  if(!Number.isSafeInteger(root)||root<0||root>0xffffffff)throw new RangeError('Invalid portal replay root');
  await page.addInitScript(seed=>{
    const random=crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues=(buffer=>{
      if(buffer instanceof Uint32Array&&buffer.length===1){buffer[0]=seed;return buffer;}
      return random(buffer);
    }) as typeof crypto.getRandomValues;
  },root);
  const errors:string[]=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto('./?view=iso');
  await page.locator('#menu-language').selectOption('en');
  await openCharacterCreation(page);
  await enterWorld(page);
  const canvas = page.locator('canvas[data-renderer="isometric-preview"]');
  const game = page.locator('.game-screen');
  const seed = await game.getAttribute('data-world-seed');
  expect(seed).toBe(String(root));
  const evidence=async(stage:string,point?:{x:number;y:number})=>{
    const render=await canvas.evaluate(node=>{
      const element=node as HTMLCanvasElement;
      return {data:{...element.dataset},cursor:element.style.cursor,
        rect:element.getBoundingClientRect().toJSON()};
    });
    const hero=await game.evaluate(node=>({...((node as HTMLElement).dataset)}));
    const hit=point?await page.evaluate(p=>{
      const element=document.elementFromPoint(p.x,p.y);
      return element?{tag:element.tagName,classes:String(element.className),id:element.id}:null;
    },point):null;
    // Do not change selection or retry the failed click. Diagnostics only.
    console.log('WG8_PORTAL_REPRO '+JSON.stringify({root,stage,point,hero,
      renderer:{zone:render.data.renderZone,cameraOrigin:render.data.cameraOrigin,
        cameraViewOrigin:render.data.cameraViewOrigin,cameraZoom:render.data.cameraZoom,
        focus:render.data.focusedWorldObject,cursor:render.cursor,
        bounds:render.data.areaBounds,rect:render.rect},hit,errors}));
  };
  // Approach via an exposed waypoint before selecting the portal, since
  // the side HUD may cover the entrance from the original camp spawn.
  const approach = await isoGroundPoint(canvas, { x: 545, y: 430 });
  await page.mouse.click(approach.x, approach.y, { button: 'middle' });
  await expect.poll(async () => Number(await game.getAttribute('data-player-x')), { timeout: 8000 }).toBeGreaterThan(520);
  const entrance = await isoGroundPoint(canvas, CRYPT_GATE);
  await page.mouse.move(entrance.x, entrance.y);
  await expect(canvas).toHaveCSS('cursor', 'pointer');
  await page.mouse.click(entrance.x, entrance.y);
  await expect(game).toHaveAttribute('data-zone', 'crypt', { timeout: 20000 });
  await expect(page.locator('.dungeon-panel')).toContainText('The Hollow King');
  // Wait for the zone-specific ground rebuild rather than clicking the old camera.
  await expect(canvas).toHaveAttribute('data-render-zone', 'crypt');
  // Probe the visible upright arch (54x59 projected units), rather than
  // assuming its foot cannot be overlapped by a nearer enemy or wall.
  // Read the actual resolved focus, not merely a generic pointer cursor.
  // No extra commands, hidden simulation inspection or repeated clicks.
  let exit:{x:number;y:number}|undefined;
  const samples=[{dx:0,height:0},{dx:0,height:25},{dx:0,height:42},
    {dx:-15,height:30},{dx:15,height:30},{dx:-15,height:12},{dx:15,height:12}];
  for(const sample of samples){
    const world={x:CRYPT_EXIT.x-sample.height+sample.dx/2,
      y:CRYPT_EXIT.y-sample.height-sample.dx/2};
    const point=await isoGroundPoint(canvas,world);
    await page.mouse.move(point.x,point.y);
    // Focus is emitted by the production label update at <=100ms intervals.
    // Wait for that observation, not for the enemy or player to move.
    await page.waitForTimeout(300);
    await evidence('probe '+JSON.stringify(sample),point);
    if(await canvas.getAttribute('data-focused-world-object')==='object/crypt-portal'&&
      await canvas.evaluate(node=>(node as HTMLElement).style.cursor)==='pointer'){
      exit=point;
      break;
    }
  }
  expect(exit,'visible portal arch has no selectable point').toBeDefined();
  await page.mouse.click(exit!.x,exit!.y);
  try{
    await expect(game).toHaveAttribute('data-zone', 'wilderness', { timeout: 20000 });
  }finally{
    await evidence('exit result',exit);
  }
  await expect(game).toHaveAttribute('data-world-seed', seed!);
  await expect(canvas).toHaveAttribute('data-render-zone', 'wilderness');
  await expect(canvas).toHaveAttribute('data-ground-chunks', '24');
});
