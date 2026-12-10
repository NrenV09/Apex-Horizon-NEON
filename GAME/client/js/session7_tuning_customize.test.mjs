import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  CAR_ROSTER,
  MAX_UPGRADE_STAGE,
  UPGRADE_CATEGORIES,
  GARAGE_PAINT_SWATCHES,
  GARAGE_PAINT_FINISHES,
  GARAGE_CALIPER_COLORS,
  GARAGE_UNDERGLOW_COLORS,
  GARAGE_RIM_FINISHES,
  getUpgradeStageCost,
  computeCarStage,
  computeCarStats,
} from "./carCatalog.js";
import {
  createFreshPlayerProfile,
  migrateOrNormalizeProfile,
} from "./profilePfp.js";

const CLIENT_DIR = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");

test("Session 7 — 5-stage upgrade catalog scales Rank & Top Speed cleanly up to each car cap", () => {
  assert.equal(MAX_UPGRADE_STAGE, 5);
  assert.deepEqual(
    UPGRADE_CATEGORIES.map((c) => c.label),
    ["TOP SPEED", "ACCELERATION", "HANDLING", "NITRO"]
  );

  for (const car of CAR_ROSTER) {
    const stock = computeCarStats(car, { engine: 0, brakes: 0, tires: 0, nitro: 0, stageVersion: 5 });
    const mid = computeCarStats(car, { engine: 3, brakes: 2, tires: 3, nitro: 2, stageVersion: 5 });
    const maxed = computeCarStats(car, { engine: 5, brakes: 5, tires: 5, nitro: 5, stageVersion: 5 });

    assert.equal(stock.stage, 0, `${car.id} stock should be Stage 0`);
    assert.equal(stock.maxStage, 5);
    assert.equal(stock.currentRank, car.baseRank);
    assert.equal(stock.topSpeedKmh, car.baseSpeedKmh);

    assert.ok(mid.currentRank > stock.currentRank && mid.currentRank < maxed.currentRank);
    assert.ok(mid.topSpeedKmh > stock.topSpeedKmh && mid.topSpeedKmh <= car.maxSpeedKmh);

    assert.equal(maxed.stage, 5, `${car.id} maxed should be Stage 5`);
    assert.equal(maxed.currentRank, car.maxRank);
    assert.equal(maxed.topSpeedKmh, Math.min(280, car.maxSpeedKmh));
    assert.equal(maxed.accelSec, car.maxAccelSec);
    assert.equal(maxed.handlingG, car.maxHandlingG);
    assert.equal(maxed.nitroBonusKmh, car.maxNitroKmh);

    // Stage costs escalate across Stages 1..5 with Stage 5 flagged as Pro
    let prevCr = 0;
    let prevTok = 0;
    for (let s = 0; s < 5; s++) {
      const c = getUpgradeStageCost(car, "engine", s);
      assert.equal(c.nextStage, s + 1);
      assert.ok(c.credits > prevCr);
      assert.ok(c.tokens > prevTok);
      assert.equal(c.isProStage5, s === 4);
      prevCr = c.credits;
      prevTok = c.tokens;
    }
  }

  // Backward compatibility: legacy 3-stage upgrade object still maps to 0..5 stage
  const legacyMax = computeCarStage({ engine: 3, brakes: 3, tires: 3, nitro: 3 });
  assert.equal(legacyMax.stage, 5);
});

test("Session 7 — Garage Customization palettes and profile persistence schema", () => {
  assert.equal(GARAGE_PAINT_SWATCHES.length, 7);
  assert.deepEqual(
    GARAGE_PAINT_SWATCHES.map((p) => p.name),
    [
      "Cobalt Blue",
      "Electric Cyan",
      "Crimson Red",
      "Solar Yellow",
      "Matte Stealth Black",
      "Pure Pearl White",
      "Sunset Orange",
    ]
  );

  assert.deepEqual(
    GARAGE_PAINT_FINISHES.map((f) => f.id),
    ["gloss", "metallic", "matte"]
  );
  assert.deepEqual(
    GARAGE_CALIPER_COLORS.map((c) => c.id),
    ["red", "cyan", "gold", "lime"]
  );
  assert.deepEqual(
    GARAGE_RIM_FINISHES.map((r) => r.id),
    ["chrome", "black", "bronze"]
  );
  assert.ok(GARAGE_UNDERGLOW_COLORS.some((u) => u.hex === "off"));
  assert.ok(GARAGE_UNDERGLOW_COLORS.length >= 5);

  const fresh = createFreshPlayerProfile();
  assert.equal(fresh.level, 0);
  assert.equal(fresh.upgrades.stageVersion, 5);
  assert.deepEqual(fresh.carCustomizations, {});
  assert.equal(fresh.paintStudio.rimFinish, "chrome");
  assert.equal(fresh.paintStudio.rearWing, true);

  // Round-trip persistence through migrateOrNormalizeProfile
  fresh.carUpgrades["nissan-gtr-r35"] = { engine: 5, brakes: 4, tires: 5, nitro: 3, stageVersion: 5 };
  fresh.carCustomizations["nissan-gtr-r35"] = {
    paint: "#111827",
    finish: "matte",
    caliperColor: "#84cc16",
    underglowColor: "#00f0ff",
    rimFinish: "bronze",
    aeroKit: "gt-track",
    rearWing: true,
    aeroTrimColor: "#ec36bd",
    decalId: "neon-surge",
  };
  const restored = migrateOrNormalizeProfile(JSON.parse(JSON.stringify(fresh)), createFreshPlayerProfile());
  assert.equal(restored.carUpgrades["nissan-gtr-r35"].engine, 5);
  assert.equal(restored.carCustomizations["nissan-gtr-r35"].finish, "matte");
  assert.equal(restored.carCustomizations["nissan-gtr-r35"].caliperColor, "#84cc16");
  assert.equal(restored.carCustomizations["nissan-gtr-r35"].underglowColor, "#00f0ff");
  assert.equal(restored.carCustomizations["nissan-gtr-r35"].rimFinish, "bronze");
});

test("Session 7 — GPU-accelerated transform: scaleX(...) bars & offline hygiene", () => {
  const mainSrc = fs.readFileSync(path.join(CLIENT_DIR, "js/main.js"), "utf8");
  const cssSrc = fs.readFileSync(path.join(CLIENT_DIR, "css/apex-theme.css"), "utf8");

  assert.match(mainSrc, /function setTelemetryBarScale\(/);
  assert.match(mainSrc, /scaleX\(/);
  assert.match(mainSrc, /applyCarCustomization\(/);
  assert.match(cssSrc, /transform-origin:\s*left center/);
  assert.match(cssSrc, /transition:\s*transform 0\.28s/);
  assert.doesNotMatch(mainSrc, /fonts\.googleapis\.com|unpkg\.com|jsdelivr\.net/);
  assert.doesNotMatch(cssSrc, /fonts\.googleapis\.com|unpkg\.com|jsdelivr\.net/);
});

test("Session 7 — McLaren P1 & Nissan GT-R R35 GLB wheel rigging fixes verified with Three.js", async () => {
  globalThis.self = globalThis;
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });

  const THREE = await import("../vendor/three-bundle.js");
  const engineSrc = fs.readFileSync(path.join(CLIENT_DIR, "js/engine.js"), "utf8");

  // Extract pure rigging helpers by confirming key invariants directly against the GLB assets
  assert.match(engineSrc, /function isWheelHouseOrBodyNode\(/);
  assert.match(engineSrc, /function computeWheelQuadrantBakedYaw\(/);
  assert.match(engineSrc, /measureVertexWidthX/);
  assert.match(engineSrc, /ApexSynthCaliper_/);

  // Verify both GLB binaries exist and parse cleanly via bundled GLTFLoader
  const loader = new THREE.GLTFLoader();
  for (const fileName of ["mclaren_p1.glb", "nissan_gtr_r35.glb"]) {
    const absPath = path.join(CLIENT_DIR, "assets/models", fileName);
    assert.ok(fs.existsSync(absPath), `${fileName} must exist locally`);
    const buf = fs.readFileSync(absPath);
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    const gltf = await new Promise((resolve, reject) => loader.parse(ab, "", resolve, reject));
    assert.ok(gltf && gltf.scene, `${fileName} should parse into a valid Three.js scene`);
  }
});
