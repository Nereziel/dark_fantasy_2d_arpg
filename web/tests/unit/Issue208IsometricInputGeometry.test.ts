// MIT — #208 WG1d2n: real natural-gate input sampling with synthetic DOM geometry.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { projectIsometric } from '../../src/game/phaser/isometricProjection';
import { sampleIsometricInput } from '../support/isometricInputGeometry';

type Point = { x: number; y: number };
const origin = { x: 1400, y: 100 };

function canvasAt(target: Point, areaBounds: string | undefined, zoom = 1, scale = 1) {
  const p = projectIsometric(target, 0, origin);
  const width = 800, height = 600;
  const rect = { left: 100, top: 50, width: width * scale, height: height * scale,
    right: 100 + width * scale, bottom: 50 + height * scale };
  const element = {
    width, height,
    dataset: { renderer: 'isometric-preview', areaBounds,
      projectionOrigin: '1400,100',
      cameraViewOrigin: (p.x - width / (2 * zoom)) + ',' + (p.y - height / (2 * zoom)),
      cameraZoom: String(zoom) },
    getBoundingClientRect: () => rect
  } as unknown as HTMLCanvasElement;
  const center = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  const hit = vi.fn((_x: number, _y: number): Element | null => element);
  vi.stubGlobal('document', { elementFromPoint: hit });
  return { element, center, hit };
}
afterEach(() => vi.unstubAllGlobals());

describe('#208 area-local input sampler used by the natural browser gate', () => {
  it('accepts a real exposed point beyond both old prototype axes, including CSS scale and mobile zoom', () => {
    const goal = { x: 5100, y: 3100 };
    const { element, center } = canvasAt(goal, '6600,4200', .82, .5);
    const sample = sampleIsometricInput(element, goal);
    expect(sample.bounds).toEqual({ width: 6600, height: 4200 });
    expect(sample.click).not.toBeNull();
    expect(sample.click!.x).toBeCloseTo(center.x);
    expect(sample.click!.y).toBeCloseTo(center.y);
    expect(sample.click!.worldX).toBeCloseTo(goal.x);
    expect(sample.click!.worldY).toBeCloseTo(goal.y);
  });

  it('never selects exposed pixels outside the smaller current area', () => {
    const far = { x: 1200, y: 900 };
    const { element, hit } = canvasAt(far, '400,300');
    expect(sampleIsometricInput(element, far).click).toBeNull();
    expect(hit).toHaveBeenCalled();
    const edge = { x: 400, y: 150 };
    const local = canvasAt(edge, '400,300');
    const click = sampleIsometricInput(local.element, edge).click!;
    expect(click).not.toBeNull();
    expect(click.worldX).toBeGreaterThanOrEqual(0);
    expect(click.worldX).toBeLessThan(400);
    expect(click.worldY).toBeGreaterThanOrEqual(0);
    expect(click.worldY).toBeLessThan(300);
  });

  it('retains the existing desired-pixel priority and never chooses an occluded pixel', () => {
    const goal = { x: 390, y: 470 };
    const { element, center, hit } = canvasAt(goal, '2200,1400');
    expect(sampleIsometricInput(element, goal).click)
      .toEqual({ ...center, worldX: goal.x, worldY: goal.y });
    hit.mockImplementation((x, y) => x === center.x && y === center.y ? null : element);
    const click = sampleIsometricInput(element, goal).click!;
    expect(click).not.toBeNull();
    expect({ x: click.x, y: click.y }).not.toEqual(center);
    hit.mockReturnValue(null);
    expect(sampleIsometricInput(element, goal).click).toBeNull();
  });

  it.each([undefined, '', '0,1400', '2200,-1', 'NaN,1400', '2200,1400,1',
    '2200.5,1400', '2200, 1400', '9007199254740992,1400'])('rejects invalid extent %s without a legacy fallback', extent => {
    const { element } = canvasAt({ x: 390, y: 470 }, extent);
    expect(() => sampleIsometricInput(element, null)).toThrow('Invalid isometric area bounds');
    expect(() => sampleIsometricInput(element, { x: 390, y: 470 })).toThrow('Invalid isometric area bounds');
  });

  it('reads the extent alone without probing pixel visibility', () => {
    const { element, hit } = canvasAt({ x: 390, y: 470 }, '2200,1400');
    expect(sampleIsometricInput(element, null)).toEqual({ bounds: { width: 2200, height: 1400 }, click: null });
    expect(hit).not.toHaveBeenCalled();
  });
});
