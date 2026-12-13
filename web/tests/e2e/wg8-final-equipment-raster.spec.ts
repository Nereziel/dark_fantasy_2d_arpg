// MIT — isolated V4b browser evidence against the actual released renderer.
// Glove fixture is explicitly a validated catalog item in a normal v11 save,
// not a claim that the item was obtained naturally or a live simulation edit.
import {expect,test,type Page,type Locator,type TestInfo} from '@playwright/test';
import {continueGame,openCharacterCreation,saveFromMenu} from './character-menu';
import {campMovementTarget,heroPoint,isoGroundPoint} from './iso-input';
import {observeHeroArmor,observeGroundLoot} from './wg8-equipment-raster';
import {rollItemForBase,SeededRng} from '../../src/game/data/items';
import type {HeroArmor} from '../../src/game/phaser/heroArmorArt';
import {heroEquipmentAtlasPrefix} from '../../src/game/phaser/heroArmorArt';

const gloveId='visual-fixture-gauntlets';
const bootId='starter-rogue-boots';
const hands={main:'DAGGER',off:'empty'} as const;
const bare={helmet:'empty',chest:'empty'} as const;
const greaves={...bare,boots:'greaves'} as const;
const gauntlets={...bare,gloves:'gauntlets'} as const;
const full={...greaves,...gauntlets} as const;

async function openInventory(page:Page){
  await page.getByRole('button',{name:'Inventory (I)',exact:true}).click();
  const modal=page.getByRole('dialog',{name:'Inventory & Equipment'});
  await expect(modal).toBeVisible();
  return modal;
}
async function closeInventory(modal:Locator){
  await modal.getByRole('button',{name:'Close',exact:true}).click();
}
async function setup(page:Page){
  expect(process.env.VITE_ACT_I_WG8).toBe('1');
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
  await page.evaluate(()=>localStorage.setItem('aether-ruin-world-hud-v2',
    JSON.stringify({loot:'off',npcNames:false,highlight:false,assistance:true})));
  await openCharacterCreation(page,'Limb visual fixture');
  await page.getByRole('button',{name:/Rogue/}).click();
  await page.getByRole('button',{name:'Enter the world',exact:true}).click({timeout:30000});
  const canvas=page.locator('canvas[data-renderer="isometric-preview"]');
  await expect(canvas).toHaveAttribute('data-area-bounds','8580,5460',{timeout:30000});
  await expect(page.locator('.game-screen')).toHaveAttribute('data-world-seed','2246822507');
  return canvas;
}
async function expectArt(canvas:Locator,armor:HeroArmor){
  await expect(canvas).toHaveAttribute('data-hero-hand-art',
    new RegExp('^'+heroEquipmentAtlasPrefix('ROGUE',hands,armor)+'(s|se|e|ne|n)$'));
}
async function capture(page:Page,canvas:Locator,info:TestInfo,stage:string,armor:HeroArmor){
  await expectArt(canvas,armor);
  await page.locator('.game-header').hover();
  await observeHeroArmor(page,canvas,info,stage,'ROGUE',hands,armor,true,true);
}
async function fixtureGloves(page:Page,canvas:Locator){
  // Save through the ordinary UI. At the unloaded main menu insert exactly
  // one level-one catalog item into an empty bag cell, updating both real
  // save aliases in a transaction. The production loader still validates
  // the complete character before any equip/pickup assertions.
  await saveFromMenu(page);
  await page.reload();
  await expect(page.locator('.main-menu')).toBeVisible();
  const item=rollItemForBase('gauntlets',gloveId,1,'COMMON',new SeededRng(7),'ROGUE');
  expect(item).not.toBeNull();
  const inserted=await page.evaluate(item=>new Promise<string>((resolve,reject)=>{
    const open=indexedDB.open('aether-ruin-web',1);
    open.onerror=()=>reject(open.error);
    open.onsuccess=()=>{
      const db=open.result;
      const tx=db.transaction('saves','readwrite');
      const store=tx.objectStore('saves');
      let id='';
      tx.onerror=()=>{db.close();reject(tx.error);};
      tx.onabort=()=>{db.close();reject(tx.error??Error('Invalid visual fixture source'));};
      tx.oncomplete=()=>{db.close();resolve(id);};
      const read=store.get('first-character');
      read.onsuccess=()=>{
        const record=read.result;
        if(!record||record.format!==11||record.character?.classId!=='ROGUE'
          ||typeof record.characterId!=='string'||!record.characterId.startsWith('char-')
          ||record.character?.characterId!==record.characterId
          ||record.character?.equipment?.BOOTS?.id!=='starter-rogue-boots'
          ||record.character?.equipment?.GLOVES!==null
          ||record.character?.inventory?.[0]!==null||!item){tx.abort();return;}
        record.character.inventory[0]=item;
        id=record.characterId;
        store.put(record,'first-character');store.put(record,'character:'+id);
      };
    };
  }),item);
  expect(inserted).toMatch(/^char-[0-9a-f]{32}$/);
  console.log('WG8_EQUIPMENT_FIXTURE '+JSON.stringify({kind:'validated-catalog-item-in-real-v11-save',id:gloveId,character:inserted}));
  await page.reload();
  await continueGame(page);
  await expect(canvas).toHaveAttribute('data-area-bounds','8580,5460');
  await expectArt(canvas,greaves);
  const modal=await openInventory(page);
  await expect(modal.locator('[data-bag-index="0"]')).toHaveAttribute('data-item-id',gloveId);
  await closeInventory(modal);
}
async function moveAway(page:Page,canvas:Locator,foot:{x:number;y:number}){
  const target=await campMovementTarget(page,canvas);
  await page.mouse.click(target.x,target.y);
  await expect.poll(async()=>{
    const p=await heroPoint(page);return Math.hypot(p.x-foot.x,p.y-foot.y);
  },{timeout:10000}).toBeGreaterThan(35);
  await page.locator('.game-header').hover();
}

test('WG8 final limb raster from real slots and validated glove fixture',async({page},info)=>{
  test.setTimeout(240000);
  const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
  const canvas=await setup(page);
  await capture(page,canvas,info,'rogue-starter-boots',greaves);
  await fixtureGloves(page,canvas);
  const first=await openInventory(page);
  await first.locator('[data-bag-index="0"]').dragTo(first.locator('[data-equipment-slot="GLOVES"]'));
  await expect(first.locator('[data-equipment-slot="GLOVES"]')).toHaveAttribute('data-item-id',gloveId);
  await closeInventory(first);
  await capture(page,canvas,info,'rogue-both-limbs',full);

  const second=await openInventory(page);
  await second.locator('[data-equipment-slot="BOOTS"]').dragTo(second.locator('[data-bag-index="20"]'));
  await expect(second.locator('[data-bag-index="20"]')).toHaveAttribute('data-item-id',bootId);
  await closeInventory(second);
  await capture(page,canvas,info,'rogue-gloves-only',gauntlets);

  const third=await openInventory(page);
  await third.locator('[data-equipment-slot="GLOVES"]').dragTo(third.locator('[data-bag-index="21"]'));
  await expect(third.locator('[data-bag-index="21"]')).toHaveAttribute('data-item-id',gloveId);
  await closeInventory(third);
  await capture(page,canvas,info,'rogue-no-limbs',bare);

  const fourth=await openInventory(page);
  await fourth.locator('[data-bag-index="20"]').dragTo(fourth.locator('[data-equipment-slot="BOOTS"]'));
  await fourth.locator('[data-bag-index="21"]').dragTo(fourth.locator('[data-equipment-slot="GLOVES"]'));
  await expect(fourth.locator('[data-equipment-slot="BOOTS"]')).toHaveAttribute('data-item-id',bootId);
  await expect(fourth.locator('[data-equipment-slot="GLOVES"]')).toHaveAttribute('data-item-id',gloveId);
  await closeInventory(fourth);
  await moveAway(page,canvas,await heroPoint(page));
  await capture(page,canvas,info,'rogue-after-movement',full);
  await saveFromMenu(page);
  await page.reload();
  await continueGame(page);
  await capture(page,canvas,info,'rogue-restored-limbs',full);
  const restored=await openInventory(page);
  await expect(restored.locator('[data-equipment-slot="BOOTS"]')).toHaveAttribute('data-item-id',bootId);
  await expect(restored.locator('[data-equipment-slot="GLOVES"]')).toHaveAttribute('data-item-id',gloveId);
  await expect(restored.locator('[data-equipment-slot="MAIN_HAND"]')).toHaveAttribute('data-item-id','starter-rogue-main_hand');
  await closeInventory(restored);
  expect(errors).toEqual([]);
});

test('WG8 final ground gloves and boots filter raster and direct pickup',async({page},info)=>{
  test.setTimeout(240000);
  const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
  const canvas=await setup(page);
  await fixtureGloves(page,canvas);
  const initial=await openInventory(page);
  await initial.locator('[data-equipment-slot="BOOTS"]').dragTo(initial.locator('[data-bag-index="20"]'));
  await expect(initial.locator('[data-bag-index="20"]')).toHaveAttribute('data-item-id',bootId);
  await closeInventory(initial);
  const arrival=await heroPoint(page);
  const expected=process.env.WG8_ARRIVAL_VARIANT==='reference'
    ?{x:1540,y:1820}:{x:1528,y:1828};
  expect(arrival).toEqual(expected);
  console.log('WG8_ARRIVAL_PAIR '+JSON.stringify({variant:process.env.WG8_ARRIVAL_VARIANT,arrival}));

  async function filter(category:'all'|'armor'|'weapons'){
    const inventory=await openInventory(page);
    const controls=inventory.getByTestId('ground-loot-filter');
    await controls.locator('select').nth(1).selectOption(category);
    await expect(controls.locator('select').nth(1)).toHaveValue(category);
    await closeInventory(inventory);
  }
  for(const [kind,id] of [['gloves',gloveId],['boots',bootId]] as const){
    // Each drop originates at the actual fresh arrival, not at the pickup
    // stop position of the previous item. The previous sequential run
    // demonstrated a genuine badge overlap after movement; preserve that
    // result separately instead of mistaking it for a spawn regression.
    expect(await heroPoint(page),kind+' independent arrival').toEqual(arrival);
    const inventory=await openInventory(page);
    const item=inventory.locator('.bag-slot[data-item-id="'+id+'"]');
    await expect(item).toHaveCount(1);
    await item.click();
    const inspector=inventory.getByTestId('item-inspector');
    await expect(inspector).toHaveAttribute('data-inspected-item-id',id);
    await inspector.getByRole('button',{name:'Drop',exact:true}).click();
    await expect(item).toHaveCount(0);
    await closeInventory(inventory);
    const drop=page.getByTestId('nearby-loot').locator('[data-loot-item-id="'+id+'"]');
    await expect(drop).toBeVisible();
    const dropId=await drop.getAttribute('data-loot-id');
    expect(dropId).toBeTruthy();
    const foot=await drop.evaluate(node=>({x:Number(node.getAttribute('data-loot-x')),y:Number(node.getAttribute('data-loot-y'))}));
    expect(foot,kind+' dropped at actual arrival').toEqual(arrival);
    await moveAway(page,canvas,foot);
    await expect(canvas).toHaveAttribute('data-loot-labels','0');
    await observeGroundLoot(page,canvas,info,kind+'-visible',foot,kind);

    await filter('weapons');
    await expect(drop).toHaveCount(0);
    await page.locator('.game-header').hover();
    await observeGroundLoot(page,canvas,info,kind+'-filtered',foot,kind,true);
    const hidden=await isoGroundPoint(canvas,foot);
    await page.mouse.move(hidden.x,hidden.y);
    await expect(canvas).not.toHaveAttribute('data-focused-world-object','loot/'+dropId);
    await expect(canvas).not.toHaveCSS('cursor','grab');

    await filter('armor');
    await expect(drop).toHaveAttribute('data-loot-id',dropId!);
    await page.locator('.game-header').hover();
    await observeGroundLoot(page,canvas,info,kind+'-restored',foot,kind);
    const pickup=await isoGroundPoint(canvas,foot);
    await page.mouse.move(pickup.x,pickup.y);
    await expect(canvas).toHaveAttribute('data-focused-world-object','loot/'+dropId);
    await expect(canvas).toHaveCSS('cursor','grab');
    await page.mouse.click(pickup.x,pickup.y);
    await expect(drop).toHaveCount(0,{timeout:15000});
    const recovered=await openInventory(page);
    await expect(recovered.locator('.bag-slot[data-item-id="'+id+'"]')).toHaveCount(1);
    await closeInventory(recovered);
    await filter('all');
    if(kind==='gloves'){
      // Normal persistence/reopen creates the same deterministic world
      // at its fresh arrival. Recover both exact items before dropping boots.
      await saveFromMenu(page);
      await page.reload();
      await continueGame(page);
      await expect(canvas).toHaveAttribute('data-area-bounds','8580,5460');
      await expect(page.locator('.game-screen')).toHaveAttribute('data-world-seed','2246822507');
      expect(await heroPoint(page)).toEqual(arrival);
      const restored=await openInventory(page);
      await expect(restored.locator('.bag-slot[data-item-id="'+gloveId+'"]')).toHaveCount(1);
      await expect(restored.locator('.bag-slot[data-item-id="'+bootId+'"]')).toHaveCount(1);
      await closeInventory(restored);
    }
  }
  expect(errors).toEqual([]);
});
