# Wildspace v1 — Cozy Hearthmeadow

A small, pretty valley where a few people garden, catch bugs and play with
animals together. There is no combat and nothing hostile. v1 is also a real
test of Laravel Rust.

## Principles

1. **One living world.** Everyone shares one persistent valley. Plants grow
   and animals wander while you are away.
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
- Left-click targets an animal, plant or player. Right-click uses the selected
  hotbar item on the target (pet, feed, plant, water, catch).
- Hotbar on 1–9 for tools, seeds and food.

## Mechanics in

- Movement and camera with the controls above.
- Animal interactions: target an animal, pet it, feed it, and it follows you
  for a while.
- Bag and hotbar.
- Farming: hoe, seeds as items, watering, growth stages, harvest, Farming XP.
  - Seeds come from shaking trees, foraging, harvesting or the village.
  - Plots on the farm belong to one player; plants in the wild are free for
    anyone.
- Bug catching: net, jars, releasing bugs, Bug catching XP.
  - Bees speed up nearby crops; fireflies light up the farm at night.
- Friendly animals: Biscuit the dog, cats, rabbits, a few cows and pigs.
- Skill tiers 1–10 for Farming and Bug catching.
- Multiplayer: names, chat bubbles, waving.
- The world saves and survives a server restart.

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

- How much of the simulation can Laravel Rust run itself (growth ticks as
  queued jobs, events over Reverb) before we need a separate game server?
- Does Laravel Rust support SQLite? This decides how easy self-hosted and
  desktop worlds are later.
- Setting: grounded nature, or a light fantasy touch?
