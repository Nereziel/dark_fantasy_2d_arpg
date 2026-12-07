// GPL-3.0-only — real fixed-zoom isometric input coordinates.
import { expect, type Locator, type Page } from '@playwright/test';
import { projectIsometric } from '../../src/game/phaser/isometricProjection';

export async function heroPoint(page: Page) {
  return page.locator('.game-screen').evaluate(node => ({
    x: Number(node.getAttribute('data-player-x')),
    y: Number(node.getAttribute('data-player-y'))
  }));
}

export async function isoGroundPoint(canvas: Locator, world: { x: number; y: number }) {
  await expect(canvas).toHaveAttribute('data-renderer', 'isometric-preview');
  await expect(canvas).toHaveAttribute('data-camera-origin', /^-?[0-9.]+,-?[0-9.]+$/);
  const origin = await canvas.getAttribute('data-projection-origin');
  const [ox, oy] = (origin ?? '').split(',').map(Number);
  if (!origin || !Number.isFinite(ox) || !Number.isFinite(oy)) throw new Error('Missing projection origin');
  const projected = projectIsometric(world, 0, { x: ox!, y: oy! });
  const point = await canvas.evaluate((node, target) => {
    const element = node as HTMLCanvasElement;
    const rect = element.getBoundingClientRect();
    const [sx, sy] = (element.dataset.cameraViewOrigin ?? element.dataset.cameraOrigin ?? '').split(',').map(Number);
    const zoom = Number(element.dataset.cameraZoom ?? 1);
    if (!Number.isFinite(zoom) || zoom <= 0 || !Number.isFinite(sx) || !Number.isFinite(sy) || !element.width || !element.height) return null;
    const x = rect.left + (target.x - sx!) * zoom * rect.width / element.width;
    const y = rect.top + (target.y - sy!) * zoom * rect.height / element.height;
    return document.elementFromPoint(x, y) === element ? { x, y } : null;
  }, projected);
  if (!point) throw new Error('Projected ground is not exposed at ' + world.x + ',' + world.y);
  return point;
}

/** Portal body dimensions match IsometricScene.targets (half width 26,
 * height 58). Sample an inset of the luminous arch in current CSS pixels,
 * not a ground anchor or a promise of camera stillness. Read all viewport
 * information in one browser evaluation so a resize cannot split it.
 * The pointer must both resolve the real portal and remain inside its
 * projected body when observed. No retries of the actual gameplay click. */
export async function focusedPortalPoint(page:Page,canvas:Locator,foot:{x:number;y:number}){
  type Point={x:number;y:number};
  const observe=async(previous?:Point)=>canvas.evaluate((node,{foot,previous})=>{
    const e=node as HTMLCanvasElement,rect=e.getBoundingClientRect();
    const [ox,oy]=(e.dataset.projectionOrigin??'').split(',').map(Number);
    const [sx,sy]=(e.dataset.cameraViewOrigin??e.dataset.cameraOrigin??'').split(',').map(Number);
    const zoom=Number(e.dataset.cameraZoom??1);
    const scaleX=zoom*rect.width/e.width,scaleY=zoom*rect.height/e.height;
    const valid=[ox,oy,sx,sy,scaleX,scaleY].every(Number.isFinite)&&scaleX>0&&scaleY>0;
    const center=valid?{
      x:rect.left+(ox!+foot.x-foot.y-sx!)*scaleX,
      y:rect.top+(oy!+(foot.x+foot.y)/2-sy!)*scaleY
    }:null;
    const exposed=(point:Point)=>document.elementFromPoint(point.x,point.y)===e;
    const candidates=center?[
      [0,25],[0,38],[0,14],[-12,25],[12,25],[-12,38],[12,38]
    ].map(([dx,height])=>({x:center.x+dx!*scaleX,y:center.y-height!*scaleY})).filter(exposed):[];
    const relative=previous&&center?{x:(previous.x-center.x)/scaleX,
      height:(center.y-previous.y)/scaleY}:null;
    const inside=!!relative&&Math.abs(relative.x)<=22&&relative.height>=5&&relative.height<=53&&exposed(previous!);
    return {candidate:candidates[0]??null,available:candidates.length,center,inside,relative,
      focus:e.dataset.focusedWorldObject,cursor:e.style.cursor,
      camera:e.dataset.cameraViewOrigin,zone:e.dataset.renderZone,
      viewport:[rect.x,rect.y,rect.width,rect.height],
      hero:e.closest('.game-screen')?.getAttribute('data-player-x')+','+
        e.closest('.game-screen')?.getAttribute('data-player-y')};
  },{foot,previous});
  let selected:Point|undefined;
  const evidence:unknown[]=[];
  try{
    await expect.poll(async()=>{
      const initial=await observe();
      if(initial.candidate){
        await page.mouse.move(initial.candidate.x,initial.candidate.y);
        const live=await observe(initial.candidate);
        evidence.push({point:initial.candidate,...live});
        if(evidence.length>12)evidence.shift();
        if(live.inside&&live.focus==='object/crypt-portal'&&live.cursor==='pointer'){
          selected=initial.candidate;return true;
        }
      }else{
        evidence.push(initial);
        if(evidence.length>12)evidence.shift();
      }
      return false;
    },{timeout:8000,intervals:[100,100,100]}).toBe(true);
  }catch(error){
    console.log('ISO_PORTAL_BODY_EVIDENCE '+JSON.stringify({foot,evidence}));
    throw error;
  }
  return selected!;
}

export async function heldIsoMoveEast(page: Page, canvas: Locator) {
  const before = await heroPoint(page);
  const first = await isoGroundPoint(canvas, { x: before.x + 70, y: before.y });
  const second = await isoGroundPoint(canvas, { x: before.x + 125, y: before.y - 5 });
  await page.mouse.move(first.x, first.y);
  await page.mouse.down();
  try {
    await page.mouse.move(second.x, second.y, { steps: 8 });
    await expect.poll(async () => (await heroPoint(page)).x, { timeout: 5000 })
      .toBeGreaterThan(before.x + 12);
  } finally {
    await page.mouse.up();
  }
}

/** Find visible camp ground for a real primary click, checking the live cursor
 * first so a projected NPC body (including Lio/Toma) cannot steal movement.
 * Candidates are local open-ground offsets, not a hidden world-state query.
 */
export async function campMovementTarget(page: Page, canvas: Locator) {
  const hero = await heroPoint(page);
  for (const [dx, dy] of [[80, 0], [90, -20], [65, 5], [0, -55], [-35, 40], [35, 50]]) {
    try {
      const target = await isoGroundPoint(canvas, { x: hero.x + dx!, y: hero.y + dy! });
      await page.mouse.move(target.x, target.y);
      if (await canvas.evaluate(node => (node as HTMLCanvasElement).style.cursor) === 'crosshair')
        return target;
    } catch (error) {
      if (!(error instanceof Error) || !error.message.startsWith('Projected ground is not exposed')) throw error;
    }
  }
  throw new Error('No exposed camp ground movement target');
}

/** Coordinates of an already projected map marker, independent of SVG glyph
 * shape or zoom. Never coerce missing attributes to a fabricated origin. */
export async function mapMarkerPoint(marker:Locator):Promise<{x:number;y:number}>{
  return marker.evaluate(node=>{
    const x=node.getAttribute('data-map-x'),y=node.getAttribute('data-map-y');
    if(x===null||y===null||!x.trim()||!y.trim()||!Number.isFinite(Number(x))||!Number.isFinite(Number(y)))
      throw Error('Rendered map marker has no finite world anchor: '+node.getAttribute('data-map-marker'));
    return {x:Number(x),y:Number(y)};
  });
}
