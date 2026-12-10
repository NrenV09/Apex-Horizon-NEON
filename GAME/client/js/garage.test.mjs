import test from "node:test";
import assert from "node:assert/strict";
import {
  GARAGE_CAMERA_DEFAULTS,
  createTurntableCameraState,
  pointerDownTurntable,
  pointerMoveTurntable,
  pointerUpTurntable,
  stepTurntableCamera,
} from "./garage.js";

test("Garage Showroom camera initializes at aggressive y = 1.35 hero angle with auto-orbit enabled", () => {
  const cam = createTurntableCameraState();
  assert.equal(cam.height, 1.35);
  assert.equal(GARAGE_CAMERA_DEFAULTS.baseHeight, 1.35);
  assert.equal(GARAGE_CAMERA_DEFAULTS.idleResumeSec, 3.0);

  const pose0 = stepTurntableCamera(cam, 0.016);
  assert.ok(Math.abs(pose0.camY - 1.35) < 0.001, `expected camY ~1.35, got ${pose0.camY}`);
  const az0 = cam.azimuth;
  const tt0 = cam.turntableAngle;

  // Stepping forward while idle auto-orbits camera and rotates the 4.5m turntable
  for (let i = 0; i < 60; i++) {
    stepTurntableCamera(cam, 1 / 60);
  }
  assert.ok(cam.azimuth > az0 + 0.08, "camera should auto-orbit smoothly when idle");
  assert.ok(cam.turntableAngle > tt0 + 0.08, "turntable platform should rotate smoothly");
});

test("Interactive 360° drag spins camera with smooth inertia damping and resumes auto-orbit after 3s idle", () => {
  const cam = createTurntableCameraState();
  const startAz = cam.azimuth;

  // User starts drag and sweeps horizontally across viewport
  pointerDownTurntable(cam, 600, 400, 1);
  assert.equal(cam.isDragging, true);
  assert.equal(cam.autoBlend, 0);

  for (let i = 1; i <= 10; i++) {
    pointerMoveTurntable(cam, 600 - i * 35, 400 + i * 2, 1200);
    stepTurntableCamera(cam, 1 / 60);
  }

  assert.ok(cam.azimuth > startAz + 1.2, `manual drag should spin camera smoothly, delta=${cam.azimuth - startAz}`);
  assert.ok(Math.abs(cam.velAzimuth) > 0.5, "manual drag should build angular velocity for inertia");

  // Release pointer -> inertia glides camera forward while decaying smoothly
  pointerUpTurntable(cam);
  assert.equal(cam.isDragging, false);
  const releaseAz = cam.azimuth;
  const releaseVel = cam.velAzimuth;

  for (let i = 0; i < 60; i++) {
    stepTurntableCamera(cam, 1 / 60); // 1.0s elapsed (< 3.0s idle threshold)
  }
  assert.ok(cam.azimuth > releaseAz + 0.05, "inertia should continue gliding camera after release");
  assert.ok(Math.abs(cam.velAzimuth) < Math.abs(releaseVel) * 0.1, "inertia velocity should damp smoothly toward zero");
  assert.equal(cam.autoBlend, 0, "auto-orbit must NOT resume before 3.0 seconds of idle time");

  // Advance another 1.5s (total 2.5s idle — still under 3.0s)
  for (let i = 0; i < 90; i++) {
    stepTurntableCamera(cam, 1 / 60);
  }
  assert.equal(cam.autoBlend, 0, "auto-orbit must still be paused at 2.5s idle");

  // Advance another 1.5s (total 4.0s idle — past 3.0s threshold!)
  const azAt25 = cam.azimuth;
  for (let i = 0; i < 90; i++) {
    stepTurntableCamera(cam, 1 / 60);
  }
  assert.ok(cam.autoBlend > 0.7, `auto-orbit should smoothly resume after 3s idle, autoBlend=${cam.autoBlend}`);
  assert.ok(cam.azimuth > azAt25 + 0.05, "camera should resume auto-orbit after 3s idle");

  // Height should smoothly return back toward y = 1.35 hero angle
  for (let i = 0; i < 120; i++) {
    stepTurntableCamera(cam, 1 / 60);
  }
  assert.ok(Math.abs(cam.height - 1.35) < 0.03, `camera height should settle back to 1.35, got ${cam.height}`);
});

import fs from "node:fs";
import path from "node:path";

test("Garage showroom lighting & turntable rings enforce cool Cobalt-Blue / Ice-Cyan studio palette", () => {
  const jsDir = path.dirname(new URL(import.meta.url).pathname);
  const garageSrc = fs.readFileSync(path.join(jsDir, "garage.js"), "utf8");
  const engineSrc = fs.readFileSync(path.join(jsDir, "engine.js"), "utf8");

  assert.match(garageSrc, /fogColor\s*=\s*new THREE\.Color\(0x081830\)/i, "Garage fog/background uses deep midnight cobalt 0x081830");
  assert.match(garageSrc, /0x38bdf8/i, "Garage uses cool ice-blue rim/fill lighting");
  assert.match(garageSrc, /0x7dd3fc/i, "Garage uses crisp ice-cyan ceiling & ring highlight");
  assert.match(garageSrc, /0x00e5ff/i, "Garage uses bright cyan outer turntable ring & accents");
  assert.match(garageSrc, /TurntableOuterRing/, "Turntable includes outer glowing floor ring");
  assert.match(garageSrc, /TurntableInnerRing/, "Turntable includes inner glowing floor ring");
  assert.match(engineSrc, /hemiLight\.color\.setHex\(0x4a90e2\)/i, "Menu garage sets cool steel-blue hemisphere sky");
  assert.match(engineSrc, /hemiLight\.groundColor\.setHex\(0x0a192f\)/i, "Menu garage sets deep cobalt hemisphere ground");
});

