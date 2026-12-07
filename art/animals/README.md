# The farm animals

The cow, pig, sheep and llama in the farm pen, and Biscuit the pug. `resources/js/world/animals.ts` loads them; the rabbits and cats stay procedural.

![Each animal in its idle pose, beside the critter, at game scale](previews/line-up.png)

## Files

- `build_animals.py` exports everything below from the Quaternius sources.
- `previews/line-up.png` shows every animal beside the critter, at the size the game draws them.
- `../compact_glb.py` shrinks each export. It is a copy of the compaction in `../critter/build_critter.py`, until that script imports it from here.
- `../../resources/models/animals/*.glb` are what the game loads: one per species, about 590 KB together. Each must stay under 150 KB and the set under 800 KB.

## Rebuilding

```sh
TMPDIR=<somewhere roomy> /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup \
    --python art/animals/build_animals.py
```

- It needs Blender 5.3 and Quaternius' Low Poly Animated Animals pack, unpacked as `lowpoly-animated-animals/` under `QUATERNIUS`, which defaults to `/Volumes/Lore - M5/Work/Assets/quaternius`. It reads the `Blends/` folder.
- Each run rewrites the five `.glb` files and the line-up. `-- --no-sheet` skips the render.
- Keep the sources and anything intermediate out of the repository: only the exported `.glb` files and the line-up are committed.

## How it works

- **Clips:** idle, walk and jump for every animal, and run for Biscuit, who hurries after whoever petted him. The pack's death and slow-walk clips are dropped. The game plays walk and run faster or slower to match how fast each animal is going, and jump once as the happy hop a pat earns.
- **Size:** each animal is scaled to a nose-to-tail length chosen against the critter, which stands about 0.97 m: cow 1.6 m, pig and sheep 1.1 m, llama 1.05 m, pug 0.78 m. Its feet are on the ground and its middle on the origin, facing +Z in the game.
- **Colours:** each material is rebuilt as one plain surface in the valley's warm palette. The pack's flat whites and greys read cold next to the critter.
- **Export:** the glTF exporter's output without vertex colours, then compacted. Channels that never leave the bind pose are dropped, and so are keys their neighbours already predict.
- **Looping:** everything loops except jump. The client decides this; glTF carries no loop flag.

## Credit

The models and their clips are [Quaternius](https://quaternius.com)' Low Poly Animated Animals, released under CC0. Thank you.
