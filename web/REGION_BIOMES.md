# WG3a: regional biome field (preview)

The biome model is a deterministic ecological **derivation** of the final replay height/river/cell authority. It is not a new walkability mask, a replacement height field or a live world generator.

- Six terrestrial labels: dry scrub, meadow, woodland, deep forest, wetland, highland. Water-reserved cells use a separate water-reservation label, including water under a verified bridge.
- Independent biome stream derives from the root world seed; terrain seed records the selected replay. No per-cell random draws. Smooth world-space noise at 520 and 180 world-unit scales only perturbs moisture near thresholds.
- Distance to the nearest water-reserved cell center is an exact capped Manhattan distance (320 world units), computed in linear time with clipped edge centers. It is a proxy for local moisture, not physical shoreline distance.
- Elevation and climate moisture are sampled from the actual height lattice at the owning cell center. Broad relief grade uses an 80-unit central difference clipped to region bounds. Water proximity contributes up to 0.22 effective moisture.
- Smoothstep factors form six nonnegative terrestrial weights whose sum is one. Highland uses elevation 190–300 and broad slopes .20–.42 above low terrain; wetland requires low/flat terrain, moisture and water proximity. Scrub/meadow/woodland/deep-forest divide remaining weight by climate thresholds. Dominant weight yields a stable categorical label; ties use enum order.
- Labels and capped water distance are cached; samples reproduce the exact same owning-cell weights on demand. Per-biome area, blocked/crossing area, D4 patch count, largest patch and patches smaller than 80×80 world-unit area are diagnostic evidence, not quotas. Real clipped cell areas are counted. Biome patches are not actor-navigation components.

All thresholds, weights, scales and patch-size threshold are provisional. A seed is not required to contain all six land biomes; do not artificially recolor it. Corruption is derived separately from explicit story/ruin/ritual locations (WG3c below). Diagnostic visual blending and site candidate masks are described below. Actual reserved POI footprints and content placement are not yet integrated.

No mutation of the owning surface, automatic openings, decoration, NPC/population changes or live activation. Recheck final layout and navigation when these derived ecological labels are used for gameplay.

## WG3b: visual layers and contextual site candidates

The development worker derives and retains one biome field and one suitability field per accepted candidate, using its root seed. The two new map layers show dominant categories and weighted RGB colors with existing ground hillshade. Water reservations retain a single exact water color in both modes. The blend samples the original ecological weights at each owning cell center; it does not invent an interpolated shoreline or change labels. Crossing outlines remain visible. Point inspection reports ecological weights and the containing navigation sample center independently of the exact click.

Site masks use the existing sample40 actor-clearance graph. Every accepted non-road center also passes a summed-area test of **all** owning cells intersecting its square footprint, with strict positive overlap and exact world bounds:

| Kind | Half-width | Max ground grade | Min capped water-center distance | Allowed land |
| --- | ---: | ---: | ---: | --- |
| Settlement | 80 | .12 | 40 | scrub, meadow, woodland |
| Camp | 40 | .20 | 20 | scrub, meadow, woodland, deep forest |
| Exploration | 18 | .30 | 0 | all dry biomes |
| Road node | 18 | existing actor clearance | none | legal graph nodes including crossings |

Non-road footprints exclude blocked cells, every water reservation, deck and graded-pass ownership. Road nodes are not a road route or certified road grade. Site candidate centers carry graph component membership, count within the largest navigation component and D4 sampled patch statistics. Adjacent sampled centers are not certified road edges; sampled area is the sum of represented sample cell areas, not a buildable polygon or the sum of candidate footprints. The largest navigation component is diagnostic, not yet the required quest-anchor component.

No actual construction, site footprint reservation, minimum inter-site distances, route search, quest availability or corruption placement. Provisional policy must be calibrated against future content footprints. A click inside a sample bucket reports that bucket's **center**, not an eligibility certificate for the clicked location. The site overlay shows center dots, not occupied land.

The preview shows the added derivation times separately from terrain generation and raster creation. Biome/suitability fields are reused on layer switches; the raster is regenerated from the cached fields, not retained as an additional RGBA cache. No live activation.

## WG3c: explicit source corruption

Corruption is a separate scalar overlay, not a seventh terrestrial biome or a new collision rule. The caller supplies stable IDs, kinds (crypt, ruin, ritual), exact resolved points, strength in (0,1] and a maximum terrain-weighted radius in (0,1280]. At most 16 sources. A source must occupy a dry, unblocked, non-crossing cell; this is not building-footprint or actor-occupancy certification. Invalid inputs are rejected, duplicate IDs disallowed. No sources means zero corruption, with no global seeded noise or spontaneous hotspots.

The field computes bounded D4 shortest paths from the **owning cell center** of each source, with edge cost equal to the true center distance plus twice the absolute ground elevation difference. Clipped cell centers are respected. Reserved water is impassable to the overlay even beneath a bridge; steep dry terrain can carry environmental influence (not actor motion). The compact falloff is strength × (1 − t)² × (1 + 2t), where t is accumulated cost / radius; zero at and beyond the radius. Overlapping sources use max, not additive stacking; equal strengths at a cell resolve by lexical stable ID. A source can be eclipsed by a stronger one. This is a deterministic static proxy, not temporal diffusion or a continuous metric; coarse grids may change the result. Memory and work are bounded by source count, radius and the existing 300k-cell limit.

Half-open point inspection returns intensity, band (clean=0, trace < .25, blighted < .65, severe >= .65), dominant source ID and kind. Coverage accounts for exact clipped areas and each source's influenced vs dominant area. These are diagnostic bands, not gameplay thresholds.

The dev preview uses explicit synthetic Crypt / North / East resolved anchors as crypt / ruin / ritual respectively (radius 960/640/800; strength .9/.65/.95). If an anchor has an incompatible owning cell, the preview reports the skipped source rather than inventing a substitute. The new map layer tints the existing biome blend purple according to intensity, preserves the exact water color, and marks source positions. It reports source provenance and timings. No changes to biome labels, site candidate masks, collision, drainage, population or live game. True story sources, corruption effects, encounter selection, thresholds and broader visual/performance acceptance still require WG4+ integration.
