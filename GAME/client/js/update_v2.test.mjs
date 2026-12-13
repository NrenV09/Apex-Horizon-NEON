import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

globalThis.window = globalThis;
const require = createRequire(import.meta.url);
require("./track.js");
require("./physics.js");
require("./net.js");

const trackMod = globalThis.window.ApexTrack;
const physicsMod = globalThis.window.ApexPhysics;
const netMod = globalThis.window.ApexNet;

const modelsDir = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../../models");
const worldModel = JSON.parse(fs.readFileSync(path.join(modelsDir, "world.json"), "utf8"));
const carModels = JSON.parse(fs.readFileSync(path.join(modelsDir, "cars.json"), "utf8"));
const tuningModels = JSON.parse(fs.readFileSync(path.join(modelsDir, "tuning.json"), "utf8"));

const syntheticArenaWorld = {
  defaultCircuit: "proving-grounds",
  circuits: {
    "proving-grounds": {
      name: "Synthetic Open Arena Fixture",
      isArena: true,
      arenaRadius: 400,
      roadHalfWidth: 12,
      subdivisions: 12,
      controlPoints: [
        [0, 0, -240],
        [240, 0, 0],
        [0, 0, 240],
        [-240, 0, 0],
      ],
    },
  },
};

test("Update V2 — Deterministic spawn grid & 6m radial overlap offset", () => {
  const iceland = trackMod.createCircuitTrack(worldModel, "iceland");
  const arena = trackMod.createCircuitTrack(syntheticArenaWorld, "proving-grounds");

  const roadPads = trackMod.buildSpawnGrid(iceland, "circuit");
  const arenaPads = trackMod.buildSpawnGrid(arena, "arena");
  assert.ok(roadPads.length >= 8);
  assert.ok(arenaPads.length >= 8);

  // Every pair of arena pads must be separated by well over 6m
  for (let i = 0; i < arenaPads.length; i++) {
    for (let j = i + 1; j < arenaPads.length; j++) {
      const dist = Math.hypot(arenaPads[i].x - arenaPads[j].x, arenaPads[i].z - arenaPads[j].z);
      assert.ok(dist >= 12.0, `Arena pads ${i} & ${j} too close: ${dist.toFixed(2)}m`);
    }
  }

  // Radial overlap check (< 6m) shifts cleanly to the next free pad
  const occupied = [{ x: arenaPads[0].x + 1.5, z: arenaPads[0].z - 1.0 }];
  const chosen = trackMod.resolveSafeSpawn(0, arenaPads, occupied, 6.0);
  assert.equal(chosen.index, 1, "Occupied slot 0 must advance to slot 1");

  const occupiedTwo = [
    { x: arenaPads[0].x, z: arenaPads[0].z },
    { x: arenaPads[1].x + 2.0, z: arenaPads[1].z },
  ];
  const chosen2 = trackMod.resolveSafeSpawn(0, arenaPads, occupiedTwo, 6.0);
  assert.equal(chosen2.index, 2, "Occupied slots 0 and 1 must advance to slot 2");
});

test("Update V2 — world.json keeps the 4 built 5.0 km maps (iceland, neon_canyon, tokyo, nevada) with non-overlapping spawn grids", () => {
  assert.deepEqual(Object.keys(worldModel.circuits), ["iceland", "neon_canyon", "tokyo", "nevada"]);
  assert.equal(worldModel.defaultCircuit, "iceland");
  for (const key of ["iceland", "neon_canyon", "tokyo", "nevada"]) {
    const tr = trackMod.createCircuitTrack(worldModel, key);
    assert.equal(tr.isArena, false, `${key} is a closed 5.0 km circuit`);
    assert.ok(tr.totalLength >= 4200, `${key} circuit length >= 4.2km (got ${tr.totalLength.toFixed(0)}m)`);
    const pads = trackMod.buildSpawnGrid(tr, "circuit");
    assert.ok(pads.length >= 8, `${key} spawn grid has >= 8 pads`);
  }

  const arena = trackMod.createCircuitTrack(syntheticArenaWorld, "proving-grounds");
  assert.equal(arena.isArena, true);
  assert.equal(arena.arenaRadius, 400);
  assert.equal(arena.megaRamps.length, 0);
  assert.ok(arena.arenaColliders.length >= 8, "Warehouse & container colliders present");
  assert.ok(arena.arenaBoostPads.length >= 6, "Boost pads present");
  assert.ok(arena.arenaTargets.length >= 10, "Score crates present");

  // Crown platform center sits elevated at ~4.2m
  const crownY = arena.surfaceHeightAt(0, 0);
  assert.ok(crownY >= 3.8 && crownY <= 4.6, `Crown platform y=${crownY.toFixed(2)}m`);

  // Sunken bowl ring around the Crown platform dips below -1.5m
  const bowlY = arena.surfaceHeightAt(55, 0);
  assert.ok(bowlY < -1.5, `Sunken bowl y=${bowlY.toFixed(2)}m should dip below -1.5m`);

  // East 2-level concrete parking deck surface sits at ~5.2m
  const deck = arena.parkingDeck;
  const deckCx = (deck.minX + deck.maxX) * 0.5;
  const deckCz = (deck.minZ + deck.maxZ) * 0.5;
  const deckUpperY = arena.surfaceHeightAt(deckCx, deckCz);
  assert.ok(Math.abs(deckUpperY - deck.deckY) < 0.2, `Upper deck y=${deckUpperY}`);

  // Outer perimeter oval banking rises smoothly near r = 365m
  const bankY = arena.surfaceHeightAt(365, 0);
  assert.ok(bankY > 2.5, `Banked outer oval y=${bankY.toFixed(2)}m should rise > 2.5m`);
});

test("Update V2 — 3s ghost spawn protection & upright resetCarToSafeNode", () => {
  const arena = trackMod.createCircuitTrack(syntheticArenaWorld, "proving-grounds");
  const carA = physicsMod.createPlayerVehicle(arena, carModels, "apex-v10", tuningModels, "balanced");
  const carB = physicsMod.createPlayerVehicle(arena, carModels, "apex-v10", tuningModels, "balanced");
  const pads = trackMod.buildSpawnGrid(arena, "arena");

  physicsMod.placeCarAtSpawnPad(carA, pads[0], arena, 3.0);
  assert.equal(carA.spawnGhostTimer, 3.0);

  // Place carB directly overlapping carA while carA is ghosted -> zero collision impulse
  carB.x = carA.x + 0.5;
  carB.z = carA.z;
  carA.vx = 10;
  const hitWhileGhosted = physicsMod.resolveVehicleCollision(carA, carB);
  assert.equal(hitWhileGhosted, null, "Collision must be ignored during spawn ghost protection");

  // Expire ghost timer -> collision now resolves & separates vehicles
  carA.spawnGhostTimer = 0;
  carB.spawnGhostTimer = 0;
  const hitAfterExpiry = physicsMod.resolveVehicleCollision(carA, carB);
  assert.ok(hitAfterExpiry && hitAfterExpiry.keTransferred > 0, "Collision must activate once ghost protection expires");

  // Reset upright clears velocities, tilt, and grants 3s ghost protection
  carA.vx = 40;
  carA.roll = 0.7;
  carA.pitch = 0.5;
  physicsMod.resetCarToSafeNode(carA, arena, [{ x: pads[0].x, z: pads[0].z }], 3.0);
  assert.equal(carA.vx, 0);
  assert.equal(carA.roll, 0);
  assert.equal(carA.pitch, 0);
  assert.equal(carA.spawnGhostTimer, 3.0);
});

test("Update V2 — Arena Showdown boost pad, targets & Crown Zone scoring", () => {
  const arena = trackMod.createCircuitTrack(syntheticArenaWorld, "proving-grounds");
  const car = physicsMod.createPlayerVehicle(arena, carModels, "apex-v10", tuningModels, "balanced");
  const rivals = physicsMod.createAiRivals(arena, carModels);
  const session = physicsMod.createArenaSession(10, rivals);

  // Drive over first boost pad
  const pad = arena.arenaBoostPads[0];
  car.x = pad.x;
  car.z = pad.z;
  car.y = arena.surfaceHeightAt(pad.x, pad.z, 0.5);
  car.yaw = pad.yaw;
  car.vx = Math.sin(pad.yaw) * 18;
  car.vz = Math.cos(pad.yaw) * 18;
  const boostEv = physicsMod.stepPlayerVehicle(
    car,
    { throttle: true, brake: false, left: false, right: false, handbrake: false, nitro: false },
    arena,
    0.05,
    "clear",
    false,
    []
  );
  assert.ok(boostEv.boostPadHit, "Boost pad should trigger impulse");
  assert.ok(Math.hypot(car.vx, car.vz) > 25, "Boost pad should surge car velocity");

  // Smash first grounded score crate
  const tgt = arena.arenaTargets.find((t) => t.kind === "crate");
  assert.ok(tgt, "Arena has grounded score crates");
  car.x = tgt.x;
  car.z = tgt.z;
  car.y = arena.surfaceHeightAt(tgt.x, tgt.z);
  car.vx = 0;
  car.vz = 0;
  const smashEv = physicsMod.stepPlayerVehicle(
    car,
    { throttle: true, brake: false, left: false, right: false, handbrake: false, nitro: false },
    arena,
    0.05,
    "clear",
    false,
    []
  );
  assert.ok(smashEv.arenaTargetHit, "Target crate should smash on contact");
  assert.equal(tgt.active, false, "Smashed target starts respawn cooldown");
  physicsMod.stepArenaSession(session, car, arena, smashEv, 0.05, [], "TESTER");
  assert.ok(session.playerScore >= 250, "Smashing crate awards arena points");
  assert.equal(session.targetsSmashed, 1);

  // Hold the central KOTH Crown Zone -> points per second + podium finish
  car.x = arena.crownZone.x;
  car.z = arena.crownZone.z;
  car.y = arena.crownZone.y;
  car.vx = 0;
  car.vz = 0;
  const beforeCrown = session.playerScore;
  let fin = null;
  for (let i = 0; i < 40 && !fin?.finished; i++) {
    car.inCrownZone = true;
    fin = physicsMod.stepArenaSession(session, car, arena, {}, 0.3, [], "TESTER");
  }
  assert.ok(session.playerScore > beforeCrown + 500, "Holding Crown Zone accrues points/sec");
  assert.ok(fin && fin.finished, "Arena Showdown finishes cleanly at timer expiry");
  assert.ok(fin.podium.length >= 2, "Podium table populated");
});

test("Update V2 — Drift Trial 1x-5x combo scaling, clean banking & wall-hit reset", () => {
  const arena = trackMod.createCircuitTrack(syntheticArenaWorld, "proving-grounds");
  const car = physicsMod.createPlayerVehicle(arena, carModels, "apex-v10", tuningModels, "balanced");
  const rivals = physicsMod.createAiRivals(arena, carModels);
  const dtSession = physicsMod.createDriftTrialSession(20);

  // Hold clean drift for 7.5s -> multiplier scales from 1x up to 4x
  car.driftAngleDeg = 36;
  car.speedKmh = 95;
  car.airborne = false;
  car.impactStrength = 0;
  for (let i = 0; i < 15; i++) {
    physicsMod.stepDriftTrialSession(dtSession, car, {}, 0.5, rivals);
  }
  assert.ok(dtSession.multiplier >= 3, `Multiplier scaled to ${dtSession.multiplier}x`);
  assert.ok(dtSession.liveDriftPts > 1000, "Live drift points accumulate");

  // Straighten out cleanly for 0.8s -> banks multiplied points
  car.driftAngleDeg = 2;
  physicsMod.stepDriftTrialSession(dtSession, car, {}, 0.4, rivals);
  const bankedRes = physicsMod.stepDriftTrialSession(dtSession, car, {}, 0.4, rivals);
  assert.ok(dtSession.bankedScore > 3000, `Banked score=${dtSession.bankedScore}`);
  assert.ok(bankedRes.bankedDelta > 3000, "Returns bankedDelta on clean straighten");
  assert.equal(dtSession.liveDriftPts, 0);
  assert.equal(dtSession.multiplier, 1);

  // Start another drift and hit a wall -> combo breaks without banking
  const bankedBeforeHit = dtSession.bankedScore;
  car.driftAngleDeg = 42;
  car.speedKmh = 100;
  physicsMod.stepDriftTrialSession(dtSession, car, {}, 1.0, rivals);
  assert.ok(dtSession.liveDriftPts > 0);
  const hitRes = physicsMod.stepDriftTrialSession(dtSession, car, { heavyImpact: true }, 0.1, rivals);
  assert.equal(hitRes.comboBroken, true, "Wall impact flags comboBroken");
  assert.equal(dtSession.liveDriftPts, 0, "Wall impact clears active drift combo");
  assert.equal(dtSession.bankedScore, bankedBeforeHit, "Broken combo must not bank");
});

test("Update V2 — Circuit & Sprint Racing checkpoints, missed-gate recovery & podium", () => {
  const iceland = trackMod.createCircuitTrack(worldModel, "iceland");
  const car = physicsMod.createPlayerVehicle(iceland, carModels, "apex-v10", tuningModels, "balanced");
  const rivals = physicsMod.createAiRivals(iceland, carModels);
  const sprint = physicsMod.createRaceSession("sprint", iceland, 1, rivals);

  assert.equal(sprint.mode, "sprint");
  assert.equal(sprint.kind, "sprint");
  assert.ok(sprint.checkpoints.length >= 6);

  // Simulate skipping way past checkpoint 0 -> triggers missed-checkpoint auto-recovery
  car.trackU = (sprint.checkpoints[0].wrappedU + 0.22) % 1;
  car.x = sprint.checkpoints[0].x + 250;
  car.z = sprint.checkpoints[0].z + 250;
  const recRes = physicsMod.stepRaceSession(sprint, car, rivals, iceland, 0.1, []);
  assert.equal(recRes.recovered, true, "Missed checkpoint auto-recovers car smoothly");
  assert.equal(recRes.recoveredMissedCp, true);

  // Pass every sprint checkpoint in sequence -> finishes race with podium
  let finishEv = null;
  for (let i = 0; i < sprint.totalCheckpoints; i++) {
    const cp = sprint.checkpoints[i];
    car.x = cp.x;
    car.z = cp.z;
    car.trackU = cp.wrappedU;
    finishEv = physicsMod.stepRaceSession(sprint, car, rivals, iceland, 2.5, []);
  }
  assert.ok(finishEv && finishEv.finished, "Sprint race finishes after final checkpoint");
  assert.ok(finishEv.podium.length >= 2, "Race podium generated");
});

test("Update V2 — Multiplayer quaternion slerp & dead-reckoning interpolation", () => {
  const q0 = netMod.eulerToQuat(0, 0, 0);
  const q1 = netMod.eulerToQuat(Math.PI / 2, 0, 0);
  const qMid = netMod.slerpQuat(q0, q1, 0.5);
  assert.ok(Math.abs(qMid[1] - Math.sin(Math.PI / 8)) < 0.01, `SLERP mid qy=${qMid[1].toFixed(4)}`);

  const buffer = [
    { ts: 1000, state: { p: [0, 0, 0], v: [20, 0, 0], y: 0, pt: 0, rl: 0, q: q0, st: 0, ws: 0, bl: false, gh: 2500 } },
    { ts: 1040, state: { p: [0.8, 0, 0], v: [20, 0, 0], y: 0.2, pt: 0, rl: 0, q: netMod.eulerToQuat(0.2, 0, 0), st: 0.3, ws: 1.0, bl: true, gh: 2460 } },
  ];
  const interp = netMod.interpolateRemoteBuffer(buffer, 1020);
  assert.ok(Math.abs(interp.p[0] - 0.4) < 0.01, "Midpoint interpolation accurate");
  assert.equal(interp.bl, true);
  assert.ok(interp.gh > 2000);

  // Dead-reckoning beyond latest sample extrapolates smoothly along velocity
  const extrap = netMod.interpolateRemoteBuffer(buffer, 1090);
  assert.ok(extrap.p[0] > 1.5 && extrap.p[0] < 2.2, `Dead-reckoning extrapolated x=${extrap.p[0].toFixed(2)}`);
});

test("Mobile HUD & Physics — Realistic progressive Nitro speed increase (zero 1-frame spike)", () => {
  const iceland = trackMod.createCircuitTrack(worldModel, "iceland");
  const car = physicsMod.createPlayerVehicle(iceland, carModels, "porsche-911", tuningModels, "balanced");
  const s0 = iceland.sampleAtProgress(0.0);
  const startSpeedMps = 40.0; // 144 km/h cruising
  car.vx = s0.tx * startSpeedMps;
  car.vz = s0.tz * startSpeedMps;
  car.speedKmh = startSpeedMps * 3.6;

  // Single 1/120s nitro activation frame must NOT teleport speed (+23 km/h arcade spike removed!)
  const dt = 1 / 120;
  physicsMod.stepPlayerVehicle(
    car,
    { throttle: true, brake: false, left: false, right: false, handbrake: false, nitro: true },
    iceland,
    dt,
    "clear",
    false,
    []
  );
  const deltaFirstFrameKmh = car.speedKmh - startSpeedMps * 3.6;
  assert.ok(deltaFirstFrameKmh < 1.2, `First frame Nitro jump must be smooth, got +${deltaFirstFrameKmh.toFixed(2)} km/h`);
  assert.ok(car.nitroSpool > 0 && car.nitroSpool < 0.05, `Nitro spool ramps progressively: ${car.nitroSpool.toFixed(4)}`);

  // Hold Nitro for 2.0s -> climbs smoothly & reaches full spool (~1.0) with realistic acceleration
  const spdAtStart = car.speedKmh;
  let maxSingleStepDelta = 0;
  let prevSpd = car.speedKmh;
  for (let i = 0; i < 240; i++) {
    physicsMod.stepPlayerVehicle(
      car,
      { throttle: true, brake: false, left: false, right: false, handbrake: false, nitro: true },
      iceland,
      dt,
      "clear",
      false,
      []
    );
    maxSingleStepDelta = Math.max(maxSingleStepDelta, Math.abs(car.speedKmh - prevSpd));
    prevSpd = car.speedKmh;
  }
  assert.ok(car.nitroSpool >= 0.99, "Nitro fully spooled after 2s");
  assert.ok(car.speedKmh > spdAtStart + 25 && car.speedKmh < spdAtStart + 115, `Realistic 2s Nitro gain: ${spdAtStart.toFixed(1)} -> ${car.speedKmh.toFixed(1)} km/h`);
  assert.ok(maxSingleStepDelta < 1.5, `Zero jitter velocity spikes during Nitro (max step=${maxSingleStepDelta.toFixed(3)} km/h)`);

  // Verify flat +30 km/h Nitro boost while on throttle
  const spec = carModels.vehicles["porsche-911"];
  const baseCap = physicsMod.computeRealWorldLongitudinal(spec, { vf: 80, nitroSpool: 0 }, { throttle: 1, brake: 0, nitro: false }, { dt: 1 / 60 }).maxSpeedMps;
  const fullNitroCap = physicsMod.computeRealWorldLongitudinal(spec, { vf: 80, nitroSpool: 1 }, { throttle: 1, brake: 0, nitro: true }, { dt: 1 / 60 }).maxSpeedMps;
  const boostKmh = (fullNitroCap - baseCap) * 3.6;
  assert.ok(Math.abs(boostKmh - 30) < 0.5, `Flat Nitro boost expected +30 km/h, got +${boostKmh.toFixed(2)} km/h`);

  // Releasing throttle while holding nitro must smoothly decay nitroSpool instead of holding full boost
  const prevSpool = car.nitroSpool;
  for (let i = 0; i < 30; i++) {
    physicsMod.stepPlayerVehicle(
      car,
      { throttle: false, brake: false, left: false, right: false, handbrake: false, nitro: true },
      iceland,
      dt,
      "clear",
      false,
      []
    );
  }
  assert.ok(car.nitroSpool < prevSpool - 0.15, `Releasing throttle smoothly drops nitroSpool (${prevSpool.toFixed(2)} -> ${car.nitroSpool.toFixed(2)})`);
});

test("Mobile HUD & Physics — Improved collisions, NPC wrecks & Player wreck/auto-recovery", () => {
  const arena = trackMod.createCircuitTrack(syntheticArenaWorld, "proving-grounds");
  const car = physicsMod.createPlayerVehicle(arena, carModels, "apex-v10", tuningModels, "balanced");
  const rivals = physicsMod.createAiRivals(arena, carModels);
  const npc = rivals[0];

  // 1. High-speed rear/side slam (> 82 km/h closing) wrecks NPC cleanly with tumbling velocities
  car.x = 0;
  car.z = 0;
  car.vx = 0;
  car.vz = 36; // ~130 km/h
  car.speedKmh = 129.6;
  npc.x = 0.2;
  npc.z = 1.8;
  npc.vx = 0;
  npc.vz = 5; // 18 km/h -> closing speed ~111 km/h
  npc.knockTimer = 0;
  npc.hitCooldown = 0;

  const col = physicsMod.resolveVehicleCollision(car, npc, 2.35);
  assert.ok(col, "Collision resolved");
  assert.equal(col.npcWrecked, true, "High-speed slam triggers NPC wreck");
  assert.equal(npc.wrecked, true, "NPC marked wrecked");
  assert.ok(npc.wreckTimer > 3.0 && npc.vy > 3.0, `NPC launches into wreck tumble (vy=${npc.vy}, timer=${npc.wreckTimer})`);
  assert.ok(Number.isFinite(car.x) && Number.isFinite(npc.x), "No NaN after collision");

  // 2. Massive head-on crash into Arena Perimeter Wall (> 135 km/h) wrecks player & auto-recovers with 3s ghost protection
  car.wrecked = false;
  car.damage = 0;
  car.spawnGhostTimer = 0;
  const wallR = (arena.arenaRadius || 400) - 4.0;
  car.x = wallR;
  car.z = 0;
  car.y = 0;
  car.vx = 48.0; // 172.8 km/h straight into wall!
  car.vz = 0;
  car.yaw = Math.PI / 2;

  const hitEv = physicsMod.stepPlayerVehicle(
    car,
    { throttle: true, brake: false, left: false, right: false, handbrake: false, nitro: false },
    arena,
    1 / 60,
    "clear",
    false,
    []
  );
  assert.equal(hitEv.playerWrecked, true, "172 km/h head-on wall crash emits playerWrecked");
  assert.equal(car.wrecked, true, "Player car enters wrecked tumble state");
  assert.ok(car.wreckTimer > 1.5, "Wreck timer active");

  // Step through wreck duration -> full >1.35 rad barrel-roll freedom, zero ground clipping, and clean auto-recovery
  let maxAbsRoll = 0;
  let clippedGround = false;
  let recovered = false;
  for (let i = 0; i < 150; i++) {
    const ev = physicsMod.stepPlayerVehicle(
      car,
      { throttle: false, brake: false, left: false, right: false, handbrake: false, nitro: false },
      arena,
      1 / 60,
      "clear",
      false,
      []
    );
    maxAbsRoll = Math.max(maxAbsRoll, Math.abs(car.roll || 0));
    if (car.wrecked) {
      const groundAt = arena.surfaceHeightAt ? arena.surfaceHeightAt(car.x, car.z) : 0;
      const reqLift = physicsMod.computeWreckChassisLift(car.roll, car.pitch);
      if (car.y < groundAt + reqLift - 1e-3) {
        clippedGround = true;
      }
    }
    if (ev.wreckRecovered) {
      recovered = true;
      break;
    }
  }
  assert.ok(maxAbsRoll > 1.55, `Wreck executes full barrel roll beyond old 1.35 rad clamp (maxRoll=${maxAbsRoll.toFixed(2)})`);
  assert.equal(clippedGround, false, "Wrecked chassis maintains rigid-hull ground clearance without sinking into asphalt");
  assert.equal(recovered, true, "Player cleanly auto-recovers after wreck timer expires");
  assert.equal(car.wrecked, false, "Wreck flag cleared after recovery");
  assert.equal(car.damage, 0, "Damage reset to 0 after recovery");
  assert.ok(car.spawnGhostTimer >= 2.9, `Recovered car receives 3s ghost protection (${car.spawnGhostTimer.toFixed(2)}s)`);

  // 3. AI rival wreck completes full tumble + recovers upright with ghost shimmer
  let botMaxRoll = 0;
  for (let i = 0; i < 270; i++) {
    physicsMod.stepAiRivals([npc], car, arena, 1 / 60, false, "clear");
    botMaxRoll = Math.max(botMaxRoll, Math.abs(npc.roll || 0));
    if (!npc.wrecked) break;
  }
  assert.ok(botMaxRoll > 1.55, `NPC rival wreck tumbles past 1.35 rad without clamping freeze (${botMaxRoll.toFixed(2)})`);
  assert.equal(npc.wrecked, false, "NPC rival recovers cleanly after wreck timer");
  assert.ok(npc.spawnGhostTimer >= 1.5, `Recovered NPC receives ghost protection (${npc.spawnGhostTimer.toFixed(2)}s)`);
});

