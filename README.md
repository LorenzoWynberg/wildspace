# Wildspace

A shared little 3D world that people tend together, in the browser.

- **Wildspace v1** is a cozy, combat-free multiplayer simulator in one valley,
  Hearthmeadow. You garden, catch bugs and play with friendly animals. Its other
  purpose is to try out [Laravel Rust](https://laravel.com) for real.
- **Future Wildspace** is an MMORPG on a hand-made continent, a mix of
  Minecraft, WoW and RuneScape. It is parked until v1 is fun.

## Docs

| File | What it covers |
| --- | --- |
| [docs/v1-cozy-sim.md](docs/v1-cozy-sim.md) | What v1 is: scope, mechanics in and out, done-when |
| [docs/architecture.md](docs/architecture.md) | Stack, who owns which data, where worlds run |
| [docs/vision-mmorpg.md](docs/vision-mmorpg.md) | The long-term MMORPG: continent, skills, combat, building, PvP |

The live, editable plan is also kept as a doc:
[Wildspace — game plan](https://claude.ai/artifact/ReVsDwPnpFaoFQiYVTX2gG).

## Prototype

`prototype/index.html` is a single-file Three.js look-and-feel prototype.
It loads Three.js from a CDN; serve the folder and open it:

```sh
cd prototype && python3 -m http.server 8765
# open http://localhost:8765
```

Controls: W/S walk, A/D turn, Q/E strafe, Space jump, left-click targets,
right-click interacts, F interacts, 1 plants, 2 releases bugs.

The prototype predates the v1 scope cut and still has combat, hearts, wolves
and a lion. Those go before v1 ships.
