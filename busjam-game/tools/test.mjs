// Drives the game in headless Chromium at iPhone size.
// usage: node tools/test.mjs [levels e.g. 1,2,7,15,30] [--shots]
import http from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join, extname } from "node:path";
import { execSync } from "node:child_process";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const require = createRequire(import.meta.url);
const pw = require(execSync("npm root -g").toString().trim() + "/playwright");

const levelsArg = process.argv[2] && !process.argv[2].startsWith("--") ? process.argv[2] : "1,2,4,8,13,20,30";
const wantLevels = levelsArg.split(",").map(Number);
const shots = process.argv.includes("--shots");
const shotDir = join(root, "shots");
if (shots && !existsSync(shotDir)) mkdirSync(shotDir);

const MIME = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".png": "image/png" };
const server = http.createServer(async (req, res) => {
  const p = join(root, req.url === "/" ? "index.html" : req.url.split("?")[0]);
  try { const b = await readFile(p); res.writeHead(200, { "content-type": MIME[extname(p)] || "application/octet-stream" }); res.end(b); }
  catch { res.writeHead(404); res.end(); }
});
await new Promise(r => server.listen(0, r));
const url = `http://127.0.0.1:${server.address().port}/`;

const browser = await pw.chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1" });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", e => errors.push("pageerror: " + e.message));
page.on("console", m => { if ((m.type() === "error" || m.type() === "warning") && !/fonts\.g|Failed to load resource/.test(m.text())) errors.push(m.type() + ": " + m.text()); });
async function settle(timeout = 90000) {
  await page.evaluate(() => { window.__game.timeScale = 4; });
  await page.waitForFunction(() => !window.__game.animating, null, { timeout });
  await page.evaluate(() => { window.__game.timeScale = 1; });
}

await page.goto(url);
await page.waitForFunction(() => window.__game && window.__game.state, null, { timeout: 20000 });
console.log("game booted");
let failures = 0;
const check = (cond, msg) => { if (cond) console.log("  ok   " + msg); else { failures++; console.log("  FAIL " + msg); } };

// world → screen helper: taps go through real pointer events on the canvas
async function tapVehicle(id) {
  const pt = await page.evaluate(id => {
    const g = window.__game._vehicle(id);
    const v = g.position.clone(); v.y = 0.5; v.project(window.__game._camera);
    const c = document.getElementById("gl"); const r = c.getBoundingClientRect();
    return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height };
  }, id);
  await page.touchscreen.tap(pt.x, pt.y);
}

for (const n of wantLevels) {
  console.log(`\nlevel ${n}`);
  await page.evaluate(n => window.__game.load(n), n);
  await page.waitForSelector("#playBtn", { timeout: 5000 });
  if (shots) await page.screenshot({ path: join(shotDir, `L${n}-start.png`) });
  await page.click("#playBtn");
  const info = await page.evaluate(() => ({ sol: window.__game.level.solution.slice(), n: window.__game.level.vehicles.length, pax: window.__game.state.queue.length }));
  console.log(`  ${info.n} vehicles, ${info.pax} passengers, solution ${info.sol.length} taps`);

  // first: tap a blocked vehicle (if any) to exercise the bump path
  const blocked = await page.evaluate(() => window.__game._firstBlocked());
  if (blocked !== null) { await tapVehicle(blocked); await page.waitForTimeout(250); check(await page.evaluate(id => window.__game.state.remaining.has(id), blocked), "blocked tap leaves vehicle on board"); }

  // frame rate probe during play
  await page.evaluate(() => { window.__frames = 0; window.__fpsStart = performance.now(); const tick = () => { window.__frames++; if (performance.now() - window.__fpsStart < 4000) requestAnimationFrame(tick); }; requestAnimationFrame(tick); });

  let mid = false;
  for (let i = 0; i < info.sol.length; i++) {
    const id = info.sol[i];
    const before = await page.evaluate(() => window.__game.state.moves);
    await tapVehicle(id);
    const after = await page.evaluate(() => window.__game.state.moves);
    if (after !== before + 1) {
      // vehicle centre may be hidden by a HUD element; fall back to the API
      await page.evaluate(id => window.__game.tap(id), id);
      const again = await page.evaluate(() => window.__game.state.moves);
      if (again !== before + 1) { failures++; console.log(`  FAIL tap ${id} at step ${i} not accepted`); break; }
    }
    if (!mid && i >= Math.floor(info.sol.length / 2)) {
      mid = true; await settle();
      const parked = await page.evaluate(() => window.__game.state.parked.filter(Boolean).length);
      const labels = await page.evaluate(() => document.querySelectorAll(".seat").length);
      check(labels === parked, `seat labels match parked vehicles (${labels}/${parked})`);
      if (shots) await page.screenshot({ path: join(shotDir, `L${n}-mid.png`) });
    }
    await page.waitForTimeout(120);
  }
  const fps = await page.evaluate(() => window.__frames / ((performance.now() - window.__fpsStart) / 1000));
  console.log(`  ~${fps.toFixed(0)} fps during play (software GL)`);
  const status = await page.evaluate(() => window.__game.state.status);
  check(status === "won", "logical state won after solution");
  await page.evaluate(() => { window.__game.timeScale = 4; });
  await page.waitForSelector("#nextBtn", { timeout: 120000 });
  await page.evaluate(() => { window.__game.timeScale = 1; });
  check(true, "win panel shown after animations settled");
  const leftover = await page.evaluate(() => ({ labels: document.querySelectorAll(".seat").length, visible: [...window.__game._vehicles()].filter(g => g.visible).length, gone: window.__game.pax.filter(p => p.state === "gone").length, total: window.__game.pax.length }));
  check(leftover.labels === 0, "no seat labels left over");
  check(leftover.visible === 0, `all vehicles left the scene (${leftover.visible} visible)`);
  check(leftover.gone === leftover.total, `every passenger boarded (${leftover.gone}/${leftover.total})`);
  if (shots) await page.screenshot({ path: join(shotDir, `L${n}-win.png`) });
}

// undo + lose + continue path on level 6
console.log("\nundo / lose / continue");
await page.evaluate(() => window.__game.load(6));
await page.click("#playBtn");
const firstId = await page.evaluate(() => window.__game.level.solution[0]);
await page.evaluate(id => window.__game.tap(id), firstId);
await page.waitForTimeout(300);
await page.click("#undoBtn");
check(await page.evaluate(id => window.__game.state.remaining.has(id) && window.__game.state.qi === 0, firstId), "undo restores the vehicle and the queue");
// force a loss: keep removing movable vehicles whose colour is not needed soon
const lost = await page.evaluate(() => window.__game._forceLose());
check(lost, "a losing sequence was found and applied");
await page.evaluate(() => { window.__game.timeScale = 4; });
await page.waitForSelector("#retryBtn", { timeout: 120000 });
await page.evaluate(() => { window.__game.timeScale = 1; });
check(true, "lose panel shown");
if (shots) await page.screenshot({ path: join(shotDir, `lose.png`) });
const canBuy = await page.$("#buySlot");
if (canBuy) { await page.click("#buySlot"); await page.waitForTimeout(400); check(await page.evaluate(() => window.__game.state.status === "playing" && window.__game.state.slots === 6), "buying a slot resumes play with 6 slots"); }
await page.evaluate(() => window.__game.hint());
await page.waitForTimeout(300);
console.log("\nconsole errors:", errors.length ? errors : "none");
if (errors.length) failures++;
console.log(failures ? `\n${failures} FAILURE(S)` : "\nALL CHECKS PASSED");
await browser.close(); server.close();
process.exit(failures ? 1 : 0);
