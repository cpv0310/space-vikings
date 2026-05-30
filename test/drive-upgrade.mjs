// Drives the real game in headless Chrome over the DevTools Protocol to
// exercise the progression system: earn credits by delivering loot at the home
// station, then buy an upgrade with a genuine number-key press and confirm the
// credit debit + level-up land. Connects to a Chrome already started with
// --remote-debugging-port (this script doesn't launch or kill it).
import { writeFileSync } from "node:fs";
console.log("driver: start");
process.on("unhandledRejection", (e) => { console.error("REJECT", e); process.exit(1); });
process.on("uncaughtException", (e) => { console.error("THROW", e); process.exit(1); });

const URL = "file://" + process.cwd() + "/index.html";
const PORT = 9222;
const OUT = process.cwd() + "/test";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

const { targetId } = await send("Target.createTarget", { url: "about:blank" });
const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
await send("Page.enable", {}, sessionId);
await send("Runtime.enable", {}, sessionId);
await send("Page.navigate", { url: URL }, sessionId);
await sleep(800);

// number keys 1-4 buy upgrades
const VK = { Digit1: 49, Digit2: 50, Digit3: 51, Digit4: 52 };
const KEYNAME = { Digit1: "1", Digit2: "2", Digit3: "3", Digit4: "4" };
function keyEvent(type, code) {
  return send("Input.dispatchKeyEvent", {
    type, code, key: KEYNAME[code], windowsVirtualKeyCode: VK[code], nativeVirtualKeyCode: VK[code],
  }, sessionId);
}
async function tap(code) { await keyEvent("keyDown", code); await sleep(40); await keyEvent("keyUp", code); }

async function evalJS(expr) {
  const { result } = await send("Runtime.evaluate", { expression: expr, returnByValue: true }, sessionId);
  return result.value;
}
async function progression() {
  return JSON.parse(await evalJS(`JSON.stringify((()=>{
    const g = globalThis.__game, s = g.ship;
    return { rank: g.shipRank(), score: s.score, credits: s.credits,
             upgrades: s.upgrades, laser: g.effLaserDamage(),
             cargo: s.cargo, prisoners: s.prisoners }; })())`));
}
async function shot(name) {
  const { data } = await send("Page.captureScreenshot", { format: "png" }, sessionId);
  writeFileSync(`${OUT}/${name}.png`, Buffer.from(data, "base64"));
  console.log("  saved", name + ".png");
}
const log = async (label) => console.log(label, JSON.stringify(await progression()));

console.log("1) fresh load — ship spawns docked at the home station, broke");
await log("   state:");
await shot("upgrade-1-broke");

console.log("2) load the hold with plundered loot (scenario setup)");
await evalJS(`(()=>{ const s = globalThis.__game.ship; s.cargo = 6; s.prisoners = 3; })()`);
console.log("3) the live loop auto-delivers it at home → credits earned");
await sleep(600);                       // let update() run the dock delivery
await log("   after dropoff:");
await shot("upgrade-2-credits");

console.log("4) press '1' to buy a WEAPONS upgrade (real key event)");
const before = await progression();
await tap("Digit1");
await sleep(200);
const after = await progression();
await log("   after buying:");
const bought = after.upgrades.weapon === before.upgrades.weapon + 1;
const debited = after.credits < before.credits;
const stronger = after.laser > before.laser;
console.log(`   weapon ${before.upgrades.weapon}->${after.upgrades.weapon}, ` +
            `credits ${before.credits}->${after.credits}, laser ${before.laser}->${after.laser}`);
console.log(`   bought=${bought} debited=${debited} laser_up=${stronger}`);

console.log("5) buy ENGINES too ('2'), then screenshot the outfitter panel");
await tap("Digit2");
await sleep(200);
await log("   after engines:");
await shot("upgrade-3-installed");

await send("Target.closeTarget", { targetId });
ws.close();
console.log("done");
process.exit(bought && debited && stronger ? 0 : 1);
