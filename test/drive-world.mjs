// Verify the world-space camera + minimap live: fly the ship away from home
// base and confirm the camera pans (station leaves view) and the minimap marker
// tracks, then spawn transports and confirm they show on the minimap.
import { writeFileSync } from "node:fs";
const URL = "file://" + process.cwd() + "/index.html";
const PORT = 9224, OUT = process.cwd() + "/test";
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

const VK = { ArrowUp: 38, ArrowRight: 39 };
const KEYNAME = { ArrowUp: "ArrowUp", ArrowRight: "ArrowRight" };
const key = (type, code) => send("Input.dispatchKeyEvent", { type, code, key: KEYNAME[code], windowsVirtualKeyCode: VK[code], nativeVirtualKeyCode: VK[code] }, sessionId);
async function hold(codes, ms) {
  for (const c of codes) await key("rawKeyDown", c);
  await sleep(ms);
  for (const c of codes) await key("keyUp", c);
}
const evaluate = async (expr) => (await send("Runtime.evaluate", { expression: expr, returnByValue: true }, sessionId)).result.value;
const state = async () => JSON.parse(await evaluate(`(()=>{const g=globalThis.__game;
  return JSON.stringify({sx:Math.round(g.ship.x), sy:Math.round(g.ship.y),
    camx:Math.round(g.camera.x), camy:Math.round(g.camera.y),
    transports:g.targets.filter(t=>t.alive&&t.kind==='transport').length});})()`));
async function shot(name) {
  const { data } = await send("Page.captureScreenshot", { format: "png" }, sessionId);
  writeFileSync(`${OUT}/${name}.png`, Buffer.from(data, "base64"));
  console.log("  saved", name + ".png");
}
const log = async (l) => console.log(l, JSON.stringify(await state()));

console.log("1) docked at home base");
await log("   state:"); await shot("world-1-home");

console.log("2) thrust up+right for a few seconds — camera should follow");
await hold(["ArrowUp", "ArrowRight"], 600);   // turn toward up-right while thrusting
await hold(["ArrowUp"], 2600);                // then thrust along that heading
await log("   moved:"); await shot("world-2-flying");

console.log("3) spawn transports and confirm they appear on the minimap");
await evaluate(`(()=>{const g=globalThis.__game; for(let i=0;i<3;i++) g.spawnTransport(); return true;})()`);
await sleep(400);
await log("   lanes:"); await shot("world-3-traffic");

await send("Target.closeTarget", { targetId });
ws.close();
console.log("done");
process.exit(0);
