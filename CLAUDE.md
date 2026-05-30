# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

**Space Vikings** — a vector-based space game (Asteroids-style line/wireframe graphics) in a single `index.html`. You play a space viking raiding shipping lanes in an open world: destroy transports, steal their cargo and prisoners with a tractor beam, fight off the police that escort them, and haul the loot back to a station for points.

The whole game is one file: inline `<script>` in `index.html` (HTML + Canvas 2D, no build step, no dependencies). It started as a "flyable ship" prototype and has grown systems incrementally; keep the single-file, instant-iteration approach unless a concrete need forces otherwise.

## Tech approach

- **Single-page, no build step.** Plain HTML + JavaScript + Canvas 2D, runnable by opening the file in a browser. Avoid frameworks and bundlers — keep the loop simple and iteration instant.
- **Vector rendering.** Everything is drawn as line geometry (`moveTo`/`lineTo`/`stroke`), not sprites. Each entity's shape is a list of model-space points (`SHIP_MODEL`, `POD_MODEL`, `TRANSPORT_MODEL`, etc.), transformed (rotate/scale/translate) per frame. Keep shape data separate from render code.
- **World-space + camera.** Entities store world coordinates. The world is a bounded **10×10 grid of 1000-unit cells** (`GRID`, `CELL`, `WORLD_W`/`WORLD_H` = 10000). `render()` translates the canvas by `-camera.x/-camera.y` (camera follows the ship, clamped to world bounds) to draw the world, then resets the transform to draw screen-space overlays (gauges, minimap, HUD). The ship clamps at the world edges — no screen wrapping.
- **Fixed-timestep game loop.** `requestAnimationFrame` drives rendering; physics advances on a fixed `1/120` delta via an accumulator, so movement is frame-rate independent. `update()` (state) and `render()` (draw) are separate.
- **Physics: inertial / Newtonian.** Thrust accelerates along the ship's heading; velocity persists (momentum), no instant stop. Drag/thrust/turn rate are game-feel constants.

## Gameplay & systems

**Controls** — arrow keys are held (continuous), letter keys are edge-triggered (one action per press):
- `←`/`→` rotate · `↑` thrust · `↓` raise shield
- `A`/`D` cycle locked target · `Q` lock nearest hostile · `W` beam laser · `S` photon torpedo · `X` toggle tractor beam

**Entities** all live in the `targets[]` array, tagged by `kind` so targeting/weapons reach them uniformly:
- `asteroid` — minable rock (has `hp`); tractor → towed on a tether → delivered as **ore**.
- `pod` / `cargo` — capture-only loot (no `hp`, can't be shot); tractor stores pods as **prisoners**, cargo containers in the **hold**. They drop from destroyed transports.
- `transport` — unarmed freighter (`hp`); cruises across the view and despawns once well clear (it escaped). Dropping it spawns loot (`dropLoot`/`rollLoot`).
- `police` — armed escort (`hp`); chases the player, holds a standoff distance, and fires beam lasers. ~50% of transports spawn with one.

**Player survival** — the ship has a **hull**. Police lasers chip it; **raising the shield absorbs hits** (extra battery cost) — the shield's main purpose. Hull at 0 → explode and respawn at the home station, losing the *un-delivered* haul (banked deliveries and score persist). Sitting inside the **home station** repairs the hull (`homeRepairRate`/sec).

**Shield/battery** — shield drains the battery while held; off, it recharges. Draining to empty triggers a lockout until the battery climbs back past a threshold (prevents flicker-spamming).

**Stations & scoring** — there are several stations (`stations[]`); the first is **home** (ship spawns/respawns there, repairs hull). Flying within a station's dock radius **auto-delivers** carried loot and adds to `ship.score` (`scoreOre`/`scoreCargo`/`scorePrisoner` points). All stations bank loot; only home repairs.

**Progression & upgrades** — delivering loot grants `ship.credits` (spendable) alongside lifetime `ship.score` (drives a cosmetic viking `shipRank()`). Credits buy permanent upgrades across four tracks (`UPGRADES` config: `weapon`/`engine`/`shield`/`repair`), each with escalating per-level cost (`upgradeCost`). Keys `1`–`4` buy via `buyUpgradeSlot`; an always-visible bottom-left outfitter panel (`drawUpgradePanel`) shows levels/costs. **Upgrades feed the sim through `eff*()` accessor functions** (`effThrust`, `effLaserDamage`, `effBatteryMax`, `effRepairRate`, `effShieldHitDrain`, …) — `TUNING` stays the un-upgraded baseline; the loop reads the `eff*()` value, never the raw constant, for any upgradable stat. Credits and installed upgrade levels persist through death (`killPlayer`) like score; only a full `resetShip` (new game) wipes them.

**HUD/minimap** — top-left text HUD (sector, score, target, hull, hold, deliveries); right-edge HULL/SHLD gauges; top-right **minimap** showing the whole 10×10 world, the ship, all stations, nearby ships, and the current view box.

## Code structure (within `index.html`)

- `TUNING` — all game-feel constants in one object at the top. Adjust these constantly during design; never bury magic numbers in the loop.
- `*_MODEL` consts — model-space vector shapes.
- Input → `update(dt)` (simulation) → `render()` (draw) are distinct sections; helper draw functions per concern (`drawShip`, `drawStations`, `drawMinimap`, …).
- `globalThis.__game = {…}` at the bottom exposes closure-scoped state/functions (`ship`, `TUNING`, `targets`, `stations`, `camera`, weapon/spawn fns, `setAutoSpawn`, `WORLD`, …) so the headless test harness can drive the real loop. **When tests need new state, extend this export hook.**

## Running

No build step. To play, serve the folder and open it in Chrome (serving over http avoids `file://` restrictions):

```
python3 -m http.server 8000 --bind 127.0.0.1 --directory "$(pwd)"
google-chrome-stable --app="http://127.0.0.1:8000/index.html" --window-size=1200,800 --user-data-dir=/tmp/svplay
```

## Testing

- **Logic tests:** `node test/logic.test.js` — runs the game's real `update()` loop in Node against stubbed browser globals (canvas/DOM/rAF are no-op'd) and asserts on flight, shield/battery, weapons, targeting, tractor/loot, enemy AI, hull/damage/repair, stations, and scoring. No dependencies. The harness reads the inline `<script>` out of `index.html` and drives the sim by hand in fixed `1/120` steps, reading state from the `globalThis.__game` export hook. Tests disable the auto-spawner (`setAutoSpawn(false)`) for determinism.
- **Render smoke test:** `google-chrome-stable --headless=new --disable-gpu --virtual-time-budget=2500 --window-size=1200,800 --screenshot=test/render.png "file://$(pwd)/index.html"` — confirms the page loads and draws without runtime errors. Inspect `test/render.png`.
- **Interactive verification (optional):** `test/drive*.mjs` drive the running game in headless Chrome over the DevTools Protocol (real key events + screenshots) to confirm on-screen behavior. They connect to a Chrome started with `--remote-debugging-port`; they don't launch or kill it themselves.

## Conventions

- Keep game-feel tuning values (thrust, turn speed, drag, fire rate, score values, spawn rates, etc.) as named constants in the `TUNING` block — they get adjusted constantly and shouldn't be magic numbers in the loop.
- Separate concerns even within the single file: input handling, simulation/update, and rendering are distinct functions, not interleaved.
- New entities go in `targets[]` with a `kind`; give ships an `hp` and loot none (capture-only). Reap dead entities so the array stays bounded.
- When you add state the tests touch, extend the `globalThis.__game` export hook.
