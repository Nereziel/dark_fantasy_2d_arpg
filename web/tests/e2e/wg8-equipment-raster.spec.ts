// MIT — isolated V4 visual observation, real WG8 game and real player actions.
import {expect,test} from '@playwright/test';
import {continueGame,openCharacterCreation,saveFromMenu} from './character-menu';
import {campMovementTarget,heroPoint,isoGroundPoint} from './iso-input';
import {observeHeroArmor,observeGroundLoot} from './wg8-equipment-raster';
import type {HeroArmor} from '../../src/game/phaser/heroArmorArt';
import type {HeroHands} from '../../src/game/phaser/heroHandArt';

// V3: Warrior's actual starter helmet, purchased chest armor and the real
// inventory/persistence path. Do not inject a character or alter game rules.
test('WG8 actual hero armor raster through equip and reload',async({page},testInfo)=>{
  test.skip(process.env.VITE_ACT_I_WG8!=='1','Requires actual WG8 build');
  test.setTimeout(180000);
  const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
  await page.setViewportSize({width:1280,height:800});
  await page.addInitScript(()=>{
    const random=crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues=(buffer=>{
      if(buffer instanceof Uint32Array&&buffer.length===1){buffer[0]=2246822507;return buffer;}
      return random(buffer);
    }) as typeof crypto.getRandomValues;
  });
  await page.goto('./');
  await page.locator('#menu-language').selectOption('en');
  await page.evaluate(()=>localStorage.setItem('aether-ruin-world-hud-v2',JSON.stringify({loot:'off',npcNames:false,highlight:false,assistance:true})));
  await openCharacterCreation(page,'Armor appearance');
  await page.getByRole('button',{name:/Warrior/}).click();
  await page.getByRole('button',{name:'Enter the world',exact:true}).click({timeout:30000});
  const canvas=page.locator('canvas[data-renderer="isometric-preview"]');
  await expect(canvas).toHaveAttribute('data-area-bounds','8580,5460',{timeout:30000});
  await expect(page.locator('.game-screen')).toHaveAttribute('data-world-seed','2246822507');
  const key=(armor:string)=>new RegExp('^ar-hero-WARRIOR-SWORD-empty-'+armor+'(s|se|e|ne|n)$');
  const plain=key(''),helmet=key('armor-helm-empty-'),chest=key('armor-empty-hauberk-'),both=key('armor-helm-hauberk-');
  const states:Record<string,HeroArmor>={
    'warrior-starter-helmet':{helmet:'helm',chest:'empty'},
    'warrior-no-armor':{helmet:'empty',chest:'empty'},
    'warrior-chest-only':{helmet:'empty',chest:'hauberk'},
    'warrior-full-armor':{helmet:'helm',chest:'hauberk'},
    'warrior-after-movement':{helmet:'helm',chest:'hauberk'},
    'warrior-restored-armor':{helmet:'helm',chest:'hauberk'},
    'warrior-armor-removed':{helmet:'empty',chest:'empty'}
  };
  const capture=async(stage:string)=>{
    const armor=states[stage];if(!armor)throw Error('Missing expected stage '+stage);
    await page.locator('.game-header').hover();
    await observeHeroArmor(page,canvas,testInfo,stage,'WARRIOR',{main:'SWORD',off:'empty'},armor);
  };
  const openInventory=async()=>{
    await page.getByRole('button',{name:'Inventory (I)',exact:true}).click();
    const modal=page.getByRole('dialog',{name:'Inventory & Equipment'});
    await expect(modal).toBeVisible();
    return modal;
  };
  const close=async(modal:Awaited<ReturnType<typeof openInventory>>)=>
    modal.getByRole('button',{name:'Close',exact:true}).click();
  await expect(canvas).toHaveAttribute('data-hero-hand-art',helmet);
  await capture('warrior-starter-helmet');
  const initial=await openInventory();
  const starter=initial.locator('[data-equipment-slot="HELMET"]');
  const bagHelm=initial.locator('[data-bag-index="20"]');
  const helmId=await starter.getAttribute('data-item-id');
  expect(helmId).toBeTruthy();
  expect(helmId).toMatch(/^starter-/);
  await expect(bagHelm).not.toHaveClass(/occupied/);
  await starter.dragTo(bagHelm);
  await expect(starter).not.toHaveClass(/has-item/);
  await expect(bagHelm).toHaveAttribute('data-item-id',helmId!);
  await close(initial);
  await expect(canvas).toHaveAttribute('data-hero-hand-art',plain);
  await capture('warrior-no-armor');

  await page.getByRole('button',{name:'Browse wares'}).click();
  const merchant=page.getByRole('dialog',{name:'Merchant Bram'});
  await merchant.getByRole('button',{name:'Buy Steel Hauberk',exact:true}).click();
  await merchant.getByRole('button',{name:'Leave',exact:true}).click();
  const modal=await openInventory();
  const bagChest=modal.locator('[data-bag-index="0"]');
  await expect(bagChest).toHaveClass(/occupied/);
  const chestId=await bagChest.getAttribute('data-item-id');
  expect(chestId).toBeTruthy();
  const chestSlot=modal.locator('[data-equipment-slot="CHEST"]');
  await bagChest.dragTo(chestSlot);
  await expect(chestSlot).toHaveAttribute('data-item-id',chestId!);
  await close(modal);
  await expect(canvas).toHaveAttribute('data-hero-hand-art',chest);
  await capture('warrior-chest-only');

  const withHelmet=await openInventory();
  await withHelmet.locator('[data-bag-index="20"]').dragTo(withHelmet.locator('[data-equipment-slot="HELMET"]'));
  await expect(withHelmet.locator('[data-equipment-slot="HELMET"]')).toHaveAttribute('data-item-id',helmId!);
  await close(withHelmet);
  await expect(canvas).toHaveAttribute('data-hero-hand-art',both);
  await capture('warrior-full-armor');
  const before=await heroPoint(page);
  const target=await campMovementTarget(page,canvas);
  await page.mouse.click(target.x,target.y);
  await expect.poll(async()=>{
    const next=await heroPoint(page);
    return Math.hypot(next.x-before.x,next.y-before.y);
  },{timeout:10000}).toBeGreaterThan(20);
  await expect(canvas).toHaveAttribute('data-hero-hand-art',both);
  await capture('warrior-after-movement');

  await saveFromMenu(page);
  await page.reload();
  await continueGame(page);
  await expect(canvas).toHaveAttribute('data-area-bounds','8580,5460');
  await expect(canvas).toHaveAttribute('data-hero-hand-art',both);
  await capture('warrior-restored-armor');
  const restored=await openInventory();
  const restoredHelm=restored.locator('[data-equipment-slot="HELMET"]');
  const restoredChest=restored.locator('[data-equipment-slot="CHEST"]');
  await expect(restoredHelm).toHaveAttribute('data-item-id',helmId!);
  await expect(restoredChest).toHaveAttribute('data-item-id',chestId!);
  await restoredChest.dragTo(restored.locator('[data-bag-index="17"]'));
  await expect(restoredChest).not.toHaveClass(/has-item/);
  await expect(restored.locator('[data-bag-index="17"]')).toHaveAttribute('data-item-id',chestId!);
  await close(restored);
  await expect(canvas).toHaveAttribute('data-hero-hand-art',helmet);
  const finalModal=await openInventory();
  await finalModal.locator('[data-equipment-slot="HELMET"]').dragTo(finalModal.locator('[data-bag-index="20"]'));
  await expect(finalModal.locator('[data-bag-index="20"]')).toHaveAttribute('data-item-id',helmId!);
  await close(finalModal);
  await expect(canvas).toHaveAttribute('data-hero-hand-art',plain);
  await capture('warrior-armor-removed');
  expect(errors).toEqual([]);
});


test('WG8 actual ground weapon, armor and pouch raster and direct canvas pickup',async({page},info)=>{
  test.skip(process.env.VITE_ACT_I_WG8!=='1','Requires actual WG8 build');
  test.setTimeout(180000);
  const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
  await page.setViewportSize({width:1280,height:800});
  await page.addInitScript(()=>{
    const random=crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues=(buffer=>{
      if(buffer instanceof Uint32Array&&buffer.length===1){buffer[0]=2246822507;return buffer;}
      return random(buffer);
    }) as typeof crypto.getRandomValues;
  });
  await page.goto('./');
  await page.locator('#menu-language').selectOption('en');
  // Assistance exposes actual drop identity and world position. Labels and
  // hover highlights are disabled so we measure and click the object itself.
  await page.evaluate(()=>localStorage.setItem('aether-ruin-world-hud-v2',JSON.stringify({loot:'off',npcNames:false,highlight:false,assistance:true})));
  await openCharacterCreation(page,'Loot appearance');
  await page.getByRole('button',{name:/Warrior/}).click();
  await page.getByRole('button',{name:'Enter the world',exact:true}).click({timeout:30000});
  const canvas=page.locator('canvas[data-renderer="isometric-preview"]');
  await expect(canvas).toHaveAttribute('data-area-bounds','8580,5460',{timeout:30000});
  await expect(page.locator('.game-screen')).toHaveAttribute('data-world-seed','2246822507');
  await expect(canvas).toHaveAttribute('data-hero-hand-art',/^ar-hero-WARRIOR-SWORD-empty-armor-helm-empty-/);
  await page.getByRole('button',{name:'Browse wares'}).click();
  const merchant=page.getByRole('dialog',{name:'Merchant Bram'});
  await merchant.getByRole('button',{name:'Buy Studded War Belt',exact:true}).click();
  await merchant.getByRole('button',{name:'Leave',exact:true}).click();
  const openInventory=async()=>{
    await page.getByRole('button',{name:'Inventory (I)',exact:true}).click();
    const modal=page.getByRole('dialog',{name:'Inventory & Equipment'});
    await expect(modal).toBeVisible();
    return modal;
  };
  const close=async(modal:Awaited<ReturnType<typeof openInventory>>)=>
    modal.getByRole('button',{name:'Close',exact:true}).click();
  const initial=await openInventory();
  for(const [slot,index] of [['MAIN_HAND',20],['HELMET',21]] as const){
    const equipped=initial.locator('[data-equipment-slot="'+slot+'"]');
    const bag=initial.locator('[data-bag-index="'+index+'"]');
    const id=await equipped.getAttribute('data-item-id');
    expect(id).toMatch(/^starter-/);
    await expect(bag).not.toHaveClass(/occupied/);
    await equipped.dragTo(bag);
    await expect(bag).toHaveAttribute('data-item-id',id!);
    await expect(equipped).not.toHaveClass(/has-item/);
  }
  const fixtures=await Promise.all(([['sword',20],['helmet',21],['pouch',0]] as const).map(async([kind,index])=>{
    const id=await initial.locator('[data-bag-index="'+index+'"]').getAttribute('data-item-id');
    expect(id).toBeTruthy();return {kind,id:id!};
  }));
  await close(initial);
  for(const {kind,id} of fixtures){
    const inventory=await openInventory();
    const item=inventory.locator('.bag-slot[data-item-id="'+id+'"]');
    await expect(item).toHaveCount(1);
    await item.click();
    const inspector=inventory.getByTestId('item-inspector');
    await expect(inspector).toHaveAttribute('data-inspected-item-id',id);
    await inspector.getByRole('button',{name:'Drop',exact:true}).click();
    await expect(item).toHaveCount(0);
    await close(inventory);
    const drop=page.getByTestId('nearby-loot').locator('[data-loot-item-id="'+id+'"]');
    await expect(drop).toBeVisible();
    const dropId=await drop.getAttribute('data-loot-id');
    expect(dropId).toBeTruthy();
    const foot=await drop.evaluate(node=>({x:Number(node.getAttribute('data-loot-x')),y:Number(node.getAttribute('data-loot-y'))}));
    expect(Number.isFinite(foot.x)&&Number.isFinite(foot.y)).toBe(true);
    const target=await campMovementTarget(page,canvas);
    await page.mouse.click(target.x,target.y);
    // Drops are placed at the hero's feet by the real inventory action.
    // Move away to expose the silhouette; do not inject new coordinates.
    await expect.poll(async()=>{
      const p=await heroPoint(page);return Math.hypot(p.x-foot.x,p.y-foot.y);
    },{timeout:10000}).toBeGreaterThan(35);
    await page.locator('.game-header').hover();
    await expect(canvas).toHaveAttribute('data-loot-labels','0');
    await observeGroundLoot(page,canvas,info,'ground-'+kind,foot,kind);
    const pickup=await isoGroundPoint(canvas,foot);
    await page.mouse.move(pickup.x,pickup.y);
    await expect(canvas).toHaveAttribute('data-focused-world-object','loot/'+dropId);
    await expect(canvas).toHaveCSS('cursor','grab');
    // Real canvas input, not the nearby list shortcut or a text label.
    await page.mouse.click(pickup.x,pickup.y);
    await expect(drop).toHaveCount(0,{timeout:15000});
    const recovered=await openInventory();
    await expect(recovered.locator('.bag-slot[data-item-id="'+id+'"]')).toHaveCount(1);
    await close(recovered);
  }
  expect(errors).toEqual([]);
});


// V4: confirm that real held equipment, not merely a texture identifier,
// appears in the composited scene. Paladin starts with mace/shield, then
// removes and replaces the actual items through the regular inventory UI.
test('WG8 actual hand equipment raster through equip and reload',async({page},info)=>{
  test.skip(process.env.VITE_ACT_I_WG8!=='1','Requires actual WG8 build');
  test.setTimeout(180000);
  const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
  await page.setViewportSize({width:1280,height:800});
  await page.addInitScript(()=>{
    const random=crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues=(buffer=>{
      if(buffer instanceof Uint32Array&&buffer.length===1){buffer[0]=2246822507;return buffer;}
      return random(buffer);
    }) as typeof crypto.getRandomValues;
  });
  await page.goto('./');
  await page.locator('#menu-language').selectOption('en');
  await page.evaluate(()=>localStorage.setItem('aether-ruin-world-hud-v2',JSON.stringify({loot:'off',npcNames:false,highlight:false,assistance:true})));
  await openCharacterCreation(page,'Hand appearance');
  await page.getByRole('button',{name:/Paladin/}).click();
  await page.getByRole('button',{name:'Enter the world',exact:true}).click({timeout:30000});
  const canvas=page.locator('canvas[data-renderer="isometric-preview"]');
  await expect(canvas).toHaveAttribute('data-area-bounds','8580,5460',{timeout:30000});
  await expect(page.locator('.game-screen')).toHaveAttribute('data-world-seed','2246822507');
  const capture=async(stage:string,hands:HeroHands)=>{
    await expect(canvas).toHaveAttribute('data-hero-hand-art',new RegExp('^ar-hero-PALADIN-'+hands.main+'-'+hands.off+'-(s|se|e|ne|n)$'));
    await page.locator('.game-header').hover();
    await observeHeroArmor(page,canvas,info,stage,'PALADIN',hands,{helmet:'empty',chest:'empty'},true);
  };
  const openInventory=async()=>{
    await page.getByRole('button',{name:'Inventory (I)',exact:true}).click();
    const modal=page.getByRole('dialog',{name:'Inventory & Equipment'});
    await expect(modal).toBeVisible();
    return modal;
  };
  const close=async(modal:Awaited<ReturnType<typeof openInventory>>)=>
    modal.getByRole('button',{name:'Close',exact:true}).click();
  await capture('paladin-starter',{main:'MACE',off:'SHIELD'});
  const main=await openInventory();
  await expect(main.locator('[data-equipment-slot="MAIN_HAND"]')).toHaveAttribute('data-item-id','starter-paladin-main_hand');
  await main.locator('[data-equipment-slot="MAIN_HAND"]').dragTo(main.locator('[data-bag-index="20"]'));
  await expect(main.locator('[data-bag-index="20"]')).toHaveAttribute('data-item-id','starter-paladin-main_hand');
  await close(main);
  await capture('paladin-shield-only',{main:'empty',off:'SHIELD'});
  const off=await openInventory();
  await expect(off.locator('[data-equipment-slot="OFF_HAND"]')).toHaveAttribute('data-item-id','starter-paladin-off_hand');
  await off.locator('[data-equipment-slot="OFF_HAND"]').dragTo(off.locator('[data-bag-index="21"]'));
  await expect(off.locator('[data-bag-index="21"]')).toHaveAttribute('data-item-id','starter-paladin-off_hand');
  await close(off);
  await capture('paladin-unarmed',{main:'empty',off:'empty'});

  await page.getByRole('button',{name:'Browse wares'}).click();
  const merchant=page.getByRole('dialog',{name:'Merchant Bram'});
  await merchant.getByRole('button',{name:'Buy Tempered Broadsword',exact:true}).click();
  await merchant.getByRole('button',{name:'Leave',exact:true}).click();
  const bought=await openInventory();
  const bag=bought.locator('[data-bag-index="0"]');
  const id=await bag.getAttribute('data-item-id');
  expect(id).toBeTruthy();expect(id).not.toMatch(/^starter-/);
  await bag.dragTo(bought.locator('[data-equipment-slot="MAIN_HAND"]'));
  await expect(bought.locator('[data-equipment-slot="MAIN_HAND"]')).toHaveAttribute('data-item-id',id!);
  await close(bought);
  await capture('paladin-sword-only',{main:'SWORD',off:'empty'});
  const both=await openInventory();
  await both.locator('[data-bag-index="21"]').dragTo(both.locator('[data-equipment-slot="OFF_HAND"]'));
  await expect(both.locator('[data-equipment-slot="OFF_HAND"]')).toHaveAttribute('data-item-id','starter-paladin-off_hand');
  await close(both);
  await capture('paladin-sword-shield',{main:'SWORD',off:'SHIELD'});
  const before=await heroPoint(page);
  const target=await campMovementTarget(page,canvas);
  await page.mouse.click(target.x,target.y);
  await expect.poll(async()=>{
    const p=await heroPoint(page);return Math.hypot(p.x-before.x,p.y-before.y);
  },{timeout:10000}).toBeGreaterThan(20);
  await capture('paladin-after-movement',{main:'SWORD',off:'SHIELD'});
  await saveFromMenu(page);
  await page.reload();
  await continueGame(page);
  await expect(canvas).toHaveAttribute('data-area-bounds','8580,5460');
  await capture('paladin-restored',{main:'SWORD',off:'SHIELD'});
  const restored=await openInventory();
  await expect(restored.locator('[data-equipment-slot="MAIN_HAND"]')).toHaveAttribute('data-item-id',id!);
  await expect(restored.locator('[data-equipment-slot="OFF_HAND"]')).toHaveAttribute('data-item-id','starter-paladin-off_hand');
  await expect(restored.locator('[data-bag-index="20"]')).toHaveAttribute('data-item-id','starter-paladin-main_hand');
  await close(restored);
  expect(errors).toEqual([]);
});
