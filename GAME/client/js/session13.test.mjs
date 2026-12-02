import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

globalThis.window = globalThis;
const require = createRequire(import.meta.url);
require("./track.js");
require("./physics.js");
const trackMod = globalThis.window.ApexTrack;
const physicsMod = globalThis.window.ApexPhysics;

const modelsDir = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../../models");
const worldModel = JSON.parse(fs.readFileSync(path.join(modelsDir, "world.json"), "utf8"));
const carModels = JSON.parse(fs.readFileSync(path.join(modelsDir, "cars.json"), "utf8"));
const tuningModels = JSON.parse(fs.readFileSync(path.join(modelsDir, "tuning.json"), "utf8"));

test("Session 13 — Car Mastery Extra Life shields 1st collision and re-arms after banking", () => {
  const track = trackMod.createCircuitTrack(worldModel, "coastal");
  const car = physicsMod.createPlayerVehicle(track, carModels, "apex-v10", tuningModels, "balanced");
  physicsMod.setMasteryPerks(car, { extraLife: true });

  physicsMod.addSkillPoints(car, 500, "DRIFT");
  assert.ok(car.activeSkillPoints >= 500);

  // First impact absorbed by Extra Life shield
  const first = physicsMod.breakSkillChain(car);
  assert.equal(first, "shielded");
  assert.ok(car.activeSkillPoints >= 500, "Skill chain preserved after 1st impact");
  assert.equal(car.skillLabel, "EXTRA LIFE SAVED!");
  assert.equal(car.skillShieldReady, false);

  // Second impact during same chain breaks it
  const second = physicsMod.breakSkillChain(car);
  assert.equal(second, "broken");
  assert.equal(car.activeSkillPoints, 0);

  // Re-arms after banking a new chain
  physicsMod.addSkillPoints(car, 300, "NEAR MISS");
  physicsMod.bankSkillChain(car);
  assert.equal(car.skillShieldReady, true);
  assert.ok(car.skillScore >= 300);
});

test("Session 13 — Car Mastery Drift King, Double Fever & Nitro Surge measurably boost physics", () => {
  const track = trackMod.createCircuitTrack(worldModel, "coastal");
  const baseCar = physicsMod.createPlayerVehicle(track, carModels, "apex-v10", tuningModels, "balanced");
  const perkCar = physicsMod.createPlayerVehicle(track, carModels, "apex-v10", tuningModels, "balanced");
  physicsMod.setMasteryPerks(perkCar, { driftKing: true, nitroSurge: true, doubleFever: true });

  // Double Fever starts Skill Song chain at 3.0x vs 2.0x
  baseCar.skillSongTimer = 30;
  perkCar.skillSongTimer = 30;
  physicsMod.addSkillPoints(baseCar, 200, "SPEED");
  physicsMod.addSkillPoints(perkCar, 200, "SPEED");
  assert.equal(baseCar.skillMultiplier, 2.0);
  assert.equal(perkCar.skillMultiplier, 3.0);

  // Nitro Surge recharges faster when not boosting
  baseCar.nitro = 40;
  perkCar.nitro = 40;
  const idleInput = { throttle: true, brake: false, left: false, right: false, handbrake: false, nitro: false };
  for (let i = 0; i < 60; i++) {
    physicsMod.stepPlayerVehicle(baseCar, idleInput, track, 0.02, "clear", false, []);
    physicsMod.stepPlayerVehicle(perkCar, idleInput, track, 0.02, "clear", false, []);
  }
  assert.ok(perkCar.nitro > baseCar.nitro + 1.0, `Nitro Surge refill (${perkCar.nitro.toFixed(2)}) > base (${baseCar.nitro.toFixed(2)})`);

  // Drift King +25% drift skill generation
  baseCar.activeSkillPoints = 0;
  perkCar.activeSkillPoints = 0;
  baseCar.skillSongTimer = 0;
  perkCar.skillSongTimer = 0;
  const driftInput = { throttle: true, brake: false, left: true, right: false, handbrake: true, nitro: false };
  // Give both identical initial forward + sideways velocity
  const heading = baseCar.yaw;
  for (const c of [baseCar, perkCar]) {
    c.vx = Math.sin(heading) * 32 + Math.cos(heading) * 14;
    c.vz = Math.cos(heading) * 32 - Math.sin(heading) * 14;
  }
  physicsMod.stepPlayerVehicle(baseCar, driftInput, track, 0.05, "clear", false, []);
  physicsMod.stepPlayerVehicle(perkCar, driftInput, track, 0.05, "clear", false, []);
  assert.ok(perkCar.activeSkillPoints > baseCar.activeSkillPoints * 1.15, "Drift King generates ~25% more drift skill pts");
});

test("Session 13 — The Eliminator 3-round lifecycle progresses to Victory & handles timeout", () => {
  const track = trackMod.createCircuitTrack(worldModel, "canyon");
  const player = physicsMod.createPlayerVehicle(track, carModels, "apex-v10", tuningModels, "balanced");
  const rivals = physicsMod.createAiRivals(track, carModels);
  const elim = physicsMod.createEliminatorSession(track, player, rivals);

  assert.equal(elim.active, true);
  assert.equal(elim.round, 1);
  assert.equal(elim.title, "PACE SURVIVAL");

  // Round 1: hold 180 km/h until round 1 clears
  player.speedKmh = 180;
  let r1Ev = null;
  for (let i = 0; i < 40 && !r1Ev; i++) {
    r1Ev = physicsMod.stepEliminatorSession(elim, player, rivals, track, 0.5);
  }
  assert.ok(r1Ev && r1Ev.roundCleared === 1 && r1Ev.nextRound === 2, "Round 1 clears into Round 2");
  assert.equal(elim.round, 2);
  assert.equal(elim.title, "HUNTER PURSUIT");

  // Round 2: stay ahead of chaser at 165 km/h
  player.speedKmh = 165;
  player.raceProgress += 0.05;
  let r2Ev = null;
  for (let i = 0; i < 40 && !r2Ev; i++) {
    r2Ev = physicsMod.stepEliminatorSession(elim, player, rivals, track, 0.5);
  }
  assert.ok(r2Ev && r2Ev.roundCleared === 2 && r2Ev.nextRound === 3, "Round 2 clears into Final Showdown");
  assert.equal(elim.round, 3);
  assert.equal(elim.driversLeft, 2);

  // Round 3: cross showdownTargetProgress ahead of chaser -> Victory
  player.raceProgress = elim.showdownTargetProgress + 0.002;
  const winEv = physicsMod.stepEliminatorSession(elim, player, rivals, track, 0.05);
  assert.ok(winEv && winEv.finished && winEv.won, "Crossing finish gate wins The Eliminator");
  assert.equal(winEv.rewardCr, 10000);
  assert.equal(winEv.rewardXp, 3000);
  assert.equal(winEv.rewardSp, 2);
  assert.equal(winEv.rewardSpins, 1);
  assert.equal(elim.active, false);

  // Timeout failure branch
  const failElim = physicsMod.createEliminatorSession(track, player, rivals);
  player.speedKmh = 40;
  let timeoutEv = null;
  for (let i = 0; i < 80 && !timeoutEv; i++) {
    timeoutEv = physicsMod.stepEliminatorSession(failElim, player, rivals, track, 0.5);
  }
  assert.ok(timeoutEv && timeoutEv.finished && !timeoutEv.won, "Failing pace timer triggers Eliminated loss payout");
  assert.equal(failElim.failed, true);
});

test("Session 13 — Real-world acceleration (Porsche 911 default 0-100 in ~3.4s), zero ramps on all maps, and analog touch controls", () => {
  // Verify ramps are removed from every circuit in world.json
  for (const key of Object.keys(worldModel.circuits)) {
    const t = trackMod.createCircuitTrack(worldModel, key);
    assert.equal(t.dangerSign, null, `Circuit ${key} should have no dangerSign ramp`);
  }

  // Verify Porsche 911 Carrera 4S is the default vehicle
  assert.equal(carModels.defaultVehicle, "porsche-911");

  const straightTrack = {
    ROAD_HALF_WIDTH: 10,
    sampleAtProgress: () => ({ x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: 1, rx: 1, rz: 0 }),
    projectPoint: () => ({ lateral: 0, u: 0.1, sample: { y: 0, ty: 0, rx: 1, rz: 0 } }),
    bonusBoards: [],
    speedTrapU: 0.9,
    dangerSign: null,
  };

  // Measure Porsche 911 Carrera 4S real-world 0-100 km/h time (~3.4s) and proportional analog throttle
  const porscheFull = physicsMod.createPlayerVehicle(straightTrack, carModels, "porsche-911", tuningModels, "balanced");
  const porscheHalf = physicsMod.createPlayerVehicle(straightTrack, carModels, "porsche-911", tuningModels, "balanced");
  let zeroTo100Sec = null;
  for (let i = 1; i <= 300; i++) {
    physicsMod.stepPlayerVehicle(porscheFull, { throttle: 1, brake: 0, left: false, right: false, steerAxis: 0 }, straightTrack, 0.02, "clear", false, []);
    physicsMod.stepPlayerVehicle(porscheHalf, { throttle: 0.45, brake: 0, left: false, right: false, steerAxis: 0 }, straightTrack, 0.02, "clear", false, []);
    if (zeroTo100Sec === null && porscheFull.speedKmh >= 100) {
      zeroTo100Sec = i * 0.02;
    }
  }
  assert.ok(
    zeroTo100Sec !== null && zeroTo100Sec >= 2.7 && zeroTo100Sec <= 4.1,
    `Porsche 911 Carrera 4S 0-100 km/h should be realistic (~3.4s, got ${zeroTo100Sec}s)`
  );
  assert.ok(
    porscheHalf.speedKmh > 40 && porscheHalf.speedKmh < porscheFull.speedKmh * 0.72,
    `Analog 0.45 pedal feathering (${porscheHalf.speedKmh.toFixed(1)}) accelerates proportionally less than full throttle (${porscheFull.speedKmh.toFixed(1)})`
  );

  // Separate short steering test with positive steerAxis (touch right turn)
  const track = trackMod.createCircuitTrack(worldModel, "coastal");
  const steerCar = physicsMod.createPlayerVehicle(track, carModels, "porsche-911", tuningModels, "balanced");
  const initialYaw = steerCar.yaw;
  for (let i = 0; i < 25; i++) {
    physicsMod.stepPlayerVehicle(steerCar, { throttle: 0.8, brake: 0, left: false, right: false, steerAxis: 0.8 }, track, 0.02, "clear", false, []);
  }
  assert.ok(steerCar.steer < -0.35, `Positive analog steerAxis turns right cleanly (steer=${steerCar.steer.toFixed(3)})`);
  assert.ok(steerCar.yaw < initialYaw - 0.02, "Vehicle yaw rotates clockwise under positive touch steerAxis");

  // Top-speed aero equilibrium & real-world 0-100 km/h verification across ALL 7 vehicles
  const expectedRanges = {
    "porsche-911": [2.9, 4.1, 300],
    "apex-v10": [2.5, 3.6, 315],
    "valkyrie-gt": [2.4, 3.5, 310],
    "touge-rx": [3.0, 4.5, 290],
    "solaris-ev": [1.8, 2.7, 325],
    "raiden-rally": [2.5, 3.6, 305],
    "titan-v12": [2.2, 3.3, 340],
  };
  for (const [vKey, [minSec, maxSec, minTopKmh]] of Object.entries(expectedRanges)) {
    const vCar = physicsMod.createPlayerVehicle(straightTrack, carModels, vKey, tuningModels, "balanced");
    let vT100 = null;
    for (let i = 1; i <= 3000; i++) {
      physicsMod.stepPlayerVehicle(vCar, { throttle: 1, brake: 0, left: false, right: false, steerAxis: 0 }, straightTrack, 0.02, "clear", false, []);
      if (vT100 === null && vCar.speedKmh >= 100) vT100 = i * 0.02;
    }
    assert.ok(
      vT100 !== null && vT100 >= minSec && vT100 <= maxSec,
      `${vKey} 0-100 km/h should be within [${minSec}, ${maxSec}]s (got ${vT100}s)`
    );
    assert.ok(
      vCar.speedKmh >= minTopKmh,
      `${vKey} should reach >= ${minTopKmh} km/h real top speed (got ${vCar.speedKmh.toFixed(1)})`
    );
  }

  // Verify AI rivals accelerate realistically from 0 m/s using their real vehicle specs
  const aiRivals = physicsMod.createAiRivals(track, carModels);
  for (const bot of aiRivals) {
    assert.ok(bot.spec && bot.spec.massKg > 0 && bot.spec.powerKw > 0, `AI rival ${bot.name} has real-world vehicle spec`);
    bot.speedMps = 0;
  }
  const refPlayer = physicsMod.createPlayerVehicle(track, carModels, "porsche-911", tuningModels, "balanced");
  for (let i = 0; i < 150; i++) {
    physicsMod.stepAiRivals(aiRivals, refPlayer, track, 0.02, false, "clear");
  }
  const evBot = aiRivals.find((b) => b.vehicle === "solaris-ev");
  const rxBot = aiRivals.find((b) => b.vehicle === "touge-rx");
  assert.ok(evBot && rxBot && evBot.speedMps > rxBot.speedMps, `AI Solaris EV (${(evBot.speedMps * 3.6).toFixed(1)} km/h) launches faster than AI Touge RX (${(rxBot.speedMps * 3.6).toFixed(1)} km/h) under real-world physics`);

  // Verify ambient traffic uses real-world commuter acceleration after a slowdown
  require("./traffic.js");
  const trafficMod = globalThis.window.ApexTraffic;
  const traffic = trafficMod.createTraffic(track, 3);
  traffic[0].speedMps = 2.0;
  for (let i = 0; i < 150; i++) {
    trafficMod.stepTraffic(traffic, null, track, 0.02, "clear");
  }
  assert.ok(traffic[0].speedMps > 10 && traffic[0].speedMps < 26, `Ambient traffic accelerates realistically back toward cruise speed (got ${(traffic[0].speedMps * 3.6).toFixed(1)} km/h)`);
});

test("Guardrail side-rubbing — preserves momentum and decreases speed by 3 km/h per second instead of dropping to zero", () => {
  // Verify every circuit exposes consistent RAIL_OFFSET and RAIL_LIMIT aligned to car width
  for (const key of Object.keys(worldModel.circuits)) {
    const t = trackMod.createCircuitTrack(worldModel, key);
    assert.ok(Math.abs(t.RAIL_OFFSET - (t.ROAD_HALF_WIDTH + 2.15)) < 1e-6, `${key} RAIL_OFFSET matches visible guardrail`);
    assert.ok(Math.abs(t.RAIL_LIMIT - (t.RAIL_OFFSET - 0.98)) < 1e-6, `${key} RAIL_LIMIT matches car body contact face`);
  }

  // Straight test track matching track.js convention (tx=0, tz=1 => rx=-1, rz=0, lateral=-x)
  const railTrack = {
    ROAD_HALF_WIDTH: 10.0,
    RAIL_OFFSET: 12.15,
    RAIL_CAR_HALF_WIDTH: 0.98,
    RAIL_LIMIT: 11.17,
    sampleAtProgress: () => ({ x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: 1, rx: -1, rz: 0 }),
    projectPoint: (x, z) => ({
      lateral: -x,
      u: ((z / 1000) % 1 + 1) % 1,
      sample: { x: 0, y: 0, z, tx: 0, ty: 0, tz: 1, rx: -1, rz: 0 },
    }),
    bonusBoards: [],
    speedTrapU: 0.9,
    dangerSign: null,
  };

  // Start car at 180 km/h (50 m/s) angled into the right railing (x = -RAIL_LIMIT, lateral = +RAIL_LIMIT) while holding throttle
  const car = physicsMod.createPlayerVehicle(railTrack, carModels, "porsche-911", tuningModels, "balanced");
  car.x = -(railTrack.RAIL_LIMIT + 0.05);
  car.z = 10;
  car.yaw = -0.14; // angled slightly toward right railing (-X)
  car.vx = Math.sin(car.yaw) * 50.0;
  car.vz = Math.cos(car.yaw) * 50.0;
  car.speedKmh = 180.0;

  const dt = 1 / 60;
  for (let i = 0; i < 60; i++) {
    physicsMod.stepPlayerVehicle(
      car,
      { throttle: 1, brake: 0, left: false, right: true, handbrake: false, nitro: false },
      railTrack,
      dt,
      "clear",
      false,
      []
    );
  }

  assert.equal(car.railRubbing, true, "Car registers active railing rubbing");
  assert.equal(car.railRubSide, 1, "Car registers right railing contact side");
  assert.ok(Math.abs(car.x) <= railTrack.RAIL_LIMIT + 1e-4, `Car stays flush inside railing (|${car.x.toFixed(3)}| <= ${railTrack.RAIL_LIMIT})`);
  assert.ok(car.speedKmh > 170, `Car speed never drops to zero on rail strike (got ${car.speedKmh.toFixed(2)} km/h)`);
  const speedDropKmh = 180.0 - car.speedKmh;
  assert.ok(
    Math.abs(speedDropKmh - 3.0) < 0.25,
    `Expected ~3.0 km/h speed drop in 1 second of railing rubbing (got ${speedDropKmh.toFixed(2)} km/h, final=${car.speedKmh.toFixed(2)} km/h)`
  );

  // Steering left cleanly detaches from the right railing and allows normal acceleration
  const speedBeforeDetach = car.speedKmh;
  for (let i = 0; i < 30; i++) {
    physicsMod.stepPlayerVehicle(
      car,
      { throttle: 1, brake: 0, left: true, right: false, handbrake: false, nitro: false },
      railTrack,
      dt,
      "clear",
      false,
      []
    );
  }
  assert.equal(car.railRubbing, false, "Steering away from railing cleanly detaches");
  assert.ok(-car.x < railTrack.RAIL_LIMIT - 0.1, "Car moves back onto the road surface");
  assert.ok(car.speedKmh > speedBeforeDetach, `Car accelerates normally after detaching (${car.speedKmh.toFixed(1)} > ${speedBeforeDetach.toFixed(1)})`);
});

test("NPC crash physics — defines player & NPC masses, transfers 50% KE above 100 km/h pushing NPC away, and computes linear momenta", () => {
  require("./traffic.js");
  const trafficMod = globalThis.window.ApexTraffic;
  const track = trackMod.createCircuitTrack(worldModel, "coastal");

  // 1. Verify explicit mass definitions for player (Porsche 911), ambient traffic NPC, and AI rivals
  const player = physicsMod.createPlayerVehicle(track, carModels, "porsche-911", tuningModels, "balanced");
  const traffic = trafficMod.createTraffic(track, 2);
  const rivals = physicsMod.createAiRivals(track, carModels);
  assert.equal(player.massKg, 1565, "Player Porsche 911 mass is explicitly defined (1565 kg)");
  assert.equal(traffic[0].massKg, 1520, "Ambient traffic NPC mass is explicitly defined (1520 kg)");
  assert.equal(rivals[0].massKg, 1340, "AI rival Valkyrie mass is explicitly defined (1340 kg)");

  // 2. High-speed (> 100 km/h) crash at 180 km/h (50 m/s) into cruising NPC traffic car
  const npc = traffic[0];
  player.x = npc.x - 0.3;
  player.z = npc.z - 1.6;
  player.yaw = 0;
  player.vx = 0;
  player.vz = 50.0; // 180 km/h
  player.speedKmh = 180.0;

  npc.vx = 0;
  npc.vz = 20.0; // 72 km/h cruising ahead
  npc.speedMps = 20.0;
  npc.yaw = 0;
  npc.hitCooldown = 0;

  const expectedKeBefore = 0.5 * 1565 * 50 * 50; // 1,956,250 J
  const expectedP1Before = 1565 * 50; // 78,250 kg*m/s
  const expectedP2Before = 1520 * 20; // 30,400 kg*m/s

  const col = physicsMod.resolveVehicleCollision(player, npc, 2.35);
  assert.ok(col && col.highSpeedKeTransfer === true, "Impact above 100 km/h triggers high-speed KE transfer");
  assert.ok(Math.abs(col.kePlayerBefore - expectedKeBefore) < 1e-3, "Pre-crash player KE matches 0.5 * m * v^2");
  assert.ok(Math.abs(col.keTransferred - 0.5 * expectedKeBefore) < 1e-2, "Transfers exactly 50% of player KE to NPC");
  assert.ok(Math.abs(col.kePlayerAfter - 0.5 * expectedKeBefore) < 1e-2, "Player retains 50% of its KE");
  assert.ok(Math.abs(col.keNpcAfter - (col.keNpcBefore + col.keTransferred)) < 1e-1, "NPC gains the exact transferred KE");

  // Player speed must be v / sqrt(2) (~127.28 km/h), never dropping to 0
  const expectedAfterKmh = 180 / Math.SQRT2;
  assert.ok(
    Math.abs(col.playerSpeedAfterKmh - expectedAfterKmh) < 0.2,
    `Player continues at ~${expectedAfterKmh.toFixed(1)} km/h instead of 0 (got ${col.playerSpeedAfterKmh.toFixed(1)} km/h)`
  );

  // Momenta (p = m * v) computed accurately for both player & NPC
  assert.ok(Math.abs(col.playerMomentumBefore.mag - expectedP1Before) < 1e-2, "Pre-crash player momentum = m_player * v_player");
  assert.ok(Math.abs(col.npcMomentumBefore.mag - expectedP2Before) < 1e-2, "Pre-crash NPC momentum = m_npc * v_npc");
  assert.ok(Math.abs(col.playerMomentumAfter.mag - player.momentumKgMps) < 1e-2, "Player post-crash scalar momentum synced");
  assert.ok(Math.abs(col.npcMomentumAfter.mag - npc.momentumKgMps) < 1e-2, "NPC post-crash scalar momentum synced");
  assert.ok(col.npcMomentumAfter.mag > expectedP2Before + 20000, "NPC momentum surges as it gets pushed away");
  assert.ok(npc.knockTimer > 1.0, "NPC enters free-body knockback skid state");

  // Stepping traffic forward physically launches the NPC away instead of snapping back to spline
  const startNpcX = npc.x;
  const startNpcZ = npc.z;
  for (let i = 0; i < 20; i++) {
    trafficMod.stepTraffic(traffic, null, track, 0.02, "clear");
  }
  const displaced = Math.hypot(npc.x - startNpcX, npc.z - startNpcZ);
  assert.ok(displaced > 10.0, `Knocked NPC physically travels away across the road (${displaced.toFixed(1)}m)`);

  // 3. Standard-speed (<= 100 km/h) crash conserves total 2D linear momentum
  const pSlow = physicsMod.createPlayerVehicle(track, carModels, "porsche-911", tuningModels, "balanced");
  const bot = rivals[0];
  pSlow.x = bot.x;
  pSlow.z = bot.z - 1.5;
  pSlow.vx = 0;
  pSlow.vz = 20.0; // 72 km/h (<= 100 km/h)
  bot.vx = 0;
  bot.vz = 8.0;
  bot.hitCooldown = 0;
  const slowCol = physicsMod.resolveVehicleCollision(pSlow, bot, 2.35);
  assert.equal(slowCol.highSpeedKeTransfer, false, "Crash at 72 km/h uses standard momentum conservation");
  const totalPxBefore = slowCol.playerMomentumBefore.x + slowCol.npcMomentumBefore.x;
  const totalPzBefore = slowCol.playerMomentumBefore.z + slowCol.npcMomentumBefore.z;
  const totalPxAfter = slowCol.playerMomentumAfter.x + slowCol.npcMomentumAfter.x;
  const totalPzAfter = slowCol.playerMomentumAfter.z + slowCol.npcMomentumAfter.z;
  assert.ok(Math.abs(totalPxAfter - totalPxBefore) < 1e-3, "Total X momentum conserved at <= 100 km/h");
  assert.ok(Math.abs(totalPzAfter - totalPzBefore) < 1e-3, "Total Z momentum conserved at <= 100 km/h");
});




