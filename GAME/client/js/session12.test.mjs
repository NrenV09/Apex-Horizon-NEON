import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const physicsSrc = fs.readFileSync(path.join(__dirname, "physics.js"), "utf8");
const sandbox = { window: {}, performance: { now: () => 1000 }, Date, Math, Number };
vm.runInNewContext(physicsSrc, sandbox);
const ApexPhysics = sandbox.window.ApexPhysics;

function makeMockTrack() {
  return {
    totalLength: 1800,
    sampleAtProgress(u) {
      const a = u * Math.PI * 2;
      return {
        x: Math.cos(a) * 280,
        y: 0,
        z: Math.sin(a) * 280,
        tx: -Math.sin(a),
        ty: 0,
        tz: Math.cos(a),
        rx: Math.cos(a),
        rz: Math.sin(a),
        roadWidth: 16,
      };
    },
  };
}

function makeMockCarModels() {
  return {
    vehicles: {
      "apex-v10": {
        name: "Apex V10",
        maxSpeedMps: 50,
        driveForce: 38,
        gripPeak: 26,
        brakeForce: 54,
        gearThresholdsKmh: [0, 46, 82, 118, 154, 190, 224],
      },
    },
  };
}

test("setProTune clamps out-of-range inputs and syncs rideHeightOffset", () => {
  const track = makeMockTrack();
  const car = ApexPhysics.createPlayerVehicle(track, makeMockCarModels(), "apex-v10", {}, "grip");

  ApexPhysics.setProTune(car, {
    finalDrive: 2.5,
    aeroDownforce: -4.0,
    tireGripBias: 0.99,
    rideHeight: -0.5,
    brakeBias: 0.1,
  });

  assert.equal(car.proTune.finalDrive, 1.18);
  assert.equal(car.proTune.aeroDownforce, 0.0);
  assert.equal(car.proTune.tireGripBias, 0.30);
  assert.equal(car.proTune.rideHeight, -0.08);
  assert.equal(car.proTune.brakeBias, 0.80);
  assert.equal(car.rideHeightOffset, -0.08);
});

test("estimateCarMetrics reflects real Final Drive, Aero, and Tire Grip tradeoffs", () => {
  const track = makeMockTrack();
  const car = ApexPhysics.createPlayerVehicle(track, makeMockCarModels(), "apex-v10", {}, "grip");

  ApexPhysics.setProTune(car, { finalDrive: 1.0, aeroDownforce: 0.5, tireGripBias: 0.0, rideHeight: 0.0, brakeBias: 1.0 });
  const stock = ApexPhysics.estimateCarMetrics(car);

  // Top Speed setup: tall final drive + low aero lowers drag & preserves calibrated top speed
  ApexPhysics.setProTune(car, { finalDrive: 1.18, aeroDownforce: 0.1, tireGripBias: 0.0, rideHeight: -0.04, brakeBias: 1.0 });
  const topSpeed = ApexPhysics.estimateCarMetrics(car);
  assert.equal(topSpeed.topSpeedKmh, 298, `Expected apex-v10 calibrated stock topSpeedKmh 298 (${topSpeed.topSpeedKmh})`);
  assert.ok(topSpeed.aeroKgAt250 < stock.aeroKgAt250, "Low aero should reduce downforce at 250 km/h");
  assert.ok(topSpeed.zeroTo100Sec >= stock.zeroTo100Sec, "Taller final drive should trade off 0-100 launch vs stock");

  // Apex Time Attack setup: max aero + max grip bias
  ApexPhysics.setProTune(car, { finalDrive: 0.92, aeroDownforce: 1.0, tireGripBias: 0.30, rideHeight: -0.06, brakeBias: 1.25 });
  const apex = ApexPhysics.estimateCarMetrics(car);
  assert.ok(apex.aeroKgAt250 > stock.aeroKgAt250, "High aero should increase downforce at 250 km/h");
  assert.ok(apex.latGripG > stock.latGripG + 0.3, `Expected higher lateral grip G (${apex.latGripG} vs ${stock.latGripG})`);
  assert.ok(apex.zeroTo100Sec <= stock.zeroTo100Sec, "Shorter final drive should keep or improve 0-100 acceleration");

  const piStock = ApexPhysics.computePerformanceIndex({ ...car, proTune: { finalDrive: 1.0, aeroDownforce: 0.5, tireGripBias: 0.0 } });
  const piApex = ApexPhysics.computePerformanceIndex(car);
  assert.ok(piApex.pi > piStock.pi, "Higher downforce & grip tune should boost PI");
});

test("Skill Song x2 doubles skill points and raises multiplier cap to x10.0", () => {
  const track = makeMockTrack();
  const normalCar = ApexPhysics.createPlayerVehicle(track, makeMockCarModels(), "apex-v10", {}, "grip");
  const feverCar = ApexPhysics.createPlayerVehicle(track, makeMockCarModels(), "apex-v10", {}, "grip");
  feverCar.skillSongTimer = 60.0;

  ApexPhysics.addSkillPoints(normalCar, 200, "DRIFT");
  ApexPhysics.addSkillPoints(feverCar, 200, "DRIFT");
  assert.equal(normalCar.activeSkillPoints, 200);
  assert.equal(feverCar.activeSkillPoints, 400);
  assert.equal(feverCar.skillLabel, "★ DRIFT");

  // Push both cars past max multiplier thresholds
  for (let i = 0; i < 30; i++) {
    ApexPhysics.addSkillPoints(normalCar, 500, "DRIFT");
    ApexPhysics.addSkillPoints(feverCar, 500, "DRIFT");
  }
  assert.equal(normalCar.skillMultiplier, 5.0);
  assert.equal(feverCar.skillMultiplier, 10.0);
});

test("Horizon Arcade 3-round Stunt Blitz progresses through all 3 rounds and awards victory payouts", () => {
  const track = makeMockTrack();
  const car = ApexPhysics.createPlayerVehicle(track, makeMockCarModels(), "apex-v10", {}, "grip");
  const arcade = ApexPhysics.createArcadeSession(track);

  assert.equal(arcade.active, true);
  assert.equal(arcade.round, 1);
  assert.equal(arcade.title, "SPEED BLITZ");

  // Round 1: Speed Blitz (hold 240 km/h)
  car.speedKmh = 240;
  let ev = null;
  for (let i = 0; i < 120 && !ev; i++) {
    ev = ApexPhysics.stepArcadeSession(arcade, car, track, 0.1, 0);
  }
  assert.ok(ev && ev.roundCleared === 1 && ev.nextRound === 2, "Expected Round 1 Speed Blitz to clear into Round 2");
  assert.equal(arcade.title, "DRIFT SHOWCASE");

  // Round 2: Drift Showcase (sideways drift at 110 km/h, 30 deg)
  car.speedKmh = 110;
  car.driftAngleDeg = 30;
  ev = null;
  for (let i = 0; i < 200 && !ev; i++) {
    ev = ApexPhysics.stepArcadeSession(arcade, car, track, 0.1, 0);
  }
  assert.ok(ev && ev.roundCleared === 2 && ev.nextRound === 3, "Expected Round 2 Drift Showcase to clear into Round 3");
  assert.equal(arcade.title, "STUNT FINALE");

  // Round 3: Stunt Finale (airborne + nitro + speed + co-op bonus)
  car.airborne = true;
  car.nitroActive = true;
  car.speedKmh = 210;
  ev = null;
  for (let i = 0; i < 100 && !ev; i++) {
    ev = ApexPhysics.stepArcadeSession(arcade, car, track, 0.1, 25);
  }
  assert.ok(ev && ev.finished && ev.won, "Expected Round 3 Stunt Finale to finish with victory");
  assert.equal(ev.rewardCr, 8000);
  assert.equal(ev.rewardXp, 2500);
  assert.equal(ev.rewardFp, 60);
  assert.equal(arcade.active, false);
  assert.equal(arcade.completed, true);
});

test("Horizon Arcade timeout returns participation payout", () => {
  const track = makeMockTrack();
  const car = ApexPhysics.createPlayerVehicle(track, makeMockCarModels(), "apex-v10", {}, "grip");
  const arcade = ApexPhysics.createArcadeSession(track);
  car.speedKmh = 0;

  const ev = ApexPhysics.stepArcadeSession(arcade, car, track, 50.0, 0);
  assert.ok(ev && ev.finished && !ev.won);
  assert.equal(ev.rewardCr, 1200);
  assert.equal(ev.rewardFp, 15);
  assert.equal(arcade.failed, true);
});
