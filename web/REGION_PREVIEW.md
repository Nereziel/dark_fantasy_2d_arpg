# Region geometry development preview (#208 WG2c3m)

Run the existing local Vite development server:

```sh
cd web
npm ci
npm run dev
```

Open `/dark_fantasy_2d_arpg/region-preview.html` at the local development server address (normally `http://localhost:5173`). If `VITE_BASE_PATH` is overridden, use that base instead. This is a separate development-only HTML entry; the production Vite configuration and game entry point remain unchanged.

- Enter a uint32 world seed, point-placement tolerance (0–320), and height-lattice resolution (10/20/40). Resolution 10 or 20 uses the existing surface20 excavation baseline; resolution40 uses surface40. The existing candidate builder accepts or rejects up to three deterministic attempts. Four synthetic anchor IDs/locations are used; these are not actual towns, quests, buildings or NPCs.
- View ground elevation with directional hillshade, conservative water reservations, bridge/pass ownership, or collision cells. Toggle actual river centerlines and sampled navigation components. Amber river lines include unsupported channel stages and non-channel lake transitions. An unblocked cell is not by itself proof of actor clearance.
- Inspect any exact point for its owning cell, bilinear ground elevation, separate bridge walking elevation, grade, water and collision flags. Ground grade is not deck grade. Requested and resolved anchor positions are shown together.
- The worker retains the accepted terrain and transfers only a cell-sized RGBA raster plus diagnostic metadata. Layer changes do not regenerate terrain. A new generation terminates the previous worker. Exhausted candidates display rejection evidence without a replacement map.

This is a geometry diagnostic, not final art, exact wet shoreline polygons, calibrated hydraulic simulation, real-world POI placement, runtime height physics or a performance acceptance result. Browser visual QA, desktop/mobile performance measurements, actual anchors/footprints and the remaining integration gates still apply.

## Browser and production checks

Run from `web/` with the locked Node 26 dependencies:

```sh
npx playwright install --only-shell chromium
npx playwright test --config playwright.region-preview.config.ts
npm run build
node tests/region-preview-production.mjs
```

The independent dev-server suite checks the real worker, opaque canvas, two exact collision colors, all four layers without regeneration, point inspection, deterministic rejection, worker restart, a 390px viewport with resize and all three height-lattice resolutions. Screenshots and timing/size evidence are attached to the test result. Existing production browser lanes still use the exact production bundle; the quick-1 lane additionally runs this preview suite, and the build job scans the bundle for accidental preview entry/marker inclusion. No deploy changes.

The timing panel reports worker generation time (including retries), raster creation time, time until the first canvas draw, and the RGBA payload size. Counts of height vertices, cells and barrier rectangles describe the data volume, **not** total heap use. Measurements depend on hardware/runtime. The 120-second per-test cap is a smoke-test safety budget, not the desired gameplay latency. Anchor labels and markers use CSS-pixel sizing, including after viewport resize; the navigation overlay is deliberately translucent and scales its dots with sample spacing. Real device memory profiling and broader visual QA remain separate acceptance checks.

## WG4h — actual Act I candidate layout and road overlay

Select **Act I sites + roads**, enter a seed, and generate. For a known pilot at height lattice 20, use seed 2246822507. The fixture mode remains the default and keeps its exact existing placement tolerance and synthetic corruption sources. Actual mode disables the synthetic tolerance input; it invokes the actual semantic site candidate builder (native pads, existing bounded retry), retaining the selected terrain and biome authority. Compact trade roads and the explicit three optional trail targets are planned once on that accepted site geometry; a road rejection is reported independently, without a fictitious graph. Site exhaustion clears the map and all overlay controls.

After acceptance, toggle **Reserved sites + buildings** and **Trade roads + trails**. Rectangles are actual proposed site footprints and structure obstacles; gold centerlines are the unique primary/loop edges, pale dashed centerlines are unique secondary edges, rings mark exterior approaches. The unrendered pedestrian link is reported separately. Off-road POIs are not assigned arbitrary road endpoints. Both overlays and base raster layers reuse the existing worker result; no separate terrain generation or map coordinate transform. Point inspection adds half-open reservation/structure ownership. Actual mode deliberately uses no synthetic corruption sources; source installation is separate work. Candidate generation includes biome generation, and road planning has a separate timing metric.

The preview remains development-only, not an installed world, rendering/physics contract, fog-of-war, final art or real-device performance acceptance. Browser tests exercise a known accepted world, overlay pixels and independent switches, narrow viewport, rejected seed 397355436, and stale-state clearing. The retained fixture tests continue to exercise geometry, synthetic sources and collision pixels.

## WG8 exploration playtest

From `web/`, run `npm run build:region-playtest` and serve
`dist-region-playtest/` over HTTP. Open `region-playtest.html`. With
`npm run dev`, the entry is also available under the configured Vite base path.
The ordinary Pages build continues to use its original entry.

The playtest starts the 8,580 × 5,460 candidate at the selected seed, measures
generation and session startup, and uses the candidate's actual road routing,
collision checks and fog. Tap the map to walk or use a settlement test target.
Save and reload to verify the exact position and explored area for that seed.
The checkpoint is separate from the game's character and world repositories.
The playtest covers exploration and the first starter encounter.

Seed `2246822507` is a first-attempt reference. Seed `2322765007` exercises
a later terrain attempt. Record the displayed generation and startup times on
each target device. The browser test is in
`tests/region-preview/region-playtest.spec.ts`.

The separate **Zkusit první střet** control routes to the candidate's finite
starter group. In that trial, the test hero can attack the nearest reachable
starter enemy once per cooldown. The encounter controller supplies AI,
collision-checked attacks and projectile hits. The trial reports hero health
and remaining starter enemies. It uses a fixed test hero and does not commit
combat progress to exploration checkpoints. Start a new expedition or load a
saved exploration checkpoint to leave the trial.
