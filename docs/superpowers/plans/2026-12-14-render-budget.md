# P1 renderer budget execution

**Goal**: identical appearance, fewer CPU/API operations. **Base** 422c7e9e. **Branch** perf/native-renderer-budget.

## Task 1 — RED
- [x] Add RigRasterBudget.test.ts (real production renderer, opaque rect sink vs bulk ImageData sink; assert one upload and no direct rect commands, byte equality of all native views/variants).
- [x] Extend scene GPU mock to preserve actual frame/flip state, update stationary NPC contract to one placement in 121 updates, test filter initialization and unchanged wolf writes. Expected three scene failures + one raster failure, remaining tests pass.
- [x] Run isolated strict named RED harness, confirm only intended failures.

## Task 2 — GREEN
- [ ] Implement rigRasterBuffer.ts, createRigRasterBuffer(ctx, width,height,cellWidth,cellHeight), typed 32-bit RGBA words with native-endian conversion, per-atlas palette, bounded integer spans; offset cells, copy idle, finish single putImageData. No antialias, no alpha changes. Only native organic painter chooses bulk path; fallback direct rect for old test sink/contexts without ImageData, other painters unchanged.
- [ ] IsometricScene ensureAtlas applies NEAREST at registration. Sprite placement helper compares actual x/y/depth/visible; actor sets texture/frame/flip only when different. Keep texture lifetime and facing memory. No change to authoritative state.
- [ ] Run focused tests + typecheck/build, remove temporary harness after observing GREEN.

## Task 3 — measured acceptance
- [ ] Branch-only pinned reference and candidate actual Canvas2D compare all 90 RGBA atlases, timings over repeated alternating rounds, real same-seed play browser CPU profile and schedule (actual renderer mode recorded).
- [ ] Full exact-head CI and user visual/physical acceptance. Report numeric measured change, no speedup extrapolation. Do not waive gates.
- [ ] Resume V6b1 after P1 and profile-guided priorities.

## Ledger
Ruling: prioritize P1 before the unmodified V6b1 branch because user explicitly requested renderer efficiency. Keep 96x112 and all art. Baseline full CI 2025 PASS; direct cold bake median V6a2 332.4ms/16 atlases in previous gallery. Not hardware FPS.

- Verified RED [49181517545](https://github.com/Nereziel/dark_fantasy_2d_arpg/actions/runs/49181517545): 41 controls pass, exactly four expected failures; stationary NPC 121 writes instead of 1, atlas initialization 0, unchanged sprite100 mutations instead of0, bulk uploads0 instead of1. Implemented one-time filter, actual property-delta placement/frame/flip, bounded RGBA staging buffer and copied planted idle cells. Reference opaque painter is preserved as fallback and comparison. GREEN pending.
