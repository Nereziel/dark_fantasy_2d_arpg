// MIT — normal menu, production renderer and character persistence on WG8.
import { expect, test } from '@playwright/test';
import { continueGame, enterWorld, openCharacterCreation, saveFromMenu } from './character-menu';
import { isoGroundPoint } from './iso-input';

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
  await expect(game).toHaveAttribute('data-player-x', '1540');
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
  await expect(page.getByRole('status')).toContainText('Hero saved');

  await page.reload();
  await continueGame(page);
  await expect(canvas).toHaveAttribute('data-area-bounds', '8580,5460');
  await expect(journal).toContainText('Trail of Black Ash');
  await page.getByRole('button', { name: 'Speak to the warden' }).click();
  await expect(vesna).toBeVisible({ timeout: 15_000 });
  await expect(vesna.getByRole('button', { name: 'Accept quest' })).toHaveCount(0);
  expect(errors).toEqual([]);
});
