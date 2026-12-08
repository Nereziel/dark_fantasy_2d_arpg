// MIT — opt-in acceptance helpers for the actual released regional world.
import {expect, type Page} from '@playwright/test';
import {enterWorld} from './character-menu';

const regional=process.env.ACT_I_WG8_MOBILE_ACCEPTANCE==='1';

const root=Number(process.env.ACT_I_WG8_BROWSER_SEED??2246822507);
const rosters:Record<number,number>={2246822507:629,2226111526:603};

export async function prepareRegionalWorld(page:Page){
  if(!regional)return;
  expect(process.env.VITE_ACT_I_WG8).toBe('1');
  expect(rosters[root]).toBeDefined();
  await page.addInitScript(seed=>{
    const random=crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues=(buffer=>{
      if(buffer instanceof Uint32Array&&buffer.length===1){buffer[0]=seed;return buffer;}
      return random(buffer);
    }) as typeof crypto.getRandomValues;
  },root);
}

export async function enterRegionalWorld(page:Page){
  // Preserve the existing authored-map regression launch and deadlines.
  if(!regional){await enterWorld(page);return;}
  // Cold generation has a dedicated finite budget; ordinary interaction
  // deadlines and all original UI assertions stay unchanged.
  await page.getByRole('button',{name:/^(Enter the world|Vstoupit do světa)$/}).click({timeout:30000});
  await expect(page.locator('.main-menu')).toBeHidden({timeout:30000});
  const game=page.locator('.game-screen');
  const canvas=page.locator('canvas[data-renderer="isometric-preview"]');
  await expect(game).toBeVisible();
  await expect(game).toHaveAttribute('data-world-seed',String(root));
  await expect(game).toHaveAttribute('data-population-mode','finite');
  await expect(canvas).toBeVisible();
  await expect(canvas).toHaveAttribute('data-area-bounds','8580,5460');
  await expect(canvas).toHaveAttribute('data-ground-chunks','308');
  await expect(canvas).toHaveAttribute('data-enemy-roster-count',String(rosters[root]));
  console.log('WG8_MOBILE_ACCEPTANCE_WORLD '+JSON.stringify({seed:root,roster:rosters[root]}));
}
