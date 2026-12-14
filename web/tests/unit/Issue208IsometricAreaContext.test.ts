// MIT — #208 WG1d2k: scene lifecycle owns the current area's geometry.
// Synthetic area manifests exercise the real scene lifecycle and pointer
// resolver, not the legacy generator's acceptance of these dimensions.
// Phaser/GPU presentation only is replaced; navigation is not mocked.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IsometricScene } from '../../src/game/phaser/IsometricScene';
import { isometricDepth, projectIsometric } from '../../src/game/phaser/isometricProjection';
import { getTownManifest } from '../../src/game/world/townManifest';
import { npcVisualPreset } from '../../src/game/phaser/npcVisuals';
import { getWorldHud, setWorldHud } from '../../src/game/ui/worldReadability';
import type { VillageResident } from '../../src/game/world/villagePopulation';
import type { IsometricPick } from '../../src/game/phaser/isometricPicking';
import type { GameBridge } from '../../src/game/bridge/GameBridge';
import type { GameEvent, GameSnapshot, Point } from '../../src/game/core/types';
import type { GroundLayout } from '../../src/game/phaser/isometricTerrain';
import {createEquipment,rollItemForBase, SeededRng, type GroundItem,type Equipment} from '../../src/game/data/items';

// Localized strings are incidental to the renderer depth contract; use a
// readable identity translator instead of depending on browser i18n startup.
const labelTranslation=vi.hoisted(()=>vi.fn((key:string)=>key));
vi.mock('svelte-i18n', async importOriginal => {
  const actual = await importOriginal<typeof import('svelte-i18n')>();
  const { readable } = await import('svelte/store');
  return { ...actual, _: readable(labelTranslation), locale: readable('en') };
});

vi.mock('phaser', () => {
  function graphics() {
    const g = {
      visible: true, alpha: 1, depth: 0,
      setDepth: vi.fn().mockReturnThis(), setPosition: vi.fn().mockReturnThis(),
      setVisible: vi.fn().mockReturnThis(), setAlpha: vi.fn().mockReturnThis(),
      clear: vi.fn().mockReturnThis(), destroy: vi.fn(),
      fillStyle: vi.fn().mockReturnThis(), fillPoints: vi.fn().mockReturnThis(),
      lineStyle: vi.fn().mockReturnThis(), fillCircle: vi.fn().mockReturnThis(),
      strokeCircle: vi.fn().mockReturnThis(), strokePoints: vi.fn().mockReturnThis(),
      fillEllipse: vi.fn().mockReturnThis(), strokeEllipse: vi.fn().mockReturnThis()
    };
    g.setDepth.mockImplementation((depth: number) => { g.depth = depth; return g; });
    return g;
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
    get worldView() {
      return { x: this.scrollX, y: this.scrollY, right: this.scrollX + this.width / this.zoom,
        bottom: this.scrollY + this.height / this.zoom };
    }
    startFollow = vi.fn().mockReturnThis();
    // The test supplies projected scene coordinates directly, rather than
    // emulating Phaser's screen-to-camera transformation.
    getWorldPoint = (x: number, y: number) => ({ x, y });
  }
  class Sprite {
    originX = 0; originY = 0; depth = 0; visible = true; scaleX=1; scaleY=1;
    flipX=false; frame={name:'__BASE'};
    texture: { key: string;setFilter:ReturnType<typeof vi.fn> };
    constructor(public x: number, public y: number, key: string, frame='__BASE') { this.texture = { key,setFilter:vi.fn() }; this.frame={name:frame}; }
    setOrigin = vi.fn((x: number, y: number) => { this.originX = x; this.originY = y; return this; });
    setScale=vi.fn((x:number,y=x)=>{this.scaleX=x;this.scaleY=y;return this;});
    setPosition = vi.fn((x: number, y: number) => { this.x = x; this.y = y; return this; });
    setDepth = vi.fn((depth: number) => { this.depth = depth; return this; });
    setVisible = vi.fn((visible: boolean) => { this.visible = visible; return this; });
    setTexture = vi.fn((key: string, frame='__BASE') => { this.texture = { key,setFilter:vi.fn() }; this.frame={name:frame}; return this; });
    setFlipX=vi.fn((flip:boolean)=>{this.flipX=flip;return this;});
    setFrame=vi.fn((frame:string)=>{this.frame={name:frame};return this;});
    destroy = vi.fn();
  }
  class Label extends Sprite {
    width = 60; height = 18;
    constructor(x: number, y: number, public text: string,
      public style: { color?: string; fontSize?: string }) { super(x, y, 'text'); }
    setText = vi.fn((text: string) => { this.text = text; return this; });
    setColor = vi.fn((color: string) => { this.style.color = color; return this; });
    setFontSize = vi.fn((fontSize: string) => { this.style.fontSize = fontSize; return this; });
  }
  class Scene {
    private readonly textureKeys = new Set<string>();
    textures = {
      exists: (key: string) => this.textureKeys.has(key),
      addCanvas: vi.fn((key: string, _canvas: HTMLCanvasElement) => {
        this.textureKeys.add(key);
        return { key, setFilter: vi.fn(),add:vi.fn() };
      }),
      remove:vi.fn((key:string)=>{this.textureKeys.delete(key);})
    };
    add = { graphics, sprite: vi.fn((x: number, y: number, key: string, frame?:string) => new Sprite(x, y, key,frame)),
      text: vi.fn((x: number, y: number, text: string, style: { color?: string; fontSize?: string }) =>
        new Label(x, y, text, style)) };
    cameras = { main: new Camera() };
    game = { canvas: { dataset: {}, style: {} } };
    input = { on: vi.fn(), off: vi.fn(), activePointer: { isDown: false } };
    events = { once: vi.fn(), off: vi.fn() };
    time = { now: 0 };
  }
  class Vector2 { constructor(public x: number, public y: number) {} }
  return { default: { Scene, Math: { Vector2 }, Textures: { FilterMode: { NEAREST: 1 } }, Scenes: { Events: {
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

function makeInterior(seed: number, mine: boolean) {
  const obstacles = [{ id: 'fixture-wall', x: 1100, y: 500, width: 60, height: 60 }];
  return {
    layout: { seed, camp: { x: 310, y: 705 }, obstacles },
    interior: { seed, width: mine ? 2000 : 1800, height: mine ? 1600 : 1280,
      tiles: [], doors: [], obstacles },
    theme: { roomVisuals: [], props: [] }
  };
}

const origin = { x: 1400, y: 100 };
const exterior = [-2800, 10, 10800, 5530];
const interior = [120, 10, 3080, 1670];
const mine = [-200, 10, 3600, 1930];
const nextSeed = [-2200, 10, 8800, 4530];

function makeExterior(seed: number, width: number, height: number) {
  return {
    layout: { seed, camp: { x: 310, y: 705 }, obstacles: [] },
    terrain: { width, height, tiles: [], roads: [] },
    dungeonEntrances: [], campResidents: getTownManifest()
  };
}

function setup(realNpc = false, realOverlays = false, realHero=false) {
  ground.rebuild.mockClear();
  ground.sync.mockClear();
  let overlayCaptured=false;
  vi.stubGlobal('document', {
    querySelector: () => overlayCaptured?{}:null,
    createElement: () => ({
      width: 0, height: 0,
      getContext: () => ({ fillStyle: '', imageSmoothingEnabled: false, fillRect: vi.fn(),save:vi.fn(),restore:vi.fn(),translate:vi.fn() })
    })
  });
  if (realOverlays) vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
  let state = {
    worldSeed: 42, zone: 'wilderness', dungeonId: undefined,
    player: { x: 310, y: 705, alive: true }, paused: false, classId: 'PALADIN',
    quest: { status: 'available' },
    enemies: [], interactables: [], effects: { player: [] },
    evadeCooldown: 0, status: 'idle', moveDestination: null
  } as unknown as GameSnapshot;
  let exteriorWorld = makeExterior(state.worldSeed, 6600, 4200);
  let interiorWorld: ReturnType<typeof makeInterior> | null = null;
  let eventListener: ((event: GameEvent) => void) | undefined;
  let visibleDrops:GroundItem[]=[];
  const presentationSnapshot=vi.fn(()=>state),setPointerAim=vi.fn(),visibleGroundLoot=vi.fn(()=>visibleDrops);
  const bridge = {
    presentationSnapshot,setPointerAim,
    wildernessPresentation: () => exteriorWorld,
    dungeonPresentation: () => interiorWorld,
    dungeonExitPosition: () => ({ x: 310, y: 705 }),
    onEvent: (listener: (event: GameEvent) => void) => {
      eventListener = listener; return () => { eventListener = undefined; };
    },
    tick: vi.fn(), finitePopulationEnabled: false,
    setPopulationCamera: vi.fn(), visibleGroundLoot
  } as unknown as GameBridge;
  const scene = new IsometricScene(bridge);
  // Art-only frame work is irrelevant to spatial lifecycle assertions.
  // Keep rebuild, target collection, cutaway, ground sync and pick real.
  Object.assign(scene, {
    ...(realHero?{}:{sprite:vi.fn()}), ...(realNpc ? {} : { renderNpc: vi.fn(() => ({})) }), renderProp: vi.fn(),
    entity: vi.fn(), renderCombat: vi.fn(),
    ...(realOverlays ? {} : { updateWorldLabels: vi.fn() })
  });
  scene.create();
  const camera = scene.cameras.main;
  const probe = scene as unknown as { pick(pointer: Point): IsometricPick };
  function pick(point: Point) {
    return probe.pick(projectIsometric(point, 0, origin));
  }
  function transition(zone: GameSnapshot['zone'], dungeonId?: GameSnapshot['dungeonId'],
    worldSeed = state.worldSeed) {
    if (worldSeed !== state.worldSeed) exteriorWorld = worldSeed === 43
      ? makeExterior(worldSeed, 5200, 3600)
      : makeExterior(worldSeed, 6600, 4200);
    interiorWorld = zone === 'crypt' ? makeInterior(worldSeed, dungeonId === 'mine') : null;
    state = { ...state, zone, dungeonId, worldSeed,
      player: { ...state.player, x: zone === 'crypt' ? 310 : 900, y: 705 } };
    scene.update(1, 16);
  }
  let time = 0;
  function frame(hero: Point, scroll?: Point) {
    state = { ...state, player: { ...state.player, ...hero } };
    if (scroll) { camera.scrollX = scroll.x; camera.scrollY = scroll.y; }
    (scene.time as { now: number }).now = time += 17;
    scene.update(time, 17);
  }
  const emit = (event: GameEvent) => eventListener!(event);
  function replaceExterior() {
    exteriorWorld = makeExterior(state.worldSeed, 8580, 5460);
    scene.update(1, 16);
  }
  const setVisibleDrops=(drops:GroundItem[])=>{visibleDrops=drops;};
  const setEquipment=(equipment:Equipment)=>{state={...state,equipment};};
  const setPaused=(paused:boolean)=>{state={...state,paused};};
  const setOverlayCaptured=(captured:boolean)=>{overlayCaptured=captured;};
  return { scene, camera, pick, transition, frame, emit, replaceExterior, setVisibleDrops,setEquipment,
    presentationSnapshot,setPointerAim,visibleGroundLoot,setPaused,setOverlayCaptured };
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

  it('takes the installed exterior from the bridge even when the seed stays the same', () => {
    const { replaceExterior, pick } = setup();
    expect(pick({ x: 7500, y: 500 }).context.kind).toBe('INVALID');
    replaceExterior();
    expect(ground.rebuild).toHaveBeenLastCalledWith(
      expect.objectContaining({ width: 8580, height: 5460 }), origin);
    expect(pick({ x: 7500, y: 500 }).context.kind).toBe('GROUND');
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

describe('#329 static NPC scene stability', () => {
  it('keeps the same planted civilian sprites through 120 updates and fractional camera scroll', () => {
    const { scene, frame } = setup(true);
    const town = getTownManifest();
    frame({ x: 390, y: 470 });
    const creation = vi.mocked(scene.add.sprite);
    const textures = vi.mocked(scene.textures.addCanvas);
    expect(creation).toHaveBeenCalledTimes(town.length);
    expect(textures).toHaveBeenCalledTimes(town.length);
    expect(textures.mock.calls.every(([,canvas])=>canvas.width===96&&canvas.height===112)).toBe(true);
    const sprites = creation.mock.results.map(result => result.value);
    for (let tick = 0; tick < 120; tick++) {
      const travel = Math.min(tick, 60) * 0.75;
      frame({ x: 390 + travel, y: 470 },
        { x: 800.25 + travel, y: 200.125 + travel / 2 });
    }
    expect(creation).toHaveBeenCalledTimes(town.length);
    expect(textures).toHaveBeenCalledTimes(town.length);
    for (const npc of town) {
      const key = 'ar-npc-' + npcVisualPreset(npc.id, npc.role);
      const sprite = sprites.find(candidate => candidate.texture.key === key)!;
      expect(sprite, npc.id).toBeDefined();
      const p = projectIsometric(npc.position, 0, origin);
      expect(sprite.x).toBe(p.x);
      expect(sprite.y).toBe(p.y);
      expect(sprite.depth).toBe(isometricDepth(npc.position) + 0.5);
      expect(sprite.originX).toBe(0.5);
      expect(sprite.originY).toBe(0.9);
      expect([sprite.scaleX,sprite.scaleY]).toEqual([.5,.5]);
      expect(sprite.visible).toBe(true);
      expect(vi.mocked(sprite.setPosition).mock.calls,'stationary NPC position is rewritten every frame').toEqual([[p.x,p.y]]);
      expect(vi.mocked(sprite.setDepth).mock.calls).toEqual([[isometricDepth(npc.position)+.5]]);
      expect(vi.mocked(sprite.setTexture)).not.toHaveBeenCalled();
      expect(vi.mocked(sprite.destroy)).not.toHaveBeenCalled();
    }
  });

  it('destroys old civilian sprites on zone exit and reuses their stationary art on return', () => {
    const { scene, frame, transition } = setup(true);
    frame({ x: 390, y: 470 });
    const town = getTownManifest();
    const creation = vi.mocked(scene.add.sprite);
    const before = creation.mock.results.map(result => result.value);
    expect(before).toHaveLength(town.length);
    transition('crypt');
    for (const sprite of before) expect(vi.mocked(sprite.destroy)).toHaveBeenCalledTimes(1);
    expect(creation).toHaveBeenCalledTimes(town.length);
    transition('wilderness');
    expect(creation).toHaveBeenCalledTimes(town.length * 2);
    expect(scene.textures.addCanvas).toHaveBeenCalledTimes(town.length);
    for (const npc of town) {
      const key = 'ar-npc-' + npcVisualPreset(npc.id, npc.role);
      const sprite = creation.mock.results.slice(town.length)
        .map(result => result.value).find(candidate => candidate.texture.key === key)!;
      const p = projectIsometric(npc.position, 0, origin);
      expect(sprite, npc.id).toBeDefined();
      expect([sprite.x, sprite.y, sprite.originX, sprite.originY]).toEqual([p.x, p.y, 0.5, 0.9]);
      expect(before).not.toContain(sprite);
    }
  });
});

type DepthObject = { depth: number; text?: string };
function overlayProbe(scene: IsometricScene) {
  return scene as unknown as {
    dungeonDecor: DepthObject; warnings: DepthObject; missiles: DepthObject;
    healthBars: DepthObject; focusRing: DepthObject;
    impacts: { object: DepthObject }[]; worldLabels: Map<string, DepthObject>;
  };
}
function persistentDepths(scene: IsometricScene) {
  const probe = overlayProbe(scene);
  return [probe.missiles.depth, probe.healthBars.depth, probe.focusRing.depth];
}
function expectExpandedOverlays(scene: IsometricScene) {
  const depths = persistentDepths(scene);
  // All legal painter keys are <= width+height; actor-local flashes add .75.
  // Leave their relative order untouched, but keep global overlays above them.
  expect(depths[0]).toBeGreaterThan(6600 + 4200 + 0.75);
  expect(depths.map(depth => depth - depths[0]!)).toEqual([0, 100, 340]);
}
const farHero = { x: 6590, y: 4190 };
const hit: GameEvent = { type: 'damageResolved', sourceId: 'fixture-enemy', targetId: 'hero',
  damageType: 'physical', damage: 47, absorbed: 0, critical: true, dodged: false, blocked: false };

describe('#208 WG1d2l area-owned overlay depth', () => {
  it('initializes persistent global overlays above the whole large exterior painter range', () => {
    const { scene } = setup();
    expectExpandedOverlays(scene);
  });

  it('recomputes persistent depths on dungeon entry, dungeon identity and exterior seed transitions', () => {
    const { scene, transition } = setup();
    transition('crypt');
    expect(persistentDepths(scene)).toEqual([9000, 9100, 9340]);
    transition('crypt', 'mine');
    expect(persistentDepths(scene)).toEqual([9000, 9100, 9340]);
    transition('wilderness', undefined, 43);
    expect(persistentDepths(scene)).toEqual([9000, 9100, 9340]);
    transition('wilderness', undefined, 42);
    expectExpandedOverlays(scene);
    transition('crypt');
    expect(persistentDepths(scene)).toEqual([9000, 9100, 9340]);
  });

  it('puts a new cast cue above all area-local actor effects', () => {
    const { scene, frame, emit } = setup(false, true);
    frame(farHero);
    emit({ type: 'cast', skillId: 'basicAttack', ...farHero });
    const probe = overlayProbe(scene);
    expect(probe.impacts).toHaveLength(1);
    const depth = probe.impacts[0]!.object.depth;
    expect(depth).toBeGreaterThan(6600 + 4200 + .75);
    expect(depth).toBe(probe.missiles.depth + 50);
    expect(depth).toBeLessThan(probe.healthBars.depth);
  });

  it('puts real floating damage text above the large area, above health bars and below focus', () => {
    const { scene, frame, emit } = setup(false, true);
    frame(farHero);
    emit(hit);
    const probe = overlayProbe(scene);
    const text = probe.impacts.find(impact => impact.object.text === '-47')?.object;
    expect(text).toBeDefined();
    expect(text!.depth).toBeGreaterThan(6600 + 4200 + .75);
    expect(text!.depth).toBe(probe.missiles.depth + 200);
    expect(text!.depth).toBeGreaterThan(probe.healthBars.depth);
    expect(text!.depth).toBeLessThan(probe.focusRing.depth);
  });

  it('creates world labels at the current area overlay depth after each exterior rebuild', () => {
    const { scene, frame, transition } = setup(false, true);
    frame({ x: 390, y: 470 });
    const probe = overlayProbe(scene);
    const label = () => probe.worldLabels.get('npc/warden_vesna')!;
    // A rebuild recenters the camera away from the camp and starts a
    // normal 100 ms label refresh interval. Drive the scene clock while
    // the camera returns to the camp instead of expecting a new label
    // on the first 17 ms frame. No renderer throttle is bypassed.
    const returnCameraToCamp = () => {
      for (let i = 0; i < 7; i++) frame({ x: 390, y: 470 }, { x: 900, y: 200 });
    };
    expect(label()).toBeDefined();
    expect(label().depth).toBeGreaterThan(6600 + 4200 + .75);
    expect(label().depth).toBe(probe.focusRing.depth + 10);
    transition('wilderness', undefined, 43);
    returnCameraToCamp();
    expect(label()).toBeDefined();
    expect(label().depth).toBe(9350);
    transition('wilderness', undefined, 42);
    returnCameraToCamp();
    expect(label()).toBeDefined();
    expect(label().depth).toBeGreaterThan(6600 + 4200 + .75);
    expect(label().depth).toBe(probe.focusRing.depth + 10);
  });

  it('retains the original overlay depth values in a smaller interior (control)', () => {
    const { scene, transition } = setup();
    transition('crypt');
    expect(persistentDepths(scene)).toEqual([9000, 9100, 9340]);
  });

  it('keeps ground warnings and actor-local impact cues in their original layers (control)', () => {
    const { scene, frame, emit } = setup(false, true);
    frame(farHero);
    const probe = overlayProbe(scene);
    expect(probe.dungeonDecor.depth).toBe(-95);
    expect(probe.warnings.depth).toBe(-90);
    emit(hit);
    const local = probe.impacts.filter(impact => impact.object.text === undefined);
    expect(local.length).toBeGreaterThan(0);
    expect(local.every(impact => impact.object.depth === isometricDepth(farHero) + .75)).toBe(true);
    emit({ type: 'cryptTrapWindup', id: 'fixture-trap', ...farHero, radius: 48 });
    expect(probe.impacts.at(-1)!.object.depth).toBe(-89);
  });
});

describe('#208 WG1d2n read-only renderer input geometry', () => {
  it('publishes the owning area extent, not the projected camera or viewport size', () => {
    const { scene, frame } = setup();
    const dataset = scene.game.canvas.dataset;
    expect(dataset.renderer).toBe('isometric-preview');
    expect(dataset.areaBounds).toBe('6600,4200');
    frame({ x: 3000, y: 1700 }, { x: 1900.5, y: 1700.25 });
    expect(dataset.areaBounds).toBe('6600,4200');
  });

  it('replaces the input extent on interior identity, exterior seed and zone changes', () => {
    const { scene, transition } = setup();
    const dataset = scene.game.canvas.dataset;
    transition('crypt');
    expect(dataset.areaBounds).toBe('1800,1280');
    transition('crypt', 'mine');
    expect(dataset.areaBounds).toBe('2000,1600');
    transition('wilderness', undefined, 43);
    expect(dataset.areaBounds).toBe('5200,3600');
    transition('wilderness', undefined, 42);
    expect(dataset.areaBounds).toBe('6600,4200');
  });

  it('clears the current input extent when the scene shuts down', () => {
    const { scene } = setup();
    const dataset = scene.game.canvas.dataset;
    expect(dataset.areaBounds).toBe('6600,4200');
    const shutdown = vi.mocked(scene.events.once).mock.calls
      .find(([event]) => event === 'shutdown');
    expect(shutdown).toBeDefined();
    shutdown![1]();
    expect(dataset.areaBounds).toBeUndefined();
    expect(dataset.renderer).toBeUndefined();
    expect(dataset.cameraViewOrigin).toBeUndefined();
  });
});

describe('#399 ground loot sprite lifecycle',()=>{
  it('renders only visible loot, shares family textures, retains exact foot/depth and removes filtered or collected drops',()=>{
    const {scene,frame,pick,setVisibleDrops,transition}=setup();
    const makeDrop=(id:string,templateId:string,x:number,y:number):GroundItem=>({
      id,x,y,item:rollItemForBase(templateId,'item-'+id,100,'COMMON',new SeededRng(7))!
    });
    const first=makeDrop('drop-a','broadsword',900,500);
    const second=makeDrop('drop-b','broadsword',1000,500);
    const small=makeDrop('drop-c','signet',1100,500);
    const armor=makeDrop('drop-d','hauberk',1200,500);
    const creation=vi.mocked(scene.add.sprite);
    const textures=vi.mocked(scene.textures.addCanvas);
    setVisibleDrops([first,second,small,armor]);
    frame({x:900,y:450});
    expect(creation).toHaveBeenCalledTimes(4);
    expect(textures).toHaveBeenCalledTimes(3);
    expect(textures.mock.calls.every(([,canvas])=>canvas.width===64&&canvas.height===40)).toBe(true);
    const sprites=creation.mock.results.map(result=>result.value);
    for(const [index,drop] of [first,second,small,armor].entries()){
      const sprite=sprites[index]!;
      const p=projectIsometric(drop,0,origin);
      expect([sprite.x,sprite.y,sprite.depth,sprite.originX,sprite.originY])
        .toEqual([p.x,p.y,isometricDepth(drop)+.5,.5,.5]);
      expect(sprite.texture.key).toBe('ar-ground-loot-'+['sword','sword','pouch','armor'][index]);
      expect([sprite.scaleX,sprite.scaleY]).toEqual([.5,.5]);
      expect(pick(drop).context).toEqual({kind:'LOOT',id:drop.id});
    }
    frame({x:950,y:450});
    expect(creation).toHaveBeenCalledTimes(4);
    expect(textures).toHaveBeenCalledTimes(3);
    setVisibleDrops([second,small]);
    frame({x:950,y:450});
    expect(sprites[0]!.destroy).toHaveBeenCalledTimes(1);
    expect(sprites[3]!.destroy).toHaveBeenCalledTimes(1);
    expect(sprites[1]!.destroy).not.toHaveBeenCalled();
    expect(pick(first).context.kind).toBe('GROUND');
    expect(pick(second).context).toEqual({kind:'LOOT',id:second.id});
    setVisibleDrops([]);
    transition('crypt');
    expect(sprites[1]!.destroy).toHaveBeenCalledTimes(1);
    expect(sprites[2]!.destroy).toHaveBeenCalledTimes(1);
    setVisibleDrops([first]);
    transition('wilderness');
    expect(creation).toHaveBeenCalledTimes(5);
    expect(textures).toHaveBeenCalledTimes(3);
    expect(pick(first).context).toEqual({kind:'LOOT',id:first.id});
  });
});

describe('#399 V2 hero hand atlas residency',()=>{
  it('updates the live hero texture on equipment changes and releases old family atlases',()=>{
    const {scene,frame,setEquipment,transition}=setup(false,false,true);
    const gear=createEquipment();
    setEquipment(gear);
    const p={x:900,y:500};
    frame(p);
    const creation=vi.mocked(scene.add.sprite);
    const textures=vi.mocked(scene.textures.addCanvas);
    expect(creation).toHaveBeenCalledTimes(1);
    const hero=creation.mock.results[0]!.value;
    const initial=hero.texture.key;
    expect([hero.scaleX,hero.scaleY]).toEqual([.5,.5]);
    expect([textures.mock.calls[0]![1].width,textures.mock.calls[0]![1].height]).toEqual([384,1120]);
    expect(scene.game.canvas.dataset.nativeArtScale).toBe('2');
    expect(initial).toBe('ar-hero-PALADIN-empty-empty-s');
    expect(scene.textures.exists(initial)).toBe(true);
    gear.MAIN_HAND=rollItemForBase('broadsword','a',100,'COMMON',new SeededRng(7))!;
    setEquipment(gear);frame(p);
    const sword=hero.texture.key;
    expect(sword).toBe('ar-hero-PALADIN-SWORD-empty-s');
    expect(scene.textures.exists(initial)).toBe(false);
    expect(scene.textures.exists(sword)).toBe(true);
    expect(creation).toHaveBeenCalledTimes(1);
    expect(textures).toHaveBeenCalledTimes(2);
    gear.MAIN_HAND={...gear.MAIN_HAND,id:'b',upgrades:1};
    setEquipment(gear);frame(p);
    expect(hero.texture.key).toBe(sword);
    expect(textures).toHaveBeenCalledTimes(2);
    frame({x:910,y:490});
    const east=hero.texture.key;
    expect(east).toBe('ar-hero-PALADIN-SWORD-empty-e');
    expect(scene.textures.exists(sword)).toBe(true);
    gear.OFF_HAND=rollItemForBase('shield','c',100,'COMMON',new SeededRng(9))!;
    setEquipment(gear);frame({x:910,y:490});
    expect(hero.texture.key).toBe('ar-hero-PALADIN-SWORD-SHIELD-e');
    expect(scene.textures.exists(sword)).toBe(false);
    expect(scene.textures.exists(east)).toBe(false);
    expect(scene.game.canvas.dataset.heroHandArt).toBe(hero.texture.key);
    expect([hero.originX,hero.originY,hero.depth]).toEqual([.5,.9,1400.5]);
    const equipped=hero.texture.key;
    transition('crypt');
    expect(hero.destroy).toHaveBeenCalledTimes(1);
    const current=creation.mock.results.at(-1)!.value;
    expect(current.texture.key).toMatch(/^ar-hero-PALADIN-SWORD-SHIELD-/);
    expect(scene.textures.exists(equipped)).toBe(true);
    const shutdown=vi.mocked(scene.events.once).mock.calls.find(([event])=>event==='shutdown');
    shutdown![1]();
    expect(scene.game.canvas.dataset.heroHandArt).toBeUndefined();
    expect(scene.game.canvas.dataset.nativeArtScale).toBeUndefined();
    expect(scene.textures.exists(equipped)).toBe(false);
    expect(scene.textures.exists(current.texture.key)).toBe(false);
  });
});

describe('#399 V3 equipped armor atlas residency',()=>{
  it('updates both armor slots in the existing hero sprite and releases all obsolete combinations',()=>{
    const {scene,frame,setEquipment,transition}=setup(false,false,true);
    const gear=createEquipment();
    const item=(templateId:string,id:string)=>rollItemForBase(templateId,id,100,'COMMON',new SeededRng(7))!;
    gear.MAIN_HAND=item('broadsword','s');gear.OFF_HAND=item('shield','o');
    const p={x:900,y:500};
    const east={x:910,y:490};
    setEquipment(gear);frame(p);
    const creation=vi.mocked(scene.add.sprite);
    const textures=vi.mocked(scene.textures.addCanvas);
    const hero=creation.mock.results[0]!.value;
    const prefix='ar-hero-PALADIN-SWORD-SHIELD-';
    const plain=hero.texture.key;
    expect(plain).toBe(prefix+'s');
    gear.HELMET=item('helm','h');
    setEquipment(gear);frame(p);
    const helmet=hero.texture.key;
    expect(helmet).toBe(prefix+'armor-helm-empty-s');
    expect(scene.textures.exists(plain)).toBe(false);
    gear.CHEST=item('hauberk','c');
    setEquipment(gear);frame(p);
    const full=hero.texture.key;
    expect(full).toBe(prefix+'armor-helm-hauberk-s');
    expect(scene.textures.exists(helmet)).toBe(false);
    frame(east);
    const fullEast=hero.texture.key;
    expect(fullEast).toBe(prefix+'armor-helm-hauberk-e');
    expect(scene.textures.exists(full)).toBe(true);
    gear.CHEST={...gear.CHEST,id:'c2',rarity:'MYTHIC',upgrades:3};
    const count=textures.mock.calls.length;
    setEquipment(gear);frame(east);
    expect(hero.texture.key).toBe(fullEast);
    expect(textures).toHaveBeenCalledTimes(count);
    gear.HELMET=null;
    setEquipment(gear);frame(east);
    const chest=hero.texture.key;
    expect(chest).toBe(prefix+'armor-empty-hauberk-e');
    expect(scene.textures.exists(full)).toBe(false);
    expect(scene.textures.exists(fullEast)).toBe(false);
    gear.CHEST=null;
    setEquipment(gear);frame(east);
    const bare=hero.texture.key;
    expect(bare).toBe(prefix+'e');
    // Bare prefix is also the prefix of every armored key; it must not
    // retain stale armored variants on returning to the same hands.
    expect(scene.textures.exists(chest)).toBe(false);
    expect(creation).toHaveBeenCalledTimes(1);
    expect(scene.game.canvas.dataset.heroHandArt).toBe(bare);
    expect([hero.originX,hero.originY,hero.depth]).toEqual([.5,.9,1400.5]);
    gear.CHEST=item('hauberk','c3');
    setEquipment(gear);frame(east);
    const beforeZone=hero.texture.key;
    transition('crypt');
    expect(hero.destroy).toHaveBeenCalledTimes(1);
    const current=creation.mock.results.at(-1)!.value;
    expect(current.texture.key).toMatch(/^ar-hero-PALADIN-SWORD-SHIELD-armor-empty-hauberk-/);
    expect(scene.textures.exists(beforeZone)).toBe(true);
    const shutdown=vi.mocked(scene.events.once).mock.calls.find(([event])=>event==='shutdown');
    shutdown![1]();
    expect(scene.game.canvas.dataset.heroHandArt).toBeUndefined();
    expect(scene.textures.exists(beforeZone)).toBe(false);
    expect(scene.textures.exists(current.texture.key)).toBe(false);
  });
});


describe('#399 V4b glove and boot atlas residency',()=>{
  it('uses the same hero sprite and releases all obsolete limb combinations',()=>{
    const {scene,frame,setEquipment,transition}=setup(false,false,true);
    const gear=createEquipment();
    const item=(templateId:string,id:string)=>rollItemForBase(templateId,id,100,'COMMON',new SeededRng(7))!;
    gear.MAIN_HAND=item('broadsword','s');gear.OFF_HAND=item('shield','o');
    const p={x:900,y:500},east={x:910,y:490};
    setEquipment(gear);frame(p);
    const creation=vi.mocked(scene.add.sprite);
    const textures=vi.mocked(scene.textures.addCanvas);
    const hero=creation.mock.results[0]!.value;
    const prefix='ar-hero-PALADIN-SWORD-SHIELD-';
    const plain=hero.texture.key;
    expect(plain).toBe(prefix+'s');
    gear.GLOVES=item('gauntlets','g');
    setEquipment(gear);frame(p);
    const gloves=hero.texture.key;
    expect(gloves).toBe(prefix+'armor-empty-empty-limbs-gauntlets-empty-s');
    expect(scene.textures.exists(plain)).toBe(false);
    gear.BOOTS=item('greaves','b');
    setEquipment(gear);frame(p);
    const both=hero.texture.key;
    expect(both).toBe(prefix+'armor-empty-empty-limbs-gauntlets-greaves-s');
    expect(scene.textures.exists(gloves)).toBe(false);
    frame(east);
    const bothEast=hero.texture.key;
    expect(bothEast).toBe(prefix+'armor-empty-empty-limbs-gauntlets-greaves-e');
    expect(scene.textures.exists(both)).toBe(true);
    gear.BOOTS={...gear.BOOTS,id:'b2',upgrades:1};
    const count=textures.mock.calls.length;
    setEquipment(gear);frame(east);
    expect(hero.texture.key).toBe(bothEast);
    expect(textures).toHaveBeenCalledTimes(count);
    gear.GLOVES=null;
    setEquipment(gear);frame(east);
    const boots=hero.texture.key;
    expect(boots).toBe(prefix+'armor-empty-empty-limbs-empty-greaves-e');
    expect(scene.textures.exists(both)).toBe(false);
    expect(scene.textures.exists(bothEast)).toBe(false);
    gear.BOOTS=null;
    setEquipment(gear);frame(east);
    expect(hero.texture.key).toBe(prefix+'e');
    expect(scene.textures.exists(boots)).toBe(false);
    expect(creation).toHaveBeenCalledTimes(1);
    expect(scene.game.canvas.dataset.heroHandArt).toBe(hero.texture.key);
    expect([hero.originX,hero.originY,hero.depth]).toEqual([.5,.9,1400.5]);
    gear.BOOTS=item('greaves','b3');
    setEquipment(gear);frame(east);
    const beforeZone=hero.texture.key;
    transition('crypt');
    expect(hero.destroy).toHaveBeenCalledTimes(1);
    const current=creation.mock.results.at(-1)!.value;
    expect(current.texture.key).toMatch(/^ar-hero-PALADIN-SWORD-SHIELD-armor-empty-empty-limbs-empty-greaves-/);
    expect(scene.textures.exists(beforeZone)).toBe(true);
    const shutdown=vi.mocked(scene.events.once).mock.calls.find(([event])=>event==='shutdown');
    shutdown![1]();
    expect(scene.game.canvas.dataset.heroHandArt).toBeUndefined();
    expect(scene.textures.exists(beforeZone)).toBe(false);
    expect(scene.textures.exists(current.texture.key)).toBe(false);
  });
});


describe('#399 V5 inactive native actor atlas cache',()=>{
  it('evicts only unused native actor views and releases the retained ones on shutdown',()=>{
    const {scene,frame}=setup(false,false,true);
    frame({x:900,y:500});
    const probe=scene as unknown as {
      ensureAtlas(actor:import('../../src/game/phaser/pixelSpriteAtlas').PixelActor,view:'s'):string;
      pruneActorAtlases():void;
      sprites:Map<string,ReturnType<typeof scene.add.sprite>>;
    };
    const types=['skeleton','skeletonArcher','skeletonMage','wolf','spider','ghoul','zombie','wraith','corruptedBoar','banditFighter','cultMage'] as const;
    const keys=types.map(actor=>probe.ensureAtlas(actor,'s'));
    const live=scene.add.sprite(0,0,keys[0]!);
    probe.sprites.set('ENEMY/native-fixture',live);
    probe.pruneActorAtlases();
    expect(scene.textures.exists(keys[0]!)).toBe(true);
    expect(keys.filter(key=>scene.textures.exists(key))).toHaveLength(9);
    probe.sprites.delete('ENEMY/native-fixture');live.destroy();
    probe.pruneActorAtlases();
    expect(keys.filter(key=>scene.textures.exists(key))).toHaveLength(8);
    const shutdown=vi.mocked(scene.events.once).mock.calls.find(([event])=>event==='shutdown');
    shutdown![1]();
    expect(keys.some(key=>scene.textures.exists(key))).toBe(false);
  });
});


describe('#399 V6 actual actor variant texture residency',()=>{
  it('shares stable bandit recipe atlases across enemy instances, movement, death and zone exit',()=>{
    const {scene,frame,transition}=setup(false,false,true);
    frame({x:900,y:500});
    const probe=scene as unknown as {
      sprite(key:string,actor:'banditFighter',point:Point,pose:'idle'|'run'|'death',frame:number,aim?:Point,facing?:'s'):void;
      sprites:Map<string,ReturnType<typeof scene.add.sprite>>;
    };
    const seen=new Set<string>();
    const positions={x:910,y:510};
    for(let i=0;i<30;i++){
      const id='ENEMY/population-bandit-'+i;
      probe.sprite(id,'banditFighter',positions,'idle',0,undefined,'s');
      const sprite=probe.sprites.get(id)!;
      const key=sprite.texture.key;
      seen.add(key);
      expect([sprite.scaleX,sprite.scaleY,sprite.originX,sprite.originY,sprite.depth])
        .toEqual([.5,.5,.5,.9,1420.5]);
      probe.sprite(id,'banditFighter',{x:912,y:511},'run',2,undefined,'s');
      expect(probe.sprites.get(id)).toBe(sprite);
      expect(sprite.texture.key).toBe(key);
      probe.sprite(id,'banditFighter',positions,'death',2,undefined,'s');
      expect(probe.sprites.get(id)).toBe(sprite);
      expect(sprite.texture.key).toBe(key);
    }
    expect(seen.size,'live bandits use one fixed appearance').toBe(3);
    expect([...seen].every(k=>scene.textures.exists(k))).toBe(true);
    const instances=[...probe.sprites].filter(([id])=>id.startsWith('ENEMY/')).map(([,s])=>s);
    transition('crypt');
    expect(instances.every(s=>vi.mocked(s.destroy).mock.calls.length===1)).toBe(true);
    expect([...probe.sprites.keys()].some(id=>id.startsWith('ENEMY/'))).toBe(false);
    const shutdown=vi.mocked(scene.events.once).mock.calls.find(([event])=>event==='shutdown');
    shutdown![1]();
    expect([...seen].some(k=>scene.textures.exists(k))).toBe(false);
  });
});

describe('#399 P1 renderer mutation budget',()=>{
  it('initializes the filter once per shared atlas instead of per actor per frame',()=>{
    const {scene}=setup(false,false,true);
    const probe=scene as unknown as {
      sprite(key:string,actor:'wolf',point:Point,pose:'idle'|'run',frame:number,aim?:Point,facing?:'s'|'e'):void;
      sprites:Map<string,ReturnType<typeof scene.add.sprite>>;
    };
    for(let i=0;i<20;i++)for(let j=0;j<12;j++)
      probe.sprite('ENEMY/wolf-'+j,'wolf',{x:900+j,y:500},'idle',0,undefined,'s');
    const registrations=vi.mocked(scene.textures.addCanvas).mock.results.filter(r=>r.value.key==='ar-pixel-wolf-iso-s');
    expect(registrations).toHaveLength(1);
    expect(vi.mocked(registrations[0]!.value.setFilter).mock.calls.length,'atlas filter must be initialized at registration').toBe(1);
    for(const sprite of probe.sprites.values())expect(sprite.texture.setFilter).not.toHaveBeenCalled();
  });

  it('skips redundant stationary actor mutations but applies real movement, animation and facing changes',()=>{
    const {scene}=setup(false,false,true);
    const probe=scene as unknown as {
      sprite(key:string,actor:'wolf',point:Point,pose:'idle'|'run',frame:number,aim?:Point,facing?:'s'|'e'):void;
      sprites:Map<string,ReturnType<typeof scene.add.sprite>>;
    };
    const id='ENEMY/wolf-0',p={x:900,y:500};
    probe.sprite(id,'wolf',p,'idle',0,undefined,'s');
    const sprite=probe.sprites.get(id)!;
    for(const setter of [sprite.setPosition,sprite.setDepth,sprite.setFrame,sprite.setFlipX,sprite.setVisible])
      vi.mocked(setter).mockClear();
    for(let i=0;i<20;i++)probe.sprite(id,'wolf',p,'idle',0,undefined,'s');
    expect([sprite.setPosition,sprite.setDepth,sprite.setFrame,sprite.setFlipX,sprite.setVisible]
      .reduce((n,f)=>n+vi.mocked(f).mock.calls.length,0),'unchanged sprite mutates Phaser state').toBe(0);
    probe.sprite(id,'wolf',{x:910,y:510},'run',2,undefined,'e');
    expect(probe.sprites.get(id)).toBe(sprite);
    expect(sprite.texture.key).toBe('ar-pixel-wolf-iso-e');
    expect([sprite.x,sprite.y,sprite.depth]).toEqual([1800,810,1420.5]);
    expect(sprite.frame.name).toBe('run-2');
  });
});


describe('#399 P2a frame-local read budget',()=>{
  it('reads one fresh presentation snapshot per ordinary frame including labels',()=>{
    const {frame,presentationSnapshot}=setup(false,true);
    presentationSnapshot.mockClear();
    for(let i=0;i<20;i++)frame({x:390,y:470});
    expect(presentationSnapshot.mock.calls.length,'duplicate frame snapshots').toBe(20);
  });

  it('uses a single fresh snapshot for a standalone pointer pick and never builds targets under UI',()=>{
    const {pick,presentationSnapshot,visibleGroundLoot,setPaused,setOverlayCaptured}=setup();
    const point={x:3000,y:500};
    presentationSnapshot.mockClear();visibleGroundLoot.mockClear();
    expect(pick(point).context).toEqual({kind:'GROUND',position:point});
    expect(presentationSnapshot.mock.calls.length,'duplicate standalone pick snapshots').toBe(1);
    expect(visibleGroundLoot.mock.calls.length).toBe(1);
    setPaused(true);
    presentationSnapshot.mockClear();visibleGroundLoot.mockClear();
    expect(pick(point).context).toEqual({kind:'UI'});
    expect(presentationSnapshot.mock.calls.length).toBe(1);
    expect(visibleGroundLoot.mock.calls.length).toBe(0);
    setPaused(false);setOverlayCaptured(true);
    expect(pick(point).context).toEqual({kind:'UI'});
    expect(visibleGroundLoot.mock.calls.length).toBe(0);
    setOverlayCaptured(false);
    expect(pick(point).context).toEqual({kind:'GROUND',position:point});
    expect(visibleGroundLoot.mock.calls.length).toBe(1);
  });

  it('uses one current state for hover, label lookup and aim without retaining it across input events',()=>{
    const {scene,presentationSnapshot,setPointerAim,setPaused}=setup();
    const probe=scene as unknown as {hover(pointer:Point&{isDown:boolean;wasTouch:boolean}):void};
    const point={x:3000,y:500};
    const pointer={...projectIsometric(point,0,origin),isDown:false,wasTouch:false};
    presentationSnapshot.mockClear();
    probe.hover(pointer);
    expect(presentationSnapshot.mock.calls.length,'duplicate hover snapshots').toBe(1);
    expect(setPointerAim).toHaveBeenLastCalledWith(point,null);
    expect(scene.game.canvas.style.cursor).toBe('crosshair');
    setPaused(true);presentationSnapshot.mockClear();
    probe.hover(pointer);
    expect(presentationSnapshot.mock.calls.length).toBe(1);
    expect(scene.game.canvas.style.cursor).toBe('default');
    setPaused(false);probe.hover(pointer);
    expect(scene.game.canvas.style.cursor).toBe('crosshair');
  });

  it('reuses the tick snapshot for held movement and stationary focus refresh',()=>{
    const {scene,frame,presentationSnapshot,setPointerAim}=setup(false,true);
    const probe=scene as unknown as {held:{begin(point:Point,time:number):void};focusUntil:number};
    const point={x:3000,y:500},projected=projectIsometric(point,0,origin);
    Object.assign(scene.input.activePointer,{...projected,isDown:true,wasTouch:false});
    Object.assign(scene.game.canvas,{getBoundingClientRect:()=>({left:0,top:0,width:800,height:600})});
    Object.assign(scene,{scale:{width:800,height:600}});
    Object.assign(document,{elementFromPoint:()=>scene.game.canvas});
    probe.held.begin(point,0);
    presentationSnapshot.mockClear();
    frame({x:390,y:470});
    expect(setPointerAim).toHaveBeenLastCalledWith(point,null);
    expect(probe.focusUntil).toBe(Infinity);
    expect(presentationSnapshot.mock.calls.length,'duplicate held/focus frame snapshots').toBe(1);
    Object.assign(scene.input.activePointer,{isDown:false});
    presentationSnapshot.mockClear();
    for(let i=0;i<7;i++)frame({x:390,y:470});
    expect(presentationSnapshot.mock.calls.length).toBe(7);
  });
});

describe('#399 P2a Phaser event boundary',()=>{
  it('handles the actual pointermove callback second argument as the hovered-object array',()=>{
    const {scene,presentationSnapshot,setPointerAim,setPaused}=setup();
    const listener=vi.mocked(scene.input.on).mock.calls.find(([event])=>event==='pointermove');
    expect(listener).toBeDefined();
    const point={x:3000,y:500},pointer={...projectIsometric(point,0,origin),isDown:false,wasTouch:false};
    const callback=listener![1] as unknown as (pointer:Point,currentlyOver:unknown[])=>void;
    presentationSnapshot.mockClear();
    expect(()=>callback.call(scene,pointer,[]),'Phaser pointermove payload is not a GameSnapshot').not.toThrow();
    expect(presentationSnapshot.mock.calls.length).toBe(1);
    expect(setPointerAim).toHaveBeenLastCalledWith(point,null);
    setPaused(true);
    callback.call(scene,pointer,[]);
    expect(scene.game.canvas.style.cursor).toBe('default');
  });
});


describe('#399 P4a world-label work budget',()=>{
  function fixture(){
    const f=setup(false,true);
    const probe=f.scene as unknown as {
      updateWorldLabels(state:GameSnapshot):void;
      campResidents:ReturnType<typeof getTownManifest>;
      villageResidents:VillageResident[];
      focusedWorldId:string;focusUntil:number;
      worldLabels:Map<string,{text:string;x:number;y:number;visible:boolean;
        setPosition:ReturnType<typeof vi.fn>;setVisible:ReturnType<typeof vi.fn>;destroy:ReturnType<typeof vi.fn>}>;
      focusRing:{strokeEllipse:ReturnType<typeof vi.fn>};
    };
    const near={...getTownManifest()[0]!,position:{x:400,y:400}};
    const far={...near,id:'far_warden',nameKey:'town.entry.far_warden.name',position:{x:5000,y:4000}};
    probe.campResidents=[near,far];
    probe.villageResidents=[{id:'far_villager',role:'civilian',position:{x:5000,y:4100},capability:'planned'}];
    f.camera.scrollX=1000;f.camera.scrollY=200;
    const drop=(id:string,templateId:string,x:number,y:number):GroundItem=>({
      id,x,y,item:rollItemForBase(templateId,'item-'+id,100,'COMMON',new SeededRng(7))!
    });
    f.setVisibleDrops([drop('near','broadsword',420,400),drop('far','shield',5000,4000)]);
    const refresh=()=>{
      (f.scene.time as {now:number}).now+=101;
      probe.updateWorldLabels(f.presentationSnapshot());
    };
    return {...f,probe,near,far,refresh};
  }

  it('resolves names only after projected camera and label eligibility checks, and refreshes newly visible names',()=>{
    const previous=getWorldHud();
    try{
      setWorldHud({...previous,npcNames:true,loot:'always',highlight:true});
      const {probe,near,far,camera,refresh}=fixture();
      labelTranslation.mockClear();
      refresh();
      const names=labelTranslation.mock.calls.map(([key])=>key);
      expect(names).toContain(near.nameKey);
      expect(names).toContain('item.base.broadsword');
      expect(names,'offscreen names must not be resolved').not.toContain(far.nameKey);
      expect(names).not.toContain('village.far_villager.name');
      expect(names).not.toContain('item.base.shield');
      const old=probe.worldLabels.get('npc/'+near.id)!;
      expect(old.text).toBe(near.nameKey);
      expect(probe.worldLabels.has('loot/near')).toBe(true);
      expect(probe.worldLabels.has('npc/'+far.id)).toBe(false);
      const p=projectIsometric(far.position,48,origin);
      camera.scrollX=p.x-400;camera.scrollY=p.y-300;
      labelTranslation.mockClear();
      refresh();
      expect(labelTranslation.mock.calls.map(([key])=>key)).toContain(far.nameKey);
      expect(probe.worldLabels.get('npc/'+far.id)?.text).toBe(far.nameKey);
      expect(probe.worldLabels.has('loot/far')).toBe(true);
      expect(probe.worldLabels.has('npc/'+near.id)).toBe(false);
      expect(old.destroy).toHaveBeenCalledTimes(1);
    }finally{setWorldHud(previous);}
  });

  it('does not rewrite unchanged label transforms on the next 100ms refresh',()=>{
    const previous=getWorldHud();
    try{
      setWorldHud({...previous,npcNames:true,loot:'always'});
      const {probe,refresh}=fixture();
      refresh();
      const labels=[...probe.worldLabels.values()];
      expect(labels.length).toBeGreaterThanOrEqual(2);
      const positions=labels.map(l=>[l.x,l.y]);
      for(const label of labels){label.setPosition.mockClear();label.setVisible.mockClear();}
      refresh();
      expect([...probe.worldLabels.values()]).toEqual(labels);
      expect(labels.map(l=>[l.x,l.y])).toEqual(positions);
      expect(labels.reduce((n,l)=>n+l.setPosition.mock.calls.length+l.setVisible.mock.calls.length,0),
        'unchanged labels must not mutate Phaser transforms').toBe(0);
    }finally{setWorldHud(previous);}
  });

  it('preserves quest punctuation, focused loot highlighting with names off, and preference invalidation',()=>{
    const previous=getWorldHud();
    try{
      setWorldHud({...previous,npcNames:false,loot:'off',highlight:true});
      const {probe,near,refresh}=fixture();
      probe.focusedWorldId='loot/near';probe.focusUntil=100000;
      probe.focusRing.strokeEllipse.mockClear();
      refresh();
      expect(probe.worldLabels.get('npc/'+near.id)?.text).toBe('!');
      expect(probe.worldLabels.has('loot/near')).toBe(false);
      const foot=projectIsometric({x:420,y:400},0,origin);
      expect(probe.focusRing.strokeEllipse).toHaveBeenLastCalledWith(foot.x,foot.y,48,24);
      setWorldHud({...previous,npcNames:true,loot:'hover',highlight:true});
      refresh();
      expect(probe.worldLabels.get('npc/'+near.id)?.text).toBe(near.nameKey);
      expect(probe.worldLabels.has('loot/near')).toBe(true);
      setWorldHud({...previous,npcNames:false,loot:'off',highlight:false});
      probe.focusRing.strokeEllipse.mockClear();
      refresh();
      expect(probe.worldLabels.get('npc/'+near.id)?.text).toBe('!');
      expect(probe.worldLabels.has('loot/near')).toBe(false);
      expect(probe.focusRing.strokeEllipse).not.toHaveBeenCalled();
    }finally{setWorldHud(previous);}
  });
});
