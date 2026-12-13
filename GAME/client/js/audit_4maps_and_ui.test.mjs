import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

import { computeFogDensity } from "./graphicsPresets.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientDir = path.resolve(__dirname, "..");
const modelsDir = path.resolve(clientDir, "..", "models");

const worldModel = JSON.parse(fs.readFileSync(path.join(modelsDir, "world.json"), "utf8"));
const carModels = JSON.parse(fs.readFileSync(path.join(modelsDir, "cars.json"), "utf8"));
const tuningModels = JSON.parse(fs.readFileSync(path.join(modelsDir, "tuning.json"), "utf8"));

function createGameSandbox() {
  const sandbox = {
    window: {},
    console,
    Math,
    Number,
    Array,
    Object,
    Boolean,
    String,
    Map,
    Set,
    Float32Array,
    isFinite,
    isNaN,
    performance: { now: () => Date.now() },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "track.js"), "utf8"), sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "physics.js"), "utf8"), sandbox);
  return sandbox;
}

function projectMainOnly(track, x, z, y) {
  let bestD = Infinity;
  let bestLat = 0;
  let bestDy = 0;
  for (let i = 0; i < track.samples.length; i++) {
    const s = track.samples[i];
    const dx = x - s.x;
    const dz = z - s.z;
    const dy = y - s.y;
    const d2 = dx * dx + dz * dz + dy * dy * 4;
    if (d2 < bestD) {
      bestD = d2;
      bestLat = dx * s.rx + dz * s.rz;
      bestDy = dy;
    }
  }
  return { lat: bestLat, dy: bestDy };
}

const MAPS = ["iceland", "neon_canyon", "tokyo", "nevada"];

test("All 4 circuits: valid splines, safe bonus boards, clear shortcut tunnel portals & tunnel exit reset", () => {
  const sandbox = createGameSandbox();

  for (const key of MAPS) {
    const track = sandbox.window.ApexTrack.createCircuitTrack(worldModel, key);
    assert.ok(track.samples.length >= 400, `${key} has dense spline samples`);
    for (const s of track.samples) {
      assert.ok(
        [s.x, s.y, s.z, s.tx, s.ty, s.tz, s.rx, s.rz, s.bankAngle].every(Number.isFinite),
        `${key} spline sample has finite vectors`
      );
    }

    for (const b of track.bonusBoards || []) {
      const p = projectMainOnly(track, b.x, b.z, b.y);
      assert.ok(
        Math.abs(p.lat) <= track.RAIL_LIMIT - 0.5,
        `${key} bonus board ${b.id} (${p.lat.toFixed(2)}m) stays inside guardrail limit (${track.RAIL_LIMIT.toFixed(2)}m)`
      );
      assert.ok(b.xp > 0, `${key} bonus board ${b.id} has valid XP/value`);
    }

    for (const tn of track.tunnels || []) {
      const mid = tn.samples[Math.floor(tn.samples.length / 2)];
      const pMid = track.projectPoint(mid.x, mid.z, mid.y, tn.branchId || null);
      assert.equal(pMid.inTunnel, true, `${key} tunnel ${tn.id} triggers inTunnel=true at midpoint`);

      const endS = tn.samples[tn.samples.length - 1];
      const pOut = track.projectPoint(endS.x + endS.tx * 18, endS.z + endS.tz * 18, endS.y, tn.branchId || null);
      assert.equal(pOut.inTunnel, false, `${key} tunnel ${tn.id} resets inTunnel=false after exit`);

      if (tn.branchId) {
        const halfSpan = (tn.railOffset || (track.ROAD_HALF_WIDTH + 2.15)) + 0.65;
        for (const ps of [tn.samples[0], tn.samples[tn.samples.length - 1]]) {
          for (const sSide of [-1, 1]) {
            const px = ps.x + ps.rx * (sSide * (halfSpan + 0.55));
            const pz = ps.z + ps.rz * (sSide * (halfSpan + 0.55));
            const mp = projectMainOnly(track, px, pz, ps.y);
            const intrudesMain = Math.abs(mp.lat) < track.ROAD_HALF_WIDTH + 0.8 && Math.abs(mp.dy) < 5.0;
            assert.equal(
              intrudesMain,
              false,
              `${key} shortcut tunnel ${tn.id} portal pillar must not intrude onto main road (lat=${mp.lat.toFixed(2)})`
            );
          }
        }
      }
    }
  }
});

test("All 4 circuits: full simulated race lap completes with zero NaN, zero fall-through, and active AI rivals", () => {
  const sandbox = createGameSandbox();
  const dt = 1 / 60;

  for (const key of MAPS) {
    const track = sandbox.window.ApexTrack.createCircuitTrack(worldModel, key);
    const player = sandbox.window.ApexPhysics.createPlayerVehicle(track, carModels, "porsche-911", tuningModels, "street");
    const rivals = sandbox.window.ApexPhysics.createAiRivals(track, carModels);
    let prevU = track.projectPoint(player.x, player.z, player.y, null).u;
    let totalTrav = 0;
    let enteredTunnel = false;
    let exitedTunnel = false;
    let prevTun = false;

    for (let step = 0; step < 60 * 130; step++) {
      const curProj = track.projectPoint(player.x, player.z, player.y, player.activeBranchId);
      const lookS = track.sampleAtProgress((curProj.u + 0.012) % 1);
      const desiredYaw = Math.atan2(lookS.x - player.x, lookS.z - player.z);
      let err = desiredYaw - player.yaw;
      while (err > Math.PI) err -= Math.PI * 2;
      while (err < -Math.PI) err += Math.PI * 2;
      const steerAxis = Math.max(-1, Math.min(1, -err * 2.2));
      const speedKmh = player.speedKmh || 0;
      const sharp = Math.abs(err) > 0.22;
      sandbox.window.ApexPhysics.stepPlayerVehicle(
        player,
        { throttle: sharp && speedKmh > 125 ? 0.25 : 1.0, brake: sharp && speedKmh > 170 ? 0.65 : 0.0, handbrake: 0, steerAxis, nitro: false },
        track,
        dt,
        "clear",
        false,
        rivals
      );
      sandbox.window.ApexPhysics.stepAiRivals(rivals, player, track, dt, false, "clear");

      assert.ok([player.x, player.y, player.z, player.vx, player.vz].every(Number.isFinite), `${key} player stays finite`);
      const proj = track.projectPoint(player.x, player.z, player.y, player.activeBranchId);
      assert.ok(player.y >= proj.sample.y - 2.5, `${key} player never falls through road`);

      if (player.inTunnel && !prevTun) enteredTunnel = true;
      if (!player.inTunnel && prevTun) exitedTunnel = true;
      prevTun = Boolean(player.inTunnel);

      let dU = proj.u - prevU;
      if (dU < -0.5) dU += 1;
      if (dU > 0.5) dU -= 1;
      totalTrav += dU;
      prevU = proj.u;
      if (totalTrav >= 1.0) break;
    }

    assert.ok(totalTrav >= 1.0, `${key} player completed full lap (${totalTrav.toFixed(2)})`);
    assert.ok(enteredTunnel && exitedTunnel, `${key} player entered and cleanly exited tunnel`);
    for (const bot of rivals) {
      const botProg = (bot.lap || 1) - 1 + (bot.progress || 0);
      assert.ok(botProg >= 0.70, `${key} AI rival ${bot.name} made full progress (${botProg.toFixed(2)})`);
    }
  }
});

test("Tunnel fog density activates inside tunnels and resets outdoors on all fog-enabled tiers", () => {
  for (const tier of ["low", "medium", "high", "ultra"]) {
    assert.equal(computeFogDensity(tier, 0, true), 0.0004, `${tier} reduces fog inside tunnels`);
    assert.ok(computeFogDensity(tier, 0, false) > 0.001, `${tier} restores outdoor fog on tunnel exit`);
  }
  assert.equal(computeFogDensity("dodo", 0, true), 0, "dodo keeps fog disabled");
});

test("Multiplayer lobby removes Recent/LAN Rooms panel cleanly with zero backdrop-filter regressions", () => {
  const indexHtml = fs.readFileSync(path.join(clientDir, "index.html"), "utf8");
  const mainJs = fs.readFileSync(path.join(clientDir, "js", "main.js"), "utf8");
  const hudCss = fs.readFileSync(path.join(clientDir, "css", "hud.css"), "utf8");

  assert.equal(indexHtml.includes("mp-rooms-side"), false, "mp-rooms-side removed from index.html");
  assert.equal(indexHtml.includes("mp-rooms-list"), false, "mp-rooms-list removed from index.html");
  assert.equal(indexHtml.includes("btn-refresh-rooms"), false, "btn-refresh-rooms removed from index.html");
  assert.equal(mainJs.includes("renderRoomBrowser"), false, "renderRoomBrowser removed from main.js");
  assert.equal(hudCss.includes("mp-rooms-side"), false, "mp-rooms-side CSS removed from hud.css");
  assert.equal(/backdrop-filter\s*:\s*blur/i.test(hudCss), false, "hud.css remains free of backdrop-filter blur");
});

test("Career Mode hides car class/name on AI bot rival tags while Multiplayer renders player name only", () => {
  const mainJs = fs.readFileSync(path.join(clientDir, "js", "main.js"), "utf8");
  const themeCss = fs.readFileSync(path.join(clientDir, "css", "apex-theme.css"), "utf8");

  assert.ok(mainJs.includes('tag.el.classList.toggle("is-career-bot", isCareerBot)'), "main.js toggles is-career-bot on floating rival tags");
  assert.ok(mainJs.includes('tag.el.classList.toggle("is-mp-name-only", isMpNameOnly)'), "main.js toggles is-mp-name-only on Multiplayer floating rival tags");
  assert.ok(mainJs.includes('tag.classEl.classList.toggle("hidden", isMpNameOnly || isCareerBot)'), "main.js hides car class badge on Career bots and MP name-only tags");
  assert.ok(mainJs.includes('const isMpNameOnly = activeSessionKind === "mp";'), "Multiplayer/LAN mode renders player name only");
  assert.ok(themeCss.includes(".ah-rival-tag.is-career-bot .ah-rtag-class"), "apex-theme.css hides .ah-rtag-class for Career Mode bots");
  assert.ok(themeCss.includes(".ah-rival-tag.is-mp-name-only .ah-rtag-dist"), "apex-theme.css hides metadata badges for Multiplayer name-only tags");
});
