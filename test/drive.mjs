// Drives the real game in headless Chrome over the DevTools Protocol.
// Dispatches genuine keyboard events through the live rAF loop — no internal
// pokes — then screenshots and reads back the exposed __game state.
import { writeFileSync } from "node:fs";
console.log("driver: start");
process.on("unhandledRejection", (e) => { console.error("REJECT", e); process.exit(1); });
process.on("uncaughtException", (e) => { console.error("THROW", e); process.exit(1); });

const URL = "file://" + process.cwd() + "/index.html";
const PORT = 9222;
const OUT = process.cwd() + "/test";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// wait for the debugger endpoint
let ver;
for (let i = 0; i < 50; i++) {
  try { ver = await (await fetch(`http://localhost:${PORT}/json/version`)).json(); break; }
  catch { await sleep(100); }
}
const ws = new WebSocket(ver.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));

let id = 0;
const pending = new Map();
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
};
function send(method, params = {}, sessionId) {
  const myId = ++id;
  return new Promise((res) => {
    pending.set(myId, (m) => res(m.result ?? m.error));
    ws.send(JSON.stringify({ id: myId, method, params, sessionId }));
  });
}

// open the game in a fresh tab and attach
const { targetId } = await send("Target.createTarget", { url: "about:blank" });
const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
await send("Page.enable", {}, sessionId);
await send("Runtime.enable", {}, sessionId);
await send("Page.navigate", { url: URL }, sessionId);
await sleep(800); // let it load + the loop spin up

const VK = { ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39,
             KeyA: 65, KeyD: 68, KeyW: 87, KeyS: 83, KeyX: 88 };
const KEYNAME = { ArrowUp: "ArrowUp", ArrowDown: "ArrowDown", ArrowLeft: "ArrowLeft",
                  ArrowRight: "ArrowRight", KeyA: "a", KeyD: "d", KeyW: "w", KeyS: "s", KeyX: "x" };
function keyEvent(type, code) {
  return send("Input.dispatchKeyEvent", {
    type, code, key: KEYNAME[code], windowsVirtualKeyCode: VK[code], nativeVirtualKeyCode: VK[code],
  }, sessionId);
}
async function tap(code) { await keyEvent("keyDown", code); await sleep(30); await keyEvent("keyUp", code); }
async function hold(code, ms) { await keyEvent("rawKeyDown", code); await sleep(ms); await keyEvent("keyUp", code); }

async function state() {
  const { result } = await send("Runtime.evaluate", { expression: `JSON.stringify((()=>{
    const g = globalThis.__game; const t = g.getTarget();
    return { lock: t && t.kind, prisoners: g.ship.prisoners, towing: !!g.ship.towed,
             tractor: !!g.ship.tractor, delivered: g.ship.delivered }; })())`, returnByValue: true }, sessionId);
  return JSON.parse(result.value);
}
async function shot(name) {
  const { data } = await send("Page.captureScreenshot", { format: "png" }, sessionId);
  writeFileSync(`${OUT}/${name}.png`, Buffer.from(data, "base64"));
  console.log("  saved", name + ".png");
}

const log = async (label) => console.log(label, JSON.stringify(await state()));

console.log("1) fresh load");
await log("   state:"); await shot("run-1-start");

console.log("2) cycle target with D until a POD is locked");
for (let i = 0; i < 8; i++) { await tap("KeyD"); if ((await state()).lock === "pod") break; }
await log("   state:");

console.log("3) engage tractor (X) on the pod, let it reel in");
await tap("KeyX");
await sleep(120); await shot("run-2-beam");        // beam mid-pull
await sleep(1500);
await log("   after capture:");                    // prisoners should be aboard

console.log("4) lock an asteroid and tractor it into tow");
for (let i = 0; i < 8; i++) { await tap("KeyD"); if ((await state()).lock === "asteroid") break; }
await tap("KeyX");
await sleep(1800);
await log("   towing:"); await shot("run-3-tow");

console.log("5) thrust UP toward the station (dead ahead) and dock");
await hold("ArrowUp", 1500);
await sleep(1500); // coast in
await log("   docked:"); await shot("run-4-delivered");

await send("Target.closeTarget", { targetId });
ws.close();
console.log("done");
process.exit(0);
