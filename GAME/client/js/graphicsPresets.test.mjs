import test from "node:test";
import assert from "node:assert/strict";
import {
  GLOBAL_LIGHTING_CONFIG,
  GRAPHICS_PRESET_CONFIGS,
  normalizeGraphicsPreset,
  getGraphicsPresetConfig,
  computePresetPixelRatio,
  computeDirectionalLightIntensity,
  clampToneMappingExposure,
} from "./graphicsPresets.js";

test("global tone mapping, IBL, and hemisphere base fill match calibrated lighting spec", () => {
  assert.equal(GLOBAL_LIGHTING_CONFIG.toneMapping, "ACESFilmicToneMapping");
  assert.equal(GLOBAL_LIGHTING_CONFIG.toneMappingExposure, 1.05);
  assert.equal(GLOBAL_LIGHTING_CONFIG.environmentIntensity, 0.75);
  assert.equal(GLOBAL_LIGHTING_CONFIG.hemiSkyColor, 0x8FA8C8);
  assert.equal(GLOBAL_LIGHTING_CONFIG.hemiGroundColor, 0x1A1D24);
  assert.equal(GLOBAL_LIGHTING_CONFIG.hemiIntensity, 0.65);
  assert.equal(clampToneMappingExposure(1.6), 1.05);
  assert.equal(clampToneMappingExposure(1.05), 1.05);
  assert.equal(clampToneMappingExposure(0.5), 0.85);
});

test("preset normalization maps low, mid/medium, and high cleanly", () => {
  assert.equal(normalizeGraphicsPreset("LOW"), "low");
  assert.equal(normalizeGraphicsPreset("mid"), "medium");
  assert.equal(normalizeGraphicsPreset("MEDIUM"), "medium");
  assert.equal(normalizeGraphicsPreset("high"), "high");
  assert.equal(normalizeGraphicsPreset("unknown"), "medium");
});

test("LOW preset enforces 1.0 DPR, no shadows, direct render (no composer/bloom), 1.4x emissive boost, and 1.6 key light", () => {
  const low = getGraphicsPresetConfig("low");
  assert.equal(low.id, "low");
  assert.equal(computePresetPixelRatio("low", 2.5), 1.0);
  assert.equal(computePresetPixelRatio("low", 1.0), 1.0);
  assert.equal(low.shadowsEnabled, false);
  assert.equal(low.composerEnabled, false);
  assert.equal(low.bloom.enabled, false);
  assert.equal(low.accentPointLights, false);
  assert.equal(low.directionalIntensity, 1.6);
  assert.equal(low.emissiveScale, 1.4);
  assert.equal(computeDirectionalLightIntensity("low", "dusk", 0), 1.6);
});

test("MID preset enforces max 1.5 DPR, PCFShadowMap 1024 (-0.0005 bias), 1.8 key light, and subtle bloom (0.85 / 0.45 / 0.4)", () => {
  const mid = getGraphicsPresetConfig("mid");
  assert.equal(mid.id, "medium");
  assert.equal(computePresetPixelRatio("mid", 3.0), 1.5);
  assert.equal(computePresetPixelRatio("mid", 1.25), 1.25);
  assert.equal(mid.shadowsEnabled, true);
  assert.equal(mid.shadowType, "PCFShadowMap");
  assert.equal(mid.shadowMapSize, 1024);
  assert.equal(mid.shadowBias, -0.0005);
  assert.equal(mid.directionalIntensity, 1.8);
  assert.equal(mid.composerEnabled, true);
  assert.deepEqual(mid.bloom, { enabled: true, threshold: 0.85, strength: 0.45, radius: 0.4 });
  assert.equal(mid.accentPointLights, false);
  assert.equal(mid.emissiveScale, 1.0);
});

test("HIGH preset enforces max 2.0 DPR, PCFSoftShadowMap 2048 (-0.0004 bias), 2.0 key light, accent PointLights, and rich bloom (0.82 / 0.65 / 0.55)", () => {
  const high = getGraphicsPresetConfig("high");
  assert.equal(high.id, "high");
  assert.equal(computePresetPixelRatio("high", 3.0), 2.0);
  assert.equal(computePresetPixelRatio("high", 1.5), 1.5);
  assert.equal(high.shadowsEnabled, true);
  assert.equal(high.shadowType, "PCFSoftShadowMap");
  assert.equal(high.shadowMapSize, 2048);
  assert.equal(high.shadowBias, -0.0004);
  assert.equal(high.directionalIntensity, 2.0);
  assert.equal(high.composerEnabled, true);
  assert.deepEqual(high.bloom, { enabled: true, threshold: 0.82, strength: 0.65, radius: 0.55 });
  assert.equal(high.accentPointLights, true);
  assert.equal(high.emissiveScale, 1.0);
  assert.equal(Object.keys(GRAPHICS_PRESET_CONFIGS).length, 3);
});
