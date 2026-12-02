# WG3a: regional biome field (preview)

The biome model is a deterministic ecological **derivation** of the final replay height/river/cell authority. It is not a new walkability mask, a replacement height field or a live world generator.

- Six terrestrial labels: dry scrub, meadow, woodland, deep forest, wetland, highland. Water-reserved cells use a separate water-reservation label, including water under a verified bridge.
- Independent biome stream derives from the root world seed; terrain seed records the selected replay. No per-cell random draws. Smooth world-space noise at 520 and 180 world-unit scales only perturbs moisture near thresholds.
- Distance to the nearest water-reserved cell center is an exact capped Manhattan distance (320 world units), computed in linear time with clipped edge centers. It is a proxy for local moisture, not physical shoreline distance.
- Elevation and climate moisture are sampled from the actual height lattice at the owning cell center. Broad relief grade uses an 80-unit central difference clipped to region bounds. Water proximity contributes up to 0.22 effective moisture.
- Smoothstep factors form six nonnegative terrestrial weights whose sum is one. Highland uses elevation 190–300 and broad slopes .20–.42 above low terrain; wetland requires low/flat terrain, moisture and water proximity. Scrub/meadow/woodland/deep-forest divide remaining weight by climate thresholds. Dominant weight yields a stable categorical label; ties use enum order.
- Labels and capped water distance are cached; samples reproduce the exact same owning-cell weights on demand. Per-biome area, blocked/crossing area, D4 patch count, largest patch and patches smaller than 80×80 world-unit area are diagnostic evidence, not quotas. Real clipped cell areas are counted. Biome patches are not actor-navigation components.

All thresholds, weights, scales and patch-size threshold are provisional. A seed is not required to contain all six land biomes; do not artificially recolor it. Corruption must be sourced from explicit story/ruin/ritual locations in a later package. Visual blending, context suitability masks, reserved POI footprints and actual content placement are not yet integrated.

No mutation of the owning surface, automatic openings, decoration, NPC/population changes or live activation. Recheck final layout and navigation when these derived ecological labels are used for gameplay.
