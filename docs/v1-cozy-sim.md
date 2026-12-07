# Wildspace v1 — Cozy Hearthmeadow

A small, pretty valley where a few people garden, catch bugs and play with
animals together. There is no combat and nothing hostile. v1 is also a real
test of Laravel Rust.

## Principles

1. **One living world.** Everyone shares one persistent valley. Plants grow
   and animals keep wandering while you are away.
2. **Pretty first.** Real-time Three.js 3D with careful light, colour and
   atmosphere. No placeholder look.
3. **Gentle progress.** Skills level quickly; variety levels you faster than
   repetition.

## The zone

- About 150 m across: village green, farm plots, a pond, a meadow and a little
  woodland edge with fireflies at night.
- A day and night cycle of about 20 minutes.

## Controls

- W/S walk, A/D turn, Q/E strafe, Space jump. No click-to-walk.
- Left-click or Tab selects an animal, plant, bug or player. Right-click does
  the obvious thing to it: pet an animal, wave at a player, water a plant or
  catch a bug in your net. F pets an animal or shakes a tree for seeds.
- 1 plants a seed and 2 releases the last bug you caught. Enter opens chat,
  and a `/` command plays an emote.
- There is no hotbar yet: tools, seeds and food as items come with the bag.

## Mechanics in

Shipped:

- Movement and camera with the controls above.
- Animal interactions: target an animal and pet it. Everyone sees the heart
  and the happy hop. Biscuit follows whoever petted him last for a while.
- Farming: planting flowers and saplings, watering, growth stages that keep
  growing while nobody plays. Plants in the wild are free for anyone.
  - Seeds also come from shaking trees.
- Bug catching: a net and a jar, then releasing the bugs into the shared
  valley.
  - Bees speed up nearby plants; fireflies glow at night.
- Friendly animals: Biscuit the pug, cats, rabbits, and cows, pigs, sheep and
  llamas in the farm pen. They walk the same paths on every screen.
- Multiplayer: names, colours, chat bubbles, and 11 emotes such as waving.
- The world saves and survives a server restart.

Still to come:

- Feeding animals.
- Bag and hotbar.
- The hoe, seeds as items, harvest, and farm plots that belong to one player.
- Seeds from foraging, harvesting or the village.
- Farming and Bug catching XP, with skill tiers 1–10.

## Mechanics out (for v1)

- Accounts: guests get a saved name and character on their device.
- Combat, hearts and knockouts, wolves, lions and every hostile animal.
- Other zones, quests, crafting, trading, building, duels, PvP, islands.

## Done when

- [ ] Four people on different machines play together for an hour with no
      desync.
- [ ] A plant planted before a server restart is still growing after it.
- [ ] A new player reaches Farming 5 in about 15 minutes without reading
      anything.
- [ ] Night feels magical: fireflies, glowing flowers, sleepy animals.
- [ ] It runs at 60 frames per second on a mid-range laptop.

## After v1

1. **v1.1 — Accounts and private worlds.** Laravel Rust platform: sign-in,
   saved characters, friends, invites, private gardens. The public valley stays
   open to guests.
2. **v1.2 — More cozy.** Fishing at Mirror Lake, Cooking, Crafting, simple
   quests from villagers, trading.
3. **Future — the Wildspace MMORPG.** See [vision-mmorpg.md](vision-mmorpg.md).

## Open decisions

- How much of the simulation can Laravel Rust run itself before we need a
  separate game server? So far, all of v1: growth is computed on read rather
  than ticked, plant and bug events go over Reverb, and movement is client
  whispers. See [architecture.md](architecture.md).
- Does Laravel Rust support SQLite? This decides how easy self-hosted and
  desktop worlds are later.
- Setting: grounded nature, or a light fantasy touch?
