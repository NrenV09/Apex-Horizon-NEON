// Unit tests for Apex Horizon Ground-Up Vehicle Physics, Flat Launch Ramps & Multi-Touch Input System
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

globalThis.window = globalThis;
const require = createRequire(import.meta.url);
require("./input.js");
require("./track.js");
require("./physics.js");
const ApexInput = globalThis.window.ApexInput;
const ApexTrack = globalThis.window.ApexTrack;
const ApexPhysics = globalThis.window.ApexPhysics;

const MODELS_DIR = path.resolve(process.cwd(), "GAME/models");
const worldModel = JSON.parse(fs.readFileSync(path.join(MODELS_DIR, "world.json"), "utf8"));
const carModels = JSON.parse(fs.readFileSync(path.join(MODELS_DIR, "cars.json"), "utf8"));
const tuningModels = JSON.parse(fs.readFileSync(path.join(MODELS_DIR, "tuning.json"), "utf8"));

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

function createMockElement() {
  const listeners = new Map();
  let captured = [];
  let released = [];
  return {
    captured,
    released,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    setPointerCapture(pid) { captured.push(pid); },
    releasePointerCapture(pid) { released.push(pid); },
    dispatch(type, evt = {}) {
      const e = { preventDefault() {}, ...evt };
      const list = listeners.get(type) || [];
      for (const fn of list) fn(e);
    },
  };
}

test("1. Bulletproof Multi-Touch & Keyboard Input: pointerId tracking, capture & global failsafe reset", () => {
  const ctrl = ApexInput.createInputController();
  const btnLeft = createMockElement();
  const btnRight = createMockElement();
  const btnNitro = createMockElement();
  const btnBrake = createMockElement();
  const mockWin = createMockElement();
  const mockDoc = { ...createMockElement(), hidden: false };
  const mockCanvas = createMockElement();

  ctrl.bindControl(btnLeft, "left");
  ctrl.bindControl(btnRight, "right");
  ctrl.bindControl(btnNitro, "nitro");
  ctrl.bindControl(btnBrake, "brake");
  ctrl.attachWindowFailsafes(mockWin, mockDoc, mockCanvas);

  // Simultaneous multi-touch: hold Left (pointer 11) + tap Nitro (pointer 22)
  btnLeft.dispatch("pointerdown", { pointerId: 11, pointerType: "touch" });
  btnNitro.dispatch("pointerdown", { pointerId: 22, pointerType: "touch" });
  assert.deepEqual(btnLeft.captured, [11], "Left button must capture pointerId 11");
  assert.deepEqual(btnNitro.captured, [22], "Nitro button must capture pointerId 22");
  assert.equal(ctrl.inputs.left, true);
  assert.equal(ctrl.inputs.nitro, true);
  assert.equal(ctrl.activePointers.size, 2);

  // Release Nitro (pointer 22) while still holding Left (pointer 11)
  btnNitro.dispatch("pointerup", { pointerId: 22 });
  assert.equal(ctrl.inputs.nitro, false);
  assert.equal(ctrl.inputs.left, true, "Left steering must remain held after releasing Nitro");
  assert.equal(ctrl.activePointers.size, 1);

  // Hold keyboard + second touch, then trigger window blur failsafe
  ctrl.setKeyState("KeyD", true);
  btnBrake.dispatch("pointerdown", { pointerId: 33, pointerType: "touch" });
  assert.equal(ctrl.inputs.right, true);
  assert.equal(ctrl.inputs.brake, true);
  mockWin.dispatch("blur");
  assert.equal(ctrl.inputs.left, false);
  assert.equal(ctrl.inputs.right, false);
  assert.equal(ctrl.inputs.brake, false);
  assert.equal(ctrl.inputs.nitro, false);
  assert.equal(ctrl.activePointers.size, 0, "blur must clear all active pointers");

  // Trigger visibilitychange hidden failsafe
  btnLeft.dispatch("pointerdown", { pointerId: 44, pointerType: "touch" });
  ctrl.setKeyState("ShiftLeft", true);
  mockDoc.hidden = true;
  mockDoc.dispatch("visibilitychange");
  assert.equal(ctrl.inputs.left, false);
  assert.equal(ctrl.inputs.nitro, false);
  assert.equal(ctrl.activePointers.size, 0);

  // Trigger pointercancel & contextmenu failsafe
  btnRight.dispatch("pointerdown", { pointerId: 55, pointerType: "touch" });
  assert.equal(ctrl.inputs.right, true);
  mockWin.dispatch("contextmenu");
  assert.equal(ctrl.inputs.right, false);
  assert.equal(ctrl.activePointers.size, 0);

  btnLeft.dispatch("pointerdown", { pointerId: 66, pointerType: "touch" });
  btnLeft.dispatch("lostpointercapture", { pointerId: 66 });
  assert.equal(ctrl.inputs.left, false, "lostpointercapture must release stuck button");

  // Double-tap & multi-touch zoom prevention while steering (iOS Safari / mobile browsers)
  let preventedTouchStart = false;
  let preventedTouchEnd = false;
  let preventedDblClick = false;
  let preventedGesture = false;
  let preventedMultiTouch = false;
  let preventedDocDoubleTap = false;

  btnLeft.dispatch("touchstart", { preventDefault() { preventedTouchStart = true; } });
  btnLeft.dispatch("touchend", { preventDefault() { preventedTouchEnd = true; } });
  btnLeft.dispatch("dblclick", { preventDefault() { preventedDblClick = true; } });
  mockDoc.dispatch("gesturestart", { preventDefault() { preventedGesture = true; } });
  mockDoc.dispatch("touchstart", { touches: [{}, {}], target: mockCanvas, preventDefault() { preventedMultiTouch = true; } });
  // Simulate double-tap while another finger holds steer (touches.length > 0 on touchend)
  mockDoc.dispatch("touchend", {
    touches: [{}],
    changedTouches: [{ clientX: 200, clientY: 300 }],
    target: mockCanvas,
    preventDefault() { preventedDocDoubleTap = true; },
  });

  assert.equal(preventedTouchStart, true, "Steering button touchstart must preventDefault to stop mobile double-tap zoom");
  assert.equal(preventedTouchEnd, true, "Steering button touchend must preventDefault to stop mobile double-tap zoom");
  assert.equal(preventedDblClick, true, "Steering button dblclick must preventDefault");
  assert.equal(preventedGesture, true, "Document gesturestart must preventDefault to block iOS pinch zoom");
  assert.equal(preventedMultiTouch, true, "Multi-touch touchstart must preventDefault to block pinch zoom while steering");
  assert.equal(preventedDocDoubleTap, true, "Touchend while steering must preventDefault to block double-tap zoom");

  // Ensure steering Pointer Events still work cleanly after zoom prevention
  btnLeft.dispatch("pointerdown", { pointerId: 77, pointerType: "touch" });
  assert.equal(ctrl.inputs.left, true, "Pointer steering remains active alongside touch zoom guards");
  btnLeft.dispatch("pointerup", { pointerId: 77 });
  assert.equal(ctrl.inputs.left, false);
});

test("2. Zero Ramps on Every Map & Right-Side Drift Button Stacked Above Nitro", () => {
  const circuits = Object.keys(worldModel.circuits);
  assert.equal(circuits.length, 4);
  for (const key of circuits) {
    const tr = ApexTrack.createCircuitTrack(worldModel, key);
    assert.equal(tr.dangerSign, null, `${key} must have no dangerSign ramp`);
    assert.equal(tr.hasSlantedBarrelRollRamps, false, `${key} must report hasSlantedBarrelRollRamps === false`);
    assert.equal((tr.flatRamps || []).length, 0, `${key} must have zero flat ramps`);
    assert.equal((tr.megaRamps || []).length, 0, `${key} must have zero mega ramps`);
  }

  // Verify #t-drift-pad sits on the right side inside .a9-right-action-stack directly above #t-nitro
  const html = fs.readFileSync(path.resolve(process.cwd(), "GAME/client/index.html"), "utf8");
  const rightStackStart = html.indexOf('class="a9-right-action-stack"');
  const driftIdx = html.indexOf('id="t-drift-pad"');
  const nitroIdx = html.indexOf('id="t-nitro"');
  const leftEnd = html.indexOf('class="a9-touch-right"');
  assert.ok(rightStackStart > leftEnd, ".a9-right-action-stack must be inside .a9-touch-right");
  assert.ok(driftIdx > rightStackStart && driftIdx < nitroIdx, "#t-drift-pad must be on the right side above #t-nitro");
});

test("3. Rigid-Body Chassis, Weight Transfer, Aero Drag (384 km/h Shockwave) & Downforce into Tire Fz", () => {
  assert.equal(ApexPhysics.FIXED_DT, 1 / 120);
  assert.equal(ApexPhysics.MAX_FRAME_DT, 0.05);
  assert.equal(ApexPhysics.DEFAULT_CHASSIS_MASS_KG, 1380);
  assert.equal(ApexPhysics.CG_HEIGHT_M, 0.46);
  assert.equal(ApexPhysics.WHEELBASE_M, 2.68);
  assert.equal(ApexPhysics.TRACK_WIDTH_M, 1.64);

  // Verify exact dynamic weight transfer equations
  const wtAccel = ApexPhysics.computeWeightTransfer(1380, 9.81, 0, 0.46, 2.68, 1.64);
  const expectedLong = (1380 * 9.81 * 0.46) / 2.68;
  assert.ok(Math.abs(wtAccel.dfzLong - expectedLong) < 1e-4, "dFz_long must equal (m * a_long * h_cg) / L");
  assert.ok(wtAccel.rearN > wtAccel.frontN, "Hard acceleration must transfer load rearward");

  const wtLat = ApexPhysics.computeWeightTransfer(1380, 0, 12.0, 0.46, 2.68, 1.64);
  const expectedLat = (1380 * 12.0 * 0.46) / 1.64;
  assert.ok(Math.abs(wtLat.dfzLat - expectedLat) < 1e-4, "dFz_lat must equal (m * a_lat * h_cg) / W");
  assert.ok(wtLat.rightN > wtLat.leftN, "Cornering must transfer load laterally");

  // Verify apex-v10 stock (298 km/h) + flat +30 km/h Nitro hits ~328 km/h and aero downforce increases wheel Fz
  const track = ApexTrack.createCircuitTrack(worldModel, "tokyo");
  const car = ApexPhysics.createPlayerVehicle(track, carModels, "apex-v10", tuningModels, "balanced");
  const staticFzSum = car.massKg * 9.81;
  for (let i = 0; i < 120 * 24; i++) {
    car.nitro = 100;
    const pr = track.projectPoint(car.x, car.z);
    car.x = pr.sample.x;
    car.z = pr.sample.z;
    car.yaw = Math.atan2(pr.sample.tx, pr.sample.tz);
    ApexPhysics.stepPlayerVehicle(
      car,
      { throttle: 1, brake: 0, left: false, right: false, handbrake: false, nitro: true, nitroShockwave: true },
      track,
      ApexPhysics.FIXED_DT,
      "clear",
      false,
      []
    );
  }
  assert.ok(
    car.speedKmh >= 322 && car.speedKmh <= 330.5,
    `Full Nitro on apex-v10 (298 base + 30 nitro) must hit ~328 km/h (got ${car.speedKmh.toFixed(1)} km/h)`
  );
  assert.ok(car.aeroDownforceN > 2400, `High-speed aero downforce must be substantial (got ${car.aeroDownforceN.toFixed(0)} N)`);
  const fzSum = car.suspension.normalLoadN.reduce((a, b) => a + b, 0);
  assert.ok(fzSum > staticFzSum + 1200, `Aero downforce must add directly to tire normal loads Fz (${fzSum.toFixed(0)} vs static ${staticFzSum.toFixed(0)})`);
});

test("4. 4-Wheel Suspension + Anti-Roll Bar, Pacejka Friction Circle & Surface Scaling", () => {
  assert.equal(ApexPhysics.SURFACE_MU.DRY_ASPHALT, 1.35);
  assert.equal(ApexPhysics.SURFACE_MU.WET_ASPHALT, 1.08);
  assert.equal(ApexPhysics.SURFACE_MU.OFF_ROAD, 0.78);

  // Friction circle clamping: sqrt(F_long^2 + F_lat^2) <= mu * F_z
  const fz = 4000;
  const mu = ApexPhysics.SURFACE_MU.DRY_ASPHALT;
  const fc = ApexPhysics.computePacejkaFrictionCircle(5000, 5000, fz, mu, 0.25, 0.2);
  assert.equal(fc.clamped, true);
  assert.ok(Math.hypot(fc.fLong, fc.fLat) <= mu * fz + 1e-3, "Combined tire force must stay within friction circle mu * F_z");

  // Anti-roll bar force opposes asymmetric left/right compression during cornering
  const track = ApexTrack.createCircuitTrack(worldModel, "iceland");
  const car = ApexPhysics.createPlayerVehicle(track, carModels, "porsche-911", tuningModels, "balanced");
  const s = track.sampleAtProgress(0.05);
  car.x = s.x; car.y = s.y; car.z = s.z;
  car.yaw = Math.atan2(s.tx, s.tz);
  car.vx = s.tx * 42; car.vz = s.tz * 42;
  for (let i = 0; i < 60; i++) {
    ApexPhysics.stepPlayerVehicle(
      car,
      { throttle: 1, brake: 0, left: true, right: false, handbrake: false, nitro: false },
      track,
      ApexPhysics.FIXED_DT,
      "clear",
      false,
      []
    );
  }
  assert.ok(Math.abs(car.suspension.arbForceN[0]) > 5, "Anti-roll bar must generate restoring force during cornering roll");
  assert.ok(Math.abs(car.suspension.arbForceN[0] + car.suspension.arbForceN[1]) < 1e-4, "Front ARB forces must be equal and opposite");
  assert.equal(car.surfaceType, "dry_asphalt");
  assert.equal(car.surfaceMu, 1.35);

  // Rain surface scaling
  ApexPhysics.stepPlayerVehicle(car, { throttle: 1 }, track, ApexPhysics.FIXED_DT, "rain", false, []);
  assert.equal(car.surfaceMu, 1.08, "Wet asphalt must scale grip to 1.08");
});

test("5. 7-Speed Sequential Gearbox (ratios, 8450 upshift, 4200 downshift) & Speed-Sensitive Steering + Power Drift", () => {
  assert.deepEqual(ApexPhysics.GEAR_RATIOS, [3.60, 2.45, 1.82, 1.42, 1.15, 0.96, 0.82]);
  assert.equal(ApexPhysics.FINAL_DRIVE, 3.45);
  assert.equal(ApexPhysics.RPM_UPSHIFT, 8450);
  assert.equal(ApexPhysics.RPM_DOWNSHIFT, 4200);
  assert.equal(ApexPhysics.NITRO_MULT.NONE, 1.0);
  assert.equal(ApexPhysics.NITRO_MULT.STANDARD, 1.28);
  assert.equal(ApexPhysics.NITRO_MULT.SHOCKWAVE, 1.55);

  // Speed-sensitive steering lock: 34 deg (<60 km/h) -> 9 deg (>=350 km/h)
  const deg = (rad) => rad * (180 / Math.PI);
  assert.ok(Math.abs(deg(ApexPhysics.computeSpeedSensitiveSteerLock(30)) - 34.0) < 0.01);
  assert.ok(Math.abs(deg(ApexPhysics.computeSpeedSensitiveSteerLock(60)) - 34.0) < 0.01);
  assert.ok(Math.abs(deg(ApexPhysics.computeSpeedSensitiveSteerLock(350)) - 9.0) < 0.01);
  assert.ok(Math.abs(deg(ApexPhysics.computeSpeedSensitiveSteerLock(384)) - 9.0) < 0.01);

  // Verify auto upshift reaches 7th gear under Shockwave Nitro & auto downshifts on braking
  const track = ApexTrack.createCircuitTrack(worldModel, "tokyo");
  const car = ApexPhysics.createPlayerVehicle(track, carModels, "apex-v10", tuningModels, "balanced");
  for (let i = 0; i < 120 * 16; i++) {
    car.nitro = 100;
    const pr = track.projectPoint(car.x, car.z);
    car.x = pr.sample.x;
    car.z = pr.sample.z;
    car.yaw = Math.atan2(pr.sample.tx, pr.sample.tz);
    ApexPhysics.stepPlayerVehicle(
      car,
      { throttle: 1, brake: 0, left: false, right: false, handbrake: false, nitro: true, nitroShockwave: true },
      track,
      ApexPhysics.FIXED_DT,
      "clear",
      false,
      []
    );
  }
  assert.equal(car.gear, 7, `7-speed gearbox must shift all the way into 7th gear under Nitro top speed (got gear ${car.gear})`);

  // Brake down to low speed and verify auto downshift
  for (let i = 0; i < 120 * 6; i++) {
    const pr = track.projectPoint(car.x, car.z);
    car.x = pr.sample.x;
    car.z = pr.sample.z;
    car.yaw = Math.atan2(pr.sample.tx, pr.sample.tz);
    ApexPhysics.stepPlayerVehicle(
      car,
      { throttle: 0, brake: 1, left: false, right: false, handbrake: false, nitro: false },
      track,
      ApexPhysics.FIXED_DT,
      "clear",
      false,
      []
    );
  }
  assert.ok(car.gear <= 2, `Gearbox must downshift cleanly under braking (got gear ${car.gear})`);

  // Controlled power drift: Brake + Steer above 80 km/h enters 25-45 deg slip envelope and recharges Nitro
  const openTrack = ApexTrack.createCircuitTrack(syntheticArenaWorld, "proving-grounds");
  const dCar = ApexPhysics.createPlayerVehicle(openTrack, carModels, "apex-v10", tuningModels, "balanced");
  dCar.x = 0; dCar.z = 0;
  dCar.y = openTrack.surfaceHeightAt(0, 0);
  dCar.yaw = 0;
  dCar.vx = 0; dCar.vz = 34; // ~122 km/h (> 80 km/h)
  dCar.nitro = 40;
  let maxDriftDeg = 0;
  for (let i = 0; i < 95; i++) {
    ApexPhysics.stepPlayerVehicle(
      dCar,
      { throttle: 1, brake: i < 20 ? 0.8 : 0, left: true, right: false, handbrake: false, nitro: false },
      openTrack,
      ApexPhysics.FIXED_DT,
      "clear",
      false,
      []
    );
    if (dCar.driftAngleDeg > maxDriftDeg) maxDriftDeg = dCar.driftAngleDeg;
  }
  assert.ok(maxDriftDeg >= 25 && maxDriftDeg <= 45, `Controlled power drift should reach 25-45 deg without spinning out (got ${maxDriftDeg.toFixed(1)} deg)`);
  assert.ok(dCar.nitro > 45, `Power drift should recharge Nitro (got ${dCar.nitro.toFixed(1)})`);
});

test("6. Drift-Only Nitro (Zero Auto Regen) & Airborne Gyroscopic Leveling (g=14.5 m/s^2)", () => {
  assert.equal(ApexPhysics.AIR_GRAVITY_MPS2, 14.5);
  const track = ApexTrack.createCircuitTrack(syntheticArenaWorld, "proving-grounds");
  const car = ApexPhysics.createPlayerVehicle(track, carModels, "apex-v10", tuningModels, "balanced");

  // 1) Driving straight at speed for 2 seconds MUST NOT auto-regen Nitro
  car.x = 0; car.z = 0;
  car.y = track.surfaceHeightAt(0, 0);
  car.yaw = 0;
  car.vx = 0; car.vz = 36;
  car.nitro = 30;
  for (let i = 0; i < 120 * 2; i++) {
    ApexPhysics.stepPlayerVehicle(
      car,
      { throttle: 1, brake: 0, left: false, right: false, handbrake: false, nitro: false },
      track,
      ApexPhysics.FIXED_DT,
      "clear",
      false,
      []
    );
  }
  assert.equal(car.nitro, 30, `Straight driving must have ZERO auto-regen (got ${car.nitro.toFixed(2)})`);

  // 2) Drifting and completing a drift awards Nitro
  car.x = 0; car.z = 0;
  car.y = track.surfaceHeightAt(0, 0);
  car.yaw = 0;
  car.vx = 0; car.vz = 34;
  for (let i = 0; i < 90; i++) {
    ApexPhysics.stepPlayerVehicle(
      car,
      { throttle: 1, brake: i < 20 ? 0.8 : 0, left: true, right: false, handbrake: false, nitro: false },
      track,
      ApexPhysics.FIXED_DT,
      "clear",
      false,
      []
    );
  }
  const nitroDuringDrift = car.nitro;
  assert.ok(nitroDuringDrift > 40, `Drifting must award Nitro (got ${nitroDuringDrift.toFixed(1)})`);

  // Release steering to complete drift and verify clean drift-completion bonus burst
  for (let i = 0; i < 60; i++) {
    ApexPhysics.stepPlayerVehicle(
      car,
      { throttle: 1, brake: 0, left: false, right: false, handbrake: false, nitro: false },
      track,
      ApexPhysics.FIXED_DT,
      "clear",
      false,
      []
    );
  }
  assert.ok(car.nitro >= nitroDuringDrift, "Completing drift retains/awards Nitro without dropping");

  // 3) Airborne gyroscopic leveling & clean suspension landing (drop from elevated height)
  car.x = 0; car.z = 0;
  const gndY = track.surfaceHeightAt(0, 0);
  car.y = gndY + 4.5;
  car.vy = 2.0;
  car.airborne = true;
  car.airTime = 0.05;
  car.roll = 0.22;
  let landed = false;
  for (let i = 0; i < 120 * 3; i++) {
    ApexPhysics.stepPlayerVehicle(
      car,
      { throttle: 1, brake: 0, left: false, right: false, handbrake: false, nitro: false },
      track,
      ApexPhysics.FIXED_DT,
      "clear",
      false,
      []
    );
    if (!car.airborne) {
      landed = true;
      assert.equal(car.vy, 0, "Clean landing absorbs vertical impact with zero bounce");
      assert.ok(Math.abs(car.roll) < 0.05, `Gyroscopic leveling keeps landing upright (roll=${car.roll.toFixed(4)})`);
      break;
    }
  }
  assert.equal(landed, true, "Car must land cleanly back onto ground");
});

test("7. True Rigid-Body Drift Physics: outward tail slip, straight handbrake stability, countersteer recovery & planted grip cornering", () => {
  const openTrack = ApexTrack.createCircuitTrack(syntheticArenaWorld, "proving-grounds");
  function spawnAtSpeed(mps) {
    const car = ApexPhysics.createPlayerVehicle(openTrack, carModels, "apex-v10", tuningModels, "balanced");
    car.x = 0; car.z = 0; car.y = openTrack.surfaceHeightAt(0, 0);
    car.yaw = 0; car.vx = 0; car.vz = mps; car.nitro = 35;
    return car;
  }

  // 1) Pulling handbrake while dead straight must NOT yank the car sideways
  const straightCar = spawnAtSpeed(34);
  for (let i = 0; i < 60; i++) {
    ApexPhysics.stepPlayerVehicle(
      straightCar,
      { throttle: 0, brake: 0, left: false, right: false, handbrake: true, nitro: false },
      openTrack,
      ApexPhysics.FIXED_DT,
      "clear",
      false,
      []
    );
  }
  assert.ok(Math.abs(straightCar.signedDriftAngleDeg) < 0.1, `Straight handbrake must keep slip near 0 (got ${straightCar.signedDriftAngleDeg.toFixed(2)} deg)`);
  assert.ok(straightCar.speedKmh < 120, "Straight handbrake slows the car down");

  // 2) Left drift turns nose LEFT (+yaw) while swinging tail OUTWARD RIGHT (+signedDriftAngleDeg)
  const leftCar = spawnAtSpeed(34);
  let maxLeftSlip = 0;
  for (let i = 0; i < 95; i++) {
    ApexPhysics.stepPlayerVehicle(
      leftCar,
      { throttle: 1, brake: 0.22, left: true, right: false, handbrake: true, nitro: false },
      openTrack,
      ApexPhysics.FIXED_DT,
      "clear",
      false,
      []
    );
    if (leftCar.signedDriftAngleDeg > maxLeftSlip) maxLeftSlip = leftCar.signedDriftAngleDeg;
  }
  assert.ok(leftCar.yaw > 0.35, `Left drift must rotate nose left (+yaw, got ${leftCar.yaw.toFixed(2)})`);
  assert.ok(maxLeftSlip >= 22 && maxLeftSlip <= 45, `Left drift tail must swing outward (+22..+45 deg, got ${maxLeftSlip.toFixed(1)} deg)`);

  // 3) Right drift mirrors symmetrically: nose RIGHT (-yaw), tail OUTWARD LEFT (-signedDriftAngleDeg)
  const rightCar = spawnAtSpeed(34);
  let minRightSlip = 0;
  for (let i = 0; i < 95; i++) {
    ApexPhysics.stepPlayerVehicle(
      rightCar,
      { throttle: 1, brake: 0.22, left: false, right: true, handbrake: true, nitro: false },
      openTrack,
      ApexPhysics.FIXED_DT,
      "clear",
      false,
      []
    );
    if (rightCar.signedDriftAngleDeg < minRightSlip) minRightSlip = rightCar.signedDriftAngleDeg;
  }
  assert.ok(rightCar.yaw < -0.35, `Right drift must rotate nose right (-yaw, got ${rightCar.yaw.toFixed(2)})`);
  assert.ok(minRightSlip <= -22 && minRightSlip >= -45, `Right drift tail must swing outward (-22..-45 deg, got ${minRightSlip.toFixed(1)} deg)`);

  // 4) Countersteering RIGHT during a LEFT drift arrests yaw rate and recovers straight cleanly
  const preYawRate = leftCar.yawRate;
  for (let i = 0; i < 120; i++) {
    const steerRight = leftCar.signedDriftAngleDeg > 6;
    ApexPhysics.stepPlayerVehicle(
      leftCar,
      { throttle: 1, brake: 0, left: false, right: steerRight, handbrake: false, nitro: false },
      openTrack,
      ApexPhysics.FIXED_DT,
      "clear",
      false,
      []
    );
  }
  assert.ok(leftCar.yawRate < preYawRate - 0.5, "Countersteering must arrest drift yaw rotation");
  assert.ok(leftCar.driftAngleDeg < 14, `Countersteer + recovery must straighten car cleanly (got ${leftCar.driftAngleDeg.toFixed(1)} deg)`);

  // 5) Normal grip cornering (no handbrake/brake) carves crisply (game-proper turn rate) with low slip (< 12 deg)
  const gripCar = spawnAtSpeed(34);
  let maxGripSlip = 0;
  for (let i = 0; i < 60; i++) {
    ApexPhysics.stepPlayerVehicle(
      gripCar,
      { throttle: 1, brake: 0, left: true, right: false, handbrake: false, nitro: false },
      openTrack,
      ApexPhysics.FIXED_DT,
      "clear",
      false,
      []
    );
    if (gripCar.driftAngleDeg > maxGripSlip) maxGripSlip = gripCar.driftAngleDeg;
  }
  assert.ok(gripCar.yaw > 0.42, `Normal grip turn must carve crisply in 0.5s (got ${(gripCar.yaw * 57.3).toFixed(1)} deg)`);
  assert.ok(maxGripSlip < 12, `Normal grip cornering should stay planted < 12 deg slip (got ${maxGripSlip.toFixed(1)} deg)`);

  // 6) Brake / Reverse button shifts smoothly into gear R (-1) and reverses under steering control
  const revCar = spawnAtSpeed(0);
  for (let i = 0; i < 120; i++) {
    ApexPhysics.stepPlayerVehicle(
      revCar,
      { throttle: 0, brake: 1, left: true, right: false, handbrake: false, nitro: false },
      openTrack,
      ApexPhysics.FIXED_DT,
      "clear",
      false,
      []
    );
  }
  assert.equal(revCar.gear, -1, "Holding Brake/Rev from standstill shifts into Reverse (-1)");
  assert.ok(revCar.speedKmh > 12, `Reversing accelerates cleanly backward (got ${revCar.speedKmh.toFixed(1)} km/h)`);

  // 7) Right-side HUD includes visible #t-brake inside .a9-touch-right alongside Drift & Nitro
  const html = fs.readFileSync(path.resolve(process.cwd(), "GAME/client/index.html"), "utf8");
  const rightTouchStart = html.indexOf('class="a9-touch-right"');
  const srCompatStart = html.indexOf('class="a9-sr-compat"', rightTouchStart);
  const brakeIdx = html.indexOf('id="t-brake"');
  assert.ok(rightTouchStart !== -1 && srCompatStart !== -1 && brakeIdx > rightTouchStart && brakeIdx < srCompatStart, "#t-brake Brake/Rev button must sit visibly inside .a9-touch-right");
});
