import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  GLOBAL_LIGHTING_CONFIG,
  GRAPHICS_PRESET_CONFIGS,
  normalizeGraphicsPreset,
  getGraphicsPresetConfig,
  computeDirectionalLightIntensity,
  clampToneMappingExposure,
} from "./graphicsPresets.js";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname));
const engineSrc = fs.readFileSync(path.join(ROOT, "engine.js"), "utf8");
const garageSrc = fs.readFileSync(path.join(ROOT, "garage.js"), "utf8");

test("Session 1: ACESFilmicToneMapping and calibrated exposure (0.95 on MEDIUM/HIGH/ULTRA; 1.05 on DODO/LOW)", () => {
  assert.equal(GLOBAL_LIGHTING_CONFIG.toneMapping, "ACESFilmicToneMapping");
  assert.equal(GLOBAL_LIGHTING_CONFIG.toneMappingExposure, 1.05);

  const med = getGraphicsPresetConfig("medium");
  const high = getGraphicsPresetConfig("high");
  const ultra = getGraphicsPresetConfig("ultra");

  assert.equal(med.toneMappingExposure, 0.95, `Medium exposure ${med.toneMappingExposure} === 0.95`);
  assert.equal(high.toneMappingExposure, 0.95, `High exposure ${high.toneMappingExposure} === 0.95`);
  assert.equal(ultra.toneMappingExposure, 0.95, `Ultra exposure ${ultra.toneMappingExposure} === 0.95`);

  // Clamp helper enforces limits
  assert.equal(clampToneMappingExposure(0.95, 0.95), 0.95);
  assert.equal(clampToneMappingExposure(1.10, 0.95), 0.95);
  assert.equal(clampToneMappingExposure(2.0, 1.08), 1.08);
  assert.equal(clampToneMappingExposure(0.5, 1.05), 0.85);

  // Engine enforces toneMapping and toneMappingExposure
  assert.match(engineSrc, /renderer\.toneMapping = THREE\.ACESFilmicToneMapping;/);
  assert.match(engineSrc, /renderer\.toneMappingExposure = clampToneMappingExposure\(/);
});

test("Session 1: Normalized envMapIntensity (1.1 in MEDIUM, 1.4 in HIGH, 1.6 in ULTRA) while DODO and LOW stay intact", () => {
  const dodo = getGraphicsPresetConfig("dodo");
  const low = getGraphicsPresetConfig("low");
  const med = getGraphicsPresetConfig("medium");
  const high = getGraphicsPresetConfig("high");
  const ultra = getGraphicsPresetConfig("ultra");

  assert.equal(dodo.envMapIntensity, 0.35);
  assert.equal(dodo.environmentIntensity, 0.35);
  assert.equal(low.envMapIntensity, 0.75);
  assert.equal(low.environmentIntensity, 0.75);

  assert.equal(med.envMapIntensity, 1.1);
  assert.equal(med.environmentIntensity, 1.1);
  assert.equal(high.envMapIntensity, 1.4);
  assert.equal(high.environmentIntensity, 1.4);
  assert.equal(ultra.envMapIntensity, 1.6);
  assert.equal(ultra.environmentIntensity, 1.6);

  // Material clearcoats normalized so they never blow out to solid white
  assert.match(engineSrc, /heroCar\.paintMat\.envMapIntensity = isMenuGarage \? 1\.40 : 1\.15;/);
  assert.match(engineSrc, /pm\.envMapIntensity = isMenuGarage \? 1\.40 : 1\.20;/);
});

test("Session 1: PCFSoftShadowMap configured with shadow.bias = -0.0004 and shadow.normalBias = 0.025", () => {
  const med = getGraphicsPresetConfig("medium");
  const high = getGraphicsPresetConfig("high");
  const ultra = getGraphicsPresetConfig("ultra");

  for (const [tier, cfg] of [["medium", med], ["high", high], ["ultra", ultra]]) {
    assert.equal(cfg.shadowType, "PCFSoftShadowMap", `${tier} shadowType`);
    assert.equal(cfg.shadowBias, -0.0004, `${tier} shadowBias`);
    assert.equal(cfg.shadowNormalBias, 0.025, `${tier} shadowNormalBias`);
  }

  // Engine initializers and keyLight
  assert.match(engineSrc, /renderer\.shadowMap\.type = THREE\.PCFSoftShadowMap;/);
  assert.match(engineSrc, /sunLight\.shadow\.bias = -0\.0004;/);
  assert.match(engineSrc, /sunLight\.shadow\.normalBias = 0\.025;/);
  assert.match(garageSrc, /keyLight\.shadow\.bias = -0\.0004;/);
  assert.match(garageSrc, /keyLight\.shadow\.normalBias = 0\.025;/);
});

test("Session 1: Main directional shadow camera frustum locked to 30m on MID/HIGH/ULTRA (32m on LOW) to follow player smoothly", () => {
  assert.equal(GLOBAL_LIGHTING_CONFIG.shadowFrustumTrack, 32);
  assert.equal(getGraphicsPresetConfig("medium").shadowFrustumTrack, 30);
  assert.equal(getGraphicsPresetConfig("high").shadowFrustumTrack, 30);
  assert.equal(getGraphicsPresetConfig("ultra").shadowFrustumTrack, 30);

  // Engine updates sunLight frustum and updates world matrix
  assert.match(engineSrc, /const SHADOW_FRUSTUM = typeof (?:cfg|activePresetConfig)\.shadowFrustumTrack === "number"/);
  assert.match(engineSrc, /sunLight\.shadow\.camera\.left = -SHADOW_FRUSTUM;/);
  assert.match(engineSrc, /sunLight\.shadow\.camera\.right = SHADOW_FRUSTUM;/);
  assert.match(engineSrc, /sunLight\.target\.updateMatrixWorld\(\);/);
  assert.match(engineSrc, /sunLight\.updateMatrixWorld\(\);/);
});

test("Session 1: Clean preset switching and resource disposal (PMREM targets, shadow maps, bloom passes, and zero wet-floor flicker)", () => {
  // Dispose helper for PMREM targets exists
  assert.match(engineSrc, /function disposeEnvCache\(\)/);
  assert.match(engineSrc, /if \(quality === "dodo"\) \{\s*scene\.environment = null;\s*activeEnvKey = "";\s*disposeEnvCache\(\);/);

  // Shadow map disposal on preset change
  assert.match(engineSrc, /if \(shadowChanged && sunLight\.shadow\.map\) \{\s*sunLight\.shadow\.map\.dispose\(\);\s*sunLight\.shadow\.map = null;\s*\}/);

  // Render target reset to null on preset change to prevent black frames
  assert.match(engineSrc, /renderer\.setRenderTarget\(null\);/);

  // Engine expose dispose() API
  assert.match(engineSrc, /dispose: \(\) => \{/);

  // Floor reflection streaks in garage have polygonOffset and raised elevation
  assert.match(garageSrc, /polygonOffset: true,/);
  assert.match(garageSrc, /polygonOffsetFactor: -1,/);
  assert.match(garageSrc, /sm\.position\.set\(sx, 0\.019, sz\);/);
});
