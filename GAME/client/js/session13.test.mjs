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
  const track = trackMod.createCircuitTrack(worldModel, "iceland");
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
  const track = trackMod.createCircuitTrack(worldModel, "iceland");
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

  // Zero auto-regen when driving straight without drifting
  baseCar.nitro = 40;
  perkCar.nitro = 40;
  const idleInput = { throttle: true, brake: false, left: false, right: false, handbrake: false, nitro: false };
  for (let i = 0; i < 60; i++) {
    physicsMod.stepPlayerVehicle(baseCar, idleInput, track, 0.02, "clear", false, []);
    physicsMod.stepPlayerVehicle(perkCar, idleInput, track, 0.02, "clear", false, []);
  }
  assert.equal(baseCar.nitro, 40, `Driving straight must NOT auto-regen nitro (got ${baseCar.nitro.toFixed(2)})`);
  assert.equal(perkCar.nitro, 40, `Driving straight must NOT auto-regen nitro with perks (got ${perkCar.nitro.toFixed(2)})`);

  // Nitro Surge recharges faster while drifting
  const driftNitroInput = { throttle: true, brake: false, left: true, right: false, handbrake: true, nitro: false };
  const h0 = baseCar.yaw;
  for (const c of [baseCar, perkCar]) {
    c.vx = Math.sin(h0) * 32 + Math.cos(h0) * 14;
    c.vz = Math.cos(h0) * 32 - Math.sin(h0) * 14;
  }
  for (let i = 0; i < 30; i++) {
    physicsMod.stepPlayerVehicle(baseCar, driftNitroInput, track, 0.02, "clear", false, []);
    physicsMod.stepPlayerVehicle(perkCar, driftNitroInput, track, 0.02, "clear", false, []);
  }
  assert.ok(baseCar.nitro > 45, `Drifting must recharge nitro (got ${baseCar.nitro.toFixed(2)})`);
  assert.ok(perkCar.nitro > baseCar.nitro + 1.0, `Nitro Surge drift refill (${perkCar.nitro.toFixed(2)}) > base (${baseCar.nitro.toFixed(2)})`);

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
  const track = trackMod.createCircuitTrack(worldModel, "neon_canyon");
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
  const track = trackMod.createCircuitTrack(worldModel, "iceland");
  const steerCar = physicsMod.createPlayerVehicle(track, carModels, "porsche-911", tuningModels, "balanced");
  const initialYaw = steerCar.yaw;
  for (let i = 0; i < 25; i++) {
    physicsMod.stepPlayerVehicle(steerCar, { throttle: 0.8, brake: 0, left: false, right: false, steerAxis: 0.8 }, track, 0.02, "clear", false, []);
  }
  assert.ok(steerCar.steer < -0.35, `Positive analog steerAxis turns right cleanly (steer=${steerCar.steer.toFixed(3)})`);
  assert.ok(steerCar.yaw < initialYaw - 0.02, "Vehicle yaw rotates clockwise under positive touch steerAxis");

  // Top-speed equilibrium (205..355 stock -> 245..400 max, +30 km/h Nitro) & real-world 0-100 km/h across ALL 7 vehicles
  const expectedRanges = {
    "porsche-911": [2.9, 4.3, 279, 283, 325],
    "apex-v10": [2.2, 3.6, 295, 299, 342],
    "valkyrie-gt": [2.1, 3.5, 319, 323, 366],
    "touge-rx": [2.9, 4.7, 202, 206, 245],
    "solaris-ev": [1.8, 2.9, 335, 339, 382],
    "raiden-rally": [2.4, 3.9, 272, 276, 318],
    "titan-v12": [2.0, 3.5, 352, 356, 400],
  };
  for (const [vKey, [minSec, maxSec, minTopKmh, maxStockLimitKmh, targetMaxKmh]] of Object.entries(expectedRanges)) {
    const vCar = physicsMod.createPlayerVehicle(straightTrack, carModels, vKey, tuningModels, "balanced");
    let vT100 = null;
    for (let i = 1; i <= 2400; i++) {
      physicsMod.stepPlayerVehicle(vCar, { throttle: 1, brake: 0, left: false, right: false, steerAxis: 0 }, straightTrack, 0.02, "clear", false, []);
      if (vT100 === null && vCar.speedKmh >= 100) vT100 = i * 0.02;
    }
    assert.ok(
      vT100 !== null && vT100 >= minSec && vT100 <= maxSec,
      `${vKey} 0-100 km/h should be within [${minSec}, ${maxSec}]s (got ${vT100}s)`
    );
    assert.ok(
      vCar.speedKmh >= minTopKmh && vCar.speedKmh <= maxStockLimitKmh,
      `${vKey} normal stock top speed must sit in [${minTopKmh}, ${maxStockLimitKmh}] km/h (got ${vCar.speedKmh.toFixed(1)})`
    );

    // Also verify full upgrades reach exact maxKmh (<= 400) on gas and maxKmh + 30 (<= 430) with Nitro
    const vMaxNormal = physicsMod.createPlayerVehicle(straightTrack, carModels, vKey, tuningModels, "topspeed");
    physicsMod.setUpgrades(vMaxNormal, { engine: 5, tires: 5, brakes: 5, nitro: 5, stageVersion: 5 });
    const vMaxNitro = physicsMod.createPlayerVehicle(straightTrack, carModels, vKey, tuningModels, "topspeed");
    physicsMod.setUpgrades(vMaxNitro, { engine: 5, tires: 5, brakes: 5, nitro: 5, stageVersion: 5 });
    for (let i = 0; i < 1800; i++) {
      vMaxNitro.nitro = 100;
      physicsMod.stepPlayerVehicle(vMaxNormal, { throttle: 1 }, straightTrack, 0.02, "clear", false, []);
      physicsMod.stepPlayerVehicle(vMaxNitro, { throttle: 1, nitro: true, nitroShockwave: true }, straightTrack, 0.02, "clear", false, []);
    }
    assert.ok(Math.abs(vMaxNormal.speedKmh - targetMaxKmh) < 2.5 && vMaxNormal.speedKmh <= 400.5, `${vKey} maxed normal top speed must hit ~${targetMaxKmh} km/h (got ${vMaxNormal.speedKmh.toFixed(2)})`);
    assert.ok(Math.abs(vMaxNitro.speedKmh - (targetMaxKmh + 30)) < 2.5 && vMaxNitro.speedKmh <= 430.5, `${vKey} maxed Nitro top speed must hit ~${targetMaxKmh + 30} km/h (got ${vMaxNitro.speedKmh.toFixed(2)})`);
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

test("Guardrail side-rubbing — inflicts massive speed loss per second while allowing clean detachment", () => {
  // Verify every circuit exposes consistent RAIL_OFFSET and RAIL_LIMIT aligned to car width
  for (const key of Object.keys(worldModel.circuits)) {
    const t = trackMod.createCircuitTrack(worldModel, key);
    if (t.isArena) continue;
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
  assert.ok(car.speedKmh > 25, `Car slides forward without hard-freezing to zero on rail strike (got ${car.speedKmh.toFixed(2)} km/h)`);
  const speedDropKmh = 180.0 - car.speedKmh;
  assert.ok(
    speedDropKmh >= 45.0,
    `Expected massive railing speed loss (>= 45 km/h in 1s of rubbing, got ${speedDropKmh.toFixed(2)} km/h, final=${car.speedKmh.toFixed(2)} km/h)`
  );

  // Steering left cleanly detaches from the right railing and allows normal acceleration
  const speedBeforeDetach = car.speedKmh;
  let minPostDetachKmh = Infinity;
  let detachedAt = -1;
  for (let i = 0; i < 60; i++) {
    physicsMod.stepPlayerVehicle(
      car,
      { throttle: 1, brake: 0, left: true, right: false, handbrake: false, nitro: false },
      railTrack,
      dt,
      "clear",
      false,
      []
    );
    if (!car.railRubbing) {
      if (detachedAt === -1) detachedAt = i;
      if (car.speedKmh < minPostDetachKmh) minPostDetachKmh = car.speedKmh;
    }
  }
  assert.equal(car.railRubbing, false, "Steering away from railing cleanly detaches");
  assert.ok(detachedAt >= 0 && detachedAt < 25, `Car detaches cleanly within ~0.4s (detached at step ${detachedAt})`);
  assert.ok(-car.x < railTrack.RAIL_LIMIT - 0.1, "Car moves back onto the road surface");
  assert.ok(car.speedKmh > minPostDetachKmh + 8.0, `Car accelerates smoothly after detaching (${car.speedKmh.toFixed(1)} > ${minPostDetachKmh.toFixed(1)})`);
  assert.ok(car.speedKmh > speedBeforeDetach, `Car regains speed past pre-detach level after 1s (${car.speedKmh.toFixed(1)} > ${speedBeforeDetach.toFixed(1)})`);
});

test("NPC crash physics — defines player & NPC masses, transfers 50% KE above 100 km/h pushing NPC away, and computes linear momenta", () => {
  require("./traffic.js");
  const trafficMod = globalThis.window.ApexTraffic;
  const track = trackMod.createCircuitTrack(worldModel, "tokyo");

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

test("Drift telemetry, steering self-centering & fixed-timestep 120Hz stability above 250 km/h", () => {
  const track = trackMod.createCircuitTrack(worldModel, "iceland");
  const car = physicsMod.createPlayerVehicle(track, carModels, "apex-v10", tuningModels, "balanced");

  // 1. Induce an active slide on wet asphalt, release steer -> caster self-centering pulls steer into slide then returns toward 0
  const heading = car.yaw;
  const fx = Math.sin(heading);
  const fz = Math.cos(heading);
  const rx = -fz;
  const rz = fx;
  car.vx = fx * 28 + rx * 9;
  car.vz = fz * 28 + rz * 9;
  car.steer = 0.25;
  physicsMod.stepPlayerVehicle(car, { throttle: 0.5, brake: 0, left: false, right: false, handbrake: false, nitro: false }, track, 1 / 120, "clear", false, []);
  assert.ok(Number.isFinite(car.signedDriftAngleDeg) && Math.abs(car.signedDriftAngleDeg) > 10, "signedDriftAngleDeg reports active slip angle");
  assert.ok(car.steer < 0.25, "Releasing steering during drift triggers caster self-centering alignment");

  // 2. High-speed stability at ~240 km/h Nitro cap on Alpine curves using FIXED_DT = 1/120
  const fixedDt = 1 / 120;
  const fastCar = physicsMod.createPlayerVehicle(track, carModels, "titan-v12", tuningModels, "balanced");
  const startSample = track.sampleAtProgress(0.0);
  fastCar.vx = startSample.tx * 66; // ~237 km/h
  fastCar.vz = startSample.tz * 66;
  fastCar.speedKmh = 237.6;
  for (let i = 0; i < 240; i++) {
    physicsMod.stepPlayerVehicle(
      fastCar,
      { throttle: 1, brake: 0, left: false, right: false, steerAxis: 0, handbrake: false, nitro: true },
      track,
      fixedDt,
      "clear",
      false,
      []
    );
  }
  assert.ok(Number.isFinite(fastCar.x) && Number.isFinite(fastCar.y) && Number.isFinite(fastCar.z), "Positions stay finite at max Nitro speed");
  assert.ok(fastCar.speedKmh > 260 && fastCar.speedKmh <= 385.5, `Car sustains Nitro pace smoothly <= 385 km/h under 120Hz fixed steps (got ${fastCar.speedKmh.toFixed(1)} km/h)`);
  assert.ok(Math.abs(fastCar.lateralOffset) <= track.RAIL_LIMIT + 0.05, "No barrier tunneling at high speed");
});

test("4-Wheel Raycast Suspension, Pacejka Slip, Torque Curve, Speed-Sensitive Steer & Corner Banking", () => {
  // 1. Pacejka Magic Formula rises smoothly to peak then saturates realistically
  const lowSlip = physicsMod.pacejkaMagic(0.05, 10.5, 1.45, 1.0, 0.35);
  const peakSlip = physicsMod.pacejkaMagic(0.18, 10.5, 1.45, 1.0, 0.35);
  const overSlip = physicsMod.pacejkaMagic(0.65, 10.5, 1.45, 1.0, 0.35);
  assert.ok(lowSlip > 0 && peakSlip > lowSlip, "Pacejka force increases from low slip toward peak grip");
  assert.ok(overSlip > 0 && overSlip < peakSlip, "Pacejka force drops off smoothly past traction peak");

  // 2. Engine torque curve (Nm vs RPM) + rev limiter cut
  const p911Spec = carModels.vehicles["porsche-911"];
  const trqIdle = physicsMod.sampleEngineTorqueNm(p911Spec, 1500);
  const trqMid = physicsMod.sampleEngineTorqueNm(p911Spec, 5600);
  const trqLimiter = physicsMod.sampleEngineTorqueNm(p911Spec, 9300);
  assert.ok(trqMid.torqueNm > trqIdle.torqueNm * 1.35, `Mid-range torque (${trqMid.torqueNm.toFixed(1)} Nm) exceeds low-RPM torque (${trqIdle.torqueNm.toFixed(1)} Nm)`);
  assert.equal(trqLimiter.revLimited, true, "Rev limiter triggers at redline");
  assert.ok(trqLimiter.torqueNm < trqMid.torqueNm * 0.25, `Rev limiter cuts torque near redline (${trqLimiter.torqueNm.toFixed(1)} Nm)`);

  // 3. Speed-sensitive steering lock decreases monotonically at highway speeds
  const lockSlow = physicsMod.computeSpeedSensitiveSteerLock(30);
  const lockFast = physicsMod.computeSpeedSensitiveSteerLock(260);
  assert.ok(lockSlow > 0.45 && lockFast < lockSlow * 0.52, `Steering lock tightens at 260 km/h (${lockFast.toFixed(3)} rad vs ${lockSlow.toFixed(3)} rad)`);

  // 4. Banked corners expose non-zero bankAngle and continuous surfaceHeightAt() across road width
  const iceland = trackMod.createCircuitTrack(worldModel, "iceland");
  let maxBank = 0;
  let bankedSample = null;
  for (const s of iceland.samples) {
    if (Math.abs(s.bankAngle || 0) > maxBank) {
      maxBank = Math.abs(s.bankAngle);
      bankedSample = s;
    }
  }
  assert.ok(maxBank > 0.025 && bankedSample, `Iceland highway corners have superelevation banking (max=${(maxBank * 57.3).toFixed(2)} deg)`);
  const leftY = iceland.surfaceHeightAt(bankedSample.x - bankedSample.rx * 6, bankedSample.z - bankedSample.rz * 6);
  const rightY = iceland.surfaceHeightAt(bankedSample.x + bankedSample.rx * 6, bankedSample.z + bankedSample.rz * 6);
  assert.ok(Math.abs(rightY - leftY) > 0.2, `Banked corner raises outer edge above inner edge (delta=${Math.abs(rightY - leftY).toFixed(3)}m)`);

  // 5. 4-Wheel Hooke's Law + Damper Raycast Suspension reacts dynamically to braking dive & acceleration squat
  const car = physicsMod.createPlayerVehicle(iceland, carModels, "porsche-911", tuningModels, "balanced");
  const startS = iceland.sampleAtProgress(0.0);
  car.vx = startS.tx * 40;
  car.vz = startS.tz * 40;
  car.speedKmh = 144;
  for (let i = 0; i < 40; i++) {
    physicsMod.stepPlayerVehicle(car, { throttle: 0, brake: 1, left: false, right: false, handbrake: false, nitro: false }, iceland, 1 / 120, "clear", false, []);
  }
  const frontBrakeComp = (car.suspension.compression[0] + car.suspension.compression[1]) * 0.5;
  const rearBrakeComp = (car.suspension.compression[2] + car.suspension.compression[3]) * 0.5;
  assert.ok(frontBrakeComp > rearBrakeComp + 0.008, `Heavy braking compresses front suspension (${(frontBrakeComp * 1000).toFixed(1)}mm) more than rear (${(rearBrakeComp * 1000).toFixed(1)}mm)`);
  assert.ok(car.suspension.springForceN[0] > 1500, "Hooke's law spring force produces realistic vertical support");

  // Full-throttle acceleration compresses rear suspension more than front (squat)
  for (let i = 0; i < 55; i++) {
    physicsMod.stepPlayerVehicle(car, { throttle: 1, brake: 0, left: false, right: false, handbrake: false, nitro: false }, iceland, 1 / 120, "clear", false, []);
  }
  const frontAccelComp = (car.suspension.compression[0] + car.suspension.compression[1]) * 0.5;
  const rearAccelComp = (car.suspension.compression[2] + car.suspension.compression[3]) * 0.5;
  assert.ok(rearAccelComp > frontAccelComp + 0.005, `Full throttle shifts weight rearward (${(rearAccelComp * 1000).toFixed(1)}mm vs ${(frontAccelComp * 1000).toFixed(1)}mm)`);
  assert.ok(car.engineTorqueNm > 200, `Live engine torque reported during acceleration (${car.engineTorqueNm.toFixed(0)} Nm)`);
});





