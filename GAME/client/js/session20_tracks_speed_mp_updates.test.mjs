import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

import {
  CAR_ROSTER,
  computeCarStats,
} from "./carCatalog.js";

const ROOT = path.resolve(import.meta.dirname, "..");
const MODELS_DIR = path.resolve(ROOT, "..", "models");

function loadTrackAndPhysics() {
  const sandbox = {
    window: {},
    Math,
    Number,
    Array,
    Float32Array,
    Map,
    Set,
    console,
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js", "track.js"), "utf8"), sandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js", "physics.js"), "utf8"), sandbox);
  const worldModel = JSON.parse(fs.readFileSync(path.join(MODELS_DIR, "world.json"), "utf8"));
  const carModels = JSON.parse(fs.readFileSync(path.join(MODELS_DIR, "cars.json"), "utf8"));
  const tuningModels = JSON.parse(fs.readFileSync(path.join(MODELS_DIR, "tuning.json"), "utf8"));
  return {
    ApexTrack: sandbox.window.ApexTrack,
    ApexPhysics: sandbox.window.ApexPhysics,
    worldModel,
    carModels,
    tuningModels,
  };
}

test("Requirement 1: Clean guardrail & collider openings at split-route forks across all 4 circuits", () => {
  const { ApexTrack, ApexPhysics, worldModel, carModels, tuningModels } = loadTrackAndPhysics();
  const engineSrc = fs.readFileSync(path.join(ROOT, "js", "engine.js"), "utf8");
  const presetsSrc = fs.readFileSync(path.join(ROOT, "js", "graphicsPresets.js"), "utf8");

  for (const mapKey of ["iceland", "neon_canyon", "tokyo", "nevada"]) {
    const track = ApexTrack.createCircuitTrack(worldModel, mapKey);
    assert.ok(Array.isArray(track.shortcuts) && track.shortcuts.length >= 1, `${mapKey} must have shortcut forks`);
    // Every main-track sample MUST have a finite normalized spline coordinate u in [0, 1)
    for (let i = 0; i < track.samples.length; i++) {
      const u = track.samples[i].u;
      assert.ok(Number.isFinite(u) && u >= 0 && u < 1, `${mapKey} sample[${i}].u must be finite in [0,1), got ${u}`);
    }

    for (const sc of track.shortcuts) {
      assert.ok(sc.entryOpenStartU >= 0 && sc.entryOpenEndU > sc.entryOpenStartU, `${mapKey}/${sc.id} must define entry opening span`);
      assert.ok(sc.exitOpenStartU >= 0 && sc.exitOpenEndU > sc.exitOpenStartU, `${mapKey}/${sc.id} must define exit opening span`);
      assert.ok(sc.outerOpenEntryFrac > 0.04 && sc.outerOpenExitFrac < 0.96, `${mapKey}/${sc.id} must define branch outer throat clearances`);

      const openSide = sc.lateralPeak < 0 ? -1 : 1;
      const innerFlag = openSide < 0 ? "railOpenLeft" : "railOpenRight";
      const midEntryU = (sc.entryOpenStartU + sc.entryOpenEndU) * 0.5;
      const midExitU = (sc.exitOpenStartU + sc.exitOpenEndU) * 0.5;
      const sEntry = track.sampleAtProgress(midEntryU);
      const sExit = track.sampleAtProgress(midExitU);
      const pEntry = track.projectPoint(sEntry.x, sEntry.z, sEntry.y);
      const pExit = track.projectPoint(sExit.x, sExit.z, sExit.y);
      assert.equal(pEntry[innerFlag], true, `${mapKey}/${sc.id} collider must open ${innerFlag} at diverge throat`);
      assert.equal(pExit[innerFlag], true, `${mapKey}/${sc.id} collider must open ${innerFlag} at merge throat`);

      // Verify actual track.samples inside both diverge and merge spans trigger track.isRailOpenAt(s.u, openSide)
      const entryOpenSamples = track.samples.filter((s) => s.u >= sc.entryOpenStartU && s.u <= sc.entryOpenEndU && track.isRailOpenAt(s.u, openSide));
      const exitOpenSamples = track.samples.filter((s) => s.u >= sc.exitOpenStartU && s.u <= sc.exitOpenEndU && track.isRailOpenAt(s.u, openSide));
      assert.ok(entryOpenSamples.length >= 2, `${mapKey}/${sc.id} must cut >=2 main-road guardrail segments at diverge throat, got ${entryOpenSamples.length}`);
      assert.ok(exitOpenSamples.length >= 2, `${mapKey}/${sc.id} must cut >=2 main-road guardrail segments at merge throat, got ${exitOpenSamples.length}`);

      // Physics drive-through: cross main rail line laterally right at diverge & merge throats without clipping an invisible wall
      for (const [label, midU] of [["diverge", midEntryU], ["merge", midExitU]]) {
        const ms = track.sampleAtProgress(midU);
        const car = ApexPhysics.createPlayerVehicle(track, carModels, "titan-v12", tuningModels, "balanced");
        const crossLat = (track.RAIL_LIMIT + 0.6) * openSide;
        car.x = ms.x + ms.rx * crossLat;
        car.y = ms.y + 0.05;
        car.z = ms.z + ms.rz * crossLat;
        car.yaw = Math.atan2(ms.tx, ms.tz);
        car.vx = ms.tx * 28 + ms.rx * openSide * 4;
        car.vz = ms.tz * 28 + ms.rz * openSide * 4;
        const ev = ApexPhysics.stepPlayerVehicle(car, { throttle: 1, brake: 0, left: false, right: false, handbrake: false, nitro: false }, track, ApexPhysics.FIXED_DT, "clear", false, []);
        assert.equal(Boolean(car.railRubbing), false, `${mapKey}/${sc.id} ${label} throat must NOT clip invisible rail wall`);
        assert.equal(Boolean(ev && ev.heavyImpact), false, `${mapKey}/${sc.id} ${label} throat must NOT trigger barrier impact`);
      }
    }
  }

  // Verify tapered end-caps, chevron posts, streetlamp skip, bridge side skip, and preserved calibrated lighting/bloom/tunnel fog
  assert.match(engineSrc, /const addThroatChevronPost\s*=/);
  assert.match(engineSrc, /const appendTaperCap\s*=/);
  assert.match(engineSrc, /skipOuterThroat|outerOpenEntryFrac/);
  assert.match(engineSrc, /skipBridgeL/);
  assert.match(engineSrc, /bloomPass\.threshold|threshold:\s*0\.92|bloom\.threshold\s*=\s*0\.92/);
  assert.match(presetsSrc, /tunnelFogDensity:\s*0\.0004/);
});

test("Requirement 3a: Exact 10-car Top Speed ladder & 70% Top Speed + 30% Engine progression", () => {
  const expectedLadder = [
    ["dodge-dart-gt", 205, 245],
    ["audi-r8-v10", 250, 295],
    ["corvette-c7-z06", 275, 318],
    ["porsche-911-gt3rs", 282, 325],
    ["nissan-gtr-r35", 298, 342],
    ["mclaren-p1", 322, 366],
    ["ferrari-laferrari", 330, 374],
    ["lamborghini-veneno", 338, 382],
    ["fenyr-supersport", 346, 391],
    ["bugatti-bolide", 355, 400],
  ];

  const { ApexTrack, ApexPhysics, worldModel, carModels, tuningModels } = loadTrackAndPhysics();
  const track = ApexTrack.createCircuitTrack(worldModel, "iceland");

  assert.equal(CAR_ROSTER.length, 10);
  for (const [id, stockKmh, maxKmh] of expectedLadder) {
    const car = CAR_ROSTER.find((c) => c.id === id);
    assert.ok(car, `Missing roster car ${id}`);
    assert.equal(car.baseSpeedKmh, stockKmh);
    assert.equal(car.maxSpeedKmh, maxKmh);

    const st0 = computeCarStats(car, { engine: 0, brakes: 0, tires: 0, nitro: 0, stageVersion: 5 });
    const stTopOnly = computeCarStats(car, { engine: 5, brakes: 0, tires: 0, nitro: 0, stageVersion: 5 });
    const stEngOnly = computeCarStats(car, { engine: 0, brakes: 5, tires: 0, nitro: 0, stageVersion: 5 });
    const stMax = computeCarStats(car, { engine: 5, brakes: 5, tires: 5, nitro: 5, stageVersion: 5 });
    assert.equal(st0.topSpeedKmh, stockKmh);
    assert.equal(st0.nitroBonusKmh, 30);
    assert.equal(stTopOnly.topSpeedKmh, Math.round(stockKmh + (maxKmh - stockKmh) * 0.70));
    assert.equal(stEngOnly.topSpeedKmh, Math.round(stockKmh + (maxKmh - stockKmh) * 0.30));
    assert.equal(stMax.topSpeedKmh, maxKmh);
    assert.equal(stMax.nitroBonusKmh, 30);

    const physCar = ApexPhysics.createPlayerVehicle(track, carModels, car.physicsVehicle || "titan-v12", tuningModels, "balanced");
    ApexPhysics.setRosterCarStats(physCar, car);
    ApexPhysics.setUpgrades(physCar, { engine: 0, brakes: 0, tires: 0, nitro: 0, stageVersion: 5 });
    assert.equal(Math.round(ApexPhysics.computeEffectiveMaxSpeedKmh(physCar)), stockKmh);

    ApexPhysics.setUpgrades(physCar, { engine: 5, brakes: 0, tires: 0, nitro: 0, stageVersion: 5 });
    assert.equal(Math.round(ApexPhysics.computeEffectiveMaxSpeedKmh(physCar)), Math.round(stockKmh + (maxKmh - stockKmh) * 0.70));

    ApexPhysics.setUpgrades(physCar, { engine: 0, brakes: 5, tires: 0, nitro: 0, stageVersion: 5 });
    assert.equal(Math.round(ApexPhysics.computeEffectiveMaxSpeedKmh(physCar)), Math.round(stockKmh + (maxKmh - stockKmh) * 0.30));

    ApexPhysics.setUpgrades(physCar, { engine: 5, brakes: 5, tires: 5, nitro: 5, stageVersion: 5 });
    assert.equal(Math.round(ApexPhysics.computeEffectiveMaxSpeedKmh(physCar)), maxKmh);
  }
});

test("Requirement 3b: Fully maxed Bugatti Bolide reaches 400 km/h on gas and 430 km/h on Nitro + gas", () => {
  const { ApexTrack, ApexPhysics, worldModel, carModels, tuningModels } = loadTrackAndPhysics();
  const track = ApexTrack.createCircuitTrack(worldModel, "tokyo");
  const bolide = CAR_ROSTER.find((c) => c.id === "bugatti-bolide");
  const car = ApexPhysics.createPlayerVehicle(track, carModels, "titan-v12", tuningModels, "balanced");
  ApexPhysics.setRosterCarStats(car, bolide);
  ApexPhysics.setUpgrades(car, { engine: 5, brakes: 5, tires: 5, nitro: 5, stageVersion: 5 });

  // Accelerate on gas alone -> 400 km/h
  for (let i = 0; i < 120 * 28; i++) {
    const pr = track.projectPoint(car.x, car.z);
    car.x = pr.sample.x;
    car.z = pr.sample.z;
    car.yaw = Math.atan2(pr.sample.tx, pr.sample.tz);
    ApexPhysics.stepPlayerVehicle(car, { throttle: 1, brake: 0, left: false, right: false, handbrake: false, nitro: false }, track, ApexPhysics.FIXED_DT, "clear", false, []);
  }
  assert.ok(car.speedKmh >= 397 && car.speedKmh <= 400.5, `Expected maxed Bolide gas top speed ~400 km/h, got ${car.speedKmh.toFixed(2)}`);

  // Activate Nitro while holding throttle -> 430 km/h (+30 km/h)
  for (let i = 0; i < 120 * 10; i++) {
    car.nitro = 100;
    const pr = track.projectPoint(car.x, car.z);
    car.x = pr.sample.x;
    car.z = pr.sample.z;
    car.yaw = Math.atan2(pr.sample.tx, pr.sample.tz);
    ApexPhysics.stepPlayerVehicle(car, { throttle: 1, brake: 0, left: false, right: false, handbrake: false, nitro: true, nitroShockwave: true }, track, ApexPhysics.FIXED_DT, "clear", false, []);
  }
  assert.ok(car.speedKmh >= 427 && car.speedKmh <= 430.5, `Expected maxed Bolide Nitro+gas top speed ~430 km/h, got ${car.speedKmh.toFixed(2)}`);

  // Releasing throttle smoothly drops nitro boost even if nitro key remains held
  const peakNitroSpd = car.speedKmh;
  for (let i = 0; i < 120; i++) {
    car.nitro = 100;
    const pr = track.projectPoint(car.x, car.z);
    car.x = pr.sample.x;
    car.z = pr.sample.z;
    car.yaw = Math.atan2(pr.sample.tx, pr.sample.tz);
    ApexPhysics.stepPlayerVehicle(car, { throttle: 0, brake: 0, left: false, right: false, handbrake: false, nitro: true }, track, ApexPhysics.FIXED_DT, "clear", false, []);
  }
  assert.equal(car.nitroActive, false);
  assert.ok(car.speedKmh < peakNitroSpd - 10, `Expected speed drop after throttle release (${peakNitroSpd.toFixed(1)} -> ${car.speedKmh.toFixed(1)})`);
});

test("Requirements 2, 4, 5: MP 10-car unlock, Skewed Map Loading Screen (Career & MP), and MP Name-Only Rival Tags", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const hudCss = fs.readFileSync(path.join(ROOT, "css", "hud.css"), "utf8");
  const themeCss = fs.readFileSync(path.join(ROOT, "css", "apex-theme.css"), "utf8");
  const mainJs = fs.readFileSync(path.join(ROOT, "js", "main.js"), "utf8");

  // 2. MP 10-car unlock while keeping Career Garage ownership intact
  assert.ok(mainJs.includes("function isMultiplayerCarSelection()"));
  assert.ok(mainJs.includes("const mpSelectable = Boolean(opts.forMultiplayer || isMultiplayerCarSelection());"));
  assert.ok(mainJs.includes("const mpFreeAccess = Boolean(returnToMpAfterGarage);"));
  assert.ok(mainJs.includes("const canSelectCar = owned || mpFreeAccess;"));
  assert.ok(mainJs.includes("MP UNLOCKED"));
  assert.ok(mainJs.includes("SELECT FOR MP"));
  assert.ok(mainJs.includes('if (!isRosterCarOwned(selectedRosterCarId)) {\n      selectRosterCar(equippedOwnedCarId);'));

  // 4. Skewed Map Loading Overlay for both Career & Multiplayer (no backdrop-filter)
  assert.ok(html.includes('id="mp-loading-track-name"'));
  assert.ok(html.includes('id="mp-loading-track-sub"'));
  assert.ok(html.includes('id="mp-loading-track-len"'));
  assert.ok(html.includes('mp-loading-spinner'));
  assert.match(hudCss, /\.mp-loading-card\s*\{[^}]*skewX\(-8deg\)/s);
  assert.ok(!hudCss.includes("backdrop-filter:"), "hud.css must stay free of backdrop-filter");
  assert.ok(mainJs.includes("GENERATING TRACK & TEXTURES..."));
  assert.ok(mainJs.includes("WAITING FOR RACERS (${loaded}/${total})..."));
  assert.ok(mainJs.includes("mpLoadState.isSinglePlayer = true;"));

  // 5. MP floating rival tags render player name only while Career stays intact
  assert.ok(mainJs.includes('const isMpNameOnly = activeSessionKind === "mp";'));
  assert.ok(mainJs.includes('tag.el.classList.toggle("is-mp-name-only", isMpNameOnly);'));
  assert.ok(themeCss.includes(".ah-rival-tag.is-mp-name-only .ah-rtag-pos"));
  assert.ok(themeCss.includes(".ah-rival-tag.is-mp-name-only .ah-rtag-lvl"));
  assert.ok(themeCss.includes(".ah-rival-tag.is-mp-name-only .ah-rtag-class"));
  assert.ok(themeCss.includes(".ah-rival-tag.is-mp-name-only .ah-rtag-dist"));

  // 6. Multiplayer pause keeps car rolling & simulation active while single-player stays paused
  assert.ok(mainJs.includes("const isMpPausedLive = mode === \"paused\" && isMpLive;"));
  assert.ok(mainJs.includes("const simActive = mode === \"playing\" || isMpPausedLive;"));
  assert.ok(mainJs.includes("if (simActive) {"));
});
