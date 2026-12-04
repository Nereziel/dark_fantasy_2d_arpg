// MIT — standalone controller for the WG8 exploration playtest.
import type { Point } from '../game/core/types';
import { REGION_BIOME_COLORS } from '../game/world/regionBiomePalette';
import { playtestSeed, type RegionPlaytestCheckpoint } from './regionPlaytestCheckpoint';
import RegionPlaytestWorker from './regionPlaytest.worker?worker&inline';
import type { PlaytestRequest, PlaytestResponse } from './regionPlaytest.worker';
import type { PlaytestCombatView } from './regionPlaytestCombat';
import type { PlaytestQuestView } from './regionPlaytestSession';
import { QUEST_REQUIRED_KILLS } from '../game/quests/firstQuest';
import { quest } from '../i18n/locales/cs.json';

const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const form = element<HTMLFormElement>('start');
const seedInput = element<HTMLInputElement>('seed');
const startButton = form.querySelector<HTMLButtonElement>('[type=submit]')!;
const loadButton = element<HTMLButtonElement>('load');
const saveButton = element<HTMLButtonElement>('save');
const fightButton = element<HTMLButtonElement>('fight');
const attackButton = element<HTMLButtonElement>('attack');
const combatHud = element<HTMLElement>('combat');
const questPanel = element<HTMLElement>('quest');
const questText = element<HTMLElement>('quest-text');
const questActions = element<HTMLElement>('quest-actions');
const visitVesna = element<HTMLButtonElement>('visit-vesna');
const talkToVesna = element<HTMLButtonElement>('talk-to-vesna');
const trailPanel = element<HTMLElement>('trail');
const trailText = element<HTMLElement>('trail-text');
const visitCorruption = element<HTMLButtonElement>('visit-corruption');
const canvas = element<HTMLCanvasElement>('map');
const follow = element<HTMLInputElement>('follow');
const status = element<HTMLElement>('status');
const metrics = element<HTMLElement>('metrics');
const position = element<HTMLElement>('position');
const destinations = element<HTMLElement>('destinations');
const ctx = canvas.getContext('2d');
if (!ctx) throw Error('Prohlížeč neposkytl plochu mapy.');

const storageKey = 'aether-ruin-wg8-playtest-v1';
const names: Record<string, string> = { camp: 'Tábor', 'north-village': 'Severní vesnice', 'east-village': 'Východní vesnice' };
type MapData = Extract<PlaytestResponse, { kind: 'ready' }>;
let worker: Worker | undefined;
let world: MapData | undefined;
let checkpoint: RegionPlaytestCheckpoint | undefined;
let combat: PlaytestCombatView | null = null;
let previousFog = -1;
const background = document.createElement('canvas');
const ground = background.getContext('2d')!;

function viewport(state: RegionPlaytestCheckpoint) {
  const { width, height } = state.discovery;
  const zoom = follow.checked ? 4 : 1;
  const viewWidth = width / zoom, viewHeight = height / zoom;
  return {
    x: Math.max(0, Math.min(width - viewWidth, state.position.x - viewWidth / 2)),
    y: Math.max(0, Math.min(height - viewHeight, state.position.y - viewHeight / 2)),
    width: viewWidth,
    height: viewHeight
  };
}

function readCheckpoint(): unknown {
  try {
    const raw = localStorage.getItem(storageKey);
    return raw && raw.length <= 120_000 ? JSON.parse(raw) : undefined;
  } catch { return undefined; }
}

function setStatus(state: string, message: string) {
  status.dataset.state = state;
  status.textContent = message;
}

function render(state: RegionPlaytestCheckpoint, map: MapData, surface: CanvasRenderingContext2D) {
  checkpoint = state;
  const { discovery, position: hero } = state;
  const scale = canvas.width / discovery.width;
  if (previousFog !== discovery.revealedCells.length) {
    previousFog = discovery.revealedCells.length;
    const columns = Math.ceil(discovery.width / discovery.cellSize);
    const revealed = new Set(discovery.revealedCells);
    ground.fillStyle = '#101411';
    ground.fillRect(0, 0, canvas.width, canvas.height);
    ground.save();
    ground.scale(scale, scale);
    ground.beginPath();
    for (const id of revealed) {
      const [, column, row] = id.split('/');
      const tile = map.terrain.tiles[Number(row) * columns + Number(column)];
      if (!tile) continue;
      const color = REGION_BIOME_COLORS[tile.terrainId as keyof typeof REGION_BIOME_COLORS];
      ground.fillStyle = color ? `rgb(${color.join(',')})` : '#49634a';
      ground.fillRect(tile.x, tile.y, tile.width + 0.1, tile.height + 0.1);
      ground.rect(tile.x, tile.y, tile.width, tile.height);
    }
    ground.clip();
    ground.strokeStyle = '#f0ce99';
    ground.lineWidth = 9;
    ground.beginPath();
    for (const road of map.terrain.roads) {
      const [from, to] = road.points;
      if (!from || !to) continue;
      ground.moveTo(from.x, from.y);
      ground.lineTo(to.x, to.y);
    }
    ground.stroke();
    ground.restore();
    for (const item of map.landmarks) {
      const cell = `fog/${Math.floor(item.point.x / discovery.cellSize)}/${Math.floor(item.point.y / discovery.cellSize)}`;
      if (!revealed.has(cell)) continue;
      ground.fillStyle = '#fff1cb';
      ground.fillRect(item.point.x * scale - 2, item.point.y * scale - 2, 4, 4);
    }
    const warden = map.vesna.position;
    const cell = `fog/${Math.floor(warden.x / discovery.cellSize)}/${Math.floor(warden.y / discovery.cellSize)}`;
    if (revealed.has(cell)) {
      ground.fillStyle = '#91dbca';
      ground.fillRect(warden.x * scale - 2, warden.y * scale - 2, 4, 4);
    }
  }
  const view = viewport(state);
  const heightScale = canvas.height / discovery.height;
  surface.drawImage(background, view.x * scale, view.y * heightScale, view.width * scale,
    view.height * heightScale, 0, 0, canvas.width, canvas.height);
  if (!trailPanel.hidden) {
    const site = map.corruptionSite;
    const cell = `fog/${Math.floor(site.x / discovery.cellSize)}/${Math.floor(site.y / discovery.cellSize)}`;
    if (discovery.revealedCells.includes(cell)) {
      const x = (site.x - view.x) / view.width * canvas.width;
      const y = (site.y - view.y) / view.height * canvas.height;
      surface.strokeStyle = '#e6a9ff';
      surface.lineWidth = 2;
      surface.strokeRect(x - 6, y - 6, 12, 12);
    }
  }
  surface.beginPath();
  surface.arc((hero.x - view.x) / view.width * canvas.width,
    (hero.y - view.y) / view.height * canvas.height, 6, 0, 2 * Math.PI);
  surface.fillStyle = '#fff1a1';
  surface.fill();
  surface.strokeStyle = '#111611';
  surface.lineWidth = 2;
  surface.stroke();
  if (combat) {
    const revealed = new Set(discovery.revealedCells);
    for (const enemy of combat.enemies) {
      const cell = `fog/${Math.floor(enemy.x / discovery.cellSize)}/${Math.floor(enemy.y / discovery.cellSize)}`;
      if (!revealed.has(cell)) continue;
      const x = (enemy.x - view.x) / view.width * canvas.width;
      const y = (enemy.y - view.y) / view.height * canvas.height;
      surface.fillStyle = '#f09679';
      surface.fillRect(x - 4, y - 4, 8, 8);
      surface.fillRect(x - 8, y - 9, 16 * enemy.health / enemy.maxHealth, 2);
    }
  }
  position.textContent = `Pozice ${Math.round(hero.x)}, ${Math.round(hero.y)} · odkryto ${discovery.revealedCells.length} polí`;
  position.dataset.x = String(hero.x);
  position.dataset.y = String(hero.y);
  position.dataset.revealed = String(discovery.revealedCells.length);
}

function updateCombat(next: PlaytestCombatView | null) {
  combat = next;
  combatHud.hidden = next === null;
  attackButton.disabled = !next?.attackReady;
  fightButton.disabled = !world || next !== null;
  if (!next) return;
  combatHud.dataset.state = next.status;
  combatHud.dataset.enemyHealth = String(next.enemies.reduce((total, enemy) => total + enemy.health, 0));
  const result = next.status === 'won' ? 'První střet vyhrán.' :
    next.status === 'lost' ? 'Postava padla. Spusť novou výpravu nebo načti průzkum.' :
    'Probíhá střet s hlídkou.';
  combatHud.textContent = `Život ${next.health}/${next.maxHealth} · nepřátelé ${next.remaining} · ${result}`;
}

function updateQuest(next: PlaytestQuestView | null, canSave = false) {
  questPanel.hidden = next === null;
  saveButton.disabled = !canSave;
  const trail = next?.trail;
  trailPanel.hidden = !trail;
  if (trail) {
    trailPanel.dataset.state = trail.status;
    visitCorruption.hidden = trail.status !== 'active';
    const message = trail.reward
      ? `Ohnisko korupce prozkoumáno. Testovací odměna ${trail.reward.gold} zlata a ${trail.reward.xp} XP.`
      : quest.actI.trail_of_black_ash.objective + '.';
    if (trailText.textContent !== message) trailText.textContent = message;
  }
  if (!next) return;
  questPanel.dataset.state = next.status;
  questActions.hidden = !next.canVisit;
  visitVesna.hidden = next.canTalk;
  talkToVesna.hidden = !next.canTalk;
  const { ashes } = quest;
  talkToVesna.textContent = next.status === 'ready' ? ashes.turnIn : ashes.accept;
  fightButton.textContent = next.status === 'active' ? 'Vyrazit za hlídkou' : 'Zkusit první střet';
  let message: string;
  switch (next.status) {
    case 'available':
      message = next.canVisit ? ashes.intro : 'Pro přijetí úkolu u Vesny spusť novou výpravu nebo načti průzkum.';
      break;
    case 'active':
      message = `${ashes.objective} · ${next.defeated}/${QUEST_REQUIRED_KILLS}`;
      break;
    case 'ready':
      message = ashes.readyHint;
      break;
    case 'completed':
      message = `${ashes.completed}. Testovací odměna ${next.reward?.gold} zlata a ${next.reward?.xp} XP.`;
      break;
  }
  if (questText.textContent !== message) questText.textContent = message;
}

const send = (request: PlaytestRequest) => worker?.postMessage(request);
const moveTo = (goal: Point) => {
  setStatus('routing', 'Hledám cestu…');
  send({ kind: 'move', goal });
};

function start(seed: number, saved?: unknown) {
  worker?.terminate();
  world = undefined;
  checkpoint = undefined;
  updateCombat(null);
  updateQuest(null);
  previousFog = -1;
  canvas.hidden = true;
  destinations.replaceChildren();
  position.textContent = '';
  metrics.textContent = '';
  startButton.disabled = true;
  seedInput.disabled = true;
  loadButton.disabled = true;
  saveButton.disabled = true;
  setStatus('loading', 'Generuji region…');
  const current = new RegionPlaytestWorker();
  worker = current;
  const enableControls = () => {
    startButton.disabled = false;
    seedInput.disabled = false;
    loadButton.disabled = playtestSeed(readCheckpoint()) === undefined;
    fightButton.disabled = world === undefined || combat !== null;
  };
  current.onmessage = ({ data }: MessageEvent<PlaytestResponse>) => {
    if (worker !== current) return;
    if (data.kind === 'ready') {
      world = data;
      const { width, height } = data.state.discovery;
      canvas.height = Math.round(canvas.width * height / width);
      background.width = canvas.width;
      background.height = canvas.height;
      canvas.hidden = false;
      canvas.dataset.active = 'true';
      for (const item of data.landmarks) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = names[item.id] ?? item.id;
        button.addEventListener('click', () => moveTo(item.point));
        destinations.append(button);
      }
      metrics.textContent = `${width} × ${height} · seed ${seed} · terén ${data.state.terrainSeed} · pokus ${data.attempt} · generování ${(data.generationMs / 1000).toFixed(2)} s · start ${(data.startupMs / 1000).toFixed(2)} s`;
      render(data.state, world, ctx!);
      updateQuest(data.quest, true);
      setStatus('ready', saved === undefined ? 'Výprava připravena. Klepnutím na mapu zvol cíl.' : 'Výprava obnovena.');
      enableControls();
    } else if (data.kind === 'state' && world) {
      updateCombat(data.combat);
      updateQuest(data.quest, data.canSave);
      render(data.state, world, ctx!);
      if (status.dataset.state === 'routing' || status.dataset.state === 'moving') {
        setStatus(data.moving ? 'moving' : 'ready', data.moving ? 'Výprava je na cestě.' : 'Pohyb dokončen.');
      }
    } else if (data.kind === 'saved') {
      try {
        const raw = JSON.stringify(data.state);
        if (raw.length > 120_000) throw Error('Překročen limit výpravy.');
        localStorage.setItem(storageKey, raw);
        setStatus('saved', 'Výprava uložena.');
      } catch {
        setStatus('error', 'Výpravu se nepodařilo uložit.');
      }
      enableControls();
    } else if (data.kind === 'unreachable') {
      setStatus('unreachable', 'K tomuto místu nevede průchodná cesta.');
    } else if (data.kind === 'error') {
      setStatus('error', data.message);
      enableControls();
    }
  };
  current.onerror = () => {
    if (worker !== current) return;
    world = undefined;
    updateCombat(null);
    updateQuest(null);
    canvas.hidden = true;
    destinations.replaceChildren();
    setStatus('error', 'Testovací region se nepodařilo spustit.');
    enableControls();
  };
  send({ kind: 'start', seed, saved });
}

form.addEventListener('submit', event => {
  event.preventDefault();
  if (form.reportValidity()) start(seedInput.valueAsNumber);
});
loadButton.addEventListener('click', () => {
  const saved = readCheckpoint();
  const seed = playtestSeed(saved);
  if (seed === undefined) { setStatus('error', 'Uložená výprava není dostupná.'); return; }
  seedInput.value = String(seed);
  start(seed, saved);
});
saveButton.addEventListener('click', () => send({ kind: 'save' }));
fightButton.addEventListener('click', () => {
  setStatus('routing', 'Hledám cestu k prvnímu střetu…');
  send({ kind: 'fight' });
});
attackButton.addEventListener('click', () => send({ kind: 'attack' }));
visitVesna.addEventListener('click', () => {
  if (world) moveTo(world.vesna.approach);
});
talkToVesna.addEventListener('click', () => send({ kind: 'talk-to-vesna' }));
visitCorruption.addEventListener('click', () => {
  if (world) moveTo(world.corruptionSite);
});
loadButton.disabled = playtestSeed(readCheckpoint()) === undefined;
follow.addEventListener('change', () => {
  if (checkpoint && world) render(checkpoint, world, ctx!);
});
canvas.addEventListener('click', event => {
  if (!checkpoint || !world) return;
  const rect = canvas.getBoundingClientRect();
  const view = viewport(checkpoint);
  moveTo({ x: view.x + (event.clientX - rect.left) / rect.width * view.width,
    y: view.y + (event.clientY - rect.top) / rect.height * view.height });
});
