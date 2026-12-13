import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

globalThis.window = globalThis;
const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

require("./track.js");
require("./physics.js");
const trackMod = globalThis.window.ApexTrack;
const physMod = globalThis.window.ApexPhysics;
const worldModel = JSON.parse(fs.readFileSync(path.join(ROOT, "..", "models", "world.json"), "utf8"));
const carModels = JSON.parse(fs.readFileSync(path.join(ROOT, "..", "models", "cars.json"), "utf8"));
const tuningModels = JSON.parse(fs.readFileSync(path.join(ROOT, "..", "models", "tuning.json"), "utf8"));

test("Racing HUD removes PERFECT NITRO, NITRO, DRIFT MASTER, and DRIFT popups cleanly", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const mainJs = fs.readFileSync(path.join(ROOT, "js", "main.js"), "utf8");

  assert.doesNotMatch(html, /id="a9-nitro-callout"/);
  assert.doesNotMatch(html, /id="a9-perfect-nitro"/);
  assert.doesNotMatch(html, /id="a9-nitro-mult"/);
  assert.doesNotMatch(html, /id="hud-drift-meters"/);
  assert.doesNotMatch(html, /id="a9-stunt-alerts"/);
  assert.doesNotMatch(html, /PERFECT NITRO/);
  assert.doesNotMatch(mainJs, /PERFECT NITRO/);
  assert.doesNotMatch(mainJs, /DRIFT MASTER/);
  assert.doesNotMatch(mainJs, /DRIFT \$\{Math\.round\(_activeDriftMeters\)\}M/);
  assert.doesNotMatch(mainJs, /NITRO x3/);
});

test("Session 11 circuits build C1 split-shortcut splines, rock/ice/subway/acoustic tunnels, suspension bridges & spiral overpasses with ZERO ramps", () => {
  const circuits = ["iceland", "neon_canyon", "tokyo"];
  const seenTunnelMaterials = new Set();
  let overpassCount = 0;
  let suspensionCount = 0;

  for (const key of circuits) {
    const tr = trackMod.createCircuitTrack(worldModel, key);
    assert.equal(tr.flatRamps.length, 0, `${key} must have zero flatRamps`);
    assert.equal(tr.dangerSign, null, `${key} must have null dangerSign`);
    assert.equal(tr.hasSlantedBarrelRollRamps, false, `${key} must have zero barrel-roll ramps`);
    assert.equal(tr.hasAnyRamps, false, `${key} must report hasAnyRamps === false`);

    assert.ok(tr.shortcuts.length >= 1, `${key} must define at least 1 split-shortcut branch`);
    assert.ok(tr.tunnels.length >= 1, `${key} must define at least 1 enclosed 3D tunnel`);
    assert.ok(tr.bridges.length >= 1, `${key} must define at least 1 bridge or overpass`);

    for (const sc of tr.shortcuts) {
      assert.ok(sc.samples.length >= 40, `${sc.id} must have smooth subdivided samples`);
      // Entry and exit must align cleanly with main track endpoints (C0 + C1 tangent continuity)
      const mainStart = tr.sampleAtProgress(sc.startU);
      const mainEnd = tr.sampleAtProgress(sc.endU);
      assert.ok(Math.hypot(sc.entrySample.x - mainStart.x, sc.entrySample.z - mainStart.z) < 0.05, `${sc.id} entry position must join main track`);
      assert.ok(Math.hypot(sc.exitSample.x - mainEnd.x, sc.exitSample.z - mainEnd.z) < 0.05, `${sc.id} exit position must join main track`);
      const entryDot = sc.entrySample.tx * mainStart.tx + sc.entrySample.tz * mainStart.tz;
      const exitDot = sc.exitSample.tx * mainEnd.tx + sc.exitSample.tz * mainEnd.tz;
      assert.ok(entryDot > 0.92, `${sc.id} entry tangent dot should be C1-smooth, got ${entryDot}`);
      assert.ok(exitDot > 0.92, `${sc.id} exit tangent dot should be C1-smooth, got ${exitDot}`);
      // Main track guardrail must be open at entry & exit throats on the shortcut side
      assert.equal(tr.isRailOpenAt(sc.startU, sc.side), true, `${sc.id} main rail must be open at entry throat`);
      assert.equal(tr.isRailOpenAt(sc.endU, sc.side), true, `${sc.id} main rail must be open at exit throat`);
    }

    for (const tn of tr.tunnels) {
      seenTunnelMaterials.add(tn.material);
      assert.ok(tn.samples.length >= 10, `${tn.id} tunnel must have continuous samples`);
    }

    for (const br of tr.bridges) {
      assert.ok(br.samples.length >= 10, `${br.id} bridge must have continuous samples`);
      if (br.style === "suspension" || br.style === "cable-stayed") suspensionCount += 1;
      if (br.style === "overpass" || br.style === "double-deck") overpassCount += 1;
    }
  }

  assert.ok(seenTunnelMaterials.has("rock"), "Circuits must include rock tunnels");
  assert.ok(seenTunnelMaterials.has("ice"), "Circuits must include ice tunnels");
  assert.ok(seenTunnelMaterials.has("subway"), "Circuits must include subway tunnels");
  assert.ok(seenTunnelMaterials.has("acoustic"), "Circuits must include acoustic tunnels");
  assert.ok(suspensionCount >= 3, "All 3 circuits must feature suspension / cable-stayed bridges");
  assert.ok(overpassCount >= 2, "Circuits must feature multi-elevation overpasses / viaducts");
});

test("Session 11 projection & physics handle shortcut branch routing, elevation-aware overpasses, tunnel/bridge state & guardrail rub speed-loss on branches", () => {
  const tr = trackMod.createCircuitTrack(worldModel, "tokyo");
  const tunnelShortcut = tr.shortcutMap["tokyo-yamate-bypass"];
  assert.ok(tunnelShortcut);

  // 1. Midpoint of tokyo-yamate-bypass resolves to shortcut branch & inside tunnel
  const midTunnel = tr.sampleBranchAtFrac(tunnelShortcut, 0.5);
  const projTunnel = tr.projectPoint(midTunnel.x, midTunnel.z, midTunnel.y);
  assert.equal(projTunnel.branchId, "tokyo-yamate-bypass");
  assert.equal(projTunnel.inTunnel, true);
  assert.ok(Math.abs(projTunnel.lateral) < 0.25);

  // 2. Rainbow Bridge & Shuto Viaduct spans resolve to onBridge with elevation-aware yHint
  const ncTr = trackMod.createCircuitTrack(worldModel, "neon_canyon");
  const midOver = ncTr.sampleAtProgress(0.8);
  const projOver = ncTr.projectPoint(midOver.x, midOver.z, midOver.y);
  assert.equal(projOver.onBridge, true);
  assert.ok(Math.abs(ncTr.surfaceHeightAt(midOver.x, midOver.z, projOver, midOver.y) - midOver.y) < 0.15);

  // 3. Guardrail rub speed-loss works smoothly on split-shortcut branches
  const car = physMod.createPlayerVehicle(tr, carModels, "porsche-911", tuningModels, "balanced");
  const rubPt = tr.sampleBranchAtFrac(tunnelShortcut, 0.45);
  car.x = rubPt.x + rubPt.rx * (tunnelShortcut.RAIL_LIMIT + 0.5);
  car.y = rubPt.y;
  car.z = rubPt.z + rubPt.rz * (tunnelShortcut.RAIL_LIMIT + 0.5);
  car.yaw = Math.atan2(rubPt.tx, rubPt.tz);
  car.vx = rubPt.tx * 45 + rubPt.rx * 4;
  car.vz = rubPt.tz * 45 + rubPt.rz * 4;
  car.speedKmh = Math.hypot(car.vx, car.vz) * 3.6;

  const beforeSpd = car.speedKmh;
  for (let s = 0; s < 45; s++) {
    physMod.stepPlayerVehicle(car, { throttle: 1, brake: 0, left: false, right: true, handbrake: false, nitro: false }, tr, 1 / 120, "clear", false);
  }
  assert.equal(car.activeBranchId, "tokyo-yamate-bypass", "Player vehicle must stay tracked on the shortcut branch");
  assert.equal(car.inTunnel, true, "Player vehicle must report inTunnel while inside shortcut tunnel");
  assert.ok(Math.abs(car.lateralOffset) <= tunnelShortcut.RAIL_LIMIT + 0.05, "Shortcut guardrail must contain car");
  assert.ok(car.speedKmh < beforeSpd - 1.5, `Shortcut guardrail rubbing must bleed speed (${beforeSpd.toFixed(1)} -> ${car.speedKmh.toFixed(1)})`);
});

test("Session 11 AI rivals route into split shortcuts and merge back cleanly onto the main loop", () => {
  const tr = trackMod.createCircuitTrack(worldModel, "tokyo");
  const player = physMod.createPlayerVehicle(tr, carModels, "porsche-911", tuningModels, "balanced");
  const rivals = physMod.createAiRivals(tr, carModels);
  assert.ok(rivals.length >= 2);

  // Place rival 0 just before tokyo-yamate-bypass entry (lap=2, i=0, si=0 -> (2+0+0)%2 === 0)
  const sc = tr.shortcutMap["tokyo-yamate-bypass"];
  const bot = rivals[0];
  bot.lap = 2;
  bot.u = sc.startU - 0.004;
  bot.progress = (bot.lap - 1) + bot.u;
  bot.speedMps = 46;
  let enteredShortcut = false;
  let exitedBackToMain = false;

  for (let step = 0; step < 1500; step++) {
    physMod.stepAiRivals(rivals, player, tr, 1 / 60, false, "clear");
    if (bot.activeShortcutId === sc.id) {
      enteredShortcut = true;
    } else if (enteredShortcut && bot.activeShortcutId === null) {
      exitedBackToMain = true;
      break;
    }
  }
  assert.equal(enteredShortcut, true, "AI rival should dynamically enter split-shortcut branch");
  assert.equal(exitedBackToMain, true, "AI rival should cleanly merge back onto main circuit after shortcut");
});

test("Session 11 3D engine builders & circular radar minimap render shortcuts, tunnels, and suspension bridges", () => {
  const engineJs = fs.readFileSync(path.join(ROOT, "js", "engine.js"), "utf8");
  const mainJs = fs.readFileSync(path.join(ROOT, "js", "main.js"), "utf8");
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");

  assert.match(engineJs, /function buildOpenRibbonGeometry\(/);
  assert.match(engineJs, /function buildTunnelShellGeometry\(/);
  assert.match(engineJs, /function buildTrackTunnels\(/);
  assert.match(engineJs, /function buildTrackBridges\(/);
  assert.match(engineJs, /function buildShortcutBranches\(/);
  assert.match(engineJs, /buildShortcutBranches\(/);
  assert.match(engineJs, /buildTrackTunnels\(/);
  assert.match(engineJs, /buildTrackBridges\(/);

  assert.ok(html.includes('id="minimap-shortcuts"'));
  assert.ok(html.includes('id="minimap-tunnels"'));
  assert.ok(html.includes('id="minimap-bridges"'));
  assert.match(mainJs, /mm-shortcut-path/);
  assert.match(mainJs, /mm-tunnel-span/);
  assert.match(mainJs, /mm-bridge-span/);
});
