import { openCharacterCreation, enterWorld, continueGame, saveFromMenu, openGuideFromMenu, returnToMenu, openSystemMenu } from './character-menu';
import { errors, expect, test, type Locator, type Page } from '@playwright/test';
import { projectIsometric, unprojectIsometric } from '../../src/game/phaser/isometricProjection';
import { campMovementTarget, mapMarkerPoint } from './iso-input';
import {
  GRAVEYARD_SURVEY_WAYPOINTS, GRAVEYARD_SAMPLE_MS, GRAVEYARD_OBSERVATION_MS,
  GRAVEYARD_CAST_MS, surveyDistance, startGraveyardSurvey, recordGraveyardStep, graveyardDefense
} from '../support/graveyardSurvey';

/** Save the exact paused snapshot, then cold-launch without resuming combat.
 * Ordinary save controls only; don't compare live pre-pause counters against
 * a later saved state or allow autosave to supersede it before reload. */
async function savePausedAndReload(page: Page): Promise<void> {
  await expect(page.getByTestId('pause-save')).toBeVisible();
  await page.getByTestId('pause-save').click();
  await expect(page.locator('.toast[role="status"]')).toContainText('Hero saved', { timeout: 10_000 });
  await expect(page.getByTestId('pause-save')).toBeEnabled();
  await page.reload();
}

/** Use read-only renderer diagnostics and actual exposed canvas pixels.
 * All quest targets remain ordinary Cartesian map coordinates. The only
 * action that changes gameplay is a real mouse click in the browser.
 */
async function exposedIsometricClick(canvas: Locator, goal: { x: number; y: number }, timeout = 1500) {
  await expect(canvas).toHaveAttribute('data-renderer', 'isometric-preview', { timeout });
  await expect(canvas).toHaveAttribute('data-camera-origin', /^-?[0-9.]+,-?[0-9.]+$/, { timeout });
  const originText = await canvas.getAttribute('data-projection-origin');
  const [ox, oy] = (originText ?? '').split(',').map(Number);
  if (!originText || !Number.isFinite(ox) || !Number.isFinite(oy)) throw new Error('Missing isometric projection origin');
  const origin = { x: ox!, y: oy! };
  const desired = projectIsometric(goal, 0, origin);
  const click = await canvas.evaluate((node, { desired, origin }) => {
    const element = node as HTMLCanvasElement;
    const rect = element.getBoundingClientRect();
    const [sx, sy] = (element.dataset.cameraViewOrigin ?? element.dataset.cameraOrigin ?? '').split(',').map(Number);
    const zoom = Number(element.dataset.cameraZoom ?? 1);
    if (!Number.isFinite(zoom) || zoom <= 0 || !Number.isFinite(sx) || !Number.isFinite(sy) || !element.width || !element.height
      || rect.width <= 0 || rect.height <= 0) return null;
    const desiredX = rect.left + (desired.x - sx!) * zoom * rect.width / element.width;
    const desiredY = rect.top + (desired.y - sy!) * zoom * rect.height / element.height;
    let best: { x: number; y: number; projectedX: number; projectedY: number; score: number } | null = null;
    const consider = (x: number, y: number) => {
      if (x < rect.left + 12 || x > rect.right - 12 || y < rect.top + 12 || y > rect.bottom - 12
        || document.elementFromPoint(x, y) !== element) return;
      const projectedX = sx! + (x - rect.left) * element.width / rect.width / zoom;
      const projectedY = sy! + (y - rect.top) * element.height / rect.height / zoom;
      // Exclude the empty corners outside the projected wilderness diamond.
      const px = projectedX - origin.x, py = projectedY - origin.y;
      const wx = py + px / 2, wy = py - px / 2;
      if (wx < 0 || wx >= 2200 || wy < 0 || wy >= 1400) return;
      const score = Math.hypot(x - desiredX, y - desiredY);
      if (!best || score < best.score) best = { x, y, projectedX, projectedY, score };
    };
    consider(desiredX, desiredY);
    for (let y = rect.top + 16; y <= rect.bottom - 12; y += 24)
      for (let x = rect.left + 16; x <= rect.right - 12; x += 24) consider(x, y);
    return best as { x: number; y: number; projectedX: number; projectedY: number; score: number } | null;
  }, { desired, origin });
  if (!click) throw new Error('No exposed isometric world canvas for ' + goal.x + ',' + goal.y);
  const world = unprojectIsometric({ x: click.projectedX, y: click.projectedY }, 0, origin);
  return { x: click.x, y: click.y, worldX: world.x, worldY: world.y };
}

/** Uses only ordinary user-visible controls on the production Vite build.
 * No GameBridge, debug hooks, direct commands, seeded snapshot injection,
 * canvas-state mutation or synthetic GameEvents.
 */
async function activeQuestCount(page: Page): Promise<number> {
  const questText = await page.locator('.quest-journal').innerText();
  const match = questText.match(/(?:^|\D)([0-3])\/3(?:\D|$)/);
  return match ? Number(match[1]) : -1;
}

/** Select the nearest candidate from the accessible HUD, not simulation coordinates. */
async function nearestRosterTarget(candidates:Locator):Promise<Locator>{
  const id=await candidates.evaluateAll(nodes=>nodes.map(n=>({id:n.getAttribute('data-enemy-id'),distance:Number(n.getAttribute('data-enemy-distance'))})).filter(n=>n.id&&Number.isFinite(n.distance)).sort((a,b)=>a.distance-b.distance)[0]?.id??null);
  return id?candidates.and(candidates.page().locator('[data-enemy-id="'+id+'"]')):candidates.first();
}

async function keepFighting(
  page: Page, until: number, timeoutMs: number, nextQuestTitle?: string
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  const roster = page.locator('.enemy-roster');
  let previousCount = -1;
  let lastTargetRefreshAt = 0;
  let resumeAfter=0,resumeAttack=false;
  const game=page.locator('.game-screen');
  const recent:string[]=[];
  while (Date.now() < deadline) {
    const journal = await page.locator('.quest-journal').innerText();
    // The starter hunt is NPC-gated and stays at 3/3. Act I boar kills,
    // by contrast, immediately auto-complete and activate Forgotten Graves:
    // 3/3 is never guaranteed to remain visible for a polling interval.
    if (nextQuestTitle ? journal.includes(nextQuestTitle)
      : (await activeQuestCount(page)) >= until) return;
    const achieved = await activeQuestCount(page);
    if (await page.getByTestId('death-overlay').count()) {
      throw new Error('Natural quest playthrough: hero died before '+until+'/3 kills; seed='
        +await game.getAttribute('data-world-seed')+'; player='+await game.getAttribute('data-player-x')+','
        +await game.getAttribute('data-player-y')+'; roster='+await roster.innerText()+'; recent='+recent.join(' | '));
    }

    // A dialogue pauses the simulation; fail at the actual UI blocker rather
    // than misreporting a navigation/combat timeout forty-five seconds later.
    const openDialog = page.getByRole('dialog');
    if (await openDialog.count()) throw new Error('Unexpected modal during natural combat: ' + await openDialog.first().innerText());
    const vitals=await game.evaluate(root=>{
      const ready=(selector:string)=>{const b=root.querySelector<HTMLButtonElement>(selector);return !!b&&!b.disabled;};
      const text=(selector:string)=>(root.querySelector<HTMLElement>(selector)?.innerText??'');
      const ratio=(text:string)=>{const m=text.match(/(\d+)\s*\/\s*(\d+)/);return m?[Number(m[1]),Number(m[2])]:null;};
      return {hp:ratio(text('.health-meter .vital-top strong')),faith:ratio(text('.resource-meter .vital-top strong')),
        shieldActive:!!root.querySelector('.health-meter .resource-label'),
        heal:ready('[data-paladin-ability="healingLight"]'),
        shield:ready('[data-paladin-ability="divineShield"]'),
        smite:ready('[data-paladin-ability="smite"]'),
        strike:ready('[data-paladin-ability="holyStrike"]'),
        potion:ready('[data-testid="use-potion"]')};
    });
    if(!vitals.hp||!vitals.faith)throw new Error('Missing visible health or Faith meter in natural combat');
    const hp=vitals.hp[0]!/vitals.hp[1]!;
    let action='';
    // Ordinary shortcuts avoid a moving control racing against the death overlay.
    if(hp<0.75&&vitals.potion){await page.keyboard.press('q');action='potion';}
    if(hp<0.85&&vitals.heal&&(!resumeAttack||hp<0.55)){await page.keyboard.press('4');action+=' heal';resumeAfter=Date.now()+850;resumeAttack=true;}
    else if(hp<0.92&&!vitals.shieldActive&&vitals.shield&&!resumeAttack){await page.keyboard.press('3');action+=' shield';resumeAfter=Date.now()+850;resumeAttack=true;}
    else if(!action&&!resumeAttack&&Date.now()>=resumeAfter&&hp>=0.85&&(vitals.faith?.[0]??0)>=83
      &&await roster.locator('button.targeted:not([disabled])').count()){
      if(vitals.smite){await page.keyboard.press('6');action='smite';}
      else if(vitals.strike){await page.keyboard.press('2');action='strike';}
      if(action){resumeAfter=Date.now()+850;resumeAttack=true;}
    }
    recent.push('HP='+vitals.hp?.join('/')+' Faith='+vitals.faith?.join('/')+' '+action+' count='+achieved);
    if(recent.length>16)recent.shift();

    const activeTarget = roster.locator('button.targeted:not([disabled])');
    const huntBoars = nextQuestTitle !== undefined;
    const liveTargets = roster.locator('button:not([disabled])');
    // The roster displays optional minibosses first, even during the first
    // mandatory three-kill quest. A new hero must focus normal quest foes
    // instead of taking on a Brood Mother that is unrelated to onboarding.
    const finite=await page.locator('.game-screen').getAttribute('data-population-mode')==='finite';
    const boars = finite?liveTargets.and(roster.locator('[data-enemy-id^="quest-blighted-pack-"]')):liveTargets.filter({ hasText: 'Corrupted Boar' });
    const otherEncounterTargets = finite?roster.locator('button:not([disabled])[data-enemy-id^="population-"]:not(.eliteTarget)'):roster.locator('button:not([disabled]):not(.bossTarget)');
    const boarVisible = huntBoars && await boars.count() > 0;
    const hasNormal = await otherEncounterTargets.count() > 0;
    const candidates = boarVisible ? boars : hasNormal ? otherEncounterTargets : liveTargets;
    const targetingOptional = hasNormal && await roster
      .locator('button.targeted.bossTarget:not([disabled])').count() > 0;
    const refreshTarget = targetingOptional || (huntBoars
      && (Date.now() - lastTargetRefreshAt > 10_000
      || (boarVisible && await activeTarget.and(boars).count() === 0)));
    if (Date.now()>=resumeAfter&&(resumeAttack||await activeTarget.count() === 0 || achieved !== previousCount || refreshTarget)) {
      if (await candidates.count()) {
        try {
          // A real click may race with an enemy death, as in PR #187. Bound
          // only the transient control wait, never the quest/death conditions.
          await (finite?await nearestRosterTarget(candidates):candidates.first()).click({ timeout: 1_500 });
          lastTargetRefreshAt = Date.now();
          resumeAttack=false;
        } catch (error) {
          if (!(error instanceof errors.TimeoutError)) throw error;
        }
      }
    }
    previousCount = achieved;
    await page.waitForTimeout(150);
  }
  const rosterText = await roster.innerText();
  throw new Error('Natural quest playthrough timed out at ' +
    await activeQuestCount(page) + '/3 kills; target ' + until
    + '; active quest: ' + (await page.locator('.quest-journal').innerText())
    + '; enemies: ' + rosterText.replaceAll('\n', ' ')
    + '; player position: ' + await game.getAttribute('data-player-x')
    + ',' + await game.getAttribute('data-player-y')
    + '; seed: ' + await game.getAttribute('data-world-seed')
    + '; hold: ' + await game.getAttribute('data-hold-position')
    + '; selected: ' + (await roster.locator('button.targeted').allTextContents()).join(' '));
}

/** Follow the ordinary world canvas from the finished first quest to Act I's next
 * exploration objective. No debug bridge, state mutation or feature teleport. */
async function walkToCorruptionSite(page: Page, timeoutMs: number): Promise<void> {
  const game = page.locator('.game-screen');
  const canvas = page.locator('.phaser-container canvas');
  const journal = page.locator('.quest-journal');
  const deadline = Date.now() + timeoutMs;
  let stalled = 0;
  let waypointIndex = 0;
  let waypointTicks = 0;
  // Search the authored region, not a hidden procedural feature coordinate.
  // The mandatory site can shift to the nearest reachable grid candidate.
  const waypoints = [
    // Start along the old road south of the northern forest obstacles.
    // Clicking directly northeast can leave a procedural seed pinned at
    // the north edge (observed x≈883,y=140 in PR #189 CI).
    { x: 860, y: 470 }, { x: 1110, y: 470 }, { x: 1320, y: 440 },
    { x: 1550, y: 280 }, { x: 1490, y: 200 }, { x: 1620, y: 200 },
    { x: 1640, y: 320 }, { x: 1550, y: 390 }, { x: 1440, y: 330 },
    { x: 1420, y: 190 }, { x: 1720, y: 280 }, { x: 1700, y: 410 },
    { x: 1420, y: 420 }
  ];
  while (Date.now() < deadline) {
    if ((await journal.innerText()).includes('The Blighted Pack')) return;
    if (await page.getByTestId('death-overlay').count()) {
      throw new Error('Natural Act I exploration: hero died en route to the corruption site');
    }
    const x = Number(await game.getAttribute('data-player-x'));
    const y = Number(await game.getAttribute('data-player-y'));
    expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true);

    // Ordinary player healing, without overriding health or pausing combat.
    const hp = (await page.locator('.vital-top').first().innerText())
      .match(/(\d+)\s*\/\s*(\d+)/);
    if (hp && Number(hp[1]) / Number(hp[2]) < 0.68) {
      const healing = page.locator('[data-paladin-ability="healingLight"]');
      if (await healing.isEnabled()) await healing.click();
      else {
        const potion = page.getByTestId('use-potion');
        if (await potion.isEnabled()) await potion.click();
      }
    }
    // This is an ordinary Paladin HUD spell, not a health/quest injection.
    // Protect low-level exploration against optional wandering minibosses.
    if (hp && Number(hp[1]) / Number(hp[2]) < 0.80) {
      const shield = page.locator('[data-paladin-ability="divineShield"]');
      if (await shield.isEnabled()) {
        try { await shield.click({ timeout: 1_500 }); }
        catch (error) { if (!(error instanceof errors.TimeoutError)) throw error; }
      }
    }

    // If the path is pinned against an obstacle, make a real short sideways
    // world click, then retry the authored region search. No simulation
    // teleport, hidden map marker or obstacle lookup is involved.
    const target = stalled >= 2
      ? { x: Math.max(100, Math.min(2080, x + (waypointIndex % 2 ? -90 : 115))),
        y: y < 570 ? Math.min(1200, y + 270) : Math.max(120, y - 230) }
      : waypoints[waypointIndex]!;
    const waypoint = target;
    const click = await exposedIsometricClick(canvas, waypoint);
    await page.mouse.click(click.x, click.y, { button: 'middle' });
    await page.waitForTimeout(1200);
    const nextX = Number(await game.getAttribute('data-player-x'));
    const nextY = Number(await game.getAttribute('data-player-y'));
    stalled = Math.hypot(nextX - x, nextY - y) < 6 ? stalled + 1 : 0;
    waypointTicks += 1;
    if (Math.hypot(nextX - waypoint.x, nextY - waypoint.y) < 45
      || waypointTicks >= 12 || stalled >= 4) {
      waypointIndex = (waypointIndex + 1) % waypoints.length;
      waypointTicks = 0;
      stalled = 0;
    }
  }
  throw new Error('Natural Act I exploration timed out at (' +
    await game.getAttribute('data-player-x') + ',' +
    await game.getAttribute('data-player-y') + '), objective: ' +
    await journal.innerText());
}

/** Find the actual procedurally placed graveyard by walking the wilderness,
 * using only visible canvas input. Authored map anchors are search regions,
 * not an authoritative feature-coordinate lookup or a teleport.
 */
async function walkToAbandonedGraveyard(page: Page, timeoutMs: number): Promise<void> {
  const game = page.locator('.game-screen');
  const canvas = page.locator('.phaser-container canvas');
  const deadline = Date.now() + timeoutMs;
  let cursor = startGraveyardSurvey();
  const lastSteps: string[] = [];
  const recentDefense: string[] = [];

  // Read only player-visible HUD data in one browser round trip. A slow
  // runner must not leave the hero undefended between many separate queries.
  const readFrame = async () => game.evaluate(root => {
    const ready = (selector: string) => {
      const button = root.querySelector<HTMLButtonElement>(selector);
      return !!button && !button.disabled;
    };
    const numberAttr = (name: string) => {
      const value = root.getAttribute(name);
      return value !== null && value.trim() !== '' ? Number(value) : NaN;
    };
    const health = root.querySelector<HTMLElement>('.health-meter .vital-top strong')?.innerText ?? '';
    const match = health.match(/(\d+)\s*\/\s*(\d+)/);
    return {
      point: { x: numberAttr('data-player-x'), y: numberAttr('data-player-y') },
      seed: root.getAttribute('data-world-seed'),
      health,
      hp: match && Number(match[2]) > 0 ? Number(match[1]) / Number(match[2]) : NaN,
      journal: root.querySelector<HTMLElement>('.quest-journal')?.innerText ?? '',
      dead: !!document.querySelector('[data-testid="death-overlay"]'),
      heal: ready('[data-paladin-ability="healingLight"]'),
      shield: ready('[data-paladin-ability="divineShield"]'),
      shieldActive: !!root.querySelector('.health-meter .resource-label'),
      potion: ready('[data-testid="use-potion"]')
    };
  });
  type Frame = Awaited<ReturnType<typeof readFrame>>;
  const diagnostics = (frame: Frame) => ' at (' + frame.point.x + ',' + frame.point.y
    + '), seed: ' + frame.seed + ', HP: ' + frame.health
    + ', waypoint: ' + cursor.index
    + ', defense: ' + recentDefense.join(' | ')
    + ', last steps: ' + lastSteps.join(' | ')
    + ', journal: ' + frame.journal;
  const discovered = (frame: Frame): boolean => {
    // Death is a real test failure, even if a dialog masks the canvas or
    // the quest changed in the same frame.
    if (frame.dead) throw new Error('Natural Act I exploration: hero died before finding the graveyard'
      + diagnostics(frame));
    if (![frame.point.x, frame.point.y, frame.hp].every(Number.isFinite) || !frame.journal) {
      throw new Error('Missing visible graveyard exploration diagnostics' + diagnostics(frame));
    }
    return frame.journal.includes('Morrow, Gravebound');
  };
  const defend = async (frame: Frame): Promise<boolean> => {
    const action = graveyardDefense(frame);
    if (!action.potion && !action.spell) return false;
    recentDefense.push(frame.health + ': ' + (action.potion ? 'potion ' : '') + (action.spell ?? ''));
    if (recentDefense.length > 12) recentDefense.shift();
    if (action.potion) await page.keyboard.press('q');
    if (!action.spell) return false;
    await page.keyboard.press(action.spell === 'healingLight' ? '4' : '3');
    // Let the ordinary defensive cast finish before issuing new movement.
    await page.waitForTimeout(Math.min(GRAVEYARD_CAST_MS, Math.max(0, deadline - Date.now())));
    return true;
  };

  while (Date.now() < deadline) {
    const before = await readFrame();
    // Only the genuine quest journal transition completes the exploration.
    if (discovered(before)) return;
    if (await defend(before)) continue;

    const goal = GRAVEYARD_SURVEY_WAYPOINTS[cursor.index]!;
    let click: Awaited<ReturnType<typeof exposedIsometricClick>>;
    try {
      click = await exposedIsometricClick(canvas, goal);
      await page.mouse.click(click.x, click.y, { button: 'middle' });
    } catch (error) {
      // Preserve the actual failure, but report a death that occurred
      // between the initial check and the attempted canvas interaction.
      discovered(await readFrame());
      throw error;
    }

    const observeUntil = Math.min(deadline, Date.now() + GRAVEYARD_OBSERVATION_MS);
    let latest = before, still = 0, settled = false, interrupted = false;
    while (Date.now() < observeUntil) {
      await page.waitForTimeout(Math.min(GRAVEYARD_SAMPLE_MS, Math.max(0, observeUntil - Date.now())));
      const frame = await readFrame();
      if (discovered(frame)) return;
      still = surveyDistance(latest.point, frame.point) < 2 ? still + 1 : 0;
      latest = frame;
      if (await defend(frame)) { interrupted = true; break; }
      if (still >= 2) { settled = true; break; }
      if (surveyDistance(frame.point, { x: click.worldX, y: click.worldY }) < 20) break;
    }

    const next = recordGraveyardStep(cursor, before.point, latest.point, settled, interrupted);
    lastSteps.push(cursor.index + ': ' + Math.round(before.point.x) + ',' + Math.round(before.point.y)
      + ' -> ' + Math.round(latest.point.x) + ',' + Math.round(latest.point.y)
      + ' goal=' + goal.x + ',' + goal.y + ' remaining=' + Math.round(surveyDistance(latest.point, goal))
      + ' settled=' + settled + ' stalls=' + next.stalled + ' interrupted=' + interrupted);
    if (lastSteps.length > 8) lastSteps.shift();
    cursor = next;
  }
  const last = await readFrame();
  if (discovered(last)) return;
  throw new Error('Natural graveyard exploration timed out' + diagnostics(last));
}

/** Continue from Morrow using ordinary world clicks, not a prepared save.
 * The evidence marker is seed-dependent; the real Inspect button must be
 * clicked in range and advance the live quest journal before returning.
 */
async function walkToStoryEvidence(page: Page, timeoutMs: number): Promise<void> {
  const game = page.locator('.game-screen');
  const canvas = page.locator('.phaser-container canvas');
  const inspect = page.getByTestId('story-inspect-evidence');
  const deadline = Date.now() + timeoutMs;
  const startX = Number(await game.getAttribute('data-player-x'));
  const startY = Number(await game.getAttribute('data-player-y'));
  expect(Number.isFinite(startX) && Number.isFinite(startY)).toBe(true);
  // A character-only reload returns the hero to camp, not Morrow's graveyard.
  // Approach the public quest's southwest search region from the current side;
  // never cross the entire hostile east just because Morrow was killed there.
  const approach = startX < 1200 ? [
    { x: 560, y: 650 }, { x: 690, y: 860 }
  ] : [
    { x: 1700, y: 965 }, { x: 1500, y: 1020 },
    { x: 1310, y: 1050 }, { x: 1110, y: 1050 }
  ];
  const waypoints = [
    ...approach, { x: 930, y: 1050 }, { x: 850, y: 1050 },
    { x: 790, y: 960 }, { x: 910, y: 940 },
    { x: 970, y: 1120 }, { x: 820, y: 1140 },
    { x: 740, y: 1030 }, { x: 870, y: 1050 }
  ];
  let index = 0;
  let ticks = 0;
  let stalled = 0;
  let detours = 0;
  let bestDistance = Infinity;
  let knownEvidence: { x: number; y: number } | null = null;
  let nextMapCheck = 0;
  const lastSteps: string[] = [];
  const journal = page.locator('.quest-journal');
  let inspectAttempts = 0;
  const recentDefense: string[] = [];
  // Monitor the actual HUD while travelling, not just between multi-second
  // path segments. A class skill can interrupt movement; the caller then
  // issues a fresh ordinary ground click instead of waiting on a stale path.
  const protectTraveller = async (): Promise<boolean> => {
    const frame = await game.evaluate(root => {
      const text = root.querySelector<HTMLElement>('.health-meter .vital-top strong')?.innerText ?? '';
      const hp = text.match(/(\d+)\s*\/\s*(\d+)/);
      const ready = (s: string) => {const b = root.querySelector<HTMLButtonElement>(s); return !!b && !b.disabled;};
      return {hp: hp ? Number(hp[1])/Number(hp[2]) : null,
        shieldActive: !!root.querySelector('.health-meter .resource-label'),
        heal: ready('[data-paladin-ability="healingLight"]'),
        shield: ready('[data-paladin-ability="divineShield"]'),
        potion: ready('[data-testid="use-potion"]')};
    });
    if (frame.hp === null || !Number.isFinite(frame.hp)) throw new Error('Missing visible health during evidence travel');
    let action = '';
    if (frame.hp < 0.68 && frame.potion) { await page.keyboard.press('q'); action = 'potion'; }
    let interrupted = false;
    if (frame.hp < 0.82 && frame.heal) { await page.keyboard.press('4'); action += ' heal'; interrupted = true; }
    else if (frame.hp < 0.91 && !frame.shieldActive && frame.shield) { await page.keyboard.press('3'); action += ' shield'; interrupted = true; }
    recentDefense.push(Math.round(frame.hp*100) + '% ' + action);
    if (recentDefense.length > 12) recentDefense.shift();
    return interrupted;
  };
  const miniEvidence = page.locator('[data-minimap="active"] [data-map-mode="minimap"] [data-map-marker="act1.evidence_lead"]');
  const rememberEvidence = async (marker: Locator) => {
    knownEvidence = await mapMarkerPoint(marker);
    bestDistance = Infinity;
    stalled = 0;
    detours = 0;
    ticks = 0;
  };
  // A survey route can cross the interaction radius without ending there.
  // Stop by the normal Shift hold-position binding before using the real
  // button. The simulation still checks proximity and quest prerequisites.
  const inspectIfInReach = async (): Promise<boolean> => {
    if (Date.now() >= deadline || !await inspect.isVisible()) return false;
    if (await page.getByTestId('death-overlay').count()) {
      throw new Error('Natural Act I evidence search: hero died before inspection; seed='
        + await game.getAttribute('data-world-seed'));
    }
    inspectAttempts++;
    await page.keyboard.down('Shift');
    try {
      const remaining = Math.min(1_500, deadline - Date.now());
      if (remaining <= 0) return false;
      await expect(game).toHaveAttribute('data-hold-position', 'true', { timeout: remaining });
      if (!await inspect.isVisible()) {
        // The actor may already have left range before the key arrived.
        nextMapCheck = 0;
        return false;
      }
      await expect(journal).toContainText('The Seal of Rot');
      try {
        await inspect.click({ timeout: Math.max(1, Math.min(1_500, deadline - Date.now())) });
      } catch (error) {
        if (!(error instanceof errors.TimeoutError)) throw error;
        // A transient detached control does not count as completion.
        nextMapCheck = 0;
        return false;
      }
      // Only authoritative journal transition counts as success.
      await expect(journal).toContainText('Descent into the Crypt', {
        timeout: Math.max(1, Math.min(3_000, deadline - Date.now()))
      });
      return true;
    } finally {
      await page.keyboard.up('Shift');
    }
  };
  while (Date.now() < deadline) {
    if (await inspectIfInReach()) return;
    if (await page.getByTestId('death-overlay').count()) {
      throw new Error('Natural Act I evidence search: hero died; seed=' + await game.getAttribute('data-world-seed')
        + '; defense=' + recentDefense.join(' | ') + '; last steps=' + lastSteps.join(' | '));
    }
    const x = Number(await game.getAttribute('data-player-x'));
    const y = Number(await game.getAttribute('data-player-y'));
    expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true);
    if (await protectTraveller()) {
      // Let the real cast commit before a new movement command can cancel it.
      await page.waitForTimeout(850);
      continue;
    }
    if (await page.getByTestId('death-overlay').count()) {
      throw new Error('Natural Act I evidence search: hero died before map check; seed='
        + await game.getAttribute('data-world-seed') + '; last steps=' + lastSteps.join(' | '));
    }
    // A player can consult the discovered-only map. Do not inspect the
    // generator, reveal fog, or read undiscovered target coordinates.
    // The minimap already projects discovered markers in the local viewport.
    // Use that ordinary player information immediately, without a modal round trip.
    if (!knownEvidence && await miniEvidence.isVisible()) await rememberEvidence(miniEvidence);
    if (!knownEvidence && Date.now() >= nextMapCheck) {
      // The onboarding guide can disappear after its last milestone. The
      // ordinary HUD map remains available throughout the wilderness.
      await page.locator('.game-header').getByRole('button', { name: 'Map', exact: true })
        .click({ timeout: 8_000 });
      const map = page.getByTestId('world-map-dialog');
      await expect(map).toBeVisible({ timeout: 8_000 });
      const marker = map.locator('[data-map-marker="act1.evidence_lead"]');
      if (await marker.count()) {
        // Read the visible marker's world anchor, not its local SVG glyph.
        // Missing attributes fail immediately instead of becoming Number(null)=0.
        await rememberEvidence(marker);
      }
      await map.getByTestId('map-close').click();
      nextMapCheck = Date.now() + 10_000;
    }
    // Re-read the player after map/defense actions and use the actual
    // rendered camera origin, not a hero-centered estimate during follow lag.
    const currentX = Number(await game.getAttribute('data-player-x'));
    const currentY = Number(await game.getAttribute('data-player-y'));
    expect(Number.isFinite(currentX) && Number.isFinite(currentY)).toBe(true);
    const destination = knownEvidence ?? waypoints[index]!;
    const distanceBefore = Math.hypot(currentX - destination.x, currentY - destination.y);
    bestDistance = Math.min(bestDistance, distanceBefore);
    let waypoint = destination;
    if (stalled >= 2 && (knownEvidence !== null || distanceBefore > 32)) {
      // After a blocked direct attempt, sample distinct points around the
      // objective, alternating with a new direct attempt. Do not oscillate
      // between two relative offsets as in seed 546989644.
      const attempt = detours++;
      if (attempt % 2 === 0) {
        const turn = Math.floor(attempt / 2);
        const angle = turn * Math.PI * (3 - Math.sqrt(5));
        // Once discovered, inspect range may still be blocked by a wall.
        // Sample nearer sides first instead of walking far past the objective.
        const radius = knownEvidence
          ? Math.min(200, 55 + 35 * Math.floor(turn / 4))
          : Math.min(360, 110 + 45 * Math.floor(turn / 4));
        waypoint = {
          x: Math.max(120, Math.min(2080, destination.x + Math.cos(angle) * radius)),
          y: Math.max(140, Math.min(1250, destination.y + Math.sin(angle) * radius))
        };
      }
    }
    const click = await exposedIsometricClick(canvas, waypoint,
      Math.max(1, Math.min(1500, deadline - Date.now())));
    await page.mouse.click(click.x, click.y, { button: 'middle' });
    // Do not cancel a collision-aware route after a fixed 1.2 s: a route
    // can temporarily move away from the goal to go around a wall.
    // Observe movement until it settles, reaches the survey waypoint or
    // the bounded observation window expires; never extend the search deadline.
    const observationDeadline = Math.min(deadline, Date.now() + 3600);
    let nextX = currentX, nextY = currentY, still = 0;
    while (Date.now() < observationDeadline) {
      await page.waitForTimeout(300);
      if (await inspectIfInReach()) return;
      if (!knownEvidence && await miniEvidence.isVisible()) {
        await rememberEvidence(miniEvidence);
        // Replan from the current position to the discovered target rather
        // than finish the obsolete survey waypoint.
        break;
      }
      if (await page.getByTestId('death-overlay').count()) {
        throw new Error('Natural Act I evidence search: hero died during movement; seed='
          + await game.getAttribute('data-world-seed'));
      }
      const observedX = Number(await game.getAttribute('data-player-x'));
      const observedY = Number(await game.getAttribute('data-player-y'));
      expect(Number.isFinite(observedX) && Number.isFinite(observedY)).toBe(true);
      still = Math.hypot(observedX - nextX, observedY - nextY) < 2 ? still + 1 : 0;
      nextX = observedX;
      nextY = observedY;
      if (await protectTraveller()) {
        await page.waitForTimeout(850);
        break;
      }
      if (still >= 3 || Math.hypot(nextX - click.worldX, nextY - click.worldY) < 20) break;
    }
    const distanceAfter = Math.hypot(nextX - destination.x, nextY - destination.y);
    lastSteps.push(index + ': ' + Math.round(currentX) + ',' + Math.round(currentY)
      + ' -> ' + Math.round(nextX) + ',' + Math.round(nextY)
      + ' goal=' + Math.round(destination.x) + ',' + Math.round(destination.y)
      + ' clicked=' + Math.round(click.worldX) + ',' + Math.round(click.worldY)
      + ' remaining=' + Math.round(distanceAfter) + ' detours=' + detours);
    if (lastSteps.length > 8) lastSteps.shift();
    if (distanceAfter < bestDistance - 12) {
      bestDistance = distanceAfter;
      stalled = 0;
    } else {
      stalled++;
    }
    ticks++;
    if (!knownEvidence && (distanceAfter < 32 || ticks >= 5 || detours >= 2)) {
      index = (index + 1) % waypoints.length;
      ticks = 0;
      stalled = 0;
      detours = 0;
      bestDistance = Infinity;
    }
  }
  throw new Error('Natural Act I evidence search timed out at ('
    + await game.getAttribute('data-player-x') + ','
    + await game.getAttribute('data-player-y') + '), waypoint=' + index
    + ', seed=' + await game.getAttribute('data-world-seed')
    + ', inspect attempts=' + inspectAttempts
    + ', discovered evidence=' + JSON.stringify(knownEvidence)
    + ', defense=' + recentDefense.join(' | ')
    + ', last steps=' + lastSteps.join(' | ')
    + ', journal=' + await page.locator('.quest-journal').innerText());
}

/** Clear the real crypt guardians and Hollow King encounter from visible HUD.
 * A boss cannot pass this gate by disappearing; the journal AND dungeon clear
 * must be confirmed by the ordinary simulation and renderer.
 */
async function clearCryptNaturally(page: Page, timeoutMs: number): Promise<void> {
  const journal = page.locator('.quest-journal');
  const roster = page.locator('.enemy-roster');
  const dungeon = page.locator('.dungeon-panel');
  const deadline = Date.now() + timeoutMs;
  let lastTargetAt = 0;
  let lastProgressAt = Date.now();
  let previousRoster = '';
  let resumeAfter = 0;
  let resumeAttack = false;
  let focusRegeneratingKing = false;
  let evadedWarning = '';
  let lastEvadeAt = 0;
  const game = page.locator('.game-screen');
  const recent: string[] = [];
  // Read a coherent visible HUD frame in a single browser round trip. The
  // former loop made many serial calls while the boss kept dealing damage,
  // then spent another 700 ms waiting for each skill button's click geometry.
  // Read-only DOM access is not a simulation/debug hook.
  const hud = () => game.evaluate(root => {
    const text = (selector: string) => (root.querySelector(selector) as HTMLElement | null)?.innerText ?? '';
    const ready = (selector: string) => {
      const button = root.querySelector<HTMLButtonElement>(selector);
      return !!button && !button.disabled;
    };
    const ratio = (value: string) => {
      const match = value.match(/(\d+)\s*\/\s*(\d+)/);
      return match ? [Number(match[1]), Number(match[2])] : null;
    };
    const live = Array.from(root.querySelectorAll<HTMLButtonElement>('.enemy-roster button:not([disabled])'));
    return {
      quest: text('.quest-journal'), chamber: text('.dungeon-panel'),
      warning: text('.dungeon-panel .king-warning'), phase: text('.dungeon-panel .king-phase'),
      roster: text('.enemy-roster').replaceAll('\n', ' '),
      dead: !!root.querySelector('[data-testid="death-overlay"]'),
      hp: ratio(text('.health-meter .vital-top strong')),
      faith: ratio(text('.resource-meter .vital-top strong')),
      shieldActive: !!root.querySelector('.health-meter .resource-label'),
      potion: ready('[data-testid="use-potion"]'),
      heal: ready('[data-paladin-ability="healingLight"]'),
      shield: ready('[data-paladin-ability="divineShield"]'),
      smite: ready('[data-paladin-ability="smite"]'),
      strike: ready('[data-paladin-ability="holyStrike"]'),
      targets: live.map(button => ({
        id: button.getAttribute('data-enemy-id')??'',
        distance: Number(button.getAttribute('data-enemy-distance')),
        king: button.innerText.includes('The Hollow King'),
        regenerating: button.innerText.includes('Regenerating'),
        pressed: button.getAttribute('aria-pressed') === 'true'
      }))
    };
  });
  while (Date.now() < deadline) {
    const frame = await hud();
    if (frame.quest.includes('Report to Vesna') && frame.chamber.includes('Crypt cleared')) return;
    if (frame.dead || await page.getByTestId('death-overlay').count()) {
      throw new Error('Natural crypt battle: hero died before Act I boss victory; seed='
        + await game.getAttribute('data-world-seed') + '; player='
        + await game.getAttribute('data-player-x') + ','
        + await game.getAttribute('data-player-y') + '; quest=' + frame.quest
        + '; dungeon=' + frame.chamber + '; roster=' + frame.roster
        + '; recent=' + recent.join(' | '));
    }
    if (!frame.hp || !frame.faith || frame.hp[1]! <= 0 || frame.faith[1]! <= 0) {
      throw new Error('Missing visible health or Faith meter in crypt combat');
    }
    const healthRatio = frame.hp[0]! / frame.hp[1]!;
    const shieldActive = frame.shieldActive;
    const warning = frame.warning;
    const damageWarning = warning !== '' && !warning.includes('Raise the Dead');
    const warningName = warning.split('·')[0]!.trim();
    if (!damageWarning) evadedWarning = '';
    const available = frame.faith?.[0] ?? 0;
    let action = '';
    // Ordinary player keyboard shortcuts are faster than clicking moving HUD
    // buttons under headless render load. Cooldowns, costs and damage still
    // belong to the simulation. Q may be used independently of a class action.
    if (frame.potion && healthRatio < 0.72) {
      await page.keyboard.press('q');
      action = 'potion';
    }
    if (healthRatio < 0.82 && frame.heal && (!resumeAttack || healthRatio < 0.55)) {
      await page.keyboard.press('4');
      action += ' heal';
    } else if (!shieldActive && (damageWarning || (healthRatio < 0.85 && !resumeAttack)) && frame.shield) {
      await page.keyboard.press('3');
      action += ' shield';
    } else if (!shieldActive && damageWarning && evadedWarning !== warningName
      && Date.now() - lastEvadeAt >= 2500) {
      // Respect the visible telegraph; Space is the normal dodge control.
      // Evade clears auto-attack, so don't rush back into the same warning.
      await page.keyboard.press('Space');
      evadedWarning = warningName;
      lastEvadeAt = Date.now();
      action += ' evade';
    }
    const kings = frame.targets.filter(target => target.king);
    const regenerating = kings.some(target => target.regenerating);
    if (!regenerating || (healthRatio < 0.70 && !shieldActive)) focusRegeneratingKing = false;
    else if (healthRatio >= 0.85 || shieldActive) focusRegeneratingKing = true;
    const preferKing = focusRegeneratingKing && kings.length > 0
      || !frame.targets.some(target => !target.king);
    // Choose an immutable ID from the same HUD frame as the health and
    // cooldown readings. Selection can change or die during any await; never
    // perform a second blocking attribute read on a changing selected locator.
    const candidates=frame.targets.filter(target=>target.king===preferKing&&target.id);
    const nearest=[...candidates].sort((a,b)=>a.distance-b.distance||a.id.localeCompare(b.id))[0];
    const selected=candidates.find(target=>target.pressed);
    // Finish a nearby threat before chasing a distant selected guard. A
    // modest distance margin avoids switching between equally close foes.
    const chosen=selected && (!nearest || selected.distance <= nearest.distance+80) ? selected : nearest;
    const pressed=chosen?.pressed??null;
    // Keep enough Faith for Healing Light + Divine Shield (27 + 32).
    // Smite and Holy Strike use the actual default slots 6 and 2.
    if (!action && !resumeAttack && Date.now() >= resumeAfter
      && healthRatio >= 0.85 && !damageWarning && pressed === true) {
      if (available >= 83 && frame.smite) {
        await page.keyboard.press('6');
        action = 'smite';
      } else if (available >= 71 && frame.strike) {
        await page.keyboard.press('2');
        action = 'holyStrike';
      }
    }
    if (action && action !== 'potion') {
      resumeAfter = Date.now() + 850;
      resumeAttack = true;
    }
    recent.push('HP=' + (frame.hp?.join('/') ?? '?') + ', Faith=' + (frame.faith?.join('/') ?? '?')
      + ', shield=' + shieldActive + ', warning=' + warning + ', action=' + action
      + ', regenFocus=' + focusRegeneratingKing + ', resume=' + resumeAttack
      + ', phase=' + frame.phase + ', target=' + (chosen?.id??'none')
      + ', distance=' + (chosen?.distance??'?') + ', pressed=' + pressed);
    if (recent.length > 20) recent.shift();
    if (frame.roster !== previousRoster) {
      previousRoster = frame.roster;
      lastProgressAt = Date.now();
    } else if (Date.now() - lastProgressAt >= 60_000) {
      throw new Error('Natural crypt battle stalled for 60s; seed='
        + await game.getAttribute('data-world-seed') + '; player='
        + await game.getAttribute('data-player-x') + ','
        + await game.getAttribute('data-player-y') + '; roster='
        + frame.roster + '; dungeon=' + frame.chamber + '; recent=' + recent.join(' | '));
    }
    if (chosen && Date.now() >= resumeAfter
      && !(damageWarning && !shieldActive && evadedWarning === warningName)
      && (resumeAttack || !pressed || Date.now() - lastTargetAt > 10_000)) {
      try {
        // Native Enter activation of the enabled roster button is ordinary
        // keyboard input, with the same attack handler as a pointer click.
        // Avoid spending every combat decision on pointer stability/scrolling
        // under render load (CI 46298993355: 20/20 boss-loop click timeouts).
        await roster.locator('button[data-enemy-id="'+chosen.id+'"]:not([disabled])').press('Enter', { timeout: 750 });
        lastTargetAt = Date.now();
        resumeAttack = false;
      } catch (error) {
        if (!(error instanceof errors.TimeoutError)) throw error;
      }
    }
    await page.waitForTimeout(150);
  }
  throw new Error('Natural crypt battle timed out; seed=' + await game.getAttribute('data-world-seed')
    + '; quest=' + await journal.innerText()
    + '; dungeon=' + await dungeon.innerText() + '; roster='
    + (await roster.innerText()).replaceAll('\n', ' ')
    + '; player=' + await game.getAttribute('data-player-x')
    + ',' + await game.getAttribute('data-player-y')
    + '; recent=' + recent.join(' | '));
}

/** Defeat the unique Act I miniboss through the visible HUD and ordinary
 * player auto-attack/healing. Only the actual boss kill advances the ledger;
 * merely targeting, reaching the marker or waiting cannot pass this check.
 */
async function defeatMorrowNaturally(page: Page, timeoutMs: number): Promise<void> {
  const journal = page.locator('.quest-journal');
  const morrow = page.locator('.enemy-roster button')
    .filter({ hasText: 'Morrow, Graveyard Warden' });
  const deadline = Date.now() + timeoutMs;
  let lastTargetAt = 0;
  let sawTargeting = false;
  while (Date.now() < deadline) {
    const story = await journal.innerText();
    if (story.includes('The Seal of Rot')) return;
    if (await page.getByTestId('death-overlay').count()) {
      throw new Error('Natural Act I Morrow fight: the hero died before the Seal of Rot quest');
    }
    const hpText = await page.locator('.vital-top').first().innerText();
    const hp = hpText.match(/(\d+)\s*\/\s*(\d+)/);
    if (hp && Number(hp[1]) / Number(hp[2]) < 0.73) {
      const heal = page.locator('[data-paladin-ability="healingLight"]');
      if (await heal.isEnabled()) await heal.click();
      else {
        const potion = page.getByTestId('use-potion');
        if (await potion.isEnabled()) await potion.click();
      }
    }

    const aliveBoss = page.locator('.enemy-roster button:not([disabled])')
      .filter({ hasText: 'Morrow, Graveyard Warden' });
    if (await aliveBoss.count() === 0) {
      // A dead Morrow must cause an authoritative quest transition, not be
      // counted as success merely because the target disappeared.
      await page.waitForTimeout(400);
      continue;
    }
    const targeted = await morrow.getAttribute('aria-pressed') === 'true';
    sawTargeting ||= targeted;
    if (!targeted || Date.now() - lastTargetAt > 10_000) {
      try {
        await morrow.click({ timeout: 1_500 });
        lastTargetAt = Date.now();
      } catch (error) {
        // Live targets can die or become temporarily disabled as the
        // simulation advances; never suppress unrelated click failures.
        if (!(error instanceof errors.TimeoutError)) throw error;
      }
    }
    await page.waitForTimeout(400);
  }
  throw new Error('Natural Act I Morrow fight timed out; target was selected: '
    + sawTargeting + '; journal: ' + await journal.innerText()
    + '; enemy roster: ' + (await page.locator('.enemy-roster').innerText()).replaceAll('\n', ' '));
}

/** Log actual stage latency without modifying game time, polling or assertions. */
async function timedNaturalStage(name: string, operation: () => Promise<void>): Promise<void> {
  const started = Date.now();
  let status = 'failed';
  try {
    await test.step(name, operation);
    status = 'passed';
  } finally {
    console.log('[act-i-stage] ' + JSON.stringify({
      name, status, durationMs: Date.now() - started
    }));
  }
}

test('Issue #125 — natural first Act I loop: Warden, movement, combat, loot, equip, turn-in', async ({ page }) => {
  // Continuous natural run: real first quest, corruption, boar hunt, graveyard,
  // then a fresh real Save/Load proving the unique Morrow encounter persists.
  test.setTimeout(900_000);
  // A missing HUD control must fail at the specific action, not consume
  // the entire fifteen-minute playthrough allowance.
  page.setDefaultTimeout(8_000);
  await page.goto('./');
  await page.locator('#menu-language').selectOption('en');
  await openCharacterCreation(page);
  await page.getByRole('button', { name: /Paladin/ }).click();
  await enterWorld(page);
  await openGuideFromMenu(page);

  const game = page.locator('.game-screen');
  const guide = page.getByTestId('onboarding-guide');
  await expect(game).toHaveAttribute('data-population-mode','finite');
  await expect(guide).toHaveAttribute('data-guide-step', 'warden');
  await page.getByRole('button', { name: 'Speak to the warden' }).click();
  const warden = page.getByRole('dialog', { name: 'Warden Vesna' });
  await expect(warden).toBeVisible();
  await warden.getByRole('button', { name: 'Accept quest' }).click();
  await warden.getByRole('button', { name: 'Leave' }).click();
  expect(await activeQuestCount(page)).toBe(0);

  // Real left-click walk (not a simulation command) followed by real roster combat.
  const canvas = page.locator('.phaser-container canvas');
  const startX = Number(await game.getAttribute('data-player-x'));
  const firstClick = await campMovementTarget(page, canvas);
  await expect(canvas).toHaveCSS('cursor', 'crosshair');
  await page.mouse.click(firstClick.x, firstClick.y);
  await expect.poll(async () => Math.abs(
    Number(await game.getAttribute('data-player-x')) - startX
  ), { timeout: 8_000 }).toBeGreaterThan(14);

  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.enemy-roster button:not([disabled])').first()).toBeEnabled();
  await timedNaturalStage('starter first kill', () => keepFighting(page, 1, 45_000));
  // A different living auto-attack target may still move the hero when the
  // quest counter advances. Stop the approach using normal HOLD_POSITION
  // before inspecting the range-limited list, then release for pickup travel.
  const loot = page.getByTestId('nearby-loot');
  let lootId: string | null = null;
  let lootedItemId: string | null = null;
  await page.keyboard.down('Shift');
  try {
    await expect(game).toHaveAttribute('data-hold-position', 'true');
    await expect(guide).toHaveAttribute('data-guide-step', 'loot');
    await expect(loot).toBeVisible({ timeout: 10_000 });
    const target = loot.locator('[data-loot-id]').first();
    // Read both identities atomically: distance order may change between
    // frames. Inventory must contain this exact drop, not merely any item.
    const identity = await target.evaluate(node => ({
      drop: node.getAttribute('data-loot-id'),
      item: node.getAttribute('data-loot-item-id')
    }));
    lootId = identity.drop;
    lootedItemId = identity.item;
    expect(lootId).toBeTruthy();
    expect(lootedItemId).toBeTruthy();
    await loot.locator('[data-loot-id="' + lootId + '"]').click();
  } catch (error) {
    throw new Error('Natural first loot interaction failed; seed='
      +await game.getAttribute('data-world-seed')+'; player='
      +await game.getAttribute('data-player-x')+','+await game.getAttribute('data-player-y')
      +'; drop='+lootId+'; item='+lootedItemId+'; death='
      +await page.getByTestId('death-overlay').count(), { cause: error });
  } finally {
    await page.keyboard.up('Shift');
  }
  await expect(game).toHaveAttribute('data-hold-position', 'false');
  const chosenDrop = loot.locator('[data-loot-id="' + lootId + '"]');
  await expect(chosenDrop).toHaveCount(0, { timeout: 12_000 });
  await expect(page.getByTestId('death-overlay')).toHaveCount(0);

  await page.locator('[data-quick-action="inventory"]').click();
  const inventory = page.getByRole('dialog', { name: 'Inventory & Equipment' });
  await expect(inventory).toBeVisible();
  const bag = inventory.locator('.bag-slot.occupied');
  const acquired = bag.and(inventory.locator('[data-item-id="' + lootedItemId + '"]'));
  await expect(acquired).toHaveCount(1);
  await acquired.click();
  const equip = inventory.getByRole('button', { name: 'Equip', exact: true });
  await expect(equip).toBeEnabled();
  await equip.click();

  // Regression: a real acquired item must be able to leave and re-enter its
  // equipment socket. Confirm a true unequip + native HTML5 drag, preserving
  // identity rather than accepting just a visual highlight of a valid slot.
  // Select by stable ID instead of presentation label or arbitrary item icon.
  const slotWithLoot = inventory.locator('.equipment-slot[data-item-id="' + lootedItemId + '"]');
  await expect(slotWithLoot).toHaveCount(1);
  const slotName = await slotWithLoot.getAttribute('data-equipment-slot');
  expect(slotName).toBeTruthy();
  await slotWithLoot.click();
  await inventory.getByTestId('item-inspector')
    .getByRole('button', { name: 'Unequip', exact: true }).click();
  const returnedLoot = inventory.locator('.bag-slot[data-item-id="' + lootedItemId + '"]');
  await expect(returnedLoot).toHaveCount(1);
  const gearDestination = inventory.locator('[data-equipment-slot="' + slotName + '"]');
  await expect(gearDestination).not.toHaveClass(/has-item/);
  await returnedLoot.dragTo(gearDestination);
  await expect(gearDestination).toHaveAttribute('data-item-id', lootedItemId!);
  await expect(returnedLoot).toHaveCount(0);
  await inventory.locator('.close-button').click();
  await expect(guide).toHaveAttribute('data-guide-step', 'objective');

  await timedNaturalStage('starter hunt', () => keepFighting(page, 3, 50_000));
  await expect(guide).toHaveAttribute('data-guide-step', 'return');
  await expect(page.locator('.quest-journal')).toContainText('Return to Warden Vesna');

  // UI NPC button sends the same natural auto-approach as a world click.
  await page.getByRole('button', { name: 'Speak to the warden' }).click();
  await expect(warden).toBeVisible({ timeout: 18_000 });
  await warden.getByRole('button', { name: 'Complete quest' }).click();
  await warden.getByRole('button', { name: 'Leave' }).click();
  // Turn-in immediately starts the next genuine Act I objective;
  // the journal correctly replaces the completed starter quest.
  await expect(page.locator('.quest-journal')).toContainText('Trail of Black Ash');
  await expect(guide).toHaveAttribute('data-guide-step', 'story');
  await expect(guide).toContainText('Investigate the corruption site');
  await expect(guide.getByTestId('onboarding-xp')).toContainText(/Level \d+ · XP \d+\/\d+/);

  // The optional guide opens the same discovered-only map as the HUD;
  // it does not reveal any future quest coordinate or mutate progression.
  await guide.getByRole('button', { name: 'View discovered map' }).click();
  const map = page.getByTestId('world-map-dialog');
  await expect(map).toBeVisible();
  // Optional discoveries are permitted when the hero actually passed near
  // them. Record the *discovered set*, not an invalid zero-marker assumption.
  const sessionBeforeSave=await game.getAttribute('data-world-session');
  // Disabled controls also include living enemies while a modal pauses the game.
  // Compare authoritative life flags and identity, independent of pause state.
  const ordinaryBeforeSave=await page.locator('.enemy-roster button[data-enemy-id^="population-"]').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('data-enemy-id')).sort());
  const deadBeforeSave=await page.locator('.enemy-roster button[data-enemy-id^="population-"][data-enemy-alive="false"]').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('data-enemy-id')).sort());
  expect(deadBeforeSave.length).toBeGreaterThanOrEqual(3);
  const optionalBeforeSave = await map.locator('[data-marker-kind="optionalPoi"]')
    .evaluateAll(nodes => nodes.map(node => node.getAttribute('data-map-marker')).sort());
  await map.getByTestId('map-close').click();
  await expect(guide).toHaveAttribute('data-guide-step', 'story');

  // The *current* objective is localized live, not a stale Warden message.
  await page.locator('#game-language').selectOption('cs');
  await expect(guide).toContainText('Prozkoumej ohnisko korupce');
  await expect(guide.getByRole('button', { name: 'Zobrazit objevenou mapu' })).toBeVisible();
  await page.locator('#game-language').selectOption('en');

  // Regression guard: a genuine first-quest turn-in must survive a character
  // save without changing XP, gold or the active story objective. No test-only
  // bridge commands or fabricated character/quest state are involved.
  // The actual item equipped from ground loot must retain its identity and
  // slot after reload, not merely survive as a duplicated bag item.
  await page.locator('[data-quick-action="inventory"]').click();
  const gearBeforeSave = await inventory.locator('.equipment-slot.has-item')
    .evaluateAll(nodes => nodes.map(node => ({
      slot: node.getAttribute('data-equipment-slot'),
      label: node.getAttribute('aria-label')
    })));
  expect(gearBeforeSave.length).toBeGreaterThan(0);
  await inventory.locator('.close-button').click();

  const progressBeforeSave = await guide.getByTestId('onboarding-xp').innerText();
  const hudBeforeSave = await page.locator('.hud-details span').allTextContents();
  const journalProgress = page.locator('.quest-journal strong, .quest-journal .quest-progress');
  const objectiveBeforeSave = await journalProgress.allTextContents();
  expect(await game.getAttribute('data-zone')).toBe('wilderness');
  // Optional POIs legitimately discovered during combat are visible in the
  // minimap; map IDs before/after reload are compared below.

  await saveFromMenu(page);
  await expect(page.locator('.toast[role="status"]')).toContainText('Hero saved');
  await returnToMenu(page);
  await continueGame(page);
  await openGuideFromMenu(page);
  await expect(game).toHaveAttribute('data-world-session',sessionBeforeSave!);
  const deadAfterResume=await page.locator('.enemy-roster button[data-enemy-id^="population-"][data-enemy-alive="false"]').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('data-enemy-id')).sort());
  expect(deadAfterResume).toEqual(deadBeforeSave);
  const ordinaryAfterResume=await page.locator('.enemy-roster button[data-enemy-id^="population-"]').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('data-enemy-id')).sort());
  expect(ordinaryAfterResume).toEqual(ordinaryBeforeSave);
  await expect(guide.getByTestId('onboarding-xp')).toHaveText(progressBeforeSave);
  await expect(page.locator('.hud-details span')).toHaveText(hudBeforeSave);
  await expect(journalProgress).toHaveText(objectiveBeforeSave);
  await page.locator('[data-quick-action="inventory"]').click();
  const gearAfterSave = await inventory.locator('.equipment-slot.has-item')
    .evaluateAll(nodes => nodes.map(node => ({
      slot: node.getAttribute('data-equipment-slot'),
      label: node.getAttribute('aria-label')
    })));
  expect(gearAfterSave).toEqual(gearBeforeSave);
  await inventory.locator('.close-button').click();
  await expect(game).toHaveAttribute('data-zone', 'wilderness');

  // Resumed live map must still reveal only discovered locations. The active
  // story hint cannot accidentally turn future quest markers into spoilers.
  await guide.getByRole('button', { name: 'View discovered map' }).click();
  await expect(map).toBeVisible();
  await expect(map.locator('[data-fog="unexplored"]').first()).toBeVisible();
  const optionalAfterLoad = await map.locator('[data-marker-kind="optionalPoi"]')
    .evaluateAll(nodes => nodes.map(node => node.getAttribute('data-map-marker')).sort());
  expect(optionalAfterLoad).toEqual(optionalBeforeSave);
  await map.getByTestId('map-close').click();
  // Turn-in immediately starts the next genuine Act I objective;
  // the journal correctly replaces the completed starter quest.
  await expect(page.locator('.quest-journal')).toContainText('Trail of Black Ash');
  await expect(guide).toHaveAttribute('data-guide-step', 'story');
  await expect(guide).toContainText('Investigate the corruption site');
  await expect(guide.getByTestId('onboarding-xp')).toContainText(/Level \d+ · XP \d+\/\d+/);
  // Continue using actual player movement after loading the genuine quest save.
  // The corruption-site discovery must grant its reward exactly once and
  // automatically activate the next story quest, not a second Vesna turn-in.
  await timedNaturalStage('corruption exploration', () => walkToCorruptionSite(page, 110_000));
  await expect(page.locator('.quest-journal')).toContainText('The Blighted Pack');
  await expect(page.locator('.quest-journal')).toContainText('Defeat three corrupted boars');
  await expect(game).toHaveAttribute('data-zone', 'wilderness');
  // The journey may legitimately discover optional POIs on the travelled
  // path; only the unexplored region's secrets must remain hidden.

  // Only the three canonical hunt beasts can advance this objective. They
  // already exist in the world; no wave timer or unrelated kill is required.
  await expect(page.locator('.quest-journal')).toContainText(/[0-2]\/3/);
  await timedNaturalStage('boar hunt', () => keepFighting(page, 3, 105_000, 'The Forgotten Graves'));
  await expect(page.locator('.quest-journal')).toContainText('Forgotten Graves');
  await expect(page.locator('.quest-journal')).toContainText('graveyard');
  await expect(page.locator('.quest-journal')).not.toContainText('The Blighted Pack');
  await expect(game).toHaveAttribute('data-zone', 'wilderness');

  // A completed story-hunt reward must be committed with the new quest.
  // Reload via the ordinary Save/Load controls, not a restored fixture,
  // and ensure the unlocked objective, stats and looted gear ID persist.
  await openSystemMenu(page);
  const afterHuntHud = await page.locator('.hud-details span').allTextContents();
  const afterHuntProgress = await page.locator('.experience-track').getAttribute('aria-valuetext');
  expect(afterHuntProgress).toMatch(/Level \d+ · XP \d+\/\d+/);
  const afterHuntObjective = await journalProgress.allTextContents();
  await savePausedAndReload(page);
  await continueGame(page);
  await openGuideFromMenu(page);
  await expect(page.locator('.quest-journal')).toContainText('Forgotten Graves');
  await expect(page.locator('.quest-journal')).not.toContainText('The Blighted Pack');
  await expect(journalProgress).toHaveText(afterHuntObjective);
  await expect(page.locator('.hud-details span')).toHaveText(afterHuntHud);
  await expect(guide.getByTestId('onboarding-xp')).toHaveText(afterHuntProgress!);
  await page.locator('[data-quick-action="inventory"]').click();
  await expect(inventory.locator('.equipment-slot[data-item-id="' + lootedItemId + '"]'))
    .toHaveCount(1);
  await inventory.locator('.close-button').click();
  await expect(game).toHaveAttribute('data-zone', 'wilderness');

  // The next story objective is a location discovery, not an enemy kill:
  // Morrow must not already exist before the real graveyard is found.
  const morrow = page.locator('.enemy-roster button')
    .filter({ hasText: 'Morrow, Graveyard Warden' });
  await expect(morrow).toHaveCount(0);
  await expect(page.locator('.quest-journal')).toContainText('Discover the abandoned graveyard');
  await timedNaturalStage('graveyard exploration', () => walkToAbandonedGraveyard(page, 130_000));
  await expect(page.locator('.quest-journal')).toContainText('Morrow, Gravebound');
  await expect(page.locator('.quest-journal')).toContainText('Defeat Morrow at the graveyard');
  await expect(page.locator('.quest-journal')).not.toContainText('The Forgotten Graves');
  await expect(morrow).toHaveCount(1, { timeout: 15_000 });
  await expect(morrow).toHaveAttribute('data-threat', 'boss');
  await expect(morrow).toBeEnabled();

  // Recreate the transient world from the character-only save. The real
  // previously discovered story location must remain completed, the next
  // boss quest active, and the unique actor must respawn exactly once.
  await openSystemMenu(page);
  const afterGravesHud = await page.locator('.hud-details span').allTextContents();
  const afterGravesProgress = await page.locator('.experience-track').getAttribute('aria-valuetext');
  expect(afterGravesProgress).toMatch(/Level \d+ · XP \d+\/\d+/);
  const afterGravesObjective = await journalProgress.allTextContents();
  await savePausedAndReload(page);
  await continueGame(page);
  await openGuideFromMenu(page);
  await expect(game).toHaveAttribute('data-zone', 'wilderness');
  await expect(page.locator('.quest-journal')).toContainText('Morrow, Gravebound');
  await expect(page.locator('.quest-journal')).not.toContainText('The Forgotten Graves');
  await expect(journalProgress).toHaveText(afterGravesObjective);
  await expect(page.locator('.hud-details span')).toHaveText(afterGravesHud);
  await expect(guide.getByTestId('onboarding-xp')).toHaveText(afterGravesProgress!);
  await expect(morrow).toHaveCount(1, { timeout: 15_000 });
  await expect(morrow).toHaveAttribute('data-threat', 'boss');
  await page.locator('[data-quick-action="inventory"]').click();
  await expect(inventory.locator('.equipment-slot[data-item-id="' + lootedItemId + '"]'))
    .toHaveCount(1);
  await inventory.locator('.close-button').click();

  // A genuine boss kill, not the earlier discovery or a mere target click,
  // must unlock the next authoritative story beat. Morrow has a real
  // two-phase miniboss plan and cannot be marked slain from UI test state.
  await expect(page.locator('.quest-journal'))
    .toContainText('Defeat Morrow at the graveyard');
  await expect(morrow).toBeEnabled();
  await timedNaturalStage('Morrow battle', () => defeatMorrowNaturally(page, 150_000));
  await expect(page.locator('.quest-journal')).toContainText('The Seal of Rot');
  await expect(page.locator('.quest-journal'))
    .toContainText('Recover evidence leading to the crypt');
  await expect(page.locator('.quest-journal')).not.toContainText('Morrow, Gravebound');
  await expect(morrow).not.toBeEnabled();

  // Reload the genuine character after the unique miniboss reward. A
  // completed boss may never respawn or award its one-time reward again.
  await openSystemMenu(page);
  const afterMorrowHud = await page.locator('.hud-details span').allTextContents();
  const afterMorrowXp = await page.locator('.experience-track').getAttribute('aria-valuetext');
  expect(afterMorrowXp).toMatch(/Level \d+ · XP \d+\/\d+/);
  const afterMorrowJournal = await journalProgress.allTextContents();
  await savePausedAndReload(page);
  await continueGame(page);
  await openGuideFromMenu(page);
  await expect(game).toHaveAttribute('data-zone', 'wilderness');
  await expect(page.locator('.quest-journal')).toContainText('The Seal of Rot');
  await expect(page.locator('.quest-journal')).not.toContainText('Morrow, Gravebound');
  await expect(journalProgress).toHaveText(afterMorrowJournal);
  await expect(page.locator('.hud-details span')).toHaveText(afterMorrowHud);
  await expect(guide.getByTestId('onboarding-xp')).toHaveText(afterMorrowXp!);
  await expect(morrow).toHaveCount(0);
  await page.locator('[data-quick-action="inventory"]').click();
  await expect(inventory.locator('.equipment-slot[data-item-id="' + lootedItemId + '"]'))
    .toHaveCount(1);
  await inventory.locator('.close-button').click();

  // Evidence is an explicit player interaction: walking through the site is
  // insufficient to complete Seal of Rot. No hidden feature coordinate is
  // looked up; the quest panel exposes its action only within reach.
  await expect(page.locator('.quest-journal'))
    .toContainText('Recover evidence leading to the crypt');
  // Complete the actual inspection inside the search deadline, while
  // standing in range, rather than returning on transient button visibility.
  await timedNaturalStage('story evidence', () => walkToStoryEvidence(page, 135_000));
  const evidence = page.getByTestId('story-inspect-evidence');
  await expect(page.locator('.quest-journal')).toContainText('Descent into the Crypt');
  await expect(page.locator('.quest-journal')).toContainText('Enter the crypt');
  await expect(page.locator('.quest-journal')).not.toContainText('The Seal of Rot');

  // A fifth real Save/Load proves the evidence action is one-shot, the new
  // quest is authoritative, and the earlier looted equipment keeps its ID.
  await openSystemMenu(page);
  const afterEvidenceHud = await page.locator('.hud-details span').allTextContents();
  const afterEvidenceXp = await page.locator('.experience-track').getAttribute('aria-valuetext');
  expect(afterEvidenceXp).toMatch(/Level \d+ · XP \d+\/\d+/);
  const afterEvidenceJournal = await journalProgress.allTextContents();
  await savePausedAndReload(page);
  await continueGame(page);
  await openGuideFromMenu(page);
  await expect(game).toHaveAttribute('data-zone', 'wilderness');
  await expect(page.locator('.quest-journal')).toContainText('Descent into the Crypt');
  await expect(page.locator('.quest-journal')).not.toContainText('The Seal of Rot');
  await expect(journalProgress).toHaveText(afterEvidenceJournal);
  await expect(page.locator('.hud-details span')).toHaveText(afterEvidenceHud);
  await expect(guide.getByTestId('onboarding-xp')).toHaveText(afterEvidenceXp!);
  await expect(evidence).toHaveCount(0);
  await page.locator('[data-quick-action="inventory"]').click();
  await expect(inventory.locator('.equipment-slot[data-item-id="' + lootedItemId + '"]'))
    .toHaveCount(1);
  await inventory.locator('.close-button').click();

  await expect(page.locator('[data-minimap="active"] [data-map-mode="minimap"]')).toHaveAttribute('data-navigation-stage','enter');
  // Enter through the visible in-game dungeon button; the simulation owns
  // the approach/path and zone transition. Never teleport or mutate quests.
  await page.getByRole('button', { name: 'Enter the crypt' }).click();
  await expect(game).toHaveAttribute('data-zone', 'crypt', { timeout: 55_000 });
  await expect(page.locator('.quest-journal')).toContainText('The Crypt Lord Falls');
  await expect(page.locator('.quest-journal')).toContainText('Defeat the Crypt Lord');
  await expect(page.locator('.quest-journal')).not.toContainText('Descent into the Crypt');

  const dungeonMini=page.locator('[data-minimap="active"] [data-map-mode="minimap"]');
  await expect(dungeonMini).toHaveAttribute('data-map-area','crypt');
  await expect(dungeonMini).toHaveAttribute('data-navigation-stage','objective');
  await page.keyboard.press('m');
  const dungeonMap=page.getByTestId('world-map-dialog');
  await expect(dungeonMap.locator('[data-map-area="crypt"]')).toBeVisible();
  await expect(dungeonMap.locator('[data-map-marker="town.camp"]')).toHaveCount(0);
  await expect(dungeonMap.locator('[data-fog="unexplored"]').first()).toBeVisible();
  await dungeonMap.getByTestId('map-close').click();

  await expect(page.locator('.enemy-roster button[data-enemy-id]:not([disabled])')).toHaveCount(6);
  // The genuine crypt guards and the three-phase Hollow King battle
  // must finish before the authoritative quest allows the final report.
  await timedNaturalStage('crypt boss battle', () => clearCryptNaturally(page, 240_000));
  await expect(page.locator('.quest-journal')).toContainText('Report to Vesna');
  await expect(page.locator('.quest-journal')).toContainText('Speak to Vesna in town');
  await expect(page.locator('.dungeon-panel')).toContainText('Crypt cleared');

  await expect(dungeonMini).toHaveAttribute('data-navigation-stage','exit');
  // Normal UI portal auto-approach; no debug teleport or forced zone edit.
  await page.getByRole('button', { name: 'Return to camp' }).click();
  try {
    await expect(game).toHaveAttribute('data-zone', 'wilderness', { timeout: 80_000 });
  } catch {
    throw new Error('Real crypt portal auto-approach failed at ('
      + await game.getAttribute('data-player-x') + ','
      + await game.getAttribute('data-player-y') + '), zone='
      + await game.getAttribute('data-zone') + ', dungeon='
      + (await page.locator('.dungeon-panel').innerText()).replaceAll('\n', ' '));
  }
  await expect(page.locator('.quest-journal')).toContainText('Report to Vesna');
  await expect(page.locator('[data-minimap="active"] [data-map-mode="minimap"]')).toHaveAttribute('data-map-area','wilderness');
  await expect(page.locator('[data-minimap="active"] [data-map-mode="minimap"]')).toHaveAttribute('data-navigation-stage','objective');
  await page.getByRole('button', { name: 'Speak to the warden' }).click();
  const finalWarden = page.getByRole('dialog', { name: 'Warden Vesna' });
  await expect(finalWarden).toBeVisible({ timeout: 25_000 });
  // The actual ready quest is shown directly, not the completed starter quest.
  await expect(finalWarden).toContainText('Report to Vesna');
  await expect(finalWarden).not.toContainText('Ashes at the Gate');
  await expect(finalWarden.getByTestId('npc-quest-reward')).toContainText('300 XP');
  const report = finalWarden.getByRole('button', { name: 'Deliver the report' });
  await expect(report).toBeEnabled();
  await report.click();
  await expect(finalWarden.getByTestId('npc-quest-reward')).toHaveCount(0);
  await expect(finalWarden.getByRole('button')).toHaveCount(1);
  await finalWarden.getByRole('button', { name: 'Leave' }).click();
  await expect(page.locator('.quest-journal')).toContainText('Act I complete');
  await expect(page.locator('.quest-journal')).not.toContainText('Report to Vesna');

  // Save & reload through actual UI: completion cannot duplicate rewards,
  // lose item identity, or restart the finished story.
  await openSystemMenu(page);
  const completedHud = await page.locator('.hud-details span').allTextContents();
  const completedXp = await page.locator('.experience-track').getAttribute('aria-valuetext');
  expect(completedXp).toMatch(/Level \d+ · XP \d+\/\d+/);
  await savePausedAndReload(page);
  await continueGame(page);
  await openGuideFromMenu(page);
  await expect(game).toHaveAttribute('data-zone', 'wilderness');
  await expect(game).toHaveAttribute('data-population-mode','finite');
  await expect(page.locator('.quest-journal')).toContainText('Act I complete');
  await expect(page.locator('.quest-journal')).not.toContainText('Report to Vesna');
  await expect(page.locator('.hud-details span')).toHaveText(completedHud);
  await expect(guide.getByTestId('onboarding-xp')).toHaveText(completedXp!);
  await page.locator('[data-quick-action="inventory"]').click();
  await expect(inventory.locator('.equipment-slot[data-item-id="' + lootedItemId + '"]'))
    .toHaveCount(1);
  await inventory.locator('.close-button').click();

});

test.describe('touch input', () => {
  test.use({ hasTouch: true });
  test('Issue #125 — touch loot affordance is reachable without canvas pinpoint', async ({ page }) => {
  test.setTimeout(85_000);
  await page.setViewportSize({ width: 390, height: 740 });
  await page.goto('./');
  await page.locator('#menu-language').selectOption('cs');
  await openCharacterCreation(page);
  await page.getByRole('button', { name: /Paladin/ }).click();
  await enterWorld(page);
  await expect(page.locator('canvas[data-renderer="isometric-preview"]')).toBeVisible();
  await page.getByRole('button', { name: 'Promluvit se strážkyní' }).click();
  const dialog = page.getByRole('dialog', { name: 'Strážkyně Vesna' });
  await dialog.getByRole('button', { name: 'Přijmout úkol' }).click();
  await dialog.getByRole('button', { name: 'Odejít' }).click();
  const target = await nearestRosterTarget(page.locator('.enemy-roster button[data-enemy-id^="population-"]:not([disabled]):not(.eliteTarget)'));
  await target.tap();
  await expect.poll(() => activeQuestCount(page), { timeout: 55_000 })
    .toBeGreaterThan(0);
  const loot = page.getByTestId('nearby-loot');
  const lootId = await loot.locator('[data-loot-id]').first().getAttribute('data-loot-id');
  expect(lootId).not.toBeNull();
  // Pin identity before any asynchronous viewport or geometry checks.
  const button = loot.locator('[data-loot-id="' + lootId + '"]');
  await expect(button).toBeInViewport({ ratio: 0.85 });
  const bounds = await button.boundingBox();
  expect(bounds).not.toBeNull();
  expect(bounds!.height).toBeGreaterThanOrEqual(43);
  await button.tap();
  await expect(button).toHaveCount(0, { timeout: 12_000 });
  await page.locator('[data-quick-action="inventory"]').tap();
  await expect(page.getByRole('dialog', { name: 'Inventář a výbava' })).toBeVisible();
});

});
