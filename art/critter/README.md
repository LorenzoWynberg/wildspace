# The critter

The player and guest critter, a chibi: a big round head over a small round body, with short arms, mitten hands and nub feet, a straw hat for you and a sprout for everyone else. `resources/js/world/critter.ts` loads it.

![Every clip, at the moment it reads best](previews/contact-sheet.png)

## Files

- `build_critter.py` builds everything below from scratch.
- `critter.blend` is the built scene, saved for hand-tweaking in Blender.
- `previews/contact-sheet.png` shows one frame of each clip.
- `previews/shape-options.png` is the body-shape comparison the chibi was picked from (bean, chibi, sphere), kept for the record.
- `../../resources/models/critter.glb` is what the game loads. It holds the mesh, the skeleton and 20 clips, and must stay at 300 KB or less.

## Rebuilding

```sh
TMPDIR=<somewhere roomy> /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup \
    --python art/critter/build_critter.py
```

- It needs Blender 5.3 and the Quaternius Universal Animation Library packs 1 and 2 (Standard). It looks for them under `QUATERNIUS`, which defaults to `/Volumes/Lore - M5/Work/Assets/quaternius`.
- Each run rewrites the `.glb`, the `.blend` and the contact sheet. Rendered frames go to `$TMPDIR/critter-frames`.
- `-- --no-sheet` skips the renders.
- `-- --strips` renders six frames of each clip to `$TMPDIR/critter-frames/strips.png` instead of the sheet. Set `CRITTER_CLIPS=wave,bow` to render only some clips, and `CRITTER_VIEW=side` to look from the side.

**If you edit `critter.blend` by hand, it becomes the source of truth.** Rerunning the script overwrites it, so export from Blender instead and say so here.

## How it works

- **Skeleton:** a copy of the library's humanoid rig, without fingers or toes, with its bones moved and shortened to the critter's shape. Each bone keeps the library's direction and roll, so the library's rotation clips play on it unchanged.
- **Body:** the head and body are one surface of revolution, two ellipsoids blended smoothly through the neck, so the join has no seam.
- **Weights:** set by formula, not by heat. The body blends from pelvis to head by height. The eyes, cheeks and hat ride the body where they sit. Each mitten and foot is rigid on its bone.
- **Clips from the library:** idle, walk, run, jump, plant, water, pet, catch and dance. Bends towards the ground are scaled down, so the critter leans rather than rolls over. Arm swing is scaled down too and laid over the critter's own stance, mittens resting at its sides, so short arms never reach out like long ones. Root motion is dropped, because the game moves the critter. Pelvis travel is scaled to the critter's height.
- **Clips keyed here:** wave, salute, kiss, cheer, sit, bow, laugh, hug, release, yes and no. The library's yes and no barely move a head this big, and its no tips it right back. They are posed in the critter's own space, with a two-bone reach for the mittens.
- **Export:** the glTF exporter's output, then compacted. Channels that never leave the bind pose are dropped, and so are keys their neighbours already predict.
- **Looping:** idle, walk, run, jump, dance and sit loop. The rest play once. The client decides this; glTF carries no loop flag.

## Credit

The skeleton and the library clips come from [Quaternius](https://quaternius.com)' Universal Animation Library 1 and 2, released under CC0. Thank you.
