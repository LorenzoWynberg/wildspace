# Wildspace

A small shared 3D valley in the browser where strangers garden, catch bugs and pet a pug together. The world
is Three.js; the server is [Laravel Rust](https://laravel.com/rust) 0.2, released on 1 December 2026, about a
week before this was built on it.

**Play it: [wildspace-wheat.vercel.app](https://wildspace-wheat.vercel.app)**. Open it in two browsers to see
the second player. The servers sleep when idle, so on a first visit the shared world can take up to a minute
to come online; you can play solo meanwhile.

![Two players in one valley: one pets Biscuit and plants seeds while the other waves and chats](docs/media/wildspace.gif)

_One browser's view; the pink critter is a second browser, live over WebSockets._

## What you can do

- **Walk the valley.** It has a pond, a meadow, woods, a farm pen and a day and night cycle.
- **Plant flowers and trees.** They grow in real time, on everyone's screen, whether or not anyone is playing.
  Watering doubles a plant's growth speed for 10 minutes.
- **Catch bugs and let them go.** A released bee speeds up the plants around it, for everyone.
- **Meet the animals.** Cows, pigs, sheep and llamas share the pen, and Biscuit the pug keeps near the spawn.
  Every player sees each animal in the same place. Pet one and everyone sees the heart; pet Biscuit and he
  follows you.
- **Talk.** Chat appears in speech bubbles. There are 11 emotes (`/wave`, `/dance`, `/hug`, `/cheer` and
  more; `/help` lists them), each played by a rigged chibi critter with 20 animation clips.
- **Keep playing offline.** The valley renders before the network is up. If the server is unreachable you
  play solo with a few neighbours.

![The same moment in two browsers: each player sees the other, the chat and Biscuit](docs/media/two-browsers.png)

## Architecture

```mermaid
flowchart LR
    browser["Browser<br/>Three.js valley"]
    vercel["Vercel<br/>static world page"]
    app["Render: wildspace-app<br/>Laravel Rust API + channel auth"]
    reverb["Render: wildspace-reverb<br/>Laravel Rust reverb:start"]
    neon[("Neon<br/>Postgres 17")]

    browser -- "GET /, assets" --> vercel
    browser -- "/api/*, /broadcasting/*" --> vercel
    vercel -- "rewrite" --> app
    browser <-- "wss: events and whispers" --> reverb
    app -- "SQL" --> neon
    app -- "publish over https" --> reverb
```

- **Vercel** serves the world page and its assets. It also rewrites `/api/*` and `/broadcasting/*` to the app,
  so the browser makes only same-origin calls and needs no CORS.
- **The app** is a Laravel Rust binary on a free Render web service. It does guest sign-up, the world snapshot,
  planting, watering, bug releases and presence-channel auth.
- **Reverb** is the same binary run as `reverb:start` on a second free Render service. Render gives each service
  one public port, so Reverb can't share the app's. Browsers connect to it directly over `wss`. Free services
  can't reach each other privately, so the app publishes to Reverb's public https address.
- **Neon** is the Postgres 17 database, in Frankfurt next to both services.

[docs/architecture.md](docs/architecture.md) has the full picture: the API, the realtime contract, the data,
the hardening and the deploy runbook.

## Design choices

- **Growth is computed from timestamps.** A plant stores when it was planted, when it was last watered and the
  boost it has banked. Its stage is calculated whenever it is read (`Plant::growth_at`), and a bee's boost the
  same way. Nothing is scheduled and nothing ticks, so the free servers can sleep for hours without losing a
  minute of growth.
- **Movement, chat, emotes and pets are Reverb whispers, never HTTP.** Clients send `client-move` (about 8 Hz,
  only on change), `client-chat`, `client-emote` and `client-pet` straight to each other over the
  `presence-world` channel. Reverb accepts them only from channel members. The app stores only what has to
  last: guests, plants and released bugs.
- **Animals are deterministic from a seed and the clock.** Every client computes the same path for every
  animal from a shared seed and the server's clock (`roam.ts`), so the server holds no animal state and screens
  agree to within a couple of centimetres. Only a pet is whispered.
- **A broadcast failure never fails a write.** A planting is committed first and announced second. If Reverb
  is down or hung, the app logs the error, waiting at most 2 s for a publish, and returns 201 anyway. Clients heal by
  refetching `GET /api/world` when they reconnect and every 20 s.
- **It runs on free tiers.** That means Vercel, two free Render services and Neon. The Render services sleep
  after 15 minutes idle. The page still loads instantly from Vercel and you play solo, with the badge reading
  offline, until the API wakes 30 to 60 seconds later. Then the shared plants and other players appear.

## What I learned building on a week-old framework

Most of Laravel Rust 0.2 worked as documented the first time: request guards, typed validation, enum
columns, time travel in tests, `broadcast::fake()`, presence channels, per-route throttles. These are the rough
edges and gotchas I hit, and what this repo does about each.

- **`#[derive(Authenticatable)]` assumes a password and a remember token.** Guests here have only a bearer
  token, so `Guest` implements `Authenticatable` by hand.
- **`routing.channels()` can't take a guard.** It always mounts channel auth in the `web` group, with session
  and CSRF. Guests authenticate with a bearer token, so `src/routes/channels.rs` routes `Channels` by hand
  behind the guest guard. The only mention of this is one sentence of rustdoc.
- **A guard answers 401, not the 403 the docs imply.** Only rejections inside the channel callback become 403.
  401 turned out better anyway: a client can tell "sign up again" from "channel denied".
- **A malformed `X-Socket-ID` silently drops the broadcast.** `to_others()` fails with a 400 before publishing,
  and `laravel::report` skips 4xx errors. `broadcast_to_others` (`src/events/mod.rs`) catches that case and
  sends the event to everyone.
- **The Reverb publish timeout is code-only.** It defaults to 10 s, which a hung Reverb adds to every write.
  `src/config/broadcasting.rs` sets 2 s.
- **`PORT` is only read on Laravel Cloud.** Everywhere else the server reads `SERVER_PORT`, so the
  `Dockerfile` sets that to Render's 10000.
- **`"*"` proxy trust picks the wrong hop behind two proxies.** Behind Vercel and then Render it took Vercel's
  egress address as the client, so every visitor shared one rate-limit bucket. `src/app.rs` trusts every hop
  and takes the first `X-Forwarded-For` entry, which Vercel writes.
- **`reverb:start` is documented as a development server.** As a single free instance it has served
  production fine.
- **The `log` and `discard` broadcast connections refuse every channel grant with a 403.** Channel tests have
  to configure a `reverb` connection.
- **It needs Rust 1.99 or later.** The scaffold pins `rust-version = "1.99"`, so an older toolchain fails before
  the first build. Run `rustup update` first.
- **The shared build directory can run the wrong checkout's tests.** New apps share one Cargo `build-dir`
  across projects. With several git worktrees open, a test binary built in one checkout was reused in another
  with the first checkout's `CARGO_MANIFEST_DIR` compiled in, so the tests ran against the wrong files. I now
  give each worktree its own build directory with `CARGO_BUILD_BUILD_DIR`.
- **Small doc mismatches.** The docs show `#[derive(Serialize)]` under `use laravel::prelude::*;`, but
  `Serialize` isn't in the prelude and needs `use serde::Serialize;`. Model examples use `i64` ids where the
  scaffold uses `u64`. The `Cargo.toml` snippets in `broadcasting.md` and `websockets.md` still say `0.1`.

None of these blocked anything.

## Run it locally

You need Rust 1.99 or later, Node 22.18 or later, and PostgreSQL. The
[`laravel` CLI](https://laravel.com/rust) is optional: without it, run `cargo run -- <command>` in place of
`laravel <command>` and `npm run dev` in place of `laravel dev`.

```sh
git clone https://github.com/LorenzoWynberg/wildspace.git
cd wildspace
npm ci
laravel key:generate   # creates .env from .env.example, with a fresh APP_KEY
```

Edit two values in `.env`:

- `DATABASE_URL`: your local Postgres, for example `postgres://postgres@127.0.0.1/wildspace`.
- `REVERB_APP_SECRET`: any secret, for example the output of `openssl rand -hex 32`. Both the app and Reverb
  refuse to start without it.

```sh
laravel migrate        # offers to create the database if it doesn't exist
laravel dev            # the app on :8000, a queue worker and Vite
```

In a second terminal, start the WebSocket server:

```sh
laravel reverb:start   # Reverb on :8080
```

Open <http://localhost:8000>. To see a second player, open a different browser or a private window. Two tabs
in one browser share one guest, so they won't see each other. Without Reverb the valley still works: the
badge reads offline and plants sync through a 20 s poll.

### Controls

| Key | Action |
| --- | --- |
| W / S (or ↑ / ↓) | Walk forward and back |
| A / D (or ← / →) | Turn (the camera turns with you) |
| Q / E | Move diagonally forward (with S, backward); the body leans the way you go |
| Space | Jump |
| Left-click, Tab | Select something; Tab cycles what's nearby |
| Right-click | Pet, wave, water a plant or catch a bug, depending on what's selected |
| F | Pet an animal or shake a tree for seeds |
| 1 | Plant a seed (every fifth is a sapling) |
| 2 | Release the last bug you caught |
| Enter or / | Chat; start with `/` for an emote, `/help` lists them |
| Esc | Clear the selection or close chat |
| H | Fold or open the controls panel |
| Right mouse drag, wheel | Look around, zoom; walking on swings the camera back behind you |

On a phone or tablet the valley shows touch controls instead: a stick to walk and turn, a drag to look around,
a pinch to zoom, a tap to select, a big button that pets, waves, waters, catches or shakes, and buttons to jump,
plant, release a bug, chat and pick an emote.

### Tests and checks

```sh
cargo test             # feature tests over HTTP; needs the Postgres from .env
cargo clippy --all-targets -- -D warnings
npm run types:check
npm run check
```

GitHub Actions runs the same checks on every pull request (`.github/workflows/ci.yml`).

## Where things live

| Path | What it is |
| --- | --- |
| `resources/js/world/` | The Three.js client: terrain, sky, critters, animals, plants, bugs, input and targeting |
| `resources/js/world/net/` | Guest sign-up, the world snapshot, Echo and the sync loop |
| `resources/js/world/social/` | Chat bubbles, the chat log and emotes |
| `resources/views/world.html` | The page; `vite.config.ts` also renders it to the static `index.html` for Vercel |
| `src/routes/` | `api.rs` (the API), `channels.rs` (presence auth) and `web.rs` (`/`) |
| `src/models/` | `Guest`, `Plant` (growth on read) and `Bug` |
| `src/events/` | `PlantPlanted`, `PlantWatered` and `BugReleased`, and the broadcast helper |
| `tests/` | Feature tests: guests, plants, world, bugs, channels, broadcasts, throttle |
| `art/` | Blender scripts that build the critter and the animals, with preview sheets |
| `resources/models/` | The glTF models the game loads |

## Deploy

`render.yaml` and `vercel.json` describe production. Secrets are entered in the dashboards and never committed.

1. **Neon:** create a free project in AWS eu-central-1 (Frankfurt) and copy the direct (unpooled) connection
   string.
2. **`APP_KEY`:** generate one with `laravel key:generate --show`. It goes on both Render services.
3. **Render:** create a Blueprint from `render.yaml`. It creates `wildspace-app` and `wildspace-reverb`, both
   free Docker services in Frankfurt. Enter `APP_KEY` on both and `DATABASE_URL` on the app. Render generates
   the Reverb secret, and the app reads it from the Reverb service. The app migrates on boot.
4. **Vercel:** import the repo. `vercel.json` builds the static page into `public/`. Set the build variables
   `VITE_REVERB_APP_KEY`, `VITE_REVERB_HOST` (the Reverb service's host), `VITE_REVERB_PORT=443` and
   `VITE_REVERB_SCHEME=https`.
5. **Check:** `curl -i https://<your-vercel-url>/api/version` returns 200. Then open the page on two networks:
   plants are shared and the badge goes online.

If Render assigns different hostnames, update `REVERB_HOST` in `render.yaml` and both rewrites in
`vercel.json`.

## Docs

| File | What it covers |
| --- | --- |
| [docs/architecture.md](docs/architecture.md) | How v1 is built and hosted, its API and realtime contract, and the longer-term server plan |
| [docs/v1-cozy-sim.md](docs/v1-cozy-sim.md) | What v1 is: scope, what shipped, what's next |
| [docs/vision-mmorpg.md](docs/vision-mmorpg.md) | The long-term idea: an MMORPG on a hand-made continent, parked until v1 is fun |

## Credits

- The critter's skeleton and its library clips come from [Quaternius](https://quaternius.com)' Universal
  Animation Library 1 and 2 (CC0). The chibi body, its weights and the hand-keyed emotes are built by
  `art/critter/build_critter.py`. See [art/critter/README.md](art/critter/README.md).
- The farm animals and Biscuit are [Quaternius](https://quaternius.com)' Low Poly Animated Animals (CC0),
  re-tinted and compacted by `art/animals/build_animals.py`. See [art/animals/README.md](art/animals/README.md).
- Fredoka and Nunito are bundled through [Fontsource](https://fontsource.org) (SIL Open Font License).
