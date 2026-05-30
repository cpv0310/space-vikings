# Space Vikings

A vector/wireframe space game (Asteroids-style line graphics) in a single `index.html` — plain HTML + Canvas 2D, **no build step, no dependencies**.

You're a space viking raiding shipping lanes in an open 10×10 world: destroy unarmed transports, steal their cargo and prisoners with a tractor beam, fight off the police escorting them, and haul the loot back to a station for points.

## Play

Serve the folder and open it in a browser (serving over http avoids `file://` restrictions):

```sh
python3 -m http.server 8000 --bind 127.0.0.1
# then open http://127.0.0.1:8000/index.html
```

Or just open `index.html` directly in a browser.

## Controls

| Keys | Action |
|------|--------|
| `←` / `→` | Rotate |
| `↑` | Thrust (momentum — no instant stop) |
| `↓` | Raise shield (drains battery; absorbs enemy fire) |
| `A` / `D` | Cycle locked target |
| `Q` | Lock the nearest hostile |
| `W` | Beam laser |
| `S` | Photon torpedo (homing) |
| `X` | Toggle tractor beam (capture loot / tow asteroids) |

## The loop

- **Raid** transports — destroy one and it drops escape pods and/or cargo containers.
- **Tractor** (`X`) the loot: pods become prisoners, cargo goes in the hold, asteroids tow behind you on a tether.
- **Survive** the police, who chase and fire beam lasers — raise your shield (`↓`) to absorb hits, or your hull takes the damage.
- **Deliver** at a station (auto-banks on docking) for **score** — ore 25, cargo 60, prisoners 100. The central **home station** also repairs your hull.

The minimap (top-right) shows the whole world, your ship, and all stations.

## Develop

Everything lives in the inline `<script>` of `index.html`. Game-feel constants are in the `TUNING` object at the top.

```sh
node test/logic.test.js   # headless logic tests — runs the real update() loop against stubbed browser globals
```

The render smoke test and the interactive `test/drive*.mjs` CDP drivers are described in `CLAUDE.md`.

## License

[MIT](LICENSE) © Chris Van Dyke
