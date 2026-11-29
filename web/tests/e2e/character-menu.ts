import { expect, type Page, type Locator } from '@playwright/test';

/** Use the real character creation workflow, including a valid name. */
export async function openCharacterCreation(page: Page, name = 'Test hero') {
  // Existing gameplay suites exercise the optional accessible lists. The
  // minimal HUD suite clears this preference before entering the world.
  await page.evaluate(()=>{if(!localStorage.getItem('aether-ruin-world-hud-v2'))localStorage.setItem('aether-ruin-world-hud-v2',JSON.stringify({loot:'always',npcNames:true,highlight:true,assistance:true}));});
  await page.getByTestId('new-character').click({ timeout: 10_000 });
  await page.getByTestId('character-name').fill(name, { timeout: 10_000 });
}

/** Menu continues a selected character; the pause dialog still has explicit Load. */
export function loadCharacterControl(page: Page) {
  return page.getByTestId('continue-character').or(page.getByRole('button', { name: /^(Load|Načíst)$/ }));
}

type Gesture = 'click' | 'tap';

async function activateAndWait(page: Page, button: Locator, gesture: Gesture) {
  await button[gesture]({ timeout: 10_000 });
  // Creating/continuing can await IndexedDB. A successful click is not proof
  // that gameplay has mounted; never send Escape/skills to the old menu.
  await page.locator('.main-menu').waitFor({ state: 'hidden', timeout: 15_000 });
  await page.locator('.game-screen').waitFor({ state: 'visible', timeout: 15_000 });
  await page.locator('canvas[data-renderer="isometric-preview"]').waitFor({ state: 'visible', timeout: 15_000 });
}

export async function enterWorld(page: Page, gesture: Gesture = 'click') {
  await activateAndWait(page, page.getByRole('button', {
    name: /^(Enter the world|Vstoupit do světa)$/
  }), gesture);
}

export async function continueGame(page: Page, gesture: Gesture = 'click') {
  if (await page.locator('.game-screen').isVisible()) await openSystemMenu(page, gesture);
  await activateAndWait(page, loadCharacterControl(page), gesture);
  // In-game Load (pause dialog) uses the same control helper.
  await page.getByRole('dialog', { name: /^(Paused|Pozastaveno)$/ }).waitFor({
    state: 'hidden', timeout: 15_000
  });
}

export async function openSystemMenu(page: Page, gesture: Gesture = 'click') {
  const pause = page.getByRole('dialog', { name: /^(Paused|Pozastaveno|Pauza)$/ });
  if (!await pause.isVisible()) await page.getByTestId('system-menu')[gesture]({ timeout: 10_000 });
  await expect(page.getByTestId('pause-save')).toBeVisible();
}

export async function saveFromMenu(page: Page, gesture: Gesture = 'click') {
  await openSystemMenu(page, gesture);
  await page.getByTestId('pause-save')[gesture]({ timeout: 10_000 });
  await expect(page.locator('.toast[role="status"]')).toContainText(/Hero saved|Postava uložena/, { timeout: 10_000 });
  await expect(page.getByTestId('pause-save')).toBeEnabled();
  await page.getByRole('button', { name: /^(Resume|Pokračovat)$/ })[gesture]();
  await expect(page.getByTestId('pause-save')).toHaveCount(0);
}

export async function returnToMenu(page: Page, gesture: Gesture = 'click') {
  await openSystemMenu(page, gesture);
  await page.getByRole('button', { name: /^(Main menu|Zpět do menu)$/ })[gesture]();
  await expect(page.locator('.main-menu')).toBeVisible();
}

export async function toggleHotbarEditor(page: Page, gesture: Gesture = 'click') {
  if (await page.getByTestId('hotbar-editor').isVisible()) {
    await page.getByTestId('edit-hotbar')[gesture]();
  } else {
    await openSystemMenu(page, gesture);
    await page.getByTestId('pause-edit-hotbar')[gesture]();
    await expect(page.getByTestId('hotbar-editor')).toBeVisible();
  }
}

export async function openGuideFromMenu(page: Page, gesture: Gesture = 'click') {
  await openSystemMenu(page,gesture);
  await page.getByTestId('pause-guide')[gesture]();
  await expect(page.getByTestId('onboarding-guide')).toBeVisible();
}

/** Stable, nearest ordinary finite actor; optional bosses and elite groups are
 * not starter combat fixtures. No hidden coordinates or simulation access. */
export async function nearestOrdinaryEnemy(page: Page): Promise<Locator> {
  const candidates = page.locator('.enemy-roster button[data-enemy-id^="population-"]:not([disabled]):not(.eliteTarget)');
  await expect(candidates.first()).toBeEnabled();
  const id = await candidates.evaluateAll(nodes => nodes.map(n => ({
    id:n.getAttribute('data-enemy-id'), distance:Number(n.getAttribute('data-enemy-distance'))
  })).filter(n=>n.id && Number.isFinite(n.distance)).sort((a,b)=>a.distance-b.distance || a.id!.localeCompare(b.id!))[0]?.id);
  if(!id) throw new Error('No reachable ordinary finite roster target');
  return candidates.and(page.locator('[data-enemy-id="'+id+'"]'));
}

/** Fresh world uses the actual finite roster and never presents a wave. */
export async function expectFreshFiniteRoster(page: Page) {
  await expect(page.locator('.game-screen')).toHaveAttribute('data-population-mode','finite');
  const roster = page.locator('.enemy-roster');
  await expect.poll(()=>roster.locator('button[data-enemy-id^="population-"]').count()).toBeGreaterThan(3);
  const total = await roster.locator('button[data-enemy-id]').count();
  await expect(roster.locator('button[data-enemy-alive="true"]')).toHaveCount(total);
  await expect(roster.locator('.enemy-roster-title')).toHaveText(new RegExp('^.+ · '+total+'/'+total+'\\s*$'));
}
