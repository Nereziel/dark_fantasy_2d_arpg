// MIT — browser smoke for the isolated WG8 candidate entry.
import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test('starts a candidate region, walks and resumes the saved world on a narrow touch viewport', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto('region-playtest.html');
  await page.getByRole('button', { name: 'Spustit výpravu' }).tap();
  const status = page.getByRole('status');
  await expect(status).toHaveAttribute('data-state', 'ready');
  await expect(page.locator('#metrics')).toContainText('8580 × 5460');
  await expect(page.locator('#map')).toBeVisible();

  const position = page.locator('#position');
  const initialX = await position.getAttribute('data-x');
  await page.getByRole('button', { name: 'Severní vesnice' }).tap();
  await expect(position).not.toHaveAttribute('data-x', initialX ?? '');
  await page.getByRole('button', { name: 'Uložit výpravu' }).tap();
  await expect(status).toHaveAttribute('data-state', 'saved');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('aether-ruin-wg8-playtest-v1')!));

  await page.reload();
  await page.getByRole('button', { name: 'Načíst výpravu' }).tap();
  await expect(status).toHaveText('Výprava obnovena.');
  await expect(position).toHaveAttribute('data-x', String(saved.position.x));
  await expect(position).toHaveAttribute('data-y', String(saved.position.y));
  await expect(position).toHaveAttribute('data-revealed', String(saved.discovery.revealedCells.length));
  expect(pageErrors).toEqual([]);
});

test('turns in the starter quest and discovers the corruption site using touch controls', async ({ page }) => {
  await page.goto('region-playtest.html');
  await page.getByRole('button', { name: 'Spustit výpravu' }).tap();
  const quest = page.locator('#quest');
  const trail = page.locator('#trail');
  await expect(quest).toHaveAttribute('data-state', 'available');
  await page.getByRole('button', { name: 'Přijmout úkol' }).tap();
  await expect(quest).toHaveAttribute('data-state', 'active');
  await expect(page.getByRole('button', { name: 'Uložit výpravu' })).toBeDisabled();
  await page.getByRole('button', { name: 'Vyrazit za hlídkou' }).tap();
  const hud = page.locator('#combat');
  const attack = page.getByRole('button', { name: 'Zaútočit' });
  await expect(hud).toHaveAttribute('data-state', 'active');
  await expect(page.getByRole('button', { name: 'Uložit výpravu' })).toBeDisabled();
  for (let hits = 0; hits < 18 && await hud.getAttribute('data-state') === 'active'; hits++) {
    const health = await hud.getAttribute('data-enemy-health');
    await attack.tap({ timeout: 15_000 });
    await expect(hud).not.toHaveAttribute('data-enemy-health', health ?? '');
  }
  await expect(hud).toHaveAttribute('data-state', 'won');
  await expect(hud).toContainText('nepřátelé 0');
  await expect(quest).toHaveAttribute('data-state', 'ready');
  await expect(trail).toBeHidden();
  await page.getByRole('button', { name: 'Jít za Vesnou' }).tap();
  await page.getByRole('button', { name: 'Odevzdat úkol' }).tap({ timeout: 15_000 });
  await expect(quest).toHaveAttribute('data-state', 'completed');
  await expect(quest).toContainText('150 zlata a 100 XP');
  await expect(trail).toHaveAttribute('data-state', 'active');
  await page.getByRole('button', { name: 'Jít k ohnisku korupce' }).tap();
  await expect(trail).toHaveAttribute('data-state', 'completed', { timeout: 30_000 });
  await expect(trail).toContainText('45 zlata a 60 XP');
});
