// MIT — normal menu, production renderer and character persistence on WG8.
import { expect, test } from '@playwright/test';
import { continueGame, enterWorld, openCharacterCreation, saveFromMenu } from './character-menu';
import { campMovementTarget, heroPoint, isoGroundPoint } from './iso-input';

test('WG8 starts from the character menu and completes and saves the starter hunt', async ({ page }) => {
  test.skip(process.env.VITE_ACT_I_WG8 !== '1', 'Requires an opt-in WG8 build');
  test.setTimeout(160_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    const random = crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues = (buffer => {
      if (buffer instanceof Uint32Array && buffer.length === 1) {
        buffer[0] = 2246822507;
        return buffer;
      }
      return random(buffer);
    }) as typeof crypto.getRandomValues;
  });
  await page.goto('./');
  await page.locator('#menu-language').selectOption('en');
  await openCharacterCreation(page, 'WG8 paladin');
  await page.getByRole('button', { name: /Paladin/ }).click();
  await enterWorld(page);
  const game = page.locator('.game-screen');
  const canvas = page.locator('canvas[data-renderer="isometric-preview"]');
  await expect(game).toHaveAttribute('data-world-seed', '2246822507');
  // Same reference root and manifest, with the validated local arrival offset.
  await expect(game).toHaveAttribute('data-player-x', '1528');
  await expect(game).toHaveAttribute('data-player-y', '1828');
  await expect(canvas).toHaveAttribute('data-area-bounds', '8580,5460');
  await expect(canvas).toHaveAttribute('data-enemy-roster-count', '629');

  await page.getByRole('button', { name: 'Speak to the warden' }).click();
  const vesna = page.getByRole('dialog', { name: 'Warden Vesna' });
  await expect(vesna).toBeVisible({ timeout: 15_000 });
  await vesna.getByRole('button', { name: 'Accept quest' }).click();
  await vesna.getByRole('button', { name: 'Leave' }).click();
  const approach = await isoGroundPoint(canvas, { x: 1620, y: 1510 });
  await page.mouse.click(approach.x, approach.y, { button: 'middle' });
  await expect.poll(async () => Number(await game.getAttribute('data-player-y')), {
    timeout: 10_000
  }).toBeLessThan(1700);

  const journal = page.locator('.quest-journal');
  const starterEnemies = ['wolf-3', 'skeleton-2', 'wraith-1'];
  for (const id of starterEnemies) {
    const enemy = page.locator('.enemy-roster [data-enemy-id="' + id + '"]');
    await expect(enemy).toBeEnabled({ timeout: 10_000 });
    await enemy.click();
    await expect(enemy).toHaveAttribute('data-enemy-alive', 'false', { timeout: 18_000 });
  }
  await expect(journal).toContainText('Return to Warden Vesna');
  const groundLoot = page.getByTestId('nearby-loot').locator('[data-loot-id]').first();
  await expect(groundLoot).toBeVisible();
  const lootId = await groundLoot.getAttribute('data-loot-id');
  await groundLoot.click();
  await expect(page.locator('[data-loot-id="' + lootId + '"]')).toHaveCount(0);

  await page.getByRole('button', { name: 'Speak to the warden' }).click();
  await expect(vesna).toBeVisible({ timeout: 15_000 });
  await vesna.getByRole('button', { name: 'Complete quest' }).click();
  await vesna.getByRole('button', { name: 'Leave' }).click();
  await expect(journal).toContainText('Trail of Black Ash');
  await saveFromMenu(page);
  await expect(page.getByRole('status').filter({hasText:'Hero saved'})).toContainText('Hero saved');

  await page.reload();
  await continueGame(page);
  await expect(canvas).toHaveAttribute('data-area-bounds', '8580,5460');
  await expect(game).toHaveAttribute('data-player-x', '1528');
  await expect(game).toHaveAttribute('data-player-y', '1828');
  await expect(journal).toContainText('Trail of Black Ash');
  await page.getByRole('button', { name: 'Speak to the warden' }).click();
  await expect(vesna).toBeVisible({ timeout: 15_000 });
  await expect(vesna.getByRole('button', { name: 'Accept quest' })).toHaveCount(0);
  expect(errors).toEqual([]);
});


// V2: normal shop/inventory/save flow on the released regional build. No
// injected gear, renderer commands or snapshots. The diagnostic names the
// actual sprite texture; screenshots accompany the state checks for review.
for(const fixture of [
  {name:'Tempered Broadsword',slot:'MAIN_HAND',families:'SWORD-empty'},
  {name:'Iron Round Shield',slot:'OFF_HAND',families:'empty-SHIELD'}
] as const){
  test('WG8 equipped hero appearance: '+fixture.name,async({page},testInfo)=>{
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
    await openCharacterCreation(page,'Equipment appearance');
    await page.getByRole('button',{name:/Paladin/}).click();
    await page.getByRole('button',{name:'Enter the world',exact:true}).click({timeout:30000});
    const canvas=page.locator('canvas[data-renderer="isometric-preview"]');
    await expect(canvas).toHaveAttribute('data-area-bounds','8580,5460',{timeout:30000});
    await expect(page.locator('.game-screen')).toHaveAttribute('data-world-seed','2246822507');
    const empty=/^ar-hero-PALADIN-empty-empty-(s|se|e|ne|n)$/;
    const equipped=new RegExp('^ar-hero-PALADIN-'+fixture.families+'-(s|se|e|ne|n)$');
    const capture=async(stage:string)=>testInfo.attach(stage,{body:await canvas.screenshot(),contentType:'image/png'});
    const starter=/^ar-hero-PALADIN-MACE-SHIELD-(s|se|e|ne|n)$/;
    const shieldOnly=/^ar-hero-PALADIN-empty-SHIELD-(s|se|e|ne|n)$/;
    const openInventory=async()=>{
      await page.getByRole('button',{name:'Inventory (I)',exact:true}).click();
      const inventory=page.getByRole('dialog',{name:'Inventory & Equipment'});
      await expect(inventory).toBeVisible();
      return inventory;
    };
    // A real menu-created Paladin has canonical starter gear; the lower-level
    // simulation reset's empty inventory is not the character creation path.
    // Prove the initial texture, then remove both starter items through UI.
    await expect(canvas).toHaveAttribute('data-hero-hand-art',starter);
    await capture('starter-mace-and-shield');
    const initial=await openInventory();
    const starterMain=initial.locator('[data-equipment-slot="MAIN_HAND"]');
    const stashMain=initial.locator('[data-bag-index="20"]');
    await expect(starterMain).toHaveAttribute('data-item-id','starter-paladin-main_hand');
    await expect(stashMain).not.toHaveClass(/occupied/);
    await starterMain.dragTo(stashMain);
    await expect(starterMain).not.toHaveClass(/has-item/);
    await expect(stashMain).toHaveAttribute('data-item-id','starter-paladin-main_hand');
    await initial.getByRole('button',{name:'Close',exact:true}).click();
    await expect(canvas).toHaveAttribute('data-hero-hand-art',shieldOnly);
    await capture('starter-shield-only');

    const second=await openInventory();
    const starterOff=second.locator('[data-equipment-slot="OFF_HAND"]');
    const stashOff=second.locator('[data-bag-index="21"]');
    await expect(starterOff).toHaveAttribute('data-item-id','starter-paladin-off_hand');
    await expect(stashOff).not.toHaveClass(/occupied/);
    await starterOff.dragTo(stashOff);
    await expect(starterOff).not.toHaveClass(/has-item/);
    await expect(stashOff).toHaveAttribute('data-item-id','starter-paladin-off_hand');
    await second.getByRole('button',{name:'Close',exact:true}).click();
    await expect(canvas).toHaveAttribute('data-hero-hand-art',empty);
    await capture('unarmed');

    await page.getByRole('button',{name:'Browse wares'}).click();
    const merchant=page.getByRole('dialog',{name:'Merchant Bram'});
    await merchant.getByRole('button',{name:'Buy '+fixture.name,exact:true}).click();
    await merchant.getByRole('button',{name:'Leave',exact:true}).click();
    const modal=await openInventory();
    const bag=modal.locator('[data-bag-index="0"]');
    await expect(bag).toHaveClass(/occupied/);
    const id=await bag.getAttribute('data-item-id');
    expect(id).toBeTruthy();
    expect(id).not.toMatch(/^starter-/);
    const gear=modal.locator('[data-equipment-slot="'+fixture.slot+'"]');
    await bag.dragTo(gear);
    await expect(gear).toHaveAttribute('data-item-id',id!);
    await modal.getByRole('button',{name:'Close',exact:true}).click();
    await expect(canvas).toHaveAttribute('data-hero-hand-art',equipped);
    await capture('equipped');

    const before=await heroPoint(page);
    const target=await campMovementTarget(page,canvas);
    await page.mouse.click(target.x,target.y);
    await expect.poll(async()=>{
      const next=await heroPoint(page);
      return Math.hypot(next.x-before.x,next.y-before.y);
    },{timeout:10000}).toBeGreaterThan(20);
    await expect(canvas).toHaveAttribute('data-hero-hand-art',equipped);
    await capture('after-movement');
    await saveFromMenu(page);
    await page.reload();
    await continueGame(page);
    await expect(canvas).toHaveAttribute('data-area-bounds','8580,5460');
    await expect(canvas).toHaveAttribute('data-hero-hand-art',equipped);
    const restored=await openInventory();
    const restoredGear=restored.locator('[data-equipment-slot="'+fixture.slot+'"]');
    await expect(restoredGear).toHaveAttribute('data-item-id',id!);
    await expect(restored.locator('[data-bag-index="20"]')).toHaveAttribute('data-item-id','starter-paladin-main_hand');
    await expect(restored.locator('[data-bag-index="21"]')).toHaveAttribute('data-item-id','starter-paladin-off_hand');
    await restoredGear.dragTo(restored.locator('[data-bag-index="17"]'));
    await expect(restoredGear).not.toHaveClass(/has-item/);
    await expect(restored.locator('[data-bag-index="17"]')).toHaveAttribute('data-item-id',id!);
    await restored.getByRole('button',{name:'Close',exact:true}).click();
    await expect(canvas).toHaveAttribute('data-hero-hand-art',empty);
    await capture('unequipped');
    expect(errors).toEqual([]);
  });
}


// V3: Warrior's actual starter helmet, purchased chest armor and the real
// inventory/persistence path. Do not inject a character or alter game rules.
test('WG8 equipped hero appearance: helmet and chest armor',async({page},testInfo)=>{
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
  await openCharacterCreation(page,'Armor appearance');
  await page.getByRole('button',{name:/Warrior/}).click();
  await page.getByRole('button',{name:'Enter the world',exact:true}).click({timeout:30000});
  const canvas=page.locator('canvas[data-renderer="isometric-preview"]');
  await expect(canvas).toHaveAttribute('data-area-bounds','8580,5460',{timeout:30000});
  await expect(page.locator('.game-screen')).toHaveAttribute('data-world-seed','2246822507');
  const key=(armor:string)=>new RegExp('^ar-hero-WARRIOR-SWORD-empty-'+armor+'(s|se|e|ne|n)$');
  const plain=key(''),helmet=key('armor-helm-empty-'),chest=key('armor-empty-hauberk-'),both=key('armor-helm-hauberk-');
  const capture=async(stage:string)=>testInfo.attach(stage,{body:await canvas.screenshot(),contentType:'image/png'});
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

  await saveFromMenu(page);
  await page.reload();
  await continueGame(page);
  await expect(canvas).toHaveAttribute('data-area-bounds','8580,5460');
  await expect(canvas).toHaveAttribute('data-hero-hand-art',both);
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


// V4b: the actual Rogue starter greaves are equipped through the normal
// character creation path. No injected loot, state or render commands.
test('WG8 equipped hero appearance: starter greaves',async({page},info)=>{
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
  await openCharacterCreation(page,'Greaves appearance');
  await page.getByRole('button',{name:/Rogue/}).click();
  await page.getByRole('button',{name:'Enter the world',exact:true}).click({timeout:30000});
  const canvas=page.locator('canvas[data-renderer="isometric-preview"]');
  await expect(canvas).toHaveAttribute('data-area-bounds','8580,5460',{timeout:30000});
  await expect(page.locator('.game-screen')).toHaveAttribute('data-world-seed','2246822507');
  const plain=/^ar-hero-ROGUE-DAGGER-empty-(s|se|e|ne|n)$/;
  const equipped=/^ar-hero-ROGUE-DAGGER-empty-armor-empty-empty-limbs-empty-greaves-(s|se|e|ne|n)$/;
  const openInventory=async()=>{
    await page.getByRole('button',{name:'Inventory (I)',exact:true}).click();
    const modal=page.getByRole('dialog',{name:'Inventory & Equipment'});
    await expect(modal).toBeVisible();
    return modal;
  };
  const close=async(modal:Awaited<ReturnType<typeof openInventory>>)=>
    modal.getByRole('button',{name:'Close',exact:true}).click();
  const capture=async(stage:string)=>info.attach(stage,{body:await canvas.screenshot(),contentType:'image/png'});
  await expect(canvas).toHaveAttribute('data-hero-hand-art',equipped);
  await capture('rogue-starter-greaves');
  const first=await openInventory();
  const boots=first.locator('[data-equipment-slot="BOOTS"]');
  const bag=first.locator('[data-bag-index="20"]');
  const id=await boots.getAttribute('data-item-id');
  expect(id).toBe('starter-rogue-boots');
  await expect(first.locator('[data-equipment-slot="MAIN_HAND"]')).toHaveAttribute('data-item-id','starter-rogue-main_hand');
  await expect(bag).not.toHaveClass(/occupied/);
  await boots.dragTo(bag);
  await expect(boots).not.toHaveClass(/has-item/);
  await expect(bag).toHaveAttribute('data-item-id',id!);
  await close(first);
  await expect(canvas).toHaveAttribute('data-hero-hand-art',plain);
  await capture('rogue-no-greaves');
  const second=await openInventory();
  await second.locator('[data-bag-index="20"]').dragTo(second.locator('[data-equipment-slot="BOOTS"]'));
  await expect(second.locator('[data-equipment-slot="BOOTS"]')).toHaveAttribute('data-item-id',id!);
  await close(second);
  await expect(canvas).toHaveAttribute('data-hero-hand-art',equipped);
  const before=await heroPoint(page);
  const target=await campMovementTarget(page,canvas);
  await page.mouse.click(target.x,target.y);
  await expect.poll(async()=>{
    const next=await heroPoint(page);return Math.hypot(next.x-before.x,next.y-before.y);
  },{timeout:10000}).toBeGreaterThan(20);
  await expect(canvas).toHaveAttribute('data-hero-hand-art',equipped);
  await saveFromMenu(page);
  await page.reload();
  await continueGame(page);
  await expect(canvas).toHaveAttribute('data-area-bounds','8580,5460');
  await expect(canvas).toHaveAttribute('data-hero-hand-art',equipped);
  const restored=await openInventory();
  await expect(restored.locator('[data-equipment-slot="BOOTS"]')).toHaveAttribute('data-item-id',id!);
  await expect(restored.locator('[data-equipment-slot="MAIN_HAND"]')).toHaveAttribute('data-item-id','starter-rogue-main_hand');
  await restored.locator('[data-equipment-slot="BOOTS"]').dragTo(restored.locator('[data-bag-index="20"]'));
  await expect(restored.locator('[data-bag-index="20"]')).toHaveAttribute('data-item-id',id!);
  await close(restored);
  await expect(canvas).toHaveAttribute('data-hero-hand-art',plain);
  await capture('rogue-greaves-removed');
  expect(errors).toEqual([]);
});
