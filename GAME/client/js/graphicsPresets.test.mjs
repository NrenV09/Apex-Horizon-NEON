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

test("preset normalization maps dodo, low, mid/medium, high, and ultra cleanly", () => {
  assert.equal(normalizeGraphicsPreset("DODO"), "dodo");
  assert.equal(normalizeGraphicsPreset("LOW"), "low");
  assert.equal(normalizeGraphicsPreset("mid"), "medium");
  assert.equal(normalizeGraphicsPreset("MEDIUM"), "medium");
  assert.equal(normalizeGraphicsPreset("high"), "high");
  assert.equal(normalizeGraphicsPreset("ULTRA"), "ultra");
  assert.equal(normalizeGraphicsPreset("unknown"), "medium");
});

test("DODO preset enforces 0.65 DPR and disables shadows, composer, bloom, fog, particles, and reflections for low-end handhelds", () => {
  const dodo = getGraphicsPresetConfig("dodo");
  assert.equal(dodo.id, "dodo");
  assert.equal(computePresetPixelRatio("dodo", 3.0), 0.65);
  assert.equal(computePresetPixelRatio("dodo", 1.0), 0.65);
  assert.equal(dodo.shadowsEnabled, false);
  assert.equal(dodo.composerEnabled, false);
  assert.equal(dodo.bloom.enabled, false);
  assert.equal(dodo.accentPointLights, false);
  assert.equal(dodo.fogEnabled, false);
  assert.equal(dodo.particlesEnabled, false);
  assert.equal(dodo.reflectionsEnabled, false);
  assert.equal(dodo.cameraFar, 480);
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

test("MID preset enforces max 1.5 DPR, PCFSoftShadowMap 1024 (-0.0004 bias, 30m frustum), 1.35 key light, 0.95 exposure, and selective bloom (0.92 / 0.35 / 0.25)", () => {
  const mid = getGraphicsPresetConfig("mid");
  assert.equal(mid.id, "medium");
  assert.equal(computePresetPixelRatio("mid", 3.0), 1.5);
  assert.equal(computePresetPixelRatio("mid", 1.25), 1.25);
  assert.equal(mid.shadowsEnabled, true);
  assert.equal(mid.shadowType, "PCFSoftShadowMap");
  assert.equal(mid.shadowMapSize, 1024);
  assert.equal(mid.shadowBias, -0.0004);
  assert.equal(mid.shadowNormalBias, 0.025);
  assert.equal(mid.shadowFrustumTrack, 30);
  assert.equal(mid.toneMappingExposure, 0.95);
  assert.equal(mid.environmentIntensity, 1.1);
  assert.equal(mid.envMapIntensity, 1.1);
  assert.equal(mid.directionalIntensity, 1.35);
  assert.equal(mid.composerEnabled, true);
  assert.deepEqual(mid.bloom, { enabled: true, threshold: 0.92, strength: 0.35, radius: 0.25 });
  assert.equal(mid.accentPointLights, false);
  assert.equal(mid.emissiveScale, 1.0);
});

test("HIGH preset enforces max 2.0 DPR, PCFSoftShadowMap 2048 (-0.0004 bias, 30m frustum), 1.35 key light, 0.95 exposure, accent PointLights, and selective bloom (0.92 / 0.35 / 0.25)", () => {
  const high = getGraphicsPresetConfig("high");
  assert.equal(high.id, "high");
  assert.equal(computePresetPixelRatio("high", 3.0), 2.0);
  assert.equal(computePresetPixelRatio("high", 1.5), 1.5);
  assert.equal(high.shadowsEnabled, true);
  assert.equal(high.shadowType, "PCFSoftShadowMap");
  assert.equal(high.shadowMapSize, 2048);
  assert.equal(high.shadowBias, -0.0004);
  assert.equal(high.shadowNormalBias, 0.025);
  assert.equal(high.shadowFrustumTrack, 30);
  assert.equal(high.toneMappingExposure, 0.95);
  assert.equal(high.environmentIntensity, 1.4);
  assert.equal(high.envMapIntensity, 1.4);
  assert.equal(high.directionalIntensity, 1.35);
  assert.equal(high.composerEnabled, true);
  assert.deepEqual(high.bloom, { enabled: true, threshold: 0.92, strength: 0.35, radius: 0.25 });
  assert.equal(high.accentPointLights, true);
  assert.equal(high.emissiveScale, 1.0);
});

test("ULTRA preset enforces max 2.0 DPR, PCFSoftShadowMap 2048, 30m frustum, 0.95 exposure, selective bloom (0.92 / 0.45 / 0.25), and 5 total presets", () => {
  const ultra = getGraphicsPresetConfig("ultra");
  assert.equal(ultra.id, "ultra");
  assert.equal(computePresetPixelRatio("ultra", 3.0), 2.0);
  assert.equal(ultra.shadowsEnabled, true);
  assert.equal(ultra.shadowType, "PCFSoftShadowMap");
  assert.equal(ultra.shadowMapSize, 2048);
  assert.equal(ultra.shadowBias, -0.0004);
  assert.equal(ultra.shadowNormalBias, 0.025);
  assert.equal(ultra.shadowFrustumTrack, 30);
  assert.equal(ultra.toneMappingExposure, 0.95);
  assert.equal(ultra.environmentIntensity, 1.6);
  assert.equal(ultra.envMapIntensity, 1.6);
  assert.equal(ultra.directionalIntensity, 1.35);
  assert.equal(ultra.composerEnabled, true);
  assert.deepEqual(ultra.bloom, { enabled: true, threshold: 0.92, strength: 0.45, radius: 0.25 });
  assert.equal(ultra.accentPointLights, true);
  assert.equal(ultra.fogEnabled, true);
  assert.equal(ultra.particlesEnabled, true);
  assert.equal(ultra.reflectionsEnabled, true);
  assert.equal(Object.keys(GRAPHICS_PRESET_CONFIGS).length, 5);
});
