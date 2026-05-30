"use strict";
// Headless logic test: runs the game's REAL update() loop with stubbed
// browser globals, then asserts on shield/battery/movement behavior.
const fs = require("fs");
const vm = require("vm");
const path = require("path");

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];

// Strip the rAF bootstrap so the loop never auto-runs; we drive update() by hand.
let body = script.replace(/requestAnimationFrame\(frame\);\s*$/, "");

// --- stub browser globals -------------------------------------------------
const noop = () => {};
const fakeCtx = new Proxy({}, { get: () => noop });
const fakeEl = {
  getContext: () => fakeCtx,
  set textContent(_) {}, get textContent() { return ""; },
  width: 0, height: 0,
};
const ctxGlobals = {
  document: { getElementById: () => fakeEl },
  window: {
    innerWidth: 800, innerHeight: 600, devicePixelRatio: 1,
    addEventListener: noop,
  },
  performance: { now: () => 0 },
  requestAnimationFrame: noop,
  Math, Object, console,
};

// index.html exposes its closure state via `globalThis.__game = {...}` at the
// end of the script; we read that out of the vm context after running it.
vm.createContext(ctxGlobals);
vm.runInContext(body, ctxGlobals);
const game = ctxGlobals.__game;
if (!game) throw new Error("index.html did not set globalThis.__game — export hook missing?");
const {
  update, resetShip, killPlayer, ship, TUNING, keys,
  targets, spawnTargets, cycleTarget, getTarget, damageTarget, fireLaser, fireTorpedo, torpedoes,
  toggleTractor, targetClosestHostile, stations, spawnStations,
  spawnTransport, spawnPolice, spawnPod, spawnCargo, setAutoSpawn,
} = game;
const WORLD = game.WORLD;
const {
  UPGRADES, upgradeCost, upLevel, buyUpgrade, buyUpgradeSlot, shipRank,
  effThrust, effMaxSpeed, effLaserDamage, effTorpedoDamage,
  effRepairRate, effHullRegen, effBatteryMax, effShieldHitDrain,
} = game;

// Keep the field deterministic across the suite — no surprise transports
// drifting in from the auto-spawner while we sim seconds at a time.
setAutoSpawn(false);

// cycle the lock until the located target is of the given kind (or give up)
function lockKind(kind) {
  for (let i = 0; i < targets.length + 1; i++) {
    cycleTarget(1);
    const t = getTarget();
    if (t && t.kind === kind) return t;
  }
  return null;
}

// --- tiny assert framework ------------------------------------------------
let pass = 0, fail = 0;
function approx(a, b, eps, msg) {
  if (Math.abs(a - b) <= eps) { pass++; console.log("  ✓ " + msg + ` (${a.toFixed(2)} ≈ ${b})`); }
  else { fail++; console.log("  ✗ " + msg + ` — got ${a.toFixed(2)}, expected ~${b}`); }
}
function ok(cond, msg) {
  if (cond) { pass++; console.log("  ✓ " + msg); }
  else { fail++; console.log("  ✗ " + msg); }
}
// advance `seconds` of sim in fixed 1/120 steps (matches game STEP)
function sim(seconds) {
  const step = 1 / 120;
  let t = 0;
  while (t < seconds - 1e-9) { update(step); t += step; }
}
function clearKeys() { for (const k in keys) delete keys[k]; }

// --- tests ----------------------------------------------------------------
console.log("Shield drains battery 5/sec while held (↓):");
resetShip(); clearKeys();
keys.ArrowDown = true;
sim(1.0);
approx(ship.battery, 95, 0.2, "battery after 1s of shielding");
ok(ship.shielding === true, "shield reported active");

console.log("\nBattery charges 2/sec while shield off:");
resetShip(); clearKeys();
ship.battery = 50;
sim(1.0);
approx(ship.battery, 52, 0.2, "battery after 1s idle");
ok(ship.shielding === false, "shield reported inactive");

console.log("\nBattery clamps at max (no overcharge):");
resetShip(); clearKeys();
ship.battery = 99;
sim(5.0);
approx(ship.battery, TUNING.batteryMax, 0.001, "battery clamped to batteryMax");

console.log("\nLockout: shield cuts out at empty and won't re-raise:");
resetShip(); clearKeys();
ship.battery = 0.5;
keys.ArrowDown = true;
sim(0.2); // 0.5 battery / 5 per sec = 0.1s to empty
ok(ship.shieldLockout === true, "lockout engaged once drained");
ok(ship.shielding === false, "shield NOT active while held empty (no flicker)");
ok(ship.battery < TUNING.shieldRecharge, "battery below recharge threshold");

console.log("\nLockout clears only after reaching shieldRecharge threshold:");
clearKeys();              // release S
ship.battery = 0;         // clean baseline, lockout still set
// charge to just BELOW threshold — should remain locked out
const tNear2 = (TUNING.shieldRecharge - 1) / TUNING.batteryCharge;
sim(tNear2);
ok(ship.battery < TUNING.shieldRecharge, `battery just below threshold (${ship.battery.toFixed(2)})`);
ok(ship.shieldLockout === true, "still locked out below threshold");
sim(2.0);                 // push past threshold
ok(ship.battery >= TUNING.shieldRecharge, "battery reached threshold");
ok(ship.shieldLockout === false, "lockout cleared at/after threshold");
// and the shield can now actually re-raise
keys.ArrowDown = true;
sim(1 / 60);
ok(ship.shielding === true, "shield re-engages after recovery");

console.log("\nThrust accelerates; drag + speed cap behave:");
resetShip(); clearKeys();
keys.ArrowUp = true;
sim(0.5);
const speed = Math.hypot(ship.vx, ship.vy);
ok(speed > 0, `ship gained speed (${speed.toFixed(0)} px/s)`);
ok(speed <= TUNING.maxSpeed + 1, "speed within cap");
keys.ArrowUp = false;
const before = Math.hypot(ship.vx, ship.vy);
sim(1.0);
const after = Math.hypot(ship.vx, ship.vy);
ok(after < before, `drag slows ship when coasting (${before.toFixed(0)} → ${after.toFixed(0)})`);

console.log("\nWorld is bounded — ship clamps at the edges (no wrap):");
resetShip(); clearKeys();
ship.x = WORLD.w - 5; ship.vx = 1000; ship.vy = 0;
sim(0.5);
ok(ship.x <= WORLD.w && ship.x > WORLD.w - 50, `x clamped at world edge (${ship.x.toFixed(0)})`);
ok(ship.vx === 0, "velocity into the wall is killed");
ship.x = 5; ship.vx = -1000;
sim(0.5);
ok(ship.x >= 0, `x clamped at world origin (${ship.x.toFixed(0)})`);

console.log("\nTargeting: A/D cycle locks a target:");
resetShip(); clearKeys(); spawnTargets();
ok(getTarget() === null, "no lock initially");
cycleTarget(1);
ok(getTarget() !== null && getTarget().alive, "next-target locks first live target");
const first = getTarget();
cycleTarget(1);
ok(getTarget() !== first, "cycling advances to a different target");
cycleTarget(-1);
ok(getTarget() === first, "reverse cycling returns to previous target");

console.log("\nBeam laser damages the locked target:");
spawnTargets();
cycleTarget(1);
const tL = getTarget();
const hp0 = tL.hp;
fireLaser();
approx(tL.hp, hp0 - TUNING.laserDamage, 0.001, "hp drops by laserDamage");

console.log("\nEnough laser hits destroy a target and clear the lock:");
spawnTargets();
cycleTarget(1);
const tK = getTarget();
let shots = 0;
while (tK.alive && shots < 100) { fireLaser(); shots++; }
ok(!tK.alive, `target destroyed after ${shots} laser hits`);
ok(getTarget() === null, "lock cleared when target destroyed");

console.log("\nPhoton torpedo spawns, homes, and destroys the target:");
resetShip(); spawnTargets();
cycleTarget(1);
const tT = getTarget();
ship.x = tT.x - 200; ship.y = tT.y;   // close enough for the torpedo to reach in-world
fireTorpedo();
ok(torpedoes.length === 1, "torpedo spawned");
sim(4.0); // give it time to reach and detonate
ok(!tT.alive, "torpedo destroyed its target");
ok(torpedoes.length === 0, "torpedo consumed on impact");

console.log("\nFiring with no lock is a safe no-op:");
spawnTargets();
targets.forEach(t => t.alive = false); // wipe all targets
cycleTarget(1);                        // can't lock anything
ok(getTarget() === null, "no lock when all targets dead");
const tCount = torpedoes.length;
fireLaser(); fireTorpedo();
ok(torpedoes.length === tCount, "no torpedo created without a lock");

console.log("\nTractor beam stores an escape pod as prisoners:");
resetShip(); clearKeys(); spawnTargets(); spawnStations();
spawnPod(400, 300, 2);                    // loot now drops from kills; place one to grab
const pod = lockKind("pod");
ok(pod !== null, "locked an escape pod");
pod.vx = 0; pod.vy = 0;                    // stop drift so positions are deterministic
ship.x = pod.x + 100; ship.y = pod.y;     // within range (340), beyond capture (40)
const pris0 = ship.prisoners;
toggleTractor();
ok(ship.tractor === pod, "beam engaged on the pod");
sim(2.0);
ok(ship.prisoners === pris0 + pod.count, `prisoners stored (+${pod.count})`);
ok(!pod.alive, "pod removed from the field once captured");
ok(ship.tractor === null, "beam releases after capture");
ok(getTarget() === null, "lock cleared when the captured pod leaves the field");

console.log("\nEscape pods are capture-only — weapons can't fire at them:");
resetShip(); clearKeys(); spawnTargets(); spawnStations();
spawnPod(400, 300, 1);
const safePod = lockKind("pod");
ok(safePod !== null, "locked an escape pod");
const beamCount = game.beams.length, torpCount = torpedoes.length;
fireLaser();
fireTorpedo();
ok(game.beams.length === beamCount, "laser does not fire at a pod");
ok(torpedoes.length === torpCount, "torpedo does not fire at a pod");
ok(safePod.alive, "pod is unharmed");

console.log("\nTractor beam tethers an asteroid for towing:");
resetShip(); clearKeys(); spawnTargets(); spawnStations();
const rock = lockKind("asteroid");
ok(rock !== null, "locked an asteroid");
ship.x = rock.x + 120; ship.y = rock.y;
toggleTractor();
sim(2.0);
ok(ship.towed === rock, "asteroid is now towed");
ok(ship.tractor === null, "beam releases once tethered");

console.log("\nTowed asteroid stays within leash length as the ship moves:");
ship.x += 200;                            // jump the ship away
sim(1.0);                                 // leash should reel the rock back in
const leash = Math.hypot(rock.x - ship.x, rock.y - ship.y);
ok(leash <= TUNING.tetherDist + 2, `towed rock held near leash length (${leash.toFixed(0)}px)`);

console.log("\nOut-of-range target cannot be grabbed:");
resetShip(); clearKeys(); spawnTargets(); spawnStations();
const far = lockKind("asteroid");
far.x = WORLD.w / 2; far.y = WORLD.h / 2;   // interior, so clamping can't shorten the gap
ship.x = far.x + TUNING.tractorRange + 50; ship.y = far.y;
toggleTractor();
ok(ship.tractor === null, "beam refuses to engage beyond tractorRange");

console.log("\nStation dropoff banks towed ore and stored prisoners:");
resetShip(); clearKeys(); spawnTargets(); spawnStations();
// set up a carried payload directly, then dock
const someRock = targets.find(t => t.kind === "asteroid");
ship.towed = someRock; someRock.tethered = true;
ship.prisoners = 3;
ship.x = stations[0].x; ship.y = stations[0].y;   // inside dock radius
sim(1 / 60);
ok(ship.delivered.ore === 1, "towed ore delivered");
ok(ship.towed === null, "tow released at the station");
ok(ship.delivered.prisoners === 3, "prisoners delivered");
ok(ship.prisoners === 0, "cargo module emptied of prisoners");

console.log("\nTractor toggles off on a second press:");
resetShip(); clearKeys(); spawnTargets(); spawnStations();
const tog = lockKind("asteroid");
ship.x = tog.x + 100; ship.y = tog.y;
toggleTractor();
ok(ship.tractor === tog, "first press engages");
toggleTractor();
ok(ship.tractor === null, "second press disengages");

console.log("\nTractor beam stores a cargo container in the hold:");
resetShip(); clearKeys(); spawnTargets(); spawnStations();
spawnCargo(400, 300, 2);
const crate = lockKind("cargo");
ok(crate !== null, "locked a cargo container");
crate.vx = 0; crate.vy = 0;
ship.x = crate.x + 100; ship.y = crate.y;
toggleTractor();
sim(2.0);
ok(ship.cargo === 2, `cargo stored in hold (got ${ship.cargo})`);
ok(!crate.alive, "container removed from the field once captured");

console.log("\nStation dropoff banks stolen cargo too:");
resetShip(); clearKeys(); spawnTargets(); spawnStations();
ship.cargo = 4;
ship.x = stations[0].x; ship.y = stations[0].y;
sim(1 / 60);
ok(ship.delivered.cargo === 4, "cargo delivered");
ok(ship.cargo === 0, "hold emptied of cargo");

console.log("\nA destroyed transport drops loot (pod and/or cargo):");
resetShip(); clearKeys(); spawnTargets(); setAutoSpawn(false);
spawnTransport();                          // may also spawn an escort; find the freighter
const transport = targets.find(t => t.kind === "transport");
ok(transport && transport.hp === TUNING.transportHp, "transport spawned with full hull");
const lootCount = transport.loot.pod + transport.loot.cargo;
damageTarget(transport, TUNING.transportHp);  // blow it up
ok(!transport.alive, "transport destroyed");
const loot = targets.filter(t => t.alive && (t.kind === "pod" || t.kind === "cargo"));
ok(loot.length >= 1, `wreck left ${loot.length} loot item(s) behind`);

console.log("\nTransports are unarmed — they never fire a beam:");
resetShip(); clearKeys(); spawnTargets();
targets.length = 0;
spawnTransport();
// remove any escort so only the transport remains
for (const t of targets) if (t.kind === "police") t.alive = false;
const beams0 = game.beams.length;
ship.x = targets.find(t => t.kind === "transport").x;  // sit right on it
ship.y = targets.find(t => t.kind === "transport").y;
sim(3.0);
ok(game.beams.length === beams0, "no beams fired by the transport");

console.log("\nPolice fire chips the hull and can destroy the ship:");
resetShip(); clearKeys(); spawnTargets();
targets.length = 0;
const tr = { kind: "transport", x: 400, y: 300, r: 24, angle: 0, spin: 0,
  vx: 0, vy: 0, hp: 999, maxHp: 999, alive: true, shape: [], loot: { pod: 0, cargo: 0 } };
targets.push(tr);
spawnPolice(tr);
ship.x = 420; ship.y = 300;                // right next to the escort
const hull0 = ship.hull;
sim(3.0);                                  // police should get several shots off
ok(ship.hull < hull0 || ship.deaths > 0, `hull took damage (${hull0} → ${ship.hull}, deaths ${ship.deaths})`);

console.log("\nRaised shield absorbs police fire (battery instead of hull):");
resetShip(); clearKeys(); spawnTargets();
targets.length = 0;
targets.push(tr); tr.alive = true;
spawnPolice(tr);
keys.ArrowDown = true;                      // shield up
ship.x = 420; ship.y = 300;
const hullS = ship.hull;
sim(2.0);
ok(ship.hull === hullS, "hull untouched while shielded");
ok(ship.battery < TUNING.batteryMax, "battery drained absorbing hits");
clearKeys();

console.log("\nTransport that leaves the ship's view despawns (it got away):");
resetShip(); clearKeys(); spawnTargets();
targets.length = 0;
const runner = { kind: "transport", x: ship.x + 700, y: ship.y, r: 24, angle: 0, spin: 0,
  vx: 300, vy: 0, hp: 100, maxHp: 100, alive: true, shape: [], loot: { pod: 1, cargo: 0 } };
targets.push(runner);
sim(1 / 60);
ok(runner.alive, "transport still present while near the ship");
sim(2.0);                                   // drift it well clear of the ship's view
ok(!runner.alive, "transport despawned once well clear of the ship");
const escapedLoot = targets.filter(t => t.kind === "pod").length;
ok(escapedLoot === 0, "an escaped transport drops no loot");

console.log("\nDelivered loot scores points (ore + cargo + prisoners):");
resetShip(); clearKeys(); spawnTargets(); spawnStations();
setAutoSpawn(false);
const rockS = targets.find(t => t.kind === "asteroid");
ship.towed = rockS; rockS.tethered = true;     // 1 ore
ship.cargo = 2;                                 // 2 cargo
ship.prisoners = 3;                             // 3 prisoners
ship.x = stations[0].x; ship.y = stations[0].y;
ok(ship.score === 0, "score starts at zero");
sim(1 / 60);
const expected = TUNING.scoreOre + 2 * TUNING.scoreCargo + 3 * TUNING.scorePrisoner;
ok(ship.score === expected, `score = ${expected} (1×ore + 2×cargo + 3×prisoners), got ${ship.score}`);

console.log("\nScore accumulates across drop-offs and survives death:");
ship.cargo = 1;                                 // dock again with one more crate
sim(1 / 60);
ok(ship.score === expected + TUNING.scoreCargo, "second dropoff adds to the running total");
const banked = ship.score;
killPlayer();
ok(ship.score === banked, "score persists through a death (only the carried haul is lost)");

console.log("\nDocking empty-handed scores nothing:");
resetShip(); clearKeys(); spawnStations();
ship.x = stations[0].x; ship.y = stations[0].y;
sim(0.5);
ok(ship.score === 0, "no points for an empty hold");

console.log("\nHome station repairs the hull 5/sec while docked:");
resetShip(); clearKeys(); spawnTargets(); spawnStations();
setAutoSpawn(false);
ship.hull = 50;
ship.x = stations[0].x; ship.y = stations[0].y;   // sit in home base
sim(2.0);
approx(ship.hull, 60, 0.3, "hull repaired ~10 over 2s (5/sec)");
ok(ship.repairing === true, "repairing flag set at home");

console.log("\nHull repair clamps at max:");
ship.hull = TUNING.hullMax - 1;
sim(3.0);
approx(ship.hull, TUNING.hullMax, 0.001, "hull clamped to hullMax");
ok(ship.repairing === false, "not flagged repairing once full");

console.log("\nOutpost stations do NOT repair (home only):");
resetShip(); clearKeys(); spawnStations();
ship.hull = 50;
ship.x = stations[1].x; ship.y = stations[1].y;   // a non-home station
sim(2.0);
approx(ship.hull, 50, 0.001, "hull unchanged at an outpost station");
ok(ship.repairing === false, "not repairing away from home");

console.log("\nQ targets the closest hostile (ignores loot/rocks):");
resetShip(); clearKeys(); spawnTargets();
targets.length = 0;
ship.x = 5000; ship.y = 5000;
// a near asteroid + pod (non-hostile), a far police, a near transport
targets.push({ kind: "asteroid", x: 5030, y: 5000, r: 20, hp: 50, maxHp: 50, alive: true, angle: 0, spin: 0, shape: [] });
spawnPod(5040, 5000, 1);
const nearShip = { kind: "transport", x: 5120, y: 5000, r: 24, angle: 0, spin: 0, vx: 0, vy: 0, hp: 120, maxHp: 120, alive: true, shape: [], loot: { pod: 0, cargo: 0 } };
const farShip = { kind: "police", x: 5600, y: 5000, r: 16, angle: 0, spin: 0, vx: 0, vy: 0, hp: 80, maxHp: 80, alive: true, cool: 0, shape: [] };
targets.push(nearShip, farShip);
targetClosestHostile();
ok(getTarget() === nearShip, "locked the nearest enemy ship, not the closer rock/pod");

console.log("\nQ with no hostiles keeps the current lock (safe no-op):");
resetShip(); clearKeys();
targets.length = 0;
const onlyRock = { kind: "asteroid", x: 5030, y: 5000, r: 20, hp: 50, maxHp: 50, alive: true, angle: 0, spin: 0, shape: [] };
targets.push(onlyRock);
cycleTarget(1);                            // lock the rock
ok(getTarget() === onlyRock, "rock locked");
targetClosestHostile();                    // no hostiles around
ok(getTarget() === onlyRock, "lock unchanged when no hostiles present");

// --- progression / upgrades ----------------------------------------------
console.log("\nDelivered loot also grants spendable credits (alongside score):");
resetShip(); clearKeys(); spawnTargets(); spawnStations(); setAutoSpawn(false);
ship.cargo = 2; ship.prisoners = 1;
ship.x = stations[0].x; ship.y = stations[0].y;
sim(1 / 60);
const earned = 2 * TUNING.scoreCargo + 1 * TUNING.scorePrisoner;
ok(ship.credits === earned, `credits = points earned (${ship.credits})`);
ok(ship.score === earned, "score earned the same amount");

console.log("\nBuying an upgrade spends credits and raises the level:");
resetShip(); clearKeys();
ship.credits = 1000;
const w0Cost = upgradeCost("weapon", 0);
ok(upLevel("weapon") === 0, "weapon starts at level 0");
ok(buyUpgrade("weapon") === true, "purchase succeeds when affordable");
ok(upLevel("weapon") === 1, "weapon now level 1");
ok(ship.credits === 1000 - w0Cost, `credits debited by cost (${w0Cost})`);

console.log("\nCan't buy what you can't afford:");
resetShip(); clearKeys();
ship.credits = 10;                          // far below any cost
ok(buyUpgrade("engine") === false, "purchase fails when too poor");
ok(upLevel("engine") === 0, "engine level unchanged");
ok(ship.credits === 10, "credits untouched on failed purchase");

console.log("\nUpgrade costs escalate per level and cap at max:");
resetShip(); clearKeys();
ship.credits = 1e9;                         // buy out a whole track
const track = UPGRADES.weapon;
let prevCost = 0;
for (let i = 0; i < track.max; i++) {
  const c = upgradeCost("weapon", i);
  ok(c > prevCost, `level ${i}→${i + 1} costs more than the last (${c})`);
  prevCost = c;
  ok(buyUpgrade("weapon") === true, `bought weapon level ${i + 1}`);
}
ok(upLevel("weapon") === track.max, "weapon fully maxed");
ok(buyUpgrade("weapon") === false, "can't buy past max even when rich");

console.log("\nWeapon upgrade increases laser & torpedo damage:");
resetShip(); clearKeys();
const baseLaser = effLaserDamage(), baseTorp = effTorpedoDamage();
approx(baseLaser, TUNING.laserDamage, 0.001, "base laser = TUNING at level 0");
ship.credits = 1e9; buyUpgrade("weapon");
ok(effLaserDamage() > baseLaser, `laser damage rose (${baseLaser}→${effLaserDamage().toFixed(0)})`);
ok(effTorpedoDamage() > baseTorp, `torpedo damage rose (${baseTorp}→${effTorpedoDamage().toFixed(0)})`);

console.log("\nUpgraded laser actually kills faster in the live sim:");
function shotsToKill() {                       // same fixed-HP rock each time
  targets.length = 0;
  const rock = { kind: "asteroid", x: 5000, y: 5000, r: 20, hp: 120, maxHp: 120,
    alive: true, angle: 0, spin: 0, shape: [] };
  targets.push(rock);
  cycleTarget(1);
  let n = 0;
  while (rock.alive && n < 200) { fireLaser(); n++; }
  return n;
}
resetShip(); clearKeys(); setAutoSpawn(false);
const shotsBase = shotsToKill();
resetShip(); clearKeys();
ship.credits = 1e9; buyUpgrade("weapon"); buyUpgrade("weapon");   // +60% damage
const shotsUp = shotsToKill();
ok(shotsUp < shotsBase, `upgraded laser needs fewer shots (${shotsUp} < ${shotsBase})`);

console.log("\nEngine upgrade raises thrust and top speed:");
resetShip(); clearKeys();
const t0 = effThrust(), m0 = effMaxSpeed();
ship.credits = 1e9; buyUpgrade("engine");
ok(effThrust() > t0, `thrust rose (${t0}→${effThrust().toFixed(0)})`);
ok(effMaxSpeed() > m0, `max speed rose (${m0}→${effMaxSpeed().toFixed(0)})`);

console.log("\nShield upgrade adds battery capacity and cheaper hits:");
resetShip(); clearKeys();
const cap0 = effBatteryMax(), drain0 = effShieldHitDrain();
approx(cap0, TUNING.batteryMax, 0.001, "base capacity = TUNING at level 0");
ship.credits = 1e9; buyUpgrade("shield");
ok(effBatteryMax() > cap0, `battery capacity rose (${cap0}→${effBatteryMax()})`);
ok(effShieldHitDrain() < drain0, `shield hit costs less (${drain0}→${effShieldHitDrain()})`);

console.log("\nUpgraded battery actually charges above the stock max in-sim:");
resetShip(); clearKeys();
ship.credits = 1e9; buyUpgrade("shield"); buyUpgrade("shield"); // +50 capacity
ship.battery = 0;
sim(120);                                    // plenty of time to top off
ok(ship.battery > TUNING.batteryMax, `battery exceeds stock max (${ship.battery.toFixed(0)})`);
approx(ship.battery, effBatteryMax(), 0.5, "battery clamps to upgraded capacity");

console.log("\nRepair upgrade speeds dock repair and adds passive regen:");
resetShip(); clearKeys();
const repair0 = effRepairRate();
ok(effHullRegen() === 0, "no passive regen at level 0");
ship.credits = 1e9; buyUpgrade("repair");
ok(effRepairRate() > repair0, `dock repair faster (${repair0}→${effRepairRate().toFixed(1)})`);
ok(effHullRegen() > 0, "passive hull regen unlocked");
// passive regen heals out in the field, away from any station
resetShip(); clearKeys(); spawnStations();
ship.credits = 1e9; buyUpgrade("repair"); buyUpgrade("repair");
ship.x = 5; ship.y = 5;                       // nowhere near a station
ship.hull = 40;
sim(2.0);
ok(ship.hull > 40, `hull regenerated in the field (${ship.hull.toFixed(1)})`);
ok(ship.repairing === false, "not flagged as docked-repairing");

console.log("\nUpgrades & credits survive death; full reset wipes them:");
resetShip(); clearKeys();
ship.credits = 500; buyUpgrade("weapon");
const creditsBefore = ship.credits, lvlBefore = upLevel("weapon");
killPlayer();
ok(upLevel("weapon") === lvlBefore, "upgrade level persists through death");
ok(ship.credits === creditsBefore, "credits persist through death");
resetShip();
ok(upLevel("weapon") === 0, "full reset clears upgrades");
ok(ship.credits === 0, "full reset clears credits");

console.log("\nSlot keys (1-4) map to the right upgrade track:");
resetShip(); clearKeys();
ship.credits = 1e9;
buyUpgradeSlot(1); ok(upLevel("weapon") === 1, "slot 1 buys weapons");
buyUpgradeSlot(2); ok(upLevel("engine") === 1, "slot 2 buys engines");
buyUpgradeSlot(3); ok(upLevel("shield") === 1, "slot 3 buys shields");
buyUpgradeSlot(4); ok(upLevel("repair") === 1, "slot 4 buys repair");

console.log("\nViking rank climbs with lifetime score:");
resetShip(); clearKeys();
const rank0 = shipRank();
ship.score = 100000;
ok(shipRank() !== rank0, `rank advanced from "${rank0}" to "${shipRank()}"`);

console.log(`\n${fail === 0 ? "ALL PASS" : "FAILURES"}: ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
