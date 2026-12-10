import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  GLOBAL_LIGHTING_CONFIG,
  GRAPHICS_PRESET_CONFIGS,
  getGraphicsPresetConfig,
  getSession12FxProfile,
} from "./graphicsPresets.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const engineSrc = fs.readFileSync(path.join(__dirname, "engine.js"), "utf8");

test("Session 12 FX budgets scale cleanly from DODO (stripped) through LOW, MID, HIGH, and ULTRA", () => {
  const tiers = ["dodo", "low", "medium", "high", "ultra"];
  const profiles = tiers.map((t) => getSession12FxProfile(t));

  // DODO cleanly disables heavy FX for glitch-free performance
  assert.equal(profiles[0].id, "dodo");
  assert.equal(profiles[0].reflectionsEnabled, false);
  assert.equal(profiles[0].particlesEnabled, false);
  assert.equal(profiles[0].wetReflections, 0);
  assert.equal(profiles[0].brakeRotorGlow, false);
  assert.equal(profiles[0].sparkBudget, 0);
  assert.equal(profiles[0].weatherParticleBudget, 0);
  assert.equal(profiles[0].nitroFxLevel, 0);

  // Monotonic scaling across LOW -> MID -> HIGH -> ULTRA
  for (let i = 1; i < profiles.length; i++) {
    assert.equal(profiles[i].brakeRotorGlow, true, `${tiers[i]} should enable brakeRotorGlow`);
    assert.ok(profiles[i].wetReflections >= profiles[i - 1].wetReflections, `${tiers[i]} wetReflections should be >= ${tiers[i - 1]}`);
    assert.ok(profiles[i].sparkBudget >= profiles[i - 1].sparkBudget, `${tiers[i]} sparkBudget should be >= ${tiers[i - 1]}`);
    assert.ok(profiles[i].weatherParticleBudget >= profiles[i - 1].weatherParticleBudget, `${tiers[i]} weatherParticleBudget should be >= ${tiers[i - 1]}`);
    assert.ok(profiles[i].nitroFxLevel >= profiles[i - 1].nitroFxLevel, `${tiers[i]} nitroFxLevel should be >= ${tiers[i - 1]}`);
  }

  // HIGH & ULTRA deliver full showcase FX budgets
  const high = getGraphicsPresetConfig("high");
  const ultra = getGraphicsPresetConfig("ultra");
  assert.ok(high.wetReflections >= 0.9 && ultra.wetReflections === 1.0);
  assert.ok(high.sparkBudget >= 1.0 && ultra.sparkBudget > high.sparkBudget);
  assert.ok(high.weatherParticleBudget >= 1.0 && ultra.weatherParticleBudget > high.weatherParticleBudget);
  assert.equal(high.nitroFxLevel, 3);
  assert.equal(ultra.nitroFxLevel, 3);
  assert.equal(Object.keys(GRAPHICS_PRESET_CONFIGS).length, 5);
});

test("Wet-asphalt shader implements Fresnel specular puddles, neon guardrail reflections, raindrop ripples, and clean DODO stripping", () => {
  assert.match(engineSrc, /uWetReflect/);
  assert.match(engineSrc, /uNeonReflect/);
  assert.match(engineSrc, /uRoadReflectColorA/);
  assert.match(engineSrc, /uRoadReflectColorB/);
  assert.match(engineSrc, /float aspPuddleMask\(/);
  assert.match(engineSrc, /if \(uWetReflect > 0\.01\)/);
  assert.match(engineSrc, /#include <emissivemap_fragment>/);
  assert.match(engineSrc, /totalEmissiveRadiance \+=/);
  assert.match(engineSrc, /rippleGlint/);
  assert.match(engineSrc, /wetReflStrength <= 0\.01/);
  assert.match(engineSrc, /roadMat\.roughness = 0\.78/);
});

test("Dynamic incandescent brake-rotor heat glow is mounted on rigged GLB wheel hubs and scales with preset & rain cooling", () => {
  assert.match(engineSrc, /ApexGlbBrakeRotorHeat/);
  assert.match(engineSrc, /HeroBrakeRotor_\$\{key\}/);
  assert.match(engineSrc, /spinGroup\.add\(rotorMesh\)/);
  assert.match(engineSrc, /customGlbState\.brakeRotorMeshes/);
  assert.match(engineSrc, /customGlbState\.brakeRotorMat/);
  assert.match(engineSrc, /Boolean\(cfg\.brakeRotorGlow\)/);
  assert.match(engineSrc, /const coolRate = isRain > 0\.5 \? 1\.15 : 0\.68/);
});

test("Velocity-aligned metallic spark streak emitter supports asphalt bounce, guardrail rub, drift sparks, and DODO purge", () => {
  assert.match(engineSrc, /const MAX_SPARK_STREAKS = 160/);
  assert.match(engineSrc, /const sparkStreakInstanced = new THREE\.InstancedMesh/);
  assert.match(engineSrc, /function spawnSparkStreak\(/);
  assert.match(engineSrc, /sp\.y <= sp\.floorY && sp\.vy < 0/);
  assert.match(engineSrc, /_q1\.setFromUnitVectors\(_fwdZ, _v3\)/);
  assert.match(engineSrc, /sparkStreakInstanced\.visible = false/);
  assert.match(engineSrc, /activePresetConfig\.sparkBudget/);
});

test("Preset-scaled biome weather particles cover rain, alpine snow, canyon dust, neon-city bokeh embers, touge petals, and coastal mist", () => {
  assert.match(engineSrc, /weatherBudgetFrame = activePresetConfig\.weatherParticleBudget/);
  assert.match(engineSrc, /biomeKey === "alpine"/);
  assert.match(engineSrc, /_snowRgb/);
  assert.match(engineSrc, /biomeKey === "canyon"/);
  assert.match(engineSrc, /_canyonDustRgb/);
  assert.match(engineSrc, /biomeKey === "neon-city"/);
  assert.match(engineSrc, /_neonCyanEmberRgb/);
  assert.match(engineSrc, /_neonPinkEmberRgb/);
  assert.match(engineSrc, /biomeKey === "touge" \|\| biomeKey === "coastal"/);
  assert.match(engineSrc, /_tougePetalRgb/);
  assert.match(engineSrc, /_coastalMistRgb/);
  assert.match(engineSrc, /High-speed central diffuser water rooster tail/);
});

test("Nitro FX preset scaling, ACES/PMREM/OutputPass invariants, bright Night visibility, and 100% offline compliance stay intact", () => {
  assert.match(engineSrc, /activePresetConfig\.nitroFxLevel \|\| 0\) < 1/);
  assert.match(engineSrc, /activePresetConfig\.nitroFxLevel \|\| 0\) < 2/);
  assert.match(engineSrc, /\(cfg\.nitroFxLevel \|\| 0\) >= 2 && showFlames/);

  // Lighting & post-processing invariants
  assert.equal(GLOBAL_LIGHTING_CONFIG.toneMapping, "ACESFilmicToneMapping");
  assert.equal(GLOBAL_LIGHTING_CONFIG.toneMappingExposure, 1.05);
  assert.match(engineSrc, /THREE\.ACESFilmicToneMapping/);
  assert.match(engineSrc, /new THREE\.PMREMGenerator/);
  assert.match(engineSrc, /new OutputPass\(\)/);

  // Night visibility calibration
  assert.match(engineSrc, /hemiLight\.color\.setHex\(0x3b5278\)/);
  assert.match(engineSrc, /hemiLight\.groundColor\.setHex\(0x1e2430\)/);
  assert.match(engineSrc, /hemiLight\.intensity = 1\.15/);
  assert.match(engineSrc, /todPreset === "night" \? Math\.max\(1\.35, baseDirIntensity\)/);

  // Strictly offline — zero external runtime URLs or CDNs
  assert.doesNotMatch(engineSrc, /https?:\/\/(unpkg|cdn\.jsdelivr|fonts\.googleapis|cdnjs)/i);
});
