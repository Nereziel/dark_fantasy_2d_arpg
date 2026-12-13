# Aether & Ruin — V6 modular actor art

14 December 2026 · #399 / #124 / #119 · user delegated artistic and technical choices.

## Intent
The actor graphics should read as dark-fantasy creatures and people, rather than a collection of rectangular blocks. Reusable anatomy, equipment attachments and art recipes should make further variants inexpensive. A bandit fighter may visibly carry an axe, sword or mace; an archer must actually look human, not reuse skeleton facial anatomy.

## Approaches
- External raster sprite sheets: excellent if a complete compatible set exists, but difficult to maintain consistent directional equipment combinations and provenance.
- Runtime skeletal animation: flexible, but introduces a new engine-level animation path and more live objects per enemy.
- Chosen: authored projected joint rigs, integer native pixel polygons, rounded and tapered forms, ordered attachment painting into the existing lazy atlas. This retains Phaser, existing input/picking, frame naming, collision and gameplay timing. All new code/art original MIT. No new dependency.

## Architecture and invariants
Recipe = reusable anatomy family + head + costume + proportions + compatible held parts; pose is projected from local lateral/forward/height coordinates, facing is one of s/se/e/ne/n with the existing mirrored west views. Tapered limbs connect anatomical joints; separate front/back painting prevents detached arms or impossible grips. Material lighting favors a dark outline, upper-left light and restrained highlights. Fur tufts, jaw/muzzle, ribs, fabric drapery and segmented chitin are actual silhouette features, not noise or antialiased upscaling.

V6a migrates all 16 existing enemy types to four rigs: humanoid (living, skeletal, undead, armored), quadruped (wolf and corrupted boar), arachnid (eight legs), specter (wraith). Native 96x112 cells, logical 48x56, 4 frames x 10 named animations, five directions, same ground origin and depth. Existing 1x source art is a reference contract; current hero/gear art and NPC art remain intact until the next slice. Stationary idle remains identical across four cells. Death collapses inside its cell.

Bandit fighters use three canonical visual variants, sword/axe/mace, all with shield because the catalog contains shieldBash. Other enemies retain their existing attack-style-compatible equipment. A stable presentation-only hash of enemy id selects one of three variants; no RNG, save fields, statistics, reach, actual loot, abilities, or world-generation changes. Default variant retains the old atlas key; additional keys use a bounded recipe suffix, not an instance ID. Living and defeated actor share variant. Existing warm cache limit and live-key protection remain.

V6b: convert the six player classes and NPCs to the same humanoid anatomy with real equipment mapping, all 14 held-weapon families and four armor families, profile-specific costumes and professions. V6c: art-directed new visual variants from existing recipes; any new gameplay monsters/weapon-specific combat requires its own approved design and catalog changes. V6d: actual browser gallery of poses and equipment, motion/occlusion, label clearance V4e, performance and physical-device acceptance. No Acts II–V.

## Acceptance
Compare actual pixels, not only texture names: three fighter weapon silhouettes with shields, human archer vs skeleton, articulated gait (spider alternating steps even at equal bob), tapered wolf contour, nonempty bounded frames, planted idle, deterministic variants and shared cache keys, same live sprite and exact foot/depth. Keep V5 tests and exact-head typecheck/build/full unit, browser, WG8 campaign/mobile gates. Review actual before/after raster before shipping. Physical GPU performance and subjective art review remain separate.

## Rulings
User delegated the approach. Start with enemy migration as a coherent, testable slice; do not destabilize existing player equip/unequip behavior. Local GitHub clone is unavailable in this environment; use isolated GitHub branch and exact-SHA Actions, no changes to main. No subagent/worktree tool is available; inline work and independent review limitation must be disclosed.

## V6a2 refinement — natural posture
14 December 2026: user observed unnatural weapon holding and requested overall rig refinement. Do not paper over this with new per-frame screen angles. Root cause: wrist positions are independently assigned; forearm length collapses on windup, bow support hand and string are computed separately, shield is a billboard, all joint projections include body bob, and opposite mid-stride frames are identical. Chosen design: shared local-space two-link solver with constant lengths and reachable targets; weapon basis attached to the solved hand and projected along with the anatomy; per-family posture table, coordinated support anchor for bow and side/rear shield face. Keep the existing 2x baked atlas and cache. Use two alternating swing phases with independent ground contact for each rig. Final deaths preserve recognizable anatomy. This is a presentation-only refinement; no attack/damage/reach changes, new IDs, live mesh or external art. Existing hero/NPC painter remains until V6b. Actual new gallery and full quality required. Previous natural Act I test death on seed 1741789343 is an unresolved integration blocker; reproduce on both exact source trees before attributing to art.
