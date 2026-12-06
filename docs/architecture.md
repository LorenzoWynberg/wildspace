# Architecture

Everything server-side is Rust. Laravel Rust runs the platform; the world
simulation runs wherever it needs to run fastest.

## Parts

| Part | Built with | Job |
| --- | --- | --- |
| Client | Three.js in the browser (later wrapped in Tauri for desktop) | Draws the world, sends input, predicts your own movement |
| Platform | Laravel Rust | Accounts, login, characters, friends, worlds and invites, admin, emails, web pages, migrations |
| World server | Rust: Tokio, Axum WebSockets, `bevy_ecs` | Runs the simulation, holds live world state, sends each player nearby updates |
| Shared crates | Rust | Item, skill and animal definitions; message types; the `sim` rules, optionally compiled to WASM for the client |

The platform hands the browser a signed ticket; the browser shows it to the
world server to enter a world.

### v1: try Laravel Rust first

A cozy world changes slowly, so v1 tests how far Laravel Rust gets on its own:

- plants, bugs and animal state as normal Laravel models;
- growth updates as scheduled or queued jobs;
- "someone planted a flower" events broadcast over Reverb;
- player movement over Reverb client whispers.

A separate world server is added only where Laravel Rust cannot keep up
(most likely smooth player movement). Known Reverb limits: 10 KB per message,
optional rate limit of 60 messages per minute, and production Reverb is managed
on Laravel Cloud.

### Later: a dedicated world server

The MMORPG runs a simulation 10–20 times a second with many animals, combat
and interest management. No web framework is built for that, so the world
moves to its own Rust server and Laravel Rust keeps the platform.

## Who owns which data

Both programs use the same Postgres database, but each table has exactly one
owner that writes it. During play the world server never waits on the
platform.

| Data | Owner | How it is stored |
| --- | --- | --- |
| Accounts, sessions, friends, invites, list of worlds | Platform | Normal Laravel models and migrations |
| Live world: animal positions, growing plants, combat | World server | In memory; snapshot to the database every few seconds and on shutdown |
| Character inventory, skill XP, quest progress | World server while you play | Saved on change and on logout; the platform reads it for profile pages |
| Trading post orders | Platform | The world server asks it over an internal API |

Migrations for all tables live in the Laravel project. Every row carries a
`world_id`, so private worlds (v1.1) are additive, not a rewrite.

## Hosting v1 (free)

v1 is a portfolio piece, so it must cost nothing and the link must always
open straight into the world.

| Piece | Where | Notes |
| --- | --- | --- |
| Three.js client | Cloudflare Pages or Vercel (free) | Static files; loads instantly |
| Laravel Rust app + Reverb | Render free web service | Sleeps after ~15 min idle; wakes in ~1 min on the next visit |
| Database | Neon free Postgres | Does not expire; sleeps when idle |

Sleeping is fine because of two rules:

- **Growth is computed from timestamps.** A plant stores when it was planted
  and watered; its stage is calculated on read. Nothing needs to tick while
  nobody is playing.
- **The client never waits for the server.** The valley renders immediately
  in the browser; a small "connecting to the shared world" badge shows while
  the server wakes, then other players and shared plants appear.

## Where a world can run

A Laravel Rust app and the world server both compile to normal native
programs, so they run on a cloud server or on a player's own machine.

- **The public world** runs on our server, always on.
- **A private world** runs on our server, or later inside the desktop app
  (Tauri) of the player who owns it.
- **Friends reach a home-hosted world through a small relay** we run, so nobody
  opens router ports. The host runs the world; this is not peer-to-peer, which
  would leave nobody in charge of a persistent world and make cheating easy.
