import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  GLOBAL_LIGHTING_CONFIG,
  HIGH_TIER_LIGHTING_CONFIG,
  getGraphicsPresetConfig,
  isHighTierPreset,
  computeFogDensity,
  computeDirectionalLightIntensity,
  clampToneMappingExposure,
} from "./graphicsPresets.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const engineSrc = fs.readFileSync(path.join(__dirname, "engine.js"), "utf8");

test("1. Twilight-navy FogExp2 (0x0b1324, 0.0018) outdoors and 75% tunnel/bridge reduction (0.0004) on MID/HIGH/ULTRA", () => {
  assert.equal(HIGH_TIER_LIGHTING_CONFIG.fogColor, 0x0b1324);
  assert.equal(HIGH_TIER_LIGHTING_CONFIG.fogDensity, 0.0018);
  assert.equal(HIGH_TIER_LIGHTING_CONFIG.tunnelFogDensity, 0.0004);

  for (const tier of ["medium", "high", "ultra"]) {
    assert.equal(isHighTierPreset(tier), true);
    const cfg = getGraphicsPresetConfig(tier);
    assert.equal(cfg.fogColor, 0x0b1324);
    assert.equal(cfg.fogDensity, 0.0018);
    assert.equal(cfg.tunnelFogDensity, 0.0004);
    assert.equal(computeFogDensity(tier, 0, false), 0.0018);
    assert.equal(computeFogDensity(tier, 1, false), 0.0018);
    assert.equal(computeFogDensity(tier, 0, true), 0.0004);
    assert.equal(computeFogDensity(tier, 1, true), 0.0004);
  }

  // DODO and LOW remain strictly untouched
  assert.equal(isHighTierPreset("dodo"), false);
  assert.equal(isHighTierPreset("low"), false);
  assert.equal(computeFogDensity("dodo", 0, false), 0);
  assert.equal(computeFogDensity("low", 0, false), 0.00148);
  assert.equal(computeFogDensity("low", 1, false), 0.00245);

  assert.match(engineSrc, /function isCameraInTunnelOrCoveredBridge\(/);
  assert.match(engineSrc, /cameraInTunnelOrBridge = isCameraInTunnelOrCoveredBridge\(/);
  assert.match(engineSrc, /fog\.color\.setHex\(HIGH_TIER_LIGHTING_CONFIG\.fogColor\)/);
  assert.match(engineSrc, /fog\.density = computeFogDensity\(quality, isRain, cameraInTunnelOrBridge\)/);
});

test("2. Selective UnrealBloomPass (threshold 0.92, strength 0.35 MID/HIGH & 0.45 ULTRA, radius 0.25) and ACES exposure 0.95", () => {
  const med = getGraphicsPresetConfig("medium");
  const high = getGraphicsPresetConfig("high");
  const ultra = getGraphicsPresetConfig("ultra");

  assert.deepEqual(med.bloom, { enabled: true, threshold: 0.92, strength: 0.35, radius: 0.25 });
  assert.deepEqual(high.bloom, { enabled: true, threshold: 0.92, strength: 0.35, radius: 0.25 });
  assert.deepEqual(ultra.bloom, { enabled: true, threshold: 0.92, strength: 0.45, radius: 0.25 });

  assert.equal(med.toneMappingExposure, 0.95);
  assert.equal(high.toneMappingExposure, 0.95);
  assert.equal(ultra.toneMappingExposure, 0.95);
  assert.equal(clampToneMappingExposure(0.95, 0.95), 0.95);

  // Sky dome shader caps radiance below 0.92 bloom threshold on high tiers
  assert.match(engineSrc, /uniform float uHighTier;/);
  assert.match(engineSrc, /min\(col, vec3\(0\.84\)\)/);
  assert.match(engineSrc, /renderer\.toneMapping = THREE\.ACESFilmicToneMapping;/);
});

test("3. Car headlight/taillight emissives (1.4-1.8, toneMapped: true), gantry emissives (1.2-1.5), and controlled SpotLight/PointLight pools (<=1.5, <=18m, decay=2)", () => {
  assert.equal(HIGH_TIER_LIGHTING_CONFIG.carLightEmissiveMin, 1.4);
  assert.equal(HIGH_TIER_LIGHTING_CONFIG.carLightEmissiveMax, 1.8);
  assert.equal(HIGH_TIER_LIGHTING_CONFIG.gantryEmissiveMin, 1.2);
  assert.equal(HIGH_TIER_LIGHTING_CONFIG.gantryEmissiveMax, 1.5);
  assert.equal(HIGH_TIER_LIGHTING_CONFIG.headlightSpotMaxIntensity, 1.5);
  assert.equal(HIGH_TIER_LIGHTING_CONFIG.headlightSpotMaxDistance, 18);
  assert.equal(HIGH_TIER_LIGHTING_CONFIG.headlightSpotDecay, 2);

  // Controlled PointLights & SpotLights
  assert.match(engineSrc, /new THREE\.PointLight\(0xffcb80, 0, 18, 2\)/);
  assert.match(engineSrc, /HIGH_TIER_LIGHTING_CONFIG\.headlightSpotMaxIntensity,\s*HIGH_TIER_LIGHTING_CONFIG\.headlightSpotMaxDistance,\s*0\.36,\s*0\.72,\s*HIGH_TIER_LIGHTING_CONFIG\.headlightSpotDecay/);

  // GLB light emissive clamping
  assert.match(engineSrc, /clonedLight\.toneMapped = true;/);
  assert.match(engineSrc, /clonedLight\.emissiveIntensity > HIGH_TIER_LIGHTING_CONFIG\.carLightEmissiveMax/);
});

test("4. Dark wet asphalt (#181c24, envMapIntensity <= 0.65, roughness 0.22-0.55) and calibrated Hemisphere/Directional lights with 30m shadow frustum", () => {
  assert.equal(HIGH_TIER_LIGHTING_CONFIG.roadBaseColor, 0x181c24);
  assert.equal(HIGH_TIER_LIGHTING_CONFIG.roadMaxEnvMapIntensity, 0.65);
  assert.equal(HIGH_TIER_LIGHTING_CONFIG.roadRoughnessMin, 0.22);
  assert.equal(HIGH_TIER_LIGHTING_CONFIG.roadRoughnessMax, 0.55);

  assert.equal(HIGH_TIER_LIGHTING_CONFIG.hemiSkyColor, 0x3b5984);
  assert.equal(HIGH_TIER_LIGHTING_CONFIG.hemiGroundColor, 0x10141c);
  assert.equal(HIGH_TIER_LIGHTING_CONFIG.hemiIntensity, 0.55);
  assert.equal(HIGH_TIER_LIGHTING_CONFIG.directionalIntensity, 1.35);
  assert.equal(HIGH_TIER_LIGHTING_CONFIG.shadowBias, -0.0004);
  assert.equal(HIGH_TIER_LIGHTING_CONFIG.shadowNormalBias, 0.025);
  assert.equal(HIGH_TIER_LIGHTING_CONFIG.shadowFrustumTrack, 30);

  for (const tier of ["medium", "high", "ultra"]) {
    assert.equal(computeDirectionalLightIntensity(tier, "dusk", 0), 1.35);
    assert.equal(computeDirectionalLightIntensity(tier, "night", 0), 1.35);
    assert.equal(computeDirectionalLightIntensity(tier, "noon", 1), 1.35);
  }

  // Asphalt shader anchors tarmac to #181c24 and clamps roughness into [0.22, 0.55] on high tiers
  assert.match(engineSrc, /uniform float uRoadHighTier;/);
  assert.match(engineSrc, /vec3\(0\.009, 0\.012, 0\.018\)/);
  assert.match(engineSrc, /clamp\(.+,\s*0\.22,\s*0\.55\)/);

  // DODO and LOW configs strictly untouched
  const dodo = getGraphicsPresetConfig("dodo");
  const low = getGraphicsPresetConfig("low");
  assert.equal(dodo.directionalIntensity, 1.45);
  assert.equal(dodo.toneMappingExposure, 1.05);
  assert.equal(dodo.fogEnabled, false);
  assert.equal(low.directionalIntensity, 1.6);
  assert.equal(low.toneMappingExposure, 1.05);
  assert.equal(low.composerEnabled, false);
  assert.equal(low.bloom.enabled, false);
  assert.equal(GLOBAL_LIGHTING_CONFIG.hemiSkyColor, 0x8fa8c8);
  assert.equal(GLOBAL_LIGHTING_CONFIG.hemiGroundColor, 0x1a1d24);
  assert.equal(GLOBAL_LIGHTING_CONFIG.hemiIntensity, 0.65);
});
