// MIT — #208 WG1d2k: scene lifecycle owns the current area's geometry.
// Synthetic area manifests exercise the real scene lifecycle and pointer
// resolver, not the legacy generator's acceptance of these dimensions.
// Phaser/GPU presentation only is replaced; navigation is not mocked.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IsometricScene } from '../../src/game/phaser/IsometricScene';
import { projectIsometric } from '../../src/game/phaser/isometricProjection';
import type { IsometricPick } from '../../src/game/phaser/isometricPicking';
import type { GameBridge } from '../../src/game/bridge/GameBridge';
import type { GameSnapshot, Point } from '../../src/game/core/types';
import type { GroundLayout } from '../../src/game/phaser/isometricTerrain';

vi.mock('phaser', () => {
  function graphics() {
    return {
      visible: true, alpha: 1,
      setDepth: vi.fn().mockReturnThis(), setPosition: vi.fn().mockReturnThis(),
      setVisible: vi.fn().mockReturnThis(), setAlpha: vi.fn().mockReturnThis(),
      clear: vi.fn().mockReturnThis(), destroy: vi.fn(),
      fillStyle: vi.fn().mockReturnThis(), fillPoints: vi.fn().mockReturnThis()
    };
  }
  class Camera {
    width = 800; height = 600; zoom = 1; scrollX = 0; scrollY = 0;
    setBounds = vi.fn().mockReturnThis();
    setZoom = vi.fn((zoom: number) => { this.zoom = zoom; return this; });
    centerOn = vi.fn((x: number, y: number) => {
      this.scrollX = x - this.width / 2;
      this.scrollY = y - this.height / 2;
      return this;
    });
    startFollow = vi.fn().mockReturnThis();
    // The test supplies projected scene coordinates directly, rather than
    // emulating Phaser's screen-to-camera transformation.
    getWorldPoint = (x: number, y: number) => ({ x, y });
  }
  class Scene {
    add = { graphics };
    cameras = { main: new Camera() };
    game = { canvas: { dataset: {}, style: {} } };
    input = { on: vi.fn(), off: vi.fn(), activePointer: { isDown: false } };
    events = { once: vi.fn(), off: vi.fn() };
    time = { now: 0 };
  }
  class Vector2 { constructor(public x: number, public y: number) {} }
  return { default: { Scene, Math: { Vector2 }, Scenes: { Events: {
    DESTROY: 'destroy', SHUTDOWN: 'shutdown'
  } } } };
});

const ground = vi.hoisted(() => ({ rebuild: vi.fn(), sync: vi.fn() }));
vi.mock('../../src/game/phaser/isometricGroundLayer', () => ({
  IsometricGroundLayer: class {
    total = 0; count = 0;
    rebuild = ground.rebuild;
    sync = ground.sync;
    clear() {}
  }
}));

vi.mock('../../src/game/world/wildernessRuntime', () => ({
  buildWilderness(seed: number) {
    return {
      layout: { seed, camp: { x: 310, y: 705 }, obstacles: [] },
      terrain: { width: seed === 43 ? 5200 : 6600,
        height: seed === 43 ? 3600 : 4200, tiles: [], roads: [] },
      features: [], structures: [], villages: []
    };
  }
}));

vi.mock('../../src/game/world/dungeonRuntime', () => ({
  buildCryptWorld(seed: number) {
    const mine = seed === ((42 ^ 0x4d494e45) >>> 0);
    const obstacles = [{ id: 'fixture-wall', x: 1100, y: 500, width: 60, height: 60 }];
    return {
      layout: { seed, camp: { x: 310, y: 705 }, obstacles },
      dungeon: { seed, width: mine ? 2000 : 1800, height: mine ? 1600 : 1280,
        tiles: [], doors: [], obstacles },
      theme: { roomVisuals: [], props: [] }
    };
  }
}));

const origin = { x: 1400, y: 100 };
const exterior = [-2800, 10, 10800, 5530];
const interior = [120, 10, 3080, 1670];
const mine = [-200, 10, 3600, 1930];
const nextSeed = [-2200, 10, 8800, 4530];

function setup() {
  ground.rebuild.mockClear();
  ground.sync.mockClear();
  vi.stubGlobal('document', { querySelector: () => null });
  let state = {
    worldSeed: 42, zone: 'wilderness', dungeonId: undefined,
    player: { x: 310, y: 705, alive: true }, paused: false, classId: 'paladin',
    enemies: [], interactables: [], effects: { player: [] },
    evadeCooldown: 0, status: 'idle', moveDestination: null
  } as unknown as GameSnapshot;
  const bridge = {
    presentationSnapshot: () => state,
    onEvent: () => () => {},
    tick: vi.fn(), finitePopulationEnabled: false,
    visibleGroundLoot: () => []
  } as unknown as GameBridge;
  const scene = new IsometricScene(bridge);
  // Art-only frame work is irrelevant to spatial lifecycle assertions.
  // Keep rebuild, target collection, cutaway, ground sync and pick real.
  Object.assign(scene, {
    sprite: vi.fn(), renderNpc: vi.fn(() => ({})), renderProp: vi.fn(),
    entity: vi.fn(), renderCombat: vi.fn(), updateWorldLabels: vi.fn()
  });
  scene.create();
  const camera = scene.cameras.main;
  const probe = scene as unknown as { pick(pointer: Point): IsometricPick };
  function pick(point: Point) {
    return probe.pick(projectIsometric(point, 0, origin));
  }
  function transition(zone: GameSnapshot['zone'], dungeonId?: GameSnapshot['dungeonId'],
    worldSeed = state.worldSeed) {
    state = { ...state, zone, dungeonId, worldSeed,
      player: { ...state.player, x: zone === 'crypt' ? 310 : 900, y: 705 } };
    scene.update(1, 16);
  }
  return { camera, pick, transition };
}
afterEach(() => vi.unstubAllGlobals());

describe('#208 owning-area isometric scene lifecycle', () => {
  it('initializes the camera from the same large manifest as ground', () => {
    const { camera } = setup();
    expect(ground.rebuild).toHaveBeenLastCalledWith(
      expect.objectContaining({ width: 6600, height: 4200 } satisfies Partial<GroundLayout>), origin);
    expect(camera.setBounds).toHaveBeenLastCalledWith(...exterior);
  });

  it('accepts a clear projected ground point beyond the old wilderness edge', () => {
    const { pick } = setup();
    const point = { x: 3000, y: 500 };
    expect(pick(point)).toEqual({ ground: point, aim: point, context: { kind: 'GROUND', position: point } });
  });

  it('replaces camera bounds on entry and restores them on exit', () => {
    const { camera, transition } = setup();
    transition('crypt');
    expect(ground.rebuild).toHaveBeenLastCalledWith(
      expect.objectContaining({ width: 1800, height: 1280 }), origin);
    expect(camera.setBounds).toHaveBeenLastCalledWith(...interior);
    expect(vi.mocked(camera.setBounds).mock.invocationCallOrder.at(-1)!)
      .toBeLessThan(vi.mocked(camera.centerOn).mock.invocationCallOrder.at(-1)!);
    transition('wilderness');
    expect(camera.setBounds).toHaveBeenLastCalledWith(...exterior);
    const destination = projectIsometric({ x: 900, y: 705 }, 0, origin);
    expect(camera.centerOn).toHaveBeenLastCalledWith(destination.x, destination.y);
  });

  it('rejects points beyond either edge of a smaller interior', () => {
    const { pick, transition } = setup();
    transition('crypt');
    expect(pick({ x: 1810, y: 500 }).context.kind).toBe('INVALID');
    expect(pick({ x: 600, y: 1300 }).context.kind).toBe('INVALID');
  });

  it('updates bounds for a different dungeon identity within the same zone', () => {
    const { camera, transition } = setup();
    transition('crypt');
    transition('crypt', 'mine');
    expect(ground.rebuild).toHaveBeenLastCalledWith(
      expect.objectContaining({ width: 2000, height: 1600 }), origin);
    expect(camera.setBounds).toHaveBeenLastCalledWith(...mine);
  });

  it('rebuilds bounds when a different seed stays in the same exterior zone', () => {
    const { camera, transition } = setup();
    transition('wilderness', undefined, 43);
    expect(ground.rebuild).toHaveBeenLastCalledWith(
      expect.objectContaining({ width: 5200, height: 3600 }), origin);
    expect(camera.setBounds).toHaveBeenLastCalledWith(...nextSeed);
  });

  it('blocks interior walls, accepts clear ground and discards old walls on exit', () => {
    const { pick, transition } = setup();
    const wall = { x: 1130, y: 530 }, clear = { x: 900, y: 500 };
    transition('crypt');
    expect(pick(wall).context.kind).toBe('INVALID');
    expect(pick(clear).context.kind).toBe('GROUND');
    transition('wilderness');
    expect(pick(wall).context.kind).toBe('GROUND');
  });
});
