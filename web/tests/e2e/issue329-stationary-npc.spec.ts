// MIT — #329 actual Chromium raster diagnostic, not a physical-device acceptance.
import { test, expect, type Locator, type Page } from '@playwright/test';
import { WARDEN_POSITION } from '../../src/game/world/npcs';
import { NPC_FRAME_HEIGHT, NPC_FRAME_WIDTH, renderNpcTexture } from '../../src/game/phaser/npcVisuals';
import { projectIsometric } from '../../src/game/phaser/isometricProjection';
import { openCharacterCreation, enterWorld } from './character-menu';
import { campMovementTarget, heroPoint } from './iso-input';

async function cameraFrame(canvas: Locator) {
  return canvas.evaluate(node => {
    const element = node as HTMLCanvasElement;
    const rect = element.getBoundingClientRect();
    const [x, y] = (element.dataset.cameraViewOrigin ?? '').split(',').map(Number);
    const [ox, oy] = (element.dataset.projectionOrigin ?? '').split(',').map(Number);
    const zoom = Number(element.dataset.cameraZoom);
    const values = [x, y, ox, oy, zoom, element.width, element.height,
      rect.left, rect.top, rect.width, rect.height];
    if (!values.every(Number.isFinite) || !(zoom > 0) || !(element.width > 0)
      || !(element.height > 0) || !(rect.width > 0) || !(rect.height > 0)) {
      throw new Error('Missing actual isometric camera geometry');
    }
    return { x: x!, y: y!, origin: { x: ox!, y: oy! }, zoom,
      scaleX: rect.width / element.width * zoom,
      scaleY: rect.height / element.height * zoom, left: rect.left, top: rect.top };
  });
}
type CameraFrame = Awaited<ReturnType<typeof cameraFrame>>;
async function settledCamera(page: Page, canvas: Locator): Promise<CameraFrame> {
  // Do not mistake camera follow lag for sprite motion. This test compares
  // raster stability at rest, before and after a genuine player move.
  await expect.poll(async () => {
    const a = await cameraFrame(canvas), p = await heroPoint(page);
    await page.waitForTimeout(300);
    const b = await cameraFrame(canvas), q = await heroPoint(page);
    return Math.hypot(b.x - a.x, b.y - a.y) < 0.02
      && Math.hypot(q.x - p.x, q.y - p.y) < 0.02
      && a.zoom === b.zoom && a.scaleX === b.scaleX && a.scaleY === b.scaleY;
  }, { timeout: 8_000, message: 'Hero and camera must settle before sampling the raster' }).toBe(true);
  return cameraFrame(canvas);
}

function wardenSamples() {
  // Independently rasterize the actual production texture into a test-only
  // integer Canvas2D sink. Never sample the live scene to define its own
  // expected appearance. The previous 1x rectangle art is only a legacy preview.
  const w=NPC_FRAME_WIDTH*2,h=NPC_FRAME_HEIGHT*2;
  const pixels=Array<string>(w*h).fill('');
  const context={fillStyle:'',imageSmoothingEnabled:false,fillRect(x:number,y:number,rw:number,rh:number){
    for(let row=y;row<y+rh;row++)pixels.fill(this.fillStyle,row*w+x,row*w+x+rw);
  }};
  const source={width:0,height:0,getContext:()=>context};
  const previous=Object.getOwnPropertyDescriptor(globalThis,'document');
  try{
    Object.defineProperty(globalThis,'document',{configurable:true,value:{createElement:()=>source}});
    renderNpcTexture('warden',2);
  }finally{
    if(previous)Object.defineProperty(globalThis,'document',previous);
    else Reflect.deleteProperty(globalThis,'document');
  }
  expect([source.width,source.height]).toEqual([w,h]);
  const samples:{x:number;y:number;rgb:number[]}[]=[];
  // At fractional CSS scale, nearest sampling may select adjacent native
  // subpixels. Use solid interior blocks, not anti-alias/contour transitions.
  // Exclude the ground shadow: require the actual costume/face/prop colors.
  for(let y=1;y<NPC_FRAME_HEIGHT-8;y++)for(let x=1;x<NPC_FRAME_WIDTH-1;x++){
    const color=pixels[(2*y)*w+2*x]!;
    if(!/^#[0-9a-f]{6}$/i.test(color))continue;
    const solid=[-1,0].some(start=>{
      for(let dy=start;dy<start+3;dy++)for(let dx=start;dx<start+3;dx++)
        if(pixels[(2*y+dy)*w+2*x+dx]!==color)return false;
      return true;
    });
    if(solid)samples.push({x,y,rgb:[1,3,5].map(offset=>Number.parseInt(color.slice(offset,offset+2),16))});
  }
  expect(samples.length,'independent native reference must contain enough solid body samples').toBeGreaterThan(100);
  expect(new Set(samples.map(sample=>sample.rgb.join(','))).size).toBeGreaterThan(5);
  return samples;
}

async function sampleWarden(page: Page, canvas: Locator, camera: CameraFrame, stage: string) {
  const foot = projectIsometric(WARDEN_POSITION, 0, camera.origin);
  const x = camera.left + (foot.x - camera.x) * camera.scaleX;
  const y = camera.top + (foot.y - camera.y) * camera.scaleY;
  // Actual sprite uses origin (.5,.9), not the ground diamond centre.
  const left = x - NPC_FRAME_WIDTH * 0.5 * camera.scaleX;
  const top = y - NPC_FRAME_HEIGHT * 0.9 * camera.scaleY;
  const clip = { x: Math.floor(left) - 4, y: Math.floor(top) - 4,
    width: Math.ceil(NPC_FRAME_WIDTH * camera.scaleX) + 10,
    height: Math.ceil(NPC_FRAME_HEIGHT * camera.scaleY) + 10 };
  const viewport = page.viewportSize()!;
  expect(clip.x).toBeGreaterThanOrEqual(0);
  expect(clip.y).toBeGreaterThanOrEqual(0);
  expect(clip.x + clip.width).toBeLessThanOrEqual(viewport.width);
  expect(clip.y + clip.height).toBeLessThanOrEqual(viewport.height);
  expect(await canvas.evaluate((node, at) => document.elementFromPoint(at.x, at.y) === node,
    { x, y: y - 22 * camera.scaleY })).toBe(true);
  const samples = wardenSamples();

  // Read actual composited Chromium screenshots. Canvas2D is used only to
  // decode the screenshot bytes, never to alter the game or its renderer.
  // Match the source silhouette first so a blank or occluded patch cannot
  // be accepted merely because its pixels happen to remain unchanged.
  let baseline: { dx: number; dy: number; raster: string } | null = null;
  let minimumMatch = 1;
  for (let frame = 0; frame < 4; frame++) {
    if (frame > 0) await page.waitForTimeout(220);
    const before = await cameraFrame(canvas);
    expect(Math.hypot(before.x - camera.x, before.y - camera.y)).toBeLessThan(0.1);
    const png = await page.screenshot({ clip, scale: 'css' });
    if (frame === 0) {
      await test.info().attach(stage, { body: png, contentType: 'image/png' });
    }
    const result = await page.evaluate(async ({ data, samples, sx, sy, left, top }) => {
      const bytes = Uint8Array.from(atob(data), character => character.charCodeAt(0));
      const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const copy = document.createElement('canvas');
      copy.width = image.width; copy.height = image.height;
      const ctx = copy.getContext('2d')!;
      ctx.drawImage(image, 0, 0);
      image.close();
      const pixels = ctx.getImageData(0, 0, copy.width, copy.height).data;
      const candidates = Array.from({ length: 25 }, (_, i) => ({
        dx: i % 5 - 2, dy: Math.floor(i / 5) - 2
      }));
      let best = { ratio: -1, dx: 0, dy: 0, raster: '' };
      for (const { dx, dy } of candidates) {
        let matches = 0;
        const raster: number[] = [];
        for (const sample of samples) {
          const px = Math.floor(left + (sample.x + 0.5) * sx + dx);
          const py = Math.floor(top + (sample.y + 0.5) * sy + dy);
          if (px < 0 || py < 0 || px >= copy.width || py >= copy.height) continue;
          const i = (py * copy.width + px) * 4;
          const r = pixels[i]!, g = pixels[i + 1]!, b = pixels[i + 2]!;
          raster.push(r, g, b);
          if (Math.abs(r - sample.rgb[0]!) <= 8 && Math.abs(g - sample.rgb[1]!) <= 8
            && Math.abs(b - sample.rgb[2]!) <= 8) matches++;
        }
        const ratio = matches / samples.length;
        // Allow the rasterizer's one-pixel rounding at fractional scroll,
        // but compare both the displacement and sampled actual pixels.
        if (ratio > best.ratio) best = { ratio, dx, dy, raster: raster.join(',') };
      }
      return best;
    }, { data: png.toString('base64'), samples, sx: camera.scaleX, sy: camera.scaleY,
      left: left - clip.x, top: top - clip.y });
    expect(result.ratio, stage + ' must contain the actual Warden silhouette').toBeGreaterThan(0.7);
    minimumMatch = Math.min(minimumMatch, result.ratio);
    if (!baseline) baseline = result;
    else {
      expect({ dx: result.dx, dy: result.dy }, stage + ' body must not change its raster anchor')
        .toEqual({ dx: baseline.dx, dy: baseline.dy });
      expect(result.raster === baseline.raster, stage + ' body pixels must stay stable').toBe(true);
    }
  }
  console.log('[npc-raster] ' + JSON.stringify({ stage, frames: 4, minimumMatch,
    offset: { x: baseline!.dx, y: baseline!.dy } }));
}

test('Issue #329: actual stationary Warden raster stays planted before and after camera movement', async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('./');
  await page.locator('#menu-language').selectOption('en');
  await openCharacterCreation(page, 'NPC test');
  // Use the ordinary minimal HUD; the pointer must not highlight the sampled NPC.
  await page.evaluate(() => localStorage.removeItem('aether-ruin-world-hud-v2'));
  await enterWorld(page);
  const canvas = page.locator('canvas[data-renderer="isometric-preview"]');
  await expect(canvas).toHaveAttribute('data-npc-visuals', /"warden_vesna":"warden"/);
  await page.locator('.game-header').hover();
  await expect(canvas).toHaveAttribute('data-world-labels', '0');
  const initialCamera = await settledCamera(page, canvas);
  await sampleWarden(page, canvas, initialCamera, 'warden-initial');
  const initialHero = await heroPoint(page);
  const movement = await campMovementTarget(page, canvas);
  await page.mouse.click(movement.x, movement.y);
  await expect.poll(async () => {
    const p = await heroPoint(page);
    return Math.hypot(p.x - initialHero.x, p.y - initialHero.y);
  }, { timeout: 6_000 }).toBeGreaterThan(20);
  await page.locator('.game-header').hover();
  await expect(canvas).toHaveAttribute('data-world-labels', '0');
  const movedCamera = await settledCamera(page, canvas);
  expect(Math.hypot(movedCamera.x - initialCamera.x, movedCamera.y - initialCamera.y))
    .toBeGreaterThan(10);
  await sampleWarden(page, canvas, movedCamera, 'warden-after-movement');
});
