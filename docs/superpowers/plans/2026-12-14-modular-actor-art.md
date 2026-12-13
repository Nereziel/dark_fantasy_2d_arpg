# Modular Actor Rigs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace V5 enemy block silhouettes with native articulated modular rigs, including stable melee bandit weapon variation.

**Architecture:** Pure recipe/variant selection, native integer scanline painter and projected joint-based anatomy, baked by renderPixelAtlas. IsometricScene uses recipe keys with existing residency and unchanged origins.

**Tech Stack:** TypeScript, Phaser 4, Vitest, Chromium, GitHub Actions.

**Spec:** docs/superpowers/specs/2026-12-14-modular-actor-art-design.md

## Global Constraints
- Original MIT art, no dependencies or gameplay/save/loot/RNG changes.
- 96x112 physical / 48x56 logical cells, 40 named frames, five native views, existing pivot, depth and cache.
- 3 fighter variants, all shield-compatible, deterministic; non-fighters variant 0.
- Keep existing 1x, hero, NPC and prop contracts. Exact-head test and visual review gates.

## Review Focus
- Archer with living skin accidentally painted as skeleton: assert no bone-face palette.
- Spider legs frozen on equal-bob frames: compare actual run frames 0 and 2.
- Enemy with strange/empty ID or invalid variant: normalize to canonical finite variants; no per-ID texture keys.
- Clipped weapon/body during extreme pose/death: bounds test on all native cells and directions, planted idle.
- Death/zone change/cache key drift: scene tests and same variant selection from stable enemy ID.

### Task 1: RED contract and bounded recipe selection
**Files:** web/tests/unit/ModularActorRig.test.ts; .github/workflows/wg8-modular-rig-contract.yml; web/src/game/phaser/actorRigRecipes.ts
**Interfaces:** `enemyRigVariant(actor:PixelActor,id:string):RigVariant`, `canonicalRigVariant(actor:PixelActor,variant:number):RigVariant` (0|1|2); `enemyRigRecipe(actor:PixelActor,variant?:number):EnemyRigRecipe|undefined`.
- [x] Write existing-renderer behavioral tests for 3 variants, living archer, non-block wolf contour, spider gait. Run on exact V5 source: four expected failures, no crash, controls pass.
- [x] Implement finite recipe selector and immutable recipe data, stable unsigned hash, fighter shield in all 3, non-fighter normalization. Add direct contract tests.
- [x] Run focused Vitest; record output, no false GREEN.

### Task 2: Organic pixel painter and rigs
**Files:** web/src/game/phaser/rigPixelPainter.ts; organicActorRig.ts; pixelSpriteAtlas.ts; ModularActorRig.test.ts.
**Interfaces:** `paintOrganicActor(ctx,recipe,look,animation,frame,view):void` draws within native cell; `renderPixelAtlas(actor,view,hands?,armor?,scale?,variant?:number)`. Painter `poly(color,points)`, `ellipse(color,cx,cy,rx,ry)`, `limb(color,a,b,radiusA,radiusB)`, `rect(color,x,y,w,h)` accept logical coords, emit clipped integer native pixels. Pose projection uses lateral/forward/height with five views.
- [x] Use test-first contract from Task 1. Add complete native-cell/direction/variant and weapon palette tests. Verify actual RED.
- [x] Implement anatomy and attachment rendering; hero/1x paths remain unchanged.
- [x] Run focused tests plus existing NativePixelArt, HeroHandArt, HeroArmorArt and Issue210PixelAtlasIsolation. Expected all pass.

### Task 3: Live atlas residency
**Files:** pixelSpriteAtlas.ts, IsometricScene.ts, Issue208IsometricAreaContext.test.ts.
**Interfaces:** `directionalPixelAtlasKey(actor,view,variant?:number)`; default 0 legacy key, nonzero bounded recipe suffix; scene resolves enemy variant from stable ENEMY/id for living/death.
- [x] Test distinct canonical variant keys, non-fighter legacy keys, no per-instance cache growth; test actual scene reuse, .5 scale, same origin/depth and disposal.
- [x] Verify RED, implement variant routing and reuse existing LRU.
- [ ] Run focused and full checks (npm run check, npm test, npm run build).

### Task 4: Visual and integration acceptance
- [ ] Run exact-head quality, WG8 campaign/startup, browser observations, mobile gates.
- [ ] Branch-only actual Canvas2D before/after gallery, all 16 enemies, fighter variants and poses/directions; source and live screenshots. Inspect actual files, not mockups. Performance/physical acceptance separate.
- [ ] Review entire branch; resolve important findings with RED/GREEN; merge only coordinator after all gates. V6b/c/d remain open.

## Execution ledger
- Baseline 878b2dd9, deployed. V5 exact-head 2000 tests passed; paired software scheduling benchmark completed with slower movement intervals at native resolution. No local repository/network; isolated remote branch and CI. No subagent tool. User has explicitly delegated design and execution, no extra approval loop. Continue only after observed RED.

- RED run [49176768743](https://github.com/Nereziel/dark_fantasy_2d_arpg/actions/runs/49176768743): four expected failures, two controls passed. Extended RED run [49176896105](https://github.com/Nereziel/dark_fantasy_2d_arpg/actions/runs/49176896105): exactly six expected failures (including cache keys and live sprite variant), 27 controls passed. Implemented authored anatomy/recipe/polygon painter and live atlas integration; GREEN and visual evidence not yet observed. Ruling: preserve shieldBash visually on every melee fighter; bow attachment rotates around its real handle. No fresh subagent review available; separate review before integration.

- GREEN run [49177164138](https://github.com/Nereziel/dark_fantasy_2d_arpg/actions/runs/49177164138): 35/35 focused tests passed, all six verified RED assertions resolved. Gallery typecheck [49177262612](https://github.com/Nereziel/dark_fantasy_2d_arpg/actions/runs/49177262612) identified six TypeScript-only errors: tuple-union spread and evolving any leg arrays. Fixed by explicit coordinates and leg types; also exercised movement and zone transition in the existing residency test. Awaiting fresh checks. Ruling: no rendering changes to remedy compile diagnostics.

- Typed candidate `442d3110`: exact branch contract [49177370823](https://github.com/Nereziel/dark_fantasy_2d_arpg/actions/runs/49177370823) GREEN 35/35. Diagnostic branch exact `19852855` (same candidate runtime/tests, three additional gallery files) [49177391410](https://github.com/Nereziel/dark_fantasy_2d_arpg/actions/runs/49177391410): typecheck, focused compatibility suite, production build all SUCCESS; actual PNG generation in progress. Removed temporary RED-or-GREEN workflow before integration PR (historical runs retained); full quality remains strict. Ruling: no workflow accepting RED as success in the release tree. Full suite, final actual art review and integration pending.

## V6a2 task 5 — integrated posture and gait polish
**Files:** ModularActorRig.test.ts, new RigKinematics.test.ts, new rigKinematics.ts, organicActorRig.ts; these spec/plan files; isolated diagnostics only.
- [x] RED: real scan-converter input trace detects upright sword, collapsed forearm, missing bow string contact, billboard shield, identical mid-stride phases (3 families), generic death silhouette. Preserve old contracts; fail for specific geometry reasons.
- [x] GREEN: local-space 2-bone solver `solveTwoBone(root,target,bend,upper,lower)` with bounded reach; use local (lateral,forward,height) coordinates and consistent projected attachment plane. Test lengths, clamp, finite outputs and projection. Distinct weapon target/angle profiles; bow support exact transformed string anchor, shield projected face. Grounded feet use independent bob and alternating swing; family-specific corpse art.
- [ ] Verify actual raster and direct kinematics tests, typecheck/full unit and production build. Regenerate pinned before/after gallery, actual UI and exact-head quality. No new behavior changes to simulation. Keep RED-only workflow out of release tree.
- [ ] Separate branch-only same-root natural Act I reproduction on exact V5/V6a; report actual results, do not relax tests. Final independent reviewer unavailable, author review and limitations recorded.
Ruling: continue existing #406 with user-authorized refinement before V6b, rather than merging the earlier incomplete rig or opening a parallel feature. Cost if wrong: additional CI churn; benefit: one stable integration boundary.

- V6a2 RED [49178351184](https://github.com/Nereziel/dark_fantasy_2d_arpg/actions/runs/49178351184): 9 existing controls pass, all 8 expected regressions reproduced; sword drift1.2 logical px, forearm min0.835, bow support gap1.489, profile shield width14 vs front14, all three opposite swing frames identical, same final wolf/spider alpha. Direct local-space solver contract authored before production solver. Same-seed natural repro49178374239 running.

- V6a2 candidate82f25305, focused run49178563613 GREEN20/20 (8 prior RED now pass +3 direct kinematics). Self-review found defensive SHIELD posture falls through to generic SWORD attack profile; add targeted RED for independent shield arm before correcting. No new gameplay change.

- Independent defensive arm RED [49178655301](https://github.com/Nereziel/dark_fantasy_2d_arpg/actions/runs/49178655301): 20 pass, exactly one expected failure, shield top-to-bottom horizontal tilt8.51px while sword strikes. Corrected shield to use guard during strikes, dedicated raised stance only during block. No unrelated code changed; fresh GREEN pending.

- Candidate `acb3e4a6`: focused strict GREEN [49178710044](https://github.com/Nereziel/dark_fantasy_2d_arpg/actions/runs/49178710044), 21/21, including independent shield RED→GREEN. Reference V6a exact4f144cc8 vs refined gallery candidate acb3e4a6 source/tests: [49178747161](https://github.com/Nereziel/dark_fantasy_2d_arpg/actions/runs/49178747161), diagnostic branch5d8867d8. Typecheck succeeded so far, visual review pending. Removed temporary RED-or-GREEN workflow again after observing GREEN. Exact release gates re-run for final branch head; no merge while natural Act I and broader quality are unresolved. Ruling: retain V6b hero/NPC art unchanged until the revised humanoid poses have actual visual acceptance. No independent review subagent available; author review is not independent.

- Visual review of actual gallery49178747161 (artifact16703071841, 7 PNG, 164 focused compatibility tests, zero TS errors; actual live wolf kill): improved diagonal guard, separated shield, bent limbs, alternate gait and recognizable death. Important remaining findings: archer's fixed guard pose keeps aim near waist; corpse uses generic steel line for all melee variants. User requested overall refinement; same permitted organicActorRig/test files. Add actual geometry RED for extended raised bow hand, forward arrow and distinct corpse variants. Keep true string contact during draw, relax string on release while support hand stays near jaw. Review after fix. Source bake median V6a268ms→V6a2 330.5ms per16 atlases; no physical FPS claim.

- Visual review RED49179032903: 21 controls pass, 3 expected failures (leading bow hand advances only .28px while aiming, arrow side projection 6.66px, all three corpse weapons identical). Implemented turning shoulder girdle and raised extended bow arm, same actual string anchor while drawing, release hand retained near jaw, directionally projected arrow, exact held part laid on ground with wrist. No new attack mechanics; verify fresh contract and actual gallery.

- Candidate `d102e747`: fresh focused GREEN [49179139310](https://github.com/Nereziel/dark_fantasy_2d_arpg/actions/runs/49179139310), 24/24 (12 verified posture/gait/weapon regressions, 3 local kinematics, 9 pre-existing contracts). Final gallery branch efe45726 pinned original V6a and final refined production source. Same-seed natural reproduction49178374239 completed: BOTH V5 and V6a reach story evidence after six successful stages, BOTH fail there (V5 no exposed world canvas at 930,1050; V6a click timeout); original V6a random-seed failure was death. Not equivalent failures: evidence of existing test/route fragility, no causal finding or permission to waive gate. No production sim changes or test weakening. Author review only, no subagent. Final release tree removes temporary RED harness; exact final head quality/WG8 gates and final image review outstanding. V6b hero/NPC deferred; no merge/deployment until gate.
