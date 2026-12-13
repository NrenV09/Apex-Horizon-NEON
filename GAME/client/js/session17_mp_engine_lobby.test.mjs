import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

globalThis.window = globalThis;
const require = createRequire(import.meta.url);
require("./track.js");
require("./physics.js");
require("./net.js");

const clientDir = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const modelsDir = path.resolve(clientDir, "../models");
const htmlText = fs.readFileSync(path.join(clientDir, "index.html"), "utf8");
const cssText = fs.readFileSync(path.join(clientDir, "css/hud.css"), "utf8");
const mainText = fs.readFileSync(path.join(clientDir, "js/main.js"), "utf8");
const engineText = fs.readFileSync(path.join(clientDir, "js/engine.js"), "utf8");
const carModels = JSON.parse(fs.readFileSync(path.join(modelsDir, "cars.json"), "utf8"));
const tuningModels = JSON.parse(fs.readFileSync(path.join(modelsDir, "tuning.json"), "utf8"));
const worldModel = JSON.parse(fs.readFileSync(path.join(modelsDir, "world.json"), "utf8"));

test("Session 17 Net Engine — 30 Hz telemetry constants, 6-frame ring buffer, 50ms render delay, Hermite spline + slerp + 100ms bounded extrapolation", () => {
  const Net = globalThis.window.ApexNet;
  assert.equal(Net.MAX_SNAPSHOT_BUFFER, 6);
  assert.equal(Net.RENDER_DELAY_MS, 50);
  assert.equal(Net.MAX_EXTRAPOLATION_S, 0.10);
  assert.ok(Math.abs(Net.EMIT_INTERVAL_MS - 1000 / 30) < 0.01);
  assert.equal(Net.PING_INTERVAL_MS, 2000);

  // Exact endpoint matching & midpoint tangent behavior for cubic Hermite interpolation
  const pStart = Net.hermiteInterpolatePos([0, 0, 0], [10, 0, 20], [10, 0, 20], [10, 0, 20], 1.0, 0);
  const pEnd = Net.hermiteInterpolatePos([0, 0, 0], [10, 0, 20], [10, 0, 20], [10, 0, 20], 1.0, 1);
  const pMid = Net.hermiteInterpolatePos([0, 0, 0], [10, 0, 20], [10, 0, 20], [10, 0, 20], 1.0, 0.5);
  assert.ok(Math.abs(pStart[0]) < 1e-6 && Math.abs(pStart[2]) < 1e-6);
  assert.ok(Math.abs(pEnd[0] - 10) < 1e-6 && Math.abs(pEnd[2] - 20) < 1e-6);
  assert.ok(Math.abs(pMid[0] - 5) < 1e-6 && Math.abs(pMid[2] - 10) < 1e-6);

  // Buffer interpolation across snapshots + bounded 100ms velocity extrapolation
  const buf = [
    { ts: 1000, state: { p: [0, 0, 0], v: [20, 0, 0], q: Net.eulerToQuat(0, 0, 0), y: 0, pt: 0, rl: 0, st: 0, ws: 0 } },
    { ts: 1050, state: { p: [1, 0, 0], v: [20, 0, 0], q: Net.eulerToQuat(0.5, 0, 0), y: 0.5, pt: 0, rl: 0, st: 0.2, ws: 1 } },
  ];
  const midSample = Net.interpolateRemoteBuffer(buf, 1025);
  assert.ok(Math.abs(midSample.p[0] - 0.5) < 0.02);
  assert.ok(Math.abs(midSample.y - 0.25) < 0.02);

  // Beyond last ts by 500ms -> clamps velocity extrapolation strictly at 0.10s (1m + 20 * 0.10 = 3.0m)
  const clampedExtrapolation = Net.interpolateRemoteBuffer(buf, 1550);
  assert.ok(Math.abs(clampedExtrapolation.p[0] - 3.0) < 1e-6, `Expected 3.0m capped extrapolation, got ${clampedExtrapolation.p[0]}`);

  // Ring buffer eviction at MAX_SNAPSHOT_BUFFER = 6 and RENDER_DELAY_MS = 50 in sampleRemoteForTest
  const client = Net.createNetClient();
  for (let i = 0; i < 10; i++) {
    client.pushSnapshotForTest({
      ts: 2000 + i * 33,
      players: [{ id: "p_peer", p: [i * 2, 0, 0], v: [60, 0, 0], y: 0, pt: 0, rl: 0 }],
    });
  }
  assert.equal(client.getBufferSize("p_peer"), 6);
  const delayed = client.sampleRemoteForTest("p_peer", 2000 + 9 * 33);
  assert.ok(delayed && delayed.p[0] < 18, "Renders 50ms behind latest server snapshot timestamp");
  client.destroy();
});

test("Session 17 Boosters — Nitro Starter, Tuning Kit, and Extra Tank modify physics meaningfully", () => {
  const track = globalThis.window.ApexTrack.createCircuitTrack(worldModel, "iceland");
  const baseCar = globalThis.window.ApexPhysics.createPlayerVehicle(track, carModels, "apex-v10", tuningModels, "balanced");
  const boostedCar = globalThis.window.ApexPhysics.createPlayerVehicle(track, carModels, "apex-v10", tuningModels, "balanced");

  boostedCar.nitro = 40;
  globalThis.window.ApexPhysics.applyRaceBoosters(boostedCar, ["nitro_starter", "tuning_kit", "extra_tank"]);
  assert.equal(boostedCar.nitro, 100, "Nitro Starter fills nitro to 100 at race launch");
  assert.equal(boostedCar.boosterTuningKit, true);
  assert.equal(boostedCar.nitroExtraTank, true);

  // Step both cars 60 frames with throttle + nitro and verify Extra Tank burns slower & Tuning Kit accelerates faster
  const dt = 1 / 120;
  const input = { throttle: 1, brake: 0, handbrake: 0, steer: 0, nitro: true };
  for (let i = 0; i < 120; i++) {
    globalThis.window.ApexPhysics.stepPlayerVehicle(baseCar, input, track, dt, "clear", false, []);
    globalThis.window.ApexPhysics.stepPlayerVehicle(boostedCar, input, track, dt, "clear", false, []);
  }
  assert.ok(boostedCar.nitro > baseCar.nitro + 3.0, "Extra Tank slows nitro drain rate during boost");
  assert.ok(boostedCar.speedKmh > baseCar.speedKmh, "Tuning Kit increases longitudinal acceleration");
});

test("Session 17 Lobby DOM, CSS & Engine Wiring — exact 8-Player LAN Lobby, Boosters, 3-Card Vote Track, Chat, and no backdrop-filter", () => {
  assert.match(htmlText, /id="mp-self-pfp"/);
  assert.match(htmlText, /id="mp-self-level"[^>]*>LVL 0</);
  assert.match(htmlText, /id="mp-self-car-spec"/);
  assert.match(htmlText, /class="mp-car-preview-stage"/);
  assert.match(htmlText, /data-booster="nitro_starter"[\s\S]*Nitro Starter/);
  assert.match(htmlText, /data-booster="tuning_kit"[\s\S]*Tuning Kit/);
  assert.match(htmlText, /data-booster="extra_tank"[\s\S]*Extra Tank/);
  assert.match(htmlText, /id="mp-opp-count"[^>]*>Opponents: 0\/8</);
  assert.match(htmlText, /id="mp-opponent-cards"/);
  assert.match(htmlText, /id="mp-vote-track-strip"/);
  assert.match(htmlText, /id="mp-chat-feed"/);
  assert.match(htmlText, /id="btn-mp-leave"[^>]*>LEAVE LOBBY</);
  assert.match(htmlText, /id="btn-mp-change-vehicle"[^>]*>CHANGE VEHICLE</);
  assert.match(htmlText, /id="btn-mp-ready"[^>]*>READY</);
  assert.match(htmlText, /id="btn-start"[^>]*>START RACE</);

  assert.match(mainText, /Icelandic Volcanic Glacier/);
  assert.match(mainText, /Neon Canyon & Coastal City/);
  assert.match(mainText, /Tokyo Rain-Slicked Expressway/);
  assert.doesNotMatch(mainText, /Nevada Desert Highway/);
  assert.match(mainText, /netAccum >= \(1 \/ 30\)/);
  assert.match(engineText, /setLobbyPreviewFraming/);

  // Guarantee zero backdrop-filter over WebGL canvas in CSS
  assert.equal(/backdrop-filter\s*:/i.test(cssText), false, "No backdrop-filter CSS blurs over WebGL canvas");
});
