# P2a Frame Snapshot Budget Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:executing-plans.

**Goal:** one snapshot per normal frame/input, preserve behavior.
**Architecture:** explicit GameSnapshot parameter through captured, pick, hover and lootLabelAt; state lifetime limited to synchronous action. UI capture bypasses target allocation.
**Tech stack:** TypeScript, Phaser 4.2.1, Vitest, Playwright.
**Spec:** docs/superpowers/specs/2026-12-14-frame-snapshot-budget-design.md

## Constraints
No gameplay, save, quality, resolution, input timing, or dependency changes. Base f98e7478. Single feature PR. No stale state reuse. Zoom and actual event state reads preserved.

## Task 1 — RED
- [x] Extend existing scene test boundary with snapshot spy and pause/DOM state, current aim. 20 ordinary frames must read20 snapshots, standalone pick1, hover1, held/focus frame1. UI capture cannot collect world targets. Verify four specific RED failures.
## Task 2 — GREEN
- [x] `captured(state:Pick<GameSnapshot,'paused'>)`; `pick(pointer,state=this.bridge.presentationSnapshot())`, conditional targets when UI captured. `hover(pointer,state=this.bridge.presentationSnapshot())`; `lootLabelAt(pointer,state:GameSnapshot)`. Click takes one fresh snapshot, reuses it before command dispatch. Existing story evidence check uses that state. updateWorldLabels uses supplied state; update passes state to hover. No persistent cache. Preserve combat dispatcher.
- [ ] Run focused scene contract, typecheck/full quality. Remove temporary RED harness after observed GREEN.
## Task 3 — measured acceptance
- [ ] Pinned reference and candidate same seed browser benchmark, both zooms desktop and touch. Identical source-only diagnostic probe counts presentationSnapshot calls, cumulative elapsed; no changed behavior. Record timings as software observations, not physical hardware FPS. Full exact-head quality, campaign, mobile, observation gates.
- [ ] Record results and integrate only if verified.

## Review focus
Fresh standalone pointer after pause/overlay toggles, visible drop filter, held movement and stationary mouse refresh; zone and zoom transitions; no stale input across commands. Existing lifecycle/picking and full browser suites retained. Actual impact snapshots intentionally deferred to P2b.

## Ledger
Ruling: prioritize precise state lifetime and count reduction rather than change public GameSnapshot or simulation ownership; future narrow render projection only after evidence. P1 deployed49229991671 SUCCESS. Author review only.

- Verified RED [49230342221](https://github.com/Nereziel/dark_fantasy_2d_arpg/actions/runs/49230342221): 28 existing tests passed, all four specific failures reproduced:20 normal frames→40 reads; standalone pick2; hover4; held/focus frame13. Implemented explicit per-action state passing and skip target allocation under UI. No persistent memoization or changed gameplay. Await focused GREEN.

- Pre-integration self-review found a boundary risk: Phaser pointermove emits (pointer, currentlyOver[]) to the registered callback. Adding optional state directly to hover could consume this payload as GameSnapshot. Added actual registered handler regression including pause change; isolate event handler signature from frame-internal helper. No gameplay or API change.

- Initial focused GREEN [49230458798](https://github.com/Nereziel/dark_fantasy_2d_arpg/actions/runs/49230458798) 32/32. Additional event-boundary RED [49230542756](https://github.com/Nereziel/dark_fantasy_2d_arpg/actions/runs/49230542756) 32 controls pass, one expected failure (actual pointermove callback receives array, not GameSnapshot). Implemented separate hover(pointer) event entry and hoverWithState(pointer,state) internal helper; both continue to use fresh state at action boundary. Await final focused check.

- Final focused GREEN [49230633305](https://github.com/Nereziel/dark_fantasy_2d_arpg/actions/runs/49230633305): 33/33; all five expected regressions resolved, including actual Phaser pointermove payload. Self-review addressed event boundary. Diagnostic-only same-source probes on branch db17be88, [49230747204](https://github.com/Nereziel/dark_fantasy_2d_arpg/actions/runs/49230747204), measure snapshot reads and elapsed per update on pinned reference/candidate, both zooms and desktop/mobile. Removed temporary RED harness; strict exact-head quality still required. No cross-command cache or simulation/API changes. No independent reviewer available. P1 deployed successfully. P2a actual integration and paired measurements pending.
