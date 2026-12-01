// MIT — Test-only geometry for real exposed world-canvas input.
import type { Point } from '../../src/game/core/types';

type AreaBounds = Readonly<{ width: number; height: number }>;
type ExposedClick = { x: number; y: number; worldX: number; worldY: number };

/** Self-contained Playwright evaluation function. Read only the published
 * renderer geometry and actual exposed pixels, never simulation state.
 * A null goal reads only the current Cartesian area extent for survey margins.
 * Keep the original desired-point priority, inset and sampling order.
 */
export function sampleIsometricInput(node: Element, goal: Readonly<Point> | null):
  { bounds: AreaBounds; click: ExposedClick | null } {
  const element = node as HTMLCanvasElement;
  const extent = element.dataset.areaBounds ?? '';
  const [width, height] = extent.split(',').map(Number);
  if (!/^[1-9][0-9]*,[1-9][0-9]*$/.test(extent)
    || !Number.isSafeInteger(width) || !Number.isSafeInteger(height)) {
    throw new Error('Invalid isometric area bounds: ' + extent);
  }
  const bounds = { width: width!, height: height! };
  if (goal === null) return { bounds, click: null };

  // Same ground-plane transform as projectIsometric/unprojectIsometric.
  // Read the origin and camera in this single browser evaluation.
  const originText = element.dataset.projectionOrigin;
  const [ox, oy] = (originText ?? '').split(',').map(Number);
  if (!originText || !Number.isFinite(ox) || !Number.isFinite(oy)) {
    throw new Error('Missing isometric projection origin');
  }
  const desired = { x: ox! + (goal.x - goal.y), y: oy! + (goal.x / 2 + goal.y / 2) };
  const rect = element.getBoundingClientRect();
  const [sx, sy] = (element.dataset.cameraViewOrigin ?? element.dataset.cameraOrigin ?? '').split(',').map(Number);
  const zoom = Number(element.dataset.cameraZoom ?? 1);
  if (!Number.isFinite(desired.x) || !Number.isFinite(desired.y)
    || !Number.isFinite(zoom) || zoom <= 0 || !Number.isFinite(sx) || !Number.isFinite(sy)
    || !element.width || !element.height || rect.width <= 0 || rect.height <= 0) {
    return { bounds, click: null };
  }
  const desiredX = rect.left + (desired.x - sx!) * zoom * rect.width / element.width;
  const desiredY = rect.top + (desired.y - sy!) * zoom * rect.height / element.height;
  let best: { click: ExposedClick; score: number } | null = null;
  const consider = (x: number, y: number) => {
    if (x < rect.left + 12 || x > rect.right - 12 || y < rect.top + 12 || y > rect.bottom - 12
      || document.elementFromPoint(x, y) !== element) return;
    const px = sx! + (x - rect.left) * element.width / rect.width / zoom - ox!;
    const py = sy! + (y - rect.top) * element.height / rect.height / zoom - oy!;
    const wx = py + px / 2, wy = py - px / 2;
    // Exclude the empty corners outside this area's projected diamond.
    if (wx < 0 || wx >= bounds.width || wy < 0 || wy >= bounds.height) return;
    const score = Math.hypot(x - desiredX, y - desiredY);
    if (!best || score < best.score) best = { click: { x, y, worldX: wx, worldY: wy }, score };
  };
  consider(desiredX, desiredY);
  for (let y = rect.top + 16; y <= rect.bottom - 12; y += 24)
    for (let x = rect.left + 16; x <= rect.right - 12; x += 24) consider(x, y);
  return { bounds, click: (best as { click: ExposedClick; score: number } | null)?.click ?? null };
}
