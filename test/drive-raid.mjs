// Drives a live raid in headless Chrome to verify the new entities on screen:
// a transport + police escort spawn, the police fire on the player (hull drops),
// the player kills the transport, loot drops, and the tractor stores it.
import { writeFileSync } from "node:fs";
const URL = "file://" + process.cwd() + "/index.html";
const PORT = 9223, OUT = process.cwd() + "/test";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let ver;
for (let i = 0; i < 50; i++) {
  try { ver = await (await fetch(`http://localhost:${PORT}/json/version`)).json(); break; }
  catch { await sleep(100); }
}
const ws = new WebSocket(ver.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0; const pending = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
const send = (method, params = {}, sessionId) => new Promise((res) => {
  const myId = ++id; pending.set(myId, (m) => res(m.result ?? m.error));
  ws.send(JSON.stringify({ id: myId, method, params, sessionId }));
});

const { targetId } = await send("Target.createTarget", { url: "about:blank" });
const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
await send("Page.enable", {}, sessionId);
await send("Runtime.enable", {}, sessionId);
await send("Page.navigate", { url: URL }, sessionId);
await sleep(800);

const VK = { KeyA: 65, KeyD: 68, KeyW: 87, KeyS: 83, KeyX: 88, ArrowUp: 38, ArrowDown: 40 };
const KEYNAME = { KeyA: "a", KeyD: "d", KeyW: "w", KeyS: "s", KeyX: "x", ArrowUp: "ArrowUp", ArrowDown: "ArrowDown" };
const key = (type, code) => send("Input.dispatchKeyEvent", { type, code, key: KEYNAME[code], windowsVirtualKeyCode: VK[code], nativeVirtualKeyCode: VK[code] }, sessionId);
async function tap(code) { await key("keyDown", code); await sleep(30); await key("keyUp", code); }

async function evaluate(expr) {
  const { result } = await send("Runtime.evaluate", { expression: expr, returnByValue: true }, sessionId);
  return result.value;
}
const state = async () => JSON.parse(await evaluate(`(()=>{const g=globalThis.__game,t=g.getTarget();
  const c=k=>g.targets.filter(x=>x.alive&&x.kind===k).length;
  return JSON.stringify({lock:t&&t.kind, hull:Math.round(g.ship.hull), cargo:g.ship.cargo, prisoners:g.ship.prisoners,
    transports:c('transport'), police:c('police'), pods:c('pod'), crates:c('cargo')});})()`));
async function shot(name) {
  const { data } = await send("Page.captureScreenshot", { format: "png" }, sessionId);
  writeFileSync(`${OUT}/${name}.png`, Buffer.from(data, "base64"));
  console.log("  saved", name + ".png");
}
const log = async (l) => console.log(l, JSON.stringify(await state()));

// --- set up a deterministic raid scene -----------------------------------
console.log("1) stage a transport + a police escort in view");
await evaluate(`(()=>{const g=globalThis.__game;
  g.setAutoSpawn(false);
  g.targets.length = 0;                         // clear asteroids for a clean shot
  g.spawnTransport();
  const tr = g.targets.find(t=>t.kind==='transport');
  tr.x=300; tr.y=200; tr.vx=18; tr.vy=0; tr.loot={pod:1,cargo:1}; // guarantee both loot types
  for(let i=g.targets.length-1;i>=0;i--) if(g.targets[i].kind==='police') g.targets.splice(i,1);
  g.spawnPolice(tr);
  const pol=g.targets.find(t=>t.kind==='police'); pol.x=540; pol.y=330; pol.cool=0.3;
  return true;})()`);
await sleep(1600);                              // let police open fire on the player
await log("   scene:"); await shot("raid-1-lanes");

// --- lock the transport and torpedo it ------------------------------------
console.log("2) lock the transport and hit it with a photon torpedo");
for (let i = 0; i < 8; i++) { await tap("KeyD"); if ((await state()).lock === "transport") break; }
await log("   locked:");
await tap("KeyS");                              // torpedo one-shots a 120hp freighter (150 dmg)
await sleep(900);
await log("   after kill:"); await shot("raid-2-wreck");

// --- grab the loot it dropped ---------------------------------------------
console.log("3) lock a loot drop and tractor it in");
for (let i = 0; i < 10; i++) { const s = await state(); if (s.lock === "pod" || s.lock === "cargo") break; await tap("KeyD"); }
await tap("KeyX");
await sleep(1600);
await log("   stored:"); await shot("raid-3-loot");

await send("Target.closeTarget", { targetId });
ws.close();
console.log("done");
process.exit(0);
