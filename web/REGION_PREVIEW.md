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
