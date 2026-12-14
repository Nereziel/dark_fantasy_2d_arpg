// MIT — default 2:1 isometric presentation; simulation remains Cartesian.
import Phaser from 'phaser';
import { get } from 'svelte/store';
import { _ as translate, locale } from 'svelte-i18n';
import { RARITIES } from '../data/items';
import { ACT_I_QUEST_CATALOG } from '../quests/actIQuestChain';
import { VILLAGE_QUESTS } from '../quests/villageQuests';
import { presentedNpcQuest, questOfferMarker } from '../quests/npcQuestPresentation';
import { itemDisplayName } from '../items/itemName';
import { groundLootVisualKind, renderGroundLootTexture, type GroundLootKind } from './groundLootArt';
import {ART_TEXTURE_SCALE,actorAtlasEvictions,MAX_WARM_ACTOR_ATLASES} from './nativePixelArt';
import {enemyRigVariant,type RigVariant} from './actorRigRecipes';
import { heroHands, type HeroHands } from './heroHandArt';
import { heroArmor, heroEquipmentAtlasPrefix, type HeroArmor } from './heroArmorArt';
import type { ClassId } from '../data/classes';
import { layoutWorldLabels, getWorldHud, worldLabelVisible, npcWorldLabel, roleMarker, skillCueStyle } from '../ui/worldReadability';
import { occluderDepthAt } from './isometricOcclusion';
import type { GameBridge } from '../bridge/GameBridge';
import type { GameEvent, GameSnapshot, Point, ZoneId } from '../core/types';
import { EnemyPresentation, snapshotEnemyWindup } from './isometricEnemyPresentation';
import { miniBossWarnings } from './isometricMiniBossWarnings';
import type { ActIDungeonEntrance } from '../world/actIDungeonEntrances';
import { dungeonPortalTargets, dungeonPortalCommand, dungeonRenderSeed } from '../world/dungeonPortalPresentation';
import { planOptionalDungeonDecorations } from '../world/optionalDungeonDecorations';
import { IsometricGroundLayer } from './isometricGroundLayer';
import { groundCameraEnvelope } from './isometricGroundResidency';
import { actorResident, populationCameraContext } from './isometricPopulationViewport';
import { staticPaintBounds, staticPaintVisible } from './isometricStaticCulling';
import type { IsometricRect } from './isometricProjection';
import { wildernessGroundLayout, cryptGroundLayout, type GroundLayout } from './isometricTerrain';
import type { TownEntry } from '../world/townManifest';
import { npcVisualPreset, renderNpcTexture, type NpcVisualPreset } from './npcVisuals';
import { propPreset, propBody, renderPropTexture, decorativeCryptProps, type PropPreset } from './propVisuals';
import type { CryptProp } from '../world/cryptTheme';
import type { EnvironmentObjectId } from '../world/environmentInteractions';
import { ACTOR_RADIUS, createZoneNavigation, type Obstacle } from '../world/navigation';
import { contextToCommand, cursorForContext } from '../input/contextResolver';
import { resolveWorldPointerAction } from '../input/bindings';
import { dispatchCombatAction } from '../input/combatActionDispatcher';
import { HeldPointerMovement } from '../input/heldMovement';
import { projectIsometric, isometricBounds, isometricDepth } from './isometricProjection';
import { pickIsometricPointer, type IsometricTarget } from './isometricPicking';
import type { IsometricOccluder } from './isometricOcclusion';
import { obstacleMaterial, planObstacleArt, type ObstacleMaterial } from './isometricProps';
import { planBuildingArt } from './isometricBuildings';
import type { SettlementStructure } from '../world/settlementStructures';
import type { VillageResident } from '../world/villagePopulation';
import { heroCutaway } from './isometricCutaway';
import { activeFacingAim, directionalPixelView, resolveActorFacing, sampleEnemyMotion, type EnemyMotionMemory, type DirectionalPixelView } from './isometricActorFacing';
import type { IsometricFacing } from './isometricProjection';
import { playerAnimation } from '../entities/playerAnimation';
import { projectCombatCircle, projectCombatCone, combatHealthBar } from './isometricCombat';
import { classGroundEffects, summonPresentation } from './isometricClassEffects';
import { planIsometricImpact } from './isometricImpactFeedback';
import { enemyHoverIdentity } from '../ui/enemyHoverIdentity';
import { getVisualPreferences, shouldReduceMotion } from '../ui/visualPreferences';
import {
  PIXEL_ANIMATIONS, PIXEL_ANIMATION_FRAMES, PIXEL_FRAME_WIDTH, PIXEL_FRAME_HEIGHT,
  directionalPixelAtlasKey, pixelFrame, pixelTimelineFrame, renderPixelAtlas,
  type PixelActor, type PixelAnimation
} from './pixelSpriteAtlas';

// Stable projection translation, independent of the current area's dimensions.
const ORIGIN = { x: 1400, y: 100 };
const project = (p: Readonly<Point>, z = 0) => projectIsometric(p, z, ORIGIN);


type ImpactVisual = {
  object: Phaser.GameObjects.Graphics | Phaser.GameObjects.Text;
  position: Readonly<Point>; started: number; duration: number; rise: number;
};
const MAX_IMPACT_VISUALS = 64;
// Preserve the established overlay order and legacy depths on small maps.
// Actor-local impact flashes use painter depth + .75, below this band.
const MIN_OVERLAY_DEPTH = 9000;
const OVERLAY_OFFSET = {
  skillCue: 50, healthBars: 100, floatingText: 200, focusRing: 340, worldLabel: 350
} as const;

export class IsometricScene extends Phaser.Scene {
  private readonly impacts: ImpactVisual[] = [];
  private readonly worldLabels = new Map<string, Phaser.GameObjects.Text>();
  private nextLabelUpdate = 0;
  private hudKey = '';
  private focusedWorldId = '';
  private focusUntil = 0;
  private focusRing!: Phaser.GameObjects.Graphics;
  private labelLanguage = '';
  private readonly enemyPresentation = new EnemyPresentation();
  private ground!: IsometricGroundLayer;
  private dungeonDecor!: Phaser.GameObjects.Graphics;
  private warnings!: Phaser.GameObjects.Graphics;
  private missiles!: Phaser.GameObjects.Graphics;
  private healthBars!: Phaser.GameObjects.Graphics;
  private anchor!: Phaser.GameObjects.Graphics;
  private villageResidents: readonly VillageResident[] = [];
  private campResidents: readonly TownEntry[] = [];
  private exterior?: ReturnType<GameBridge['wildernessPresentation']>;
  private interior?: ReturnType<GameBridge['dungeonPresentation']>;
  private readonly npcPresets = new Map<string,NpcVisualPreset>();
  private decorativeProps:readonly CryptProp[]=[];
  private readonly walls: Phaser.GameObjects.Graphics[] = [];
  private readonly wallPaintBounds: (IsometricRect | null)[] = [];
  private readonly occluders: IsometricOccluder[] = [];
  private opaqueOccluders: readonly IsometricOccluder[] = [];
  private lastCutawayHero: Point | undefined;
  private readonly actors = new Map<string, Phaser.GameObjects.Graphics>();
  private readonly sprites = new Map<string, Phaser.GameObjects.Sprite>();
  private readonly heroAtlasKeys=new Set<string>();
  private readonly actorAtlasLastUsed=new Map<string,number>();
  private heroAtlasPrefix:string|undefined;
  private readonly enemyMotion = new Map<string, EnemyMotionMemory>();
  private actorEnvelope:IsometricRect|null=null;
  private readonly facingMemory = new Map<string, { point: Point; facing: IsometricFacing }>();
  private obstacles: readonly Obstacle[] = [];
  private navigation!: ReturnType<typeof createZoneNavigation>;
  private overlayDepthBase = MIN_OVERLAY_DEPTH;
  private seed: number | undefined;
  private zone: ZoneId | undefined;
  private dungeonId: GameSnapshot['dungeonId'];
  private dungeonEntrances: readonly ActIDungeonEntrance[] = [];
  private readonly held = new HeldPointerMovement();

  private mobilePortrait():boolean {
    return typeof window!=='undefined' && window.matchMedia('(max-width:650px) and (orientation:portrait) and (pointer:coarse)').matches;
  }
  private cameraZoom():number {return (this.mobilePortrait()?.82:1)*getVisualPreferences().cameraZoom;}

  constructor(private readonly bridge: GameBridge) { super({ key: 'Isometric' }); }

  create(): void {
    this.ground = new IsometricGroundLayer(this);
    this.dungeonDecor = this.add.graphics().setDepth(-95);
    this.warnings = this.add.graphics().setDepth(-90);
    this.missiles = this.add.graphics();
    this.healthBars = this.add.graphics();
    this.focusRing = this.add.graphics();
    const state = this.bridge.presentationSnapshot();
    this.rebuild(state);
    const p = project(state.player);
    this.anchor = this.add.graphics().setPosition(p.x, p.y).setVisible(false);
    this.cameras.main.setZoom(this.cameraZoom()).centerOn(p.x, p.y)
      .startFollow(this.anchor, true, 0.12, 0.12);
    this.syncGround(p);
    // Stable diagnostic value retained for existing browser tooling.
    this.game.canvas.dataset.renderer = 'isometric-preview';
    this.game.canvas.dataset.nativeArtScale=String(ART_TEXTURE_SCALE);
    this.game.canvas.dataset.projectionOrigin = ORIGIN.x + ',' + ORIGIN.y;
    this.input.mouse?.disableContextMenu();
    this.input.on('pointerdown', this.click, this);
    this.input.on('pointermove', this.hover, this);
    this.input.on('pointerup', this.release, this);
    this.input.on('gameout', this.clearWorldFocus, this);
    const unsubscribe = this.bridge.onEvent(event => this.onImpactEvent(event));
    const onDestroy = () => { unsubscribe(); this.impacts.length = 0; this.enemyPresentation.clear(); };
    this.events.once(Phaser.Scenes.Events.DESTROY, onDestroy);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      unsubscribe();
      this.events.off(Phaser.Scenes.Events.DESTROY, onDestroy);
      this.clearImpacts();
      this.ground.clear();
      this.input.off('pointerdown', this.click, this);
      this.input.off('pointermove', this.hover, this);
      this.input.off('pointerup', this.release, this);
      this.input.off('gameout', this.clearWorldFocus, this);
      this.release();
      this.worldLabels.clear();
      this.nextLabelUpdate = 0;
      this.actors.clear();
      // Release scene-owned actor textures only after every live sprite has
      // released them. High-resolution atlases must not outlive the scene.
      for(const sprite of this.sprites.values())sprite.destroy();
      this.sprites.clear();
      this.retainHeroAtlases();
      for(const key of this.actorAtlasLastUsed.keys())if(this.textures.exists(key))this.textures.remove(key);
      this.actorAtlasLastUsed.clear();
      this.enemyMotion.clear();
      this.actorEnvelope=null;
      this.bridge.setPopulationCamera(null);
      this.enemyPresentation.clear();
      this.facingMemory.clear();
      this.npcPresets.clear();
      this.walls.length = 0;
      this.wallPaintBounds.length = 0;
      this.occluders.length = 0;
      this.opaqueOccluders = [];
      this.lastCutawayHero = undefined;
      if (this.game.canvas) {
        delete this.game.canvas.dataset.renderer;
        delete this.game.canvas.dataset.projectionOrigin;
        delete this.game.canvas.dataset.areaBounds;
        delete this.game.canvas.dataset.renderZone;
        delete this.game.canvas.dataset.cameraOrigin;
        delete this.game.canvas.dataset.cameraZoom;
        delete this.game.canvas.dataset.cameraViewOrigin;
        delete this.game.canvas.dataset.groundChunks;
        delete this.game.canvas.dataset.groundResidentChunks;
        delete this.game.canvas.dataset.propMaterials;
        delete this.game.canvas.dataset.buildingCount;
        delete this.game.canvas.dataset.staticLayers;
        delete this.game.canvas.dataset.staticVisibleLayers;
        delete this.game.canvas.dataset.enemyResidentCount;
        delete this.game.canvas.dataset.enemyRosterCount;
        delete this.game.canvas.dataset.worldLabels;
        delete this.game.canvas.dataset.npcMarkers;
        delete this.game.canvas.dataset.npcLabels;
        delete this.game.canvas.dataset.npcVisuals;
        delete this.game.canvas.dataset.propVisuals;
        delete this.game.canvas.dataset.focusedWorldObject;
        delete this.game.canvas.dataset.enemyHover;
        delete this.game.canvas.dataset.lootLabels;
        delete this.game.canvas.dataset.heroHandArt;
        delete this.game.canvas.dataset.nativeArtScale;
        delete this.game.canvas.dataset.actorAtlasCount;
        this.game.canvas.style.cursor = 'default';
      }
    });
  }

  private polygon(g: Phaser.GameObjects.Graphics, points: readonly Point[], color: number): void {
    g.fillStyle(color).fillPoints(points.map(p => new Phaser.Math.Vector2(p.x, p.y)), true);
  }

  /** Ground, camera and picking consume the same area's geometry. */
  private rebuildArea(layout: GroundLayout, obstacles: readonly Obstacle[]): void {
    const navigation = createZoneNavigation(layout, obstacles);
    const bounds = isometricBounds(layout.width, layout.height, 90, 40, ORIGIN);
    this.ground.rebuild(layout, ORIGIN);
    this.obstacles = obstacles;
    this.navigation = navigation;
    // Presentation-only diagnostic for input tooling. The navigation instance
    // remains the authority; DOM attributes never feed back into gameplay.
    this.game.canvas.dataset.areaBounds = navigation.bounds.width + ',' + navigation.bounds.height;
    // The highest legal local painter key is at the far area corner.
    // Reserve a full unit above it (including local impact offsets).
    const maxPainterDepth = isometricDepth({ x: layout.width, y: layout.height });
    this.overlayDepthBase = Math.max(MIN_OVERLAY_DEPTH, Math.ceil(maxPainterDepth) + 1);
    this.missiles.setDepth(this.overlayDepthBase);
    this.healthBars.setDepth(this.overlayDepthBase + OVERLAY_OFFSET.healthBars);
    this.focusRing.setDepth(this.overlayDepthBase + OVERLAY_OFFSET.focusRing);
    this.cameras.main.setBounds(bounds.x, bounds.y, bounds.width, bounds.height);
  }

  private rebuild(state: GameSnapshot, exterior = this.bridge.wildernessPresentation(),
    interior = this.bridge.dungeonPresentation()): void {
    this.seed = state.worldSeed;
    this.zone = state.zone;
    this.dungeonId = state.dungeonId;
    this.exterior = exterior;
    this.interior = interior;
    this.dungeonEntrances = [];
    this.dungeonDecor.clear();
    for (const label of this.worldLabels.values()) label.destroy();
    this.worldLabels.clear();
    this.focusedWorldId=''; this.focusUntil=0;
    this.focusRing?.clear();
    this.nextLabelUpdate = 0;
    this.clearImpacts();
    for (const wall of this.walls) wall.destroy();
    this.walls.length = 0;
    this.wallPaintBounds.length = 0;
    this.occluders.length = 0;
    this.opaqueOccluders = [];
    this.lastCutawayHero = undefined;
    for (const actor of this.actors.values()) actor.destroy();
    this.actors.clear();
    for (const sprite of this.sprites.values()) sprite.destroy();
    this.sprites.clear();
    this.enemyMotion.clear();
    this.enemyPresentation.clear();
    this.facingMemory.clear();
    this.villageResidents = [];
    this.campResidents = [];
    this.decorativeProps=[];
    this.npcPresets.clear();
    const buildings = new Map<string, SettlementStructure>();
    if (state.zone === 'wilderness') {
      const world = exterior;
      this.dungeonEntrances=world.dungeonEntrances;
      for (const structure of world.structures ?? []) buildings.set(structure.obstacle.id, structure);
      this.villageResidents = (world.villages ?? []).flatMap(v=>v.residents);
      this.campResidents = world.campResidents;
      for(const npc of [...this.campResidents,...this.villageResidents])
        this.npcPresets.set(npc.id,npcVisualPreset(npc.id,npc.role));
      this.rebuildArea(wildernessGroundLayout(world.terrain), world.layout.obstacles);
    } else {
      const world = interior;
      if (!world) throw new Error('Missing active dungeon presentation');
      this.rebuildArea(cryptGroundLayout(world.interior,state.dungeonId), world.layout.obstacles);
      if(world.theme)this.decorativeProps=decorativeCryptProps(world.theme);
      // Open passages only: never paint or announce a hidden secret entrance.
      for(const door of world.interior.doors) {
        if(door.kind!=='open') continue;
        for(const foot of [door.portalA,door.portalB]) {
          const p=project(foot);
          this.dungeonDecor.fillStyle(0xb99c69,.18).fillEllipse(p.x,p.y,42,18);
          this.dungeonDecor.lineStyle(2,0xd2bb89,.85).strokeEllipse(p.x,p.y,42,18);
          this.dungeonDecor.fillStyle(0xdac295,.9).fillRect(p.x-20,p.y-7,4,9).fillRect(p.x+16,p.y-7,4,9);
        }
      }
      for(const decoration of planOptionalDungeonDecorations(world.interior,state.dungeonId)){
        this.polygon(this.dungeonDecor,decoration.points.map(p=>project(p)),decoration.color);
      }
    }
    this.game.canvas.dataset.groundChunks = String(this.ground.total);
    this.game.canvas.dataset.renderZone = state.zone;
    // Static layered art shares the exact collision footprint. Split long
    // obstacles into bounded sections to preserve local painter depth.
    const materials = new Set<ObstacleMaterial>();
    for (const wall of this.obstacles) {
      const building = buildings.get(wall.id);
      if (building) {
        // Keep the building footprint intact but fade facade and roof independently.
        // Stable insertion order at the same depth keeps roof paint above the facade.
        const art = planBuildingArt(wall, building, ORIGIN);
        for (const group of art.layers) {
          const g = this.add.graphics().setDepth(group.occluder.depth);
          for (const layer of group.paint) this.polygon(g, layer.points, layer.color);
          this.walls.push(g);
          this.wallPaintBounds.push(staticPaintBounds(group.paint));
          this.occluders.push(group.occluder);
        }
        continue;
      }
      const material = obstacleMaterial(wall.id, state.zone,state.dungeonId);
      materials.add(material);
      for (let dy = 0; dy < wall.height; dy += 80) for (let dx = 0; dx < wall.width; dx += 80) {
        const rect = { x: wall.x + dx, y: wall.y + dy,
          width: Math.min(80, wall.width - dx), height: Math.min(80, wall.height - dy) };
        const art = planObstacleArt(rect, material, dungeonRenderSeed(state), ORIGIN);
        const g = this.add.graphics().setDepth(art.occluder.depth);
        for (const layer of art.paint) this.polygon(g, layer.points, layer.color);
        this.walls.push(g);
        this.wallPaintBounds.push(staticPaintBounds(art.paint));
        this.occluders.push(art.occluder);
      }
    }
    this.game.canvas.dataset.propMaterials = [...materials].sort().join(',');
    this.game.canvas.dataset.buildingCount = String(buildings.size);
    this.game.canvas.dataset.staticLayers = String(this.walls.length);
    this.updateCutaway(state.player);
  }

  /** Phaser camera scroll is unzoomed; compute the effective ground view
   * around its centre. At the current fixed zoom this equals the scroll rect. */
  private projectedCameraView():IsometricRect|null{
    const c=this.cameras.main;
    if(c.width<=0||c.height<=0||!Number.isFinite(c.zoom)||c.zoom<=0)return null;
    const width=c.width/c.zoom,height=c.height/c.zoom;
    return {x:c.scrollX+(c.width-width)/2,y:c.scrollY+(c.height-height)/2,width,height};
  }
  private syncPopulationCamera():void{
    const view=this.projectedCameraView();
    if(this.bridge.finitePopulationEnabled&&view)
      this.bridge.setPopulationCamera(populationCameraContext(view,ORIGIN));
  }
  private enemyResident(id:string,position:Readonly<Point>):boolean{
    return !this.bridge.finitePopulationEnabled||!this.actorEnvelope
      ||actorResident(project(position),this.actorEnvelope,this.sprites.has('ENEMY/'+id));
  }
  private syncGround(follow: Readonly<Point>): void {
    const camera = this.cameras.main;
    // Read-only camera diagnostics for browser acceptance.
    // Values are projected scene units, not Cartesian world coordinates.
    const cameraOrigin = camera.scrollX + ',' + camera.scrollY;
    if (this.game.canvas.dataset.cameraOrigin !== cameraOrigin)
      this.game.canvas.dataset.cameraOrigin = cameraOrigin;
    // The camera remains unrotated; the visible rectangle accounts for zoom.
    // Include both current scroll and the destination to cover follow lag.
    if (camera.width <= 0 || camera.height <= 0) return;
    const view=this.projectedCameraView();
    if(!view)return;
    this.game.canvas.dataset.cameraZoom=String(camera.zoom);
    this.game.canvas.dataset.cameraViewOrigin=view.x+','+view.y;
    const envelope = groundCameraEnvelope(view, follow);
    this.actorEnvelope=envelope;
    this.syncPopulationCamera();
    this.ground.sync(envelope);
    // Only render visibility changes. Keep every occluder and its alpha,
    // including hidden layers, for authoritative presentation/picking order.
    let visibleLayers = 0;
    this.walls.forEach((wall, i) => {
      const visible = staticPaintVisible(this.wallPaintBounds[i] ?? null, envelope);
      if (wall.visible !== visible) wall.setVisible(visible);
      if (visible) visibleLayers++;
    });
    const visibleCount = String(visibleLayers);
    if (this.game.canvas.dataset.staticVisibleLayers !== visibleCount)
      this.game.canvas.dataset.staticVisibleLayers = visibleCount;
    const count = String(this.ground.count);
    if (this.game.canvas.dataset.groundResidentChunks !== count)
      this.game.canvas.dataset.groundResidentChunks = count;
  }

  private updateCutaway(hero: Readonly<Point>): void {
    if (this.lastCutawayHero?.x === hero.x && this.lastCutawayHero.y === hero.y) return;
    const result = heroCutaway(hero, ORIGIN, this.occluders);
    this.lastCutawayHero = { x: hero.x, y: hero.y };
    this.opaqueOccluders = result.opaque;
    this.walls.forEach((wall, i) => {
      const alpha = result.alphas[i]!;
      if (wall.alpha !== alpha) wall.setAlpha(alpha);
    });
  }

  private targets(state: GameSnapshot): (IsometricTarget & {lootVisual?:GroundLootKind})[] {
    const ground = { bodyHeight: 0, bodyHalfWidth: 0 };
    const body=(id:string,eventKey?:string)=>{const preset=propPreset(id,eventKey);return preset?propBody(preset):ground;};
    const actor = { bodyHeight: 42, bodyHalfWidth: 18 };
    const targets: (IsometricTarget & {lootVisual?:GroundLootKind})[] = [
      ...dungeonPortalTargets(state,this.dungeonEntrances,
        state.zone==='crypt'?this.bridge.dungeonExitPosition():undefined).map(p=>({...p,bodyHeight:58,bodyHalfWidth:26})),
      ...(state.storyEvidence?[{kind:'INTERACTABLE' as const,id:'story-evidence',
        position:state.storyEvidence.position,hitRadius:state.storyEvidence.hitRadius,...body('story-evidence')}]:[]),
      ...(state.cryptInteractables ?? []).map(p => ({ kind: 'INTERACTABLE' as const,
        id: p.id, position: p.position, hitRadius: p.hitRadius, ...body(p.id,p.eventKey) })),
      ...(state.environmentObjects ?? []).map(p => ({ kind: 'INTERACTABLE' as const,
        id: p.id, position: p.position, hitRadius: p.hitRadius, ...body(p.id) })),
      ...state.interactables.map(p => ({ kind: 'INTERACTABLE' as const,
        id: p.id, position: p.position, hitRadius: p.hitRadius, ...body(p.id) })),
      ...this.bridge.visibleGroundLoot(state).map(p => ({ kind: 'LOOT' as const,
        id: p.id, position: { x: p.x, y: p.y }, hitRadius: 30, ...ground,
        lootVisual: groundLootVisualKind(p.item.templateId) })),
      ...state.enemies.map(({ actor: e }) => ({ kind: 'ENEMY' as const, id: e.id,
        position: { x: e.x, y: e.y }, hitRadius: e.type === 'crypt_lord' ? 58 : 43,
        alive: e.alive, bodyHeight: 50, bodyHalfWidth: 24 }))
    ];
    if (state.zone === 'wilderness') for (const npc of this.campResidents) {
      targets.push({ kind: 'NPC', id: npc.id, position: npc.position,
        hitRadius: Math.max(24, npc.collisionRadius + 12), ...actor });
    }
    for (const resident of this.villageResidents) {
      targets.push({kind:'NPC',id:resident.id,position:resident.position,hitRadius:26,...actor});
    }
    return targets;
  }

  private captured(state:Pick<GameSnapshot,'paused'>): boolean {
    return state.paused || !!document.querySelector(
      '.inventory-overlay, .character-sheet-backdrop, .npc-dialog-shield, .trade-overlay, .modal-shield');
  }

  private pick(pointer: Phaser.Input.Pointer,state=this.bridge.presentationSnapshot()) {
    const captured=this.captured(state);
    return pickIsometricPointer({
      projected: this.cameras.main.getWorldPoint(pointer.x, pointer.y), origin: ORIGIN,
      uiCaptured: captured, targets: captured?[]:this.targets(state),
      occluders: this.opaqueOccluders,
      canWalk: point => this.navigation.canOccupy(point, ACTOR_RADIUS)
    });
  }

  private release(): void { this.held.release(); }
  private clearWorldFocus():void {this.release();this.focusedWorldId='';this.focusUntil=0;this.nextLabelUpdate=0;this.focusRing?.clear();}
  private focusTarget(context: ReturnType<IsometricScene['pick']>['context'], touch:boolean, label:string|null=null):void {
    const id=label?'loot/'+label:context.kind==='NPC'?'npc/'+context.id:context.kind==='LOOT'?'loot/'+context.id:context.kind==='INTERACTABLE'?'object/'+context.id:context.kind==='ENEMY'?'enemy/'+context.id:'';
    if(id!==this.focusedWorldId){this.focusedWorldId=id;this.nextLabelUpdate=0;}
    this.focusUntil=touch?this.time.now+1800:Infinity;
    // Focus, cursor and the actual pick must describe the same context.
    // Stationary mouse refreshes use this same path as pointer movement.
    const cursors = { move: 'crosshair', hostile: 'crosshair', talk: 'pointer', loot: 'grab',
      interact: 'pointer', blocked: 'not-allowed', ui: 'default' } as const;
    this.game.canvas.style.cursor = label ? 'grab' : cursors[cursorForContext(context)];
  }

  // Phaser's pointermove callback also receives currentlyOver[]. Keep the
  // event boundary separate from the internal frame-state helper.
  private hover(pointer: Phaser.Input.Pointer): void {
    this.hoverWithState(pointer,this.bridge.presentationSnapshot());
  }

  private hoverWithState(pointer: Phaser.Input.Pointer,state:GameSnapshot): void {
    const { context, ground, aim } = this.pick(pointer,state);
    const label = this.lootLabelAt(pointer,state);
    this.focusTarget(context,pointer.wasTouch,label);
    this.bridge.setPointerAim(aim, context.kind === 'ENEMY' ? context.id : null);
    if (!pointer.isDown || this.captured(state) || !state.player.alive) {
      this.release(); return;
    }
    const destination = this.held.update(ground, this.time.now);
    if (destination) this.bridge.command({ type: 'move', destination });
  }

  private click(pointer: Phaser.Input.Pointer): void {
    // Input events own a fresh snapshot; never reuse an earlier rendered frame.
    const state=this.bridge.presentationSnapshot();
    const action = resolveWorldPointerAction({ button: pointer.button, wasTouch: pointer.wasTouch, uiCaptured: this.captured(state) },
      this.bridge.bindings());
    if (!action) return;
    // Touch on the passive map always means ground movement, not activation
    // of an NPC, portal, enemy or loot hidden underneath the overlay. This
    // preserves the first tap for movement and lets App recognize a double tap.
    if(pointer.wasTouch&&action==='PRIMARY'&&state.zone==='wilderness'){
      const canvasRect=this.game.canvas.getBoundingClientRect();
      const mini=document.querySelector('[data-minimap="active"]')?.getBoundingClientRect();
      const x=canvasRect.left+pointer.x*canvasRect.width/Math.max(1,this.scale.width);
      const y=canvasRect.top+pointer.y*canvasRect.height/Math.max(1,this.scale.height);
      if(mini&&x>=mini.left&&x<=mini.right&&y>=mini.top&&y<=mini.bottom){
        const {ground}=this.pick(pointer,state);
        this.bridge.setPointerAim(ground,null);
        this.held.begin(ground,this.time.now);
        this.bridge.command({type:'move',destination:ground});
        return;
      }
    }
    if(action==='PRIMARY') {
      const loot=this.lootLabelAt(pointer,state);
      if(loot){this.release();this.bridge.command({type:'pickup',id:loot});return;}
    }
    const { context, ground, aim } = this.pick(pointer,state);
    this.focusTarget(context,pointer.wasTouch);
    this.bridge.setPointerAim(aim, context.kind === 'ENEMY' ? context.id : null);
    if (dispatchCombatAction(this.bridge, action, context.kind === 'ENEMY' ? context.id : undefined)) return;
    if (action !== 'PRIMARY' && action !== 'FORCE_MOVE') return;
    if (action === 'FORCE_MOVE' || context.kind === 'GROUND' || context.kind === 'INVALID') {
      this.held.begin(ground, this.time.now);
      this.bridge.command({ type: 'move', destination: ground });
      return;
    }
    this.release();
    if (context.kind === 'NPC' && this.campResidents.find(npc => npc.id === context.id)?.capability !== 'existing') {
      this.bridge.command({ type: 'interactTown', entryId: context.id });
    } else if(context.kind==='INTERACTABLE'&&context.id==='story-evidence'){
      if(state.canInspectStoryEvidence)this.bridge.command({type:'inspectStoryEvidence'});
      else if(state.storyEvidence)this.bridge.command({type:'move',destination:state.storyEvidence.position});
    } else if (context.kind === 'INTERACTABLE' && context.id.startsWith('env.')) {
      this.bridge.command({ type: 'interactEnvironment', id: context.id as EnvironmentObjectId });
    } else if (context.kind === 'INTERACTABLE' && context.id.startsWith('crypt/')) {
      this.bridge.command({ type: 'interactCrypt', id: context.id });
    } else {
      const command = context.kind==='INTERACTABLE'
        ? dungeonPortalCommand(context.id) ?? contextToCommand(context) : contextToCommand(context);
      if (command) this.bridge.command(command);
    }
  }

  private lootLabelAt(pointer:Phaser.Input.Pointer,state:GameSnapshot):string|null {
    if(getWorldHud().loot==='off'||this.captured(state))return null;
    const p=this.cameras.main.getWorldPoint(pointer.x,pointer.y);
    const visible=this.bridge.visibleGroundLoot(state);
    for(const drop of visible){
      const label=this.worldLabels.get('loot/'+drop.id);
      if(label?.visible&&label.getBounds().contains(p.x,p.y))return drop.id;
    }
    return null;
  }

  private updateWorldLabels(state:GameSnapshot):void {
    const prefs=getWorldHud(),language=get(locale)??'en',key=JSON.stringify(prefs);
    if(this.captured(state)||this.time.now>this.focusUntil)this.focusedWorldId='';
    if(this.time.now<this.nextLabelUpdate&&key===this.hudKey&&language===this.labelLanguage)return;
    this.nextLabelUpdate=this.time.now+100;
    this.hudKey=key;this.labelLanguage=language;
    this.focusRing.clear();
    // Re-evaluate a stationary mouse when the camera follows a moving hero.
    const pointer=this.input.activePointer;
    if(this.focusUntil===Infinity&&!this.captured(state)&&!pointer.wasTouch){
      const rect=this.game.canvas.getBoundingClientRect();
      const x=rect.left+pointer.x*rect.width/Math.max(1,this.scale.width);
      const y=rect.top+pointer.y*rect.height/Math.max(1,this.scale.height);
      if(document.elementFromPoint(x,y)===this.game.canvas){
        const {context,aim}=this.pick(pointer,state);
        this.focusTarget(context,false,this.lootLabelAt(pointer,state));
        this.bridge.setPointerAim(aim,context.kind==='ENEMY'?context.id:null);
      }else{this.focusedWorldId='';this.focusUntil=0;this.game.canvas.style.cursor='default';}
    }
    const t=get(translate),w=this.cameras.main.worldView,focusedId=this.focusedWorldId;
    const live=new Set<string>(),npcMarkers=new Set<string>(),npcLabels=new Set<string>(),rects:{id:string;x:number;y:number;width:number;height:number}[]=[];
    type LabelKind='npc'|'object'|'loot'|'enemy';
    // Resolve localized text, item affixes and quest metadata only after
    // eligibility, camera bounds and opaque-wall checks. Highlighting remains
    // independent of text visibility (including focused loot with names off).
    const append=(kind:LabelKind,id:string,point:Readonly<Point>,elevation:number,
      describe:(showName:boolean)=>{text:string;color:string;marker?:string})=>{
      const focused=id===focusedId,showName=worldLabelVisible(kind,focused,prefs);
      if(kind!=='npc'&&!showName&&!(focused&&prefs.highlight))return;
      const p=project(point,elevation);
      if(p.x<w.x-100||p.x>w.right+100||p.y<w.y-80||p.y>w.bottom+80)return;
      const foot=project(point),depth=isometricDepth(point)+.5;
      if(occluderDepthAt(foot,this.opaqueOccluders)>=depth&&
        occluderDepthAt(p,this.opaqueOccluders)>=depth)return;
      if(focused&&prefs.highlight){
        const accent=kind==='enemy'?0xe58170:0xffd58e;
        this.focusRing.lineStyle(2,accent,.96).strokeEllipse(foot.x,foot.y,48,24);
        this.focusRing.fillStyle(accent,.14).fillEllipse(foot.x,foot.y,48,24);
      }
      if(kind!=='npc'&&!showName)return;
      const spec=describe(showName);
      const npc=kind==='npc'?npcWorldLabel(spec.text,spec.marker??'',focused,prefs):null;
      if(kind==='npc'&&!npc)return;
      // Preserve touch punctuation and explicit names, not service badges.
      if(this.mobilePortrait() && npc?.markerOnly && !focused && !['!','?','…'].includes(npc.text))return;
      const text=npc?.text??spec.text;
      const color=npc?.markerOnly?'#f4d18d':spec.color;
      const fontSize=npc?.markerOnly?'16px':'13px';
      if(npc)(npc.markerOnly?npcMarkers:npcLabels).add(id);
      live.add(id);
      let label=this.worldLabels.get(id);
      if(!label){
        label=this.add.text(p.x,p.y,text,{fontFamily:'Arial, sans-serif',fontSize,fontStyle:'bold',
          color,backgroundColor:'#0d1119e8',stroke:'#080b0f',strokeThickness:2,padding:{x:5,y:3}})
          .setOrigin(.5,1).setDepth(this.overlayDepthBase + OVERLAY_OFFSET.worldLabel);
        this.worldLabels.set(id,label);
      }else{
        if(label.text!==text)label.setText(text);
        if(label.style.color!==color)label.setColor(color);
        if(label.style.fontSize!==fontSize)label.setFontSize(fontSize);
      }
      rects.push({id,x:p.x,y:p.y-label.height/2,width:label.width,height:label.height});
    };
    if(state.zone==='wilderness'){
      const story=presentedNpcQuest(ACT_I_QUEST_CATALOG,state.questLedger);
      for(const npc of this.campResidents){
        append('npc','npc/'+npc.id,npc.position,48,showName=>{
          const marker=npc.role==='quest'?questOfferMarker(story?.state.status??state.quest.status):roleMarker(npc.role);
          return {text:showName?t(npc.nameKey):'',marker,color:npc.role==='quest'&&marker?'#f4d18d':'#e4d9c6'};
        });
      }
      for(const npc of this.villageResidents){
        append('npc','npc/'+npc.id,npc.position,56,showName=>{
          const local=VILLAGE_QUESTS.find(q=>q.giverId===npc.id);
          const status=state.questLedger?.quests.find(q=>q.questId===local?.id)?.status;
          const questMarker=questOfferMarker(status);
          const marker=questMarker||(npc.role==='quest'?'':roleMarker(npc.role));
          return {text:showName?t('village.'+npc.id+'.name'):'',marker,color:questMarker?'#f4d18d':'#e4d9c6'};
        });
      }
    }
    for(const portal of dungeonPortalTargets(state,this.dungeonEntrances,
      state.zone==='crypt'?this.bridge.dungeonExitPosition():undefined)){
      append('object','object/'+portal.id,portal.position,64,()=>{
        const name=state.zone==='crypt'?t('worldLabels.portalExit'):t(portal.id.endsWith(':mine')?'dungeon.mineName':portal.id.endsWith(':cave')?'dungeon.caveName':'dungeon.name');
        return {text:'◇  '+name,color:'#b9dcff'};
      });
    }
    if(state.storyEvidence)append('object','object/story-evidence',state.storyEvidence.position,36,
      ()=>({text:t('quest.actI.inspectEvidence'),color:'#f4d18d'}));
    for(const obj of state.environmentObjects??[]){
      const id='object/'+obj.id;
      if(id!==focusedId)continue;
      append('object',id,obj.position,propBody(propPreset(obj.id)??'crate').bodyHeight+9,
        ()=>({text:t('environment.objects.'+obj.id.slice(4)),color:'#ecd8af'}));
    }
    for(const obj of state.interactables){
      const id='object/'+obj.id;
      if(id!==focusedId)continue;
      append('object',id,obj.position,propBody(propPreset(obj.id)??'chest').bodyHeight+9,
        ()=>({text:t(obj.kind==='shrine'?'worldLabels.shrine':'worldLabels.treasure'),color:'#ecd8af'}));
    }
    for(const obj of state.cryptInteractables??[]){
      const id='object/'+obj.id;
      if(id!==focusedId)continue;
      const preset=propPreset(obj.id,obj.eventKey);
      append('object',id,obj.position,propBody(preset??'crate').bodyHeight+9,()=>{
        const text=preset==='sarcophagus'||preset==='urn'||preset==='rune'||preset==='poisonUrn'
          ?t('worldLabels.prop.'+preset):t(obj.capability==='lootContainer'?'worldLabels.treasure':obj.capability==='breakable'?'worldLabels.breakable':obj.capability==='trap'?'worldLabels.trap':'worldLabels.secret');
        return {text,color:'#ecd8af'};
      });
    }
    for(const drop of this.bridge.visibleGroundLoot(state)){
      append('loot','loot/'+drop.id,drop,19,()=>({
        text:itemDisplayName(drop.item,language,t('item.base.'+drop.item.templateId)),color:RARITIES[drop.item.rarity].color
      }));
    }
    const hoveredEnemy=focusedId.startsWith('enemy/')?state.enemies.find(u=>u.actor.alive&&u.actor.id===focusedId.slice(6)):undefined;
    if(hoveredEnemy){
      append('enemy','enemy/'+hoveredEnemy.actor.id,hoveredEnemy.actor,66,()=>{
        const identity=enemyHoverIdentity(hoveredEnemy,state.zone,state.dungeonId,state.level);
        const rank=identity.rank==='normal'?'':' · '+t('worldLabels.enemyRank.'+identity.rank);
        return {text:t(identity.nameKey)+'  ·  '+t('worldLabels.enemyLevel',{values:{level:identity.level}})+rank,
          color:identity.rank==='boss'?'#f4ce84':identity.rank==='elite'?'#efcc91':'#f1c2b8'};
      });
    }
    for(const placed of layoutWorldLabels(rects)){
      const label=this.worldLabels.get(placed.id);
      if(!label)continue;
      const y=placed.y+placed.height/2;
      if(label.x!==placed.x||label.y!==y)label.setPosition(placed.x,y);
      if(!label.visible)label.setVisible(true);
    }
    for(const [id,label] of this.worldLabels)if(!live.has(id)){label.destroy();this.worldLabels.delete(id);}
    this.game.canvas.dataset.worldLabels=String(this.worldLabels.size-npcMarkers.size);
    this.game.canvas.dataset.npcMarkers=JSON.stringify([...npcMarkers]);
    this.game.canvas.dataset.npcLabels=JSON.stringify([...npcLabels]);
    this.game.canvas.dataset.focusedWorldObject=this.focusedWorldId;
    const enemyLabel=[...this.worldLabels].find(([id])=>id.startsWith('enemy/'));
    if(enemyLabel)this.game.canvas.dataset.enemyHover=enemyLabel[1].text;
    else delete this.game.canvas.dataset.enemyHover;
    this.game.canvas.dataset.lootLabels=String([...this.worldLabels.keys()].filter(id=>id.startsWith('loot/')).length);
  }

  private portalArt(g:Phaser.GameObjects.Graphics,color:number):void {
    // Solid rim, luminous centre and a ground ring make the usable portal
    // identifiable even at small scale. Foot remains the original hit target.
    g.fillStyle(0x101824,.85).fillEllipse(0,0,70,28);
    g.lineStyle(3,color,.95).strokeEllipse(0,0,62,22);
    g.fillStyle(0x201f29,1).fillRoundedRect(-27,-58,54,59,16);
    g.lineStyle(5,0xb5a58c,.95).strokeRoundedRect(-25,-56,50,56,15);
    g.fillStyle(color,.28).fillRoundedRect(-19,-50,38,49,12);
    g.lineStyle(3,color,.95).strokeRoundedRect(-19,-50,38,49,12);
    g.fillStyle(0xe8f5ff,.86).fillEllipse(0,-25,11,37);
    g.fillStyle(color,.9).fillEllipse(0,-25,20,45);
    g.fillStyle(0xf0f6ff,.9).fillEllipse(0,-25,7,27);
  }

  private entity(key: string, point: Readonly<Point>, color: number, upright: boolean): void {
    let g = this.actors.get(key);
    if (!g) {
      g = this.add.graphics();
      this.actors.set(key, g);
    }
    const p = project(point);
    g.clear().setPosition(p.x, p.y).setDepth(isometricDepth(point) + 0.5);
    g.fillStyle(0x0a1011, 0.55).fillEllipse(0, 0, upright ? 38 : 24, 12);
    if (key==='INTERACTABLE/crypt-portal'||key.startsWith('INTERACTABLE/dungeon-portal:')) {
      this.portalArt(g,color);
    } else if (upright) {
      g.fillStyle(color).fillRoundedRect(-12, -32, 24, 30, 4);
      g.fillStyle(0xd4bea2).fillCircle(0, -36, 8);
    } else {
      this.polygon(g, [{ x: -12, y: 0 }, { x: 0, y: -9 },
        { x: 12, y: 0 }, { x: 0, y: 9 }], color);
    }
  }

  /** Phaser setters are not free: depth changes schedule display-list work,
   * and frame/texture changes can update render state. Only publish deltas. */
  private placeSprite(sprite:Phaser.GameObjects.Sprite,point:Readonly<Point>):void{
    const p=project(point),depth=isometricDepth(point)+.5;
    if(sprite.x!==p.x||sprite.y!==p.y)sprite.setPosition(p.x,p.y);
    if(sprite.depth!==depth)sprite.setDepth(depth);
    if(!sprite.visible)sprite.setVisible(true);
  }

  private renderGroundLoot(key:string,point:Readonly<Point>,kind:GroundLootKind):void {
    const texture='ar-ground-loot-'+kind;
    if(!this.textures.exists(texture)){
      const registered=this.textures.addCanvas(texture,renderGroundLootTexture(kind,ART_TEXTURE_SCALE));
      if(!registered)throw Error('Unable to register ground loot texture: '+texture);
      registered.setFilter(Phaser.Textures.FilterMode.NEAREST);
    }
    let sprite=this.sprites.get(key);
    if(!sprite){sprite=this.add.sprite(0,0,texture).setOrigin(.5,.5).setScale(1/ART_TEXTURE_SCALE);this.sprites.set(key,sprite);}
    else if(sprite.texture.key!==texture)sprite.setTexture(texture);
    this.placeSprite(sprite,point);
  }

  private renderProp(key:string,point:Readonly<Point>,preset:PropPreset,interactive:boolean):void {
    const texture='ar-prop-'+preset+(interactive?'-active':'-decor');
    if(!this.textures.exists(texture)){
      const registered=this.textures.addCanvas(texture,renderPropTexture(preset,interactive,ART_TEXTURE_SCALE));
      if(!registered)throw Error('Unable to register prop texture: '+texture);
      registered.setFilter(Phaser.Textures.FilterMode.NEAREST);
    }
    let sprite=this.sprites.get(key);
    if(!sprite){sprite=this.add.sprite(0,0,texture).setOrigin(.5,56/64).setScale(1/ART_TEXTURE_SCALE);this.sprites.set(key,sprite);}
    else if(sprite.texture.key!==texture)sprite.setTexture(texture);
    this.placeSprite(sprite,point);
  }

  private renderNpc(id:string,point:Readonly<Point>):NpcVisualPreset {
    const preset=this.npcPresets.get(id)??npcVisualPreset(id,'civilian');
    const texture='ar-npc-'+preset;
    if(!this.textures.exists(texture)){
      const registered=this.textures.addCanvas(texture,renderNpcTexture(preset,ART_TEXTURE_SCALE));
      if(!registered)throw Error('Unable to register NPC texture: '+texture);
      registered.setFilter(Phaser.Textures.FilterMode.NEAREST);
    }
    const key='NPC/'+id;
    let sprite=this.sprites.get(key);
    if(!sprite){
      sprite=this.add.sprite(0,0,texture).setOrigin(.5,.9).setScale(1/ART_TEXTURE_SCALE);
      this.sprites.set(key,sprite);
    }else if(sprite.texture.key!==texture)sprite.setTexture(texture);
    this.placeSprite(sprite,point);
    return preset;
  }

  private retainHeroAtlases(prefix?:string):void {
    if(prefix===this.heroAtlasPrefix&&prefix!==undefined)return;
    for(const key of this.heroAtlasKeys){
      // An unarmored key is a prefix of the armored key. Compare the full
      // loadout prefix, excluding only the final directional view.
      if(prefix&&key.slice(0,key.lastIndexOf('-')+1)===prefix)continue;
      if(this.textures.exists(key))this.textures.remove(key);
      this.heroAtlasKeys.delete(key);
    }
    this.heroAtlasPrefix=prefix;
  }

  private ensureAtlas(actor: PixelActor, view: DirectionalPixelView, hands?:HeroHands, armor?:HeroArmor,variant:RigVariant=0): string {
    const key = hands?heroEquipmentAtlasPrefix(actor as ClassId,hands,armor)+view:directionalPixelAtlasKey(actor, view,variant);
    if(hands)this.heroAtlasKeys.add(key);
    else this.actorAtlasLastUsed.set(key,this.time.now);
    if (this.textures.exists(key)) return key;
    const texture = this.textures.addCanvas(key, renderPixelAtlas(actor, view,hands,armor,ART_TEXTURE_SCALE,variant));
    if (!texture) throw new Error('Unable to register pixel atlas: ' + key);
    texture.setFilter(Phaser.Textures.FilterMode.NEAREST);
    PIXEL_ANIMATIONS.forEach((animation, row) => {
      for (let frame = 0; frame < PIXEL_ANIMATION_FRAMES; frame++) {
        texture.add(pixelFrame(animation, frame), 0,
          frame * PIXEL_FRAME_WIDTH*ART_TEXTURE_SCALE, row * PIXEL_FRAME_HEIGHT*ART_TEXTURE_SCALE,
          PIXEL_FRAME_WIDTH*ART_TEXTURE_SCALE, PIXEL_FRAME_HEIGHT*ART_TEXTURE_SCALE);
      }
    });
    return key;
  }

  private sprite(key: string, actor: PixelActor, point: Readonly<Point>,
    pose: PixelAnimation, frame: number, aim?: Readonly<Point>, stableFacing?: IsometricFacing, hands?:HeroHands, armor?:HeroArmor): void {
    const memory = this.facingMemory.get(key);
    const facing = stableFacing ?? resolveActorFacing({ position: point, previous: memory?.point, last: memory?.facing, aim });
    this.facingMemory.set(key, { point: { x: point.x, y: point.y }, facing });
    const { view, flipX } = directionalPixelView(facing);
    // A living enemy and its later corpse share the same bounded recipe.
    // No per-instance texture, simulation RNG or persistence fields.
    const variant=enemyRigVariant(actor,key.startsWith('ENEMY/')?key.slice(6):'');
    const texture = this.ensureAtlas(actor, view,hands,armor,variant);
    const frameName=pixelFrame(pose,frame);
    let sprite = this.sprites.get(key);
    if (!sprite) {
      sprite = this.add.sprite(0, 0, texture, frameName).setOrigin(0.5, 0.9).setScale(1/ART_TEXTURE_SCALE);
      this.sprites.set(key, sprite);
    } else if (sprite.texture.key !== texture) sprite.setTexture(texture,frameName);
    else if(sprite.frame.name!==frameName)sprite.setFrame(frameName);
    if(sprite.flipX!==flipX)sprite.setFlipX(flipX);
    this.placeSprite(sprite,point);
    if(key==='hero'&&hands){
      // At most the five native views of the current loadout. Switch the live
      // sprite first so removing a previous family cannot invalidate its frame.
      this.retainHeroAtlases(heroEquipmentAtlasPrefix(actor as ClassId,hands,armor));
      if(this.game.canvas.dataset.heroHandArt!==sprite.texture.key)
        this.game.canvas.dataset.heroHandArt=sprite.texture.key;
    }
  }

  private pruneActorAtlases():void{
    if(this.actorAtlasLastUsed.size>MAX_WARM_ACTOR_ATLASES){
      const active=new Set([...this.sprites.values()].map(sprite=>sprite.texture.key));
      for(const key of actorAtlasEvictions(this.actorAtlasLastUsed,active)){
        if(this.textures.exists(key))this.textures.remove(key);
        this.actorAtlasLastUsed.delete(key);
      }
    }
    const count=String(this.actorAtlasLastUsed.size+this.heroAtlasKeys.size);
    if(this.game.canvas.dataset.actorAtlasCount!==count)this.game.canvas.dataset.actorAtlasCount=count;
  }

  private combatArea(points: readonly Point[], color: number, alpha: number): void {
    const vertices = points.map(p => new Phaser.Math.Vector2(p.x, p.y));
    this.warnings.fillStyle(color, alpha).fillPoints(vertices, true);
    this.warnings.lineStyle(3, color, 0.95).strokePoints(vertices, true);
  }

  private renderCombat(state: GameSnapshot): void {
    this.warnings.clear();
    this.missiles.clear();
    this.healthBars.clear();
    const effectStyles = {
      frost: [0x7fd6f4, 0.18], fire: [0xe89a56, 0.2],
      'trap-range': [0x81c58a, 0.04], trap: [0xc2ef9b, 0.22],
      corpse: [0x81c1a4, 0.2]
    } as const;
    for (const effect of classGroundEffects(state, ORIGIN)) {
      const [color, alpha] = effectStyles[effect.kind];
      this.combatArea(effect.points, color, alpha);
    }
    for (const unit of state.enemies) {
      if (!unit.actor.alive) continue;
      if (unit.intent && unit.intent.radius > 0) {
        const intent = unit.intent;
        const progress = Math.max(0, Math.min(1, 1 - intent.remaining / Math.max(0.01, intent.total)));
        this.combatArea(projectCombatCircle(intent, intent.radius, ORIGIN),
          0xe96569, 0.12 + progress * 0.24);
      }
      if(!this.enemyResident(unit.actor.id,unit.actor))continue;
      const bar = combatHealthBar(unit.actor, unit.actor.health, unit.actor.maxHealth, ORIGIN);
      this.healthBars.fillStyle(0x080a10, 0.9).fillRect(bar.x, bar.y, bar.width, bar.height);
      this.healthBars.fillStyle(unit.elite ? 0xd2ab64 : 0xa3494c)
        .fillRect(bar.x + 2, bar.y + 2, (bar.width - 4) * bar.fraction, bar.height - 4);
      if (state.selectedTargetId === unit.actor.id) {
        const outline = projectCombatCircle(unit.actor, ACTOR_RADIUS + 10, ORIGIN);
        this.warnings.lineStyle(2, 0xf0c783, 0.95)
          .strokePoints(outline.map(p => new Phaser.Math.Vector2(p.x, p.y)), true);
      }
    }
    for (const warning of miniBossWarnings(state, ORIGIN)) {
      // Distinguish dangerous footprints from support/summon preparations.
      this.combatArea(warning.points, warning.harmful ? 0xff846b : 0xbfa0e4,
        0.12 + 0.32 * warning.progress);
    }
    const king = state.zone === 'crypt' ? state.hollowKing : undefined;
    if (king?.warning) {
      const warning = king.warning;
      const g = warning.geometry;
      const points = g.shape === 'circle'
        ? projectCombatCircle(g.position, g.radius, ORIGIN)
        : projectCombatCone(g.position, g.radius, g.angleRadians, g.arcDegrees, ORIGIN);
      const progress = Math.max(0, Math.min(1,
        1 - warning.remainingSeconds / Math.max(0.01, warning.windupSeconds)));
      this.combatArea(points, 0xffb18d, 0.12 + 0.32 * progress);
    }
    for (const hazard of king?.hazards ?? []) {
      this.combatArea(projectCombatCircle(hazard.position, hazard.radius, ORIGIN),
        hazard.type === 'rune_storm' ? 0xb085ea : 0x8cc8a3, 0.24);
    }
    for (const missile of state.projectiles) {
      const p = project(missile, 14);
      const color = missile.type === 'shadow' ? 0xa78bcd
        : missile.type === 'frost' ? 0x7fd6f4 : missile.type === 'poison' ? 0x80d48a
        : missile.type === 'holy' ? 0xf2d887 : 0xe8a25f;
      this.missiles.fillStyle(color, 0.26).fillCircle(p.x, p.y, 15);
      this.missiles.fillStyle(color, 0.95).fillCircle(p.x, p.y, 7);
      this.missiles.fillStyle(0xfff3df,.88).fillCircle(p.x,p.y,3);
    }
  }

  private clearImpacts(): void {
    for (const impact of this.impacts) impact.object.destroy();
    this.impacts.length = 0;
  }

  private onImpactEvent(event: GameEvent): void {
    if (event.type === 'zoneChanged' || event.type === 'playerRespawn' || event.type === 'waypointTravel') {
      this.clearImpacts();
      this.enemyPresentation.clear();
      return;
    }
    const state = this.bridge.presentationSnapshot();
    if (state.zone !== this.zone || state.worldSeed !== this.seed || state.dungeonId!==this.dungeonId) return;
    this.enemyPresentation.record(event, state.enemies, this.time.now);
    if(event.type==='cryptTrapWindup'){
      const center=project({x:event.x,y:event.y});
      const points=projectCombatCircle({x:event.x,y:event.y},event.radius,ORIGIN)
        .map(p=>new Phaser.Math.Vector2(p.x-center.x,p.y-center.y));
      const g=this.add.graphics().setPosition(center.x,center.y).setDepth(-89);
      g.fillStyle(0xb94b42,.32).fillPoints(points,true);
      g.lineStyle(3,0xffaa78,.95).strokePoints(points,true);
      if(this.impacts.length>=MAX_IMPACT_VISUALS)this.impacts.shift()?.object.destroy();
      this.impacts.push({object:g,position:center,started:this.time.now,duration:1200,rise:0});
      return;
    }
    if(event.type==='cast'||event.type==='warriorImpact'){
      const style=skillCueStyle(state.classId,event.type==='cast'?event.skillId:event.id);
      const p=project(event,style.basic?18:10);
      const g=this.add.graphics().setPosition(p.x,p.y).setDepth(this.overlayDepthBase + OVERLAY_OFFSET.skillCue);
      // Cosmetic cues only: never draw an invented damaging footprint.
      const r=style.basic?12:22;
      g.fillStyle(style.color,.18).fillCircle(0,0,r+5);
      g.lineStyle(style.basic?2:3,style.color,.95).strokeCircle(0,0,r);
      g.lineStyle(2,0xffefd7,.88).strokeCircle(0,0,r*.55);
      const reduced=shouldReduceMotion(getVisualPreferences(),window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      if(!style.basic&&!reduced)for(let i=0;i<6;i++){
        const a=i*Math.PI/3;
        g.fillStyle(style.color,.9).fillCircle(Math.cos(a)*(r+5),Math.sin(a)*(r+5),3);
      }
      if(this.impacts.length>=MAX_IMPACT_VISUALS)this.impacts.shift()?.object.destroy();
      this.impacts.push({object:g,position:p,started:this.time.now,duration:style.duration,rise:0});
      return;
    }
    if (event.type !== 'damageResolved') return;
    const target = event.targetId === 'hero' ? state.player
      : state.enemies.find(unit => unit.actor.id === event.targetId)?.actor
        ?? state.summons?.find(summon => summon.id === event.targetId);
    if (!target) return;
    const settings = getVisualPreferences();
    const reducedMotion = shouldReduceMotion(settings,
      typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const cues = planIsometricImpact(event, target, ORIGIN, {
      floatingCombatText: settings.floatingCombatText, reducedMotion
    });
    for (const cue of cues) {
      let object: ImpactVisual['object'];
      let rise = 0;
      if (cue.type === 'floatText') {
        const text = cue.content.kind === 'damage' ? '-' + cue.content.amount
          : get(translate)(cue.content.key);
        object = this.add.text(cue.position.x, cue.position.y, text, {
          fontFamily: 'Georgia, serif', fontSize: cue.emphasis === 'critical' ? '21px' : '17px',
          color: event.targetId === 'hero' ? '#ff8d8d'
            : cue.emphasis === 'critical' ? '#ffe2a0' : '#f6d29a',
          stroke: '#070b11', strokeThickness: 3
        }).setOrigin(0.5).setDepth(this.overlayDepthBase + OVERLAY_OFFSET.floatingText);
        rise = cue.rise;
      } else {
        const g = this.add.graphics().setPosition(cue.position.x, cue.position.y)
          .setDepth(isometricDepth(target) + 0.75);
        if (cue.type === 'impactFlash') {
          const color = cue.tone === 'critical' ? 0xffedaa
            : cue.tone === 'blocked' ? 0x9fbde5 : 0xf1b88b;
          g.fillStyle(color,.24).fillCircle(0,0,16);
          g.lineStyle(3, color, 0.95).strokeCircle(0, 0, 17);
        } else {
          const count = Math.min(32, cue.count);
          for (let n = 0; n < count; n++) {
            const angle = n * 2 * Math.PI / count;
            const radius = 10 + n % 5 * 4;
            g.fillStyle(0xf1b88b, 0.7)
              .fillCircle(Math.cos(angle) * radius, Math.sin(angle) * radius, 2);
          }
        }
        object = g;
      }
      if (this.impacts.length >= MAX_IMPACT_VISUALS) this.impacts.shift()?.object.destroy();
      this.impacts.push({ object, position: cue.position, started: this.time.now,
        duration: cue.durationMs, rise });
    }
  }

  private updateImpacts(): void {
    for (let i = this.impacts.length - 1; i >= 0; i--) {
      const impact = this.impacts[i]!;
      const progress = Math.max(0, (this.time.now - impact.started) / impact.duration);
      if (progress >= 1) {
        impact.object.destroy();
        this.impacts.splice(i, 1);
      } else {
        impact.object.setPosition(impact.position.x, impact.position.y - impact.rise * progress)
          .setAlpha(1 - progress);
      }
    }
  }

  update(_time: number, delta: number): void {
    const camera=this.cameras.main,zoom=this.cameraZoom();
    if(camera.zoom!==zoom){camera.setZoom(zoom);const p=project(this.bridge.presentationSnapshot().player);camera.centerOn(p.x,p.y);}
    this.syncPopulationCamera();
    this.bridge.tick(delta);
    // One detached post-tick state for the complete synchronous render pass.
    // Independent pointer events and actual impact events still read fresh state.
    const state = this.bridge.presentationSnapshot();
    const exterior = this.bridge.wildernessPresentation();
    const interior = this.bridge.dungeonPresentation();
    if (state.worldSeed !== this.seed || state.zone !== this.zone || state.dungeonId!==this.dungeonId
      || (state.zone === 'wilderness' && exterior !== this.exterior)
      || (state.zone === 'crypt' && interior !== this.interior)) {
      this.release();
      this.rebuild(state, exterior, interior);
      const p = project(state.player);
      this.anchor.setPosition(p.x, p.y);
      this.cameras.main.centerOn(p.x, p.y);
    }
    this.updateCutaway(state.player);
    if (this.held.active && this.input.activePointer.isDown && state.player.alive) {
      this.hoverWithState(this.input.activePointer,state);
    }
    else if (this.held.active) this.release();
    const hero = project(state.player);
    this.anchor.setPosition(hero.x, hero.y);
    this.syncGround(hero);
    const visible = new Set<string>(['hero']);
    const heroPose = playerAnimation(state);
    const pose: PixelAnimation = heroPose === 'running' ? 'run'
      : heroPose === 'attacking' ? 'attack' : heroPose === 'casting' ? 'cast'
      : heroPose === 'channeling' ? 'channel' : heroPose === 'evading' ? 'dodge'
      : heroPose === 'stunned' ? 'hit' : heroPose === 'dead' ? 'death' : 'idle';
    const timeline = state.warriorAction?.timeline ?? state.classAction?.timeline;
    const frame = !state.player.alive ? PIXEL_ANIMATION_FRAMES - 1
      : timeline && (pose === 'attack' || pose === 'cast' || pose === 'channel')
        ? pixelTimelineFrame(timeline)
        : Math.floor(this.time.now / (pose === 'run' ? 95 : 150)) % PIXEL_ANIMATION_FRAMES;
    this.enemyPresentation.sync(state.enemies, this.time.now);
    const enemies = new Map(state.enemies.map(unit => [unit.actor.id, unit]));
    const liveEnemy = (id: string) => {
      const actor = enemies.get(id)?.actor;
      return actor?.alive ? actor : undefined;
    };
    const action = state.warriorAction ?? state.classAction;
    const combatPose = pose === 'attack' || pose === 'cast' || pose === 'channel';
    const aim = combatPose ? activeFacingAim(state.player, action?.aim,
      action ? action.targetId : state.selectedTargetId, liveEnemy) : undefined;
    this.sprite('hero', state.classId, state.player, pose, frame, aim,undefined,heroHands(state.equipment),heroArmor(state.equipment));
    const npcVisuals:Record<string,NpcVisualPreset>={};
    const propVisuals:Record<string,PropPreset>={};
    const cryptEventKeys=new Map((state.cryptInteractables??[]).map(p=>[p.id,p.eventKey]));
    let residentEnemies=0;
    for (const t of this.targets(state)) {
      if (t.alive === false) continue;
      if(t.kind==='ENEMY'){
        if(!this.enemyResident(t.id,t.position))continue;
        residentEnemies++;
      }
      const key = t.kind + '/' + t.id;
      visible.add(key);
      const unit = enemies.get(t.id);
      if (t.kind === 'ENEMY' && unit) {
        const windup = snapshotEnemyWindup(state, unit);
        const motion = sampleEnemyMotion(t.position, this.time.now, this.enemyMotion.get(t.id), windup?.aim);
        this.enemyMotion.set(t.id, motion);
        const reaction = this.enemyPresentation.pose(t.id, this.time.now);
        // A new authoritative windup supersedes a previous attack's recovery.
        // Damage reactions may briefly override the body pose, never the warning.
        const combat = reaction?.pose === 'hit' ? reaction : windup ?? reaction;
        const pose: PixelAnimation = combat?.pose ?? (motion.moving ? 'run' : 'idle');
        const frame = combat?.frame ??
          Math.floor(this.time.now / (pose === 'run' ? 110 : 170)) % PIXEL_ANIMATION_FRAMES;
        this.sprite(key, unit.actor.type, t.position, pose, frame, undefined, motion.facing);
      } else if (t.kind === 'LOOT') {
        this.renderGroundLoot(key,t.position,t.lootVisual??'pouch');
      } else if (t.kind === 'NPC') {
        npcVisuals[t.id]=this.renderNpc(t.id,t.position);
      } else {
        const preset=t.kind==='INTERACTABLE'?propPreset(t.id,cryptEventKeys.get(t.id)):null;
        if(preset){this.renderProp(key,t.position,preset,true);propVisuals[t.id]=preset;continue;}
        const color = t.id==='story-evidence'?0xe9bf70:t.id==='dungeon-portal:mine'?0xd8af75:t.id==='dungeon-portal:cave'?0x83c3a0
          : 0x8d83bd;
        this.entity(key, t.position, color, t.bodyHeight > 0);
      }
    }
    for(const decoration of this.decorativeProps){
      const preset=propPreset(decoration.id);
      if(!preset)continue;
      const key='decor/'+decoration.id;visible.add(key);
      this.renderProp(key,decoration.position,preset,false);
    }
    const propDiagnostic=JSON.stringify(propVisuals);
    if(this.game.canvas.dataset.propVisuals!==propDiagnostic)this.game.canvas.dataset.propVisuals=propDiagnostic;
    // Defeat visuals are renderer-only. They never enter targets(), navigation,
    // collision, health bars or loot selection and expire after a short sequence.
    for (const death of this.enemyPresentation.deaths(this.time.now)) {
      if(!this.enemyResident(death.actor.id,death.actor))continue;
      const key = 'ENEMY/' + death.actor.id;
      visible.add(key);
      this.sprite(key, death.actor.type, death.actor, death.pose, death.frame, undefined, this.enemyMotion.get(death.actor.id)?.facing);
    }
    const npcDiagnostic=JSON.stringify(npcVisuals);
    if(this.game.canvas.dataset.npcVisuals!==npcDiagnostic)this.game.canvas.dataset.npcVisuals=npcDiagnostic;
    // Friendly allies use the same depth/cleanup rules as the other actors.
    for (const summon of state.summons ?? []) {
      if (summon.zone !== state.zone || summon.remaining <= 0 || summon.health <= 0) continue;
      const key = 'summon/' + summon.id;
      visible.add(key);
      const style = summonPresentation(summon.kind, summon.remaining);
      const moving = summon.targetId !== null;
      this.sprite(key, style.actor, summon, moving ? 'run' : 'idle',
        Math.floor(this.time.now / (moving ? 110 : 170)) % PIXEL_ANIMATION_FRAMES,
        summon.targetId ? liveEnemy(summon.targetId) : undefined);
      this.sprites.get(key)?.setTint(style.tint).setAlpha(style.alpha);
    }
    for (const [key, g] of this.actors) {
      if (!visible.has(key)) { g.destroy(); this.actors.delete(key); }
    }
    for (const [key, sprite] of this.sprites) {
      if (!visible.has(key)) { sprite.destroy(); this.sprites.delete(key); this.facingMemory.delete(key); }
    }
    this.pruneActorAtlases();
    for (const id of this.enemyMotion.keys()) {
      if (!visible.has('ENEMY/' + id)) this.enemyMotion.delete(id);
    }
    this.game.canvas.dataset.enemyResidentCount=String(residentEnemies);
    this.game.canvas.dataset.enemyRosterCount=String(state.enemies.length);
    this.renderCombat(state);
    this.updateWorldLabels(state);
    this.updateImpacts();
  }
}
