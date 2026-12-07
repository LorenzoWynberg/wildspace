# Architecture

Everything server-side is Rust. v1 runs entirely on Laravel Rust: one binary serves the API and channel auth,
and the same binary runs Reverb for WebSockets. A dedicated world server comes later, and only if Laravel Rust
can't keep up.

## v1 as built

| Part | Built with | Job |
| --- | --- | --- |
| Client | Three.js and strict TypeScript (`resources/js/world/`), built by Vite | Draws the valley, runs your critter, computes plant stages and animal paths, talks to the server |
| App | Laravel Rust 0.2 (`src/`) | Guests, the world snapshot, planting, watering, bug releases, presence-channel auth |
| Reverb | The same binary, run as `reverb:start` | The `presence-world` channel: server events and client whispers |
| Database | Postgres 17 on Neon | Guests, plants and released bugs |

A cozy world changes slowly, so nothing in v1 needs a simulation loop on the server.

- **Growth is computed on read.** A plant stores when it was planted (`created_at`), when it was last watered
  (`watered_at`) and the boost it has already banked (`growth_bonus_ms`). `Plant::growth_at` turns that into a
  stage and the progress through it. The bee boost works the same way: bees released within 4 units of a
  plant add half speed for 10 minutes, and overlapping bee windows count once (`Plant::bees_released_near`,
  `Plant::bee_bonus_at`). Nothing is scheduled or queued.
- **Animals are computed on the client.** Each animal walks a path derived from a shared seed and the clock
  (`roam.ts`). The client takes the clock from the snapshot's server time, so every screen agrees and the
  server stores no animal state. Petting is whispered as `client-pet`.
- **Everything live and short-lived travels as client whispers** on `presence-world`: movement, chat, emotes
  and pets. The server never sees them.
- **Plant and bug events are broadcast by the app** after the write commits.

### The API

Every route except sign-up, `/api/version` and `/up` sits behind the guest-token guard
(`src/http/guards.rs`). It reads
`Authorization: Bearer <token>`; the database stores only the token's hash.

| Route | What it does |
| --- | --- |
| `POST /api/guests` | Signs up a guest: `{name}` (1 to 24 characters) returns the guest, its colour and the token, once |
| `GET /api/world` | The snapshot: server time `now`, the newest 220 plants with their stages, and up to 60 bugs released in the last 30 minutes |
| `POST /api/plants` | Plants a `flower` or `tree` at `{x, z}`. 422 outside radius 24 or within 0.8 of another plant |
| `POST /api/plants/{plant}/water` | Waters a plant: double speed for 10 minutes. A later watering banks what the last one earned |
| `POST /api/bugs` | Releases a `butterfly`, `bee` or `glow` at `{x, z}`. Limited to 3 a minute per guest |
| `POST /broadcasting/auth` | Signs a `presence-world` subscription for the guest (`src/routes/channels.rs`) |
| `GET /api/version`, `GET /up` | The framework version, and the health check |

The whole API is throttled to 120 requests a minute per client IP.

### Realtime

- **Channel:** `presence-world`. A member is `{id, name, colour}`. The colour is one of six critter colours,
  picked by `guest.id % 6`.
- **Server events** go to everyone except the tab that made the request, identified by its `X-Socket-ID`:
  - `PlantPlanted` and `PlantWatered`, carrying `{plant: PlantSnapshot}` (`src/events/plants.rs`);
  - `BugReleased`, carrying `{bug: BugSnapshot}` (`src/events/bugs.rs`).
- **Client whispers**, accepted only from channel members (`REVERB_APP_ACCEPT_CLIENT_EVENTS_FROM=members`):
  - `client-move` `{id, x, z, ry, a}`: position, heading and current action, about 8 times a second and only
    when something changed;
  - `client-chat` `{t}` (the client sends at most 120 characters, one message a second);
  - `client-emote` `{e, target?, n}`: the emote, its target as a member id or a name, and a sequence number so
    a repeated emote plays again;
  - `client-pet` `{animal, n}`: the animal's index in the valley's list.
- **A failed broadcast never fails the write.** `broadcast_to_others` (`src/events/mod.rs`) reports the error
  and carries on. The publish times out after 2 s (`src/config/broadcasting.rs`), not the framework's default
  10 s.

### The client

- **The valley renders first.** The page draws the world and lets you play before it touches the network. The
  network layer is a separate lazy chunk.
- **Joining:** it restores or signs up a guest (the token lives in `localStorage` and is renewed on a 401),
  loads `GET /api/world` and joins `presence-world` with Echo, sending the bearer token for channel auth.
- **Writes are optimistic.** A plant appears at once. Every write sends `X-Socket-ID`, so the planter doesn't
  get its own event back.
- **It heals itself.** It refetches the snapshot on every reconnect, and polls it every 20 s while the tab is
  visible. That also picks up anything a lost broadcast missed.
- **Prediction mirrors the server.** `plants.ts` repeats the stage durations, the valley radius and the
  minimum spacing, so a plant grows between polls and a crowded spot is refused before any request.
- **The badge** reads "Connecting to the shared world…", "In the shared world", "Reconnecting…" or
  "Offline: playing solo". A browser that never reaches the server plays solo with five wandering
  neighbours; the first real join replaces them.

## Hosting v1 (free)

v1 is a portfolio piece, so it costs nothing, and the link always opens straight into the world.

| Piece | Where | Notes |
| --- | --- | --- |
| World page | Vercel (`vercel.json`) | Static files; loads instantly |
| App | Render free web service `wildspace-app` (`render.yaml`, `Dockerfile`) | Sleeps after 15 minutes idle; wakes in 30 to 60 s on the next request |
| Reverb | Render free web service `wildspace-reverb`, the same image running `reverb:start` | Render gives each service one public port, so Reverb can't share the app's |
| Database | Neon free Postgres 17, Frankfurt | Does not expire; sleeps when idle |

**The request path:**

- Vercel rewrites `/api/(.*)` and `/broadcasting/(.*)` to the app, so the browser only makes same-origin
  calls.
- The browser connects to Reverb directly over `wss` on port 443.
- The app publishes to Reverb's public https address, because free Render services can't reach each other
  privately.

**The static page** is generated from `resources/views/world.html` by the `staticWorld` plugin in
`vite.config.ts`. The Laravel template's `vite()` call is replaced with the built tags, and any template
syntax left over fails the build.

Sleeping is fine because growth is computed from timestamps and the client never waits for the server (both
above): nothing ticks while nobody plays, and the valley is playable solo until the app wakes.

**Hardening:**

- The API allows 120 requests a minute per client IP (`src/app.rs`). Counters live in memory
  (`CACHE_STORE=memory`), because there is one instance, so the throttle costs Neon no writes. They reset when
  the service sleeps.
- Every proxy hop is trusted, and the client is the first `X-Forwarded-For` entry, which Vercel writes. The
  framework's `"*"` setting would take Vercel's egress address instead and put every visitor in one bucket.
  The trade-off is that a caller going to Render directly can forge the entry.
- Only `*.vercel.app` and `*.onrender.com` hosts are accepted.

**Secrets** live only in Render. `APP_KEY` and `DATABASE_URL` are entered by hand, and `REVERB_APP_SECRET`
is generated on the Reverb service, which the app reads with `fromService`. `REVERB_APP_KEY` is public: it
ships in the client bundle.

The deploy runbook is in the [README](../README.md#deploy).

## Later: a dedicated world server

The MMORPG in [vision-mmorpg.md](vision-mmorpg.md) runs a simulation 10 to 20 times a second, with many
animals, combat and interest management. No web framework is built for that, so the world would move to its
own Rust server and Laravel Rust would keep the platform.

| Part | Built with | Job |
| --- | --- | --- |
| Client | Three.js in the browser (later wrapped in Tauri for desktop) | Draws the world, sends input, predicts your own movement |
| Platform | Laravel Rust | Accounts, login, characters, friends, worlds and invites, admin, emails, web pages, migrations |
| World server | Rust: Tokio, Axum WebSockets, `bevy_ecs` | Runs the simulation, holds live world state, sends each player nearby updates |
| Shared crates | Rust | Item, skill and animal definitions; message types; the `sim` rules, optionally compiled to WASM for the client |

The platform hands the browser a signed ticket; the browser shows it to the world server to enter a world.

### Who owns which data

Both programs use the same Postgres database, but each table has exactly one owner that writes it. During
play the world server never waits on the platform.

| Data | Owner | How it is stored |
| --- | --- | --- |
| Accounts, sessions, friends, invites, list of worlds | Platform | Normal Laravel models and migrations |
| Live world: animal positions, growing plants, combat | World server | In memory; snapshot to the database every few seconds and on shutdown |
| Character inventory, skill XP, quest progress | World server while you play | Saved on change and on logout; the platform reads it for profile pages |
| Trading post orders | Platform | The world server asks it over an internal API |

Migrations for all tables live in the Laravel project. v1 has one public world, so its tables carry no
`world_id` yet. Private worlds (v1.1) add it.

### Where a world can run

A Laravel Rust app and the world server both compile to normal native programs, so they run on a cloud
server or on a player's own machine.

- **The public world** runs on our server, always on.
- **A private world** runs on our server, or later inside the desktop app (Tauri) of the player who owns it.
- **Friends reach a home-hosted world through a small relay** we run, so nobody opens router ports. The host
  runs the world; this is not peer-to-peer, which would leave nobody in charge of a persistent world and make
  cheating easy.
