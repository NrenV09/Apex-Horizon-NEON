import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

globalThis.window = globalThis;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
require("./track.js");
require("./physics.js");
require("./net.js");

const trackMod = globalThis.window.ApexTrack;
const physicsMod = globalThis.window.ApexPhysics;
const netMod = globalThis.window.ApexNet;

const worldModel = JSON.parse(fs.readFileSync(path.join(__dirname, "../../models/world.json"), "utf8"));
const carModels = JSON.parse(fs.readFileSync(path.join(__dirname, "../../models/cars.json"), "utf8"));
const tuningModels = JSON.parse(fs.readFileSync(path.join(__dirname, "../../models/tuning.json"), "utf8"));

test("Session 18 — 30 Hz compact race telemetry packet schema & 60 FPS Hermite / Slerp / Error-Correction blending", () => {
  assert.ok(Math.abs(netMod.EMIT_INTERVAL_MS - 33.3333) < 0.05, "Steady 30 Hz cap (33.3 ms interval)");
  assert.equal(netMod.MAX_SNAPSHOT_BUFFER, 6, "Rolling 6-snapshot history buffer");
  assert.equal(netMod.RENDER_DELAY_MS, 50, "50 ms render delay behind server time");
  assert.equal(netMod.MAX_EXTRAPOLATION_S, 0.10, "Bounded 100 ms velocity extrapolation cap");

  // 1. Verify compact 30 Hz telemetry packet fields: { t, id, p, q, v, st, dr, ni, lap, cp }
  const pkt = netMod.buildTelemetryPayload(
    {
      x: 120.4567,
      y: 2.1,
      z: -48.912,
      vx: 32.5,
      vy: 0.1,
      vz: 41.2,
      yaw: 0.52,
      pitch: 0.02,
      roll: -0.01,
      steer: -0.35,
      driftActive: true,
      nitroActive: true,
      lap: 2,
      checkpointIndex: 5,
      wheelSpinAngle: 18.4,
      brakeLights: false,
      bestLapSec: 27.845,
    },
    { throttle: 1, brake: 0, handbrake: false },
    { nowMs: 1700001234, id: "p-lan-01", pingMs: 14 }
  );

  assert.equal(pkt.t, 1700001234);
  assert.equal(pkt.id, "p-lan-01");
  assert.deepEqual(pkt.p, [120.457, 2.1, -48.912]);
  assert.equal(pkt.q.length, 4);
  assert.deepEqual(pkt.v, [32.5, 0.1, 41.2]);
  assert.equal(pkt.st, -0.35);
  assert.equal(pkt.dr, 1);
  assert.equal(pkt.ni, 1);
  assert.equal(pkt.lap, 2);
  assert.equal(pkt.cp, 5);

  // 2. Verify smooth error-correction blending eliminates snapping on Wi-Fi jitter recovery
  const corrState = {
    ox: 0,
    oy: 0,
    oz: 0,
    blendQ: null,
    blendT: 0,
    lastRenderP: [100, 0, 50],
    lastRenderQ: [0, 0, 0, 1],
    lastSnapTs: 1000,
    lastFrameMs: 1000,
  };
  // New packet arrives at ts=1033 with a 1.8m discrepancy from extrapolated pose
  const rawAfterJitter = {
    p: [98.2, 0, 50],
    v: [20, 0, 0],
    q: netMod.eulerToQuat(0.3, 0, 0),
    y: 0.3,
    _latestSnapTs: 1033,
  };
  const frame1 = netMod.applyErrorCorrectionBlend(corrState, rawAfterJitter, 1016, 1033);
  // Frame 1 should NOT snap immediately to 98.2; it blends smoothly from 100 toward 98.2
  assert.ok(frame1.p[0] > 99.4 && frame1.p[0] < 100.0, `Expected smooth error blend on frame 1, got x=${frame1.p[0]}`);
  assert.ok(frame1._errorOffsetM > 1.0, "Residual error offset is tracked");

  // Subsequent 60 FPS frames decay the error offset smoothly toward 0
  let curSample = frame1;
  for (let f = 2; f <= 15; f++) {
    curSample = netMod.applyErrorCorrectionBlend(corrState, rawAfterJitter, 1000 + f * 16, 1033);
  }
  assert.ok(curSample._errorOffsetM < 0.08, `Error offset should decay smoothly toward 0, got ${curSample._errorOffsetM}`);
});

test("Session 18 — 8-racer longitudinal spline position ladder & live distance/time gaps", () => {
  const coastal = trackMod.createCircuitTrack(worldModel, "coastal");
  const player = physicsMod.createPlayerVehicle(coastal, carModels, "apex-v10", tuningModels, "balanced");
  const rivals = physicsMod.createAiRivals(coastal, carModels);
  assert.equal(rivals.length, 7, "7 AI fill-in racers + 1 player = 8-car grid");

  // Place player on Lap 2, checkpoint 3, trackU = 0.42
  const sPlayer = coastal.sampleAtProgress(0.42);
  player.x = sPlayer.x;
  player.y = sPlayer.y;
  player.z = sPlayer.z;
  player.lap = 2;
  player.trackU = 0.42;
  player.checkpointIndex = 3;
  player.raceProgress = 1.42;
  player.speedMps = 52;

  // Add 2 human LAN peers (one ahead on Lap 2 u=0.46, one behind on Lap 2 u=0.38)
  const sAhead = coastal.sampleAtProgress(0.46);
  const sBehind = coastal.sampleAtProgress(0.38);
  const remotes = [
    {
      id: "peer-1",
      callsign: "NOVA_LAN",
      driverLevel: 5,
      carClass: "S",
      vehicle: "titan-v12",
      x: sAhead.x,
      y: sAhead.y,
      z: sAhead.z,
      lap: 2,
      cp: 3,
      progress: 1.46,
      speedMps: 54,
      pingMs: 11,
    },
    {
      id: "peer-2",
      callsign: "KAI_LAN",
      driverLevel: 2,
      carClass: "A",
      vehicle: "porsche-911",
      x: sBehind.x,
      y: sBehind.y,
      z: sBehind.z,
      lap: 2,
      cp: 3,
      progress: 1.38,
      speedMps: 50,
      pingMs: 16,
    },
  ];

  const ladder = netMod.computeRaceLadder(player, remotes, rivals, coastal, { maxGrid: 8, totalCheckpoints: 8 });
  assert.equal(ladder.total, 8, "Grid combines 1 local + 2 remote LAN racers + 5 AI fill-ins = 8 racers");
  assert.equal(ladder.entries[0].name, "NOVA_LAN", "Peer ahead on longitudinal spline is P1");
  assert.equal(ladder.position, 2, "Local player is P2");
  assert.equal(ladder.entries[2].name, "KAI_LAN", "Peer behind on longitudinal spline is P3");
  assert.ok(ladder.entries[0].gapToPlayerM > 50, "Live longitudinal distance gap in meters is computed");
  assert.ok(ladder.entries[0].gapToPlayerSec > 0.8, "Live time gap in seconds is computed");
});

test("Session 18 — Post-Race Podium Rewards: LVL 0 XP progression, Credits breakdown & Multiplayer-only Rare Tokens", () => {
  // 1. Multiplayer P1 finish from LVL 0 awards +25 Rare Tokens (T), Credits (C), and XP
  const mpP1 = netMod.calculatePodiumRewards({
    rank: 1,
    totalRacers: 8,
    isMultiplayer: true,
    driftScore: 5000,
    currentLevel: 0,
    currentXp: 450,
    laps: 3,
  });
  assert.equal(mpP1.rareTokens, 25, "MP 1st place awards +25 Rare Tokens (T)");
  assert.ok(mpP1.totalCredits > mpP1.placementCredits, "Credits include placement base + drift score bonus");
  assert.equal(mpP1.startLevel, 0, "Starts cleanly from LVL 0");
  assert.equal(mpP1.endLevel, 1, "450 XP + 1140 XP levels up from LVL 0 to LVL 1");

  // 2. Multiplayer P2 & P3 award +15 T and +10 T; MP P4 awards 0 T
  const mpP2 = netMod.calculatePodiumRewards({ rank: 2, isMultiplayer: true, driftScore: 1000, currentLevel: 0, currentXp: 0 });
  const mpP3 = netMod.calculatePodiumRewards({ rank: 3, isMultiplayer: true, driftScore: 1000, currentLevel: 0, currentXp: 0 });
  const mpP4 = netMod.calculatePodiumRewards({ rank: 4, isMultiplayer: true, driftScore: 1000, currentLevel: 0, currentXp: 0 });
  assert.equal(mpP2.rareTokens, 15, "MP 2nd place awards +15 T");
  assert.equal(mpP3.rareTokens, 10, "MP 3rd place awards +10 T");
  assert.equal(mpP4.rareTokens, 0, "MP 4th place (off podium) awards 0 T");

  // 3. Single-player P1 awards 0 Rare Tokens (strictly MP podiums)
  const spP1 = netMod.calculatePodiumRewards({ rank: 1, isMultiplayer: false, driftScore: 5000, currentLevel: 0, currentXp: 0 });
  assert.equal(spP1.rareTokens, 0, "Single-player podium awards 0 Rare Tokens (T)");
});

test("Session 18 — Zero backdrop-filter in hud.css and Session 18 floating rival tags / podium DOM wiring", () => {
  const hudCss = fs.readFileSync(path.join(__dirname, "../css/hud.css"), "utf8");
  const html = fs.readFileSync(path.join(__dirname, "../index.html"), "utf8");
  const mainJs = fs.readFileSync(path.join(__dirname, "./main.js"), "utf8");
  const engineJs = fs.readFileSync(path.join(__dirname, "./engine.js"), "utf8");
  const uncommentedHud = hudCss.replace(/\/\*[\s\S]*?\*\//g, "");
  assert.equal(/backdrop-filter\s*:/i.test(uncommentedHud), false, "hud.css must not use backdrop-filter");
  assert.ok(html.includes('id="podium-top3-grid"'), "Top-3 Podium showcase grid exists in index.html");
  assert.ok(html.includes('id="podium-xp-bar-fill"'), "Live animated XP bar exists in index.html");
  assert.ok(html.includes('id="podium-tokens-earned"'), "Multiplayer Rare Tokens podium card exists in index.html");
  assert.ok(html.includes('id="btn-fin-lobby"'), "Return to LAN Lobby button exists in index.html");
  assert.ok(mainJs.includes("ah-rtag-lvl") && mainJs.includes("ah-rtag-class"), "Floating rival tags render Level and Car Class");
  assert.ok(engineJs.includes("spawnNitroSpark") && engineJs.includes("spawnSparkStreak"), "Remote cars sync cyan nitro flames and drift sparks");
});
