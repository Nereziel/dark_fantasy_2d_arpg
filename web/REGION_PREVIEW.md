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
