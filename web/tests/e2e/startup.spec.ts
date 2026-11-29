import { openCharacterCreation, enterWorld, continueGame, saveFromMenu, returnToMenu, nearestOrdinaryEnemy, expectFreshFiniteRoster } from './character-menu';
import { test, expect } from '@playwright/test';
import { heldIsoMoveEast } from './iso-input';

test('switches Czech/English in the menu and game without losing the scene', async ({ page }) => {
  await page.goto('./?view=iso');
  await expect(page.getByRole('heading', { name: 'Aether & Ruin' })).toBeVisible();

  await page.locator('#menu-language').selectOption('cs');
  await openCharacterCreation(page);
  await expect(page.getByRole('button', { name: 'Vstoupit do světa' })).toBeVisible();

  await enterWorld(page);
  await expect(page.locator('.game-hud')).toBeVisible();
  await expect(page.locator('canvas[data-renderer="isometric-preview"]')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Poražení nepřátelé')).toBeVisible();
  await expectFreshFiniteRoster(page);
  // Select an actual ordinary actor by stable identity, not a legacy wave's
  // assumed monster species. The generated biome decides the enemy types.
  const target = await nearestOrdinaryEnemy(page);
  await expect(page.locator('.enemy-roster-title')).toHaveText(/^Protivníci · \d+\/\d+\s*$/);
  const czech = (await target.locator('.roster-label').innerText()).trim();
  await page.locator('#game-language').selectOption('en');
  await expect(page.getByText('Enemies defeated')).toBeVisible();
  await expect(page.locator('.enemy-roster-title')).toHaveText(/^Enemies · \d+\/\d+\s*$/);
  // Zombie is correctly identical in both locales. Other ordinary species
  // have distinct names in the shipped Czech and English dictionaries.
  if(czech==='Zombie') await expect(target.locator('.roster-label')).toHaveText('Zombie');
  else await expect(target.locator('.roster-label')).not.toHaveText(czech);
  const english = await target.locator('.roster-label').innerText();
  await target.click();
  await expect(target).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.enemy-roster button.targeted .roster-label')).toHaveText(english);
  await expect(page.locator('.game-hud')).toBeVisible();

  await saveFromMenu(page);
  await expect(page.getByRole('status')).toContainText('Hero saved');
  await page.reload();
  await expect(page.locator('#menu-language')).toHaveValue('en');
});

test('creates a Rogue, opens localized inventory, saves and reloads its class', async ({ page }) => {
  await page.goto('./?view=iso');
  await page.locator('#menu-language').selectOption('en');
  await openCharacterCreation(page);
  const rogue = page.getByRole('button', { name: /Rogue/ });
  await expect(rogue).toBeVisible();
  await rogue.click();
  await expect(rogue).toHaveAttribute('aria-pressed', 'true');
  await enterWorld(page);
  await expect(page.getByText('Rogue · Level 1')).toBeVisible();
  await page.getByRole('button', { name: 'Inventory (I)' }).click();
  await expect(page.getByRole('dialog', { name: 'Inventory & Equipment' })).toBeVisible();
  await expect(page.getByText('Helmet')).toBeVisible();
  // Background controls must remain inert while a modal owns focus.
  await expect(page.locator('.game-header')).toHaveAttribute('inert','');
  await page.getByRole('dialog', { name: 'Inventory & Equipment' }).getByRole('button', { name: 'Close' }).click();
  await page.locator('#game-language').selectOption('cs');
  await page.locator('[data-quick-action="inventory"]').click();
  await expect(page.getByRole('dialog', { name: 'Inventář a výbava' })).toBeVisible();
  await page.getByRole('button', { name: 'Zavřít' }).click();
  await saveFromMenu(page);
  await expect(page.getByRole('status')).toContainText('Postava uložena');
  await page.reload();
  await expect(page.locator('#menu-language')).toHaveValue('cs');
  await continueGame(page);
  await expect(page.getByText('Tulák · Úroveň 1')).toBeVisible();
});

test('casts a Paladin ability and localizes effects without restarting the game', async ({ page }) => {
  await page.goto('./?view=iso');
  await page.locator('#menu-language').selectOption('en');
  await openCharacterCreation(page);
  await page.getByRole('button', { name: /Paladin/ }).click();
  await enterWorld(page);
  const skill = page.getByRole('button', { name: 'Consecration' });
  await expect(skill).toBeEnabled();
  await skill.click();
  await expect(skill).toBeDisabled();
  await expect(page.locator('.effect-chip.beneficial').filter({ hasText: 'Consecration' })).toHaveCount(1);
  await page.locator('#game-language').selectOption('cs');
  await expect(page.getByRole('button', { name: 'Posvěcená půda' })).toBeDisabled();
  await expect(page.locator('.effect-chip.beneficial').filter({ hasText: 'Posvěcení' })).toHaveCount(1);
  await saveFromMenu(page);
  await expect(page.getByRole('status')).toContainText('Postava uložena');
  await page.reload();
  await continueGame(page);
  await expect(page.getByText('Paladin · Úroveň 1')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Posvěcená půda' })).toBeEnabled();
  await expect(page.locator('.effect-chip.beneficial')).toHaveCount(0);
  await expectFreshFiniteRoster(page);
});

test('retains character-only save v11 and creates a fresh seed-scoped world on reload', async ({ page }) => {
  await page.goto('./?view=iso');
  await page.locator('#menu-language').selectOption('en');
  await openCharacterCreation(page);
  await page.getByRole('button', { name: /Rogue/ }).click();
  await enterWorld(page);
  await expect(page.locator('.zone-name')).toHaveText('Emberwatch Camp');
  const firstSeed = await page.locator('.game-screen').getAttribute('data-world-seed');
  expect(firstSeed).not.toBeNull();
  await expectFreshFiniteRoster(page);
  // New character creation triggers a real IndexedDB autosave, no manual button.
  await expect.poll(async () => page.evaluate(async () => {
    return await new Promise<number | null>((resolve) => {
      const open = indexedDB.open('aether-ruin-web', 1);
      open.onerror = () => resolve(null);
      open.onsuccess = () => {
        const db = open.result;
        const get = db.transaction('saves', 'readonly')
          .objectStore('saves').get('first-character');
        get.onerror = () => { db.close(); resolve(null); };
        get.onsuccess = () => {
          const record = get.result as {
            format?: number; character?: {
              classId?: string; stash?: unknown[];
              questLedger?: { quests?: unknown[] };
            }
          } | undefined;
          db.close();
          resolve(record?.format === 11 && record.character?.classId === 'ROGUE'
            && record.character.stash?.length === 24
            && record.character.questLedger?.quests?.length === 11 ? 11 : null);
        };
      };
    });
  })).toBe(11);

  await page.reload();
  await continueGame(page);
  await expect(page.getByText('Rogue · Level 1')).toBeVisible();
  await expect(page.locator('.zone-name')).toHaveText('Emberwatch Camp');
  const secondSeed = await page.locator('.game-screen').getAttribute('data-world-seed');
  // A new application launch regenerates the world; character v11 persists.
  expect(secondSeed).not.toBe(firstSeed);
  await expectFreshFiniteRoster(page);
  await expect(page.locator('.effect-chip')).toHaveCount(0);
});

test('talks to Warden Vesna, accepts the quest and loads its persistent progress', async ({ page }) => {
  await page.goto('./?view=iso');
  await page.locator('#menu-language').selectOption('en');
  await openCharacterCreation(page);
  await enterWorld(page);
  const journal = page.locator('.quest-journal');
  await expect(journal).toContainText('Ashes at the Gate');
  await expect(journal).toContainText('Warden Vesna has a task');
  await page.getByRole('button', { name: 'Speak to the warden' }).click();
  const dialog = page.getByRole('dialog', { name: 'Warden Vesna' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Our last patrol vanished');
  await expect(dialog).toContainText('Dust and dark whispers');
  await expect(dialog.getByTestId('npc-quest-reward')).toContainText('XP');
  await expect(dialog.getByRole('button')).toHaveCount(2);
  // Closing an offer must not accept it or change the journal.
  await dialog.getByRole('button', { name: 'Leave' }).click();
  await expect(journal).toContainText('Warden Vesna has a task');
  await page.getByRole('button', { name: 'Speak to the warden' }).click();
  await expect(dialog.getByRole('button', { name: 'Accept quest' })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Accept quest' }).click();
  await expect(dialog).toContainText('0/3');
  await dialog.getByRole('button', { name: 'Leave' }).click();
  await expect(journal).toContainText('0/3');
  await saveFromMenu(page);
  await expect(page.getByRole('status')).toContainText('Hero saved');
  await page.reload();
  await continueGame(page);
  await expect(journal).toContainText('0/3');
  await expect(journal).toContainText('Ashes at the Gate');
  await page.getByRole('button', { name: 'Speak to the warden' }).click();
  await expect(dialog).toContainText('The fire still protects us');
  await expect(dialog.getByRole('button', { name: 'Accept quest' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Leave' }).click();
  await page.locator('#game-language').selectOption('cs');
  await page.getByRole('button', { name: 'Promluvit se strážkyní' }).click();
  await expect(page.getByRole('dialog', { name: 'Strážkyně Vesna' })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Strážkyně Vesna' })).toContainText('Popel u bran');
});

test('buys equipment, tempers it at the smith and reloads persistent upgrades', async ({ page }) => {
  // Buying, tempering, two service visits and real Save/Load all happen in one
  // acceptance flow; permit this scenario realistic time under concurrent CI.
  test.setTimeout(60_000);
  await page.goto('./?view=iso');
  await page.locator('#menu-language').selectOption('en');
  await openCharacterCreation(page);
  await enterWorld(page);
  await page.getByRole('button', { name: 'Browse wares' }).click();

  const merchant = page.getByRole('dialog', { name: 'Merchant Bram' });
  await expect(merchant).toBeVisible();
  await expect(merchant.locator('.trade-gold')).toContainText('75');
  await merchant.getByRole('button', { name: 'Buy Studded War Belt' }).click();
  await expect(merchant.locator('.trade-gold')).toContainText('43');
  await expect(merchant.getByRole('button', { name: 'Sell Studded War Belt' })).toBeVisible();
  await merchant.getByRole('button', { name: 'Leave' }).click();

  await page.getByRole('button', { name: 'Inventory (I)' }).click();
  const inventory = page.getByRole('dialog', { name: 'Inventory & Equipment' });
  await expect(inventory).toContainText('Studded War Belt');
  await inventory.getByRole('button', { name: 'Equip' }).click();
  await inventory.getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: 'Visit blacksmith' }).click();
  const smith = page.getByRole('dialog', { name: 'Blacksmith Odan' });
  await expect(smith).toBeVisible();
  await smith.getByRole('button', { name: 'Temper Studded War Belt' }).click();
  await expect(smith.locator('.trade-gold')).toContainText('15');
  await expect(smith).toContainText('Upgrades 1/3');
  await expect(smith.getByRole('button', { name: 'Temper Studded War Belt' })).toBeDisabled();
  await smith.getByRole('button', { name: 'Leave' }).click();

  await saveFromMenu(page);
  await expect(page.getByRole('status')).toContainText('Hero saved');
  await page.reload();
  await continueGame(page);
  await page.getByRole('button', { name: 'Visit blacksmith' }).click();
  const loadedSmith = page.getByRole('dialog', { name: 'Blacksmith Odan' });
  await expect(loadedSmith).toContainText('Upgrades 1/3');
  await expect(loadedSmith.locator('.trade-gold')).toContainText('15');
  await loadedSmith.getByRole('button', { name: 'Leave' }).click();

  await page.getByRole('button', { name: 'Inventory (I)' }).click();
  // New heroes have starter gear; target the purchased belt, not the first item.
  await page.getByRole('dialog', { name: 'Inventory & Equipment' }).locator('[data-equipment-slot="BELT"]').click();
  await page.getByRole('dialog', { name: 'Inventory & Equipment' }).getByRole('button', { name: 'Unequip' }).click();
  await page.getByRole('dialog', { name: 'Inventory & Equipment' }).getByRole('button', { name: 'Close' }).click();
  // Confirm the modal was removed before clicking the exposed world merchant;
  // a lingering overlay must not consume or block the next real UI action.
  await expect(page.getByRole('dialog', { name: 'Inventory & Equipment' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Browse wares' }).click();
  const merchantAgain = page.getByRole('dialog', { name: 'Merchant Bram' });
  await merchantAgain.getByRole('button', { name: 'Sell Studded War Belt' }).click();
  await expect(merchantAgain.locator('.trade-gold')).toContainText('35');
  await expect(merchantAgain.getByRole('button', { name: 'Sell Studded War Belt' })).toHaveCount(0);
});

test('enters a separate procedurally generated crypt, returns to camp and reloads outdoors', async ({ page }) => {
  await page.goto('./?view=iso');
  await page.locator('#menu-language').selectOption('en');
  await openCharacterCreation(page);
  await enterWorld(page);
  await expect(page.locator('.game-screen')).toHaveAttribute('data-zone', 'wilderness');
  const seed = await page.locator('.game-screen').getAttribute('data-world-seed');
  await expect(page.getByRole('button', { name: 'Enter the crypt' })).toBeEnabled();
  await page.getByRole('button', { name: 'Enter the crypt' }).click();
  await expect(page.locator('.game-screen')).toHaveAttribute('data-zone', 'crypt', { timeout: 20_000 });
  await expect(page.locator('.zone-name')).toHaveText('Crypt of the Hollow Crown');
  await expect(page.locator('.dungeon-panel')).toContainText('The Hollow King');
  await expect(page.locator('.enemy-roster button[data-enemy-id]')).toHaveCount(6);
  await expect(page.getByRole('button', { name: 'Browse wares' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Speak to the warden' })).toBeDisabled();
  await expect(page.locator('.game-screen')).toHaveAttribute('data-world-seed', seed!);

  await page.getByRole('button', { name: 'Return to camp' }).click();
  await expect(page.locator('.game-screen')).toHaveAttribute('data-zone', 'wilderness');
  await expect(page.locator('.zone-name')).toHaveText('Emberwatch Camp');
  await expect(page.getByRole('button', { name: 'Browse wares' })).toBeVisible();
  await expectFreshFiniteRoster(page);
  await saveFromMenu(page);
  await expect(page.getByRole('status')).toContainText('Hero saved');
  await page.reload();
  await continueGame(page);
  await expect(page.locator('.game-screen')).toHaveAttribute('data-zone', 'wilderness');
  await expect(page.locator('.game-screen')).not.toHaveAttribute('data-world-seed',seed!);
  await expectFreshFiniteRoster(page);
  await expect(page.locator('canvas[data-renderer="isometric-preview"]')).toHaveAttribute('data-prop-visuals', /"soul-shrine":"shrine"/);
});

test('opens the derived character sheet in both locales and closes with C or Escape', async ({ page }) => {
  await page.goto('./?view=iso');
  await page.locator('#menu-language').selectOption('en');
  await openCharacterCreation(page);
  await enterWorld(page);
  await page.getByRole('button', { name: 'Character (C)' }).click();
  const english = page.getByRole('dialog', { name: 'Character and Attributes' });
  await expect(english).toBeVisible();
  await expect(english).toContainText('Primary attributes');
  await expect(english).toContainText('Offense');
  await expect(english).toContainText('Fire resistance');
  await expect(english).toContainText('Maximum health');
  await expect(english).toContainText('Strength');
  await page.keyboard.press('Escape');
  await expect(english).toHaveCount(0);
  await page.locator('#game-language').selectOption('cs');
  await page.locator('[data-quick-action="character"]').click();
  const czech = page.getByRole('dialog', { name: 'Postava a atributy' });
  await expect(czech).toBeVisible();
  await expect(czech).toContainText('Odolnost proti ohni');
  await expect(czech).toContainText('Maximální životy');
  await page.keyboard.press('Escape');
  await expect(czech).toHaveCount(0);
  await page.keyboard.press('c');
  await expect(page.getByRole('dialog', { name: 'Postava a atributy' })).toBeVisible();
  await page.keyboard.press('c');
  await expect(page.getByRole('dialog', { name: 'Postava a atributy' })).toHaveCount(0);
  await expect(page.locator('.game-hud')).toBeVisible();
});

test('new input mappings evade on Space and toggle pause on Escape', async ({ page }) => {
  await page.goto('./?view=iso');
  await page.locator('#menu-language').selectOption('en');
  await openCharacterCreation(page);
  await enterWorld(page);
  const game = page.locator('.game-screen');
  const beforeEvade = await game.evaluate(element => ({
    x: Number(element.getAttribute('data-player-x')),
    y: Number(element.getAttribute('data-player-y'))
  }));
  await page.keyboard.press('Space');
  // Evade intentionally moves AWAY from the nearest enemy, which can be on
  // either side of the hero for procedurally seeded wilderness layouts.
  // Test authoritative displacement, not a hardcoded +X direction.
  await expect.poll(async () => {
    const after = await game.evaluate(element => ({
      x: Number(element.getAttribute('data-player-x')),
      y: Number(element.getAttribute('data-player-y'))
    }));
    return Math.hypot(after.x - beforeEvade.x, after.y - beforeEvade.y);
  }).toBeGreaterThan(50);
  const afterEvade = await game.evaluate(element => ({
    x: Number(element.getAttribute('data-player-x')),
    y: Number(element.getAttribute('data-player-y'))
  }));
  await page.keyboard.press('Space');
  await expect.poll(async () => game.evaluate(element => ({
    x: Number(element.getAttribute('data-player-x')),
    y: Number(element.getAttribute('data-player-y'))
  }))).toEqual(afterEvade);
  await page.keyboard.press('Escape');
  await expect(page.locator('.modal-shield')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.modal-shield')).toHaveCount(0);
  await page.keyboard.press('c');
  await expect(page.getByRole('dialog', { name: 'Character and Attributes' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Character and Attributes' })).toHaveCount(0);
});

test('rebinds inventory from I to O in the controls panel and reloads this preference', async ({ page }) => {
  await page.goto('./?view=iso');
  await page.locator('#menu-language').selectOption('en');
  await openCharacterCreation(page);
  await enterWorld(page);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Controls' }).click();
  const controls = page.getByRole('dialog', { name: 'Input bindings' });
  await expect(controls).toBeVisible();
  const inventory = controls.locator('.binding-row').filter({ hasText: 'Inventory' });
  await inventory.getByRole('button', { name: 'Change' }).click();
  await page.keyboard.press('o');
  await expect(inventory.locator('code')).toHaveText('KeyO');
  await controls.getByRole('button', { name: 'Back' }).click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('o');
  await expect(page.getByRole('dialog', { name: 'Inventory & Equipment' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.reload();
  await continueGame(page);
  await page.keyboard.press('o');
  await expect(page.getByRole('dialog', { name: 'Inventory & Equipment' })).toBeVisible();
});

test('holding mouse movement updates the destination without creating combat commands', async ({ page }) => {
  await page.goto('./?view=iso');
  await page.locator('#menu-language').selectOption('en');
  await openCharacterCreation(page);
  await enterWorld(page);
  const canvas = page.locator('canvas[data-renderer="isometric-preview"]');
  await expect(canvas).toBeVisible();
  await heldIsoMoveEast(page, canvas);
});

test('Warrior War Cry uses the simulation timeline and localizes active buffs', async ({ page }) => {
  await page.goto('./?view=iso');
  await page.locator('#menu-language').selectOption('en');
  await openCharacterCreation(page);
  await enterWorld(page);
  const cry = page.getByRole('button', { name: 'War Cry' });
  await expect(cry).toBeVisible();
  await expect(cry).toBeEnabled();
  await cry.click();
  await expect(cry).toBeDisabled();
  await expect(page.locator('.effect-chip.beneficial').filter({ hasText: 'Haste' })).toBeVisible();
  await expect(page.locator('.effect-chip.beneficial').filter({ hasText: 'Fortified' })).toBeVisible();
  await page.locator('#game-language').selectOption('cs');
  await expect(page.getByRole('button', { name: 'Válečný pokřik' })).toBeDisabled();
  await expect(page.locator('.effect-chip.beneficial').filter({ hasText: 'Spěch' })).toBeVisible();
});

test('stores a purchased item in the permanent camp stash and retrieves it after reloading', async ({ page }) => {
  await page.goto('./?view=iso');
  await page.locator('#menu-language').selectOption('en');
  await openCharacterCreation(page);
  await enterWorld(page);

  await page.getByRole('button', { name: 'Browse wares' }).click();
  const merchant = page.getByRole('dialog', { name: 'Merchant Bram' });
  await merchant.getByRole('button', { name: 'Buy Studded War Belt' }).click();
  await expect(merchant.locator('.trade-gold')).toContainText('43');
  await merchant.getByRole('button', { name: 'Leave' }).click();

  await page.getByRole('button', { name: 'Open stash' }).click();
  const stash = page.getByRole('dialog', { name: 'Camp Stash' });
  await expect(stash).toBeVisible();
  await expect(stash).toContainText('Backpack (1/24)');
  await stash.getByRole('button', { name: 'Store' }).click();
  await expect(stash).toContainText('Stash (1/24)');
  await expect(stash).toContainText('Backpack (0/24)');
  await stash.getByRole('button', { name: 'Leave' }).click();

  await saveFromMenu(page);
  await expect(page.getByRole('status')).toContainText('Hero saved');
  await page.reload();
  await continueGame(page);
  await page.getByRole('button', { name: 'Open stash' }).click();
  const recovered = page.getByRole('dialog', { name: 'Camp Stash' });
  await expect(recovered).toContainText('Stash (1/24)');
  await expect(recovered).toContainText('Studded War Belt');
  await recovered.getByRole('button', { name: 'Retrieve' }).click();
  await expect(recovered).toContainText('Stash (0/24)');
  await expect(recovered).toContainText('Backpack (1/24)');
});

test('re-entering the game releases destroyed scene event listeners and keeps movement running', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('./?view=iso');
  await page.locator('#menu-language').selectOption('en');
  await openCharacterCreation(page);
  await enterWorld(page);
  const canvas = page.locator('canvas[data-renderer="isometric-preview"]');
  await expect(canvas).toBeVisible();

  // App reuses its GameBridge, but Svelte destroys and recreates the Phaser game.
  await returnToMenu(page);
  await openCharacterCreation(page, 'Restart hero');
  await expect(page.getByRole('button', { name: 'Enter the world' })).toBeVisible();
  await enterWorld(page);
  await expect(canvas).toBeVisible();

  // Potion VFX calls obtainImpact() via GameBridge.tick(). A stale listener
  // used to call this.add.graphics() on the destroyed scene and crash here.
  await page.locator('[data-potion-id="resistance"]').click();
  await page.keyboard.press('q');
  await expect(page.getByTestId('use-potion')).toContainText('0');

  await heldIsoMoveEast(page, canvas);
  expect(errors).toEqual([]);
});
