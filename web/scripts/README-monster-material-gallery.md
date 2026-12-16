# Monster material gallery (diagnostic branch only)

The two gallery files are preparation, not a feature PR. The isolated baseline workflow checks only the unchanged #422 source against itself; it does not exercise a material candidate. No production workflow is changed. After the accepted V6c1 merge, copy the gallery files onto the exact V6c2a candidate diagnostic branch, pin the accepted base and candidate SHAs, and require a clean source diff against the candidate.

From web/, with REFERENCE set to the accepted V6c1 merge SHA, prepare independent reference painters:

```sh
git fetch --no-tags --depth=1 origin "$REFERENCE"
git show "$REFERENCE":web/src/game/phaser/organicActorRig.ts > src/game/phaser/materialReferenceRig.ts
git show "$REFERENCE":web/src/game/phaser/pixelSpriteAtlas.ts | sed "s|'./organicActorRig'|'./materialReferenceRig'|" > src/game/phaser/materialReferenceAtlas.ts
git show "$REFERENCE":web/src/game/phaser/npcVisuals.ts | sed "s|'./organicActorRig'|'./materialReferenceRig'|" > src/game/phaser/materialReferenceNpc.ts
```

These reference copies must never enter a production PR. Install the pinned dependencies and Chromium shell as in the accepted NPC gallery. Serve Vite on port 4174. On an unchanged V6c1 diagnostic checkout run MATERIAL_BASELINE_ONLY=1 node scripts/monster-material-gallery.mjs; on the material candidate run node scripts/monster-material-gallery.mjs without that flag. Upload monster-material-evidence/ and the log. Use the same candidate/reference shared dependencies only if their source is byte-identical; if recipes or kinematics change, stop and isolate those too.

The script checks 600 target cells, exact alpha, all five idle views, identical planted idle frames, final fallen poses, 105 untouched combat atlases, and all 28 NPC scale/preset combinations. It captures 1x/2x/4x logical-size and representative movement/attack/death PNGs, and six alternating atlas bake samples. Separate geometry traces and live encounters remain required; this diagnostic is not evidence of physical FPS. See the branch-only baseline workflow for execution evidence; the real candidate comparison still needs to be run.
